/**
 * Round 20 unit tests: the sign-in sync never imports another account's
 * chats (Bug 2, sync layer).
 * Run:  node --import ./register-alias.mjs web/tests/chat_sync_account_test.ts
 * (from web/tests/; the hook maps the app's `@/` alias to src/.)
 * Test-only, never in the app bundle.
 *
 * With an unscoped local store, a fresh account's sign-in sync found an
 * empty cloud and bulk-imported every local chat — including the previous
 * account's — into its own cloud. With per-account keys the fresh
 * account's local store is empty, so there is nothing to import, and the
 * push watermark is per account too, so the previous account's pushed ids
 * never ride into the new account's push pass.
 */
import assert from 'node:assert/strict'

import {
  configureAccountChats,
  listChats,
  writeChat,
  type StoredChat,
} from '../src/lib/chatStore.ts'
import { pushLocalChats, syncOnSignIn } from '../src/lib/cloudBridge.ts'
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

function seedChat(id: string, updatedAt: number = T0 + 1000): void {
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

/** Fake server: empty cloud; every PUT/POST is recorded. */
function installFetch() {
  const calls: { url: string; method: string; body: unknown }[] = []
  Object.defineProperty(globalThis, 'fetch', {
    value: async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? 'GET'
      calls.push({ url, method, body: init?.body ? JSON.parse(init.body) : undefined })
      if (method === 'GET' && url.startsWith('/api/sync/')) {
        const coll = url.split('/api/sync/')[1].split('?')[0]
        return {
          ok: true,
          status: 200,
          json: async () => ({ collection: coll, serverNow: iso(T0 + 9000), records: [] }),
        }
      }
      if (method === 'POST' && url === '/api/sync/import') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, importedAt: iso(T0 + 9000), counts: {} }),
        }
      }
      if (method === 'PUT' && url.startsWith('/api/sync/')) {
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
  return calls
}

function reset(): void {
  mem.clear()
  configureAccountChats(null)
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

await test('a fresh account imports nothing and inherits no local chats', async () => {
  reset()
  // Account A uses the device, then signs out.
  seedChat('chat-a')
  configureAccountChats('acc-a')
  const callsA = installFetch()
  await syncOnSignIn()
  const importA = callsA.filter((c) => c.url === '/api/sync/import')
  assert.equal(importA.length, 1, 'A imports its own local chats once')
  const importedIds = ((importA[0].body as { chats: { id: string }[] }).chats ?? []).map((c) => c.id)
  assert.deepEqual(importedIds, ['chat-a'], 'A imports only its own chat')

  // Account B signs in on the same device.
  configureAccountChats('acc-b')
  assert.deepEqual(listChats(), [], 'B local list is empty')
  const callsB = installFetch()
  await syncOnSignIn()
  const importB = callsB.filter((c) => c.url === '/api/sync/import')
  assert.deepEqual(importB, [], 'B imports nothing — there is nothing of B local')
  const pushedIds = callsB
    .filter((c) => c.url === '/api/sync/chats' && c.method === 'PUT')
    .flatMap((c) => ((c.body as { records: { id: string }[] }).records ?? []).map((r) => r.id))
  assert.ok(!pushedIds.includes('chat-a'), 'B push pass never carries A chat id')
  assert.deepEqual(listChats(), [], 'B still sees no chats after its sync')
})

await test('the push watermark is per account', async () => {
  reset()
  seedChat('chat-a')
  configureAccountChats('acc-a')
  // A pushed its chat (watermark under A's key).
  const calls = installFetch()
  await pushLocalChats()
  assert.equal(mem.getItem('jeeguru:cloud-push:v1:acc-a')?.includes('chat-a'), true)
  assert.equal(mem.getItem('jeeguru:cloud-push:v1'), null, 'no global watermark is written')
  // B's push pass starts from an empty watermark: nothing of A is pushed,
  // and no tombstone is raised for A's ids.
  configureAccountChats('acc-b')
  const callsB = installFetch()
  await pushLocalChats()
  const chatPuts = callsB.filter((c) => c.url === '/api/sync/chats' && c.method === 'PUT')
  assert.deepEqual(chatPuts, [], 'B pushes nothing for A ids')
  void calls
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
