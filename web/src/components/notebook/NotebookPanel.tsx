// web/src/components/notebook/NotebookPanel.tsx
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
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
  matchesStanding,
  notebookQuestionStats,
  NOTEBOOK_SORTS,
  sortNotebooks,
  statusByQid,
  type ChapterNotebook,
  type NotebookSort,
  type QuestionStatus,
  type StandingFilter,
} from '@/lib/notebookViews'
import { cn } from '@/lib/utils'

/* ————————————————————————————————————————————————————————————————————
 * Motion language — ONE system for the whole surface.
 *
 * The app's two easing tokens, as Motion beziers (identical numbers to
 * --ease-out-expo and --ease-sheet in index.css). Entrances carry meaning
 * and settle gently (expo-out); exits are quicker and use the sheet curve.
 * Nothing here runs per-frame: appearances are one-shot settles, so the
 * glass stays a single cheap backdrop pass (Suyash's GPU rule).
 * ———————————————————————————————————————————————————————————————————— */
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1]
const EASE_SHEET: [number, number, number, number] = [0.32, 0.72, 0, 1]

/** Entrance: fast attack, long gentle settle. */
const ENTER = { duration: 0.208, ease: EASE_OUT_EXPO }
/** Exit: shorter than the entrance (Apple's rule: exits faster). */
const EXIT = { duration: 0.12, ease: EASE_SHEET }
/** View swap between home ↔ chapter, spatially continuous. */
const SWAP_IN = { duration: 0.192, ease: EASE_OUT_EXPO }
const SWAP_OUT = { duration: 0.104, ease: EASE_SHEET }

/** The opening beat, matched to the Quizrr recording (notebook-mistakes
 *  study, 2026-12-10): their skeleton is a loading state — it replaces the
 *  shelf at once, pulses (~1.9 s cycle; the shared Skeleton pulse is 2 s),
 *  and the real page cross-fades in over it the moment it is ready.
 *  Jeeguru's chapter data is already on device, so "ready" resolves at
 *  once; this constant is only the floor that keeps the skeleton from
 *  flashing past unreadably, and the swap additionally waits until the
 *  skeleton has painted a frame. Reduced motion skips it entirely. */
const OPEN_SKELETON_MS = 600

const KIND_ICON: Record<NotebookItemKind, typeof HelpCircle> = {
  question: HelpCircle,
  passage: FileText,
  page: BookOpen,
  concept: Lightbulb,
}

/**
 * A floating glass bar's "materialise" entrance. Per Apple, glass should
 * appear by ramping its lensing, not a plain cross-fade. On the web the
 * honest, cheap proxy is a one-shot settle of the ELEMENT's own filter
 * (a short blur that resolves) plus a small travel — the static backdrop
 * refraction underneath never animates, so it stays one backdrop pass.
 * Reduced motion: appears instantly, fully resolved.
 */
function glassAppear(reduceMotion: boolean, from: 'top' | 'bottom') {
  if (reduceMotion) {
    return { initial: false as const, animate: { opacity: 1, y: 0 } }
  }
  const y = from === 'top' ? -10 : 12
  return {
    initial: { opacity: 0, y, filter: 'blur(7px)' },
    animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
    exit: { opacity: 0, y: y * 0.5, filter: 'blur(5px)', transition: EXIT },
    transition: ENTER,
  }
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
 * into one notebook per chapter (Quizrr's model, jeeguru's skin).
 *
 * Material discipline (Apple WWDC25 "Meet Liquid Glass"): glass lives ONLY
 * on the floating control plane — the title/nav bar at the top and the
 * Practice dock at the bottom — where it lenses the content scrolling
 * beneath it. Everything in the content layer (chapter cards, the stats
 * ring, question rows, the settings row, the pager) sits on solid jeeguru
 * surfaces: never glass, never glass-on-glass. Tint is spent on one place
 * only — the primary Practice action.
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
  /** Bumped on every open/cancel so a stale paint-wait can never swap. */
  const openSeq = useRef(0)
  const fadeTimer = useRef<number | null>(null)
  /** True inside an opening swap's cross-fade window (shelf → skeleton →
   *  chapter). Those swaps fade, as Quizrr's do; every other swap slides. */
  const [swapFade, setSwapFade] = useState(false)
  const reduceMotion = useReducedMotion() ?? false
  const [navDir, setNavDir] = useState<'in' | 'back'>('in')

  const panelRef = useRef<HTMLElement | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)

  const groups = useMemo(
    () => buildNotebookGroups(items, sort, query),
    [items, sort, query],
  )
  const allNotebooks = useMemo(
    () => sortNotebooks(groups.flatMap((g) => g.notebooks), sort),
    [groups, sort],
  )
  const opened = openKey ? findNotebook(groups, openKey) : null
  const openingNb = openingKey ? findNotebook(groups, openingKey) : null
  /** The skeleton overlay mirrors the notebook being opened — and, while
   *  it fades out, the chapter that has just arrived underneath it. */
  const skeletonNb = openingNb ?? opened
  const openingPagerPages = skeletonNb
    ? Math.ceil(
        skeletonNb.items.filter((i) => i.kind === 'question').length /
          PAGE_SIZE,
      )
    : 0
  const currentSort =
    NOTEBOOK_SORTS.find((s) => s.value === sort) ?? NOTEBOOK_SORTS[0]!

  // Real attempt standing for the status chips + stats ring. Attempts
  // only change outside this panel (in a drill), so recompute on open.
  const status = useMemo(
    () => (open ? statusByQid(listAttempts()) : new Map()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, items],
  )

  const cancelOpening = useCallback(() => {
    openSeq.current += 1
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current)
      openTimer.current = null
    }
    if (fadeTimer.current !== null) {
      window.clearTimeout(fadeTimer.current)
      fadeTimer.current = null
    }
    setSwapFade(false)
    setOpeningKey(null)
  }, [])

  const openNotebook = (key: string) => {
    setNavDir('in')
    if (reduceMotion) {
      // Reduced motion: instant swap, no skeleton beat.
      setOpenKey(key)
      return
    }
    // The opening, the way the recording shows it: the skeleton replaces
    // the shelf at once, pulses while the chapter gets ready, and the real
    // page cross-fades in over it. The swap waits for BOTH the minimum
    // beat and the skeleton having actually painted a frame — gated on
    // readiness, never on the timer alone.
    const seq = (openSeq.current += 1)
    setOpeningKey(key)
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    let painted = false
    let rested = false
    const swap = () => {
      if (openSeq.current !== seq || !painted || !rested) return
      setSwapFade(true)
      setOpeningKey(null)
      setOpenKey(key)
      fadeTimer.current = window.setTimeout(() => {
        fadeTimer.current = null
        setSwapFade(false)
      }, 460)
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        painted = true
        swap()
      })
    })
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null
      rested = true
      swap()
    }, OPEN_SKELETON_MS)
  }

  const backToNotebooks = useCallback(() => {
    setNavDir('back')
    cancelOpening()
    setOpenKey(null)
  }, [cancelOpening])

  const close = useCallback(() => {
    cancelOpening()
    setOpenKey(null)
    onOpenChange(false)
  }, [cancelOpening, onOpenChange])

  useEffect(
    () => () => {
      if (openTimer.current !== null) window.clearTimeout(openTimer.current)
      if (fadeTimer.current !== null) window.clearTimeout(fadeTimer.current)
    },
    [],
  )

  // Body scroll lock + Escape (predictable: Escape backs out one level,
  // then closes) + a lightweight focus trap and focus return to the opener.
  useEffect(() => {
    if (!open) return
    openerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null

    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    // Move focus into the panel on open.
    const focusFirst = window.setTimeout(() => {
      const root = panelRef.current
      if (!root) return
      const target =
        root.querySelector<HTMLElement>('[data-nb-autofocus]') ?? root
      target.focus({ preventScroll: true })
    }, 0)

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (openKey || openingKey) backToNotebooks()
        else close()
        return
      }
      if (e.key !== 'Tab') return
      // Trap Tab within the panel while it is open.
      const root = panelRef.current
      if (!root) return
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement)
      if (focusable.length === 0) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(focusFirst)
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
      // Return focus to whatever opened the panel, if it still exists.
      const opener = openerRef.current
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openKey, openingKey, backToNotebooks, close])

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

  const hasToolbar = items.length > 0 && !opened && !openingKey

  return (
    <motion.section
      ref={panelRef}
      aria-label="Notebook"
      tabIndex={-1}
      className="relative flex h-full min-h-0 flex-col bg-background text-foreground outline-none"
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0 } : { duration: 0.176, ease: EASE_SHEET }}
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* ONE relative stage. The floating glass plane (top bar, and in a
          chapter the bottom Practice dock) is absolutely positioned over a
          single scrolling content region, so the glass lenses the cards and
          rows moving beneath it. Home ↔ chapter swap happens inside. */}
      <div className="relative min-h-0 flex-1">
        <AnimatePresence
          initial={false}
          mode="wait"
          custom={{ dir: navDir, fade: Boolean(openingKey) || swapFade }}
        >
          <motion.div
            key={opened ? `nb:${opened.key}` : `home:${view}`}
            data-notebook-view-swap
            className="absolute inset-0 flex min-h-0 flex-col"
            custom={{ dir: navDir, fade: Boolean(openingKey) || swapFade }}
            variants={{
              enter: (c: { dir: string; fade: boolean }) =>
                reduceMotion || c.fade
                  ? { opacity: 0 }
                  : { opacity: 0, x: c.dir === 'in' ? 18 : -18 },
              center: { opacity: 1, x: 0 },
              exit: (c: { dir: string; fade: boolean }) =>
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.064 } }
                  : c.fade
                    ? {
                        opacity: 0,
                        transition: { duration: 0.144, ease: EASE_SHEET },
                      }
                    : {
                        opacity: 0,
                        x: c.dir === 'in' ? -12 : 12,
                        transition: SWAP_OUT,
                      },
            }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={
              openingKey || swapFade
                ? { duration: 0.176, ease: EASE_OUT_EXPO }
                : SWAP_IN
            }
          >
            {opened ? (
              <ChapterNotebookView
                notebook={opened}
                status={status}
                autoStartTimer={prefs.autoStartTimer}
                onAutoStartTimerChange={setAutoStartTimer}
                onBack={backToNotebooks}
                onClose={close}
                onOpenItem={openItem}
                onPractice={practice}
                reduceMotion={reduceMotion}
              />
            ) : (
              <>
                <FloatingTopBar reduceMotion={reduceMotion}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-highlight/12 text-highlight">
                    <NotebookText className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-ui font-semibold leading-tight">
                      Notebook
                    </h2>
                    <p className="truncate text-meta text-ink-2">
                      {items.length > 0
                        ? `${items.length} saved ${items.length === 1 ? 'item' : 'items'}, filed by chapter`
                        : 'Everything you bookmarked, filed by chapter.'}
                    </p>
                  </div>
                  <GlassIconButton
                    data-nb-autofocus
                    onClick={close}
                    aria-label="Close Notebook"
                    reduceMotion={reduceMotion}
                  >
                    <X className="size-5" aria-hidden />
                  </GlassIconButton>
                </FloatingTopBar>

                {/* Top clearance: the floating bar's bottom edge sits at
                    78 (12 top offset + 66 tall). Content starts at 88 with
                    the toolbar so the two bars keep a visible 10px
                    separation instead of touching (was 76 — the toolbar
                    overlapped the bar by 2px). The chapter view and its
                    skeleton mirror the same 88. */}
                <div
                  className="nb-content-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-10 sm:px-5"
                  style={{ paddingTop: hasToolbar ? 88 : 80 }}
                >
                  <div className="mx-auto w-full max-w-6xl">
                    {items.length > 0 ? (
                      <HomeToolbar
                        view={view}
                        onView={(v) => {
                          setNavDir(v === 'chapters' ? 'in' : 'back')
                          setView(v)
                        }}
                        query={query}
                        onQuery={setQuery}
                        sort={sort}
                        onSort={setSort}
                        currentSortLabel={currentSort.label}
                      />
                    ) : null}

                    {items.length === 0 ? (
                      <EmptyState />
                    ) : groups.length === 0 ? (
                      <p className="py-10 text-center text-meta text-ink-2">
                        No notebooks found for “{query}”.
                      </p>
                    ) : view === 'mine' ? (
                      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                        {allNotebooks.map((nb, i) => (
                          <NotebookCard
                            key={nb.key}
                            notebook={nb}
                            index={i}
                            showSubject
                            reduceMotion={reduceMotion}
                            onOpen={() => openNotebook(nb.key)}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="mt-4 flex flex-col gap-6">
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
                                  reduceMotion={reduceMotion}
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

        {/* The opening skeleton is a veil, not a view: it fades in over
            the shelf the instant a card is tapped (the shelf itself never
            leaves), holds while the chapter gets ready, then lifts —
            cross-fading away over the arrived chapter, whose own swap
            happens underneath it. This is the shape of the Quizrr
            recording: skeleton as a loading state, content materialising
            through it, never a staged slide. */}
        {openingKey || swapFade ? (
          <motion.div
            aria-hidden="true"
            data-notebook-opening-veil
            className="pointer-events-none absolute inset-0 z-20 flex min-h-0 flex-col bg-background"
            initial={{ opacity: 0 }}
            animate={{ opacity: openingKey ? 1 : 0 }}
            transition={{
              duration: openingKey ? 0.12 : 0.28,
              ease: EASE_OUT_EXPO,
            }}
          >
            <FloatingTopBar reduceMotion={reduceMotion}>
              <Skeleton className="size-9 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-40 max-w-full" />
                <Skeleton className="h-2.5 w-24 max-w-full" />
              </div>
              <Skeleton className="size-9 shrink-0 rounded-full" />
            </FloatingTopBar>
            <ChapterSkeleton
              pagerPages={
                openingPagerPages > 1
                  ? pageWindow(1, openingPagerPages).length
                  : 0
              }
            />
          </motion.div>
        ) : null}
      </div>
    </motion.section>
  )
}

/* ————————————————————————————————————————————————————————————————————
 * Floating glass plane — top bar.
 *
 * A single floating control bar on the glass plane. It carries .glass-surface
 * (Regular variant: adaptive, legible over anything), rounded concentric with
 * the screen, and materialises by ramping its own filter (glassAppear) rather
 * than a flat fade. It is the ONLY wide glass in the view; content scrolls
 * beneath it so the rim bend has something real to lens.
 * ———————————————————————————————————————————————————————————————————— */
function FloatingTopBar({
  children,
  reduceMotion,
}: {
  children: React.ReactNode
  reduceMotion: boolean
}) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center px-3 pt-3 sm:px-5">
      <motion.div
        {...glassAppear(reduceMotion, 'top')}
        className="glass-surface glass-shape-lg pointer-events-auto flex w-full max-w-4xl items-center gap-3 rounded-[1.25rem] px-3 py-2.5"
      >
        {children}
      </motion.div>
    </div>
  )
}

/**
 * A control that lives ON the glass plane. It is NOT its own glass layer
 * (never glass-on-glass): at rest it is a quiet transparent hit area; on
 * touch it lights from within (a vibrancy fill) and gives a small gel flex.
 * Reduced motion drops the flex.
 */
function GlassIconButton({
  children,
  reduceMotion,
  className,
  ...rest
}: {
  children: React.ReactNode
  reduceMotion: boolean
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <motion.button
      type="button"
      whileTap={reduceMotion ? undefined : { scale: 0.94 }}
      transition={{ duration: 0.096, ease: EASE_OUT_EXPO }}
      className={cn(
        'grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-foreground transition-colors hover:bg-[color-mix(in_oklab,var(--text-1)_12%,transparent)] active:bg-[color-mix(in_oklab,var(--text-1)_18%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        className,
      )}
      {...(rest as React.ComponentProps<typeof motion.button>)}
    >
      {children}
    </motion.button>
  )
}

/* ———————————————————————————————————————————————————————————————————— */

function HomeToolbar({
  view,
  onView,
  query,
  onQuery,
  sort,
  onSort,
  currentSortLabel,
}: {
  view: NotebookViewMode
  onView: (v: NotebookViewMode) => void
  query: string
  onQuery: (v: string) => void
  sort: NotebookSort
  onSort: (v: NotebookSort) => void
  currentSortLabel: string
}) {
  // Content-layer chrome (solid surfaces, not glass): the view segmented
  // control, search, and sort. Feedback stays next to its control.
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        role="group"
        aria-label="Notebook view"
        className="flex rounded-xl border border-border bg-raised p-0.5"
      >
        {([
          { v: 'mine', label: 'My Notebooks' },
          { v: 'chapters', label: 'Chapter-wise' },
        ] as const).map(({ v, label }) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => onView(v)}
            className={cn(
              'min-h-11 cursor-pointer rounded-lg px-3.5 text-meta font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
              view === v
                ? 'bg-highlight text-on-highlight'
                : 'text-ink-2 hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <label className="relative min-w-40 flex-1">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-2"
          aria-hidden
        />
        <input
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Search Notebook"
          aria-label="Search Notebook"
          className="h-11 w-full rounded-xl border border-input bg-raised pl-9 pr-3 text-ui outline-none transition-shadow placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="outline"
              aria-label={`Sort notebooks: ${currentSortLabel}`}
              className="h-11 shrink-0 justify-between rounded-xl bg-raised px-3 text-meta font-normal"
            />
          }
        >
          <span className="whitespace-nowrap">{currentSortLabel}</span>
          <ChevronDown className="text-ink-2" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {NOTEBOOK_SORTS.map((s) => {
            const active = s.value === sort
            return (
              <DropdownMenuItem
                key={s.value}
                onClick={() => onSort(s.value)}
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
  )
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-24 text-center">
      <span className="grid size-14 place-items-center rounded-2xl border border-border bg-raised">
        <Bookmark className="size-6 text-ink-2" aria-hidden />
      </span>
      <p className="mt-1 text-ui font-medium">No notebooks yet</p>
      <p className="max-w-64 text-meta leading-relaxed text-ink-2">
        Tap the bookmark on any question, passage, notes page or concept card —
        it lands here, filed under its chapter.
      </p>
    </div>
  )
}

function NotebookCard({
  notebook,
  index = 0,
  showSubject = false,
  reduceMotion,
  onOpen,
}: {
  notebook: ChapterNotebook
  index?: number
  showSubject?: boolean
  reduceMotion: boolean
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
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduceMotion
          ? { duration: 0 }
          : {
              duration: 0.16,
              ease: EASE_OUT_EXPO,
              delay: Math.min(index, 8) * 0.03,
            }
      }
      whileTap={reduceMotion ? undefined : { scale: 0.98 }}
      className="flex min-h-32 cursor-pointer flex-col rounded-2xl border border-border bg-raised p-4 text-left transition-colors hover:border-border-strong hover:bg-overlay focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {showSubject ? (
        <span className="text-meta font-semibold uppercase tracking-wide text-ink-2">
          {notebook.subject}
        </span>
      ) : null}
      <span className="mt-0.5 line-clamp-2 text-ui font-semibold leading-snug">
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

const STATUS_LABEL: Record<QuestionStatus, string> = {
  correct: 'Correct',
  partial: 'Partially correct',
  wrong: 'Wrong',
  unscored: 'Attempted (unscored)',
  none: 'Not attempted',
}

const STATUS_CHIP_CLASS: Record<QuestionStatus, string> = {
  correct: 'border-success/40 bg-success/10 text-success',
  partial: 'border-success/40 bg-success/10 text-success',
  wrong: 'border-error/40 bg-error/10 text-error',
  unscored: 'border-border-strong bg-overlay text-ink-2',
  none: 'border-border bg-transparent text-ink-2',
}

function ChapterNotebookView({
  notebook,
  status,
  autoStartTimer,
  onAutoStartTimerChange,
  onBack,
  onClose,
  onOpenItem,
  onPractice,
  reduceMotion,
}: {
  notebook: ChapterNotebook
  status: Map<string, QuestionStatus>
  autoStartTimer: boolean
  onAutoStartTimerChange: (value: boolean) => void
  onBack: () => void
  onClose: () => void
  onOpenItem: (item: NotebookItem) => void
  onPractice: (qids: string[], startIndex: number, title: string) => void
  reduceMotion: boolean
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
        : questions.filter((i) => matchesStanding(statusOf(i), filter)),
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
  const showDock = filtered.length > 0

  return (
    <>
      <FloatingTopBar reduceMotion={reduceMotion}>
        <GlassIconButton
          data-nb-autofocus
          onClick={onBack}
          aria-label="Back to notebooks"
          reduceMotion={reduceMotion}
        >
          <ArrowLeft className="size-5" aria-hidden />
        </GlassIconButton>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-ui font-semibold leading-tight">
            {notebook.chapter}
          </h3>
          <p className="truncate text-meta text-ink-2">
            {notebook.subject} · {stats.total}{' '}
            {stats.total === 1 ? 'question' : 'questions'}
          </p>
        </div>
        <GlassIconButton
          onClick={onClose}
          aria-label="Close Notebook"
          reduceMotion={reduceMotion}
        >
          <X className="size-5" aria-hidden />
        </GlassIconButton>
      </FloatingTopBar>

      <div
        className="nb-content-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6"
        style={{ paddingTop: 88, paddingBottom: showDock ? 104 : 40 }}
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
          {stats.total > 0 ? (
            <>
              {/* Stats card — CONTENT, solid surface, never glass. */}
              <div className="flex flex-wrap items-center gap-5 rounded-2xl border border-border bg-raised p-4 sm:p-5">
                <StatsRing stats={stats} reduceMotion={reduceMotion} />
                <ul className="flex min-w-52 flex-1 flex-col gap-2">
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
                    colour="var(--border-strong)"
                    label="Not attempted"
                    count={stats.notAttempted}
                    total={stats.total}
                  />
                </ul>
              </div>

              {/* Filter chips. */}
              <div
                role="group"
                aria-label="Filter questions by your standing"
                className="flex flex-wrap gap-1.5"
              >
                {filterTabs.map((t) => (
                  <motion.button
                    key={t.value}
                    type="button"
                    aria-pressed={filter === t.value}
                    whileTap={reduceMotion ? undefined : { scale: 0.97 }}
                    onClick={() => {
                      setFilter(t.value)
                      setPage(0)
                    }}
                    className={cn(
                      'min-h-10 cursor-pointer rounded-full border px-3.5 text-meta font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                      filter === t.value
                        ? 'border-highlight bg-highlight/12 text-foreground'
                        : 'border-border bg-raised text-ink-2 hover:text-foreground',
                    )}
                  >
                    {t.label} ({t.count})
                  </motion.button>
                ))}
              </div>

              {/* Practice Mode Settings — CONTENT row, solid surface. The
                  Auto-start toggle is the app's SHARED Apple-style switch,
                  imported from @/components/ui/switch. No custom toggle. */}
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-border bg-raised px-3.5 py-2.5">
                <Switch
                  checked={autoStartTimer}
                  onCheckedChange={(v) => onAutoStartTimerChange(Boolean(v))}
                  aria-label="Auto-start Timer"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-ui font-medium leading-tight">
                    Auto-start Timer
                  </span>
                  <span className="mt-0.5 block text-meta leading-tight text-ink-2">
                    Start timer automatically when opening a question
                  </span>
                </span>
              </label>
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
                      reduceMotion={reduceMotion}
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
                      className="min-h-11 rounded-xl"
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
                          'min-h-11 min-w-11 cursor-pointer rounded-xl border text-meta font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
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
                      className="min-h-11 rounded-xl"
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
                  <SavedItemRow
                    key={item.id}
                    item={item}
                    onOpenItem={onOpenItem}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>

      {/* Floating Practice dock — the plane's second floating element (not
          stacked on the top bar, so no glass-on-glass). Wide bar → the
          -lg lens map. Tint is spent HERE and nowhere else: the primary
          Practice action is the one tinted control in the surface. */}
      {showDock ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-3 pb-3 sm:px-5">
          <motion.div
            {...glassAppear(reduceMotion, 'bottom')}
            className="glass-surface-strong glass-shape-lg pointer-events-auto flex w-full max-w-2xl items-center gap-3 rounded-[1.25rem] px-3 py-2.5"
          >
            <p className="min-w-0 flex-1 pl-1 text-meta leading-tight text-ink-2">
              <span className="block font-medium text-foreground">
                {filter === 'all'
                  ? 'All bookmarked questions'
                  : (filterTabs.find((t) => t.value === filter)?.label ??
                    'Filtered')}
              </span>
              {filtered.length} {filtered.length === 1 ? 'question' : 'questions'}{' '}
              in this set
            </p>
            <motion.div whileTap={reduceMotion ? undefined : { scale: 0.98 }}>
              <Button
                type="button"
                size="lg"
                className="min-h-11 shrink-0 rounded-xl"
                onClick={() =>
                  onPractice(filtered.map((i) => i.qid!), 0, practiceTitle)
                }
              >
                Practice these {filtered.length}
              </Button>
            </motion.div>
          </motion.div>
        </div>
      ) : null}
    </>
  )
}

/** The chapter page's skeleton — shown for the opening beat when a chapter
 *  card is tapped. It mirrors ChapterNotebookView's real content layout
 *  EXACTLY (stats card with ring + legend, filter chips, settings row,
 *  question rows, page pills) so when the real page materialises over it,
 *  nothing jumps. The top bar skeleton is rendered by the caller. */
function ChapterSkeleton({ pagerPages = 0 }: { pagerPages?: number }) {
  return (
    <div
      className="nb-content-scroll min-h-0 flex-1 overflow-hidden px-4 sm:px-6"
      style={{ paddingTop: 88, paddingBottom: 104 }}
      aria-hidden="true"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        <div className="flex flex-wrap items-center gap-5 rounded-2xl border border-border bg-raised p-4 sm:p-5">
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
                <Skeleton className="h-3.5 w-14" />
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Skeleton className="h-10 w-16 rounded-full" />
          <Skeleton className="h-10 w-40 max-w-full rounded-full" />
          <Skeleton className="h-10 w-36 max-w-full rounded-full" />
          <Skeleton className="h-10 w-32 max-w-full rounded-full" />
        </div>
        <Skeleton className="h-16 w-full rounded-xl" />
        <ul className="flex flex-col gap-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <li
              key={i}
              className="rounded-2xl border border-border bg-raised p-4"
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
        {pagerPages > 0 ? (
          <div className="flex items-center justify-center gap-1.5">
            <Skeleton className="h-11 w-20 shrink-0 rounded-xl" />
            {Array.from({ length: pagerPages }, (_, i) => (
              <Skeleton key={i} className="size-11 shrink-0 rounded-xl" />
            ))}
            <Skeleton className="h-11 w-20 shrink-0 rounded-xl" />
          </div>
        ) : null}
      </div>
    </div>
  )
}

function StatsRing({
  stats,
  reduceMotion,
}: {
  stats: ReturnType<typeof notebookQuestionStats>
  reduceMotion: boolean
}) {
  const segments: { fraction: number; colour: string }[] = [
    { fraction: stats.correct / stats.total, colour: 'var(--success-text)' },
    { fraction: stats.wrong / stats.total, colour: 'var(--error-text)' },
    ...(stats.unscored > 0
      ? [{ fraction: stats.unscored / stats.total, colour: 'var(--ink-3)' }]
      : []),
    { fraction: stats.notAttempted / stats.total, colour: 'var(--border-strong)' },
  ]
  const r = 52
  const c = 2 * Math.PI * r
  // The ring DRAWS itself when the chapter page arrives: a mask sweep
  // reveals the segments clockwise from the top over ~750ms on the app's
  // ease-out curve. Reduced motion: fully drawn at first paint.
  const maskId = `nb-ring-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const drawProgress = useMotionValue(reduceMotion ? 1 : 0)
  const sweepOffset = useTransform(drawProgress, (p) => c * (1 - p))
  useEffect(() => {
    if (reduceMotion) {
      drawProgress.set(1)
      return
    }
    const controls = animate(drawProgress, 1, {
      duration: 0.6,
      ease: EASE_OUT_EXPO,
      delay: 0.08,
    })
    return () => controls.stop()
  }, [drawProgress, reduceMotion])
  let offset = 0
  return (
    <div
      className="relative size-28 shrink-0"
      role="img"
      aria-label={
        `Attempted correct ${stats.correct} of ${stats.total}, ` +
        `attempted wrong ${stats.wrong}, ` +
        (stats.unscored > 0 ? `attempted unscored ${stats.unscored}, ` : '') +
        `not attempted ${stats.notAttempted}`
      }
    >
      <svg viewBox="0 0 120 120" className="size-full -rotate-90">
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke="var(--border)"
          strokeWidth="12"
          opacity={0.4}
        />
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
  reduceMotion,
  onPractice,
}: {
  item: NotebookItem
  number: number
  status: QuestionStatus
  chapter: string
  reduceMotion: boolean
  onPractice: () => void
}) {
  return (
    <motion.li
      whileTap={reduceMotion ? undefined : { scale: 0.995 }}
      className="rounded-2xl border border-border bg-raised p-4 transition-colors hover:border-border-strong"
    >
      <button
        type="button"
        onClick={onPractice}
        aria-label={`Practise question ${number}: ${item.title}`}
        className="block w-full cursor-pointer rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
    </motion.li>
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
    <li className="rounded-2xl border border-border bg-raised p-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-highlight/12 text-highlight">
          <Icon className="size-5" aria-hidden />
        </span>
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
            className="w-full rounded-xl border border-input bg-panel px-3 py-2 text-ui outline-none placeholder:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring"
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
          className="mt-3 block w-full cursor-pointer rounded-xl bg-overlay px-3 py-2 text-left text-meta leading-relaxed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="font-medium text-foreground">Note: </span>
          {item.note}
        </button>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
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
