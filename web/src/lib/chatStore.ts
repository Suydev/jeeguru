import type { ExchangeData } from '@/lib/exchange'

/**
 * Chat persistence on this device. One index record lists the chats;
 * each chat body lives under its own key so opening one chat never
 * deserialises the rest, and a quota failure can evict the oldest
 * bodies without losing the index.
 *
 * Nothing here invents content: a chat is only written once it holds at
 * least one real exchange, and an exchange is only written once it has a
 * completed variant or a terminal phase.
 */

const VERSION = 2
/** The pre-fix keys: also the signed-out scratch scope after this change. */
const LEGACY_INDEX_KEY = `jeeguru:chats:v${VERSION}`
const LEGACY_BODY_PREFIX = `jeeguru:chat:v${VERSION}:`
const MAX_CHATS = 40

/**
 * Chat storage is per account — every other local store on this device
 * (notebook, pinned chats, deck registry, drill state, daily challenge,
 * missed cards, concept cards) already scopes its keys by account, and
 * the chat store was the one that did not: two accounts signing in on
 * one device shared one index, so the second account inherited the
 * first's chats locally and the sign-in import uploaded them into its
 * cloud. A signed-in account reads only `jeeguru:chats:v2:<accountId>`;
 * the bare legacy keys are the signed-out scratch scope.
 */
let accountScope: string | null = null

const listeners = new Set<() => void>()

/** The storage key the current scope's index lives under. */
export function chatIndexKey(): string {
  return accountScope ? `${LEGACY_INDEX_KEY}:${accountScope}` : LEGACY_INDEX_KEY
}

/** The account these keys address, or null for the signed-out scratch. */
export function chatAccountScope(): string | null {
  return accountScope
}

function bodyKey(id: string) {
  return accountScope
    ? `${LEGACY_BODY_PREFIX}${accountScope}:${id}`
    : `${LEGACY_BODY_PREFIX}${id}`
}

function emitChatsChanged() {
  for (const l of listeners) l()
}

/** Refresh every mounted chat list when the store changes under it —
 *  a sign-in sync landing after the shell mounted, a delete from
 *  another device, a write from another tab. */
export function subscribeChats(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Point the store at an account (or back at the signed-out scratch when
 * the id is null). Called from the shell whenever the session changes,
 * exactly like the other stores' configure* calls.
 *
 * Signing in adopts whatever this device saved while signed out: the
 * scratch scope is this profile's own work, and the move empties it, so
 * each batch is adopted exactly once, by whoever signs in next. (A
 * shared device's signed-out work therefore follows the next sign-in —
 * the same trade the Doubt Deck accepted for its signed-out cards.)
 */
export function configureAccountChats(accountId: string | null): void {
  const next = accountId && accountId.trim() ? accountId.trim() : null
  if (next === accountScope) return
  accountScope = next
  if (next !== null) adoptSignedOutChats()
  emitChatsChanged()
}

function adoptSignedOutChats(): void {
  const s = storage()
  if (!s || !accountScope) return
  let legacy: ChatSummary[]
  try {
    const raw = s.getItem(LEGACY_INDEX_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return
    legacy = (parsed as ChatSummary[]).filter(
      (c) => c && typeof c.id === 'string' && typeof c.title === 'string',
    )
  } catch {
    return
  }
  if (legacy.length === 0) return
  const mine = new Set(listChats().map((c) => c.id))
  let moved = 0
  const movedIds = new Set<string>()
  for (const summary of legacy) {
    if (mine.has(summary.id)) {
      // Already in this account's scope (same id, so the same chat):
      // the scratch body is a stale duplicate — drop it with the entry.
      try {
        s.removeItem(`${LEGACY_BODY_PREFIX}${summary.id}`)
      } catch {
        /* the duplicate body stays orphaned and unread */
      }
      movedIds.add(summary.id)
      continue
    }
    try {
      const body = s.getItem(`${LEGACY_BODY_PREFIX}${summary.id}`)
      if (body === null) continue
      s.setItem(bodyKey(summary.id), body)
      s.removeItem(`${LEGACY_BODY_PREFIX}${summary.id}`)
      movedIds.add(summary.id)
      moved += 1
    } catch {
      continue
    }
  }
  if (moved > 0) {
    const index = listChats()
    for (const summary of legacy) {
      if (mine.has(summary.id)) continue
      if (!index.some((c) => c.id === summary.id)) index.unshift(summary)
    }
    try {
      s.setItem(chatIndexKey(), JSON.stringify(index))
    } catch {
      /* quota: the bodies moved; the next sync re-reads them */
    }
  }
  // Drop the adopted entries from the scratch index; anything that
  // could not move (a body missing after a crash between its writes)
  // stays behind rather than being deleted unseen.
  const leftover = legacy.filter((c) => !mine.has(c.id) && !movedIds.has(c.id))
  try {
    if (leftover.length === 0) s.removeItem(LEGACY_INDEX_KEY)
    else s.setItem(LEGACY_INDEX_KEY, JSON.stringify(leftover))
  } catch {
    /* the scratch index keeps its leftovers */
  }
}

export interface ChatSummary {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  exchangeCount: number
  /** composer settings of the last exchange, e.g. 'Adaptive · Notes + PYQ' */
  settingsLabel: string
}

export interface StoredChat extends ChatSummary {
  exchanges: ExchangeData[]
}

export type WriteResult =
  | { ok: true; evicted: number }
  | { ok: false; reason: 'quota' | 'unavailable' }

function storage(): Storage | null {
  try {
    const s = window.localStorage
    const probe = `${chatIndexKey()}:probe`
    s.setItem(probe, '1')
    s.removeItem(probe)
    return s
  } catch {
    return null
  }
}

/**
 * Cross-tab sync, mirroring the Notebook store: the browser fires a
 * `storage` event in every OTHER tab when one tab writes the index, so a
 * second tab's Past chats refreshes instead of going stale until a reload.
 * Same-tab writes never fire the event — they go through emitChatsChanged
 * below. Only the index key is watched: every write/delete/clear touches
 * it, so a body-only change cannot desync the list.
 */
function handleStorageEvent(e: { key: string | null }): void {
  if (e.key !== null && e.key !== chatIndexKey()) return
  emitChatsChanged()
}

if (
  typeof window !== 'undefined' &&
  typeof window.addEventListener === 'function'
) {
  window.addEventListener('storage', handleStorageEvent)
}

export function makeChatId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

/** First question, trimmed to a readable row title. Never generated prose. */
export function titleFor(exchanges: ExchangeData[]): string {
  const first = exchanges.find((e) => e.question.trim().length > 0)
  if (!first) return 'Untitled chat'
  const q = first.question.trim().replace(/\s+/g, ' ')
  return q.length > 72 ? `${q.slice(0, 71)}…` : q
}

/**
 * Strip transient state before writing. An exchange still generating
 * is marked `stopped` — which is what actually happened when the tab
 * closed. The question itself is ALWAYS kept, even with no answer
 * text yet: losing the student's half-asked question on a reload is
 * exactly the frustration this prevents; the stopped card offers
 * Try once more.
 */
export function persistableExchanges(exchanges: ExchangeData[]): ExchangeData[] {
  const out: ExchangeData[] = []
  for (const e of exchanges) {
    if (e.phase === 'running' || e.regenerating) {
      out.push({
        ...e,
        phase: 'stopped',
        regenerating: false,
        liveText: '',
        statusText: '',
      })
      continue
    }
    out.push({ ...e, regenerating: false, liveText: '', statusText: '' })
  }
  return out
}

export function listChats(): ChatSummary[] {
  const s = storage()
  if (!s) return []
  try {
    const raw = s.getItem(chatIndexKey())
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return (parsed as ChatSummary[])
      .filter(
        (c) =>
          c &&
          typeof c.id === 'string' &&
          typeof c.title === 'string' &&
          typeof c.updatedAt === 'number',
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

function writeIndex(s: Storage, index: ChatSummary[]) {
  s.setItem(chatIndexKey(), JSON.stringify(index))
}

export function readChat(id: string): StoredChat | null {
  const s = storage()
  if (!s) return null
  try {
    const raw = s.getItem(bodyKey(id))
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredChat
    if (!parsed || !Array.isArray(parsed.exchanges)) return null
    return parsed
  } catch {
    return null
  }
}

export function deleteChat(id: string): void {
  const s = storage()
  if (!s) return
  s.removeItem(bodyKey(id))
  writeIndex(
    s,
    listChats().filter((c) => c.id !== id),
  )
  emitChatsChanged()
}

export function clearChats(): void {
  const s = storage()
  if (!s) return
  for (const c of listChats()) s.removeItem(bodyKey(c.id))
  s.removeItem(chatIndexKey())
  emitChatsChanged()
}

/**
 * Write (or update) one chat. Returns how many older chats had to be
 * evicted to make room, so the UI can say so out loud instead of
 * silently losing history.
 */
export function writeChat(chat: StoredChat): WriteResult {
  const s = storage()
  if (!s) return { ok: false, reason: 'unavailable' }

  const summary: ChatSummary = {
    id: chat.id,
    title: chat.title,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
    exchangeCount: chat.exchanges.length,
    settingsLabel: chat.settingsLabel,
  }

  let index = listChats().filter((c) => c.id !== chat.id)
  index.unshift(summary)

  let evicted = 0
  while (index.length > MAX_CHATS) {
    const oldest = index.pop()
    if (!oldest) break
    s.removeItem(bodyKey(oldest.id))
    evicted += 1
  }

  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      s.setItem(bodyKey(chat.id), JSON.stringify(chat))
      writeIndex(s, index)
      emitChatsChanged()
      return { ok: true, evicted }
    } catch {
      // Quota: drop the oldest body that is not the chat being written.
      const victim = [...index].reverse().find((c) => c.id !== chat.id)
      if (!victim) return { ok: false, reason: 'quota' }
      s.removeItem(bodyKey(victim.id))
      index = index.filter((c) => c.id !== victim.id)
      evicted += 1
    }
  }

  return { ok: false, reason: 'quota' }
}
