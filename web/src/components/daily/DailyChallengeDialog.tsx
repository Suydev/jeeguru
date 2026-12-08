import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Award, CalendarDays, Check, Flame, LockKeyhole, Timer } from 'lucide-react'

import { QuestionText } from '@/components/question/QuestionText'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { fetchDailyChallenge, fetchDrillQuestion, type DailyChallengePayload, type PyqDrillQuestion } from '@/lib/api'
import { DAILY_QUESTION_COUNT, EXAM_DATE, listDailyRecords, saveDailyRecord, type DailyChallengeRecord } from '@/lib/dailyChallenge'
import { CATCH_UP_RULE, GENERATION_RULE, badgeLedger, dailySummary, isoDay, sittingClock, xpAward } from '@/lib/dailyChallengeEngine'
import { scoreAttempt, type MarkingTable, type PickedAnswer, type QuestionPayload } from '@/lib/pyqScorer'

const MARKING: MarkingTable = {
  'jee-main': { default: {
    mcq: { full: 4, neg: -1, partial: [], mode: 'tiered' },
    integer: { full: 4, neg: 0, partial: [], mode: 'tiered' },
    numerical: { full: 4, neg: 0, partial: [], mode: 'tiered' },
  } },
  'jee-advanced': { default: {
    mcq: { full: 3, neg: -1, partial: [], mode: 'tiered' },
    mcqm: { full: 4, neg: -2, partial: [3, 2, 1], mode: 'tiered' },
    integer: { full: 4, neg: 0, partial: [], mode: 'tiered' },
    numerical: { full: 4, neg: 0, partial: [], mode: 'tiered' },
  } },
}

type Phase = 'home' | 'loading' | 'sitting' | 'result'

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

function picked(q: PyqDrillQuestion, raw: string): PickedAnswer | null {
  const value = raw.trim()
  if (!value) return null
  if (q.type === 'mcqm') return { kind: 'options', value: value.split(',').map((x) => x.trim()).filter(Boolean) }
  if (q.type === 'mcq') return { kind: 'option', value }
  return { kind: 'numeric', value }
}

function formatDay(day: string): string {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T12:00:00`))
}

function Stat({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return <div className="rounded-xl border border-border bg-raised p-3"><div className="flex items-center gap-2 text-highlight">{icon}<strong className="font-mono text-lg tabular-nums">{value}</strong></div><p className="mt-1 text-meta text-ink-3">{label}</p></div>
}

function Grid({ records, today }: { records: DailyChallengeRecord[]; today: string }) {
  const summary = dailySummary(records, today)
  return <section aria-label="Challenge activity">
    <div className="mb-2 flex items-end justify-between gap-3"><div><h3 className="text-ui font-semibold">Road to JEE Advanced 2027</h3><p className="text-meta text-ink-3">Today to {formatDay(EXAM_DATE)} · {summary.daysToExam} days</p></div><div className="flex gap-2 text-[10px] text-ink-3"><span>■ done</span><span>□ ahead</span></div></div>
    <div data-testid="activity-grid" className="grid max-h-28 grid-cols-[repeat(26,minmax(0,1fr))] gap-1 overflow-y-auto rounded-lg border border-border bg-panel p-2">
      {summary.grid.map((cell) => <span key={cell.date} title={`${cell.date}: ${cell.state}${cell.xp ? `, ${cell.xp} XP` : ''}`} className={`aspect-square min-h-2 rounded-[2px] ${cell.state === 'done' ? 'bg-success-solid' : cell.state === 'today' ? 'ring-1 ring-highlight bg-highlight/30' : 'bg-raised'}`} />)}
    </div>
  </section>
}

export function DailyChallengeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const today = isoDay(new Date())
  const [phase, setPhase] = useState<Phase>('home')
  const [records, setRecords] = useState<DailyChallengeRecord[]>([])
  const [challenge, setChallenge] = useState<DailyChallengePayload | null>(null)
  const [questions, setQuestions] = useState<PyqDrillQuestion[]>([])
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [index, setIndex] = useState(0)
  const [startedAt, setStartedAt] = useState(0)
  const [now, setNow] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const submitting = useRef(false)

  useEffect(() => { if (open) { setRecords(listDailyRecords()); if (phase !== 'sitting') setPhase('home') } }, [open])
  const summary = useMemo(() => dailySummary(records, today), [records, today])
  const clock = sittingClock(startedAt, now)
  const q = questions[index]

  const submit = useCallback(() => {
    if (!challenge || submitting.current) return
    submitting.current = true
    let correct = 0, score = 0, maxScore = 0
    for (const question of questions) {
      const result = scoreAttempt(scorable(question), picked(question, answers[question.qid] ?? ''), MARKING)
      if (result.isCorrect) correct += 1
      score += result.score ?? 0
      maxScore += result.maxScore ?? 0
    }
    const attemptDay = isoDay(new Date())
    const award = xpAward(challenge.date, attemptDay, correct)
    const record = saveDailyRecord({ date: challenge.date, completedAt: new Date().toISOString(), correct, total: DAILY_QUESTION_COUNT, score, maxScore, xp: award.xp, elapsedMs: sittingClock(startedAt, Date.now()).elapsedMs, qids: challenge.qids })
    setRecords(listDailyRecords())
    setPhase('result')
    submitting.current = false
    return record
  }, [answers, challenge, questions, startedAt])

  useEffect(() => {
    if (phase !== 'sitting') return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [phase])
  useEffect(() => { if (phase === 'sitting' && clock.expired) submit() }, [clock.expired, phase, submit])

  const start = async () => {
    setPhase('loading'); setError(null)
    try {
      const sitting = await fetchDailyChallenge(today)
      if (sitting.count !== DAILY_QUESTION_COUNT) throw new Error('The bank could not supply all 20 questions.')
      const full = await Promise.all(sitting.qids.map((qid) => fetchDrillQuestion(qid)))
      setChallenge(sitting); setQuestions(full); setAnswers({}); setIndex(0)
      const startTime = Date.now(); setStartedAt(startTime); setNow(startTime); setPhase('sitting')
    } catch (err) { setError(err instanceof Error ? err.message : 'Challenge unavailable.'); setPhase('home') }
  }

  const latest = records.find((r) => r.date === today)
  const earned = badgeLedger(records).filter((b) => b.earned)
  const answer = q ? answers[q.qid] ?? '' : ''

  return <Dialog open={open} onOpenChange={(next) => { if (!next && phase === 'sitting' && !window.confirm('Leave this sitting? The 30-minute timer will not be saved.')) return; onOpenChange(next) }}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><CalendarDays className="size-4 text-highlight" />99 Percentile Challenge</DialogTitle><DialogDescription>One honest sitting. 20 bank questions. 30 minutes.</DialogDescription></DialogHeader>

      {(phase === 'home' || phase === 'loading') && <div className="space-y-5">
        <div className="grid grid-cols-3 gap-2"><Stat icon={<Award className="size-4" />} value={`${summary.xp}`} label="real XP" /><Stat icon={<Flame className="size-4" />} value={`${summary.streak.current}`} label="day streak" /><Stat icon={<Timer className="size-4" />} value="30:00" label="hard limit" /></div>
        <div className="rounded-xl border border-border bg-panel p-4"><p className="text-ui text-ink-2">{GENERATION_RULE}</p><p className="mt-2 text-meta text-ink-3">{CATCH_UP_RULE}</p><p data-testid="streak-rule" className="mt-2 text-meta text-ink-3">{summary.streak.rule}</p></div>
        <Grid records={records} today={today} />
        <section><h3 className="mb-2 text-ui font-semibold">Badges · {earned.length}/10 earned from your record</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{summary.badges.map((badge) => <div key={badge.id} title={badge.requirement} className={`rounded-lg border p-2 text-center ${badge.earned ? 'border-highlight/40 bg-highlight/10 text-foreground' : 'border-border bg-panel text-ink-3'}`}>{badge.earned ? <Award className="mx-auto size-4 text-highlight" /> : <LockKeyhole className="mx-auto size-4" />}<span className="mt-1 block text-meta">{badge.name}</span></div>)}</div></section>
        {error && <p role="alert" className="text-ui text-error">{error}</p>}
        {latest ? <div className="flex items-center gap-3 rounded-lg border border-success-solid/40 bg-success-solid/10 p-3"><Check className="size-5 text-success" /><div><strong className="text-ui">Today complete · +{latest.xp} XP</strong><p className="text-meta text-ink-3">{latest.correct}/20 correct · {latest.score}/{latest.maxScore} marks</p></div></div> : <Button disabled={phase === 'loading'} onClick={() => void start()} className="w-full">{phase === 'loading' ? 'Building today’s sitting…' : 'Start today’s challenge'}</Button>}
      </div>}

      {phase === 'sitting' && q && <div className="space-y-4">
        <div className="flex items-center justify-between rounded-lg border border-border bg-panel px-3 py-2"><span className="text-meta text-ink-3">Question {index + 1} of 20 · {q.subject} · {q.topic}</span><strong data-testid="daily-timer" className={`font-mono text-lg tabular-nums ${clock.remainingMs < 60_000 ? 'text-error' : 'text-highlight'}`}>{clock.label}</strong></div>
        <div className="rounded-xl border border-border bg-raised p-4"><QuestionText text={q.stemHtml || q.stemText || `Question ${index + 1}`} /></div>
        {q.options?.length ? <div className="grid gap-2">{q.options.map((option) => { const selected = q.type === 'mcqm' ? answer.split(',').map((x) => x.trim()).includes(option.id) : answer === option.id; return <button key={option.id} type="button" onClick={() => setAnswers((old) => ({ ...old, [q.qid]: q.type === 'mcqm' ? (selected ? answer.split(',').filter((x) => x.trim() !== option.id).join(',') : [...answer.split(',').filter(Boolean), option.id].join(',')) : option.id }))} className={`flex gap-3 rounded-lg border p-3 text-left text-ui ${selected ? 'border-highlight bg-highlight/10' : 'border-border bg-panel hover:border-border-strong'}`}><strong>({option.id})</strong><QuestionText text={option.text} /></button>})}</div> : <Input aria-label="Numeric answer" value={answer} onChange={(event) => setAnswers((old) => ({ ...old, [q.qid]: event.target.value }))} placeholder="Type your numerical answer" />}
        <div className="flex justify-between gap-2"><Button variant="outline" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>Previous</Button><div className="flex gap-2">{index < 19 ? <Button onClick={() => setIndex((i) => i + 1)}>Next</Button> : <Button onClick={submit}>Submit sitting</Button>}</div></div>
      </div>}

      {phase === 'result' && latest && <div className="space-y-5 text-center"><Award className="mx-auto size-10 text-highlight" /><div><h2 className="font-serif text-2xl font-semibold">Sitting complete</h2><p className="mt-1 text-ui text-ink-2">{latest.correct}/20 correct · {latest.score}/{latest.maxScore} marks</p><strong data-testid="xp-earned" className="mt-3 block font-mono text-3xl text-highlight">+{latest.xp} XP</strong><p className="text-meta text-ink-3">{xpAward(today, isoDay(latest.completedAt), latest.correct).note}</p></div><div className="grid grid-cols-2 gap-2"><Stat icon={<Award className="size-4" />} value={`${summary.xp}`} label="total XP" /><Stat icon={<Flame className="size-4" />} value={`${summary.streak.current}`} label="day streak" /></div><Grid records={records} today={today} /><Button onClick={() => setPhase('home')}>View record and badges</Button></div>}
    </DialogContent>
  </Dialog>
}
