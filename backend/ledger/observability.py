import logging
from contextlib import contextmanager
from functools import lru_cache
from urllib.parse import urlsplit

from langfuse import Langfuse

from .config import config

log = logging.getLogger(__name__)


def redact(*, data, **_kwargs):
    # Hand-written spans only use numbers, booleans and internally assigned IDs.
    if isinstance(data, dict):
        return {
            key: value if isinstance(value, (bool, int, float)) else "[redacted]"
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
