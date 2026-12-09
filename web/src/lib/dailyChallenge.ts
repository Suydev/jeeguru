/**
 * Daily Challenge storage.
 *
 * Records are the student's own property: they are kept per ACCOUNT, never
 * per browser. One browser profile can hold several accounts' records side
 * by side, and signing in as a second account must never show the first
 * account's XP, streak, badges or completed-today state (tester defect,
 * TEST.md §6).
 *
 * Layout in localStorage:
 *   jeerag:daily-challenge:v2:<accountId>   one envelope per signed-in account
 *   jeerag:daily-challenge:v2:signed-out    the signed-out scratch envelope
 *   jeerag:daily-challenge:v1               legacy GLOBAL envelope (pre-fix)
 *
 * Migration: the legacy v1 envelope has no account id in it, so it can only
 * belong to whoever was using this browser before the upgrade. The first
 * account that signs in after the upgrade claims it once — the envelope is
 * moved into that account's namespace, the legacy key is removed and a claim
 * marker is written — so a single-account student keeps their record and no
 * second account can ever inherit it.
 */
export const DAILY_CHALLENGE_LEGACY_KEY = 'jeerag:daily-challenge:v1'
export const DAILY_CHALLENGE_LEGACY_CLAIM_KEY = 'jeerag:daily-challenge:v1:claimed-by'
export const DAILY_CHALLENGE_KEY_PREFIX = 'jeerag:daily-challenge:v2:'
export const DAILY_CHALLENGE_SIGNED_OUT_SCOPE = 'signed-out'
export const DAILY_CHALLENGE_VERSION = 1 as const
export const DAILY_QUESTION_COUNT = 20
export const FULL_XP = 100
export const CATCH_UP_DISCOUNT = 0.5
export const EXAM_DATE = '2027-05-23'

export interface DailyChallengeRecord {
  date: string
  completedAt: string
  correct: number
  total: number
  score: number
  maxScore: number
  xp: number
  elapsedMs: number
  qids: string[]
  /** Questions whose answer was actually checked in this sitting.
   * Optional: records saved before this field existed keep their old
   * meaning via attemptedOf(). A sitting with 0 checked answers is not
   * a completed day — it must not feed the streak, badges or the grid. */
  attempted?: number
}

/** Questions the student actually checked in a sitting. Legacy records
 * have no `attempted` field; they keep counting as full sittings. */
export function attemptedOf(r: DailyChallengeRecord): number {
  return typeof r.attempted === 'number' && Number.isFinite(r.attempted)
    ? r.attempted
    : r.total
}

interface Envelope { version: 1; records: DailyChallengeRecord[] }

/** The account whose records this module reads and writes right now. */
let accountScope: string = DAILY_CHALLENGE_SIGNED_OUT_SCOPE
/** Per-scope fallback used when localStorage is unavailable (private mode). */
const memory = new Map<string, DailyChallengeRecord[]>()

function scopeKey(scope: string = accountScope): string {
  return `${DAILY_CHALLENGE_KEY_PREFIX}${scope}`
}

/** The storage key currently in use — exported so tests can assert scoping. */
export function dailyChallengeStorageKey(): string {
  return scopeKey()
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/**
 * Point the store at an account (or at the signed-out scratch scope when the
 * id is null). Called from the shell whenever the session changes, exactly
 * like the Doubt Deck's configureAccountDeck.
 */
export function configureDailyChallengeAccount(accountId: string | null): void {
  const next = accountId && accountId.trim() ? accountId.trim() : DAILY_CHALLENGE_SIGNED_OUT_SCOPE
  accountScope = next
  if (next !== DAILY_CHALLENGE_SIGNED_OUT_SCOPE) claimLegacyRecords(next)
}

/** The scope in force, for tests and diagnostics. */
export function dailyChallengeAccountScope(): string {
  return accountScope
}

function localDay(value: string | Date): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const d = typeof value === 'string' ? new Date(value) : value
  const y = d.getFullYear()
  return `${y}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function dateSeed(day: string): number {
  let h = 0x811c9dc5
  for (const ch of day) { h ^= ch.charCodeAt(0) & 255; h = Math.imul(h, 0x01000193) >>> 0 }
  return h >>> 0
}

export function xpFor(challengeDay: string, attemptDay: string, correct = DAILY_QUESTION_COUNT): number {
  const base = Math.round(FULL_XP * Math.max(0, Math.min(1, correct / DAILY_QUESTION_COUNT)))
  return challengeDay === attemptDay ? base : Math.round(base * CATCH_UP_DISCOUNT)
}

function validRecord(x: unknown): x is DailyChallengeRecord {
  if (!x || typeof x !== 'object') return false
  const r = x as Record<string, unknown>
  return typeof r.date === 'string' && typeof r.completedAt === 'string'
    && ['correct','total','score','maxScore','xp','elapsedMs'].every(k => typeof r[k] === 'number' && Number.isFinite(r[k]))
    && (r.attempted === undefined || (typeof r.attempted === 'number' && Number.isFinite(r.attempted)))
    && Array.isArray(r.qids) && r.qids.every(q => typeof q === 'string')
}

function parseEnvelope(raw: string | null): Envelope | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Envelope
    return value?.version === 1 && Array.isArray(value.records) && value.records.every(validRecord)
      ? value
      : null
  } catch {
    return null
  }
}

/**
 * Move the pre-fix global envelope into this account, once and only once.
 * After the claim the legacy key is gone, so a second account signing into
 * the same browser starts from an empty record — the defect this fixes.
 */
function claimLegacyRecords(scope: string): void {
  const store = storage()
  if (!store) return
  try {
    if (store.getItem(DAILY_CHALLENGE_LEGACY_CLAIM_KEY)) return
    const legacy = parseEnvelope(store.getItem(DAILY_CHALLENGE_LEGACY_KEY))
    store.removeItem(DAILY_CHALLENGE_LEGACY_KEY)
    store.setItem(DAILY_CHALLENGE_LEGACY_CLAIM_KEY, scope)
    if (!legacy || legacy.records.length === 0) return
    // Never overwrite records this account already owns.
    if (parseEnvelope(store.getItem(scopeKey(scope)))) return
    store.setItem(scopeKey(scope), JSON.stringify(legacy))
  } catch {
    /* storage unavailable: nothing to migrate */
  }
}

function read(): Envelope {
  const fallback = { version: 1 as const, records: [...(memory.get(accountScope) ?? [])] }
  const store = storage()
  if (!store) return fallback
  try {
    const raw = store.getItem(scopeKey())
    if (!raw) return fallback
    return parseEnvelope(raw) ?? { version: 1, records: [] }
  } catch {
    return fallback
  }
}

function write(value: Envelope) {
  memory.set(accountScope, value.records.map(r => ({ ...r, qids: [...r.qids] })))
  try { storage()?.setItem(scopeKey(), JSON.stringify(value)) } catch { /* memory fallback */ }
}

export function listDailyRecords(): DailyChallengeRecord[] { return read().records.map(r => ({ ...r, qids: [...r.qids] })) }
export function saveDailyRecord(record: DailyChallengeRecord): DailyChallengeRecord {
  if (!validRecord(record)) throw new TypeError('Invalid daily challenge record')
  const env = read()
  const i = env.records.findIndex(r => r.date === record.date)
  if (i < 0) env.records.push(record); else env.records[i] = record
  env.records.sort((a, b) => a.date.localeCompare(b.date)); write(env)
  return { ...record, qids: [...record.qids] }
}
/** Clears the CURRENT account's records only; other accounts are untouched. */
export function clearDailyRecords() {
  memory.delete(accountScope)
  try { storage()?.removeItem(scopeKey()) } catch { /* nothing to clear */ }
}

function scheduledDays(records: DailyChallengeRecord[]): Set<string> { return new Set(records.map(r => r.date)) }
export function streakFor(records: DailyChallengeRecord[], throughDay: string): number {
  const days = scheduledDays(records)
  let cursor = new Date(`${throughDay}T12:00:00`), streak = 0
  while (days.has(localDay(cursor))) { streak++; cursor.setDate(cursor.getDate() - 1) }
  return streak
}

export interface Badge { id: string; name: string; earned: boolean }
export function badgesFor(records: DailyChallengeRecord[]): Badge[] {
  const completed = records.filter(r => attemptedOf(r) > 0)
  const bestStreak = completed.reduce((best, r) => Math.max(best, streakFor(completed, r.date)), 0)
  const totalCorrect = completed.reduce((n, r) => n + r.correct, 0)
  const definitions: [string, string, boolean][] = [
    ['first', 'First challenge', completed.length >= 1],
    ['three', 'Three sittings', completed.length >= 3],
    ['seven', 'Seven sittings', completed.length >= 7],
    ['streak-3', '3-day streak', bestStreak >= 3],
    ['streak-7', '7-day streak', bestStreak >= 7],
    ['perfect', 'Perfect sitting', completed.some(r => r.correct === r.total && r.total === DAILY_QUESTION_COUNT)],
    ['fifteen', '15 correct', completed.some(r => r.correct >= 15)],
    ['speed', 'Under 20 minutes', completed.some(r => r.elapsedMs <= 20 * 60_000 && r.total === DAILY_QUESTION_COUNT)],
    ['fifty', '50 correct answers', totalCorrect >= 50],
    ['century', '100 correct answers', totalCorrect >= 100],
  ]
  return definitions.map(([id, name, earned]) => ({ id, name, earned }))
}

export function activityDays(fromDay: string, toDay = EXAM_DATE): string[] {
  const out: string[] = [], end = new Date(`${toDay}T12:00:00`), d = new Date(`${fromDay}T12:00:00`)
  while (d <= end) { out.push(localDay(d)); d.setDate(d.getDate() + 1) }
  return out
}
