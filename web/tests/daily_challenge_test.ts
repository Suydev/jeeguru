import assert from 'node:assert/strict'
import { DAILY_CHALLENGE_LEGACY_CLAIM_KEY, DAILY_CHALLENGE_LEGACY_KEY, DAILY_DURATION_MS, EXAM_DATE, clearDailyRecords, configureDailyChallengeAccount, dailyChallengeStorageKey, listDailyRecords, saveDailyRecord, type DailyChallengeRecord } from '../src/lib/dailyChallenge.ts'
import { activityGrid, badgeLedger, sittingClock, streakState, totalXp, xpAward, STREAK_RULE, CATCH_UP_RULE } from '../src/lib/dailyChallengeEngine.ts'

// Node has no DOM storage: a minimal in-memory localStorage lets the storage
// scoping rules be exercised by exactly the code the browser runs.
if (!('localStorage' in globalThis)) {
  const map = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => { map.set(k, String(v)) },
      removeItem: (k: string) => { map.delete(k) },
      clear: () => { map.clear() },
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() { return map.size },
    },
  })
}

let fails = 0
function check(name: string, fn: () => void) {
  try { fn(); console.log(`PASS  ${name}`) } catch (e) { fails++; console.log(`FAIL  ${name}: ${(e as Error).message}`) }
}
const rec = (date: string, correct = 10, extra: Partial<DailyChallengeRecord> = {}): DailyChallengeRecord => ({
  date, completedAt: `${date}T10:00:00.000Z`, correct, total: 20, score: correct * 4, maxScore: 80,
  xp: xpAward(date, date, correct).xp, elapsedMs: 25 * 60_000, qids: [], ...extra,
})

check('sitting length is 30:00', () => {
  assert.equal(DAILY_DURATION_MS, 1_800_000)
  assert.equal(sittingClock(0, 0).label, '30:00')
  assert.equal(sittingClock(0, 0).expired, false)
})
check('clock enforces 30:00 (expires, elapsed capped)', () => {
  const c = sittingClock(1000, 1000 + 31 * 60_000)
  assert.equal(c.expired, true); assert.equal(c.remainingMs, 0); assert.equal(c.elapsedMs, DAILY_DURATION_MS); assert.equal(c.label, '00:00')
  assert.equal(sittingClock(0, 29 * 60_000 + 59_500).expired, false)
})
check('same-day XP = full', () => {
  const a = xpAward('2026-12-07', '2026-12-07', 20)
  assert.equal(a.xp, 100); assert.equal(a.catchUp, false); assert.equal(a.multiplier, 1)
  assert.equal(xpAward('2026-12-07', '2026-12-07', 13).xp, 65)
})
check('next-day XP = stated half discount', () => {
  const a = xpAward('2026-12-07', '2026-12-08', 20)
  assert.equal(a.xp, 50); assert.equal(a.fullXp, 100); assert.equal(a.catchUp, true); assert.equal(a.multiplier, 0.5)
  assert.match(CATCH_UP_RULE, /half XP/)
  assert.equal(xpAward('2026-12-07', '2026-12-20', 13).xp, 33)
})
check('streak counts scheduled days only (seeded)', () => {
  const r = [rec('2026-12-01'), rec('2026-12-02'), rec('2026-12-04'), rec('2026-12-05'), rec('2026-12-06')]
  assert.equal(streakState(r, '2026-12-06').current, 3)
  // today not yet done: streak measured to yesterday, not broken, not inflated
  assert.equal(streakState(r, '2026-12-07').current, 3)
  assert.equal(streakState(r, '2026-12-07').todayDone, false)
  // a missed day (12-07) breaks it on 12-08
  assert.equal(streakState(r, '2026-12-08').current, 0)
  assert.equal(streakState(r, '2026-12-08').best, 3)
  // a catch-up record for a past day fills only that scheduled day
  const filled = [...r, rec('2026-12-03', 10, { completedAt: '2026-12-06T09:00:00.000Z' })]
  assert.equal(streakState(filled, '2026-12-06').current, 6)
  assert.match(STREAK_RULE, /scheduled days/)
})
check('badges only on real achievements', () => {
  const none = badgeLedger([])
  assert.equal(none.length, 10); assert.equal(none.filter(b => b.earned).length, 0)
  const one = badgeLedger([rec('2026-12-01', 9)])
  assert.deepEqual(one.filter(b => b.earned).map(b => b.id), ['first-challenge'])
  const week = Array.from({ length: 7 }, (_, i) => rec(`2026-12-0${i + 1}`, 12))
  const w = Object.fromEntries(badgeLedger(week).map(b => [b.id, b]))
  assert.equal(w['streak-7'].earned, true); assert.equal(w['streak-7'].earnedOn, '2026-12-07')
  assert.equal(w['streak-3'].earnedOn, '2026-12-03')
  assert.equal(w['first-perfect'].earned, false); assert.equal(w['hundred-correct'].earned, false)
  const perfect = Object.fromEntries(badgeLedger([rec('2026-12-01', 19), rec('2026-12-03', 20)]).map(b => [b.id, b]))
  assert.equal(perfect['first-perfect'].earnedOn, '2026-12-03')
  assert.equal(perfect['streak-3'].earned, false)
  const unfinished = badgeLedger([rec('2026-12-01', 0, { total: 0 })])
  assert.equal(unfinished.filter(b => b.earned).length, 0)
})
check('XP total and grid come only from records, grid ends on exam day', () => {
  const r = [rec('2026-12-05', 20), rec('2026-12-06', 10)]
  assert.equal(totalXp(r), 150)
  const g = activityGrid(r, '2026-12-07', '2026-12-07')
  assert.equal(g[0].state, 'today'); assert.equal(g.at(-1)!.date, EXAM_DATE)
  assert.equal(g.filter(c => c.state === 'done').length, 0)
  const g2 = activityGrid(r, '2026-12-07')
  assert.deepEqual(g2.slice(0, 3).map(c => c.state), ['done', 'done', 'today'])
})

check('records are scoped by account id and date', () => {
  globalThis.localStorage?.clear()
  configureDailyChallengeAccount('account-a')
  saveDailyRecord(rec('2026-12-07', 17))
  assert.equal(listDailyRecords().length, 1)
  assert.match(dailyChallengeStorageKey(), /account-a$/)

  configureDailyChallengeAccount('account-b')
  assert.deepEqual(listDailyRecords(), [])
  saveDailyRecord(rec('2026-12-07', 3))
  assert.equal(listDailyRecords()[0].correct, 3)
  assert.match(dailyChallengeStorageKey(), /account-b$/)

  configureDailyChallengeAccount('account-a')
  assert.equal(listDailyRecords()[0].correct, 17)
  clearDailyRecords()
  assert.deepEqual(listDailyRecords(), [])
  configureDailyChallengeAccount('account-b')
  assert.equal(listDailyRecords()[0].correct, 3)
})

check('legacy global record is claimed once by the first signed-in account', () => {
  globalThis.localStorage?.clear()
  globalThis.localStorage?.setItem(DAILY_CHALLENGE_LEGACY_KEY, JSON.stringify({ version: 1, records: [rec('2026-12-08', 15)] }))
  configureDailyChallengeAccount('legacy-owner')
  assert.equal(listDailyRecords()[0].correct, 15)
  assert.equal(globalThis.localStorage?.getItem(DAILY_CHALLENGE_LEGACY_KEY), null)
  assert.equal(globalThis.localStorage?.getItem(DAILY_CHALLENGE_LEGACY_CLAIM_KEY), 'legacy-owner')
  configureDailyChallengeAccount('second-account')
  assert.deepEqual(listDailyRecords(), [])
})
console.log(fails ? `daily challenge: ${fails} FAILED` : 'daily challenge: all passed')
process.exit(fails ? 1 : 0)
