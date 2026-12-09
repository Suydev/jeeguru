import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  HelpCircle,
  Lightbulb,
  NotebookText,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { listAttempts } from '@/lib/pyqAttemptStore'
import {
  removeNotebookItem,
  setNotebookItemNote,
  useNotebookItems,
} from '@/lib/notebookStore'
import { setAutoStartTimer, useNotebookPrefs } from '@/lib/notebookPrefs'
import {
  NOTEBOOK_KIND_LABEL,
  type NotebookItem,
  type NotebookItemKind,
} from '@/lib/notebookTypes'
import {
  buildNotebookGroups,
  findNotebook,
  notebookQuestionStats,
  NOTEBOOK_SORTS,
  sortNotebooks,
  statusByQid,
  type ChapterNotebook,
  type NotebookSort,
  type QuestionStatus,
} from '@/lib/notebookViews'
import { cn } from '@/lib/utils'

/** The app's easing tokens as Motion beziers — the same numbers as
 *  --ease-out-expo and --ease-sheet in index.css. */
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1]
const EASE_SHEET: [number, number, number, number] = [0.32, 0.72, 0, 1]

/** How long the chapter skeleton holds before the real page cross-fades
 *  in — the opening beat measured from the Quizrr recording (~1s there;
 *  jeerag's data is already on the device, so the hold is a touch
 *  shorter and never gates real loading). */
const OPEN_SKELETON_MS = 800

const KIND_ICON: Record<NotebookItemKind, typeof HelpCircle> = {
  question: HelpCircle,
  passage: FileText,
  page: BookOpen,
  concept: Lightbulb,
}

export interface NotebookPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Reopen a bookmarked question in the solver. */
  onOpenQuestion: (qid: string) => void
  /**
   * Practise a list of bookmarked questions (Quizrr's notebook practice):
   * the drill opens on the full list at `startIndex`, attempts recorded
   * through the one attempt system. Optional — without it, question rows
   * fall back to `onOpenQuestion` one at a time.
   */
  onPracticeQuestions?: (
    qids: string[],
    startIndex: number,
    title: string,
    autoStartTimer: boolean,
  ) => void
  /** Reopen a bookmarked passage / notes page in the page viewer. */
  onOpenPage: (file: string, page: number, excerpt?: string) => void
  /** Reopen a bookmarked concept sheet at its chapter. */
  onOpenConceptSheet: (chapter: string) => void
}

type NotebookViewMode = 'mine' | 'chapters'

/**
 * The Notebook — everything the student bookmarked, filed automatically
 * into one notebook per chapter (Quizrr's model, jeerag's skin). A
 * full-screen surface with two levels: the notebooks home (a grid of
 * chapter cards — "My Notebooks" flat, or grouped "Chapter-wise") and
 * one chapter notebook: the student's real attempt standing as a ring,
 * filter tabs, paged question rows with their own notes, and practice
 * that runs on the same drill machinery as everything else.
 */
export function NotebookPanel({
  open,
  onOpenChange,
  onOpenQuestion,
  onPracticeQuestions,
  onOpenPage,
  onOpenConceptSheet,
}: NotebookPanelProps) {
  const items = useNotebookItems()
  const prefs = useNotebookPrefs()
  const [sort, setSort] = useState<NotebookSort>('count-desc')
  const [query, setQuery] = useState('')
  const [view, setView] = useState<NotebookViewMode>('mine')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [openingKey, setOpeningKey] = useState<string | null>(null)
  const openTimer = useRef<number | null>(null)
  const reduceMotion = useReducedMotion()
  const [navDir, setNavDir] = useState<'in' | 'back'>('in')

  const groups = useMemo(
    () => buildNotebookGroups(items, sort, query),
    [items, sort, query],
  )
  const allNotebooks = useMemo(
    () => sortNotebooks(groups.flatMap((g) => g.notebooks), sort),
    [groups, sort],
  )
  const opened = openKey ? findNotebook(groups, openKey) : null
  const currentSort =
    NOTEBOOK_SORTS.find((s) => s.value === sort) ?? NOTEBOOK_SORTS[0]!

  // Real attempt standing for the status chips + stats ring. Attempts
  // only change outside this panel (in a drill), so recompute on open.
  const status = useMemo(
    () => (open ? statusByQid(listAttempts()) : new Map()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, items],
  )

  const cancelOpening = () => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current)
      openTimer.current = null
    }
    setOpeningKey(null)
  }
  const openNotebook = (key: string) => {
    setNavDir('in')
    if (reduceMotion) {
      // Reduced motion: instant swap, no skeleton beat.
      setOpenKey(key)
      return
    }
    // The opening beat: the chapter first arrives as a skeleton of
    // itself, holds for a moment, then the real page cross-fades in.
    setOpeningKey(key)
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null
      setOpeningKey(null)
      setOpenKey(key)
    }, OPEN_SKELETON_MS)
  }
  const backToNotebooks = () => {
    setNavDir('back')
    cancelOpening()
    setOpenKey(null)
  }
  const close = () => {
    cancelOpening()
    setOpenKey(null)
    onOpenChange(false)
  }

  useEffect(
    () => () => {
      if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    },
    [],
  )

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (openKey || openingKey) backToNotebooks()
      else close()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openKey, openingKey])

  if (!open) return null

  const openItem = (item: NotebookItem) => {
    close()
    if (item.kind === 'question' && item.qid) {
      onOpenQuestion(item.qid)
    } else if (
      (item.kind === 'passage' || item.kind === 'page') &&
      item.file &&
      item.page != null
    ) {
      onOpenPage(
        item.file,
        item.page,
        item.kind === 'passage' ? item.preview : undefined,
      )
    } else if (item.kind === 'concept' && item.conceptChapter) {
      onOpenConceptSheet(item.conceptChapter)
    } else if (item.kind === 'concept' && item.qid) {
      onOpenQuestion(item.qid)
    }
  }

  const practice = (qids: string[], startIndex: number, title: string) => {
    if (qids.length === 0) return
    close()
    if (onPracticeQuestions) {
      onPracticeQuestions(qids, startIndex, title, prefs.autoStartTimer)
    } else if (qids[startIndex]) {
      onOpenQuestion(qids[startIndex]!)
    }
  }

  return (
    <motion.section
      aria-label="Notebook"
      className="fixed inset-0 z-50 flex flex-col bg-background text-foreground"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: EASE_SHEET }}
    >
      <header className="flex items-center gap-3 border-b border-border px-4 py-3 sm:px-6">
        <NotebookText className="size-6 shrink-0 text-highlight" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold leading-tight">Notebook</h2>
          <p className="truncate text-meta text-ink-2">
            {items.length > 0
              ? `${items.length} saved ${items.length === 1 ? 'item' : 'items'}, filed by chapter`
              : 'Everything you bookmarked, filed by chapter.'}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={close}
          aria-label="Close Notebook"
          className="size-11 shrink-0"
        >
          <X className="size-5" aria-hidden />
        </Button>
      </header>

      {/* VIEW-SWAP POINT — the only place the home grid and a chapter
          notebook trade places. The opening animation lives here: on a
          card tap the swap first shows the chapter's skeleton (the
          Quizrr beat), holds it for OPEN_SKELETON_MS, then cross-fades
          the real chapter page in; Back reverses the swap. All of it
          runs on Motion with the app's easings. */}
      <AnimatePresence initial={false} mode="wait" custom={navDir}>
        <motion.div
          key={
            openingKey
              ? 'nb-opening'
              : opened
                ? `nb:${opened.key}`
                : `home:${view}`
          }
          data-notebook-view-swap
          className="flex min-h-0 flex-1 flex-col"
          custom={navDir}
          variants={{
            enter: (dir: string) => ({
              opacity: 0,
              x: dir === 'in' ? 16 : -16,
            }),
            center: { opacity: 1, x: 0 },
            exit: (dir: string) => ({
              opacity: 0,
              x: dir === 'in' ? -12 : 12,
              transition: { duration: 0.1, ease: EASE_SHEET },
            }),
          }}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
        >
        {openingKey ? (
          <ChapterSkeleton />
        ) : opened ? (
          <ChapterNotebookView
            notebook={opened}
            status={status}
            autoStartTimer={prefs.autoStartTimer}
            onAutoStartTimerChange={setAutoStartTimer}
            onBack={backToNotebooks}
            onOpenItem={openItem}
            onPractice={practice}
          />
        ) : (
          <>
            {items.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 sm:px-6">
                <div
                  role="group"
                  aria-label="Notebook view"
                  className="flex rounded-lg border border-border bg-raised p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={view === 'mine'}
                    onClick={() => {
                      setNavDir('back')
                      setView('mine')
                    }}
                    className={cn(
                      'min-h-11 cursor-pointer rounded-md px-3.5 text-meta font-medium focus-visible:outline-2 focus-visible:outline-ring',
                      view === 'mine'
                        ? 'bg-highlight text-on-highlight'
                        : 'text-ink-2 hover:text-foreground',
                    )}
                  >
                    My Notebooks
                  </button>
                  <button
                    type="button"
                    aria-pressed={view === 'chapters'}
                    onClick={() => {
                      setNavDir('in')
                      setView('chapters')
                    }}
                    className={cn(
                      'min-h-11 cursor-pointer rounded-md px-3.5 text-meta font-medium focus-visible:outline-2 focus-visible:outline-ring',
                      view === 'chapters'
                        ? 'bg-highlight text-on-highlight'
                        : 'text-ink-2 hover:text-foreground',
                    )}
                  >
                    Chapter-wise
                  </button>
                </div>
                <label className="relative min-w-36 flex-1">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-2"
                    aria-hidden
                  />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search Notebook"
                    aria-label="Search Notebook"
                    className="h-11 w-full rounded-lg border border-input bg-raised pl-9 pr-3 text-ui outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </label>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`Sort notebooks: ${currentSort.label}`}
                        className="h-11 shrink-0 justify-between bg-raised px-3 text-meta font-normal"
                      />
                    }
                  >
                    <span className="whitespace-nowrap">{currentSort.label}</span>
                    <ChevronDown className="text-ink-2" aria-hidden />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {NOTEBOOK_SORTS.map((s) => {
                      const active = s.value === sort
                      return (
                        <DropdownMenuItem
                          key={s.value}
                          onClick={() => setSort(s.value)}
                          aria-current={active || undefined}
                        >
                          <span
                            className={cn(
                              'min-w-0 flex-1 truncate',
                              active && 'font-semibold',
                            )}
                          >
                            {s.label}
                          </span>
                          {active ? (
                            <Check className="text-highlight" aria-hidden />
                          ) : null}
                        </DropdownMenuItem>
                      )
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
              <div className="mx-auto w-full max-w-6xl">
                {items.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 py-16 text-center">
                    <Bookmark className="size-8 text-ink-2" aria-hidden />
                    <p className="text-ui font-medium">No notebooks yet</p>
                    <p className="max-w-64 text-meta text-ink-2">
                      Tap the bookmark on any question, passage, notes page or
                      concept card — it lands here, filed under its chapter.
                    </p>
                  </div>
                ) : groups.length === 0 ? (
                  <p className="py-8 text-center text-meta text-ink-2">
                    No notebooks found for “{query}”.
                  </p>
                ) : view === 'mine' ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {allNotebooks.map((nb, i) => (
                      <NotebookCard
                        key={nb.key}
                        notebook={nb}
                        index={i}
                        showSubject
                        onOpen={() => openNotebook(nb.key)}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col gap-6">
                    {groups.map((g) => (
                      <section key={g.subject} aria-label={g.subject}>
                        <h3 className="mb-2 flex items-baseline justify-between text-meta font-semibold uppercase tracking-wide text-ink-2">
                          <span>{g.subject}</span>
                          <span className="font-normal normal-case">
                            {g.count} saved
                          </span>
                        </h3>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                          {g.notebooks.map((nb, i) => (
                            <NotebookCard
                              key={nb.key}
                              notebook={nb}
                              index={i}
                              onOpen={() => openNotebook(nb.key)}
                            />
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
        </motion.div>
      </AnimatePresence>
    </motion.section>
  )
}

function NotebookCard({
  notebook,
  index = 0,
  showSubject = false,
  onOpen,
}: {
  notebook: ChapterNotebook
  index?: number
  showSubject?: boolean
  onOpen: () => void
}) {
  const { questionCount, count } = notebook
  const big = questionCount > 0 ? questionCount : count
  const label =
    questionCount > 0
      ? 'Bookmarked Qs'
      : count === 1
        ? 'Saved item'
        : 'Saved items'
  const extra = count - questionCount
  return (
    <motion.button
      type="button"
      onClick={onOpen}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.18,
        ease: EASE_OUT_EXPO,
        delay: Math.min(index, 8) * 0.03,
      }}
      whileTap={{ scale: 0.98 }}
      className="flex min-h-32 cursor-pointer flex-col rounded-2xl border border-border bg-raised p-4 text-left transition-colors hover:bg-overlay focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {showSubject ? (
        <span className="text-meta font-semibold uppercase tracking-wide text-ink-2">
          {notebook.subject}
        </span>
      ) : null}
      <span className="mt-0.5 text-ui font-semibold leading-snug">
        {notebook.chapter}
      </span>
      <span className="mt-auto pt-3 text-display font-semibold leading-none text-highlight tabular-nums">
        {big}
      </span>
      <span className="mt-1 text-meta text-ink-2">{label}</span>
      {questionCount > 0 && extra > 0 ? (
        <span className="mt-0.5 text-meta text-ink-3">
          +{extra} {extra === 1 ? 'note & page' : 'notes & pages'}
        </span>
      ) : null}
    </motion.button>
  )
}

/* ———————————————————————————————————————————————————————————————————— */

const PAGE_SIZE = 10

/** Page indices to show in the pager: every page when few, else a
 *  sliding window of five around the current page. */
export function pageWindow(current: number, pageCount: number): number[] {
  if (pageCount <= 7) {
    return Array.from({ length: pageCount }, (_, i) => i)
  }
  const start = Math.min(Math.max(current - 2, 0), pageCount - 5)
  return Array.from({ length: 5 }, (_, i) => start + i)
}

type StandingFilter = 'all' | QuestionStatus

const STATUS_LABEL: Record<QuestionStatus, string> = {
  correct: 'Correct',
  partial: 'Partially correct',
  wrong: 'Wrong',
  unscored: 'Attempted',
  none: 'Not attempted',
}

const STATUS_CHIP_CLASS: Record<QuestionStatus, string> = {
  correct: 'border-success/40 bg-success/10 text-success',
  partial: 'border-success/40 bg-success/10 text-success',
  wrong: 'border-error/40 bg-error/10 text-error',
  unscored: 'border-border bg-overlay text-ink-2',
  none: 'border-border bg-transparent text-ink-2',
}

function ChapterNotebookView({
  notebook,
  status,
  autoStartTimer,
  onAutoStartTimerChange,
  onBack,
  onOpenItem,
  onPractice,
}: {
  notebook: ChapterNotebook
  status: Map<string, QuestionStatus>
  autoStartTimer: boolean
  onAutoStartTimerChange: (value: boolean) => void
  onBack: () => void
  onOpenItem: (item: NotebookItem) => void
  onPractice: (qids: string[], startIndex: number, title: string) => void
}) {
  const [filter, setFilter] = useState<StandingFilter>('all')
  const [page, setPage] = useState(0)

  const questions = useMemo(
    () => notebook.items.filter((i) => i.kind === 'question' && i.qid),
    [notebook.items],
  )
  const others = useMemo(
    () => notebook.items.filter((i) => i.kind !== 'question'),
    [notebook.items],
  )
  const stats = useMemo(
    () => notebookQuestionStats(questions, status),
    [questions, status],
  )
  const statusOf = (item: NotebookItem): QuestionStatus =>
    item.qid ? (status.get(item.qid) ?? 'none') : 'none'

  const filtered = useMemo(
    () =>
      filter === 'all'
        ? questions
        : questions.filter((i) => statusOf(i) === filter),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [questions, filter, status],
  )
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const pageItems = filtered.slice(
    safePage * PAGE_SIZE,
    safePage * PAGE_SIZE + PAGE_SIZE,
  )
  const fullIndex = useMemo(() => {
    const m = new Map<string, number>()
    questions.forEach((item, i) => m.set(item.id, i))
    return m
  }, [questions])

  const filterTabs: { value: StandingFilter; label: string; count: number }[] = [
    { value: 'all', label: 'All', count: stats.total },
    { value: 'correct', label: 'Attempted correct', count: stats.correct },
    { value: 'wrong', label: 'Attempted wrong', count: stats.wrong },
    { value: 'none', label: 'Not attempted', count: stats.notAttempted },
    ...(stats.unscored > 0
      ? [
          {
            value: 'unscored' as StandingFilter,
            label: 'Attempted (unscored)',
            count: stats.unscored,
          },
        ]
      : []),
  ]

  const practiceTitle = `${notebook.chapter} — Notebook practice`

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3 sm:px-6">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label="Back to notebooks"
          className="size-11 shrink-0"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Button>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-ui font-semibold">{notebook.chapter}</h3>
          <p className="text-meta text-ink-2">
            {notebook.subject} · {stats.total}{' '}
            {stats.total === 1 ? 'question' : 'questions'}
          </p>
        </div>
        {filtered.length > 0 ? (
          <Button
            type="button"
            size="lg"
            className="min-h-11 shrink-0"
            onClick={() =>
              onPractice(
                filtered.map((i) => i.qid!),
                0,
                practiceTitle,
              )
            }
          >
            Practice these {filtered.length}
          </Button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
          {stats.total > 0 ? (
            <>
              <div className="flex flex-wrap items-center gap-4">
                <StatsRing stats={stats} />
                <ul className="flex min-w-52 flex-1 flex-col gap-1.5">
                  <LegendRow
                    colour="var(--success-text)"
                    label="Attempted correct"
                    count={stats.correct}
                    total={stats.total}
                  />
                  <LegendRow
                    colour="var(--error-text)"
                    label="Attempted wrong"
                    count={stats.wrong}
                    total={stats.total}
                  />
                  {stats.unscored > 0 ? (
                    <LegendRow
                      colour="var(--ink-3)"
                      label="Attempted (unscored)"
                      count={stats.unscored}
                      total={stats.total}
                    />
                  ) : null}
                  <LegendRow
                    colour="var(--border)"
                    label="Not attempted"
                    count={stats.notAttempted}
                    total={stats.total}
                  />
                </ul>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="Filter questions by your standing"
                  className="flex flex-wrap gap-1.5"
                >
                  {filterTabs.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      aria-pressed={filter === t.value}
                      onClick={() => {
                        setFilter(t.value)
                        setPage(0)
                      }}
                      className={cn(
                        'min-h-10 cursor-pointer rounded-full border px-3 text-meta font-medium focus-visible:outline-2 focus-visible:outline-ring',
                        filter === t.value
                          ? 'border-highlight bg-highlight/10 text-foreground'
                          : 'border-border bg-raised text-ink-2 hover:text-foreground',
                      )}
                    >
                      {t.label} ({t.count})
                    </button>
                  ))}
                </div>
                <span className="flex-1" />
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-1">
                  <Switch
                    checked={autoStartTimer}
                    onCheckedChange={(v) => onAutoStartTimerChange(Boolean(v))}
                    aria-label="Auto-start Timer"
                  />
                  <span>
                    <span className="block text-meta font-medium leading-tight">
                      Auto-start Timer
                    </span>
                    <span className="block text-meta leading-tight text-ink-2">
                      Start timer automatically when opening a question
                    </span>
                  </span>
                </label>
              </div>
            </>
          ) : null}

          {stats.total > 0 ? (
            filtered.length === 0 ? (
              <p className="py-10 text-center text-meta text-ink-2">
                No questions in this group yet.
              </p>
            ) : (
              <>
                <ul className="flex flex-col gap-3">
                  {pageItems.map((item) => (
                    <QuestionRow
                      key={item.id}
                      item={item}
                      number={(fullIndex.get(item.id) ?? 0) + 1}
                      status={statusOf(item)}
                      chapter={notebook.chapter}
                      onPractice={() =>
                        onPractice(
                          questions.map((i) => i.qid!),
                          fullIndex.get(item.id) ?? 0,
                          practiceTitle,
                        )
                      }
                    />
                  ))}
                </ul>
                {pageCount > 1 ? (
                  <nav
                    aria-label="Question pages"
                    className="flex flex-wrap items-center justify-center gap-1.5"
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      className="min-h-11"
                      disabled={safePage === 0}
                      onClick={() => setPage(safePage - 1)}
                    >
                      <ChevronLeft aria-hidden /> Prev
                    </Button>
                    {pageWindow(safePage, pageCount).map((p) => (
                      <button
                        key={p}
                        type="button"
                        aria-current={p === safePage || undefined}
                        aria-label={`Page ${p + 1}`}
                        onClick={() => setPage(p)}
                        className={cn(
                          'min-h-11 min-w-11 cursor-pointer rounded-lg border text-meta font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-ring',
                          p === safePage
                            ? 'border-highlight bg-highlight text-on-highlight'
                            : 'border-border bg-raised text-ink-2 hover:text-foreground',
                        )}
                      >
                        {p + 1}
                      </button>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      className="min-h-11"
                      disabled={safePage >= pageCount - 1}
                      onClick={() => setPage(safePage + 1)}
                    >
                      Next <ChevronRight aria-hidden />
                    </Button>
                  </nav>
                ) : null}
              </>
            )
          ) : null}

          {others.length > 0 ? (
            <section aria-label="Also saved in this chapter">
              <h4 className="mb-2 text-meta font-semibold uppercase tracking-wide text-ink-2">
                Also saved in this chapter
              </h4>
              <ul className="flex flex-col gap-3">
                {others.map((item) => (
                  <SavedItemRow key={item.id} item={item} onOpenItem={onOpenItem} />
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  )
}

/** The chapter page's skeleton — shown for the opening beat when a
 *  chapter card is tapped. It mirrors ChapterNotebookView's real layout
 *  (back bar with title + Practice button, stats ring with its legend,
 *  filter chips, question rows, page pills) so when the real page
 *  cross-fades in over it, nothing jumps. */
function ChapterSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-hidden="true">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3 sm:px-6">
        <Skeleton className="size-11 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-4 w-44 max-w-full" />
          <Skeleton className="h-3 w-28 max-w-full" />
        </div>
        <Skeleton className="h-11 w-36 shrink-0 rounded-lg" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden px-4 py-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
          <div className="flex flex-wrap items-center gap-4">
            <Skeleton className="size-28 shrink-0 rounded-full" />
            <div className="flex min-w-52 flex-1 flex-col gap-2.5">
              {[56, 44, 48, 40].map((w, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Skeleton className="size-2.5 shrink-0 rounded-full" />
                  <Skeleton
                    className="h-3.5"
                    style={{ width: `${w * 4}px`, maxWidth: '100%' }}
                  />
                  <span className="flex-1" />
                  <Skeleton className="h-3.5 w-12" />
                </div>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-10 w-16 rounded-full" />
            <Skeleton className="h-10 w-40 max-w-full rounded-full" />
            <Skeleton className="h-10 w-36 max-w-full rounded-full" />
            <Skeleton className="h-10 w-32 max-w-full rounded-full" />
            <span className="flex-1" />
            <Skeleton className="h-11 w-52 max-w-full rounded-lg" />
          </div>
          <ul className="flex flex-col gap-3">
            {[0, 1, 2, 3, 4].map((i) => (
              <li
                key={i}
                className="rounded-xl border border-border bg-raised p-4"
              >
                <div className="flex items-center gap-2">
                  <Skeleton className="h-5 w-9" />
                  <Skeleton className="h-5 w-24 rounded-full" />
                  <span className="flex-1" />
                  <Skeleton className="h-5 w-24 rounded-full" />
                </div>
                <Skeleton className="mt-2.5 h-3.5 w-2/3 max-w-full" />
                <Skeleton className="mt-2 h-3.5 w-1/2 max-w-full" />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <Skeleton className="h-11 w-20 rounded-lg" />
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="size-11 rounded-lg" />
            ))}
            <Skeleton className="h-11 w-20 rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  )
}

function StatsRing({
  stats,
}: {
  stats: ReturnType<typeof notebookQuestionStats>
}) {
  const segments: { fraction: number; colour: string }[] = [
    { fraction: stats.correct / stats.total, colour: 'var(--success-text)' },
    { fraction: stats.wrong / stats.total, colour: 'var(--error-text)' },
    ...(stats.unscored > 0
      ? [{ fraction: stats.unscored / stats.total, colour: 'var(--ink-3)' }]
      : []),
    { fraction: stats.notAttempted / stats.total, colour: 'var(--border)' },
  ]
  const r = 52
  const c = 2 * Math.PI * r
  // The ring DRAWS itself when the chapter page arrives: a mask sweep
  // reveals the segments clockwise from the top over ~750ms on the
  // app's ease-out curve. Reduced motion: fully drawn at once.
  const reduceMotion = useReducedMotion()
  const maskId = `nb-ring-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  // Reduced motion: start already at 1 so the ring's very first paint is
  // fully drawn — a post-mount set() is not relied on.
  const drawProgress = useMotionValue(reduceMotion ? 1 : 0)
  const sweepOffset = useTransform(drawProgress, (p) => c * (1 - p))
  useEffect(() => {
    if (reduceMotion) {
      drawProgress.set(1)
      return
    }
    const controls = animate(drawProgress, 1, {
      duration: 0.75,
      ease: EASE_OUT_EXPO,
      delay: 0.1,
    })
    return () => controls.stop()
  }, [drawProgress, reduceMotion])
  let offset = 0
  return (
    <div className="relative size-28 shrink-0" role="img" aria-label={
      `Attempted correct ${stats.correct} of ${stats.total}, attempted wrong ${stats.wrong}, not attempted ${stats.notAttempted}`
    }>
      <svg viewBox="0 0 120 120" className="size-full -rotate-90">
        <defs>
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            maskContentUnits="userSpaceOnUse"
            x="0"
            y="0"
            width="120"
            height="120"
          >
            <motion.circle
              cx="60"
              cy="60"
              r={r}
              fill="none"
              stroke="#fff"
              strokeWidth="12"
              strokeDasharray={c}
              style={{ strokeDashoffset: sweepOffset }}
            />
          </mask>
        </defs>
        <g mask={`url(#${maskId})`}>
          {segments.map((seg, i) => {
            const dash = seg.fraction * c
            const el = (
              <circle
                key={i}
                cx="60"
                cy="60"
                r={r}
                fill="none"
                stroke={seg.colour}
                strokeWidth="12"
                strokeDasharray={`${Math.max(dash - 2, 0)} ${c - Math.max(dash - 2, 0)}`}
                strokeDashoffset={-offset}
              />
            )
            offset += dash
            return el
          })}
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-display font-semibold leading-none tabular-nums">
          {stats.total}
        </span>
        <span className="mt-0.5 text-meta text-ink-2">questions</span>
      </div>
    </div>
  )
}

function LegendRow({
  colour,
  label,
  count,
  total,
}: {
  colour: string
  label: string
  count: number
  total: number
}) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0
  return (
    <li className="flex items-center gap-2 text-meta">
      <span
        className="size-2.5 shrink-0 rounded-full"
        style={{ background: colour }}
        aria-hidden
      />
      <span className="flex-1">{label}</span>
      <span className="font-medium tabular-nums">
        {pct}% ({count})
      </span>
    </li>
  )
}

function QuestionRow({
  item,
  number,
  status,
  chapter,
  onPractice,
}: {
  item: NotebookItem
  number: number
  status: QuestionStatus
  chapter: string
  onPractice: () => void
}) {
  return (
    <li className="rounded-xl border border-border bg-raised p-4">
      <button
        type="button"
        onClick={onPractice}
        aria-label={`Practise question ${number}: ${item.title}`}
        className="block w-full cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-ui font-semibold tabular-nums">Q{number}</span>
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 text-meta font-medium',
              STATUS_CHIP_CLASS[status],
            )}
          >
            {STATUS_LABEL[status]}
          </span>
          <span className="flex-1" />
          <span className="rounded-full bg-overlay px-2 py-0.5 text-meta font-medium text-ink-2">
            Bookmarked
          </span>
        </span>
        <span className="mt-1.5 block text-meta text-ink-2">
          {chapter} · {item.title}
        </span>
        {item.preview ? (
          <span className="mt-1 line-clamp-2 block text-meta leading-relaxed text-ink-2">
            {item.preview}
          </span>
        ) : null}
      </button>
      <ItemActions item={item} />
    </li>
  )
}

function SavedItemRow({
  item,
  onOpenItem,
}: {
  item: NotebookItem
  onOpenItem: (item: NotebookItem) => void
}) {
  const Icon = KIND_ICON[item.kind]
  return (
    <li className="rounded-xl border border-border bg-raised p-4">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0 text-highlight" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-meta font-medium text-ink-2">
            {NOTEBOOK_KIND_LABEL[item.kind]} ·{' '}
            {new Date(item.createdAt).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
            })}
          </p>
          <p className="mt-0.5 text-ui font-medium leading-snug">{item.title}</p>
          {item.preview ? (
            <p className="mt-1 line-clamp-3 text-meta leading-relaxed text-ink-2">
              {item.preview}
            </p>
          ) : null}
        </div>
      </div>
      <ItemActions item={item} onOpen={() => onOpenItem(item)} />
    </li>
  )
}

/** Note editor + remove-with-confirm, shared by question rows and the
 *  "also saved" rows. The note is the student's own words on the item —
 *  Quizrr's per-question note. */
function ItemActions({
  item,
  onOpen,
}: {
  item: NotebookItem
  onOpen?: () => void
}) {
  const [confirmingRemove, setConfirmingRemove] = useState(false)
  const [editingNote, setEditingNote] = useState(false)
  const [noteDraft, setNoteDraft] = useState(item.note)

  return (
    <>
      {editingNote ? (
        <div className="mt-3">
          <textarea
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            rows={3}
            autoFocus
            placeholder="Your note on this — a trap, a trick, why you saved it…"
            aria-label="Your note"
            className="w-full rounded-lg border border-input bg-panel px-3 py-2 text-ui outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="mt-2 flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setNotebookItemNote(item.id, noteDraft.trim())
                setEditingNote(false)
              }}
            >
              Save note
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setNoteDraft(item.note)
                setEditingNote(false)
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : item.note ? (
        <button
          type="button"
          onClick={() => {
            setNoteDraft(item.note)
            setEditingNote(true)
          }}
          className="mt-3 block w-full cursor-pointer rounded-lg bg-overlay px-3 py-2 text-left text-meta leading-relaxed focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="font-medium text-foreground">Note: </span>
          {item.note}
        </button>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {onOpen ? (
          <Button type="button" size="sm" onClick={onOpen}>
            Open
          </Button>
        ) : null}
        {!editingNote ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setNoteDraft(item.note)
              setEditingNote(true)
            }}
          >
            <Pencil className="size-3.5" aria-hidden />{' '}
            {item.note ? 'Edit note' : 'Add note'}
          </Button>
        ) : null}
        <span className="flex-1" />
        {confirmingRemove ? (
          <>
            <span className="text-meta text-ink-2">Remove?</span>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={() => removeNotebookItem(item.id)}
            >
              Remove
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setConfirmingRemove(false)}
            >
              Keep
            </Button>
          </>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setConfirmingRemove(true)}
            aria-label="Remove from Notebook"
            className="text-ink-2 hover:text-destructive"
          >
            <Trash2 className="size-3.5" aria-hidden /> Remove
          </Button>
        )}
      </div>
    </>
  )
}
