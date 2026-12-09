import assert from 'node:assert/strict'

// Integration test of the REAL apply scheduler in src/lib/appUpdate.ts,
// with only the browser edges shimmed (sessionStorage, window.location).
// It proves the safe-moment rule end to end: a pending reload waits
// while a blocker is set, then applies at the ~30s re-check once the
// blocker clears — and never applies twice.

const store = new Map<string, string>()
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  },
})

let reloads = 0
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    location: { reload: () => { reloads += 1 } },
    setInterval: globalThis.setInterval,
  },
})

const { requestReloadForStaleChunk, setUpdateBusy } = await import(
  '../src/lib/appUpdate.ts'
)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// A stale chunk asks for a reload while the student has an unsent
// draft: the reload must NOT happen now.
setUpdateBusy('draft', true)
requestReloadForStaleChunk()
await sleep(1500)
assert.equal(reloads, 0, 'reload fired while a blocker was set')

// The student sends/clears the draft: the ~30s re-check applies it.
setUpdateBusy('draft', false)
const deadline = Date.now() + 45_000
while (reloads === 0 && Date.now() < deadline) await sleep(500)
assert.equal(reloads, 1, 'reload never applied after the blocker cleared')

// A second request in the same page life must not reload again.
requestReloadForStaleChunk()
await sleep(2000)
assert.equal(reloads, 1, 'a second reload was applied — loop risk')

console.log('app_update_scheduler_test: all checks passed')
