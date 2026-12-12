import { CalendarDays, Download } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { GlassDateReel } from '@/components/liquid-glass/glass-date-reel'
import { Button } from '@/components/ui/button'
import { cn } from 'cn'
import {
  buildAttemptTimeline,
  downloadAttemptsCsv,
  formatSecondsAsMinutes,
  type AttemptSitting,
} from '@/lib/attemptTimeline'
import { listAttempts, type AttemptRecord } from '@/lib/pyqAttemptStore'

export interface AttemptTimelineProps {
  attempts?: readonly AttemptRecord[]
}

const percent = (value: number) => `${Number(value.toFixed(1))}%`
const marks = (value: number) => Number(value.toFixed(2)).toString()

function shortDate(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }).format(new Date(iso))
}

function Card({ label, value, detail, testId }: { label: string; value: string; detail: string; testId: string }) {
  return (
    <div className="rounded-lg border border-border bg-panel p-3" data-testid={testId}>
      <p className="text-meta font-medium uppercase tracking-wide text-ink-3">{label}</p>
      <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">{value}</p>
      <p className="mt-0.5 truncate text-meta text-ink-3">{detail}</p>
    </div>
  )
}

function SittingRow({ sitting, flash }: { sitting: AttemptSitting; flash?: boolean }) {
  return (
    <tr
      className={cn(
        'border-t border-border text-ui transition-colors duration-[240ms]',
        flash && 'bg-highlight/20 outline-2 -outline-offset-2 outline-highlight',
      )}
      data-session-id={sitting.sessionId}
      data-date={sitting.date}
    >
      <td className="whitespace-nowrap py-2 pr-4 text-ink-2">{shortDate(sitting.date)}</td>
      <td className="py-2 pr-4 capitalize text-ink-2">{sitting.mode}</td>
      <td className="py-2 pr-4 text-right font-mono tabular-nums">{sitting.questions}</td>
      <td className="py-2 pr-4 text-right font-mono tabular-nums">{marks(sitting.marks)}</td>
      <td className="py-2 pr-4 text-right font-mono tabular-nums">{percent(sitting.accuracy)}</td>
      <td className="whitespace-nowrap py-2 text-right font-mono tabular-nums">{formatSecondsAsMinutes(sitting.seconds)}</td>
    </tr>
  )
}

export function AttemptTimeline({ attempts: attemptsProp }: AttemptTimelineProps) {
  const attempts = useMemo(() => attemptsProp ? [...attemptsProp] : listAttempts(), [attemptsProp])
  const data = useMemo(() => buildAttemptTimeline(attempts), [attempts])
  const { latest, best, lastFiveAccuracy, scorePerMinute } = data.headlines
  const sectionRef = useRef<HTMLElement | null>(null)
  const [reelOpen, setReelOpen] = useState(false)
  const [jumpNote, setJumpNote] = useState<string | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)

  // The flash is a short highlight, not a state the row keeps.
  useEffect(() => {
    if (!flashId) return undefined
    const t = window.setTimeout(() => setFlashId(null), 1600)
    return () => window.clearTimeout(t)
  }, [flashId])

  /** Sittings run newest first, so the first sitting on or before the
   * picked day is the nearest one at or before it. */
  const jumpToDate = (value: string | null) => {
    if (!value) return
    const picked = value.slice(0, 10)
    const target = data.sittings.find((s) => s.date.slice(0, 10) <= picked)
    if (!target) {
      setJumpNote(`No sitting on or before ${shortDate(`${picked}T12:00:00`)}.`)
      return
    }
    setJumpNote(null)
    setFlashId(target.sessionId)
    requestAnimationFrame(() => {
      sectionRef.current
        ?.querySelector(`[data-session-id="${target.sessionId}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }

  return (
    <section ref={sectionRef} aria-label="Attempt timeline" data-testid="attempt-timeline">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="font-heading text-base font-medium">Attempt timeline</h3>
          <p className="text-meta text-ink-3">One row per sitting · time shown in minutes</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={attempts.length === 0}
          onClick={() => downloadAttemptsCsv(attempts)}
          data-testid="attempt-csv-export"
        >
          <Download data-icon="inline-start" />
          Export CSV
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Card label="Latest" value={latest ? marks(latest.marks) : '—'} detail={latest ? `${percent(latest.accuracy)} · ${shortDate(latest.date)}` : 'No sittings'} testId="headline-latest" />
        <Card label="Last-5 average" value={data.sittings.length ? percent(lastFiveAccuracy) : '—'} detail="Question accuracy" testId="headline-last-five" />
        <Card label="Best" value={best ? marks(best.marks) : '—'} detail={best ? `${best.questions} questions · ${shortDate(best.date)}` : 'No sittings'} testId="headline-best" />
        <Card label="Score / minute" value={attempts.length ? marks(scorePerMinute) : '—'} detail="Marks per minute" testId="headline-score-minute" />
      </div>

      {data.sittings.length === 0 ? (
        <div className="mt-3 rounded-lg border border-dashed border-border p-5 text-center text-ui text-ink-3">
          Complete a PYQ drill to start your timeline.
        </div>
      ) : (
        <>
        {/* Jump to date: a disclosure that opens the kit's date reel;
            when the reel rests on a day, the nearest sitting on or
            before it scrolls into view and flashes. */}
        <div className="mt-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={reelOpen}
            onClick={() => setReelOpen((open) => !open)}
            data-testid="attempt-date-jump-toggle"
          >
            <CalendarDays data-icon="inline-start" />
            Jump to date
          </Button>
          {reelOpen && (
            <div className="mt-2" data-testid="attempt-date-reel">
              <GlassDateReel
                mode="date"
                aria-label="Jump to date"
                defaultValue={data.sittings[0].date.slice(0, 10)}
                min={data.sittings[data.sittings.length - 1].date.slice(0, 10)}
                max={data.sittings[0].date.slice(0, 10)}
                onValueChange={(value) => jumpToDate(value)}
              />
            </div>
          )}
          {jumpNote && (
            <p role="status" className="mt-2 text-meta text-ink-2" data-testid="attempt-date-jump-note">
              {jumpNote}
            </p>
          )}
        </div>
        <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-border px-3">
          <table className="w-full min-w-[580px] border-collapse">
            <thead className="sticky top-0 bg-popover text-left text-meta text-ink-3">
              <tr>
                <th className="py-2 pr-4 font-medium">Date</th><th className="py-2 pr-4 font-medium">Mode</th>
                <th className="py-2 pr-4 text-right font-medium">Questions</th><th className="py-2 pr-4 text-right font-medium">Marks</th>
                <th className="py-2 pr-4 text-right font-medium">Accuracy</th><th className="py-2 text-right font-medium">Time</th>
              </tr>
            </thead>
            <tbody>{data.sittings.map((sitting) => <SittingRow key={sitting.sessionId} sitting={sitting} flash={flashId === sitting.sessionId} />)}</tbody>
          </table>
        </div>
        </>
      )}
    </section>
  )
}

export default AttemptTimeline
