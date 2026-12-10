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
 *
 * Merge rule everywhere: keep both. Nothing is silently overwritten;
 * a differing copy lands beside the original with " (copy)" added.
 */
import { loadStudio, saveStudio, type StudioArtefact } from './studioStore'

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
  /(key|token|secret|session|password|byo|wallpaper|studio|agent-files|drive)/i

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

  return {
    memoryFiles: merged.report,
    creationsAdded,
    creationsKeptBoth,
    settingsRestored,
  }
}

/** Honest counts for the import preview, before anything is applied. */
export function bundleCounts(bundle: StudentDataBundle): {
  memoryFiles: number
  creations: number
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
  return {
    memoryFiles: Object.keys(bundle.files).filter((p) =>
      p.startsWith('memory/'),
    ).length,
    creations,
  }
}
