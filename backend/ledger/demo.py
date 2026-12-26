"""Scenario controls are available only in a dedicated schema."""

from datetime import datetime
from functools import lru_cache
from uuid import uuid4

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text

from .config import IST, config, sessions
from .dataset import import_rows, read_assignment, read_samples
from .demotime import business_time
from .gmail import Gmail, Incoming
from .intake import persist_inbound
from .models import Base, Delivery, Invoice, Job, Message, Promise, now, uid
from .policy import PolicyError, runtime, start_cycle
from .views import money

router = APIRouter(prefix="/api/demo")
BASE = datetime(2026, 12, 23, 12, tzinfo=IST)


@lru_cache
def inputs():
    cfg = config()
    if not cfg.demo or not cfg.demo_directory:
        raise PolicyError(
            "The scenario workspace is unavailable. Check the data directory and workspace settings.", 409
        )
    rows, playbook = read_assignment(cfg.demo_directory)
    return (
        {row.id: row for row in rows},
        playbook,
        {case.index: case for case in read_samples(cfg.demo_directory)},
    )


def participant():
    cfg = config()
    address = cfg.gmail_customer_account.strip().lower()
    if (
        not cfg.demo
        or not address
        or cfg.recipients != {address}
        or address == cfg.gmail_agent_account.lower()
    ):
        raise PolicyError("Configure only the authorized test mailbox.", 409)
    return address


class Start(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    sample: int
    seconds: int = Field(ge=10, le=600)
    confirmDelivery: bool = False


class Reply(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    body: str = Field(min_length=1, max_length=12000)
    tag: str


@router.get("")
def inspect():
    rows, steps, cases = inputs()
    with sessions()() as session:
        state = runtime(session)
        scenario = state.scenario
        jobs = list(
            session.scalars(select(Job).where(Job.state.in_(["pending", "leased"])).order_by(Job.due_at))
        )
        return {
            "active": scenario,
            "enabled": state.enabled,
            "real": config().outbound_email_enabled,
            "clock": business_time(state, now()),
            "seconds": state.seconds_per_day,
            "mailbox": state.mailbox,
            "syncedAt": state.sync_at,
            "steps": [step["day"] for step in steps],
            "schedule": [
                {"kind": j.kind, "at": business_time(state, j.due_at), "wall": j.due_at, "step": j.step}
                for j in jobs
            ],
            "scenarios": [
                {
                    "sample": sample.index,
                    "body": sample.body,
                    "invoices": [
                        {
                            "id": number,
                            "customer": rows[number].name,
                            "due": rows[number].due.isoformat(),
                            "amount": money(rows[number].amount),
                        }
                        for number in sample.invoice_ids
                    ],
                }
                for sample in cases.values()
            ],
            "reminders": len(
                list(session.scalars(select(Delivery).where(Delivery.state.in_(["accepted", "simulated"]))))
            ),
            "inbound": bool(
                session.scalar(select(Message.id).where(Message.direction == "inbound").limit(1))
            ),
        }


@router.post("/start")
def start(req: Start):
    rows, steps, cases = inputs()
    sample = cases.get(req.sample)
    cfg = config()
    recipient = participant()
    if not sample or req.confirmDelivery != cfg.outbound_email_enabled:
        raise PolicyError("Confirm the current delivery mode and sample.", 409)
    if any(rows[i].email.lower() == recipient for i in sample.invoice_ids):
        raise PolicyError("The original customer address cannot receive demonstration email.")
    cursor = None
    if cfg.outbound_email_enabled:
        cursor = str(Gmail(cfg).profile()["historyId"])
        Gmail(cfg, "customer").profile()
    with sessions()() as session, session.begin():
        state = runtime(session, lock=True)
        if state.scenario or session.scalar(select(Invoice.id).limit(1)):
            raise PolicyError("Reset the previous demo before starting another.", 409)
        import_rows(session, [rows[number] for number in sample.invoice_ids], steps)
        session.flush()
        anchor = now()
        state.scenario = {
            "sample": req.sample,
            "tag": "[Ledger demo " + uuid4().hex[:12] + "]",
            "invoices": list(sample.invoice_ids),
            "anchor": anchor.isoformat(),
            "start": BASE.isoformat(),
            "real": cfg.outbound_email_enabled,
        }
        state.timing = "demo"
        state.seconds_per_day = req.seconds
        state.enabled = True
        state.cursor = cursor
        state.sync_at = anchor if cursor else None
        state.mailbox = "connected" if cursor else "disconnected"
        for number in sample.invoice_ids:
            invoice = session.get_one(Invoice, number)
            if invoice.due_date >= BASE.date():
                raise PolicyError("Scenario is not overdue on the demo date.")
            invoice.recipient = recipient
            start_cycle(session, invoice, state, anchor)
    return {"started": True}


@router.post("/reply")
def reply(req: Reply):
    from .cli import send_customer_reply

    cfg = config()
    recipient = participant()
    if not req.body.strip():
        raise PolicyError("Enter a reply.")
    with sessions()() as session, session.begin():
        state = runtime(session, lock=True)
        data = state.scenario
        if (
            not data
            or not state.enabled
            or data["tag"] != req.tag
            or data.get("submitted")
            or data["real"] != cfg.outbound_email_enabled
        ):
            raise PolicyError("Check demo mode, pause status and previous submissions.", 409)
        sample = inputs()[2][data["sample"]]
        for number in sample.invoice_ids:
            if not session.scalar(
                select(Delivery.id)
                .join(Job)
                .where(
                    Job.invoice_id == number, Delivery.state == ("accepted" if data["real"] else "simulated")
                )
            ):
                raise PolicyError("Wait for the initial reminders.", 409)
        if session.scalar(select(Delivery.id).where(Delivery.state.in_(["sending", "uncertain"])).limit(1)):
            raise PolicyError("Wait for the reminder to finish before replying.", 409)
        state.scenario = {**data, "submitted": True, "awaiting": data["real"]}
        if not data["real"]:
            inbound = Incoming(
                uid(),
                uid(),
                None,
                recipient,
                "Re: " + req.tag + " " + sample.invoice_ids[0],
                req.body,
                now(),
                [],
                (),
            )
            if not persist_inbound(session, inbound, cfg.gmail_agent_account.lower()):
                raise PolicyError("Could not verify the invoice scope.", 409)
            return {"delivery": "local injection"}
    # Committed before touching Gmail. Never auto-resend after an uncertain receipt.
    try:
        send_customer_reply(sample, sample.invoice_ids[0], req.body)
    except Exception as error:
        raise PolicyError("Check both test mailboxes before attempting another reply.", 502) from error
    with sessions()() as session, session.begin():
        current = runtime(session, lock=True)
        if current.scenario and current.scenario["tag"] == req.tag:
            current.scenario = {**current.scenario, "accepted": True}
    return {"delivery": "Gmail accepted"}


@router.post("/{action}")
def control(action: str, tag: str):
    participant()
    with sessions()() as session, session.begin():
        state = runtime(session, lock=True)
        data = state.scenario
        if not data or data["tag"] != tag:
            raise PolicyError("This scenario has changed.", 409)
        if session.scalar(select(Job.id).where(Job.state == "leased").limit(1)) or session.scalar(
            select(Delivery.id).where(Delivery.state.in_(["sending", "uncertain"])).limit(1)
        ):
            raise PolicyError("Wait for in-flight work or reconcile an uncertain delivery.", 409)
        wall = now()
        if action == "reset" and data.get("awaiting"):
            raise PolicyError("Resolve the customer send before reset.", 409)
        if action == "pause" and state.enabled:
            state.enabled = False
            state.scenario = {**data, "paused": wall.isoformat()}
        elif action == "resume" and not state.enabled and data.get("paused"):
            if data["real"] != config().outbound_email_enabled:
                raise PolicyError("Use the original delivery mode or reset first.", 409)
            shift = wall - datetime.fromisoformat(data["paused"])
            state.scenario = {
                **data,
                "paused": None,
                "anchor": (datetime.fromisoformat(data["anchor"]) + shift).isoformat(),
            }
            for job in session.scalars(select(Job).where(Job.state == "pending", Job.kind != "reply")):
                job.due_at += shift
            for promise in session.scalars(select(Promise).where(Promise.state == "active")):
                promise.due_at += shift
            state.enabled = True
        elif action == "reset" and not state.enabled and config().demo:
            # Explicit tables only, no CASCADE. A foreign key outside the schema blocks reset.
            schema = config().ledger_schema
            names = ", ".join(
                f'"{schema}"."{table.name}"'
                for table in Base.metadata.sorted_tables
                if table.name != "runtime"
            )
            if not schema.startswith("ledger_demo_") or not config().demo_directory:
                raise PolicyError("Reset is only available in an isolated scenario workspace.", 409)
            session.execute(text("TRUNCATE TABLE " + names))
            state.scenario = None
            state.cursor = None
            state.sync_at = None
            state.mailbox = "disconnected"
        else:
            raise PolicyError("Pause before reset, or refresh the scenario state.", 409)
    return {"ok": True}
