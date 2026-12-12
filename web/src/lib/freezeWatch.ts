/**
 * Freeze watchdog: the shell's self-recovery net (rules in
 * freezeWatchCore.ts, installed once at boot in main.tsx).
 *
 * A 1-second heartbeat watches its own lateness. Ordinary jank is
 * ignored; a 4-second-plus stall is recorded in the on-device error
 * log; an 8-second-plus freeze reloads the app immediately — once,
 * guarded by a cooldown + per-session cap in sessionStorage, so a
 * bug that freezes on every load shows the error-boundary fallback
 * instead of looping reloads forever. Student data lives outside
 * the shell (device stores + Supabase), so the reload loses nothing
 * except an unsent draft — which is why typed-but-unsent text
 * blocks the auto-reload and only records the freeze.
 *
 * Hidden tabs throttle timers hard, so the heartbeat resets on
 * every visibility return instead of mistaking battery saving for
 * a freeze. Everything here is wrapped: the watchdog must never
 * become the bug it guards against.
 */
import { recordAppError } from './errorLog.ts'
import {
  decideFreezeRecovery,
  decideRenderRecovery,
} from './freezeWatchCore.ts'

const GUARD_KEY = 'jeeguru:auto-reload-guard:v1'
const HEARTBEAT_MS = 1_000

interface Guard {
  lastAt: number | null
  count: number
}

function readGuard(): Guard {
  try {
    const raw = sessionStorage.getItem(GUARD_KEY)
    if (raw) {
      const g = JSON.parse(raw) as Guard
      if (typeof g.count === 'number') return g
    }
  } catch {
    /* storage blocked: guard lives for this page only */
  }
  return { lastAt: null, count: 0 }
}

function writeGuard(g: Guard): void {
  try {
    sessionStorage.setItem(GUARD_KEY, JSON.stringify(g))
  } catch {
    /* ignore */
  }
}

/** Claim one auto-reload if the guard allows it. Shared by the
 *  freeze watchdog and the render-error boundary so both together
 *  can never loop. Returns true when the caller should reload. */
export function claimAutoReload(kind: 'freeze' | 'render'): boolean {
  const guard = readGuard()
  const now = Date.now()
  const decision =
    kind === 'render'
      ? decideRenderRecovery({
          now,
          lastAutoReloadAt: guard.lastAt,
          autoReloadsThisSession: guard.count,
        })
      : 'reload'
  if (decision !== 'reload') return false
  writeGuard({ lastAt: now, count: guard.count + 1 })
  return true
}

function hasUnsavedInput(): boolean {
  try {
    const el = document.activeElement as
      | (HTMLElement & { value?: string })
      | null
    if (!el) return false
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return Boolean(el.value && el.value.trim())
    }
    if (el.isContentEditable) return Boolean(el.textContent?.trim())
  } catch {
    /* ignore */
  }
  return false
}

let installed = false

export function installFreezeWatch(): void {
  if (installed) return
  installed = true
  try {
    let last = performance.now()
    const reset = () => {
      last = performance.now()
    }
    document.addEventListener('visibilitychange', reset)
    window.addEventListener('pageshow', reset)
    setInterval(() => {
      try {
        const now = performance.now()
        const gap = now - last - HEARTBEAT_MS
        last = now
        if (document.visibilityState !== 'visible') return
        const guard = readGuard()
        const action = decideFreezeRecovery({
          gapMs: gap,
          visible: true,
          hasUnsavedInput: hasUnsavedInput(),
          now: Date.now(),
          lastAutoReloadAt: guard.lastAt,
          autoReloadsThisSession: guard.count,
        })
        if (action === 'ignore') return
        recordAppError(
          'App',
          'freeze',
          `Main thread stalled ${Math.round(gap)}ms (${action})`,
        )
        if (action === 'reload' && claimAutoReload('freeze')) {
          window.location.reload()
        }
      } catch {
        /* watchdog must never break the page */
      }
    }, HEARTBEAT_MS)
  } catch {
    /* no window (tests): watchdog simply never arms */
  }
}
