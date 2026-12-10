/**
 * Round 3 unit tests: pyqAttemptSync chunking.
 * Run with Node >= 22.6 native type stripping:  node web/tests/pyq_attempt_sync_test.ts
 * (wrapped by web/tests/check_pyq_drill.py). Test-only, never in the app bundle.
 *
 * The server stores at most 500 records per POST (attempts.py
 * MAX_RECORDS). A long offline backlog used to go out in one call while
 * the client marked the whole backlog synced on a 200 — the records past
 * 500 were silently lost and never retried. The flush must chunk.
 */
import assert from 'node:assert/strict'

import {
  clearAttempts,
  listAttempts,
  recordAttempt,
  type AttemptRecord,
} from '../src/lib/pyqAttemptStore.ts'
import { flushAttemptSync } from '../src/lib/pyqAttemptSync.ts'

class MemStorage {
  map = new Map<string, string>()
  getItem(key: string) { return this.map.get(key) ?? null }
  setItem(key: string, value: string) { this.map.set(key, String(value)) }
  removeItem(key: string) { this.map.delete(key) }
  clear() { this.map.clear() }
  key(index: number) { return [...this.map.keys()][index] ?? null }
  get length() { return this.map.size }
}

const mem = new MemStorage()
Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true })

/** Mirror of attempts.py record(): stores the first 500, answers 200. */
const posted: number[] = []
const stored: string[] = []
Object.defineProperty(globalThis, 'fetch', {
  value: async (_url: string, opts: { body: string }) => {
    const records = JSON.parse(opts.body).records as AttemptRecord[]
    posted.push(records.length)
    for (const rec of records.slice(0, 500)) stored.push(rec.attemptId)
    return { ok: true, status: 200, json: async () => ({ ok: true, accepted: Math.min(records.length, 500) }) }
  },
  configurable: true,
})

function attempt(i: number): AttemptRecord {
  return {
    attemptId: `a${i}`, sessionId: 's-offline', qid: `q${i}`, mode: 'chapter',
    filtersSnapshot: {}, picked: { kind: 'option', value: 'A' },
    correctAnswer: { kind: 'options', value: ['A'] }, isCorrect: true,
    isPartial: false, score: 4, maxScore: 4, timeSpentMs: 60_000,
    checkedAt: '2026-12-09T10:00:00.000Z', questionType: 'mcq',
    exam: 'jee-main', year: 2025, paperKey: 'p', subject: 'physics',
    chapterId: 'c1', topicId: 't1', gapFlags: [], image_missing: false,
  }
}

let passed = 0
let failed = 0
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    failed += 1
    console.log(`FAIL  ${name}\n      ${(error as Error).message}`)
  }
}

await test('501 pending attempts flush in two calls and none is lost', async () => {
  clearAttempts()
  mem.removeItem('jeeguru:pyq-drill:synced:v1')
  posted.length = 0
  stored.length = 0
  for (let i = 0; i < 501; i += 1) recordAttempt(attempt(i))
  await flushAttemptSync()
  assert.deepEqual(posted, [500, 1])
  assert.equal(stored.length, 501)
  assert.equal(new Set(stored).size, 501)
  // A second flush has nothing left to send: everything is really synced.
  posted.length = 0
  await flushAttemptSync()
  assert.deepEqual(posted, [])
  assert.equal(listAttempts().length, 501)
})

await test('a failed chunk leaves the rest unsynced for the next flush', async () => {
  clearAttempts()
  mem.removeItem('jeeguru:pyq-drill:synced:v1')
  posted.length = 0
  stored.length = 0
  for (let i = 0; i < 600; i += 1) recordAttempt(attempt(i))
  const realFetch = globalThis.fetch
  let calls = 0
  Object.defineProperty(globalThis, 'fetch', {
    value: async (...args: [string, { body: string }]) => {
      calls += 1
      if (calls === 2) return { ok: false, status: 500, json: async () => ({}) }
      return realFetch(...args)
    },
    configurable: true,
  })
  await flushAttemptSync()
  assert.deepEqual(posted, [500])
  // The failed second chunk (100 records) retries on the next flush.
  Object.defineProperty(globalThis, 'fetch', { value: realFetch, configurable: true })
  posted.length = 0
  await flushAttemptSync()
  assert.deepEqual(posted, [100])
  assert.equal(stored.length, 600)
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
