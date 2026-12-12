/** Mechanical repair of stored PYQ maths before QuestionText rendering.
 *
 * Two generations of rules live here, merged 2026-12-08 for the SpidR bank
 * swap. Every rule matches a shape that is never correct TeX, so a correctly
 * rendering record is never altered:
 *
 * From the old bank's HTML-to-TeX converter (render repair):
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
 *
 * From the SpidR store (swap repair): double-encoded commands (`\\sin`),
 * blank-fill underscores inside \text{...}, simple \ce{...} species,
 * plain-TeX \eqalign/\matrix environments, scripts starting with \left,
 * `_\limits` bounds, `\circC`, align→aligned, the stacked-fraction
 * \raise/\hbox idiom, adjacent-span `$$` seams, a lone $\over$ span inside
 * a prose script group, shredded delimiters, embedded <style> blocks, and
 * (in QuestionText) table-cell space runs. Each is documented at its rule.
 */

const ENTITY_IN_MATH = /&(lt|gt|le|ge|ne|minus|times|nbsp|quot|#39|apos|amp|alpha|beta|gamma|delta|epsilon|theta|lambda|mu|nu|pi|rho|sigma|phi|omega|plusmn|infin|deg|middot|hellip|prime|Prime|divide|prop|ang|perp|parallel|sim|approx|equiv|isin|notin|sub|sup|cap|cup|int|sum|prod|radic|larr|rarr|uarr|darr|harr|reals);/i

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

/** Index of the `}` matching the `{` at openIdx, or -1. Backslash-escaped braces do not count. */
function matchBrace(tex: string, openIdx: number): number {
  let depth = 0
  for (let i = openIdx; i < tex.length; i++) {
    const ch = tex[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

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

/** The same empty-group shape with whitespace between the outer brace and
 * the empty group (`{ {}^{a} }`), which the scanner above does not match.
 * Regex-based; the script group may nest one level. */
function unwrapSpacedEmptyScriptGroups(tex: string): string {
  const pattern = /\{\s*\{\}\s*(?:\\[,;:!> ])*\s*[\^_]\s*(\{(?:[^{}]|\{[^{}]*\})*\})\s*\}/g
  let out = tex
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(pattern, (_match, inner: string) => inner)
    if (next === out) break
    out = next
  }
  return out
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
    .replace(/&alpha;/gi, '\\alpha ').replace(/&beta;/gi, '\\beta ')
    .replace(/&gamma;/gi, '\\gamma ').replace(/&delta;/gi, '\\delta ')
    .replace(/&epsilon;/gi, '\\epsilon ').replace(/&theta;/gi, '\\theta ')
    .replace(/&lambda;/gi, '\\lambda ').replace(/&mu;/gi, '\\mu ')
    .replace(/&nu;/gi, '\\nu ').replace(/&pi;/gi, '\\pi ')
    .replace(/&rho;/gi, '\\rho ').replace(/&sigma;/gi, '\\sigma ')
    .replace(/&phi;/gi, '\\phi ').replace(/&omega;/gi, '\\omega ')
    .replace(/&plusmn;/gi, '\\pm ').replace(/&infin;/gi, '\\infty ')
    .replace(/&deg;/gi, '^{\\circ}').replace(/&middot;/gi, '\\cdot ')
    .replace(/&hellip;/gi, '\\dots ').replace(/&prime;/gi, "'")
    .replace(/&Prime;/gi, "''").replace(/&divide;/gi, '\\div ')
    .replace(/&prop;/gi, '\\propto ').replace(/&ang;/gi, '\\angle ')
    .replace(/&perp;/gi, '\\perp ').replace(/&parallel;/gi, '\\parallel ')
    .replace(/&sim;/gi, '\\sim ').replace(/&approx;/gi, '\\approx ')
    .replace(/&equiv;/gi, '\\equiv ').replace(/&isin;/gi, '\\in ')
    .replace(/&notin;/gi, '\\notin ').replace(/&sub;/gi, '\\subset ')
    .replace(/&sup;/gi, '\\supset ').replace(/&cap;/gi, '\\cap ')
    .replace(/&cup;/gi, '\\cup ').replace(/&int;/gi, '\\int ')
    .replace(/&sum;/gi, '\\sum ').replace(/&prod;/gi, '\\prod ')
    .replace(/&radic;/gi, '\\sqrt').replace(/&larr;/gi, '\\leftarrow ')
    .replace(/&rarr;/gi, '\\rightarrow ').replace(/&uarr;/gi, '\\uparrow ')
    .replace(/&darr;/gi, '\\downarrow ').replace(/&harr;/gi, '\\leftrightarrow ')
    .replace(/&reals;/gi, '\\mathbb{R}')
}

function tightenDetachedScripts(tex: string): string {
  return tex.replace(/(?:\\[,;:!])+(\s*[\^_])/g, '$1')
}

const DOUBLE_BACKSLASH_COMMANDS =
  'left|right|frac|sqrt|sin|cos|tan|sec|csc|cot|log|ln|exp|pi|theta|alpha|beta|gamma|delta|epsilon|lambda|mu|nu|rho|sigma|phi|omega|infty|sum|int|prod|lim|limits|cdot|times|le|ge|ne|to|in|over|mathrm|text|mathop|begin|end|hbar|partial|nabla|approx|pm|mp|div|propto|forall|exists|Delta|Theta|Lambda|Sigma|Omega|Phi|Psi'

/**
 * SpidR double-encodes some commands as `\\sin` (a line-break token followed by
 * the command name as plain letters). KaTeX then prints the name instead of the
 * symbol. Collapse `\\<command>` to `\<command>` only for known command names
 * and never when a third backslash precedes (a real `\\\sin` row break).
 */
function collapseDoubleBackslashCommands(tex: string): string {
  const re = new RegExp(
    String.raw`(?<!\\)\\\\(` + DOUBLE_BACKSLASH_COMMANDS + String.raw`)(?![A-Za-z])`,
    'g',
  )
  return tex.replace(re, '\\$1')
}

/**
 * Blank-fill underscores inside \text{...} are literal characters, but KaTeX
 * reads a bare `_` as a subscript marker and fails the whole span. Escape them
 * inside \text groups only; \mathrm and real subscripts are untouched.
 */
function escapeUnderscoresInTextGroups(tex: string): string {
  const re = /\\text\s*\{/g
  let out = ''
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(tex)) !== null) {
    const openIdx = m.index + m[0].length - 1
    const closeIdx = matchBrace(tex, openIdx)
    if (closeIdx < 0) break
    const inner = tex.slice(openIdx + 1, closeIdx)
    out += tex.slice(last, openIdx + 1) + inner.replace(/(?<!\\)_/g, '\\_')
    last = closeIdx
    re.lastIndex = closeIdx
  }
  return out + tex.slice(last)
}

/**
 * Narrow \ce{...} (mhchem, unknown to KaTeX) converter for simple species:
 * element letters stay, digit runs after a letter become subscripts, and
 * braced ^{...} charge groups pass through verbatim. Anything richer is
 * left byte-identical so the audit keeps flagging it.
 */
function convertChemicalFormulae(tex: string): string {
  const re = /\\ce\s*\{/g
  let out = ''
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(tex)) !== null) {
    const openIdx = m.index + m[0].length - 1
    const closeIdx = matchBrace(tex, openIdx)
    if (closeIdx < 0) break
    const inner = tex.slice(openIdx + 1, closeIdx)
    let converted: string | null = null
    if (/^[A-Za-z0-9{}^+\-]+$/.test(inner) && !inner.includes('\\')) {
      let buf = ''
      let ok = true
      for (let i = 0; i < inner.length; i++) {
        const ch = inner[i]
        if (/[0-9]/.test(ch)) {
          let j = i
          while (j < inner.length && /[0-9]/.test(inner[j])) j++
          const prev = buf.slice(-1)
          if (/[A-Za-z]/.test(prev)) buf += '_{' + inner.slice(i, j) + '}'
          else if (prev === '}') buf += inner.slice(i, j)
          else {
            ok = false
            break
          }
          i = j - 1
        } else if (ch === '^' && inner[i + 1] === '{') {
          const end = matchBrace(inner, i + 1)
          if (end < 0) {
            ok = false
            break
          }
          buf += inner.slice(i, end + 1)
          i = end
        } else if (/[A-Za-z]/.test(ch)) {
          buf += ch
        } else {
          ok = false
          break
        }
      }
      if (ok) converted = buf
    }
    out += tex.slice(last, m.index) + (converted ?? tex.slice(m.index, closeIdx + 1))
    last = closeIdx + 1
    re.lastIndex = closeIdx + 1
  }
  return out + tex.slice(last)
}

/**
 * Plain-TeX \eqalign{...} / \matrix{...} with \cr row breaks are unknown to
 * KaTeX. Convert to the equivalent aligned / matrix environments, which
 * typeset the same rows. Bodies are brace-matched, never regex-guessed.
 */
function convertPlainTexEnvironments(tex: string): string {
  const re = /\\(eqalign|matrix)\s*\{/g
  let out = tex
  let m: RegExpExecArray | null
  re.lastIndex = 0
  while ((m = re.exec(out)) !== null) {
    const openIdx = m.index + m[0].length - 1
    const closeIdx = matchBrace(out, openIdx)
    if (closeIdx < 0) break
    const body = out.slice(openIdx + 1, closeIdx).replace(/\\cr(?![A-Za-z])/g, '\\\\')
    const env = m[1] === 'eqalign' ? 'aligned' : 'matrix'
    const replacement = '\\begin{' + env + '}' + body + '\\end{' + env + '}'
    out = out.slice(0, m.index) + replacement + out.slice(closeIdx + 1)
    re.lastIndex = m.index + replacement.length
  }
  return out
}

/**
 * `x^\left(...\right)` is a KaTeX error: a script cannot start with \left.
 * Brace the script: `x^{\left(...\right)}`. The \right delimiter token is
 * part of the script, so the closing brace goes after it.
 */
function braceBareLeftScripts(tex: string): string {
  let out = tex
  for (let guard = 0; guard < 8; guard++) {
    const m = /[\^_]\s*\\left/.exec(out)
    if (!m) break
    const scriptIdx = m.index
    const leftIdx = m.index + m[0].length - 5
    // Find the \right that matches this \left (nesting-aware).
    let depth = 0
    let rightEnd = -1
    const scan = /\\(left|right)/g
    scan.lastIndex = leftIdx
    let sm: RegExpExecArray | null
    while ((sm = scan.exec(out)) !== null) {
      if (sm[1] === 'left') depth++
      else {
        depth--
        if (depth === 0) {
          let j = sm.index + sm[0].length
          if (out[j] === '\\') {
            j++
            while (j < out.length && /[A-Za-z]/.test(out[j])) j++
            if (j === sm.index + sm[0].length + 1) j++ // \&-style single char delimiter like \}
          } else if (j < out.length) {
            j++
          }
          rightEnd = j
          break
        }
      }
    }
    if (rightEnd < 0) break
    out =
      out.slice(0, scriptIdx + 1) +
      '{' +
      out.slice(scriptIdx + 1, rightEnd) +
      '}' +
      out.slice(rightEnd)
  }
  return out
}

function normalisePlainTex(tex: string): string {
  let out = tex
    // KaTeX has no align/align* environment; aligned typesets the same rows.
    .replace(/\\begin\{align\*?\}/g, '\\begin{aligned}')
    .replace(/\\end\{align\*?\}/g, '\\end{aligned}')
    // SpidR stores operator bounds as _\limits{...}; KaTeX expects _{...}.
    .replace(/_\s*\\limits\s*\{/g, '_{')
    // Same store, bare-atom form: _\limits1, _\limits\alpha, _\limits 0^{...}.
    // KaTeX rejects all of these ("Expected group after '_'").
    .replace(/_\\limits\s*(\\[A-Za-z]+|[A-Za-z0-9])/g, '_{$1}')
    // \circC is not a command; \circ C is.
    .replace(/\\circ(?=[A-Za-z])/g, '\\circ ')
  out = collapseDoubleBackslashCommands(out)
  out = escapeUnderscoresInTextGroups(out)
  out = convertChemicalFormulae(out)
  out = convertPlainTexEnvironments(out)
  out = braceBareLeftScripts(out)
  return out
}

/** Normalise one TeX span without inventing content. */
export function normaliseBankTex(tex: string): string {
  let out = normalisePlainTex(tex)
  // Unwrap and sqrt-restore depend on each other (a sqrt-fraction can sit
  // inside an empty-group script and vice versa), so run the pair to a
  // fixpoint. Both unwrap variants run: the scanner takes the tight shape
  // at any nesting depth, the regex takes the whitespace-separated shape.
  for (let pass = 0; pass < 3; pass++) {
    const next = sqrtFractions(unwrapSpacedEmptyScriptGroups(unwrapEmptyScriptGroups(out)))
    if (next === out) break
    out = next
  }
  if (ENTITY_IN_MATH.test(out)) out = decodeEntitiesInMath(out)
  // &k;_p: alignment tab fused with the next variable (93 questions).
  out = out.replace(/&(?!(?:le|ge|ne|lt|gt|mu|pi|nu|xi|pm|in|to);)([A-Za-z]{1,2});/g, '&$1')
  out = tightenDetachedScripts(out)
  return out
}

/**
 * The stacked-fraction idiom `{\raise0.5ex\hbox{$\scriptstyle A$} \kern-0.1em/
 * \kern-0.15em \lower0.25ex\hbox{$\scriptstyle B$}}` is plain-TeX for A/B.
 * It contains nested $...$ spans, so it is rewritten on the whole text before
 * span splitting. A and B are captured with one level of brace nesting.
 */
const RAISE_IDIOM =
  /\{\\raise[0-9.]*ex\\hbox\{\$\\scriptstyle\s*((?:[^{}]|\{[^{}]*\})*?)\$\}\s*\\kern-?[0-9.]+em\/\\kern-?[0-9.]+em\s*\\lower[0-9.]*ex\\hbox\{\$\\scriptstyle\s*((?:[^{}]|\{[^{}]*\})*?)\$\}\}/g

/**
 * Two inline spans written back to back ($A$$B$) put a `$$` seam in the text.
 * Later stages read that seam as a display-math opener, which throws every
 * following span pairing off and leaves the second span's commands as raw
 * prose. Merge directly adjacent inline spans into one ($A B$): TeX math
 * mode ignores the joining space, so the typeset result is unchanged.
 * Genuine display spans are copied verbatim and never merged into, and a
 * display opener with no closing pair is left for the shredded-delimiter
 * rules in normaliseBankText.
 */
function mergeAdjacentInlineSpans(text: string): string {
  // Index of the `$` closing an inline span whose content starts at `from`,
  // or -1. Backslash escapes inside the span do not close it.
  const inlineClose = (from: number): number => {
    for (let i = from; i < text.length; i++) {
      if (text[i] === '\\') {
        i++
        continue
      }
      if (text[i] === '$') return i
    }
    return -1
  }
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text[i] !== '$') {
      out += text[i]
      i++
      continue
    }
    if (text[i + 1] === '$') {
      const close = text.indexOf('$$', i + 2)
      if (close < 0) {
        out += '$$'
        i += 2
        continue
      }
      out += text.slice(i, close + 2)
      i = close + 2
      continue
    }
    const close = inlineClose(i + 1)
    if (close < 0) {
      out += '$'
      i++
      continue
    }
    let content = text.slice(i + 1, close)
    let end = close
    // Absorb directly adjacent inline spans into this one. A span opening
    // with a script (^ or _) bound to an empty base as its own span; merged
    // bare it would bind to the previous span's last atom instead (changing
    // the meaning, or erroring as a double script), so give it an empty
    // group to bind to, exactly as it rendered standalone.
    while (
      text[end + 1] === '$' &&
      text[end + 2] !== undefined &&
      text[end + 2] !== '$'
    ) {
      const nextClose = inlineClose(end + 2)
      if (nextClose < 0) break
      const incoming = text.slice(end + 2, nextClose)
      content += (/^\s*[\^_]/.test(incoming) ? ' {}' : ' ') + incoming
      end = nextClose
    }
    out += '$' + content + '$'
    i = end + 1
  }
  return out
}

/**
 * A script the source converter left OUTSIDE the span it belongs to:
 * `$\omega$_{1}` closes the maths before the subscript, so the script
 * reaches the renderer as prose, where Markdown eats the underscore and
 * prints `{1}` literally (the SHM drill screenshot, 2026-12-08). Absorb a
 * braced script that directly follows an inline span into that span
 * (`$\omega_{1}$`). The shape is never correct TeX as stored; absorption
 * is refused when the span is empty or already ends in a script of the
 * same kind, which would double-script and fail the whole span.
 */
function absorbTrailingScripts(text: string): string {
  const inlineClose = (from: number): number => {
    for (let i = from; i < text.length; i++) {
      if (text[i] === '\\') {
        i++
        continue
      }
      if (text[i] === '$') return i
    }
    return -1
  }
  const endsWithScript = (content: string, marker: string): boolean => {
    const tail = content.replace(/\s+$/, '')
    if (!tail) return false
    if (tail.endsWith('}')) {
      let depth = 0
      for (let i = tail.length - 1; i >= 0; i--) {
        if (tail[i] === '}') depth++
        else if (tail[i] === '{') {
          depth--
          if (depth === 0) return tail[i - 1] === marker
        }
      }
      return false
    }
    return (
      tail.length >= 2 &&
      tail[tail.length - 2] === marker &&
      /[A-Za-z0-9]/.test(tail[tail.length - 1])
    )
  }
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text[i] !== '$') {
      out += text[i]
      i++
      continue
    }
    if (text[i + 1] === '$') {
      const close = text.indexOf('$$', i + 2)
      if (close < 0) {
        out += '$$'
        i += 2
        continue
      }
      out += text.slice(i, close + 2)
      i = close + 2
      continue
    }
    const close = inlineClose(i + 1)
    if (close < 0) {
      out += '$'
      i++
      continue
    }
    let content = text.slice(i + 1, close)
    let end = close
    while (content.trim() !== '') {
      const gap = text[end + 1] === ' ' ? 1 : 0
      if (
        (text[end + 1 + gap] !== '_' && text[end + 1 + gap] !== '^') ||
        text[end + 2 + gap] !== '{'
      ) break
      const grp = readGroup(text, end + 2 + gap)
      if (!grp) break
      // A script group holding a nested span is a different, pathological
      // shape; absorbing it would put $ signs inside the span and break
      // every later pairing, so it stays as stored.
      if (grp.inner.includes('$')) break
      if (endsWithScript(content, text[end + 1 + gap])) break
      content += text[end + 1 + gap] + '{' + grp.inner + '}'
      end = grp.end - 1
    }
    out += '$' + content + '$'
    i = end + 1
  }
  return out
}

/**
 * A lone $\over$ span inside a prose script group (e^{-{1 $\over$ 2}}) belongs
 * to an expression the source converter never delimited. Unbracing the \over
 * (the rule in normaliseBankText) leaves the whole expression as raw prose,
 * so wrap the script expression instead — base, script marker and its
 * balanced group — in dollars with the \over unbraced, and the expression
 * typesets as one span. The repair is refused (text left byte-identical)
 * when the group crosses a $ boundary or never closes. $\over$ spans outside
 * a script group keep the existing treatment.
 */
function wrapScriptGroupOver(text: string): string {
  const OVER_SPAN = '$\\over$'
  let out = ''
  let copied = 0
  let from = 0
  while (true) {
    const at = text.indexOf(OVER_SPAN, from)
    if (at < 0) break
    // Backward scan for a script brace (^{ or _{) whose group is still open
    // at `at`. A $ met first means the group crosses a span boundary.
    let scriptAt = -1
    let entered = 0
    for (let j = at - 1; j >= copied; j--) {
      const ch = text[j]
      if (ch === '$') break
      if (ch === '}') entered++
      else if (ch === '{') {
        if (entered > 0) {
          entered--
          continue
        }
        if (text[j - 1] === '^' || text[j - 1] === '_') {
          scriptAt = j - 1
          break
        }
        // An unclosed non-script group also contains `at`; keep looking out.
      }
    }
    if (scriptAt < 0) {
      from = at + OVER_SPAN.length
      continue
    }
    // Base: a \command or an alphanumeric run immediately before the marker.
    let baseStart = scriptAt
    if (/[A-Za-z0-9]/.test(text[baseStart - 1] ?? '')) {
      while (baseStart > copied && /[A-Za-z0-9]/.test(text[baseStart - 1])) {
        baseStart--
      }
      if (text[baseStart - 1] === '\\') baseStart--
    } else {
      from = at + OVER_SPAN.length
      continue
    }
    // Forward scan for the script brace's matching close. The only $ signs
    // allowed inside the group are the two of the $\over$ span itself.
    let depth = 0
    let close = -1
    for (let j = scriptAt + 1; j < text.length; j++) {
      const ch = text[j]
      if (ch === '$' && j !== at && j !== at + OVER_SPAN.length - 1) break
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          close = j
          break
        }
      }
    }
    if (close < 0) {
      from = at + OVER_SPAN.length
      continue
    }
    const slice = text
      .slice(baseStart, close + 1)
      .replace(OVER_SPAN, '\\over')
    out += text.slice(copied, baseStart) + '$' + slice + '$'
    copied = close + 1
    from = close + 1
  }
  return out + text.slice(copied)
}

/**
 * Rendered MathJax pasted into a bank record (2026-12-10, ml89h5wn): a
 * span.math-inline holding hidden <mathml>/<asciimath> source plus an
 * <mjx-container> SVG. Left in, the hidden source's $...$ pairs swallow the
 * whole blob into one maths span and pages of SVG path data print where the
 * formula belonged. Recover the formula from the asciimath source; a blob
 * with no recoverable source is dropped whole, never printed. Mirrors
 * recover_rendered_mathjax in jeeguru/pyq_bank.py.
 */
function asciimathToLatex(source: string): string {
  let tex = source.trim()
  tex = tex.replace(/\bbar\(([A-Za-z])\)/g, '\\bar{$1}')
  tex = tex.replace(/\bln\b/g, '\\ln')
  tex = tex.replace(/\^\(([^()]*)\)/g, '^{$1}')
  tex = tex.replace(/_\(([^()]*)\)/g, '_{$1}')
  for (let pass = 0; pass < 4; pass++) {
    tex = tex.replace(/\(([^()]*)\)\/\(([^()]*)\)/g, '\\frac{$1}{$2}')
  }
  tex = tex.replace(/(\d)(dm|cm|mm|m)(\^\{)/g, '$1\\,\\mathrm{$2}$3')
  tex = tex.replace(/(\d)K(?![A-Za-z])/g, '$1\\,\\mathrm{K}')
  return tex
}

export function recoverRenderedMathjax(text: string): string {
  if (!text.includes('mjx-container') && !text.includes('<mathml') && !text.includes('<asciimath')) {
    return text
  }
  return text
    .replace(
      /<span\b[^>]*class="[^"]*math-inline[^"]*"[^>]*>[\s\S]*?<\/mjx-container>\s*<\/span>/gi,
      (blob) => {
        const source = blob.match(/<asciimath\b[^>]*>([\s\S]*?)<\/asciimath\s*>/i)
        return source ? '$' + asciimathToLatex(source[1]) + '$' : ''
      },
    )
    .replace(
      /<(mjx-container|mathmlword|mathml|asciimath)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi,
      (_m, tag: string, inner: string) =>
        tag.toLowerCase() === 'asciimath' ? '$' + asciimathToLatex(inner) + '$' : '',
    )
}


/**
 * Coordination-complex formulae stored half in maths, half in prose
 * (2026-12-12 screenshot, JEE Main 2026-01-21 evening, qid ml7qriem):
 * `[Cr($H_{2}$O)_{6}]^{2+}` — only H2 sits inside a span, so the ligand
 * count and charge print raw as `[6]]^{2+}`. The same shape covers
 * `[Ag($NH_3$)_{2}]^{+}`, `($CH_3$)_{2}CO`, plain `[Ni(CN)_{4}]^{-2}`
 * and `[NOCl]_{eq}`: a bracketed group carrying a braced script outside
 * any span is never correct prose. Wrap the whole group plus its scripts
 * in one span, dropping the inner delimiters. Refused when the group has
 * spaces outside its inner spans or HTML, so prose brackets stay prose.
 * Chemistry audit 2026-12-12: 1,179 such scripts in 358 questions.
 */
function wrapBracketFormulae(text: string): string {
  const wrap = (whole: string, inner: string, offset: number, full: string): string => {
    // Already inside a maths span (odd $ count before): leave untouched.
    if (((full.slice(0, offset).match(/\$/g) || []).length % 2) === 1) return whole
    const outsideSpans = inner.replace(/\$[^$]*\$/g, '')
    if (/[<>]/.test(outsideSpans) || /[a-z]{3,}/.test(outsideSpans)) return whole
    if (!inner.includes('$') && !/[_^]/.test(inner) && !/^[A-Z][A-Za-z0-9()]*$/.test(inner)) return whole
    return '$' + whole.replace(/\$/g, '') + '$'
  }
  let out = text.replace(
    /\[([^\[\]<>\n]{1,90})\]\s*((?:[_^]\{[^}]*\}|[_^][+-])+)/g,
    (whole, inner: string, _s: string, offset: number, full: string) =>
      wrap(whole, inner, offset, full),
  )
  out = out.replace(
    /\(([^()<>\n]{1,60})\)\s*((?:[_^]\{[^}]*\}|[_^][+-])+)/g,
    (whole, inner: string, _s: string, offset: number, full: string) =>
      wrap(whole, inner, offset, full),
  )
  return out
}


/**
 * Scripts the converter left in PROSE, outside any span (render audit
 * 2026-12-12: 534 questions, 1,512 spots — `(0.246)^{2}`, `Br_{2}`,
 * `K_{p}`, `120^{o}`, `^{1}H`). The bracket-formula wrap above covers
 * bracketed groups; these plain shapes printed literally. Wrap a short
 * token plus its braced/bare scripts into one span. Only prose segments
 * are touched — existing $…$ / \(…\) spans and HTML tags pass through
 * byte-identical, script bodies stay short with no spaces, and a token
 * glued to a preceding letter/backslash (a command, a longer word) is
 * never split. Empty scripts (`?_{}`) carry nothing and are dropped.
 */
function wrapProseScriptsInSegment(seg: string): string {
  // An unmatched $ in this segment means an unclosed span runs through
  // it; wrapping tokens inside would shred the delimiters further.
  if (seg.includes('$') || seg.includes('\\(')) return seg
  let out = seg
    .replace(/&reals;/gi, '$\\mathbb{R}$')
    .replace(/(?<=[A-Za-z,])\s*&([A-Z]);/g, ' and $1')
    .replace(/&([A-Z]);/g, '$1')
    .replace(/[_^]\{\s*\}/g, '')
  // Isotope prefix: ^{1}H, ^{14}C — script before its element.
  out = out.replace(
    /(?<![A-Za-z0-9\\$_{^])\^\{(\d{1,3})\}([A-Z][a-z]?)(?![A-Za-z])/g,
    '$^{$1}$2$',
  )
  // Orphan fraction/root commands in prose.
  out = out.replace(
    /\\(d?frac|tfrac)\{([^{}]{1,40})\}\{([^{}]{1,40})\}/g,
    '$\\$1{$2}{$3}$',
  )
  out = out.replace(/\\sqrt\{([^{}]{1,40})\}/g, '$\\sqrt{$1}$')
  const script = String.raw`(?:[_^]\{[A-Za-z0-9+\-.,/]{1,10}\}|[_^][A-Za-z0-9+\-])`
  out = out.replace(
    new RegExp(
      String.raw`(\([A-Za-z0-9.,+\- ]{1,24}\)|\[[A-Za-z0-9.,+\- ]{1,24}\])((?:${script})+)`,
      'g',
    ),
    (whole, base: string, scripts: string) =>
      /\s/.test(base) && /[a-z]{3,}/.test(base) ? whole : '$' + base + scripts + '$',
  )
  // Coefficient glued to a single-letter base: 2K _{-1}.
  out = out.replace(
    /(?<=\d)([A-Z]) ?([_^]\{[A-Za-z0-9+\-]{1,6}\})/g,
    (_w, base: string, script: string) => '$' + base + script + '$',
  )
  const re = new RegExp(
    String.raw`(?<![A-Za-z0-9\\$_{^])(\([A-Za-z0-9.,+\- ]{1,24}\)|\[[A-Za-z0-9.,+\- ]{1,24}\]|[)\]]|\\[A-Za-z]+|[A-Za-z\u0391-\u03c9]{1,12}|\d+(?:\.\d+)?)( ?(?:${script})+)`,
    'g',
  )
  out = out.replace(re, (whole, base: string, scripts: string, offset: number, full: string) => {
    // A bare-script-only tail on a long prose word is likelier an
    // identifier (file_name, option_a) than maths; braced scripts are
    // never prose. Degree o becomes \circ so 120^{o} typesets as 120°.
    if (!scripts.includes('{') && /^[A-Za-z]{5,}$/.test(base)) return whole
    // file_name: a bare script glued to more letters is an identifier.
    if (!scripts.includes('{') && /[A-Za-z]/.test(full[offset + whole.length] || '')) return whole
    // [see the note]^{2} is prose in brackets, not a formula.
    if (/^[\[(]/.test(base) && /\s/.test(base) && /[a-z]{3,}/.test(base)) return whole
    if (/^(?:the|and|for|with|from|this|that|then|than)$/i.test(base)) return whole
    const fixed = scripts.trim().replace(/\^\{o\}/g, '^{\\circ}').replace(/\^o(?![A-Za-z])/g, '^{\\circ}')
    return '$' + base + fixed + '$'
  })
  return out
}

export function wrapProseScripts(text: string): string {
  text = text.replace(
    /(?<![A-Za-z0-9\\$])([A-Za-z])([_^])\{\$([^$]{1,40})\$\}/g,
    '$$$1$2{$3}$$',
  )
  // Script body holding several spans: d_{$x^2$ - $y^2$}.
  text = text.replace(
    /(?<![A-Za-z0-9\\$])([A-Za-z])([_^])\{((?:\$[^$]*\$|[^{}]){1,80})\}/g,
    (whole, base: string, kind: string, inner: string) =>
      inner.includes('$') ? '$' + base + kind + '{' + inner.replace(/\$/g, '') + '}$' : whole,
  )
  // Isotope with the element in its own span: ^{9}$Be$.
  text = text.replace(/\^\{(\d{1,3})\}\$([A-Za-z]{1,3})\$/g, '$^{$1}$2$')
  const parts = text.split(/(\$\$[\s\S]*?\$\$|\$[^$]*?\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|<[^>]+>)/g)
  return parts
    .map((part, i) => (i % 2 === 1 ? part : wrapProseScriptsInSegment(part)))
    .join('')
}

/**
 * Bank HTML → Markdown, keeping the grid: a <table> becomes a Markdown
 * table (remark-gfm is loaded), list items keep their marker, and every
 * figure shape the bank carries becomes an image — canonical img/…webp
 * on the data host, other http(s) figures as themselves. Previously
 * every tag was stripped, so match-the-list tables (707 questions)
 * arrived as run-on text and non-canonical figures vanished silently.
 * `resolveImg` maps a canonical ref to its serving URL (dataUrl).
 */
export function convertBankHtml(
  text: string,
  resolveImg: (ref: string) => string,
): string {
  const imgMarkdown = (tag: string): string => {
    const m = tag.match(/src\s*=\s*(?:"([^"]+)"|'([^']+)')/i)
    const src = (m?.[1] || m?.[2] || '').trim()
    if (/^img\/[A-Za-z0-9_-]+\.(?:webp|png|jpe?g|gif)$/i.test(src)) {
      return '\n\n![Question figure](' + resolveImg(src) + ')\n\n'
    }
    if (/^https?:\/\/[^\s"')]+$/i.test(src)) {
      return '\n\n![Question figure](' + src + ')\n\n'
    }
    return ''
  }
  const scriptText = (value: string): string =>
    '\\text{' + decodeBankProseEntities(value).replace(/%/g, '\\%') + '}'
  const inline = (cell: string): string =>
    cell
      .replace(/<br\s*\/?\s*>/gi, ' ')
      .replace(
        /<sup>([^<$]*)<sub>([^<$]*)<\/sub>([^<$]*)<\/sup>/gi,
        (_m, before: string, sub: string, after: string) =>
          '\\(^{' + decodeEntitiesInMath(before) + '_{' +
          decodeEntitiesInMath(sub) + '}' + decodeEntitiesInMath(after) + '}\\)',
      )
      .replace(/<sub>([^<$]*)<\/sub>/gi, (_m, v: string) => '\\(_{' + scriptText(v) + '}\\)')
      .replace(/<sup>([^<$]*)<\/sup>/gi, (_m, v: string) => '\\(^{' + scriptText(v) + '}\\)')
      .replace(/<img\b[^>]*>/gi, (tag) => imgMarkdown(tag).replace(/\n+/g, ' ').trim())
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  const tableMarkdown = (table: string): string => {
    const rows: string[][] = []
    for (const rowMatch of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [...rowMatch[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(
        (c) => inline(c[1]).replace(/\|/g, '\\|'),
      )
      if (cells.length) rows.push(cells)
    }
    if (!rows.length) return inline(table)
    const cols = Math.max(...rows.map((r) => r.length))
    const line = (r: string[]) =>
      '| ' + Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ') + ' |'
    const [head, ...body] = rows
    return (
      '\n\n' + line(head) + '\n| ' + Array(cols).fill('---').join(' | ') + ' |\n' +
      body.map(line).join('\n') + '\n\n'
    )
  }
  return text
    .replace(/&lt;source\b[^&]*?&gt;/gi, '')
    .replace(/&lt;\/?(?:pre|br|p|div|subh|imglass|r)\b[^&]{0,80}?&gt;/gi, ' ')
    .replace(/<\/?picture\b[^>]*>/gi, '')
    .replace(/<source\b[^>]*>/gi, '')
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (t) => tableMarkdown(t))
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/?(?:p|div|ul|ol)>/gi, '\n')
    .replace(
      /<sup>([^<$]*)<sub>([^<$]*)<\/sub>([^<$]*)<\/sup>/gi,
      (_m, before: string, sub: string, after: string) =>
        '\\(^{' + decodeEntitiesInMath(before) + '_{' +
        decodeEntitiesInMath(sub) + '}' + decodeEntitiesInMath(after) + '}\\)',
    )
    .replace(/<sub>([^<$]*)<\/sub>/gi, (_m, v: string) => '\\(_{' + scriptText(v) + '}\\)')
    .replace(/<sup>([^<$]*)<\/sup>/gi, (_m, v: string) => '\\(^{' + scriptText(v) + '}\\)')
    .replace(/<img\b[^>]*>/gi, (tag) => imgMarkdown(tag))
    .replace(/<[^>]+>/g, '')
}

/**
 * Pre-HTML step: a separately delimited minus immediately before a digit is a
 * stored sign, not a TeX span. Convert it to Unicode minus so the surrounding
 * sup/sub tag can convert normally, and decode HTML entities inside maths spans.
 * Dollar delimiters are intentionally kept here — the sup/sub regex guards on
 * the presence of '$' in its content, so converting to '\(' prematurely would
 * let malformed nested spans through.
 */
export function normaliseBankText(text: string): string {
  if (!text) return text
  // JEE Main 2026-01-21 rod-tension option A: the bank misread 8 as s,
  // storing $\\mathrm{mg} / \\mathrm{s}$ for mg/8 (options mg/4, mg, mg/2
  // beside it). Exact whole-span shape only; m/s units are untouched.
  text = text.replace(/\$\\mathrm\{mg\} \/ \\mathrm\{s\}\$/g, '$mg/8$')
  let base = recoverRenderedMathjax(text)
    // Embedded stylesheet blocks (encoded or raw) are not question content;
    // left in, their CSS prints as prose and breaks maths extraction.
    .replace(/&lt;style[^&]*?&gt;[\s\S]*?&lt;\/style&gt;/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    // Escaped <source> tag printed as a web-address line before figures
    // (29 questions); the real <img> beside it is the figure.
    .replace(/&lt;source\b[^&]*?&gt;/gi, '')
    .replace(/<\/?picture\b[^>]*>/gi, '')
    .replace(/<source\b[^>]*>/gi, '')
    // Empty maths delimiters print literally (15 questions).
    .replace(/\\\(\s*\\\)/g, '')
    .replace(/\\\[\s*\\\]/g, '')
    // Lone-sign charge in a sup tag: <sup>$-$</sup> must raise like <sup>-</sup>.
    .replace(/<(sup|sub)>\$([-+])\$<\/\1>/gi, '<$1>$2</$1>')
    .replace(
      RAISE_IDIOM,
      (_m, a: string, b: string) => '{\\frac{' + a.trim() + '}{' + b.trim() + '}}',
    )
  // Adjacent-span seams must be merged before the shredded-delimiter rules
  // below run: they read a seam `$$` as a shredded opener and break the
  // complete span on its left.
  base = wrapScriptGroupOver(mergeAdjacentInlineSpans(absorbTrailingScripts(wrapProseScripts(wrapBracketFormulae(base)))))
    // Shredded delimiters around \over and single commands: the $...$ pairs
    // were split by the source converter; rejoin the one always-broken shapes.
    .replace(/\$\$(\\[A-Za-z]+)\$(?!\$)/g, '$$$1')
    .replace(/\$(\\(?:left|right))\$(?!\$)/g, '\\$1')
    .replace(/\$\\over\$/g, '\\over')
    // A span holding only \begin{env} or only \end{env} is always broken;
    // merge it with the body text between the two halves.
    .replace(/\$(\\begin\{[A-Za-z*]+\})\$([^\$])/g, '$$$1$2')
    .replace(/\$(\\end\{[A-Za-z*]+\})\$/g, '\\$1$')
  // Delimiter recovery, only where the safe reading is clear: an empty
  // $$$$ seam, a lone $ stranded before punctuation, or one unclosed span
  // whose tail is plainly maths to the end of the field. Ambiguous
  // records stay as stored (the readable chip covers the fallout).
  base = base.replace(/\$\$\$\$/g, '')
  if (((base.match(/\$\$/g) || []).length % 2) === 1) {
    const tail = base.slice(base.lastIndexOf('$$') + 2)
    if (tail.trim() && !/\n\s*\n/.test(tail)) base += '$$'
  }
  if (((base.match(/\$/g) || []).length % 2) === 1) {
    const at = base.lastIndexOf('$')
    const tail = base.slice(at + 1)
    if (/^\s*[.,;:!?)\]]?\s*$/.test(tail)) {
      base = base.slice(0, at) + tail
    } else if (
      tail.length <= 300 &&
      !/\n\s*\n/.test(tail) &&
      !tail.includes('<') &&
      /[\\^_=]/.test(tail) &&
      !/^\d/.test(tail.trim()) &&
      (tail.replace(/\\[A-Za-z]+/g, ' ').match(/[A-Za-z]{3,}/g)?.length ?? 0) <= 4
    ) {
      base += '$'
    }
  }
  // A trailing lone $ (odd delimiter count, $ last) can never close a span.
  const dollarCount = (base.match(/\$/g) || []).length
  if (dollarCount % 2 === 1 && /\$\s*$/.test(base)) {
    base = base.replace(/\$(?=\s*$)/, '')
  }
  base = base.replace(/\$\s*-\s*\$(?=\d)/g, '−')
  return base.replace(
    /\$\$([\s\S]*?)\$\$|\$((?:[^$\\]|\\.)*)\$/g,
    (match, display: string | undefined, inline: string | undefined) => {
      if (display !== undefined) return '$$' + normaliseBankTex(display) + '$$'
      if (inline !== undefined) return '$' + normaliseBankTex(inline) + '$'
      return match
    },
  )
}

/**
 * Plain-text sibling of the stylesheet rule in normaliseBankText, for
 * EXCERPTS: card previews and other short plain-text slices of a stem
 * (Notebook rows, Doubt Deck saves). The server's stem_text no longer carries
 * code blocks (jeeguru/pyq_bank.py strips them at ingest), but excerpts saved
 * earlier — and any excerpt cut from a longer text — can still hold one, and
 * an excerpt's 280/300-char cap usually cuts the block BEFORE its closing
 * tag, so an unclosed opener is removed through the end of the text. Closed
 * blocks go first (raw and entity-escaped forms), then any trailing opener.
 * Only <style>/<script> are touched; every other character is preserved.
 */
export function stripBankCodeBlocks(text: string): string {
  if (!text) return text
  return recoverRenderedMathjax(text)
    .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/&lt;(style|script)\b[^&]*?&gt;[\s\S]*?&lt;\/\1\s*&gt;/gi, '')
    // Any opener still standing is unclosed (its block was cut by the
    // excerpt cap, possibly mid-tag): remove it through the end.
    .replace(/<(style|script)\b[\s\S]*$/i, '')
    .replace(/&lt;(style|script)\b[\s\S]*$/i, '')
}

/**
 * Post-HTML step: convert remaining balanced inline dollar spans to parenthesis
 * delimiters. Run AFTER HTML tag stripping so it does not interfere with the
 * sup/sub regex in htmlToMarkdownText. The bracket delimiter closes next to a
 * digit or stripped table markup, where the answer pipeline's currency rule
 * would refuse a closing dollar.
 */
export function rewriteDollarSpans(text: string): string {
  if (!text) return text
  // HTML stripping in QuestionText can fuse neighbouring cells' spans into a
  // seam `$$` that the display pass below would read as a display opener;
  // merge adjacent inline spans first, exactly as in normaliseBankText.
  return mergeAdjacentInlineSpans(text)
    // Display spans first: the single-$ pass below would otherwise eat the
    // outer pair of $$...$$ and leave the TeX as prose between empty parens.
    .replace(
      /\$\$([\s\S]*?)\$\$/g,
      (_match, inner: string) => '\\[' + inner + '\\]',
    )
    .replace(
      /\$((?:[^$\\]|\\.)*)\$/g,
      (_match, inner: string) => '\\(' + inner + '\\)',
    )
}

/* ————— readable plain text for excerpts —————
 *
 * A card preview is plain text: it cannot typeset. Fed the raw stem_text it
 * printed the TeX source itself ($O_{2}$, $\Delta H$ = -393 J) — in the
 * 2026-12-10 sweep, 16,397 of 21,484 questions carried raw TeX in their
 * first 280 chars. texToReadableText turns one span's TeX into the readable
 * form a student can scan (O₂, ΔH, a/b, √x): rule-based like the walk
 * player's own reader, and a backslash can never survive it — a command it
 * does not know reads as its own name.
 */

const READABLE_SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε',
  varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ',
  iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π',
  rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ',
  chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', le: '≤', ge: '≥',
  ne: '≠', neq: '≠', approx: '≈', equiv: '≡', propto: '∝', infty: '∞',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒',
  Leftarrow: '⇐', leftrightarrow: '↔', leftrightharpoons: '⇌',
  longrightarrow: '→', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆',
  supset: '⊃', cup: '∪', cap: '∩', int: '∫', sum: '∑', prod: '∏',
  partial: '∂', nabla: '∇', perp: '⊥', parallel: '∥', angle: '∠',
  circ: '°', degree: '°', ell: 'l', sim: '∼', simeq: '≃', cong: '≅',
  gg: '≫', ll: '≪', oplus: '⊕', otimes: '⊗', odot: '⊙', wedge: '∧',
  vee: '∨', neg: '¬', exists: '∃', forall: '∀', emptyset: '∅',
  because: '∵', therefore: '∴', gt: '>', lt: '<',
}

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶',
  '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽',
  ')': '⁾', n: 'ⁿ', i: 'ⁱ',
}
const SUBSCRIPT: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆',
  '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍',
  ')': '₎', a: 'ₐ', e: 'ₑ', o: 'ₒ', x: 'ₓ',
}

function scriptText2(inner: string, table: Record<string, string>, kind: '^' | '_'): string {
  const plain = texToReadableText(inner)
  if (plain && [...plain].every((c) => table[c])) {
    return [...plain].map((c) => table[c]).join('')
  }
  return `${kind}(${plain})`
}

/** One TeX span (no delimiters) as readable plain text. */
export function texToReadableText(tex: string): string {
  let out = ''
  let i = 0
  const group = (at: number) => readGroup(tex, at)
  while (i < tex.length) {
    const ch = tex[i]
    if (ch === '{') {
      const g = group(i)
      if (g) { out += texToReadableText(g.inner); i = g.end; continue }
      i++; continue
    }
    if (ch === '}') { i++; continue }
    if (ch === '^' || ch === '_') {
      const table = ch === '^' ? SUPERSCRIPT : SUBSCRIPT
      if (tex[i + 1] === '{') {
        const g = group(i + 1)
        if (g) { out += scriptText2(g.inner, table, ch); i = g.end; continue }
      }
      const c = tex[i + 1] || ''
      out += table[c] ?? `${ch}${c}`
      i += 2
      continue
    }
    if (ch === '\\') {
      const m = tex.slice(i).match(/^\\([A-Za-z]+)/)
      if (!m) {
        // spacing commands: \, \; \: \ (space) — one space; \! vanishes
        if (tex[i + 1] === '!') { i += 2; continue }
        out += ' '
        i += 2
        continue
      }
      const cmd = m[1]
      i += m[0].length
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const a = group(i); const b = a ? group(a.end) : null
        if (a && b) {
          const num = texToReadableText(a.inner)
          const den = texToReadableText(b.inner)
          const wrap = (s: string) => (/[\s+\-−=]/.test(s) ? `(${s})` : s)
          out += `${wrap(num)}/${wrap(den)}`
          i = b.end
          continue
        }
        // Incomplete fraction (\frac{1}): read what is there, not the
        // command name — the chip must say "1", never "frac1".
        if (a) { out += texToReadableText(a.inner); i = a.end }
        continue
      }
      if (cmd === 'sqrt') {
        let root = ''
        if (tex[i] === '[') {
          const close = tex.indexOf(']', i)
          if (close > i) { root = tex.slice(i + 1, close); i = close + 1 }
        }
        const g = group(i)
        if (g) {
          const inner = texToReadableText(g.inner)
          out += `${root ? root + '√' : '√'}${/[\s+\-−=]/.test(inner) ? `(${inner})` : inner}`
          i = g.end
          continue
        }
        out += '√'
        continue
      }
      if (['mathrm', 'text', 'mathbf', 'mathit', 'mathbb', 'mathcal',
        'operatorname', 'textbf', 'textit', 'texttt', 'boldsymbol',
        'boxed', 'vec', 'hat', 'bar', 'dot', 'ddot', 'tilde', 'overline',
        'underline', 'mathop'].includes(cmd)) {
        const g = group(i)
        if (g) { out += texToReadableText(g.inner); i = g.end; continue }
        continue
      }
      if (cmd === 'overset' || cmd === 'underset') {
        const a = group(i); const b = a ? group(a.end) : null
        if (a && b) { out += texToReadableText(b.inner); i = b.end; continue }
        continue
      }
      if (cmd === 'left' || cmd === 'right' || cmd === 'displaystyle' ||
        cmd === 'limits' || cmd === 'quad' || cmd === 'qquad') {
        if (cmd === 'quad') out += ' '
        if (cmd === 'qquad') out += '  '
        continue
      }
      if (cmd === 'begin' || cmd === 'end') {
        const g = group(i)
        if (g) { i = g.end; continue }
        continue
      }
      out += READABLE_SYMBOLS[cmd] ?? cmd
      continue
    }
    out += ch === '~' ? ' ' : ch
    i++
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** A stem as plain readable text: every $...$ / \(...\) span read out. A
 *  trailing unclosed span (an older excerpt the cap cut in half) is read
 *  out too, so a stored preview heals instead of printing its raw tail. */
export function stemToReadableText(text: string): string {
  let out = text
    .replace(/\$([^$]+)\$/g, (_m, tex: string) => ` ${texToReadableText(tex)} `)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex: string) => ` ${texToReadableText(tex)} `)
  const lone = out.lastIndexOf('$')
  if (lone >= 0) {
    out = out.slice(0, lone) + ' ' + texToReadableText(out.slice(lone + 1))
  }
  return out
    .replace(/\\[A-Za-z]+/g, (m) => READABLE_SYMBOLS[m.slice(1)] ?? m.slice(1))
    .replace(/[$\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The plain-text excerpt for card previews (Notebook rows): code blocks
 * stripped, maths read out in plain words, then capped. Conversion runs
 * BEFORE the cap, so the slice can never cut a formula in half.
 */
export function plainExcerpt(text: string, cap: number): string {
  return stemToReadableText(stripBankCodeBlocks(text)).slice(0, cap)
}

/**
 * The excerpt for surfaces that DO typeset (Doubt Deck cards): TeX stays,
 * but the cap never lands inside a maths span — a cut span would print its
 * raw source in the deck, so the excerpt backs off to the span's start.
 */
export function richExcerpt(text: string, cap: number): string {
  const clean = stripBankCodeBlocks(text)
  if (clean.length <= cap) return clean
  let cut = cap
  // Count unescaped $ before the cut: an odd count means the cut is inside
  // an inline span; back off to that span's opening $.
  const before = clean.slice(0, cut)
  const dollars = (before.match(/(?<!\\)\$/g) || []).length
  if (dollars % 2 === 1) cut = before.lastIndexOf('$')
  const parenOpen = clean.lastIndexOf('\\(', cut)
  if (parenOpen >= 0 && clean.indexOf('\\)', parenOpen) >= cut) cut = parenOpen
  return clean.slice(0, cut).trimEnd()
}

/**
 * Heal a stored excerpt whose cap cut a maths span in half (Doubt Deck
 * cards saved before richExcerpt): the dangling partial span is dropped,
 * so the card typesets what remains instead of printing raw TeX.
 */
export function closeCutSpans(text: string): string {
  if (!text) return text
  let out = text
  const dollars = (out.match(/(?<!\\)\$/g) || []).length
  if (dollars % 2 === 1) out = out.slice(0, out.lastIndexOf('$')).trimEnd()
  const parenOpen = out.lastIndexOf('\\(')
  if (parenOpen >= 0 && out.indexOf('\\)', parenOpen) < 0) {
    out = out.slice(0, parenOpen).trimEnd()
  }
  return out
}

/** Decode entities left in prose after safe HTML tags are removed. */
export function decodeBankProseEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&minus;/gi, '−')
    .replace(/&times;/gi, '×')
    .replace(/&rarr;/gi, '→')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
}
