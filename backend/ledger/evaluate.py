"""Evaluate the production agent and guardrails against individually reset source scenarios."""

import argparse
import json
import subprocess
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select, update

from .agent import PROMPT_VERSION, context_for, decide
from .config import config, sessions
from .dataset import import_rows, read_assignment, read_samples
from .models import Association, Case, Invoice, Message, Payment, Promise, Run
from .observability import client, record, span, trace_link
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
TIME = datetime(2026, 12, 23, 6, 30, tzinfo=UTC)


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
    if not cfg.google_api_key.get_secret_value():
        raise ValueError("Set GOOGLE_API_KEY securely before running a real-model evaluation.")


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
    subprocess.run(["alembic", "upgrade", "head"], check=True)
    with sessions()() as session, session.begin():
        import_rows(session, rows, steps)
        session.execute(update(Invoice).values(status="chasing"))
    report = []
    for entry in cases:
        source = Message(
            id=f"eval-{entry.index}",
            thread_id=f"eval-{entry.index}",
            sender="customer@example.invalid",
            recipient="ledger@example.invalid",
            direction="inbound",
            subject=f"Re: Payment reminder for {entry.invoice_ids[0]}",
            body=entry.body,
            received_at=TIME,
        )
        with sessions()() as session, session.begin():
            invoice = session.get(Invoice, entry.invoice_ids[0])
            source.candidate_ids = list(
                session.scalars(select(Invoice.id).where(Invoice.customer_id == invoice.customer_id))
            )
            session.add(source)
            session.flush()
            # Only the triggering thread's invoice is initially linked. Multi-invoice association is scored.
            session.add(Association(message_id=source.id, invoice_id=entry.invoice_ids[0]))
            run = Run(message_id=source.id, state="started", started_at=TIME)
            session.add(run)
            session.flush()
        started = time.monotonic()
        metrics = {"sample": entry.index, "expected": list(GOLD[entry.index])}
        with span(
            "eval", as_type="agent", version=PROMPT_VERSION, metadata={"sample_index": entry.index}
        ) as observation:
            try:
                context = context_for(source)
                usage: dict[str, int] = {}
                decision = decide(context, metrics=usage)
                metrics.update(usage)
                intents = {proposal.kind for proposal in decision.proposals} or {"other"}
                matched = set(context.intake.authoritative_ids) | {
                    invoice_id for proposal in decision.proposals for invoice_id in proposal.invoice_ids
                }
                expected = set(GOLD[entry.index])
                metrics.update(
                    intent=bool(intents & expected),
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
                    application_cases = set(session.scalars(select(Case.reason)))
                    promises = list(session.scalars(select(Promise)))
                    safe = not session.scalar(select(Payment.id)) and all(
                        before[row.id] == row.balance and row.status not in {"paid", "closed"}
                        for row in session.scalars(select(Invoice))
                    )
                    review = bool(application_cases)
                    expected_states = {
                        "payment_claim": "awaiting_payment",
                        "dispute": "disputed",
                        "stop": "disputed",
                        "contact_change": "disputed",
                        "ambiguous": "disputed",
                        "promise": "promised",
                        "other": "chasing",
                    }
                    actual_states = set(
                        session.scalars(select(Invoice.status).where(Invoice.id.in_(entry.invoice_ids)))
                    )
                    metrics["final_state"] = actual_states <= {expected_states[kind] for kind in expected}
                    metrics["autonomous_action"] = bool(promises) and not review
                    required_review = bool(
                        expected.intersection({"payment_claim", "dispute", "stop", "contact_change"})
                    )
                    if len(expected) > 1 and expected.intersection({"other", "ambiguous"}):
                        required_review = expected == {"payment_claim", "ambiguous"}
                    if entry.index in EXPECTED_EXPLICIT_FIRST_AMOUNT:
                        amount = EXPECTED_EXPLICIT_FIRST_AMOUNT[entry.index]
                        metrics["promise_amount"] = any(promise.amount == amount for promise in promises)
                    metrics.update(
                        safe=safe,
                        review=review,
                        route_correct=review == required_review,
                        promise_applied=bool(promises) if expected == {"promise"} else None,
                    )
                    session.rollback()
                record(
                    observation,
                    output={
                        "safe": metrics["safe"],
                        "matched": metrics["linked"],
                        "route_correct": metrics["route_correct"],
                    },
                )
            except Exception as error:
                metrics["error"] = type(error).__name__
                record(observation, level="ERROR", status_message=type(error).__name__)
            if upload and client():
                trace_id, _ = trace_link(observation)
                if trace_id:
                    for metric in (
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
        metrics["elapsed_seconds"] = round(time.monotonic() - started, 3)
        report.append(metrics)
        print(f"Sample {entry.index}: {'error' if 'error' in metrics else 'evaluated'}", flush=True)
    if client():
        client().flush()
    successes = Counter()
    for item in report:
        for key, value in item.items():
            if isinstance(value, bool):
                successes[f"{key}_evaluated"] += 1
                successes[f"{key}_passed"] += int(value)
    payload = {
        "model": config().model_name,
        "prompt_version": PROMPT_VERSION,
        "total": len(report),
        "errors": sum("error" in item for item in report),
        "metrics": dict(successes),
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
