import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bookmark, BookmarkCheck, Check, ChevronDown, ChevronLeft, ChevronRight, Eraser, Grid3X3, Timer, X } from 'lucide-react'

import { QuestionText } from '@/components/question/QuestionText'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { fetchChapterDrill, fetchDrillQuestion, type PyqDrillQuestion, type PyqDrillRow } from '@/lib/api'
import {
  NTA_STATE_LABELS,
  formatClock,
  isExpired,
  listChapterSittings,
  ntaState,
  pickedFor,
  remainingMs,
  saveChapterSitting,
  scoreSitting,
  stateCounts,
  stateFor,
  type ChapterSitting,
  type NtaState,
  type ScorableQuestion,
} from '@/lib/chapterChallenge'
import { recordAttempt, type AttemptRecord } from '@/lib/pyqAttemptStore'
import { cn } from '@/lib/utils'

/** The scorer needs the bank record's required fields; the API may omit them. */
function scorable(question: PyqDrillQuestion): ScorableQuestion {
  return {
    ...question,
    exam: question.exam ?? '',
    year: question.year ?? 0,
    type: question.type ?? '',
    correct: question.correct ?? [],
    answer: question.answer ?? null,
    answerSpec: question.answerSpec ?? null,
    gapFlags: question.gapFlags ?? [],
  }
}

const STATE_ORDER: NtaState[] = ['answered', 'marked', 'answered-marked', 'not-answered', 'not-visited']

const STATE_CHIP: Record<NtaState, string> = {
  'answered': 'border-transparent bg-success-solid text-white',
  'marked': 'border-transparent bg-highlight text-on-highlight',
  'answered-marked': 'border-transparent bg-highlight text-on-highlight',
  'not-answered': 'border-transparent bg-error-solid text-white',
  'not-visited': 'border-border bg-raised text-ink-2',
}

/** Palette sections: consecutive questions from the same paper, headed by
 * the bank's own paper name — the same grouping the drill palette uses, so
 * both surfaces name and order groups identically. Global numbering and the
 * five NTA states are untouched. */
function paletteGroups(sitting: ChapterSitting, rows: Record<string, PyqDrillRow>): { label: string | null; indices: number[] }[] {
  const groups: { label: string | null; key: string; indices: number[] }[] = []
  sitting.qids.forEach((qid, i) => {
    const row = rows[qid]
    const key = row ? (row.paperKey || row.paperTitle || '') : ''
    const label = row ? (row.paperTitle || `${row.exam ?? ''} ${row.year ?? ''}`.trim() || null) : null
    const last = groups[groups.length - 1]
    if (last && last.key === key && key !== '') last.indices.push(i)
    else groups.push({ label, key, indices: [i] })
  })
  return groups.map(({ label, indices }) => ({ label, indices }))
}

function Palette({ sitting, rows, index, onJump, onClose }: {
  sitting: ChapterSitting
  rows: Record<string, PyqDrillRow>
  index: number
  onJump: (i: number) => void
  onClose?: () => void
}) {
  const counts = stateCounts(sitting)
  const groups = paletteGroups(sitting, rows)
  const countFor = (state: NtaState) =>
    state === 'answered' ? counts.answered
    : state === 'marked' ? counts.marked
    : state === 'answered-marked' ? counts.answeredMarked
    : state === 'not-answered' ? counts.notAnswered
    : counts.notVisited
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-ui font-semibold">Question palette</h2>
        {onClose && <Button variant="ghost" size="icon-lg" onClick={onClose} aria-label="Close palette"><X /></Button>}
      </div>
      <ul className="mb-3 space-y-1.5" aria-label="Palette legend">
        {STATE_ORDER.map((state) => (
          <li key={state} className="flex items-center gap-2 text-meta text-ink-2">
            <span className={cn('relative inline-flex size-6 flex-none items-center justify-center rounded-md border text-[11px] font-semibold', STATE_CHIP[state])}>
              {countFor(state)}
              {state === 'answered-marked' && <span className="absolute -right-1 -top-1 size-2.5 rounded-full bg-success ring-2 ring-panel" />}
            </span>
            {NTA_STATE_LABELS[state]}
          </li>
        ))}
      </ul>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {groups.map((group, gi) => (
          <div key={gi} className={gi > 0 ? 'mt-4' : undefined}>
            {group.label && (
              <h3 className="mb-1.5 text-meta font-semibold text-ink-2" data-palette-group={group.label}>{group.label}</h3>
            )}
            <div className="grid grid-cols-5 gap-1.5" aria-label={group.label ?? 'All questions'}>
              {group.indices.map((i) => {
                const qid = sitting.qids[i]
                const state = ntaState(stateFor(sitting, qid))
                return (
                  <button
                    key={qid}
                    type="button"
                    data-palette-q={i + 1}
                    data-palette-state={state}
                    onClick={() => onJump(i)}
                    aria-label={`Question ${i + 1}, ${NTA_STATE_LABELS[state]}${i === index ? ', current' : ''}`}
                    aria-current={i === index || undefined}
                    className={cn(
                      'relative flex min-h-10 items-center justify-center rounded-md border text-meta font-semibold tabular-nums',
                      STATE_CHIP[state],
                      i === index && 'ring-2 ring-foreground ring-offset-2 ring-offset-panel',
                    )}
                  >
                    {i + 1}
                    {state === 'answered-marked' && <span className="absolute -right-1 -top-1 size-2.5 rounded-full bg-success ring-2 ring-panel" />}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function VerdictChip({ status }: { status: string }) {
  const label = status === 'correct' ? 'Correct' : status === 'wrong' ? 'Incorrect' : status === 'partial' ? 'Partially correct' : status === 'unscored' ? 'Self-check' : 'Skipped'
  return (
    <span className={cn(
      'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-meta font-semibold',
      status === 'correct' && 'bg-success/10 text-success',
      status === 'wrong' && 'bg-error/10 text-error',
      status === 'partial' && 'bg-highlight/15 text-highlight',
      (status === 'skipped' || status === 'unscored') && 'bg-raised text-ink-2',
    )}>
      {status === 'correct' && <Check className="size-3.5" />}
      {label}
    </span>
  )
}

export function ChapterChallengeScreen({ sittingId, onExit, onRetake }: {
  sittingId: string
  onExit: () => void
  onRetake?: (sitting: ChapterSitting) => void
}) {
  const [sitting, setSitting] = useState<ChapterSitting | null>(() =>
    listChapterSittings().find((s) => s.id === sittingId) ?? null)
  const [payloads, setPayloads] = useState<Record<string, PyqDrillQuestion>>({})
  const [rows, setRows] = useState<Record<string, PyqDrillRow>>({})
  const [loadError, setLoadError] = useState<string | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [submitting, setSubmitting] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const sittingRef = useRef(sitting)
  const inFlight = useRef<Set<string>>(new Set())
  const enteredAt = useRef(Date.now())
  const submittingRef = useRef(false)

  /** The single write path: every mutation lands in the store immediately,
   * which is what makes closing the tab mid-sitting lossless. */
  const commit = useCallback((next: ChapterSitting) => {
    sittingRef.current = next
    saveChapterSitting(next)
    setSitting(next)
  }, [])

  const mutate = useCallback((fn: (s: ChapterSitting) => ChapterSitting) => {
    const current = sittingRef.current
    if (!current) return
    const next = fn(current)
    if (next !== current) commit(next)
  }, [commit])

  /** Bank the dwell time of the question on screen into a sitting copy. */
  const withDwell = useCallback((s: ChapterSitting, atMs: number): ChapterSitting => {
    const spent = atMs - enteredAt.current
    enteredAt.current = atMs
    if (spent <= 0 || s.status !== 'active') return s
    const current = s.qids[s.index]
    if (!current) return s
    const st = stateFor(s, current)
    return { ...s, states: { ...s.states, [current]: { ...st, timeMs: st.timeMs + spent } } }
  }, [])

  const goTo = useCallback((next: number) => {
    setPaletteOpen(false)
    mutate((s) => {
      const banked = withDwell(s, Date.now())
      const clamped = Math.max(0, Math.min(banked.qids.length - 1, next))
      const target = banked.qids[clamped]
      if (!target) return banked
      const st = stateFor(banked, target)
      return {
        ...banked,
        index: clamped,
        states: st.visited ? banked.states : { ...banked.states, [target]: { ...st, visited: true } },
      }
    })
  }, [mutate, withDwell])

  const index = sitting?.index ?? 0
  const qid = sitting?.qids[index]
  const question = qid ? payloads[qid] : undefined
  const state = sitting && qid ? stateFor(sitting, qid) : null
  const active = sitting?.status === 'active'

  // Light rows for the whole set, for the palette's paper grouping. The
  // palette falls back to one flat grid until (or unless) these arrive.
  const rowsFor = useRef<string | null>(null)
  useEffect(() => {
    if (!sitting || rowsFor.current === sitting.id) return
    rowsFor.current = sitting.id
    void fetchChapterDrill({
      id: sitting.chapterId,
      name: sitting.chapterName,
      subject: sitting.subject,
      count: sitting.qids.length,
    })
      .then((queue) => {
        const map: Record<string, PyqDrillRow> = {}
        for (const row of queue.questions ?? []) map[row.qid] = row
        if (Object.keys(map).length) setRows(map)
      })
      .catch(() => undefined)
  }, [sitting])

  // Fetch the question on screen (and warm its neighbours).
  useEffect(() => {
    if (!sitting || sitting.status !== 'active' || !qid) return
    const wanted = [qid, sitting.qids[index + 1], sitting.qids[index - 1]].filter(Boolean) as string[]
    for (const id of wanted) {
      if (payloads[id] || inFlight.current.has(id)) continue
      inFlight.current.add(id)
      if (id === qid) setLoadError(null)
      void fetchDrillQuestion(id)
        .then((full) => setPayloads((old) => ({ ...old, [id]: full })))
        .catch((err: unknown) => { if (id === qid) setLoadError(err instanceof Error ? err.message : 'Could not load this question') })
        .finally(() => inFlight.current.delete(id))
    }
  }, [qid, index, sitting, payloads])

  // The one countdown: a wall-clock deadline, ticking while the sitting lives.
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [active])

  const submit = useCallback(async () => {
    const current = sittingRef.current
    if (!current || current.status !== 'active' || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    const banked = withDwell(current, Date.now())
    commit(banked)
    try {
      // Score from full payloads; fetch whichever questions were never opened.
      const full: Record<string, PyqDrillQuestion> = { ...payloads }
      const missing = banked.qids.filter((id) => !full[id])
      for (let i = 0; i < missing.length; i += 8) {
        const chunk = await Promise.all(missing.slice(i, i + 8).map((id) => fetchDrillQuestion(id)))
        for (const item of chunk) full[item.qid] = item
      }
      setPayloads(full)
      const questions = banked.qids.map((id) => scorable(full[id]))
      const result = scoreSitting(questions, banked, Date.now())
      const done: ChapterSitting = { ...banked, status: 'submitted', submittedAt: Date.now(), result }
      commit(done)
      // Answered questions join the student's attempt history, like drill checks.
      for (const item of questions) {
        const st = stateFor(banked, item.qid)
        const picked = pickedFor(item.type, st.answer)
        if (!picked) continue
        const verdict = result.verdicts[item.qid]
        const record: AttemptRecord = {
          attemptId: `${banked.id}-${item.qid}`,
          sessionId: banked.id,
          qid: item.qid,
          mode: 'chapter-challenge',
          filtersSnapshot: { chapterId: banked.chapterId, subject: banked.subject, source: 'chapter-challenge' },
          picked,
          correctAnswer: item.correct?.length ? { kind: 'options', value: item.correct } : item.answerSpec ?? null,
          isCorrect: verdict?.status === 'correct',
          isPartial: verdict?.status === 'partial',
          score: verdict?.score ?? null,
          maxScore: verdict?.maxScore ?? null,
          timeSpentMs: st.timeMs,
          checkedAt: new Date().toISOString(),
          questionType: item.type ?? '',
          exam: item.exam ?? '',
          year: item.year ?? 0,
          paperKey: item.paperKey ?? '',
          subject: item.subject ?? banked.subject,
          chapterId: item.chapterId ?? banked.chapterId,
          topicId: item.topicId ?? '',
          gapFlags: item.gapFlags ?? [],
          image_missing: false,
        }
        try { recordAttempt(record) } catch { /* one bad record never blocks the result */ }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not score this sitting. Your answers are saved — submit again.')
      submittingRef.current = false
      setSubmitting(false)
    }
  }, [commit, payloads, withDwell])

  // Time up: the sitting submits itself with whatever is saved.
  const expired = sitting ? isExpired(sitting, now) : false
  useEffect(() => {
    if (expired) void submit()
  }, [expired, submit])

  if (!sitting) {
    return createPortal(
      <section className="fixed inset-0 z-[70] flex items-center justify-center bg-background p-6 text-foreground" data-chapter-challenge-screen>
        <div className="text-center">
          <p className="text-ui text-ink-2">This sitting is no longer available.</p>
          <Button className="mt-4" onClick={onExit}>Back to the challenge</Button>
        </div>
      </section>,
      document.body,
    )
  }

  const total = sitting.qids.length
  const counts = stateCounts(sitting)
  const left = remainingMs(sitting, now)
  const result = sitting.result

  const select = (optionId: string) => {
    if (!question || !qid || !active) return
    mutate((s) => {
      const st = stateFor(s, qid)
      let answer: string
      if (question.type === 'mcqm') {
        const chosen = st.answer.split(',').map((x) => x.trim()).filter(Boolean)
        answer = (chosen.includes(optionId) ? chosen.filter((x) => x !== optionId) : [...chosen, optionId]).join(',')
      } else {
        answer = optionId
      }
      return { ...s, states: { ...s.states, [qid]: { ...st, answer, visited: true } } }
    })
  }

  const toggleMark = () => {
    if (!qid || !active) return
    mutate((s) => {
      const st = stateFor(s, qid)
      return { ...s, states: { ...s.states, [qid]: { ...st, marked: !st.marked, visited: true } } }
    })
  }

  const clearResponse = () => {
    if (!qid || !active) return
    mutate((s) => {
      const st = stateFor(s, qid)
      return { ...s, states: { ...s.states, [qid]: { ...st, answer: '', visited: true } } }
    })
  }

  const exit = () => {
    const current = sittingRef.current
    if (current && current.status === 'active') commit(withDwell(current, Date.now()))
    onExit()
  }

  const palette = (
    <Palette
      sitting={sitting}
      rows={rows}
      index={index}
      onJump={goTo}
      onClose={paletteOpen ? () => setPaletteOpen(false) : undefined}
    />
  )

  return createPortal(
    <section className="fixed inset-0 z-[70] flex min-h-dvh flex-col bg-background text-foreground" data-chapter-challenge-screen data-chapter-id={sitting.chapterId}>
      <header className="flex min-h-14 flex-none items-center gap-2 border-b border-border bg-panel px-2 sm:px-4">
        <Button variant="ghost" size="icon-lg" className="min-h-11 min-w-11" onClick={exit} aria-label="Exit sitting (progress is saved)"><X /></Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-ui font-semibold">{sitting.chapterName} — Chapter Challenge</p>
          <p className="text-meta text-ink-3">
            {active
              ? <>Question {Math.min(index + 1, total)} of {total} · {counts.answered + counts.answeredMarked} answered<span className="hidden sm:inline"> · progress saves automatically</span></>
              : <>Sitting submitted · {total} questions</>}
          </p>
        </div>
        {active && (
          <span className={cn('inline-flex min-h-11 items-center gap-1.5 px-2 font-mono text-body tabular-nums', left < 60_000 ? 'text-error' : 'text-highlight')} data-testid="chapter-timer">
            <Timer className="size-4" />
            <strong>{formatClock(left)}</strong>
          </span>
        )}
        {active && (
          <Button variant="outline" size="icon-lg" className="min-h-11 min-w-11 lg:hidden" onClick={() => setPaletteOpen((v) => !v)} aria-expanded={paletteOpen} aria-label="Question palette"><Grid3X3 /></Button>
        )}
        {active && (
          <Button size="lg" className="min-h-11" disabled={submitting} onClick={() => void submit()}>
            {submitting ? 'Scoring…' : 'Submit test'}
          </Button>
        )}
      </header>

      {active && (
        <div className="relative flex min-h-0 flex-1">
          <main className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-4xl p-4 pb-32 sm:p-6 sm:pb-32">
              {loadError && <p role="alert" className="mb-4 rounded-xl border border-error/30 bg-error/8 p-4 text-ui text-error">{loadError}</p>}
              {!question && !loadError && <p className="py-20 text-center text-ui text-ink-3">Loading question {index + 1}…</p>}
              {question && state && (
                <>
                  <div className="mb-4 flex flex-wrap gap-2 text-meta text-ink-3">
                    <span>{question.paperTitle}</span><span>·</span><span>{question.topic}</span><span>·</span>
                    <span>{question.type?.toUpperCase()}</span><span>·</span>
                    <span>{question.marks != null ? `+${question.marks}` : ''}{question.negMarks ? ` / −${Math.abs(question.negMarks)}` : ''}</span>
                  </div>
                  <article className="rounded-xl border border-border bg-panel p-4 sm:p-6">
                    <QuestionText text={question.stemHtml || question.stemText} className="text-ui" />
                  </article>
                  {question.options.length ? (
                    <div className="mt-4 grid gap-3">
                      {question.options.map((option) => {
                        const chosen = state.answer.split(',').map((x) => x.trim()).includes(option.id)
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => select(option.id)}
                            aria-pressed={chosen}
                            className={cn(
                              'flex min-h-14 items-start gap-3 rounded-xl border bg-panel p-3 text-left transition-colors',
                              chosen ? 'border-highlight bg-highlight/8' : 'border-border hover:border-border-interactive',
                            )}
                          >
                            <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg border text-ui font-semibold', chosen ? 'border-highlight bg-highlight text-on-highlight' : 'border-border bg-raised')}>{option.id}</span>
                            <QuestionText text={option.text} className="min-w-0 flex-1 pt-1 text-ui" />
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <Input
                      aria-label="Numeric answer"
                      value={state.answer}
                      onChange={(event) => {
                        const value = event.target.value
                        if (!qid) return
                        mutate((s) => {
                          const st = stateFor(s, qid)
                          return { ...s, states: { ...s.states, [qid]: { ...st, answer: value, visited: true } } }
                        })
                      }}
                      inputMode="decimal"
                      placeholder="Type your numerical answer"
                      className="mt-4 min-h-12"
                    />
                  )}
                  {question.type === 'mcqm' && <p className="mt-3 text-meta text-ink-3">One or more options may be correct — tap every option that applies.</p>}
                </>
              )}
            </div>
          </main>

          <aside className="hidden w-72 flex-none flex-col border-l border-border bg-panel p-4 lg:flex" aria-label="Question palette">
            {palette}
            <Button className="mt-3 w-full" disabled={submitting} onClick={() => void submit()}>{submitting ? 'Scoring…' : 'Submit test'}</Button>
          </aside>

          {paletteOpen && (
            <div className="absolute inset-0 z-20 lg:hidden">
              <button type="button" aria-label="Close palette" className="absolute inset-0 bg-black/50" onClick={() => setPaletteOpen(false)} />
              <aside className="absolute inset-y-0 right-0 flex w-72 max-w-[85vw] flex-col border-l border-border bg-panel p-4" aria-label="Question palette">
                {palette}
                <Button className="mt-3 w-full" disabled={submitting} onClick={() => void submit()}>{submitting ? 'Scoring…' : 'Submit test'}</Button>
              </aside>
            </div>
          )}

          <footer className="absolute inset-x-0 bottom-0 z-10 flex min-h-16 items-center gap-2 border-t border-border bg-panel px-3 pb-[env(safe-area-inset-bottom)] sm:px-6 lg:right-72">
            <Button variant="outline" size="lg" className="min-h-11" disabled={index === 0} onClick={() => goTo(index - 1)}>
              <ChevronLeft /><span className="hidden sm:inline">Previous</span><span className="sm:hidden">Prev</span>
            </Button>
            <Button variant="outline" size="lg" className="min-h-11" disabled={!state?.answer} onClick={clearResponse}>
              <Eraser /><span className="hidden sm:inline">Clear response</span><span className="sm:hidden">Clear</span>
            </Button>
            <div className="flex-1" />
            <Button variant={state?.marked ? 'default' : 'outline'} size="lg" className="min-h-11" onClick={toggleMark} aria-pressed={Boolean(state?.marked)}>
              {state?.marked ? <BookmarkCheck /> : <Bookmark />}<span className="hidden sm:inline">{state?.marked ? 'Marked for review' : 'Mark for review'}</span><span className="sm:hidden">Mark</span>
            </Button>
            <Button size="lg" className="min-h-11" disabled={index >= total - 1} onClick={() => goTo(index + 1)}>
              <span className="hidden sm:inline">Save &amp; next</span><span className="sm:hidden">Next</span><ChevronRight />
            </Button>
          </footer>
        </div>
      )}

      {!active && result && (
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-4xl space-y-5 p-4 pb-16 sm:p-6">
            <div className="text-center">
              <h2 className="font-serif text-2xl font-semibold">Chapter sitting complete</h2>
              <p className="mt-1 text-ui text-ink-2">
                {result.correct} of {total} correct · {result.score}/{result.maxScore} marks
              </p>
              <strong data-testid="chapter-score" className="mt-3 block font-mono text-3xl text-highlight">{result.score} / {result.maxScore}</strong>
              <p className="mt-1 text-meta text-ink-3">
                {result.correct} correct · {result.wrong} incorrect · {result.partial} partial · {result.skipped} skipped
                {result.unscored ? ` · ${result.unscored} self-check` : ''} · time used {formatClock(result.elapsedMs)} of {formatClock(sitting.durationMs)}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={exit}>Back to the challenge</Button>
              {onRetake && <Button variant="outline" onClick={() => onRetake(sitting)}>Retake this chapter</Button>}
            </div>
            <section aria-label="Per-question review" className="space-y-2">
              {sitting.qids.map((reviewQid, i) => {
                const verdict = result.verdicts[reviewQid]
                if (!verdict) return null
                const full = payloads[reviewQid]
                const isOpen = expanded.has(reviewQid)
                return (
                  <article key={reviewQid} className="rounded-xl border border-border bg-panel p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-ui">Q{i + 1}</strong>
                      <VerdictChip status={verdict.status} />
                      <span className="text-meta text-ink-3">
                        {verdict.score != null ? `${verdict.score}/${verdict.maxScore} marks` : 'not scored'}
                        {full ? ` · ${full.paperTitle} · ${full.topic}` : ''}
                      </span>
                      <div className="flex-1" />
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={isOpen}
                        onClick={() => {
                          setExpanded((old) => {
                            const next = new Set(old)
                            if (next.has(reviewQid)) next.delete(reviewQid); else next.add(reviewQid)
                            return next
                          })
                          if (!full && !inFlight.current.has(reviewQid)) {
                            inFlight.current.add(reviewQid)
                            void fetchDrillQuestion(reviewQid)
                              .then((item) => setPayloads((old) => ({ ...old, [reviewQid]: item })))
                              .catch(() => undefined)
                              .finally(() => inFlight.current.delete(reviewQid))
                          }
                        }}
                      >
                        {isOpen ? 'Hide solution' : 'Review & solution'}<ChevronDown className={cn('transition-transform', isOpen && 'rotate-180')} />
                      </Button>
                    </div>
                    <p className="mt-2 text-meta text-ink-2">
                      Your answer: <strong className="text-foreground">{verdict.yourAnswer || 'Not answered'}</strong>
                      {' · '}Correct answer: <strong className="text-foreground">{verdict.correctAnswer}</strong>
                    </p>
                    {isOpen && (
                      <div className="mt-3 border-t border-border pt-3">
                        {full ? (
                          <>
                            <QuestionText text={full.stemHtml || full.stemText} className="text-ui" />
                            <h3 className="mb-2 mt-4 text-ui font-semibold">Worked solution</h3>
                            <QuestionText text={full.solutionHtml || full.solutionText || 'A worked solution is not available for this record.'} />
                          </>
                        ) : (
                          <p className="text-ui text-ink-3">Loading the worked solution…</p>
                        )}
                      </div>
                    )}
                  </article>
                )
              })}
            </section>
          </div>
        </main>
      )}
    </section>,
    document.body,
  )
}
