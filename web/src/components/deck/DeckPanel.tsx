import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  Loader2,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react'
import { cn } from 'cn'

import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { DiagramFigure } from '@/components/shell/DiagramFigure'
import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer } from '@/lib/answerPipeline'
import {
  DiagramViewerProvider,
  useHasDiagramViewer,
  type DiagramSlide,
} from '@/lib/diagramViewer'
import {
  gradeCard,
  loadDeck,
  previewInterval,
  removeCard,
  useDeckDue,
  useDeckSnapshot,
} from '@/lib/deckStore'
import {
  DECK_GRADES,
  type DeckCard,
  type DeckCardId,
  type DeckSnapshot,
} from '@/lib/deckTypes'
import {
  buildDeckView,
  type DeckGroup,
  type DeckSortMode,
  type DeckViewMode,
} from '@/lib/deckViews'

export interface DeckPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

type LoadState =
  | { tag: 'idle' }
  | { tag: 'loading' }
  | { tag: 'ready'; snapshot: DeckSnapshot }
  | { tag: 'error'; message: string }

type ToastState = { tone: 'ok' | 'err'; text: string } | null

function asErrorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function sourceLine(card: DeckCard): string | null {
  if (!card.file) return null
  return card.page == null ? card.file : `${card.file} · p.${card.page}`
}

function dueState(card: DeckCard): string {
  const today = new Date().toISOString().slice(0, 10)
  if (card.due <= today) return 'due now'
  return `due ${card.due}`
}

function short(text: string, len = 96): string {
  const t = text.trim().replace(/\s+/g, ' ')
  return t.length > len ? `${t.slice(0, len - 1)}…` : t
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

function diagramSrc(card: DeckCard): string | null {
  const d = card.diagram?.trim()
  if (!d) return null
  if (/^https?:\/\//i.test(d) || d.startsWith('/')) return d
  return `/${d}`
}

function slideFor(card: DeckCard): DiagramSlide | null {
  const src = diagramSrc(card)
  if (!src) return null
  return {
    src,
    alt: `Diagram for ${card.topic || card.question.slice(0, 48) || 'Doubt Deck card'}`,
    title: sourceLine(card) ?? undefined,
    description: card.topic ?? 'Scanned from your notes.',
  }
}

function RichText({ text, card }: { text: string; card?: DeckCard }) {
  const passages = useMemo(
    () =>
      card?.file
        ? [
            {
              file: card.file,
              page: card.page ?? 0,
              topic: card.topic ?? undefined,
              text: '',
            },
          ]
        : [],
    [card?.file, card?.page, card?.topic],
  )
  const prepared = useMemo(() => prepareAnswer(text, passages), [text, passages])
  const openedKeys = useMemo(() => new Set<string>(), [])
  return (
    <AnswerBody
      prepared={prepared}
      passages={passages}
      openedKeys={openedKeys}
      onOpenCitation={() => undefined}
    />
  )
}

function BrokenSafeDiagram({ card }: { card: DeckCard }) {
  const [broken, setBroken] = useState(false)
  const slide = useMemo(() => slideFor(card), [card])
  if (!slide || broken) return null
  return (
    <div className="mt-4" data-testid="deck-diagram-wrap">
      <img
        src={slide.src}
        alt=""
        aria-hidden="true"
        className="hidden"
        onError={() => setBroken(true)}
      />
      <DiagramFigure
        slide={slide}
        caption="Tap to open the source diagram."
        plateClassName="bg-white p-1.5"
        imgClassName="max-h-56 object-contain"
      />
    </div>
  )
}

function StatHeader({ snapshot, remaining }: { snapshot: DeckSnapshot; remaining: DeckCard[] }) {
  const due = remaining.length
  const fresh = remaining.filter((c) => (c.reps || 0) === 0).length
  const mins = Math.max(1, Math.round(due * 0.5))
  return (
    <div className="rounded-lg border border-border bg-panel px-3 py-2">
      <p className="text-ui font-medium text-foreground" data-testid="deck-head-line">
        {due ? `${due} due · ${fresh} new · ~${mins} min` : 'Nothing due'}
      </p>
      <p className="mt-1 text-meta text-ink-2" data-testid="deck-stats">
        {snapshot.stats.total} total · {snapshot.stats.due_today} due today ·{' '}
        {snapshot.stats.mature} mature · {snapshot.stats.lapses} lapses
      </p>
    </div>
  )
}

const VIEW_TABS: [DeckViewMode, string][] = [
  ['list', 'Due queue'],
  ['chapter', 'Chapter'],
  ['test', 'Test'],
]
const SORTS: [DeckSortMode, string][] = [
  ['newest', 'Newest'],
  ['chapter', 'Chapter A–Z'],
  ['revised', 'Most revised'],
]

function ViewControls(p: {
  mode: DeckViewMode
  sort: DeckSortMode
  query: string
  onMode: (m: DeckViewMode) => void
  onSort: (s: DeckSortMode) => void
  onQuery: (q: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex gap-1 rounded-lg border border-border bg-panel p-1" role="tablist" data-testid="deck-view-tabs">
        {VIEW_TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={p.mode === key}
            onClick={() => p.onMode(key)}
            data-view={key}
            className={cn(
              'min-h-9 whitespace-nowrap rounded-md px-2.5 text-meta font-medium transition-colors duration-state',
              p.mode === key ? 'bg-raised text-foreground' : 'text-ink-2 hover:bg-raised/70',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <select
        value={p.sort}
        onChange={(e) => p.onSort(e.target.value as DeckSortMode)}
        aria-label="Sort cards"
        data-testid="deck-sort"
        className="min-h-9 rounded-lg border border-border bg-panel px-2 text-body text-foreground md:text-meta"
      >
        {SORTS.map(([key, label]) => (
          <option key={key} value={key}>{label}</option>
        ))}
      </select>
      <input
        type="search"
        value={p.query}
        onChange={(e) => p.onQuery(e.target.value)}
        placeholder="Search questions or chapters"
        aria-label="Search the deck"
        data-testid="deck-search"
        className="min-h-11 w-full basis-full rounded-lg border border-border bg-panel px-2.5 text-body text-foreground placeholder:text-ink-3 md:text-meta"
      />
    </div>
  )
}

function DueList({
  cards,
  activeId,
  onPick,
  title = 'Due queue',
}: {
  cards: DeckCard[]
  activeId?: DeckCardId
  onPick: (id: DeckCardId) => void
  title?: string
}) {
  if (cards.length === 0) return null
  return (
    <div className="rounded-lg border border-border bg-panel" data-testid="deck-list">
      <div className="border-b border-border px-3 py-2 text-meta font-medium text-ink-2">
        {title}
      </div>
      <ul className="max-h-44 overflow-y-auto p-1">
        {cards.map((card) => {
          const active = activeId === card.id
          return (
            <li key={card.id}>
              <button
                type="button"
                onClick={() => onPick(card.id)}
                className={cn(
                  'flex min-h-11 w-full min-w-0 flex-col rounded-md px-2 py-2 text-left transition-colors duration-state',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  active ? 'bg-raised text-foreground' : 'hover:bg-raised/70',
                )}
                aria-current={active ? 'true' : undefined}
                data-card-id={card.id}
              >
                <span className="truncate text-ui font-medium">
                  {short(card.question, 88)}
                </span>
                <span className="mt-0.5 flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 text-meta text-ink-3">
                  {card.topic && <span>{card.topic}</span>}
                  {sourceLine(card) && <span>{sourceLine(card)}</span>}
                  <span>{dueState(card)}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function GroupedDueList({
  groups,
  activeId,
  onPick,
}: {
  groups: DeckGroup[]
  activeId?: DeckCardId
  onPick: (id: DeckCardId) => void
}) {
  return (
    <div className="space-y-2" aria-label="Grouped deck cards">
      {groups.map((group) => (
        <section key={group.key} data-testid="deck-group" data-group={group.key}>
          <DueList
            cards={group.cards}
            activeId={activeId}
            onPick={onPick}
            title={`${group.key} · ${plural(group.cards.length, 'card')}`}
          />
        </section>
      ))}
    </div>
  )
}

function NoSearchResults({ query }: { query: string }) {
  return (
    <div className="rounded-lg border border-border bg-panel px-4 py-5 text-center" data-testid="deck-search-empty">
      <p className="text-ui font-medium text-foreground">No matching cards</p>
      <p className="mt-1 text-meta text-ink-2">Nothing matched “{query.trim()}”.</p>
    </div>
  )
}

function EmptyState({ cleared, reviewed }: { cleared: boolean; reviewed: number }) {
  return (
    <div
      className="rounded-xl border border-border bg-panel px-4 py-8 text-center"
      data-testid={cleared ? 'deck-cleared' : 'deck-empty'}
    >
      {cleared ? (
        <CheckCircle2 className="mx-auto size-9 text-success-text" />
      ) : (
        <RotateCcw className="mx-auto size-9 text-highlight" />
      )}
      <h3 className="mt-3 font-heading text-base font-medium text-foreground">
        {cleared ? 'Queue cleared' : 'Nothing due right now'}
      </h3>
      <p className="mt-2 text-ui text-ink-2">
        {cleared
          ? `${plural(reviewed, 'card')} reviewed.`
          : 'Cards arrive here when you save an answer or miss a PYQ.'}
      </p>
      {!cleared && (
        <p className="mt-1 text-ui text-ink-2">
          They come back at growing gaps until they stick.
        </p>
      )}
    </div>
  )
}

function LoadingState() {
  return (
    <div className="space-y-3" data-testid="deck-loading">
      <Skeleton className="h-14 w-full rounded-lg" />
      <Skeleton className="h-28 w-full rounded-lg" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  )
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-xl border border-border-strong bg-panel px-4 py-5" data-testid="deck-error">
      <div className="flex items-start gap-3">
        <XCircle className="mt-0.5 size-5 shrink-0 text-error-text" />
        <div className="min-w-0">
          <h3 className="font-heading text-base font-medium text-foreground">
            Couldn’t load the Doubt Deck
          </h3>
          <p className="mt-1 text-ui text-ink-2">{message}</p>
          <Button type="button" variant="secondary" className="mt-3" onClick={onRetry}>
            Retry
          </Button>
        </div>
      </div>
    </div>
  )
}

function FlashCard({
  card,
  index,
  total,
  revealed,
  grading,
  removing,
  confirmRemove,
  onReveal,
  onGrade,
  onRemoveIntent,
  onRemoveCancel,
  onRemoveConfirm,
}: {
  card: DeckCard
  index: number
  total: number
  revealed: boolean
  grading: boolean
  removing: boolean
  confirmRemove: boolean
  onReveal: () => void
  onGrade: (score: number) => void
  onRemoveIntent: () => void
  onRemoveCancel: () => void
  onRemoveConfirm: () => void
}) {
  const pct = total <= 0 ? 0 : Math.round(((index + 1) / total) * 100)
  const src = sourceLine(card)

  return (
    <article
      className="rounded-xl border border-border bg-panel p-3 sm:p-4"
      data-testid="deck-flashcard"
      data-card-id={card.id}
    >
      <div className="flex items-center justify-between gap-3 text-meta text-ink-2">
        <span data-testid="deck-progress-count">
          {index + 1} of {total}
        </span>
        <span>{dueState(card)}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden="true">
        <div className="h-full rounded-full bg-highlight" style={{ width: `${pct}%` }} />
      </div>

      <div className="mt-4 rounded-lg bg-raised/70 p-3" data-testid="deck-question">
        <RichText text={card.question} card={card} />
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5 text-meta">
        {card.topic && (
          <span className="rounded-full border border-border bg-background px-2 py-1 text-ink-2">
            {card.topic}
          </span>
        )}
        {src && (
          <span className="rounded-full border border-border bg-background px-2 py-1 text-ink-2">
            {src}
          </span>
        )}
        <span className="rounded-full border border-border bg-background px-2 py-1 text-ink-2">
          reps {card.reps}
        </span>
      </div>

      <BrokenSafeDiagram card={card} />

      <div className="mt-4 flex flex-wrap gap-2">
        {!revealed && (
          <Button
            type="button"
            size="lg"
            onClick={onReveal}
            className="min-h-11"
            data-testid="deck-show-answer"
          >
            Show answer
          </Button>
        )}
        {!confirmRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="lg"
            onClick={onRemoveIntent}
            className="min-h-11 text-ink-2"
            aria-label="Remove this card from the Doubt Deck"
          >
            <Trash2 className="size-4" />
            Remove
          </Button>
        ) : (
          <div className="flex flex-wrap gap-2 rounded-lg border border-border-strong bg-background p-1.5">
            <Button
              type="button"
              variant="destructive"
              size="lg"
              onClick={onRemoveConfirm}
              disabled={removing}
              className="min-h-11"
              data-testid="deck-remove-confirm"
            >
              {removing && <Loader2 className="size-4 animate-spin" />}
              Delete card
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="lg"
              onClick={onRemoveCancel}
              className="min-h-11"
            >
              Keep it
            </Button>
          </div>
        )}
      </div>

      {revealed && (
        <div className="mt-5 border-t border-border pt-4" data-testid="deck-answer">
          <div className="rounded-lg bg-background p-3">
            <RichText text={card.answer || '—'} card={card} />
          </div>
          {src && (
            <p className="mt-2 text-meta text-ink-2" data-testid="deck-source-line">
              Source: {src}
            </p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="deck-grade-row">
            {DECK_GRADES.map((grade) => {
              const days = previewInterval(card, grade.score)
              return (
                <Button
                  key={grade.score}
                  type="button"
                  variant={grade.score === 4 ? 'default' : 'secondary'}
                  onClick={() => onGrade(grade.score)}
                  disabled={grading}
                  className="min-h-11 flex-col gap-0.5 py-1 leading-tight"
                  title={`Shortcut: ${grade.key}`}
                  aria-label={`${grade.label}, schedule in ${days} ${days === 1 ? 'day' : 'days'}`}
                  data-grade={grade.label}
                >
                  <span>{grade.label} ({grade.score})</span>
                  <span className="text-[11px] opacity-80">in {days}d</span>
                </Button>
              )
            })}
          </div>
        </div>
      )}
    </article>
  )
}

function DeckPanelInner({ open, onOpenChange }: DeckPanelProps) {
  const [state, setState] = useState<LoadState>({ tag: 'idle' })
  const [queue, setQueue] = useState<DeckCard[]>([])
  const [idx, setIdx] = useState(0)
  /** The live deck snapshot: the store is the one source of truth, so a
   *  card saved while this panel is open reaches the list without a
   *  close-and-reopen (the panel used to keep a frozen copy from its own
   *  load and never heard about the save). */
  const storeSnapshot = useDeckSnapshot()
  /** The header count, from the same live store as the badge. */
  const deckDue = useDeckDue()
  const [revealed, setRevealed] = useState(false)
  const [grading, setGrading] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [reviewed, setReviewed] = useState(0)
  const [toast, setToast] = useState<ToastState>(null)
  const [cleared, setCleared] = useState(false)
  const [mode, setMode] = useState<DeckViewMode>('list')
  const [sort, setSort] = useState<DeckSortMode>('newest')
  const [query, setQuery] = useState('')
  const view = useMemo(
    () => (
      mode === 'list' && sort === 'newest' && !query.trim()
        ? null
        : buildDeckView(queue, mode, sort, query)
    ),
    [queue, mode, sort, query],
  )

  const load = useCallback(async () => {
    setState({ tag: 'loading' })
    setToast(null)
    try {
      const snapshot = await loadDeck()
      setState({ tag: 'ready', snapshot })
      setQueue(snapshot.due)
      setIdx(0)
      setRevealed(false)
      setConfirmRemove(false)
      setCleared(false)
      setReviewed(0)
    } catch (e) {
      setState({ tag: 'error', message: asErrorMessage(e) })
    }
  }, [])

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  // Keep the open panel in step with the live store: a save (or a grade /
  // remove from another surface) that lands while the panel is open must
  // reach the list and the stats, not wait for the next open. The review
  // position follows the same card by id, so a card arriving mid-review
  // never moves the card under the student's finger; graded and removed
  // cards are already out of the store's due list, so they never come back.
  useEffect(() => {
    if (!open || state.tag !== 'ready' || !storeSnapshot) return
    const next = storeSnapshot
    const prevSnap = state.snapshot
    const sameQueue =
      queue.length === next.due.length &&
      queue.every((c, i) => c.id === next.due[i].id)
    const sameStats =
      prevSnap.stats.total === next.stats.total &&
      prevSnap.stats.due_today === next.stats.due_today &&
      prevSnap.stats.mature === next.stats.mature &&
      prevSnap.stats.lapses === next.stats.lapses
    if (sameQueue && sameStats) return
    const activeId = queue[idx]?.id
    setState({ tag: 'ready', snapshot: next })
    if (!sameQueue) {
      setQueue(next.due)
      if (activeId !== undefined) {
        const at = next.due.findIndex((c) => c.id === activeId)
        if (at >= 0) setIdx(at)
        else {
          setIdx(Math.min(idx, Math.max(0, next.due.length - 1)))
          setRevealed(false)
          setConfirmRemove(false)
        }
      } else {
        setIdx(0)
      }
      if (next.due.length > 0) setCleared(false)
    }
  }, [storeSnapshot, open, state, queue, idx])

  useEffect(() => {
    if (!toast) return undefined
    const t = window.setTimeout(() => setToast(null), 3000)
    return () => window.clearTimeout(t)
  }, [toast])

  const active = queue[idx]

  const doGrade = useCallback(
    async (score: number) => {
      if (!active || grading) return
      setGrading(true)
      try {
        const res = await gradeCard(active.id, score)
        const interval = res.interval
        setToast({
          tone: 'ok',
          text: `Next review in ${interval} ${interval === 1 ? 'day' : 'days'}`,
        })
        setReviewed((n) => n + 1)
        setQueue((prev) => {
          const next = prev.filter((c) => c.id !== active.id)
          if (next.length === 0) setCleared(true)
          setIdx((old) => Math.min(old, Math.max(0, next.length - 1)))
          return next
        })
        // Keep the header stats in step with the queue: the graded card is
        // rescheduled at least a day out, so it leaves today's due count
        // (total is unchanged — the card still exists). Mirrors doRemove.
        setState((prev) =>
          prev.tag === 'ready'
            ? {
                tag: 'ready',
                snapshot: {
                  ...prev.snapshot,
                  due: prev.snapshot.due.filter((c) => c.id !== active.id),
                  stats: {
                    ...prev.snapshot.stats,
                    due_today: Math.max(0, prev.snapshot.stats.due_today - 1),
                  },
                },
              }
            : prev,
        )
        setRevealed(false)
        setConfirmRemove(false)
      } catch (e) {
        setToast({ tone: 'err', text: `Grading failed: ${asErrorMessage(e)}` })
      } finally {
        setGrading(false)
      }
    },
    [active, grading],
  )

  useEffect(() => {
    if (!open || !revealed || !active) return undefined
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return
      const found = DECK_GRADES.find((g) => g.key === e.key)
      if (found) {
        e.preventDefault()
        void doGrade(found.score)
      } else if (e.key === ' ') {
        e.preventDefault()
        void doGrade(4)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, doGrade, open, revealed])

  const pick = (id: DeckCardId) => {
    const next = queue.findIndex((c) => c.id === id)
    if (next >= 0) {
      setIdx(next)
      setRevealed(false)
      setConfirmRemove(false)
      setCleared(false)
    }
  }

  const doRemove = async () => {
    if (!active || removing) return
    setRemoving(true)
    try {
      await removeCard(active.id)
      setToast({ tone: 'ok', text: 'Card removed from the Doubt Deck.' })
      setQueue((prev) => {
        const next = prev.filter((c) => c.id !== active.id)
        if (next.length === 0) setCleared(false)
        setIdx((old) => Math.min(old, Math.max(0, next.length - 1)))
        return next
      })
      setRevealed(false)
      setConfirmRemove(false)
      if (state.tag === 'ready') {
        setState({
          tag: 'ready',
          snapshot: {
            ...state.snapshot,
            due: state.snapshot.due.filter((c) => c.id !== active.id),
            stats: {
              ...state.snapshot.stats,
              total: Math.max(0, state.snapshot.stats.total - 1),
              due_today: Math.max(0, state.snapshot.stats.due_today - 1),
            },
          },
        })
      }
    } catch (e) {
      setToast({ tone: 'err', text: `Remove failed: ${asErrorMessage(e)}` })
    } finally {
      setRemoving(false)
    }
  }

  const body = (() => {
    if (state.tag === 'loading' || state.tag === 'idle') return <LoadingState />
    if (state.tag === 'error') return <ErrorState message={state.message} onRetry={load} />

    return (
      <>
        <StatHeader snapshot={state.snapshot} remaining={queue} />
        {queue.length > 0 && (
          <ViewControls
            mode={mode}
            sort={sort}
            query={query}
            onMode={setMode}
            onSort={setSort}
            onQuery={setQuery}
          />
        )}
        {view?.groups ? (
          view.groups.length > 0 ? (
            <GroupedDueList groups={view.groups} activeId={active?.id} onPick={pick} />
          ) : (
            <NoSearchResults query={query} />
          )
        ) : view ? (
          view.cards.length > 0 ? (
            <DueList cards={view.cards} activeId={active?.id} onPick={pick} />
          ) : (
            <NoSearchResults query={query} />
          )
        ) : (
          <DueList cards={queue} activeId={active?.id} onPick={pick} />
        )}
        {active ? (
          <FlashCard
            card={active}
            index={idx}
            total={queue.length}
            revealed={revealed}
            grading={grading}
            removing={removing}
            confirmRemove={confirmRemove}
            onReveal={() => setRevealed(true)}
            onGrade={(score) => void doGrade(score)}
            onRemoveIntent={() => setConfirmRemove(true)}
            onRemoveCancel={() => setConfirmRemove(false)}
            onRemoveConfirm={() => void doRemove()}
          />
        ) : (
          <EmptyState cleared={cleared} reviewed={reviewed} />
        )}
      </>
    )
  })()

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setToast(null)
          setConfirmRemove(false)
        }
        onOpenChange(next)
      }}
    >
      <SheetContent side="right" className="w-[94vw] max-w-[94vw] sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Doubt Deck</SheetTitle>
          <SheetDescription>
            {deckDue == null
              ? 'Spaced-repetition cards from saved answers and PYQs.'
              : `${deckDue} due today from your saved doubts.`}
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4" data-testid="deck-panel">
          {toast && (
            <div
              role="status"
              aria-live="polite"
              className={cn(
                'rounded-lg border px-3 py-2 text-ui',
                toast.tone === 'ok'
                  ? 'border-success-solid/50 bg-success-solid/10 text-success-text'
                  : 'border-error-solid/50 bg-error-solid/10 text-error-text',
              )}
              data-testid="deck-toast"
            >
              {toast.text}
            </div>
          )}
          {body}
        </div>
      </SheetContent>
    </Sheet>
  )
}

export default function DeckPanel(props: DeckPanelProps) {
  const hasProvider = useHasDiagramViewer()
  if (hasProvider) return <DeckPanelInner {...props} />
  return (
    <DiagramViewerProvider>
      <DeckPanelInner {...props} />
    </DiagramViewerProvider>
  )
}
