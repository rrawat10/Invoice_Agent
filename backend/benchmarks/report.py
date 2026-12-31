"""Create a shareable scorecard from local measurements. Never forward raw rows."""

import argparse
import json
import math
from collections import Counter
from pathlib import Path
from statistics import mean, median


def public_case(row, remote):
    checks = {key: bool(val) for key, val in row["checks"].items() if type(val) is bool}
    if row["passed"] != (bool(checks) and all(checks.values())):
        raise ValueError("Reported grade differs from its assertions")
    numeric = ("calls", "input", "output", "tools", "seconds", "modelMs", "usd", "intakeMs")
    record = {key: row.get(key) for key in numeric}
    if any(n is not None and type(n) not in (float, int) for n in record.values()):
        raise ValueError("Counters must contain numbers only")
    allowed = {"ambiguous", "contact_change", "stop", "other", "promise", "payment_claim", "dispute"}
    if set(row.get("actions", [])) - allowed:
        raise ValueError("Unexpected action label")
    if row.get("failure") and not str(row["failure"]).isidentifier():
        raise ValueError("Only failure categories can be shared")
    if any(not key.isidentifier() for key in checks):
        raise ValueError("Expected a dimension name")
    timing = row.get("timing", {})
    record.update(
        sample=int(row["sample"]),
        passed=row["passed"],
        checks=checks,
        failure=row.get("failure"),
        actions=row.get("actions", []),
        contextMs=timing.get("contextMs"),
        writeMs=timing.get("validationAndFlushMs"),
        remote={
            k: remote.get(k)
            for k in ("retrieved", "generations", "reportedUsage", "tools", "latency", "scored", "usd")
        },
    )
    evidence = record["remote"]
    if any(v is not None and type(v) not in (bool, int, float) for v in evidence.values()):
        raise ValueError("Only aggregate observations may leave the private directory.")
    return record


def baseline(data):
    for case in data["samples"]:
        checks = {
            k: v
            for k, v in case.items()
            if type(v) is bool
            and k not in {"passed", "review", "intake_exact", "compatible_intent", "dataset_linked"}
        }
        yield {
            "sample": case["sample"],
            "passed": case["passed"],
            "checks": checks,
            "actions": case["proposed"],
            "input": case.get("input_tokens"),
            "output": case.get("output_tokens"),
            "calls": case["calls"],
            "tools": case["tools"],
            "seconds": case["elapsed_seconds"],
            "modelMs": sum(g["durationMs"] for g in case["generations"]),
            "usd": case.get("estimatedUsd"),
        }


def distribution(values):
    if not values:
        return None
    ranked = sorted(values)
    return dict(
        count=len(ranked),
        mean=round(mean(values), 4),
        median=round(median(values), 4),
        p95=round(ranked[math.ceil(0.95 * len(ranked)) - 1], 4),
        maximum=max(ranked),
    )


def summarize(rows):
    dims = sorted({key for r in rows for key in r["checks"]})
    scores = {
        key: dict(
            correct=sum(x["checks"].get(key, False) for x in rows),
            evaluated=sum(key in x["checks"] for x in rows),
        )
        for key in dims
    }
    calls = [r for r in rows if r["calls"]]
    costs = [r["usd"] for r in calls if r["usd"] is not None]
    captured = [r["remote"] for r in rows if r["remote"].get("retrieved")]
    return {
        "total": len(rows),
        "passed": sum(r["passed"] for r in rows),
        "errors": dict(Counter(r.get("failure") for r in rows if r.get("failure"))),
        "checks": scores,
        "inputTokens": sum(r["input"] or 0 for r in rows),
        "outputTokens": sum(r["output"] or 0 for r in rows),
        "metered": sum(r["input"] is not None and r["output"] is not None for r in calls),
        "priced": len(costs),
        "knownUsd": round(sum(costs), 9),
        "usd": round(sum(costs), 9) if len(calls) == len(costs) else None,
        "latencySeconds": distribution([r["seconds"] for r in rows]),
        "calls": sum(r["calls"] for r in rows),
        "toolCalls": sum(r["tools"] for r in rows),
        "modelMs": distribution([r["modelMs"] for r in calls]),
        "contextMs": distribution([r["contextMs"] for r in rows if r["contextMs"] is not None]),
        "writeMs": distribution([r["writeMs"] for r in rows if r["writeMs"] is not None]),
        "cloud": {
            "verified": len(captured),
            "withScores": sum(bool(t.get("scored")) for t in captured),
            "generations": sum(t.get("generations", 0) for t in captured),
            "reportedUsage": sum(t.get("reportedUsage", 0) for t in captured),
            "tools": sum(t.get("tools", 0) for t in captured),
            "priced": sum(t.get("usd") is not None for t in captured),
            "seconds": distribution([t["latency"] for t in captured if t.get("latency") is not None]),
        },
    }


def export_run(name, suite, rows, remote, model, version):
    if list(range(1, len(rows) + 1)) != [r["sample"] for r in rows]:
        raise ValueError("Duplicate, reordered or missing sample")
    cases = [public_case(r, trace) for r, trace in zip(rows, remote, strict=True)]
    return dict(run=name, suite=suite, prompt=version, model=model, metrics=summarize(cases), cases=cases)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("file", type=Path, help="Private run JSONL or the baseline JSON")
    p.add_argument("--remote", type=Path, required=True)
    p.add_argument("--dest", type=Path, required=True)
    args = p.parse_args()
    remote = json.loads(args.remote.read_text())
    if args.file.suffix == ".json":
        payload = json.loads(args.file.read_text())
        run = export_run(
            args.dest.stem,
            "baseline",
            list(baseline(payload)),
            remote,
            payload["model"],
            payload["prompt_version"],
        )
    else:
        data = list(map(json.loads, args.file.read_text().splitlines()))
        info = data[0]
        run = export_run(args.dest.stem, info["suite"], data, remote, info["model"], info["prompt"])
    args.dest.parent.mkdir(exist_ok=True, parents=True)
    args.dest.write_text(json.dumps(run, indent=2, allow_nan=False) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
