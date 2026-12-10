/* ==========================================================================
   history.js — Past chats: the on-device archive of past conversations.

   Records keep the exact exchange objects chat.js persists (data, never
   scraped HTML), so restoring a chat re-renders through the normal
   render path — question headers, typeset maths and citation pills
   included. The store core takes its storage explicitly (store.js in the
   app, a fake in tests); the UI lives in panels.js with the other
   drawer modes.
   ========================================================================== */

import { store } from './store.js';

export const CHATS_KEY = 'chats.v1'; // versioned: shape changes get a new key
export const MAX_CHATS = 30;
export const MAX_ARCHIVE_BYTES = 4_000_000; // JSON chars — under the ~5MB quota

export function chatTitle(msgs) {
  const first = (msgs || []).find(
    (m) => m && m.role === 'user' && typeof m.content === 'string');
  const t = ((first && first.content) || 'Untitled chat').replace(/\s+/g, ' ').trim()
    || 'Untitled chat';
  return t.length > 90 ? `${t.slice(0, 89).trimEnd()}…` : t;
}

export function exchangeCount(msgs) {
  return (msgs || []).filter((m) => m && m.role === 'user').length;
}

export function loadChats(storage = store) {
  const raw = storage.get(CHATS_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.msgs));
}

/** Newest first, capped at MAX_CHATS; while the archive is over the size
    budget the oldest chats are dropped until it fits. */
export function trimChats(chats) {
  let out = [...chats]
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, MAX_CHATS);
  while (out.length > 1 && JSON.stringify(out).length > MAX_ARCHIVE_BYTES) {
    out = out.slice(0, -1);
  }
  return out;
}

export function saveChats(storage, chats) {
  const out = trimChats(chats);
  storage.set(CHATS_KEY, out);
  return out;
}

/**
 * Archive a conversation. When `id` names an existing entry it is
 * updated in place — a restored chat that is archived again on unload
 * keeps its slot instead of duplicating. Without a known id a new entry
 * is created. Returns the stored entry, or null when the conversation
 * holds no exchange worth keeping.
 */
export function archiveChat(storage, { id = null, msgs, now = Date.now() } = {}) {
  if (!Array.isArray(msgs) || !exchangeCount(msgs)) return null;
  const chats = loadChats(storage);
  // No known id (e.g. the boot-restored chat): an entry holding identical
  // exchanges IS this chat — update it rather than archiving a duplicate.
  const existing = (id ? chats.find((c) => c.id === id) : null)
    || chats.find((c) => JSON.stringify(c.msgs) === JSON.stringify(msgs))
    || null;
  const entry = {
    id: existing ? existing.id
      : `c${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    title: chatTitle(msgs),
    createdAt: existing ? (existing.createdAt || now) : now,
    updatedAt: now,
    exchanges: exchangeCount(msgs),
    msgs,
  };
  saveChats(storage, [entry, ...chats.filter((c) => c.id !== entry.id)]);
  return entry;
}

export function removeChat(storage, id) {
  const chats = loadChats(storage);
  const out = chats.filter((c) => c.id !== id);
  if (out.length === chats.length) return false;
  storage.set(CHATS_KEY, out);
  return true;
}
