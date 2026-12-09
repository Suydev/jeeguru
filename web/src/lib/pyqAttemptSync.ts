import { listAttempts, type AttemptRecord } from './pyqAttemptStore'

/**
 * Cloud flush for PYQ attempt records.
 *
 * recordAttempt (pyqAttemptStore) writes to localStorage instantly and
 * stays the only write a check ever waits on. This module carries the
 * same records to POST /api/pyq/attempts so per-question time also lives
 * permanently in Supabase (pyq_attempts). A record counts as synced once
 * the server answers 200; the insert there is idempotent on attemptId,
 * so re-sending after a lost response stores nothing twice. A failed
 * flush changes nothing locally — the record simply rides the next one.
 */
const SYNCED_KEY = 'jeerag:pyq-drill:synced:v1'

let flushing: Promise<void> | null = null

function readSynced(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(SYNCED_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

function writeSynced(ids: Set<string>): void {
  try {
    globalThis.localStorage?.setItem(SYNCED_KEY, JSON.stringify([...ids]))
  } catch {
    // Storage full/blocked: the next flush re-sends; the server dedupes.
  }
}

/** Send every locally recorded attempt the server has not confirmed. */
export async function flushAttemptSync(): Promise<void> {
  if (flushing) return flushing
  flushing = (async () => {
    try {
      const synced = readSynced()
      const pending: AttemptRecord[] = listAttempts().filter((a) => !synced.has(a.attemptId))
      if (!pending.length) return
      const res = await fetch('/api/pyq/attempts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ records: pending }),
      })
      if (!res.ok) return
      for (const attempt of pending) synced.add(attempt.attemptId)
      writeSynced(synced)
    } catch {
      // Offline or server down: the local record stays and retries later.
    }
  })()
  try {
    await flushing
  } finally {
    flushing = null
  }
}

/** Queue one fresh check for the cloud and try to flush right away. */
export function queueAttemptSync(_record: AttemptRecord): void {
  void flushAttemptSync()
}
