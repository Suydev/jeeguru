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
export function Tex({
  tex,
  display = false,
}: {
  tex: string
  display?: boolean
}) {
  const html = useMemo(
    () =>
      katex.renderToString(tex, {
        displayMode: display,
        throwOnError: false,
        minRuleThickness: 0.06,
        errorColor: 'var(--text-2)',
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
  return <span role="math" dangerouslySetInnerHTML={{ __html: html }} />
}
