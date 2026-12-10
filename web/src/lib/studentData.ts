// web/src/lib/studentData.ts
/**
 * The student's own data as files (Suyash, 2026-12-10).
 *
 * One shared bundle format for three things: export a copy, import
 * it on a new browser, and sync it to the student's own Google
 * Drive. The bundle is a set of named text files:
 *
 *   memory/soul.md, memory/user.md, memory/study.md, ... (agent files)
 *   studio/creations.json   (Guru Studio artefacts)
 *   settings/device.json    (device preferences, no keys, no secrets)
 *   stores/device.json      (Notebook, Doubt Deck registry, drill
 *                            attempts/progress, saved sheets/cards,
 *                            missed marks, pins, daily challenge,
 *                            chats — account scope normalised)
 *   deck/cards.json         (Doubt Deck cards from the account)
 *
 * Merge rule everywhere: keep both. Nothing is silently overwritten;
 * a differing copy lands beside the original with " (copy)" added.
 */
import { loadStudio, saveStudio, type StudioArtefact } from './studioStore'
import {
  pullCollection,
  pushCollection,
  type DeckEntryCloudRecord,
} from './cloudSync'

export const BUNDLE_FORMAT = 'jeeguru-student-data'
export const BUNDLE_VERSION = 1

export interface StudentDataBundle {
  format: typeof BUNDLE_FORMAT
  version: number
  exportedAt: string
  files: Record<string, string>
}

export interface MergeReport {
  added: string[]
  keptBoth: string[]
  unchanged: number
}

/** Agent memory files the Guru starts with; it may add more .md files. */
export const AGENT_FILE_SEED = [
  'memory/soul.md',
  'memory/user.md',
  'memory/study.md',
  'memory/memory.md',
  'memory/agents.md',
] as const

function agentKey(accountId: string | null): string {
  return `jeeguru:agent-files:v1:${accountId ?? 'signed-out'}`
}

function storage(): Storage | null {
  try {
    const s = window.localStorage
    const probe = 'jeeguru:student-data:probe'
    s.setItem(probe, '1')
    s.removeItem(probe)
    return s
  } catch {
    return null
  }
}

/** The agent's .md files on this device, path -> text. */
export function loadAgentFiles(
  accountId: string | null,
): Record<string, string> {
  const s = storage()
  if (!s) return {}
  try {
    const raw = s.getItem(agentKey(accountId))
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && isSafeBundlePath(k)) out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

export function saveAgentFiles(
  accountId: string | null,
  files: Record<string, string>,
): void {
  const s = storage()
  if (!s) return
  try {
    s.setItem(agentKey(accountId), JSON.stringify(files))
  } catch {
    // Quota or private mode: files simply don't persist on this device.
  }
}

export function isSafeBundlePath(path: string): boolean {
  return (
    /^[a-z0-9][a-z0-9/_.\- ()]*$/i.test(path) &&
    !path.includes('..') &&
    !path.startsWith('/') &&
    path.length <= 200
  )
}

function copyPath(path: string, taken: Set<string>): string {
  const dot = path.lastIndexOf('.')
  const stem = dot > 0 ? path.slice(0, dot) : path
  const ext = dot > 0 ? path.slice(dot) : ''
  let candidate = `${stem} (copy)${ext}`
  let n = 2
  while (taken.has(candidate)) {
    candidate = `${stem} (copy ${n})${ext}`
    n += 1
  }
  return candidate
}

/**
 * Merge incoming files into local files, keep-both on difference.
 * Pure: returns the merged set plus what happened, for tests + UI.
 */
export function mergeFiles(
  local: Record<string, string>,
  incoming: Record<string, string>,
): { files: Record<string, string>; report: MergeReport } {
  const files = { ...local }
  const report: MergeReport = { added: [], keptBoth: [], unchanged: 0 }
  for (const [path, content] of Object.entries(incoming)) {
    if (!isSafeBundlePath(path)) continue
    if (!(path in files)) {
      files[path] = content
      report.added.push(path)
    } else if (files[path] === content) {
      report.unchanged += 1
    } else if (Object.values(files).includes(content)) {
      report.unchanged += 1 // this exact copy is already kept
    } else {
      const kept = copyPath(path, new Set(Object.keys(files)))
      files[kept] = content
      report.keptBoth.push(kept)
    }
  }
  return { files, report }
}

/** Merge Studio creations by id; a changed twin is kept beside the original. */
export function mergeCreations(
  local: StudioArtefact[],
  incoming: StudioArtefact[],
): { items: StudioArtefact[]; added: number; keptBoth: number } {
  const items = [...local]
  const byId = new Map(items.map((x) => [x.id, x]))
  let added = 0
  let keptBoth = 0
  for (const item of incoming) {
    if (!item || typeof item.id !== 'string' || typeof item.title !== 'string')
      continue
    const existing = byId.get(item.id)
    if (!existing) {
      items.push(item)
      byId.set(item.id, item)
      added += 1
    } else if (JSON.stringify(existing) !== JSON.stringify(item)) {
      const twin = { ...item, id: `${item.id}-copy-${items.length}`, title: `${item.title} (copy)` }
      if (!items.some((x) => JSON.stringify(x) === JSON.stringify(twin))) {
        items.push(twin)
        keptBoth += 1
      }
    }
  }
  return { items, added, keptBoth }
}

const SETTINGS_EXCLUDE =
  /(key|token|secret|session|password|byo|wallpaper|studio|agent-files|drive|notebook:v|deck\.|pyq-drill|chats:|chat:|concept-sheets|concept-cards|missed-concepts|pinned-chats|daily-challenge|model-errors|error-uploads|update-|active-run|cloud-push|browser-data|probe)/i

function collectSettings(): Record<string, string> {
  const s = storage()
  const out: Record<string, string> = {}
  if (!s) return out
  for (let i = 0; i < s.length; i += 1) {
    const k = s.key(i)
    if (!k || !k.startsWith('jeeguru:') || SETTINGS_EXCLUDE.test(k)) continue
    const v = s.getItem(k)
    if (v !== null && v.length <= 200_000) out[k] = v
  }
  return out
}

/** Everything of the student's on this device, as one bundle. */
export function collectBundle(accountId: string | null): StudentDataBundle {
  const files: Record<string, string> = { ...loadAgentFiles(accountId) }
  files['studio/creations.json'] = JSON.stringify(
    loadStudio(accountId),
    null,
    2,
  )
  files['settings/device.json'] = JSON.stringify(collectSettings(), null, 2)
  files['stores/device.json'] = JSON.stringify(collectStores(accountId), null, 2)
  return {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    files,
  }
}

export function parseBundle(text: string): StudentDataBundle | null {
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object') return null
    const b = parsed as Partial<StudentDataBundle>
    if (b.format !== BUNDLE_FORMAT || typeof b.version !== 'number')
      return null
    if (!b.files || typeof b.files !== 'object' || Array.isArray(b.files))
      return null
    const files: Record<string, string> = {}
    for (const [k, v] of Object.entries(b.files)) {
      if (typeof v === 'string' && isSafeBundlePath(k)) files[k] = v
    }
    return {
      format: BUNDLE_FORMAT,
      version: b.version,
      exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : '',
      files,
    }
  } catch {
    return null
  }
}

export interface ApplyReport {
  memoryFiles: MergeReport
  creationsAdded: number
  creationsKeptBoth: number
  settingsRestored: number
  /** Per-type lines for the device stores (Notebook, drill, chats…). */
  stores: StoreReportLine[]
  deckCardsAdded: number
  deckCardsKept: number
  notes: string[]
}

/** Apply a bundle to this device, keep-both everywhere. */
export function applyBundle(
  accountId: string | null,
  bundle: StudentDataBundle,
): ApplyReport {
  const memoryIncoming: Record<string, string> = {}
  for (const [path, content] of Object.entries(bundle.files)) {
    if (path.startsWith('memory/')) memoryIncoming[path] = content
  }
  const merged = mergeFiles(loadAgentFiles(accountId), memoryIncoming)
  saveAgentFiles(accountId, merged.files)

  let creationsAdded = 0
  let creationsKeptBoth = 0
  const rawCreations = bundle.files['studio/creations.json']
  if (rawCreations) {
    try {
      const incoming = JSON.parse(rawCreations) as StudioArtefact[]
      if (Array.isArray(incoming)) {
        const m = mergeCreations(loadStudio(accountId), incoming)
        saveStudio(accountId, m.items)
        creationsAdded = m.added
        creationsKeptBoth = m.keptBoth
      }
    } catch {
      // A broken creations file never blocks the rest of the import.
    }
  }

  let settingsRestored = 0
  const rawSettings = bundle.files['settings/device.json']
  const s = storage()
  if (rawSettings && s) {
    try {
      const incoming = JSON.parse(rawSettings) as Record<string, string>
      for (const [k, v] of Object.entries(incoming)) {
        if (
          k.startsWith('jeeguru:') &&
          !SETTINGS_EXCLUDE.test(k) &&
          typeof v === 'string' &&
          s.getItem(k) === null
        ) {
          s.setItem(k, v)
          settingsRestored += 1
        }
      }
    } catch {
      // Same: settings are best-effort, never a blocker.
    }
  }

  const stores = applyStores(accountId, bundle.files['stores/device.json'])

  return {
    memoryFiles: merged.report,
    creationsAdded,
    creationsKeptBoth,
    settingsRestored,
    stores,
    deckCardsAdded: 0,
    deckCardsKept: 0,
    notes: [],
  }
}

/** Honest counts for the import preview, before anything is applied. */
export function bundleCounts(bundle: StudentDataBundle): {
  memoryFiles: number
  creations: number
  deckCards: number
  /** Every type in the copy, plain labels, for the preview list. */
  lines: Array<{ label: string; count: number }>
} {
  let creations = 0
  try {
    const parsed = JSON.parse(
      bundle.files['studio/creations.json'] ?? '[]',
    ) as unknown
    if (Array.isArray(parsed)) creations = parsed.length
  } catch {
    creations = 0
  }
  const memoryFiles = Object.keys(bundle.files).filter((p) =>
    p.startsWith('memory/'),
  ).length
  let deckCards = 0
  try {
    const parsed = JSON.parse(bundle.files['deck/cards.json'] ?? '[]') as unknown
    if (Array.isArray(parsed)) deckCards = parsed.length
  } catch {
    deckCards = 0
  }
  const lines: Array<{ label: string; count: number }> = []
  if (memoryFiles) lines.push({ label: 'Agent memory files', count: memoryFiles })
  if (creations) lines.push({ label: 'Guru Studio creations', count: creations })
  if (deckCards) lines.push({ label: 'Doubt Deck cards', count: deckCards })
  for (const line of storeCounts(bundle.files['stores/device.json'])) {
    if (line.category === 'deck' && deckCards) continue // registry bookkeeping
    lines.push({ label: line.label, count: line.count })
  }
  return { memoryFiles, creations, deckCards, lines }
}

/* ---------------- Device stores (Notebook, drill, chats…) ------- */

export interface StoreReportLine {
  label: string
  added: number
  keptBoth: number
  keptExisting: number
}

interface DeviceStore {
  category: string
  key: string
  value: string
}

const ACCOUNT_TOKEN = '{account}'
const STORE_LABELS: Record<string, string> = {
  notebook: 'Notebook bookmarks',
  deck: 'Doubt Deck cards',
  attempts: 'Drill attempts',
  drill: 'Drill progress',
  sheets: 'Saved concept sheets',
  cards: 'Saved concept cards',
  missed: 'Missed-concept marks',
  pinned: 'Pinned chats',
  daily: 'Daily challenge',
  chats: 'Chats',
}

const SCOPED_PATTERNS: RegExp[] = [
  /^(jeeguru:notebook:v\d+:)(.+)$/,
  /^(jeeguru:pinned-chats:v\d+:)(.+)$/,
  /^(jeeguru:missed-concepts:v\d+:)(.+)$/,
  /^(jeeguru:daily-challenge:v\d+:)(.+)$/,
  /^(jeeguru:chats:v\d+:)(.+)$/,
  /^(jeeguru:concept-cards:v\d+\.)(.+?)(:pending)?$/,
]
const CHAT_BODY = /^(jeeguru:chat:v\d+:)(?:([^:]+):)?(.+)$/
const CHAT_INDEX = /^jeeguru:chats:v\d+(?::(.+))?$/
const STORE_EXCLUDE =
  /provider|api[-_]?key|token|secret|password|model-errors|error-uploads|update-|active-run|cloud-push|pyq-drill:synced|browser-data|probe|claimed-by|local-imported/i

function storeCategory(key: string): string | null {
  if (key.startsWith('jeeguru:notebook:v')) return 'notebook'
  if (key.startsWith('jeeguru.deck.')) return 'deck'
  if (key === 'jeeguru:pyq-drill:v1') return 'attempts'
  if (key.startsWith('jeeguru:pyq-drill:')) return 'drill'
  if (key.startsWith('jeeguru:concept-sheets:')) return 'sheets'
  if (key.startsWith('jeeguru:concept-cards:')) return 'cards'
  if (key.startsWith('jeeguru:missed-concepts:')) return 'missed'
  if (key.startsWith('jeeguru:pinned-chats:')) return 'pinned'
  if (key.startsWith('jeeguru:daily-challenge:')) return 'daily'
  if (CHAT_INDEX.test(key) || key.startsWith('jeeguru:chat:')) return 'chats'
  return null
}

function countStoreItems(category: string, key: string, value: string): number {
  try {
    const parsed: unknown = JSON.parse(value)
    if (Array.isArray(parsed)) return parsed.length
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>
      for (const field of ['items', 'attempts', 'cards', 'entries', 'states']) {
        if (Array.isArray(obj[field])) return (obj[field] as unknown[]).length
        if (obj[field] && typeof obj[field] === 'object')
          return Object.keys(obj[field] as object).length
      }
      if (category === 'chats' && key.includes(':chat:')) return 0
      return Object.keys(obj).length
    }
    return 1
  } catch {
    return 1
  }
}

function normaliseStoreKey(key: string, accountId: string | null): string | null {
  if (STORE_EXCLUDE.test(key)) return null
  const mine = accountId ?? 'signed-out'
  const body = CHAT_BODY.exec(key)
  if (body) {
    const scope = body[2]
    if (scope && scope !== mine && scope !== 'signed-out') return null
    return `${body[1]}${ACCOUNT_TOKEN}:${body[3]}`
  }
  if (CHAT_INDEX.test(key)) {
    const scope = CHAT_INDEX.exec(key)?.[1]
    if (scope && scope !== mine && scope !== 'signed-out') return null
    return `jeeguru:chats:v2:${ACCOUNT_TOKEN}`
  }
  for (const pattern of SCOPED_PATTERNS) {
    const m = pattern.exec(key)
    if (m) {
      if (m[2] !== mine && m[2] !== 'signed-out') return null
      return `${m[1]}${ACCOUNT_TOKEN}${m[3] ?? ''}`
    }
  }
  return key
}

function collectStores(accountId: string | null): DeviceStore[] {
  const s = storage()
  const out: DeviceStore[] = []
  if (!s) return out
  for (let i = 0; i < s.length; i += 1) {
    const key = s.key(i)
    if (!key) continue
    const category = storeCategory(key)
    if (!category) continue
    const normalised = normaliseStoreKey(key, accountId)
    if (!normalised) continue
    const value = s.getItem(key)
    if (value !== null) out.push({ category, key: normalised, value })
  }
  return out
}

function parseStores(raw: string | undefined): DeviceStore[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (x): x is DeviceStore =>
        !!x && typeof x === 'object' &&
        typeof (x as DeviceStore).category === 'string' &&
        typeof (x as DeviceStore).key === 'string' &&
        typeof (x as DeviceStore).value === 'string',
    )
  } catch {
    return []
  }
}

function storeCounts(
  raw: string | undefined,
): Array<{ category: string; label: string; count: number }> {
  const counts = new Map<string, number>()
  for (const store of parseStores(raw)) {
    counts.set(
      store.category,
      (counts.get(store.category) ?? 0) +
        countStoreItems(store.category, store.key, store.value),
    )
  }
  return [...counts.entries()]
    .filter(([, n]) => n > 0)
    .map(([category, count]) => ({
      category,
      label: STORE_LABELS[category] ?? category,
      count,
    }))
}

type MergeOutcome = { added: number; keptBoth: number; keptExisting: number }

/** Merge two raw store values by shape; keep both on a clash. */
function mergeStoreValues(
  category: string,
  existingRaw: string | null,
  incomingRaw: string,
): { value: string; outcome: MergeOutcome } {
  const outcome: MergeOutcome = { added: 0, keptBoth: 0, keptExisting: 0 }
  if (existingRaw === null) {
    outcome.added = countStoreItems(category, '', incomingRaw)
    return { value: incomingRaw, outcome }
  }
  if (existingRaw === incomingRaw) {
    outcome.keptExisting = countStoreItems(category, '', incomingRaw)
    return { value: existingRaw, outcome }
  }
  let existing: unknown
  let incoming: unknown
  try {
    existing = JSON.parse(existingRaw)
    incoming = JSON.parse(incomingRaw)
  } catch {
    outcome.keptExisting = 1
    return { value: existingRaw, outcome }
  }
  const freshId = (base: string) =>
    `${base}-copy-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const mergeList = (a: unknown[], b: unknown[]): unknown[] => {
    const out = [...a]
    const byId = new Map<string, unknown>()
    for (const item of a) {
      const rec = item as { id?: unknown; attemptId?: unknown }
      const id = typeof rec?.id === 'string' ? rec.id
        : typeof rec?.attemptId === 'string' ? rec.attemptId : null
      if (id) byId.set(id, item)
    }
    for (const item of b) {
      const rec = item as { id?: unknown; attemptId?: unknown; title?: unknown }
      const id = typeof rec?.id === 'string' ? rec.id
        : typeof rec?.attemptId === 'string' ? rec.attemptId : null
      if (id === null) {
        if (!out.some((x) => JSON.stringify(x) === JSON.stringify(item))) {
          out.push(item)
          outcome.added += 1
        } else outcome.keptExisting += 1
        continue
      }
      const clash = byId.get(id)
      if (!clash) {
        out.push(item)
        byId.set(id, item)
        outcome.added += 1
      } else if (JSON.stringify(clash) === JSON.stringify(item)) {
        outcome.keptExisting += 1
      } else {
        const copy = { ...(item as Record<string, unknown>) }
        if (typeof rec.id === 'string') copy.id = freshId(rec.id)
        if (typeof rec.attemptId === 'string') copy.attemptId = freshId(rec.attemptId)
        if (typeof rec.title === 'string') copy.title = `${rec.title} (copy)`
        if (!out.some((x) => JSON.stringify(x) === JSON.stringify(copy))) {
          out.push(copy)
          outcome.keptBoth += 1
        } else outcome.keptExisting += 1
      }
    }
    return out
  }
  if (Array.isArray(existing) && Array.isArray(incoming)) {
    if (
      existing.every((x) => typeof x === 'string') &&
      incoming.every((x) => typeof x === 'string')
    ) {
      const merged = [...(existing as string[])]
      for (const id of incoming as string[]) {
        if (merged.includes(id)) outcome.keptExisting += 1
        else {
          merged.push(id)
          outcome.added += 1
        }
      }
      return { value: JSON.stringify(merged), outcome }
    }
    return { value: JSON.stringify(mergeList(existing, incoming)), outcome }
  }
  if (
    existing && incoming &&
    typeof existing === 'object' && typeof incoming === 'object'
  ) {
    const a = existing as Record<string, unknown>
    const b = incoming as Record<string, unknown>
    const merged: Record<string, unknown> = { ...a }
    for (const [field, incomingField] of Object.entries(b)) {
      const existingField = a[field]
      if (existingField === undefined) {
        merged[field] = incomingField
        outcome.added += Array.isArray(incomingField) ? incomingField.length : 1
      } else if (Array.isArray(existingField) && Array.isArray(incomingField)) {
        merged[field] = mergeList(existingField, incomingField)
      } else if (
        existingField && incomingField &&
        typeof existingField === 'object' && typeof incomingField === 'object' &&
        !Array.isArray(existingField) && !Array.isArray(incomingField)
      ) {
        const sub = { ...(existingField as Record<string, unknown>) }
        for (const [k, v] of Object.entries(
          incomingField as Record<string, unknown>,
        )) {
          if (sub[k] === undefined) {
            sub[k] = v
            outcome.added += 1
          } else if (JSON.stringify(sub[k]) !== JSON.stringify(v)) {
            outcome.keptExisting += 1
          }
        }
        merged[field] = sub
      } else if (JSON.stringify(existingField) !== JSON.stringify(incomingField)) {
        outcome.keptExisting += 1
      }
    }
    return { value: JSON.stringify(merged), outcome }
  }
  outcome.keptExisting = 1
  return { value: existingRaw, outcome }
}

function applyStores(
  accountId: string | null,
  raw: string | undefined,
): StoreReportLine[] {
  const s = storage()
  if (!s) return []
  const perCategory = new Map<string, StoreReportLine>()
  const line = (category: string): StoreReportLine => {
    let found = perCategory.get(category)
    if (!found) {
      found = {
        label: STORE_LABELS[category] ?? category,
        added: 0,
        keptBoth: 0,
        keptExisting: 0,
      }
      perCategory.set(category, found)
    }
    return found
  }
  const stores = parseStores(raw)
  const scope = accountId ?? 'signed-out'
  const denorm = (key: string) => key.split(ACCOUNT_TOKEN).join(scope)
  // Chat bodies first, so a kept-both chat points at its own copy.
  const chatRemap = new Map<string, string>()
  for (const store of stores.filter((x) => x.key.startsWith('jeeguru:chat:'))) {
    const key = denorm(store.key)
    const existing = s.getItem(key)
    if (existing === null) {
      try { s.setItem(key, store.value) } catch { /* quota */ }
    } else if (existing !== store.value) {
      const chatId = key.split(':').pop() ?? 'chat'
      const newId = `${chatId}-copy-${Date.now().toString(36)}`
      chatRemap.set(chatId, newId)
      try {
        s.setItem(key.slice(0, key.length - chatId.length) + newId, store.value)
      } catch { /* quota */ }
      line('chats').keptBoth += 1
    }
  }
  for (const store of stores.filter((x) => !x.key.startsWith('jeeguru:chat:'))) {
    const key = denorm(store.key)
    let incoming = store.value
    if (store.category === 'chats' && chatRemap.size) {
      try {
        const index = JSON.parse(incoming) as Array<Record<string, unknown>>
        if (Array.isArray(index)) {
          for (const entry of index) {
            const remapped =
              typeof entry.id === 'string' ? chatRemap.get(entry.id) : undefined
            if (remapped) {
              entry.id = remapped
              if (typeof entry.title === 'string')
                entry.title = `${entry.title} (copy)`
            }
          }
          incoming = JSON.stringify(index)
        }
      } catch { /* generic merge still runs */ }
    }
    const { value, outcome } = mergeStoreValues(
      store.category,
      s.getItem(key),
      incoming,
    )
    try {
      s.setItem(key, value)
    } catch {
      continue
    }
    // The deck registry is bookkeeping for the deck cards; counting
    // both would double the Doubt Deck line in the report.
    if (store.category === 'deck') continue
    const l = line(store.category)
    l.added += outcome.added
    l.keptBoth += outcome.keptBoth
    l.keptExisting += outcome.keptExisting
  }
  return [...perCategory.values()].filter(
    (l) => l.added + l.keptBoth + l.keptExisting > 0,
  )
}

/** Export copy including Doubt Deck cards from the account. */
export async function collectBundleFull(
  accountId: string | null,
): Promise<StudentDataBundle> {
  const bundle = collectBundle(accountId)
  if (accountId) {
    try {
      const pulled = await pullCollection<DeckEntryCloudRecord>('deck_entries')
      const cards = pulled.records.filter((r) => !r.deletedAt)
      if (cards.length)
        bundle.files['deck/cards.json'] = JSON.stringify(cards, null, 2)
    } catch {
      /* offline: device copy still exports, deck count stays honest */
    }
  }
  return bundle
}

/** Import including Doubt Deck cards back onto the account. */
export async function applyBundleFull(
  accountId: string | null,
  bundle: StudentDataBundle,
): Promise<ApplyReport> {
  const report = applyBundle(accountId, bundle)
  const rawCards = bundle.files['deck/cards.json']
  if (!rawCards) return report
  let cards: DeckEntryCloudRecord[] = []
  try {
    const parsed: unknown = JSON.parse(rawCards)
    if (Array.isArray(parsed)) cards = parsed as DeckEntryCloudRecord[]
  } catch {
    return report
  }
  if (!cards.length) return report
  if (!accountId) {
    report.notes.push(
      'Sign in, then import again to bring back your Doubt Deck cards.',
    )
    report.deckCardsKept = cards.length
    return report
  }
  try {
    const current = await pullCollection<DeckEntryCloudRecord>('deck_entries')
    const have = new Set(current.records.map((r) => r.id))
    const fresh = cards.filter((r) => r && typeof r.id === 'string' && !have.has(r.id))
    if (fresh.length) await pushCollection('deck_entries', fresh)
    report.deckCardsAdded = fresh.length
    report.deckCardsKept = cards.length - fresh.length
  } catch {
    report.notes.push(
      'Doubt Deck cards could not reach your account — try again when online.',
    )
  }
  return report
}
