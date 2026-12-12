// web/src/components/studio/StudioPanel.tsx
import { ArrowLeft, ArrowUpRight, ChevronRight, Trash2, Trophy } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import {
  JG_BLUR,
  JG_OPTICS_PILL,
  JG_TINT,
} from '@/components/liquid-glass-jeeguru/preset'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  fetchStudioJob,
  streamStudioRun,
  type StudioEvent,
  type StudioJobState,
} from '@/lib/api'
import { loadSessionRestore, patchSessionRestore } from '@/lib/sessionRestore'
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
import { challengeStats, todayIso } from './ChallengeView'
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
  'I am weak at thermodynamics — build my 99 percentile challenge',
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
  const [prompt, setPrompt] = useState(() => { try { return localStorage.getItem(`jeeguru:studio:prompt:v1:${accountId ?? 'signed-out'}`) ?? '' } catch { return '' } })
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(() => loadSessionRestore().studioSelectedId)
  const [renaming, setRenaming] = useState(false)
  const [renameText, setRenameText] = useState('')
  const [job, setJob] = useState<JobUi | null>(null)
  const [tab, setTab] = useState<'make' | 'creations' | 'memory'>(() => loadSessionRestore().studioShowMemory ? 'memory' : 'make')
  const [showAllExamples, setShowAllExamples] = useState(false)
  useEffect(() => {
    patchSessionRestore({ studioSelectedId: selectedId, studioShowMemory: tab === 'memory' })
  }, [selectedId, tab])
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        if (prompt) localStorage.setItem('jeeguru:studio:prompt:v1', prompt)
        else localStorage.removeItem('jeeguru:studio:prompt:v1')
      } catch { /* session only */ }
    }, 250)
    return () => window.clearTimeout(t)
  }, [prompt])
  useEffect(() => {
    patchSessionRestore({ studioSelectedId: selectedId, studioShowMemory: tab === 'memory' })
  }, [selectedId, tab])
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        if (prompt) localStorage.setItem(`jeeguru:studio:prompt:v1:${accountId ?? 'signed-out'}`, prompt)
        else localStorage.removeItem(`jeeguru:studio:prompt:v1:${accountId ?? 'signed-out'}`)
      } catch { /* session only */ }
    }, 250)
    return () => window.clearTimeout(t)
  }, [prompt, accountId])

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
        next = [
          art,
          ...next.filter(
            (i) => i.id !== art.id && i.id !== art.refreshOf,
          ),
        ]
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
      fields: j.fields,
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
    async (
      jobId: string,
      goal: string,
      token: number,
      fields?: Record<string, unknown>,
    ) => {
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
            { signal: ctrl.signal, fields },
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
    (
      goal: string,
      existingJobId?: string,
      prior?: JobUi,
      fields?: Record<string, unknown>,
    ) => {
      const jobId = existingJobId ?? newStudioJobId()
      const next: JobUi = {
        jobId,
        goal,
        fields: fields ?? prior?.fields,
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
      void runLoop(jobId, goal, token, next.fields)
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
      fields: snapshot.fields,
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
    void runLoop(snapshot.jobId, snapshot.goal, token, snapshot.fields)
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
    setTab('make')
    startJob(goal)
  }

  const startChallenge = (track: 'main' | 'advanced') => {
    if (jobRunning) return
    setSelectedId(null)
    setTab('make')
    startJob(
      track === 'advanced'
        ? 'Build my 99 percentile challenge for JEE Advanced'
        : 'Build my 99 percentile challenge for JEE Main 2027',
      undefined,
      undefined,
      { challenge: { track } },
    )
  }

  const refreshChallenge = (item: StudioArtefact) => {
    if (jobRunning) return
    const today = todayIso()
    const pastWeeks = (item.weeks ?? [])
      .map((week) => ({
        ...week,
        days: week.days.filter((d) => d.date < today),
      }))
      .filter((week) => week.days.length > 0)
    setSelectedId(null)
    startJob(
      'Refresh my 99 percentile challenge plan',
      undefined,
      undefined,
      {
        challenge: {
          track: item.track ?? 'main',
          refreshOf: item.id,
          startDate: item.startDate,
          doneTaskIds: item.progress?.doneTaskIds ?? [],
          pastWeeks,
        },
      },
    )
  }

  const dismissJob = () => {
    runTokenRef.current += 1
    abortRef.current?.abort()
    setJobBoth(null)
    saveStudioJob(accountRef.current, null)
  }

  if (!open) return null
  const tabs = [
    { id: 'make' as const, label: 'Make' },
    { id: 'creations' as const, label: items.length ? `Creations ${items.length}` : 'Creations' },
    { id: 'memory' as const, label: 'Memory' },
  ]
  return (
    <section
      aria-label="Guru Studio"
      className="mx-auto w-full max-w-[880px] px-4 pt-6 pb-16 animate-in fade-in slide-in-from-bottom-2 duration-[120ms] motion-reduce:animate-none sm:px-6"
    >
      <header>
        <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">Create</p>
        <h2 className="mt-1 font-serif text-display font-semibold tracking-[-0.02em]">Guru Studio</h2>
        <p className="mt-1 max-w-[62ch] text-ui text-ink-2">
          Tell Guru what to make — a test, a PDF, a lecture series, an
          explanation — watch it being made, and keep it here.
        </p>
      </header>

      <div className="sticky top-2 z-10 mt-5 flex justify-start">
        <div
          role="tablist"
          aria-label="Studio sections"
          data-glass-host=""
          className="glass-surface relative inline-flex overflow-hidden rounded-[999px] border border-border bg-panel/70 p-1 backdrop-blur-xl"
        >
          <GlassLayer optics={JG_OPTICS_PILL} tint={JG_TINT} blur={JG_BLUR} swell={false} pull={false} />
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={!selected && tab === t.id}
              onClick={() => { setSelectedId(null); setTab(t.id) }}
              className={
                'relative z-[1] inline-flex min-h-11 items-center justify-center rounded-[999px] px-4 text-ui font-medium whitespace-nowrap transition-colors duration-state ' +
                (!selected && tab === t.id
                  ? 'bg-highlight text-on-highlight'
                  : 'text-ink-2 hover:text-foreground')
              }
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div key={selected ? 'detail' : tab} className="mt-6 animate-in fade-in duration-[120ms] motion-reduce:animate-none">
        {!selected && tab === 'memory' ? (
          <div className="flex min-w-0 flex-col gap-3">
            <h3 className="text-title font-semibold">
              What Guru remembers about you
            </h3>
            <p className="text-ui text-ink-2">Private to your account — read it, edit it, delete it.</p>
            <MemoryView />
          </div>
        ) : selected ? (
          <div className="flex min-w-0 flex-col gap-3">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-[999px] px-2 text-ui font-medium whitespace-nowrap text-ink-2 hover:text-foreground"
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
              openSheetChapter: (chapter) => {
                onOpenChange(false)
                onOpenConceptSheetAt?.(chapter)
              },
              updateItem: (next) => {
                persist(
                  itemsRef.current.map((i) =>
                    i.id === next.id ? next : i,
                  ),
                )
              },
              refreshChallenge,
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
        ) : tab === 'creations' ? (
          <div className="flex min-w-0 flex-col gap-6">
            {items.length === 0 && !job ? (
              <div className="rounded-2xl border border-border bg-panel px-5 py-8 text-center">
                <p className="text-body font-medium">Nothing here yet</p>
                <p className="mx-auto mt-1 max-w-[42ch] text-ui text-ink-2">
                  Your tests, PDFs and lecture series will live here.
                </p>
                <Button className="mt-4 min-h-11" onClick={() => setTab('make')}>
                  Make your first one
                </Button>
              </div>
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
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            {(() => {
              const challenge = items.find((i) => i.kind === 'challenge')
              if (challenge) {
                const stats = challengeStats(challenge)
                const pct = stats.total
                  ? Math.round((stats.done / stats.total) * 100)
                  : 0
                const todays = (challenge.weeks ?? [])
                  .flatMap((w) => w.days)
                  .find((d) => d.date === todayIso())
                return (
                  <button
                    type="button"
                    onClick={() => setSelectedId(challenge.id)}
                    className="w-full rounded-2xl border border-highlight/50 bg-raised p-4 text-left transition-colors hover:border-highlight"
                  >
                    <span className="flex items-center gap-2 text-body font-semibold break-words">
                      <Trophy
                        className="size-5 flex-none text-highlight"
                        aria-hidden
                      />
                      99 Percentile Challenge ·{' '}
                      {challenge.examLabel ?? 'your exam'}
                    </span>
                    <span
                      className="mt-3 block h-2.5 overflow-hidden rounded-[999px] bg-panel"
                      role="progressbar"
                      aria-valuenow={pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="Challenge tasks finished"
                    >
                      <span
                        className="block h-full rounded-[999px] bg-highlight"
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                    <span className="mt-1.5 block text-meta font-semibold text-ink-2">
                      {stats.done} of {stats.total} tasks done
                    </span>
                    {todays ? (
                      <span className="mt-2 block text-ui text-ink-2 break-words">
                        Today:{' '}
                        {todays.tasks.map((t) => t.title).join(' · ')}
                      </span>
                    ) : (
                      <span className="mt-2 block text-ui text-ink-2">
                        Tap to see your dated plan.
                      </span>
                    )}
                  </button>
                )
              }
              return (
                <section
                  aria-label="99 Percentile Challenge"
                  className="rounded-2xl border border-highlight/50 bg-raised p-4"
                >
                  <p className="flex items-center gap-2 text-body font-semibold break-words">
                    <Trophy
                      className="size-5 flex-none text-highlight"
                      aria-hidden
                    />
                    The 99 Percentile Challenge
                  </p>
                  <p className="mt-1 text-ui text-ink-2 break-words">
                    A dated plan to your exam, weighted to the chapters
                    that need you most — from your real attempts and
                    study notes. Pick your track:
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      className="min-h-11"
                      disabled={jobRunning}
                      onClick={() => startChallenge('main')}
                    >
                      JEE Main 2027 · Jan + April
                    </Button>
                    <Button
                      variant="outline"
                      className="min-h-11"
                      disabled={jobRunning}
                      onClick={() => startChallenge('advanced')}
                    >
                      JEE Advanced · May
                    </Button>
                  </div>
                  <button
                    type="button"
                    disabled={jobRunning}
                    onClick={() =>
                      submitGoal(
                        'I am weak at thermodynamics — build my 99 percentile challenge',
                      )
                    }
                    className="mt-2 inline-flex min-h-11 items-center text-left text-ui font-medium text-highlight break-words"
                  >
                    Or say it your way: “I am weak at thermodynamics”
                  </button>
                </section>
              )
            })()}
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
                placeholder="Make me… e.g. a thermodynamics test"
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
              <section aria-label="Start from an example">
                <h3 className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
                  Start from
                </h3>
                <ul className="mt-2 divide-y divide-border rounded-2xl border border-border bg-panel">
                  {(showAllExamples ? EXAMPLES : EXAMPLES.slice(0, 4)).map((ex) => (
                    <li key={ex}>
                      <button
                        type="button"
                        onClick={() => submitGoal(ex)}
                        className="flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left text-ui text-ink-2 transition-colors duration-state hover:bg-raised hover:text-foreground"
                      >
                        <span className="min-w-0 flex-1 break-words">{ex}</span>
                        <ArrowUpRight className="size-4 flex-none text-ink-3" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
                {EXAMPLES.length > 4 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllExamples((v) => !v)}
                    className="mt-1 inline-flex min-h-11 items-center px-2 text-ui font-medium text-ink-2 hover:text-foreground"
                  >
                    {showAllExamples ? 'Show fewer' : `Show ${EXAMPLES.length - 4} more`}
                  </button>
                ) : null}
              </section>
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

          </div>
        )}
      </div>
    </section>
  )
}
