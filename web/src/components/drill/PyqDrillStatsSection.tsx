import { useEffect, useMemo, useState } from 'react'

import DrillStatsView from '@/components/drill/DrillStatsView'
import { fetchPyqMeta } from '@/lib/api'
import { aggregateDrillStats } from '@/lib/drillStats'
import { listAttempts, type AttemptRecord } from '@/lib/pyqAttemptStore'

function formatMarks(attempt: AttemptRecord): string {
  if (attempt.score == null || attempt.maxScore == null) return 'Unscored'
  const score = attempt.score < 0 ? `−${Math.abs(attempt.score)}` : String(attempt.score)
  return `${score}/${attempt.maxScore}`
}

function formatTime(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000)
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
}

/** Local PYQ section kept separate so StatsDialog integrations can land serially. */
export default function PyqDrillStatsSection({ active = true }: { active?: boolean }) {
  const [attempts, setAttempts] = useState(() => listAttempts())
  const [extraChapters, setExtraChapters] = useState<Record<string, string[]>>({})

  useEffect(() => {
    if (active) setAttempts(listAttempts())
  }, [active])

  // Dual chapter membership lives in bank meta; without it the stats
  // simply fall back to home chapters only.
  useEffect(() => {
    if (!active) return
    const ctrl = new AbortController()
    void fetchPyqMeta(ctrl.signal)
      .then((meta) => setExtraChapters(meta.extraChapters ?? {}))
      .catch(() => { /* home-chapter stats remain correct without meta */ })
    return () => ctrl.abort()
  }, [active])

  const stats = useMemo(
    () => aggregateDrillStats(attempts, { extraChapters }),
    [attempts, extraChapters],
  )
  const recent = useMemo(
    () => [...attempts]
      .sort((a, b) => Date.parse(b.checkedAt) - Date.parse(a.checkedAt))
      .slice(0, 8),
    [attempts],
  )

  if (attempts.length === 0) {
    return (
      <section
        aria-label="PYQ drill stats"
        className="rounded-lg border border-border bg-panel p-4"
      >
        <h3 className="text-ui font-medium text-foreground">PYQ drill</h3>
        <p className="mt-1 text-ui text-ink-2">
          No PYQ drill attempts have been recorded yet.
        </p>
        <p className="mt-1 text-meta text-ink-3">
          Accuracy, time and marks appear once you check a drill answer.
        </p>
      </section>
    )
  }

  return (
    <section aria-label="PYQ drill" className="space-y-4">
      <div>
        <h3 className="text-ui font-medium text-foreground">PYQ drill</h3>
        <p className="text-meta text-ink-3">
          Only checked answers stored on this device are counted.
        </p>
      </div>

      <DrillStatsView stats={stats} />

      <div className="rounded-lg border border-border bg-panel p-4">
        <h4 className="text-ui font-medium text-foreground">Recent attempts</h4>
        <p className="mt-1 text-meta text-ink-3">
          Latest checked answers and awarded marks.
        </p>
        <div className="mt-3 divide-y divide-border">
          {recent.map((attempt) => (
            <div
              key={attempt.attemptId}
              className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="truncate text-ui text-ink-2">
                  {attempt.chapterId || attempt.qid}
                </p>
                <p className="text-meta text-ink-3">
                  {attempt.exam} {attempt.year} · {formatTime(attempt.timeSpentMs)}
                </p>
              </div>
              <span className="shrink-0 text-ui font-medium text-highlight">
                {formatMarks(attempt)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
