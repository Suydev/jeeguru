/**
 * Saved concept sheets: the local working store (localStorage, the
 * chatStore pattern) with a cloud mirror in the account's `settings`
 * sync record under a `conceptSheets` key. The `generated_items`
 * collection cannot hold a sheet — the server only accepts records
 * whose exchangeId names a real chat exchange, and a sheet has none.
 * The settings payload is read-modify-written so other keys survive.
 *
 * Rules mirror lib/cloudBridge: local is always the working copy,
 * cloud wins per chapter by savedAt, deletes keep a tombstone, and
 * every cloud failure is silent.
 */
import type { ConceptSheet } from '@/lib/api'
import { pullSettingsPayload, pushSettingsKey } from '@/lib/cloudSync'

export interface SavedConceptSheet {
  chapter: string
  /** null is a tombstone: the sheet was deleted at savedAt. */
  sheet: ConceptSheet | null
  savedAt: number
}

const KEY = 'jeeguru:concept-sheets:v1'
type SheetMap = Record<string, SavedConceptSheet>

function load(): SheetMap {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as SheetMap
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

function persist(map: SheetMap) {
  try {
    localStorage.setItem(KEY, JSON.stringify(map))
  } catch {
    return
  }
}

export function listSavedConceptSheets(): SavedConceptSheet[] {
  return Object.values(load())
    .filter((e) => e.sheet)
    .sort((a, b) => b.savedAt - a.savedAt)
}

export function readSavedConceptSheet(
  chapter: string,
): SavedConceptSheet | null {
  const entry = load()[chapter]
  return entry?.sheet ? entry : null
}

export function saveConceptSheet(
  chapter: string,
  sheet: ConceptSheet,
): SavedConceptSheet {
  const map = load()
  const entry: SavedConceptSheet = { chapter, sheet, savedAt: Date.now() }
  map[chapter] = entry
  persist(map)
  return entry
}

export function deleteConceptSheet(chapter: string) {
  const map = load()
  map[chapter] = { chapter, sheet: null, savedAt: Date.now() }
  persist(map)
}

interface SheetsPayload {
  conceptSheets?: SheetMap
}

/** Mirror the local map into the account's settings record. */
export async function pushConceptSheets(): Promise<void> {
  try {
    await pushSettingsKey('conceptSheets', load())
  } catch {
    // offline or signed out: the local store remains the truth
  }
}

/** Merge the cloud map into the local store; true when anything changed. */
export async function pullConceptSheets(): Promise<boolean> {
  try {
    const payload = (await pullSettingsPayload()) as SheetsPayload | null
    const cloud = payload?.conceptSheets
    if (!cloud) return false
    const local = load()
    let changed = false
    for (const [chapter, entry] of Object.entries(cloud)) {
      if (!entry || typeof entry.savedAt !== 'number') continue
      if (!local[chapter] || local[chapter].savedAt < entry.savedAt) {
        local[chapter] = entry
        changed = true
      }
    }
    if (changed) persist(local)
    return changed
  } catch {
    return false
  }
}
