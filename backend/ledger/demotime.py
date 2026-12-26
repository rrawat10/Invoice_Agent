"""Wall time owns leases and audit timestamps. Only the business calendar is accelerated."""

from datetime import datetime


def business_time(state, wall):
    if not state.scenario:
        return wall
    # A paused clock does not consume any scheduled collection days.
    anchor = datetime.fromisoformat(state.scenario["anchor"])
    end = datetime.fromisoformat(state.scenario["paused"]) if state.scenario.get("paused") else wall
    return datetime.fromisoformat(state.scenario["start"]) + (end - anchor) * (86400 / state.seconds_per_day)


def wall_time(state, target):
    if not state.scenario:
        return target
    base = datetime.fromisoformat(state.scenario["start"])
    return datetime.fromisoformat(state.scenario["anchor"]) + (target - base) * (
        state.seconds_per_day / 86400
    )
