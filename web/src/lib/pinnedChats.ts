/**
 * Pinned chats (Suyash, 2026-12-10): the sidebar's "Pinned" section is
 * a per-account, on-device set of chat ids. The chats themselves stay
 * in lib/chatStore (the one source of truth the Past chats view also
 * reads); this module stores ONLY the pinned id list, keyed by
 * account so two accounts on one device never see each other's pins.
 * Order is pin order — the first pinned stays first.
 */

const VERSION = 1

function keyFor(accountId: string | null): string {
  return `jeeguru:pinned-chats:v${VERSION}:${accountId ?? 'signed-out'}`
}

function storage(): Storage | null {
  try {
    const s = window.localStorage
    const probe = 'jeeguru:pinned-chats:probe'
    s.setItem(probe, '1')
    s.removeItem(probe)
    return s
  } catch {
    return null
  }
}

export function loadPinnedChats(accountId: string | null): string[] {
  const s = storage()
  if (!s) return []
  try {
    const raw = s.getItem(keyFor(accountId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((x): x is string => typeof x === 'string')
  } catch {
    return []
  }
}

export function savePinnedChats(accountId: string | null, ids: string[]): void {
  const s = storage()
  if (!s) return
  try {
    s.setItem(keyFor(accountId), JSON.stringify(ids))
  } catch {
    // Quota or private mode: pins simply don't persist this session.
  }
}

/** Toggle one id; returns the next pinned list (pin order preserved). */
export function togglePinnedChat(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
}
