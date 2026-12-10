// web/src/components/studio/ChallengeView.tsx
import {
  ArrowLeft,
  BookMarked,
  Check,
  ClipboardList,
  ListChecks,
  MonitorPlay,
  RefreshCw,
  Trophy,
} from 'lucide-react'
import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import type {
  StudioArtefact,
  StudioChallengeTask,
} from '@/lib/studioStore'
import { cn } from '@/lib/utils'
import type { StudioDetailContext } from './kinds'
import { SeriesView } from './SeriesView'
import { TestPlayer } from './TestPlayer'

/**
 * The 99 Percentile Challenge: a dated plan to the exam, weighted to
 * the chapters that need the student most. 99 percentile is the
 * student's own aspiration — this view never estimates where they
 * stand. Progress is tasks ticked off plus topics strengthened in
 * real attempts, both shown as themselves.
 */

export function challengeStats(item: StudioArtefact) {
  const tasks = (item.weeks ?? []).flatMap((w) =>
    w.days.flatMap((d) => d.tasks),
  )
  const done = new Set(item.progress?.doneTaskIds ?? [])
  const doneHere = tasks.filter((t) => done.has(t.id)).length
  return { total: tasks.length, done: doneHere, doneIds: done }
}

export function todayIso(): string {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

function prettyDate(iso?: string): string {
  if (!iso) return ''
  const d = new Date(`${iso}T00:00:00`)
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
}

const TASK_META = {
  drill: { label: 'Drill', icon: ListChecks, action: 'Start drill' },
  test: { label: 'Test', icon: ClipboardList, action: 'Start test' },
  sheet: { label: 'Concept Sheet', icon: BookMarked, action: 'Open sheet' },
  walk: { label: 'Board walk', icon: MonitorPlay, action: 'Watch walk' },
} as const

export function ChallengeView({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: StudioDetailContext
}) {
  const [showAllWeeks, setShowAllWeeks] = useState(false)
  const [walkRef, setWalkRef] = useState<string | null>(null)
  const [testTask, setTestTask] = useState<StudioChallengeTask | null>(null)
  const stats = challengeStats(item)
  const today = todayIso()
  const weeks = item.weeks ?? []
  const currentWeek = Math.max(
    0,
    weeks.findIndex((w) => w.days.some((d) => d.date >= today)),
  )
  const visibleWeeks = useMemo(
    () =>
      showAllWeeks
        ? weeks
        : weeks.slice(currentWeek, currentWeek + 2),
    [weeks, showAllWeeks, currentWeek],
  )
  const pct = stats.total
    ? Math.round((stats.done / stats.total) * 100)
    : 0

  const toggle = (task: StudioChallengeTask) => {
    const done = new Set(item.progress?.doneTaskIds ?? [])
    if (done.has(task.id)) done.delete(task.id)
    else done.add(task.id)
    ctx.updateItem({
      ...item,
      progress: { doneTaskIds: [...done], updatedAt: Date.now() },
    })
  }

  const act = (task: StudioChallengeTask) => {
    if (task.type === 'sheet' && task.chapterName) {
      ctx.openSheetChapter(task.chapterName)
    } else if (task.type === 'test' && task.qids?.length) {
      setTestTask(task)
    } else if (task.type === 'walk' && task.episodeRef) {
      setWalkRef(task.episodeRef)
    } else if (task.qids && task.qids.length > 0) {
      ctx.startQids(task.qids, task.title)
    }
  }

  if (testTask) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <button
          type="button"
          onClick={() => setTestTask(null)}
          className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-full px-2 text-ui font-medium whitespace-nowrap text-ink-2 hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden /> Back to my plan
        </button>
        <TestPlayer
          item={{
            ...item,
            kind: 'test',
            title: testTask.title,
            qids: testTask.qids ?? [],
            durationMin: Math.max(10, (testTask.qids?.length ?? 0) * 2),
          }}
        />
      </div>
    )
  }

  if (walkRef) {
    const episode = (item.episodes ?? []).find((e) => e.id === walkRef)
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <button
          type="button"
          onClick={() => setWalkRef(null)}
          className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-full px-2 text-ui font-medium whitespace-nowrap text-ink-2 hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden /> Back to my plan
        </button>
        {episode ? (
          <SeriesView item={{ ...item, episodes: [episode] }} />
        ) : (
          <p className="text-ui text-ink-2">
            This walk could not be found in the plan. Refresh the plan
            and it will be rebuilt.
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="rounded-2xl border border-highlight/50 bg-raised p-4">
        <p className="flex items-center gap-2 text-body font-semibold break-words">
          <Trophy className="size-5 flex-none text-highlight" aria-hidden />
          {item.examLabel ?? 'Your exam'}
          {item.examDateExpected
            ? ` · expected ${prettyDate(item.examDateExpected)}`
            : ''}
        </p>
        {item.sessions && item.sessions.length > 1 ? (
          <p className="mt-1 text-ui text-ink-2 break-words">
            {item.sessions
              .map((s) => `${s.label}: expected ${prettyDate(s.dateExpected)}`)
              .join(' · ')}
          </p>
        ) : null}
        {item.examDateNote ? (
          <p className="mt-1 text-meta text-ink-3 break-words">
            {item.examDateNote}
          </p>
        ) : null}
        {item.intro ? (
          <p className="mt-2 text-ui text-ink-2 break-words">{item.intro}</p>
        ) : null}
        <div
          className="mt-3 h-2.5 overflow-hidden rounded-full bg-panel"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Challenge tasks finished"
        >
          <div
            className="h-full rounded-full bg-highlight transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="mt-1.5 text-meta font-semibold text-ink-2">
          {stats.done} of {stats.total} tasks done
        </p>
        <Button
          variant="outline"
          className="mt-3 min-h-11"
          onClick={() => ctx.refreshChallenge(item)}
        >
          <RefreshCw aria-hidden /> Refresh my plan
        </Button>
        <p className="mt-1.5 text-meta text-ink-3 break-words">
          Refresh reads your latest attempts and reweights the days
          ahead. Finished tasks stay finished.
        </p>
      </div>

      {item.honestNote ? (
        <aside className="rounded-xl border border-border bg-raised p-3">
          <p className="text-ui text-ink-2 break-words">{item.honestNote}</p>
        </aside>
      ) : null}

      {item.weaknesses && item.weaknesses.length > 0 ? (
        <section aria-label="Where the plan puts its weight">
          <h4 className="mb-2 text-ui font-semibold">
            <span className="text-highlight">1.</span> Where the plan
            puts its weight
          </h4>
          <ul className="flex flex-col gap-2">
            {item.weaknesses.map((w) => (
              <li
                key={w.chapter}
                className="rounded-xl border border-border bg-panel p-3"
              >
                <span className="block text-body font-medium break-words">
                  {w.chapter}
                </span>
                <span className="block text-meta text-ink-3 break-words">
                  {w.evidence}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {item.strengthened && item.strengthened.length > 0 ? (
        <section aria-label="Topics getting stronger">
          <h4 className="mb-2 text-ui font-semibold">
            <span className="text-highlight">2.</span> Getting stronger
          </h4>
          <ul className="flex flex-col gap-2">
            {item.strengthened.map((s) => (
              <li
                key={s.chapter}
                className="rounded-xl border border-success/40 bg-panel p-3"
              >
                <span className="block text-body font-medium break-words">
                  {s.chapter}
                </span>
                <span className="block text-meta text-ink-3 break-words">
                  {s.evidence}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-label="Your dated plan">
        <h4 className="mb-2 text-ui font-semibold">
          <span className="text-highlight">
            {item.weaknesses?.length ? (item.strengthened?.length ? 3 : 2) : 1}.
          </span>{' '}
          Your dated plan
        </h4>
        <div className="flex flex-col gap-4">
          {visibleWeeks.map((week) => (
            <div
              key={week.weekOf}
              className="rounded-2xl border border-border bg-panel p-3"
            >
              <p className="text-ui font-semibold break-words">
                Week of {prettyDate(week.weekOf)}
                {week.focusChapters.length > 0
                  ? ` · ${week.focusChapters.join(', ')}`
                  : ''}
              </p>
              <div className="mt-2 flex flex-col gap-3">
                {week.days.map((day) => (
                  <div key={day.date}>
                    <p
                      className={cn(
                        'text-meta font-semibold',
                        day.date === today
                          ? 'text-highlight'
                          : 'text-ink-3',
                      )}
                    >
                      {prettyDate(day.date)}
                      {day.date === today ? ' · today' : ''}
                    </p>
                    <ul className="mt-1 flex flex-col gap-1.5">
                      {day.tasks.map((task) => {
                        const meta = TASK_META[task.type]
                        const Icon = meta.icon
                        const done = stats.doneIds.has(task.id)
                        return (
                          <li
                            key={task.id}
                            className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-raised px-2 py-1.5"
                          >
                            <button
                              type="button"
                              onClick={() => toggle(task)}
                              aria-pressed={done}
                              aria-label={
                                done
                                  ? `Mark not done: ${task.title}`
                                  : `Mark done: ${task.title}`
                              }
                              className={cn(
                                'flex size-11 flex-none items-center justify-center rounded-full border',
                                done
                                  ? 'border-success bg-success/15 text-success'
                                  : 'border-border-strong text-ink-3',
                              )}
                            >
                              <Check className="size-5" aria-hidden />
                            </button>
                            <span className="min-w-0 flex-1">
                              <span
                                className={cn(
                                  'block text-ui font-medium break-words',
                                  done && 'text-ink-3 line-through',
                                )}
                              >
                                {task.title}
                              </span>
                              <span className="block text-meta text-ink-3">
                                {meta.label}
                                {task.qids?.length
                                  ? ` · ${task.qids.length} real questions`
                                  : ''}
                              </span>
                            </span>
                            <Button
                              variant="ghost"
                              className="min-h-11 flex-none px-2"
                              onClick={() => act(task)}
                            >
                              <Icon aria-hidden />
                              <span className="hidden sm:inline">
                                {meta.action}
                              </span>
                            </Button>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        {weeks.length > 2 ? (
          <Button
            variant="outline"
            className="mt-3 min-h-11"
            onClick={() => setShowAllWeeks((v) => !v)}
          >
            {showAllWeeks
              ? 'Show this week and next'
              : `Show all ${weeks.length} weeks`}
          </Button>
        ) : null}
      </section>
    </div>
  )
}
