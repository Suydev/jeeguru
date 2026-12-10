import { useSyncExternalStore } from 'react'

import { stemToReadableText, stripBankCodeBlocks } from './bankTextNormalise.ts'
import type { NotebookItem, NotebookItemInput } from '@/lib/notebookTypes'

/**
 * Notebook store — the student's bookmark home.
 *
 * Persistence mirrors the Daily Challenge's per-account envelope (the
 * accepted local pattern for self-contained per-account records): one
 * envelope per account in localStorage, a signed-out scratch scope, and an
 * in-memory fallback when storage is unavailable. Account isolation is by
 * key scoping plus a full cache reset on account switch, exactly like
 * `configureDailyChallengeAccount` / `configureAccountDeck`.
 *
 *   jeeguru:notebook:v1:<accountId>   one envelope per signed-in account
 *   jeeguru:notebook:v1:signed-out    the signed-out scratch envelope
 *
 * The Doubt Deck is a different store with a different job (graded SM-2
 * revision); nothing here reads or writes deck state.
 */
export const NOTEBOOK_KEY_PREFIX = 'jeeguru:notebook:v1:'
export const NOTEBOOK_SIGNED_OUT_SCOPE = 'signed-out'
export const NOTEBOOK_VERSION = 1 as const

interface Envelope {
  version: typeof NOTEBOOK_VERSION
  items: NotebookItem[]
}

let accountScope: string = NOTEBOOK_SIGNED_OUT_SCOPE
let cachedItems: NotebookItem[] | undefined
const listeners = new Set<() => void>()

function scopeKey(scope: string = accountScope): string {
  return `${NOTEBOOK_KEY_PREFIX}${scope}`
}

/** The storage key currently in use — exported so tests can assert scoping. */
export function notebookStorageKey(): string {
  return scopeKey()
}

/** The scope in force, for tests and diagnostics. */
export function notebookAccountScope(): string {
  return accountScope
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function emit() {
  for (const l of listeners) l()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Point the store at an account (or at the signed-out scratch scope when the
 * id is null). Called from the shell whenever the session changes, exactly
 * like the Doubt Deck's configureAccountDeck.
 */
export function configureAccountNotebook(accountId: string | null): void {
  const next =
    accountId && accountId.trim() ? accountId.trim() : NOTEBOOK_SIGNED_OUT_SCOPE
  if (next === accountScope && cachedItems !== undefined) return
  accountScope = next
  cachedItems = undefined
  emit()
}

function validItem(x: unknown): x is NotebookItem {
  if (!x || typeof x !== 'object') return false
  const r = x as Record<string, unknown>
  if (
    typeof r.id !== 'string' ||
    typeof r.sourceKey !== 'string' ||
    typeof r.subject !== 'string' ||
    typeof r.chapter !== 'string' ||
    typeof r.title !== 'string' ||
    typeof r.preview !== 'string' ||
    typeof r.note !== 'string' ||
    typeof r.createdAt !== 'string'
  ) {
    return false
  }
  if (!['question', 'passage', 'page', 'concept'].includes(String(r.kind))) {
    return false
  }
  for (const k of ['qid', 'file', 'conceptChapter'] as const) {
    if (r[k] !== undefined && typeof r[k] !== 'string') return false
  }
  if (r.page !== undefined && (typeof r.page !== 'number' || !Number.isFinite(r.page))) {
    return false
  }
  return true
}

function parseEnvelope(raw: string | null): Envelope | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Envelope
    if (value?.version !== NOTEBOOK_VERSION || !Array.isArray(value.items)) {
      return null
    }
    // One unreadable item (a shape from another build, a half-written
    // record) must not take every bookmark with it: keep the readable
    // items and drop only the bad one. An envelope where NOTHING is
    // readable stays unreadable, so the refresh path keeps the local
    // copy instead of emptying it.
    const readable = value.items.filter(validItem)
    if (value.items.length > 0 && readable.length === 0) return null
    // Heal previews saved before the stem_text fixes (2026-12-10): a stored
    // preview can still carry a <style> block's CSS as prose, or the raw
    // TeX of its maths ($O_{2}$, $\Delta H$) from before previews learned
    // to read maths out in plain words. The cleaned value is what every
    // later write persists, so this runs once.
    return {
      ...value,
      items: readable.map((item) => ({
        ...item,
        preview: stemToReadableText(stripBankCodeBlocks(item.preview)),
      })),
    }
  } catch {
    return null
  }
}

const memory = new Map<string, NotebookItem[]>()

function readItems(): NotebookItem[] {
  if (cachedItems) return cachedItems
  const store = storage()
  let items: NotebookItem[] = []
  if (store) {
    try {
      items = parseEnvelope(store.getItem(scopeKey()))?.items ?? []
    } catch {
      items = []
    }
  }
  if (items.length === 0) items = memory.get(accountScope) ?? []
  cachedItems = items
  return items
}

function writeItems(items: NotebookItem[]) {
  cachedItems = items
  memory.set(accountScope, items)
  try {
    storage()?.setItem(scopeKey(), JSON.stringify({ version: NOTEBOOK_VERSION, items }))
  } catch {
    /* quota / private mode: the memory copy still holds it */
  }
  emit()
}

/** Bank and topics payloads spell subjects inconsistently (`maths`,
 *  `Physics`, …) — one canonical label per subject keeps the Notebook's
 *  subject groups from splitting. */
const SUBJECT_CANON: Record<string, string> = {
  physics: 'Physics',
  chemistry: 'Chemistry',
  maths: 'Mathematics',
  mathematics: 'Mathematics',
}

export function canonicalSubject(subject: string): string {
  const trimmed = subject.trim()
  return SUBJECT_CANON[trimmed.toLowerCase()] ?? (trimmed || 'General')
}

let idCounter = 0
function newId(): string {
  idCounter += 1
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `nb_${Date.now().toString(36)}_${idCounter.toString(36)}_${rand}`
}

/* ————— reads ————— */

export function listNotebookItems(): NotebookItem[] {
  return readItems()
}

export function isBookmarked(sourceKey: string): boolean {
  return readItems().some((i) => i.sourceKey === sourceKey)
}

export function notebookCount(): number {
  return readItems().length
}

/* ————— mutations ————— */

/**
 * The one bookmark contract every surface calls: tap once to save, tap
 * again to remove. Saving never duplicates — the sourceKey is the identity.
 */
export function toggleBookmark(
  input: NotebookItemInput,
): { saved: boolean; item: NotebookItem } {
  const items = readItems()
  const existing = items.find((i) => i.sourceKey === input.sourceKey)
  if (existing) {
    writeItems(items.filter((i) => i.id !== existing.id))
    return { saved: false, item: existing }
  }
  const item: NotebookItem = {
    id: newId(),
    kind: input.kind,
    sourceKey: input.sourceKey,
    subject: canonicalSubject(input.subject),
    chapter: input.chapter.trim() || 'Unsorted',
    title: input.title,
    preview: input.preview,
    note: '',
    createdAt: new Date().toISOString(),
    qid: input.qid,
    file: input.file,
    page: input.page,
    conceptChapter: input.conceptChapter,
  }
  writeItems([...items, item])
  return { saved: true, item }
}

export function removeNotebookItem(id: string): void {
  writeItems(readItems().filter((i) => i.id !== id))
}

export function setNotebookItemNote(id: string, note: string): void {
  writeItems(
    readItems().map((i) => (i.id === id ? { ...i, note } : i)),
  )
}

/**
 * Cross-tab sync. Every open tab holds its own in-memory copy of the
 * envelope, and a write in one tab never re-renders the buttons already
 * mounted in another — the same question could read "Bookmarked" in one
 * tab and unsaved in the next until a reload (Suyash keeps several
 * jeeguru tabs open; this is the desync he reported). Two wake-ups, one
 * shared refresh:
 *  - the browser fires a `storage` event in every OTHER tab when one
 *    tab writes the envelope;
 *  - a tab that becomes visible / focused re-reads too, so the surface
 *    is already correct at the moment the student looks at it, even on
 *    a browser that delivers the event late.
 * The refresh drops this tab's cache AND its memory fallback (an
 * emptied envelope must not be resurrected from memory) — but only when
 * the stored envelope is readable or the key is gone entirely; an
 * unreadable value keeps the local copies rather than wiping them.
 * The event handler is exported so tests can drive it directly.
 */
export function refreshNotebookFromStorage(): void {
  let raw: string | null = null
  try {
    raw = storage()?.getItem(scopeKey()) ?? null
  } catch {
    raw = null
  }
  if (raw !== null && parseEnvelope(raw) === null) return
  cachedItems = undefined
  memory.delete(accountScope)
  emit()
}

export function handleNotebookStorageEvent(e: { key: string | null }): void {
  if (e.key !== null && e.key !== scopeKey()) return
  refreshNotebookFromStorage()
}

if (
  typeof window !== 'undefined' &&
  typeof window.addEventListener === 'function'
) {
  window.addEventListener('storage', handleNotebookStorageEvent)
  window.addEventListener('focus', refreshNotebookFromStorage)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshNotebookFromStorage()
    })
  }
}

/** Clears the CURRENT account's notebook only; other accounts are untouched. */
export function clearNotebook() {
  memory.delete(accountScope)
  try {
    storage()?.removeItem(scopeKey())
  } catch {
    /* nothing to clear */
  }
  cachedItems = []
  emit()
}

/* ————— React bindings ————— */

function getSnapshot(): NotebookItem[] {
  return readItems()
}

export function useNotebookItems(): NotebookItem[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function useIsBookmarked(sourceKey: string): boolean {
  const items = useNotebookItems()
  return items.some((i) => i.sourceKey === sourceKey)
}

export function useNotebookCount(): number {
  return useNotebookItems().length
}
