/**
 * On-device log of real model-call failures, shown in Settings → Model.
 *
 * The student-facing error lines stay friendly ("The teacher can't be
 * reached right now…"); this log keeps what actually happened — the
 * provider's own error text and HTTP status when there is one, or the
 * plain failure kind (stream ended early, timeout, empty answer) when
 * there isn't — so the real reason is one tap away instead of lost.
 *
 * Every function is wrapped so recording can never break or slow the
 * flow that failed: a logging failure is silent by design.
 */

export type ModelErrorWhere = 'Ask' | 'Walk' | 'Your model'

export interface ModelErrorEntry {
  /** Epoch milliseconds. */
  at: number
  where: ModelErrorWhere
  /** Model + provider label in use, e.g. "deepseek-v4.1-flash-free (opencode2api-peach.vercel.app)" or "jeerag free model". */
  model: string
  /** The real error text, as it reached the app. */
  message: string
}

const KEY = 'jeerag:model-errors:v1'
const MAX_ENTRIES = 10

/** Fired on window whenever the log changes, so an open Settings
 *  section refreshes itself instead of polling. */
export const MODEL_ERRORS_CHANGED = 'jeerag:model-errors-changed'

function notifyChanged(): void {
  try {
    window.dispatchEvent(new Event(MODEL_ERRORS_CHANGED))
  } catch {
    /* silent by design */
  }
}

export function loadModelErrors(): ModelErrorEntry[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (e): e is ModelErrorEntry =>
        !!e && typeof e === 'object' &&
        typeof (e as ModelErrorEntry).at === 'number' &&
        typeof (e as ModelErrorEntry).message === 'string',
    ).slice(0, MAX_ENTRIES)
  } catch {
    return []
  }
}

export function recordModelError(where: ModelErrorWhere, model: string, message: string): void {
  try {
    const entry: ModelErrorEntry = {
      at: Date.now(),
      where,
      model: model || 'unknown model',
      message: (message || 'Unknown error').slice(0, 600),
    }
    localStorage.setItem(KEY, JSON.stringify([entry, ...loadModelErrors()].slice(0, MAX_ENTRIES)))
    notifyChanged()
  } catch {
    /* recording must never break the main flow */
  }
}

export function clearModelErrors(): void {
  try {
    localStorage.removeItem(KEY)
    notifyChanged()
  } catch {
    /* silent by design */
  }
}

/** Where + model label for a failure, from the BYO config in force. */
export function currentModelLabel(
  loadProvider: () => { baseUrl: string; model: string } | null,
): { where: ModelErrorWhere; model: string } {
  try {
    const cfg = loadProvider()
    if (cfg) {
      let host = cfg.baseUrl
      try { host = new URL(cfg.baseUrl).host } catch { /* keep the raw base URL */ }
      return { where: 'Your model', model: `${cfg.model} (${host})` }
    }
  } catch {
    /* fall through to the default label */
  }
  return { where: 'Ask', model: 'jeerag free model' }
}
