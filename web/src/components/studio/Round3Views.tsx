// web/src/components/studio/Round3Views.tsx
// Round 3 kinds: Week-Ago Me (Fable) + Board Replay (Opus), max effort
// brainstorm build 2026-12-10. Phone-first, Charles tokens, 44px taps.
import {
  AlertCircle, Archive, CalendarDays, Check, CheckCircle2, ChevronRight,
  Clock3, MessageSquareQuote, MonitorPlay, Play, RotateCcw, ShieldCheck,
  XCircle,
} from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import type {
  StudioArtefact,
  WeekAgoCapsule,
  WeekAgoEvidence,
} from '@/lib/studioStore'
import { cn } from '@/lib/utils'
import type { StudioDetailContext } from './kinds'
import { SeriesView } from './SeriesView'
import { DocBody } from './shared'

export interface Round3DetailContext {
  startQids?: (qids: string[], title: string) => void
  updateItem?: (item: StudioArtefact) => void
}

export function WeekAgoView({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: Round3DetailContext
}) {
  const capsules = Array.isArray(item.capsules) ? item.capsules : []
  const evidenceQids = unique(
    capsules.flatMap((capsule) =>
      capsule.evidence?.map((ev) => ev.qid).filter(Boolean) ?? [],
    ),
  )

  const startEvidence = (qids: string[], title?: string) => {
    if (!qids.length) return
    if (ctx.startQids) {
      ctx.startQids(qids, title ?? item.title)
      return
    }
  }

  return (
    <div className="space-y-4 text-ui">
      <section className="rounded-2xl border border-border bg-raised/80 p-4 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-background/70">
            <Clock3 className="size-5 text-ink-2" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold text-ui">
              {item.title || 'Week-Ago Me'}
            </h3>
            <p className="mt-1 text-sm leading-6 text-ink-2">
              {item.honestNote ||
                'Old chat beliefs, checked against later real PYQ attempts.'}
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          <StatPill label="Chats" value={item.recallCount} />
          <StatPill label="Beliefs" value={item.beliefCount} />
          <StatPill label="Evidence" value={item.evidenceCount} />
        </div>

        {item.verdict ? (
          <div className="mt-4 rounded-xl border border-border bg-background/60 p-3 text-sm leading-6 text-ui">
            {item.verdict}
          </div>
        ) : null}

        {item.habit ? (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-border bg-background/50 p-3 text-sm leading-6 text-ink-2">
            <RotateCcw className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{item.habit}</span>
          </div>
        ) : null}

        {evidenceQids.length ? (
          <Button
            type="button"
            className="mt-4 min-h-11 w-full rounded-xl"
            onClick={() => startEvidence(evidenceQids, item.title)}
          >
            <Play className="mr-2 size-4" aria-hidden="true" />
            Practise all evidence
          </Button>
        ) : null}
      </section>

      {capsules.length ? (
        <div className="space-y-3">
          {capsules.map((capsule) => (
            <WeekAgoCapsuleCard
              key={capsule.id}
              capsule={capsule}
              onStart={(qids) =>
                startEvidence(
                  qids,
                  capsule.title || capsule.area || 'Week-Ago evidence',
                )
              }
            />
          ))}
        </div>
      ) : (
        <WeekAgoEmpty item={item} />
      )}

      {item.memoryNote ? (
        <section className="rounded-2xl border border-border bg-raised/70 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-ui">
            <Archive className="size-4" aria-hidden="true" />
            Memory pointer note
          </div>
          <p className="mt-2 text-sm leading-6 text-ink-2">
            This is ready to append to the student memory file when memory-write
            support is enabled.
          </p>
          <pre className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-background/70 p-3 text-xs leading-5 text-ink-2">
            {typeof item.memoryNote === 'string'
              ? item.memoryNote
              : JSON.stringify(item.memoryNote, null, 2)}
          </pre>
        </section>
      ) : null}
    </div>
  )
}

function WeekAgoCapsuleCard({
  capsule,
  onStart,
}: {
  capsule: WeekAgoCapsule
  onStart: (qids: string[]) => void
}) {
  const qids = unique(
    capsule.evidence?.map((ev) => ev.qid).filter(Boolean) ?? [],
  )
  const signal = capsule.signal || 'mixed-later'

  return (
    <article className="overflow-hidden rounded-2xl border border-border bg-raised/80 shadow-sm">
      <div className="border-b border-border bg-background/40 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
              <CalendarDays className="size-3.5" aria-hidden="true" />
              <span>{formatDate(capsule.date) || 'Past chat'}</span>
              {capsule.chatTitle ? (
                <>
                  <span>·</span>
                  <span className="truncate">{capsule.chatTitle}</span>
                </>
              ) : null}
            </div>
            <h4 className="mt-1 text-sm font-semibold text-ui">
              {capsule.title || signalLabel(signal)}
            </h4>
          </div>
          <SignalBadge signal={signal} />
        </div>

        <div className="mt-4 rounded-2xl border border-border bg-raised p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-ink-2">
            <MessageSquareQuote className="size-3.5" aria-hidden="true" />
            {capsule.quoteKind === 'summary'
              ? 'Summary from chat'
              : 'Your words'}
          </div>
          <p className="text-[15px] leading-7 text-ui">
            {capsule.quoteKind === 'summary' ? (
              capsule.quoteText
            ) : (
              <>
                <span aria-hidden="true">“</span>
                {capsule.quoteText}
                <span aria-hidden="true">”</span>
              </>
            )}
          </p>
        </div>
      </div>

      <div className="space-y-4 p-4">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-ink-2">
            What changed
          </div>
          <p className="mt-1 text-sm leading-6 text-ui">{capsule.correction}</p>
        </div>

        <div>
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-2">
            Later evidence
          </div>
          {capsule.evidence?.length ? (
            <div className="space-y-2">
              {capsule.evidence.map((ev) => (
                <EvidenceRow key={`${capsule.id}-${ev.qid}`} evidence={ev} />
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-background/50 p-3 text-sm leading-6 text-ink-2">
              No later PYQ attempt was found for this belief yet.
            </div>
          )}
        </div>

        {qids.length ? (
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 w-full rounded-xl"
            onClick={() => onStart(qids)}
          >
            Practise this evidence
            <ChevronRight className="ml-2 size-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </article>
  )
}

function EvidenceRow({ evidence }: { evidence: WeekAgoEvidence }) {
  const status = evidence.correct
    ? 'right'
    : evidence.partial
      ? 'partial'
      : evidence.correct === false
        ? 'wrong'
        : 'unknown'

  return (
    <div className="flex items-start gap-3 rounded-xl border border-border bg-background/60 p-3">
      <div
        className={cn(
          'mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border',
          status === 'right' &&
            'border-emerald-500/30 bg-emerald-500/10 text-emerald-600',
          status === 'wrong' &&
            'border-red-500/30 bg-red-500/10 text-red-600',
          status === 'partial' &&
            'border-amber-500/30 bg-amber-500/10 text-amber-600',
          status === 'unknown' &&
            'border-border bg-raised text-ink-2',
        )}
      >
        {status === 'right' ? (
          <CheckCircle2 className="size-4" aria-hidden="true" />
        ) : status === 'wrong' ? (
          <XCircle className="size-4" aria-hidden="true" />
        ) : (
          <AlertCircle className="size-4" aria-hidden="true" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-ui">
          {formatPaper(evidence)}
        </div>
        <div className="mt-0.5 break-words text-xs leading-5 text-ink-2">
          {[
            evidence.chapter,
            evidence.topic,
            formatTime(evidence.timeMs),
            formatDate(evidence.checkedAt),
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
        {evidence.qid ? (
          <div className="mt-1 break-all text-[11px] text-ink-2">
            qid {evidence.qid}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function WeekAgoEmpty({ item }: { item: StudioArtefact }) {
  return (
    <section className="rounded-2xl border border-border bg-raised/80 p-4 text-ui">
      <div className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-background/70">
          <MessageSquareQuote className="size-5 text-ink-2" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold text-ui">
            Nothing to resurrect yet
          </h4>
          <p className="mt-1 text-sm leading-6 text-ink-2">
            {item.honestNote ||
              'I need an old chat belief and a later real PYQ attempt on the same topic.'}
          </p>
        </div>
      </div>

      {item.starterAction ? (
        <div className="mt-4 rounded-xl border border-border bg-background/60 p-3 text-sm leading-6 text-ui">
          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-ink-2">
            Starter action
          </div>
          {item.starterAction}
        </div>
      ) : null}
    </section>
  )
}

function SignalBadge({
  signal,
}: {
  signal: WeekAgoCapsule['signal'] | undefined
}) {
  const label = signalLabel(signal)
  return (
    <span
      className={cn(
        'shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium',
        signal === 'wrong-later' &&
          'border-red-500/30 bg-red-500/10 text-red-600',
        signal === 'right-later' &&
          'border-emerald-500/30 bg-emerald-500/10 text-emerald-600',
        signal === 'mixed-later' &&
          'border-amber-500/30 bg-amber-500/10 text-amber-600',
        (!signal || signal === 'no-later') &&
          'border-border bg-background/70 text-ink-2',
      )}
    >
      {label}
    </span>
  )
}

function StatPill({
  label,
  value,
}: {
  label: string
  value: number | null | undefined
}) {
  return (
    <div className="rounded-xl border border-border bg-background/60 p-3 text-center">
      <div className="text-base font-semibold text-ui">
        {typeof value === 'number' ? value : 0}
      </div>
      <div className="mt-0.5 text-[11px] uppercase tracking-wide text-ink-2">
        {label}
      </div>
    </div>
  )
}

function signalLabel(signal: WeekAgoCapsule['signal'] | undefined) {
  if (signal === 'wrong-later') return 'Challenged later'
  if (signal === 'right-later') return 'Repaired later'
  if (signal === 'mixed-later') return 'Still mixed'
  return 'No later proof'
}

function formatPaper(ev: WeekAgoEvidence) {
  const paper = [ev.exam, ev.year].filter(Boolean).join(' ')
  if (paper) return paper
  if (ev.subject) return ev.subject
  return 'PYQ evidence'
}

function formatDate(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
  })
}

function formatTime(ms?: number | null) {
  if (!ms || ms <= 0) return ''
  const seconds = Math.round(ms / 1000)
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  if (m <= 0) return `${s}s`
  return `${m}m ${String(s).padStart(2, '0')}s`
}

function unique(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)))
}

/**
 * Board Replay of My Mistake. One real wrong attempt, one
 * reconstructed slip (never claimed as the student's exact working),
 * one episode whose walk draws the student's labelled path first,
 * stops at the divergence with a gate, then draws the right path.
 *
 * Quizrr concept-card presentation: numbered headings with the
 * highlight numeral, raised cards, Charles tokens only. Phone-first
 * (390 px), min-h-11 taps, no sideways scroll, all three themes.
 */

function Section({
  n,
  title,
  children,
}: {
  n: number
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="min-w-0">
      <h4 className="mt-6 mb-2 text-ui font-semibold break-words first:mt-0">
        <span className="text-highlight">{n}.</span> {title}
      </h4>
      {children}
    </section>
  )
}

function AnchorCard({ item }: { item: StudioArtefact }) {
  const a = item.anchor
  if (!a) return null
  return (
    <div className="rounded-xl border border-border bg-raised p-3">
      <p className="text-meta font-semibold text-ink-3 break-words">
        {a.label}
      </p>
      {a.topic || a.chapter ? (
        <p className="mt-1 text-ui text-ink-2 break-words">
          {a.topic ? a.topic : ''}
          {a.topic && a.chapter ? ' · ' : ''}
          {a.chapter ? a.chapter : ''}
        </p>
      ) : null}
      <p className="mt-2 text-meta text-ink-3 break-words">
        qid: <span className="font-mono">{a.qid}</span>
      </p>
    </div>
  )
}

function SlipCard({ item }: { item: StudioArtefact }) {
  const slip = item.slip
  if (!slip || !slip.label) return null
  const sourceNote =
    slip.source === 'matched-trap'
      ? 'From the Concept Sheet trap that shows up with this question and the right answer — not your exact working.'
      : slip.source === 'reconstruction'
        ? 'Reconstructed from the right answer — no single trap in the sheet matched this question closely enough to name honestly. Not your exact working.'
        : ''
  return (
    <div className="rounded-xl border border-border bg-raised p-3">
      <DocBody body={slip.label} />
      {sourceNote ? (
        <p className="mt-3 text-meta text-ink-3 break-words">{sourceNote}</p>
      ) : null}
    </div>
  )
}

function CheckedBadge({ item }: { item: StudioArtefact }) {
  const episode = item.episodes?.[0]
  if (!episode) return null
  if (episode.checked) {
    return (
      <p className="mt-2 inline-flex items-center gap-1.5 text-meta font-semibold text-success">
        <Check className="size-3.5" aria-hidden /> Board checked
      </p>
    )
  }
  return (
    <p className="mt-2 inline-flex items-center gap-1.5 text-meta text-ink-3">
      <ShieldCheck className="size-3.5" aria-hidden /> Payload check did not
      run this time
    </p>
  )
}

function HonestNote({ item }: { item: StudioArtefact }) {
  if (!item.honestNote) return null
  return (
    <aside className="rounded-xl border border-border bg-panel p-3 text-ui text-ink-2 break-words">
      {item.honestNote}
    </aside>
  )
}

/** List-row meta (shown in Studio's grouped list). */
export function BoardReplayMeta({ item }: { item: StudioArtefact }) {
  const anchor = item.anchor
  const slip = item.slip
  const status =
    slip?.source === 'unavailable'
      ? 'Sign in to build a real replay'
      : slip?.source === 'no-attempts'
        ? 'No attempts saved yet'
        : slip?.source === 'no-wrong'
          ? 'No wrong attempts in scope'
          : slip?.source === 'reconstruction'
            ? 'Reconstruction'
            : 'Wrong answer'
  return (
    <span className="block text-meta text-ink-3 break-words">
      {anchor ? `${anchor.topic || anchor.chapter || 'Past-year question'} · ` : ''}
      {status}
    </span>
  )
}

/** Full detail view for one Board Replay creation. */
export function BoardReplayView({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: StudioDetailContext
}) {
  const [playing, setPlaying] = useState(false)
  const anchor = item.anchor
  const hasEpisode = (item.episodes?.length ?? 0) > 0

  if (playing && hasEpisode) {
    // Reuse SeriesView by handing it an artefact whose episodes = ours.
    // No player changes; the walk is drawn by the existing QIS player.
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <SeriesView item={item} />
        <Button
          variant="outline"
          className="min-h-11 self-start"
          onClick={() => setPlaying(false)}
        >
          Back to the replay card
        </Button>
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Section n={1} title="The question">
        {anchor ? (
          <AnchorCard item={item} />
        ) : (
          <p className="text-ui text-ink-2">
            No anchor question — see the note below.
          </p>
        )}
      </Section>

      <Section n={2} title="The slip">
        <SlipCard item={item} />
        {!item.slip?.label ? (
          <p className="text-ui text-ink-2 break-words">
            Nothing to reconstruct yet.
          </p>
        ) : null}
      </Section>

      {item.divergence ? (
        <Section n={3} title="Where the paths split">
          <p className="text-ui text-ink-2 break-words">{item.divergence}</p>
        </Section>
      ) : null}

      <Section n={item.divergence ? 4 : 3} title="Play the replay">
        {hasEpisode ? (
          <>
            <Button
              className={cn('min-h-11 w-full justify-start gap-2')}
              onClick={() => setPlaying(true)}
            >
              <Play className="size-4" aria-hidden />
              Draw it on the board
            </Button>
            <p className="mt-2 text-meta text-ink-3">
              {item.episodes?.length ?? 0} episode
              {(item.episodes?.length ?? 0) === 1 ? '' : 's'}
            </p>
            <CheckedBadge item={item} />
          </>
        ) : (
          <p className="text-ui text-ink-2 break-words">
            No episode to play — would need a real wrong attempt saved
            in drills.
          </p>
        )}
      </Section>

      {anchor ? (
        <Section n={item.divergence ? 5 : 4} title="Try the question again">
          <Button
            variant="outline"
            className="min-h-11 w-full justify-start"
            onClick={() => ctx.startQids([anchor.qid], 'Reattempt ' + anchor.qid)}
          >
            Start drill with qid {anchor.qid}
          </Button>
        </Section>
      ) : null}

      {item.qids && item.qids.length > 0 ? (
        <Section
          n={item.divergence ? (anchor ? 6 : 5) : (anchor ? 5 : 4)}
          title="Repair set"
        >
          <Button
            variant="outline"
            className="min-h-11 w-full justify-start"
            onClick={() => ctx.startSet(item)}
          >
            Start the {item.qids.length}-question repair set
          </Button>
        </Section>
      ) : null}

      <HonestNote item={item} />
    </div>
  )
}

/** Lucide icon for the kind registry. */
export const BoardReplayIcon = MonitorPlay
