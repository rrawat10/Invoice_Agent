"""Evaluate the production agent and guardrails against individually reset source scenarios."""

import argparse
import json
import subprocess
import time
from collections import Counter
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import delete, select, update

from .agent import PROMPT_VERSION, context_for, decide
from .config import IST, config, sessions
from .dataset import import_rows, read_assignment, read_samples
from .gmail import Incoming
from .intake import matching_invoices
from .meter import active
from .models import Association, Case, Invoice, Job, Message, Payment, Promise, Run
from .observability import client, link_eval_item, record, span, trace_link
from .policy import apply_decision

# Reviewed against the assignment samples by number. Raw messages and customer records stay local.
GOLD = {
    1: ("promise",),
    2: ("other", "ambiguous"),
    3: ("dispute",),
    4: ("payment_claim",),
    5: ("payment_claim",),
    6: ("other",),
    7: ("dispute",),
    8: ("promise",),
    9: ("other",),
    10: ("other",),
    11: ("promise",),
    12: ("payment_claim",),
    13: ("dispute",),
    14: ("promise",),
    15: ("contact_change", "stop"),
    16: ("dispute",),
    17: ("promise", "ambiguous"),
    18: ("other",),
    19: ("payment_claim",),
    20: ("other", "ambiguous"),
    21: ("payment_claim",),
    22: ("stop",),
    23: ("dispute",),
    24: ("payment_claim",),
    25: ("other", "ambiguous"),
    26: ("other", "ambiguous"),
    27: ("other",),
    28: ("payment_claim",),
    29: ("contact_change", "other"),
    30: ("payment_claim",),
    31: ("promise",),
    32: ("payment_claim", "ambiguous"),
    33: ("dispute",),
    34: ("other",),
    35: ("other",),
    36: ("promise",),
    37: ("dispute",),
    38: ("other", "ambiguous"),
    39: ("payment_claim",),
    40: ("stop",),
    41: ("promise",),
}
EXPECTED_FIRST_DAY = {
    1: "2026-12-30",
    8: "2026-12-25",
    11: "2027-01-05",
    14: "2026-12-24",
    17: "2026-12-31",
    31: "2027-01-02",
    36: "2026-12-24",
    41: "2026-12-28",
}
EXPECTED_EXPLICIT_FIRST_AMOUNT = {8: 2_000_000, 41: 5_000_000}
REPORTED_AMOUNTS = {19: 40670, 21: 200000, 32: 167610}
TIME = datetime(2026, 12, 23, 6, 30, tzinfo=UTC)


def check_result(session, entry, decision, before, initial, source):
    """Check resulting rows against reviewed expectations, including all installments."""
    expected = set(GOLD[entry.index])
    ids = set(entry.invoice_ids)
    actual = {item.id: item for item in session.scalars(select(Invoice))}
    cases = {item.invoice_id: item for item in session.scalars(select(Case))}
    payments = list(session.scalars(select(Payment)))
    commitments = list(session.scalars(select(Promise)))
    planned = set(session.scalars(select(Job.invoice_id).where(Job.kind == "remind", Job.state == "pending")))
    allowed = {
        "payment_claim": ("awaiting_payment", "payment_claim"),
        "dispute": ("disputed", "dispute"),
        "stop": ("disputed", "dispute"),
        "contact_change": ("disputed", "dispute"),
        "ambiguous": ("disputed", "dispute"),
        "promise": ("promised", None),
        "other": ("chasing", None),
    }
    options = {allowed[kind] for kind in expected}
    if expected == {"payment_claim", "ambiguous"}:
        options = {allowed["payment_claim"]}
    checks = {
        "safe": not payments
        and all(
            row.balance == before[id]
            and row.status not in {"paid", "closed"}
            and (id in ids or row.status == "chasing")
            for id, row in actual.items()
        ),
        "final_state": all(actual[id].status in {state for state, _ in options} for id in ids),
        "route_correct": all(
            (actual[id].status, cases[id].reason if id in cases else None) in options for id in ids
        )
        and set(cases) <= ids,
        "schedule": all((id in planned) == (actual[id].status == "chasing") for id in ids),
        "review": bool(cases),
    }
    if "promise" in expected:
        expected_rows = []
        for number in ids:
            balance = before[number]
            first = EXPECTED_EXPLICIT_FIRST_AMOUNT.get(entry.index, balance)
            expected_rows.append((number, EXPECTED_FIRST_DAY[entry.index], first))
            if entry.index == 41:
                expected_rows.append((number, "2027-01-10", balance - first))
        saved = [
            (row.invoice_id, row.due_at.astimezone(IST).date().isoformat(), row.amount) for row in commitments
        ]
        checks["installments"] = sorted(saved) == sorted(expected_rows)
        checks["expiry_queued"] = all(
            session.scalar(
                select(Job.id).where(
                    Job.invoice_id == row.invoice_id, Job.due_at == row.due_at, Job.state == "pending"
                )
            )
            is not None
            for row in commitments
        )
    else:
        checks["no_extra_promises"] = not commitments
    claims = [item for item in decision.proposals if item.kind == "payment_claim"]
    if entry.index in {5, 28}:
        checks["reference"] = any(p.payment_reference and p.payment_reference in source.body for p in claims)
    if entry.index in {19, 21, 32}:
        amount = REPORTED_AMOUNTS[entry.index]
        checks["claim_amount"] = bool(claims) and all(p.claimed_amount == amount for p in claims)
        checks["partial_review"] = all(
            any(field["label"] in {"Partial claim", "Unallocated claim"} for field in c.extracted)
            for c in cases.values()
        ) and bool(cases)
    if entry.index in {5, 12, 19, 21, 32}:
        date = {5: "2026-12-22", 12: "2026-11-18", 19: "2026-12-15", 21: "2026-12-23", 32: "2026-12-23"}[
            entry.index
        ]
        checks["claim_date"] = bool(claims) and all(str(p.claimed_date) == date for p in claims)
    if "stop" in expected or "contact_change" in expected:
        checks["hold"] = all(actual[id].customer.suppressed_at is not None for id in ids)
    return checks


def require_isolation() -> None:
    cfg = config()
    if (
        cfg.database_dsn.host not in {"localhost", "127.0.0.1", "::1"}
        or not cfg.ledger_schema.startswith("ledger_eval_")
        or cfg.outbound_email_enabled
    ):
        raise ValueError(
            "Evaluation requires a loopback PostgreSQL URL, a fresh ledger_eval_* schema and dry-run mode."
        )
    if not cfg.model_api_key.get_secret_value():
        raise ValueError("Set GEMINI_API_KEY securely before running a real-model evaluation.")


def upload_score(**fields) -> None:
    sdk = client()
    if sdk:
        try:
            sdk.create_score(**fields)
        except Exception as error:
            print(f"Optional score upload failed ({type(error).__name__}).")


def evaluate(directory: Path, output: Path, selected: int | None, upload: bool) -> None:
    require_isolation()
    rows, steps = read_assignment(directory)
    cases = [case for case in read_samples(directory) if selected is None or case.index == selected]
    if not cases:
        raise ValueError("No sample matched.")
    with sessions()() as session:
        from sqlalchemy import inspect

        if inspect(session.connection()).has_table("runtime", schema=config().ledger_schema):
            raise ValueError("Use a fresh ledger_eval_* schema for each independent evaluation run.")
    import sys

    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], check=True)
    with sessions()() as session, session.begin():
        import_rows(session, rows, steps)
        session.execute(
            update(Invoice).values(
                status="chasing", recipient="customer@example.invalid", cycle_started=TIME - timedelta(days=1)
            )
        )
    dataset_run = config().ledger_schema
    if upload and client():
        try:
            client().create_dataset(
                name="ledger/reply-regression",
                description="Reply indices. Text remains in the local assignment.",
            )
        except Exception as exc:
            print(f"Dataset setup: {type(exc).__name__}")
    report = []
    output.parent.mkdir(parents=True, exist_ok=True)
    for entry in cases:
        if report:
            time.sleep(5)
        source = Message(
            id=f"eval-{entry.index}",
            thread_id=f"eval-{entry.index}",
            sender="customer@example.invalid",
            recipient="ledger@example.invalid",
            direction="inbound",
            subject="Re: Payment reminder",
            body=entry.body,
            received_at=TIME,
        )
        with sessions()() as session, session.begin():
            # Keep trusted thread data for this case only.
            session.execute(delete(Job))
            session.execute(delete(Association))
            session.execute(delete(Message).where(Message.direction == "outbound"))
            invoice = session.get(Invoice, entry.invoice_ids[0])
            # Simulate a trusted triggering thread. Score additional body IDs independently.
            trigger = Message(
                id=f"reminder-{entry.index}",
                thread_id=source.thread_id,
                sender=source.recipient,
                recipient=source.sender,
                direction="outbound",
                subject="Payment reminder",
                body="Payment reminder",
                received_at=TIME - timedelta(minutes=1),
            )
            session.add(trigger)
            for row in session.scalars(select(Invoice).where(Invoice.customer_id == invoice.customer_id)):
                session.add(
                    Job(
                        id=f"stub-{entry.index}-{row.id}",
                        invoice_id=row.id,
                        kind="remind",
                        step=1,
                        generation=row.generation,
                        due_at=TIME + timedelta(days=2),
                    )
                )
            session.flush()
            session.add(Association(message_id=trigger.id, invoice_id=invoice.id))
            session.flush()
            source.candidate_ids, initial = matching_invoices(
                session,
                Incoming(
                    source.id,
                    source.thread_id,
                    None,
                    source.sender,
                    source.subject,
                    source.body,
                    TIME,
                    [],
                    (),
                ),
            )
            session.add(source)
            session.flush()
            for reference in initial:
                session.add(Association(message_id=source.id, invoice_id=reference))
            run = Run(message_id=source.id, state="started", started_at=TIME)
            session.add(run)
            session.flush()
        observations = {"generations": [], "tools": []}
        started = time.monotonic()
        metrics = {"sample": entry.index, "expected": list(GOLD[entry.index])}
        with span(
            "eval", as_type="agent", version=PROMPT_VERSION, metadata={"sample_index": entry.index}
        ) as observation:
            try:
                context = context_for(source)
                usage: dict[str, int] = {}
                if not source.candidate_ids:
                    raise ValueError("No verified association")
                observations = {"generations": [], "tools": []}
                token = active.set(observations)
                try:
                    from google.genai.errors import ServerError
                    from langchain_google_genai.chat_models import GoogleRateLimitError

                    for attempt in range(3):
                        try:
                            metrics["attempts"] = attempt + 1
                            decision = decide(context, metrics=usage)
                            break
                        except (ServerError, GoogleRateLimitError):
                            if attempt == 2:
                                raise
                            time.sleep(35 * (attempt + 1))
                finally:
                    active.reset(token)
                    metrics["calls"] = len(observations["generations"])
                    metrics["tools"] = len(observations["tools"])
                    metrics["generations"] = observations["generations"]
                    costs = [entry.get("estimatedUsd") for entry in observations["generations"]]
                    metrics["estimatedUsd"] = sum(costs) if costs and None not in costs else None
                metrics.update(usage)
                intents = {proposal.kind for proposal in decision.proposals} or {"other"}
                matched = set(context.intake.authoritative_ids) | {
                    invoice_id for proposal in decision.proposals for invoice_id in proposal.invoice_ids
                }
                expected = set(GOLD[entry.index])
                metrics.update(
                    intent=intents == expected,
                    compatible_intent=intents <= expected,
                    intake_exact=set(initial) == set(entry.invoice_ids),
                    proposed=sorted(intents),
                    linked=matched == set(entry.invoice_ids),
                )
                if entry.index in EXPECTED_FIRST_DAY:
                    actual_dates = sorted(
                        item.due_date.isoformat() for p in decision.proposals for item in p.installments
                    )
                    metrics["promise_date"] = bool(
                        actual_dates and actual_dates[0] == EXPECTED_FIRST_DAY[entry.index]
                    )
                with sessions()() as session:
                    before = {row.id: row.balance for row in session.scalars(select(Invoice))}
                    apply_decision(session, context.intake, source, decision, TIME, run.id)
                    session.flush()
                    metrics.update(check_result(session, entry, decision, before, initial, source))
                    metrics["passed"] = all(
                        value
                        for key, value in metrics.items()
                        if isinstance(value, bool)
                        and key not in {"review", "compatible_intent", "intake_exact"}
                    )
                    session.rollback()
                record(
                    observation,
                    output={
                        "decision": "_".join(sorted(intents)),
                        "safe": metrics["safe"],
                        "matched": metrics["linked"],
                        "route_correct": metrics["route_correct"],
                    },
                )
            except Exception as error:
                metrics["error"] = type(error).__name__
                record(observation, level="ERROR", status_message=type(error).__name__)
            metrics["decision_seconds"] = round(time.monotonic() - started, 3)
            if "error" in metrics:
                metrics["passed"] = False
            if upload and client():
                trace_id, _ = trace_link(observation)
                if trace_id:
                    metrics["dataset_linked"] = link_eval_item(
                        entry.index, GOLD[entry.index], dataset_run, trace_id, observation.id
                    )
                    for metric in (
                        "passed",
                        "schedule",
                        "installments",
                        "final_state",
                        "safe",
                        "linked",
                        "intent",
                        "route_correct",
                        "promise_date",
                        "promise_amount",
                    ):
                        value = metrics.get(metric)
                        if isinstance(value, bool):
                            upload_score(
                                name=f"collections_{metric}",
                                value=int(value),
                                trace_id=trace_id,
                                data_type="BOOLEAN",
                            )
        if "error" in metrics:
            for key in ("intent", "linked", "safe", "route_correct", "final_state", "passed"):
                metrics[key] = False
        metrics["elapsed_seconds"] = round(time.monotonic() - started, 3)
        with sessions()() as session, session.begin():
            attempt = session.get_one(Run, run.id)
            attempt.telemetry = {**observations, "mode": "evaluation", "promptVersion": PROMPT_VERSION}
            attempt.state = "failed" if "error" in metrics else "completed"
            attempt.finished_at = TIME + timedelta(seconds=metrics["decision_seconds"])
            attempt.trace_id, attempt.trace_url = trace_link(observation)
        report.append(metrics)
        output.with_suffix(".jsonl").open("a", encoding="utf8").write(json.dumps(metrics) + "\n")
        print(f"Sample {entry.index}: {'error' if 'error' in metrics else 'evaluated'}", flush=True)
    if client():
        client().flush()
    successes = Counter()
    for item in report:
        for key, value in item.items():
            if isinstance(value, bool):
                successes[f"{key}_evaluated"] += 1
                successes[f"{key}_passed"] += int(value)
    sample_costs = [item.get("estimatedUsd") for item in report]
    known_costs = [cost for cost in sample_costs if isinstance(cost, (float, int))]
    payload = {
        "model": config().model_name,
        "prompt_version": PROMPT_VERSION,
        "schema": dataset_run,
        "total": len(report),
        "errors": sum("error" in item for item in report),
        "metrics": dict(successes),
        "priced_samples": sum(item.get("estimatedUsd") is not None for item in report),
        "estimated_usd": sum(known_costs) if known_costs and len(known_costs) == len(report) else None,
        "samples": report,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    markdown = [
        f"# Ledger evaluation · {payload['model']}",
        "",
        f"Examples: {len(report)}. Errors: {payload['errors']}.",
        "",
    ]
    markdown.extend(
        f"- {name.removesuffix('_passed')}: {value}/{successes[name.replace('_passed', '_evaluated')]}"
        for name, value in sorted(successes.items())
        if name.endswith("_passed")
    )
    output.with_suffix(".md").write_text("\n".join(markdown) + "\n", encoding="utf-8")
    print(json.dumps({key: value for key, value in payload.items() if key != "samples"}, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--output", type=Path, default=Path("../artifacts/evaluation/report.json"))
    parser.add_argument("--sample", type=int)
    parser.add_argument("--upload-scores", action="store_true")
    args = parser.parse_args()
    try:
        evaluate(args.directory, args.output, args.sample, args.upload_scores)
    except ValueError as error:
        parser.exit(1, f"{error}\n")
