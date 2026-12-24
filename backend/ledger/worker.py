import logging
import re
import signal
import time
from datetime import timedelta

from googleapiclient.errors import HttpError
from sqlalchemy import case, or_, select, text, update

from .agent import PROMPT_VERSION, context_for, decide
from .config import config, engine, sessions
from .gmail import ADDRESS, Gmail, customer_subject_label
from .intake import persist_inbound
from .models import Association, Delivery, Invoice, Job, Message, Run, Suppression, now, uid
from .observability import client, record, span, trace_link
from .policy import (
    TERMINAL,
    PolicyError,
    active_promises,
    apply_decision,
    event,
    lock_invoice,
    money,
    open_case,
    runtime,
)

log = logging.getLogger(__name__)
LEASE = timedelta(minutes=4)
MAX_TRIES = 3
STOP = re.compile(
    r"\bunsubscribe\b|\bstop (?:sending|emailing|contacting)\b|\bremove me from (?:your|the)\b", re.I
)


def claim(clock):
    with sessions()() as session, session.begin():
        if not runtime(session, lock=True).enabled:
            return None
        job = session.scalar(
            select(Job)
            .where(
                Job.due_at <= clock,
                or_(Job.state == "pending", (Job.state == "leased") & (Job.lease_until <= clock)),
            )
            .order_by(case((Job.kind == "reply", 0), else_=1), Job.due_at, Job.id)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if job:
            job.state, job.lease_until, job.lease_id = "leased", clock + LEASE, uid()
            job.attempts += 1
        return job


def owned(session, job: Job) -> Job | None:
    current = session.get(Job, job.id, with_for_update=True)
    if current and current.state == "leased" and current.lease_id == job.lease_id:
        return current
    return None


def transition(job: Job, state: str) -> None:
    job.state, job.lease_until, job.lease_id = state, None, None


def retry(job: Job, clock, delay: int = 12) -> None:
    transition(job, "pending")
    job.due_at = clock + timedelta(seconds=delay)


def process_reply(job: Job, clock, model=None) -> None:
    with sessions()() as session, session.begin():
        runtime(session, lock=True)
        if not owned(session, job):
            return
        source = session.get(Message, job.message_id)
        session.execute(
            update(Run)
            .where(Run.message_id == source.id, Run.state == "started")
            .values(state="failed", finished_at=clock)
        )
        run = Run(message_id=source.id, state="started", started_at=clock)
        session.add(run)
        session.flush()
        event(session, "agent_run_started", "Started investigating an inbound reply.", run_id=run.id)
    with span(
        "reply",
        as_type="agent",
        version=PROMPT_VERSION,
        metadata={"run_id": run.id, "trigger": "gmail_reply", "attempt": job.attempts},
    ) as observation:
        trace_id, trace_url = trace_link(observation)
        try:
            with span("context", as_type="retriever"):
                context = context_for(source)
            # A clear unsubscribe requires no model and still goes through the same policy transaction.
            stop = STOP.search(str(context.question["customerBody"]))
            if stop:
                from .policy import Decision, Proposal

                decision = Decision(
                    proposals=[
                        Proposal(
                            invoice_ids=context.numbers,
                            kind="stop",
                            evidence=stop.group(),
                            rationale="The customer asked to stop communications.",
                        )
                    ]
                )
            else:
                decision = decide(context, model=model)
            with span("validate_and_commit", as_type="guardrail") as validation:
                with sessions()() as session, session.begin():
                    runtime(session, lock=True)
                    current = owned(session, job)
                    if not current:
                        return
                    apply_decision(session, context.intake, source, decision, clock, run.id)
                    saved = session.get(Run, run.id)
                    saved.state, saved.finished_at = "completed", now()
                    saved.trace_id, saved.trace_url = trace_id, trace_url
                    transition(current, "done")
                record(validation, output={"committed": True, "proposals": len(decision.proposals)})
            record(observation, output={"committed": True})
        except Exception as error:
            record(
                observation, level="ERROR", status_message=type(error).__name__, output={"committed": False}
            )
            with sessions()() as session, session.begin():
                runtime(session, lock=True)
                current = owned(session, job)
                if not current:
                    return
                saved = session.get(Run, run.id)
                saved.state, saved.finished_at, saved.trace_id, saved.trace_url = (
                    "failed",
                    now(),
                    trace_id,
                    trace_url,
                )
                safe_failure = "Model or decision validation failed."
                if isinstance(error, PolicyError) and error.status == 503:
                    safe_failure = "Gemini is not configured."
                if current.attempts < MAX_TRIES:
                    retry(current, now(), 15 * current.attempts)
                else:
                    transition(current, "failed")
                    for invoice_id in sorted(source.candidate_ids):
                        if not session.get(Association, (source.id, invoice_id)):
                            continue
                        invoice = lock_invoice(session, invoice_id)
                        if invoice.status not in TERMINAL:
                            open_case(
                                session,
                                invoice,
                                "dispute",
                                "The reply needs manual assessment.",
                                clock,
                                message=source,
                                run_id=run.id,
                            )
                current.failure = safe_failure
                event(
                    session,
                    "agent_operation_failed",
                    "Could not complete the reply investigation.",
                    reason=safe_failure,
                    run_id=run.id,
                )
            log.warning("Reply job %s failed (%s)", run.id, type(error).__name__)


def finish_delivery(
    session, job: Job, invoice: Invoice, delivery: Delivery, settings, clock, *, receipt: dict | None = None
):
    if receipt:
        delivery.state = "accepted"
        delivery.provider_message_id = receipt["id"]
        message = Message(
            id=receipt["id"],
            thread_id=receipt["threadId"],
            rfc_id=delivery.rfc_id,
            sender=config().gmail_agent_account.lower(),
            recipient=delivery.recipient,
            direction="outbound",
            subject=delivery.subject,
            body=delivery.body,
            received_at=clock,
        )
        session.add(message)
        session.flush()
        session.add(Association(message_id=message.id, invoice_id=invoice.id))
        invoice.contact_at = clock
        event(session, "reminder_sent", "Gmail accepted the reminder for sending.", invoice=invoice)
    else:
        delivery.state = "simulated"
        job.failure = "dry_run"
        event(
            session, "reminder_simulated", "Recorded a dry-run reminder. No email was sent.", invoice=invoice
        )
    transition(job, "done")
    if job.generation == invoice.generation and job.step == len(settings.playbook) - 1:
        session.add(
            Job(
                id=f"{invoice.id}:{invoice.generation}:silence",
                kind="silence",
                invoice_id=invoice.id,
                generation=invoice.generation,
                due_at=clock + timedelta(seconds=invoice.grace_seconds),
            )
        )


def process_reminder(job: Job, clock, mail: Gmail | None) -> None:
    if job.invoice_id is None or job.step is None:
        raise RuntimeError("Reminder job is missing its invoice or playbook step.")
    cfg = config()
    with sessions()() as session, session.begin():
        settings = runtime(session, lock=True)
        invoice = lock_invoice(session, job.invoice_id)
        current = owned(session, job)
        if not current:
            return
        delivery = session.get(Delivery, job.id)
        if delivery:
            # A committed send intent could have reached Gmail before a crash.
            reconcile = True
        elif not settings.enabled:
            retry(current, clock, 2)
            return
        elif (
            invoice.status != "chasing"
            or invoice.generation != job.generation
            or invoice.customer.suppressed_at
            or (invoice.recipient and session.get(Suppression, invoice.recipient))
        ):
            transition(current, "cancelled")
            return
        else:
            reconcile = False
            predecessors = list(
                session.scalars(
                    select(Job.state).where(
                        Job.invoice_id == invoice.id,
                        Job.generation == job.generation,
                        Job.kind == "remind",
                        Job.step < job.step,
                    )
                )
            )
            if any(state in {"failed", "cancelled"} for state in predecessors):
                transition(current, "failed")
                current.failure = "An earlier reminder failed."
                return
            if "pending" in predecessors or "leased" in predecessors:
                retry(current, clock, 5)
                return
            # Await any already-ingested reply for this invoice before initiating another send.
            waiting = session.scalar(
                select(Job.id)
                .join(Association, Association.message_id == Job.message_id)
                .where(
                    Job.kind == "reply",
                    Job.state.in_(["pending", "leased"]),
                    Association.invoice_id == invoice.id,
                )
                .limit(1)
            )
            if waiting:
                retry(current, clock, 5)
                return
            authorized = (
                invoice.recipient in cfg.recipients
                and invoice.recipient != invoice.customer.source_email
                and invoice.recipient != cfg.gmail_agent_account.lower()
            )
            if cfg.outbound_email_enabled and (not mail or not authorized or settings.mailbox != "connected"):
                if current.attempts < MAX_TRIES:
                    retry(current, clock, 30)
                else:
                    transition(current, "failed")
                    event(
                        session,
                        "agent_operation_failed",
                        "The reminder was blocked before delivery.",
                        invoice=invoice,
                        reason="Verify Gmail authorization and test-recipient mapping.",
                    )
                return
            template = settings.playbook[job.step]
            values = {
                "invoice_no": invoice.id,
                "contact_name": invoice.customer.contact,
                "amount_inr": f"{money(invoice.balance):.2f}",
                "due_date": invoice.due_date.isoformat(),
            }
            content = template["body"]
            subject = template["subject"].format_map(values)
            customer_label = customer_subject_label(invoice.customer.name)
            if invoice.response_at is not None:
                content = content.replace(
                    "We have not yet received payment or a response.",
                    "We have not yet confirmed receipt of the payment.",
                )
            delivery = Delivery(
                id=job.id,
                rfc_id=f"<ledger-{uid()}@ledger.invalid>",
                recipient=invoice.recipient or "",
                subject=f"{subject} [Customer: {customer_label}]",
                body=content.format_map(values),
                attempted_at=clock,
                state="sending",
            )
            session.add(delivery)
            if not cfg.outbound_email_enabled:
                finish_delivery(session, current, invoice, delivery, settings, clock)
                return
    try:
        if reconcile:
            receipt = mail.reconcile(delivery.rfc_id) if mail else None
        else:
            if mail is None:
                raise RuntimeError("Gmail is unavailable.")
            receipt = mail.send(delivery.recipient, delivery.subject, delivery.body, delivery.rfc_id)
        if not receipt or not receipt.get("id") or not receipt.get("threadId"):
            raise ValueError("No definitive Gmail receipt")
    except Exception as error:
        with sessions()() as session, session.begin():
            runtime(session, lock=True)
            current = owned(session, job)
            if current:
                saved = session.get(Delivery, job.id)
                rejected = (
                    not reconcile
                    and isinstance(error, HttpError)
                    and error.resp.status
                    in {
                        400,
                        401,
                        403,
                        404,
                        429,
                    }
                )
                saved.state = "rejected" if rejected else "uncertain"
                if rejected:
                    transition(current, "failed")
                    current.failure = "Gmail rejected the send request."
                    event(
                        session, "agent_operation_failed", "Gmail rejected the send request.", invoice=invoice
                    )
                elif current.attempts < MAX_TRIES:
                    retry(current, now(), 45)
                else:
                    transition(current, "failed")
                    current.failure = "Gmail acceptance is uncertain. No automatic resend."
                    event(
                        session,
                        "agent_operation_failed",
                        "Gmail acceptance could not be verified.",
                        invoice=invoice,
                        reason=current.failure,
                    )
        log.warning("Delivery %s needs reconciliation (%s)", job.id, type(error).__name__)
        return
    with sessions()() as session, session.begin():
        settings = runtime(session, lock=True)
        stored_invoice = lock_invoice(session, job.invoice_id)
        stored_delivery = session.get(Delivery, job.id)
        current = session.get(Job, job.id, with_for_update=True)
        if stored_delivery.state != "accepted":
            finish_delivery(
                session, current, stored_invoice, stored_delivery, settings, now(), receipt=receipt
            )


def process_deadline(job: Job, clock) -> None:
    if job.invoice_id is None:
        raise RuntimeError("Deadline job is missing its invoice.")
    with sessions()() as session, session.begin():
        settings = runtime(session, lock=True)
        invoice = lock_invoice(session, job.invoice_id)
        current = owned(session, job)
        if not current:
            return
        if not settings.enabled:
            retry(current, clock, 2)
            return
        transition(current, "done")
        if invoice.generation != job.generation or invoice.status in TERMINAL:
            return
        if job.kind == "silence":
            if invoice.status == "chasing" and invoice.response_at is None:
                open_case(
                    session,
                    invoice,
                    "no_response",
                    "The final response window expired without a reply.",
                    clock,
                )
            elif invoice.status == "chasing":
                event(
                    session,
                    "collection_sequence_completed",
                    "The sequence ended after a noncommittal reply.",
                    invoice=invoice,
                    reason="The reply was logged. No silence case was opened.",
                )
        else:
            expired = [promise for promise in active_promises(session, invoice.id) if promise.due_at <= clock]
            for promise in expired:
                promise.state = "missed"
            if expired:
                source = session.get(Message, expired[0].message_id)
                open_case(
                    session,
                    invoice,
                    "missed_promise",
                    "The payment commitment passed without verification.",
                    clock,
                    message=source,
                )


def sync_mail(mail: Gmail | None) -> Gmail | None:
    cfg = config()
    if not cfg.gmail_agent_account or not cfg.gmail_agent_token_file.exists():
        with sessions()() as session, session.begin():
            runtime(session, lock=True).mailbox = "disconnected"
        return None
    with sessions()() as session:
        state = runtime(session)
    clock = now()
    try:
        mail = mail or Gmail(cfg)
        cursor, messages = mail.inbound(
            state.cursor, state.sync_at, {address for address in cfg.recipients if ADDRESS.fullmatch(address)}
        )
        with sessions()() as session, session.begin():
            settings = runtime(session, lock=True)
            for message in messages:
                persist_inbound(session, message, mail.address)
            settings.cursor, settings.sync_at, settings.mailbox = cursor, clock, "connected"
        return mail
    except Exception as error:
        with sessions()() as session, session.begin():
            state = runtime(session, lock=True)
            if state.mailbox != "error":
                event(
                    session,
                    "agent_operation_failed",
                    "Gmail synchronization failed.",
                    reason="Check the authorized agent mailbox and reconnect if necessary.",
                )
            state.mailbox = "error"
        log.warning("Gmail synchronization failed (%s)", type(error).__name__)
        return None


def run_worker() -> None:
    running = True

    def stop(*_args):
        nonlocal running
        running = False

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    with engine().connect() as lock:
        acquired = lock.scalar(
            text("SELECT pg_try_advisory_lock(hashtext(:name))"),
            {"name": f"ledger-worker:{config().ledger_schema}"},
        )
        lock.commit()
        if not acquired:
            raise SystemExit("A Ledger worker already owns this database schema.")
        mail, poll = None, 0.0
        try:
            while running:
                if time.monotonic() >= poll:
                    mail = sync_mail(mail)
                    poll = time.monotonic() + 5
                    with sessions()() as session, session.begin():
                        runtime(session, lock=True).worker_at = now()
                tick = now()
                job = claim(tick)
                if not job:
                    time.sleep(1)
                elif job.kind == "reply":
                    process_reply(job, tick)
                elif job.kind == "remind":
                    process_reminder(job, tick, mail)
                else:
                    process_deadline(job, tick)
        finally:
            lock.execute(
                text("SELECT pg_advisory_unlock(hashtext(:name))"),
                {"name": f"ledger-worker:{config().ledger_schema}"},
            )
            lock.commit()
            if client():
                client().flush()
