import { useSyncExternalStore } from 'react'

/**
 * Notebook practice preferences — device-level settings for practising
 * from the Notebook (Quizrr's Practice Mode Settings). One small
 * localStorage record; not per-account, because it describes how this
 * device should behave, not student data.
 *
 *   jeeguru:notebook:prefs:v1   { autoStartTimer: boolean }
 */
export const NOTEBOOK_PREFS_KEY = 'jeeguru:notebook:prefs:v1'

export interface NotebookPrefs {
  /** Start the practice timer automatically when a question opens. */
  autoStartTimer: boolean
}

const DEFAULTS: NotebookPrefs = { autoStartTimer: true }

let cached: NotebookPrefs | undefined
const listeners = new Set<() => void>()

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function readPrefs(): NotebookPrefs {
  if (cached) return cached
  let prefs = DEFAULTS
  try {
    const raw = storage()?.getItem(NOTEBOOK_PREFS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NotebookPrefs>
      if (typeof parsed.autoStartTimer === 'boolean') {
        prefs = { autoStartTimer: parsed.autoStartTimer }
      }
    }
  } catch {
    prefs = DEFAULTS
  }
  cached = prefs
  return prefs
}

function writePrefs(prefs: NotebookPrefs) {
  cached = prefs
  try {
    storage()?.setItem(NOTEBOOK_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* private mode / quota: the in-memory copy still holds it */
  }
  for (const l of listeners) l()
}

export function notebookPrefs(): NotebookPrefs {
  return readPrefs()
}

export function setAutoStartTimer(value: boolean): void {
  writePrefs({ ...readPrefs(), autoStartTimer: value })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useNotebookPrefs(): NotebookPrefs {
  return useSyncExternalStore(subscribe, readPrefs, readPrefs)
}
