import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Brain, Search, X } from 'lucide-react'
import {
  pullConceptMemory,
  setConceptMark,
  useConceptMarks,
  type ConceptMemoryMark,
  type ConceptMemoryStatus,
} from '@/lib/conceptMemoryStore'
import {
  ConceptMemoryToggle,
  plainConceptText,
} from './ConceptMemoryToggle'

/**
 * Concepts (Suyash, 2026-12-11) — the saved section for concept
 * memory marks. Every concept the student marked Remembered or
 * Not yet in any Concept Sheet collects here, mapped across all
 * subjects and chapters. A tap on a concept jumps back to that exact
 * concept in its sheet. A proper page in the main area (like Concept
 * Sheets and Notebook), solid content — glass stays on navigation.
 */

type Filter = 'all' | 'not-yet' | 'remembered'

const SUBJECT_ORDER = ['Physics', 'Chemistry', 'Mathematics']

export interface ConceptsPageProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Jump to this concept in its sheet. */
  onOpenConcept: (mark: ConceptMemoryMark) => void
  /** No marks yet: send the student to the sheets to make some. */
  onOpenConceptSheets: () => void
}

export function ConceptsPage({
  open,
  onOpenChange,
  onOpenConcept,
  onOpenConceptSheets,
}: ConceptsPageProps) {
  const marks = useConceptMarks()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')

  // Marks made on another device appear here too (account mirror).
  useEffect(() => {
    if (open) void pullConceptMemory()
  }, [open ])

  const remembered = marks.filter((m) => m.status === 'remembered').length
  const notYet = marks.length - remembered

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return marks.filter((m) => {
      if (filter !== 'all' && m.status !== filter) return false
      if (!q) return true
      return `${m.subject} ${m.chapter} ${m.topic ?? ''} ${m.text}`
        .toLowerCase()
        .includes(q)
    })
  }, [marks, filter, query])

  // Subject → chapter (+ topic) → concepts in sheet order.
  const groups = useMemo(() => {
    const bySubject = new Map<string, Map<string, ConceptMemoryMark[]>>()
    for (const m of visible) {
      const chapters = bySubject.get(m.subject) ?? new Map()
      const key = m.topic ? `${m.chapter} · ${m.topic}` : m.chapter
      chapters.set(key, [...(chapters.get(key) ?? []), m])
      bySubject.set(m.subject, chapters)
    }
    const orderOf = (s: string) => {
      const at = SUBJECT_ORDER.indexOf(s)
      return at < 0 ? SUBJECT_ORDER.length : at
    }
    return [...bySubject.entries()]
      .sort((a, b) => orderOf(a[0]) - orderOf(b[0]))
      .map(([subject, chapters]) => ({
        subject,
        chapters: [...chapters.entries()].map(([name, rows]) => ({
          name,
          rows: [...rows].sort((a, b) => a.index - b.index),
          remembered: rows.filter((r) => r.status === 'remembered').length,
        })),
      }))
  }, [visible])

  if (!open) return null

  const changeMark = (mark: ConceptMemoryMark, status: ConceptMemoryStatus | null) =>
    setConceptMark({ ...mark, status })

  const filters: { key: Filter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: marks.length },
    { key: 'not-yet', label: 'Not yet', count: notYet },
    { key: 'remembered', label: 'Remembered', count: remembered },
  ]

  return (
    <div className="mx-auto w-full max-w-[880px] px-4 pt-6 pb-16 animate-in fade-in slide-in-from-bottom-2 duration-[120ms] motion-reduce:animate-none sm:px-6">
      <header>
        <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
          Library
        </p>
        <h2 className="mt-1 flex flex-wrap items-center gap-2 font-serif text-display font-semibold tracking-[-0.02em]">
          <Brain className="size-5 text-highlight" aria-hidden />
          Concepts
          <span className="rounded-full bg-highlight px-2 py-0.5 font-sans text-[10px] font-bold tracking-[0.08em] text-on-highlight uppercase">
            New
          </span>
        </h2>
        <p className="mt-1 max-w-[62ch] text-ui text-ink-2">
          Every concept you marked in a Concept Sheet, in one place. Tap one
          to jump back to it in its sheet.
        </p>
      </header>

      {marks.length > 0 && (
        <section
          aria-label="Your concept progress"
          className="mt-6 rounded-2xl border border-border bg-panel p-4 sm:p-5"
        >
          <p className="text-ui text-foreground">
            <strong className="font-semibold">{remembered} remembered</strong>
            {' · '}
            {notYet} not yet
            <span className="text-ink-2"> · {marks.length} marked in all</span>
          </p>
          <div
            className="mt-3 h-2 overflow-hidden rounded-full bg-raised"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={marks.length}
            aria-valuenow={remembered}
            aria-label={`${remembered} of ${marks.length} marked concepts remembered`}
          >
            <div
              className="h-full rounded-full bg-highlight transition-[width] duration-[240ms] motion-reduce:transition-none"
              style={{
                width: `${marks.length ? (remembered / marks.length) * 100 : 0}%`,
              }}
            />
          </div>
          <p className="mt-2 text-meta text-ink-2">
            Start with “Not yet” — those are the concepts worth one more read.
          </p>
        </section>
      )}

      {marks.length > 0 && (
      <div className="sticky top-0 z-20 -mx-4 mt-6 bg-background/95 px-4 pt-3 pb-2 backdrop-blur-sm sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Show concepts"
            className="flex min-w-0 flex-1 gap-2 overflow-x-auto"
          >
            {filters.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-3.5 text-ui font-medium whitespace-nowrap transition-colors duration-state focus-visible:ring-2 focus-visible:ring-highlight focus-visible:outline-none ${
                  filter === f.key
                    ? 'bg-highlight text-on-highlight'
                    : 'border border-border-interactive text-foreground hover:bg-raised'
                }`}
              >
                {f.label} · {f.count}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close Concepts"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border-interactive text-foreground transition-colors duration-state hover:bg-raised"
          >
            <X className="size-4" />
          </button>
        </div>
        <label className="relative mt-2 block">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your concepts…"
            aria-label="Search your marked concepts"
            className="h-11 w-full rounded-lg border border-input bg-raised pr-3 pl-9 text-ui text-foreground outline-none transition-colors duration-state placeholder:text-ink-3 focus:border-highlight focus:ring-2 focus:ring-highlight/20"
          />
        </label>
      </div>
      )}

      {marks.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-border bg-panel p-5">
          <div className="flex items-start justify-between gap-3">
            <p className="font-serif text-lg font-semibold text-foreground">
              Nothing marked yet
            </p>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close Concepts"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border-interactive text-foreground transition-colors duration-state hover:bg-raised"
            >
              <X className="size-4" />
            </button>
          </div>
          <p className="mt-1 max-w-[62ch] text-ui text-ink-2">
            Open a Concept Sheet and mark each concept “Remembered” or “Not
            yet” as you read. Your marks collect here, chapter by chapter,
            so you always know what still needs work.
          </p>
          <button
            type="button"
            onClick={onOpenConceptSheets}
            className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-highlight px-4 whitespace-nowrap text-ui font-medium text-on-highlight transition-colors duration-state hover:bg-highlight-hover"
          >
            Open Concept Sheets
            <ArrowRight className="size-4" aria-hidden />
          </button>
        </div>
      ) : visible.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-border bg-panel p-5">
          <p className="text-ui text-ink-2">
            {query.trim()
              ? `No marked concept matches “${query.trim()}”.`
              : filter === 'not-yet'
                ? 'Nothing left in “Not yet” — every marked concept is remembered.'
                : 'Nothing marked “Remembered” yet.'}
          </p>
          {(query.trim() || filter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setFilter('all')
              }}
              className="mt-3 inline-flex min-h-11 items-center rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
            >
              Show all concepts
            </button>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-7">
          {groups.map(({ subject, chapters }) => (
            <section key={subject} aria-label={subject}>
              <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
                {subject}
              </p>
              <div className="mt-2 space-y-4">
                {chapters.map(({ name, rows, remembered: chapterRemembered }) => (
                  <div
                    key={name}
                    className="overflow-hidden rounded-2xl border border-border bg-panel"
                  >
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border px-4 py-3">
                      <h3 className="text-ui font-semibold text-foreground">
                        {name}
                      </h3>
                      <span className="text-meta text-ink-2">
                        {chapterRemembered} of {rows.length} marked remembered
                      </span>
                    </div>
                    <ul className="divide-y divide-border">
                      {rows.map((mark) => (
                        <li key={mark.id} className="px-4 py-3.5">
                          <button
                            type="button"
                            onClick={() => onOpenConcept(mark)}
                            className="group flex w-full items-start gap-3 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-highlight focus-visible:outline-none"
                            aria-label={`Open in sheet: ${plainConceptText(mark.text).slice(0, 80)}`}
                          >
                            <span className="min-w-0 flex-1 font-serif text-[16px] leading-relaxed text-foreground/95">
                              {plainConceptText(mark.text)}
                            </span>
                            <ArrowRight
                              className="mt-1 size-4 shrink-0 text-ink-3 transition-transform duration-state group-hover:translate-x-0.5 motion-reduce:transition-none"
                              aria-hidden
                            />
                          </button>
                          <div className="mt-3">
                            <ConceptMemoryToggle
                              status={mark.status}
                              label={`${mark.chapter} concept ${mark.index + 1}`}
                              onChange={(status) => changeMark(mark, status)}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
