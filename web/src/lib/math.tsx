import { useMemo } from 'react'
import katex from 'katex'

// KaTeX's CSS (and its fonts) code-split together with this module, so the
// shell chunk stays maths-free until the first answer renders.
import 'katex/dist/katex.min.css'

/**
 * Phase 1 smoke renderer: a single TeX string straight through KaTeX
 * (bundled — fonts are build assets, so the font-404 class of bug is
 * designed out). Phase 2 replaces this with the full markdown pipeline
 * (span protection + golden fixtures); this component exists to prove
 * the bundled-KaTeX path end to end in the shell.
 */

/**
 * The question bank stores plain-TeX constructs that KaTeX does not implement.
 * Without them KaTeX gives up on the span and prints the source, so a student
 * sees raw code. Each macro maps the plain-TeX form onto its LaTeX equivalent;
 * a macro only fires for a span that uses the command, so maths that already
 * renders is untouched.
 */
const BANK_MACROS: Record<string, string> = {
  // Plain TeX alignment: \matrix{a & b \cr c & d} → LaTeX matrix rows.
  '\\matrix': '\\begin{matrix}#1\\end{matrix}',
  '\\cr': '\\\\',
  // \buildrel <over> \over <base>: a symbol set above a relation (reaction arrows).
  '\\buildrel': '\\overset{#1}{#3}',
  // \root n \of x: plain TeX's n-th root.
  '\\root': '\\sqrt[#1]{#3}',
  // Plain TeX glue inside stored array rows; no effect on a typeset formula.
  '\\hfill': '',
}

/**
 * The bank's HTML-to-TeX conversion dropped the space after a command name, so
 * a Greek letter absorbs the identifier that follows it (\alphax, \lambdat).
 * KaTeX sees one unknown command and prints the source. Split a known command
 * from the trailing letters; the rendered maths is the same otherwise.
 */
const GREEK = [
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta',
  'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau',
  'upsilon', 'phi', 'chi', 'psi', 'omega',
]
const FUSED_COMMAND = new RegExp(`\\\\(${GREEK.join('|')})(?=[A-Za-z])`, 'g')

function splitFusedCommands(tex: string): string {
  return tex.replace(FUSED_COMMAND, '\\$1 ')
}

export function Tex({
  tex,
  display = false,
}: {
  tex: string
  display?: boolean
}) {
  const html = useMemo(
    () =>
      katex.renderToString(splitFusedCommands(tex), {
        displayMode: display,
        throwOnError: false,
        minRuleThickness: 0.06,
        errorColor: 'var(--text-2)',
        macros: { ...BANK_MACROS },
      }),
    [tex, display],
  )
  if (display) {
    return (
      <span
        className="katex-display"
        role="math"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    )
  }
  // Inline maths sits in a shrink-to-fit box capped at the container width:
  // a formula wider than the line scrolls inside its own box instead of
  // spilling past the card/page edge, where the student saw it cut off
  // (the 2026-12-09 screenshot class — pinned by check_question_render.py).
  return (
    <span
      className="tex-inline"
      role="math"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
