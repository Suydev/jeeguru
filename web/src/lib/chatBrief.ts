/**
 * Browser-owned chat compaction (see jeeguru/compaction.py for the
 * server half and the anti-double-compaction rule).
 *
 * The pattern (NextChat's summary buffer, hardened Cline-style):
 * the newest RECENT_MESSAGES turns always travel verbatim; everything
 * older is folded — at IDLE time, never on the student's ask path —
 * into a small structured brief by ONE lane call through
 * POST /api/chats/brief. The brief + a verbatim pinned-facts list live
 * on-device in IndexedDB, one record per chat, tagged with how many
 * leading history messages they cover (`coveredThrough`). A send is:
 * brief + pinned + uncovered turns + the new question, and the
 * `history_brief_upto` marker tells the server those covered turns are
 * already compacted so it never squeezes them again.
 *
 * The stored chat (Supabase / local-first store) is NEVER touched —
 * a brief is a replaceable sending aid and can be deleted and rebuilt
 * from the full chat at any time. If the fold call fails (lane down),
 * nothing breaks: the chat simply sends uncompacted and the fold is
 * retried at a later idle moment.
 *
 * Size accounting is a plain character count over the newly-old chunk
 * only — no tokenizer download (the teacher is a DeepSeek-family
 * model; an OpenAI tokenizer would still be an estimate, at ~1 MB).
 * The constants mirror the server config defaults
 * (history_recent_messages / history_compact_min_chars /
 * history_sent_max_chars in jeeguru/config.py).
 */
import { loadProviderConfig } from './api'

export interface BriefTurn {
  role: 'user' | 'assistant'
  content: string
}

interface BriefRecord {
  chatId: string
  coveredThrough: number
  /** Hash of the last covered message — a history edit/regenerate
   *  that changes a covered turn invalidates the brief. */
  coverHash: string
  brief: string
  pinned: string[]
  version: number
  updatedAt: number
}

export interface BriefSend {
  /** History to send: only the turns the brief does not cover. */
  history: BriefTurn[]
  history_brief?: string
  history_pinned?: string[]
  history_brief_upto?: number
}

const BRIEF_VERSION = 1
const RECENT_MESSAGES = 6
/** Fold only once the newly-old chunk is at least this big — the
 *  minimum-gap rule that stops squeeze-loops from eating the chat
 *  (and the lane) one small fold at a time. */
const MIN_FOLD_CHARS = 4000
/** If no brief exists yet and the history is enormous, cap what one
 *  send carries (oldest-first truncation — the documented fallback);
 *  the fold, once it lands, replaces this blunt cut with a real brief. */
const MAX_TAIL_MESSAGES = 40

const DB_NAME = 'jeeguru-briefs'
const STORE = 'briefs'

// --- tiny IndexedDB layer (mirrors lib/tts.ts's audio cache) ---------------

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE, { keyPath: 'chatId' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

async function idbGet(chatId: string): Promise<BriefRecord | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const get = db.transaction(STORE, 'readonly').objectStore(STORE).get(chatId)
      get.onsuccess = () => resolve((get.result as BriefRecord) ?? null)
      get.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function idbPut(rec: BriefRecord): Promise<void> {
  const db = await openDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(rec)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

// --- helpers -----------------------------------------------------------------

function hashText(text: string): string {
  // FNV-1a — a change detector for covered turns, not a security hash.
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

function coverHashOf(history: BriefTurn[], coveredThrough: number): string {
  if (coveredThrough <= 0) return ''
  const last = history[coveredThrough - 1]
  return last ? hashText(`${last.role}::${last.content}`) : ''
}

function charsOf(turns: BriefTurn[]): number {
  let n = 0
  for (const t of turns) n += t.content.length
  return n
}

let persistTried = false

/** One-time ask for persistent storage (shared origin-level grant —
 *  the same ask lib/tts.ts makes for the audio cache). */
export function ensurePersistentStorage(): void {
  if (persistTried) return
  persistTried = true
  try {
    const s = navigator.storage
    if (s && typeof s.persist === 'function' && typeof s.persisted === 'function') {
      void s
        .persisted()
        .then((already) => (already ? undefined : s.persist()))
        .catch(() => undefined)
    }
  } catch {
    /* storage API unavailable: briefs still work, just evictable */
  }
}

type IdleCallback = (deadline: { timeRemaining: () => number }) => void

function onIdle(cb: IdleCallback): void {
  const ric = (window as unknown as {
    requestIdleCallback?: (fn: IdleCallback, opts?: { timeout: number }) => void
  }).requestIdleCallback
  if (typeof ric === 'function') ric(cb, { timeout: 4000 })
  else setTimeout(() => cb({ timeRemaining: () => 50 }), 600)
}

// --- the fold (one small lane call, browser-initiated) ------------------------

const folding = new Set<string>()

async function foldNow(chatId: string, history: BriefTurn[]): Promise<void> {
  if (folding.has(chatId)) return
  const rec = await idbGet(chatId)
  const covered = rec && rec.version === BRIEF_VERSION ? rec.coveredThrough : 0
  if (covered > 0 && rec && coverHashOf(history, covered) !== rec.coverHash) {
    // A covered turn changed (edit/regenerate): the brief no longer
    // describes this chat. Drop it and rebuild from the full text.
    await idbPut({
      chatId, coveredThrough: 0, coverHash: '', brief: '', pinned: [],
      version: BRIEF_VERSION, updatedAt: Date.now(),
    })
    return foldNow(chatId, history)
  }
  const chunk = history.slice(covered, history.length - RECENT_MESSAGES)
  if (chunk.length === 0 || charsOf(chunk) < MIN_FOLD_CHARS) return
  folding.add(chatId)
  try {
    const res = await fetch('/api/chats/brief', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        turns: chunk,
        brief: rec?.brief ?? '',
        pinned: rec?.pinned ?? [],
        provider: loadProviderConfig() ?? undefined,
      }),
      cache: 'no-store',
    })
    if (!res.ok) return // lane down / 429: retry at a later idle moment
    const body = (await res.json().catch(() => ({}))) as {
      brief?: string
      pinned?: string[]
    }
    if (!body.brief) return
    const newCovered = covered + chunk.length
    await idbPut({
      chatId,
      coveredThrough: newCovered,
      coverHash: coverHashOf(history, newCovered),
      brief: body.brief,
      pinned: Array.isArray(body.pinned) ? body.pinned : (rec?.pinned ?? []),
      version: BRIEF_VERSION,
      updatedAt: Date.now(),
    })
  } catch {
    /* offline or lane down: the chat keeps working uncompacted */
  } finally {
    folding.delete(chatId)
  }
}

/**
 * Schedule a background fold if the uncovered-old chunk has grown past
 * the minimum gap. Fire-and-forget: runs at idle, and again when the
 * tab is hidden (the last reliable moment on mobile). Never awaited by
 * the ask path.
 */
export function scheduleFold(chatId: string, history: BriefTurn[]): void {
  if (!chatId || history.length <= RECENT_MESSAGES) return
  ensurePersistentStorage()
  onIdle(() => void foldNow(chatId, history))
  const onHidden = () => {
    if (document.visibilityState === 'hidden') void foldNow(chatId, history)
  }
  document.addEventListener('visibilitychange', onHidden, { once: true })
}

/**
 * Assemble what an ask sends: the cached brief (when it still matches
 * this history) + only the uncovered turns; otherwise the plain
 * history (capped as the documented fallback). Reads IndexedDB only —
 * never waits on the network, so the student's ask is never blocked
 * on compaction.
 */
export async function attachBrief(
  chatId: string,
  history: BriefTurn[],
): Promise<BriefSend> {
  scheduleFold(chatId, history)
  const rec = chatId ? await idbGet(chatId) : null
  if (
    rec &&
    rec.version === BRIEF_VERSION &&
    rec.brief &&
    rec.coveredThrough > 0 &&
    rec.coveredThrough <= history.length &&
    coverHashOf(history, rec.coveredThrough) === rec.coverHash
  ) {
    return {
      history: history.slice(rec.coveredThrough),
      history_brief: rec.brief,
      history_pinned: rec.pinned,
      history_brief_upto: rec.coveredThrough,
    }
  }
  if (history.length > MAX_TAIL_MESSAGES) {
    return { history: history.slice(history.length - MAX_TAIL_MESSAGES) }
  }
  return { history }
}
