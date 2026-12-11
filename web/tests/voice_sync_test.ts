// Neerja sync pure-logic tests (2026-12-11): latency may be large,
// offset must stay inside the 300 ms budget, progress reads the
// audio clock, captions light only after the voice starts.
// Run: node --experimental-strip-types web/tests/voice_sync_test.ts
import assert from 'node:assert'
import {
  SYNC_BUDGET_MS,
  captionGroupAt,
  makeSyncSample,
  progressFraction,
  withinSyncBudget,
} from '../src/lib/voiceSync.ts'

let passed = 0
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log('ok', name) }

check('latency and offset kept apart', () => {
  const s = makeSyncSample({ unitIndex: 2, requestedAt: 1000, playingAt: 3400, revealedAt: 3416, durationMs: 5200 })
  assert.equal(s.latencyMs, 2400) // synthesis wait: allowed, nothing moved
  assert.equal(s.offsetMs, 16) // one frame: voice/caption/pen together
  assert.equal(s.durationMs, 5200)
  assert.ok(withinSyncBudget(s))
})

check('offset beyond budget is a defect', () => {
  const s = makeSyncSample({ unitIndex: 0, requestedAt: 0, playingAt: 500, revealedAt: 500 + SYNC_BUDGET_MS + 1 })
  assert.equal(withinSyncBudget(s), false)
})

check('negative clocks clamp to zero', () => {
  const s = makeSyncSample({ unitIndex: 0, requestedAt: 900, playingAt: 800, revealedAt: 700 })
  assert.equal(s.latencyMs, 0)
  assert.equal(s.offsetMs, 0)
})

check('progress from audio clock, clamped', () => {
  assert.equal(progressFraction(0, 4000), 0)
  assert.equal(progressFraction(2000, 4000), 0.5)
  assert.equal(progressFraction(9999, 4000), 1)
  assert.equal(progressFraction(100, 0), 0) // unknown duration: never guess
  assert.equal(progressFraction(Number.NaN, 4000), 0)
})

check('caption dark during latency, lights with voice', () => {
  const groups = [{ a: 0, b: 2 }, { a: 3, b: 5 }, { a: 6, b: 9 }]
  assert.equal(captionGroupAt(groups, 0, false), -1)
  assert.equal(captionGroupAt(groups, 0, true), 0)
  assert.equal(captionGroupAt(groups, 0.5, true), 1)
  assert.equal(captionGroupAt(groups, 1, true), 2)
  assert.equal(captionGroupAt([], 0.5, true), -1)
})

console.log(`${passed} voice-sync checks pass`)
