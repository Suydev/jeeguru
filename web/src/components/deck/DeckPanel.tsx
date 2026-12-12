import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  CheckCircle2,
  Layers,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { cn } from 'cn'

import { GlassSelectField } from '@/components/liquid-glass-jeeguru/glass-select-field'
import { JG_BLUR, JG_OPTICS_PILL, JG_TINT } from '@/components/liquid-glass-jeeguru/preset'
import {
  GlassAccordion,
  GlassAccordionContent,
  GlassAccordionItem,
  GlassAccordionTrigger,
} from '@/components/liquid-glass/glass-accordion'
import { Skeleton } from '@/components/ui/skeleton'
import { DiagramFigure } from '@/components/shell/DiagramFigure'
import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer } from '@/lib/answerPipeline'
import { closeCutSpans } from '@/lib/bankTextNormalise'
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

/* Motion language — the app's two easing tokens, shared with
 * MissedConceptsPanel and NotebookPanel. The page settles on the sheet
 * curve; state changes inside it are 100–150ms colour/opacity moves.
 * Reduced motion: every entrance and swap is instant. */
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1]
const EASE_SHEET: [number, number, number, number] = [0.32, 0.72, 0, 1]
const ENTER = { duration: 0.208, ease: EASE_OUT_EXPO }
const CARD_IN = { duration: 0.176, ease: EASE_OUT_EXPO }
const CARD_OUT = { duration: 0.096, ease: EASE_SHEET }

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
  const prepared = useMemo(() => prepareAnswer(closeCutSpans(text), passages), [text, passages])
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
    <div className="mt-6" data-testid="deck-diagram-wrap">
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
        plateClassName="bg-white p-2"
        imgClassName="max-h-72 object-contain"
      />
    </div>
  )
}

/** A quiet metadata chip — the one repeated shape of this page. */
function Chip({
  children,
  tone = 'quiet',
}: {
  children: React.ReactNode
  tone?: 'quiet' | 'solid'
}) {
  return (
    <span
      className={cn(
        'inline-flex min-h-8 max-w-full items-center truncate rounded-full px-3 text-meta',
        tone === 'solid'
          ? 'bg-raised font-medium text-foreground'
          : 'border border-border text-ink-2',
      )}
    >
      {children}
    </span>
  )
}

/** The session line: what is left today, then the deck's whole state. */
function StatHeader({
  snapshot,
  remaining,
}: {
  snapshot: DeckSnapshot
  remaining: DeckCard[]
}) {
  const due = remaining.length
  const fresh = remaining.filter((c) => (c.reps || 0) === 0).length
  const mins = Math.max(1, Math.round(due * 0.5))
  return (
    <section
      aria-label="Session summary"
      className="rounded-2xl border border-border-strong bg-panel px-4 py-4 sm:px-5"
    >
      <p
        className="font-heading text-xl font-semibold tracking-tight text-foreground sm:text-2xl"
        data-testid="deck-head-line"
      >
        {due ? `${due} due · ${fresh} new · ~${mins} min` : 'Nothing due'}
      </p>
      <p className="mt-2 flex flex-wrap items-center gap-2" data-testid="deck-stats">
        <Chip tone="solid">{snapshot.stats.total} total</Chip>
        <Chip>{snapshot.stats.due_today} due today</Chip>
        <Chip>{snapshot.stats.mature} mature</Chip>
        <Chip>{snapshot.stats.lapses} lapses</Chip>
      </p>
    </section>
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
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div
        className="glass-surface glass-shape-lg flex min-w-0 gap-1 rounded-full p-1"
        role="tablist"
        data-testid="deck-view-tabs"
      >
        {VIEW_TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={p.mode === key}
            onClick={() => p.onMode(key)}
            data-view={key}
            className={cn(
              'min-h-11 flex-1 cursor-pointer rounded-full px-4 text-ui font-medium whitespace-nowrap outline-none transition-colors duration-state',
              'focus-visible:ring-2 focus-visible:ring-highlight',
              p.mode === key
                ? 'bg-highlight text-on-highlight'
                : 'text-ink-2 hover:bg-[color-mix(in_oklab,var(--text-1)_10%,transparent)] hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3"
            aria-hidden="true"
          />
          <input
            type="search"
            value={p.query}
            onChange={(e) => p.onQuery(e.target.value)}
            placeholder="Search questions or chapters"
            aria-label="Search the deck"
            data-testid="deck-search"
            className={cn(
              'min-h-11 w-full min-w-0 rounded-full border border-border bg-panel pr-4 pl-10 text-ui text-foreground',
              'placeholder:text-ink-3 outline-none transition-colors duration-state',
              'focus-visible:border-highlight focus-visible:ring-2 focus-visible:ring-highlight',
            )}
          />
        </div>
        <div className="shrink-0">
          {/* The app's one sort control, as a glass pill: the kit's
              GlassSelect is a fixed-width labelled field, so the deck
              uses the jeeguru adapter built from the kit's own popup
              pieces (liquid-glass-jeeguru/glass-select-field.tsx). */}
          <GlassSelectField
            value={p.sort}
            onValueChange={(v) => {
              if (v) p.onSort(v as DeckSortMode)
            }}
            ariaLabel="Sort cards"
            testId="deck-sort"
            options={SORTS.map(([key, label]) => ({ value: key, label }))}
          />
        </div>
      </div>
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
    <div
      className="overflow-hidden rounded-2xl border border-border-strong bg-panel"
      data-testid="deck-list"
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-3 text-meta font-semibold tracking-wide text-ink-2 uppercase">
        <Layers className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{title}</span>
      </div>
      <ul className="max-h-[22rem] divide-y divide-border overflow-y-auto">
        {cards.map((card) => {
          const active = activeId === card.id
          const src = sourceLine(card)
          return (
            <li key={card.id}>
              <button
                type="button"
                onClick={() => onPick(card.id)}
                className={cn(
                  'relative flex min-h-14 w-full min-w-0 cursor-pointer flex-col justify-center gap-1 px-4 py-3 text-left',
                  'outline-none transition-colors duration-state focus-visible:ring-2 focus-visible:ring-highlight focus-visible:ring-inset',
                  active ? 'bg-raised' : 'hover:bg-raised/60',
                )}
                aria-current={active ? 'true' : undefined}
                data-card-id={card.id}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-highlight"
                  />
                )}
                <span className="line-clamp-2 text-ui font-medium text-foreground">
                  {short(card.question, 120)}
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-3">
                  {card.topic && <span className="truncate">{card.topic}</span>}
                  {src && <span className="truncate">{src}</span>}
                  <span className="whitespace-nowrap">{dueState(card)}</span>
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
  /* Chapter view as the kit's GlassAccordion. The placement plan asked
   * for variant="pills" first, but the pills' opened card is capped by
   * the kit at 25rem wide and sized to its content's own width — the
   * deck's card lists are full-width rows with their own scroll area, so
   * a pill would squeeze every chapter into a ≤400px box. Tiles are the
   * kit's full-width variant, built for long content: each chapter is a
   * tile whose trigger reads "Chapter · N cards" and whose content is
   * that chapter's DueList, unchanged. First chapter starts open. */
  return (
    <GlassAccordion
      variant="tiles"
      aria-label="Grouped deck cards"
      defaultValue={groups[0] ? [groups[0].key] : []}
      tint={JG_TINT}
      blur={JG_BLUR}
      optics={JG_OPTICS_PILL}
    >
      {groups.map((group) => (
        <GlassAccordionItem
          key={group.key}
          value={group.key}
          data-testid="deck-group"
          data-group={group.key}
        >
          <GlassAccordionTrigger>
            {`${group.key} · ${plural(group.cards.length, 'card')}`}
          </GlassAccordionTrigger>
          <GlassAccordionContent>
            <DueList
              cards={group.cards}
              activeId={activeId}
              onPick={onPick}
              title={`${group.key} · ${plural(group.cards.length, 'card')}`}
            />
          </GlassAccordionContent>
        </GlassAccordionItem>
      ))}
    </GlassAccordion>
  )
}

function NoSearchResults({ query }: { query: string }) {
  return (
    <div
      className="rounded-2xl border border-border-strong bg-panel px-5 py-8 text-center"
      data-testid="deck-search-empty"
    >
      <p className="text-ui font-semibold text-foreground">No matching cards</p>
      <p className="mt-2 text-meta text-ink-2">Nothing matched “{query.trim()}”.</p>
    </div>
  )
}

function EmptyState({ cleared, reviewed }: { cleared: boolean; reviewed: number }) {
  return (
    <div
      className="rounded-3xl border border-border-strong bg-panel px-6 py-14 text-center"
      data-testid={cleared ? 'deck-cleared' : 'deck-empty'}
    >
      <span
        className={cn(
          'mx-auto grid size-16 place-items-center rounded-full',
          cleared ? 'bg-success-solid/12' : 'bg-raised',
        )}
      >
        {cleared ? (
          <CheckCircle2 className="size-8 text-success-text" />
        ) : (
          <RotateCcw className="size-8 text-highlight" />
        )}
      </span>
      <h3 className="mt-5 font-heading text-xl font-semibold tracking-tight text-foreground">
        {cleared ? 'Queue cleared' : 'Nothing due right now'}
      </h3>
      <p className="mx-auto mt-3 max-w-[48ch] text-ui leading-relaxed text-ink-2">
        {cleared
          ? `${plural(reviewed, 'card')} reviewed.`
          : 'Cards arrive here when you save an answer or miss a PYQ.'}
      </p>
      {!cleared && (
        <p className="mx-auto mt-1 max-w-[48ch] text-ui leading-relaxed text-ink-2">
          They come back at growing gaps until they stick.
        </p>
      )}
    </div>
  )
}

function LoadingState() {
  return (
    <div className="space-y-4" data-testid="deck-loading">
      <Skeleton className="h-24 w-full rounded-2xl" />
      <div className="flex flex-wrap gap-3">
        <Skeleton className="h-11 w-60 rounded-full" />
        <Skeleton className="h-11 min-w-48 flex-1 rounded-full" />
        <Skeleton className="h-11 w-36 rounded-full" />
      </div>
      <Skeleton className="h-44 w-full rounded-2xl" />
      <Skeleton className="h-80 w-full rounded-3xl" />
    </div>
  )
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      className="rounded-2xl border border-border-strong bg-panel p-5 sm:p-6"
      data-testid="deck-error"
    >
      <div className="flex items-start gap-3">
        <XCircle className="mt-0.5 size-5 shrink-0 text-error-text" aria-hidden="true" />
        <div className="min-w-0">
          <h3 className="font-heading text-xl font-semibold tracking-tight text-foreground">
            Couldn’t load the Doubt Deck
          </h3>
          <p className="mt-2 max-w-[60ch] text-ui leading-relaxed text-ink-2">{message}</p>
          <button
            type="button"
            onClick={onRetry}
            className={cn(
              'mt-4 inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border-interactive px-5 text-ui text-foreground',
              'outline-none transition-colors duration-state hover:bg-raised focus-visible:ring-2 focus-visible:ring-highlight',
            )}
          >
            Retry
          </button>
        </div>
      </div>
    </div>
  )
}

/** The page's lead element: one card, wide, solid, quiet around it. */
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
  reduceMotion,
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
  reduceMotion: boolean
}) {
  const pct = total <= 0 ? 0 : Math.round(((index + 1) / total) * 100)
  const src = sourceLine(card)

  return (
    <article
      className="overflow-hidden rounded-3xl border border-border-strong bg-panel"
      data-testid="deck-flashcard"
      data-card-id={card.id}
    >
      <div className="px-4 pt-4 sm:px-8 sm:pt-6">
        <div className="flex items-center justify-between gap-3 text-meta text-ink-2">
          <span data-testid="deck-progress-count" className="font-medium">
            {index + 1} of {total}
          </span>
          <span className="truncate">{dueState(card)}</span>
        </div>
        <div
          className="mt-3 h-1 overflow-hidden rounded-full bg-raised"
          aria-hidden="true"
        >
          <motion.div
            className="h-full rounded-full bg-highlight"
            initial={false}
            animate={{ width: `${pct}%` }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.12, ease: EASE_SHEET }}
          />
        </div>
      </div>

      <div className="px-4 pt-6 pb-6 sm:px-8 sm:pt-8">
        <div
          className="text-balance text-foreground [&_p]:text-lg [&_p]:leading-relaxed sm:[&_p]:text-xl"
          data-testid="deck-question"
        >
          <RichText text={card.question} card={card} />
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          {card.topic && <Chip>{card.topic}</Chip>}
          {src && <Chip>{src}</Chip>}
          <Chip>reps {card.reps}</Chip>
        </div>

        <BrokenSafeDiagram card={card} />

        <AnimatePresence initial={false}>
          {revealed && (
            <motion.div
              key="answer"
              data-testid="deck-answer"
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 4, transition: CARD_OUT }}
              transition={CARD_IN}
              className="mt-6 border-t border-border pt-6"
            >
              <p className="text-meta font-semibold tracking-wide text-ink-3 uppercase">
                Answer
              </p>
              <div className="mt-3 rounded-2xl bg-raised px-4 py-4 text-foreground sm:px-5">
                <RichText text={card.answer || '—'} card={card} />
              </div>
              {src && (
                <p className="mt-3 text-meta text-ink-2" data-testid="deck-source-line">
                  Source: {src}
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* The action deck: one solid foot to the card, never floating. */}
      <div className="border-t border-border bg-raised/40 px-4 py-4 sm:px-8">
        {!revealed ? (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onReveal}
              data-testid="deck-show-answer"
              className={cn(
                'inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center rounded-full bg-highlight px-6 text-ui font-semibold text-on-highlight sm:flex-none sm:px-10',
                'outline-none transition-colors duration-state hover:bg-highlight-hover focus-visible:ring-2 focus-visible:ring-highlight',
              )}
            >
              Show answer
            </button>
            {!confirmRemove && (
              <button
                type="button"
                onClick={onRemoveIntent}
                aria-label="Remove this card from the Doubt Deck"
                className={cn(
                  'inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-full px-5 text-ui text-ink-2',
                  'outline-none transition-colors duration-state hover:bg-raised hover:text-foreground focus-visible:ring-2 focus-visible:ring-highlight',
                )}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                Remove
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div
              className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3"
              data-testid="deck-grade-row"
            >
              {DECK_GRADES.map((grade) => {
                const days = previewInterval(card, grade.score)
                const lead = grade.score === 4
                return (
                  <button
                    key={grade.score}
                    type="button"
                    onClick={() => onGrade(grade.score)}
                    disabled={grading}
                    title={`Shortcut: ${grade.key}`}
                    aria-label={`${grade.label}, schedule in ${days} ${days === 1 ? 'day' : 'days'}`}
                    data-grade={grade.label}
                    className={cn(
                      'flex min-h-14 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-2xl px-3 leading-tight',
                      'outline-none transition-colors duration-state focus-visible:ring-2 focus-visible:ring-highlight',
                      'disabled:cursor-not-allowed disabled:opacity-60',
                      lead
                        ? 'bg-highlight text-on-highlight hover:bg-highlight-hover'
                        : 'border border-border bg-panel text-foreground hover:bg-raised',
                    )}
                  >
                    <span className="text-ui font-semibold">
                      {grade.label} ({grade.score})
                    </span>
                    <span className={cn('text-meta', lead ? 'opacity-80' : 'text-ink-2')}>
                      in {days}d
                    </span>
                  </button>
                )
              })}
            </div>
            {!confirmRemove && (
              <button
                type="button"
                onClick={onRemoveIntent}
                aria-label="Remove this card from the Doubt Deck"
                className={cn(
                  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-ui text-ink-2',
                  'outline-none transition-colors duration-state hover:bg-raised hover:text-foreground focus-visible:ring-2 focus-visible:ring-highlight',
                )}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                Remove
              </button>
            )}
          </div>
        )}

        {confirmRemove && (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-border-strong bg-background px-4 py-3">
            <p className="min-w-0 flex-1 text-ui text-ink-2">
              Remove this card from the deck?
            </p>
            <button
              type="button"
              onClick={onRemoveConfirm}
              disabled={removing}
              data-testid="deck-remove-confirm"
              className={cn(
                'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-error-solid px-5 text-ui font-medium text-on-error',
                'outline-none transition-colors duration-state hover:opacity-90 focus-visible:ring-2 focus-visible:ring-highlight',
                'disabled:cursor-not-allowed disabled:opacity-60',
              )}
            >
              {removing && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Delete card
            </button>
            <button
              type="button"
              onClick={onRemoveCancel}
              className={cn(
                'inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border-interactive px-5 text-ui text-foreground',
                'outline-none transition-colors duration-state hover:bg-raised focus-visible:ring-2 focus-visible:ring-highlight',
              )}
            >
              Keep it
            </button>
          </div>
        )}
      </div>
    </article>
  )
}

function DeckPanelInner({ open, onOpenChange }: DeckPanelProps) {
  const reduceMotion = useReducedMotion() ?? false
  const [state, setState] = useState<LoadState>({ tag: 'idle' })
  const [queue, setQueue] = useState<DeckCard[]>([])
  const [idx, setIdx] = useState(0)
  /** The live deck snapshot: the store is the one source of truth, so a
   *  card saved while this page is open reaches the list without a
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
  const pageRef = useRef<HTMLElement | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const view = useMemo(
    () => (
      mode === 'list' && sort === 'newest' && !query.trim()
        ? null
        : buildDeckView(queue, mode, sort, query)
    ),
    [queue, mode, sort, query],
  )

  const close = useCallback(() => {
    setToast(null)
    setConfirmRemove(false)
    onOpenChange(false)
  }, [onOpenChange])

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

  // Page chrome: lock body scroll, Escape closes, focus lands on the page
  // and returns to the opener on close — the shell keeps its own state,
  // so closing puts the student back exactly where they were.
  useEffect(() => {
    if (!open) return undefined
    openerRef.current = document.activeElement as HTMLElement | null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusFirst = window.setTimeout(() => pageRef.current?.focus(), 30)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      close()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(focusFirst)
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
      const opener = openerRef.current
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true })
    }
  }, [open, close])

  // Keep the open page in step with the live store: a save (or a grade /
  // remove from another surface) that lands while the page is open must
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
      <div className="space-y-5">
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
        {active ? (
          <AnimatePresence initial={false} mode="wait">
            <motion.div
              key={active.id}
              initial={reduceMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.064 } }
                  : { opacity: 0, y: -6, transition: CARD_OUT }
              }
              transition={CARD_IN}
            >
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
                reduceMotion={reduceMotion}
              />
            </motion.div>
          </AnimatePresence>
        ) : (
          <EmptyState cleared={cleared} reviewed={reviewed} />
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
        {queue.length > 0 && (
          <p className="text-meta text-ink-3">
            Keyboard: 1–4 to grade a revealed card, Space for Good, Esc to close.
          </p>
        )}
      </div>
    )
  })()

  if (!open) return null

  return (
    <motion.section
      ref={pageRef}
      aria-label="Doubt Deck"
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
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col items-center gap-2 px-3 pt-3 sm:px-5">
          <motion.div
            {...glassAppear(reduceMotion)}
            className="glass-surface glass-shape-lg pointer-events-auto flex w-full max-w-4xl items-center gap-3 rounded-[1.25rem] px-3 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-ui font-bold text-foreground">Doubt Deck</h2>
              <p className="truncate text-meta text-ink-2">
                {deckDue == null
                  ? 'Spaced-repetition cards from saved answers and PYQs.'
                  : `${deckDue} due today from your saved doubts.`}
              </p>
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Close the Doubt Deck"
              className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-foreground outline-none transition-colors hover:bg-[color-mix(in_oklab,var(--text-1)_12%,transparent)] focus-visible:ring-2 focus-visible:ring-highlight"
            >
              <X className="size-5" />
            </button>
          </motion.div>

          <AnimatePresence initial={false}>
            {toast && (
              <motion.div
                key={toast.text}
                role="status"
                aria-live="polite"
                data-testid="deck-toast"
                initial={reduceMotion ? false : { opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.064 } }
                    : { opacity: 0, y: -6, transition: CARD_OUT }
                }
                transition={CARD_IN}
                className={cn(
                  'glass-surface glass-shape-lg pointer-events-auto w-full max-w-4xl rounded-[1.25rem] border px-4 py-2.5 text-ui',
                  toast.tone === 'ok'
                    ? 'border-success-solid/50 text-success-text'
                    : 'border-error-solid/50 text-error-text',
                )}
              >
                {toast.text}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pt-24 pb-12 sm:px-5"
          data-testid="deck-panel"
        >
          <div className="mx-auto w-full max-w-4xl">{body}</div>
        </div>
      </div>
    </motion.section>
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
