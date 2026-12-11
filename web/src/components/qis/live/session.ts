// QIS Live Teacher — Slice 6: session limits, counting, resume, reconnect,
// replay cache, weak-phone fallback.
//
// Spec: ~/workspace/jeeguru-qis-live-teacher/SPEC.md (§5.3 caps + counting,
// §2.7 resume/reconnect, §7 replay cache, §8 data-saver / weak phone) and
// design-opus-engine.md §5, §7, §8.
//
// Zero dependencies, no DOM, no framework. Everything time- or storage-shaped
// is injected, so this file runs unchanged in the browser (localStorage),
// in tests (MemoryStorage + fake clock), and later behind IndexedDB (any
// object with getItem/setItem/removeItem works; an async adapter can wrap
// serialize()/restore() directly).
//
// Counting note: this module only decides WHEN the "1 lesson" charge fires
// (exactly once per session, never on resume/reconnect/doubt). The hook the
// caller passes does the real work (server-side increment on the shared
// lane — the client flag alone must never be trusted as the counter).

export type Lane = 'shared' | 'byo'

export type SessionState =
  | 'reading'
  | 'teaching'
  | 'gate-wait'
  | 'detour'
  | 'listening'
  | 'paused'
  | 'reconnecting'
  | 'done'
  | 'error'

/** localStorage-shaped storage. `window.localStorage` satisfies this. */
export interface KeyValueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** In-memory storage with the localStorage shape (tests, blocked storage). */
export class MemoryStorage implements KeyValueStorage {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value))
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
}

// ---------------------------------------------------------------- limits ---

/** Proposed caps (SPEC: "lesson caps proposed 40 rounds / 25 min / 6 doubts"). */
export const SESSION_LIMITS = {
  maxRounds: 40,
  maxTeachingMs: 25 * 60 * 1000,
  maxDoubts: 6,
} as const

export interface SessionLimits {
  maxRounds: number
  maxTeachingMs: number
  maxDoubts: number
}

/** BYO lane: no counting, caps ×3 (runaway-loop protection only, §5.3). */
export function limitsForLane(lane: Lane): SessionLimits {
  const m = lane === 'byo' ? 3 : 1
  return {
    maxRounds: SESSION_LIMITS.maxRounds * m,
    maxTeachingMs: SESSION_LIMITS.maxTeachingMs * m,
    maxDoubts: SESSION_LIMITS.maxDoubts * m,
  }
}

export type LimitReason = 'rounds' | 'time' | 'doubts'

/** Student-facing words when a cap is hit. Plain words only, no mechanism. */
export const LIMIT_PLAIN_WORDS: Record<LimitReason, string> = {
  rounds:
    'This lesson has gone long, so let us wrap up this question now. ' +
    'You can start a fresh lesson on the next one.',
  time:
    'We have spent a good while on this question, so let us finish it now. ' +
    'You can start a fresh lesson on the next one.',
  doubts:
    'That is a lot of doubts for one question — good questions, all of them. ' +
    'Let us finish this one first, then take the next doubt in a fresh lesson.',
}

export interface LimitStatus {
  roundsUsed: number
  roundsLeft: number
  doubtsUsed: number
  doubtsLeft: number
  teachingMs: number
  timeLeftMs: number
  /** First exhausted cap, or null. Doubts never block normal teaching. */
  exhausted: LimitReason | null
  /** True when the model should be told to wrap up with `finish` next round. */
  wrapUp: boolean
}

export interface RoundDecision {
  ok: boolean
  /** Round number just started (1-based), or rounds used so far if refused. */
  round: number
  reason: LimitReason | null
  plainWords: string | null
  status: LimitStatus
}

// ----------------------------------------------------------------- board ---

/**
 * One entry in the append-only board log. Deliberately open-shaped: slices
 * 2–5 own the beat schemas; slice 6 only needs `seq` (dedupe/order) and
 * `lineId` (exact-line resume). Unknown fields survive serialize/restore.
 */
export interface BoardEntry {
  seq: number
  lineId?: string
  kind: string
  [key: string]: unknown
}

/** Where the student actually is: the exact line last played. */
export interface Cursor {
  seq: number
  lineId: string | null
  /** How far into that beat's voice/ink playback had got, in ms. */
  beatOffsetMs: number
}

// -------------------------------------------------------------- counting ---

export interface CountInfo {
  sessionId: string
  questionId: string
  lang: string
  lane: Lane
  startedAt: number
  /** Always 1: one live lesson = 1 of the 10 daily walks. */
  walks: 1
}

export type CountLessonHook = (info: CountInfo) => void

export interface SessionOptions {
  sessionId: string
  questionId: string
  lang?: string
  lane?: Lane
  storage?: KeyValueStorage
  onCountLesson?: CountLessonHook
  /** Injectable clock (ms). Defaults to Date.now. */
  now?: () => number
}

const SESSION_VERSION = 1

export function sessionStorageKey(sessionId: string): string {
  return `qis-live-session:${sessionId}`
}

function latestKeyForQuestion(questionId: string): string {
  return `qis-live-session:latest:${questionId}`
}

export class SessionRestoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionRestoreError'
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function reqString(rec: Record<string, unknown>, key: string): string {
  const v = rec[key]
  if (typeof v !== 'string' || v.length === 0) {
    throw new SessionRestoreError(`saved session is missing "${key}"`)
  }
  return v
}

function reqNonNegNumber(rec: Record<string, unknown>, key: string): number {
  const v = rec[key]
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
    throw new SessionRestoreError(`saved session has a bad "${key}"`)
  }
  return v
}

const SESSION_STATES: SessionState[] = [
  'reading', 'teaching', 'gate-wait', 'detour', 'listening',
  'paused', 'reconnecting', 'done', 'error',
]

// --------------------------------------------------------------- session ---

export class LiveSession {
  readonly sessionId: string
  readonly questionId: string
  readonly lang: string
  readonly lane: Lane
  readonly limits: SessionLimits
  readonly createdAt: number

  private storage: KeyValueStorage | undefined
  private onCountLesson: CountLessonHook | undefined
  private clock: () => number

  private _state: SessionState = 'reading'
  private resumeState: SessionState = 'teaching'
  private counted = false
  private roundsUsed = 0
  private doubtsUsed = 0
  /** Teaching time banked from finished intervals; see teachingMs(). */
  private teachingMsBanked = 0
  private teachingSince: number | null = null
  private boardLog: BoardEntry[] = []
  private seenSeqs = new Set<number>()
  private maxSeq = -1
  private _cursor: Cursor = { seq: -1, lineId: null, beatOffsetMs: 0 }
  private optionMarks: Record<string, string> = {}
  private _planDigest: string | null = null
  private reconnectAttempts = 0
  private stateBeforeDrop: SessionState = 'teaching'
  private _updatedAt: number

  constructor(opts: SessionOptions) {
    if (!opts.sessionId) throw new Error('LiveSession needs a sessionId')
    if (!opts.questionId) throw new Error('LiveSession needs a questionId')
    this.sessionId = opts.sessionId
    this.questionId = opts.questionId
    this.lang = opts.lang ?? 'en'
    this.lane = opts.lane ?? 'shared'
    this.limits = limitsForLane(this.lane)
    this.storage = opts.storage
    this.onCountLesson = opts.onCountLesson
    this.clock = opts.now ?? Date.now
    this.createdAt = this.clock()
    this._updatedAt = this.createdAt
  }

  get state(): SessionState {
    return this._state
  }

  get cursor(): Cursor {
    return { ...this._cursor }
  }

  get board(): BoardEntry[] {
    return this.boardLog.slice()
  }

  get planDigest(): string | null {
    return this._planDigest
  }

  get updatedAt(): number {
    return this._updatedAt
  }

  get isCounted(): boolean {
    return this.counted
  }

  private touch(now?: number): void {
    this._updatedAt = now ?? this.clock()
  }

  // ---------------------------------------------------------- counting ---

  /**
   * Fire the "1 lesson" charge exactly once for this session.
   * Returns true only on the call that actually fired the hook.
   * Resume, reconnect and doubts never re-fire it: the flag is persisted,
   * so a restored session knows it was already counted. BYO never counts.
   * If the hook throws, the session stays uncounted so the caller can retry.
   */
  ensureCounted(): boolean {
    if (this.counted || this.lane === 'byo') return false
    this.onCountLesson?.({
      sessionId: this.sessionId,
      questionId: this.questionId,
      lang: this.lang,
      lane: this.lane,
      startedAt: this.createdAt,
      walks: 1,
    })
    this.counted = true
    this.touch()
    return true
  }

  // ------------------------------------------------------------- clock ---

  /** Start counting teaching time (call when teaching actually plays). */
  startTeachingClock(now?: number): void {
    if (this.teachingSince === null) {
      this.teachingSince = now ?? this.clock()
    }
  }

  /** Bank the running interval (pause, gate-wait, leave, finish). */
  pauseTeachingClock(now?: number): void {
    if (this.teachingSince !== null) {
      const t = now ?? this.clock()
      this.teachingMsBanked += Math.max(0, t - this.teachingSince)
      this.teachingSince = null
      this.touch(t)
    }
  }

  teachingMs(now?: number): number {
    const running =
      this.teachingSince === null
        ? 0
        : Math.max(0, (now ?? this.clock()) - this.teachingSince)
    return this.teachingMsBanked + running
  }

  // ------------------------------------------------------------ limits ---

  limitStatus(now?: number): LimitStatus {
    const teachingMs = this.teachingMs(now)
    const roundsLeft = Math.max(0, this.limits.maxRounds - this.roundsUsed)
    const doubtsLeft = Math.max(0, this.limits.maxDoubts - this.doubtsUsed)
    const timeLeftMs = Math.max(0, this.limits.maxTeachingMs - teachingMs)
    let exhausted: LimitReason | null = null
    if (roundsLeft === 0) exhausted = 'rounds'
    else if (timeLeftMs === 0) exhausted = 'time'
    else if (doubtsLeft === 0) exhausted = 'doubts'
    return {
      roundsUsed: this.roundsUsed,
      roundsLeft,
      doubtsUsed: this.doubtsUsed,
      doubtsLeft,
      teachingMs,
      timeLeftMs,
      exhausted,
      // Wrap up when teaching itself is capped; a spent doubt budget alone
      // does not end the lesson.
      wrapUp: roundsLeft === 0 || timeLeftMs === 0,
    }
  }

  /**
   * Ask permission for the next teaching round. On refusal the caller tells
   * the model to wrap up with `finish` and shows `plainWords` — the board
   * never blanks and the current line still completes.
   */
  beginRound(now?: number): RoundDecision {
    const status = this.limitStatus(now)
    if (status.roundsLeft === 0 || status.timeLeftMs === 0) {
      const reason: LimitReason = status.roundsLeft === 0 ? 'rounds' : 'time'
      return {
        ok: false,
        round: this.roundsUsed,
        reason,
        plainWords: LIMIT_PLAIN_WORDS[reason],
        status,
      }
    }
    this.roundsUsed += 1
    this.touch(now)
    return {
      ok: true,
      round: this.roundsUsed,
      reason: null,
      plainWords: null,
      status: this.limitStatus(now),
    }
  }

  /**
   * Register one student doubt against the doubt cap only (use when the
   * round was already begun). Refusal does not end the lesson.
   */
  registerDoubt(now?: number): RoundDecision {
    const status = this.limitStatus(now)
    if (status.doubtsLeft === 0) {
      return {
        ok: false,
        round: this.roundsUsed,
        reason: 'doubts',
        plainWords: LIMIT_PLAIN_WORDS.doubts,
        status,
      }
    }
    this.doubtsUsed += 1
    this.touch(now)
    return {
      ok: true,
      round: this.roundsUsed,
      reason: null,
      plainWords: null,
      status: this.limitStatus(now),
    }
  }

  /**
   * Atomic doubt: doubt cap + a teaching round, both or neither, so a
   * refused doubt never burns a round and a capped lesson never burns a doubt.
   */
  beginDoubt(now?: number): RoundDecision {
    const status = this.limitStatus(now)
    if (status.doubtsLeft === 0) {
      return {
        ok: false, round: this.roundsUsed, reason: 'doubts',
        plainWords: LIMIT_PLAIN_WORDS.doubts, status,
      }
    }
    if (status.roundsLeft === 0 || status.timeLeftMs === 0) {
      const reason: LimitReason = status.roundsLeft === 0 ? 'rounds' : 'time'
      return {
        ok: false, round: this.roundsUsed, reason,
        plainWords: LIMIT_PLAIN_WORDS[reason], status,
      }
    }
    this.doubtsUsed += 1
    this.roundsUsed += 1
    this.touch(now)
    return {
      ok: true, round: this.roundsUsed, reason: null, plainWords: null,
      status: this.limitStatus(now),
    }
  }

  // -------------------------------------------------------- board/cursor ---

  /**
   * Append one beat to the board log (write-ahead: persist before playing).
   * Reconnect dedupe (§2.7): a seq already on the board is dropped, first
   * copy wins; an unseen seq older than the newest is stale and dropped.
   */
  appendBeat(entry: BoardEntry): { added: boolean; duplicate: boolean; stale: boolean } {
    if (!Number.isInteger(entry.seq) || entry.seq < 0) {
      throw new Error(`board entry needs a non-negative integer seq, got ${entry.seq}`)
    }
    if (this.seenSeqs.has(entry.seq)) {
      return { added: false, duplicate: true, stale: false }
    }
    if (entry.seq < this.maxSeq) {
      return { added: false, duplicate: false, stale: true }
    }
    this.boardLog.push({ ...entry })
    this.seenSeqs.add(entry.seq)
    this.maxSeq = entry.seq
    this.touch()
    return { added: true, duplicate: false, stale: false }
  }

  /** Record the exact line the student has reached. */
  markPlayed(seq: number, lineId?: string | null, beatOffsetMs = 0): void {
    if (seq < this._cursor.seq) return // cursor never moves backwards
    this._cursor = {
      seq,
      lineId: lineId ?? this._cursor.lineId,
      beatOffsetMs: Math.max(0, beatOffsetMs),
    }
    this.touch()
  }

  markOption(option: string, mark: string): void {
    this.optionMarks[option] = mark
    this.touch()
  }

  getOptionMarks(): Record<string, string> {
    return { ...this.optionMarks }
  }

  setPlanDigest(digest: string | null): void {
    this._planDigest = digest
    this.touch()
  }

  // ------------------------------------------------------------- state ---

  setState(state: SessionState, now?: number): void {
    if (state === 'paused' && this._state !== 'paused') {
      this.resumeState = this._state
      this.pauseTeachingClock(now)
    }
    this._state = state
    this.touch(now)
  }

  pause(now?: number): void {
    this.setState('paused', now)
  }

  /** Resume to the state the session was in before pause/restore. */
  resume(now?: number): SessionState {
    const target =
      this.resumeState === 'paused' || this.resumeState === 'reconnecting'
        ? 'teaching'
        : this.resumeState
    this._state = target
    if (target === 'teaching' || target === 'detour' || target === 'reading') {
      this.startTeachingClock(now)
    }
    this.touch(now)
    return target
  }

  finish(now?: number): void {
    this.pauseTeachingClock(now)
    this._state = 'done'
    this.touch(now)
  }

  // --------------------------------------------------------- reconnect ---

  /**
   * The stream dropped. Returns how long to wait before retrying, or a
   * give-up plan (state → error, board intact, Try again in plain words).
   * Reconnects inside a counted session are free — no re-count, no round
   * or doubt charge for the retry itself.
   */
  noteStreamDrop(opts?: ReconnectOptions): ReconnectPlan {
    if (this._state !== 'reconnecting') this.stateBeforeDrop = this._state
    this.reconnectAttempts += 1
    const plan = planReconnect(this.reconnectAttempts, opts)
    this._state = plan.giveUp ? 'error' : 'reconnecting'
    this.touch()
    return plan
  }

  noteStreamOk(now?: number): void {
    this.reconnectAttempts = 0
    if (this._state === 'reconnecting' || this._state === 'error') {
      this._state =
        this.stateBeforeDrop === 'reconnecting' ? 'teaching' : this.stateBeforeDrop
    }
    this.touch(now)
  }

  get reconnectAttemptCount(): number {
    return this.reconnectAttempts
  }

  // --------------------------------------------------- serialize/restore ---

  /** Plain-object snapshot (JSON-safe). Teaching clock is folded in. */
  toSnapshot(now?: number): Record<string, unknown> {
    return {
      v: SESSION_VERSION,
      sessionId: this.sessionId,
      questionId: this.questionId,
      lang: this.lang,
      lane: this.lane,
      state: this._state,
      resumeState: this.resumeState,
      counted: this.counted,
      roundsUsed: this.roundsUsed,
      doubtsUsed: this.doubtsUsed,
      teachingMs: this.teachingMs(now),
      boardLog: this.boardLog,
      cursor: this._cursor,
      optionMarks: this.optionMarks,
      planDigest: this._planDigest,
      reconnectAttempts: this.reconnectAttempts,
      createdAt: this.createdAt,
      updatedAt: this._updatedAt,
    }
  }

  serialize(now?: number): string {
    return JSON.stringify(this.toSnapshot(now))
  }

  /**
   * Rebuild a session from serialize() output. Restores to `paused` at the
   * exact cursor line (never auto-plays audio on return, §5.2); `done`
   * stays done. Throws SessionRestoreError on anything malformed — a
   * half-restored board is worse than a clean "start again".
   */
  static restore(json: string, opts?: Omit<SessionOptions, 'sessionId' | 'questionId'>): LiveSession {
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      throw new SessionRestoreError('saved session is not readable data')
    }
    if (!isRecord(parsed)) {
      throw new SessionRestoreError('saved session is not an object')
    }
    if (parsed.v !== SESSION_VERSION) {
      throw new SessionRestoreError(`saved session version ${String(parsed.v)} is not supported`)
    }
    const lane: Lane = parsed.lane === 'byo' ? 'byo' : 'shared'
    const session = new LiveSession({
      sessionId: reqString(parsed, 'sessionId'),
      questionId: reqString(parsed, 'questionId'),
      lang: typeof parsed.lang === 'string' ? parsed.lang : 'en',
      lane,
      storage: opts?.storage,
      onCountLesson: opts?.onCountLesson,
      now: opts?.now,
    })

    session.counted = parsed.counted === true
    session.roundsUsed = Math.floor(reqNonNegNumber(parsed, 'roundsUsed'))
    session.doubtsUsed = Math.floor(reqNonNegNumber(parsed, 'doubtsUsed'))
    session.teachingMsBanked = reqNonNegNumber(parsed, 'teachingMs')
    session.teachingSince = null
    session.reconnectAttempts = Math.floor(
      typeof parsed.reconnectAttempts === 'number' ? parsed.reconnectAttempts : 0,
    )
    if (typeof parsed.planDigest === 'string') session._planDigest = parsed.planDigest
    if (isRecord(parsed.optionMarks)) {
      for (const [k, v] of Object.entries(parsed.optionMarks)) {
        if (typeof v === 'string') session.optionMarks[k] = v
      }
    }

    if (!Array.isArray(parsed.boardLog)) {
      throw new SessionRestoreError('saved session has no board log')
    }
    for (const raw of parsed.boardLog) {
      if (!isRecord(raw) || !Number.isInteger(raw.seq) || (raw.seq as number) < 0 ||
          typeof raw.kind !== 'string') {
        throw new SessionRestoreError('saved session board log has a bad entry')
      }
      const entry = raw as BoardEntry
      // Same dedupe as live appends; a corrupt duplicate must not double-ink.
      if (!session.seenSeqs.has(entry.seq)) {
        session.boardLog.push({ ...entry })
        session.seenSeqs.add(entry.seq)
        session.maxSeq = Math.max(session.maxSeq, entry.seq)
      }
    }
    session.boardLog.sort((a, b) => a.seq - b.seq)

    if (isRecord(parsed.cursor) && Number.isInteger(parsed.cursor.seq)) {
      session._cursor = {
        seq: parsed.cursor.seq as number,
        lineId: typeof parsed.cursor.lineId === 'string' ? parsed.cursor.lineId : null,
        beatOffsetMs:
          typeof parsed.cursor.beatOffsetMs === 'number'
            ? Math.max(0, parsed.cursor.beatOffsetMs)
            : 0,
      }
    }

    const savedState = SESSION_STATES.includes(parsed.state as SessionState)
      ? (parsed.state as SessionState)
      : 'teaching'
    const savedResume = SESSION_STATES.includes(parsed.resumeState as SessionState)
      ? (parsed.resumeState as SessionState)
      : 'teaching'
    if (savedState === 'done') {
      session._state = 'done'
      session.resumeState = 'done'
    } else {
      // Leave/drop/return: paused at the exact line, one tap resumes.
      session._state = 'paused'
      session.resumeState =
        savedState === 'paused' || savedState === 'reconnecting' || savedState === 'error'
          ? savedResume
          : savedState
    }
    if (typeof parsed.updatedAt === 'number') session._updatedAt = parsed.updatedAt
    return session
  }

  static tryRestore(
    json: string | null | undefined,
    opts?: Omit<SessionOptions, 'sessionId' | 'questionId'>,
  ): LiveSession | null {
    if (!json) return null
    try {
      return LiveSession.restore(json, opts)
    } catch {
      return null
    }
  }

  // ------------------------------------------------------------ storage ---

  private requireStorage(storage?: KeyValueStorage): KeyValueStorage {
    const s = storage ?? this.storage
    if (!s) throw new Error('no storage given to LiveSession (pass one or set it in options)')
    return s
  }

  /** Persist now (call on every beat/answer — write-ahead, §2.7). */
  save(storage?: KeyValueStorage, now?: number): string {
    const s = this.requireStorage(storage)
    const key = sessionStorageKey(this.sessionId)
    s.setItem(key, this.serialize(now))
    s.setItem(latestKeyForQuestion(this.questionId), this.sessionId)
    return key
  }

  clearSaved(storage?: KeyValueStorage): void {
    const s = this.requireStorage(storage)
    s.removeItem(sessionStorageKey(this.sessionId))
    if (s.getItem(latestKeyForQuestion(this.questionId)) === this.sessionId) {
      s.removeItem(latestKeyForQuestion(this.questionId))
    }
  }

  static load(
    storage: KeyValueStorage,
    sessionId: string,
    opts?: Omit<SessionOptions, 'sessionId' | 'questionId' | 'storage'>,
  ): LiveSession | null {
    return LiveSession.tryRestore(storage.getItem(sessionStorageKey(sessionId)), {
      ...opts,
      storage,
    })
  }

  /** The resumable session for a question, if the student left one behind. */
  static loadForQuestion(
    storage: KeyValueStorage,
    questionId: string,
    opts?: Omit<SessionOptions, 'sessionId' | 'questionId' | 'storage'>,
  ): LiveSession | null {
    const sessionId = storage.getItem(latestKeyForQuestion(questionId))
    if (!sessionId) return null
    const session = LiveSession.load(storage, sessionId, opts)
    return session && session.questionId === questionId ? session : null
  }

  // ------------------------------------------------------------- replay ---

  /**
   * This finished lesson as a replayable script (§7): board beats with the
   * student's own doubt detours stripped out. Null until finished, or when
   * nothing replayable is on the board.
   */
  toReplayScript(scriptVersion: string | number): ReplayScript | null {
    if (this._state !== 'done') return null
    const beats = sanitizeReplayBeats(this.boardLog)
    if (beats.length === 0) return null
    return {
      questionId: this.questionId,
      lang: this.lang,
      scriptVersion: String(scriptVersion),
      createdAt: this.clock(),
      beats,
    }
  }
}

// ------------------------------------------------------------ reconnect ---

export interface ReconnectOptions {
  baseMs?: number
  maxMs?: number
  maxAttempts?: number
  /** Injectable randomness in [0,1) for jitter. Defaults to Math.random. */
  rng?: () => number
}

export interface ReconnectPlan {
  /** 1 = first retry after a drop. */
  attempt: number
  delayMs: number
  giveUp: boolean
  plainWords: string
}

export const RECONNECT_DEFAULTS = { baseMs: 500, maxMs: 15000, maxAttempts: 6 } as const

/**
 * Exponential backoff with equal jitter: half the delay is fixed, half is
 * random, so many phones dropping together do not retry in lockstep.
 * attempt 1 → ~0.5s, then 1s, 2s, 4s, 8s, capped at 15s.
 */
export function reconnectDelayMs(attempt: number, opts?: ReconnectOptions): number {
  const base = opts?.baseMs ?? RECONNECT_DEFAULTS.baseMs
  const max = opts?.maxMs ?? RECONNECT_DEFAULTS.maxMs
  const rng = opts?.rng ?? Math.random
  const exp = Math.min(max, base * 2 ** Math.max(0, attempt - 1))
  return Math.round(exp / 2 + rng() * (exp / 2))
}

export function planReconnect(attempt: number, opts?: ReconnectOptions): ReconnectPlan {
  const maxAttempts = opts?.maxAttempts ?? RECONNECT_DEFAULTS.maxAttempts
  const giveUp = attempt > maxAttempts
  return {
    attempt,
    delayMs: giveUp ? 0 : reconnectDelayMs(attempt, opts),
    giveUp,
    plainWords: giveUp
      ? 'The connection is not coming back right now. Your board is saved — ' +
        'tap Try again, or come back and pick up from the same line.'
      : 'Connection dropped for a moment. Picking up where we left off…',
  }
}

// -------------------------------------------------------- replay cache ---

export interface ReplayScript {
  questionId: string
  lang: string
  scriptVersion: string
  createdAt: number
  beats: BoardEntry[]
}

export interface ReplayKeyParts {
  questionId: string
  lang: string
  scriptVersion: string | number
}

/** Cache key per spec §7: `questionId|lang|scriptVersion` (parts escaped). */
export function replayScriptKey(parts: ReplayKeyParts): string {
  return [parts.questionId, parts.lang, String(parts.scriptVersion)]
    .map((p) => encodeURIComponent(p))
    .join('|')
}

/** Strip student-personal beats (doubt detours) from a replay script. */
export function sanitizeReplayBeats(beats: BoardEntry[]): BoardEntry[] {
  return beats
    .filter((b) => b.kind !== 'doubt' && b.personal !== true)
    .map((b) => ({ ...b }))
}

const REPLAY_INDEX_KEY = 'qis-replay:index'
const REPLAY_PREFIX = 'qis-replay:script:'

export interface ReplayStoreOptions {
  maxEntries?: number
  maxBytes?: number
}

/**
 * Replay-script store over localStorage-shaped storage, LRU-pruned.
 * Own-session replay only in v1 (cross-student sharing deferred, SPEC §7):
 * same student reopens a finished question → instant replay, zero model
 * tokens; first doubt/deviation switches back to live turns.
 */
export class ReplayScriptStore {
  private storage: KeyValueStorage
  private maxEntries: number
  private maxBytes: number

  constructor(storage: KeyValueStorage, opts?: ReplayStoreOptions) {
    this.storage = storage
    this.maxEntries = opts?.maxEntries ?? 20
    this.maxBytes = opts?.maxBytes ?? 256 * 1024
  }

  private readIndex(): string[] {
    try {
      const raw = this.storage.getItem(REPLAY_INDEX_KEY)
      const parsed: unknown = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed)
        ? parsed.filter((k): k is string => typeof k === 'string')
        : []
    } catch {
      return []
    }
  }

  private writeIndex(keys: string[]): void {
    this.storage.setItem(REPLAY_INDEX_KEY, JSON.stringify(keys))
  }

  /** Keys oldest → newest. */
  keys(): string[] {
    return this.readIndex()
  }

  put(script: ReplayScript): { key: string; bytes: number; pruned: string[] } {
    const clean: ReplayScript = {
      questionId: script.questionId,
      lang: script.lang,
      scriptVersion: String(script.scriptVersion),
      createdAt: script.createdAt,
      beats: sanitizeReplayBeats(script.beats ?? []),
    }
    if (!clean.questionId || clean.beats.length === 0) {
      throw new Error('replay script needs a questionId and at least one beat')
    }
    const key = replayScriptKey(clean)
    const json = JSON.stringify(clean)
    const bytes = new TextEncoder().encode(json).length
    if (bytes > this.maxBytes) {
      throw new Error(`replay script is ${bytes} bytes, over the ${this.maxBytes}-byte cap`)
    }
    this.storage.setItem(REPLAY_PREFIX + key, json)
    const index = this.readIndex().filter((k) => k !== key)
    index.push(key)
    const pruned: string[] = []
    while (index.length > this.maxEntries) {
      const oldest = index.shift() as string
      this.storage.removeItem(REPLAY_PREFIX + oldest)
      pruned.push(oldest)
    }
    this.writeIndex(index)
    return { key, bytes, pruned }
  }

  get(parts: ReplayKeyParts): ReplayScript | null {
    const key = replayScriptKey(parts)
    const raw = this.storage.getItem(REPLAY_PREFIX + key)
    if (!raw) return null
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = null
    }
    if (
      !isRecord(parsed) ||
      typeof parsed.questionId !== 'string' ||
      !Array.isArray(parsed.beats) ||
      parsed.beats.length === 0
    ) {
      // Corrupt entry: drop it rather than replay a broken board.
      this.remove(parts)
      return null
    }
    // Touch for LRU.
    const index = this.readIndex().filter((k) => k !== key)
    index.push(key)
    this.writeIndex(index)
    return parsed as unknown as ReplayScript
  }

  has(parts: ReplayKeyParts): boolean {
    return this.storage.getItem(REPLAY_PREFIX + replayScriptKey(parts)) !== null
  }

  remove(parts: ReplayKeyParts): void {
    const key = replayScriptKey(parts)
    this.storage.removeItem(REPLAY_PREFIX + key)
    this.writeIndex(this.readIndex().filter((k) => k !== key))
  }
}

// ------------------------------------------------------- weak-phone mode ---

export interface PhoneSignals {
  /** navigator.hardwareConcurrency */
  hardwareConcurrency?: number
  /** navigator.deviceMemory, in GB (Chrome-only; absent elsewhere) */
  deviceMemoryGb?: number
  /** navigator.connection.effectiveType */
  effectiveType?: 'slow-2g' | '2g' | '3g' | '4g' | string
  /** navigator.connection.saveData */
  saveData?: boolean
  /** navigator.connection.downlink, Mbps */
  downlinkMbps?: number
  /** matchMedia('(prefers-reduced-motion: reduce)') */
  prefersReducedMotion?: boolean
}

export type PhoneMode = 'full' | 'lite' | 'captions-first'

export interface PhoneDecision {
  mode: PhoneMode
  /** Why, in developer words (never shown to the student as-is). */
  reasons: string[]
  settings: {
    /** Glyph-by-glyph pen; false = line fades in (still voice-locked). */
    penAnimation: boolean
    /** Vision figure check uploads; deterministic checks always run. */
    visionCheck: boolean
    /** Beats of voice to prefetch ahead. */
    ttsPrefetchBeats: number
    captionsDefault: boolean
    /** Longest edge for a pinned student photo. */
    imageMaxPx: number
    /** Diagram primitive cap (14 = no-vision tier cap, §4.3). */
    diagramPrimitivesMax: number
  }
}

/**
 * Weak-phone / weak-network fallback decision (§8). Pure and deterministic:
 * same signals → same mode, so it can be decided once at session start and
 * re-checked when the connection changes. Quality rules that never bend:
 * board never blanks, captions always available, deterministic figure
 * checks always run — only animation, uploads and prefetch shrink.
 */
export function decidePhoneMode(signals: PhoneSignals): PhoneDecision {
  const reasons: string[] = []
  let mode: PhoneMode = 'full'

  const slowNet =
    signals.effectiveType === 'slow-2g' || signals.effectiveType === '2g'
  if (signals.saveData) reasons.push('data saver is on')
  if (slowNet) reasons.push(`very slow connection (${signals.effectiveType})`)
  if (signals.saveData || slowNet) mode = 'captions-first'

  if (mode === 'full') {
    if (signals.deviceMemoryGb !== undefined && signals.deviceMemoryGb <= 2) {
      reasons.push(`low memory (${signals.deviceMemoryGb} GB)`)
      mode = 'lite'
    }
    if (signals.hardwareConcurrency !== undefined && signals.hardwareConcurrency <= 2) {
      reasons.push(`few processor cores (${signals.hardwareConcurrency})`)
      mode = 'lite'
    }
    if (signals.effectiveType === '3g') {
      reasons.push('3g connection')
      mode = 'lite'
    }
    if (
      signals.downlinkMbps !== undefined &&
      signals.downlinkMbps > 0 &&
      signals.downlinkMbps < 1.5
    ) {
      reasons.push(`slow download (${signals.downlinkMbps} Mbps)`)
      mode = 'lite'
    }
  }

  const reducedMotion = signals.prefersReducedMotion === true
  if (reducedMotion) reasons.push('student prefers reduced motion')
  if (reasons.length === 0) reasons.push('phone and connection look strong')

  const byMode: Record<PhoneMode, PhoneDecision['settings']> = {
    full: {
      penAnimation: true,
      visionCheck: true,
      ttsPrefetchBeats: 2,
      captionsDefault: false,
      imageMaxPx: 1280,
      diagramPrimitivesMax: 24,
    },
    lite: {
      penAnimation: false,
      visionCheck: false,
      ttsPrefetchBeats: 1,
      captionsDefault: false,
      imageMaxPx: 960,
      diagramPrimitivesMax: 14,
    },
    'captions-first': {
      penAnimation: false,
      visionCheck: false,
      ttsPrefetchBeats: 1,
      captionsDefault: true,
      imageMaxPx: 768,
      diagramPrimitivesMax: 14,
    },
  }

  const settings = { ...byMode[mode] }
  if (reducedMotion) settings.penAnimation = false
  return { mode, reasons, settings }
}

/** Read signals off a navigator-shaped object (defensive; all optional). */
export function phoneSignalsFromNavigator(
  nav: unknown,
  prefersReducedMotion?: boolean,
): PhoneSignals {
  const n = isRecord(nav) ? nav : {}
  const conn = isRecord(n.connection) ? n.connection : {}
  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined
  return {
    hardwareConcurrency: num(n.hardwareConcurrency),
    deviceMemoryGb: num(n.deviceMemory),
    effectiveType: typeof conn.effectiveType === 'string' ? conn.effectiveType : undefined,
    saveData: conn.saveData === true,
    downlinkMbps: num(conn.downlink),
    prefersReducedMotion,
  }
}
