/**
 * Automatic app updates (Suyash's order, 2026-12-09): when a new build
 * lands, an already-open app must not sit on the old one — old chunk
 * URLs vanish from the server and the tab silently breaks (bug B2).
 * The new shell downloads in the background; the moment the student is
 * not mid-anything, the app swaps itself onto the new build with one
 * reload. Student data lives in IndexedDB / localStorage / Supabase,
 * never in the shell, so the reload loses nothing.
 *
 * "Mid-anything" is reported by the shell through setUpdateBusy:
 * an answer streaming, a walk playing, a drill/challenge open, or an
 * unsent composer draft (text or images). While any blocker is set the
 * apply step waits and re-checks every APPLY_RETRY_MS.
 */

const CHECK_MS = 60_000 // ask the service worker for a new build this often
const APPLY_RETRY_MS = 30_000 // while busy, look again this often
const GUARD_MS = 60_000 // one reload per minute at most — never a loop

/** sessionStorage stamp of the last update reload (shared loop guard). */
export const UPDATE_GUARD_KEY = 'jeerag:update-reload-at'
const UPDATED_NOTICE_KEY = 'jeerag:updated-notice'

const blockers = new Set<string>()

export function setUpdateBusy(reason: string, busy: boolean): void {
  if (busy) blockers.add(reason)
  else blockers.delete(reason)
}

export function updateBlocked(): boolean {
  return blockers.size > 0
}

/** Pure guard rule, shared with lazyWithReload: a reload may go ahead
 *  only when the last update reload is at least GUARD_MS old. */
export function reloadGuardAllows(lastStampMs: number, nowMs: number): boolean {
  return nowMs - lastStampMs >= GUARD_MS
}

function lastReloadStamp(): number {
  try {
    return Number(sessionStorage.getItem(UPDATE_GUARD_KEY) ?? 0)
  } catch {
    return 0
  }
}

function stampReload(): void {
  try {
    sessionStorage.setItem(UPDATE_GUARD_KEY, String(Date.now()))
  } catch {
    // Storage unavailable (rare webview): the reload still applies;
    // only the loop guard is lost.
  }
}

let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null
let updateReady = false // a new shell is downloaded and waiting
let chunkReloadWanted = false // a stale chunk asked for the same path
let applying = false
let applyTimer: ReturnType<typeof setTimeout> | null = null

function scheduleApply(delayMs: number): void {
  if (applyTimer !== null || applying) return
  applyTimer = setTimeout(tryApply, delayMs)
}

function tryApply(): void {
  applyTimer = null
  if (applying || (!updateReady && !chunkReloadWanted)) return
  if (updateBlocked()) {
    scheduleApply(APPLY_RETRY_MS)
    return
  }
  const now = Date.now()
  const last = lastReloadStamp()
  if (!reloadGuardAllows(last, now)) {
    // A reload just happened (e.g. two deploys a minute apart): wait
    // out the guard rather than dropping the update on the floor.
    scheduleApply(GUARD_MS - (now - last) + 250)
    return
  }
  applying = true
  stampReload()
  if (updateReady && updateSW) {
    try {
      sessionStorage.setItem(UPDATED_NOTICE_KEY, '1')
    } catch {
      // The update still applies; only the after-note is lost.
    }
    // Posts SKIP_WAITING to the waiting worker; the page reloads once
    // it takes control (reloadPage = true).
    void updateSW(true)
  } else {
    window.location.reload()
  }
}

/** lazyWithReload routes a dead chunk here: the same safe apply path
 *  as a service-worker update, instead of an instant reload that could
 *  land mid-answer. */
export function requestReloadForStaleChunk(): void {
  chunkReloadWanted = true
  scheduleApply(0)
}

/** True once, right after an update reload landed the new build. */
export function consumeUpdatedNotice(): boolean {
  try {
    const seen = sessionStorage.getItem(UPDATED_NOTICE_KEY) === '1'
    if (seen) sessionStorage.removeItem(UPDATED_NOTICE_KEY)
    return seen
  } catch {
    return false
  }
}

export function initAppUpdate(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return
  }
  // Imported lazily so this module stays loadable outside the Vite
  // build (the web tests import the registry/guard logic directly).
  void import('virtual:pwa-register')
    .then(({ registerSW }) => {
      updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          updateReady = true
          scheduleApply(0)
        },
        onRegisteredSW(_swUrl, registration) {
          if (!registration) return
          // A worker may already be waiting from before this page loaded.
          if (registration.waiting && navigator.serviceWorker.controller) {
            updateReady = true
            scheduleApply(0)
          }
          const check = () => {
            void registration.update().catch(() => {})
          }
          window.setInterval(check, CHECK_MS)
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') check()
          })
        },
      })
    })
    .catch(() => {
      // No service worker in this build (dev): updates simply never
      // arm, and the chunk path in lazyWithReload still reloads safely.
    })
}
