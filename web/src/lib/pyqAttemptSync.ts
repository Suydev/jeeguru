import { recordAppError } from './errorLog.ts'
import { listAttempts, type AttemptRecord } from './pyqAttemptStore.ts'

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
 *
 * The server stores at most 500 records per call, so a long offline
 * stretch is sent in 500-record chunks: sending everything in one call
 * used to mark the whole backlog synced while the server kept only the
 * first 500, silently losing the rest forever.
 */
const SYNCED_KEY = 'jeeguru:pyq-drill:synced:v1'
/** Matches the server's MAX_RECORDS per POST (attempts.py). */
const FLUSH_CHUNK = 500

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
      for (let i = 0; i < pending.length; i += FLUSH_CHUNK) {
        const chunk = pending.slice(i, i + FLUSH_CHUNK)
        const res = await fetch('/api/pyq/attempts', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ records: chunk }),
        })
        if (!res.ok) {
          // Silent locally (the records ride the next flush), but the
          // failure itself is logged — a sync that never lands is a
          // bug, and the error log is where it shows up.
          recordAppError('Drills', 'api', `Attempt sync failed (${res.status})`)
          return
        }
        for (const attempt of chunk) synced.add(attempt.attemptId)
        // Persist after every chunk: if a later chunk fails, the ones
        // already stored stay marked and are not sent again.
        writeSynced(synced)
      }
    } catch (error) {
      // Offline or server down: the local record stays and retries later.
      recordAppError(
        'Drills',
        'api',
        `Attempt sync failed: ${error instanceof Error ? error.message : 'network error'}`,
      )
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
