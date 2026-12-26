from secrets import compare_digest
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .config import IST, config, sessions
from .gmail import ADDRESS
from .models import Association, Case, Invoice, Job, Message, now
from .policy import PolicyError, event, lock_invoice, pending_count, resolve_case, runtime, start_cycle
from .views import agent_view, case_views, event_views, invoice_views, message_views, settings_view

LOCAL = {"127.0.0.1", "localhost", "::1", "[::1]"}
passwords = HTTPBasic(auto_error=False)


def require_reviewer(
    request: Request, supplied: Annotated[HTTPBasicCredentials | None, Depends(passwords)]
) -> None:
    cfg = config()
    required = cfg.ledger_api_password.get_secret_value()
    if required:
        if not supplied or not all(
            (
                compare_digest(supplied.username.encode(), cfg.ledger_api_user.encode()),
                compare_digest(supplied.password.encode(), required.encode()),
            )
        ):
            raise HTTPException(
                401,
                "Ledger requires reviewer authentication.",
                headers={"WWW-Authenticate": 'Basic realm="Ledger"'},
            )
    elif (
        not request.client
        or request.client.host not in LOCAL
        or urlsplit(f"//{request.headers.get('host', '')}").hostname not in LOCAL
    ):
        raise HTTPException(403, "Local access only. Configure reviewer authentication for remote access.")
    if request.method in {"PATCH", "POST", "PUT", "DELETE"}:
        origin = request.headers.get("origin")
        if (origin and urlsplit(origin).netloc != request.headers.get("host")) or request.headers.get(
            "sec-fetch-site"
        ) == "cross-site":
            raise HTTPException(403, "This write must originate from the Ledger workspace.")


app = FastAPI(
    title="Ledger collections",
    version="1.0",
    dependencies=[Depends(require_reviewer)],
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
if not config().ledger_api_password.get_secret_value():
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "[::1]"])


@app.middleware("http")
async def private_response(request, next_handler):
    if (
        config().demo
        and request.method != "GET"
        and not request.url.path.startswith("/api/demo/")
        and not request.url.path.endswith("/resolve")
    ):
        return JSONResponse({"detail": "Use the isolated scenario controls."}, status_code=409)
    response = await next_handler(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.exception_handler(PolicyError)
def policy_error(_request, error: PolicyError):
    return JSONResponse({"detail": str(error)}, status_code=error.status)


@app.exception_handler(SQLAlchemyError)
def database_error(_request, _error):
    return JSONResponse(
        {"detail": "The Ledger database is unavailable. Check database connectivity and migrations."},
        status_code=503,
    )


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ResolutionInput(Input):
    action: Literal[
        "confirm_payment", "payment_not_received", "resolve_dispute", "close_invoice", "resume_collection"
    ]
    note: str = Field(default="", max_length=1000)
    version: int = Field(ge=1)


class SettingsPatch(Input):
    version: int = Field(ge=1)
    timing: Literal["real", "demo"]
    secondsPerDay: int = Field(ge=5, le=3600)
    graceDays: int = Field(ge=1, le=30)


class Activation(Input):
    version: int = Field(ge=1)
    recipient: str | None = Field(default=None, max_length=254)


@app.get("/api/health")
def health():
    with sessions()() as session:
        session.execute(text("SELECT 1"))
        state = runtime(session)
        earliest = session.scalar(
            select(Job.due_at).where(Job.state.in_(["pending", "leased"])).order_by(Job.due_at).limit(1)
        )
        return {
            "database": "ready",
            "workerAt": state.worker_at,
            "pendingJobs": pending_count(session),
            "oldestDueAt": earliest,
            "failedJobs": len(list(session.scalars(select(Job.id).where(Job.state == "failed")))),
            **agent_view(state),
        }


@app.get("/api/operations")
def operations():
    from .views import operations as overview

    with sessions()() as session:
        return overview(session)


@app.get("/api/runs/{run_id}/verify")
def verify_run(run_id: str):
    from .models import Run
    from .observability import verify_trace

    with sessions()() as session:
        stored = session.get(Run, run_id)
        if not stored or not stored.trace_id:
            raise HTTPException(404, "No trace was recorded for this attempt.")
        trace_id = stored.trace_id
    try:
        return verify_trace(trace_id)
    except Exception as error:
        raise HTTPException(503, "The remote trace is currently unavailable.") from error


@app.get("/api/runs")
def agent_runs():
    from .views import run_views

    with sessions()() as session:
        return run_views(session)


@app.get("/api/invoices")
def invoices():
    with sessions()() as session:
        return invoice_views(
            session, list(session.scalars(select(Invoice).order_by(Invoice.id))), runtime(session)
        )


@app.get("/api/invoices/{invoice_id}")
def invoice(invoice_id: str):
    with sessions()() as session:
        row = session.get(Invoice, invoice_id)
        if row is None:
            raise HTTPException(404, "Invoice not found.")
        return invoice_views(session, [row], runtime(session))[0]


@app.post("/api/invoices/{invoice_id}/activate")
def activate(invoice_id: str, data: Activation):
    cfg = config()
    with sessions()() as session, session.begin():
        state = runtime(session, lock=True)
        row = lock_invoice(session, invoice_id)
        if row.version != data.version or row.status != "pending":
            raise PolicyError("The invoice changed. Only an untouched pending invoice can be activated.", 409)
        if row.due_date >= now().astimezone(IST).date():
            raise PolicyError("Collections can start after the due date.")
        recipient = (data.recipient or "").strip().lower()
        if (
            recipient
            and (
                recipient not in cfg.recipients
                or not ADDRESS.fullmatch(recipient)
                or recipient == row.customer.source_email
            )
        ) or (cfg.outbound_email_enabled and (not recipient or recipient == cfg.gmail_agent_account.lower())):
            raise PolicyError("Choose one of the configured and authorized test recipients.")
        row.recipient = recipient or None
        start_cycle(session, row, state, now())
        event(
            session,
            "collection_resumed",
            "The reviewer activated the collection sequence.",
            invoice=row,
            actor="human",
            before="pending",
        )
        session.flush()
        return invoice_views(session, [row], state)[0]


@app.get("/api/invoices/{invoice_id}/messages")
def messages(invoice_id: str):
    with sessions()() as session:
        if not session.get(Invoice, invoice_id):
            raise HTTPException(404, "Invoice not found.")
        query = select(Message).join(Association).where(Association.invoice_id == invoice_id)
        return message_views(session, list(session.scalars(query.order_by(Message.received_at, Message.id))))


@app.get("/api/invoices/{invoice_id}/activity")
def invoice_activity(invoice_id: str):
    with sessions()() as session:
        if not session.get(Invoice, invoice_id):
            raise HTTPException(404, "Invoice not found.")
        return event_views(session, invoice_id)


@app.get("/api/cases")
def cases():
    with sessions()() as session:
        rows = list(session.scalars(select(Case).order_by(Case.escalated_at.desc())))
        return case_views(session, rows)


@app.get("/api/cases/{case_id}")
def review_case(case_id: str):
    with sessions()() as session:
        row = session.get(Case, case_id)
        if not row:
            raise HTTPException(404, "Review case not found.")
        return case_views(session, [row])[0]


@app.post("/api/cases/{case_id}/resolve")
def resolve(case_id: str, data: ResolutionInput):
    with sessions()() as session, session.begin():
        row = resolve_case(session, case_id, data.action, data.note, data.version, now())
        return case_views(session, [row])[0]


@app.get("/api/activity")
def activity():
    with sessions()() as session:
        return event_views(session)


@app.get("/api/settings")
def settings():
    with sessions()() as session:
        return settings_view(runtime(session))


@app.patch("/api/settings")
def update_settings(data: SettingsPatch):
    with sessions()() as session, session.begin():
        state = runtime(session, lock=True)
        if data.version != state.version:
            raise PolicyError("Settings changed. Reload before saving.", 409)
        state.version += 1
        state.timing, state.seconds_per_day, state.grace_days = (
            data.timing,
            data.secondsPerDay,
            data.graceDays,
        )
        event(
            session,
            "settings_updated",
            "Updated timing for newly activated collection sequences.",
            actor="human",
        )
        return settings_view(state)


@app.get("/api/agent/status")
def agent_status():
    with sessions()() as session:
        return agent_view(runtime(session))


@app.post("/api/agent/{operation}")
def change_agent(operation: Literal["start", "pause"]):
    with sessions()() as session, session.begin():
        state = runtime(session, lock=True)
        enabled = operation == "start"
        if state.enabled != enabled:
            state.enabled = enabled
            if enabled:
                event(
                    session, "collection_resumed", "Enabled background collections processing.", actor="human"
                )
            else:
                event(session, "agent_paused", "Paused background collections processing.", actor="human")
        return agent_view(state)


if config().demo:
    from .demo import router

    app.include_router(router)
