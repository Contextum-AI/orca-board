"""The redaction patterns as data (orca_board/redact.json): every pattern compiles in Python, is written
in the syntax Python's re and JavaScript's RegExp share, and redact() gives the recorded answers.

tests/plugin/redact.test.ts is the JavaScript side: the same patterns compile there (with the u flag)
and give the same answers on the same cases. Syntax that differs between the two engines, and how the
file avoids it:

  - end of text: Python ``\\Z``; JavaScript has no ``\\Z`` (without the u flag it silently means a literal
    "Z"). The file uses ``(?![\\s\\S])``, which means "end of text" in both.
  - flags: Python's inline ``(?i)`` / ``(?s)`` are a syntax error in JavaScript. The file has a ``flags``
    field (letters s and i), turned into re.S / re.I here and into RegExp flags there.
  - identity escapes: ``\\"`` in a character class is a plain quote in Python but an error in JavaScript
    with the u flag. The file writes the quote unescaped.
  - replacements: Python ``\\1``, JavaScript ``$1``. The file uses ``$1``; redact.py converts it.

Behaviour that is not syntax, for the phase 2 reader to keep in mind: Python str patterns are Unicode
aware (``\\d`` and ``\\b`` include non-ASCII digits and letters, and ``i`` folds e.g. the Kelvin sign to
k), JavaScript's ``\\d`` and ``\\b`` are ASCII only even with u. On ASCII text, which is what the patterns
look for, the two agree; the shared cases check that.
"""

import json
import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from orca_board import redact  # noqa: E402

DATA = os.path.join(ROOT, "orca_board", "redact.json")
CASES = os.path.join(ROOT, "tests", "golden", "redact.json")

# Python-only syntax the file must not use (see the module docstring).
NOT_PORTABLE = [
    (re.compile(r"\\[AZz]"), "\\A, \\Z or \\z (use (?![\\s\\S]) for the end of text)"),
    (re.compile(r"\(\?[aiLmsux-]+[:)]"), "inline flags (use the flags field)"),
    (re.compile(r"\(\?P[<=>]"), "Python named groups"),
    (re.compile(r"\(\?>|[*+?}]\+"), "atomic groups or possessive quantifiers"),
    (re.compile(r"\\[\"'<>@&;,:=%/ ]"), "an escape of a character that needs none (an error in JavaScript with u)"),
]


def load():
    with open(DATA, encoding="utf-8") as fh:
        return json.load(fh)


class RedactDataTests(unittest.TestCase):

    def test_every_pattern_compiles_in_python(self):
        doc = load()
        self.assertTrue(doc["patterns"])
        for p in doc["patterns"]:
            self.assertRegex(p["flags"], r"^[si]*$", p["kind"])
            flags = (re.S if "s" in p["flags"] else 0) | (re.I if "i" in p["flags"] else 0)
            re.compile(p["pattern"], flags)

    def test_patterns_use_portable_syntax(self):
        for p in load()["patterns"]:
            for rx, what in NOT_PORTABLE:
                self.assertIsNone(rx.search(p["pattern"]), "%s uses %s" % (p["kind"], what))

    def test_replacements(self):
        doc = load()
        self.assertIn("{kind}", doc["marker"])
        for p in doc["patterns"]:
            if "replacement" not in p:
                continue
            repl = p["replacement"]
            self.assertIn(doc["marker"].replace("{kind}", p["kind"]), repl, p["kind"])
            self.assertNotRegex(re.sub(r"\$\d", "", repl), r"[$\\]", p["kind"])

    def test_module_loads_the_file_in_order(self):
        doc = load()
        self.assertEqual([k for k, _rx, _r in redact._PATTERNS], [p["kind"] for p in doc["patterns"]])
        self.assertEqual([rx.pattern for _k, rx, _r in redact._PATTERNS], [p["pattern"] for p in doc["patterns"]])

    def test_replacement_conversion(self):
        self.assertEqual(redact._replacement("$1[redacted:x]@"), r"\g<1>[redacted:x]@")
        self.assertEqual(re.sub("(a)b", redact._replacement("$1-$1"), "ab"), "a-a")

    def test_shared_cases(self):
        """The cases the JavaScript test runs too (tests/golden/redact.json)."""
        with open(CASES, encoding="utf-8") as fh:
            cases = json.load(fh)["cases"]
        self.assertGreater(len(cases), 20)
        for c in cases:
            text = "".join(c["pieces"])
            self.assertEqual(redact.redact(text), c["want"], text)


class WordBoundaryTests(unittest.TestCase):

    def test_a_secret_glued_to_a_non_ascii_letter_is_missed_in_python(self):
        """The known limit of the docstring above, stated in orca-panel/ACCESS.md: for Python such a letter is part
        of a word, so a pattern that starts at a word boundary does not match. (JavaScript masks these.) When this
        fails because the text is masked, the limit is gone: update ACCESS.md, configuration.md and security.md."""
        token = "ghp_" + "a1B2" * 9
        for before in ("", " ", "(", "\u2026"):
            self.assertNotIn(token, redact.redact(before + token))
        for before in ("\u00e9", "\u00df"):
            self.assertIn(token, redact.redact(before + token))

if __name__ == "__main__":
    unittest.main()
