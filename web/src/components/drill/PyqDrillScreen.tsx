import { useEffect, useMemo, useRef, useState } from 'react'
import { BookmarkPlus, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, Eye, EyeOff, Grid3X3, Route, X } from 'lucide-react'
import { toast } from '@/components/ui/sonner'

import { MissedConceptBlock } from '@/components/drill/ReviseConcept'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import { JG_BLUR, JG_OPTICS_BAR, JG_TINT } from '@/components/liquid-glass-jeeguru/preset'
import { ReportIconButton } from '@/components/shell/ReportProblem'
import { ListenButton } from '@/components/voice/ListenButton'
import { NotebookBookmarkButton } from '@/components/notebook/NotebookBookmarkButton'
import { QuestionText } from '@/components/question/QuestionText'
import { MoreLikeThisButton } from '@/components/shell/MoreLikeThisButton'
import { examLabel } from '@/components/shell/PyqBrowse'
import { Button } from '@/components/ui/button'
import { fetchChapterDrill, fetchDrillQuestion, type PyqChapterMeta, type PyqDrillQuestion, type PyqDrillQueue, type PyqDrillRow } from '@/lib/api'
import { saveFromPyq } from '@/lib/deckStore'
import { questionNotebookItem } from '@/lib/notebookMeta'
import { recordAttempt, type AttemptRecord } from '@/lib/pyqAttemptStore'
import { flushAttemptSync, queueAttemptSync } from '@/lib/pyqAttemptSync'
import { chapterSittingId, finishSession, getSession, queueSittingId, saveProgress, setCurrentQuestion, startSession, type DrillSessionState } from '@/lib/pyqDrillState'
import { scoreAttempt, type MarkingTable, type PickedAnswer, type QuestionPayload, type ScorerResult } from '@/lib/pyqScorer'
import { cn } from '@/lib/utils'

const MARKING: MarkingTable = {
  'jee-main': { default: {
    mcq: { full: 4, neg: -1, partial: [], mode: 'tiered' },
    numerical: { full: 4, neg: 0, partial: [], mode: 'tiered' },
    integer: { full: 4, neg: 0, partial: [], mode: 'tiered' },
  } },
  'jee-advanced': { default: {
    mcq: { full: 3, neg: -1, partial: [], mode: 'tiered' },
    mcqm: { full: 4, neg: -2, partial: [3, 2, 1], mode: 'tiered' },
    numerical: { full: 4, neg: 0, partial: [], mode: 'tiered' },
    integer: { full: 4, neg: 0, partial: [], mode: 'tiered' },
  } },
}

/** A standalone attempt session: an explicit set of questions (e.g. the
 * PYQ cards attached to one answer) opened in this same solver window. */
export interface AttemptSession { qids: string[]; startIndex?: number; title: string; autoStartTimer?: boolean; uniqueSet?: boolean }
interface Props { chapter?: PyqChapterMeta; session?: AttemptSession; onExit: () => void; onWalk: (question: string) => void; onOpenChapterNote?: (bankChapter: string, bankSubject: string, topicHint?: string | null) => void }
interface Checked { picked: PickedAnswer; result: ScorerResult; timeSpentMs: number }
const nf = new Intl.NumberFormat('en-IN')

function answerText(picked: PickedAnswer | null): string {
  if (!picked) return 'Not answered'
  return Array.isArray(picked.value) ? picked.value.join(', ') : picked.value || 'Not answered'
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

/** Speakable form of the worked solution for the Listen button: the plain
 * text when the record has it, else the HTML with tags stripped and the
 * common entities decoded (the server lineariser does the rest). */
function solutionSpeechText(question: PyqDrillQuestion): string {
  if (question.solutionText?.trim()) return question.solutionText
  if (!question.solutionHtml) return ''
  return question.solutionHtml
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The scorer needs the bank record's required fields; the API may omit them. */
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
function correctOptionIds(result: ScorerResult | undefined): string[] {
  const correct = result?.correct as { kind?: string; value?: unknown } | null | undefined
  return correct?.kind === 'options' && Array.isArray(correct.value) ? correct.value.map(String) : []
}

function fmtDate(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}
/** The chapter · topic line a unique-PYQ heading carries. */
function chapterTopicLine(q: { chapter?: string | null; topic?: string | null }): string {
  return [q.chapter, q.topic && q.topic !== q.chapter ? q.topic : null].filter(Boolean).join(' · ')
}
function paletteGroupLabel(row?: PyqDrillRow): string {
  if (!row) return ''
  const base = row.paperTitle || [examLabel(row.exam), row.year || ''].filter(Boolean).join(' ')
  if (!base) return ''
  const details: string[] = []
  if (row.date) {
    const parsed = new Date(row.date)
    if (!Number.isNaN(parsed.getTime())) {
      const month = parsed.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })
      if (month && !base.toLowerCase().includes(month.toLowerCase())) details.push(month)
    }
  }
  const shift = row.shift ? String(row.shift).trim() : ''
  if (shift && !base.toLowerCase().includes(shift.toLowerCase()) && !/(shift|slot)/i.test(base)) details.push(`Shift ${shift}`)
  return details.length ? `${base} · ${details.join(' · ')}` : base
}
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
function prompt(question: PyqDrillQuestion): string {
  const options = question.options.map((o) => `(${o.id}) ${o.textPlain || o.text}`).join('  ')
  return options ? `${question.stemText}\nOptions: ${options}` : question.stemText
}

export default function PyqDrillScreen({ chapter, session, onExit, onWalk, onOpenChapterNote }: Props) {
  const [queue, setQueue] = useState<PyqDrillQueue | null>(null)
  const [question, setQuestion] = useState<PyqDrillQuestion | null>(null)
  const [index, setIndex] = useState(0)
  const [picked, setPicked] = useState<PickedAnswer | null>(null)
  const [checked, setChecked] = useState<Record<string, Checked>>({})
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const loadedIds = useRef<Set<string>>(new Set())
  const checkedIds = useRef<Set<string>>(new Set())
  const prevQid = useRef<string | undefined>(undefined)
  const [showSolution, setShowSolution] = useState(true)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  /** Whether the per-question clock is running. Always true unless the
   *  session opted out of auto-start (Notebook practice setting). */
  const autoTimer = !session || session.autoStartTimer !== false
  const [timerLive, setTimerLive] = useState(true)
  const enteredAt = useRef(performance.now())
  /** Settled thinking time per question, in ms. The per-question clock
   * used to restart from zero on every visit, so a question the student
   * left and came back to recorded only the last visit's time. */
  const accumulatedRef = useRef<Record<string, number>>({})
  const reviewRef = useRef<HTMLElement>(null)
  const paletteRef = useRef<HTMLElement>(null)
  const sessionId = useRef(chapter ? `chapter-${chapter.id}-${Date.now()}` : `attempt-${Date.now()}`)
  /** Save-and-resume (Suyash's order, 2026-12-09): the sitting lives in
   * the account-keyed drill store. `decidedRef` stays false while a
   * resume offer is on screen — nothing is written until the student
   * chooses, so a saved sitting can never be silently overwritten. */
  const [resumeOffer, setResumeOffer] = useState<DrillSessionState | null>(null)
  const sittingIdRef = useRef<string | null>(null)
  const decidedRef = useRef(false)
  const completedRef = useRef(false)
  const begunRef = useRef(false)
  const pendingRef = useRef<Record<string, PickedAnswer>>({})

  useEffect(() => {
    if (session) {
      setQueue({ mode: 'attempt', total: session.qids.length, available: session.qids.length, qids: session.qids, questions: [] })
      setIndex(session.startIndex ?? 0)
      return
    }
    if (!chapter) return
    const ctrl = new AbortController()
    void fetchChapterDrill(chapter, ctrl.signal).then((next) => {
      if (next.total !== chapter.count || next.qids.length !== chapter.count) throw new Error(`Count mismatch: mastery says ${chapter.count}, drill serves ${next.qids.length}`)
      setQueue(next)
    }).catch((reason: unknown) => { if (!ctrl.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not start this drill') })
    return () => ctrl.abort()
  }, [chapter, session])

  // Leaving the drill flushes any attempt the per-check flush could not
  // send (offline, server hiccup); failed records stay local and retry.
  useEffect(() => () => { void flushAttemptSync() }, [])

  const qid = queue?.qids[index]

  // Once the queue is known, decide the sitting: an unfinished sitting
  // for this exact queue becomes a Resume offer (nothing is written
  // until the student chooses); anything else begins a fresh sitting.
  useEffect(() => {
    if (!queue || begunRef.current) return
    begunRef.current = true
    const id = chapter ? chapterSittingId(chapter.id, chapter.subject) : queueSittingId(queue.qids, session?.title ?? '')
    const existing = getSession(id)
    const p = existing?.status === 'active' ? existing.progress : undefined
    const worthResuming = !!existing && existing.status === 'active' && !!p && (
      Object.keys(p.checked).length > 0 || Object.keys(p.pending).length > 0 || existing.currentIndex > 0
    )
    if (worthResuming) {
      sittingIdRef.current = id
      setResumeOffer(existing)
      return
    }
    try {
      startSession({
        sessionId: id,
        mode: chapter ? 'chapter' : 'attempt',
        filters: chapter ? { chapterId: chapter.id, subject: chapter.subject } : { title: session?.title ?? '' },
        seed: 0,
        questionIds: queue.qids,
        nowIso: new Date().toISOString(),
      })
      sittingIdRef.current = id
      decidedRef.current = true
    } catch { /* store unavailable: the drill still works, unsaved */ }
  }, [queue, chapter, session])

  // Picked-but-unchecked answers live in pendingRef, updated ONLY at
  // the moments a pick is made, checked, or left behind (select, the
  // numeric input, check, and the navigation effect below) — never by
  // an effect watching state after the fact: on the resume commit such
  // an effect ran before the restore, saw "no pick yet" for the resumed
  // question, and deleted its saved pick before it could be restored.

  /** Settle the on-screen question's live clock into its accumulated
   * time (the same settle the navigation effect does when leaving). */
  const settleLive = () => {
    if (qid && !checked[qid] && timerLive) {
      accumulatedRef.current[qid] = (accumulatedRef.current[qid] ?? 0) + Math.max(0, performance.now() - enteredAt.current)
      enteredAt.current = performance.now()
    }
  }

  /** Save the sitting exactly as it stands. No-ops until the student
   * has chosen (fresh or resume) and after the sitting completes. */
  const persistProgress = () => {
    const id = sittingIdRef.current
    if (!id || !decidedRef.current || completedRef.current || !queue) return
    const nowIso = new Date().toISOString()
    try {
      const cur = queue.qids[index]
      if (cur) setCurrentQuestion(id, cur, nowIso)
      saveProgress(id, {
        checked, pending: pendingRef.current,
        accumulatedMs: { ...accumulatedRef.current },
        skipped: [...skipped], attemptSessionId: sessionId.current,
      }, nowIso)
    } catch { /* store unavailable: keep drilling unsaved */ }
  }
  const persistRef = useRef(persistProgress)
  persistRef.current = persistProgress
  useEffect(() => { persistProgress() }, [checked, index, skipped, picked, queue]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const flush = () => { settleLive(); persistRef.current() }
    const onVis = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('pagehide', flush)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // A sitting whose every question is checked is finished: its saved
  // state is cleared, so reopening this queue starts fresh.
  useEffect(() => {
    const id = sittingIdRef.current
    if (!id || !decidedRef.current || completedRef.current || !queue || queue.qids.length === 0) return
    if (Object.keys(checked).length < queue.qids.length) return
    completedRef.current = true
    try { finishSession(id, 'completed', new Date().toISOString()) } catch { /* already gone */ }
  }, [checked, queue])

  const applyResume = () => {
    const s = resumeOffer
    if (!s?.progress) return
    const p = s.progress
    checkedIds.current = new Set(Object.keys(p.checked))
    setChecked(p.checked)
    accumulatedRef.current = { ...p.accumulatedMs }
    pendingRef.current = { ...p.pending }
    setSkipped(new Set(p.skipped))
    sessionId.current = p.attemptSessionId
    prevQid.current = undefined
    enteredAt.current = performance.now()
    decidedRef.current = true
    setIndex(Math.min(s.currentIndex, Math.max(0, (queue?.qids.length ?? 1) - 1)))
    setResumeOffer(null)
  }

  const startFresh = () => {
    const s = resumeOffer
    if (!s || !queue) return
    try {
      startSession({
        sessionId: s.sessionId,
        mode: chapter ? 'chapter' : 'attempt',
        filters: chapter ? { chapterId: chapter.id, subject: chapter.subject } : { title: session?.title ?? '' },
        seed: 0,
        questionIds: queue.qids,
        nowIso: new Date().toISOString(),
      })
    } catch { /* store unavailable: the drill still works, unsaved */ }
    prevQid.current = undefined
    enteredAt.current = performance.now()
    decidedRef.current = true
    setResumeOffer(null)
  }

  /** Leaving always saves first: the sitting waits for the student. */
  const exit = () => { settleLive(); persistProgress(); onExit() }

  useEffect(() => {
    if (!qid) return
    // Leaving a loaded question unchecked marks it skipped for this session —
    // the Missed Concept offer waits on it when the student comes back.
    const prev = prevQid.current
    if (prev && prev !== qid && !checkedIds.current.has(prev)) {
      // Fold the pick being left behind into the saved pending map —
      // at this moment `picked` still holds that question's pick, the
      // one place the pairing is certain.
      if (picked) pendingRef.current = { ...pendingRef.current, [prev]: picked }
      else if (pendingRef.current[prev]) { const next = { ...pendingRef.current }; delete next[prev]; pendingRef.current = next }
    }
    if (prev && prev !== qid && loadedIds.current.has(prev) && !checkedIds.current.has(prev)) {
      setSkipped((old) => (old.has(prev) ? old : new Set(old).add(prev)))
      // Settle the clock: the time already spent on the question just
      // left carries over, so coming back resumes it instead of
      // restarting from zero. Only when its clock was actually running.
      if (timerLive) {
        accumulatedRef.current[prev] = (accumulatedRef.current[prev] ?? 0) + Math.max(0, performance.now() - enteredAt.current)
      }
    }
    prevQid.current = qid
    const ctrl = new AbortController()
    const prior = checked[qid]
    setQuestion(null); setPicked(prior?.picked ?? pendingRef.current[qid] ?? null); setShowSolution(Boolean(prior)); setError(null)
    enteredAt.current = performance.now(); setElapsed(accumulatedRef.current[qid] ?? 0); setTimerLive(autoTimer)
    void fetchDrillQuestion(qid, ctrl.signal).then((next) => { loadedIds.current.add(next.qid); setQuestion(next) }).catch((reason: unknown) => { if (!ctrl.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not load this question') })
    return () => ctrl.abort()
  }, [qid])

  const currentChecked = qid ? checked[qid] : undefined
  useEffect(() => {
    if (!qid || currentChecked || !timerLive) return
    const base = accumulatedRef.current[qid] ?? 0
    const timer = window.setInterval(() => setElapsed(base + (performance.now() - enteredAt.current)), 1000)
    return () => window.clearInterval(timer)
  }, [qid, currentChecked, timerLive])

  /** First answer action starts the clock when auto-start is off. */
  const armTimer = () => {
    if (!timerLive) {
      setTimerLive(true)
      enteredAt.current = performance.now()
    }
  }

  const total = queue?.qids.length ?? chapter?.count ?? session?.qids.length ?? 0
  const select = (option: string) => {
    if (!question || currentChecked) return
    armTimer()
    let next: PickedAnswer
    if (question.type === 'mcqm') {
      const before = picked?.kind === 'options' ? picked.value : []
      next = { kind: 'options', value: before.includes(option) ? before.filter((x) => x !== option) : [...before, option] }
    } else next = { kind: 'option', value: option }
    setPicked(next)
    // The pick joins the saved sitting the moment it is made.
    if (next.kind === 'options' && next.value.length === 0) {
      const rest = { ...pendingRef.current }; delete rest[question.qid]; pendingRef.current = rest
    } else pendingRef.current = { ...pendingRef.current, [question.qid]: next }
  }
  const check = () => {
    if (!question || !picked || currentChecked) return
    // An empty numeric box is not an answer: the scorer would call it
    // "skipped" at 0 marks, but the drill would still store it as a
    // permanent wrong attempt. The Daily Challenge already refuses an
    // empty check the same way.
    if (picked.kind === 'numeric' && !picked.value.trim()) return
    const result = scoreAttempt(scorable(question), picked, MARKING)
    checkedIds.current.add(question.qid)
    if (pendingRef.current[question.qid]) { const rest = { ...pendingRef.current }; delete rest[question.qid]; pendingRef.current = rest }
    const timeSpentMs = Math.round((accumulatedRef.current[question.qid] ?? 0) + (timerLive ? Math.max(0, performance.now() - enteredAt.current) : 0))
    setChecked((old) => ({ ...old, [question.qid]: { picked, result, timeSpentMs } })); setShowSolution(true)
    window.setTimeout(() => reviewRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60)
    const record: AttemptRecord = {
      attemptId: `${sessionId.current}-${question.qid}-${Date.now()}`, sessionId: sessionId.current,
      qid: question.qid, mode: chapter ? 'chapter' : 'attempt', filtersSnapshot: chapter ? { chapterId: chapter.id, subject: chapter.subject } : { source: 'card' }, picked,
      correctAnswer: result.correct, isCorrect: result.isCorrect, isPartial: result.isPartial, score: result.score, maxScore: result.maxScore,
      timeSpentMs, checkedAt: new Date().toISOString(), questionType: question.type ?? '', exam: question.exam ?? '', year: question.year ?? 0,
      paperKey: question.paperKey ?? '', subject: question.subject ?? chapter?.subject ?? '', chapterId: question.chapterId ?? chapter?.id ?? '',
      topicId: question.topicId ?? '', gapFlags: question.gapFlags ?? [], image_missing: false,
    }
    recordAttempt(record)
    queueAttemptSync(record)
  }
  const go = (next: number) => { setIndex(Math.max(0, Math.min(total - 1, next))); setPaletteOpen(false) }
  // Exam-window shortcuts: A–D pick an option, Enter checks (or moves on
  // once checked), Esc closes. Keystrokes aimed at a field stay with it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Esc closes even from a field; the other shortcuts stay out of fields.
      if (event.key === 'Escape') { exit(); return }
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      if (!question) return
      if (event.key === 'Enter') {
        event.preventDefault()
        if (!currentChecked) { if (picked) check() }
        else if (index < total - 1) go(index + 1)
        return
      }
      if (currentChecked || !question.options.length) return
      const key = event.key.toUpperCase()
      if (!/^[A-Z]$/.test(key)) return
      const option = question.options.find((o) => o.id.toUpperCase() === key)
      if (option) { event.preventDefault(); select(option.id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const save = async () => {
    if (!question) return
    // saveCard reports failure as a RESULT, not a throw — the toast must
    // read it, or a failed save still announces "Saved to Doubt Deck".
    try {
      const r = await saveFromPyq({ stem: question.stemText, solution: question.solutionText, topic: [question.exam, question.year, question.chapter].filter(Boolean).join(' · ') || null })
      if (r.status === 'error') toast.error(r.message || 'Could not save to Doubt Deck')
      else if (r.status === 'saved') toast.success('Saved to Doubt Deck')
      else toast('Already in your Doubt Deck')
    } catch { toast.error('Could not save to Doubt Deck') }
  }
  const palette = useMemo(() => queue?.qids.map((id, position) => ({ id, position, state: position === index ? 'current' : checked[id]?.result.status === 'unscored' ? 'unscored' : checked[id]?.result.isCorrect ? 'correct' : checked[id] ? 'wrong' : 'unanswered' })) ?? [], [queue, index, checked])
  const rowByQid = useMemo(() => {
    const map = new Map<string, PyqDrillRow>()
    for (const row of queue?.questions ?? []) map.set(row.qid, row)
    return map
  }, [queue])
  // The queue is served paper by paper in its existing order, so consecutive
  // questions from the same paper form one palette section. This only adds
  // headings; global positions and all palette states stay exactly as before.
  const paletteGroups = useMemo(() => {
    type PaletteItem = (typeof palette)[number]
    const groups: { key: string; label: string; items: PaletteItem[] }[] = []
    for (const item of palette) {
      const row = rowByQid.get(item.id)
      const key = row?.paperKey || row?.paperTitle || 'question-set'
      const last = groups[groups.length - 1]
      if (last && last.key === key) last.items.push(item)
      else groups.push({ key, label: paletteGroupLabel(row), items: [item] })
    }
    return groups
  }, [palette, rowByQid])
  const composition = useMemo(() => {
    const rows = queue?.questions ?? []
    const years = rows.map((row) => row.year).filter((year): year is number => typeof year === 'number' && Number.isFinite(year) && year > 0)
    const examSet = new Set(rows.map((row) => row.exam).filter((exam): exam is string => Boolean(exam)))
    const orderedExams = ['jee-main', 'jee-advanced'].filter((exam) => examSet.has(exam)).concat([...examSet].filter((exam) => exam !== 'jee-main' && exam !== 'jee-advanced'))
    const parts = [`${nf.format(total)} questions`]
    if (years.length) {
      const earliest = Math.min(...years)
      const latest = Math.max(...years)
      parts.push(earliest === latest ? String(earliest) : `${earliest}–${latest}`)
    }
    if (orderedExams.length) parts.push(orderedExams.map((exam) => exam === 'jee-main' ? 'Main' : exam === 'jee-advanced' ? 'Advanced' : examLabel(exam)).join(' + '))
    return parts.join(' · ')
  }, [queue, total])
  const currentPaletteGroupKey = paletteGroups.find((group) => group.items.some((item) => item.position === index))?.key
  useEffect(() => {
    if (!currentPaletteGroupKey) return
    setOpenGroups((old) => old.has(currentPaletteGroupKey) ? old : new Set(old).add(currentPaletteGroupKey))
  }, [currentPaletteGroupKey])
  useEffect(() => {
    if (!paletteOpen) return
    const frame = window.requestAnimationFrame(() => {
      paletteRef.current?.querySelector<HTMLElement>('[data-palette-current]')?.scrollIntoView({ block: 'nearest' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [paletteOpen, currentPaletteGroupKey])
  const togglePaletteGroup = (key: string) => setOpenGroups((old) => {
    const next = new Set(old)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  return <section className="fixed inset-0 z-50 flex min-h-dvh flex-col overflow-hidden bg-background text-foreground" data-pyq-drill-screen data-chapter-id={chapter?.id}>
    <div className="flex-none px-2 pt-2 sm:px-3 sm:pt-3">
    <header data-glass-host="" className="glass-surface-strong glass-shape-lg relative flex min-h-14 items-center gap-1 rounded-full px-2 sm:gap-2 sm:px-4">
      <GlassLayer optics={JG_OPTICS_BAR} tint={JG_TINT} blur={JG_BLUR} swell={false} pull={false} />
      <Button variant="ghost" size="icon-lg" className="min-h-11 min-w-11" onClick={exit} aria-label="Exit drill"><X /></Button>
      <div className="min-w-0 flex-1"><p className="truncate text-ui font-semibold">{chapter?.name ?? session?.title ?? 'PYQ attempt'}</p><p className="text-meta text-ink-3" data-drill-count>Question {Math.min(index + 1, total)} of {nf.format(total)}<span className="sm:hidden"> · <span className="font-mono tabular-nums">{clock(currentChecked?.timeSpentMs ?? elapsed)}</span>{currentChecked && <span data-timer-paused> · Paused</span>}{!currentChecked && !timerLive && <> · starts on answer</>}</span></p></div>
      <span className="inline-flex min-h-11 items-center gap-1 px-1 font-mono text-meta text-ink-2 tabular-nums max-sm:hidden sm:gap-1.5 sm:px-2"><Clock3 className="size-4" />{clock(currentChecked?.timeSpentMs ?? elapsed)}{currentChecked && <span className="font-sans text-ink-3" data-timer-paused>Paused</span>}{!currentChecked && !timerLive && <span className="font-sans text-ink-3">starts on answer</span>}</span>
      {question && <NotebookBookmarkButton item={questionNotebookItem(question)} className="size-11" />}
      <Button variant="ghost" size="icon-lg" className="min-h-11 min-w-11" onClick={() => void save()} disabled={!question} aria-label="Save question to Doubt Deck"><BookmarkPlus /></Button>
      <Button variant="outline" size="lg" className="min-h-11 max-sm:px-2.5" onClick={() => setPaletteOpen((v) => !v)} aria-expanded={paletteOpen}><Grid3X3 /><span className="max-sm:hidden">{Object.keys(checked).length}/{total}</span></Button>
    </header>
    </div>

    <div className="relative flex min-h-0 flex-1">
      {paletteOpen && <aside ref={paletteRef} className="absolute inset-x-0 top-0 z-20 max-h-[55dvh] overflow-y-auto border-b border-border bg-panel p-3 shadow-lg sm:inset-y-0 sm:right-0 sm:left-auto sm:w-80 sm:max-h-none sm:border-b-0 sm:border-l" aria-label="Question palette">
        <div className="mb-1 flex items-center justify-between"><h2 className="text-ui font-semibold">All {nf.format(total)} questions</h2><Button variant="ghost" size="icon-lg" onClick={() => setPaletteOpen(false)}><X /></Button></div>
        <p className="mb-3 text-meta text-ink-3" data-palette-composition>{composition}</p>
        <div className="flex flex-col gap-1">{paletteGroups.map((group) => {
          const open = openGroups.has(group.key)
          const containsCurrent = group.items.some((item) => item.position === index)
          return <section key={`${group.key}-${group.items[0]?.position ?? 0}`} aria-label={group.label || undefined}>
            {group.label && <button type="button" onClick={() => togglePaletteGroup(group.key)} aria-expanded={open} className={cn('flex min-h-11 w-full items-center gap-1.5 rounded-lg px-1.5 text-left', containsCurrent ? 'text-foreground' : 'text-ink-2 hover:text-foreground')}>
              {open ? <ChevronDown className="size-4 shrink-0" aria-hidden /> : <ChevronRight className="size-4 shrink-0" aria-hidden />}
              <span className="min-w-0 flex-1 truncate text-meta font-semibold">{group.label}</span>
              <span className="shrink-0 text-meta tabular-nums text-ink-3">· {nf.format(group.items.length)}</span>
            </button>}
            {(!group.label || open) && <div className="grid grid-cols-6 gap-2 py-1.5">{group.items.map((item) => <button key={item.id} type="button" onClick={() => go(item.position)} aria-label={`Question ${item.position + 1}, ${item.state}`} data-palette-current={item.state === 'current' ? true : undefined} className={cn('min-h-11 rounded-lg border text-meta font-semibold tabular-nums', item.state === 'current' && 'border-highlight bg-highlight text-on-highlight', item.state === 'correct' && 'border-success/40 bg-success/10 text-success', item.state === 'wrong' && 'border-error/40 bg-error/10 text-error', (item.state === 'unanswered' || item.state === 'unscored') && 'border-border bg-raised text-ink-2')}>{item.position + 1}</button>)}</div>}
          </section>
        })}</div>
      </aside>}

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col justify-center p-4 pb-28 sm:p-6 sm:pb-28">
          {error && <p role="alert" className="rounded-xl border border-error/30 bg-error/8 p-4 text-ui text-error">{error}</p>}
          {resumeOffer && <GlassCard data-testid="drill-resume-offer" optics={JG_OPTICS_BAR} className="mx-auto w-full max-w-md p-5 text-center">
            <h2 className="text-title-3 font-semibold">Unfinished sitting</h2>
            <p className="mt-2 text-ui text-ink-2">{Object.keys(resumeOffer.progress?.checked ?? {}).length} of {nf.format(total)} checked · you left at Question {resumeOffer.currentIndex + 1} of {nf.format(total)}. Your answers and times are saved.</p>
            <div className="mt-4 flex justify-center gap-2"><Button variant="outline" onClick={startFresh}>Start fresh</Button><Button data-testid="drill-resume" onClick={applyResume}>Resume where I stopped</Button></div>
          </GlassCard>}
          {!resumeOffer && !queue && !error && <p className="py-20 text-center text-ui text-ink-3">Building the complete scored queue…</p>}
          {!resumeOffer && queue && !question && !error && <p className="py-20 text-center text-ui text-ink-3">Loading question {index + 1}…</p>}
          {!resumeOffer && question && <>
            <div className="mb-4" data-question-identity>
              <p className="text-ui font-medium text-foreground">{session?.uniqueSet ? chapterTopicLine(question) || question.paperTitle : question.paperTitle}</p>
              <p className="mt-0.5 flex flex-wrap gap-x-2 text-meta text-ink-3">
                {[...(session?.uniqueSet
                  ? [question.paperTitle, fmtDate(question.date)]
                  : [fmtDate(question.date), question.chapter, question.topic]),
                  question.difficulty ? question.difficulty.charAt(0).toUpperCase() + question.difficulty.slice(1) : null,
                  question.type?.toUpperCase(),
                  question.marks != null ? (question.negMarks ? `+${question.marks}/−${Math.abs(question.negMarks)}` : `${question.marks} marks`) : null,
                ].filter(Boolean).map((part, i) => <span key={i}>{i > 0 ? '· ' : ''}{part}</span>)}
              </p>
            </div>
            <article className="relative rounded-xl border border-border bg-panel p-4 sm:p-6"><span className="float-right ml-2"><ReportIconButton surface="PYQ question" contextNote={`PYQ ${question.qid} question/rendering`} /></span><QuestionText text={question.stemHtml || question.stemText} className="text-ui" /></article>
            {!currentChecked && skipped.has(question.qid) && <MissedConceptBlock qid={question.qid} stem={question.stemText} topic={question.topic} chapter={question.chapter} subject={question.subject} outcome="skipped" onOpenChapterNote={onOpenChapterNote} />}
            {question.options.length ? <div className="mt-4 grid gap-3">{question.options.map((option) => {
              const active = picked && (Array.isArray(picked.value) ? picked.value.includes(option.id) : picked.value === option.id)
              const isKey = Boolean(currentChecked) && correctOptionIds(currentChecked?.result).includes(option.id)
              const isWrongPick = Boolean(currentChecked) && active && !isKey
              return <button key={option.id} type="button" disabled={Boolean(currentChecked)} onClick={() => select(option.id)} data-option-verdict={isKey ? 'correct' : isWrongPick ? 'wrong' : undefined} className={cn('flex min-h-14 items-start gap-3 rounded-xl border bg-panel p-3 text-left transition-colors disabled:opacity-100', isKey ? 'border-success bg-success/10' : isWrongPick ? 'border-error bg-error/10' : active ? 'border-highlight bg-highlight/8' : 'border-border hover:border-border-interactive')}><span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg border text-ui font-semibold', active ? 'border-highlight bg-highlight text-on-highlight' : 'border-border bg-raised')}>{option.id}</span><QuestionText text={option.text} className="min-w-0 flex-1 pt-1 text-ui" /></button>})}</div> : <input aria-label="Numeric answer" disabled={Boolean(currentChecked)} value={picked?.kind === 'numeric' ? picked.value : ''} onChange={(event) => { armTimer(); const next: PickedAnswer = { kind: 'numeric', value: event.target.value }; setPicked(next); if (next.value.trim()) pendingRef.current = { ...pendingRef.current, [question.qid]: next }; else { const rest = { ...pendingRef.current }; delete rest[question.qid]; pendingRef.current = rest } }} inputMode="decimal" placeholder="Enter your answer" className="mt-4 min-h-12 w-full rounded-xl border border-input bg-raised px-4 text-body outline-none focus:border-highlight md:text-ui" />}

            {currentChecked && <section ref={reviewRef} className="mt-6 scroll-mt-4 overflow-hidden rounded-xl border border-border bg-panel" aria-label="Solution review">
              <div className="flex flex-wrap gap-2 border-b border-border bg-raised p-3" data-solution-settings>
                <Button variant="outline" size="lg" className="min-h-11" onClick={() => setPaletteOpen(true)}><Grid3X3 />Jump</Button>
                <Button variant="outline" size="lg" className="min-h-11" onClick={() => setShowSolution((v) => !v)}>{showSolution ? <EyeOff /> : <Eye />}{showSolution ? 'Hide solution' : 'Show solution'}</Button>
                <MoreLikeThisButton source={{ qid: question.qid, chapter: question.chapter, topic: question.topic, difficulty: question.difficulty, subject: question.subject }} className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-interactive px-3 text-ui" />
                <Button variant="outline" size="lg" className="min-h-11" onClick={() => onWalk(prompt(question))}><Route />Walk me through it</Button>
                <Button variant="outline" size="lg" className="min-h-11" onClick={() => void save()}><BookmarkPlus />Doubt Deck</Button>
              </div>
              <div className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
                {[['Your answer', answerText(currentChecked.picked)], ['Correct answer', correctText(currentChecked.result)], ['Marks', `${currentChecked.result.score ?? '—'} / ${currentChecked.result.maxScore ?? '—'}`], ['Time taken', clock(currentChecked.timeSpentMs)]].map(([label, value]) => <div key={label} className="bg-panel p-3"><p className="text-meta text-ink-3">{label}</p><p className="mt-1 text-ui font-semibold">{value}</p></div>)}
              </div>
              {showSolution && <div className="p-4 sm:p-6"><p className={cn('mb-4 inline-flex items-center gap-2 rounded-full px-3 py-1 text-meta font-semibold', currentChecked.result.status === 'unscored' ? 'bg-raised text-ink-2' : currentChecked.result.isCorrect ? 'bg-success/10 text-success' : 'bg-error/10 text-error')}>{currentChecked.result.status !== 'unscored' && <Check className="size-4" />}{currentChecked.result.status === 'unscored' ? 'Self-check' : currentChecked.result.status === 'partial' ? 'Partially correct' : currentChecked.result.isCorrect ? 'Correct' : 'Incorrect'}</p><h2 className="mb-3 text-ui font-semibold">Worked solution</h2>{solutionSpeechText(question) && <div className="mb-3 -mt-1 inline-flex items-center gap-1"><ListenButton text={() => solutionSpeechText(question)} /><ReportIconButton surface="PYQ solution" contextNote={`PYQ ${question.qid ?? ''} solution/rendering`} /></div>}<QuestionText text={question.solutionHtml || question.solutionText || 'A worked solution is not available for this record.'} /></div>}
            </section>}
            {currentChecked && !currentChecked.result.isCorrect && <MissedConceptBlock qid={question.qid} stem={question.stemText} topic={question.topic} chapter={question.chapter} subject={question.subject} outcome="wrong" onOpenChapterNote={onOpenChapterNote} />}
          </>}
        </div>
      </main>
    </div>

    {!resumeOffer && <footer className="absolute inset-x-0 bottom-0 z-10 flex min-h-16 items-center gap-2 border-t border-border bg-panel px-3 pb-[env(safe-area-inset-bottom)] sm:px-6">
      <Button variant="outline" size="lg" className="min-h-11 min-w-11" disabled={index === 0} onClick={() => go(index - 1)}><ChevronLeft />Previous</Button>
      <div className="flex flex-1 items-center justify-center"><p className="hidden text-meta text-ink-3 md:block">A–D select · Enter check · Esc close</p></div>
      {!currentChecked ? <Button size="lg" className="min-h-11 px-6" disabled={!picked || (picked.kind === 'numeric' && !picked.value.trim())} onClick={check}>Check answer</Button> : <Button size="lg" className="min-h-11 px-6" disabled={index >= total - 1} onClick={() => go(index + 1)}>Next question<ChevronRight /></Button>}
    </footer>}
  </section>
}
