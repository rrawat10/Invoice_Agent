"""One record per provider attempt. Store only counters and controlled labels."""

from contextvars import ContextVar
from datetime import UTC, datetime
from time import monotonic

from langchain.agents.middleware import wrap_tool_call

# Standard text USD per million tokens. Snapshot the rates with each priced generation.
PRICES = {"gemini-2.5-flash": (0.30, 2.50, 0.03)}
active: ContextVar[dict | None] = ContextVar("usage", default=None)


def generation(model):
    entry = {"model": model.removeprefix("models/"), "state": "failed"}
    metrics = active.get()
    if metrics is not None:
        metrics["generations"].append(entry)
    return entry


def account(entry, usage):
    entry["state"] = "returned"
    inputs, outputs = usage.get("input_tokens"), usage.get("output_tokens")
    cached = (usage.get("input_token_details") or {}).get("cache_read", 0)
    reasoning = (usage.get("output_token_details") or {}).get("reasoning")
    if not all(isinstance(x, int) and x >= 0 for x in (inputs, outputs, cached)) or cached > inputs:
        return
    entry.update(input=inputs, output=outputs, cached=cached, reasoning=reasoning)
    rates = PRICES.get(entry["model"])
    if entry["model"] == "gemini-3.8-flash":
        # Standard per-million token pricing changes on 1 January 2027 (UTC).
        rates = (0.75, 3.75, 0.075) if datetime.now(UTC).year < 2027 else (1.50, 7.50, 0.15)
    if rates:
        entry["ratesPerMillion"] = list(rates)
        entry["estimatedUsd"] = round(
            ((inputs - cached) * rates[0] + outputs * rates[1] + cached * rates[2]) / 1_000_000, 10
        )


@wrap_tool_call
def measure_tool(request, handler):
    metrics = active.get()
    if metrics is None or request.tool is None:
        return handler(request)
    entry = {"name": request.tool.name, "state": "failed"}
    metrics["tools"].append(entry)
    start = monotonic()
    try:
        result = handler(request)
        entry["state"] = getattr(result, "status", "success")
        return result
    finally:
        entry["durationMs"] = round((monotonic() - start) * 1000)
