/**
 * texRepair — the one repair pass every TeX span goes through before KaTeX,
 * whichever surface it came from (bank question, concept sheet, chat answer).
 *
 * The stored corpora hold plain-TeX and converter shapes KaTeX cannot parse.
 * Left alone, KaTeX gives up on the span and prints the source, so a student
 * sees raw code. Every rule here matches a shape that is never correct,
 * already-rendering TeX — a span that renders today is returned unchanged:
 *
 * 1. JSON-escape damage: a `\t` written into a JSON string arrived as a real
 *    TAB character, eating the backslash (`\text{` → TAB + `ext{`). The same
 *    ate `\v`ec, `\f`rac and `\b`eta. The control char followed by those exact
 *    letters can only be that damage, so the command is restored; any other
 *    control character is dropped (KaTeX errors on them).
 * 2. `\buildrel <over> \over <base>` (plain TeX overset) is rewritten to
 *    `\overset{<over>}{<base>}`. The old KaTeX macro for it crashed KaTeX's
 *    macro expander outright on the bank's common form.
 * 3. `\tag{1}` is display-only in KaTeX; in an inline span it becomes the
 *    same label as text, `\text{(1)}`.
 * 4. `\begin{equation}` / `equation*` / `displaymath` wrappers inside an
 *    inline span are unwrapped — the contents are the maths.
 * 5. `\raise`/`\lower` (with their dimension), `\kern` (with its dimension)
 *    and `\hbox{...}` are plain-TeX layout debris: the command goes, the
 *    boxed contents stay.
 * 6. Doubled scripts from empty or split groups — `x^{2}^{}`, `CF_{2}_{}`,
 *    `10^{-}^{6}` — are KaTeX errors ("double superscript"). Adjacent
 *    same-kind groups merge; a braced group followed by a bare script gets
 *    an empty base between them.
 * 7. A bare `%` starts a TeX comment and eats the rest of the span
 *    (`t_{75%}` lost its closing brace that way); it is escaped.
 * 8. A bare `&` inside `\text{...}` is an alignment tab to KaTeX; escaped.
 * 9. Fused commands: the bank's converter dropped the space after a command
 *    name, so a Greek letter absorbs the identifier after it (\alphax).
 *    Split a known command from the trailing letters.
 * 10. `\root n \of x` (plain TeX's n-th root) becomes `\sqrt[n]{x}` — its
 *     KaTeX macro crashed the expander the same way \buildrel's did.
 * 11. Shredded-span remains: `\(` / `\)` delimiters stranded inside a span
 *     are dropped; `\ext{` is `\text` with its t eaten; `\textsuperscript`
 *     and `\textsubscript` become real scripts; a span that is only a
 *     debris fragment (a lone `\raise`, `\sqrt`, …) becomes empty rather
 *     than printing its own source.
 */

/* ————— 1. control characters ————— */

function restoreControlChars(tex: string): string {
  return tex
    .replace(/\text\{/g, '\\text{')
    .replace(/\u000bec\{/g, '\\vec{')
    .replace(/\u000crac\{/g, '\\frac{')
    .replace(/\u0008eta/g, '\\beta')
    // Sheet data, same JSON-escape damage (render audit 2026-12-12):
    // \alpha arrived as BEL + 'lpha', \binom as BS + 'inom'.
    .replace(/\u0007lpha/g, '\\alpha')
    .replace(/\u0008inom/g, '\\binom')
    // \rho / \rightarrow arrived as CR + 'ho'/'ightarrow'; \times,
    // \tan, \theta, \tau, \tfrac as TAB + the rest of the name.
    .replace(/\rho(?![A-Za-z])/g, '\\rho')
    .replace(/\rightarrow/g, '\\rightarrow')
    .replace(/\right(?![A-Za-z])/g, '\\right')
    .replace(/\times/g, '\\times')
    .replace(/\tan(?![A-Za-z])/g, '\\tan')
    .replace(/\theta/g, '\\theta')
    .replace(/\tau(?![A-Za-z])/g, '\\tau')
    .replace(/\tfrac/g, '\\tfrac')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
}

/** Unicode look-alikes stored inside a span: KaTeX does not know the
 *  combining vector arrow / hat / macron, the prime, or subscript digits,
 *  and draws them muted or misplaced. Map each to the TeX it means. */
function mapUnicodeInTex(tex: string): string {
  const sub: Record<string, string> = {
    '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4',
    '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
  }
  return tex
    .replace(/([A-Za-z])\u20d7/g, '\\vec{$1}')
    .replace(/([A-Za-z])\u0302/g, '\\hat{$1}')
    .replace(/([A-Za-z])\u0304/g, '\\bar{$1}')
    .replace(/′/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/[₀-₉]+/g, (run) => '_{' + [...run].map((c) => sub[c]).join('') + '}')
}

/** \qty{5}{\metre} / \SI{5}{\metre} / \unit{\metre} (siunitx) are
 *  unknown to KaTeX; the value plus an upright unit typesets the same. */
function rewriteSiUnits(tex: string): string {
  const unit = (raw: string) =>
    raw.replace(/\\(metre|meter)\b/g, 'm').replace(/\\[A-Za-z]+/g, (m) => m.slice(1)).trim()
  let out = tex
  for (let guard = 0; guard < 10; guard++) {
    const m = out.match(/\\(qty|SI|unit)\s*\{/)
    if (!m || m.index === undefined) break
    const first = readGroup(out, m.index + m[0].length - 1)
    if (!first) break
    if (m[1] === 'unit') {
      out = out.slice(0, m.index) + '\\mathrm{' + unit(first.inner) + '}' + out.slice(first.end)
      continue
    }
    let i = first.end
    while (out[i] === ' ') i++
    const second = readGroup(out, i)
    if (!second) break
    out =
      out.slice(0, m.index) +
      first.inner + '\\,\\mathrm{' + unit(second.inner) + '}' +
      out.slice(second.end)
  }
  return out
}

/* ————— small group reader ————— */

/** Read a `{...}` group starting at `at` (which must be `{`); returns the
 *  inner text and the index just past the closing brace, or null. */
function readGroup(tex: string, at: number): { inner: string; end: number } | null {
  if (tex[at] !== '{') return null
  let depth = 0
  for (let i = at; i < tex.length; i++) {
    if (tex[i] === '\\') { i++; continue }
    if (tex[i] === '{') depth++
    else if (tex[i] === '}') {
      depth--
      if (depth === 0) return { inner: tex.slice(at + 1, i), end: i + 1 }
    }
  }
  return null
}

/** Read one TeX argument at `at`: a `{...}` group (returns its inner text),
 *  a `\command`, or a single character. */
function readArg(tex: string, at: number): { inner: string; end: number } | null {
  if (at >= tex.length) return null
  if (tex[at] === '{') return readGroup(tex, at)
  if (tex[at] === '\\') {
    const m = tex.slice(at).match(/^\\[A-Za-z]+|^\\./)
    if (!m) return null
    let end = at + m[0].length
    // A command carrying its group is one argument: \buildrel
    // \text{Zymase} \over \longrightarrow — reading only \text left
    // the {Zymase} where \over was expected and the rewrite gave up.
    if (tex[end] === '{') {
      const g = readGroup(tex, end)
      if (g) end = g.end
    }
    return { inner: tex.slice(at, end), end }
  }
  return { inner: tex[at], end: at + 1 }
}

/* ————— 2. \buildrel ————— */

function rewriteBuildrel(tex: string): string {
  let out = tex
  for (let guard = 0; guard < 40; guard++) {
    const at = out.indexOf('\\buildrel')
    if (at < 0) break
    let i = at + '\\buildrel'.length
    while (out[i] === ' ') i++
    const over = readArg(out, i)
    if (!over) break
    i = over.end
    while (out[i] === ' ') i++
    if (!out.startsWith('\\over', i) || /[A-Za-z]/.test(out[i + 5] || '')) break
    i += '\\over'.length
    while (out[i] === ' ') i++
    const base = readArg(out, i)
    if (!base) break
    out = out.slice(0, at) + `\\overset{${over.inner}}{${base.inner}}` + out.slice(base.end)
  }
  return out
}

/* ————— 10. \root n \of x (plain TeX's n-th root) —————
 * The old KaTeX macro for \root crashed the macro expander on this form,
 * exactly as \buildrel's did; rewrite to \sqrt[n]{x} and drop the macro. */
function rewriteRoot(tex: string): string {
  let out = tex
  for (let guard = 0; guard < 20; guard++) {
    const at = out.indexOf('\\root')
    if (at < 0) break
    let i = at + '\\root'.length
    if (/[A-Za-z]/.test(out[i] || '')) break
    while (out[i] === ' ') i++
    const n = readArg(out, i)
    if (!n) break
    i = n.end
    while (out[i] === ' ') i++
    if (!out.startsWith('\\of', i) || /[A-Za-z]/.test(out[i + 3] || '')) break
    i += '\\of'.length
    while (out[i] === ' ') i++
    const radicand = readArg(out, i)
    if (!radicand) break
    out = out.slice(0, at) + `\\sqrt[${n.inner}]{${radicand.inner}}` + out.slice(radicand.end)
  }
  return out
}

/* ————— 5. plain-TeX layout debris ————— */

function dropPlainTexLayout(tex: string): string {
  let out = tex
    .replace(/\\(?:raise|lower)\s*[+-]?[\d.]+[a-zA-Z]{0,2}/g, '')
    .replace(/\\mskip\s*[+-]?[\d.]+[a-zA-Z]{0,2}/g, '')
    // \kern / \mkern WITH a dimension are KaTeX's own — untouched. Bare
    // (a shredded span lost the dimension) they are errors: drop the word.
    .replace(/\\(?:m)?kern(?!\s*[+-]?[\d.])/g, '')
    .replace(/\\mskip(?!\s*[+-]?[\d.])/g, '')
  // \hbox{...} → its contents (repeat for nesting)
  for (let guard = 0; guard < 10; guard++) {
    const at = out.indexOf('\\hbox')
    if (at < 0) break
    let i = at + '\\hbox'.length
    while (out[i] === ' ') i++
    const g = readGroup(out, i)
    if (!g) { out = out.replace('\\hbox', ''); continue }
    out = out.slice(0, at) + g.inner + out.slice(g.end)
  }
  return out
}

/* ————— 6. doubled scripts ————— */

function mergeDoubledScripts(tex: string): string {
  // Adjacent same-kind braced groups merge: ^{-}^{6} → ^{-6}, _{2}_{} → _{2}.
  // Loop: three groups in a row (sin^{4}^{}^{}) merge pairwise, then again.
  let out = tex
  for (let guard = 0; guard < 5; guard++) {
    const next = out.replace(/([_^])\{([^{}]*)\}\s*\1\{([^{}]*)\}/g, '$1{$2$3}')
    if (next === out) break
    out = next
  }
  // Superscript, subscript, superscript again (\limits^{..}_{2}^{(-)}):
  // the second superscript needs its own empty base.
  out = out.replace(
    /(\^\{[^{}]*\}_\{[^{}]*\})(\^\{)/g,
    '$1 {}$2',
  ).replace(
    /(_\{[^{}]*\}\^\{[^{}]*\})(_\{)/g,
    '$1 {}$2',
  )
  // A braced group followed by a bare script of the same kind gets an empty
  // base between them: 10^{-2} ^\circ → 10^{-2} {}^\circ.
  out = out.replace(/([_^]\{[^{}]*\})(\s*)([_^])(?=[\\A-Za-z0-9])/g,
    (m, group: string, _sp: string, kind: string) =>
      group[0] === kind ? `${group} {}${kind}` : m)
  return out
}

/* ————— 8. & inside \text{...} ————— */

function escapeTextAmpersands(tex: string): string {
  let out = ''
  let i = 0
  while (i < tex.length) {
    const m = tex.slice(i).match(/^\\text[a-z]*\s*\{/)
    if (!m) { out += tex[i]; i++; continue }
    const g = readGroup(tex, i + m[0].length - 1)
    if (!g) { out += tex[i]; i++; continue }
    out += m[0] + g.inner.replace(/(?<!\\)&/g, '\\&') + '}'
    i = g.end
  }
  return out
}

/* ————— 9. fused commands ————— */

const SPLITTABLE = [
  'varepsilon', 'vartheta', 'varphi', 'therefore', 'because',
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta',
  'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau',
  'upsilon', 'phi', 'chi', 'psi', 'omega',
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Upsilon',
  'Phi', 'Psi', 'Omega', 'to',
].sort((a, b) => b.length - a.length)

/** Complete command names that begin with a splittable prefix and must
 *  never be split (\top is not \to + p; \int is not \in + t). */
const COMPLETE = new Set([
  'top', 'to', 'int', 'infty', 'in', 'ni', 'tan', 'tau', 'text', 'theta',
  'times', 'tilde', 'triangle', 'therefore', 'thickapprox',
])

function splitFusedCommands(tex: string): string {
  return tex.replace(/\\([A-Za-z]+)/g, (m, run: string) => {
    if (COMPLETE.has(run)) return m
    for (const base of SPLITTABLE) {
      if (run.length > base.length && run.startsWith(base)) {
        return `\\${base} ${run.slice(base.length)}`
      }
    }
    return m
  })
}

/* ————— the pass ————— */

export function repairTex(tex: string, display = false): string {
  // A symbol/formula field stored already wrapped in dollars ($F$) reaches
  // KaTeX as a literal $ and errors; the wrapper is never part of the TeX.
  // Restore before trimming: trim() would eat a leading control char
  // (form feed from a damaged \frac) before it can be recognised.
  let out = restoreControlChars(tex).replace(/^[ \t]+|[ \t]+$/g, '')
  if (/^\$\$[\s\S]*\$\$$/.test(out)) out = out.slice(2, -2)
  else if (/^\$[^$]*\$$/.test(out)) out = out.slice(1, -1)
  out = mapUnicodeInTex(out)
  out = rewriteSiUnits(out)
  // Stray semicolon fused to the alignment tab: &k;_p is &k_p (the bank
  // converter ate an entity boundary). Real short entities are excluded.
  out = out.replace(/&(?!(?:le|ge|ne|lt|gt|mu|pi|nu|xi|pm|in|to);)([A-Za-z]{1,2});/g, '&$1')
  // \hline only lives inside an array; stranded outside one it errors.
  if (!/\\begin\{(?:array|[a-z]*matrix|cases)\}/.test(out)) {
    out = out.replace(/\\hline(?![A-Za-z])/g, '')
  }
  // \( and \) are text-mode delimiters; inside a maths span they are the
  // shredded remains of a nested span whose content is already here.
  out = out.replace(/\\\(|\\\)/g, '')
  // A literal "\n" / "\t" (backslash + letter, stored as text) is a line
  // break the converter left inside the span; TeX has no such commands.
  out = out.replace(/\\n(?![A-Za-z])/g, ' ').replace(/\\t(?![A-Za-z])/g, ' ')
  // \ext{...} is \text with its t eaten by a converter; KaTeX has no \ext.
  out = out.replace(/\\ext\{/g, '\\text{')
  out = out.replace(/\\textsuperscript\{([^{}]*)\}/g, '^{\\text{$1}}')
  out = out.replace(/\\textsubscript\{([^{}]*)\}/g, '_{\\text{$1}}')
  out = rewriteBuildrel(out)
  out = rewriteRoot(out)
  if (!display) {
    // Both shapes are legal in a display span and KaTeX renders them there;
    // only an inline span needs them rewritten.
    out = out.replace(/\\begin\{(?:equation\*?|displaymath)\}/g, '')
    out = out.replace(/\\end\{(?:equation\*?|displaymath)\}/g, '')
    out = out.replace(/\\tag\*?\{([^{}]*)\}/g, '\\text{($1)}')
  }
  out = dropPlainTexLayout(out)
  out = mergeDoubledScripts(out)
  out = out.replace(/(?<!\\)%/g, '\\%')
  out = escapeTextAmpersands(out)
  out = splitFusedCommands(out)
  // A span that is ONLY a debris fragment (\raise, \sqrt, \overrightarrow
  // with its argument lost to shredding) prints as red source today; an
  // empty span prints nothing, which is strictly less wrong.
  if (/^\s*\\(raise|lower|kern|mkern|mskip|hbox|sqrt|overrightarrow|overleftarrow)\s*$/.test(out)) return ''
  // Determinant rows separated by \A_x instead of \\A_x (Mathematical
  // Tools sheet): a single-capital command is never valid KaTeX.
  if (/\\begin/.test(out)) {
    out = out.replace(/(?<!\\)\\([A-Z])_/g, '\\\\$1_')
  }
  // One or two missing closing braces at the end (Amino Acids sheet:
  // \frac{[Anion][H^+]}{[DI] ) — closing them typesets the formula as
  // written instead of erroring the whole span.
  {
    let depth = 0
    for (let i = 0; i < out.length; i++) {
      if (out[i] === '\\') { i++; continue }
      if (out[i] === '{') depth++
      else if (out[i] === '}') depth--
    }
    if (depth > 0 && depth <= 2) out += '}'.repeat(depth)
  }
  // The same fragment at a span's END (\pi \sqrt, its radicand in the next
  // span over) goes too — a healthy span never ends on a bare \sqrt.
  out = out.replace(/\\(sqrt|overrightarrow|overleftarrow)\s*$/, '')
  return out
}
