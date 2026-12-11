"""Pure watchdog policy. Times use Unix seconds. 'pairing' only signals a manual action."""

from math import isfinite

DAY = 24 * 60 * 60
COOLDOWN = (10 * 60, 30 * 60, 60 * 60)
TRANSIENT = frozenset((408, 428, 503, 515))


def _time(value):
    return type(value) in (int, float) and isfinite(value) and value >= 0


def _clear_probes(state):
    state.update(first_closed=None, closed_probes=0)


def decide(previous, now, live, paired, reason, disconnected_at, stored_open=False):
    """Return the next JSON-compatible state and observe, reconnect or pairing.

    Persist the resulting state *before* issuing a reconnect. Only a confirmed
    open session clears a pairing lock. Rolling quotas survive successful opens.
    """
    state = dict(previous or {})
    if not _time(now):
        return state, "observe"
    last_probe = state.get("last_probe")
    if _time(last_probe) and now <= last_probe:
        return state, "observe"
    state["last_probe"] = now
    attempts = state.get("attempts", [])
    if not isinstance(attempts, list) or any(not _time(t) or t > now for t in attempts):
        # A damaged quota ledger cannot establish that a retry is safe.
        attempts = [now] * len(COOLDOWN)
    attempts = sorted(t for t in attempts if t > now - DAY)[-len(COOLDOWN):]
    state["attempts"] = attempts

    if live == "open" and paired is True:
        _clear_probes(state)
        state.update(last_open=now, pairing_required=False)
        return state, "observe"

    last_open = state.get("last_open")
    fresh_event = (_time(disconnected_at) and disconnected_at <= now
                   and (not _time(last_open) or disconnected_at > last_open))
    if fresh_event and type(reason) is int and reason not in TRANSIENT:
        state["pairing_required"] = True
    if live in ("close", "connecting") and paired is False:
        state["pairing_required"] = True
    if state.get("pairing_required") is True:
        _clear_probes(state)
        return state, "pairing"

    transient = fresh_event and type(reason) is int and reason in TRANSIENT
    no_event = reason is None and disconnected_at is None
    old_event = (_time(last_open) and _time(disconnected_at) and disconnected_at <= last_open
                 and (reason is None or type(reason) is int))
    # Evolution may retain the previous logout or no reason at all on transport loss.
    fallback = stored_open is True and (no_event or old_event)
    if (live != "close" or paired is not True or not _time(last_open)
            or last_open >= now or not (transient or fallback)):
        _clear_probes(state)
        return state, "observe"

    first = state.get("first_closed")
    probes = state.get("closed_probes", 0)
    if (not _time(first) or (transient and first < disconnected_at) or first > now
            or not _time(last_probe) or now - last_probe > 180
            or type(probes) is not int or probes < 1):
        first, probes = now, 0
    probes += 1
    state.update(first_closed=first, closed_probes=probes)
    if probes < 3 or now - first < (120 if transient else 300) or len(attempts) >= len(COOLDOWN):
        return state, "observe"
    if attempts and now - attempts[-1] < COOLDOWN[len(attempts) - 1]:
        return state, "observe"

    state["attempts"] = [*attempts, now]
    _clear_probes(state)
    return state, "reconnect"
