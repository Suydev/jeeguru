export const PYQ_DRILL_STATE_STORAGE_KEY = 'jeerag:pyq-drill:state:v1'
export const PYQ_DRILL_STATE_VERSION = 1 as const

export type TimerStatus = 'running' | 'paused' | 'stopped'
export type DrillSessionStatus = 'active' | 'completed' | 'abandoned'

export interface QuestionTimer {
  qid: string
  elapsedMs: number
  status: TimerStatus
  startedAt: number | null
  updatedAt: number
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

let memoryEnvelope: DrillStateEnvelope = { version: PYQ_DRILL_STATE_VERSION, sessions: {} }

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
  return Object.values(value.timers).every(isTimer)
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
  if (!target) return copy(memoryEnvelope)
  try {
    return parseEnvelope(target.getItem(PYQ_DRILL_STATE_STORAGE_KEY)) ?? emptyEnvelope()
  } catch {
    return copy(memoryEnvelope)
  }
}

function writeEnvelope(envelope: DrillStateEnvelope): void {
  memoryEnvelope = copy(envelope)
  const target = storage()
  if (!target) return
  try {
    target.setItem(PYQ_DRILL_STATE_STORAGE_KEY, JSON.stringify(envelope))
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
  session.lastSeenAt = nowIso
  writeEnvelope(envelope)
  return copy(session)
}

export function clearDrillState(): void {
  memoryEnvelope = emptyEnvelope()
  const target = storage()
  if (!target) return
  try {
    target.removeItem(PYQ_DRILL_STATE_STORAGE_KEY)
  } catch {
    // Inaccessible storage is already isolated from this runtime.
  }
}
