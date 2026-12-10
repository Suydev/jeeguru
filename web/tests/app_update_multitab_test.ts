import assert from 'node:assert/strict'

// Multi-tab update safety: when another tab applies a downloaded
// update, the new shell takes control of THIS tab too. The PWA
// register code would reload this page itself at that moment —
// mid-drill, mid-answer, mid-walk. appUpdate owns the decision
// instead (onNeedReload -> handleNewBuildControlling): the reload
// waits for this tab's own safe moment, then applies promptly when
// the last blocker clears, exactly once.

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

const { handleNewBuildControlling, setUpdateBusy, consumeUpdatedNotice } =
  await import('../src/lib/appUpdate.ts')

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// This tab is mid-drill when the other tab applies the update.
setUpdateBusy('drill', true)
handleNewBuildControlling()
await sleep(300)
assert.equal(reloads, 0, 'busy tab reloaded when another tab applied the update')

// A second blocker joining and leaving must not release it early.
setUpdateBusy('draft', true)
setUpdateBusy('drill', false)
await sleep(300)
assert.equal(reloads, 0, 'reload fired while a blocker was still set')

// The last blocker clears: the reload applies at that safe moment
// (promptly — not up to the 30 s busy re-check later).
setUpdateBusy('draft', false)
const deadline = Date.now() + 5_000
while (reloads === 0 && Date.now() < deadline) await sleep(50)
assert.equal(reloads, 1, 'reload never applied after the tab went idle')
assert.equal(consumeUpdatedNotice(), true, 'updated notice not armed')

// A repeat control-change in the same page life must not reload again.
handleNewBuildControlling()
await sleep(300)
assert.equal(reloads, 1, 'a second reload was applied — loop risk')

console.log('app_update_multitab_test: all checks passed')
