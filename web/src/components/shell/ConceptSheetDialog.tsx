import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, BookMarked, Bookmark, BookmarkCheck, Check, ChevronDown, ChevronRight, Expand, ExternalLink, Minimize2, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tex } from '@/lib/math'
import { safeExternalUrl } from '@/lib/safeUrl'
import { sheetSegments } from '@/lib/sheetText'
import { ReportIconButton } from '@/components/shell/ReportProblem'
import { ListenButton } from '@/components/voice/ListenButton'
import { SheetTeacherPlay, type TeacherSegment } from '@/components/voice/SheetTeacherPlay'
import {
  fetchConceptSheet,
  fetchConceptSheetIndex,
  type ConceptSheet,
  type ConceptSheetIndexRow,
} from '@/lib/api'
import {
  deleteConceptSheet,
  listSavedConceptSheets,
  pullConceptSheets,
  pushConceptSheets,
  readSavedConceptSheet,
  saveConceptSheet,
  type SavedConceptSheet,
} from '@/lib/conceptSheetStore'
import { NotebookBookmarkButton } from '@/components/notebook/NotebookBookmarkButton'
import {
  conceptAnchorId,
  conceptMemoryId,
  conceptProgress,
  pullConceptMemory,
  setConceptMark,
  useConceptMarks,
  type ConceptMemoryStatus,
} from '@/lib/conceptMemoryStore'
import { ConceptMemoryToggle } from '@/components/concepts/ConceptMemoryToggle'
import { DiagramFigure } from './DiagramFigure'

/**
 * KaTeX lays a fraction out as a table of zero-height rows whose glyphs
 * are placed by baseline arithmetic; some engines get that arithmetic
 * wrong and the numerator/denominator paint outside the formula box
 * (measured 0px tall, clipped away). The sheet therefore rebuilds every
 * \frac in its rendered HTML as a plain stacked fraction — two rows and
 * a rule — which every engine lays out the same way. The accessible
 * MathML tree KaTeX emits is left untouched.
 */
function rebuildFractions(root: HTMLElement) {
  const fracs = Array.from(root.querySelectorAll('.mfrac'))
  // Reverse order: a fraction nested inside another is rebuilt first, so
  // the outer rebuild carries the finished inner one in its innerHTML.
  for (const frac of fracs.reverse()) {
    const vlist = frac.firstElementChild?.querySelector('.vlist')
    if (!vlist) continue
    const rows = Array.from(vlist.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement,
    )
    const contentOf = (row: HTMLElement) =>
      Array.from(row.children).find((el) => !el.classList.contains('pstrut'))
    const lineRow = rows.find((r) => r.querySelector('.frac-line'))
    const parts = rows
      .filter((r) => r !== lineRow)
      .map(contentOf)
      .filter((el): el is Element => !!el)
    // vlist rows run bottom-up: denominator first, numerator last.
    if (parts.length !== 2) continue
    const [den, num] = parts
    const wrap = document.createElement('span')
    wrap.className = 'cs-frac'
    const numEl = document.createElement('span')
    numEl.className = 'cs-frac-num'
    numEl.innerHTML = num.innerHTML
    const denEl = document.createElement('span')
    denEl.className = 'cs-frac-den'
    denEl.innerHTML = den.innerHTML
    wrap.append(numEl, denEl)
    frac.replaceWith(wrap)
  }
}

function SheetTex({ tex, display }: { tex: string; display?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (ref.current) rebuildFractions(ref.current)
  })
  return (
    <span ref={ref} className="contents">
      <Tex tex={tex} display={display} />
    </span>
  )
}

/**
 * Concept-note prose: serif text with $...$ maths typeset inline and the
 * author's key phrases highlighter-marked, the way the printed notes feel.
 * The decomposition lives in lib/sheetText: a mark that touches a maths
 * span grows to cover the whole span, so a chunk boundary can never cut
 * a formula in half and leave its raw TeX on screen.
 */
function RichText({ text, marks = [] }: { text: string; marks?: string[] }) {
  const segments = sheetSegments(text, marks)
  // Group consecutive segments by marked-ness so a highlight is one <mark>.
  const groups: { marked: boolean; segs: typeof segments }[] = []
  for (const s of segments) {
    const last = groups[groups.length - 1]
    if (last && last.marked === s.marked) last.segs.push(s)
    else groups.push({ marked: s.marked, segs: [s] })
  }
  const renderSegs = (segs: typeof segments, prefix: string) =>
    segs.map((s, i) =>
      s.math ? (
        <SheetTex key={`${prefix}-${i}`} tex={s.text} />
      ) : (
        <span key={`${prefix}-${i}`}>{s.text}</span>
      ),
    )
  return (
    <>
      {groups.map((g, i) =>
        g.marked ? (
          <mark key={i} className="cs-mark">
            {renderSegs(g.segs, `m${i}`)}
          </mark>
        ) : (
          <span key={i}>{renderSegs(g.segs, `t${i}`)}</span>
        ),
      )}
    </>
  )
}

/** Section heading in the hand, numbered in periwinkle — the card's voice. */
function HandHeading({ n, children }: { n: number; children: ReactNode }) {
  return (
    <h3
      className="text-[27px] leading-tight font-semibold text-foreground"
      style={{ fontFamily: 'var(--font-hand)' }}
    >
      <span className="text-highlight">{n}. </span>
      {children}
    </h3>
  )
}

function PageChip({
  file,
  page,
  url,
  onOpenPage,
}: {
  file: string
  page: number
  url: string
  onOpenPage?: (file: string, page: number) => void
}) {
  const cls =
    'ml-1.5 inline-flex translate-y-[-1px] items-center gap-0.5 rounded-full border border-citation/40 px-1.5 py-px align-middle text-[11px] font-sans text-citation'
  const safe = safeExternalUrl(url)
  if (onOpenPage && safe) {
    return (
      <button type="button" className={cls} onClick={() => onOpenPage(file, page)}>
        p.{page}
      </button>
    )
  }
  if (!safe) return <span className={cls}>p.{page}</span>
  return (
    <a href={safe} target="_blank" rel="noreferrer" className={cls}>
      p.{page}
      <ExternalLink className="size-2.5" />
    </a>
  )
}

interface NoteLinks {
  syllabus: ConceptSheetIndexRow['syllabus']
  topIdeas: ConceptSheetIndexRow['topIdeas']
}

/** Speakable rendering of a sheet for the Listen button — the same fields
 * the card shows, formulas as $tex$ so the server speaks them as words. */
function conceptSheetPlainText(sheet: ConceptSheet): string {
  const lines: string[] = [sheet.chapter || sheet.title || '']
  if (sheet.title && sheet.title !== sheet.chapter) lines.push(sheet.title)
  if (sheet.callout) lines.push('', `${sheet.callout.title}:`, ...sheet.callout.lines)
  for (const c of sheet.core ?? []) lines.push('', c.text)
  if (!sheet.core?.length) for (const c of sheet.concepts ?? []) lines.push('', c.text)
  if (sheet.given) lines.push('', `Given: ${sheet.given}`)
  if (sheet.find) lines.push(`Find: ${sheet.find}`)
  if (sheet.formulas.length) {
    lines.push('', 'Formulas:')
    for (const f of sheet.formulas) lines.push(`- ${f.label}: $${f.tex}$`)
  }
  if (sheet.symbols?.length) {
    lines.push('', 'Symbols:')
    for (const s of sheet.symbols) lines.push(`- ${s.symbol} means ${s.meaning}`)
  }
  if (sheet.patterns?.length) {
    lines.push('', 'How JEE asks it:')
    for (const p of sheet.patterns) lines.push(`- ${p.pattern} -> ${p.move}`)
  }
  if (sheet.remember?.length) {
    lines.push('', 'Remember:')
    for (const r of sheet.remember) lines.push(`- ${r}`)
  }
  if (sheet.bonus?.length) {
    lines.push('', 'Bonus concepts:')
    for (const b of sheet.bonus) lines.push(`- ${b}`)
  }
  if (sheet.derivations?.length) {
    lines.push('', 'Derivations:')
    for (const d of sheet.derivations) {
      lines.push('', `${d.title}: $${d.resultTex}$`)
      for (const s of d.steps) lines.push(s.text)
      if (d.assumptions.length) lines.push(`Assumptions taken: ${d.assumptions.join('; ')}`)
      if (d.traps.length) lines.push(`Traps: ${d.traps.join('; ')}`)
    }
  }
  return lines.join('\n')
}

/** Teacher-voice script for a sheet: Neerja points as she teaches —
 *  brief highlight on the block, page to refer to. Caption = voice.
 *  Never say "see the highlighted part" aloud (Suyash, 2026-12-12). */
function sheetTeacherSegments(sheet: ConceptSheet): TeacherSegment[] {
  const segs: TeacherSegment[] = []
  const name = sheet.topic || sheet.chapter || sheet.title || 'this concept'
  segs.push({ speech: `We are dealing with ${name}.`, targetId: 'cs-teacher-core-0' })
  ;(sheet.core ?? []).forEach((c, i) => {
    const page = c.page != null ? ` You can refer to page ${c.page} for this.` : ''
    segs.push({ speech: `${c.text}${page}`, targetId: `cs-teacher-core-${i}` })
    ;(c.figures ?? []).forEach((fig, j) => {
      const fp = fig.page != null ? ` It is from page ${fig.page} of your notes.` : ''
      segs.push({ speech: `Look at what changes, and what stays the same.${fp}`, targetId: `cs-teacher-fig-${i}-${j}` })
    })
  })
  sheet.formulas.forEach((f, i) => {
    const src = sheet.sources.find((x) => x.n === f.source)
    const page = src ? ` You can refer to page ${src.page} for this.` : ''
    segs.push({ speech: `${f.label}: $${f.tex}$.${page}`, targetId: `cs-teacher-formula-${i}` })
  })
  ;(sheet.patterns ?? []).forEach((pat, i) => {
    const page = pat.page != null ? ` You can refer to page ${pat.page} for this.` : ''
    segs.push({ speech: `How JEE asks it. ${pat.pattern}. Your move: ${pat.move}.${page}`, targetId: `cs-teacher-pattern-${i}` })
  })
  ;(sheet.remember ?? []).forEach((r, i) => segs.push({ speech: `Remember this. ${r}`, targetId: `cs-teacher-remember-${i}` }))
  ;(sheet.bonus ?? []).forEach((b, i) => segs.push({ speech: `Bonus concept. ${b}`, targetId: `cs-teacher-bonus-${i}` }))
  return segs
}

const EXAM_LABELS: Record<string, string> = {
  'jee-main': 'JEE Main',
  'jee-advanced': 'JEE Advanced',
}

function examLabel(exam: string): string {
  return EXAM_LABELS[exam] ?? exam.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function typeLabel(type: string): string {
  return type ? type.charAt(0).toUpperCase() + type.slice(1) : ''
}

export type NoteCardNav = {
  prevLabel?: string | null
  nextLabel?: string | null
  onPrev?: () => void
  onNext?: () => void
}

/** Prev/next inside the concept note itself (top and end), so the
 *  student never has to scroll past the whole Linked PYQs list to
 *  find where to go next. */
function NoteNav({ nav, className = '' }: { nav: NoteCardNav; className?: string }) {
  if (!nav.prevLabel && !nav.nextLabel) return null
  return (
    <div className={`flex items-stretch gap-2 ${className}`} aria-label="Previous and next">
      {nav.prevLabel ? (
        <button
          type="button"
          onClick={nav.onPrev}
          className="inline-flex min-h-11 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-border-interactive px-3 py-1.5 text-left text-ui text-foreground transition-colors duration-state hover:bg-raised"
        >
          <ArrowLeft className="size-4 shrink-0" />
          <span className="min-w-0">
            <span className="block text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
              Previous
            </span>
            <span className="block truncate">{nav.prevLabel}</span>
          </span>
        </button>
      ) : (
        <span className="flex-1" />
      )}
      {nav.nextLabel ? (
        <button
          type="button"
          onClick={nav.onNext}
          className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-end gap-1.5 rounded-lg border border-border-interactive px-3 py-1.5 text-right text-ui text-foreground transition-colors duration-state hover:bg-raised"
        >
          <span className="min-w-0">
            <span className="block text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
              Next
            </span>
            <span className="block truncate">{nav.nextLabel}</span>
          </span>
          <ArrowRight className="size-4 shrink-0" />
        </button>
      ) : (
        <span className="flex-1" />
      )}
    </div>
  )
}

export function NoteCard({
  sheet,
  onOpenPage,
  links,
  onOpenPyq,
  memoryFile,
  focusConceptId,
  nav,
}: {
  sheet: ConceptSheet
  onOpenPage?: (file: string, page: number) => void
  links?: NoteLinks | null
  /** Topic sheets only: practise the linked PYQs, opened at the tap. */
  onOpenPyq?: (qids: string[], startIndex: number, title: string) => void
  /** Notes file this sheet came from — enables the Remembered / Not yet
   *  mark under each core concept (absent in previews/fixtures). */
  memoryFile?: string | null
  /** A marked concept to land on (jump from the Concepts page). */
  focusConceptId?: string | null
  /** Prev/next topic or chapter, shown inside the note (top + end). */
  nav?: NoteCardNav | null
}) {
  // Linked PYQs: a topic can carry 60+ questions. Show the first few
  // in the note flow; the rest open on tap, so the list never buries
  // the end of the note or the prev/next buttons.
  const [showAllPyqs, setShowAllPyqs] = useState(false)
  useEffect(() => {
    setShowAllPyqs(false)
  }, [sheet])
  const marks = useConceptMarks()
  const markById = new Map(marks.map((m) => [m.id, m]))
  const memoryTopic = sheet.isTopicSheet ? (sheet.topic ?? null) : null
  const coreItems = sheet.core ?? []
  const rememberedHere = memoryFile
    ? coreItems.filter(
        (c) =>
          markById.get(conceptMemoryId(memoryFile, memoryTopic, c.text))
            ?.status === 'remembered',
      ).length
    : 0
  const markedHere = memoryFile
    ? coreItems.filter((c) =>
        markById.has(conceptMemoryId(memoryFile, memoryTopic, c.text)),
      ).length
    : 0
  // Jump from the Concepts page: scroll the exact concept into view
  // once the sheet has painted, and ring it briefly.
  useEffect(() => {
    if (!focusConceptId) return
    const el = document.getElementById(conceptAnchorId(focusConceptId))
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const t = window.setTimeout(() => {
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    }, 60)
    return () => window.clearTimeout(t)
  }, [focusConceptId, sheet])
  const changeMark = (
    index: number,
    text: string,
    status: ConceptMemoryStatus | null,
  ) => {
    if (!memoryFile) return
    setConceptMark({
      id: conceptMemoryId(memoryFile, memoryTopic, text),
      file: memoryFile,
      subject: sheet.subject ?? 'Notes',
      chapter: sheet.chapter,
      topic: memoryTopic,
      index,
      text,
      status,
    })
  }
  const pageSource = new Map(sheet.sources.map((s) => [`${s.file}:${s.page}`, s]))
  const srcFor = (slug: string | null | undefined, page: number | null | undefined) =>
    page == null ? undefined : pageSource.get(`${slug ?? ''}:${page}`) ?? [...pageSource.values()].find((s) => s.page === page)
  // Every figure attached to this sheet's core points, in reading
  // order — the gallery the shared viewer swipes through.
  const sheetFigures = (sheet.core ?? []).flatMap((c) => c.figures ?? [])
  // A topic sheet leads with its topic; the chapter sits in the crumb.
  const crumb = sheet.isTopicSheet
    ? [sheet.subject, sheet.chapter].filter(Boolean).join(' · ')
    : [sheet.subject, sheet.topic].filter(Boolean).join(' · ')
  const heading = sheet.isTopicSheet
    ? sheet.topic || sheet.title || sheet.chapter
    : sheet.chapter || sheet.title
  const primary = links?.syllabus?.[0]
  // Sections are numbered in the order they render, so a sheet missing
  // one never shows a skipped number. The jump bar names the same
  // sections the library card counts (formulas, patterns, traps).
  const hasFormulas = sheet.formulas.length > 0
  const hasPatterns = (sheet.patterns ?? []).length > 0
  const hasRemember = (sheet.remember ?? []).length > 0
  const hasBonus = (sheet.bonus ?? []).length > 0
  const hasPyqs = sheet.pyqs !== undefined
  let sec = 0
  const nConcept = ++sec
  const nFormulas = hasFormulas ? ++sec : 0
  const nPatterns = hasPatterns ? ++sec : 0
  const nRemember = hasRemember ? ++sec : 0
  const nBonus = hasBonus ? ++sec : 0
  // Retrieval practice (Dunlosky et al. 2013): recall with feedback
  // beats rereading, so the sheet ends with cover-and-say checks
  // built from its own first pattern, trap and formula.
  // Spread across the sheet (start/middle/end), not only the first
  // items — dummy loop 2 showed first-only recall tests the wrong
  // things. Interleaving shapes/formulas/trap forces discrimination.
  const spread = <T,>(arr: T[], max: number): T[] => {
    if (arr.length <= max) return arr
    const idx = [...new Set([0, Math.floor(arr.length / 2), arr.length - 1])]
    return idx.slice(0, max).map((i) => arr[i])
  }
  const recallPatterns = spread(sheet.patterns ?? [], 3)
  const recallFormulas = spread(sheet.formulas, 2)
  const recallTrap = (sheet.remember ?? [])[0]
  const hasRecall = Boolean(recallPatterns.length || recallTrap || recallFormulas.length)
  const nRecall = hasRecall ? ++sec : 0
  const nPyqs = hasPyqs ? ++sec : 0
  // Section 7 Derivations (add-on, last): how this topic's big results
  // are proved — steps, result card, notes diagram, then assumptions
  // taken and traps. Absent/empty on older saved sheets and topics
  // with no derivation; numbering stays in render order either way.
  const derivations = sheet.derivations ?? []
  const hasDerivations = derivations.length > 0
  const nDerivations = hasDerivations ? ++sec : 0
  const jumpTargets = [
    { id: 'cs-sec-concept', label: 'Concept' },
    ...(hasFormulas ? [{ id: 'cs-sec-formulas', label: 'Formulas' }] : []),
    ...(hasPatterns ? [{ id: 'cs-sec-patterns', label: 'Patterns' }] : []),
    ...(hasRemember ? [{ id: 'cs-sec-remember', label: 'Remember' }] : []),
    ...(hasBonus ? [{ id: 'cs-sec-bonus', label: 'Bonus' }] : []),
    ...(hasRecall ? [{ id: 'cs-sec-recall', label: 'Recall check' }] : []),
    ...(hasPyqs && (sheet.pyqs ?? []).length > 0 ? [{ id: 'cs-sec-pyqs', label: 'PYQs' }] : []),
    ...(hasDerivations ? [{ id: 'cs-sec-derivations', label: 'Derivations' }] : []),
  ]
  const jumpTo = (id: string) => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  }
  return (
    <article
      className="min-w-0 rounded-2xl border border-border-strong bg-panel p-5 shadow-overlay sm:p-6"
      data-testid="concept-sheet"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-border-strong px-2.5 py-1 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
          ◎ Concept note
        </span>
        {primary?.weightageMarks != null && (
          <span className="rounded-full border border-border-strong px-2.5 py-1 text-[11px] font-semibold tracking-wide text-ink-2">
            ≈{primary.weightageMarks} marks in Main
          </span>
        )}
        {primary?.priorityTier === 'High' && (
          <span className="rounded-full border border-highlight/50 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-highlight uppercase">
            High yield
          </span>
        )}
        {sheet.thin && (
          <span className="text-[11px] font-sans text-ink-2 italic">mostly worked examples</span>
        )}
        <span className="ml-auto inline-flex items-center gap-1">
          <ReportIconButton surface="concept note" contextNote={`concept note ${heading ?? sheet.chapter ?? ''}`} />
          <SheetTeacherPlay segments={sheetTeacherSegments(sheet)} label={heading ?? 'Concept sheet'} />
        </span>
      </div>
      {crumb && <p className="mt-3 text-meta font-sans text-ink-2">{crumb}</p>}
      <h2 className="mt-1 text-2xl font-bold text-foreground">{heading}</h2>
      {sheet.title && sheet.title !== sheet.chapter && sheet.title !== sheet.topic && (
        <p className="mt-1 font-serif text-[17px] text-ink-2 italic">
          <RichText text={sheet.title} />
        </p>
      )}

      {/* Advance organiser + signalling (Mayer): the whole route in
          one glance before the detail, so the brain files each part
          under a step it already expects. */}
      <ol
        aria-label="How to read this sheet"
        className="mt-4 grid grid-cols-2 gap-2 font-sans sm:grid-cols-4"
      >
        {[
          ['1 · See the idea', `${coreItems.length} short ideas, one at a time`],
          ['2 · Lock the formula', hasFormulas ? `${sheet.formulas.length} formulas with conditions` : 'No formula list here'],
          ['3 · Learn the JEE move', hasPatterns ? `${(sheet.patterns ?? []).length} question shapes` : 'Moves inside the ideas'],
          ['4 · Recall, then PYQs', 'Cover, say it, check, practise'],
        ].map(([step, hint]) => (
          <li key={step} className="rounded-xl border border-border bg-raised/60 px-3 py-2.5">
            <span className="block text-ui font-semibold text-foreground">{step}</span>
            <span className="mt-0.5 block text-meta text-ink-2">{hint}</span>
          </li>
        ))}
      </ol>

      <nav
        aria-label="Sheet sections"
        className="sticky top-0 z-10 -mx-5 mt-4 border-y border-border bg-panel/95 px-5 py-2 backdrop-blur-sm sm:-mx-6 sm:px-6"
      >
        <div className="flex flex-wrap gap-2">
          {jumpTargets.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => jumpTo(t.id)}
              className="inline-flex min-h-11 items-center rounded-full border border-border-interactive px-3.5 text-ui text-foreground transition-colors duration-state hover:bg-raised"
            >
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      {nav && <NoteNav nav={nav} className="mt-3" />}

      {memoryFile && coreItems.length > 0 && (
        <div className="mt-4 rounded-xl border border-border bg-raised/60 px-4 py-3">
          <p className="text-ui text-foreground">
            <strong className="font-semibold">
              {rememberedHere} of {coreItems.length} remembered
            </strong>
            <span className="text-ink-2">
              {markedHere === 0
                ? ' — mark each concept below as you read. Your marks collect in Library → Concepts.'
                : ` · ${markedHere - rememberedHere} not yet · ${coreItems.length - markedHere} unmarked`}
            </span>
          </p>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-panel"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={coreItems.length}
            aria-valuenow={rememberedHere}
            aria-label={`${rememberedHere} of ${coreItems.length} concepts in this sheet remembered`}
          >
            <div
              className="h-full rounded-full bg-highlight transition-[width] duration-[240ms] motion-reduce:transition-none"
              style={{ width: `${(rememberedHere / coreItems.length) * 100}%` }}
            />
          </div>
        </div>
      )}

      <section id="cs-sec-concept" className="mt-5 scroll-mt-24">
        <HandHeading n={nConcept}>The Concept</HandHeading>
        <div className="mt-2 font-serif text-[17px] leading-relaxed text-foreground/95">
          {sheet.callout && (
            <aside className="hidden rounded-xl border border-border-strong bg-raised p-3.5 sm:float-right sm:mb-2 sm:ml-5 sm:block sm:w-60">
              <p
                className="text-[21px] leading-none font-semibold text-highlight"
                style={{ fontFamily: 'var(--font-hand)' }}
              >
                <RichText text={sheet.callout.title} />
              </p>
              <div className="mt-2 space-y-1.5 text-[15px] leading-snug">
                {sheet.callout.lines.map((line, i) => (
                  <p key={i}>
                    <RichText text={line} />
                  </p>
                ))}
              </div>
            </aside>
          )}
          <div className="space-y-3">
            {(sheet.core ?? []).map((c, i) => {
              const markId = memoryFile
                ? conceptMemoryId(memoryFile, memoryTopic, c.text)
                : null
              const status = markId
                ? (markById.get(markId)?.status ?? null)
                : null
              return (
              <div
                key={i}
                id={markId ? conceptAnchorId(markId) : `cs-teacher-core-${i}`}
                data-teacher-target={`cs-teacher-core-${i}`}
                className={`scroll-mt-28 rounded-xl ${
                  markId && markId === focusConceptId
                    ? 'ring-2 ring-highlight ring-offset-2 ring-offset-panel'
                    : ''
                }`}
              >
                {/* Segmenting + signalling: one numbered idea, its
                    key phrase as the cue heading the brain hooks on. */}
                <p className="mb-1 font-sans text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                  Idea {i + 1} of {coreItems.length}
                  {c.marks?.[0] ? (
                    <>
                      {' · '}
                      <RichText text={c.marks[0]} />
                    </>
                  ) : null}
                </p>
                <p>
                  <RichText text={c.text} marks={c.marks} />
                  {c.page != null && srcFor(c.notesSlug, c.page) && (
                    <PageChip
                      file={srcFor(c.notesSlug, c.page)!.file}
                      page={c.page}
                      url={srcFor(c.notesSlug, c.page)!.url}
                      onOpenPage={onOpenPage}
                    />
                  )}
                </p>
                {(c.figures ?? []).map((fig, figIndex) => (
                  <div key={fig.src} id={`cs-teacher-fig-${i}-${figIndex}`}>
                  <DiagramFigure
                    key={fig.src}
                    slide={fig}
                    gallery={sheetFigures}
                    caption={fig.page != null ? `From your notes · p.${fig.page}` : undefined}
                    className="mt-3 max-w-sm font-sans"
                  />
                  </div>
                ))}
                {memoryFile && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 font-sans">
                    <span className="text-meta font-medium text-ink-2">
                      Cover it. Say it in your words — then mark:
                    </span>
                    <ConceptMemoryToggle
                      status={status}
                      label={`${sheet.chapter} concept ${i + 1}`}
                      onChange={(next) => changeMark(i, c.text, next)}
                    />
                  </div>
                )}
                {i === 0 && sheet.callout && (
                  <aside className="mt-3 rounded-xl border border-border-strong bg-raised p-3.5 sm:hidden">
                    <p
                      className="text-[21px] leading-none font-semibold text-highlight"
                      style={{ fontFamily: 'var(--font-hand)' }}
                    >
                      <RichText text={sheet.callout.title} />
                    </p>
                    <div className="mt-2 space-y-1.5 text-[15px] leading-snug">
                      {sheet.callout.lines.map((line, j) => (
                        <p key={j}>
                          <RichText text={line} />
                        </p>
                      ))}
                    </div>
                  </aside>
                )}
              </div>
              )
            })}
          </div>
        </div>
      </section>

      {hasFormulas && (
        <section id="cs-sec-formulas" className="mt-7 clear-both scroll-mt-24">
          <HandHeading n={nFormulas}>Formulas</HandHeading>
          <div className="mt-3 grid items-start gap-2.5 sm:grid-cols-2">
            {sheet.formulas.map((f, formulaIndex) => {
              const src = sheet.sources.find((s) => s.n === f.source)
              return (
                <div
                  key={f.tex}
                  id={`cs-teacher-formula-${formulaIndex}`}
                  className="max-w-full min-w-0 overflow-x-auto rounded-xl border-2 border-highlight/45 bg-raised px-4 py-3 text-center"
                >
                  <SheetTex tex={f.tex} display />
                  <p className="mt-1.5 text-meta font-sans text-ink-2">
                    <RichText text={f.label} />
                    {src && (
                      <PageChip file={src.file} page={src.page} url={src.url} onOpenPage={onOpenPage} />
                    )}
                  </p>
                </div>
              )
            })}
          </div>
          {sheet.symbols.length > 0 && (
            <dl className="mt-3 grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
              {sheet.symbols.map((s) => (
                <div key={s.symbol} className="flex items-baseline gap-2.5 text-ui">
                  <dt className="min-w-12 shrink-0">
                    <SheetTex tex={s.symbol} />
                  </dt>
                  <dd className="font-serif text-ink-2">
                    <RichText text={s.meaning} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      {hasPatterns && (
        <section id="cs-sec-patterns" className="mt-7 scroll-mt-24">
          <HandHeading n={nPatterns}>How JEE Asks It</HandHeading>
          <div className="mt-2.5 overflow-hidden rounded-xl border border-border-strong">
            <table className="cs-table w-full border-collapse text-left font-serif text-[15.5px] leading-snug max-sm:block sm:table-fixed">
              <tbody className="max-sm:block">
                {(sheet.patterns ?? []).map((p, i) => (
                  <tr key={i} id={`cs-teacher-pattern-${i}`} className="border-b border-border last:border-0 max-sm:block">
                    <td className="cs-pat px-3.5 py-2.5 align-top font-semibold [overflow-wrap:anywhere] max-sm:block sm:w-[38%]">
                      <RichText text={p.pattern} />
                    </td>
                    <td className="px-3.5 py-2.5 align-top text-foreground/95 [overflow-wrap:anywhere] max-sm:block">
                      <RichText text={p.move} />
                      {p.page != null && srcFor(p.notesSlug, p.page) && (
                        <PageChip
                          file={srcFor(p.notesSlug, p.page)!.file}
                          page={p.page}
                          url={srcFor(p.notesSlug, p.page)!.url}
                          onOpenPage={onOpenPage}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {(links?.topIdeas ?? []).length > 0 && (
        <section className="mt-5">
          <p className="text-meta font-sans font-semibold tracking-wider text-ink-2 uppercase">
            Most repeated in JEE Main
          </p>
          <ul className="mt-2 space-y-1.5 font-serif text-[15.5px] leading-snug text-foreground/95">
            {(links?.topIdeas ?? []).map((idea, i) => (
              <li key={i}>
                <RichText text={idea.idea} />
                <span className="text-ink-2">
                  {' '}
                  — asked {idea.times}× · {idea.years}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {hasRemember && (
        <section id="cs-sec-remember" className="mt-7 scroll-mt-24">
          <HandHeading n={nRemember}>Remember!</HandHeading>
          <div className="mt-2.5 rounded-xl border border-border-strong bg-raised/60 p-4">
            <ul className="space-y-2 font-serif text-[15.5px] leading-snug text-foreground/95">
              {(sheet.remember ?? []).map((r, i) => (
                <li key={i} id={`cs-teacher-remember-${i}`} className="flex gap-2.5">
                  <Check className="mt-1 size-4 shrink-0 text-highlight" />
                  <span>
                    <RichText text={r} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {hasBonus && (
        <section id="cs-sec-bonus" className="mt-7 scroll-mt-24">
          <HandHeading n={nBonus}>Bonus Concepts</HandHeading>
          <div className="mt-2.5 rounded-xl border border-border-strong bg-raised/60 p-4">
            <ul className="space-y-2 font-serif text-[15.5px] leading-snug text-foreground/95">
              {(sheet.bonus ?? []).map((b, i) => (
                <li key={i} id={`cs-teacher-bonus-${i}`} className="flex gap-2.5">
                  <Check className="mt-1 size-4 shrink-0 text-highlight" />
                  <span>
                    <RichText text={b} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {hasRecall && (
        <section id="cs-sec-recall" className="mt-7 scroll-mt-24">
          <HandHeading n={nRecall}>Recall Check — Cover and Say</HandHeading>
          <p className="mt-2 font-serif text-[15.5px] leading-snug text-ink-2">
            Do not reread. Say each answer out loud first, then open it and check.
            Recalling is what makes it stay.
          </p>
          <div className="mt-2.5 space-y-2">
            {recallPatterns.map((recallPattern, ri) => (
              <details key={`p${ri}`} className="rounded-xl border border-border-strong bg-raised/60 px-4 py-2">
                <summary className="flex min-h-11 cursor-pointer items-center font-serif text-[15.5px] font-semibold text-foreground">
                  JEE shows this shape — what is your first move?{' '}
                  <span className="font-normal">
                    <RichText text={recallPattern.pattern} />
                  </span>
                </summary>
                <p className="pb-2 font-serif text-[15.5px] leading-snug text-foreground/95">
                  <RichText text={recallPattern.move} />
                </p>
              </details>
            ))}
            {recallFormulas.map((recallFormula, ri) => (
              <details key={`f${ri}`} className="rounded-xl border border-border-strong bg-raised/60 px-4 py-2">
                <summary className="flex min-h-11 cursor-pointer items-center font-serif text-[15.5px] font-semibold text-foreground">
                  Write the formula from memory:{' '}
                  <span className="font-normal">
                    <RichText text={recallFormula.label} />
                  </span>
                </summary>
                <div className="pb-2 text-center">
                  <SheetTex tex={recallFormula.tex} display />
                </div>
              </details>
            ))}
            {recallTrap && (
              <details className="rounded-xl border border-border-strong bg-raised/60 px-4 py-2">
                <summary className="flex min-h-11 cursor-pointer items-center font-serif text-[15.5px] font-semibold text-foreground">
                  What trap is waiting in this chapter?
                </summary>
                <p className="pb-2 font-serif text-[15.5px] leading-snug text-foreground/95">
                  <RichText text={recallTrap} />
                </p>
              </details>
            )}
          </div>
        </section>
      )}

      {hasPyqs && (
        <section id="cs-sec-pyqs" className="mt-7 scroll-mt-24">
          <HandHeading n={nPyqs}>Linked PYQs</HandHeading>
          {(sheet.pyqs ?? []).length === 0 ? (
            <p className="mt-2.5 font-serif text-[15.5px] leading-snug text-ink-2">
              No past-paper questions in the bank for this topic yet.
            </p>
          ) : (
            <>
              <p className="mt-2 text-meta font-sans text-ink-2">
                {sheet.pyqs!.length} past-paper questions on this topic — tap one to practise it.
                {!showAllPyqs && sheet.pyqs!.length > 8 ? ' Showing the first 8.' : ''}
              </p>
              <ul className="mt-2.5 divide-y divide-border overflow-hidden rounded-xl border border-border-strong">
                {(showAllPyqs ? sheet.pyqs! : sheet.pyqs!.slice(0, 8)).map((q, i) => (
                  <li key={q.qid}>
                    <button
                      type="button"
                      disabled={!onOpenPyq}
                      onClick={() =>
                        onOpenPyq?.(
                          sheet.pyqs!.map((x) => x.qid),
                          i,
                          `${sheet.chapter} · ${sheet.topic}`,
                        )
                      }
                      className="flex min-h-11 w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors duration-state hover:bg-raised disabled:opacity-60"
                    >
                      <span className="font-serif text-[15.5px] font-semibold text-foreground">
                        {examLabel(q.exam)}
                        {q.year ? ` ${q.year}` : ''}
                      </span>
                      <span className="text-meta font-sans text-ink-2">{typeLabel(q.type)}</span>
                      <ArrowRight className="ml-auto size-4 shrink-0 text-ink-3" />
                    </button>
                  </li>
                ))}
              </ul>
              {sheet.pyqs!.length > 8 && (
                <button
                  type="button"
                  onClick={() => setShowAllPyqs((v) => !v)}
                  aria-expanded={showAllPyqs}
                  className="mt-2.5 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-border-interactive px-3 text-ui font-medium text-foreground transition-colors duration-state hover:bg-raised"
                >
                  {showAllPyqs ? 'Show fewer PYQs' : `Show all ${sheet.pyqs!.length} PYQs`}
                  <ChevronDown
                    className={`size-4 transition-transform duration-state ${showAllPyqs ? 'rotate-180' : ''}`}
                  />
                </button>
              )}
            </>
          )}
        </section>
      )}

      {hasDerivations && (
        <section id="cs-sec-derivations" className="mt-7 scroll-mt-24">
          <HandHeading n={nDerivations}>Derivations</HandHeading>
          <p className="mt-2 font-serif text-[15.5px] leading-snug text-ink-2">
            How this topic's big results are proved, step by step — with the assumptions
            taken and the traps waiting after each one.
          </p>
          <div className="mt-4 space-y-7">
            {derivations.map((d, di) => (
              <div key={`${d.title}-${di}`}>
                <p className="mb-1 font-sans text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                  Derivation {di + 1} of {derivations.length}
                  {d.steps[0]?.marks?.[0] ? (
                    <>
                      {' · '}
                      <RichText text={d.steps[0].marks[0]} />
                    </>
                  ) : null}
                </p>
                <p className="font-serif text-[17px] leading-snug font-semibold text-foreground">
                  <RichText text={d.title} />
                  {d.page != null && <PageChip file="" page={d.page} url="" />}
                </p>
                <div className="mt-2.5 space-y-2.5 font-serif text-[17px] leading-[1.625] text-foreground/95">
                  {d.steps.map((s, si) => (
                    <p key={si}>
                      <RichText text={s.text} marks={s.marks} />
                    </p>
                  ))}
                </div>
                <div className="mt-3 max-w-full min-w-0 overflow-x-auto rounded-xl border-2 border-highlight/45 bg-raised px-4 py-3 text-center">
                  <SheetTex tex={d.resultTex} display />
                  {d.resultLabel && (
                    <p className="mt-1.5 text-meta font-sans text-ink-2">
                      <RichText text={d.resultLabel} />
                      {d.page != null && <PageChip file="" page={d.page} url="" />}
                    </p>
                  )}
                </div>
                {d.diagram && (
                  <DiagramFigure
                    slide={d.diagram}
                    gallery={sheetFigures}
                    caption={d.diagram.page != null ? `From your notes · p.${d.diagram.page}` : undefined}
                    className="mt-3 max-w-sm font-sans"
                  />
                )}
                {d.conditions && (
                  <p className="mt-3 font-serif text-[15.5px] leading-snug text-ink-2">
                    Holds when: <RichText text={d.conditions} />
                  </p>
                )}
                {d.assumptions.length > 0 && (
                  <div className="mt-3 rounded-xl border border-border-strong bg-raised/60 p-4">
                    <p className="font-sans text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                      Assumptions taken
                    </p>
                    <ul className="mt-2 space-y-2 font-serif text-[15.5px] leading-snug text-foreground/95">
                      {d.assumptions.map((a, ai) => (
                        <li key={ai} className="flex gap-2.5">
                          <Check className="mt-1 size-4 shrink-0 text-highlight" />
                          <span>
                            <RichText text={a} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {d.traps.length > 0 && (
                  <div className="mt-2.5 rounded-xl border border-border-strong bg-raised/60 p-4">
                    <p className="font-sans text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
                      Traps
                    </p>
                    <ul className="mt-2 space-y-2 font-serif text-[15.5px] leading-snug text-foreground/95">
                      {d.traps.map((t, ti) => (
                        <li key={ti} className="flex gap-2.5">
                          <Check className="mt-1 size-4 shrink-0 text-highlight" />
                          <span>
                            <RichText text={t} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <footer className="mt-6 border-t border-border pt-3">
        <p className="text-meta font-sans text-ink-2">
          Read from the chapter's own pages — every formula and move traces to a page. Tap a page
          chip to see it.
        </p>
        {sheet.gap && <p className="mt-1.5 text-meta font-sans text-ink-2 italic"><RichText text={sheet.gap} /></p>}
      </footer>
      {nav && <NoteNav nav={nav} className="mt-4 border-t border-border pt-4" />}
    </article>
  )
}

/** Sheets saved before the redo carry no note fields; render their old shape plainly. */
function LegacySheet({ sheet }: { sheet: ConceptSheet }) {
  return (
    <article className="space-y-5" data-testid="concept-sheet">
      <div className="rounded-xl border border-border bg-panel p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-meta font-semibold uppercase tracking-wider text-highlight">Given / Find</p>
          <span className="inline-flex items-center gap-1"><ReportIconButton surface="concept note" contextNote={`concept note ${sheet.chapter ?? ''}`} /><ListenButton text={() => conceptSheetPlainText(sheet)} /></span>
        </div>
        <p className="mt-2 text-ui">
          <strong>Given:</strong> <RichText text={sheet.given} />
        </p>
        <p className="mt-1 text-ui">
          <strong>Find:</strong> <RichText text={sheet.find} />
        </p>
        <p className="mt-2 text-meta text-ink-2 italic">
          This sheet was saved before the concept-note redo. Open the chapter again to replace it
          with the new note.
        </p>
      </div>
      {sheet.formulas.length > 0 && (
        <section>
          <h3 className="font-serif text-lg font-semibold">Boxed formula summary</h3>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {sheet.formulas.map((f) => (
              <div key={f.tex} className="rounded-xl border-2 border-highlight/45 bg-raised p-4 text-center">
                <SheetTex tex={f.tex} display />
                <p className="mt-2 text-meta text-ink-2">
                  <RichText text={f.label} />
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
      {sheet.concepts.length > 0 && (
        <section>
          <h3 className="font-serif text-lg font-semibold">Concepts in the notes</h3>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-ui text-ink-2">
            {sheet.concepts.map((c, i) => (
              <li key={i}>
                <RichText text={c.text} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}

/** A topic-split chapter's landing view: the chapter's own topics, each
 * with its real counts and its linked-PYQ count. Tapping one opens that
 * topic's sheet. */
function ChapterTopics({
  sheet,
  onOpenTopic,
  memoryFile,
}: {
  sheet: ConceptSheet
  onOpenTopic: (name: string) => void
  memoryFile?: string | null
}) {
  useConceptMarks() // re-render progress when a mark changes
  const crumb = [sheet.subject, sheet.topic].filter(Boolean).join(' · ')
  return (
    <article
      className="min-w-0 rounded-2xl border border-border-strong bg-panel p-5 shadow-overlay sm:p-6"
      data-testid="concept-topics"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-border-strong px-2.5 py-1 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
          ◎ Concept note
        </span>
        {sheet.thin && (
          <span className="text-[11px] font-sans text-ink-2 italic">mostly worked examples</span>
        )}
      </div>
      {crumb && <p className="mt-3 text-meta font-sans text-ink-2">{crumb}</p>}
      <h2 className="mt-1 text-2xl font-bold text-foreground"><RichText text={sheet.chapter || sheet.title || ''} /></h2>
      {sheet.title && sheet.title !== sheet.chapter && sheet.title !== sheet.topic && (
        <p className="mt-1 font-serif text-[17px] text-ink-2 italic">
          <RichText text={sheet.title} />
        </p>
      )}
      <p className="mt-4 text-meta font-sans font-semibold tracking-wider text-ink-2 uppercase">
        Topics in this chapter
      </p>
      <ul className="mt-2 divide-y divide-border overflow-hidden rounded-xl border border-border-strong">
        {(sheet.topics ?? []).map((t) => (
          <li key={t.name}>
            <button
              type="button"
              onClick={() => onOpenTopic(t.name)}
              className="flex w-full items-start gap-3 p-3.5 text-left transition-colors duration-state hover:bg-raised"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-ui font-medium text-foreground">{t.name}</span>
                {t.title && t.title !== t.name && (
                  <span className="mt-0.5 block font-serif text-[15px] text-ink-2 italic">
                    <RichText text={t.title} />
                  </span>
                )}
                <span className="mt-1 block text-meta text-ink-3">
                  {t.counts.formulas} formulas · {t.counts.patterns} patterns ·{' '}
                  {t.counts.remember} traps
                  {t.pyqCount > 0 ? ` · ${t.pyqCount} PYQs` : ''}
                  {memoryFile &&
                    (() => {
                      const prog = conceptProgress(memoryFile, t.name)
                      return prog.marked > 0
                        ? ` · ${prog.remembered} of ${t.counts.core} concepts remembered`
                        : ''
                    })()}
                </span>
              </span>
              <ChevronRight className="mt-1 size-4 shrink-0 text-ink-3" />
            </button>
          </li>
        ))}
      </ul>
      <footer className="mt-6 border-t border-border pt-3">
        <p className="text-meta font-sans text-ink-2">
          Each topic's sheet is read from this chapter's own pages — every formula and move
          traces to a page.
        </p>
        {sheet.gap && <p className="mt-1.5 text-meta font-sans text-ink-2 italic"><RichText text={sheet.gap} /></p>}
      </footer>
    </article>
  )
}

/** Where the dialog should land when opened from another surface. */
export interface ConceptSheetTarget {
  /** Open this notes file's sheet directly (command palette). */
  file?: string
  /** Inside a topic-split chapter, open this topic's sheet. */
  topic?: string
  /** Land on this marked concept (jump from the Concepts page). */
  conceptId?: string
  /** Show the notes mapped to this PYQ bank chapter (drill card, PYQ browse). */
  bankChapter?: string
  bankSubject?: string
  /** A missed question's topic: ranks the bank chapter's notes. */
  topicHint?: string | null
}

export interface ConceptSheetDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target?: ConceptSheetTarget | null
  /** Notebook reopen: land on this chapter's sheet (the notes topic key). */
  chapterRequest?: string | null
  onChapterRequestConsumed?: () => void
  /** Open a cited page in the app's page viewer instead of a new tab. */
  onOpenPage?: (file: string, page: number) => void
  /** Start the chapter drill for a note's bank chapter. */
  onPracticeChapter?: (bankChapter: string, bankSubject: string) => void
  /** Start this sheet chapter's Unique PYQs (chapter-wise only). */
  onPracticeUniqueChapter?: (bankChapter: string, bankSubject: string) => void
  /** Practise a topic sheet's linked PYQs: the topic's question queue,
   * opened at the tapped question (the drill's attempt session). */
  onAttemptPyq?: (qids: string[], startIndex: number, title?: string) => void
}

/** Library group order: the corpus's main subject first, then the
 * honest Chemistry gap, then Mathematics. */
const SUBJECT_ORDER = ['Physics', 'Chemistry', 'Mathematics']

function tokens(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2)
}

/** The notes file a saved entry belongs to, whichever key shape it was saved under. */
function entryFile(entry: SavedConceptSheet): string | null {
  if (entry.chapter.endsWith('.pdf')) return entry.chapter
  return entry.sheet?.sources?.[0]?.file ?? null
}

export function ConceptSheetDialog({
  open,
  onOpenChange,
  target,
  chapterRequest,
  onChapterRequestConsumed,
  onOpenPage,
  onPracticeChapter,
  onPracticeUniqueChapter,
  onAttemptPyq,
}: ConceptSheetDialogProps) {
  const [index, setIndex] = useState<ConceptSheetIndexRow[] | null>(null)
  const [indexError, setIndexError] = useState('')
  const [query, setQuery] = useState('')
  const [highYieldFirst, setHighYieldFirst] = useState(false)
  const [bankFilter, setBankFilter] = useState<string | null>(null)
  const [sheet, setSheet] = useState<ConceptSheet | null>(null)
  const [sheetFile, setSheetFile] = useState<string | null>(null)
  // Topic-split chapters: the open topic's own sheet payload (the
  // chapter payload in `sheet` stays loaded behind it, so going back to
  // the topic list costs no refetch).
  const [topicSheet, setTopicSheet] = useState<ConceptSheet | null>(null)
  const [topicBusy, setTopicBusy] = useState(false)
  const [savedList, setSavedList] = useState<SavedConceptSheet[]>([])
  useConceptMarks() // library rows show chapter progress live
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const consumedTarget = useRef<ConceptSheetTarget | null>(null)
  // Load sequence guards: only the latest chapter/topic load may apply
  // its result. Without them a slow reply overwrites whatever the
  // student tapped last — the dialog showed the wrong chapter's sheet
  // under the wrong file, and a late reply re-opened the reader after
  // the student had gone back to the library. Going back (or opening a
  // saved sheet) abandons the in-flight load, so those paths bump the
  // counters and clear the loading flags themselves.
  const sheetSeq = useRef(0)
  const topicSeq = useRef(0)
  // Full-screen reading: the sheet fills the whole screen (the page
  // viewer's pattern — the real Fullscreen API on the dialog element,
  // with a viewport-sized fallback where the API is denied, e.g. iOS).
  const contentRef = useRef<HTMLDivElement | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false)
  const savedScrollTop = useRef(0)

  // The browser resets the scroller as the element resizes into (and
  // out of) full screen — restore the saved position over the next few
  // frames, until layout has settled and the value sticks.
  const restoreScroll = useCallback(() => {
    const el = contentRef.current
    const top = savedScrollTop.current
    if (!el || top <= 0) return
    requestAnimationFrame(() => {
      el.scrollTop = top
      window.setTimeout(() => {
        el.scrollTop = top
      }, 80)
      window.setTimeout(() => {
        el.scrollTop = top
        savedScrollTop.current = 0
      }, 200)
    })
  }, [])

  useEffect(() => {
    const onFullscreenChange = () => {
      const active = document.fullscreenElement === contentRef.current
      setFullscreen(active || fallbackFullscreen)
      restoreScroll()
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [fallbackFullscreen, restoreScroll])

  useEffect(() => {
    if (!open) {
      setFallbackFullscreen(false)
      setFullscreen(false)
      if (document.fullscreenElement === contentRef.current) {
        void document.exitFullscreen?.().catch(() => undefined)
      }
    }
  }, [open ])

  // The fallback path has no fullscreenchange event; restore there too.
  // (The real-API path is covered by the fullscreenchange listener —
  // this effect skips it while the element is actually full screen.)
  useEffect(() => {
    if (!document.fullscreenElement) restoreScroll()
  }, [fullscreen, restoreScroll])

  // In the fallback (no Fullscreen API), Escape leaves full screen
  // instead of closing the dialog — the same two-step exit the real
  // API gives (first Escape exits full screen, the next closes).
  useEffect(() => {
    if (!fullscreen || document.fullscreenElement) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setFallbackFullscreen(false)
      setFullscreen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [fullscreen])

  const toggleFullscreen = useCallback(async () => {
    const el = contentRef.current
    if (!el) return
    savedScrollTop.current = el.scrollTop
    if (document.fullscreenElement === el) {
      await document.exitFullscreen?.()
      setFullscreen(false)
      return
    }
    if (fallbackFullscreen) {
      setFallbackFullscreen(false)
      setFullscreen(false)
      return
    }
    try {
      if (!el.requestFullscreen) throw new Error('Fullscreen API unavailable')
      await el.requestFullscreen()
      setFullscreen(true)
    } catch {
      // iOS and embedded browsers may deny the API. Keep the same
      // explicit control and expand the dialog to the viewport instead.
      setFallbackFullscreen(true)
      setFullscreen(true)
    }
  }, [fallbackFullscreen])

  // The library index: fetched once per session (the payload is static
  // data; the server also sends a 5-minute cache header).
  useEffect(() => {
    if (!open || index) return
    const ctrl = new AbortController()
    void fetchConceptSheetIndex(ctrl.signal)
      .then(setIndex)
      .catch(() => {
        if (!ctrl.signal.aborted) setIndexError('Chapter list is unavailable.')
      })
    return () => ctrl.abort()
  }, [open, index])

  // Saved sheets: show the local list at once, then merge the account's
  // cloud copy (a sheet saved on another device appears here too).
  useEffect(() => {
    if (!open) return
    setSavedList(listSavedConceptSheets())
    void pullConceptMemory()
    let live = true
    void pullConceptSheets().then((changed) => {
      if (live && changed) setSavedList(listSavedConceptSheets())
    })
    return () => {
      live = false
    }
  }, [open ])

  const savedByFile = useMemo(() => {
    const map = new Map<string, SavedConceptSheet>()
    for (const entry of savedList) {
      const file = entryFile(entry)
      if (file && !map.has(file)) map.set(file, entry)
    }
    return map
  }, [savedList])

  const currentRow = useMemo(
    () => (sheetFile ? (index ?? []).find((r) => r.file === sheetFile) ?? null : null),
    [index, sheetFile],
  )

  const openRow = async (row: ConceptSheetIndexRow) => {
    const seq = ++sheetSeq.current
    topicSeq.current++
    setError('')
    setTopicSheet(null)
    setTopicBusy(false)
    const saved = savedByFile.get(row.file) ?? readSavedConceptSheet(row.file)
    if (saved?.sheet) {
      setSheet(saved.sheet)
      setSheetFile(row.file)
      setBusy(false)
      return
    }
    setBusy(true)
    setSheet(null)
    setSheetFile(row.file)
    try {
      const payload = await fetchConceptSheet(row.file)
      if (seq !== sheetSeq.current) return
      setSheet(payload)
    } catch {
      if (seq !== sheetSeq.current) return
      setError('The concept sheet could not be opened.')
      setSheetFile(null)
    } finally {
      if (seq === sheetSeq.current) setBusy(false)
    }
  }

  const openEntry = (entry: SavedConceptSheet) => {
    if (!entry.sheet) return
    sheetSeq.current++
    topicSeq.current++
    setError('')
    setTopicSheet(null)
    setTopicBusy(false)
    setBusy(false)
    setSheet(entry.sheet)
    setSheetFile(entryFile(entry))
  }

  const openTopic = async (name: string, fileOverride?: string) => {
    const file = fileOverride ?? sheetFile
    if (!file) return
    const seq = ++topicSeq.current
    setError('')
    setTopicBusy(true)
    try {
      const payload = await fetchConceptSheet(file, name)
      if (seq !== topicSeq.current) return
      if (payload.covered) setTopicSheet(payload)
      else setError(payload.gap || 'That topic sheet could not be opened.')
    } catch {
      if (seq !== topicSeq.current) return
      setError('That topic sheet could not be opened.')
    } finally {
      if (seq === topicSeq.current) setTopicBusy(false)
    }
  }

  const backToTopics = () => {
    topicSeq.current++
    setTopicSheet(null)
    setTopicBusy(false)
    setError('')
  }

  // A linked-PYQ tap: close the sheets dialog, then hand the topic's
  // queue to the attempt session (the same machinery as every drill).
  const openPyq = (qids: string[], startIndex: number, title: string) => {
    onOpenChange(false)
    onAttemptPyq?.(qids, startIndex, title)
  }

  // Consume an open-target once per distinct object: another surface
  // (a missed-concept card, PYQ browse, the palette) asked for a
  // specific chapter's notes.
  useEffect(() => {
    if (!open || !target || consumedTarget.current === target || !index) return
    consumedTarget.current = target
    if (target.file) {
      const row = index.find((r) => r.file === target.file)
      if (row) {
        void (async () => {
          await openRow(row)
          if (target.topic) await openTopic(target.topic, row.file)
        })()
      }
      return
    }
    if (target.bankChapter) {
      const wanted = target.bankChapter.toLowerCase()
      const candidates = index.filter(
        (r) =>
          r.bankChapter?.toLowerCase() === wanted &&
          (!target.bankSubject ||
            r.bankSubject?.toLowerCase() === target.bankSubject.toLowerCase()),
      )
      if (candidates.length === 1) {
        void openRow(candidates[0])
        return
      }
      if (candidates.length > 1 && target.topicHint) {
        const hint = new Set(tokens(target.topicHint))
        const scored = candidates
          .map((row) => ({
            row,
            score: tokens(`${row.topic} ${row.title} ${row.chapter}`).filter((t) => hint.has(t)).length,
          }))
          .sort((a, b) => b.score - a.score)
        if (scored[0].score > 0 && scored[0].score > (scored[1]?.score ?? 0)) {
          void openRow(scored[0].row)
          return
        }
      }
      if (candidates.length > 0) setBankFilter(target.bankChapter)
      // Agent tool asks by spoken chapter name ("Solutions"): fall
      // back to a contains match on bank chapter / chapter title.
      if (candidates.length === 0) {
        const fuzzy = index.filter(
          (r) =>
            r.bankChapter?.toLowerCase().includes(wanted) ||
            r.chapter?.toLowerCase().includes(wanted) ||
            wanted.includes(r.bankChapter?.toLowerCase() ?? '\0'),
        )
        if (fuzzy.length >= 1) void openRow(fuzzy[0])
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target, index])

  // Notebook reopen: land on the bookmarked sheet's chapter. The request
  // names the notes topic key (the value the old chapter picker used);
  // match it against the index and open that row, then consume.
  useEffect(() => {
    if (!open || !chapterRequest || !index) return
    const row =
      index.find((r) => r.topic === chapterRequest) ??
      index.find((r) => r.chapter === chapterRequest) ??
      index.find((r) => r.file === chapterRequest)
    if (row) void openRow(row)
    onChapterRequestConsumed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, chapterRequest, index])

  const backToLibrary = () => {
    // Abandon any in-flight load: without the bump, its late reply
    // would re-open the reader over the library just returned to.
    sheetSeq.current++
    topicSeq.current++
    setSheet(null)
    setSheetFile(null)
    setTopicSheet(null)
    setTopicBusy(false)
    setBusy(false)
    setError('')
    // Leaving the reader leaves full screen too — the toggle lives in
    // the reader's toolbar, so the library never sits full-screen
    // without a visible way back out of it.
    if (document.fullscreenElement === contentRef.current) {
      void document.exitFullscreen?.().catch(() => undefined)
    }
    setFallbackFullscreen(false)
    setFullscreen(false)
  }

  // A plain reopen lands on the library; a targeted open (another
  // surface asked for a chapter) is consumed by the effect below.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open && !wasOpen.current && !target) {
      backToLibrary()
      setBankFilter(null)
      setQuery('')
    }
    wasOpen.current = open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target])

  const toggleSave = () => {
    if (!sheet || !sheetFile) return
    if (savedByFile.has(sheetFile)) {
      // Remove every entry that resolves to this file (older saves may
      // sit under a pre-redo key).
      for (const entry of savedList) {
        if (entryFile(entry) === sheetFile) deleteConceptSheet(entry.chapter)
      }
      if (readSavedConceptSheet(sheetFile)) deleteConceptSheet(sheetFile)
    } else {
      saveConceptSheet(sheetFile, sheet)
    }
    setSavedList(listSavedConceptSheets())
    void pushConceptSheets()
  }

  const removeSaved = (entry: SavedConceptSheet) => {
    deleteConceptSheet(entry.chapter)
    setSavedList(listSavedConceptSheets())
    void pushConceptSheets()
  }

  const visibleRows = useMemo(() => {
    let rows = index ?? []
    if (bankFilter) {
      const wanted = bankFilter.toLowerCase()
      rows = rows.filter((r) => r.bankChapter?.toLowerCase() === wanted)
    }
    const q = query.trim().toLowerCase()
    if (q) {
      const parts = q.split(/\s+/)
      rows = rows.filter((r) => parts.every((p) => r.searchText.includes(p)))
      const named = (r: ConceptSheetIndexRow) =>
        `${r.chapter} ${r.title} ${r.topic}`.toLowerCase().includes(q) ? 0 : 1
      rows = [...rows].sort((a, b) => named(a) - named(b) || a.chapterNo - b.chapterNo)
    }
    return rows
  }, [index, bankFilter, query])

  const subjectGroups = useMemo(() => {
    const groups = new Map<string, ConceptSheetIndexRow[]>()
    for (const row of visibleRows) {
      const list = groups.get(row.subject) ?? []
      list.push(row)
      groups.set(row.subject, list)
    }
    const orderOf = (subject: string) => {
      const at = SUBJECT_ORDER.indexOf(subject)
      return at < 0 ? SUBJECT_ORDER.length : at
    }
    const entries = [...groups.entries()].map(([subject, rows]) => ({
      subject,
      rows: highYieldFirst
        ? [...rows].sort(
            (a, b) =>
              (a.syllabus[0]?.priorityRank ?? 999) - (b.syllabus[0]?.priorityRank ?? 999),
          )
        : rows,
      gap: false,
    }))
    entries.sort((a, b) => orderOf(a.subject) - orderOf(b.subject))
    // Honest empty groups: the notes library holds no Chemistry notes
    // yet, and its only "Mathematics" files are the maths toolkit inside
    // the Physics course (shelved under Physics) — so both subjects show
    // an empty group in place (unfiltered library only) instead of the
    // absence being left to a footer line at the bottom of a long
    // scroll. Real sheets for both arrive with the new notes pack.
    if (!query.trim() && !bankFilter && index) {
      for (const missing of ['Chemistry', 'Mathematics']) {
        if (groups.has(missing)) continue
        const gapEntry = { subject: missing, rows: [] as ConceptSheetIndexRow[], gap: true }
        const at = entries.findIndex((e) => orderOf(e.subject) > orderOf(missing))
        if (at < 0) entries.push(gapEntry)
        else entries.splice(at, 0, gapEntry)
      }
    }
    return entries
  }, [visibleRows, highYieldFirst, query, bankFilter, index])

  const inReader = sheet !== null || busy
  const rowIndex = currentRow ? (index ?? []).findIndex((r) => r.file === currentRow.file) : -1
  const prevRow = rowIndex > 0 ? (index ?? [])[rowIndex - 1] : null
  const nextRow =
    rowIndex >= 0 && index && rowIndex < index.length - 1 ? index[rowIndex + 1] : null
  const isSaved = sheetFile ? savedByFile.has(sheetFile) : false
  const topicSummaries = sheet?.topics ?? []
  const topicIndex = topicSheet
    ? topicSummaries.findIndex((t) => t.name === topicSheet.topic)
    : -1
  const prevTopic = topicIndex > 0 ? topicSummaries[topicIndex - 1] : null
  const nextTopic =
    topicIndex >= 0 && topicIndex < topicSummaries.length - 1
      ? topicSummaries[topicIndex + 1]
      : null
  const inTopics = !topicSheet && topicSummaries.length > 0

  if (!open) return null
  return (
    <div
      ref={contentRef}
      data-concept-fullscreen={fullscreen ? 'true' : 'false'}
      className={`bg-background ${
        fullscreen
          ? 'fixed inset-0 z-50 overflow-y-auto'
          : 'mx-auto w-full max-w-[880px] px-4 pt-6 pb-16 animate-in fade-in slide-in-from-bottom-2 duration-[120ms] motion-reduce:animate-none sm:px-6'
      }`}
    >
      <header className={fullscreen ? 'mx-auto w-full max-w-3xl px-4 pt-6 sm:px-6' : ''}>
        <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">Study</p>
        <h2 className="mt-1 flex items-center gap-2 font-serif text-display font-semibold tracking-[-0.02em]">
          <BookMarked className="size-5 text-highlight" aria-hidden />
          Concept sheets
        </h2>
        <p className="mt-1 max-w-[62ch] text-ui text-ink-2">
          Every chapter's deep core, read from your own notes.
        </p>
      </header>
      <div className={fullscreen ? 'px-4 pb-16 sm:px-6' : 'mt-6'}>

        {inReader ? (
          <div className={fullscreen ? 'mx-auto w-full max-w-3xl space-y-3' : 'space-y-3'}>
            {/* Sticky: the full-screen toggle (and Back) must stay
                reachable mid-sheet, not only at the very top — the same
                pattern as the sheet's own section jump nav. The close
                button lives here too: the dialog's own X scrolls away
                with the sheet, so this sticky row is the one close
                control that is always visible, in every view. */}
            <div className="sticky top-0 z-20 -mx-4 -mt-4 flex flex-wrap items-center gap-2 bg-background/95 px-4 pt-4 pb-2 backdrop-blur-sm">
              <button
                type="button"
                onClick={topicSheet ? backToTopics : backToLibrary}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
              >
                <ArrowLeft className="size-4" /> {topicSheet ? 'Topics' : 'All chapters'}
              </button>
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={fullscreen ? 'Exit full screen' : 'Read full screen'}
                aria-pressed={fullscreen}
                data-testid="concept-sheet-fullscreen"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border-interactive text-foreground transition-colors duration-state hover:bg-raised"
              >
                {fullscreen ? <Minimize2 className="size-4" /> : <Expand className="size-4" />}
              </button>
              <span className="flex-1" />
              {sheet && sheetFile && !topicSheet && !inTopics && (
                <button
                  type="button"
                  onClick={toggleSave}
                  aria-pressed={isSaved}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
                >
                  {isSaved ? (
                    <>
                      <BookmarkCheck className="size-4 text-highlight" /> Saved
                    </>
                  ) : (
                    <>
                      <Bookmark className="size-4" /> Save sheet
                    </>
                  )}
                </button>
              )}
              {sheet && currentRow && !topicSheet && (
                <NotebookBookmarkButton
                  label="Bookmark"
                  item={{
                    kind: 'concept',
                    sourceKey: `concept-sheet:${currentRow.topic}`,
                    subject: sheet.subject ?? currentRow.subject ?? 'Notes',
                    chapter: sheet.chapter,
                    title: `${sheet.title || sheet.chapter} — concept sheet`,
                    preview: `${sheet.given} ${sheet.find}`.slice(0, 280),
                    conceptChapter: currentRow.topic,
                  }}
                />
              )}
              {/* Close sits in the first row, before the practice pair:
                  after them it wrapped onto a lone third row and the
                  sticky header ate 224px of an 844px phone (audit P1).
                  Practice + Unique now share one row as halves. */}
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                aria-label="Close concept sheet"
                data-testid="concept-sheet-close"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border-interactive text-foreground transition-colors duration-state hover:bg-raised"
              >
                <X className="size-4" />
              </button>
              {currentRow?.bankChapter && onPracticeChapter && (
                <button
                  type="button"
                  onClick={() =>
                    onPracticeChapter(currentRow.bankChapter!, currentRow.bankSubject ?? '')
                  }
                  className="min-h-11 min-w-0 flex-1 basis-[calc(50%-4px)] overflow-hidden rounded-lg bg-highlight text-ellipsis px-3 text-ui font-medium whitespace-nowrap text-on-highlight transition-colors duration-state hover:bg-highlight-hover sm:flex-none sm:basis-auto sm:px-4"
                >
                  Practice {currentRow.bankChapter}
                </button>
              )}
              {currentRow?.bankChapter && onPracticeUniqueChapter && (
                <button
                  type="button"
                  onClick={() =>
                    onPracticeUniqueChapter(currentRow.bankChapter!, currentRow.bankSubject ?? '')
                  }
                  className="min-h-11 min-w-0 flex-1 basis-[calc(50%-4px)] overflow-hidden rounded-lg border border-highlight text-ellipsis px-3 text-ui font-medium whitespace-nowrap text-highlight transition-colors duration-state hover:bg-highlight/10 sm:flex-none sm:basis-auto sm:px-4"
                  data-unique-pyqs-button
                >
                  Unique PYQs<span className="hidden sm:inline"> · {currentRow.bankChapter}</span>
                </button>
              )}
            </div>

            {error && <p className="text-ui text-error">{error}</p>}
            {busy && <p className="text-ui text-ink-2">Opening…</p>}
            {sheet && !sheet.covered && (
              <p className="rounded-xl border border-border bg-panel p-4 text-ui text-ink-2">
                <RichText text={sheet.gap} />
              </p>
            )}
            {topicBusy && <p className="text-ui text-ink-2">Opening…</p>}
            {topicSheet && sheet && (
              <>
                <NoteCard
                  sheet={topicSheet}
                  memoryFile={sheetFile}
                  focusConceptId={target?.conceptId ?? null}
                  onOpenPage={onOpenPage}
                  links={
                    currentRow
                      ? { syllabus: currentRow.syllabus, topIdeas: currentRow.topIdeas }
                      : null
                  }
                  onOpenPyq={onAttemptPyq ? openPyq : undefined}
                  nav={{
                    prevLabel: prevTopic?.name ?? null,
                    nextLabel: nextTopic?.name ?? null,
                    onPrev: prevTopic ? () => void openTopic(prevTopic.name) : undefined,
                    onNext: nextTopic ? () => void openTopic(nextTopic.name) : undefined,
                  }}
                />
              </>
            )}
            {!topicSheet && sheet && sheet.covered && (
              <>
                {topicSummaries.length > 0 ? (
                  <ChapterTopics
                    sheet={sheet}
                    memoryFile={sheetFile}
                    onOpenTopic={(name) => void openTopic(name)}
                  />
                ) : (sheet.core ?? []).length > 0 ? (
                  <NoteCard
                    sheet={sheet}
                    memoryFile={sheetFile}
                    focusConceptId={target?.conceptId ?? null}
                    onOpenPage={onOpenPage}
                    links={
                      currentRow
                        ? { syllabus: currentRow.syllabus, topIdeas: currentRow.topIdeas }
                        : null
                    }
                    nav={{
                      prevLabel: prevRow?.chapter ?? null,
                      nextLabel: nextRow?.chapter ?? null,
                      onPrev: prevRow ? () => void openRow(prevRow) : undefined,
                      onNext: nextRow ? () => void openRow(nextRow) : undefined,
                    }}
                  />
                ) : (
                  <LegacySheet sheet={sheet} />
                )}
                {(prevRow || nextRow) &&
                  (topicSummaries.length > 0 || (sheet.core ?? []).length === 0) && (
                  <div className="flex items-center gap-2 pt-1">
                    {prevRow ? (
                      <button
                        type="button"
                        onClick={() => void openRow(prevRow)}
                        className="inline-flex min-h-11 flex-1 items-center gap-1.5 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
                      >
                        <ArrowLeft className="size-4 shrink-0" />
                        <span className="truncate">{prevRow.chapter}</span>
                      </button>
                    ) : (
                      <span className="flex-1" />
                    )}
                    {nextRow ? (
                      <button
                        type="button"
                        onClick={() => void openRow(nextRow)}
                        className="inline-flex min-h-11 flex-1 items-center justify-end gap-1.5 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
                      >
                        <span className="truncate">{nextRow.chapter}</span>
                        <ArrowRight className="size-4 shrink-0" />
                      </button>
                    ) : (
                      <span className="flex-1" />
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4" data-testid="concept-library">
            {/* Sticky like the reader toolbar, for the same reason: the
                library is a long scroll, and this row carries the one
                close control that must never scroll away. */}
            <div className="sticky top-0 z-20 -mx-4 -mt-4 flex flex-wrap items-center gap-2 bg-background/95 px-4 pt-4 pb-2 backdrop-blur-sm">
              <label className="relative min-w-0 flex-1 basis-0">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search chapters, formulas, patterns…"
                  aria-label="Search concept sheets"
                  className="h-11 w-full rounded-lg border border-input bg-raised pr-3 pl-9 text-ui text-foreground outline-none transition-colors duration-state placeholder:text-ink-3 focus:border-highlight focus:ring-2 focus:ring-highlight/20"
                />
              </label>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={`Sort concept sheets: ${highYieldFirst ? 'High yield first' : 'Chapter order'}`}
                      className="h-11 shrink-0 justify-between gap-1.5 rounded-full bg-raised px-2.5 text-ui font-normal max-sm:text-meta sm:px-3.5"
                    />
                  }
                >
                  <span className="whitespace-nowrap">
                    {highYieldFirst ? 'High yield first' : 'Chapter order'}
                  </span>
                  <ChevronDown className="text-ink-2" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {(
                    [
                      { label: 'Chapter order', active: !highYieldFirst, value: false },
                      { label: 'High yield first', active: highYieldFirst, value: true },
                    ] as const
                  ).map((opt) => (
                    <DropdownMenuItem
                      key={opt.label}
                      onClick={() => setHighYieldFirst(opt.value)}
                      aria-current={opt.active || undefined}
                    >
                      <span className={opt.active ? 'min-w-0 flex-1 font-semibold' : 'min-w-0 flex-1'}>
                        {opt.label}
                      </span>
                      {opt.active ? <Check className="text-highlight" aria-hidden /> : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                aria-label="Close concept sheet"
                data-testid="concept-sheet-close"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border-interactive text-foreground transition-colors duration-state hover:bg-raised"
              >
                <X className="size-4" />
              </button>
            </div>

            {bankFilter && (
              <div className="flex items-center gap-2">
                <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-highlight bg-highlight/10 px-3 text-ui text-highlight">
                  Notes for {bankFilter}
                  <button
                    type="button"
                    aria-label="Show all chapters"
                    onClick={() => setBankFilter(null)}
                    className="rounded-full p-0.5 hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </span>
              </div>
            )}

            {savedList.length > 0 && !bankFilter && !query.trim() && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-meta font-semibold tracking-wider text-ink-2 uppercase">
                  Saved sheets
                </span>
                {savedList.map((entry) => (
                  <span
                    key={entry.chapter}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-raised py-1 pr-1 pl-3 text-meta"
                  >
                    <button
                      type="button"
                      onClick={() => openEntry(entry)}
                      className="max-w-56 truncate"
                    >
                      {entry.sheet?.chapter ?? entry.chapter}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete saved sheet for ${entry.sheet?.chapter ?? entry.chapter}`}
                      onClick={() => removeSaved(entry)}
                      className="rounded-full p-1 text-ink-2 hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {indexError && <p className="text-ui text-error">{indexError}</p>}
            {!index && !indexError && <p className="text-ui text-ink-2">Loading chapters…</p>}

            {index && visibleRows.length === 0 && (
              <div className="rounded-xl border border-border bg-panel p-4">
                <p className="text-ui text-ink-2">
                  {query.trim()
                    ? `No concept note matches “${query.trim()}”. The library covers the Physics chapters in your notes.`
                    : 'No chapters to show.'}
                </p>
                {(query.trim() || bankFilter) && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('')
                      setBankFilter(null)
                    }}
                    className="mt-2 inline-flex min-h-11 items-center rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
                  >
                    Show all chapters
                  </button>
                )}
              </div>
            )}

            {subjectGroups.map(({ subject, rows, gap }) => (
              <section key={subject} aria-label={subject} className="space-y-1.5">
                <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
                  {subject} · {rows.length}
                </p>
                {gap ? (
                  <div className="rounded-xl border border-border bg-panel p-4">
                    <p className="text-ui text-ink-2">
                      {subject === 'Mathematics'
                        ? 'No Mathematics sheets yet — the maths inside your Physics notes is the toolkit Physics runs on, so those chapters are shelved under Physics above. Full Mathematics chapter sheets arrive with your new notes pack.'
                        : 'No Chemistry sheets yet — sheets are written only from your own notes, and your notes library has no Chemistry notes, so there is nothing honest to show here.'}
                    </p>
                  </div>
                ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel">
                  {rows.map((row) => {
                    const primary = row.syllabus[0]
                    return (
                      <li key={row.file}>
                        <button
                          type="button"
                          disabled={!row.covered}
                          onClick={() => void openRow(row)}
                          className="flex w-full items-start gap-3 p-3 text-left transition-colors duration-state hover:bg-raised disabled:opacity-60"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block text-ui font-medium text-foreground">
                              {row.chapter}
                            </span>
                            {row.topic && row.topic !== row.chapter && (
                              <span className="mt-0.5 block text-meta text-ink-2">
                                {row.topic}
                              </span>
                            )}
                            <span className="mt-1 block text-meta text-ink-3">
                              {row.covered
                                ? `${
                                    row.topicCount > 0 ? `${row.topicCount} topics · ` : ''
                                  }${row.counts.formulas} formulas · ${row.counts.patterns} patterns · ${row.counts.remember} traps`
                                : 'Concept note not authored yet'}
                              {row.thin ? ' · mostly worked examples' : ''}
                              {row.covered &&
                                (() => {
                                  const prog = conceptProgress(row.file)
                                  return prog.marked > 0
                                    ? ` · ${prog.remembered} of ${row.counts.core} concepts remembered`
                                    : ''
                                })()}
                            </span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-1">
                            {primary?.priorityTier === 'High' && (
                              <span className="rounded-full border border-highlight/50 px-2 py-0.5 text-[11px] font-semibold text-highlight">
                                High yield
                              </span>
                            )}
                            {primary?.weightageMarks != null && (
                              <span className="text-meta text-ink-3">
                                ≈{primary.weightageMarks} marks
                              </span>
                            )}
                            {savedByFile.has(row.file) && (
                              <BookmarkCheck className="size-4 text-highlight" aria-label="Saved" />
                            )}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                )}
              </section>
            ))}

            {index && (
              <p className="text-meta text-ink-3">
                Concept notes are read from your own notes library — currently Physics.
                Chemistry and Mathematics sheets arrive with your new notes pack.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
