/**
 * Freeze-watch rules tests (pure decisions, no browser).
 * Run: node --experimental-strip-types web/tests/freeze_watch_test.ts
 */
import assert from 'node:assert'
import {
  decideFreezeRecovery,
  decideRenderRecovery,
} from '../src/lib/freezeWatchCore.ts'

const base = {
  visible: true,
  hasUnsavedInput: false,
  now: 1_000_000,
  lastAutoReloadAt: null,
  autoReloadsThisSession: 0,
}

// Ordinary jank and hidden-tab timer throttling: ignore.
assert.equal(decideFreezeRecovery({ ...base, gapMs: 500 }), 'ignore')
assert.equal(decideFreezeRecovery({ ...base, gapMs: 3_999 }), 'ignore')
assert.equal(
  decideFreezeRecovery({ ...base, gapMs: 60_000, visible: false }),
  'ignore',
)

// Noticeable stall: record only.
assert.equal(decideFreezeRecovery({ ...base, gapMs: 4_000 }), 'record')
assert.equal(decideFreezeRecovery({ ...base, gapMs: 7_999 }), 'record')

// Real freeze: reload immediately.
assert.equal(decideFreezeRecovery({ ...base, gapMs: 8_000 }), 'reload')
assert.equal(decideFreezeRecovery({ ...base, gapMs: 30_000 }), 'reload')

// Never reload typed-but-unsent text away.
assert.equal(
  decideFreezeRecovery({ ...base, gapMs: 30_000, hasUnsavedInput: true }),
  'show',
)

// Cooldown and per-session cap stop reload loops.
assert.equal(
  decideFreezeRecovery({
    ...base,
    gapMs: 30_000,
    lastAutoReloadAt: base.now - 60_000,
  }),
  'show',
)
assert.equal(
  decideFreezeRecovery({
    ...base,
    gapMs: 30_000,
    lastAutoReloadAt: base.now - 6 * 60_000,
    autoReloadsThisSession: 1,
  }),
  'reload',
)
assert.equal(
  decideFreezeRecovery({ ...base, gapMs: 30_000, autoReloadsThisSession: 2 }),
  'show',
)

// Render crash: same guard.
assert.equal(
  decideRenderRecovery({
    now: base.now,
    lastAutoReloadAt: null,
    autoReloadsThisSession: 0,
  }),
  'reload',
)
assert.equal(
  decideRenderRecovery({
    now: base.now,
    lastAutoReloadAt: base.now - 1_000,
    autoReloadsThisSession: 1,
  }),
  'show',
)
assert.equal(
  decideRenderRecovery({
    now: base.now,
    lastAutoReloadAt: null,
    autoReloadsThisSession: 2,
  }),
  'show',
)

console.log('freeze_watch_test: all assertions passed')
