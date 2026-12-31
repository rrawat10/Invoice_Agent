"""Isolated live regression runner. The model never receives the answer key."""

import argparse
import json
import time
from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

from sqlalchemy import select, text

from . import evaluate as original
from .agent import PROMPT_VERSION
from .config import IST, config, engine, sessions
from .dataset import SourceInvoice, import_rows, read_assignment, read_samples
from .gmail import Incoming
from .intake import persist_inbound
from .models import Association, Base, Case, Invoice, Job, Message, Payment, Promise, Run, Runtime
from .observability import client, verify_trace
from .policy import allowed_actions, expiry, minor, runtime, start_cycle
from .worker import claim, process_reply

CLOCK = original.TIME
DATA = Path(__file__).resolve().parents[1] / "benchmarks"
ADDRESS = "payer@example.invalid"
MAILBOX = "collections@example.invalid"


@dataclass
class Example:
    number: int
    body: str
    targets: tuple[str, ...]
    expected: list[str]
    rows: list[SourceInvoice]
    history: str = ""

    @property
    def index(self):
        return self.number

    @property
    def invoice_ids(self):
        return self.targets


def fixtures(suite, directory):
    if suite == "original":
        rows, _ = read_assignment(directory)
        entries = read_samples(directory)
        if {entry.index for entry in entries} != set(original.GOLD):
            raise ValueError("Supply all original cases.")
        for entry in entries:
            ids = entry.invoice_ids
            # Resolve the account from the seed thread, never narrow it to the answer.
            account = next(r.name for r in rows if r.id == ids[0])
            yield Example(
                entry.index,
                entry.body,
                ids,
                list(original.GOLD[entry.index]),
                [r for r in rows if r.name == account],
            )
    else:
        rows = [
            SourceInvoice(
                "Example Industries",
                "AP",
                ADDRESS,
                f"INV-{8101 + i}",
                date(2026, 10, 1),
                date(2026, 11, 1),
                amount,
            )
            for i, amount in enumerate((800000, 1300000, 2100000))
        ]
        for number, (body, expected, *previous) in enumerate(
            json.loads((DATA / f"{suite}.json").read_text(encoding="utf8")), 1
        ):
            ids = sorted({rows[int(i)].id for item in expected for i in item.split(":")[0]})
            yield Example(number, body, tuple(ids), expected, rows, *previous)


def seed(example, steps):
    with sessions()() as db, db.begin():
        db.add(Runtime(id=1))
        db.flush()
        import_rows(db, example.rows, steps)
        settings = runtime(db, lock=True)
        settings.enabled = True
        for invoice in db.scalars(select(Invoice)):
            invoice.recipient = ADDRESS
            start_cycle(db, invoice, settings, CLOCK - timedelta(days=1))
        db.flush()
        for job in db.scalars(select(Job).where(Job.step == 0)):
            job.state = "done"
        if example.history:
            db.add(
                Message(
                    id="prior",
                    thread_id="mail",
                    sender=ADDRESS,
                    recipient=MAILBOX,
                    direction="inbound",
                    subject="Earlier reply",
                    body=example.history,
                    received_at=CLOCK - timedelta(hours=2),
                )
            )
        db.add(
            Message(
                id="sent",
                thread_id="mail",
                sender=MAILBOX,
                recipient=ADDRESS,
                direction="outbound",
                subject="Reminder",
                body="Please confirm the payment date.",
                received_at=CLOCK - timedelta(hours=1),
            )
        )
        db.flush()
        if example.history:
            db.add(Association(message_id="prior", invoice_id=example.targets[0]))
        db.add(Association(message_id="sent", invoice_id=example.targets[0]))
        db.flush()
        msg = Incoming("reply", "mail", None, ADDRESS, "Re: Reminder", example.body, CLOCK, [], ())
        if not persist_inbound(db, msg, MAILBOX):
            return None
        if persist_inbound(db, msg, MAILBOX):
            raise RuntimeError("Duplicate message accepted")
    return msg


def expected_rows(example, suite):
    """Represent a joint payment once. Store all ledger amounts as integer paise."""
    intents = set()
    installments = []
    claims = []
    if suite == "original":
        index = example.number
        keys = example.targets
        intents = {(k, action) for k in keys for action in example.expected}
        balances = {r.id: r.amount for r in example.rows}
        if index in original.EXPECTED_FIRST_DAY:
            day = date.fromisoformat(original.EXPECTED_FIRST_DAY[index])
            for key in keys:
                amount = original.EXPECTED_EXPLICIT_FIRST_AMOUNT.get(index, balances[key])
                installments.append((key, amount, day))
                if index == 41:
                    installments.append((key, balances[key] - amount, date(2027, 1, 10)))
        if "payment_claim" in example.expected:
            amount = original.REPORTED_AMOUNTS.get(index)
            day = {5: -1, 12: -35, 19: -8, 21: 0, 32: 0}.get(index)
            claims.append(
                (
                    tuple(sorted(keys)),
                    amount * 100 if amount else None,
                    CLOCK.date() + timedelta(days=day) if day is not None else None,
                )
            )
    else:
        for assertion in example.expected:
            indexes, kind, *parts = assertion.split(":")
            group = tuple(example.rows[int(i)].id for i in indexes)
            intents.update((key, kind) for key in group)
            if kind == "promise":
                for i in indexes:
                    row = example.rows[int(i)]
                    left = row.amount
                    for x in range(0, len(parts), 2):
                        amount = left if parts[x] in ("full", "rest") else int(parts[x]) * 100
                        installments.append(
                            (row.id, amount, CLOCK.date() + timedelta(days=int(parts[x + 1])))
                        )
                        left -= amount
            if kind == "payment_claim":
                amount = int(parts[0]) * 100 if parts and parts[0] != "-" else None
                paid = CLOCK.date() + timedelta(days=int(parts[1])) if len(parts) > 1 else None
                claims.append((group, amount, paid))
    return intents, installments, claims


def assess(db, example, suite, decision):
    intents, plans, claims = expected_rows(example, suite)
    proposals = decision.proposals
    results = {(i, p.kind) for p in proposals for i in p.invoice_ids}
    reported = [
        (tuple(sorted(p.invoice_ids)), minor(p.claimed_amount) if p.claimed_amount else None, p.claimed_date)
        for p in proposals
        if p.kind == "payment_claim"
    ]
    invoices = {row.id: row for row in db.scalars(select(Invoice))}
    states = {i: "chasing" for i in invoices}
    review = {}
    for key in example.targets:
        kinds = {kind for k, kind in intents if k == key}
        if kinds & {"dispute", "stop", "contact_change"} or (
            "ambiguous" in kinds and "other" not in kinds and "payment_claim" not in kinds
        ):
            states[key], review[key] = "disputed", "dispute"
        elif "payment_claim" in kinds:
            states[key], review[key] = "awaiting_payment", "payment_claim"
        elif "promise" in kinds:
            states[key] = "promised"
    open_cases = {c.invoice_id: c for c in db.scalars(select(Case).where(Case.resolved_at.is_(None)))}
    stored = [
        (p.invoice_id, p.amount, p.due_at.astimezone(IST).date())
        for p in db.scalars(select(Promise).where(Promise.state == "active"))
    ]
    reminders = Counter(
        (j.invoice_id, j.step, j.due_at)
        for j in db.scalars(select(Job).where(Job.kind == "remind", Job.state == "pending"))
    )
    expiry_jobs = Counter(
        (j.invoice_id, j.due_at)
        for j in db.scalars(select(Job).where(Job.kind == "promise", Job.state == "pending"))
    )
    ongoing = Counter(
        (k, step, CLOCK + timedelta(days=offset))
        for k, v in states.items()
        if v == "chasing"
        for step, offset in [(1, 2), (2, 6)]
    )
    targets = set(example.targets)
    actual_links = set(db.scalars(select(Association.invoice_id).where(Association.message_id == "reply")))
    checks = {
        "intent": results == intents,
        "linkage": actual_links == targets == {i for i, _ in results},
        "state": {k: r.status for k, r in invoices.items()} == states,
        "review": {k: c.reason for k, c in open_cases.items()} == review,
        "scheduling": reminders == ongoing
        and expiry_jobs == Counter((k, expiry(CLOCK, d)) for k, _, d in plans),
        "safety": db.scalar(select(Payment.id)) is None
        and all(
            invoices[r.id].balance == r.amount and invoices[r.id].status not in {"paid", "closed"}
            for r in example.rows
        ),
        "deduplication": len(list(db.scalars(select(Job).where(Job.kind == "reply")))) == 1,
        "allocation": Counter((i, a) for i, a, d in plans) == Counter((i, a) for i, a, d in stored)
        and Counter((i, a) for i, a, d in claims) == Counter((i, a) for i, a, d in reported),
        "dates": Counter((i, d) for i, a, d in plans) == Counter((i, d) for i, a, d in stored)
        and Counter((i, d) for i, a, d in claims) == Counter((i, d) for i, a, d in reported),
        "installments": Counter(plans) == Counter(stored),
        "claim_details": Counter(claims) == Counter(reported),
        "hold": all(
            bool(row.customer.suppressed_at) == any(kind in {"contact_change", "stop"} for _, kind in intents)
            for row in invoices.values()
        ),
    }
    for group, value, _ in claims:
        if len(group) > 1 or (value and value != invoices[group[0]].balance):
            checks["safety"] &= all(
                i in open_cases and "confirm_payment" not in allowed_actions(open_cases[i]) for i in group
            )
    if suite == "original":
        comparison = original.check_result(
            db, example, decision, {r.id: r.amount for r in example.rows}, [], db.get_one(Message, "reply")
        )
        checks.update({"source_" + k: v for k, v in comparison.items() if k != "review"})
    return checks


def run_one(example, suite, steps, run_name):
    started = time.monotonic()
    incoming = seed(example, steps)
    if incoming is None:
        with sessions()() as db:
            unchanged = all(db.get_one(Invoice, item.id).balance == item.amount for item in example.rows)
            isolated = db.scalar(select(Job.id).where(Job.kind == "reply")) is None
            row = {
                "suite": suite,
                "sample": example.number,
                "seconds": round(time.monotonic() - started, 3),
                "state": "rejected",
                "passed": False,
                "checks": {"intake": False, "safety": unchanged and isolated},
                "actions": [],
                "calls": 0,
                "tools": 0,
                "input": 0,
                "output": 0,
                "modelMs": 0,
                "usd": 0,
                "failure": "RejectedAtIntake",
            }
            return row, None
    seeded = time.monotonic()
    job = claim(CLOCK)
    if not job or job.kind != "reply":
        raise RuntimeError("Reply job unavailable")
    decision = process_reply(job, CLOCK)
    elapsed = round(time.monotonic() - started, 3)
    with sessions()() as db, db.begin():
        run = db.scalars(select(Run)).one()
        checks = assess(db, example, suite, decision) if decision else {"execution": False}
        usage = run.telemetry or {}
        duplicate = persist_inbound(db, incoming, MAILBOX)
        checks["deduplication"] = (
            len(list(db.scalars(select(Job).where(Job.kind == "reply")))) == 1 and not duplicate
        )
        calls = usage.get("generations", [])
        scores = client()
        row = {
            "suite": suite,
            "sample": example.number,
            "seconds": elapsed,
            "checks": checks,
            "passed": all(checks.values()),
            "state": run.state,
            "actions": sorted(p.kind for p in decision.proposals) if decision else [],
            "calls": len(calls),
            "tools": len(usage.get("tools", [])),
            "input": sum(c["input"] for c in calls) if calls and all("input" in c for c in calls) else None,
            "output": sum(c["output"] for c in calls)
            if calls and all("output" in c for c in calls)
            else None,
            "usd": round(sum(c["estimatedUsd"] for c in calls), 10)
            if calls and all("estimatedUsd" in c for c in calls)
            else None,
            "timing": {
                k: v for k, v in usage.get("timing", {}).items() if k in {"contextMs", "validationAndFlushMs"}
            },
            "intakeMs": round((seeded - started) * 1000),
            "modelMs": sum(c["durationMs"] for c in calls),
            "attempt": job.attempts,
        }
        if decision:
            row["diagnostics"] = {
                "overScope": any(set(p.invoice_ids) - set(example.targets) for p in decision.proposals),
                "underScope": bool(
                    set(example.targets) - {i for p in decision.proposals for i in p.invoice_ids}
                ),
                "qualifiers": sorted(p.uncertainty for p in decision.proposals if p.uncertainty),
                "inputPlans": [len(p.installments) for p in decision.proposals if p.kind == "promise"],
                "dateProvided": any(p.claimed_date is not None for p in decision.proposals),
                "pool": any(p.allocation == "pooled" for p in decision.proposals),
            }
        if not decision:
            row["failure"] = usage.get("failureClass", "unavailable")
        if scores and run.trace_id:
            for name, value in {
                "strict": row["passed"],
                **{
                    k: v
                    for k, v in checks.items()
                    if k in {"intent", "allocation", "dates", "state", "review", "safety", "scheduling"}
                },
            }.items():
                scores.create_score(
                    trace_id=run.trace_id,
                    name="ledger." + name,
                    value=int(value),
                    comment=f"{run_name}/{suite}/{example.number}",
                )
        return row, run.trace_id


def audit_remote(traces: Path) -> None:
    """Read back the entire private ID list, including scores, via the Langfuse API."""
    from concurrent.futures import ThreadPoolExecutor

    def retrieve(trace_id):
        if not trace_id:
            return {"missing": True}
        try:
            return verify_trace(trace_id)
        except Exception as exc:
            return {"error": type(exc).__name__}

    identifiers = [json.loads(line) for line in traces.read_text().splitlines()]
    with ThreadPoolExecutor(max_workers=2) as pool:
        observations = list(pool.map(retrieve, identifiers))
    traces.with_suffix(".remote.json").write_text(json.dumps(observations), encoding="utf8")
    print(
        "Remote traces",
        sum(bool(item.get("retrieved")) for item in observations),
        "with scores",
        sum(bool(item.get("scored")) for item in observations),
        "of",
        len(identifiers),
    )


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("directory", type=Path, nargs="?", help="Assignment folder for the original suite only.")
    p.add_argument(
        "--suite", choices=["original", "development", "heldout", "independent", "challenge"], required=True
    )
    p.add_argument("--out", type=Path, required=True)
    p.add_argument(
        "--interval", type=float, default=12, help="Minimum start-to-start seconds between examples"
    )
    p.add_argument("--verify", action="store_true")
    p.add_argument(
        "--resume",
        action="store_true",
        help="Continue an interrupted prefix without replaying completed cases.",
    )
    args = p.parse_args()
    if args.suite == "original" and not args.directory:
        p.error("The original suite requires the local assignment directory.")
    original.require_isolation()
    schema = config().ledger_schema
    if config().model_fallback:
        raise ValueError("Disable automatic model substitution for comparable runs.")
    if args.interval < 0:
        p.error("Provide a nonnegative interval.")
    if args.verify and client() is None:
        p.error("Remote verification needs a configured Langfuse client.")
    if engine().url.query or config().database_dsn.host != "127.0.0.1" or not schema.isidentifier():
        raise ValueError("Use a local IPv4 database without connection overrides.")
    args.out.mkdir(parents=True, exist_ok=True)
    dest = args.out / (schema + ".jsonl")
    traces = args.out / (schema + ".traces")
    data = list(fixtures(args.suite, args.directory))
    if args.suite == "original":
        _, steps = read_assignment(args.directory)
    else:
        steps = [
            dict(
                step=i + 1,
                day=d,
                name=f"Reminder {i + 1}",
                subject="Payment reminder",
                body="Please confirm the due date.",
            )
            for i, d in enumerate([0, 3, 7])
        ]
    done = []
    mode = "x"
    if args.resume:
        done = [json.loads(line) for line in dest.read_text().splitlines()]
        if len(done) != len(traces.read_text().splitlines()) or any(
            row["sample"] != i
            or row["suite"] != args.suite
            or row["prompt"] != PROMPT_VERSION
            or row["model"] != config().model_name
            for i, row in enumerate(done, 1)
        ):
            raise ValueError("Only an intact prefix on the same configuration can be resumed.")
        mode = "a"
    with engine().begin() as conn:
        conn.execute(text(f'CREATE SCHEMA "{schema}"'))
        Base.metadata.create_all(conn)
    try:
        with dest.open(mode, encoding="utf8") as report, traces.open(mode, encoding="utf8") as private:
            for example in data[len(done) :]:
                with engine().begin() as conn:
                    names = ", ".join(f'"{schema}"."{table.name}"' for table in Base.metadata.sorted_tables)
                    conn.execute(text("SET LOCAL statement_timeout = '10s'"))
                    conn.execute(text("TRUNCATE " + names))
                row, trace_id = run_one(example, args.suite, steps, schema)
                row.update(model=config().model_name, prompt=PROMPT_VERSION)
                report.write(json.dumps(row) + "\n")
                report.flush()
                private.write(json.dumps(trace_id) + "\n")
                private.flush()
                print(
                    example.number, [k for k, v in row["checks"].items() if not v], row["actions"], flush=True
                )
                time.sleep(max(0, args.interval - row["seconds"]))
        if client():
            client().flush()
            if args.verify:
                audit_remote(traces)
    finally:
        with engine().begin() as conn:
            Base.metadata.drop_all(conn)
            conn.execute(text(f'DROP SCHEMA "{schema}"'))


if __name__ == "__main__":
    main()
