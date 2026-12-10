// web/src/components/studio/LaunchViews.tsx
import {
  Check,
  Footprints,
  Play,
  ShieldCheck,
  Stamp,
  Trophy,
  X,
} from 'lucide-react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import type {
  StudioArtefact,
  StudioQidCard,
  StudioTrap,
} from '@/lib/studioStore'
import { cn } from '@/lib/utils'
import type { StudioDetailContext } from './kinds'
import { SeriesView } from './SeriesView'
import { DocBody } from './shared'

/**
 * Detail views for the four launch-set kinds — Autopsy Board, Trap
 * Passport, Twin Ladder, Echo Trail. Quizrr concept-card
 * presentation like the rest of Studio: numbered section headings
 * with the highlight numeral, raised cards, plain student words,
 * Charles tokens only. Every question shown is a real bank question
 * with its year; honest notes say plainly when evidence is thin.
 */

function Section({
  n,
  title,
  children,
}: {
  n: number
  title: string
  children: ReactNode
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

function HonestNote({ item }: { item: StudioArtefact }) {
  if (!item.honestNote) return null
  return (
    <aside className="rounded-xl border border-border bg-raised p-3">
      <p className="text-ui text-ink-2 break-words">{item.honestNote}</p>
    </aside>
  )
}

function TrapCard({ trap }: { trap: StudioTrap }) {
  return (
    <div className="rounded-xl border border-error/40 bg-raised p-3">
      <p className="text-meta font-semibold text-error">
        The trap that shows up here
        {trap.notesPage ? ` · ${trap.notesPage}` : ''}
      </p>
      <div className="mt-1 text-ui break-words">
        <DocBody body={trap.text} />
      </div>
    </div>
  )
}

function QidChips({
  cards,
  ctx,
  title,
}: {
  cards: StudioQidCard[]
  ctx: StudioDetailContext
  title: string
}) {
  if (cards.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {cards.map((card) => (
        <button
          key={card.qid}
          type="button"
          onClick={() => ctx.startQids([card.qid], title)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-panel px-3 text-left text-ui font-medium break-words hover:border-border-strong hover:bg-raised"
        >
          <Play className="size-4 flex-none text-highlight" aria-hidden />
          {card.label}
        </button>
      ))}
    </div>
  )
}

function WalkEpisodes({ item }: { item: StudioArtefact }) {
  if (!item.episodes || item.episodes.length === 0) return null
  return <SeriesView item={item} />
}

/* ---------------- Autopsy Board ---------------- */

export function AutopsyView({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: StudioDetailContext
}) {
  const clusters = item.clusters ?? []
  return (
    <div className="flex min-w-0 flex-col">
      <p className="text-ui text-ink-2 break-words">
        {item.attemptCount
          ? `Investigated from ${item.attemptCount} of your saved attempts`
          : 'Investigated from your saved attempts'}
        {item.wrongCount ? ` — ${item.wrongCount} wrong` : ''}
        {item.slowCount ? `, ${item.slowCount} right but slow` : ''}.
        Every question below is real, with its year.
      </p>
      {item.verdict ? (
        <Section n={1} title="The verdict">
          <div className="rounded-2xl border border-highlight/50 bg-raised p-4">
            <p className="text-body break-words">{item.verdict}</p>
            {item.habit ? (
              <p className="mt-2 text-ui font-semibold break-words">
                The one habit to fix first: {item.habit}
              </p>
            ) : null}
          </div>
        </Section>
      ) : null}
      <div className="mt-3">
        <HonestNote item={item} />
      </div>
      {clusters.length > 0 ? (
        <Section n={2} title="The evidence, grouped">
          <ol className="flex flex-col gap-3">
            {clusters.map((cluster, i) => (
              <li
                key={cluster.id}
                className="rounded-2xl border border-border bg-panel p-4"
              >
                <p className="text-body font-semibold break-words">
                  <span className="text-highlight">{i + 1}.</span>{' '}
                  {cluster.title}
                  <span className="ml-2 rounded-full border border-error/40 bg-raised px-2 py-0.5 text-meta font-semibold text-error">
                    {cluster.count} wrong
                  </span>
                </p>
                <p className="mt-1.5 text-ui text-ink-2 break-words">
                  {cluster.explanation}
                </p>
                {cluster.trap ? (
                  <div className="mt-3">
                    <TrapCard trap={cluster.trap} />
                  </div>
                ) : null}
                {cluster.evidence.length > 0 ? (
                  <div className="mt-3">
                    <p className="mb-2 text-meta font-semibold text-ink-3">
                      Times it caught you — tap to retry
                    </p>
                    <QidChips
                      cards={cluster.evidence}
                      ctx={ctx}
                      title={`${cluster.title} — retry`}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        </Section>
      ) : null}
      {(item.repairQids?.length ?? 0) > 0 ? (
        <Section n={clusters.length > 0 ? 3 : 2} title="Your repair set">
          <p className="mb-3 text-ui text-ink-2 break-words">
            {item.repairQids?.length} fresh real questions you have not
            attempted, aimed at the worst group first.
          </p>
          <Button
            className="min-h-11"
            onClick={() =>
              ctx.startQids(item.repairQids ?? [], item.title)
            }
          >
            <Play aria-hidden /> Start the repair set
          </Button>
        </Section>
      ) : null}
      {item.episodes && item.episodes.length > 0 ? (
        <Section n={clusters.length > 0 ? 4 : 3} title="Walk the worst group">
          <WalkEpisodes item={item} />
        </Section>
      ) : null}
    </div>
  )
}

/* ---------------- Trap Passport ---------------- */

const STAMP_STATE = {
  active: {
    label: 'Active — still catching you',
    icon: Stamp,
    chip: 'border border-error/40 bg-raised text-error',
    ring: 'border-error/40',
  },
  stamped: {
    label: 'Stamped — escaped once',
    icon: ShieldCheck,
    chip: 'border border-highlight/40 bg-raised text-highlight',
    ring: 'border-highlight/40',
  },
  retired: {
    label: 'Retired — escaped twice, spaced out',
    icon: Trophy,
    chip: 'border border-success/40 bg-raised text-success',
    ring: 'border-success/40',
  },
} as const

export function PassportView({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: StudioDetailContext
}) {
  const stamps = item.stamps ?? []
  const counts = item.stampCounts ?? { active: 0, stamped: 0, retired: 0 }
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex flex-wrap gap-2" aria-label="Passport counts">
        {(Object.keys(STAMP_STATE) as (keyof typeof STAMP_STATE)[]).map(
          (state) => {
            const meta = STAMP_STATE[state]
            const Icon = meta.icon
            return (
              <span
                key={state}
                className={cn(
                  'inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-ui font-semibold',
                  meta.chip,
                )}
              >
                <Icon className="size-4" aria-hidden />
                {counts[state]} {state}
              </span>
            )
          },
        )}
      </div>
      {item.encouragement ? (
        <p className="mt-3 text-body break-words">{item.encouragement}</p>
      ) : null}
      <div className="mt-3">
        <HonestNote item={item} />
      </div>
      {stamps.length > 0 ? (
        <Section n={1} title="Your stamps">
          <ol className="flex flex-col gap-3">
            {stamps.map((stamp) => {
              const meta = STAMP_STATE[stamp.state]
              const Icon = meta.icon
              return (
                <li
                  key={stamp.id}
                  className={cn(
                    'rounded-2xl border bg-panel p-4',
                    meta.ring,
                  )}
                >
                  <p
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-meta font-semibold',
                      meta.chip,
                    )}
                  >
                    <Icon className="size-3.5" aria-hidden />
                    {meta.label}
                  </p>
                  {stamp.trap ? (
                    <div className="mt-3 text-body break-words">
                      <DocBody body={stamp.trap.text} />
                    </div>
                  ) : null}
                  <p className="mt-2 text-ui text-ink-2 break-words">
                    Caught you {stamp.fallenCount}{' '}
                    {stamp.fallenCount === 1 ? 'time' : 'times'}
                    {stamp.lastFallenAt
                      ? `, last on ${stamp.lastFallenAt}`
                      : ''}
                    {stamp.escapedCount
                      ? ` · escaped ${stamp.escapedCount} ${
                          stamp.escapedCount === 1 ? 'time' : 'times'
                        }${
                          stamp.state === 'active'
                            ? ', but it caught you again after — needs spaced escapes to retire'
                            : ''
                        }`
                      : ''}
                    {stamp.trap?.notesPage
                      ? ` · ${stamp.trap.notesPage}`
                      : ''}
                    .
                  </p>
                  {stamp.drill.length > 0 ? (
                    <div className="mt-3">
                      <p className="mb-2 text-meta font-semibold text-ink-3">
                        Immunity drill — fresh real questions
                      </p>
                      <QidChips
                        cards={stamp.drill}
                        ctx={ctx}
                        title="Immunity drill"
                      />
                      <Button
                        variant="ghost"
                        className="mt-2 min-h-11"
                        onClick={() =>
                          ctx.startQids(stamp.drillQids, 'Immunity drill')
                        }
                      >
                        <Play aria-hidden /> Drill all {stamp.drill.length}
                      </Button>
                    </div>
                  ) : stamp.state === 'retired' ? (
                    <p className="mt-2 inline-flex items-center gap-1.5 text-ui font-semibold text-success">
                      <Check className="size-4" aria-hidden />
                      Retired. This trap no longer owns you.
                    </p>
                  ) : null}
                </li>
              )
            })}
          </ol>
        </Section>
      ) : item.qids.length > 0 ? (
        <Section n={1} title="Starter set">
          <p className="mb-3 text-ui text-ink-2 break-words">
            {item.qids.length} real questions to begin with. Stamps
            appear here only after a trap really catches you.
          </p>
          <Button
            className="min-h-11"
            onClick={() => ctx.startQids(item.qids, item.title)}
          >
            <Play aria-hidden /> Start the starter set
          </Button>
        </Section>
      ) : null}
    </div>
  )
}

/* ---------------- Twin Ladder ---------------- */

export function LadderView({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: StudioDetailContext
}) {
  const rungs = item.rungs ?? []
  return (
    <div className="flex min-w-0 flex-col">
      <p className="text-ui text-ink-2 break-words">
        {rungs.length} real past-year questions, easiest first — the
        exam itself teaches the hard one step by step. Attempt a rung,
        or walk through it on the board.
      </p>
      <div className="mt-3">
        <HonestNote item={item} />
      </div>
      <Section n={1} title="The rungs">
        <ol className="flex flex-col gap-3">
          {rungs.map((rung) => (
            <li
              key={rung.qid}
              className={cn(
                'rounded-2xl border bg-panel p-4',
                rung.isAnchor
                  ? 'border-highlight/50 bg-raised'
                  : 'border-border',
              )}
            >
              <p className="text-body font-semibold break-words">
                <span className="text-highlight">Rung {rung.rung}</span>
                {' · '}
                {rung.label}
                {rung.isAnchor ? (
                  <span className="ml-2 rounded-full border border-highlight/40 bg-raised px-2 py-0.5 text-meta font-semibold text-highlight">
                    the top
                  </span>
                ) : null}
              </p>
              <p className="mt-1.5 text-ui text-ink-2 break-words">
                {rung.caption}
              </p>
              <Button
                variant="ghost"
                className="mt-2 min-h-11"
                onClick={() =>
                  ctx.startQids([rung.qid], `Rung ${rung.rung}`)
                }
              >
                <Play aria-hidden /> Attempt this rung
              </Button>
            </li>
          ))}
        </ol>
        {rungs.length > 0 ? (
          <Button
            className="mt-3 min-h-11"
            onClick={() => ctx.startQids(item.qids, item.title)}
          >
            <Play aria-hidden /> Climb the whole ladder
          </Button>
        ) : null}
      </Section>
      {item.episodes && item.episodes.length > 0 ? (
        <Section n={2} title="Walk any rung">
          <WalkEpisodes item={item} />
        </Section>
      ) : null}
    </div>
  )
}

/* ---------------- Echo Trail ---------------- */

export function EchoView({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: StudioDetailContext
}) {
  const echoes = item.echoes ?? []
  const maxYearCount = Math.max(
    1,
    ...(item.weighting?.years.map((y) => y.count) ?? [1]),
  )
  return (
    <div className="flex min-w-0 flex-col">
      <p className="inline-flex items-start gap-2 text-ui text-ink-2 break-words">
        <Footprints
          className="mt-0.5 size-4 flex-none text-citation"
          aria-hidden
        />
        One idea, traced through real papers oldest to newest
        {item.rejectedCount
          ? ` — ${item.rejectedCount} look-alikes set aside as a different idea`
          : ''}
        .
      </p>
      <div className="mt-3">
        <HonestNote item={item} />
      </div>
      {item.patternSummary ? (
        <Section n={1} title="The pattern">
          <div className="rounded-2xl border border-citation/40 bg-raised p-4">
            <p className="text-body break-words">{item.patternSummary}</p>
          </div>
        </Section>
      ) : null}
      <Section n={2} title="The trail">
        <ol className="relative flex flex-col gap-3 border-l border-border pl-5">
          {echoes.map((echo) => (
            <li key={echo.qid} className="relative min-w-0">
              <span
                aria-hidden
                className="absolute top-5 -left-[25px] size-2.5 rounded-full bg-citation"
              />
              <div className="rounded-2xl border border-border bg-panel p-4">
                <p className="text-body font-semibold break-words">
                  {echo.year ?? '—'}
                  <span className="ml-2 text-ui font-medium text-ink-2">
                    {echo.label}
                  </span>
                  {echo.attemptState ? (
                    <span
                      className={cn(
                        'ml-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-meta font-semibold',
                        echo.attemptState === 'right'
                          ? 'border border-success/40 bg-raised text-success'
                          : 'border border-error/40 bg-raised text-error',
                      )}
                    >
                      {echo.attemptState === 'right' ? (
                        <Check className="size-3.5" aria-hidden />
                      ) : (
                        <X className="size-3.5" aria-hidden />
                      )}
                      you got this {echo.attemptState}
                    </span>
                  ) : null}
                </p>
                <p className="mt-1.5 text-ui text-ink-2 break-words">
                  {echo.disguise}
                </p>
                <Button
                  variant="ghost"
                  className="mt-2 min-h-11"
                  onClick={() =>
                    ctx.startQids([echo.qid], `${echo.year ?? ''} echo`)
                  }
                >
                  <Play aria-hidden /> Attempt this echo
                </Button>
              </div>
            </li>
          ))}
        </ol>
        {echoes.length > 0 ? (
          <Button
            className="mt-3 min-h-11"
            onClick={() => ctx.startQids(item.qids, item.title)}
          >
            <Play aria-hidden /> Attempt the whole trail
          </Button>
        ) : null}
      </Section>
      {item.weighting && item.weighting.years.length > 0 ? (
        <Section n={3} title="How often it has appeared">
          <ul className="flex flex-col gap-2">
            {item.weighting.years.map(({ year, count }) => (
              <li key={year} className="flex items-center gap-3">
                <span className="w-12 flex-none text-ui font-medium">
                  {year}
                </span>
                <span
                  aria-hidden
                  className="h-2.5 rounded-full bg-citation"
                  style={{
                    width: `${Math.max(12, (count / maxYearCount) * 55)}%`,
                  }}
                />
                <span className="text-ui text-ink-2">
                  {count} {count === 1 ? 'time' : 'times'}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-ui text-ink-2 break-words">
            {item.weighting.note}
          </p>
        </Section>
      ) : null}
    </div>
  )
}
