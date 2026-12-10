import assert from 'node:assert/strict'

// Seeded old-storage proof for the jeerag -> jeeguru rename migration
// (2026-12-10): a device full of pre-rename data must arrive under
// the new names with chats/deck/settings intact, old keys untouched,
// and a value already under a new name never overwritten.

function fakeStorage(seed: Record<string, string>) {
  const store = new Map(Object.entries(seed))
  return {
    store,
    get length() { return store.size },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  }
}

const chats = JSON.stringify([{ id: 'c1', title: 'Friction', messages: [] }])
const deck = JSON.stringify([{ id: 'd1', front: 'Gauss law' }])
const local = fakeStorage({
  'jeerag:chats:v2:acct-1': chats,
  'jeerag:chat:v2:c1': '{"id":"c1"}',
  'jeerag.deck.saved.v1': deck,
  'jeerag:theme:v1': 'scenery',
  'jeerag.voice': 'neerja',
  'jeerag.provider:acct-1': '{"model":"x"}',
  'jeerag:notebook:v1:acct-1': '[{"id":"n1"}]',
  'jeerag-wallpaper': 'forest',
  // Already migrated / written by the new build: must win.
  'jeeguru:theme:v1': 'dark',
  // Unrelated keys must not be touched or copied.
  'other-app:setting': 'keep',
  'jeeragx:not-ours': 'keep',
})
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: local,
})
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: fakeStorage({ 'jeerag:walk:open:v1': 'w1' }),
})

// Import runs the synchronous Web Storage copy.
const { migrateWebStorage, migrateLegacyDatabases } = await import(
  '../src/lib/storageMigration.ts'
)

assert.equal(local.store.get('jeeguru:chats:v2:acct-1'), chats)
assert.equal(local.store.get('jeeguru:chat:v2:c1'), '{"id":"c1"}')
assert.equal(local.store.get('jeeguru.deck.saved.v1'), deck)
assert.equal(local.store.get('jeeguru.voice'), 'neerja')
assert.equal(local.store.get('jeeguru.provider:acct-1'), '{"model":"x"}')
assert.equal(local.store.get('jeeguru:notebook:v1:acct-1'), '[{"id":"n1"}]')
assert.equal(local.store.get('jeeguru-wallpaper'), 'forest')
// New-name value wins over the old copy.
assert.equal(local.store.get('jeeguru:theme:v1'), 'dark')
// Old keys left untouched as the one-release fallback.
assert.equal(local.store.get('jeerag:chats:v2:acct-1'), chats)
assert.equal(local.store.get('jeerag:theme:v1'), 'scenery')
// Unrelated keys neither copied nor changed.
assert.equal(local.store.get('other-app:setting'), 'keep')
assert.equal(local.store.has('jeeguru:not-ours'), false)
assert.equal(local.store.has('jeegurux:not-ours'), false)

// Session storage migrated too.
const session = (globalThis as { sessionStorage: ReturnType<typeof fakeStorage> })
  .sessionStorage
assert.equal(session.store.get('jeeguru:walk:open:v1'), 'w1')

// Idempotent: a second run copies nothing.
assert.equal(migrateWebStorage(local), 0)

// Async half is a safe no-op without IndexedDB/Cache Storage (node).
await migrateLegacyDatabases()

console.log('storage migration test: all assertions passed')
