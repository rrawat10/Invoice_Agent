from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .gmail import IDS, Incoming
from .models import Association, Invoice, Job, Message
from .policy import TERMINAL, event


def matching_invoices(session: Session, incoming: Incoming) -> tuple[list[str], list[str]]:
    invoices = list(
        session.scalars(
            select(Invoice).where(
                Invoice.recipient == incoming.sender,
                Invoice.cycle_started <= incoming.at,
            )
        )
    )
    permitted = {invoice.id: invoice for invoice in invoices if invoice.status not in TERMINAL}
    if not permitted:
        return [], []
    thread_ids = set(
        session.scalars(
            select(Association.invoice_id)
            .join(Message)
            .where(
                Message.direction == "outbound",
                or_(Message.thread_id == incoming.thread_id, Message.rfc_id.in_(incoming.references)),
                Association.invoice_id.in_(permitted),
            )
        )
    )
    # Match an invoice number in authored content; quoted reminders can support a thread, not override it.
    authored = "\n".join(line for line in incoming.body.splitlines() if not line.lstrip().startswith(">"))
    exact = {part.upper() for part in IDS.findall(f"{incoming.subject}\n{authored}")} & permitted.keys()
    anchors = thread_ids or exact
    customers = {permitted[reference].customer_id for reference in anchors}
    if not customers:
        customers = {invoice.customer_id for invoice in permitted.values()}
    if len(customers) != 1:
        return [], []
    scope = sorted(invoice.id for invoice in permitted.values() if invoice.customer_id in customers)
    return scope, sorted((exact | thread_ids) & set(scope))


def persist_inbound(session: Session, incoming: Incoming, mailbox: str) -> bool:
    if session.get(Message, incoming.id):
        return False
    scope, matched = matching_invoices(session, incoming)
    if not scope:
        event(
            session,
            "agent_operation_failed",
            "A test reply could not be linked to a verified customer.",
            reason="Use an existing reminder thread or quote the intended invoice number.",
        )
        session.add(
            Message(
                id=incoming.id,
                thread_id=incoming.thread_id,
                rfc_id=incoming.rfc_id,
                sender=incoming.sender,
                recipient=mailbox,
                subject=incoming.subject,
                body=incoming.body,
                received_at=incoming.at,
                direction="inbound",
                attachments=incoming.attachments,
            )
        )
        return False
    source = Message(
        id=incoming.id,
        thread_id=incoming.thread_id,
        rfc_id=incoming.rfc_id,
        sender=incoming.sender,
        recipient=mailbox,
        subject=incoming.subject,
        body=incoming.body,
        received_at=incoming.at,
        direction="inbound",
        attachments=incoming.attachments,
        candidate_ids=scope,
    )
    session.add(source)
    session.flush()
    for invoice_id in matched:
        invoice = session.get_one(Invoice, invoice_id)
        if not invoice.response_at or incoming.at > invoice.response_at:
            invoice.response_at = incoming.at
            invoice.version += 1
        session.add(Association(message_id=incoming.id, invoice_id=invoice_id))
        event(session, "reply_received", "Received a customer reply.", actor="agent", invoice=invoice)
    session.add(Job(id=f"reply:{incoming.id}", kind="reply", message_id=incoming.id, due_at=incoming.at))
    return True
