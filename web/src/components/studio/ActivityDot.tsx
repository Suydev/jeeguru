// web/src/components/studio/ActivityDot.tsx
import { Check, CircleAlert, LoaderCircle, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { fetchStudioJob } from '@/lib/api'
import {
  loadStudio,
  loadStudioJob,
  saveStudio,
  saveStudioJob,
} from '@/lib/studioStore'
import { cn } from '@/lib/utils'
import {
  publishStudioJob,
  studioJobNow,
  useStudioJob,
} from './activityStore'
import type { JobUi } from './JobCard'
import { ACTIVITY_META, ActivityChip } from './shared'

/**
 * The background activity dot (Suyash, 2026-12-10): a small pulsing
 * dot at the top-right of the shell while Guru is working on a
 * Studio job — visible even with Studio closed, because the job
 * state lives above the panel (activityStore). Tap it for the live
 * feed: every step and smaller piece of work with its icon and
 * colour. Sits just under the floating top bar so it never covers
 * the account button; the bar itself stays sparse by his order.
 */
export function ActivityDot({
  accountId,
  onOpenStudio,
}: {
  accountId: string | null
  onOpenStudio: () => void
}) {
  const job = useStudioJob()
  const [menuOpen, setMenuOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  /** Job this dot seeded from the snapshot and is polling for. */
  const seededRef = useRef<string | null>(null)

  // After a reload mid-job the panel has not run yet: seed from the
  // saved snapshot and poll, so the dot tells the truth and finished
  // creations are saved even if Studio is never reopened.
  useEffect(() => {
    if (studioJobNow()) return
    const snapshot = loadStudioJob(accountId)
    if (!snapshot) return
    seededRef.current = snapshot.jobId
    publishStudioJob({
      jobId: snapshot.jobId,
      goal: snapshot.goal,
      title: snapshot.title,
      steps: snapshot.steps,
      phase: 'running',
      startedAt: snapshot.startedAt,
    })
  }, [accountId])

  useEffect(() => {
    if (!job || job.phase !== 'running') return
    if (seededRef.current !== job.jobId) return
    let live = true
    const poll = async () => {
      if (!live || studioJobNow()?.jobId !== job.jobId) return
      let state
      try {
        state = await fetchStudioJob(job.jobId)
      } catch {
        return // unreachable: keep polling quietly
      }
      if (!live || studioJobNow()?.jobId !== job.jobId) return
      const current = studioJobNow()
      if (!current) return
      if (state === null) {
        publishStudioJob({ ...current, phase: 'interrupted' })
        return
      }
      if (state.artefacts.length > 0) {
        let items = loadStudio(accountId)
        for (const art of state.artefacts) {
          items = [art, ...items.filter((i) => i.id !== art.id)]
        }
        saveStudio(
          accountId,
          [...items].sort((a, b) => b.createdAt - a.createdAt),
        )
      }
      const next: JobUi = {
        ...current,
        title: state.title ?? current.title,
        steps:
          state.steps.length > 0
            ? state.steps.map((s) => ({
                ...s,
                subtasks:
                  s.subtasks ??
                  current.steps.find((p) => p.id === s.id)?.subtasks,
              }))
            : current.steps,
        error: state.error ?? current.error,
        phase:
          state.status === 'done'
            ? 'done'
            : state.status === 'failed'
              ? 'failed'
              : 'running',
      }
      publishStudioJob(next)
      if (next.phase !== 'running') saveStudioJob(accountId, null)
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 5000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [job, accountId])

  // A finished job's dot lingers briefly, then clears itself.
  useEffect(() => {
    if (!job || job.phase !== 'done' || menuOpen) return
    const timer = window.setTimeout(() => {
      if (studioJobNow()?.jobId === job.jobId) publishStudioJob(null)
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [job, menuOpen])

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  if (!job) return null

  const running = job.phase === 'running'
  const runningStep = job.steps.find((s) => s.status === 'running')
  const activity = runningStep?.activity

  return (
    <div
      ref={rootRef}
      className="fixed top-[68px] right-3 z-40 flex flex-col items-end gap-2 sm:top-[76px] sm:right-4"
    >
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        aria-expanded={menuOpen}
        aria-label={
          running
            ? 'Guru is working in Studio — see what it is doing'
            : job.phase === 'done'
              ? 'Your Studio creation is ready'
              : 'A Studio job needs your attention'
        }
        className="flex min-h-11 items-center gap-2 rounded-full border border-border bg-panel/95 pr-3.5 pl-3 shadow-lg backdrop-blur transition-colors hover:border-border-strong"
      >
        <span className="relative flex size-2.5 flex-none">
          {running ? (
            <span
              className={cn(
                'absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:animate-none',
                activity ? ACTIVITY_META[activity].dot : 'bg-highlight',
              )}
            />
          ) : null}
          <span
            className={cn(
              'relative inline-flex size-2.5 rounded-full',
              running
                ? activity
                  ? ACTIVITY_META[activity].dot
                  : 'bg-highlight'
                : job.phase === 'done'
                  ? 'bg-success-solid'
                  : 'bg-error-solid',
            )}
          />
        </span>
        <span className="text-meta font-semibold whitespace-nowrap">
          {running
            ? 'Guru is working'
            : job.phase === 'done'
              ? 'Ready in Studio'
              : 'Studio needs you'}
        </span>
      </button>

      {menuOpen ? (
        <section
          aria-label="What Guru is doing"
          className="max-h-[70dvh] w-[min(340px,calc(100vw-24px))] overflow-y-auto rounded-2xl border border-border bg-panel p-4 shadow-xl"
        >
          <div className="flex items-start gap-2">
            <Sparkles
              className="mt-0.5 size-5 flex-none text-highlight"
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <h3 className="text-body font-semibold break-words">
                {job.title ?? 'Guru Studio'}
              </h3>
              <p className="mt-0.5 text-ui text-ink-2 break-words">
                You asked: “{job.goal}”
              </p>
            </div>
          </div>

          {job.steps.length > 0 ? (
            <ol className="mt-3 flex flex-col gap-1">
              {job.steps.map((step) => (
                <li key={step.id} className="min-w-0">
                  <div className="flex min-h-9 items-center gap-2">
                    {step.status === 'done' ? (
                      <Check
                        className="size-4 flex-none text-success"
                        aria-hidden
                      />
                    ) : step.status === 'failed' ? (
                      <CircleAlert
                        className="size-4 flex-none text-error"
                        aria-hidden
                      />
                    ) : step.status === 'running' ? (
                      <LoaderCircle
                        className="size-4 flex-none animate-spin text-highlight"
                        aria-hidden
                      />
                    ) : (
                      <span
                        className="mx-1 size-2 flex-none rounded-full border border-border-strong"
                        aria-hidden
                      />
                    )}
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
                  {step.subtasks && step.subtasks.length > 0 ? (
                    <ul className="flex flex-col gap-0.5 pb-1 pl-6">
                      {step.subtasks.map((sub) => {
                        const meta = sub.activity
                          ? ACTIVITY_META[sub.activity]
                          : null
                        const Icon = meta?.icon
                        return (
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
                            ) : Icon && meta ? (
                              <span
                                className={cn(
                                  'flex size-5 flex-none items-center justify-center rounded-full',
                                  meta.chip,
                                )}
                              >
                                <Icon className="size-3" aria-hidden />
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
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : running ? (
            <p className="mt-3 text-ui text-ink-2" role="status">
              Making a plan…
            </p>
          ) : null}

          {job.phase === 'failed' && job.error ? (
            <p role="alert" className="mt-2 text-ui text-error break-words">
              {job.error}
            </p>
          ) : null}
          {job.phase === 'interrupted' ? (
            <p className="mt-2 text-ui text-ink-2">
              This was interrupted partway. Open Studio to resume it.
            </p>
          ) : null}

          <Button
            className="mt-3 min-h-11 w-full"
            onClick={() => {
              setMenuOpen(false)
              onOpenStudio()
            }}
          >
            Open Guru Studio
          </Button>
        </section>
      ) : null}
    </div>
  )
}
