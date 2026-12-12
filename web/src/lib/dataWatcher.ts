/**
 * Student-browser data watcher (Suyash's order, 2026-12-12): an open
 * tab must notice when the main study-data files on Cloudflare change
 * generation (new index / sheets / unique sets published) and sync
 * itself — no prompt, no stale tab.
 *
 * How: every few minutes (and when the tab becomes visible or the
 * connection returns) fetch idx/manifest.json fresh, bypassing every
 * cache. Same generation = nothing. New generation = download the
 * changed map pieces into Cache Storage (checksum-verified, unchanged
 * pieces never re-download), then reload through lib/appUpdate's
 * safe-moment path, so the swap never lands mid-answer, mid-walk,
 * mid-drill or mid-draft. Student data is untouched by the reload.
 *
 * Cost: one small manifest fetch per check; the map re-download only
 * happens on a real generation change. Failures are silent and the
 * next tick retries — a failed sync never marks itself done.
 */

import { requestReloadForDataUpdate } from './appUpdate'
import {
  browserDataEnabled,
  currentDataGeneration,
  dataGenerationChanged,
  fetchFreshManifest,
  syncDataGeneration,
} from './browserData'

const CHECK_MS = 5 * 60_000
const FIRST_CHECK_MS = 60_000

let started = false
let checking = false

/** One watcher tick. Exported for tests/harness; returns what happened. */
export async function checkDataGenerationOnce(): Promise<
  'same' | 'synced' | 'adopted' | 'failed' | 'off'
> {
  if (!browserDataEnabled()) return 'off'
  if (checking) return 'same'
  checking = true
  try {
    const fresh = await fetchFreshManifest()
    const known = currentDataGeneration()
    if (!known) {
      // Nothing loaded yet this page life: the normal preload adopts
      // this generation itself, no reload owed.
      return 'adopted'
    }
    if (!dataGenerationChanged(known, fresh.generation)) return 'same'
    await syncDataGeneration(fresh)
    try {
      window.dispatchEvent(
        new CustomEvent('jeeguru:data-updated', {
          detail: { from: known, to: fresh.generation },
        }),
      )
    } catch {
      // Event is observability only; the reload below is the sync.
    }
    requestReloadForDataUpdate()
    return 'synced'
  } catch {
    return 'failed'
  } finally {
    checking = false
  }
}

export function initDataWatcher(): void {
  if (started || typeof window === 'undefined') return
  started = true
  const tick = () => {
    if (document.visibilityState === 'visible') {
      void checkDataGenerationOnce()
    }
  }
  window.setTimeout(tick, FIRST_CHECK_MS)
  window.setInterval(tick, CHECK_MS)
  document.addEventListener('visibilitychange', tick)
  window.addEventListener('online', tick)
}
