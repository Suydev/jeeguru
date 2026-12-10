import assert from 'node:assert/strict'

// In-memory sessionStorage: the guard/notice logic runs on exactly the
// code the browser runs.
if (!('sessionStorage' in globalThis)) {
  const map = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, String(v)),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
    },
  })
}

const {
  consumeUpdatedNotice,
  reloadGuardAllows,
  setUpdateBusy,
  updateBlocked,
  UPDATE_GUARD_KEY,
} = await import('../src/lib/appUpdate.ts')

// --- blocker registry: any one live-work reason holds the update ---
assert.equal(updateBlocked(), false)
setUpdateBusy('stream', true)
assert.equal(updateBlocked(), true)
setUpdateBusy('draft', true)
setUpdateBusy('stream', false)
assert.equal(updateBlocked(), true, 'draft alone still blocks')
setUpdateBusy('draft', false)
assert.equal(updateBlocked(), false)
setUpdateBusy('walk', true)
setUpdateBusy('drill', true)
setUpdateBusy('walk', false)
setUpdateBusy('drill', false)
assert.equal(updateBlocked(), false)

// --- reload guard: one update reload per minute, never a loop ---
assert.equal(reloadGuardAllows(0, 1_000_000), true)
assert.equal(reloadGuardAllows(1_000_000, 1_000_000 + 59_999), false)
assert.equal(reloadGuardAllows(1_000_000, 1_000_000 + 60_000), true)
assert.equal(reloadGuardAllows(1_000_000, 1_000_000 + 120_000), true)

// --- the after-update note is shown exactly once ---
assert.equal(consumeUpdatedNotice(), false)
sessionStorage.setItem('jeeguru:updated-notice', '1')
assert.equal(consumeUpdatedNotice(), true)
assert.equal(consumeUpdatedNotice(), false, 'second read must not repeat it')

// The guard key is the one lazyWithReload shares.
assert.equal(UPDATE_GUARD_KEY, 'jeeguru:update-reload-at')

console.log('app_update_test: all checks passed')
