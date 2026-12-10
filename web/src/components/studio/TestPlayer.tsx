// web/src/components/studio/TestPlayer.tsx
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  RotateCcw,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { QuestionText } from '@/components/question/QuestionText'
import { Button } from '@/components/ui/button'
import { fetchDrillQuestion, type PyqDrillQuestion } from '@/lib/api'
import {
  scoreAttempt,
  type MarkingTable,
  type PickedAnswer,
  type QuestionPayload,
  type ScorerResult,
} from '@/lib/pyqScorer'
import type { StudioArtefact } from '@/lib/studioStore'
import { cn } from '@/lib/utils'
import { DocBody } from './shared'

/**
 * A Studio test: real bank questions under a clock, answers hidden
 * until the student submits, then the score with the full answer key
 * and an explanation under every question. Tests live only here in
 * Studio — drills are unchanged. Scoring is the drill's own scorer
 * with the same marking table, so marks mean the same thing.
 */

// Mirrored from PyqDrillScreen's MARKING (not exported there); the
// record's own marks/negative marks win inside resolveMarking.
const MARKING: MarkingTable = {
  'jee-main': {
    default: {
      mcq: { full: 4, neg: -1, partial: [], mode: 'tiered' },
      numerical: { full: 4, neg: 0, partial: [], mode: 'tiered' },
      integer: { full: 4, neg: 0, partial: [], mode: 'tiered' },
    },
  },
  'jee-advanced': {
    default: {
      mcq: { full: 3, neg: -1, partial: [], mode: 'tiered' },
      mcqm: { full: 4, neg: -2, partial: [3, 2, 1], mode: 'tiered' },
      numerical: { full: 4, neg: 0, partial: [], mode: 'tiered' },
      integer: { full: 4, neg: 0, partial: [], mode: 'tiered' },
    },
  },
}

function scorable(question: PyqDrillQuestion): QuestionPayload {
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

function pickedText(picked: PickedAnswer | null | undefined): string {
  if (!picked) return 'Not answered'
  return Array.isArray(picked.value)
    ? picked.value.join(', ') || 'Not answered'
    : picked.value || 'Not answered'
}

function correctText(result: ScorerResult): string {
  const correct = result.correct
  if (!correct) return 'Not available'
  const value = 'value' in correct ? correct.value : undefined
  const values = 'values' in correct ? correct.values : undefined
  const shown = value ?? values
  if (Array.isArray(shown)) return shown.join(', ')
  return shown == null ? 'See the explanation' : String(shown)
}

function clock(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`
}

type Phase = 'intro' | 'playing' | 'confirm' | 'results'

export function TestPlayer({ item }: { item: StudioArtefact }) {
  const durationMin =
    item.durationMin ?? Math.min(180, Math.max(1, item.qids.length * 2))
  const [questions, setQuestions] = useState<PyqDrillQuestion[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('intro')
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState<Record<string, PickedAnswer>>({})
  const [secondsLeft, setSecondsLeft] = useState(durationMin * 60)
  const deadlineRef = useRef<number | null>(null)
  const [results, setResults] = useState<Record<string, ScorerResult> | null>(
    null,
  )
  const [timeUsedSec, setTimeUsedSec] = useState(0)

  const load = useCallback(async () => {
    setLoadError(null)
    setQuestions(null)
    try {
      const loaded = await Promise.all(
        item.qids.map((qid) => fetchDrillQuestion(qid)),
      )
      setQuestions(loaded)
    } catch {
      setLoadError(
        'The questions could not be loaded. Check your connection and try again.',
      )
    }
  }, [item.qids])

  useEffect(() => {
    void load()
  }, [load])

  const answeredCount = useMemo(
    () =>
      item.qids.filter((qid) => {
        const a = answers[qid]
        if (!a) return false
        return Array.isArray(a.value)
          ? a.value.length > 0
          : a.value.trim().length > 0
      }).length,
    [answers, item.qids],
  )

  const submit = useCallback(() => {
    if (!questions) return
    const scored: Record<string, ScorerResult> = {}
    for (const q of questions) {
      scored[q.qid] = scoreAttempt(scorable(q), answers[q.qid] ?? null, MARKING)
    }
    setResults(scored)
    setTimeUsedSec(
      deadlineRef.current
        ? Math.max(
            0,
            durationMin * 60 -
              Math.round((deadlineRef.current - Date.now()) / 1000),
          )
        : 0,
    )
    deadlineRef.current = null
    setPhase('results')
  }, [answers, durationMin, questions])

  // The clock: one deadline, ticked every second; time up submits.
  useEffect(() => {
    if (phase !== 'playing' && phase !== 'confirm') return
    const tick = () => {
      if (!deadlineRef.current) return
      const left = Math.round((deadlineRef.current - Date.now()) / 1000)
      setSecondsLeft(left)
      if (left <= 0) submit()
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [phase, submit])

  const start = () => {
    setAnswers({})
    setResults(null)
    setIndex(0)
    setSecondsLeft(durationMin * 60)
    deadlineRef.current = Date.now() + durationMin * 60 * 1000
    setPhase('playing')
  }

  if (loadError) {
    return (
      <div className="rounded-2xl border border-border bg-panel px-4 py-4">
        <p role="alert" className="text-ui text-error">
          {loadError}
        </p>
        <Button className="mt-3 min-h-11" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    )
  }
  if (!questions) {
    return (
      <p className="py-6 text-center text-ui text-ink-3" role="status">
        Loading your test…
      </p>
    )
  }

  if (phase === 'intro') {
    return (
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-2xl border border-border bg-panel px-4 py-3">
            <p className="text-meta text-ink-3">Questions</p>
            <p className="mt-0.5 text-title font-semibold">
              {questions.length}
            </p>
          </div>
          <div className="rounded-2xl border border-border bg-panel px-4 py-3">
            <p className="text-meta text-ink-3">Time</p>
            <p className="mt-0.5 text-title font-semibold">
              {`${durationMin} min`}
            </p>
          </div>
        </div>
        <p className="text-ui text-ink-2">
          Real past-year questions, exam marking, answers hidden until
          you submit. When time runs out the test submits itself.
        </p>
        {item.reasons && Object.keys(item.reasons).length > 0 ? (
          <details className="rounded-2xl border border-border bg-panel px-4 py-3">
            <summary className="flex min-h-11 cursor-pointer items-center text-ui font-medium">
              Why these questions?
            </summary>
            <ol className="mt-1 flex flex-col gap-1.5">
              {item.qids.map((qid, i) =>
                item.reasons?.[qid] ? (
                  <li key={qid} className="text-ui text-ink-2 break-words">
                    <span className="font-medium text-foreground">
                      Q{i + 1}.
                    </span>{' '}
                    {item.reasons[qid]}
                  </li>
                ) : null,
              )}
            </ol>
          </details>
        ) : null}
        <Button className="min-h-11 self-start" onClick={start}>
          Start the test
        </Button>
      </div>
    )
  }

  if (phase === 'results' && results) {
    const rows = questions.map((q) => ({ q, r: results[q.qid] }))
    const totalScore = rows.reduce((sum, { r }) => sum + (r?.score ?? 0), 0)
    const totalMax = rows.reduce((sum, { r }) => sum + (r?.maxScore ?? 0), 0)
    const correct = rows.filter(({ r }) => r?.status === 'correct').length
    const partial = rows.filter(({ r }) => r?.status === 'partial').length
    const wrong = rows.filter(({ r }) => r?.status === 'wrong').length
    const skipped = rows.filter(({ r }) => r?.status === 'skipped').length
    return (
      <div className="flex flex-col gap-4">
        <section
          aria-label="Your score"
          className="rounded-2xl border border-border bg-panel px-4 py-4 text-center"
        >
          <p className="text-meta text-ink-3">Your score</p>
          <p className="mt-1 text-title font-semibold">
            {totalScore} <span className="text-ink-3">/ {totalMax}</span>
          </p>
          <p className="mt-1.5 text-ui text-ink-2">
            {correct} correct
            {partial > 0 ? ` · ${partial} partly correct` : ''} · {wrong}{' '}
            wrong · {skipped} skipped · {clock(timeUsedSec)} used
          </p>
          <Button
            variant="outline"
            className="mt-3 min-h-11"
            onClick={() => setPhase('intro')}
          >
            <RotateCcw aria-hidden /> Take it again
          </Button>
        </section>

        <h4 className="text-body font-semibold">
          Answer key and explanations
        </h4>
        <ol className="flex flex-col gap-3">
          {rows.map(({ q, r }, i) => {
            const explanation =
              item.explanations?.[q.qid] ?? q.solutionText ?? undefined
            return (
              <li
                key={q.qid}
                className="min-w-0 rounded-2xl border border-border bg-panel px-4 py-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-ui font-semibold">Q{i + 1}</span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-meta font-semibold',
                      r?.status === 'correct' &&
                        'bg-success/10 text-success',
                      r?.status === 'partial' &&
                        'bg-highlight/10 text-highlight',
                      r?.status === 'wrong' && 'bg-error/10 text-error',
                      (r?.status === 'skipped' || r?.status === 'unscored') &&
                        'bg-raised text-ink-2',
                    )}
                  >
                    {r?.status === 'correct' ? (
                      <Check className="size-3.5" aria-hidden />
                    ) : null}
                    {r?.status === 'correct'
                      ? 'Correct'
                      : r?.status === 'partial'
                        ? 'Partly correct'
                        : r?.status === 'wrong'
                          ? 'Wrong'
                          : r?.status === 'unscored'
                            ? 'Check it yourself'
                            : 'Skipped'}
                    {r && r.score !== null && r.maxScore !== null
                      ? ` · ${r.score}/${r.maxScore}`
                      : ''}
                  </span>
                  <span className="text-meta text-ink-3">
                    {[q.paperTitle, q.chapter].filter(Boolean).join(' · ')}
                  </span>
                </div>
                <div className="mt-2.5 min-w-0">
                  <QuestionText
                    text={q.stemHtml || q.stemText}
                    className="text-ui"
                  />
                </div>
                {q.options.length > 0 ? (
                  <div className="mt-2.5 grid gap-1.5">
                    {q.options.map((option) => {
                      const isKey = (q.correct ?? []).includes(option.id)
                      const picked = answers[q.qid]
                      const isPicked = picked
                        ? Array.isArray(picked.value)
                          ? picked.value.includes(option.id)
                          : picked.value === option.id
                        : false
                      return (
                        <div
                          key={option.id}
                          className={cn(
                            'flex items-start gap-2.5 rounded-xl border px-3 py-2',
                            isKey
                              ? 'border-success bg-success/10'
                              : isPicked
                                ? 'border-error bg-error/10'
                                : 'border-border bg-raised',
                          )}
                        >
                          <span className="flex size-7 flex-none items-center justify-center rounded-lg border border-border bg-panel text-meta font-semibold">
                            {option.id}
                          </span>
                          <QuestionText
                            text={option.text}
                            className="min-w-0 flex-1 pt-0.5 text-ui"
                          />
                        </div>
                      )
                    })}
                  </div>
                ) : null}
                <p className="mt-2.5 text-ui">
                  <span className="text-ink-2">Your answer:</span>{' '}
                  <span className="font-medium">
                    {pickedText(answers[q.qid])}
                  </span>
                  {'  ·  '}
                  <span className="text-ink-2">Correct answer:</span>{' '}
                  <span className="font-medium">
                    {r ? correctText(r) : 'Not available'}
                  </span>
                </p>
                {explanation ? (
                  <div className="mt-2.5 border-t border-border pt-2.5">
                    <p className="mb-1 text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
                      Why
                    </p>
                    <DocBody body={explanation} />
                  </div>
                ) : null}
              </li>
            )
          })}
        </ol>
      </div>
    )
  }

  const question = questions[index]
  const picked = answers[question.qid]
  const lowTime = secondsLeft <= 60

  const select = (option: string) => {
    setAnswers((prev) => {
      if (question.type === 'mcqm') {
        const before =
          prev[question.qid]?.kind === 'options'
            ? (prev[question.qid].value as string[])
            : []
        const next = before.includes(option)
          ? before.filter((x) => x !== option)
          : [...before, option]
        return { ...prev, [question.qid]: { kind: 'options', value: next } }
      }
      return { ...prev, [question.qid]: { kind: 'option', value: option } }
    })
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="sticky top-0 z-10 -mx-1 bg-panel/95 px-1 py-2 backdrop-blur">
        <div className="flex items-center gap-3">
          <span
            className={cn(
              'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-ui font-semibold tabular-nums',
              lowTime
                ? 'border-error/40 bg-error/10 text-error'
                : 'border-border bg-raised',
            )}
            role="timer"
            aria-label={`Time left ${clock(secondsLeft)}`}
          >
            <Clock3 className="size-4" aria-hidden />
            {clock(secondsLeft)}
          </span>
          <span className="text-ui text-ink-2">
            {answeredCount} of {questions.length} answered
          </span>
          <span className="flex-1" />
          <Button
            className="min-h-11"
            onClick={() =>
              answeredCount === questions.length
                ? submit()
                : setPhase('confirm')
            }
          >
            Submit
          </Button>
        </div>
        <div
          className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5"
          aria-label="All questions"
        >
          {questions.map((q, i) => {
            const a = answers[q.qid]
            const done =
              !!a &&
              (Array.isArray(a.value)
                ? a.value.length > 0
                : a.value.trim().length > 0)
            return (
              <button
                key={q.qid}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Question ${i + 1}${done ? ', answered' : ''}`}
                aria-current={i === index ? 'true' : undefined}
                className={cn(
                  'min-h-11 min-w-11 rounded-lg border text-meta font-semibold tabular-nums',
                  i === index
                    ? 'border-highlight bg-highlight text-on-highlight'
                    : done
                      ? 'border-highlight/40 bg-highlight/10 text-highlight'
                      : 'border-border bg-raised text-ink-2',
                )}
              >
                {i + 1}
              </button>
            )
          })}
        </div>
      </div>

      {phase === 'confirm' ? (
        <section
          aria-label="Submit the test?"
          className="rounded-2xl border border-border bg-panel px-4 py-4"
        >
          <h4 className="text-body font-semibold">Submit now?</h4>
          <p className="mt-1 text-ui text-ink-2">
            {questions.length - answeredCount}{' '}
            {questions.length - answeredCount === 1
              ? 'question is'
              : 'questions are'}{' '}
            still unanswered. Skipped questions score zero — no negative
            marks.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button className="min-h-11" onClick={submit}>
              Yes, submit
            </Button>
            <Button
              variant="ghost"
              className="min-h-11"
              onClick={() => setPhase('playing')}
            >
              Keep going
            </Button>
          </div>
        </section>
      ) : null}

      <p className="text-meta text-ink-3">
        Question {index + 1} of {questions.length}
        {[question.paperTitle, question.chapter, question.topic]
          .filter(Boolean)
          .map((part) => ` · ${part}`)
          .join('')}
        {question.type === 'mcqm' ? ' · pick all that apply' : ''}
      </p>
      <article className="min-w-0 rounded-2xl border border-border bg-panel px-4 py-4">
        <QuestionText
          text={question.stemHtml || question.stemText}
          className="text-ui"
        />
      </article>
      {question.options.length > 0 ? (
        <div className="grid gap-2">
          {question.options.map((option) => {
            const active = picked
              ? Array.isArray(picked.value)
                ? picked.value.includes(option.id)
                : picked.value === option.id
              : false
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => select(option.id)}
                aria-pressed={active}
                className={cn(
                  'flex min-h-14 items-start gap-3 rounded-xl border bg-panel p-3 text-left transition-colors',
                  active
                    ? 'border-highlight bg-highlight/8'
                    : 'border-border hover:border-border-strong',
                )}
              >
                <span
                  className={cn(
                    'flex size-8 flex-none items-center justify-center rounded-lg border text-ui font-semibold',
                    active
                      ? 'border-highlight bg-highlight text-on-highlight'
                      : 'border-border bg-raised',
                  )}
                >
                  {option.id}
                </span>
                <QuestionText
                  text={option.text}
                  className="min-w-0 flex-1 pt-1 text-ui"
                />
              </button>
            )
          })}
        </div>
      ) : (
        <input
          aria-label="Your numeric answer"
          value={picked?.kind === 'numeric' ? picked.value : ''}
          onChange={(e) =>
            setAnswers((prev) => ({
              ...prev,
              [question.qid]: { kind: 'numeric', value: e.target.value },
            }))
          }
          inputMode="decimal"
          placeholder="Enter your answer"
          className="min-h-12 w-full rounded-xl border border-input bg-raised px-4 text-body outline-none focus:border-highlight"
        />
      )}

      <div className="flex items-center gap-2 pt-1">
        <Button
          variant="outline"
          className="min-h-11"
          disabled={index === 0}
          onClick={() => setIndex(index - 1)}
        >
          <ChevronLeft aria-hidden /> Previous
        </Button>
        <span className="flex-1" />
        {answers[question.qid] ? (
          <Button
            variant="ghost"
            className="min-h-11"
            onClick={() =>
              setAnswers((prev) => {
                const rest = { ...prev }
                delete rest[question.qid]
                return rest
              })
            }
          >
            Clear
          </Button>
        ) : null}
        <Button
          variant="outline"
          className="min-h-11"
          disabled={index >= questions.length - 1}
          onClick={() => setIndex(index + 1)}
        >
          Next <ChevronRight aria-hidden />
        </Button>
      </div>
    </div>
  )
}
