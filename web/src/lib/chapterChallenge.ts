/**
 * Chapter Challenge storage and rules.
 *
 * The chapter mode of the 99 Percentile Challenge: one chapter, EVERY
 * scored PYQ of that chapter (JEE Main + Advanced together, exactly the
 * queue the chapter drill serves), in one exam-hall sitting.
 *
 * Sittings are the student's own property, kept per ACCOUNT exactly like
 * the Daily Challenge records (lib/dailyChallenge.ts): one envelope per
 * signed-in account, a separate signed-out scratch scope, and a memory
 * fallback when localStorage is unavailable. State is written on EVERY
 * change, so closing the tab mid-sitting loses nothing: reopening the
 * challenge offers the same sitting back — same position, answers,
 * review marks, visited states — with the clock still honest, because
 * the deadline is a wall-clock instant (startedAt + duration), not a
 * paused counter. Time away from the test counts, like a real exam.
 *
 * Timing rule: 3 minutes per question. A chapter of N questions is a
 * single N x 3:00 countdown for the whole sitting.
 */
import {
  scoreAttempt,
  type MarkingTable,
  type PickedAnswer,
  type QuestionPayload,
} from './pyqScorer.ts'

export const CHAPTER_CHALLENGE_KEY_PREFIX = 'jeerag:chapter-challenge:v1:'
export const CHAPTER_CHALLENGE_SIGNED_OUT_SCOPE = 'signed-out'
export const CHAPTER_CHALLENGE_VERSION = 1 as const
/** 3 minutes per question — the whole sitting is N x this. */
export const PER_QUESTION_MS = 3 * 60 * 1000
/** Submitted sittings kept per account; older ones are pruned. */
export const MAX_KEPT_RESULTS = 20

/** The bank marking schemes, identical to the ones the Daily Challenge
 * dialog and the drill screen score with (record marks win over these). */
export const CHAPTER_MARKING: MarkingTable = {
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

/** One question's exam-hall state. `answer` is the raw response string
 * (option id, comma-joined ids for multi-correct, or typed number). */
export interface ChapterAnswerState {
  answer: string
  marked: boolean
  visited: boolean
  /** Milliseconds spent on this question across the sitting. */
  timeMs: number
}

export type NtaState =
  | 'answered-marked'
  | 'answered'
  | 'marked'
  | 'not-answered'
  | 'not-visited'

export const NTA_STATE_LABELS: Record<NtaState, string> = {
  'answered-marked': 'Answered & marked for review',
  'answered': 'Answered',
  'marked': 'Marked for review',
  'not-answered': 'Not answered',
  'not-visited': 'Not visited',
}

/** The NTA palette state of one question, derived — never stored. */
export function ntaState(state: ChapterAnswerState): NtaState {
  const answered = state.answer.trim() !== ''
  if (answered && state.marked) return 'answered-marked'
  if (answered) return 'answered'
  if (state.marked) return 'marked'
  if (state.visited) return 'not-answered'
  return 'not-visited'
}

export interface ChapterQuestionVerdict {
  status: 'correct' | 'wrong' | 'partial' | 'unscored' | 'skipped'
  score: number | null
  maxScore: number | null
  /** The student's answer, in words ('' when not answered). */
  yourAnswer: string
  /** The correct answer, in words, for the review list. */
  correctAnswer: string
}

export interface ChapterResult {
  correct: number
  wrong: number
  partial: number
  skipped: number
  unscored: number
  score: number
  maxScore: number
  /** Wall-clock time the sitting actually ran, capped at its length. */
  elapsedMs: number
  verdicts: Record<string, ChapterQuestionVerdict>
}

export interface ChapterSitting {
  id: string
  chapterId: string
  chapterName: string
  subject: string
  qids: string[]
  startedAt: number
  durationMs: number
  index: number
  states: Record<string, ChapterAnswerState>
  status: 'active' | 'submitted'
  submittedAt: number | null
  result: ChapterResult | null
}

interface Envelope { version: 1; sittings: ChapterSitting[] }

/** The one timing rule: N questions at 3:00 each. */
export function sittingDurationMs(questionCount: number): number {
  return Math.max(0, questionCount) * PER_QUESTION_MS
}

/** Milliseconds left before the deadline; never negative. */
export function remainingMs(sitting: ChapterSitting, nowMs: number): number {
  return Math.max(0, sitting.startedAt + sitting.durationMs - nowMs)
}

export function isExpired(sitting: ChapterSitting, nowMs: number): boolean {
  return sitting.status === 'active' && remainingMs(sitting, nowMs) <= 0
}

/** hh:mm:ss once a sitting passes an hour, else mm:ss. */
export function formatClock(ms: number): string {
  const seconds = Math.ceil(Math.max(0, ms) / 1000)
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** "7 h 24 min" style label for a sitting length, for the picker rows. */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} h ${String(m).padStart(2, '0')} min` : `${h} h`
}

export function emptyAnswerState(): ChapterAnswerState {
  return { answer: '', marked: false, visited: false, timeMs: 0 }
}

export function stateFor(sitting: ChapterSitting, qid: string): ChapterAnswerState {
  return sitting.states[qid] ?? emptyAnswerState()
}

export interface StateCounts {
  answered: number
  marked: number
  answeredMarked: number
  notAnswered: number
  notVisited: number
}

/** Live palette counts over the whole sitting. */
export function stateCounts(sitting: ChapterSitting): StateCounts {
  const counts: StateCounts = { answered: 0, marked: 0, answeredMarked: 0, notAnswered: 0, notVisited: 0 }
  for (const qid of sitting.qids) {
    switch (ntaState(stateFor(sitting, qid))) {
      case 'answered': counts.answered += 1; break
      case 'marked': counts.marked += 1; break
      case 'answered-marked': counts.answeredMarked += 1; break
      case 'not-answered': counts.notAnswered += 1; break
      case 'not-visited': counts.notVisited += 1; break
    }
  }
  return counts
}

/** Raw response string -> the scorer's picked shape (the Daily Challenge
 * dialog's conversion, shared so both sittings score identically). */
export function pickedFor(type: string | undefined, raw: string): PickedAnswer | null {
  const value = raw.trim()
  if (!value) return null
  if (type === 'mcqm') return { kind: 'options', value: value.split(',').map((x) => x.trim()).filter(Boolean) }
  if (type === 'mcq') return { kind: 'option', value }
  return { kind: 'numeric', value }
}

export interface ScorableQuestion extends QuestionPayload {
  subject?: string
  chapterId?: string
  topicId?: string
  paperKey?: string
}

function answerWords(picked: PickedAnswer | null): string {
  if (!picked) return ''
  return Array.isArray(picked.value) ? picked.value.join(', ') : picked.value || ''
}

function correctWords(result: ReturnType<typeof scoreAttempt>): string {
  const correct = result.correct
  if (!correct) return 'Not available'
  const value = 'value' in correct ? correct.value : undefined
  const values = 'values' in correct ? correct.values : undefined
  const shown = value ?? values ?? ('text' in correct ? (correct as { text?: unknown }).text : undefined)
  if (Array.isArray(shown)) return shown.join(', ')
  return shown == null ? 'See worked solution' : String(shown)
}

/**
 * Score a finished sitting with the bank's own marking schemes. Every
 * question is scored from its full payload; a question never answered
 * scores as skipped. Pure in (questions, sitting, now) so the gate
 * exercises exactly the code the screen runs.
 */
export function scoreSitting(
  questions: ScorableQuestion[],
  sitting: ChapterSitting,
  nowMs: number,
): ChapterResult {
  const verdicts: Record<string, ChapterQuestionVerdict> = {}
  let correct = 0, wrong = 0, partial = 0, skipped = 0, unscored = 0
  let score = 0, maxScore = 0
  for (const question of questions) {
    const state = stateFor(sitting, question.qid)
    const picked = pickedFor(question.type, state.answer)
    const result = scoreAttempt(question, picked, CHAPTER_MARKING)
    if (result.status === 'correct') correct += 1
    else if (result.status === 'wrong') wrong += 1
    else if (result.status === 'partial') partial += 1
    else if (result.status === 'unscored') unscored += 1
    else skipped += 1
    score += result.score ?? 0
    maxScore += result.maxScore ?? 0
    verdicts[question.qid] = {
      status: result.status,
      score: result.score,
      maxScore: result.maxScore,
      yourAnswer: answerWords(picked),
      correctAnswer: correctWords(result),
    }
  }
  return {
    correct, wrong, partial, skipped, unscored, score, maxScore,
    elapsedMs: Math.min(sitting.durationMs, Math.max(0, nowMs - sitting.startedAt)),
    verdicts,
  }
}

// ---------------------------------------------------------------- storage

/** The account whose sittings this module reads and writes right now. */
let accountScope: string = CHAPTER_CHALLENGE_SIGNED_OUT_SCOPE
/** Per-scope fallback used when localStorage is unavailable. */
const memory = new Map<string, ChapterSitting[]>()

function scopeKey(scope: string = accountScope): string {
  return `${CHAPTER_CHALLENGE_KEY_PREFIX}${scope}`
}

/** The storage key currently in use — exported so tests can assert scoping. */
export function chapterChallengeStorageKey(): string {
  return scopeKey()
}

/**
 * Point the store at an account (or at the signed-out scratch scope when
 * the id is null). Called from the shell whenever the session changes,
 * exactly like configureDailyChallengeAccount.
 */
export function configureChapterChallengeAccount(accountId: string | null): void {
  accountScope = accountId && accountId.trim()
    ? accountId.trim()
    : CHAPTER_CHALLENGE_SIGNED_OUT_SCOPE
}

/** The scope in force, for tests and diagnostics. */
export function chapterChallengeAccountScope(): string {
  return accountScope
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function validState(x: unknown): x is ChapterAnswerState {
  if (!x || typeof x !== 'object') return false
  const s = x as Record<string, unknown>
  return typeof s.answer === 'string' && typeof s.marked === 'boolean'
    && typeof s.visited === 'boolean' && typeof s.timeMs === 'number'
}

function validSitting(x: unknown): x is ChapterSitting {
  if (!x || typeof x !== 'object') return false
  const s = x as Record<string, unknown>
  return typeof s.id === 'string' && typeof s.chapterId === 'string'
    && typeof s.chapterName === 'string' && typeof s.subject === 'string'
    && Array.isArray(s.qids) && s.qids.every((q) => typeof q === 'string')
    && typeof s.startedAt === 'number' && typeof s.durationMs === 'number'
    && typeof s.index === 'number'
    && !!s.states && typeof s.states === 'object'
    && Object.values(s.states as Record<string, unknown>).every(validState)
    && (s.status === 'active' || s.status === 'submitted')
}

function parseEnvelope(raw: string | null): Envelope | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Envelope
    return value?.version === 1 && Array.isArray(value.sittings) && value.sittings.every(validSitting)
      ? value
      : null
  } catch {
    return null
  }
}

function read(): Envelope {
  const fallback: Envelope = { version: 1, sittings: [...(memory.get(accountScope) ?? [])] }
  const store = storage()
  if (!store) return fallback
  try {
    const raw = store.getItem(scopeKey())
    if (!raw) return fallback
    return parseEnvelope(raw) ?? { version: 1, sittings: [] }
  } catch {
    return fallback
  }
}

function write(value: Envelope) {
  memory.set(accountScope, value.sittings.map((s) => ({ ...s })))
  try { storage()?.setItem(scopeKey(), JSON.stringify(value)) } catch { /* memory fallback */ }
}

export function listChapterSittings(): ChapterSitting[] {
  return read().sittings.map((s) => ({ ...s, qids: [...s.qids], states: { ...s.states } }))
}

/** The one unfinished sitting for this account, if any. */
export function activeChapterSitting(): ChapterSitting | null {
  return listChapterSittings().find((s) => s.status === 'active') ?? null
}

/** The most recent submitted sitting for one chapter, if any. */
export function latestChapterResult(chapterId: string): ChapterSitting | null {
  const done = listChapterSittings()
    .filter((s) => s.status === 'submitted' && s.chapterId === chapterId)
    .sort((a, b) => (b.submittedAt ?? 0) - (a.submittedAt ?? 0))
  return done[0] ?? null
}

export function startChapterSitting(input: {
  chapterId: string
  chapterName: string
  subject: string
  qids: string[]
  nowMs: number
}): ChapterSitting {
  const states: Record<string, ChapterAnswerState> = {}
  input.qids.forEach((qid, i) => {
    states[qid] = { ...emptyAnswerState(), visited: i === 0 }
  })
  const sitting: ChapterSitting = {
    id: `chapter-${input.chapterId}-${input.nowMs}`,
    chapterId: input.chapterId,
    chapterName: input.chapterName,
    subject: input.subject,
    qids: [...input.qids],
    startedAt: input.nowMs,
    durationMs: sittingDurationMs(input.qids.length),
    index: 0,
    states,
    status: 'active',
    submittedAt: null,
    result: null,
  }
  saveChapterSitting(sitting)
  return sitting
}

/** Insert or replace one sitting; submitted history is capped. */
export function saveChapterSitting(sitting: ChapterSitting): ChapterSitting {
  if (!validSitting(sitting)) throw new TypeError('Invalid chapter sitting')
  const env = read()
  const i = env.sittings.findIndex((s) => s.id === sitting.id)
  if (i < 0) env.sittings.push(sitting); else env.sittings[i] = sitting
  const submitted = env.sittings
    .filter((s) => s.status === 'submitted')
    .sort((a, b) => (b.submittedAt ?? 0) - (a.submittedAt ?? 0))
  const keep = new Set(submitted.slice(0, MAX_KEPT_RESULTS).map((s) => s.id))
  env.sittings = env.sittings.filter((s) => s.status === 'active' || keep.has(s.id))
  write(env)
  return sitting
}

/** Remove one sitting outright (discard an unfinished sitting). */
export function removeChapterSitting(id: string) {
  const env = read()
  env.sittings = env.sittings.filter((s) => s.id !== id)
  write(env)
}

/** Clears the CURRENT account's sittings only; other accounts untouched. */
export function clearChapterSittings() {
  memory.delete(accountScope)
  try { storage()?.removeItem(scopeKey()) } catch { /* nothing to clear */ }
}
