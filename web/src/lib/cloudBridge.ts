/**
 * TRACK-8 cloud bridge for chats: keeps the local chat store
 * (lib/chatStore) and the Supabase cloud store in step for a signed-in
 * account, through lib/cloudSync's API client.
 *
 * Shape mapping: a local StoredChat becomes one cloud `chats` record
 * (title + timestamps) plus one `exchanges` record per exchange, whose
 * payload is the ExchangeData itself — generated items (walks) ride
 * inside their exchange, attached to the chat, stored once. Exchange
 * ids are `${chatId}:${exchange.id}` with seq = the numeric id.
 *
 * Rules: cloud wins by updatedAt on sign-in pull; local changes push
 * debounced with a per-chat watermark; deletes push a tombstone.
 * Every failure is silent by design — the local store is always the
 * working copy, the cloud is its backup and second-device mirror.
 */
import {
  chatAccountScope,
  deleteChat,
  listChats,
  readChat,
  writeChat,
  type StoredChat,
} from '@/lib/chatStore'
import type { ExchangeData } from '@/lib/exchange'
import {
  importLocalStores,
  pullCollection,
  pushCollection,
  type ChatCloudRecord,
  type ExchangeCloudRecord,
} from '@/lib/cloudSync'

const WATERMARK_BASE = 'jeeguru:cloud-push:v1'

/** The push watermark is per account, like the chat keys: a global one
 *  would carry the first account's pushed ids (and its tombstones) into
 *  the second account's push pass on a shared device. */
function watermarkKey(): string {
  const scope = chatAccountScope()
  return scope ? `${WATERMARK_BASE}:${scope}` : WATERMARK_BASE
}

function loadWatermark(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(watermarkKey()) ?? '{}') as Record<
      string,
      number
    >
  } catch {
    return {}
  }
}

function saveWatermark(mark: Record<string, number>) {
  try {
    localStorage.setItem(watermarkKey(), JSON.stringify(mark))
  } catch {
    return
  }
}

const PULL_MARK_BASE = 'jeeguru:cloud-pull:v1'
const EXCHANGE_HASH_BASE = 'jeeguru:cloud-exchange-hash:v1'

function scopedKey(base: string): string {
  const scope = chatAccountScope()
  return scope ? `${base}:${scope}` : base
}

/** Server time of the last successful pull: the next pull asks only
 *  for rows changed after it (2026-12-12 egress fix — before, every
 *  app load downloaded every chat and exchange again). */
function loadPullMark(): string | null {
  try {
    return localStorage.getItem(scopedKey(PULL_MARK_BASE))
  } catch {
    return null
  }
}

function savePullMark(serverNow: string) {
  try {
    localStorage.setItem(scopedKey(PULL_MARK_BASE), serverNow)
  } catch {
    return
  }
}

/** Hash of each exchange payload as last pushed, so a changed chat
 *  re-pushes only the exchanges that actually changed. */
function loadExchangeHashes(): Record<string, string> {
  try {
    return JSON.parse(
      localStorage.getItem(scopedKey(EXCHANGE_HASH_BASE)) ?? '{}',
    ) as Record<string, string>
  } catch {
    return {}
  }
}

function saveExchangeHashes(hashes: Record<string, string>) {
  try {
    localStorage.setItem(scopedKey(EXCHANGE_HASH_BASE), JSON.stringify(hashes))
  } catch {
    return
  }
}

function hashPayload(value: unknown): string {
  const text = JSON.stringify(value) ?? ''
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `${text.length}:${(h >>> 0).toString(36)}`
}

const iso = (ms: number) => new Date(ms).toISOString()
const ms = (isoText: string) => {
  const t = Date.parse(isoText)
  return Number.isFinite(t) ? t : 0
}

function chatRecord(chat: StoredChat): ChatCloudRecord {
  return {
    id: chat.id,
    payload: null,
    title: chat.title,
    createdAt: iso(chat.createdAt),
    updatedAt: iso(chat.updatedAt),
    deletedAt: null,
  }
}

function exchangeRecords(chat: StoredChat): ExchangeCloudRecord<ExchangeData>[] {
  return chat.exchanges.map((e) => ({
    id: `${chat.id}:${e.id}`,
    chatId: chat.id,
    seq: e.id,
    payload: e,
    updatedAt: iso(chat.updatedAt),
  }))
}

async function pushChat(
  chat: StoredChat,
  hashes: Record<string, string>,
): Promise<void> {
  await pushCollection('chats', [chatRecord(chat)])
  const changed = exchangeRecords(chat).filter(
    (rec) => hashes[rec.id] !== hashPayload(rec.payload),
  )
  for (let i = 0; i < changed.length; i += 100) {
    await pushCollection('exchanges', changed.slice(i, i + 100))
  }
  for (const rec of changed) hashes[rec.id] = hashPayload(rec.payload)
}

/** Push every local chat that changed since its watermark, plus a
 *  tombstone for every watermarked chat that no longer exists locally. */
export async function pushLocalChats(): Promise<void> {
  const mark = loadWatermark()
  const hashes = loadExchangeHashes()
  const summaries = listChats()
  const live = new Set(summaries.map((c) => c.id))
  for (const summary of summaries) {
    if ((mark[summary.id] ?? 0) >= summary.updatedAt) {
      // Already pushed before hash tracking existed: seed hashes from
      // the local copy instead of re-uploading everything once.
      const chat = readChat(summary.id)
      if (chat) {
        for (const rec of exchangeRecords(chat)) {
          hashes[rec.id] ??= hashPayload(rec.payload)
        }
      }
      continue
    }
    const chat = readChat(summary.id)
    if (!chat) continue
    try {
      await pushChat(chat, hashes)
      mark[summary.id] = summary.updatedAt
    } catch {
      // offline or signed out: the watermark stays, next pass retries
    }
  }
  for (const id of Object.keys(mark)) {
    if (live.has(id)) continue
    try {
      await pushCollection('chats', [
        {
          id,
          payload: null,
          title: null,
          updatedAt: new Date().toISOString(),
          deletedAt: new Date().toISOString(),
        },
      ])
      delete mark[id]
    } catch {
      // keep the watermark so the tombstone is retried
    }
  }
  saveExchangeHashes(hashes)
  saveWatermark(mark)
}

/**
 * Sign-in sync: pull the cloud copies, merge them into the local store
 * (cloud wins where it is newer), run the one-time import when the
 * cloud is empty but this device has chats, then push anything local
 * that is newer. Returns true when local state changed (caller should
 * refresh the chat list).
 */
export async function syncOnSignIn(): Promise<boolean> {
  let changed = false
  try {
    const since = loadPullMark() ?? undefined
    let [chatPull, exchangePull] = await Promise.all([
      pullCollection<ChatCloudRecord>('chats', { since }),
      pullCollection<ExchangeCloudRecord<ExchangeData>>('exchanges', {
        since,
      }),
    ])
    // Incremental rows only merge safely onto a local copy. A changed
    // chat this device has never seen needs its full exchange set, so
    // fall back to one full pull in that rare case.
    if (
      since &&
      chatPull.records.some((rec) => !rec.deletedAt && !readChat(rec.id))
    ) {
      ;[chatPull, exchangePull] = await Promise.all([
        pullCollection<ChatCloudRecord>('chats'),
        pullCollection<ExchangeCloudRecord<ExchangeData>>('exchanges'),
      ])
    }
    const byChat = new Map<string, ExchangeCloudRecord<ExchangeData>[]>()
    for (const rec of exchangePull.records) {
      const list = byChat.get(rec.chatId) ?? []
      list.push(rec)
      byChat.set(rec.chatId, list)
    }
    const mark = loadWatermark()
    for (const rec of chatPull.records) {
      if (rec.deletedAt) {
        // Deleted on another device: remove this device's copy too —
        // unless this device holds a newer version (last-writer-wins:
        // the newer local edit survives and the push below revives
        // it). The tombstone is already in the cloud, so its watermark
        // goes: there is nothing left to push for this chat.
        const local = readChat(rec.id)
        if (local && ms(rec.updatedAt) > local.updatedAt) {
          deleteChat(rec.id)
          changed = true
        }
        delete mark[rec.id]
        continue
      }
      const updatedAt = ms(rec.updatedAt)
      const local = readChat(rec.id)
      if (local && local.updatedAt >= updatedAt) continue
      const pulledExchanges = (byChat.get(rec.id) ?? [])
        .slice()
        .sort((a, b) => a.seq - b.seq)
        .map((r) => r.payload)
      if (!local && pulledExchanges.length === 0) continue
      // Incremental pull carries only changed exchanges: merge by id
      // onto the local copy instead of replacing the whole chat.
      const merged = new Map((local?.exchanges ?? []).map((e) => [e.id, e]))
      for (const e of pulledExchanges) merged.set(e.id, e)
      const exchanges = [...merged.values()].sort((a, b) => a.id - b.id)
      writeChat({
        id: rec.id,
        title: rec.title ?? local?.title ?? 'Untitled chat',
        createdAt: rec.createdAt ? ms(rec.createdAt) : (local?.createdAt ?? updatedAt),
        updatedAt,
        exchangeCount: exchanges.length,
        settingsLabel: local?.settingsLabel ?? '',
        exchanges,
      })
      mark[rec.id] = Math.max(mark[rec.id] ?? 0, updatedAt)
      changed = true
    }
    saveWatermark(mark)
    const hashes = loadExchangeHashes()
    for (const rec of exchangePull.records) {
      hashes[rec.id] = hashPayload(rec.payload)
    }
    saveExchangeHashes(hashes)
    // Two minutes of overlap: a row written while the pull ran can
    // never fall between the query and the watermark.
    const newest =
      chatPull.serverNow > exchangePull.serverNow
        ? chatPull.serverNow
        : exchangePull.serverNow
    savePullMark(new Date(ms(newest) - 120_000).toISOString())

    if (!since && chatPull.records.length === 0) {
      const localSummaries = listChats()
      if (localSummaries.length > 0) {
        const chats: ChatCloudRecord[] = []
        const exchanges: ExchangeCloudRecord<ExchangeData>[] = []
        for (const summary of localSummaries) {
          const chat = readChat(summary.id)
          if (!chat) continue
          chats.push(chatRecord(chat))
          exchanges.push(...exchangeRecords(chat))
        }
        await importLocalStores({ chats, exchanges })
      }
    }
    await pushLocalChats()
  } catch {
    // signed out mid-flight or offline: local store remains the truth
  }
  return changed
}
