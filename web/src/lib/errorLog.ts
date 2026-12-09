/**
 * On-device log of real model-call failures, shown in Settings → Model.
 *
 * The student-facing error lines stay friendly ("The teacher can't be
 * reached right now…"); this log keeps what actually happened — the
 * provider's own error text and HTTP status when there is one, or the
 * plain failure kind (stream ended early, timeout, empty answer) when
 * there isn't — so the real reason is one tap away instead of lost.
 *
 * Every recorded error is ALSO queued for upload to the server copy
 * (POST /api/error-logs, migration 0007), where the failures survive
 * the device and can be reviewed in bulk when hunting the bugs behind
 * them. The upload is fire-and-forget: it flushes when an error is
 * recorded, when the app starts, when the tab hides and when the
 * connection returns; offline it simply stays queued. Nothing about
 * the upload is ever shown to the student, and a failed upload never
 * retries hot and never touches the flow that failed.
 *
 * Every function is wrapped so recording can never break or slow the
 * flow that failed: a logging failure is silent by design.
 */

export type ModelErrorWhere = 'Ask' | 'Walk' | 'Your model'

export interface ModelErrorEntry {
  /** Epoch milliseconds. */
  at: number
  where: ModelErrorWhere
  /** Model + provider label in use, e.g. "deepseek-v4.1-flash-free (opencode2api-peach.vercel.app)" or "jeerag free model". */
  model: string
  /** The real error text, as it reached the app. */
  message: string
}

/** Extra context a call site may hand over when it already holds it:
 *  the chat the failure belongs to (an id reference only — chats are
 *  stored server-side in full), the ask mode, the question's LENGTH
 *  (never its text), an HTTP status it knows exactly. */
export interface ModelErrorExtra {
  chatId?: string
  mode?: string
  questionLength?: number
  status?: number
}

const KEY = 'jeerag:model-errors:v1'
const MAX_ENTRIES = 10

/** Fired on window whenever the log changes, so an open Settings
 *  section refreshes itself instead of polling. */
export const MODEL_ERRORS_CHANGED = 'jeerag:model-errors-changed'

function notifyChanged(): void {
  try {
    window.dispatchEvent(new Event(MODEL_ERRORS_CHANGED))
  } catch {
    /* silent by design */
  }
}

export function loadModelErrors(): ModelErrorEntry[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (e): e is ModelErrorEntry =>
        !!e && typeof e === 'object' &&
        typeof (e as ModelErrorEntry).at === 'number' &&
        typeof (e as ModelErrorEntry).message === 'string',
    ).slice(0, MAX_ENTRIES)
  } catch {
    return []
  }
}

export function recordModelError(
  where: ModelErrorWhere,
  model: string,
  message: string,
  extra?: ModelErrorExtra,
): void {
  try {
    const entry: ModelErrorEntry = {
      at: Date.now(),
      where,
      model: model || 'unknown model',
      message: (message || 'Unknown error').slice(0, 600),
    }
    localStorage.setItem(KEY, JSON.stringify([entry, ...loadModelErrors()].slice(0, MAX_ENTRIES)))
    notifyChanged()
    enqueueUpload(entry, extra)
  } catch {
    /* recording must never break the main flow */
  }
}

export function clearModelErrors(): void {
  try {
    localStorage.removeItem(KEY)
    // Clearing the visible log also drops what has not uploaded yet —
    // the student's "clear" means the whole log, not just the view.
    localStorage.removeItem(UPLOAD_KEY)
    notifyChanged()
  } catch {
    /* silent by design */
  }
}

/** Where + model label for a failure, from the BYO config in force. */
export function currentModelLabel(
  loadProvider: () => { baseUrl: string; model: string } | null,
): { where: ModelErrorWhere; model: string } {
  try {
    const cfg = loadProvider()
    if (cfg) {
      let host = cfg.baseUrl
      try { host = new URL(cfg.baseUrl).host } catch { /* keep the raw base URL */ }
      return { where: 'Your model', model: `${cfg.model} (${host})` }
    }
  } catch {
    /* fall through to the default label */
  }
  return { where: 'Ask', model: 'jeerag free model' }
}

// --- the server copy: an upload queue --------------------------------------
//
// One queue entry per recorded error, in record order, capped at
// MAX_QUEUE with the oldest dropped. An entry leaves the queue only
// when the server accepts the flush that carried it; anything else
// (offline, signed out, server down) leaves it queued for the next
// trigger. There is no timer and no retry loop: flushes happen on
// record, on app start, on tab-hide and on reconnect — real events,
// never a hot spin.

const UPLOAD_KEY = 'jeerag:model-error-uploads:v1'
const MAX_QUEUE = 50

type UploadSurface = 'ask' | 'walk' | 'byo'

interface ModelErrorUpload {
  dedupeKey: string
  at: number
  surface: UploadSurface
  model: string
  providerHost: string
  mode: string
  errorText: string
  status: number | null
  context: Record<string, unknown>
}

declare const __JEERAG_BUILD__: string | undefined

function buildStamp(): string {
  try {
    return typeof __JEERAG_BUILD__ !== 'undefined' && __JEERAG_BUILD__
      ? __JEERAG_BUILD__
      : 'dev'
  } catch {
    return 'dev'
  }
}

function newDedupeKey(): string {
  try {
    const uuid = (crypto as Crypto | undefined)?.randomUUID?.()
    if (uuid) return `me-${uuid}`
  } catch { /* older engines: fall through to the timestamp key */ }
  return `me-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** The Settings model label -> (model, host, byo, kind). The labels
 *  are built in exactly three shapes: "jeerag free model",
 *  "model-id (host)", and for the model-list fetch "host (model
 *  list)". Anything unrecognised is kept whole as the model. */
function parseModelLabel(
  where: ModelErrorWhere,
  label: string,
): { model: string; host: string; byo: boolean; kind?: string } {
  if (label === 'jeerag free model') {
    return { model: label, host: '', byo: false }
  }
  const match = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(label)
  if (match) {
    if (match[2] === 'model list') {
      return { model: '', host: match[1], byo: true, kind: 'fetch-models' }
    }
    return { model: match[1], host: match[2], byo: true }
  }
  return { model: label, host: '', byo: where === 'Your model' }
}

/** Best-effort HTTP status out of the provider's own wording. */
function parseStatus(message: string): number | null {
  const explicit = /(?:HTTP|status(?:\s*code)?)\s*:?\s*([1-5]\d{2})\b/i.exec(message)
  const leading = /^([1-5]\d{2})\b/.exec(message.trim())
  const raw = explicit?.[1] ?? leading?.[1]
  if (!raw) return null
  const status = Number(raw)
  return status >= 100 && status <= 599 ? status : null
}

/** The failure kind, from the message's own shape — the grouping the
 *  daily review counts by, beside the surface. */
function classifyKind(message: string): string {
  const text = message.toLowerCase()
  if (
    text.includes('failed to fetch') ||
    text.includes('error decoding response body') ||
    text.includes('networkerror') ||
    text.includes('load failed') ||
    text.includes('fetch failed')
  ) return 'transport'
  if (text.includes('timed out') || text.includes('timeout')) return 'timeout'
  if (text.includes('empty answer')) return 'empty'
  if (text.includes('stream ended')) return 'stream-ended'
  return 'provider'
}

function loadQueue(): ModelErrorUpload[] {
  try {
    const raw = localStorage.getItem(UPLOAD_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (e): e is ModelErrorUpload =>
        !!e && typeof e === 'object' &&
        typeof (e as ModelErrorUpload).dedupeKey === 'string' &&
        typeof (e as ModelErrorUpload).errorText === 'string',
    ).slice(-MAX_QUEUE)
  } catch {
    return []
  }
}

function saveQueue(queue: ModelErrorUpload[]): void {
  try {
    if (queue.length) localStorage.setItem(UPLOAD_KEY, JSON.stringify(queue))
    else localStorage.removeItem(UPLOAD_KEY)
  } catch {
    /* a full/blocked store just means this device keeps no queue */
  }
}

let flushInFlight = false
let listenersArmed = false

function armFlushListeners(): void {
  if (listenersArmed) return
  listenersArmed = true
  try {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void flushUploads()
    })
    window.addEventListener('pagehide', () => void flushUploads())
    window.addEventListener('online', () => void flushUploads())
  } catch {
    /* no window (tests): the record + start triggers still apply */
  }
}

/** Send the whole queue once. Entries the server accepted leave the
 *  queue; on any failure everything stays for the next trigger. */
export async function flushUploads(): Promise<void> {
  if (flushInFlight) return
  const queue = loadQueue()
  if (!queue.length) return
  flushInFlight = true
  try {
    const response = await fetch('/api/error-logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries: queue.slice(0, 10) }),
      keepalive: true,
      cache: 'no-store',
    })
    if (response.ok) {
      const sent = new Set(queue.slice(0, 10).map((e) => e.dedupeKey))
      saveQueue(loadQueue().filter((e) => !sent.has(e.dedupeKey)))
    }
  } catch {
    /* offline or signed out: the queue keeps the entries */
  } finally {
    flushInFlight = false
  }
}

function enqueueUpload(entry: ModelErrorEntry, extra?: ModelErrorExtra): void {
  try {
    const label = parseModelLabel(entry.where, entry.model)
    const context: Record<string, unknown> = {
      build: buildStamp(),
      kind: label.kind ?? classifyKind(entry.message),
      where: entry.where,
      byo: label.byo,
    }
    try {
      const width = window.innerWidth || 0
      if (width) {
        context.width = width
        context.device = width < 768 ? 'phone' : 'desktop'
      }
    } catch { /* no window: device context is simply absent */ }
    if (extra?.chatId) context.chatId = extra.chatId
    if (typeof extra?.questionLength === 'number') {
      context.questionLength = extra.questionLength
    }
    const upload: ModelErrorUpload = {
      dedupeKey: newDedupeKey(),
      at: entry.at,
      surface: entry.where === 'Walk' ? 'walk' : entry.where === 'Your model' ? 'byo' : 'ask',
      model: label.model,
      providerHost: label.host,
      mode: extra?.mode ?? '',
      errorText: entry.message,
      status: extra?.status ?? parseStatus(entry.message),
      context,
    }
    saveQueue([...loadQueue(), upload].slice(-MAX_QUEUE))
    armFlushListeners()
    void flushUploads()
  } catch {
    /* queueing must never break the main flow either */
  }
}

// App start: this module loads with the signed-in app, so a queue left
// by a previous session gets its first flush attempt now.
try {
  armFlushListeners()
  void flushUploads()
} catch {
  /* silent by design */
}
