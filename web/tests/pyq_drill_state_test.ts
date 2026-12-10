import assert from 'node:assert/strict'

import {
  PYQ_DRILL_STATE_STORAGE_KEY,
  addRetry,
  chapterSittingId,
  clearDrillState,
  configureDrillStateAccount,
  drillStateStorageKey,
  elapsedFor,
  finishSession,
  getSession,
  listSessions,
  nextRetry,
  pauseTimer,
  queueSittingId,
  removeRetry,
  saveProgress,
  setCurrentQuestion,
  startSession,
  startTimer,
  stopTimer,
  type DrillProgress,
} from '../src/lib/pyqDrillState.ts'

let passed = 0
let failed = 0
function test(name: string, fn: () => void) {
  try {
    fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    failed += 1
    console.log(`FAIL  ${name}\n      ${(error as Error).message}`)
  }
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
const iso0 = '2026-12-07T00:00:00.000Z'
const iso1 = '2026-12-07T00:00:01.000Z'
const iso2 = '2026-12-07T00:00:02.000Z'

function freshSession() {
  clearDrillState()
  return startSession({
    sessionId: 'session-1',
    mode: 'mixed',
    filters: { exam: ['jee-main', 'jee-advanced'] },
    seed: 184920,
    questionIds: ['q1', 'q2', 'q3'],
    nowIso: iso0,
  })
}

test('session persists in a versioned v1 envelope under the account-scoped key', () => {
  const session = freshSession()
  assert.equal(session.currentIndex, 0)
  assert.equal(session.status, 'active')
  // Sittings are per-account now (save-and-resume, 2026-12-09): the bare
  // unscoped key is never written; the scoped key carries the envelope.
  assert.equal(mem.getItem(PYQ_DRILL_STATE_STORAGE_KEY), null)
  const raw = JSON.parse(mem.getItem(drillStateStorageKey())!)
  assert.equal(raw.version, 1)
  assert.equal(raw.sessions['session-1'].seed, 184920)
})

test('timer pause/resume excludes paused time', () => {
  freshSession()
  startTimer('session-1', 'q1', 1000, iso0)
  assert.equal(elapsedFor('session-1', 'q1', 2500), 1500)
  const paused = pauseTimer('session-1', 'q1', 3000, iso1)
  assert.equal(paused.elapsedMs, 2000)
  assert.equal(elapsedFor('session-1', 'q1', 9000), 2000)
  startTimer('session-1', 'q1', 10000, iso1)
  assert.equal(elapsedFor('session-1', 'q1', 10500), 2500)
  const stopped = stopTimer('session-1', 'q1', 11000, iso2)
  assert.equal(stopped.elapsedMs, 3000)
  assert.equal(stopped.status, 'stopped')
})

test('timer never subtracts time when clock moves backwards', () => {
  freshSession()
  startTimer('session-1', 'q1', 5000, iso0)
  assert.equal(elapsedFor('session-1', 'q1', 4000), 0)
  assert.equal(pauseTimer('session-1', 'q1', 4000, iso1).elapsedMs, 0)
})

test('retry queue is ordered and idempotent', () => {
  freshSession()
  addRetry('session-1', 'q2', iso1)
  addRetry('session-1', 'q2', iso1)
  addRetry('session-1', 'q1', iso2)
  assert.deepEqual(getSession('session-1')!.retryQueue, ['q2', 'q1'])
  assert.equal(nextRetry('session-1'), 'q2')
  removeRetry('session-1', 'q2', iso2)
  assert.equal(nextRetry('session-1'), 'q1')
})

test('current question changes only to a queued qid', () => {
  freshSession()
  assert.equal(setCurrentQuestion('session-1', 'q3', iso1).currentIndex, 2)
  assert.throws(() => setCurrentQuestion('session-1', 'missing', iso2), /not in session/)
})

test('finish session freezes explicit terminal status', () => {
  freshSession()
  assert.equal(finishSession('session-1', 'completed', iso2).status, 'completed')
  assert.throws(() => finishSession('session-1', 'active', iso2), TypeError)
})

test('state accessors return defensive copies', () => {
  freshSession()
  const session = getSession('session-1')!
  session.questionIds[0] = 'tampered'
  assert.equal(getSession('session-1')!.questionIds[0], 'q1')
  const sessions = listSessions()
  sessions[0].filters.exam = []
  assert.deepEqual(getSession('session-1')!.filters.exam, ['jee-main', 'jee-advanced'])
})

test('corrupt persisted state degrades to an empty envelope', () => {
  freshSession()
  mem.setItem(drillStateStorageKey(), '{bad json')
  assert.deepEqual(listSessions(), [])
  const restored = freshSession()
  assert.equal(restored.sessionId, 'session-1')
})

test('clear removes only drill state', () => {
  freshSession()
  mem.setItem('jeeguru:pyq-drill:v1', '{"version":1,"attempts":[]}')
  clearDrillState()
  assert.equal(mem.getItem(drillStateStorageKey()), null)
  assert.notEqual(mem.getItem('jeeguru:pyq-drill:v1'), null)
})

const sampleProgress: DrillProgress = {
  checked: { q1: { picked: { kind: 'option', value: 'A' }, result: { isCorrect: true } as DrillProgress['checked'][string]['result'], timeSpentMs: 4200 } },
  pending: { q2: { kind: 'numeric', value: '7' } },
  accumulatedMs: { q1: 4200, q2: 1500 },
  skipped: ['q3'],
  attemptSessionId: 'chapter-ch1-123',
}

test('progress round-trips and finish drops it', () => {
  freshSession()
  saveProgress('session-1', sampleProgress, iso1)
  const back = getSession('session-1')!
  assert.deepEqual(back.progress, sampleProgress)
  assert.equal(finishSession('session-1', 'completed', iso2).progress, undefined)
  assert.equal(getSession('session-1')!.progress, undefined)
})

test('invalid progress is refused', () => {
  freshSession()
  assert.throws(() => saveProgress('session-1', { ...sampleProgress, accumulatedMs: { q1: -5 } }, iso1), TypeError)
  assert.throws(() => saveProgress('session-1', { ...sampleProgress, attemptSessionId: '' }, iso1), TypeError)
  assert.equal(getSession('session-1')!.progress, undefined)
})

test('sittings are isolated per account scope', () => {
  mem.clear()
  configureDrillStateAccount('account-a')
  clearDrillState()
  startSession({ sessionId: 'a-sitting', mode: 'chapter', filters: {}, seed: 1, questionIds: ['q1'], nowIso: iso0 })
  saveProgress('a-sitting', sampleProgress, iso1)
  configureDrillStateAccount('account-b')
  assert.equal(getSession('a-sitting'), null)
  assert.deepEqual(listSessions(), [])
  configureDrillStateAccount('account-a')
  assert.equal(getSession('a-sitting')!.progress?.attemptSessionId, 'chapter-ch1-123')
  configureDrillStateAccount(null)
})

test('sitting ids are stable per chapter and per queue', () => {
  assert.equal(chapterSittingId('ch-9', 'physics'), 'chapter:physics:ch-9')
  assert.equal(queueSittingId(['q1', 'q2'], 'Paper'), queueSittingId(['q1', 'q2'], 'Paper'))
  assert.notEqual(queueSittingId(['q1', 'q2'], 'Paper'), queueSittingId(['q2', 'q1'], 'Paper'))
  assert.notEqual(queueSittingId(['q1', 'q2'], 'Paper'), queueSittingId(['q1', 'q2'], 'Other'))
})

test('the same chapter id in two subjects is two sittings, never one', () => {
  // Thermodynamics is a Chemistry chapter (293 questions) and a Physics
  // chapter (19 questions) under the one id 'thermodynamics'. A sitting
  // id keyed by the chapter id alone hands the Physics drill the
  // Chemistry sitting: a bogus "45 of 19 checked" resume offer, a jump
  // to a question never reached, and the completion check then wipes
  // the Chemistry sitting's saved progress.
  const chem = chapterSittingId('thermodynamics', 'chemistry')
  const phys = chapterSittingId('thermodynamics', 'physics')
  assert.notEqual(chem, phys)
  assert.equal(chapterSittingId('thermodynamics', 'chemistry'), chem)
  assert.equal(chapterSittingId('thermodynamics', 'physics'), phys)
  assert.notEqual(
    chapterSittingId('vector-algebra', 'mathematics'),
    chapterSittingId('vector-algebra', 'physics'),
  )
})

test('a sitting saved for one subject never resumes in the other', () => {
  mem.clear()
  configureDrillStateAccount('account-a')
  clearDrillState()
  const chemQids = Array.from({ length: 5 }, (_, i) => `chem-q${i}`)
  const physQids = Array.from({ length: 3 }, (_, i) => `phys-q${i}`)
  const chemId = chapterSittingId('thermodynamics', 'chemistry')
  startSession({ sessionId: chemId, mode: 'chapter', filters: { chapterId: 'thermodynamics', subject: 'chemistry' }, seed: 1, questionIds: chemQids, nowIso: iso0 })
  saveProgress(chemId, {
    checked: {},
    pending: {},
    accumulatedMs: {},
    skipped: [],
    attemptSessionId: 'chem-attempt',
  }, iso1)
  // Opening the Physics chapter must find no sitting at all: the
  // Chemistry sitting lives under its own id now.
  assert.equal(getSession(chapterSittingId('thermodynamics', 'physics')), null)
  assert.equal(getSession(chemId)?.progress?.attemptSessionId, 'chem-attempt')
  configureDrillStateAccount(null)
})

test('throwing storage falls back to memory', () => {
  const broken = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('quota') },
    removeItem() { throw new Error('denied') },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: broken, configurable: true })
  clearDrillState()
  const session = startSession({
    sessionId: 'memory', mode: 'mixed', filters: {}, seed: 1,
    questionIds: ['q1'], nowIso: iso0,
  })
  assert.equal(session.sessionId, 'memory')
  assert.equal(getSession('memory')!.questionIds[0], 'q1')
  Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true })
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
