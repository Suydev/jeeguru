import { chatAccountScope } from './chatStore'
import { recordAppError, type AppErrorWhere } from './errorLog'

export type CloudCollection =
  | 'chats'
  | 'exchanges'
  | 'generated_items'
  | 'deck_entries'
  | 'settings'

export interface CloudRecord<TPayload = unknown> {
  id: string
  payload: TPayload
  updatedAt: string
  deletedAt?: string | null
}

export interface ChatCloudRecord<TPayload = unknown> extends CloudRecord<TPayload> {
  title?: string | null
  createdAt?: string
}

export interface ExchangeCloudRecord<TPayload = unknown> extends CloudRecord<TPayload> {
  chatId: string
  seq: number
}

export interface GeneratedItemCloudRecord<TPayload = unknown>
  extends CloudRecord<TPayload> {
  exchangeId: string
  kind: string
}

export interface DeckEntryCloudRecord<TPayload = unknown> extends CloudRecord<TPayload> {
  status: string
}

export interface SettingsCloudRecord<TPayload = unknown> {
  id: 'settings'
  payload: TPayload
  updatedAt: string
}

export type SyncRecord<TPayload = unknown> =
  | ChatCloudRecord<TPayload>
  | ExchangeCloudRecord<TPayload>
  | GeneratedItemCloudRecord<TPayload>
  | DeckEntryCloudRecord<TPayload>
  | SettingsCloudRecord<TPayload>

export interface PullOptions {
  since?: string
  signal?: AbortSignal
}

export interface PullResult<TRecord extends SyncRecord = SyncRecord> {
  collection: CloudCollection
  serverNow: string
  records: TRecord[]
}

export interface PushResult<TRecord extends SyncRecord = SyncRecord> {
  collection: CloudCollection
  serverNow: string
  accepted: TRecord[]
}

export interface LocalImportPayload {
  chats?: ChatCloudRecord[]
  exchanges?: ExchangeCloudRecord[]
  generatedItems?: GeneratedItemCloudRecord[]
  deckEntries?: DeckEntryCloudRecord[]
  settings?: SettingsCloudRecord
}

export interface ImportResult {
  ok: boolean
  importedAt?: string
  counts?: Partial<Record<CloudCollection, number>>
  message?: string
}

export type RunStatus = 'running' | 'done' | 'failed'

export interface CloudRun<TRequest = unknown, TProgress = unknown, TResult = unknown> {
  id: string
  chatId?: string | null
  kind: string
  status: RunStatus
  request?: TRequest
  progress?: TProgress
  result?: TResult
  error?: string | null
  heartbeatAt: string
  createdAt: string
  finishedAt?: string | null
}

export interface RunReattachResult<TResult = unknown> {
  run: CloudRun<unknown, unknown, TResult>
  shouldReconnect: boolean
}

interface JsonError {
  message?: string
}

async function readJson<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T
  } catch {
    return null
  }
}

/** The error-log surface for a sync path: the collection names the
 *  student-facing surface it belongs to (deck entries are the Doubt
 *  Deck; everything chat-shaped is Chats). */
function syncSurface(path: string): { where: AppErrorWhere; what: string } {
  if (path.includes('deck_entries')) return { where: 'Doubt Deck', what: 'Deck sync' }
  if (path.includes('settings')) return { where: 'Settings', what: 'Settings sync' }
  return { where: 'Chats', what: 'Chat sync' }
}

/**
 * Every cloud sync failure funnels through requestJson, so this is
 * the one place non-model API failures get recorded (lib/errorLog):
 * network failures always, HTTP failures except 401/403 — a signed-out
 * or expired session is a state the callers handle, not an app error,
 * and logging it would drown the real failures. Recording never
 * changes what the caller sees: the same error still throws.
 */
async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { credentials: 'include', ...init })
  } catch (error) {
    const { where, what } = syncSurface(path)
    recordAppError(
      where,
      'api',
      `${what} failed: ${error instanceof Error ? error.message : 'network error'}`,
    )
    throw error
  }
  const body = await readJson<T & JsonError>(res)
  if (!res.ok) {
    if (res.status !== 401 && res.status !== 403) {
      const { where, what } = syncSurface(path)
      recordAppError(where, 'api', `${what} failed (${res.status})`)
    }
    throw new Error(body?.message ?? 'Cloud sync request failed.')
  }
  if (!body) throw new Error('Cloud sync returned an empty response.')
  return body
}

function collectionPath(collection: CloudCollection, since?: string) {
  const params = new URLSearchParams()
  if (since) params.set('since', since)
  const qs = params.toString()
  return `/api/sync/${collection}${qs ? `?${qs}` : ''}`
}

export async function pullCollection<TRecord extends SyncRecord>(
  collection: CloudCollection,
  options: PullOptions = {},
): Promise<PullResult<TRecord>> {
  return requestJson<PullResult<TRecord>>(collectionPath(collection, options.since), {
    signal: options.signal,
  })
}

export async function pushCollection<TRecord extends SyncRecord>(
  collection: CloudCollection,
  records: TRecord[],
): Promise<PushResult<TRecord>> {
  return requestJson<PushResult<TRecord>>(`/api/sync/${collection}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ records }),
  })
}

export async function importLocalStores(
  payload: LocalImportPayload,
): Promise<ImportResult> {
  return requestJson<ImportResult>('/api/sync/import', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

export async function readRun<TResult = unknown>(
  runId: string,
): Promise<CloudRun<unknown, unknown, TResult>> {
  return requestJson<CloudRun<unknown, unknown, TResult>>(
    `/api/runs/${encodeURIComponent(runId)}`,
  )
}

export async function reattachRun<TResult = unknown>(
  runId: string,
): Promise<RunReattachResult<TResult>> {
  const run = await readRun<TResult>(runId)
  return { run, shouldReconnect: run.status === 'running' }
}

export function rememberActiveRun(runId: string) {
  try {
    localStorage.setItem('jeeguru:active-run:v1', runId)
  } catch {
    return
  }
}

export function forgetActiveRun() {
  try {
    localStorage.removeItem('jeeguru:active-run:v1')
  } catch {
    return
  }
}

export function readRememberedRunId(): string | null {
  try {
    return localStorage.getItem('jeeguru:active-run:v1')
  } catch {
    return null
  }
}

/** Settings record cache (2026-12-12 egress fix): the settings payload
 *  (concept memory + saved sheets, up to ~20 KB) used to be downloaded
 *  in full before every push and on every pull. Now the last seen
 *  payload + its updatedAt are cached on-device; pulls ask only for
 *  rows newer than that (unchanged = empty reply), and a push patches
 *  one key onto the cached payload after the same cheap check, so
 *  other keys from another device still survive. */
const SETTINGS_CACHE_KEY = 'jeeguru:settings-cache:v1'

interface SettingsCache {
  payload: Record<string, unknown>
  updatedAt: string
}

function loadSettingsCache(): SettingsCache | null {
  try {
    const raw = JSON.parse(
      localStorage.getItem(`${SETTINGS_CACHE_KEY}:${chatAccountScope() ?? 'local'}`) ?? 'null',
    ) as SettingsCache | null
    return raw && typeof raw.updatedAt === 'string' && raw.payload
      ? raw
      : null
  } catch {
    return null
  }
}

function saveSettingsCache(cache: SettingsCache) {
  try {
    localStorage.setItem(`${SETTINGS_CACHE_KEY}:${chatAccountScope() ?? 'local'}`, JSON.stringify(cache))
  } catch {
    return
  }
}

/** Current settings payload, downloading it only when it changed. */
export async function pullSettingsPayload(): Promise<Record<
  string,
  unknown
> | null> {
  const cache = loadSettingsCache()
  const pulled = await pullCollection<
    SettingsCloudRecord<Record<string, unknown>>
  >('settings', cache ? { since: cache.updatedAt } : {})
  const rec = pulled.records.find((r) => r.id === 'settings')
  if (rec?.payload && typeof rec.payload === 'object') {
    saveSettingsCache({ payload: rec.payload, updatedAt: rec.updatedAt })
    return rec.payload
  }
  return cache?.payload ?? null
}

/** Patch one key of the settings payload without a full download. */
export async function pushSettingsKey(
  key: string,
  value: unknown,
): Promise<void> {
  let payload: Record<string, unknown> = {}
  try {
    payload = { ...((await pullSettingsPayload()) ?? {}) }
  } catch {
    payload = { ...(loadSettingsCache()?.payload ?? {}) }
  }
  payload[key] = value
  const updatedAt = new Date().toISOString()
  await pushCollection('settings', [{ id: 'settings', payload, updatedAt }])
  saveSettingsCache({ payload, updatedAt })
}
