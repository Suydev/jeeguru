/**
 * Concept memory marks (Suyash, 2026-12-11): every core concept in a
 * Concept Sheet can be marked "Remembered" or "Not yet". The marks are
 * the student's own map of what stuck — they collect in the saved
 * "Concepts" page (Library), grouped by subject and chapter, and a tap
 * there jumps back to the exact concept in its sheet.
 *
 * Storage follows lib/conceptSheetStore exactly: localStorage is the
 * working copy, mirrored into the account's `settings` sync record
 * under a `conceptMemory` key (read-modify-write, so other keys
 * survive). Cloud wins per concept by updatedAt; clearing a mark keeps
 * a tombstone (status null) so the clear reaches other devices; every
 * cloud failure is silent and the local copy stays the truth.
 *
 * A concept's stable id is file + topic + a hash of its own words, so
 * reordering a sheet never moves a mark onto a different concept, and
 * editing a concept's words honestly starts it fresh.
 */
import { useSyncExternalStore } from 'react'
import {
  pullCollection,
  pushCollection,
  type SettingsCloudRecord,
} from '@/lib/cloudSync'

export type ConceptMemoryStatus = 'remembered' | 'not-yet'

export interface ConceptMemoryMark {
  id: string
  /** Notes file the sheet came from — how the jump reopens the sheet. */
  file: string
  subject: string
  chapter: string
  /** Topic-sheet name inside a topic-split chapter, else null. */
  topic: string | null
  /** Position in the sheet when marked (display order only). */
  index: number
  /** The concept's own words, snapshotted so the Concepts page can
   *  show it without fetching every sheet. */
  text: string
  /** null is a tombstone: the mark was cleared at updatedAt. */
  status: ConceptMemoryStatus | null
  updatedAt: number
}

const KEY = 'jeeguru:concept-memory:v1'
const EVENT = 'jeeguru:concept-memory-changed'
type MarkMap = Record<string, ConceptMemoryMark>

/** Small stable hash of the concept's words (FNV-1a, base36). */
function hashText(text: string): string {
  const clean = text.toLowerCase().replace(/\s+/g, ' ').trim()
  let h = 0x811c9dc5
  for (let i = 0; i < clean.length; i++) {
    h ^= clean.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export function conceptMemoryId(
  file: string,
  topic: string | null,
  text: string,
): string {
  return `${file}::${topic ?? ''}::${hashText(text)}`
}

/** DOM anchor for one concept inside its sheet (the jump target). */
export function conceptAnchorId(id: string): string {
  return `cs-concept-${hashText(id)}`
}

let cache: MarkMap | null = null

function load(): MarkMap {
  if (cache) return cache
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as MarkMap
    cache = raw && typeof raw === 'object' ? raw : {}
  } catch {
    cache = {}
  }
  return cache
}

function persist(map: MarkMap) {
  cache = map
  try {
    localStorage.setItem(KEY, JSON.stringify(map))
  } catch {
    // storage full/blocked: the in-memory copy still serves this session
  }
  window.dispatchEvent(new Event(EVENT))
}

/** Every live mark (tombstones hidden), newest first. */
export function listConceptMarks(): ConceptMemoryMark[] {
  return Object.values(load())
    .filter((m) => m.status)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function readConceptMark(id: string): ConceptMemoryMark | null {
  const mark = load()[id]
  return mark?.status ? mark : null
}

/** Mark (or clear, with status null) one concept. Returns the record. */
export function setConceptMark(
  mark: Omit<ConceptMemoryMark, 'updatedAt'>,
): ConceptMemoryMark {
  const map = { ...load() }
  const entry: ConceptMemoryMark = { ...mark, updatedAt: Date.now() }
  map[mark.id] = entry
  persist(map)
  void pushConceptMemory()
  return entry
}

export interface ConceptProgress {
  remembered: number
  notYet: number
  marked: number
}

/** Progress for one sheet (file, optionally one topic inside it). */
export function conceptProgress(
  file: string,
  topic?: string | null,
): ConceptProgress {
  let remembered = 0
  let notYet = 0
  for (const m of Object.values(load())) {
    if (!m.status || m.file !== file) continue
    if (topic !== undefined && m.topic !== topic) continue
    if (m.status === 'remembered') remembered++
    else notYet++
  }
  return { remembered, notYet, marked: remembered + notYet }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange)
  return () => window.removeEventListener(EVENT, onChange)
}

/** Live marks for React surfaces (sheet toggles, Concepts page, badge). */
export function useConceptMarks(): ConceptMemoryMark[] {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => load(),
    () => load(),
  )
  return Object.values(snapshot)
    .filter((m) => m.status)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

interface MemoryPayload {
  conceptMemory?: MarkMap
}

/** Mirror the local map into the account's settings record. */
export async function pushConceptMemory(): Promise<void> {
  try {
    let payload: Record<string, unknown> = {}
    try {
      const pulled =
        await pullCollection<SettingsCloudRecord<Record<string, unknown>>>(
          'settings',
        )
      const rec = pulled.records.find((r) => r.id === 'settings')
      if (rec?.payload && typeof rec.payload === 'object') {
        payload = { ...rec.payload }
      }
    } catch {
      // first push for this account: start from an empty payload
    }
    payload.conceptMemory = load()
    await pushCollection('settings', [
      { id: 'settings', payload, updatedAt: new Date().toISOString() },
    ])
  } catch {
    // offline or signed out: the local store remains the truth
  }
}

/** Merge the cloud map into the local store; true when anything changed. */
export async function pullConceptMemory(): Promise<boolean> {
  try {
    const pulled =
      await pullCollection<SettingsCloudRecord<MemoryPayload>>('settings')
    const rec = pulled.records.find((r) => r.id === 'settings')
    const cloud = rec?.payload?.conceptMemory
    if (!cloud) return false
    const local = { ...load() }
    let changed = false
    for (const [id, entry] of Object.entries(cloud)) {
      if (!entry || typeof entry.updatedAt !== 'number') continue
      if (!local[id] || local[id].updatedAt < entry.updatedAt) {
        local[id] = entry
        changed = true
      }
    }
    if (changed) persist(local)
    return changed
  } catch {
    return false
  }
}
