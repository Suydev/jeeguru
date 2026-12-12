import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ArrowLeft,
  BookOpenCheck,
  Bookmark,
  Brain,
  ChevronLeft,
  ChevronRight,
  Flag,
  Layers,
  X,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

import { Skeleton } from '@/components/ui/skeleton'
import { NoteCard } from '@/components/shell/ConceptSheetDialog'
import {
  fetchConceptSheet,
  fetchConceptSheetIndex,
  type ConceptSheet,
} from '@/lib/api'
import {
  buildSheetTopicLinks,
  deriveMissedConcepts,
  MISSED_CONCEPT_SUBJECTS,
  type MissedChapter,
  type MissedConcept,
  type MissedConceptsResult,
} from '@/lib/missedConcepts'
import {
  countMissedCardStates,
  setMissedCardState,
  useMissedCardStates,
  type MissedCardState,
} from '@/lib/missedCardStates'
import { listAttempts } from '@/lib/pyqAttemptStore'
import { cn } from '@/lib/utils'

/* Motion language — the app's two easing tokens, as in NotebookPanel.
 * Entrances settle gently (expo-out); exits are quicker (sheet curve).
 * Reduced motion: every swap is instant. */
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1]
const EASE_SHEET: [number, number, number, number] = [0.32, 0.72, 0, 1]
const ENTER = { duration: 0.208, ease: EASE_OUT_EXPO }
const SWAP_IN = { duration: 0.192, ease: EASE_OUT_EXPO }
const SWAP_OUT = { duration: 0.104, ease: EASE_SHEET }

/** The grid's skeleton is an honest loading state (the Quizrr standard
 *  adopted in the notebook-mistakes study): it shows until the index
 *  has actually arrived, gated by a short floor so it never flashes —
 *  the same ready-gated pattern the Notebook opening uses. */
const GRID_SKELETON_FLOOR_MS = 600

const STATE_META: {
  state: MissedCardState
  label: string
  icon: typeof Bookmark
}[] = [
  { state: 'bookmarked', label: 'Bookmarked', icon: Bookmark },
  { state: 'memorised', label: 'Memorised', icon: Brain },
  { state: 'need-revision', label: 'Need Revision', icon: Flag },
]

export interface MissedConceptsPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Open a card's cited notes page in the page viewer. */
  onOpenPage?: (file: string, page: number, excerpt?: string) => void
  /** Practise a card's linked PYQs (the drill hand-off). */
  onAttemptPyq?: (qids: string[], startIndex: number, title?: string) => void
  /** Empty-state door into PYQ Practice. */
  onOpenPractice?: () => void
}

type View =
  | { kind: 'grid' }
  | { kind: 'chapter'; chapterKey: string }
  | { kind: 'reader'; chapterKey: string; index: number }

/** Lazily fetched sheet payloads for the stack miniatures — one fetch
 *  per concept, shared by every surface in this panel. */
const miniatureCache = new Map<string, Promise<ConceptSheet>>()
function miniatureSheet(concept: MissedConcept): Promise<ConceptSheet> {
  let pending = miniatureCache.get(concept.key)
  if (!pending) {
    pending = fetchConceptSheet(concept.file, concept.sheetTopic)
    miniatureCache.set(concept.key, pending)
    pending.catch(() => miniatureCache.delete(concept.key))
  }
  return pending
}

function glassAppear(reduceMotion: boolean) {
  if (reduceMotion) {
    return { initial: false as const, animate: { opacity: 1, y: 0 } }
  }
  return {
    initial: { opacity: 0, y: -10, filter: 'blur(7px)' },
    animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
    transition: ENTER,
  }
}

/** The three study-state toggles for one card (grid index + reader). */
function StateButtons({
  conceptKey,
  states,
}: {
  conceptKey: string
  states: Record<string, MissedCardState>
}) {
  const current = states[conceptKey]
  return (
    <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Card study state">
      {STATE_META.map(({ state, label, icon: Icon }) => {
        const active = current === state
        return (
          <button
            key={state}
            type="button"
            aria-label={`${label}${active ? ' (set)' : ''}`}
            aria-pressed={active}
            title={label}
            data-testid={`state-${state}`}
            onClick={(e) => {
              e.stopPropagation()
              setMissedCardState(conceptKey, state)
            }}
            className={cn(
              'grid shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-colors duration-state focus-visible:ring-2 focus-visible:ring-highlight',
              'size-11',
              active
                ? 'bg-highlight text-on-highlight'
                : 'text-ink-2 hover:bg-raised hover:text-foreground',
            )}
          >
            <Icon className="size-5" />
          </button>
        )
      })}
    </div>
  )
}

/** A chapter stack: a fanned pile whose top card is a miniature of the
 *  chapter's first missed concept card (Quizrr's grid, STUDY.md §4). */
function ChapterStack({
  chapter,
  onOpen,
}: {
  chapter: MissedChapter
  onOpen: () => void
}) {
  const first = chapter.concepts[0]!
  const [sheet, setSheet] = useState<ConceptSheet | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    miniatureSheet(first)
      .then((s) => {
        if (alive) setSheet(s)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [first])

  const coreLines = (sheet?.core ?? []).slice(0, 3)
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={onOpen}
        data-testid="missed-stack"
        data-chapter={chapter.chapter}
        aria-label={`${chapter.chapter}: ${chapter.concepts.length} missed concepts`}
        className="group relative block w-full cursor-pointer rounded-2xl text-left outline-none focus-visible:ring-2 focus-visible:ring-highlight"
      >
        {/* The fan: two quiet cards behind the top one say "a pile". */}
        <div
          aria-hidden
          className="absolute inset-x-1 top-1.5 h-full rotate-[2.5deg] rounded-2xl border border-border bg-raised"
        />
        <div
          aria-hidden
          className="absolute inset-x-1 top-1.5 h-full rotate-[-2deg] rounded-2xl border border-border bg-raised"
        />
        <div className="relative flex aspect-[4/5] flex-col overflow-hidden rounded-2xl border border-border-strong bg-panel p-3 transition-colors duration-state group-hover:border-highlight/60">
          <p
            className="text-[13px] leading-none font-semibold text-highlight"
            style={{ fontFamily: 'var(--font-hand)' }}
          >
            1. The Concept
          </p>
          <p className="mt-1.5 line-clamp-2 text-[13px] leading-snug font-bold text-foreground">
            {first.title}
          </p>
          <div className="mt-2 min-h-0 flex-1 space-y-1.5 overflow-hidden">
            {coreLines.length > 0 ? (
              coreLines.map((c, i) => (
                <p key={i} className="line-clamp-3 text-[10px] leading-relaxed text-ink-2">
                  {c.text}
                </p>
              ))
            ) : failed ? (
              <p className="text-[10px] leading-relaxed text-ink-2">
                {first.counts.core} concept points · {first.counts.formulas} formulas ·{' '}
                {first.counts.patterns} patterns · {first.counts.remember} to remember
              </p>
            ) : (
              <>
                <Skeleton className="h-2 w-full" />
                <Skeleton className="h-2 w-11/12" />
                <Skeleton className="h-2 w-4/5" />
              </>
            )}
          </div>
          {sheet && sheet.formulas.length > 0 && (
            <p className="mt-2 truncate rounded-md bg-raised px-1.5 py-1 text-[9px] text-ink-2">
              {sheet.formulas[0]!.label || 'Key formula'} — on the card
            </p>
          )}
        </div>
      </button>
      <p className="mt-2.5 line-clamp-2 min-h-10 text-ui font-bold text-foreground">
        {chapter.chapter}
      </p>
      <span className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-border-strong px-2.5 py-1 text-meta font-medium text-ink-2">
        <Layers className="size-3.5" />
        {chapter.concepts.length} concept{chapter.concepts.length === 1 ? '' : 's'}
      </span>
    </div>
  )
}

/** Layout-shaped skeleton of the grid (tabs + filter row + stacks). */
function GridSkeleton() {
  return (
    <div aria-hidden data-testid="missed-skeleton">
      <div className="flex gap-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-11 w-28 rounded-full" />
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Skeleton className="h-9 w-24 rounded-full" />
        <Skeleton className="ml-auto h-9 w-20 rounded-full" />
        <Skeleton className="h-9 w-20 rounded-full" />
        <Skeleton className="h-9 w-24 rounded-full" />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i}>
            <Skeleton className="aspect-[4/5] w-full rounded-2xl" />
            <Skeleton className="mt-2.5 h-4 w-3/4" />
            <Skeleton className="mt-2 h-6 w-24 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function MissedConceptsPanel({
  open,
  onOpenChange,
  onOpenPage,
  onAttemptPyq,
  onOpenPractice,
}: MissedConceptsPanelProps) {
  const reduceMotion = useReducedMotion() ?? false
  const [view, setView] = useState<View>({ kind: 'grid' })
  const [navDir, setNavDir] = useState<'in' | 'back'>('in')
  const [subject, setSubject] = useState<string>('Physics')
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [result, setResult] = useState<MissedConceptsResult | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const states = useMissedCardStates()
  const panelRef = useRef<HTMLElement | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const readerScrollRef = useRef<HTMLDivElement | null>(null)

  const close = useCallback(() => onOpenChange(false), [onOpenChange])

  const load = useCallback(
    (signal: AbortSignal) => {
      setLoading(true)
      setLoadError(false)
      const started = Date.now()
      fetchConceptSheetIndex(signal)
        .then((rows) => {
          const derived = deriveMissedConcepts(
            listAttempts(),
            buildSheetTopicLinks(rows),
          )
          const finish = () => {
            if (signal.aborted) return
            setResult(derived)
            setLoading(false)
            setSubject((prev) => {
              if (derived.chapters.some((c) => c.subject === prev)) return prev
              const first = MISSED_CONCEPT_SUBJECTS.find((s) =>
                derived.chapters.some((c) => c.subject === s),
              )
              return first ?? 'Physics'
            })
          }
          const wait = reduceMotion
            ? 0
            : Math.max(0, GRID_SKELETON_FLOOR_MS - (Date.now() - started))
          if (wait > 0) window.setTimeout(finish, wait)
          else finish()
        })
        .catch(() => {
          if (signal.aborted) return
          setLoading(false)
          setLoadError(true)
        })
    },
    [reduceMotion],
  )

  useEffect(() => {
    if (!open) return
    setView({ kind: 'grid' })
    setNavDir('in')
    const ctrl = new AbortController()
    load(ctrl.signal)
    return () => ctrl.abort()
  }, [open, load, reloadTick])

  // Panel chrome: lock body scroll, Escape walks back one layer at a
  // time, focus lands on the panel, and returns to the opener on close.
  useEffect(() => {
    if (!open) return
    openerRef.current = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusFirst = window.setTimeout(() => panelRef.current?.focus(), 30)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      if (view.kind === 'reader') {
        setNavDir('back')
        setView({ kind: 'chapter', chapterKey: view.chapterKey })
      } else if (view.kind === 'chapter') {
        setNavDir('back')
        setView({ kind: 'grid' })
      } else {
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(focusFirst)
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
      const opener = openerRef.current
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true })
    }
  }, [open, view, close])

  const subjectChapters = useMemo(
    () => (result ? result.chapters.filter((c) => c.subject === subject) : []),
    [result, subject],
  )
  const subjectSummary = result?.subjects.find((s) => s.subject === subject)
  const subjectConceptKeys = useMemo(
    () => subjectChapters.flatMap((c) => c.concepts.map((x) => x.key)),
    [subjectChapters],
  )
  const counters = useMemo(
    () => countMissedCardStates(subjectConceptKeys),
    // states identity changes on every store write; keys cover membership.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subjectConceptKeys, states],
  )

  const openChapter = (chapterKey: string) => {
    setNavDir('in')
    setView({ kind: 'chapter', chapterKey })
  }
  const openReader = (chapterKey: string, index: number) => {
    setNavDir('in')
    setView({ kind: 'reader', chapterKey, index })
  }
  const backToGrid = () => {
    setNavDir('back')
    setView({ kind: 'grid' })
  }
  const backToChapter = (chapterKey: string) => {
    setNavDir('back')
    setView({ kind: 'chapter', chapterKey })
  }

  if (!open) return null

  const viewKey =
    view.kind === 'grid'
      ? 'grid'
      : view.kind === 'chapter'
        ? `chapter:${view.chapterKey}`
        : `reader:${view.chapterKey}:${view.index}`

  return (
    <motion.section
      ref={panelRef}
      aria-label="Missed Concept Cards"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col bg-background text-foreground outline-none"
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0 } : { duration: 0.176, ease: EASE_SHEET }}
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <AnimatePresence initial={false} mode="wait" custom={navDir}>
        <motion.div
          key={viewKey}
          className="flex min-h-0 flex-1 flex-col"
          custom={navDir}
          variants={{
            enter: (dir: string) =>
              reduceMotion ? { opacity: 0 } : { opacity: 0, x: dir === 'in' ? 18 : -18 },
            center: { opacity: 1, x: 0 },
            exit: (dir: string) =>
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.064 } }
                : { opacity: 0, x: dir === 'in' ? -12 : 12, transition: SWAP_OUT },
          }}
          initial="enter"
          animate="center"
          exit="exit"
          transition={SWAP_IN}
        >
          {view.kind === 'grid' && (
            <GridView
              loading={loading}
              loadError={loadError}
              result={result}
              subject={subject}
              onSubject={setSubject}
              subjectChapters={subjectChapters}
              subjectSummary={subjectSummary}
              counters={counters}
              onOpenChapter={openChapter}
              onClose={close}
              onRetry={() => setReloadTick((t) => t + 1)}
              onOpenPractice={
                onOpenPractice
                  ? () => {
                      close()
                      onOpenPractice()
                    }
                  : undefined
              }
              reduceMotion={reduceMotion}
            />
          )}
          {view.kind === 'chapter' && result && (
            <ChapterIndex
              chapter={result.chapters.find((c) => c.key === view.chapterKey)}
              states={states}
              onBack={backToGrid}
              onClose={close}
              onOpenReader={(index) => openReader(view.chapterKey, index)}
              reduceMotion={reduceMotion}
            />
          )}
          {view.kind === 'reader' && result && (
            <CardReader
              chapter={result.chapters.find((c) => c.key === view.chapterKey)}
              index={view.index}
              states={states}
              onBack={() => backToChapter(view.chapterKey)}
              onClose={close}
              onPage={(index) => {
                setNavDir(index > view.index ? 'in' : 'back')
                setView({ kind: 'reader', chapterKey: view.chapterKey, index })
              }}
              onOpenPage={onOpenPage}
              onAttemptPyq={
                onAttemptPyq
                  ? (qids, startIndex, title) => {
                      close()
                      onAttemptPyq(qids, startIndex, title)
                    }
                  : undefined
              }
              scrollRef={readerScrollRef}
              reduceMotion={reduceMotion}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </motion.section>
  )
}

function GridView({
  loading,
  loadError,
  result,
  subject,
  onSubject,
  subjectChapters,
  subjectSummary,
  counters,
  onOpenChapter,
  onClose,
  onRetry,
  onOpenPractice,
  reduceMotion,
}: {
  loading: boolean
  loadError: boolean
  result: MissedConceptsResult | null
  subject: string
  onSubject: (subject: string) => void
  subjectChapters: MissedChapter[]
  subjectSummary?: { cards: number; missedQuestions: number }
  counters: Record<MissedCardState, number>
  onOpenChapter: (chapterKey: string) => void
  onClose: () => void
  onRetry: () => void
  onOpenPractice?: () => void
  reduceMotion: boolean
}) {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center px-3 pt-3 sm:px-5">
        <motion.div
          {...glassAppear(reduceMotion)}
          className="glass-surface glass-shape-lg pointer-events-auto flex w-full max-w-4xl items-center gap-3 rounded-[1.25rem] px-3 py-2.5"
        >
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-ui font-bold text-foreground">
              Missed Concept Cards
            </h2>
            <p className="truncate text-meta text-ink-2">
              Key concepts to revise from your practice.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Missed Concept Cards"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-[color-mix(in_oklab,var(--text-1)_12%,transparent)] focus-visible:ring-2 focus-visible:ring-highlight"
          >
            <X className="size-5" />
          </button>
        </motion.div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-24 pb-8 sm:px-5">
        <div className="mx-auto w-full max-w-4xl">
          {loading || !result ? (
            <GridSkeleton />
          ) : loadError ? (
            <div className="rounded-2xl border border-border-strong bg-panel p-5">
              <p className="text-ui font-semibold text-foreground">
                The concept cards could not be loaded.
              </p>
              <p className="mt-1 text-meta text-ink-2">
                Your practice records are safe — this only needs the concept-sheet
                index, which did not answer.
              </p>
              <button
                type="button"
                onClick={onRetry}
                className="mt-3 inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border-interactive px-4 text-ui text-foreground transition-colors duration-state hover:bg-raised"
              >
                Try again
              </button>
            </div>
          ) : result.totalCards === 0 && result.totalMissedQuestions === 0 ? (
            <div
              className="rounded-2xl border border-border-strong bg-panel p-5"
              data-testid="missed-empty-all"
            >
              <p className="text-ui font-semibold text-foreground">
                Nothing here yet.
              </p>
              <p className="mt-1 max-w-[60ch] text-meta leading-relaxed text-ink-2">
                Practise a drill and the concepts you miss will collect here, one
                card per concept, ready to revise.
              </p>
              {onOpenPractice && (
                <button
                  type="button"
                  onClick={onOpenPractice}
                  className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-highlight px-4 text-ui font-medium text-on-highlight transition-colors duration-state hover:bg-highlight-hover"
                >
                  <BookOpenCheck className="size-4" />
                  Open PYQ Practice
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                role="tablist"
                aria-label="Subject"
                className="flex flex-wrap gap-2"
              >
                {MISSED_CONCEPT_SUBJECTS.map((s) => {
                  const summary = result.subjects.find((x) => x.subject === s)
                  const active = s === subject
                  return (
                    <button
                      key={s}
                      role="tab"
                      aria-selected={active}
                      data-testid={`subject-tab-${s}`}
                      type="button"
                      onClick={() => onSubject(s)}
                      className={cn(
                        'inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-ui outline-none transition-colors duration-state focus-visible:ring-2 focus-visible:ring-highlight',
                        active
                          ? 'border-highlight bg-highlight font-medium text-on-highlight'
                          : 'border-border-interactive text-foreground hover:bg-raised',
                      )}
                    >
                      {s}
                      {summary && summary.cards > 0 ? ` · ${summary.cards}` : ''}
                    </button>
                  )
                })}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2" data-testid="missed-counters">
                <span className="inline-flex min-h-9 items-center rounded-full bg-raised px-3 text-meta font-medium text-foreground">
                  All cards {subjectSummary?.cards ?? 0}
                </span>
                {STATE_META.map(({ state, label, icon: Icon }) => (
                  <span
                    key={state}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border px-3 text-meta text-ink-2"
                    data-testid={`counter-${state}`}
                  >
                    <Icon className="size-4" />
                    {label} {counters[state]}
                  </span>
                ))}
              </div>

              {subjectChapters.length === 0 ? (
                <div
                  className="mt-5 rounded-2xl border border-border-strong bg-panel p-5"
                  data-testid="missed-empty-subject"
                >
                  <p className="max-w-[60ch] text-meta leading-relaxed text-ink-2">
                    {(subjectSummary?.missedQuestions ?? 0) > 0
                      ? `No concept cards for ${subject} yet — the misses are counted, and their cards arrive with this subject's concept sheets.`
                      : `Nothing missed in ${subject} yet — concepts you miss in practice will collect here.`}
                  </p>
                </div>
              ) : (
                <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  {subjectChapters.map((chapter) => (
                    <ChapterStack
                      key={chapter.key}
                      chapter={chapter}
                      onOpen={() => onOpenChapter(chapter.key)}
                    />
                  ))}
                </div>
              )}

              {result.uncarded.questions > 0 && (
                <p className="mt-5 text-meta text-ink-3">
                  {result.uncarded.questions} missed question
                  {result.uncarded.questions === 1 ? '' : 's'} across{' '}
                  {result.uncarded.topics} topic
                  {result.uncarded.topics === 1 ? '' : 's'} do not have a concept
                  card yet — they are counted here, never hidden.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function ChapterIndex({
  chapter,
  states,
  onBack,
  onClose,
  onOpenReader,
  reduceMotion,
}: {
  chapter?: MissedChapter
  states: Record<string, MissedCardState>
  onBack: () => void
  onClose: () => void
  onOpenReader: (index: number) => void
  reduceMotion: boolean
}) {
  if (!chapter) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border-interactive px-4 text-ui"
        >
          Back to all chapters
        </button>
      </div>
    )
  }
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center px-3 pt-3 sm:px-5">
        <motion.div
          {...glassAppear(reduceMotion)}
          className="glass-surface glass-shape-lg pointer-events-auto flex w-full max-w-4xl items-center gap-2 rounded-[1.25rem] px-3 py-2.5"
        >
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to chapters"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-[color-mix(in_oklab,var(--text-1)_12%,transparent)] focus-visible:ring-2 focus-visible:ring-highlight"
          >
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-meta font-semibold tracking-wide text-highlight uppercase">
              {chapter.subject}
            </p>
            <h2 className="truncate text-ui font-bold text-foreground">
              {chapter.chapter}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Missed Concept Cards"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-[color-mix(in_oklab,var(--text-1)_12%,transparent)] focus-visible:ring-2 focus-visible:ring-highlight"
          >
            <X className="size-5" />
          </button>
        </motion.div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-24 pb-24 sm:px-5">
        <div className="mx-auto w-full max-w-4xl">
          <p className="text-meta text-ink-2" data-testid="missed-index-counts">
            {chapter.concepts.length} concept{chapter.concepts.length === 1 ? '' : 's'} ·{' '}
            {chapter.missedCount} question{chapter.missedCount === 1 ? '' : 's'} pointed
            here
          </p>
          <p className="mt-1 text-meta text-ink-3">
            Pick a concept to open its card, or press Next.
          </p>
          <ul className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border-strong bg-panel">
            {chapter.concepts.map((concept, i) => (
              <li key={concept.key} className="flex items-center gap-1 px-2 py-1.5 sm:px-3">
                <button
                  type="button"
                  onClick={() => onOpenReader(i)}
                  data-testid="missed-index-row"
                  data-concept={concept.title}
                  className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl px-2 text-left outline-none transition-colors duration-state hover:bg-raised focus-visible:ring-2 focus-visible:ring-highlight"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block line-clamp-2 text-ui font-semibold text-foreground">
                      {concept.title}
                    </span>
                    <span className="block truncate text-meta text-ink-2">
                      {concept.topic}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-raised px-2.5 py-1 text-meta font-medium text-ink-2">
                    {concept.missedCount} question{concept.missedCount === 1 ? '' : 's'}
                  </span>
                </button>
                <StateButtons conceptKey={concept.key} states={states} />
              </li>
            ))}
          </ul>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onOpenReader(0)}
        aria-label="Open the first card"
        data-testid="missed-index-next"
        className="glass-surface absolute top-1/2 right-3 z-20 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-foreground outline-none focus-visible:ring-2 focus-visible:ring-highlight sm:right-5"
      >
        <ChevronRight className="size-5" />
      </button>
    </div>
  )
}

function CardReader({
  chapter,
  index,
  states,
  onBack,
  onClose,
  onPage,
  onOpenPage,
  onAttemptPyq,
  scrollRef,
  reduceMotion,
}: {
  chapter?: MissedChapter
  index: number
  states: Record<string, MissedCardState>
  onBack: () => void
  onClose: () => void
  onPage: (index: number) => void
  onOpenPage?: (file: string, page: number) => void
  onAttemptPyq?: (qids: string[], startIndex: number, title: string) => void
  scrollRef: React.RefObject<HTMLDivElement | null>
  reduceMotion: boolean
}) {
  const concept = chapter?.concepts[index]
  const [sheet, setSheet] = useState<ConceptSheet | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [concept?.key, scrollRef])

  useEffect(() => {
    if (!concept) return
    let alive = true
    setSheet(null)
    setFailed(false)
    const ctrl = new AbortController()
    fetchConceptSheet(concept.file, concept.sheetTopic, ctrl.signal)
      .then((s) => {
        if (alive) setSheet(s)
      })
      .catch(() => {
        if (alive && !ctrl.signal.aborted) setFailed(true)
      })
    return () => {
      alive = false
      ctrl.abort()
    }
  }, [concept])

  if (!chapter || !concept) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border-interactive px-4 text-ui"
        >
          Back to the chapter
        </button>
      </div>
    )
  }

  const total = chapter.concepts.length
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-testid="missed-reader">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center px-3 pt-3 sm:px-5">
        <motion.div
          {...glassAppear(reduceMotion)}
          className="glass-surface glass-shape-lg pointer-events-auto flex w-full max-w-4xl items-center gap-2 rounded-[1.25rem] px-3 py-2.5"
        >
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to the chapter index"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-[color-mix(in_oklab,var(--text-1)_12%,transparent)] focus-visible:ring-2 focus-visible:ring-highlight"
          >
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-meta text-ink-2">
              {chapter.subject} · {chapter.chapter} · {concept.topic}
            </p>
            <p className="truncate text-meta font-medium text-foreground">
              Card {index + 1} of {total}
            </p>
          </div>
          <StateButtons conceptKey={concept.key} states={states} />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Missed Concept Cards"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-[color-mix(in_oklab,var(--text-1)_12%,transparent)] focus-visible:ring-2 focus-visible:ring-highlight"
          >
            <X className="size-5" />
          </button>
        </motion.div>
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-3 pt-24 pb-10 sm:px-5"
        data-testid="missed-reader-scroll"
      >
        <div className="mx-auto w-full max-w-3xl">
          {failed ? (
            <div className="rounded-2xl border border-border-strong bg-panel p-5">
              <p className="text-ui font-semibold text-foreground">
                This card could not be loaded.
              </p>
              <p className="mt-1 text-meta text-ink-2">
                The concept sheet did not answer. Your place in the chapter is
                kept.
              </p>
              <button
                type="button"
                onClick={() => {
                  setFailed(false)
                  setSheet(null)
                  fetchConceptSheet(concept.file, concept.sheetTopic)
                    .then(setSheet)
                    .catch(() => setFailed(true))
                }}
                className="mt-3 inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border-interactive px-4 text-ui text-foreground transition-colors duration-state hover:bg-raised"
              >
                Try again
              </button>
            </div>
          ) : !sheet ? (
            <div aria-hidden className="space-y-3">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-8 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="mt-5 h-24 w-full rounded-xl" />
            </div>
          ) : (
            <NoteCard
              sheet={sheet}
              onOpenPage={onOpenPage}
              onOpenPyq={onAttemptPyq}
            />
          )}
        </div>
      </div>

      {index > 0 && (
        <button
          type="button"
          onClick={() => onPage(index - 1)}
          aria-label="Previous card"
          data-testid="missed-prev"
          className="glass-surface absolute top-1/2 left-3 z-20 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-foreground outline-none focus-visible:ring-2 focus-visible:ring-highlight sm:left-5"
        >
          <ChevronLeft className="size-5" />
        </button>
      )}
      {index < total - 1 && (
        <button
          type="button"
          onClick={() => onPage(index + 1)}
          aria-label="Next card"
          data-testid="missed-next"
          className="glass-surface absolute top-1/2 right-3 z-20 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-foreground outline-none focus-visible:ring-2 focus-visible:ring-highlight sm:right-5"
        >
          <ChevronRight className="size-5" />
        </button>
      )}
    </div>
  )
}
