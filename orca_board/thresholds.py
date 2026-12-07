"""Health thresholds: what the page's health flags compare with (docs/reference/configuration.md).

The board only shows these flags; it never acts on them. Each threshold is either set by the operator
(`--threshold NAME=VALUE`, repeatable, or ORCA_BOARD_THRESHOLDS="NAME=VALUE,..."), derived from the
history of the source (`/api/profiles` passes the figures in), or a fixed default. GET /api/profiles
sends the result with where each value came from. Standard library only; no SQL here.
"""

import re

ENV = "ORCA_BOARD_THRESHOLDS"

# name on the command line -> (key in the API, default, lowest, highest, is a duration)
NAMES = {
    "stalled": ("stalled_s", None, 30, 86400, True),
    "gate_wait": ("gate_wait_s", 600, 30, 7 * 86400, True),
    "retries": ("retry_storm", 3, 1, 100, False),
    "fanout": ("fanout_children", None, 2, 10000, False),
    "depth": ("fanout_depth", None, 1, 100, False),
    "samples": ("long_running_min_samples", 5, 2, 1000, False),
    "window": ("window_runs", 20, 1, 200, False),
}
# Used when a threshold is not set and there is too little history to derive it from.
STALLED_DEFAULT = 300
FANOUT_DEFAULT = 12
DEPTH_DEFAULT = 3
# Derivation rules (see derive()).
MIN_HEARTBEAT_GAPS = 5
MIN_EARLIER_RUNS = 5
STALLED_HEARTBEATS = 3      # stalled after 3x the P95 gap between heartbeats ...
STALLED_RANGE = (60, 3600)  # ... kept within 1 min and 1 h
# Some Orca versions send no heartbeats at all: a busy worker then looks quiet until it reports. Stalled
# then means no message or presence change for half an hour, unless --threshold stalled=... says otherwise.
STALLED_NO_HEARTBEATS = 1800
FANOUT_FLOOR = 5            # a derived fan-out threshold is never below 5 children ...
DEPTH_FLOOR = 2             # ... or a depth of 2
LONG_RUNNING_PERCENTILE = 95

_UNITS = {"": 1, "s": 1, "m": 60, "h": 3600, "d": 86400}


def _value(name, raw):
    key, _default, lo, hi, is_time = NAMES[name]
    m = re.fullmatch(r"([0-9]{1,7})([smhd]?)", raw.strip().lower())
    if not m or (m.group(2) and not is_time):
        unit = " (seconds, or with s, m, h or d)" if is_time else ""
        raise ValueError("threshold %s: %r is not a whole number%s" % (name, raw[:40], unit))
    n = int(m.group(1)) * _UNITS[m.group(2)]
    if not lo <= n <= hi:
        raise ValueError("threshold %s: %s is outside %d..%d" % (name, raw.strip()[:40], lo, hi))
    return key, n


def parse(values):
    """'NAME=VALUE' items (each may hold several, comma-separated) -> {api key: int}. Later items win.
    Raises ValueError naming the bad item."""
    out = {}
    for raw in values:
        for item in str(raw or "").split(","):
            item = item.strip()
            if not item:
                continue
            name, sep, value = item.partition("=")
            name = name.strip().lower().replace("-", "_")
            if not sep or name not in NAMES:
                raise ValueError("threshold %r: use NAME=VALUE with NAME one of %s"
                                 % (item[:60], ", ".join(sorted(NAMES))))
            key, n = _value(name, value)
            out[key] = n
    return out


def window(configured):
    return configured.get("window_runs", NAMES["window"][1])


def derive(configured, history):
    """The thresholds for one run: `configured` (from parse()) wins; otherwise a value derived from
    `history` (the "history" object of board_sql.profiles()) when there is enough of it; otherwise the
    default. Returns (thresholds, derived_from), derived_from naming "configured", "history",
    "heartbeats", "no-heartbeats" or "default" for each threshold."""
    history = history or {}
    out, src = {}, {}

    def put(key, value, how):
        out[key] = value
        src[key] = how

    for key, default, _lo, _hi, _t in NAMES.values():
        if key in configured:
            put(key, configured[key], "configured")
        elif default is not None:
            put(key, default, "default")

    if "stalled_s" not in out:
        p95 = history.get("heartbeat_p95_s")
        if p95 is not None and history.get("heartbeat_gaps", 0) >= MIN_HEARTBEAT_GAPS:
            lo, hi = STALLED_RANGE
            put("stalled_s", max(lo, min(hi, STALLED_HEARTBEATS * p95)), "heartbeats")
        elif history.get("heartbeats") == 0:
            put("stalled_s", STALLED_NO_HEARTBEATS, "no-heartbeats")
        else:
            put("stalled_s", STALLED_DEFAULT, "default")
    enough = history.get("earlier_runs", 0) >= MIN_EARLIER_RUNS
    if "fanout_children" not in out:
        if enough and history.get("fanout_p95") is not None:
            put("fanout_children", max(FANOUT_FLOOR, history["fanout_p95"]), "history")
        else:
            put("fanout_children", FANOUT_DEFAULT, "default")
    if "fanout_depth" not in out:
        if enough and history.get("depth_p95") is not None:
            put("fanout_depth", max(DEPTH_FLOOR, history["depth_p95"]), "history")
        else:
            put("fanout_depth", DEPTH_DEFAULT, "default")
    out["long_running_percentile"] = LONG_RUNNING_PERCENTILE
    return out, src
