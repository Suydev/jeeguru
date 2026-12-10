// web/src/components/studio/JobCard.tsx
import { Check, CircleAlert, LoaderCircle, RotateCcw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import type { StudioStepState } from '@/lib/studioStore'
import { cn } from '@/lib/utils'
import { ACTIVITY_META, ActivityChip } from './shared'

/**
 * The running job, in plain words: Guru's plan as a checklist that
 * ticks itself off live, with the smaller pieces of work running
 * underneath each step. The student can close Studio and come back —
 * this card is rebuilt from the saved snapshot + the server's replay.
 */

export type JobPhase = 'running' | 'done' | 'failed' | 'interrupted'

export interface JobUi {
  jobId: string
  goal: string
  fields?: Record<string, unknown>
  title?: string
  steps: StudioStepState[]
  phase: JobPhase
  /** Plain-words failure line (failed phase). */
  error?: string
  /** The live link dropped and we are quietly rejoining. */
  reconnecting?: boolean
  startedAt: number
}

function StepMark({ status }: { status: StudioStepState['status'] }) {
  if (status === 'done') {
    return (
      <span className="flex size-6 flex-none items-center justify-center rounded-full bg-success/15 text-success">
        <Check className="size-4" aria-hidden />
      </span>
    )
  }
  if (status === 'running') {
    return (
      <span className="flex size-6 flex-none items-center justify-center rounded-full bg-highlight/15 text-highlight">
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
      </span>
    )
  }
  if (status === 'failed') {
    return (
      <span className="flex size-6 flex-none items-center justify-center rounded-full bg-error/15 text-error">
        <CircleAlert className="size-4" aria-hidden />
      </span>
    )
  }
  return (
    <span
      className="flex size-6 flex-none items-center justify-center"
      aria-hidden
    >
      <span className="size-2 rounded-full border border-border-strong" />
    </span>
  )
}

export function JobCard({
  job,
  onResume,
  onDismiss,
}: {
  job: JobUi
  onResume: () => void
  onDismiss: () => void
}) {
  const heading =
    job.phase === 'done'
      ? 'Ready for you'
      : job.phase === 'failed'
        ? 'That did not work out'
        : job.phase === 'interrupted'
          ? 'This was interrupted'
          : (job.title ?? 'Guru is on it')

  return (
    <section
      aria-label="What Guru is making"
      className="rounded-2xl border border-border bg-panel px-4 py-4"
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            'mt-0.5 flex size-6 flex-none items-center justify-center rounded-full',
            job.phase === 'running' && 'bg-highlight/15 text-highlight',
            job.phase === 'done' && 'bg-success/15 text-success',
            (job.phase === 'failed' || job.phase === 'interrupted') &&
              'bg-error/15 text-error',
          )}
        >
          {job.phase === 'running' ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden />
          ) : job.phase === 'done' ? (
            <Check className="size-4" aria-hidden />
          ) : (
            <CircleAlert className="size-4" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-body font-semibold break-words">{heading}</h3>
          <p className="mt-0.5 text-ui text-ink-2 break-words">
            You asked: “{job.goal}”
          </p>
          {job.phase === 'running' ? (
            <p className="mt-1 text-meta text-ink-3" role="status">
              {job.reconnecting
                ? 'Reconnecting… your work is safe.'
                : 'You can close this and come back — Guru keeps working.'}
            </p>
          ) : null}
          {job.phase === 'interrupted' ? (
            <p className="mt-1 text-ui text-ink-2">
              Guru lost track of this one partway. Resume picks the same
              ask up again from the start.
            </p>
          ) : null}
          {job.phase === 'failed' && job.error ? (
            <p role="alert" className="mt-1 text-ui text-error break-words">
              {job.error}
            </p>
          ) : null}
        </div>
      </div>

      {job.steps.length > 0 ? (
        <ol className="mt-3 flex flex-col gap-1">
          {job.steps.map((step) => (
            <li key={step.id} className="min-w-0">
              <div className="flex min-h-9 items-center gap-2.5">
                <StepMark status={step.status} />
                <span
                  className={cn(
                    'min-w-0 flex-1 text-ui break-words',
                    step.status === 'pending' && 'text-ink-3',
                    step.status === 'done' && 'text-ink-2',
                    step.status === 'running' && 'font-medium',
                    step.status === 'failed' && 'text-error',
                  )}
                >
                  {step.title}
                </span>
                {step.activity && step.status === 'running' ? (
                  <ActivityChip activity={step.activity} />
                ) : null}
              </div>
              {step.message && step.status !== 'done' ? (
                <p className="pr-2 pb-1 pl-9 text-meta text-ink-3 break-words">
                  {step.message}
                </p>
              ) : null}
              {step.subtasks && step.subtasks.length > 0 ? (
                <ul className="flex flex-col gap-0.5 pb-1 pl-9">
                  {step.subtasks.map((sub) => (
                    <li
                      key={sub.id}
                      className="flex min-h-7 items-center gap-2 text-meta"
                    >
                      {sub.status === 'done' ? (
                        <Check
                          className="size-3.5 flex-none text-success"
                          aria-hidden
                        />
                      ) : sub.status === 'failed' ? (
                        <CircleAlert
                          className="size-3.5 flex-none text-error"
                          aria-hidden
                        />
                      ) : sub.activity ? (
                        <span
                          className={cn(
                            'flex size-5 flex-none items-center justify-center rounded-full',
                            ACTIVITY_META[sub.activity].chip,
                          )}
                        >
                          {(() => {
                            const Icon = ACTIVITY_META[sub.activity].icon
                            return <Icon className="size-3" aria-hidden />
                          })()}
                        </span>
                      ) : (
                        <LoaderCircle
                          className="size-3.5 flex-none animate-spin text-highlight"
                          aria-hidden
                        />
                      )}
                      <span
                        className={cn(
                          'min-w-0 break-words',
                          sub.status === 'done'
                            ? 'text-ink-3'
                            : sub.status === 'failed'
                              ? 'text-error'
                              : 'text-ink-2',
                        )}
                      >
                        {sub.title}
                        {sub.message && sub.status !== 'done'
                          ? ` — ${sub.message}`
                          : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
      ) : job.phase === 'running' ? (
        <p className="mt-3 pl-9 text-ui text-ink-2" role="status">
          Making a plan…
        </p>
      ) : null}

      {job.phase === 'interrupted' || job.phase === 'failed' ? (
        <div className="mt-3 flex flex-wrap gap-2 pl-9">
          <Button className="min-h-11" onClick={onResume}>
            <RotateCcw aria-hidden />
            {job.phase === 'interrupted' ? 'Resume' : 'Try again'}
          </Button>
          <Button variant="ghost" className="min-h-11" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      ) : null}
      {job.phase === 'done' ? (
        <div className="mt-2 flex pl-9">
          <Button variant="ghost" className="min-h-11" onClick={onDismiss}>
            Got it
          </Button>
        </div>
      ) : null}
    </section>
  )
}
