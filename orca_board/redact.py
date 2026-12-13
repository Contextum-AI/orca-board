"""Mask secrets in text the board sends to the browser.

Orca's database holds free text written by agents: task specs, results, worker errors, gate questions and
message bodies. Agents paste command output, environment dumps and config files into that text, so a token
can end up on screen or in an API response. Every string the API returns goes through `scrub()` (unless the
server runs with --no-redact), which replaces each match with a marker such as ``[redacted:github-token]``.

The patterns are deliberately specific (known prefixes and shapes) so ordinary prose is left alone. They are
a safety net, not a guarantee: a secret with no recognisable shape is not found.

The patterns are data, in ``orca_board/redact.json`` (kind, pattern, flags, replacement), written so that
Python's ``re`` and JavaScript's ``RegExp`` read them the same way; the plugin's local reader loads the same
file. See the ``about`` text there for the portability rules.
"""

import json
import re
from importlib.resources import files

MARK = "[redacted:%s]"

_FLAGS = {"s": re.S, "i": re.I}


def _replacement(template):
    """A JavaScript-style replacement ($1 = group 1) as a Python re.sub template."""
    return re.sub(r"\$(\d)", r"\\g<\1>", template.replace("\\", "\\\\"))


def load_patterns(doc):
    """[(kind, compiled pattern, re.sub template)] from the parsed redact.json, in file order. A pattern
    without a replacement is replaced by the marker of its kind."""
    out = []
    for p in doc["patterns"]:
        flags = 0
        for letter in p.get("flags", ""):
            flags |= _FLAGS[letter]
        repl = p.get("replacement")
        out.append((p["kind"], re.compile(p["pattern"], flags),
                    _replacement(repl) if repl is not None else doc["marker"].replace("{kind}", p["kind"])))
    return out


def _read():
    return json.loads(files(__package__).joinpath("redact.json").read_text(encoding="utf-8"))


# (kind, compiled pattern, replacement). Order matters: specific shapes first, the generic KEY=value last,
# and a later pattern never re-matches a marker an earlier one wrote.
_PATTERNS = load_patterns(_read())


def redact(text):
    """Return `text` with every recognised secret replaced by a marker. Non-strings pass through."""
    if not isinstance(text, str) or not text:
        return text
    for _kind, rx, repl in _PATTERNS:
        text = rx.sub(repl, text)
    return text


# How far past the cap a text is still read for secrets. The patterns are slow on very long unbroken text, so
# the whole of a large body is not run through them; no known secret shape but a huge JSON Web Token is longer.
MARGIN = 4096


def redact_then_cap(text, cap):
    """(`text` with its secrets masked first and then cut to `cap` characters, whether text was left out).

    Cutting first would leave the start of a secret that the cut splits, too short for any pattern. The part
    read ends at white space, so it splits no token of its own: masking can shorten the text enough to bring
    the end of that part into view. The plugin's reader does the same (redactThenCap in src/local/redact.ts)."""
    part = text[:cap + MARGIN]
    more = len(part) < len(text)
    if more:
        end = max(part.rfind(c, cap) for c in " \t\r\n")
        if end >= 0:
            part = part[:end]
    out = redact(part)
    return out[:cap], more or len(out) > cap


def scrub(obj):
    """A copy of a JSON-able value with `redact()` applied to every string value (dict keys are kept)."""
    if isinstance(obj, str):
        return redact(obj)
    if isinstance(obj, dict):
        return {k: scrub(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [scrub(v) for v in obj]
    return obj
