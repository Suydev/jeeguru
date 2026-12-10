import assert from 'node:assert/strict'

import { deckDateAfter, deckLocalDate } from '../src/lib/deckStore.ts'

// Due dates are the student's calendar dates, never UTC's. The old code
// mixed a UTC "today" with a local "+N days": graded at 01:00 IST with a
// 1-day interval, the due string was that same local date and UTC rolled
// onto it at 05:30 IST — the card came due again the same morning.
// Local-time constructors keep these assertions true in every timezone.
let fails = 0
function check(name: string, fn: () => void) {
  try { fn(); console.log(`PASS  ${name}`) } catch (e) { fails++; console.log(`FAIL  ${name}: ${(e as Error).message}`) }
}

check('local date is the student calendar date, early morning included', () => {
  assert.equal(deckLocalDate(new Date(2026, 0, 3, 1, 0, 0)), '2026-01-03')
  assert.equal(deckLocalDate(new Date(2026, 0, 3, 23, 59, 0)), '2026-01-03')
  assert.equal(deckLocalDate(new Date(2026, 11, 31, 12, 0, 0)), '2026-12-31')
})

check('a 1-day interval graded after midnight is due tomorrow, not today', () => {
  assert.equal(deckDateAfter(1, new Date(2026, 0, 3, 1, 0, 0)), '2026-01-04')
  assert.equal(deckDateAfter(1, new Date(2026, 0, 3, 23, 0, 0)), '2026-01-04')
  assert.equal(deckDateAfter(3, new Date(2026, 0, 3, 4, 0, 0)), '2026-01-06')
  assert.equal(deckDateAfter(1, new Date(2026, 0, 31, 1, 0, 0)), '2026-02-01')
})

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`)
process.exit(fails === 0 ? 0 : 1)
