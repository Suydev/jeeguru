import type { PickedAnswer, ScorerResult } from './pyqScorer'

export const PYQ_DRILL_STATE_STORAGE_KEY = 'jeeguru:pyq-drill:state:v1'
export const PYQ_DRILL_STATE_VERSION = 1 as const
export const PYQ_DRILL_STATE_SIGNED_OUT_SCOPE = 'signed-out'
/** Unfinished sittings are kept per account; the store is pruned to the
 * most recent few so a keen student's saved drills can never crowd out
 * the browser's storage quota. */
export const MAX_KEPT_DRILL_SESSIONS = 10

export type TimerStatus = 'running' | 'paused' | 'stopped'
export type DrillSessionStatus = 'active' | 'completed' | 'abandoned'

export interface QuestionTimer {
  qid: string
  elapsedMs: number
  status: TimerStatus
  startedAt: number | null
  updatedAt: number
}

/** The resumable heart of a drill sitting (Suyash's order, 2026-12-09:
 * every sitting saves as the student goes and resumes where it stopped).
 * `checked` mirrors the drill screen's settled verdicts, `pending` the
 * picked-but-unchecked answers, `accumulatedMs` the settled per-question
 * times, `attemptSessionId` the id the attempt records of this sitting
 * are filed under, so a resumed sitting keeps one identity. */
export interface DrillProgress {
  checked: Record<string, { picked: PickedAnswer; result: ScorerResult; timeSpentMs: number }>
  pending: Record<string, PickedAnswer>
  accumulatedMs: Record<string, number>
  skipped: string[]
  attemptSessionId: string
}

export interface DrillSessionState {
  sessionId: string
  mode: string
  filters: Record<string, unknown>
  seed: number
  questionIds: string[]
  currentIndex: number
  status: DrillSessionStatus
  retryQueue: string[]
  timers: Record<string, QuestionTimer>
  startedAt: string
  lastSeenAt: string
  progress?: DrillProgress
}

/** The account whose drill sittings this module reads and writes right
 * now. Sittings are the student's own property: one account must never
 * see (or resume) another account's half-finished drill. */
let accountScope: string = PYQ_DRILL_STATE_SIGNED_OUT_SCOPE

export function configureDrillStateAccount(accountId: string | null): void {
  accountScope = accountId && accountId.trim() ? accountId.trim() : PYQ_DRILL_STATE_SIGNED_OUT_SCOPE
}

export function drillStateAccountScope(): string {
  return accountScope
}

/** The storage key currently in use — exported so tests can assert scoping. */
export function drillStateStorageKey(): string {
  return `${PYQ_DRILL_STATE_STORAGE_KEY}:${accountScope}`
}

/** Stable sitting identity for a chapter drill: reopening the chapter
 * finds the same sitting instead of minting a new one every visit.
 * The subject is part of the id: two subjects share a chapter id
 * (Thermodynamics is Chemistry and Physics; Vector Algebra is
 * Mathematics and Physics), and an id alone would hand each subject
 * the other's sitting — a bogus resume offer, a jump to a question
 * never reached, and the completion check then wiping the other
 * subject's saved progress. */
export function chapterSittingId(chapterId: string, subject: string): string {
  const subjectKey = subject
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
  return `chapter:${subjectKey}:${chapterId}`
}

/** Stable sitting identity for an explicit question queue (a paper, a
 * unique set, a notebook set, answer-card questions): the same queue
 * under the same title is the same sitting. */
export function queueSittingId(qids: string[], title: string): string {
  let h = 0x811c9dc5
  const text = `${title}|${qids.join(',')}`
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i) & 0xff
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `queue:${(h >>> 0).toString(16)}`
}

export interface DrillStateEnvelope {
  version: typeof PYQ_DRILL_STATE_VERSION
  sessions: Record<string, DrillSessionState>
}

export interface StartSessionInput {
  sessionId: string
  mode: string
  filters: Record<string, unknown>
  seed: number
  questionIds: string[]
  nowIso: string
}

/** In-memory fallback, keyed by account scope like the stored one, so
 * scopes can never bleed into each other when storage is unavailable. */
const memoryEnvelopes = new Map<string, DrillStateEnvelope>()

function emptyEnvelope(): DrillStateEnvelope {
  return { version: PYQ_DRILL_STATE_VERSION, sessions: {} }
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isTimer(value: unknown): value is QuestionTimer {
  if (!isObject(value)) return false
  if (typeof value.qid !== 'string') return false
  if (!['running', 'paused', 'stopped'].includes(String(value.status))) return false
  if (typeof value.elapsedMs !== 'number' || !Number.isFinite(value.elapsedMs) || value.elapsedMs < 0) return false
  if (value.startedAt !== null && (typeof value.startedAt !== 'number' || !Number.isFinite(value.startedAt))) return false
  return typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
}

function isProgress(value: unknown): value is DrillProgress {
  if (!isObject(value)) return false
  if (!isObject(value.checked) || !isObject(value.pending) || !isObject(value.accumulatedMs)) return false
  if (!isStringArray(value.skipped)) return false
  if (typeof value.attemptSessionId !== 'string' || !value.attemptSessionId) return false
  for (const entry of Object.values(value.checked)) {
    if (!isObject(entry)) return false
    if (!isObject(entry.picked) || !isObject(entry.result)) return false
    if (typeof entry.timeSpentMs !== 'number' || !Number.isFinite(entry.timeSpentMs) || entry.timeSpentMs < 0) return false
  }
  if (!Object.values(value.pending).every(isObject)) return false
  return Object.values(value.accumulatedMs).every(
    (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0,
  )
}

function isSession(value: unknown): value is DrillSessionState {
  if (!isObject(value)) return false
  if (typeof value.sessionId !== 'string' || typeof value.mode !== 'string') return false
  if (!isObject(value.filters)) return false
  if (typeof value.seed !== 'number' || !Number.isFinite(value.seed)) return false
  if (!isStringArray(value.questionIds) || !isStringArray(value.retryQueue)) return false
  if (typeof value.currentIndex !== 'number' || !Number.isInteger(value.currentIndex) || value.currentIndex < 0) return false
  if (!['active', 'completed', 'abandoned'].includes(String(value.status))) return false
  if (typeof value.startedAt !== 'string' || typeof value.lastSeenAt !== 'string') return false
  if (!isObject(value.timers)) return false
  if (!Object.values(value.timers).every(isTimer)) return false
  if (value.progress !== undefined && !isProgress(value.progress)) return false
  return true
}

function parseEnvelope(raw: string | null): DrillStateEnvelope | null {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!isObject(parsed) || parsed.version !== PYQ_DRILL_STATE_VERSION || !isObject(parsed.sessions)) return null
    const sessions: Record<string, DrillSessionState> = {}
    for (const [id, session] of Object.entries(parsed.sessions)) {
      if (!isSession(session) || session.sessionId !== id) return null
      sessions[id] = session
    }
    return { version: PYQ_DRILL_STATE_VERSION, sessions }
  } catch {
    return null
  }
}

function readEnvelope(): DrillStateEnvelope {
  const target = storage()
  if (!target) return copy(memoryEnvelopes.get(accountScope) ?? emptyEnvelope())
  try {
    return parseEnvelope(target.getItem(drillStateStorageKey())) ?? emptyEnvelope()
  } catch {
    return copy(memoryEnvelopes.get(accountScope) ?? emptyEnvelope())
  }
}

function writeEnvelope(envelope: DrillStateEnvelope): void {
  memoryEnvelopes.set(accountScope, copy(envelope))
  const target = storage()
  if (!target) return
  try {
    target.setItem(drillStateStorageKey(), JSON.stringify(envelope))
  } catch {
    // Quota/security failures keep the in-memory envelope valid.
  }
}

function requireSession(envelope: DrillStateEnvelope, sessionId: string): DrillSessionState {
  const session = envelope.sessions[sessionId]
  if (!session) throw new Error(`Unknown PYQ drill session: ${sessionId}`)
  return session
}

function uniquePush(list: string[], qid: string): string[] {
  return list.includes(qid) ? list : [...list, qid]
}

function settleTimer(timer: QuestionTimer, nowMs: number): QuestionTimer {
  if (timer.status !== 'running' || timer.startedAt === null) return { ...timer, updatedAt: nowMs }
  const delta = Math.max(0, nowMs - timer.startedAt)
  return { ...timer, elapsedMs: timer.elapsedMs + delta, startedAt: nowMs, updatedAt: nowMs }
}

export function startSession(input: StartSessionInput): DrillSessionState {
  if (!input.sessionId.trim()) throw new TypeError('sessionId is required')
  if (!input.mode.trim()) throw new TypeError('mode is required')
  if (!Number.isFinite(input.seed)) throw new TypeError('seed must be finite')
  if (!isStringArray(input.questionIds)) throw new TypeError('questionIds must be strings')
  const envelope = readEnvelope()
  const session: DrillSessionState = {
    sessionId: input.sessionId,
    mode: input.mode,
    filters: copy(input.filters),
    seed: input.seed,
    questionIds: [...input.questionIds],
    currentIndex: 0,
    status: 'active',
    retryQueue: [],
    timers: {},
    startedAt: input.nowIso,
    lastSeenAt: input.nowIso,
  }
  envelope.sessions[input.sessionId] = session
  // Prune to the most recently touched sittings (the new one always
  // stays): saved drills must never grow storage without bound.
  const ids = Object.keys(envelope.sessions)
  if (ids.length > MAX_KEPT_DRILL_SESSIONS) {
    const keep = new Set(
      ids
        .sort((a, b) => envelope.sessions[b].lastSeenAt.localeCompare(envelope.sessions[a].lastSeenAt))
        .slice(0, MAX_KEPT_DRILL_SESSIONS),
    )
    keep.add(input.sessionId)
    for (const id of ids) if (!keep.has(id)) delete envelope.sessions[id]
  }
  writeEnvelope(envelope)
  return copy(session)
}

/** Save (or replace) the resumable progress of an active sitting. */
export function saveProgress(sessionId: string, progress: DrillProgress, nowIso: string): DrillSessionState {
  if (!isProgress(progress)) throw new TypeError('Invalid drill progress')
  const envelope = readEnvelope()
  const session = requireSession(envelope, sessionId)
  session.progress = copy(progress)
  session.lastSeenAt = nowIso
  writeEnvelope(envelope)
  return copy(session)
}

export function getSession(sessionId: string): DrillSessionState | null {
  return copy(readEnvelope().sessions[sessionId] ?? null)
}

export function listSessions(): DrillSessionState[] {
  return copy(Object.values(readEnvelope().sessions))
}

export function setCurrentQuestion(sessionId: string, qid: string, nowIso: string): DrillSessionState {
  const envelope = readEnvelope()
  const session = requireSession(envelope, sessionId)
  const index = session.questionIds.indexOf(qid)
  if (index < 0) throw new Error(`Question ${qid} is not in session ${sessionId}`)
  session.currentIndex = index
  session.lastSeenAt = nowIso
  writeEnvelope(envelope)
  return copy(session)
}

export function startTimer(sessionId: string, qid: string, nowMs: number, nowIso: string): QuestionTimer {
  const envelope = readEnvelope()
  const session = requireSession(envelope, sessionId)
  const existing = session.timers[qid]
  const timer = existing
    ? { ...settleTimer(existing, nowMs), status: 'running' as const, startedAt: nowMs, updatedAt: nowMs }
    : { qid, elapsedMs: 0, status: 'running' as const, startedAt: nowMs, updatedAt: nowMs }
  session.timers[qid] = timer
  session.lastSeenAt = nowIso
  writeEnvelope(envelope)
  return copy(timer)
}

export function pauseTimer(sessionId: string, qid: string, nowMs: number, nowIso: string): QuestionTimer {
  const envelope = readEnvelope()
  const session = requireSession(envelope, sessionId)
  const existing = session.timers[qid] ?? { qid, elapsedMs: 0, status: 'paused' as const, startedAt: null, updatedAt: nowMs }
  const settled = settleTimer(existing, nowMs)
  const timer = { ...settled, status: 'paused' as const, startedAt: null, updatedAt: nowMs }
  session.timers[qid] = timer
  session.lastSeenAt = nowIso
  writeEnvelope(envelope)
  return copy(timer)
}

export function stopTimer(sessionId: string, qid: string, nowMs: number, nowIso: string): QuestionTimer {
  const envelope = readEnvelope()
  const session = requireSession(envelope, sessionId)
  const existing = session.timers[qid] ?? { qid, elapsedMs: 0, status: 'stopped' as const, startedAt: null, updatedAt: nowMs }
  const settled = settleTimer(existing, nowMs)
  const timer = { ...settled, status: 'stopped' as const, startedAt: null, updatedAt: nowMs }
  session.timers[qid] = timer
  session.lastSeenAt = nowIso
  writeEnvelope(envelope)
  return copy(timer)
}

export function elapsedFor(sessionId: string, qid: string, nowMs: number): number {
  const timer = readEnvelope().sessions[sessionId]?.timers[qid]
  if (!timer) return 0
  if (timer.status !== 'running' || timer.startedAt === null) return timer.elapsedMs
  return timer.elapsedMs + Math.max(0, nowMs - timer.startedAt)
}

export function addRetry(sessionId: string, qid: string, nowIso: string): DrillSessionState {
  const envelope = readEnvelope()
  const session = requireSession(envelope, sessionId)
  session.retryQueue = uniquePush(session.retryQueue, qid)
  session.lastSeenAt = nowIso
  writeEnvelope(envelope)
  return copy(session)
}

export function removeRetry(sessionId: string, qid: string, nowIso: string): DrillSessionState {
  const envelope = readEnvelope()
  const session = requireSession(envelope, sessionId)
  session.retryQueue = session.retryQueue.filter((item) => item !== qid)
  session.lastSeenAt = nowIso
  writeEnvelope(envelope)
  return copy(session)
}

export function nextRetry(sessionId: string): string | null {
  return readEnvelope().sessions[sessionId]?.retryQueue[0] ?? null
}

export function finishSession(sessionId: string, status: DrillSessionStatus, nowIso: string): DrillSessionState {
  if (status === 'active') throw new TypeError('finishSession requires completed or abandoned')
  const envelope = readEnvelope()
  const session = requireSession(envelope, sessionId)
  session.status = status
  // A finished sitting has nothing left to resume: drop the progress so
  // reopening the same queue starts fresh and storage stays lean.
  delete session.progress
  session.lastSeenAt = nowIso
  writeEnvelope(envelope)
  return copy(session)
}

export function clearDrillState(): void {
  memoryEnvelopes.delete(accountScope)
  const target = storage()
  if (!target) return
  try {
    target.removeItem(drillStateStorageKey())
  } catch {
    // Inaccessible storage is already isolated from this runtime.
  }
}
