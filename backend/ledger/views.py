from collections import defaultdict
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import IST, config
from .demotime import business_time
from .models import Association, Case, Event, Invoice, Job, Message, Payment, Promise, Run, Runtime, now
from .policy import allowed_actions, money, step_seconds


def stage_status(job: Job | None, invoice_status: str, enabled: bool) -> str:
    if job is None:
        return "cancelled"
    if job.state == "done":
        return "sent" if job.failure != "dry_run" else "simulated"
    if invoice_status == "chasing" and job.state in {"pending", "leased"}:
        return "scheduled" if enabled else "paused"
    if job.state == "failed":
        return "failed"
    return "paused" if invoice_status not in {"paid", "closed"} else "cancelled"


def invoice_views(session: Session, invoices: list[Invoice], state: Runtime) -> list[dict]:
    ids = [item.id for item in invoices]
    if not ids:
        return []
    jobs = defaultdict(list)
    for job in session.scalars(select(Job).where(Job.invoice_id.in_(ids)).order_by(Job.due_at, Job.id)):
        jobs[job.invoice_id].append(job)
    promises = {}
    for promise in session.scalars(
        select(Promise)
        .where(Promise.invoice_id.in_(ids))
        .order_by((Promise.state == "active").desc(), Promise.due_at.desc())
    ):
        promises.setdefault(promise.invoice_id, promise)
    values = []
    for invoice in invoices:
        history = jobs[invoice.id]
        current = [job for job in history if job.generation == invoice.generation]
        latest_cycle = max((job.generation for job in history if job.kind == "remind"), default=-1)
        stages = {job.step: job for job in history if job.kind == "remind" and job.generation == latest_cycle}
        promise = promises.get(invoice.id)
        next_job = next((job for job in current if job.state in {"pending", "leased"}), None)
        stage = next(
            (
                state.playbook[index]["name"]
                for index in reversed(range(len(state.playbook)))
                if index in stages and stages[index].state == "done"
            ),
            "—",
        )

        next_action = None
        if next_job:
            label = (
                state.playbook[next_job.step]["name"]
                if next_job.kind == "remind"
                else (
                    "Check payment commitment"
                    if next_job.kind == "promise"
                    else "Check final response window"
                )
            )
            next_action = {"label": label, "scheduledAt": next_job.due_at}
        values.append(
            {
                "id": invoice.id,
                "number": invoice.id,
                "customer": {
                    "id": invoice.customer_id,
                    "name": invoice.customer.name,
                    "contactName": invoice.customer.contact,
                    "email": invoice.recipient or invoice.customer.source_email,
                },
                "invoiceDate": invoice.invoice_date,
                "dueDate": invoice.due_date,
                "originalAmount": money(invoice.original),
                "outstandingAmount": money(invoice.balance),
                "daysOverdue": max(
                    0, (business_time(state, now()).astimezone(IST).date() - invoice.due_date).days
                ),
                "status": invoice.status,
                "stage": stage,
                "lastContactAt": invoice.contact_at,
                "nextAction": next_action,
                "stages": [
                    {
                        "id": str(item["step"]),
                        "label": item["name"],
                        "day": item["day"],
                        "state": stage_status(stages.get(index), invoice.status, state.enabled),
                        "at": stages[index].due_at if index in stages else None,
                    }
                    for index, item in enumerate(state.playbook)
                ],
                "paymentPromise": {
                    "id": promise.id,
                    "amount": money(promise.amount),
                    "dueAt": promise.due_at,
                    "state": promise.state,
                }
                if promise
                else None,
                "version": invoice.version,
            }
        )
    return values


def message_views(session: Session, messages: list[Message]) -> list[dict]:
    ids = [item.id for item in messages]
    links = defaultdict(list)
    if ids:
        for association in session.scalars(select(Association).where(Association.message_id.in_(ids))):
            links[association.message_id].append(association.invoice_id)
    return [
        {
            "id": item.id,
            "invoiceIds": sorted(links[item.id]),
            "direction": item.direction,
            "sender": item.sender,
            "recipient": item.recipient or None,
            "subject": item.subject,
            "body": item.body,
            "sentAt": item.received_at,
            "sourceRef": f"gmail/{item.id}",
            "attachments": item.attachments,
        }
        for item in messages
    ]


def case_views(session: Session, cases: list[Case]) -> list[dict]:
    ids = {item.message_id for item in cases if item.message_id}
    messages = {
        item["id"]: item
        for item in message_views(
            session, list(session.scalars(select(Message).where(Message.id.in_(ids)))) if ids else []
        )
    }
    values = []
    for item in cases:
        source = messages.get(item.message_id)
        values.append(
            {
                "id": item.id,
                "invoiceId": item.invoice_id,
                "reason": item.reason,
                "status": "resolved" if item.resolved_at else "open",
                "rationale": item.rationale,
                "sourceMessage": source,
                "extracted": item.extracted,
                "escalatedAt": item.escalated_at,
                "lastResponseAt": source["sentAt"] if source else None,
                "allowedActions": allowed_actions(item),
                "resolution": {"action": item.action, "note": item.note, "resolvedAt": item.resolved_at}
                if item.resolved_at
                else None,
                "version": item.version,
            }
        )
    return values


def event_views(session: Session, invoice_id: str | None = None) -> list[dict]:
    query = (
        select(Event, Invoice, Run)
        .outerjoin(Invoice, Event.invoice_id == Invoice.id)
        .outerjoin(Run, Event.run_id == Run.id)
        .order_by(Event.at.desc(), Event.id.desc())
        .limit(500)
    )
    if invoice_id:
        query = query.where(Event.invoice_id == invoice_id)
    values = []
    for item, invoice, run in session.execute(query):
        output = {
            "id": item.id,
            "type": item.type,
            "at": item.at,
            "actor": item.actor,
            "description": item.description,
        }
        if invoice:
            output.update(invoiceId=invoice.id, invoiceNumber=invoice.id, customerName=invoice.customer.name)
        if item.reason:
            output["reason"] = item.reason
        if item.before:
            output.update(previousState=item.before, newState=item.after)
        if run:
            detail = run_detail(run)
            output["agentRun"] = detail
        values.append(output)
    return values


def settings_view(state: Runtime) -> dict:
    return {
        "demo": config().demo,
        "version": state.version,
        "timing": state.timing,
        "secondsPerDay": state.seconds_per_day,
        "graceDays": state.grace_days,
        "emailMode": "real" if config().outbound_email_enabled else "dry_run",
        "playbook": [
            {"id": str(step["step"]), "label": step["name"], "day": step["day"]} for step in state.playbook
        ],
        "schedule": [
            {"id": str(step["step"]), "delaySeconds": step_seconds(state, step["day"])}
            for step in state.playbook
        ],
        "authorizedRecipients": sorted(config().recipients),
        "canEdit": not config().demo,
        "model": config().model_name,
        "fallback": config().model_fallback or None,
    }


def agent_view(state: Runtime) -> dict:
    recent = state.worker_at is not None and state.worker_at > now() - timedelta(minutes=5)
    return {
        "processing": ("running" if recent else "failed") if state.enabled else "paused",
        "mailbox": state.mailbox,
        "lastSyncAt": state.sync_at,
        "canStart": not state.enabled,
        "canPause": state.enabled,
    }


def run_detail(run: Run):
    detail = {
        "id": run.id,
        "trigger": "local_demo" if (run.telemetry or {}).get("localInjection") else "gmail_reply",
        "status": run.state,
        "startedAt": run.started_at,
        "finishedAt": run.finished_at,
    }
    expected = config().langfuse_base_url.rstrip("/")
    if (
        run.trace_id
        and run.trace_url
        and expected.startswith("https://")
        and run.trace_url.startswith(expected + "/")
    ):
        detail.update(traceId=run.trace_id, traceUrl=run.trace_url)
    return detail


def run_views(session: Session):
    # Associations are many-to-many. Only the run table determines row cardinality.
    links = defaultdict(list)
    for message_id, number in session.execute(
        select(Association.message_id, Invoice.id)
        .join(Invoice, Association.invoice_id == Invoice.id)
        .join(Run, Run.message_id == Association.message_id)
        .distinct()
    ):
        links[message_id].append(number)
    actions = defaultdict(list)
    for item in session.scalars(select(Event).where(Event.run_id.is_not(None)).order_by(Event.at)):
        actions[item.run_id].append(
            {"type": item.type, "description": item.description, "reason": item.reason}
        )
    return [
        {
            **run_detail(run),
            "invoiceIds": sorted(links[run.message_id]),
            "usage": run.telemetry,
            "actions": actions[run.id],
            "receivedAt": received,
        }
        for run, received in session.execute(
            select(Run, Message.received_at)
            .join(Message, Run.message_id == Message.id)
            .order_by(Run.started_at.desc())
        )
    ]


def operations(session: Session):
    from sqlalchemy import func

    from .models import Delivery
    from .policy import runtime

    clock = now()
    confirmed, closing, due, uncertain = session.execute(
        select(
            select(func.sum(Payment.amount)).scalar_subquery(),
            select(func.sum(Invoice.balance)).where(Invoice.status == "closed").scalar_subquery(),
            select(func.count(Job.id))
            .where(Job.state.in_(["pending", "leased"]), Job.due_at <= clock)
            .scalar_subquery(),
            select(func.count(Delivery.id))
            .where(Delivery.state.in_(["uncertain", "sending", "rejected"]))
            .scalar_subquery(),
        )
    ).one()
    state = runtime(session)
    return {
        "verified": money(confirmed or 0),
        "closedUnpaid": money(closing or 0),
        "due": due,
        "deliveryIssues": uncertain,
        "heartbeat": state.worker_at,
        "model": config().model_name,
        "fallback": config().model_fallback or None,
        "unmatched": [
            {"id": m.id, "at": m.received_at, "subject": m.subject, "body": m.body[:2000]}
            for m in session.scalars(
                select(Message)
                .where(
                    Message.direction == "inbound",
                    ~select(Association.invoice_id).where(Association.message_id == Message.id).exists(),
                )
                .order_by(Message.received_at.desc())
                .limit(50)
            )
        ],
    }
