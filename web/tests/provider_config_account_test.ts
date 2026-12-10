/**
 * Round 23 unit tests: the BYO provider config is per account.
 * Run:  node --import ./register-alias.mjs web/tests/provider_config_account_test.ts
 * (from web/tests/; the hook maps the app's `@/` alias to src/.)
 * Test-only, never in the app bundle.
 *
 * The config holds the student's own API key but lived under one global
 * `jeeguru.provider` key — the one personal store not scoped by account.
 * Two accounts signing in on one device shared it: the second account
 * asked on the first's key and bill, and could read the key back out of
 * Settings. It must live under `jeeguru.provider:<accountId>`, with the
 * bare legacy key adopted exactly once on sign-in so nobody's saved key
 * vanishes on upgrade.
 */
import assert from 'node:assert/strict'

import {
  clearProviderConfig,
  configureAccountProvider,
  loadProviderConfig,
  saveProviderConfig,
} from '../src/lib/api.ts'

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

const A = { baseUrl: 'https://a.example/v1', apiKey: 'A-SECRET', format: 'openai-chat' as const, model: 'a-model' }
const B = { baseUrl: 'https://b.example/v1', apiKey: 'B-SECRET', format: 'anthropic' as const, model: 'b-model' }

let passed = 0
function check(name: string, fn: () => void) {
  fn()
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

check('account B never sees account A config on the same device', () => {
  configureAccountProvider('account-a')
  saveProviderConfig(A)
  assert.equal(loadProviderConfig()?.apiKey, 'A-SECRET')
  configureAccountProvider(null) // A signs out
  assert.equal(loadProviderConfig(), null)
  configureAccountProvider('account-b') // B signs in
  assert.equal(loadProviderConfig(), null)
})

check('each account keeps its own config across switches', () => {
  saveProviderConfig(B)
  configureAccountProvider('account-a')
  assert.deepEqual(loadProviderConfig(), A)
  configureAccountProvider('account-b')
  assert.deepEqual(loadProviderConfig(), B)
})

check('clear removes only the current account config', () => {
  clearProviderConfig()
  assert.equal(loadProviderConfig(), null)
  configureAccountProvider('account-a')
  assert.deepEqual(loadProviderConfig(), A)
})

check('legacy bare-key config is adopted once, then drained', () => {
  configureAccountProvider(null)
  mem.setItem('jeeguru.provider', JSON.stringify(B))
  configureAccountProvider('account-c')
  assert.deepEqual(loadProviderConfig(), B)
  assert.equal(mem.getItem('jeeguru.provider'), null)
  configureAccountProvider(null)
  configureAccountProvider('account-d')
  assert.equal(loadProviderConfig(), null)
})

check('legacy config never overwrites an account own config', () => {
  configureAccountProvider(null)
  mem.setItem('jeeguru.provider', JSON.stringify(B))
  configureAccountProvider('account-a')
  assert.deepEqual(loadProviderConfig(), A)
  assert.equal(mem.getItem('jeeguru.provider'), null)
})

console.log(`provider_config_account_test: ${passed}/5 PASS`)
