"""Deterministic production guardrail checks. These never count as live inference."""

from datetime import timedelta

import pytest
from pydantic import ValidationError
from sqlalchemy import select
from test_collection import FakeReplyModel, activate, decision, inbound, web  # noqa: F401

from ledger.agent import scoped_decision
from ledger.config import sessions
from ledger.models import Case, Invoice, Job, Payment, Promise, now
from ledger.policy import Decision, Intake, PolicyError, allowed_actions
from ledger.worker import claim, process_reply


def interpret(*items):
    return Decision.model_validate({"proposals": list(items)})


def test_agent_cannot_mix_a_receipt_and_an_unreconciled_residual():
    with pytest.raises(ValidationError):
        interpret(
            decision("payment_claim", "We sent 230 today", claimed_amount=230),
            decision(
                "promise",
                "We will settle the residue next week",
                installments=[{"due_date": "2030-03-09", "full_balance": True}],
            ),
        )


def test_unquoted_claim_amount_never_survives_structured_validation():
    with pytest.raises(ValidationError):
        interpret(decision("payment_claim", "The remittance was sent.", claimed_amount="993.10"))


def test_financial_qualification_cannot_expand_the_thread():
    rights = Intake("m", {"INV-1": 2, "INV-2": 1}, ("INV-1",))
    unclear = decision("other", "The remaining documents may cover more items.", uncertainty="scope")
    unclear["invoice_ids"].append("INV-2")
    result = scoped_decision(rights, interpret(unclear))
    assert [(p.kind, p.invoice_ids) for p in result.proposals] == [
        ("other", ["INV-1"]),
        ("ambiguous", ["INV-1"]),
    ]
    unclear["invoice_ids"].append("INV-3")
    with pytest.raises(PolicyError):
        scoped_decision(rights, interpret(unclear))


def test_irreconcilable_installment_pauses_reminders_for_review(web):  # noqa: F811
    activate(web)
    quote = "I will pay 4000 tomorrow."
    assert inbound(quote)
    anchor = now()
    answer = decision(
        "promise",
        quote,
        installments=[{"due_date": (anchor + timedelta(days=1)).date().isoformat(), "amount": 4000}],
    )
    process_reply(claim(anchor), anchor, model=FakeReplyModel(answer=[answer]))
    with sessions()() as db:
        assert db.scalar(select(Case.reason)) == "dispute"
        assert db.scalar(select(Promise)) is None
        assert db.scalar(select(Job).where(Job.kind == "remind", Job.state == "pending")) is None


def test_unallocated_claim_cannot_verify_an_entire_invoice(web):  # noqa: F811
    activate(web)
    quote = "We sent one total for the account; the breakdown follows."
    assert inbound(quote)
    clock = now()
    process_reply(
        claim(clock),
        clock,
        model=FakeReplyModel(answer=[decision("payment_claim", quote, allocation="pooled")]),
    )
    with sessions()() as db:
        case = db.scalars(select(Case)).one()
        assert "confirm_payment" not in allowed_actions(case)
        assert db.get_one(Invoice, "INV-1").balance == 100500
        assert db.scalar(select(Payment)) is None


@pytest.mark.parametrize("field,value", [("allocation", "pooled"), ("routing", "retire")])
def test_unrelated_attributes_are_rejected(field, value):
    with pytest.raises(ValidationError):
        interpret(decision("dispute", "We contest the count.", **{field: value}))


@pytest.mark.parametrize(
    ("quote", "amount", "pooled"),
    [
        ("I sent 450.55 for the account.", "450.55", True),
        ("I sent 450.55 against INV-1.", "450.55", False),
        ("I sent 1005 for the reminder.", "1005", False),
        ("We deducted 5% and transferred 954.75.", "954.75", False),
    ],
)
def test_reconcile_only_within_a_verified_account(quote, amount, pooled):
    scope = Intake("msg", {"INV-1": 3, "INV-2": 1}, ("INV-1",), {"INV-1": 100500, "INV-2": 225000})
    extraction = interpret(decision("payment_claim", quote, claimed_amount=amount))
    answer = scoped_decision(scope, extraction)
    assert (answer.proposals[0].allocation == "pooled") == pooled
    assert answer.proposals[0].invoice_ids == (["INV-1", "INV-2"] if pooled else ["INV-1"])
    assert sum(a.kind == "payment_claim" for a in answer.proposals) == 1


def test_separate_cash_allocations_stay_separate():
    scope = Intake("msg", {"INV-1": 3, "INV-2": 1}, ("INV-1",), {"INV-1": 120050, "INV-2": 480000})
    a = decision("payment_claim", "Paid 230", claimed_amount=230)
    b = decision("payment_claim", "Transferred 70", claimed_amount=70)
    b["invoice_ids"] = ["INV-2"]
    assert scoped_decision(scope, interpret(a, b)) == interpret(a, b)


def test_tools_reject_unverified_ids_before_accessing_database():
    from ledger.agent import Context, tools_for

    context = Context(Intake("r", {"INV-1": 7}, ("INV-1",)), {}, "mail", ["INV-1"])
    for tool in tools_for(context):
        result = tool.invoke({"invoice_id": "INV-404"})
        first = result[0] if isinstance(result, list) else result
        assert list(first) == ["error"]


def test_duplicate_decisions_cannot_create_duplicate_commitments(web):  # noqa: F811
    activate(web)
    body = "I will settle tomorrow."
    assert inbound(body)
    clock = now()
    plan = decision(
        "promise",
        body,
        installments=[{"due_date": (clock + timedelta(days=1)).date().isoformat(), "full_balance": True}],
    )
    process_reply(claim(clock), clock, model=FakeReplyModel(answer=[plan, plan]))
    with sessions()() as db:
        assert db.scalar(select(Promise)) is None
        assert db.get_one(Invoice, "INV-1").balance == 100500


def test_date_plan_escalates_when_obligation_expires(web):  # noqa: F811
    from ledger.worker import process_deadline

    activate(web)
    quote = "I will pay the entire balance tomorrow."
    assert inbound(quote)
    t = now()
    p = decision(
        "promise",
        quote,
        installments=[{"due_date": (t + timedelta(days=1)).date().isoformat(), "full_balance": True}],
    )
    process_reply(claim(t), t, model=FakeReplyModel(answer=[p]))
    with sessions()() as db:
        due = db.scalars(select(Promise.due_at)).one()
    assert claim(due - timedelta(seconds=1)) is None
    job = claim(due + timedelta(seconds=1))
    assert job.kind == "promise"
    process_deadline(job, due + timedelta(seconds=1))
    with sessions()() as db:
        assert db.scalar(select(Case.reason)) == "missed_promise"
        assert db.scalar(select(Payment)) is None


def test_explicit_remittance_attribution_must_be_in_the_customer_quote():
    text = "I sent 60 towards our latest reminder."
    assertion = decision("payment_claim", text, claimed_amount=60, attribution="towards our latest reminder")
    intake = Intake("incoming", {"INV-1": 1, "INV-2": 1}, ("INV-1",), {"INV-1": 60000, "INV-2": 112000})
    result = scoped_decision(intake, interpret(assertion))
    assert result.proposals[0].invoice_ids == ["INV-1"]
    with pytest.raises(ValidationError):
        interpret({**assertion, "attribution": "apply it to every invoice"})
    with pytest.raises(PolicyError):
        scoped_decision(
            Intake("incoming", {"INV-1": 1}, ("INV-1",), {"INV-1": 60000, "INV-2": 1}),
            interpret(decision("payment_claim", "Paid 300", claimed_amount=300)),
        )


def test_duplicate_reply_decision_cannot_credit_or_close_an_invoice(web):  # noqa: F811
    activate(web)
    assert inbound("Sent the amount. Please check.")
    t = now()
    job = claim(t)
    model = FakeReplyModel(answer=[decision("payment_claim", "Sent the amount")])
    process_reply(job, t, model=model)
    count = model.calls
    process_reply(job, t + timedelta(seconds=7), model=model)
    assert model.calls == count
    with sessions()() as db:
        assert len(list(db.scalars(select(Case)))) == 1
        assert db.scalar(select(Payment)) is None
        assert db.get_one(Invoice, "INV-1").balance == 100500


def test_inbound_deduction_review_retains_invoice_scope():
    transfer = "We paid 910 on the fee."
    partial = decision("payment_claim", transfer, claimed_amount=910)
    scope = Intake("m", {"INV-1": 1}, ("INV-1",), {"INV-1": 99000})
    assert scoped_decision(scope, interpret(partial)).proposals[0].invoice_ids == ["INV-1"]


def test_authorized_account_guard_does_not_discard_firm_secondary_scope():
    scope = Intake("msg", {"INV-1": 1, "INV-2": 1}, ("INV-1",))
    update = decision("other", "We are checking the receipt")
    contested = decision("dispute", "The second invoice includes charges for another shipment.")
    contested["invoice_ids"] = ["INV-2"]
    result = scoped_decision(scope, interpret(update, contested))
    assert {(p.kind, tuple(p.invoice_ids)) for p in result.proposals} == {
        ("other", ("INV-1",)),
        ("dispute", ("INV-2",)),
    }
