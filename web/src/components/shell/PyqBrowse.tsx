import { useEffect, useMemo, useRef, useState } from 'react'
import { BookMarked, ChevronLeft, ChevronRight, X } from 'lucide-react'

import { NotebookBookmarkButton } from '@/components/notebook/NotebookBookmarkButton'
import { QuestionText } from '@/components/question/QuestionText'
import {
  fetchConceptSheetIndex,
  fetchDrillQuestion,
  fetchDrillQueue,
  type ConceptSheetIndexRow,
  type PyqChapterMeta,
  type PyqDrillQuestion,
  type PyqDrillRow,
  type PyqFilterSet,
  type PyqMeta,
  type PyqPaperMeta,
} from '@/lib/api'
import { questionNotebookItem } from '@/lib/notebookMeta'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { cn } from '@/lib/utils'

/**
 * Deep browse for PYQ Practice: organise the bank by year, paper, chapter
 * and topic, and slice it with combined tag filters. Every count shown is
 * served by the drill API itself (meta catalogues for papers/chapters,
 * facets for the live filtered set), and "Practice" opens the shared
 * solver with exactly the qids the API returned for the current filters.
 */

const nf = new Intl.NumberFormat('en-IN')
const EXAMS = [
  { id: 'all', label: 'All exams' },
  { id: 'jee-main', label: 'JEE Main' },
  { id: 'jee-advanced', label: 'JEE Advanced' },
] as const
const SUBJECTS = [
  { id: 'all', label: 'All subjects' },
  { id: 'physics', label: 'Physics' },
  { id: 'chemistry', label: 'Chemistry' },
  { id: 'mathematics', label: 'Maths' },
] as const
const DIFFICULTIES = ['easy', 'medium', 'hard'] as const
const TYPES = [
  { id: 'mcq', label: 'MCQ' },
  { id: 'multi-correct', label: 'Multi-correct' },
  { id: 'integer', label: 'Integer' },
  { id: 'numerical', label: 'Numerical' },
] as const
const PAGE_SIZE = 50

export function examLabel(exam?: string | null): string {
  if (exam === 'jee-main') return 'JEE Main'
  if (exam === 'jee-advanced') return 'JEE Advanced'
  return exam ?? ''
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function cap(s?: string | null): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''
}

/**
 * The app accent as a literal hex, for the kit Checkbox whose colour prop
 * cannot take a CSS variable. next-themes marks the theme as a class on
 * <html> (dark / light / scenery); some surfaces also carry data-theme,
 * so both are watched with a MutationObserver and the hex follows the
 * theme live. Hexes are index.css's --highlight values per theme.
 */
function currentAppThemeName(): string {
  if (typeof document === 'undefined') return 'dark'
  const el = document.documentElement
  const dataTheme = el.getAttribute('data-theme')
  if (dataTheme) return dataTheme
  if (el.classList.contains('scenery')) return 'scenery'
  if (el.classList.contains('light')) return 'light'
  return 'dark'
}

function useAppAccent(): { hex: string; glassTheme: 'light' | 'dark' } {
  const [appTheme, setAppTheme] = useState(currentAppThemeName)
  useEffect(() => {
    const sync = () => setAppTheme(currentAppThemeName())
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    })
    return () => observer.disconnect()
  }, [])
  if (appTheme === 'light') return { hex: '#9a7b1e', glassTheme: 'light' }
  if (appTheme === 'scenery') return { hex: '#a11c49', glassTheme: 'light' }
  return { hex: '#a5b4fc', glassTheme: 'dark' }
}

/** The identity line every question carries: where it is from, what it is. */
export function identityParts(q: {
  chapter?: string | null
  topic?: string | null
  difficulty?: string | null
  type?: string | null
  marks?: number | null
  negMarks?: number | null
}): string[] {
  const parts: string[] = []
  if (q.chapter) parts.push(q.chapter)
  if (q.topic && q.topic !== q.chapter) parts.push(q.topic)
  if (q.difficulty) parts.push(cap(q.difficulty))
  if (q.type) parts.push(q.type.toUpperCase())
  if (q.marks != null) parts.push(q.negMarks ? `+${q.marks}/−${Math.abs(q.negMarks)}` : `${q.marks} marks`)
  return parts
}

function Chip({
  active,
  onClick,
  children,
  label,
}: {
  active?: boolean
  onClick: () => void
  children: React.ReactNode
  label?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'h-8 max-w-full flex-none rounded-full border px-3 text-ui transition-colors duration-state',
        active
          ? 'border-highlight bg-highlight font-medium text-on-highlight'
          : 'border-border bg-panel text-ink-2 hover:border-border-strong hover:text-foreground',
      )}
    >
      <span className="block truncate">{children}</span>
    </button>
  )
}

function QuestionRow({
  row,
  position,
  showPaper,
  uniqueHead,
  onAttemptHere,
}: {
  row: PyqDrillRow
  position: number
  showPaper: boolean
  uniqueHead?: boolean
  onAttemptHere: () => void
}) {
  const [open, setOpen] = useState(false)
  const [full, setFull] = useState<PyqDrillQuestion | null>(null)
  const [loadError, setLoadError] = useState(false)
  useEffect(() => {
    if (!open || full) return
    const ctrl = new AbortController()
    setLoadError(false)
    fetchDrillQuestion(row.qid, ctrl.signal)
      .then(setFull)
      .catch(() => {
        if (!ctrl.signal.aborted) setLoadError(true)
      })
    return () => ctrl.abort()
  }, [open, full, row.qid])

  // Unique PYQs: the heading names the chapter · topic the question belongs
  // to; the paper it came from moves into the small line underneath.
  const head = uniqueHead
    ? [row.chapter, row.topic && row.topic !== row.chapter ? row.topic : null].filter(Boolean).join(' · ') || row.paperTitle || ''
    : showPaper
      ? row.paperTitle || row.chapter || ''
      : row.chapter || ''
  const sub = uniqueHead
    ? [row.paperTitle, ...identityParts(row).filter((p) => p !== row.chapter && p !== row.topic)].filter(Boolean).join(' · ')
    : identityParts(row).join(' · ')
  return (
    <div className="rounded-xl border border-border bg-panel" data-pyq-row={row.qid}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 p-3 text-left"
      >
        <span className="flex size-8 flex-none items-center justify-center rounded-lg border border-border bg-raised text-meta font-semibold text-ink-2 tabular-nums">
          {position}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-ui font-medium text-foreground">{head}</span>
          {sub && <span className="block truncate text-meta text-ink-3">{sub}</span>}
        </span>
        <ChevronRight className={cn('size-4 flex-none text-ink-3 transition-transform duration-state', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="border-t border-border p-3">
          {!full && !loadError && <p className="text-ui text-ink-3">Loading the full question…</p>}
          {loadError && <p className="text-ui text-error">Could not load this question.</p>}
          {full && (
            <>
              <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
                {[examLabel(full.exam), full.year, fmtDate(full.date), full.paperTitle]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p className="mt-1 text-meta text-ink-3">{identityParts(full).join(' · ')}</p>
              <div className="mt-3 rounded-lg border border-border bg-raised p-3 text-ui text-ink-2">
                <QuestionText text={full.stemHtml || full.stemText} />
              </div>
              {full.options.length > 0 && (
                <ul className="mt-2 space-y-1.5 text-ui text-ink-2">
                  {full.options.map((o) => (
                    <li key={o.id} className="flex gap-2 rounded-lg border border-border bg-raised px-3 py-2">
                      <span className="font-medium text-ink-3">({o.id})</span>
                      <QuestionText text={o.textPlain || o.text} className="flex-1" />
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={onAttemptHere}
                  className="h-9 rounded-lg bg-highlight px-4 text-ui font-medium text-on-highlight transition-colors duration-state hover:bg-highlight-hover"
                >
                  Attempt question
                </button>
                <NotebookBookmarkButton
                  label="Bookmark"
                  className="h-9 border border-border px-3"
                  item={questionNotebookItem(full)}
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

type View =
  | { kind: 'home' }
  | { kind: 'year'; year: number }
  | { kind: 'paper'; paper: PyqPaperMeta }
  | { kind: 'set'; title: string; filters: PyqFilterSet; chapter?: PyqChapterMeta }

export default function PyqBrowse({
  meta,
  yearsFallback,
  onAttempt,
  onOpenChapterNote,
}: {
  meta: PyqMeta | null
  yearsFallback: { year: number; count: number }[]
  onAttempt: (qids: string[], startIndex: number, title?: string, opts?: { uniqueSet?: boolean; autoStartTimer?: boolean }) => void
  /** Open the concept notes mapped to a bank chapter, when any exist. */
  onOpenChapterNote?: (chapter: PyqChapterMeta) => void
}) {
  // Which bank chapters have concept notes: the sheet library index,
  // fetched lazily and only when the affordance is wired.
  const [sheetIndex, setSheetIndex] = useState<ConceptSheetIndexRow[] | null>(null)
  useEffect(() => {
    if (!onOpenChapterNote || sheetIndex) return
    const ctrl = new AbortController()
    void fetchConceptSheetIndex(ctrl.signal)
      .then(setSheetIndex)
      .catch(() => undefined)
    return () => ctrl.abort()
  }, [onOpenChapterNote, sheetIndex])
  const chapterHasNote = (chapter: PyqChapterMeta) =>
    (sheetIndex ?? []).some(
      (r) =>
        r.bankChapter?.toLowerCase() === chapter.name.toLowerCase() &&
        r.bankSubject?.toLowerCase() === chapter.subject.toLowerCase(),
    )
  const { hex: accentHex, glassTheme } = useAppAccent()
  const [exam, setExam] = useState<string>('all')
  const [subject, setSubject] = useState<string>('all')
  const [difficulties, setDifficulties] = useState<string[]>([])
  const [types, setTypes] = useState<string[]>([])
  const [uniqueOnly, setUniqueOnly] = useState(false)
  const [chapterId, setChapterId] = useState('')
  const [topic, setTopic] = useState('')
  const [year, setYear] = useState<number | null>(null)
  const [view, setView] = useState<View>({ kind: 'home' })
  const [facets, setFacets] = useState<{ available: number; facets?: Record<string, Record<string, number>> } | null>(null)
  const [queue, setQueue] = useState<{ qids: string[]; questions: PyqDrillRow[]; available: number } | null>(null)
  const [queueLoading, setQueueLoading] = useState(false)
  const [shown, setShown] = useState(PAGE_SIZE)
  const [practising, setPractising] = useState(false)
  const practiceSeq = useRef(0)

  const baseFilters = useMemo<PyqFilterSet>(() => {
    const f: PyqFilterSet = {}
    if (exam !== 'all') f.exam = [exam]
    if (subject !== 'all') f.subject = [subject]
    if (difficulties.length) f.difficulty = difficulties
    if (types.length) f.type = types
    if (uniqueOnly) f.uniqueOnly = true
    if (chapterId) f.chapterId = chapterId
    if (topic) f.topic = topic
    if (year) f.years = [year]
    return f
  }, [exam, subject, difficulties, types, uniqueOnly, chapterId, topic, year])

  const effectiveFilters = useMemo<PyqFilterSet>(() => {
    if (view.kind === 'year') return { ...baseFilters, years: [view.year] }
    if (view.kind === 'paper') return { ...baseFilters, paperKey: view.paper.paperKey }
    if (view.kind === 'set') return { ...baseFilters, ...view.filters }
    return baseFilters
  }, [view, baseFilters])

  const filtersKey = JSON.stringify(effectiveFilters)

  // Live exact counts for the current filter combination.
  useEffect(() => {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => {
      fetchDrillQueue(effectiveFilters, { facets: true, limit: 1 }, ctrl.signal)
        .then((q) => setFacets({ available: q.available, facets: q.facets }))
        .catch(() => {
          if (!ctrl.signal.aborted) setFacets(null)
        })
    }, 150)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey])

  // Full queue for the list views (paper / set).
  useEffect(() => {
    if (view.kind !== 'paper' && view.kind !== 'set') {
      setQueue(null)
      return
    }
    const ctrl = new AbortController()
    setQueueLoading(true)
    setShown(PAGE_SIZE)
    fetchDrillQueue(effectiveFilters, undefined, ctrl.signal)
      .then((q) => setQueue({ qids: q.qids, questions: q.questions, available: q.available }))
      .catch(() => {
        if (!ctrl.signal.aborted) setQueue({ qids: [], questions: [], available: 0 })
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setQueueLoading(false)
      })
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey, view.kind])

  const matchCount = facets?.available ?? null

  const summaryTitle = (extra?: string) => {
    const parts: string[] = []
    if (subject !== 'all') parts.push(cap(subject))
    const chapterName = (meta?.chapterDetails ?? []).find((c) => c.id === chapterId)?.name
    if (chapterName) parts.push(chapterName)
    if (topic) parts.push(topic)
    if (year) parts.push(String(year))
    if (exam !== 'all') parts.push(examLabel(exam))
    if (view.kind === 'year') parts.push(String(view.year))
    if (difficulties.length) parts.push(difficulties.map(cap).join('/'))
    if (types.length) parts.push(types.map((t) => t.toUpperCase()).join('/'))
    if (extra) parts.push(extra)
    return parts.length ? parts.join(' · ') : 'PYQ practice'
  }

  const practice = async (filters: PyqFilterSet, title: string) => {
    const seq = ++practiceSeq.current
    setPractising(true)
    try {
      const q = await fetchDrillQueue(filters)
      if (seq !== practiceSeq.current) return
      if (q.qids.length) onAttempt(q.qids, 0, title, filters.uniqueOnly ? { uniqueSet: true } : undefined)
    } catch {
      // The button simply re-enables; the match count above stays as-is.
    } finally {
      if (seq === practiceSeq.current) setPractising(false)
    }
  }

  const toggle = (list: string[], value: string, set: (v: string[]) => void) =>
    set(list.includes(value) ? list.filter((x) => x !== value) : [...list, value])

  const yearRows = useMemo(() => {
    const fromFacets = facets?.facets?.year
    if (fromFacets && Object.keys(fromFacets).length) {
      return Object.entries(fromFacets)
        .map(([y, n]) => ({ year: Number(y), count: n }))
        .filter((r) => r.year > 0 && r.count > 0)
        .sort((a, b) => b.year - a.year)
    }
    const fromMeta = meta?.breakdowns?.year
    if (fromMeta && Object.keys(fromMeta).length) {
      return Object.entries(fromMeta)
        .map(([y, n]) => ({ year: Number(y), count: n }))
        .filter((r) => r.year > 0 && r.count > 0)
        .sort((a, b) => b.year - a.year)
    }
    return yearsFallback
  }, [facets, meta, yearsFallback])

  const papersOfYear = (year: number) =>
    (meta?.papers ?? []).filter(
      (p) => p.year === year && (exam === 'all' || p.exam === exam),
    )

  const chapterGroups = useMemo(() => {
    const groups = new Map<string, PyqChapterMeta[]>()
    for (const c of meta?.chapterDetails ?? []) {
      if (subject !== 'all' && c.subject !== subject) continue
      const list = groups.get(c.subject) ?? []
      list.push(c)
      groups.set(c.subject, list)
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [meta, subject])

  // Unique PYQs are chapter-wise only (Suyash, 2026-12-12): no
  // full-paper / full-length unique test. Turning Unique on while a
  // year, paper or non-chapter set is open returns to the chapter list.
  useEffect(() => {
    if (!uniqueOnly) return
    setYear(null)
    if (view.kind === 'year' || view.kind === 'paper') setView({ kind: 'home' })
    if (view.kind === 'set' && !view.chapter) setView({ kind: 'home' })
  }, [uniqueOnly, view])

  const back = () =>
    setView(view.kind === 'paper' ? { kind: 'year', year: view.paper.year } : { kind: 'home' })

  const matchLine = (label?: string, actionLabel = 'Practice these') => (
    <div className="flex flex-wrap items-center gap-2">
      <p className="flex-1 text-ui text-ink-2 max-sm:basis-full" aria-live="polite">
        {matchCount === null
          ? 'Counting questions…'
          : `${nf.format(matchCount)} question${matchCount === 1 ? '' : 's'} match${label ? ` · ${label}` : ''}`}
      </p>
      <button
        type="button"
        disabled={!matchCount || practising}
        onClick={() => void practice(effectiveFilters, view.kind === 'paper' ? view.paper.paperTitle : view.kind === 'set' ? view.title : summaryTitle())}
        className="h-9 rounded-lg bg-highlight px-4 text-ui font-medium text-on-highlight transition-colors duration-state hover:bg-highlight-hover disabled:opacity-50"
      >
        {practising ? 'Preparing…' : actionLabel}
      </button>
      {view.kind === 'home' && matchCount !== null && matchCount > 0 && (
        <button
          type="button"
          onClick={() => setView({ kind: 'set', title: summaryTitle(), filters: {} })}
          className="h-9 rounded-lg border border-border-interactive px-4 text-ui text-foreground transition-colors duration-state hover:bg-raised"
        >
          View questions
        </button>
      )}
    </div>
  )

  const topicChips = view.kind === 'set' && !view.filters.topic && facets?.facets?.topic
    ? Object.entries(facets.facets.topic).sort((a, b) => b[1] - a[1]).slice(0, 12)
    : []

  return (
    <div className="space-y-4" data-testid="pyq-browse">
      {/* Filter bar, in study order: subject > chapter > topic >
          difficulty > Unique > exam / year / type. Every control is
          labelled and at least 44px tall on touch. */}
      <div className="space-y-2" data-pyq-filters>
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Subject">
          {SUBJECTS.map((s) => (
            <Chip key={s.id} active={subject === s.id} onClick={() => { setSubject(s.id); setChapterId(''); setTopic('') }} label={s.label}>
              {s.label}
            </Chip>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">Chapter</span>
            <select
              aria-label="Chapter"
              value={chapterId}
              onChange={(e) => {
                const id = e.target.value
                setChapterId(id)
                setTopic('')
                const chapter = (meta?.chapterDetails ?? []).find((c) => c.id === id)
                if (chapter) setSubject(chapter.subject)
              }}
              className="h-11 w-full rounded-lg border border-border bg-panel px-3 text-ui text-foreground"
            >
              <option value="">All chapters</option>
              {(meta?.chapterDetails ?? [])
                .filter((c) => subject === 'all' || c.subject === subject)
                .map((c) => (
                  <option key={`${c.subject}-${c.id}`} value={c.id}>
                    {c.name} · {nf.format(c.count)}
                  </option>
                ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">Topic</span>
            <select
              aria-label="Topic"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              className="h-11 w-full rounded-lg border border-border bg-panel px-3 text-ui text-foreground"
            >
              <option value="">All topics</option>
              {topic && <option value={topic}>{topic}</option>}
              {Object.entries(facets?.facets?.topic ?? {})
                .filter(([name]) => name !== topic)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 40)
                .map(([name, count]) => (
                  <option key={name} value={name}>
                    {name} · {nf.format(count)}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1" role="group" aria-label="Difficulty and unique">
          {DIFFICULTIES.map((d) => (
            <span key={d} className="flex min-h-11 items-center">
              <Checkbox
                label={cap(d)}
                checked={difficulties.includes(d)}
                onChange={() => toggle(difficulties, d, setDifficulties)}
                color={accentHex}
                theme={glassTheme}
              />
            </span>
          ))}
          <span className="mx-1 hidden self-stretch border-l border-border sm:block" aria-hidden />
          <span className="flex min-h-11 items-center">
            <Checkbox
              label="Unique PYQs"
              checked={uniqueOnly}
              onChange={() => setUniqueOnly(!uniqueOnly)}
              color={accentHex}
              theme={glassTheme}
            />
          </span>
        </div>
        <div className="flex gap-1 rounded-lg border border-border bg-panel p-1" role="group" aria-label="Exam">
          {EXAMS.map((e) => (
            <button
              key={e.id}
              type="button"
              aria-pressed={exam === e.id}
              onClick={() => setExam(e.id)}
              className={cn(
                'h-8 flex-1 rounded-md px-2 text-ui transition-colors duration-state',
                exam === e.id ? 'bg-highlight font-medium text-on-highlight' : 'text-ink-2 hover:text-foreground',
              )}
            >
              {e.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1" role="group" aria-label="Year and type">
          <label className="flex min-h-11 items-center gap-2">
            <span className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">Year</span>
            <select
              aria-label="Year"
              value={year ?? ''}
              disabled={uniqueOnly}
              onChange={(e) => setYear(e.target.value ? Number(e.target.value) : null)}
              className="h-11 rounded-lg border border-border bg-panel px-2 text-ui text-foreground disabled:opacity-50"
            >
              <option value="">All years</option>
              {yearRows.map((y) => (
                <option key={y.year} value={y.year}>{y.year}</option>
              ))}
            </select>
          </label>
          {TYPES.map((t) => (
            <span key={t.id} className="flex min-h-11 items-center">
              <Checkbox
                label={t.label}
                checked={types.includes(t.id)}
                onChange={() => toggle(types, t.id, setTypes)}
                color={accentHex}
                theme={glassTheme}
              />
            </span>
          ))}
          {(difficulties.length > 0 || types.length > 0 || exam !== 'all' || subject !== 'all' || uniqueOnly || chapterId || topic || year) && (
            <button
              type="button"
              onClick={() => {
                setDifficulties([])
                setTypes([])
                setExam('all')
                setSubject('all')
                setUniqueOnly(false)
                setChapterId('')
                setTopic('')
                setYear(null)
              }}
              className="inline-flex h-8 items-center gap-1 self-center rounded-full px-2 text-ui text-ink-3 transition-colors duration-state hover:text-foreground"
            >
              <X className="size-3.5" /> Clear filters
            </button>
          )}
        </div>
      </div>

      {view.kind !== 'home' && (
        <button
          type="button"
          onClick={back}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
        >
          <ChevronLeft className="size-4" /> Back
        </button>
      )}

      {view.kind === 'home' && (
        <>
          {uniqueOnly && !chapterId && view.kind === 'home' ? (
            <p className="rounded-xl border border-border bg-panel p-3 text-ui text-ink-2" data-unique-chapter-only>
              Unique PYQs are chapter-wise only — every idea once, no
              repeats. Pick a chapter above or below, or open its
              Concept Sheet and tap Unique PYQs there.
            </p>
          ) : (
            matchLine()
          )}
          {!uniqueOnly && (
          <section aria-label="Browse by year" className="space-y-2">
            <h3 className="text-ui font-semibold">By year</h3>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel">
              {yearRows.map((y) => (
                <li key={y.year}>
                  <button
                    type="button"
                    onClick={() => setView({ kind: 'year', year: y.year })}
                    className="flex w-full items-center gap-3 p-3 text-left transition-colors duration-state hover:bg-raised"
                  >
                    <span className="flex-1 text-body font-semibold">{y.year}</span>
                    <span className="text-meta text-ink-3">
                      {papersOfYear(y.year).length > 0 && `${papersOfYear(y.year).length} ${papersOfYear(y.year).length === 1 ? 'paper' : 'papers'} · `}
                      {nf.format(y.count)} questions
                    </span>
                    <ChevronRight className="size-4 text-ink-3" />
                  </button>
                </li>
              ))}
              {yearRows.length === 0 && <li className="p-3 text-ui text-ink-3">Loading years…</li>}
            </ul>
          </section>
          )}

          <section aria-label="Browse by chapter" className="space-y-3">
            <h3 className="text-ui font-semibold">By chapter</h3>
            {chapterGroups.map(([subj, chapters]) => (
              <div key={subj} className="space-y-1.5">
                <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">{cap(subj)}</p>
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel">
                  {chapters.map((c) => (
                    <li key={`${c.subject}-${c.id}`}>
                      <button
                        type="button"
                        onClick={() => setView({ kind: 'set', title: c.name, filters: { chapterId: c.id, subject: [c.subject] }, chapter: c })}
                        className="flex w-full items-center gap-3 p-3 text-left transition-colors duration-state hover:bg-raised"
                      >
                        <span className="flex-1 text-ui">{c.name}</span>
                        <span className="text-meta text-ink-3">{nf.format(c.count)} questions</span>
                        <ChevronRight className="size-4 text-ink-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {chapterGroups.length === 0 && <p className="text-ui text-ink-3">Loading chapters…</p>}
          </section>
        </>
      )}

      {view.kind === 'year' && (
        <>
          <h3 className="text-body font-semibold">{view.year} papers</h3>
          {matchLine(String(view.year))}
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel">
            {papersOfYear(view.year).map((p) => (
              <li key={p.paperKey}>
                <button
                  type="button"
                  onClick={() => setView({ kind: 'paper', paper: p })}
                  className="flex w-full items-center gap-3 p-3 text-left transition-colors duration-state hover:bg-raised"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-medium">{p.paperTitle}</span>
                    <span className="block text-meta text-ink-3">
                      {[examLabel(p.exam), fmtDate(p.date), `${nf.format(p.count)} questions`].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <ChevronRight className="size-4 flex-none text-ink-3" />
                </button>
              </li>
            ))}
            {papersOfYear(view.year).length === 0 && (
              <li className="p-3 text-ui text-ink-3">No papers for this year in the bank yet.</li>
            )}
          </ul>
        </>
      )}

      {(view.kind === 'paper' || view.kind === 'set') && (
        <>
          {view.kind === 'paper' ? (
            <>
              <h3 className="text-body font-semibold">{view.paper.paperTitle}</h3>
              <p className="text-meta text-ink-3">
                {[examLabel(view.paper.exam), fmtDate(view.paper.date), 'Full paper, in order'].filter(Boolean).join(' · ')}
              </p>
            </>
          ) : (
            <h3 className="text-body font-semibold">{view.title}</h3>
          )}
          {matchLine(
            view.kind === 'paper' && queue && queue.available !== view.paper.count
              ? `of ${nf.format(view.paper.count)} in this paper`
              : undefined,
            view.kind === 'set' && view.chapter ? 'Start drill' : undefined,
          )}
          {view.kind === 'set' && view.chapter && onOpenChapterNote && chapterHasNote(view.chapter) && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onOpenChapterNote(view.chapter!)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-interactive px-4 text-ui text-foreground transition-colors duration-state hover:bg-raised"
              >
                <BookMarked className="size-4 text-highlight" />
                Read the concept note
              </button>
            </div>
          )}
          {view.kind === 'set' && view.filters.topic && (
            <button
              type="button"
              onClick={() => setView((v) => (v.kind === 'set' ? { ...v, filters: { ...v.filters, topic: undefined } } : v))}
              className="inline-flex h-8 max-w-full items-center gap-1 rounded-full border border-highlight bg-highlight/10 px-3 text-ui text-highlight"
            >
              <span className="truncate">Topic: {view.filters.topic}</span> <X className="size-3.5 flex-none" /> clear
            </button>
          )}
          {topicChips.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">Narrow by topic</p>
              <div className="flex flex-wrap gap-2">
                {topicChips.map(([topic, count]) => (
                  <Chip
                    key={topic}
                    label={topic}
                    onClick={() => setView((v) => (v.kind === 'set' ? { ...v, filters: { ...v.filters, topic } } : v))}
                  >
                    {topic} · {nf.format(count)}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          <div className="space-y-2">
            {queueLoading && <p className="text-ui text-ink-3">Loading questions…</p>}
            {!queueLoading && queue && queue.questions.length === 0 && (
              <p className="text-ui text-ink-3">No questions match these filters.</p>
            )}
            {!queueLoading && queue && queue.questions.length > 0 && (
              <p className="text-meta text-ink-3" aria-live="polite" data-pyq-showing>
                Showing {nf.format(Math.min(shown, queue.questions.length))} of{' '}
                {nf.format(queue.questions.length)} questions
              </p>
            )}
            {(queue?.questions ?? []).slice(0, shown).map((row, i) => (
              <QuestionRow
                key={row.qid}
                row={row}
                position={i + 1}
                showPaper={view.kind === 'set'}
                uniqueHead={uniqueOnly}
                onAttemptHere={() => queue && onAttempt(queue.qids, i, view.kind === 'paper' ? view.paper.paperTitle : view.title, uniqueOnly ? { uniqueSet: true } : undefined)}
              />
            ))}
            {queue && queue.questions.length > shown && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShown((s) => s + PAGE_SIZE)}
                  className="h-10 flex-1 rounded-lg border border-border-interactive text-ui text-foreground transition-colors duration-state hover:bg-raised"
                >
                  Show more ({nf.format(queue.questions.length - shown)} remaining)
                </button>
                <button
                  type="button"
                  onClick={() => setShown(queue.questions.length)}
                  className="h-10 flex-1 rounded-lg border border-border-interactive text-ui text-foreground transition-colors duration-state hover:bg-raised"
                >
                  Show all {nf.format(queue.questions.length)}
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
