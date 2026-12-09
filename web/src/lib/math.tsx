import { useMemo } from 'react'
import katex from 'katex'

import { repairTex } from '@/lib/texRepair'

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
  // Plain TeX glue inside stored array rows; no effect on a typeset formula.
  '\\hfill': '',
  // NOTE: no \buildrel or \root macros — repairTex rewrites both
  // constructs (\overset, \sqrt[n]{...}) before KaTeX runs; the macro
  // forms crashed KaTeX's macro expander on the bank's common shapes
  // (~300 + 15 spans in the 2026-12-10 sweep).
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
      katex.renderToString(repairTex(tex, display), {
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
