import logging
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from hashlib import sha256
from urllib.parse import urlsplit

from langfuse import Langfuse
from opentelemetry import trace

from .config import config

log = logging.getLogger(__name__)


def correlation(value: str) -> str:
    return sha256(value.encode()).hexdigest()[:20]


def redact(*, data, **_kwargs):
    # Hand-written spans only use numbers, booleans and internally assigned IDs.
    if isinstance(data, dict):
        return {
            key: value
            if isinstance(value, (bool, float, int))
            or (
                key
                in {
                    "run_id",
                    "conversation",
                    "trigger",
                    "scope",
                    "attempt",
                    "mode",
                    "trigger_id",
                    "invoice",
                    "customer",
                    "decision",
                    "environment",
                }
                and isinstance(value, str)
                and len(value) <= 70
                and value.replace("-", "").replace("_", "").isalnum()
            )
            else "[redacted]"
            for key, value in data.items()
        }
    return "[redacted]" if data is not None else None


@lru_cache
def client():
    cfg = config()
    if not cfg.langfuse_public_key.get_secret_value() or not cfg.langfuse_secret_key.get_secret_value():
        return None
    target = urlsplit(cfg.langfuse_base_url)
    if target.scheme != "https" or target.netloc not in {"cloud.langfuse.com", "us.cloud.langfuse.com"}:
        log.warning("Langfuse Cloud URL is invalid")
        return None
    try:
        return Langfuse(
            public_key=cfg.langfuse_public_key.get_secret_value(),
            secret_key=cfg.langfuse_secret_key.get_secret_value(),
            base_url=cfg.langfuse_base_url,
            timeout=3,
            mask=redact,
            environment="evaluation"
            if cfg.ledger_schema.startswith("ledger_eval_")
            else "demo"
            if cfg.demo
            else "live",
            should_export_span=lambda span: span.name.startswith("ledger."),
        )
    except Exception as error:
        log.warning("Langfuse initialization failed (%s)", type(error).__name__)
        return None


@contextmanager
def span(name: str, **fields):
    sdk = client()
    observation = context = None
    if sdk:
        try:
            context = sdk.start_as_current_observation(name=f"ledger.{name}", **fields)
            observation = context.__enter__()
        except Exception as error:
            log.warning("Observation initialization failed (%s)", type(error).__name__)
            context = None
    try:
        yield observation
    finally:
        if context:
            try:
                # Exceptions may contain provider request details. Only report the sanitized outcome.
                context.__exit__(None, None, None)
            except Exception as error:
                log.warning("Observation completion failed (%s)", type(error).__name__)


def record(observation, **fields) -> None:
    if observation:
        try:
            observation.update(**fields)
        except Exception as error:
            log.warning("Observation update failed (%s)", type(error).__name__)


def trace_link(observation) -> tuple[str | None, str | None]:
    try:
        if observation and client():
            return observation.trace_id, client().get_trace_url(trace_id=observation.trace_id)
    except Exception as error:
        log.warning("Trace URL lookup failed (%s)", type(error).__name__)
    return None, None


def link_eval_item(sample, expected, run_label, trace_id, observation_id):
    """Publish anonymized evaluation inputs only. No raw fixtures or invoice data."""
    sdk = client()
    if not sdk or not trace_id:
        return False
    try:
        name = "ledger/reply-regression"
        item = sdk.create_dataset_item(
            dataset_name=name,
            id=correlation(f"{name}:{sample}"),
            input={"private_sample_number": sample},
            expected_output={"accepted_intents": sorted(expected)},
        )
        link = sdk.api.dataset_run_items.create(
            run_name=run_label, dataset_item_id=item.id, trace_id=trace_id, observation_id=observation_id
        )
        # The Experiments API indexes the root observation's OpenTelemetry attributes.
        trace.get_current_span().set_attributes(
            {
                "langfuse.experiment.id": link.dataset_run_id,
                "langfuse.experiment.name": run_label,
                "langfuse.experiment.dataset.id": item.dataset_id,
                "langfuse.experiment.item.id": item.id,
                "langfuse.experiment.item.root_observation_id": observation_id,
            }
        )
        return True
    except Exception as error:
        log.warning("Dataset association failed (%s)", type(error).__name__)
        return False


def verify_trace(trace_id: str):
    """Fetch remote observations. Never fall back to a locally held trace handle."""
    sdk = client()
    if not sdk:
        raise ValueError("Missing Langfuse project configuration.")
    sdk.flush()
    start = datetime.now(UTC) - timedelta(days=90)
    observations = []
    cursor = None
    while True:
        page = sdk.api.observations.get_many(
            trace_id=trace_id, fields="core,usage", from_start_time=start, limit=100, cursor=cursor
        )
        observations.extend(page.data)
        cursor = page.meta.cursor
        if not cursor:
            break
    if not observations or any(row.trace_id != trace_id for row in observations):
        raise ValueError("No matching remote trace found.")

    score_count = 0
    cursor = None
    while True:
        page = sdk.api.scores_v3.get_many_v3(
            trace_id=trace_id, from_timestamp=start, limit=100, cursor=cursor
        )
        score_count += len(page.data)
        cursor = page.meta.cursor
        if not cursor:
            break

    generations = [row for row in observations if row.type == "GENERATION"]
    costs = [(row.cost_details or {}).get("total") for row in generations]
    priced = [cost for cost in costs if cost is not None]
    finished = [row.end_time for row in observations if row.end_time]
    started = min(row.start_time for row in observations)
    return {
        "retrieved": True,
        "observations": len(observations),
        "generations": len(generations),
        "tools": sum(row.type == "TOOL" for row in observations),
        "reportedUsage": sum(bool(row.usage_details) for row in generations),
        "latency": (max(finished) - started).total_seconds() if finished else None,
        "scored": score_count,
        "usd": sum(priced) if priced and len(priced) == len(costs) else None,
    }
