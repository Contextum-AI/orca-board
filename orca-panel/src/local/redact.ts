// Masks secrets in every string the local source answers, as orca_board/redact.py does for the server
// (on by default there, always on here). The patterns are orca_board/redact.json, written so that Python's
// re and JavaScript's RegExp read them alike; JavaScript needs the u flag for that (\s, \b and classes as
// code points, strict escapes) and g to replace every match, as re.sub does.
import type { RedactData } from './data.ts'

export type Redactor = (text: string) => string

export function compileRedact(data: RedactData): Redactor {
  const rules = data.patterns.map((p) => ({
    rx: new RegExp(p.pattern, p.flags + 'gu'),
    repl: p.replacement ?? data.marker.replace('{kind}', p.kind)
  }))
  return (text: string) => {
    if (typeof text !== 'string' || !text) return text
    for (const r of rules) text = text.replace(r.rx, r.repl)
    return text
  }
}

/** The first `n` code points of `text`, and whether it had more (Python slices code points). */
export function capText(text: string, n: number): [string, boolean] {
  if (text.length <= n) return [text, false]
  const points = Array.from(text.slice(0, 2 * n + 2)) // a code point is at most two UTF-16 units
  return points.length > n ? [points.slice(0, n).join(''), true] : [text, false]
}

/**
 * How far past the cap a text is still read for secrets. The patterns are slow on very long unbroken text, so the
 * whole of a large body is not run through them; no known secret shape but a huge JSON Web Token is longer.
 */
export const REDACT_MARGIN = 4096

/**
 * `text` with its secrets masked first and then cut to `cap` characters, and whether text was left out
 * (orca_board/redact.py redact_then_cap). Cutting first would leave the start of a secret that the cut splits,
 * too short for any pattern. The part read ends at white space, so it splits no token of its own: masking can
 * shorten the text enough to bring the end of that part into view.
 */
export function redactThenCap(text: string, cap: number, redact: Redactor): [string, boolean] {
  let [part, more] = capText(text, cap + REDACT_MARGIN)
  if (more) {
    const end = /[ \t\r\n][^ \t\r\n]*$/.exec(part.slice(capText(part, cap)[0].length))
    if (end) part = part.slice(0, part.length - end[0].length)
  }
  const [out, cut] = capText(redact(part), cap)
  return [out, cut || more]
}

/** A copy of a JSON-able value with `redact` applied to every string value (object keys are kept). */
export function scrub(value: unknown, redact: Redactor): unknown {
  if (typeof value === 'string') return redact(value)
  if (Array.isArray(value)) return value.map((v) => scrub(v, redact))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = scrub(v, redact)
    return out
  }
  return value
}
