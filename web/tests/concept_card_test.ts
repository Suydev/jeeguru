import assert from 'node:assert/strict'

import {
  ConceptCardFailedError,
  conceptCardPlainText,
  parseConceptCard,
  type ConceptCard,
} from '../src/lib/conceptCardApi.ts'

let passed = 0
let failed = 0
function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1
      console.log(`PASS  ${name}`)
    })
    .catch((error: unknown) => {
      failed += 1
      console.log(`FAIL  ${name}\n      ${(error as Error).message}`)
    })
}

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

const PAYLOAD = {
  qid: 'q-1',
  title: 'Locus from Re and Im Conditions',
  subject: 'Mathematics',
  chapter: 'Complex Numbers',
  topic: 'Locus & Regions',
  concept: 'Put $z = x + iy$ and separate real and imaginary parts.',
  callout: { title: 'Two Tests', lines: ['$w$ real: $w = \\bar w$'] },
  asks: [
    { pattern: 'A fraction is real', move: 'Set $w = \\bar w$' },
    { pattern: 'Re of a fraction = k', move: 'Multiply by the conjugate' },
  ],
  remember: ['Remove the point where the denominator is 0.', 'Circle vs line check.'],
}

const store = await import('../src/lib/conceptCardStore.ts')

await test('parser accepts a valid card', () => {
  const card = parseConceptCard(PAYLOAD, 'fallback')
  assert.equal(card.qid, 'q-1')
  assert.equal(card.title, PAYLOAD.title)
  assert.equal(card.callout?.title, 'Two Tests')
  assert.equal(card.asks.length, 2)
})

await test('parser rejects unusable payloads', () => {
  assert.throws(() => parseConceptCard(null, 'x'), ConceptCardFailedError)
  assert.throws(() => parseConceptCard({ concept: 'c' }, 'x'), ConceptCardFailedError)
  assert.throws(
    () => parseConceptCard({ ...PAYLOAD, asks: [PAYLOAD.asks[0]] }, 'x'),
    ConceptCardFailedError,
  )
  assert.throws(
    () => parseConceptCard({ ...PAYLOAD, remember: ['one'] }, 'x'),
    ConceptCardFailedError,
  )
})

await test('plain text carries every section for the deck', () => {
  const card = parseConceptCard(PAYLOAD, 'x') as ConceptCard
  const text = conceptCardPlainText(card)
  assert.match(text, /separate real and imaginary/)
  assert.match(text, /How JEE asks it:/)
  assert.match(text, /Remember:/)
})

await test('store saves once and keeps state across a re-save', () => {
  store.configureConceptCards(null)
  store.clearConceptCards()
  const card = parseConceptCard(PAYLOAD, 'x')
  const saved = store.saveGeneratedCard(card)
  assert.equal(saved.state, 'none')
  store.setConceptCardState('q-1', 'memorized')
  const again = store.saveGeneratedCard(card)
  assert.equal(again.state, 'memorized')
  assert.equal(store.getStoredCard('q-1')?.state, 'memorized')
})

await test('state setter records the deck card id', () => {
  store.configureConceptCards(null)
  store.clearConceptCards()
  store.saveGeneratedCard(parseConceptCard({ ...PAYLOAD, qid: 'q-2' }, 'x'))
  store.setConceptCardState('q-2', 'need-revision', 42)
  assert.equal(store.getStoredCard('q-2')?.state, 'need-revision')
  assert.equal(store.getStoredCard('q-2')?.deckCardId, 42)
  store.setConceptCardState('q-2', 'memorized')
  assert.equal(store.getStoredCard('q-2')?.state, 'memorized')
  assert.equal(store.getStoredCard('q-2')?.deckCardId, 42)
})

await test('cards are account-scoped', () => {
  store.configureConceptCards('account-b')
  assert.equal(store.getStoredCard('q-2'), undefined)
  store.configureConceptCards(null)
  assert.equal(store.getStoredCard('q-2')?.state, 'memorized')
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
