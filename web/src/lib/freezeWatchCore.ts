/**
 * Freeze-watch rules: pure decisions only (no browser APIs), so node
 * tests can prove them — same pattern as gururankCore.ts.
 *
 * Why this exists (Suyash, 2026-12-13): a heavy model run or a UI
 * bug must never leave a student staring at a frozen app. The model
 * already runs in a worker with a hard 192-token pair cap (see
 * gururankCore.ts — a model's full context window, e.g. Ettin's
 * 8,192, is never fed to it), but the shell itself needs a net:
 * if the main thread stops answering, recover by reloading once,
 * guarded so recovery can never become a reload loop.
 *
 * A watchdog cannot run DURING a freeze (it lives on the same main
 * thread) — it notices the heartbeat gap the moment the thread
 * breathes again and acts then. A freeze that never ends is the
 * browser's own "page unresponsive" dialog; nothing in-page can
 * beat that, and this code does not pretend to.
 */

/** Heartbeat gaps under this are ordinary jank — ignore. */
export const FREEZE_RECORD_MS = 4_000
/** Gaps at or past this are a real freeze — recover. */
export const FREEZE_RELOAD_MS = 8_000
/** Never auto-reload twice inside this window. */
export const AUTO_RELOAD_COOLDOWN_MS = 5 * 60_000
/** Hard cap on auto-reloads per tab session. */
export const AUTO_RELOAD_MAX_PER_SESSION = 2

export type FreezeAction = 'ignore' | 'record' | 'reload' | 'show'

export interface FreezeFacts {
  /** Milliseconds the heartbeat was late by. */
  gapMs: number
  /** Tab was visible for the gap (hidden tabs throttle timers —
   *  a gap there is the browser saving battery, not a freeze). */
  visible: boolean
  /** Student has typed something not yet sent — never reload that
   *  away from under them. */
  hasUnsavedInput: boolean
  now: number
  lastAutoReloadAt: number | null
  autoReloadsThisSession: number
}

export function decideFreezeRecovery(f: FreezeFacts): FreezeAction {
  if (!f.visible || f.gapMs < FREEZE_RECORD_MS) return 'ignore'
  if (f.gapMs < FREEZE_RELOAD_MS) return 'record'
  if (f.hasUnsavedInput) return 'show'
  if (f.autoReloadsThisSession >= AUTO_RELOAD_MAX_PER_SESSION) return 'show'
  if (
    f.lastAutoReloadAt !== null &&
    f.now - f.lastAutoReloadAt < AUTO_RELOAD_COOLDOWN_MS
  ) {
    return 'show'
  }
  return 'reload'
}

/** Same guard for a render crash: reload once, then leave the
 *  honest fallback screen (with its button) in charge. */
export function decideRenderRecovery(f: {
  now: number
  lastAutoReloadAt: number | null
  autoReloadsThisSession: number
}): 'reload' | 'show' {
  if (f.autoReloadsThisSession >= AUTO_RELOAD_MAX_PER_SESSION) return 'show'
  if (
    f.lastAutoReloadAt !== null &&
    f.now - f.lastAutoReloadAt < AUTO_RELOAD_COOLDOWN_MS
  ) {
    return 'show'
  }
  return 'reload'
}
