/**
 * Round 7 unit tests: cloudBridge delete propagation.
 * Run:  node --import ./register-alias.mjs web/tests/cloud_bridge_test.ts
 * (from web/tests/; the hook maps the app's `@/` alias to src/.)
 * Test-only, never in the app bundle.
 *
 * The server returns chat tombstones on pull (deletedAt set), but
 * syncOnSignIn used to skip them without deleting the local copy — so a
 * chat deleted on one device stayed in the other device's Past chats
 * forever, and asking a follow-up there resurrected it everywhere
 * (autosave bumped updatedAt, pushLocalChats pushed it live again and
 * the server's last-writer-wins upsert cleared the tombstone).
 * The merge must apply a tombstone that is strictly newer than the
 * local copy, and leave a newer local edit alone (it wins, by design).
 */
import assert from 'node:assert/strict'

import { listChats, readChat, writeChat, type StoredChat } from '../src/lib/chatStore.ts'
import { syncOnSignIn } from '../src/lib/cloudBridge.ts'
import type { ExchangeData } from '../src/lib/exchange.ts'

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
Object.defineProperty(globalThis, 'window', { value: { localStorage: mem }, configurable: true })

const T0 = 1_700_000_000_000
const iso = (ms: number) => new Date(ms).toISOString()

function exchange(): ExchangeData {
  return {
    id: 1,
    question: 'What is torque?',
    modeLabel: 'Adaptive',
    scopeLabel: 'Notes + PYQ',
    modeKey: 'adaptive',
    scopeKey: 'notes-pyq',
    phase: 'done',
    statusText: '',
    orbState: 'idle',
    ctx: null,
    variants: ['Torque is force times lever arm.'],
    variantIdx: 0,
    liveText: '',
    regenerating: false,
    pyqChoice: [],
    errorMessage: null,
    openedKeys: [],
  }
}

function seedChat(id: string, updatedAt: number): void {
  const chat: StoredChat = {
    id,
    title: 'What is torque?',
    createdAt: T0,
    updatedAt,
    exchangeCount: 1,
    settingsLabel: 'Adaptive · Notes + PYQ',
    exchanges: [exchange()],
  }
  const res = writeChat(chat)
  assert.equal(res.ok, true, 'seed chat must write')
}

function seedWatermark(mark: Record<string, number>): void {
  mem.setItem('jeeguru:cloud-push:v1', JSON.stringify(mark))
}

/** Fake server: pulls answer from the given tombstones; every PUT is recorded. */
function installFetch(tombstones: { id: string; updatedAt: number }[]) {
  const puts: { url: string; body: unknown }[] = []
  Object.defineProperty(globalThis, 'fetch', {
    value: async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? 'GET'
      if (method === 'GET' && url.startsWith('/api/sync/chats')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            collection: 'chats',
            serverNow: iso(T0 + 9000),
            records: tombstones.map((t) => ({
              id: t.id,
              payload: null,
              title: null,
              createdAt: iso(T0),
              updatedAt: iso(t.updatedAt),
              deletedAt: iso(t.updatedAt),
            })),
          }),
        }
      }
      if (method === 'GET' && url.startsWith('/api/sync/exchanges')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ collection: 'exchanges', serverNow: iso(T0 + 9000), records: [] }),
        }
      }
      if (method === 'PUT' && url.startsWith('/api/sync/')) {
        puts.push({ url, body: JSON.parse(init?.body ?? '{}') })
        const records = (JSON.parse(init?.body ?? '{}').records ?? []) as unknown[]
        return {
          ok: true,
          status: 200,
          json: async () => ({ collection: url.split('/').pop(), serverNow: iso(T0 + 9000), accepted: records }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    },
    configurable: true,
  })
  return puts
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

await test('a newer tombstone deletes the local copy and is not re-pushed', async () => {
  mem.clear()
  seedChat('chat-x', T0 + 1000)
  seedWatermark({ 'chat-x': T0 + 1000 })
  const puts = installFetch([{ id: 'chat-x', updatedAt: T0 + 2000 }])
  const changed = await syncOnSignIn()
  assert.equal(changed, true)
  assert.equal(readChat('chat-x'), null, 'local copy must be gone')
  assert.deepEqual(listChats(), [], 'Past chats must not list it')
  assert.deepEqual(
    puts.filter((p) => p.url === '/api/sync/chats'),
    [],
    'no tombstone re-push and no resurrection push for the deleted chat',
  )
})

await test('an older tombstone keeps a newer local edit, which then pushes live', async () => {
  mem.clear()
  seedChat('chat-x', T0 + 3000)
  seedWatermark({ 'chat-x': T0 + 1000 })
  const puts = installFetch([{ id: 'chat-x', updatedAt: T0 + 2000 }])
  const changed = await syncOnSignIn()
  assert.notEqual(readChat('chat-x'), null, 'newer local copy must survive')
  const chatPuts = puts.filter((p) => p.url === '/api/sync/chats')
  assert.equal(chatPuts.length, 1, 'the newer local chat is pushed')
  const sent = (chatPuts[0].body as { records: { deletedAt: unknown }[] }).records[0]
  assert.equal(sent.deletedAt, null, 'the push carries the live record, not a tombstone')
  assert.equal(changed, false, 'nothing was merged in')
})

await test('a tombstone for an unknown chat is a harmless no-op', async () => {
  mem.clear()
  const puts = installFetch([{ id: 'chat-ghost', updatedAt: T0 + 2000 }])
  const changed = await syncOnSignIn()
  assert.equal(changed, false)
  assert.deepEqual(puts, [])
})

await test('second sync pulls only since the watermark; push sends only changed exchanges', async () => {
  mem.clear()
  seedChat('chat-y', T0 + 1000)
  const gets: string[] = []
  const puts: { url: string; body: { records: { id: string }[] } }[] = []
  Object.defineProperty(globalThis, 'fetch', {
    value: async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? 'GET'
      if (method === 'GET') {
        gets.push(url)
        const records = url.startsWith('/api/sync/chats')
          ? [{ id: 'chat-y', payload: null, title: 'What is torque?', createdAt: iso(T0), updatedAt: iso(T0 + 500), deletedAt: null }]
          : []
        return { ok: true, status: 200, json: async () => ({ collection: 'x', serverNow: iso(T0 + 9000), records }) }
      }
      const body = JSON.parse(init?.body ?? '{}')
      puts.push({ url, body })
      return { ok: true, status: 200, json: async () => ({ collection: 'x', serverNow: iso(T0 + 9000), accepted: body.records }) }
    },
    configurable: true,
  })
  await syncOnSignIn()
  const firstExchangePuts = puts.filter((x) => x.url === '/api/sync/exchanges')
  assert.equal(firstExchangePuts.length, 1, 'first push sends the exchange')
  gets.length = 0
  puts.length = 0
  await syncOnSignIn()
  assert.ok(gets.length > 0 && gets.every((u) => u.includes('since=')), `second pull is incremental: ${gets}`)
  assert.deepEqual(puts.filter((x) => x.url === '/api/sync/exchanges'), [], 'unchanged exchange is not re-pushed')
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
