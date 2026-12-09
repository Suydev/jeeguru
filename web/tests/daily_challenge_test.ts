import assert from 'node:assert/strict'
import * as daily from '../src/lib/dailyChallenge.ts'
import { DAILY_CHALLENGE_LEGACY_CLAIM_KEY, DAILY_CHALLENGE_LEGACY_KEY, EXAM_DATE, clearActiveDailySitting, clearDailyRecords, configureDailyChallengeAccount, dailyChallengeStorageKey, getActiveDailySitting, listDailyRecords, saveActiveDailySitting, saveDailyRecord, type DailyActiveSitting, type DailyChallengeRecord } from '../src/lib/dailyChallenge.ts'
import * as engine from '../src/lib/dailyChallengeEngine.ts'
import { activityGrid, badgeLedger, streakState, totalXp, xpAward, STREAK_RULE, CATCH_UP_RULE } from '../src/lib/dailyChallengeEngine.ts'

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

check('sitting is drill-style: no countdown, no auto-submit machinery', () => {
  // The 30-minute test clock is gone from both modules: nothing in the
  // daily challenge can expire a sitting or force a submit.
  assert.equal('DAILY_DURATION_MS' in daily, false)
  assert.equal('remainingMs' in daily, false)
  assert.equal('sittingClock' in engine, false)
})
check('a record built from per-question checks round-trips', () => {
  // Drill-style finish: elapsed is the sum of the per-question times,
  // and the saved record keeps totals + XP exactly as before.
  globalThis.localStorage?.clear()
  configureDailyChallengeAccount('drill-style')
  const r = rec('2026-12-07', 12, { elapsedMs: 13_500 + 42_000 + 7_250 })
  saveDailyRecord(r)
  const back = listDailyRecords()
  assert.equal(back.length, 1)
  assert.equal(back[0].elapsedMs, 62_750)
  assert.equal(back[0].correct, 12)
  assert.equal(back[0].xp, r.xp)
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
check('a sitting with zero checked answers does not count as a completed day', () => {
  const empty = rec('2026-12-09', 0, { attempted: 0, xp: 0, elapsedMs: 60_000 })
  const streak = streakState([empty], '2026-12-09')
  assert.equal(streak.current, 0)
  assert.equal(streak.todayDone, false)
  assert.equal(badgeLedger([empty]).find((b) => b.id === 'first-challenge')?.earned, false)
  const cell = activityGrid([empty], '2026-12-09').find((c) => c.date === '2026-12-09')
  assert.equal(cell?.state, 'today')
})

check('a sitting with any checked answer counts; legacy records keep counting', () => {
  const partial = rec('2026-12-09', 1, { attempted: 3 })
  assert.equal(streakState([partial], '2026-12-09').current, 1)
  assert.equal(badgeLedger([partial]).find((b) => b.id === 'first-challenge')?.earned, true)
  const legacy = rec('2026-12-09', 0) // no attempted field: pre-fix record
  assert.equal(streakState([legacy], '2026-12-09').current, 1)
})

const sitting = (over: Partial<DailyActiveSitting> = {}): DailyActiveSitting => ({
  date: '2026-12-09',
  qids: Array.from({ length: 20 }, (_, i) => `q${i + 1}`),
  answers: { q1: 'A' },
  checked: { q1: { result: { isCorrect: true } as DailyActiveSitting['checked'][string]['result'], timeSpentMs: 5000 } },
  index: 3,
  accumulatedMs: { q1: 5000, q4: 1200 },
  sessionId: 'daily-2026-12-09-123',
  startedAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:05:00.000Z',
  ...over,
})

check('an unfinished sitting round-trips for the same account', () => {
  globalThis.localStorage?.clear()
  configureDailyChallengeAccount('sitting-owner')
  assert.equal(getActiveDailySitting(), null)
  saveActiveDailySitting(sitting())
  const back = getActiveDailySitting()
  assert.equal(back?.index, 3)
  assert.equal(back?.sessionId, 'daily-2026-12-09-123')
  assert.equal(back?.checked.q1.timeSpentMs, 5000)
  assert.equal(back?.accumulatedMs.q4, 1200)
  clearActiveDailySitting()
  assert.equal(getActiveDailySitting(), null)
})

check('a sitting is invisible to other accounts', () => {
  globalThis.localStorage?.clear()
  configureDailyChallengeAccount('sitting-owner')
  saveActiveDailySitting(sitting())
  configureDailyChallengeAccount('someone-else')
  assert.equal(getActiveDailySitting(), null)
  configureDailyChallengeAccount('sitting-owner')
  assert.equal(getActiveDailySitting()?.index, 3)
})

check('an invalid sitting is refused at save time', () => {
  configureDailyChallengeAccount('sitting-owner')
  assert.throws(() => saveActiveDailySitting(sitting({ qids: ['only-one'] })), TypeError)
  assert.throws(() => saveActiveDailySitting(sitting({ index: 99 })), TypeError)
  assert.throws(() => saveActiveDailySitting(sitting({ sessionId: '' })), TypeError)
})

check('a corrupt saved sitting is dropped but records survive', () => {
  globalThis.localStorage?.clear()
  configureDailyChallengeAccount('sitting-owner')
  saveDailyRecord(rec('2026-12-08', 11))
  const key = dailyChallengeStorageKey()
  const env = JSON.parse(globalThis.localStorage!.getItem(key)!)
  env.active = { date: 'not-a-date', qids: [] }
  globalThis.localStorage!.setItem(key, JSON.stringify(env))
  assert.equal(getActiveDailySitting(), null)
  assert.equal(listDailyRecords().length, 1)
  assert.equal(listDailyRecords()[0].correct, 11)
})

check('a sitting for a day with a finished record is complete, not resumable', () => {
  globalThis.localStorage?.clear()
  configureDailyChallengeAccount('sitting-owner')
  saveActiveDailySitting(sitting())
  saveDailyRecord(rec('2026-12-09', 14))
  assert.equal(getActiveDailySitting(), null)
})

check('clearing records clears the sitting too', () => {
  globalThis.localStorage?.clear()
  configureDailyChallengeAccount('sitting-owner')
  saveActiveDailySitting(sitting())
  clearDailyRecords()
  assert.equal(getActiveDailySitting(), null)
  assert.deepEqual(listDailyRecords(), [])
})

console.log(fails ? `daily challenge: ${fails} FAILED` : 'daily challenge: all passed')
process.exit(fails ? 1 : 0)
