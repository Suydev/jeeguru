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
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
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
    return { inner: m[0], end: at + m[0].length }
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
  let out = restoreControlChars(tex)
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
  // The same fragment at a span's END (\pi \sqrt, its radicand in the next
  // span over) goes too — a healthy span never ends on a bare \sqrt.
  out = out.replace(/\\(sqrt|overrightarrow|overleftarrow)\s*$/, '')
  return out
}
