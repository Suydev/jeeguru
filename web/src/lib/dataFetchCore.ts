/**
 * Pure fetch-retry rules for the study-data map, import-free so tests
 * run them directly (same pattern as dataWatcherCore.ts).
 *
 * Why this exists (live defect 2026-12-12): the map file
 * (idx/manifest.json, ~32 KB on the wire) got ONE 8-second try on the
 * single Cloudflare host — fallback = primary, so no second host —
 * and every manual Try again repeated the same 8 seconds. On a slow
 * phone connection that fails deterministically ("signal timed out"
 * x4) even though the host is healthy. The map now retries by itself
 * with a longer wait each time; ordinary pieces keep the single 8s
 * try so a hanging host still fails fast into the server fallback.
 */

/** Per-attempt waits for the map (manifest + catalogue) when no saved
 *  copy exists on the device. Escalating: a slow-but-moving
 *  connection gets real time instead of the same short cutoff. */
export const MAP_ATTEMPT_TIMEOUTS_MS = [8_000, 20_000, 35_000]

/** The background watcher's fresh-manifest check stays shorter: it is
 *  silent and simply tries again on the next tick. */
export const WATCHER_ATTEMPT_TIMEOUTS_MS = [8_000, 20_000]

/** Pause before retry number `attempt` (1 = first retry). */
export function retryBackoffMs(attempt: number): number {
  return attempt <= 1 ? 1_000 : 3_000
}

/**
 * Retry only failures a longer wait can cure: the attempt timed out,
 * or the network dropped (fetch TypeError), or the host answered a
 * server error (5xx). A 4xx (piece genuinely missing) and a caller
 * abort must fail at once.
 */
export function isRetryableDataError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; status?: number }
  if (typeof e.status === 'number') return e.status >= 500
  return e.name === 'TimeoutError' || e.name === 'TypeError'
}

/** Saved copies that must never be pushed out of Cache Storage by
 *  chapter pieces: without the map on device, every slow start is a
 *  hard failure instead of "use the saved copy". */
export function isPinnedCacheUrl(url: string): boolean {
  return (
    url.includes('/gururank/') ||
    url.endsWith('/idx/manifest.json') ||
    url.endsWith('/idx/catalog.json') ||
    url.includes('bank-meta.json.gz')
  )
}

/** Student-facing words for a failed study-data download. The raw
 *  error ("data map step manifest failed: signal timed out") names
 *  internals a student cannot act on; this says what to do. */
export function plainDataError(err: unknown): string {
  const name =
    err && typeof err === 'object' ? (err as { name?: string }).name : ''
  const message = err instanceof Error ? err.message : String(err ?? '')
  if (name === 'TimeoutError' || /timed out|timeout/i.test(message)) {
    return 'Your study material could not download — your internet looks slow. Check your connection and tap Try again.'
  }
  return 'Your study material could not download. Check your connection and tap Try again.'
}
