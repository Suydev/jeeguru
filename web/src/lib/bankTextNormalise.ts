/** Mechanical repair of stored PYQ maths before QuestionText rendering.
 *
 * The bank's HTML-to-TeX converter left three always-wrong shapes in stored
 * $…$ spans. Each rule below matches a shape that is never correct TeX, so a
 * correctly rendering record is never altered:
 *
 * 1. Empty-group scripts — `\frac{{}^{a}}{{}_{b}}` (stacked sup/sub wrapped as
 *    `{{}^{a}}` instead of `{a}`) typesets as a detached script over an empty
 *    base. Unwrapped back to `{a}`.
 * 2. Entities inside maths — the ingest sanitiser escapes `>`/`<`/`&` in text
 *    nodes, so spans arrive as `&gt;` etc. KaTeX has no HTML decoder and the
 *    span fails, printing raw LaTeX. Decoded back to TeX operators.
 * 3. Square-root fractions — the converter wrote `\sqrt{a}` as
 *    `\frac{a}{\sqrt{\,}}` (the radicand became a numerator over an empty
 *    root) or as `\frac{\sqrt{\,}}{a}` (proven by stored equalities such as
 *    `\frac{\sqrt{\,}}{2}=1.4`). Both are restored to `\sqrt{a}`.
 * A thin space left directly before a script (`\,^{2}`) is the residue of a
 * stripped base; it detaches the exponent, so it is tightened away.
 */

const ENTITY_IN_MATH = /&(lt|gt|le|ge|ne|minus|times|nbsp|quot|#39|apos|amp);/i

/** `{{}^{a}}` / `{{}_{b}}` — a script on an empty group wrapped in braces —
 * unwraps to `{a}` / `{b}`. Scanner-based so the script content may nest
 * (`{{}_{\sqrt{\mathit{a}}}}`). */
function unwrapEmptyScriptGroups(tex: string): string {
  let out = tex
  for (let pass = 0; pass < 6; pass++) {
    let next = ''
    let i = 0
    let changed = false
    while (i < out.length) {
      const at = out.indexOf('{{}', i)
      if (at === -1) { next += out.slice(i); break }
      next += out.slice(i, at)
      let j = at + 3
      while (out[j] === ' ' || /^\\[,;:!>]/.test(out.slice(j, j + 2))) {
        j += out[j] === ' ' ? 1 : 2
      }
      if (out[j] !== '^' && out[j] !== '_') { next += '{{}'; i = at + 3; continue }
      j++
      while (out[j] === ' ') j++
      const grp = readGroup(out, j)
      if (!grp) { next += '{{}'; i = at + 3; continue }
      let k = grp.end
      while (out[k] === ' ') k++
      if (out[k] !== '}') { next += '{{}'; i = at + 3; continue }
      next += '{' + grp.inner + '}'
      i = k + 1
      changed = true
    }
    out = next
    if (!changed) break
  }
  return out
}

export function decodeEntitiesInMath(tex: string): string {
  return tex
    .replace(/&lt;/gi, '\\lt ')
    .replace(/&gt;/gi, '\\gt ')
    .replace(/&le;/gi, '\\leq ')
    .replace(/&ge;/gi, '\\geq ')
    .replace(/&ne;/gi, '\\neq ')
    .replace(/&minus;/gi, '-')
    .replace(/&times;/gi, '\\times ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
}

function tightenDetachedScripts(tex: string): string {
  return tex.replace(/(?:\\[,;:!])+(\s*[\^_])/g, '$1')
}

/** Read a balanced {...} group starting at `start` (which must be '{').
 * Returns the inner text and the index just past the closing brace. */
function readGroup(tex: string, start: number): { inner: string; end: number } | null {
  if (tex[start] !== '{') return null
  let depth = 0
  for (let i = start; i < tex.length; i++) {
    const ch = tex[i]
    if (ch === '\\') { i++; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return { inner: tex.slice(start + 1, i), end: i + 1 }
    }
  }
  return null
}

const EMPTY_ROOT = /^\\sqrt\s*\{\s*(?:\\,)?\s*\}$/

/** `\frac{X}{\sqrt{\,}}` is the converter's `\sqrt{X}`; restore it. A fraction
 * whose denominator is not an empty root is left in place and scanning
 * continues inside its groups, so a nested sqrt-fraction in the numerator or
 * denominator is still found; callers iterate to a fixpoint. */
function sqrtFractionsOnce(tex: string): string {
  let out = ''
  let i = 0
  while (i < tex.length) {
    const at = tex.indexOf('\\frac', i)
    if (at === -1) { out += tex.slice(i); break }
    out += tex.slice(i, at)
    let j = at + '\\frac'.length
    while (tex[j] === ' ') j++
    const num = readGroup(tex, j)
    if (!num) { out += '\\frac'; i = at + '\\frac'.length; continue }
    let k = num.end
    while (tex[k] === ' ') k++
    const den = readGroup(tex, k)
    if (!den) { out += '\\frac'; i = at + '\\frac'.length; continue }
    if (EMPTY_ROOT.test(den.inner.trim())) {
      out += '\\sqrt{' + num.inner + '}'
      i = den.end
    } else if (EMPTY_ROOT.test(num.inner.trim())) {
      // Mirror image: `\frac{\sqrt{\,}}{3}` is the same converter's `\sqrt{3}`
      // (proven by stored equalities like `\frac{\sqrt{\,}}{2}=1.4`).
      out += '\\sqrt{' + den.inner + '}'
      i = den.end
    } else {
      out += '\\frac'
      i = at + '\\frac'.length
    }
  }
  return out
}

function sqrtFractions(tex: string): string {
  let out = tex
  for (let pass = 0; pass < 4; pass++) {
    const next = sqrtFractionsOnce(out)
    if (next === out) break
    out = next
  }
  return out
}

function normalisePlainTex(tex: string): string {
  return tex
    // SpidR stores operator bounds as _\limits{...}; KaTeX expects _{...}.
    .replace(/_\s*\\limits\s*\{/g, '_{')
}

/** Normalise one TeX span without inventing content. */
export function normaliseBankTex(tex: string): string {
  let out = normalisePlainTex(tex)
  // Unwrap and sqrt-restore depend on each other (a sqrt-fraction can sit
  // inside an empty-group script and vice versa), so run the pair to a
  // fixpoint.
  for (let pass = 0; pass < 3; pass++) {
    const next = sqrtFractions(unwrapEmptyScriptGroups(out))
    if (next === out) break
    out = next
  }
  if (ENTITY_IN_MATH.test(out)) out = decodeEntitiesInMath(out)
  out = tightenDetachedScripts(out)
  return out
}

/**
 * Pre-HTML step: a separately delimited minus immediately before a digit is a
 * stored sign, not a TeX span. Convert it to Unicode minus so the surrounding
 * sup/sub tag can convert normally, and repair maths spans in place.
 * Dollar delimiters are intentionally kept here — the sup/sub regex guards on
 * the presence of '$' in its content, so converting to '\\(' prematurely would
 * let malformed nested spans through.
 */
export function normaliseBankText(text: string): string {
  if (!text) return text
  const base = text.replace(/\$\s*-\s*\$(?=\d)/g, '−')
  return base.replace(
    /\$\$([\s\S]*?)\$\$|\$((?:[^$\\]|\\.)*)\$/g,
    (match, display: string | undefined, inline: string | undefined) => {
      if (display !== undefined) return '$$' + normaliseBankTex(display) + '$$'
      if (inline !== undefined) return '$' + normaliseBankTex(inline) + '$'
      return match
    },
  )
}
