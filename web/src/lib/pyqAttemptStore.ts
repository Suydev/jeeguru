import type { AnswerSpec, PickedAnswer } from './pyqScorer.ts'

export const PYQ_ATTEMPT_STORAGE_KEY = 'jeeguru:pyq-drill:v1'
export const PYQ_ATTEMPT_STORE_VERSION = 1 as const

export type AttemptCorrectAnswer =
  | { kind: 'options'; value: string[] }
  | AnswerSpec
  | null

/** Exact attempt-record shape frozen in contracts/CONTRACTS.md §3. */
export interface AttemptRecord {
  attemptId: string
  sessionId: string
  qid: string
  mode: string
  filtersSnapshot: Record<string, unknown>
  picked: PickedAnswer
  correctAnswer: AttemptCorrectAnswer
  isCorrect: boolean
  isPartial: boolean
  score: number | null
  maxScore: number | null
  timeSpentMs: number
  checkedAt: string
  questionType: string
  exam: string
  year: number
  paperKey: string
  subject: string
  chapterId: string
  topicId: string
  gapFlags: string[]
  image_missing: boolean
}

export interface AttemptStoreEnvelope {
  version: typeof PYQ_ATTEMPT_STORE_VERSION
  attempts: AttemptRecord[]
}

let memoryEnvelope: AttemptStoreEnvelope = {
  version: PYQ_ATTEMPT_STORE_VERSION,
  attempts: [],
}

function emptyEnvelope(): AttemptStoreEnvelope {
  return { version: PYQ_ATTEMPT_STORE_VERSION, attempts: [] }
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

function isPicked(value: unknown): value is PickedAnswer {
  if (!isObject(value)) return false
  if ((value.kind === 'option' || value.kind === 'numeric') && typeof value.value === 'string') {
    return true
  }
  return value.kind === 'options'
    && Array.isArray(value.value)
    && value.value.every((item) => typeof item === 'string')
}

function isFiniteOrNull(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value))
}

function isAttemptRecord(value: unknown): value is AttemptRecord {
  if (!isObject(value)) return false
  const stringFields = [
    'attemptId', 'sessionId', 'qid', 'mode', 'checkedAt', 'questionType',
    'exam', 'paperKey', 'subject', 'chapterId', 'topicId',
  ]
  if (!stringFields.every((field) => typeof value[field] === 'string')) return false
  if (!isObject(value.filtersSnapshot) || !isPicked(value.picked)) return false
  if (value.correctAnswer !== null && !isObject(value.correctAnswer)) return false
  if (typeof value.isCorrect !== 'boolean' || typeof value.isPartial !== 'boolean') return false
  if (!isFiniteOrNull(value.score) || !isFiniteOrNull(value.maxScore)) return false
  if (typeof value.timeSpentMs !== 'number' || !Number.isFinite(value.timeSpentMs) || value.timeSpentMs < 0) return false
  if (typeof value.year !== 'number' || !Number.isFinite(value.year)) return false
  if (!Array.isArray(value.gapFlags) || !value.gapFlags.every((flag) => typeof flag === 'string')) return false
  return typeof value.image_missing === 'boolean'
}

function parseEnvelope(raw: string | null): AttemptStoreEnvelope | null {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!isObject(parsed) || parsed.version !== PYQ_ATTEMPT_STORE_VERSION) return null
    if (!Array.isArray(parsed.attempts) || !parsed.attempts.every(isAttemptRecord)) return null
    return parsed as unknown as AttemptStoreEnvelope
  } catch {
    return null
  }
}

function readEnvelope(): AttemptStoreEnvelope {
  const target = storage()
  if (!target) return copy(memoryEnvelope)
  try {
    return parseEnvelope(target.getItem(PYQ_ATTEMPT_STORAGE_KEY)) ?? emptyEnvelope()
  } catch {
    return copy(memoryEnvelope)
  }
}

function writeEnvelope(envelope: AttemptStoreEnvelope): void {
  memoryEnvelope = copy(envelope)
  const target = storage()
  if (!target) return
  try {
    target.setItem(PYQ_ATTEMPT_STORAGE_KEY, JSON.stringify(envelope))
  } catch {
    // Security/quota failures retain the same valid envelope in memory.
  }
}

/** Append one immutable check event. The caller supplies IDs and checkedAt. */
export function recordAttempt(attempt: AttemptRecord): AttemptRecord {
  if (!isAttemptRecord(attempt)) throw new TypeError('Invalid PYQ attempt record')
  const saved = copy(attempt)
  const envelope = readEnvelope()
  envelope.attempts.push(saved)
  writeEnvelope(envelope)
  return copy(saved)
}

/** Return defensive copies, optionally restricted to one drill session. */
export function listAttempts(sessionId?: string): AttemptRecord[] {
  const all = readEnvelope().attempts
  const selected = sessionId === undefined
    ? all
    : all.filter((attempt) => attempt.sessionId === sessionId)
  return copy(selected)
}

/** Remove only the local PYQ Drill v1 envelope. */
export function clearAttempts(): void {
  memoryEnvelope = emptyEnvelope()
  const target = storage()
  if (!target) return
  try {
    target.removeItem(PYQ_ATTEMPT_STORAGE_KEY)
  } catch {
    // Inaccessible storage is already isolated from this runtime.
  }
}
