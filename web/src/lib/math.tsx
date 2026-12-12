import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import katex from 'katex'

import { texToReadableText } from '@/lib/bankTextNormalise'
import { recordAppError } from '@/lib/errorLog'
import { repairTex } from '@/lib/texRepair'

// KaTeX's CSS (and its fonts) code-split together with this module, so the
// shell chunk stays maths-free until the first answer renders.
import 'katex/dist/katex.min.css'
// Chemistry: KaTeX alone does not know \ce{...} / \pu{...} (mhchem), so a
// teacher answer writing \ce{2H2 + O2 -> 2H2O} printed as raw code. The
// add-on ships inside the installed KaTeX package — no new dependency.
import 'katex/dist/contrib/mhchem'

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

const loggedTexFailures = new Set<string>()

/** Typeset one span, or return null when KaTeX cannot parse it. With
 *  throwOnError off KaTeX prints the TeX source itself in grey — raw code
 *  on the student's screen, silently (render audit 2026-12-12). So parse
 *  strictly: one retry after repair, then a readable chip (below) and a
 *  line in the on-device error log so the shape gets fixed at source. */
function renderTex(tex: string, display: boolean): string | null {
  const opts = {
    displayMode: display,
    throwOnError: true,
    // Never let TeX emit links/HTML (\href, \htmlClass…): the formula
    // text can come from the model or the bank. This is KaTeX's default;
    // stated so a future edit cannot flip it silently (security audit
    // 2026-12-10, part C).
    trust: false,
    minRuleThickness: 0.06,
    // A stored \rule{500em}{500em} must not blow up the card, and a
    // looping macro must not burn its whole expansion budget.
    maxSize: 20,
    maxExpand: 1000,
    macros: { ...BANK_MACROS },
  }
  try {
    return katex.renderToString(repairTex(tex, display), opts)
  } catch {
    try {
      // Second try on the raw span: repair is conservative, but a rule
      // can misfire on a shape it was not written for.
      return katex.renderToString(tex, opts)
    } catch (err) {
      const key = tex.slice(0, 200)
      if (!loggedTexFailures.has(key)) {
        loggedTexFailures.add(key)
        recordAppError(
          'App',
          'render',
          `KaTeX could not typeset a formula; readable text shown instead. TeX: ${key} (${err instanceof Error ? err.message.slice(0, 160) : 'parse error'})`,
        )
      }
      return null
    }
  }
}

export function Tex({
  tex,
  display = false,
}: {
  tex: string
  display?: boolean
}) {
  const html = useMemo(() => renderTex(tex, display), [tex, display])
  const hostRef = useRef<HTMLSpanElement>(null)
  const [wide, setWide] = useState(false)
  // The scroll box (.tex-inline-wide) is an inline-block with non-visible
  // overflow, and CSS takes such a box's baseline from its bottom margin
  // edge — a formula inside it sits on its own bottom edge instead of the
  // text baseline and hangs above the line, its descenders clipped (the
  // 2026-12-10 screenshot: every inline formula raised, fractions shaved).
  // So a formula that fits its line stays a plain inline box, where
  // KaTeX's strut aligns it with the text; only a formula measured wider
  // than its line gets the scroll box, so it stays reachable instead of
  // spilling past the card edge (the 2026-12-09 screenshot class — pinned
  // by check_question_render.py).
  useLayoutEffect(() => {
    if (display || wide) return
    const host = hostRef.current
    const inner = host?.firstElementChild as HTMLElement | null
    if (!host || !inner) return
    // Measure against the line box, never a boxless wrapper: concept
    // sheets wrap every formula in a display:contents span (SheetTex,
    // for fraction rebuild), and a contents element has no box — its
    // rect is 0 wide, so EVERY formula measured "wider than its line",
    // got the inline-block scroll box, and floated above the text
    // (Suyash screenshot 2026-12-11: Br2/NH3 raised in concept notes,
    // after the 1.02em size fix). Walk up past contents/zero-width
    // ancestors to the first real line box.
    let parent = host.parentElement
    while (
      parent &&
      (getComputedStyle(parent).display === 'contents' ||
        parent.getBoundingClientRect().width === 0)
    ) {
      parent = parent.parentElement
    }
    if (!parent) return
    const check = () => {
      if (
        inner.getBoundingClientRect().width >
        parent.getBoundingClientRect().width + 1
      ) {
        setWide(true)
      }
    }
    check()
    // A hidden-then-shown surface (the worked solution's <details>) and a
    // container resize both change the widths after first paint.
    const observer = new ResizeObserver(check)
    observer.observe(parent)
    // KaTeX's webfonts can land after first paint and widen a formula.
    let cancelled = false
    document.fonts?.ready.then(() => {
      if (!cancelled) check()
    })
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [display, wide, html])
  if (html === null) {
    // Readable words, never raw TeX: \frac{1}{2} reads as 1/2.
    const readable = texToReadableText(tex) || 'formula'
    return (
      <span
        role="note"
        data-math="unreadable"
        title="This formula could not be typeset; it is shown in plain words."
        className={
          'rounded-sm border border-border-strong bg-raised px-1.5 py-0.5 font-sans text-meta text-ink-2' +
          (display ? ' my-3 block w-fit' : '')
        }
      >
        {readable}
      </span>
    )
  }
  if (display) {
    return (
      <span
        className="katex-display"
        role="math"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    )
  }
  return (
    <span
      ref={hostRef}
      className={wide ? 'tex-inline tex-inline-wide' : 'tex-inline'}
      role="math"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
