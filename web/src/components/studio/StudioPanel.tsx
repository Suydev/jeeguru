// web/src/components/studio/StudioPanel.tsx
import { ArrowLeft, Brain, ChevronRight, Sparkles, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  fetchStudioJob,
  streamStudioRun,
  type StudioEvent,
  type StudioJobState,
} from '@/lib/api'
import {
  loadStudio,
  loadStudioJob,
  newStudioJobId,
  saveStudio,
  saveStudioJob,
  type StudioArtefact,
  type StudioStepState,
} from '@/lib/studioStore'
import { cn } from '@/lib/utils'
import { publishStudioJob } from './activityStore'
import { JobCard, type JobUi } from './JobCard'
import { STUDIO_KIND_ORDER, kindDef } from './kinds'
import { MemoryView } from './MemoryView'

/**
 * Guru Studio (Suyash, 2026-12-10): the student's own space, now a
 * real agent workspace. Tell Guru what to make — a timed test, a PDF
 * to print, a lecture series, a written explanation, a PYQ set with
 * reasons — and Guru plans it in the open: steps tick off live,
 * smaller pieces of work run underneath, and the finished creations
 * are kept here. The job runs on the server, so closing Studio (or
 * the tab) never loses it: a saved snapshot reattaches on return,
 * and if the server has forgotten the job the student gets an honest
 * "interrupted" card with Resume. Nothing is invented: every
 * question id comes from the real bank.
 */

const EXAMPLES = [
  'Why do I keep losing marks in rotation? Autopsy it',
  'Make my trap passport',
  'Make me a 15-question test on thermodynamics',
  'A PDF of the best rotation questions with answers',
  'Teach me electrostatics as a lecture series',
  'Explain amines properly, from the notes',
  'Best questions from the bank on optics, and why each one',
]

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface StudioPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  accountId: string | null
  onAttemptPyq?: (qids: string[], startIndex: number, title?: string) => void
  onOpenConceptSheetAt?: (chapter: string) => void
}

export default function StudioPanel({
  open,
  onOpenChange,
  accountId,
  onAttemptPyq,
  onOpenConceptSheetAt,
}: StudioPanelProps) {
  const [items, setItems] = useState<StudioArtefact[]>([])
  const [prompt, setPrompt] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameText, setRenameText] = useState('')
  const [job, setJob] = useState<JobUi | null>(null)
  const [showMemory, setShowMemory] = useState(false)

  const itemsRef = useRef<StudioArtefact[]>([])
  const jobRef = useRef<JobUi | null>(null)
  const accountRef = useRef(accountId)
  accountRef.current = accountId
  const openRef = useRef(open)
  openRef.current = open
  /** Bumped whenever a run loop is superseded, so stale loops stop. */
  const runTokenRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const persist = useCallback((next: StudioArtefact[]) => {
    itemsRef.current = next
    setItems(next)
    saveStudio(accountRef.current, next)
  }, [])

  const mergeArtefacts = useCallback(
    (incoming: StudioArtefact[]) => {
      if (incoming.length === 0) return
      let next = itemsRef.current
      for (const art of incoming) {
        next = [art, ...next.filter((i) => i.id !== art.id)]
      }
      // Newest first, like the list has always read.
      next = [...next].sort((a, b) => b.createdAt - a.createdAt)
      persist(next)
    },
    [persist],
  )

  const setJobBoth = useCallback((next: JobUi | null) => {
    jobRef.current = next
    setJob(next)
    // The job lives above the panel too, so the background activity
    // dot keeps showing Guru working while Studio is closed.
    publishStudioJob(next)
  }, [])

  const saveSnapshot = useCallback((j: JobUi) => {
    saveStudioJob(accountRef.current, {
      jobId: j.jobId,
      goal: j.goal,
      title: j.title,
      steps: j.steps,
      startedAt: j.startedAt,
    })
  }, [])

  /** Fold one streamed event into the job card + creations. */
  const applyEvent = useCallback(
    (ev: StudioEvent, arrived: string[]) => {
      const current = jobRef.current
      if (!current) return
      if (ev.type === 'artefact') {
        arrived.push(ev.artefact.id)
        mergeArtefacts([ev.artefact])
        return
      }
      let next: JobUi = current
      if (ev.type === 'plan') {
        next = {
          ...current,
          title: ev.title || current.title,
          steps: ev.steps.map((s) => {
            const prior = current.steps.find((p) => p.id === s.id)
            return prior
              ? { ...prior, title: s.title }
              : { id: s.id, title: s.title, status: 'pending' as const }
          }),
        }
      } else if (ev.type === 'step') {
        const known = current.steps.some((s) => s.id === ev.id)
        next = {
          ...current,
          steps: known
            ? current.steps.map((s) =>
                s.id === ev.id
                  ? { ...s, status: ev.status, message: ev.message ?? s.message, activity: ev.activity ?? s.activity }
                  : s,
              )
            : [
                ...current.steps,
                {
                  id: ev.id,
                  title: ev.message ?? 'Working on it',
                  status: ev.status,
                  message: ev.message,
                  activity: ev.activity,
                },
              ],
        }
      } else if (ev.type === 'subtask') {
        const known = current.steps.some((s) => s.id === ev.stepId)
        const steps = known
          ? current.steps
          : [
              ...current.steps,
              {
                id: ev.stepId,
                title: 'Working on it',
                status: 'running' as const,
              },
            ]
        next = {
          ...current,
          steps: steps.map((s) => {
            if (s.id !== ev.stepId) return s
            const subtasks = s.subtasks ?? []
            const exists = subtasks.some((t) => t.id === ev.id)
            return {
              ...s,
              subtasks: exists
                ? subtasks.map((t) =>
                    t.id === ev.id
                      ? { ...t, title: ev.title || t.title, status: ev.status, message: ev.message ?? t.message, activity: ev.activity ?? t.activity }
                      : t,
                  )
                : [
                    ...subtasks,
                    { id: ev.id, title: ev.title, status: ev.status, message: ev.message, activity: ev.activity },
                  ],
            }
          }),
        }
      } else if (ev.type === 'error') {
        next = { ...current, error: ev.message }
      }
      if (next !== current) {
        setJobBoth(next)
        if (next.phase === 'running') saveSnapshot(next)
      }
    },
    [mergeArtefacts, saveSnapshot, setJobBoth],
  )

  /** Fold a polled job state in (reconnect / return). */
  const applyJobState = useCallback(
    (state: StudioJobState, arrived: string[]) => {
      const current = jobRef.current
      if (!current || current.jobId !== state.jobId) return
      mergeArtefacts(state.artefacts)
      for (const art of state.artefacts) {
        if (!arrived.includes(art.id)) arrived.push(art.id)
      }
      const steps: StudioStepState[] = state.steps.map((s) => {
        const prior = current.steps.find((p) => p.id === s.id)
        return { ...s, subtasks: s.subtasks ?? prior?.subtasks }
      })
      const next: JobUi = {
        ...current,
        title: state.title ?? current.title,
        steps: steps.length > 0 ? steps : current.steps,
        error: state.error ?? current.error,
      }
      setJobBoth(next)
      if (next.phase === 'running') saveSnapshot(next)
    },
    [mergeArtefacts, saveSnapshot, setJobBoth],
  )

  const finishJob = useCallback(
    (phase: 'done' | 'failed' | 'interrupted', arrived: string[]) => {
      const current = jobRef.current
      if (!current) return
      const next: JobUi = { ...current, phase, reconnecting: false }
      setJobBoth(next)
      if (phase === 'interrupted') {
        // Keep the snapshot: Resume needs the same jobId + goal.
        saveSnapshot(next)
      } else {
        saveStudioJob(accountRef.current, null)
        if (phase === 'done' && arrived.length > 0 && openRef.current) {
          setSelectedId(arrived[0])
        }
      }
    },
    [saveSnapshot, setJobBoth],
  )

  /**
   * Stream one job to its end, rejoining after drops: poll the job,
   * and while it is still running re-POST the same jobId (the server
   * replays what we missed). A 404 from the poll means the server
   * forgot the job — that lands on the interrupted card, never a
   * silent restart.
   */
  const runLoop = useCallback(
    async (jobId: string, goal: string, token: number) => {
      const arrived: string[] = []
      let reconnects = 0
      const stale = () => runTokenRef.current !== token
      for (;;) {
        let sawDone = false
        let sawError = false
        const ctrl = new AbortController()
        abortRef.current = ctrl
        try {
          await streamStudioRun(
            goal,
            jobId,
            (ev) => {
              if (stale()) return
              if (ev.type === 'done') sawDone = true
              if (ev.type === 'error') sawError = true
              applyEvent(ev, arrived)
            },
            { signal: ctrl.signal },
          )
        } catch {
          if (stale() || ctrl.signal.aborted) return
          // Transport drop: fall through to the reconnect poll.
        }
        if (stale()) return
        if (sawDone) {
          finishJob(sawError ? 'failed' : 'done', arrived)
          return
        }
        // The stream ended without done: the job may still be
        // running server-side. Poll before deciding anything.
        reconnects += 1
        if (reconnects > 10) {
          finishJob('interrupted', arrived)
          return
        }
        // Only say "Reconnecting…" if the gap actually lasts.
        const noteTimer = window.setTimeout(() => {
          const current = jobRef.current
          if (!stale() && current?.phase === 'running') {
            setJobBoth({ ...current, reconnecting: true })
          }
        }, 4000)
        await sleep(Math.min(1500 * reconnects, 6000))
        if (stale()) {
          window.clearTimeout(noteTimer)
          return
        }
        let state: StudioJobState | null | undefined
        try {
          state = await fetchStudioJob(jobId)
        } catch {
          state = undefined // unreachable, not forgotten: keep trying
        }
        window.clearTimeout(noteTimer)
        if (stale()) return
        if (state === null) {
          finishJob('interrupted', arrived)
          return
        }
        if (state) {
          applyJobState(state, arrived)
          if (state.status === 'done') {
            finishJob('done', arrived)
            return
          }
          if (state.status === 'failed') {
            finishJob('failed', arrived)
            return
          }
        }
        const current = jobRef.current
        if (current?.reconnecting) {
          setJobBoth({ ...current, reconnecting: false })
        }
        // Still running (or unreachable): loop re-POSTs and rejoins.
      }
    },
    [applyEvent, applyJobState, finishJob, setJobBoth],
  )

  const startJob = useCallback(
    (goal: string, existingJobId?: string, prior?: JobUi) => {
      const jobId = existingJobId ?? newStudioJobId()
      const next: JobUi = {
        jobId,
        goal,
        title: prior?.title,
        steps: prior?.steps ?? [],
        phase: 'running',
        startedAt: prior?.startedAt ?? Date.now(),
      }
      const token = runTokenRef.current + 1
      runTokenRef.current = token
      abortRef.current?.abort()
      setJobBoth(next)
      saveSnapshot(next)
      setError(null)
      void runLoop(jobId, goal, token)
    },
    [runLoop, saveSnapshot, setJobBoth],
  )

  /**
   * Leave-and-return: on open, if a snapshot says a job was running
   * and this mount is not already streaming it, poll first — a 404
   * is the honest interrupted state; a live job is rejoined.
   */
  const reattach = useCallback(async () => {
    const snapshot = loadStudioJob(accountRef.current)
    if (!snapshot) return
    const current = jobRef.current
    if (current?.jobId === snapshot.jobId && current.phase === 'running') {
      return // already streaming it in this mount
    }
    const restored: JobUi = {
      jobId: snapshot.jobId,
      goal: snapshot.goal,
      title: snapshot.title,
      steps: snapshot.steps,
      phase: 'running',
      startedAt: snapshot.startedAt,
    }
    const token = runTokenRef.current + 1
    runTokenRef.current = token
    setJobBoth(restored)
    let state: StudioJobState | null | undefined
    try {
      state = await fetchStudioJob(snapshot.jobId)
    } catch {
      state = undefined
    }
    if (runTokenRef.current !== token) return
    if (state === null) {
      finishJob('interrupted', [])
      return
    }
    if (state) {
      const arrived: string[] = []
      applyJobState(state, arrived)
      if (state.status === 'done') {
        finishJob('done', arrived)
        return
      }
      if (state.status === 'failed') {
        finishJob('failed', arrived)
        return
      }
    }
    void runLoop(snapshot.jobId, snapshot.goal, token)
  }, [applyJobState, finishJob, runLoop, setJobBoth])

  useEffect(() => {
    if (!open) return
    const loaded = loadStudio(accountId)
    itemsRef.current = loaded
    setItems(loaded)
    setError(null)
    void reattach()
  }, [open, accountId, reattach])

  // Unmount only: drop the stream. The job itself keeps running
  // server-side and the snapshot reattaches next time.
  useEffect(
    () => () => {
      runTokenRef.current += 1
      abortRef.current?.abort()
    },
    [],
  )

  const selected = items.find((i) => i.id === selectedId) ?? null
  const jobRunning = job?.phase === 'running'

  const submitGoal = (raw: string) => {
    const goal = raw.trim()
    if (!goal || jobRunning) return
    setPrompt('')
    setSelectedId(null)
    setShowMemory(false)
    startJob(goal)
  }

  const dismissJob = () => {
    runTokenRef.current += 1
    abortRef.current?.abort()
    setJobBoth(null)
    saveStudioJob(accountRef.current, null)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[92dvh] overflow-x-hidden overflow-y-auto sm:max-w-2xl"
        showCloseButton={false}
      >
        {/* Own Close, scoped to Studio: the shared dialog close is
            28/32px, under the 44px tap-target floor. */}
        <DialogClose
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute top-2 right-2 size-11 min-h-11 min-w-11"
              aria-label="Close"
            />
          }
        >
          <X aria-hidden />
        </DialogClose>
        <DialogHeader className="pr-12">
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-5 text-highlight" aria-hidden />
            Guru Studio
          </DialogTitle>
          <DialogDescription>
            Your space. Tell Guru what to make — a test, a PDF, a lecture
            series, an explanation — watch it being made, and keep it
            here.
          </DialogDescription>
        </DialogHeader>

        {showMemory ? (
          <div className="flex min-w-0 flex-col gap-3">
            <button
              type="button"
              onClick={() => setShowMemory(false)}
              className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-full px-2 text-ui font-medium whitespace-nowrap text-ink-2 hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden /> Back to Studio
            </button>
            <h3 className="text-title font-semibold">
              What Guru remembers about you
            </h3>
            <MemoryView />
          </div>
        ) : selected ? (
          <div className="flex min-w-0 flex-col gap-3">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-full px-2 text-ui font-medium whitespace-nowrap text-ink-2 hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden /> All my creations
            </button>
            {renaming ? (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  const t = renameText.trim()
                  if (t) {
                    persist(
                      items.map((i) =>
                        i.id === selected.id ? { ...i, title: t } : i,
                      ),
                    )
                  }
                  setRenaming(false)
                }}
              >
                <Input
                  value={renameText}
                  onChange={(e) => setRenameText(e.target.value)}
                  aria-label="New name"
                  autoFocus
                  className="min-h-11"
                />
                <Button type="submit" className="min-h-11">
                  Save
                </Button>
              </form>
            ) : (
              <h3 className="text-title font-semibold break-words">
                {selected.title}
              </h3>
            )}
            <p className="text-ui text-ink-2 break-words">
              You asked: “{selected.prompt}”
            </p>

            {kindDef(selected.kind).detail(selected, {
              startSet: (item) => {
                onOpenChange(false)
                onAttemptPyq?.(item.qids, 0, item.title)
              },
              openSheet: (item) => {
                onOpenChange(false)
                if (item.chapterName) onOpenConceptSheetAt?.(item.chapterName)
              },
              startQids: (qids, title) => {
                onOpenChange(false)
                onAttemptPyq?.(qids, 0, title)
              },
            })}

            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                variant="ghost"
                className="min-h-11"
                onClick={() => {
                  setRenameText(selected.title)
                  setRenaming(true)
                }}
              >
                Rename
              </Button>
              <Button
                variant="ghost"
                className="min-h-11 text-error"
                onClick={() => {
                  persist(items.filter((i) => i.id !== selected.id))
                  setSelectedId(null)
                }}
              >
                <Trash2 aria-hidden /> Delete
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                submitGoal(prompt)
              }}
            >
              <Textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Make me… e.g. a 15-question test on thermodynamics"
                aria-label="What should Guru make?"
                rows={2}
                className="min-h-11 resize-none"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    submitGoal(prompt)
                  }
                }}
              />
              <div className="flex items-center gap-3">
                <Button
                  type="submit"
                  disabled={jobRunning || !prompt.trim()}
                  className="min-h-11"
                >
                  {jobRunning ? 'Guru is working…' : 'Make it'}
                </Button>
                {jobRunning ? (
                  <p className="text-meta text-ink-3">
                    One thing at a time — this one is still being made.
                  </p>
                ) : null}
              </div>
            </form>
            {!jobRunning ? (
              <div className="flex flex-wrap gap-2">
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => submitGoal(ex)}
                    className="min-h-11 rounded-full border border-border bg-panel px-3.5 text-left text-ui text-ink-2 transition-colors hover:border-border-strong hover:text-foreground"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-ui text-error">
                {error}
              </p>
            ) : null}

            {job ? (
              <JobCard
                job={job}
                onResume={() => {
                  // Interrupted: the server forgot it, so Resume
                  // re-POSTs the same jobId + goal. Failed: the
                  // server remembers that job as finished, so trying
                  // again needs a fresh jobId for the same ask.
                  if (job.phase === 'interrupted') {
                    startJob(job.goal, job.jobId, job)
                  } else {
                    startJob(job.goal)
                  }
                }}
                onDismiss={dismissJob}
              />
            ) : null}

            {items.length === 0 && !job ? (
              <p className="py-4 text-center text-ui text-ink-3">
                Nothing here yet. Ask Guru to make your first test, PDF
                or lecture series.
              </p>
            ) : (
              [...STUDIO_KIND_ORDER, 'more'].map((kind) => {
                const group =
                  kind === 'more'
                    ? items.filter(
                        (i) =>
                          !STUDIO_KIND_ORDER.includes(
                            i.kind as (typeof STUDIO_KIND_ORDER)[number],
                          ),
                      )
                    : items.filter((i) => i.kind === kind)
                if (group.length === 0) return null
                const def = kindDef(kind)
                const Icon = def.icon
                return (
                  <section key={kind} aria-label={def.label}>
                    <h3 className="mb-2 text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
                      {def.label}
                    </h3>
                    <ul className="flex flex-col gap-2">
                      {group.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedId(item.id)}
                            className={cn(
                              'flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border bg-panel px-4 py-3 text-left transition-colors hover:border-border-strong hover:bg-raised',
                            )}
                          >
                            <span className="flex size-10 flex-none items-center justify-center rounded-xl bg-highlight/12 text-highlight">
                              <Icon className="size-5" aria-hidden />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-body font-medium">
                                {item.title}
                              </span>
                              <span className="block text-meta text-ink-3">
                                {kindDef(item.kind).meta(item)}
                              </span>
                            </span>
                            <ChevronRight
                              className="size-4 flex-none text-ink-3"
                              aria-hidden
                            />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )
              })
            )}

            <button
              type="button"
              onClick={() => setShowMemory(true)}
              className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border bg-panel px-4 py-3 text-left transition-colors hover:border-border-strong hover:bg-raised"
            >
              <span className="flex size-10 flex-none items-center justify-center rounded-xl bg-citation/10 text-citation">
                <Brain className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body font-medium">
                  What Guru remembers about you
                </span>
                <span className="block text-meta text-ink-3">
                  Private to your account — read it, edit it, delete it
                </span>
              </span>
              <ChevronRight className="size-4 flex-none text-ink-3" aria-hidden />
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
