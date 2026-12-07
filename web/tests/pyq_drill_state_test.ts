import assert from 'node:assert/strict'

import {
  PYQ_DRILL_STATE_STORAGE_KEY,
  addRetry,
  clearDrillState,
  elapsedFor,
  finishSession,
  getSession,
  listSessions,
  nextRetry,
  pauseTimer,
  removeRetry,
  setCurrentQuestion,
  startSession,
  startTimer,
  stopTimer,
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

test('session persists in a versioned v1 envelope', () => {
  const session = freshSession()
  assert.equal(session.currentIndex, 0)
  assert.equal(session.status, 'active')
  const raw = JSON.parse(mem.getItem(PYQ_DRILL_STATE_STORAGE_KEY)!)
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
  mem.setItem(PYQ_DRILL_STATE_STORAGE_KEY, '{bad json')
  assert.deepEqual(listSessions(), [])
  const restored = freshSession()
  assert.equal(restored.sessionId, 'session-1')
})

test('clear removes only drill state', () => {
  freshSession()
  mem.setItem('jeerag:pyq-drill:v1', '{"version":1,"attempts":[]}')
  clearDrillState()
  assert.equal(mem.getItem(PYQ_DRILL_STATE_STORAGE_KEY), null)
  assert.notEqual(mem.getItem('jeerag:pyq-drill:v1'), null)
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
