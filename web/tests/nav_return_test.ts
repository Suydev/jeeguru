// Navigation persistence tests (Suyash, 2026-12-11): drill ->
// concept -> back restores the same drill, never home; chains pop
// one place at a time; empty stack is the only home.
// Run: node --experimental-strip-types web/tests/nav_return_test.ts
import assert from 'node:assert'
import {
  MAX_RETURN_DEPTH,
  peekReturnPlace,
  popReturnPlace,
  pushReturnPlace,
  type ReturnPlace,
} from '../src/lib/navReturn.ts'

let passed = 0
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log('ok', name) }

const drill: ReturnPlace = {
  kind: 'drill',
  drillChapter: { id: 'rot', name: 'Rotational Motion' },
  attemptSession: null,
}
const attempt: ReturnPlace = {
  kind: 'drill',
  drillChapter: null,
  attemptSession: { qids: ['q1', 'q2'], startIndex: 1, title: 'Attempt' },
}
const concept: ReturnPlace = {
  kind: 'concept',
  target: { bankChapter: 'Rotational Motion', bankSubject: 'Physics' },
  chapter: null,
}

check('drill -> concept -> back restores same drill', () => {
  const stack = pushReturnPlace([], drill)
  const { place, stack: after } = popReturnPlace(stack)
  assert.deepEqual(place, drill)
  assert.equal(after.length, 0)
})

check('attempt session position rides along', () => {
  const { place } = popReturnPlace(pushReturnPlace([], attempt))
  assert.equal(place?.kind, 'drill')
  if (place?.kind === 'drill') assert.equal(place.attemptSession?.startIndex, 1)
})

check('chain pops one place at a time, most recent first', () => {
  let stack = pushReturnPlace([], drill)
  stack = pushReturnPlace(stack, concept)
  stack = pushReturnPlace(stack, attempt)
  assert.deepEqual(popReturnPlace(stack).place, attempt)
  stack = popReturnPlace(stack).stack
  assert.deepEqual(popReturnPlace(stack).place, concept)
  stack = popReturnPlace(stack).stack
  assert.deepEqual(popReturnPlace(stack).place, drill)
})

check('empty stack back is home (null)', () => {
  assert.equal(popReturnPlace([]).place, null)
  assert.equal(peekReturnPlace([]), null)
})

check('empty drill place is not pushed', () => {
  const stack = pushReturnPlace([], {
    kind: 'drill',
    drillChapter: null,
    attemptSession: null,
  })
  assert.equal(stack.length, 0)
})

check('duplicate consecutive place not pushed twice', () => {
  const stack = pushReturnPlace(pushReturnPlace([], drill), drill)
  assert.equal(stack.length, 1)
})

check('depth bounded, oldest dropped', () => {
  let stack: ReturnPlace[] = []
  for (let i = 0; i < MAX_RETURN_DEPTH + 4; i++) {
    stack = pushReturnPlace(stack, {
      kind: 'concept',
      target: { bankChapter: `Ch${i}` },
      chapter: null,
    })
  }
  assert.equal(stack.length, MAX_RETURN_DEPTH)
  assert.equal(peekReturnPlace(stack)?.kind, 'concept')
})

check('push/pop never mutate the input stack', () => {
  const stack = pushReturnPlace([], drill)
  const frozen = [...stack]
  pushReturnPlace(stack, concept)
  popReturnPlace(stack)
  assert.deepEqual(stack, frozen)
})

console.log(`${passed} nav-return checks pass`)
