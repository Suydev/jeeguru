import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Award, CalendarDays, Check, Flame, LockKeyhole, Target } from 'lucide-react'

import { GlassBadge } from '@/components/liquid-glass/glass-badge'
import { QuestionText } from '@/components/question/QuestionText'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { fetchDailyChallenge, fetchDrillQuestion, type DailyChallengePayload, type PyqDrillQuestion } from '@/lib/api'
import { setUpdateBusy } from '@/lib/appUpdate'
import { DAILY_QUESTION_COUNT, EXAM_DATE, clearActiveDailySitting, getActiveDailySitting, listDailyRecords, saveActiveDailySitting, saveDailyRecord, type DailyActiveSitting, type DailyChallengeRecord } from '@/lib/dailyChallenge'
import { CATCH_UP_RULE, GENERATION_RULE, badgeLedger, dailySummary, isoDay, xpAward } from '@/lib/dailyChallengeEngine'
import { recordAttempt, type AttemptRecord } from '@/lib/pyqAttemptStore'
import { flushAttemptSync, queueAttemptSync } from '@/lib/pyqAttemptSync'
import { scoreAttempt, type MarkingTable, type PickedAnswer, type QuestionPayload, type ScorerResult } from '@/lib/pyqScorer'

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

interface DailyChecked { result: ScorerResult; timeSpentMs: number }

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

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function answerText(pick: PickedAnswer | null): string {
  if (!pick) return 'Not answered'
  return Array.isArray(pick.value) ? pick.value.join(', ') : pick.value || 'Not answered'
}

function correctText(result: ScorerResult): string {
  const correct = result.correct
  if (!correct) return 'Not available'
  const value = 'value' in correct ? correct.value : undefined
  const values = 'values' in correct ? correct.values : undefined
  const shown = value ?? values ?? ('text' in correct ? (correct as { text?: unknown }).text : undefined)
  if (Array.isArray(shown)) return shown.join(', ')
  return shown == null ? 'See worked solution' : String(shown)
}

function correctOptionIds(result: ScorerResult | undefined): string[] {
  const correct = result?.correct as { kind?: string; value?: unknown } | null | undefined
  return correct?.kind === 'options' && Array.isArray(correct.value) ? correct.value.map(String) : []
}

function verdictLabel(result: ScorerResult): string {
  if (result.status === 'unscored') return 'Self-check'
  if (result.status === 'partial') return 'Partially correct'
  return result.isCorrect ? 'Correct' : 'Incorrect'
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
  const [checkedMap, setCheckedMap] = useState<Record<string, DailyChecked>>({})
  const [index, setIndex] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<string | null>(null)
  /** The sitting just finished, kept in state: the result screen used to
   * re-find it by today's date, so a sitting that spanned midnight (its
   * record is dated yesterday) rendered a blank dialog. The XP note
   * comes from the same award the finish computed — recomputing it here
   * from the UTC date of completedAt could claim "full XP" for a
   * sitting that was actually halved as catch-up. */
  const [resultRecord, setResultRecord] = useState<DailyChallengeRecord | null>(null)
  const [resultNote, setResultNote] = useState('')
  const submitting = useRef(false)
  const enteredAt = useRef(0)
  /** The unfinished sitting found in this account's store, offered on
   * the home phase. The sitting itself is written by persistNow below. */
  const [activeSitting, setActiveSitting] = useState<DailyActiveSitting | null>(null)
  const sittingStartedAt = useRef('')
  /** Settled thinking time per question, in ms — the same revisit bug
   * as the drill screen: the clock used to restart from zero every time
   * the student moved between questions, so a checked answer recorded
   * only the last visit's time. Reset on every new sitting. */
  const accumulatedRef = useRef<Record<string, number>>({})
  const prevQid = useRef<string | null>(null)
  const sessionId = useRef('')

  useEffect(() => { if (open) { setRecords(listDailyRecords()); setActiveSitting(getActiveDailySitting()); if (phase !== 'sitting') setPhase('home') } }, [open ])

  // While a sitting is on screen the app must never reload itself for
  // an update (the auto-update guard's other blockers cover answers,
  // walks and drills — the challenge dialog was missing, and an update
  // reload mid-sitting is what destroyed a real sitting on 2026-12-09).
  useEffect(() => {
    setUpdateBusy('challenge', phase === 'sitting')
    return () => setUpdateBusy('challenge', false)
  }, [phase])

  /** Save the sitting exactly as it stands, settling the current
   * question's live clock into its accumulated time first. Called on
   * every change and again when the tab hides or the page unloads, so
   * the saved sitting is never more than a keystroke behind. */
  const persistNow = useCallback(() => {
    if (phase !== 'sitting' || !challenge) return
    const accumulated = { ...accumulatedRef.current }
    // The live segment belongs to the question it was spent on: right
    // after a navigation the clock still measures the question just
    // left (the timer effect settles it a moment later), so settle
    // that one; otherwise settle the question on screen. The base is
    // recomputed from accumulatedRef every save, so repeated saves
    // can never double-count.
    const cur = questions[index]
    const prev = prevQid.current
    const liveQid = prev && prev !== cur?.qid && !checkedMap[prev] ? prev : (!cur || checkedMap[cur.qid] ? null : cur.qid)
    if (liveQid) {
      accumulated[liveQid] = (accumulated[liveQid] ?? 0) + Math.max(0, performance.now() - enteredAt.current)
    }
    saveActiveDailySitting({
      date: challenge.date, qids: challenge.qids, answers, checked: checkedMap, index,
      accumulatedMs: accumulated, sessionId: sessionId.current,
      startedAt: sittingStartedAt.current || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
  }, [phase, challenge, questions, index, answers, checkedMap])
  const persistRef = useRef(persistNow)
  persistRef.current = persistNow
  useEffect(() => { persistNow() }, [persistNow])
  useEffect(() => {
    const flush = () => persistRef.current()
    const onVis = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('pagehide', flush)
    }
  }, [])
  const summary = useMemo(() => dailySummary(records, today), [records, today])
  const q = questions[index]
  const currentChecked = q ? checkedMap[q.qid] : undefined

  // Per-question timer, drill style: counts up while the question is
  // unchecked and freezes on its checked time. There is no countdown
  // and nothing auto-submits.
  useEffect(() => {
    if (phase !== 'sitting' || !q) return
    const done = checkedMap[q.qid]
    if (done) { setElapsed(done.timeSpentMs); return }
    // Leaving an unchecked question settles its clock, so coming back
    // resumes it instead of restarting from zero.
    const prev = prevQid.current
    if (prev && prev !== q.qid && !checkedMap[prev]) {
      accumulatedRef.current[prev] = (accumulatedRef.current[prev] ?? 0) + Math.max(0, performance.now() - enteredAt.current)
    }
    prevQid.current = q.qid
    enteredAt.current = performance.now()
    setElapsed(accumulatedRef.current[q.qid] ?? 0)
    const base = accumulatedRef.current[q.qid] ?? 0
    const timer = window.setInterval(() => setElapsed(base + (performance.now() - enteredAt.current)), 250)
    return () => window.clearInterval(timer)
  }, [phase, index, q, checkedMap])

  const finish = useCallback(() => {
    if (!challenge || submitting.current) return
    submitting.current = true
    let correct = 0, score = 0, maxScore = 0, elapsedMs = 0
    for (const question of questions) {
      const done = checkedMap[question.qid]
      if (done) {
        if (done.result.isCorrect) correct += 1
        score += done.result.score ?? 0
        maxScore += done.result.maxScore ?? 0
        elapsedMs += done.timeSpentMs
      } else {
        maxScore += scoreAttempt(scorable(question), null, MARKING).maxScore ?? 0
      }
    }
    const attemptDay = isoDay(new Date())
    const award = xpAward(challenge.date, attemptDay, correct)
    // The sitting is finished: its saved state goes with it, so the
    // home phase can never offer to resume a completed day.
    clearActiveDailySitting()
    setActiveSitting(null)
    const record = saveDailyRecord({ date: challenge.date, completedAt: new Date().toISOString(), correct, total: DAILY_QUESTION_COUNT, score, maxScore, xp: award.xp, elapsedMs, qids: challenge.qids, attempted: Object.keys(checkedMap).length })
    void flushAttemptSync()
    setRecords(listDailyRecords())
    setResultRecord(record)
    setResultNote(award.note)
    setPhase('result')
    submitting.current = false
    return record
  }, [challenge, questions, checkedMap])

  const start = async () => {
    setPhase('loading'); setError(null)
    try {
      const sitting = await fetchDailyChallenge(today)
      if (sitting.count !== DAILY_QUESTION_COUNT) throw new Error('The bank could not supply all 20 questions.')
      const full = await Promise.all(sitting.qids.map((qid) => fetchDrillQuestion(qid)))
      setChallenge(sitting); setQuestions(full); setAnswers({}); setCheckedMap({}); setIndex(0)
      accumulatedRef.current = {}; prevQid.current = null
      sessionId.current = `daily-${sitting.date}-${Date.now()}`
      sittingStartedAt.current = new Date().toISOString()
      setPhase('sitting')
    } catch (err) { setError(err instanceof Error ? err.message : 'Challenge unavailable.'); setPhase('home') }
  }

  /** Bring an unfinished sitting back exactly where it stopped: same
   * questions, same answers and verdicts, same position, same settled
   * times, same attempt session — so its checks file under the sitting
   * the student actually started. */
  const resumeSitting = async () => {
    const sitting = activeSitting ?? getActiveDailySitting()
    if (!sitting) return
    setPhase('loading'); setError(null)
    try {
      const full = await Promise.all(sitting.qids.map((qid) => fetchDrillQuestion(qid)))
      let payload: DailyChallengePayload
      try {
        const fetched = await fetchDailyChallenge(sitting.date)
        payload = fetched.qids.join(',') === sitting.qids.join(',')
          ? fetched
          : { ...fetched, qids: sitting.qids, count: DAILY_QUESTION_COUNT }
      } catch {
        payload = { date: sitting.date, qids: sitting.qids, count: DAILY_QUESTION_COUNT } as DailyChallengePayload
      }
      setChallenge(payload); setQuestions(full)
      setAnswers(sitting.answers); setCheckedMap(sitting.checked); setIndex(sitting.index)
      accumulatedRef.current = { ...sitting.accumulatedMs }; prevQid.current = null
      sessionId.current = sitting.sessionId
      sittingStartedAt.current = sitting.startedAt
      submitting.current = false
      setPhase('sitting')
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not restore the sitting.'); setPhase('home') }
  }

  const discardSitting = () => {
    if (!window.confirm('Throw away this unfinished sitting? The answers you already checked stay in your attempt history.')) return
    clearActiveDailySitting()
    setActiveSitting(null)
  }

  const check = () => {
    if (!q || !challenge || currentChecked) return
    const pick = picked(q, answers[q.qid] ?? '')
    if (!pick) return
    const result = scoreAttempt(scorable(q), pick, MARKING)
    const timeSpentMs = Math.round((accumulatedRef.current[q.qid] ?? 0) + Math.max(0, performance.now() - enteredAt.current))
    setCheckedMap((old) => ({ ...old, [q.qid]: { result, timeSpentMs } }))
    const record: AttemptRecord = {
      attemptId: `${sessionId.current}-${q.qid}-${Date.now()}`, sessionId: sessionId.current,
      qid: q.qid, mode: 'daily', filtersSnapshot: { source: 'daily-challenge', date: challenge.date }, picked: pick,
      correctAnswer: result.correct, isCorrect: result.isCorrect, isPartial: result.isPartial, score: result.score, maxScore: result.maxScore,
      timeSpentMs, checkedAt: new Date().toISOString(), questionType: q.type ?? '', exam: q.exam ?? '', year: q.year ?? 0,
      paperKey: q.paperKey ?? '', subject: q.subject ?? '', chapterId: q.chapterId ?? '',
      topicId: q.topicId ?? '', gapFlags: q.gapFlags ?? [], image_missing: false,
    }
    recordAttempt(record)
    queueAttemptSync(record)
  }

  const latest = records.find((r) => r.date === today)
  const earned = badgeLedger(records).filter((b) => b.earned)
  const answer = q ? answers[q.qid] ?? '' : ''
  const checkedCount = Object.keys(checkedMap).length

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><CalendarDays className="size-4 text-highlight" />99 Percentile Challenge</DialogTitle><DialogDescription>20 bank questions, one at a time. Check each answer to see its solution — no clock, no auto-submit.</DialogDescription></DialogHeader>

      {(phase === 'home' || phase === 'loading') && <div className="space-y-5">
        {/* The live "today" marker for the challenge home: the kit's
            GlassBadge, its word flowing through the glass drop. Home
            phase only — it is not rendered while sitting or on the
            result screen. */}
        <div className="flex items-center gap-2">
          <GlassBadge>Today</GlassBadge>
          <span className="text-meta text-ink-3">{formatDay(today)}</span>
        </div>
        <div className="grid grid-cols-3 gap-2"><Stat icon={<Award className="size-4" />} value={`${summary.xp}`} label="real XP" /><Stat icon={<Flame className="size-4" />} value={`${summary.streak.current}`} label="day streak" /><Stat icon={<Target className="size-4" />} value="20" label="questions · no clock" /></div>
        <div className="rounded-xl border border-border bg-panel p-4"><p className="text-ui text-ink-2">{GENERATION_RULE}</p><p className="mt-2 text-meta text-ink-3">{CATCH_UP_RULE}</p><p data-testid="streak-rule" className="mt-2 text-meta text-ink-3">{summary.streak.rule}</p></div>
        <Grid records={records} today={today} />
        <section><h3 className="mb-2 text-ui font-semibold">Badges · {earned.length}/10 earned from your record</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{summary.badges.map((badge) => <div key={badge.id} title={badge.requirement} className={`rounded-lg border p-2 text-center ${badge.earned ? 'border-highlight/40 bg-highlight/10 text-foreground' : 'border-border bg-panel text-ink-3'}`}>{badge.earned ? <Award className="mx-auto size-4 text-highlight" /> : <LockKeyhole className="mx-auto size-4" />}<span className="mt-1 block text-meta">{badge.name}</span></div>)}</div></section>
        {error && <p role="alert" className="text-ui text-error">{error}</p>}
        {activeSitting && <div data-testid="daily-resume-banner" className="flex flex-wrap items-center gap-3 rounded-lg border border-highlight/40 bg-highlight/10 p-3">
          <div className="min-w-0 flex-1"><strong className="text-ui">Unfinished sitting{activeSitting.date === today ? ' — today’s challenge' : ` — ${formatDay(activeSitting.date)}`}</strong><p className="text-meta text-ink-3">{Object.keys(activeSitting.checked).length}/20 checked · you left at Question {activeSitting.index + 1} of 20 · saved as you go</p></div>
          <div className="flex gap-2"><Button variant="outline" onClick={discardSitting}>Discard</Button><Button data-testid="daily-resume" disabled={phase === 'loading'} onClick={() => void resumeSitting()}>{phase === 'loading' ? 'Restoring…' : 'Resume'}</Button></div>
        </div>}
        {latest ? <div className="flex items-center gap-3 rounded-lg border border-success-solid/40 bg-success-solid/10 p-3"><Check className="size-5 text-success" /><div><strong className="text-ui">Today complete · +{latest.xp} XP</strong><p className="text-meta text-ink-3">{latest.correct}/20 correct · {latest.score}/{latest.maxScore} marks</p></div></div> : !(activeSitting && activeSitting.date === today) && <Button disabled={phase === 'loading'} onClick={() => void start()} className="w-full">{phase === 'loading' ? 'Building today’s sitting…' : 'Start today’s challenge'}</Button>}
      </div>}

      {phase === 'sitting' && q && <div className="space-y-4">
        <div className="flex items-center justify-between rounded-lg border border-border bg-panel px-3 py-2"><span className="text-meta text-ink-3">Question {index + 1} of 20 · {q.subject} · {q.topic} · {checkedCount}/20 checked</span><strong data-testid="daily-timer" className="font-mono text-lg tabular-nums text-highlight">{clock(currentChecked?.timeSpentMs ?? elapsed)}{currentChecked && <span className="ml-1 font-sans text-meta font-normal text-ink-3">Paused</span>}</strong></div>
        <div className="rounded-xl border border-border bg-raised p-4"><QuestionText text={q.stemHtml || q.stemText || `Question ${index + 1}`} /></div>
        {q.options?.length ? <div className="grid gap-2">{q.options.map((option) => { const selected = q.type === 'mcqm' ? answer.split(',').map((x) => x.trim()).includes(option.id) : answer === option.id; const isKey = Boolean(currentChecked) && correctOptionIds(currentChecked?.result).includes(option.id); const isWrongPick = Boolean(currentChecked) && selected && !isKey; return <button key={option.id} type="button" disabled={Boolean(currentChecked)} onClick={() => setAnswers((old) => ({ ...old, [q.qid]: q.type === 'mcqm' ? (selected ? answer.split(',').filter((x) => x.trim() !== option.id).join(',') : [...answer.split(',').filter(Boolean), option.id].join(',')) : option.id }))} className={`flex gap-3 rounded-lg border p-3 text-left text-ui ${isKey ? 'border-success bg-success/10' : isWrongPick ? 'border-error bg-error/10' : selected ? 'border-highlight bg-highlight/10' : 'border-border bg-panel hover:border-border-strong'}`}><strong>({option.id})</strong><QuestionText text={option.text} /></button>})}</div> : <Input aria-label="Numeric answer" disabled={Boolean(currentChecked)} value={answer} onChange={(event) => setAnswers((old) => ({ ...old, [q.qid]: event.target.value }))} placeholder="Type your numerical answer" />}
        {currentChecked && <section aria-label="Solution review" className="overflow-hidden rounded-xl border border-border bg-panel">
          <div className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
            {[['Your answer', answerText(picked(q, answer))], ['Correct answer', correctText(currentChecked.result)], ['Marks', `${currentChecked.result.score ?? '—'} / ${currentChecked.result.maxScore ?? '—'}`], ['Time taken', clock(currentChecked.timeSpentMs)]].map(([label, value]) => <div key={label} className="bg-panel p-3"><p className="text-meta text-ink-3">{label}</p><p className="mt-1 text-ui font-semibold">{value}</p></div>)}
          </div>
          <div className="p-4"><p className={`mb-3 inline-flex items-center gap-2 rounded-full px-3 py-1 text-meta font-semibold ${currentChecked.result.status === 'unscored' ? 'bg-raised text-ink-2' : currentChecked.result.isCorrect ? 'bg-success/10 text-success' : 'bg-error/10 text-error'}`}>{currentChecked.result.status !== 'unscored' && <Check className="size-4" />}{verdictLabel(currentChecked.result)}</p><h3 className="mb-2 text-ui font-semibold">Worked solution</h3><QuestionText text={q.solutionHtml || q.solutionText || 'A worked solution is not available for this record.'} /></div>
        </section>}
        <div className="flex justify-between gap-2"><Button variant="outline" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>Previous</Button><div className="flex gap-2"><Button variant="outline" onClick={finish}>End challenge</Button>{!currentChecked ? <Button disabled={!answer.trim()} onClick={check}>Check answer</Button> : index < 19 ? <Button onClick={() => setIndex((i) => i + 1)}>Next</Button> : <Button onClick={finish}>Finish challenge</Button>}</div></div>
      </div>}

      {phase === 'result' && resultRecord && <div className="space-y-5 text-center"><Award className="mx-auto size-10 text-highlight" /><div><h2 className="font-serif text-2xl font-semibold">{(resultRecord.attempted ?? resultRecord.total) === 0 ? 'Challenge ended' : 'Challenge complete'}</h2><p className="mt-1 text-ui text-ink-2">{resultRecord.correct}/20 correct · {resultRecord.score}/{resultRecord.maxScore} marks</p>{(resultRecord.attempted ?? resultRecord.total) === 0 && <p className="mt-1 text-ui text-ink-2">No answers were checked, so today does not count toward your streak.</p>}<strong data-testid="xp-earned" className="mt-3 block font-mono text-3xl text-highlight">+{resultRecord.xp} XP</strong><p className="text-meta text-ink-3">{resultNote}</p></div><div className="grid grid-cols-2 gap-2"><Stat icon={<Award className="size-4" />} value={`${summary.xp}`} label="total XP" /><Stat icon={<Flame className="size-4" />} value={`${summary.streak.current}`} label="day streak" /></div><Grid records={records} today={today} />
        <section aria-label="Question review" className="space-y-2 text-left">
          <h3 className="text-ui font-semibold">Review — every question, with its solution</h3>
          {questions.map((qq, i) => { const done = checkedMap[qq.qid]; return <div key={qq.qid} className="rounded-lg border border-border bg-panel p-3">
            <div className="flex flex-wrap items-center gap-2"><strong className="text-ui">Q{i + 1}</strong><span className="text-meta text-ink-3">{qq.subject} · {qq.topic}</span><span className={`inline-flex rounded-full px-2 py-0.5 text-meta font-semibold ${!done ? 'bg-raised text-ink-2' : done.result.isCorrect ? 'bg-success/10 text-success' : 'bg-error/10 text-error'}`}>{done ? verdictLabel(done.result) : 'Not attempted'}</span>{done && <span className="text-meta tabular-nums text-ink-3">{clock(done.timeSpentMs)}</span>}</div>
            <details className="mt-2"><summary className="cursor-pointer text-ui text-highlight">Solution</summary><div className="mt-2"><QuestionText text={qq.solutionHtml || qq.solutionText || 'A worked solution is not available for this record.'} /></div></details>
          </div> })}
        </section>
        <Button onClick={() => setPhase('home')}>View record and badges</Button></div>}
    </DialogContent>
  </Dialog>
}
