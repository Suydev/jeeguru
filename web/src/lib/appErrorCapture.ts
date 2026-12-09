/**
 * Global error capture: the net under everything lib/errorLog could
 * not see when only model calls recorded their failures.
 *
 * Installed once at boot (main.tsx), before the first render:
 *
 * - `error` events on window — uncaught exceptions from timers,
 *   callbacks and classic scripts. (Resource-load failures — an
 *   <img> or <script> that 404s — arrive here too but carry no
 *   message; the surfaces that own them, like the page viewer,
 *   record their own, so those are skipped here.)
 * - `unhandledrejection` — promises that failed with nobody listening:
 *   fire-and-forget syncs, lazy imports outside lazyWithReload, any
 *   async path whose catch is missing.
 * - `vite:preloadError` — Vite's own signal that a preloaded chunk
 *   failed to load (a stale build after a redeploy).
 *
 * Chunk-load failures are labelled 'App update' / kind 'chunk':
 * lib/lazyWithReload routes them into the auto-update path, and this
 * net records the ones that escape it — recordAppError folds repeats
 * of the same failure into one row, so the two paths together can
 * never flood the log.
 *
 * Recording is fire-and-forget and can never throw back into the
 * page: recordAppError already swallows its own failures, and every
 * handler here is additionally wrapped.
 */

import { recordAppError } from './errorLog.ts'

const CHUNK_MESSAGE =
  /chunk|dynamically imported module|importing a module script failed|failed to fetch dynamically|module script/i

export function isChunkLoadMessage(message: string): boolean {
  return CHUNK_MESSAGE.test(message)
}

/** A rejection reason -> the line the log should carry. Reasons are
 *  usually Errors; strings pass through; anything else (an object a
 *  library rejected with) becomes a plain marker rather than a
 *  stringified blob — and never the payload itself, which could hold
 *  student content. */
export function describeReason(reason: unknown): string {
  if (reason instanceof Error) return reason.message || reason.name || 'Error'
  if (typeof reason === 'string') return reason
  return 'Unhandled promise rejection'
}

let installed = false

export function installAppErrorCapture(): void {
  if (installed) return
  installed = true
  try {
    window.addEventListener('error', (event: ErrorEvent) => {
      try {
        const message = event.message || ''
        if (!message) return // resource-load failure: the owning surface records it
        if (isChunkLoadMessage(message)) {
          recordAppError('App update', 'chunk', message)
        } else {
          recordAppError('App', 'window', message)
        }
      } catch {
        /* capture must never break the page */
      }
    })
    window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
      try {
        const message = describeReason(event.reason)
        if (isChunkLoadMessage(message)) {
          recordAppError('App update', 'chunk', message)
        } else {
          recordAppError('App', 'rejection', message)
        }
      } catch {
        /* capture must never break the page */
      }
    })
    window.addEventListener('vite:preloadError', () => {
      try {
        recordAppError(
          'App update',
          'chunk',
          'A part of the app failed to load (the build changed under this tab)',
        )
      } catch {
        /* capture must never break the page */
      }
    })
  } catch {
    /* no window (tests): capture simply never arms */
  }
}
