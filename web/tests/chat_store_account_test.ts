/**
 * Round 20 unit tests: the chat store is per account (Bug 2) and notifies
 * mounted lists when it changes under them (Bug 1).
 * Run:  node --import ./register-alias.mjs web/tests/chat_store_account_test.ts
 * (from web/tests/; the hook maps the app's `@/` alias to src/.)
 * Test-only, never in the app bundle.
 *
 * Bug 2: the chat store was the one local store that was NOT scoped by
 * account — notebook, pinned chats, the deck registry, drill state, daily
 * challenge, missed cards and concept cards all key their storage by
 * account, but chats lived under the global `jeeguru:chats:v2`. Two accounts
 * signing in on one device shared one index, so the second account
 * inherited the first's chats locally and the sign-in import uploaded them
 * into its cloud. Chats must live under `jeeguru:chats:v2:<accountId>`,
 * with the bare legacy keys as the signed-out scratch scope.
 *
 * Bug 1: the list was a mount-time snapshot — a sign-in sync landing after
 * the shell mounted (slow network) left Past chats showing the pre-sync
 * state until a reload. The store must notify subscribers on every write,
 * delete, clear and scope change.
 */
import assert from 'node:assert/strict'

import {
  chatAccountScope,
  chatIndexKey,
  clearChats,
  configureAccountChats,
  deleteChat,
  listChats,
  readChat,
  subscribeChats,
  writeChat,
  type StoredChat,
} from '../src/lib/chatStore.ts'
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

function seedChat(id: string, title = 'What is torque?', updatedAt: number = T0 + 1000): void {
  const chat: StoredChat = {
    id,
    title,
    createdAt: T0,
    updatedAt,
    exchangeCount: 1,
    settingsLabel: 'Adaptive · Notes + PYQ',
    exchanges: [exchange()],
  }
  const res = writeChat(chat)
  assert.equal(res.ok, true, 'seed chat must write')
}

/** Back to the signed-out scratch scope with a clean store. */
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

await test('signed-out writes land under the bare legacy keys', () => {
  reset()
  seedChat('chat-scratch')
  assert.equal(chatAccountScope(), null)
  assert.equal(chatIndexKey(), 'jeeguru:chats:v2')
  assert.equal(mem.getItem('jeeguru:chats:v2')?.includes('chat-scratch'), true)
  assert.equal(listChats().length, 1)
})

await test('signing in adopts the scratch chats into the account scope', () => {
  reset()
  seedChat('chat-scratch')
  configureAccountChats('acc-a')
  assert.equal(chatAccountScope(), 'acc-a')
  assert.equal(chatIndexKey(), 'jeeguru:chats:v2:acc-a')
  assert.equal(mem.getItem('jeeguru:chats:v2'), null, 'scratch index must be empty after adoption')
  assert.equal(mem.getItem('jeeguru:chat:v2:acc-a:chat-scratch')?.includes('Torque'), true)
  assert.deepEqual(listChats().map((c) => c.id), ['chat-scratch'])
  assert.notEqual(readChat('chat-scratch'), null)
})

await test('a second account sees none of the first account chats', () => {
  reset()
  seedChat('chat-a')
  configureAccountChats('acc-a')
  assert.equal(listChats().length, 1)
  configureAccountChats('acc-b')
  assert.deepEqual(listChats(), [], 'B starts with an empty list')
  assert.equal(readChat('chat-a'), null, 'B cannot read A chat by id')
  seedChat('chat-b', 'What is entropy?')
  assert.deepEqual(listChats().map((c) => c.id), ['chat-b'])
  configureAccountChats('acc-a')
  assert.deepEqual(listChats().map((c) => c.id), ['chat-a'], 'A chats are untouched by B')
  assert.equal(readChat('chat-b'), null, 'A cannot read B chat by id')
})

await test('signing out shows only the signed-out scratch, never account chats', () => {
  reset()
  seedChat('chat-a')
  configureAccountChats('acc-a')
  configureAccountChats(null)
  assert.deepEqual(listChats(), [])
  assert.equal(readChat('chat-a'), null)
  seedChat('chat-scratch-2', 'Signed-out question')
  configureAccountChats('acc-a')
  assert.deepEqual(
    listChats().map((c) => c.id).sort(),
    ['chat-a', 'chat-scratch-2'].sort(),
    'signed-out work joins the account on sign-in',
  )
})

await test('a chat already in the account scope is not duplicated by adoption', () => {
  reset()
  seedChat('chat-a')
  configureAccountChats('acc-a')
  configureAccountChats(null)
  // A stale duplicate under the scratch keys (same id, same chat).
  mem.setItem(
    'jeeguru:chats:v2',
    JSON.stringify([{ id: 'chat-a', title: 'What is torque?', createdAt: T0, updatedAt: T0 + 1000, exchangeCount: 1, settingsLabel: '' }]),
  )
  mem.setItem('jeeguru:chat:v2:chat-a', JSON.stringify({ id: 'chat-a', exchanges: [exchange()] }))
  configureAccountChats('acc-a')
  assert.deepEqual(listChats().map((c) => c.id), ['chat-a'], 'no duplicate row')
  assert.equal(mem.getItem('jeeguru:chats:v2'), null, 'scratch index drained')
})

await test('subscribers are notified on write, delete, clear and scope change', () => {
  reset()
  let calls = 0
  const unsub = subscribeChats(() => { calls += 1 })
  seedChat('chat-1')
  assert.equal(calls, 1, 'write notifies')
  deleteChat('chat-1')
  assert.equal(calls, 2, 'delete notifies')
  seedChat('chat-2')
  assert.equal(calls, 3, 'second write notifies')
  clearChats()
  assert.equal(calls, 4, 'clear notifies')
  configureAccountChats('acc-a')
  assert.equal(calls, 5, 'scope change notifies')
  unsub()
  seedChat('chat-3')
  assert.equal(calls, 5, 'unsubscribed listener stays silent')
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
