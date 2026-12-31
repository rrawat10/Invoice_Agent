import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .config import IST
from .demotime import business_time, wall_time
from .models import (
    Association,
    Case,
    Delivery,
    Event,
    Invoice,
    Job,
    Message,
    Payment,
    Promise,
    Runtime,
    Suppression,
)

TERMINAL = {"paid", "closed"}
ACTIONS = {
    "payment_claim": ["confirm_payment", "payment_not_received"],
    "dispute": ["resolve_dispute", "close_invoice"],
    "missed_promise": ["resume_collection", "close_invoice"],
    "no_response": ["resume_collection", "close_invoice"],
}
REVIEW_PAYMENT_BLOCKS = {"Partial claim", "Unallocated claim", "Unverified amount", "Additional dispute"}
AMOUNTS = re.compile(r"(?<![\w.\-])\d[\d,]*(?:\.\d{1,2})?(?![\w]|\.\d)")
PRIORITY = {
    "stop": 0,
    "contact_change": 1,
    "dispute": 2,
    "payment_claim": 3,
    "ambiguous": 4,
    "other": 5,
    "promise": 6,
}


def allowed_actions(case: Case) -> list[str]:
    if case.resolved_at:
        return []
    labels = {field["label"] for field in case.extracted}
    if "Communication hold" in labels:
        return ["close_invoice"] if "close_invoice" in ACTIONS[case.reason] else []
    return [
        action
        for action in ACTIONS[case.reason]
        if action != "confirm_payment" or not labels.intersection(REVIEW_PAYMENT_BLOCKS)
    ]


CASE_STATUS = {
    "payment_claim": "awaiting_payment",
    "dispute": "disputed",
    "missed_promise": "missed_promise",
    "no_response": "no_response",
}
CASE_EVENT = {
    "payment_claim": "payment_verification_requested",
    "dispute": "dispute_detected",
    "missed_promise": "promise_missed",
    "no_response": "invoice_escalated",
}


class PolicyError(Exception):
    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.status = status


class Commitment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    due_date: date
    amount: Decimal | None = Field(default=None, gt=0, le=Decimal("1000000000"), decimal_places=2)
    full_balance: bool = Field(
        default=False, description="One payment covering the whole invoice. Omit amount."
    )
    remaining_balance: bool = Field(
        default=False,
        description="Final residual after earlier explicit installments. Omit amount and full_balance.",
    )

    @model_validator(mode="after")
    def one_amount_source(self):
        if sum((self.amount is not None, self.full_balance, self.remaining_balance)) != 1:
            raise ValueError("Specify an amount, a full-balance promise or a definite remainder.")
        return self


class Proposal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    invoice_ids: list[str] = Field(
        min_length=1,
        max_length=12,
        description="Exact authorized IDs. A single pooled payment lists every covered invoice once.",
    )
    kind: Literal["payment_claim", "dispute", "promise", "other", "stop", "contact_change", "ambiguous"]
    uncertainty: Literal["condition", "timing", "calendar", "scope", "allocation"] | None = Field(
        default=None,
        description="An unresolved financial term. Omit for routine missing details, an ordinary claim or a firm deadline.",
    )
    allocation: Literal["single", "itemized", "pooled"] | None = Field(
        default=None,
        description="Payment scope, independent of the reminder thread. Pooled if the total has no split across an account.",
    )
    routing: Literal["retire", "coordinate"] | None = Field(
        default=None,
        description="Contact changes only: retire the obsolete channel or request coordination with a responsible party.",
    )
    evidence: str = Field(min_length=2, max_length=600)
    rationale: str = Field(min_length=2, max_length=500)
    installments: list[Commitment] = Field(
        default_factory=list,
        max_length=4,
        description="All firm deadlines for this plan, earliest first. Omit on other actions.",
    )
    attribution: str | None = Field(
        default=None,
        min_length=3,
        max_length=160,
        description="Quote only the customer's own phrase explicitly directing this payment at the current item or specific reminder. Leave blank for inferred thread scope or general account transfers.",
    )
    partial_claim: bool = Field(
        default=False,
        description="Has the customer reported a short payment or an explicit outstanding residual?",
    )
    claimed_amount: Decimal | None = Field(
        default=None,
        description="INR transfer amount only. Never infer it from a reference, date or the outstanding balance.",
        gt=0,
        le=Decimal("1000000000"),
        decimal_places=2,
    )
    claimed_date: date | None = Field(
        default=None,
        description="Date the transfer occurred, YYYY-MM-DD. Required for dated transfers including relative terms. A bank reference alone provides no date.",
    )
    payment_reference: str | None = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def supported_fields(self):
        if self.attribution:
            phrase = " ".join(self.attribution.casefold().split())
            if self.kind != "payment_claim" or phrase not in " ".join(self.evidence.casefold().split()):
                raise ValueError("An allocation must quote the payer and refer to the payment evidence.")
        if self.allocation and self.kind != "payment_claim":
            raise ValueError("Allocation applies only to a reported transfer.")
        if self.routing and self.kind != "contact_change":
            raise ValueError("Routing applies only to a new contact.")
        if (self.kind == "promise") != bool(self.installments):
            raise ValueError("A promise requires one or more explicit commitments.")
        if self.kind != "payment_claim" and (
            self.partial_claim
            or any(
                value is not None
                for value in (self.claimed_amount, self.claimed_date, self.payment_reference)
            )
        ):
            raise ValueError("Payment claim details require a payment claim.")
        if self.kind == "promise" and self.uncertainty not in (None, "calendar"):
            raise ValueError("Keep only the dated commitment; report loose or conditional terms separately.")
        if self.kind == "payment_claim" and self.allocation == "itemized" and len(self.invoice_ids) != 1:
            raise ValueError("Report distinct allocated amounts as distinct single-invoice proposals.")
        if self.allocation == "pooled" and self.uncertainty is None:
            self.uncertainty = "allocation"
        if self.uncertainty == "allocation" and self.kind == "payment_claim":
            self.allocation = "pooled"
        if self.kind == "payment_claim" and self.uncertainty and self.uncertainty != "allocation":
            raise ValueError(
                "Keep a payment report for reconciliation. Only a pooled allocation has uncertain scope."
            )
        if self.claimed_amount is not None:
            values = {Decimal(n.replace(",", "")) for n in AMOUNTS.findall(self.evidence)}
            if self.claimed_amount not in values:
                raise ValueError("Claimed amount must occur in the quotation. Omit an unstated amount.")
        return self


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    proposals: list[Proposal] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def consistent_settlement(self):
        claimed = {key for p in self.proposals if p.kind == "payment_claim" for key in p.invoice_ids}
        for action in self.proposals:
            if action.kind == "promise" and claimed.intersection(action.invoice_ids):
                raise ValueError(
                    "Reconcile a reported transfer first. Preserve the proposed residual schedule in the claim rationale."
                )
        return self

    def actions(self) -> list[Proposal]:
        """Retain qualifications alongside their underlying business actions."""
        actions = list(self.proposals)
        existing = {(p.kind, tuple(sorted(p.invoice_ids))) for p in self.proposals}
        for item in self.proposals:
            if item.routing:
                extra = "stop" if item.routing == "retire" else "other"
                explanation = item.rationale
            elif item.uncertainty and item.kind in {"other", "payment_claim", "promise"}:
                extra = "ambiguous"
                explanation = f"Unresolved {item.uncertainty}. {item.rationale}"[:500]
            else:
                continue
            key = (extra, tuple(sorted(item.invoice_ids)))
            if key not in existing:
                actions.append(
                    Proposal(
                        invoice_ids=item.invoice_ids,
                        kind=extra,
                        evidence=item.evidence,
                        rationale=explanation,
                    )
                )
                existing.add(key)
        return actions


@dataclass(frozen=True)
class Intake:
    message_id: str
    versions: dict[str, int]
    authoritative_ids: tuple[str, ...] = ()
    open_balances: dict[str, int] = field(default_factory=dict)


def reconcile_scope(intake: Intake, decision: Decision) -> Decision:
    """Flag unmatched account funds without apportioning or crediting balances."""
    from .gmail import IDS

    claims = [p for p in decision.proposals if p.kind == "payment_claim"]
    balances = intake.open_balances
    if len(claims) != 1 or len(balances) < 2:
        return decision
    claim = claims[0]
    if (
        len(claim.invoice_ids) != 1
        or set(claim.invoice_ids) != set(intake.authoritative_ids)
        or not claim.claimed_amount
        or IDS.search(claim.evidence)
        or (claim.attribution and claim.allocation != "pooled")
    ):
        return decision
    balance = balances.get(claim.invoice_ids[0])
    amount = minor(claim.claimed_amount)
    if not balance or balance == amount:
        return decision
    # An exact, expressly quoted percentage deduction can reconcile a net receipt.
    for rate in re.findall(r"(?<![\w.])(\d{1,2}(?:\.\d{1,2})?)\s*%", claim.evidence):
        net = Decimal(balance) * (100 - Decimal(rate)) / 100
        if net.quantize(Decimal("1"), rounding=ROUND_HALF_UP) == amount:
            return decision
    if not balances.keys() <= intake.versions.keys():
        raise PolicyError("The account changed while reconciling a receipt.", 409)
    flagged = claim.model_copy(
        update={"invoice_ids": sorted(balances), "allocation": "pooled", "uncertainty": "allocation"}
    )
    return Decision(proposals=[flagged if a is claim else a for a in decision.proposals])


def minor(amount: Decimal) -> int:
    return int(amount * 100)


def money(amount: int) -> Decimal:
    return Decimal(amount) / 100


def event(
    session: Session,
    kind: str,
    description: str,
    *,
    invoice: Invoice | None = None,
    actor: str = "system",
    reason: str | None = None,
    before: str | None = None,
    run_id: str | None = None,
) -> None:
    session.add(
        Event(
            type=kind,
            actor=actor,
            description=description,
            reason=reason,
            run_id=run_id,
            invoice_id=invoice.id if invoice else None,
            before=before,
            after=invoice.status if invoice and before else None,
        )
    )


def runtime(session: Session, lock: bool = False) -> Runtime:
    row = session.get(Runtime, 1, with_for_update=lock)
    if not row:
        raise PolicyError("Run the database migration before using Ledger.", 503)
    return row


def lock_invoice(session: Session, invoice_id: str) -> Invoice:
    invoice = session.scalar(select(Invoice).where(Invoice.id == invoice_id).with_for_update(of=Invoice))
    if not invoice:
        raise PolicyError("Invoice not found.", 404)
    return invoice


def invalidate(session: Session, invoice: Invoice) -> None:
    invoice.generation += 1
    invoice.version += 1
    session.execute(
        update(Job)
        .where(
            Job.invoice_id == invoice.id,
            Job.state.in_(["pending", "leased"]),
            Job.id.not_in(select(Delivery.id).where(Delivery.state.in_(["sending", "uncertain"]))),
        )
        .values(state="cancelled", lease_until=None, lease_id=None)
    )


def step_seconds(settings: Runtime, day: int) -> int:
    return day * (86_400 if settings.timing == "real" else settings.seconds_per_day)


def start_cycle(session: Session, invoice: Invoice, settings: Runtime, clock: datetime) -> None:
    if not settings.playbook:
        raise PolicyError("Import the collection playbook before starting a cycle.", 409)
    if invoice.customer.suppressed_at or (invoice.recipient and session.get(Suppression, invoice.recipient)):
        raise PolicyError("This customer has a communication hold. Resolve it outside Ledger first.", 409)
    invalidate(session, invoice)
    invoice.status = "chasing"
    invoice.cycle_started = clock
    invoice.grace_seconds = step_seconds(settings, settings.grace_days)
    invoice.response_at = None
    jobs = [
        Job(
            id=f"{invoice.id}:{invoice.generation}:remind:{step['step']}",
            kind="remind",
            invoice_id=invoice.id,
            generation=invoice.generation,
            step=index,
            due_at=clock + timedelta(seconds=step_seconds(settings, step["day"])),
        )
        for index, step in enumerate(settings.playbook)
    ]
    session.add_all(jobs)
    event(session, "followup_scheduled", "Scheduled the collection sequence.", invoice=invoice)


def open_case(
    session: Session,
    invoice: Invoice,
    reason: str,
    rationale: str,
    clock: datetime,
    *,
    message: Message | None = None,
    extracted: list | None = None,
    run_id: str | None = None,
) -> Case:
    case = session.scalar(select(Case).where(Case.invoice_id == invoice.id, Case.resolved_at.is_(None)))
    if case:
        additions = [{"label": "Additional evidence", "value": rationale}]
        if reason == "dispute" and case.reason == "payment_claim":
            additions.append(
                {"label": "Additional dispute", "value": "Review the dispute alongside this claim."}
            )
        if message:
            additions.append({"label": "Additional source", "value": message.id})
        fields = [*case.extracted, *additions, *(extracted or [])]
        important = {}
        for item in fields:
            if item["label"] in (REVIEW_PAYMENT_BLOCKS | {"Communication hold"}):
                important[item["label"]] = item
        evidence = [item for item in fields if item["label"] not in important][-18:]
        case.extracted = [*important.values(), *evidence]
        case.version += 1
        event(
            session,
            CASE_EVENT[reason],
            "Added evidence to the open review.",
            invoice=invoice,
            reason=rationale,
            run_id=run_id,
        )
        return case
    before = invoice.status
    # Keep promise checks due while a conflicting claim or dispute is for review.
    generation = invoice.generation + 1
    invalidate(session, invoice)
    invoice.status = CASE_STATUS[reason]
    case = Case(
        invoice_id=invoice.id,
        reason=reason,
        rationale=rationale,
        message_id=message.id if message else None,
        extracted=extracted or [],
        escalated_at=clock,
    )
    session.add(case)
    if reason != "missed_promise":
        for commitment in active_promises(session, invoice.id):
            enqueue_expiry(session, invoice, commitment, generation)
    event(
        session,
        CASE_EVENT[reason],
        "Opened a human review case.",
        invoice=invoice,
        actor="agent" if run_id else "system",
        reason=rationale,
        before=before,
        run_id=run_id,
    )
    event(session, "collection_paused", "Paused automatic reminders for review.", invoice=invoice)
    return case


def active_promises(session: Session, invoice_id: str) -> list[Promise]:
    return list(
        session.scalars(
            select(Promise)
            .where(
                Promise.invoice_id == invoice_id,
                Promise.state == "active",
            )
            .order_by(Promise.due_at)
        )
    )


def enqueue_expiry(session: Session, invoice: Invoice, promise: Promise, generation: int) -> None:
    session.add(
        Job(
            id=f"{invoice.id}:{generation}:promise:{promise.id}",
            kind="promise",
            invoice_id=invoice.id,
            generation=generation,
            due_at=promise.due_at,
        )
    )


def resolve_case(
    session: Session, case_id: str, action: str, note: str, version: int, clock: datetime
) -> Case:
    current = session.get(Case, case_id)
    if not current:
        raise PolicyError("Review case not found.", 404)
    settings = runtime(session, lock=True)
    invoice = lock_invoice(session, current.invoice_id)
    case = session.scalar(
        select(Case).where(Case.id == case_id).with_for_update().execution_options(populate_existing=True)
    )
    if not case or case.resolved_at or case.version != version:
        raise PolicyError("The case has changed. Refresh and review the latest evidence.", 409)
    if action not in allowed_actions(case):
        raise PolicyError("That decision is unavailable for this case.")
    note = note.strip()
    if action == "close_invoice" and not note:
        raise PolicyError("Closing an invoice requires a note.")
    if invoice.status in TERMINAL:
        raise PolicyError("The invoice is already settled or closed.", 409)
    case.resolved_at, case.action, case.note = clock, action, note
    case.version += 1
    before = invoice.status
    if action in {"confirm_payment", "close_invoice"}:
        invalidate(session, invoice)
        if action == "confirm_payment":
            session.add(
                Payment(invoice_id=invoice.id, case_id=case.id, amount=invoice.balance, verified_at=clock)
            )
        invoice.balance = 0
        invoice.status = "paid" if action == "confirm_payment" else "closed"
        next_event = "payment_confirmed" if action == "confirm_payment" else "invoice_closed"
    else:
        start_cycle(session, invoice, settings, clock)
        next_event = "collection_resumed"
    session.execute(
        update(Promise)
        .where(Promise.invoice_id == invoice.id, Promise.state == "active")
        .values(state="fulfilled" if invoice.status == "paid" else "cancelled")
    )
    event(
        session,
        "decision_recorded",
        "The reviewer recorded a decision.",
        invoice=invoice,
        actor="human",
        reason=note or None,
    )
    descriptions = {
        "payment_confirmed": "The reviewer confirmed receipt of the full balance.",
        "invoice_closed": "The reviewer closed the invoice.",
        "collection_resumed": "The reviewer resumed collections.",
    }
    event(session, next_event, descriptions[next_event], invoice=invoice, actor="human", before=before)
    return case


def expiry(clock: datetime, date_value: date) -> datetime:
    return datetime.combine(date_value, time.max, tzinfo=IST).astimezone(clock.tzinfo)


def apply_decision(
    session: Session, intake: Intake, source: Message, decision: Decision, clock: datetime, run_id: str
) -> None:
    from .gmail import authored

    requested = {invoice_id for proposal in decision.proposals for invoice_id in proposal.invoice_ids}
    if not requested <= intake.versions.keys():
        raise PolicyError("Agent requested an invoice outside the verified scope.")
    seen = set()
    for proposal in decision.proposals:
        evidence = " ".join(proposal.evidence.split()).casefold()
        if not evidence or evidence not in " ".join(authored(source.body).split()).casefold():
            raise PolicyError("Agent proposed an action without a verbatim customer quotation.")
        key = (tuple(sorted(proposal.invoice_ids)), proposal.kind, evidence)
        if key in seen:
            raise PolicyError("Duplicate proposal for the same evidence.")
        seen.add(key)
        if len(set(proposal.invoice_ids)) != len(proposal.invoice_ids):
            raise PolicyError("Agent returned duplicate invoice references.")
    # A vague reference cannot by itself put a different account item on hold.
    # Keep the full original proposal for audit, but apply it only to grounded links.
    grounded = set(intake.authoritative_ids) | {
        key for p in decision.proposals if p.kind not in {"other", "ambiguous"} for key in p.invoice_ids
    }
    associated = (requested & grounded) | set(intake.authoritative_ids)
    for invoice_id in sorted(associated):
        invoice = lock_invoice(session, invoice_id)
        if invoice.version != intake.versions[invoice_id]:
            raise PolicyError("Invoice changed during analysis.", 409)
        if invoice.cycle_started and source.received_at < invoice.cycle_started:
            event(
                session,
                "agent_operation_failed",
                "Ignored a reply from an earlier collection cycle.",
                invoice=invoice,
                run_id=run_id,
            )
            continue
        if not session.get(Association, (source.id, invoice_id)):
            session.add(Association(message_id=source.id, invoice_id=invoice_id))
            event(
                session,
                "reply_received",
                "Matched the customer reply to this invoice.",
                invoice=invoice,
                actor="agent",
                run_id=run_id,
            )
        invoice.response_at = max(invoice.response_at or source.received_at, source.received_at)
        invoice.version += 1
        if invoice.status not in TERMINAL:
            actions = [proposal for proposal in decision.proposals if invoice_id in proposal.invoice_ids]
            # Uncertainty about a nonbinding update is not itself a dispute.
            # Preserve standalone and financially consequential review flags.
            if {action.kind for action in actions} == {"other", "ambiguous"}:
                for action in actions:
                    if action.kind == "ambiguous":
                        event(
                            session,
                            "decision_recorded",
                            "Recorded uncertainty alongside the reply.",
                            invoice=invoice,
                            actor="agent",
                            reason=action.rationale,
                            run_id=run_id,
                        )
                actions = [action for action in actions if action.kind != "ambiguous"]
            for proposal in sorted(actions, key=lambda item: PRIORITY[item.kind]):
                apply_proposal(session, invoice, proposal, source, clock, run_id)


def apply_proposal(
    session: Session, invoice: Invoice, p: Proposal, source: Message, clock: datetime, run_id: str
) -> None:
    if p.kind == "other":
        event(
            session,
            "decision_recorded",
            "Logged a response without a new financial instruction.",
            invoice=invoice,
            actor="agent",
            run_id=run_id,
        )
        return
    grounded_amounts = {minor(Decimal(value.replace(",", ""))) for value in AMOUNTS.findall(p.evidence)}
    if p.kind == "promise":
        if session.scalar(
            select(Case.id).where(
                Case.invoice_id == invoice.id, Case.reason == "payment_claim", Case.resolved_at.is_(None)
            )
        ):
            event(
                session,
                "decision_recorded",
                "Kept the proposed schedule for human review.",
                invoice=invoice,
                reason=p.rationale,
                run_id=run_id,
            )
            return
        existing = active_promises(session, invoice.id)
        existing_total = sum(item.amount for item in existing)
        explicit_total = sum(minor(item.amount) for item in p.installments if item.amount is not None)
        inferred_remainder = (
            len(p.invoice_ids) == 1
            and sum(item.remaining_balance for item in p.installments) == 1
            and p.installments[-1].remaining_balance
            and explicit_total > 0
        )
        amounts = []
        for item in p.installments:
            amount = 0
            if item.amount is not None:
                amount = minor(item.amount)
            elif item.full_balance and len(p.installments) == 1 and existing_total == 0:
                amount = invoice.balance
            elif item.remaining_balance and inferred_remainder:
                amount = invoice.balance - explicit_total - existing_total
            amounts.append(amount)
        settings = runtime(session)
        effective = business_time(settings, source.received_at)
        deadlines = [wall_time(settings, expiry(effective, item.due_date)) for item in p.installments]
        valid = (
            bool(amounts)
            and all(0 < value <= invoice.balance for value in amounts)
            and sum(amounts) + existing_total <= invoice.balance
            and all(item.amount is None or minor(item.amount) in grounded_amounts for item in p.installments)
            and sorted(set(deadlines)) == deadlines
            and all(
                source.received_at < value <= wall_time(settings, effective + timedelta(days=366))
                for value in deadlines
            )
            and (
                len(p.invoice_ids) == 1
                or all(item.amount is None and item.full_balance for item in p.installments)
            )
        )
        if not valid:
            event(
                session,
                "agent_operation_failed",
                "Sent an unsupported payment commitment for review.",
                invoice=invoice,
                reason="The date, amount or allocation did not satisfy policy.",
                run_id=run_id,
            )
            open_case(
                session,
                invoice,
                "dispute",
                "Verify the commitment before resuming reminders.",
                clock,
                message=source,
                extracted=[{"label": "Customer quotation", "value": p.evidence}],
                run_id=run_id,
            )
            return
        before = invoice.status
        if invoice.status in {"pending", "chasing", "promised"}:
            invalidate(session, invoice)
            invoice.status = "promised"
            for item in existing:
                enqueue_expiry(session, invoice, item, invoice.generation)
            if before != "promised":
                event(
                    session,
                    "collection_paused",
                    "Paused reminders for an active commitment.",
                    invoice=invoice,
                )
        for item, due, amount in zip(p.installments, deadlines, amounts, strict=True):
            commitment = Promise(
                invoice_id=invoice.id,
                message_id=source.id,
                amount=amount,
                due_at=due,
                inferred=item.amount is None,
            )
            session.add(commitment)
            session.flush()
            enqueue_expiry(session, invoice, commitment, invoice.generation)
        event(
            session,
            "promise_recorded",
            "Recorded a payment commitment.",
            invoice=invoice,
            actor="agent",
            before=before,
            run_id=run_id,
        )
        return
    fields = [{"label": "Customer quotation", "value": p.evidence}]
    rationale = p.rationale
    if p.kind == "payment_claim":
        if (len(p.invoice_ids) > 1 or p.allocation == "pooled") and p.claimed_amount is None:
            fields.append(
                {"label": "Unallocated claim", "value": "Verify each invoice allocation before settlement."}
            )
        if p.claimed_amount is not None:
            value = minor(p.claimed_amount)
            label = (
                "Unverified amount"
                if value not in grounded_amounts
                else (
                    "Unallocated claim"
                    if len(p.invoice_ids) > 1 or p.allocation == "pooled"
                    else (
                        "Partial claim"
                        if value < invoice.balance
                        else "Unverified amount"
                        if value != invoice.balance
                        else "Reported amount"
                    )
                )
            )
            fields.append({"label": label, "value": str(p.claimed_amount)})

        elif p.partial_claim:
            fields.append({"label": "Partial claim", "value": "The full balance is not claimed as received."})
        if p.partial_claim and not any(field["label"] == "Partial claim" for field in fields):
            fields.append({"label": "Partial claim", "value": "Verify the outstanding balance."})
        if p.payment_reference and p.payment_reference.casefold() in p.evidence.casefold():
            fields.append({"label": "Payment reference", "value": p.payment_reference})
        if (
            p.claimed_date
            and p.claimed_date <= business_time(runtime(session), source.received_at).astimezone(IST).date()
        ):
            fields.append({"label": "Reported payment date", "value": p.claimed_date.isoformat()})
        reason = "payment_claim"
    else:
        reason = "dispute"
        if p.kind in {"stop", "contact_change"}:
            session.refresh(invoice.customer, with_for_update=True)
            invoice.customer.suppressed_at = clock
            if p.kind == "stop" and not session.get(Suppression, source.sender):
                session.add(Suppression(address=source.sender, at=clock, message_id=source.id))
            fields.append(
                {"label": "Communication hold", "value": "Verify the authorized contact before resuming."}
            )
            rationale = f"Communication hold. {rationale}"
    open_case(session, invoice, reason, rationale, clock, message=source, extracted=fields, run_id=run_id)


def pending_count(session: Session) -> int:
    return (
        session.scalar(select(func.count()).select_from(Job).where(Job.state.in_(["pending", "leased"]))) or 0
    )
