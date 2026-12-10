/** Missed Concept Cards study-state store gate (Phase 3, slice 2):
 *  per-account scoping, set/toggle/clear, counters over live card keys,
 *  persistence across a scope reset, and isolation between accounts. */
import assert from 'node:assert/strict'

// Node has no DOM storage: a minimal in-memory localStorage lets the
// store run its real persistence path (same shim as notebook_test.ts).
if (!('localStorage' in globalThis)) {
  const mem = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
      setItem: (k: string, v: string) => void mem.set(k, String(v)),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
    },
  })
}

import {
  configureMissedCardStates,
  countMissedCardStates,
  missedCardStates,
  missedCardStatesStorageKey,
  setMissedCardState,
} from '../src/lib/missedCardStates.ts'

let fails = 0
function check(name: string, fn: () => void) {
  try { fn(); console.log(`PASS  ${name}`) } catch (e) { fails++; console.log(`FAIL  ${name}: ${(e as Error).message}`) }
}

const K1 = 'physics::electrostatics::potential'
const K2 = 'physics::electrostatics::capacitance'
const K3 = 'physics::thermodynamics::heat-engines'

check('signed-out scope is the default', () => {
  assert.equal(
    missedCardStatesStorageKey(),
    'jeeguru:missed-concepts:v1:signed-out',
  )
  assert.deepEqual(missedCardStates(), {})
})

check('set, toggle-off and clear', () => {
  configureMissedCardStates('student-a')
  setMissedCardState(K1, 'bookmarked')
  setMissedCardState(K2, 'memorised')
  assert.deepEqual(missedCardStates(), { [K1]: 'bookmarked', [K2]: 'memorised' })
  // Setting the same state again toggles it off.
  setMissedCardState(K1, 'bookmarked')
  assert.deepEqual(missedCardStates(), { [K2]: 'memorised' })
  // A different state replaces; null clears.
  setMissedCardState(K2, 'need-revision')
  assert.deepEqual(missedCardStates(), { [K2]: 'need-revision' })
  setMissedCardState(K2, null)
  assert.deepEqual(missedCardStates(), {})
})

check('counters count only the keys they are given', () => {
  setMissedCardState(K1, 'bookmarked')
  setMissedCardState(K2, 'bookmarked')
  setMissedCardState(K3, 'memorised')
  assert.deepEqual(countMissedCardStates([K1, K2, K3]), {
    bookmarked: 2,
    memorised: 1,
    'need-revision': 0,
  })
  // A state on a card that no longer exists is not counted.
  assert.deepEqual(countMissedCardStates([K1]), {
    bookmarked: 1,
    memorised: 0,
    'need-revision': 0,
  })
})

check('states persist across a scope reset (reload)', () => {
  configureMissedCardStates(null)
  configureMissedCardStates('student-a')
  assert.deepEqual(missedCardStates(), {
    [K1]: 'bookmarked',
    [K2]: 'bookmarked',
    [K3]: 'memorised',
  })
})

check('accounts are isolated', () => {
  configureMissedCardStates('student-b')
  assert.equal(
    missedCardStatesStorageKey(),
    'jeeguru:missed-concepts:v1:student-b',
  )
  assert.deepEqual(missedCardStates(), {})
  setMissedCardState(K1, 'need-revision')
  configureMissedCardStates('student-a')
  assert.equal(missedCardStates()[K1], 'bookmarked')
  configureMissedCardStates('student-b')
  assert.equal(missedCardStates()[K1], 'need-revision')
})

console.log(fails === 0 ? 'ALL MISSED-CARD STATE TESTS PASS' : `${fails} FAILURES`)
process.exit(fails === 0 ? 0 : 1)
