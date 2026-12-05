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
const INDEX_KEY = `jeerag:chats:v${VERSION}`
const BODY_PREFIX = `jeerag:chat:v${VERSION}:`
const MAX_CHATS = 40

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

function bodyKey(id: string) {
  return `${BODY_PREFIX}${id}`
}

function storage(): Storage | null {
  try {
    const s = window.localStorage
    const probe = `${INDEX_KEY}:probe`
    s.setItem(probe, '1')
    s.removeItem(probe)
    return s
  } catch {
    return null
  }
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
 * Strip transient state before writing. An exchange still generating is
 * kept only if it already produced text, and is marked `stopped` — which
 * is what actually happened when the tab closed.
 */
export function persistableExchanges(exchanges: ExchangeData[]): ExchangeData[] {
  const out: ExchangeData[] = []
  for (const e of exchanges) {
    const hasVariant = e.variants.length > 0
    if (e.phase === 'running' || e.regenerating) {
      if (!hasVariant) continue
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
    const raw = s.getItem(INDEX_KEY)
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
  s.setItem(INDEX_KEY, JSON.stringify(index))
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
}

export function clearChats(): void {
  const s = storage()
  if (!s) return
  for (const c of listChats()) s.removeItem(bodyKey(c.id))
  s.removeItem(INDEX_KEY)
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
