import { useSyncExternalStore } from 'react'

import type { DiagramRef } from '@/lib/api'
import type { ExchangeData } from '@/lib/exchange'
import type {
  DeckCard,
  DeckCardId,
  DeckSnapshot,
  SaveCardInput,
  SaveResult,
} from '@/lib/deckTypes'
import { richExcerpt } from '@/lib/bankTextNormalise'
import {
  pullCollection,
  pushCollection,
  type DeckEntryCloudRecord,
} from '@/lib/cloudSync'

/**
 * Doubt Deck store — the one save/review contract every surface calls.
 *
 * Card content lives server-side (/api/cards, SM-2 in jeeguru/review.py).
 * The only thing kept on this device is a registry of source-key → card
 * id, so a repeat save does not create a duplicate (the backend has no
 * dedupe). Without localStorage the registry is in-memory: best-effort
 * dedupe, never a blocked save.
 */

export const QUESTION_CAP = 500
export const ANSWER_CAP = 4000
export const PYQ_STEM_CAP = 300
export const PYQ_NO_SOLUTION =
  'Work this from your notes — see the solution sidebar.'

const REGISTRY_KEY = 'jeeguru.deck.saved.v1'
const LOCAL_IMPORT_KEY = 'jeeguru.deck.local-imported.v1'
const memoryRegistry = new Map<string, DeckCardId>()

let cachedSnapshot: DeckSnapshot | undefined
let dueCount: number | undefined
/** Monotonic sync generation: a slow pull superseded by a newer sync (or
 *  an account switch) must not overwrite the live snapshot — see
 *  syncAccountDeck. */
let syncSeq = 0
const EMPTY_SNAPSHOT: DeckSnapshot = {
  due: [],
  stats: { total: 0, due_today: 0, mature: 0, lapses: 0 },
}
const listeners = new Set<() => void>()

/**
 * Signed-in shells select cloud mode before any deck surface mounts. In that
 * mode every read and mutation goes through the account-scoped deck_entries
 * collection. Public fixture pages and installations without cloud accounts
 * retain the legacy /api/cards transport.
 */
let cloudAccountId: string | null = null

type CloudDeckPayload = DeckCard & { sourceKey: string }
type CloudDeckRecord = DeckEntryCloudRecord<CloudDeckPayload>

function snapshotFromCloud(records: CloudDeckRecord[]): DeckSnapshot {
  const cards = records
    .filter((record) => !record.deletedAt && record.status !== 'deleted')
    .map((record) => ({ ...record.payload, id: record.id }))
    .filter((card) => card.question && card.answer)
  const today = deckLocalDate()
  return {
    due: cards
      .filter((card) => card.due <= today)
      .sort((a, b) => a.due.localeCompare(b.due) || String(a.id).localeCompare(String(b.id)))
      .slice(0, 20),
    stats: {
      total: cards.length,
      due_today: cards.filter((card) => card.due <= today).length,
      mature: cards.filter((card) => card.interval >= 21).length,
      lapses: cards.reduce((sum, card) => sum + card.lapses, 0),
    },
  }
}

/** On-device deck cache + pull watermark (2026-12-12 egress fix):
 *  sync downloads only cards changed since the last pull and merges
 *  them onto this cache, instead of the whole deck every time. */
const DECK_CACHE_KEY = 'jeeguru.deck.cache.v1'

interface DeckCache {
  records: CloudDeckRecord[]
  since: string
}

function deckCacheKey(account: string): string {
  return `${DECK_CACHE_KEY}.${account}`
}

function readDeckCache(account: string): DeckCache | null {
  try {
    const raw = JSON.parse(
      localStorage.getItem(deckCacheKey(account)) ?? 'null',
    ) as DeckCache | null
    return raw && Array.isArray(raw.records) && raw.since ? raw : null
  } catch {
    return null
  }
}

function writeDeckCache(account: string, cache: DeckCache) {
  try {
    localStorage.setItem(deckCacheKey(account), JSON.stringify(cache))
  } catch {
    return
  }
}

/** Pull only changed cards and merge onto the cache (full pull when
 *  this device has no cache yet). Returns active records. */
async function pullDeckMerged(account: string): Promise<CloudDeckRecord[]> {
  const cache = readDeckCache(account)
  const pulled = await pullCollection<CloudDeckRecord>(
    'deck_entries',
    cache ? { since: cache.since } : {},
  )
  const byId = new Map((cache?.records ?? []).map((r) => [r.id, r]))
  for (const rec of pulled.records) byId.set(rec.id, rec)
  const records = [...byId.values()]
  const since = new Date(
    Date.parse(pulled.serverNow) - 120_000,
  ).toISOString()
  writeDeckCache(account, { records, since })
  return records.filter(
    (record) => !record.deletedAt && record.status !== 'deleted',
  )
}

function cloudRecord(card: DeckCard, key: string, updatedAt = new Date().toISOString()): CloudDeckRecord {
  return {
    id: String(card.id),
    payload: { ...card, sourceKey: key },
    status: 'active',
    updatedAt,
    deletedAt: null,
  }
}

/** Select the account-backed deck and discard another account's cache. */
export function configureAccountDeck(accountId: string | null): void {
  if (cloudAccountId === accountId) return
  cloudAccountId = accountId
  memoryRegistry.clear()
  cachedSnapshot = undefined
  dueCount = undefined
  emit()
}

/** Pull the complete deck belonging to the current authenticated account. */
export async function syncAccountDeck(): Promise<DeckSnapshot> {
  if (!cloudAccountId) return loadDeck()
  const account = cloudAccountId
  const seq = ++syncSeq
  await importSignedOutDueCardsToAccount()
  const active = await pullDeckMerged(account)
  // A pull that started for an earlier account (or an earlier sync) must
  // never overwrite the live snapshot: the account switch (or the newer
  // sync) owns it now. Returning this pull's rows would show one
  // account's cards — and write its dedupe registry — under another
  // account. For a switched account the only safe answer is the empty
  // deck until the new account's own pull lands; for the same account a
  // superseded pull yields to whatever the cache holds now.
  if (cloudAccountId !== account || seq !== syncSeq) {
    return cloudAccountId === account
      ? (getCachedDeck() ?? EMPTY_SNAPSHOT)
      : EMPTY_SNAPSHOT
  }
  const registry: Record<string, DeckCardId> = {}
  for (const record of active) {
    if (record.payload.sourceKey) registry[record.payload.sourceKey] = record.id
  }
  writeRegistry(registry)
  return setSnapshot(snapshotFromCloud(active))
}

function emit() {
  for (const l of listeners) l()
}

function setSnapshot(snapshot: DeckSnapshot): DeckSnapshot {
  cachedSnapshot = snapshot
  if (dueCount !== snapshot.stats.due_today) {
    dueCount = snapshot.stats.due_today
  }
  emit()
  return snapshot
}

/* ————— registry ————— */

function storage(): Storage | null {
  try {
    const s = window.localStorage
    const probe = `${REGISTRY_KEY}.probe`
    s.setItem(probe, '1')
    s.removeItem(probe)
    return s
  } catch {
    return null
  }
}

/** The dedupe registry is per account: a second account signing in on the
 *  same browser profile must never inherit the first account's saved set. */
function registryKey(): string {
  return cloudAccountId ? `${REGISTRY_KEY}.${cloudAccountId}` : REGISTRY_KEY
}

function readRegistry(): Record<string, DeckCardId> {
  const out: Record<string, DeckCardId> = Object.fromEntries(memoryRegistry)
  const s = storage()
  if (!s) return out
  try {
    const raw = s.getItem(registryKey())
    if (!raw) return out
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return out
    }
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
      else if (typeof v === 'string' && v) out[k] = v
    }
  } catch {
    /* corrupt registry: treat as empty, never crash */
  }
  return out
}

function writeRegistry(next: Record<string, DeckCardId>) {
  memoryRegistry.clear()
  for (const [k, v] of Object.entries(next)) memoryRegistry.set(k, v)
  const s = storage()
  if (!s) return
  try {
    s.setItem(registryKey(), JSON.stringify(next))
  } catch {
    /* quota: memory registry still holds it */
  }
}


function readStoredRegistry(key: string): Record<string, DeckCardId> {
  const s = storage()
  if (!s) return {}
  try {
    const raw = s.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, DeckCardId> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
      else if (typeof v === 'string' && v) out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

function localImportKey(accountId: string): string {
  return `${LOCAL_IMPORT_KEY}.${accountId}`
}

function hasImportedLocalDeck(accountId: string): boolean {
  const s = storage()
  if (!s) return true
  try {
    return s.getItem(localImportKey(accountId)) === '1'
  } catch {
    return true
  }
}

function markLocalDeckImported(accountId: string) {
  const s = storage()
  if (!s) return
  try {
    s.setItem(localImportKey(accountId), '1')
  } catch {
    /* best effort */
  }
}

async function importSignedOutDueCardsToAccount(): Promise<void> {
  const accountId = cloudAccountId
  if (!accountId || hasImportedLocalDeck(accountId)) return

  // Only import cards this browser profile itself saved while signed out.
  // The legacy /api/cards store is process-local and can contain other
  // users' cards, so never bulk-import it just because it is visible here.
  const signedOutRegistry = readStoredRegistry(REGISTRY_KEY)
  const savedIds = new Set(Object.values(signedOutRegistry).map(String))
  if (savedIds.size === 0) {
    markLocalDeckImported(accountId)
    return
  }

  try {
    const [legacy, cloud] = await Promise.all([
      fetch('/api/cards').then((res) => json<DeckSnapshot>(res, 'Loading local deck')),
      pullDeckMerged(accountId),
    ])
    const existing = new Set(
      cloud.map((record) => record.payload.sourceKey),
    )
    const keyById = new Map(Object.entries(signedOutRegistry).map(([key, id]) => [String(id), key]))
    const records: CloudDeckRecord[] = []
    for (const card of legacy.due ?? []) {
      const key = keyById.get(String(card.id))
      if (!key || existing.has(key)) continue
      const copy: DeckCard = { ...card, id: newCloudId(key) }
      records.push(cloudRecord(copy, key, nowIso()))
      existing.add(key)
    }
    if (records.length > 0) {
      await pushCollection<CloudDeckRecord>('deck_entries', records)
    }
    markLocalDeckImported(accountId)
  } catch {
    // Offline or legacy API unavailable: keep the marker unset so sign-in
    // sync retries later. Account reads still use cloud, not the local deck.
  }
}

function recordSaved(key: string, id: DeckCardId) {
  writeRegistry({ ...readRegistry(), [key]: id })
}

function forgetId(id: DeckCardId) {
  const reg = readRegistry()
  let changed = false
  for (const [k, v] of Object.entries(reg)) {
    if (v === id) {
      delete reg[k]
      changed = true
    }
  }
  if (changed) writeRegistry(reg)
}

/** FNV-1a 32-bit, base36 — stable across sessions. */
function fnv1a(value: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

type SourceInput = Pick<SaveCardInput, 'question' | 'file' | 'page' | 'topic'>

export function sourceKey(input: SourceInput): string {
  const q = input.question.trim().slice(0, QUESTION_CAP)
  return `v1:${fnv1a(
    [q, input.file ?? '', input.page ?? '', input.topic ?? ''].join('\u001f'),
  )}`
}

/** Has this source already been saved from this device? */
export function isSaved(input: SourceInput): boolean {
  return sourceKey(input) in readRegistry()
}

/* ————— transport ————— */

async function json<T>(res: Response, what: string): Promise<T> {
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    /* fall through to status error */
  }
  if (!res.ok || body === null) {
    const err =
      body && typeof body === 'object' && 'error' in body
        ? String((body as { error: unknown }).error)
        : `${what} failed (${res.status})`
    throw new Error(err)
  }
  return body as T
}

async function postCards<T>(body: Record<string, unknown>, what: string) {
  const res = await fetch('/api/cards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return json<T>(res, what)
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/* ————— public API ————— */

export async function loadDeck(): Promise<DeckSnapshot> {
  if (cloudAccountId) return syncAccountDeck()
  const res = await fetch('/api/cards')
  const snap = await json<DeckSnapshot>(res, 'Loading the deck')
  if (!snap || !Array.isArray(snap.due) || !snap.stats) {
    throw new Error('The deck returned an unexpected response')
  }
  return setSnapshot(snap)
}

/**
 * Every card in the deck, for universal search (Suyash, 2026-12-11):
 * the snapshot only carries due cards, so search reads the full set.
 * Cloud mode pulls the account collection; legacy mode can only see
 * the due snapshot the server returns.
 */
export async function loadAllDeckCards(): Promise<DeckCard[]> {
  if (cloudAccountId) {
    const records = await loadCloudRecords()
    return records
      .map((record) => ({ ...record.payload, id: record.id }))
      .filter((card) => card.question && card.answer)
  }
  const snap = getCachedDeck() ?? (await loadDeck().catch(() => undefined))
  return snap?.due ?? []
}

export function getCachedDeck(): DeckSnapshot | undefined {
  return cachedSnapshot
}

async function refreshQuietly() {
  try {
    await loadDeck()
  } catch {
    /* the mutation succeeded; the next load recovers the count */
  }
}

/**
 * The student's own calendar date (YYYY-MM-DD), never UTC's. Due dates
 * are day-granular in the student's day: mixing a UTC "today" with a
 * local "+N days" made a card graded at 01:00 IST with a 1-day interval
 * come due again the same morning (its due string was that same local
 * date, and UTC rolled onto it at 05:30 IST).
 */
export function deckLocalDate(at: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

/** The local calendar date `days` after `from` (see deckLocalDate). */
export function deckDateAfter(days: number, from: Date = new Date()): string {
  const d = new Date(from)
  d.setDate(d.getDate() + days)
  return deckLocalDate(d)
}

function today(): string {
  return deckLocalDate()
}

function nowIso(): string {
  return new Date().toISOString()
}

function isoDateAfter(days: number): string {
  return deckDateAfter(days)
}

function newCloudId(key: string): string {
  const suffix =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `deck-${fnv1a(`${cloudAccountId ?? 'local'}\u001f${key}`)}-${suffix}`
}

async function loadCloudRecords(): Promise<CloudDeckRecord[]> {
  if (!cloudAccountId) return []
  return pullDeckMerged(cloudAccountId)
}

/** Keep the on-device cache in step after a local mutation. */
function cacheDeckMutation(record: CloudDeckRecord) {
  if (!cloudAccountId) return
  const cache = readDeckCache(cloudAccountId)
  if (!cache) return
  const byId = new Map(cache.records.map((r) => [r.id, r]))
  byId.set(record.id, record)
  writeDeckCache(cloudAccountId, { ...cache, records: [...byId.values()] })
}

export async function saveCard(input: SaveCardInput): Promise<SaveResult> {
  const payload = {
    question: input.question.trim().slice(0, QUESTION_CAP),
    answer: input.answer.trim().slice(0, ANSWER_CAP),
    file: input.file ?? null,
    page: input.page ?? null,
    diagram: input.diagram ?? null,
    topic: input.topic ?? null,
  }
  if (!payload.question || !payload.answer) {
    return { status: 'error', message: 'Nothing to save yet.' }
  }
  const key = sourceKey(payload)
  const existing = readRegistry()[key]
  if (existing !== undefined) return { status: 'already-saved', id: existing }
  if (cloudAccountId) return saveCardToAccount(payload, key)
  try {
    const res = await postCards<{ ok?: boolean; id?: number }>(
      { action: 'add', ...payload },
      'Saving the card',
    )
    if (!res.ok || typeof res.id !== 'number') {
      throw new Error('The server did not confirm the save')
    }
    recordSaved(key, res.id)
    await refreshQuietly()
    return { status: 'saved', id: res.id }
  } catch (e) {
    return { status: 'error', message: errorMessage(e) }
  }
}

/** Account path: the deck row IS the card, scoped to the signed-in account
 *  by the sync layer, so a second browser profile sees the same deck and a
 *  second account on this profile sees none of it. */
async function saveCardToAccount(
  payload: Required<SaveCardInput>,
  key: string,
): Promise<SaveResult> {
  try {
    const records = await loadCloudRecords()
    const duplicate = records.find((record) => record.payload.sourceKey === key)
    if (duplicate) {
      recordSaved(key, duplicate.id)
      setSnapshot(snapshotFromCloud(records))
      return { status: 'already-saved', id: duplicate.id }
    }
    const card: DeckCard = {
      id: newCloudId(key),
      question: payload.question,
      answer: payload.answer,
      file: payload.file,
      page: payload.page,
      diagram: payload.diagram,
      topic: payload.topic,
      due: today(),
      interval: 0,
      ease: 2.5,
      reps: 0,
      lapses: 0,
      created: nowIso(),
    }
    const record = cloudRecord(card, key)
    const pushed = await pushCollection<CloudDeckRecord>('deck_entries', [record])
    if (!pushed.accepted.some((r) => r.id === record.id)) {
      throw new Error('The server did not confirm the save')
    }
    recordSaved(key, card.id)
    cacheDeckMutation(record)
    setSnapshot(snapshotFromCloud([...records, record]))
    return { status: 'saved', id: card.id }
  } catch (e) {
    return { status: 'error', message: errorMessage(e) }
  }
}

export interface AnswerSaveInput {
  question: string
  answer: string
  diagrams?: DiagramRef[] | null
}

/** Legacy `deckAction` payload: the first diagram supplies the source. */
export function answerPayload(input: AnswerSaveInput): SaveCardInput {
  const d = input.diagrams?.[0] as (DiagramRef & { topic?: string }) | undefined
  return {
    question: input.question,
    answer: input.answer,
    file: d?.file ?? null,
    page: d?.page ?? null,
    diagram: d?.path ?? null,
    topic: d?.topic || null,
  }
}

export function saveFromAnswer(input: AnswerSaveInput): Promise<SaveResult> {
  return saveCard(answerPayload(input))
}

/** Convenience for Exchange: the visible variant of a finished exchange. */
export function answerInputFromExchange(e: ExchangeData): AnswerSaveInput {
  return {
    question: e.question,
    answer: e.variants[e.variantIdx] ?? '',
    diagrams: e.ctx?.diagrams ?? [],
  }
}

export interface PyqSaveInput {
  stem: string
  solution?: string | null
  file?: string | null
  page?: number | null
  diagram?: string | null
  topic?: string | null
}

/** Legacy PYQ payload: 300-char stem, fallback sentence without a solution. */
export function pyqPayload(input: PyqSaveInput): SaveCardInput {
  return {
    question: richExcerpt(input.stem, PYQ_STEM_CAP),
    answer: input.solution?.trim() ? input.solution : PYQ_NO_SOLUTION,
    file: input.file ?? null,
    page: input.page ?? null,
    diagram: input.diagram ?? null,
    topic: input.topic ?? null,
  }
}

export function saveFromPyq(input: PyqSaveInput): Promise<SaveResult> {
  return saveCard(pyqPayload(input))
}

export interface GradeResult {
  interval: number
  card: Pick<DeckCard, 'id' | 'due' | 'interval' | 'ease'>
}

export async function gradeCard(id: DeckCardId, score: number): Promise<GradeResult> {
  const s = Math.max(0, Math.min(5, Math.round(score)))
  if (cloudAccountId) return gradeAccountCard(id, s)
  const res = await postCards<{
    ok?: boolean
    interval?: number
    card?: GradeResult['card'] | null
  }>({ action: 'grade', id, score: s }, 'Grading')
  if (!res.ok || !res.card) throw new Error('That card no longer exists')
  await refreshQuietly()
  return { interval: Number(res.interval ?? res.card.interval), card: res.card }
}

async function gradeAccountCard(
  id: DeckCardId,
  score: number,
): Promise<GradeResult> {
  const records = await loadCloudRecords()
  const record = records.find((r) => r.id === String(id))
  if (!record) throw new Error('That card no longer exists')
  const card = { ...record.payload, id: record.id }
  const interval = previewInterval(card, score)
  const nextEase =
    score < 3
      ? Math.max(1.3, card.ease - 0.2)
      : Math.min(3.0, card.ease + (score === 5 ? 0.1 : 0) - (score === 3 ? 0.15 : 0))
  const next: DeckCard = {
    ...card,
    due: isoDateAfter(interval),
    interval,
    ease: Number(nextEase.toFixed(2)),
    reps: card.reps + 1,
    lapses: score < 3 ? card.lapses + 1 : card.lapses,
  }
  const updated = cloudRecord(next, record.payload.sourceKey)
  const pushed = await pushCollection<CloudDeckRecord>('deck_entries', [updated])
  if (!pushed.accepted.some((r) => r.id === updated.id)) {
    throw new Error('That card could not be graded')
  }
  cacheDeckMutation(updated)
  const nextRecords = records.map((r) => (r.id === updated.id ? updated : r))
  setSnapshot(snapshotFromCloud(nextRecords))
  return {
    interval,
    card: { id: next.id, due: next.due, interval: next.interval, ease: next.ease },
  }
}

export async function removeCard(id: DeckCardId): Promise<void> {
  if (cloudAccountId) return removeAccountCard(id)
  const res = await postCards<{ ok?: boolean; deleted?: boolean }>(
    { action: 'delete', id },
    'Removing the card',
  )
  if (!res.deleted) throw new Error('That card was already gone')
  forgetId(id)
  await refreshQuietly()
}

async function removeAccountCard(id: DeckCardId): Promise<void> {
  const records = await loadCloudRecords()
  const record = records.find((r) => r.id === String(id))
  if (!record) throw new Error('That card was already gone')
  const deleted: CloudDeckRecord = {
    ...record,
    status: 'deleted',
    updatedAt: nowIso(),
    deletedAt: nowIso(),
  }
  const pushed = await pushCollection<CloudDeckRecord>('deck_entries', [deleted])
  if (!pushed.accepted.some((r) => r.id === deleted.id)) {
    throw new Error('That card could not be removed')
  }
  forgetId(id)
  cacheDeckMutation(deleted)
  setSnapshot(snapshotFromCloud(records.filter((r) => r.id !== deleted.id)))
}

/** Mirror of review.py grade(): the interval this score would schedule. */
export function previewInterval(
  card: Pick<DeckCard, 'interval' | 'ease' | 'reps'>,
  score: number,
): number {
  if (score < 3) return 1
  const ease = Math.min(
    3.0,
    card.ease + (score === 5 ? 0.1 : 0) - (score === 3 ? 0.15 : 0),
  )
  const reps = card.reps || 0
  if (reps === 0) return 1
  if (reps === 1) return score >= 4 ? 3 : 2
  return Math.max(1, pyRound(card.interval * ease))
}

/** Python's round(): banker's rounding on exact halves. */
function pyRound(x: number): number {
  const f = Math.floor(x)
  const diff = x - f
  if (Math.abs(diff - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1
  return Math.round(x)
}

/* ————— due count for the TopBar badge ————— */

export function subscribeDue(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Undefined until the first successful load — the badge stays off. */
export function getDueCount(): number | undefined {
  return dueCount
}

export function useDeckDue(): number | undefined {
  return useSyncExternalStore(subscribeDue, getDueCount, getDueCount)
}

export function useDeckSnapshot(): DeckSnapshot | undefined {
  return useSyncExternalStore(
    subscribeDue,
    () => cachedSnapshot,
    () => cachedSnapshot,
  )
}
