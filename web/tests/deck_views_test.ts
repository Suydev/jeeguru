/**
 * Deck auto-views unit test. Run: node --no-warnings web/tests/deck_views_test.ts
 * Wrapped by web/tests/check_deck_views.py. Test-only, never in the bundle.
 */
import assert from 'node:assert/strict'

import {
  UNSORTED,
  buildDeckView,
  groupByChapter,
  groupByTest,
  searchCards,
  sortCards,
} from '../src/lib/deckViews.ts'
import type { DeckCard } from '../src/lib/deckTypes.ts'

let n = 0
function card(id: number, question: string, topic: string | null, created: string, reps = 0, file: string | null = null): DeckCard {
  return { id, question, answer: 'a', file, page: null, diagram: null, topic, due: '2026-12-07', interval: 0, ease: 2.5, reps, lapses: 0, created }
}

// 3 chapters, 2 sittings (JEE Main 2023 older, JEE Advanced 2024 newer),
// one answer save from a note (chapter, no sitting) and one bare card.
const DECK: DeckCard[] = [
  card(1, 'Block on incline just slipping', 'JEE Main · 2023 · Friction', '2026-12-01T10:00:00Z', 2),
  card(2, 'Spring-block constraint', 'JEE Main · 2023 · Laws of Motion', '2026-12-01T10:05:00Z', 0),
  card(3, 'Rolling disc energy', 'JEE Advanced · 2024 · Rotational Motion', '2026-12-05T09:00:00Z', 5),
  card(4, 'Limiting friction on a wedge', 'JEE Advanced · 2024 · Friction', '2026-12-05T09:10:00Z', 1),
  card(5, 'Why does f <= mu N hold?', 'Laws of Motion', '2026-12-03T08:00:00Z', 3, 'notes.pdf'),
  card(6, 'A doubt with no metadata', null, '2026-12-06T08:00:00Z', 0),
]

function t(name: string, fn: () => void) {
  fn()
  n += 1
  console.log(`PASS  ${name}`)
}

const ids = (cs: DeckCard[]) => cs.map((c) => c.id)
const shape = (gs: { key: string; cards: DeckCard[] }[]) =>
  gs.map((g) => [g.key, ids(g.cards).sort((a, b) => a - b)])

t('chapter view groups exactly (A-Z, Unsorted last)', () => {
  assert.deepEqual(shape(groupByChapter(DECK)), [
    ['Friction', [1, 4]],
    ['Laws of Motion', [2, 5]],
    ['Rotational Motion', [3]],
    [UNSORTED, [6]],
  ])
})

t('test view groups exactly (newest sitting first, Unsorted last)', () => {
  assert.deepEqual(shape(groupByTest(DECK)), [
    ['JEE Advanced · 2024', [3, 4]],
    ['JEE Main · 2023', [1, 2]],
    [UNSORTED, [5, 6]],
  ])
})

t('metadata-less card lands in Unsorted in both views, never dropped', () => {
  for (const gs of [groupByChapter(DECK), groupByTest(DECK)]) {
    const u = gs.find((g) => g.key === UNSORTED)
    assert.ok(u && u.unsorted && ids(u.cards).includes(6))
    assert.equal(gs.reduce((s, g) => s + g.cards.length, 0), DECK.length)
  }
})

t('one store: grouped cards are the same objects, not copies', () => {
  const flat = groupByChapter(DECK).flatMap((g) => g.cards)
  for (const c of flat) assert.ok(DECK.includes(c))
})

t('search narrows by chapter name', () => {
  assert.deepEqual(ids(searchCards(DECK, 'friction')).sort(), [1, 4])
  const v = buildDeckView(DECK, 'chapter', 'newest', 'Rotational')
  assert.deepEqual(shape(v.groups!), [['Rotational Motion', [3]]])
})

t('search narrows by question text; empty query keeps all', () => {
  assert.deepEqual(ids(searchCards(DECK, 'spring-block')), [2])
  assert.equal(searchCards(DECK, '  ').length, DECK.length)
  assert.equal(searchCards(DECK, 'no such thing').length, 0)
})

t('sort newest', () => {
  assert.deepEqual(ids(sortCards(DECK, 'newest')), [6, 4, 3, 5, 2, 1])
})

t('sort chapter A-Z (no-chapter last)', () => {
  assert.deepEqual(ids(sortCards(DECK, 'chapter')), [4, 1, 5, 2, 3, 6])
})

t('sort most-revised first', () => {
  assert.deepEqual(ids(sortCards(DECK, 'revised')), [3, 5, 1, 4, 6, 2])
})

t('list view stays flat', () => {
  const v = buildDeckView(DECK, 'list', 'newest', '')
  assert.equal(v.groups, null)
  assert.equal(v.cards.length, DECK.length)
})

t('ambiguous 2-part topic with a year is not a chapter', () => {
  const c = card(9, 'q', 'PYQ · 2023', '2026-12-01T00:00:00Z')
  assert.equal(groupByChapter([c])[0].key, UNSORTED)
  assert.equal(groupByTest([c])[0].key, 'PYQ · 2023')
})

t('chapter labels differing only by case are one group', () => {
  const a = card(10, 'q1', 'JEE Main · 2023 · Friction', '2026-12-02T00:00:00Z')
  const b = card(11, 'q2', 'friction', '2026-12-01T00:00:00Z')
  assert.deepEqual(shape(groupByChapter([a, b])), [['Friction', [10, 11]]])
})

t('a chapter literally named Unsorted is not merged with the Unsorted bucket', () => {
  const a = card(12, 'q', 'Unsorted', '2026-12-02T00:00:00Z')
  const b = card(13, 'q', null, '2026-12-01T00:00:00Z')
  const gs = groupByChapter([a, b])
  assert.equal(gs.length, 2)
  assert.deepEqual(gs.map((g) => g.unsorted), [false, true])
})

console.log(`deck views: ${n} checks passed`)
