import logging
import signal
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from google.genai.errors import ServerError
from googleapiclient.errors import HttpError
from sqlalchemy import case, literal, or_, select, text, update
from sqlalchemy.exc import DisconnectionError, InterfaceError, OperationalError

from .agent import PROMPT_VERSION, context_for, decide
from .config import config, engine, sessions
from .gmail import ADDRESS, Gmail, customer_subject_label
from .intake import persist_inbound
from .meter import active
from .models import Association, Delivery, Invoice, Job, Message, Run, Runtime, Suppression, now, uid
from .observability import client, correlation, record, span, trace_link
from .policy import (
    TERMINAL,
    Decision,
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
MODEL_UNAVAILABLE = "Gemini temporarily unavailable."


def claim(clock, *, busy_scope=None):
    with sessions()() as session, session.begin():
        return _claim_locked(session, runtime(session, lock=True), clock, busy_scope)


def _claim_locked(session, state, clock, busy_scope):
    # The caller holds the runtime row lock until the lease is committed.
    if not state.enabled or (
        config().demo and (not state.scenario or state.scenario["real"] != config().outbound_email_enabled)
    ):
        return None
    synced = (
        state.mailbox == "connected"
        and state.sync_at is not None
        and state.sync_at >= clock - timedelta(seconds=90)
    )
    allow_scheduled = synced or not config().outbound_email_enabled
    if state.scenario and state.scenario.get("awaiting"):
        allow_scheduled = False
    query = select(Job)
    if busy_scope is not None:
        # One model call at a time. Protect every invoice the in-flight reply could affect.
        query = query.where(Job.kind != "reply", Job.invoice_id.not_in(busy_scope))
    job = session.scalar(
        query.where(
            Job.due_at <= clock,
            or_(Job.kind == "reply", literal(bool(allow_scheduled))),
            or_(Job.state == "pending", (Job.state == "leased") & (Job.lease_until <= clock)),
        )
        .order_by(case((Job.kind == "reply", 0), else_=1), Job.due_at, Job.id)
        .with_for_update(skip_locked=True)
        .limit(1)
    )
    if job:
        job.state, job.lease_until, job.lease_id = "leased", clock + LEASE, uid()
        job.attempts += 1
        if job.kind == "reply":
            job.reply_scope = session.scalar(
                select(Message.candidate_ids).where(Message.id == job.message_id)
            )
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


def process_reply(job: Job, clock, model=None) -> Decision | None:
    with sessions()() as session, session.begin():
        source = session.scalar(
            select(Message)
            .join(Job, Job.message_id == Message.id)
            .where(Job.id == job.id, Job.state == "leased", Job.lease_id == job.lease_id)
            .with_for_update(of=Job)
        )
        if source is None:
            return
        if job.attempts > 1:
            session.execute(
                update(Run)
                .where(Run.message_id == source.id, Run.state == "started")
                .values(state="failed", finished_at=clock)
            )
        run = Run(message_id=source.id, state="started", started_at=clock)
        session.add(run)
        session.flush()
        event(session, "agent_run_started", "Started investigating an inbound reply.", run_id=run.id)
    usage = {"generations": [], "tools": [], "promptVersion": PROMPT_VERSION}
    usage["mode"] = (
        "evaluation"
        if config().ledger_schema.startswith("ledger_eval_")
        else "demo"
        if config().demo
        else "live"
    )
    usage["attempt"] = job.attempts
    usage["localInjection"] = config().demo and source.rfc_id is None
    usage["timing"] = {
        "mailboxToIntakeMs": round((source.ingested_at - source.received_at).total_seconds() * 1000)
        if source.ingested_at
        else None,
        "queueMs": round((clock - source.ingested_at).total_seconds() * 1000) if source.ingested_at else None,
        "beforeContextMs": round((now() - clock).total_seconds() * 1000),
    }
    token = active.set(usage)
    with span(
        "reply",
        as_type="agent",
        version=PROMPT_VERSION,
        metadata={
            "run_id": run.id,
            "trigger": "local_demo" if usage["localInjection"] else "gmail_reply",
            "mode": usage["mode"],
            "attempt": job.attempts,
            "conversation": correlation(source.thread_id),
            "trigger_id": correlation(source.id),
            "scope": correlation(",".join(sorted(source.candidate_ids))),
        },
    ) as observation:
        trace_id, trace_url = trace_link(observation)
        try:
            with span("context", as_type="retriever"):
                started = time.monotonic()
                context = context_for(source)
                usage["timing"]["contextMs"] = round((time.monotonic() - started) * 1000)
            if model is None and job.failure == MODEL_UNAVAILABLE and config().model_fallback:
                decision = decide(context, model_name=config().model_fallback)
            else:
                decision = decide(context, model=model)
            usage["decisions"] = [
                {"action": item.kind, "invoices": item.invoice_ids} for item in decision.proposals
            ]
            usage["outcome"] = "structured"
            with span("validate_and_commit", as_type="guardrail") as validation:
                with sessions()() as session, session.begin():
                    runtime(session, lock=True)
                    current = owned(session, job)
                    if not current:
                        return
                    validating = time.monotonic()
                    apply_decision(session, context.intake, source, decision, clock, run.id)
                    session.flush()
                    usage["timing"]["validationAndFlushMs"] = round((time.monotonic() - validating) * 1000)
                    saved = session.merge(run, load=False)
                    saved.telemetry = {**usage, "validation": "committed"}
                    saved.state, saved.finished_at = "completed", now()
                    saved.trace_id, saved.trace_url = trace_id, trace_url
                    transition(current, "done")
                    current.failure = None
                record(validation, output={"committed": True, "proposals": len(decision.proposals)})
            record(
                observation,
                output={
                    "committed": True,
                    "decision": "_".join(sorted({p.kind for p in decision.proposals})),
                    "tools": len(usage["tools"]),
                    "generations": len(usage["generations"]),
                },
                metadata={"validated": True, "actions": [proposal.kind for proposal in decision.proposals]},
            )
            return decision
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
                saved.telemetry = {
                    **usage,
                    "validation": "rejected" if isinstance(error, PolicyError) else "incomplete",
                    "failureClass": type(error).__name__,
                }
                saved.state, saved.finished_at, saved.trace_id, saved.trace_url = (
                    "failed",
                    now(),
                    trace_id,
                    trace_url,
                )
                safe_failure = "Model or decision validation failed."
                if isinstance(error, ServerError) and error.code in {502, 503, 504}:
                    safe_failure = MODEL_UNAVAILABLE
                elif isinstance(error, PolicyError) and error.status == 503:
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

        finally:
            active.reset(token)


def finish_delivery(
    session, job: Job, invoice: Invoice, delivery: Delivery, settings, clock, *, receipt: dict | None = None
):
    if receipt:
        delivery.rfc_id = receipt.get("rfc_id", delivery.rfc_id)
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
        # Fetch the lease, recipient, playbook and any existing send intent in one locked snapshot.
        row = session.execute(
            select(Runtime, Invoice, Job, Delivery)
            .select_from(Runtime)
            .join(Job, Job.id == job.id)
            .join(Invoice, Invoice.id == Job.invoice_id)
            .outerjoin(Delivery, Delivery.id == Job.id)
            .where(Runtime.id == 1, Job.state == "leased", Job.lease_id == job.lease_id)
            .with_for_update(of=(Runtime, Invoice, Job))
        ).one_or_none()
        if row is None:
            return
        settings, invoice, current, delivery = row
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
            predecessors = (
                []
                if job.step == 0
                else list(
                    session.scalars(
                        select(Job.state).where(
                            Job.invoice_id == invoice.id,
                            Job.generation == job.generation,
                            Job.kind == "remind",
                            Job.step < job.step,
                        )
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
            if cfg.outbound_email_enabled and (
                not settings.sync_at or settings.sync_at < now() - timedelta(seconds=90)
            ):
                retry(current, clock, 10)
                return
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
            if cfg.demo:
                if settings.scenario and settings.scenario.get("awaiting"):
                    retry(current, clock, 10)
                    return
                if (
                    not settings.scenario
                    or invoice.id not in settings.scenario["invoices"]
                    or invoice.recipient != cfg.gmail_customer_account.strip().lower()
                ):
                    transition(current, "cancelled")
                    return
                subject = settings.scenario["tag"] + " " + subject
            customer_label = customer_subject_label(invoice.customer.name)
            if invoice.response_at is not None:
                content = (
                    template.get("reply_body")
                    or "Hello {contact_name},\n\nThank you for your response. Please confirm the payment status of {invoice_no} for INR {amount_inr}, due {due_date}."
                )
            delivery = Delivery(
                id=job.id,
                rfc_id=f"<ledger-{uid()}@ledger.invalid>",
                recipient=invoice.recipient or "",
                subject=f"{subject} [Email: {invoice.customer.source_email}] [Customer: {customer_label}]",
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
        if job.kind in {"silence", "promise"} and session.scalar(
            select(Job.id)
            .join(Association, Association.message_id == Job.message_id)
            .where(
                Job.kind == "reply",
                Job.state.in_(["pending", "leased"]),
                Association.invoice_id == invoice.id,
            )
            .limit(1)
        ):
            retry(current, clock, 10)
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


def sync_mail(mail: Gmail | None, *, ready=None, busy_scope=None) -> Gmail | None:
    cfg = config()
    if not cfg.gmail_agent_account or not cfg.gmail_agent_token_file.exists():
        with sessions()() as session, session.begin():
            state = runtime(session, lock=True)
            state.mailbox = "disconnected"
            state.worker_at = now()
        return None
    with sessions()() as session:
        state = runtime(session)
        if cfg.demo and (
            not state.scenario
            or not state.enabled
            or not cfg.outbound_email_enabled
            or not state.scenario["real"]
        ):
            state.worker_at = now()
            session.commit()
            return None
    clock = now()
    try:
        mail = mail or Gmail(cfg)
        cursor, messages = mail.inbound(
            state.cursor, state.sync_at, {address for address in cfg.recipients if ADDRESS.fullmatch(address)}
        )
        with sessions()() as session, session.begin():
            settings = runtime(session, lock=True)
            if cfg.demo and settings.scenario != state.scenario:
                return mail
            for message in messages:
                if persist_inbound(session, message, mail.address) and settings.scenario:
                    settings.scenario = {**settings.scenario, "awaiting": False}
            settings.cursor, settings.sync_at, settings.mailbox = cursor, clock, "connected"
            settings.worker_at = now()
            if ready is not None and messages and settings.enabled:
                # A new reply can be leased in the same commit as the history cursor.
                session.flush()
                ready.append(_claim_locked(session, settings, now(), busy_scope))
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
            state.worker_at = now()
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
    while running:
        try:
            _serve(lambda: running)
        except (OperationalError, DisconnectionError, WorkerSessionLost, InterfaceError) as exc:
            log.warning(
                "Worker connection interrupted (%s); reacquiring schema ownership.", type(exc).__name__
            )
            engine().dispose()
            if running:
                time.sleep(3)


class WorkerSessionLost(RuntimeError):
    pass


def _serve(is_running):
    with (
        engine().connect() as lock,
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="ledger-reply") as replies,
    ):
        lock.execution_options(isolation_level="AUTOCOMMIT")
        owner_pid = lock.scalar(text("SELECT pg_backend_pid()"))
        acquired = lock.scalar(
            text("SELECT pg_try_advisory_lock(hashtext(:name))"),
            {"name": f"ledger-worker:{config().ledger_schema}"},
        )
        lock.commit()
        if not acquired:
            raise SystemExit("A Ledger worker already owns this database schema.")
        mail, poll = None, 0.0
        pending = busy = None
        try:
            while is_running():
                if pending is not None and pending.done():
                    pending.result()
                    pending = busy = None
                ready = []
                if time.monotonic() >= poll:
                    started = time.monotonic()
                    mail = sync_mail(mail, ready=ready, busy_scope=busy)
                    interval = 2 if config().demo and mail else 5
                    poll = max(started + interval, time.monotonic() + 0.5)
                if lock.invalidated or lock.scalar(text("SELECT pg_backend_pid()")) != owner_pid:
                    raise WorkerSessionLost("Lost the worker database session.")
                lock.commit()
                if config().demo and config().outbound_email_enabled and mail is None:
                    time.sleep(0.5)
                    continue
                tick = now()
                job = ready[0] if ready else claim(tick, busy_scope=busy)
                if not job:
                    time.sleep(max(0, min(0.5 if config().demo else 1, poll - time.monotonic())))
                elif job.kind == "reply":
                    busy = job.reply_scope
                    pending = replies.submit(process_reply, job, now())
                elif job.kind == "remind":
                    process_reminder(job, tick, mail)
                else:
                    process_deadline(job, tick)
        finally:
            replies.shutdown(wait=True)
            if not lock.invalidated:
                lock.execute(
                    text("SELECT pg_advisory_unlock(hashtext(:name))"),
                    {"name": f"ledger-worker:{config().ledger_schema}"},
                )
            lock.commit()
            if client():
                try:
                    client().flush()
                except Exception as error:
                    log.warning("Observability flush failed (%s)", type(error).__name__)
