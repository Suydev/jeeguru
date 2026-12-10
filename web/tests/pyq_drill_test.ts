/**
 * Round 4 unit tests: pyqScorer + pyqAttemptStore.
 * Run with Node >= 22.6 native type stripping:  node web/tests/pyq_drill_test.ts
 * (wrapped by web/tests/check_pyq_drill.py). Test-only, never in the app bundle.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveMarking, scoreAttempt, type MarkingTable, type QuestionPayload } from '../src/lib/pyqScorer.ts'
import {
  PYQ_ATTEMPT_STORAGE_KEY,
  clearAttempts,
  listAttempts,
  recordAttempt,
  type AttemptRecord,
} from '../src/lib/pyqAttemptStore.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const marking = JSON.parse(readFileSync(join(ROOT, 'bank', 'marking.json'), 'utf8')) as MarkingTable

let pass = 0
let fail = 0
function test(name: string, fn: () => void) {
  try {
    fn()
    pass += 1
    console.log(`PASS  ${name}`)
  } catch (err) {
    fail += 1
    console.log(`FAIL  ${name}\n      ${(err as Error).message.split('\n').join('\n      ')}`)
  }
}

/* ---------- 12 Round 0 fixtures: full expected object, deep-equal ---------- */
const fixtureDir = join(ROOT, 'fixtures')
const fixtures = readdirSync(fixtureDir).filter((f) => f.endsWith('.json')).sort()
test('fixture count is 12', () => assert.equal(fixtures.length, 12))
for (const file of fixtures) {
  const fx = JSON.parse(readFileSync(join(fixtureDir, file), 'utf8'))
  test(`fixture ${file}`, () => {
    const got = scoreAttempt(fx.record as QuestionPayload, fx.picked, marking)
    assert.deepEqual(got, fx.expected)
  })
}

/* ---------- named brief cases (explicit, not only via loop) ---------- */
const fx = (name: string) =>
  JSON.parse(readFileSync(join(fixtureDir, `${name}.json`), 'utf8'))

test('mcqm partial: picked [B,C] of [B,C,D] -> +2 (tiered [3,2,1])', () => {
  const f = fx('04-mcqm-incomplete-correct-set-partial')
  const r = scoreAttempt(f.record, { kind: 'options', value: ['B', 'C'] }, marking)
  assert.equal(r.status, 'partial'); assert.equal(r.score, 2); assert.equal(r.isPartial, true)
})
test('mcqm partial: one correct picked -> +1, three would be full', () => {
  const f = fx('04-mcqm-incomplete-correct-set-partial')
  assert.equal(scoreAttempt(f.record, { kind: 'options', value: ['D'] }, marking).score, 1)
  assert.equal(scoreAttempt(f.record, { kind: 'options', value: ['D', 'C', 'B'] }, marking).status, 'correct')
})
test('integer negMarks:1 record wins -> -1 (never assume 0)', () => {
  const f = fx('07-integer-negmarks-1-wrong')
  const r = scoreAttempt(f.record, { kind: 'numeric', value: '4' }, marking)
  assert.equal(r.status, 'wrong'); assert.equal(r.score, -1)
})
test('integer 5 equals stored 5.0, also " 5.00 "', () => {
  const f = fx('06-integer-exact-normalises-5-and-5-0')
  assert.equal(scoreAttempt(f.record, { kind: 'numeric', value: ' 5.00 ' }, marking).status, 'correct')
  assert.equal(scoreAttempt(f.record, { kind: 'numeric', value: 'five' }, marking).status, 'wrong')
})
test('gap record -> unscored, score null, never wrong', () => {
  const f = fx('12-gap-real-no-correct-option-unscored')
  for (const pick of ['A', 'B', 'C', 'D']) {
    const r = scoreAttempt(f.record, { kind: 'option', value: pick }, marking)
    assert.equal(r.status, 'unscored'); assert.equal(r.score, null); assert.equal(r.isCorrect, false)
  }
})
test('empty correct without gap flag still unscored (missingKey)', () => {
  const f = fx('01-mcq-correct-full-marks')
  const r = scoreAttempt({ ...f.record, correct: [] }, { kind: 'option', value: 'B' }, marking)
  assert.equal(r.status, 'unscored'); assert.equal(r.score, null)
})
test('unattempted (null pick) -> skipped, score 0', () => {
  const f = fx('02-mcq-wrong-negative-marks')
  const r = scoreAttempt(f.record, null, marking)
  assert.equal(r.status, 'skipped'); assert.equal(r.score, 0)
})

/* ---------- marking resolution: never hard-coded ---------- */
const base = fx('01-mcq-correct-full-marks').record as QuestionPayload
test('missing record marks -> marking.json year rule (Advanced 2024 mcq 3/-1)', () => {
  const q = { ...base, exam: 'jee-advanced', year: 2024, marks: null, negMarks: null, correct: ['B'] }
  const r = scoreAttempt(q, { kind: 'option', value: 'A' }, marking)
  assert.equal(r.score, -1); assert.equal(r.maxScore, 3)
  const m = resolveMarking(q, marking)!
  assert.equal(m.full.source, 'marking.json:jee-advanced.years.2024.mcq.full')
})
test('2017 mcqm per-correct mode read from table (2 correct picked -> +2)', () => {
  const q = { ...base, exam: 'jee-advanced', year: 2017, type: 'mcqm', marks: null, negMarks: null, correct: ['A', 'B', 'C'] }
  const r = scoreAttempt(q, { kind: 'options', value: ['A', 'C'] }, marking)
  assert.equal(r.status, 'partial'); assert.equal(r.score, 2)
  const w = scoreAttempt(q, { kind: 'options', value: ['A', 'D'] }, marking)
  assert.equal(w.status, 'wrong'); assert.equal(w.score, -2)
})
test('Main numerical default +4/0 from marking.json', () => {
  const q = { ...base, type: 'numerical', year: 2024, marks: null, negMarks: null, correct: [], answer: null, answerSpec: { kind: 'exact', value: 12 } }
  assert.equal(scoreAttempt(q, { kind: 'numeric', value: '11' }, marking).score, 0)
  assert.equal(scoreAttempt(q, { kind: 'numeric', value: '12' }, marking).score, 4)
})

/* ---------- answerSpec kinds (synthetic: no range/set/text in samples) ---------- */
const num = { ...base, type: 'numerical', year: 2024, marks: 4, negMarks: 0, correct: [], answer: null } as QuestionPayload
test('range inclusive endpoints', () => {
  const q = { ...num, answerSpec: { kind: 'range', min: 1.2, max: 1.4 } }
  for (const v of ['1.2', '1.3', '1.4']) assert.equal(scoreAttempt(q, { kind: 'numeric', value: v }, marking).status, 'correct')
  assert.equal(scoreAttempt(q, { kind: 'numeric', value: '1.41' }, marking).status, 'wrong')
  const q2 = { ...num, answerSpec: { kind: 'range', value: [2, 3] } }
  assert.equal(scoreAttempt(q2, { kind: 'numeric', value: '2.5' }, marking).status, 'correct')
})
test('set accepts any listed value', () => {
  const q = { ...num, answerSpec: { kind: 'set', values: [2, '3.0'] } }
  assert.equal(scoreAttempt(q, { kind: 'numeric', value: '3' }, marking).status, 'correct')
  assert.equal(scoreAttempt(q, { kind: 'numeric', value: '4' }, marking).status, 'wrong')
})
test('ranges: any inclusive range', () => {
  const q = { ...num, answerSpec: { kind: 'ranges', ranges: [{ min: 1, max: 2 }, [5, 6]] } }
  assert.equal(scoreAttempt(q, { kind: 'numeric', value: '5.5' }, marking).status, 'correct')
  assert.equal(scoreAttempt(q, { kind: 'numeric', value: '3' }, marking).status, 'wrong')
})
test('text spec unscored unless machine-safe', () => {
  const unsafe = { ...num, answerSpec: { kind: 'text', value: 'Solve it.' } }
  const r = scoreAttempt(unsafe, { kind: 'numeric', value: 'x' }, marking)
  assert.equal(r.status, 'unscored'); assert.equal(r.score, null)
  const safe = { ...num, answerSpec: { kind: 'text', value: 'BCD', machineSafe: true } }
  assert.equal(scoreAttempt(safe, { kind: 'numeric', value: ' bcd ' }, marking).status, 'correct')
})
test('unsafe text result carries the key for self-check display', () => {
  const q = { ...num, answerSpec: { kind: 'text', text: '1.35 M, 1.52 m' } }
  const r = scoreAttempt(q, { kind: 'numeric', value: '1.35' }, marking)
  assert.equal(r.status, 'unscored'); assert.equal(r.score, null)
  assert.deepEqual(r.correct, { kind: 'text', text: '1.35 M, 1.52 m' })
})
test('Main mcqm has no partial tiers: short pick is wrong at record negative', () => {
  // All 44 bank jee-main mcqm records carry marks 4 / neg 1 and marking.json
  // defines no jee-main mcqm rule: all-or-nothing, never "partial" at 0.
  const q = { ...base, exam: 'jee-main', year: 2002, type: 'mcqm', marks: 4, negMarks: 1, correct: ['B', 'C'] } as QuestionPayload
  const short = scoreAttempt(q, { kind: 'options', value: ['B'] }, marking)
  assert.equal(short.status, 'wrong'); assert.equal(short.score, -1); assert.equal(short.isPartial, false)
  assert.equal(scoreAttempt(q, { kind: 'options', value: ['B', 'C'] }, marking).status, 'correct')
  assert.equal(scoreAttempt(q, { kind: 'options', value: ['B', 'C'] }, marking).score, 4)
  assert.equal(scoreAttempt(q, { kind: 'options', value: ['B', 'D'] }, marking).score, -1)
})

/* ---------- addendum types (option-keyed, scored only when correct exists) ---------- */
test('real statement-based mcq (Main 2013 ntDZ2U0Brhjp26Vh) scores by picked option', () => {
  const paper = JSON.parse(readFileSync(join(ROOT, 'pyq-bank', 'papers', 'jee-main-2013-offline--mathematics.json'), 'utf8'))
  const rec = paper['ntDZ2U0Brhjp26Vh']
  assert.equal(rec.type, 'mcq')
  const q = { ...base, ...rec, qid: rec.id, gapFlags: [] } as QuestionPayload
  assert.deepEqual(scoreAttempt(q, { kind: 'option', value: 'D' }, marking).score, 4)
  assert.equal(scoreAttempt(q, { kind: 'option', value: 'A' }, marking).score, -1)
})
test('bonus answerSpec is unscored (contract defines no bonus rule)', () => {
  const q = { ...base, type: 'integer', marks: 4, negMarks: 0, correct: [], answer: null, answerSpec: { kind: 'bonus' } }
  const r = scoreAttempt(q, { kind: 'numeric', value: '1' }, marking)
  assert.equal(r.status, 'unscored'); assert.equal(r.marking.source, 'bonusKey')
})
test('typed record with non-numeric answer and no spec is unscored, never wrong', () => {
  const q = { ...base, type: 'numerical', marks: 4, negMarks: 0, correct: [], answer: 'Solve it.', answerSpec: null }
  assert.equal(scoreAttempt(q, { kind: 'numeric', value: '3' }, marking).status, 'unscored')
})
test('empty numeric answer is skipped at 0, never a wrong attempt', () => {
  // The scorer distinguishes "skipped" from "wrong"; the drill screen
  // must not check an empty box, or the skipped check would be stored
  // as a permanent wrong attempt (isCorrect false, score 0).
  const q = { ...base, type: 'numerical', marks: 4, negMarks: 0, correct: [], answer: '42', answerSpec: null }
  const r = scoreAttempt(q, { kind: 'numeric', value: '' }, marking)
  assert.equal(r.status, 'skipped'); assert.equal(r.score, 0); assert.equal(r.isCorrect, false)
  const blank = scoreAttempt(q, { kind: 'numeric', value: '   ' }, marking)
  assert.equal(blank.status, 'skipped')
})
test('unknown type is unscored, never wrong', () => {
  const q = { ...base, type: 'essay' }
  assert.equal(scoreAttempt(q, { kind: 'option', value: 'B' }, marking).status, 'unscored')
})
test('scorer is pure: input record not mutated', () => {
  const f = fx('04-mcqm-incomplete-correct-set-partial')
  const before = JSON.stringify(f.record)
  scoreAttempt(f.record, { kind: 'options', value: ['C', 'B'] }, marking)
  assert.equal(JSON.stringify(f.record), before)
})

/* ---------- attempt store against an in-memory localStorage ---------- */
class MemStorage {
  map = new Map<string, string>()
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null }
  setItem(k: string, v: string) { this.map.set(k, String(v)) }
  removeItem(k: string) { this.map.delete(k) }
  clear() { this.map.clear() }
  key(i: number) { return [...this.map.keys()][i] ?? null }
  get length() { return this.map.size }
}
const mem = new MemStorage()
Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true })

const example = JSON.parse(readFileSync(join(ROOT, 'contracts', 'examples', 'attempt.example.json'), 'utf8')) as AttemptRecord

test('store: frozen key and versioned envelope', () => {
  clearAttempts()
  recordAttempt(example)
  const raw = JSON.parse(mem.getItem(PYQ_ATTEMPT_STORAGE_KEY)!)
  assert.equal(PYQ_ATTEMPT_STORAGE_KEY, 'jeeguru:pyq-drill:v1')
  assert.equal(raw.version, 1)
  assert.deepEqual(raw.attempts[0], example)
})
test('store: contract example round-trips exactly', () => {
  assert.deepEqual(listAttempts(), [example])
})
test('store: append order and list by session', () => {
  recordAttempt({ ...example, attemptId: 'a2', sessionId: 'other' })
  recordAttempt({ ...example, attemptId: 'a3' })
  assert.deepEqual(listAttempts().map((a) => a.attemptId), [example.attemptId, 'a2', 'a3'])
  assert.deepEqual(listAttempts('other').map((a) => a.attemptId), ['a2'])
  assert.deepEqual(listAttempts('missing'), [])
})
test('store: returns defensive copies', () => {
  const list = listAttempts()
  list[0].qid = 'tampered'
  assert.equal(listAttempts()[0].qid, example.qid)
})
test('store: unscored attempt (score null) accepted', () => {
  clearAttempts()
  recordAttempt({ ...example, score: null, maxScore: null, correctAnswer: null, gapFlags: ['no_correct_option'] })
  assert.equal(listAttempts()[0].score, null)
})
test('store: invalid record rejected with TypeError, store unchanged', () => {
  assert.throws(() => recordAttempt({ ...example, timeSpentMs: -5 }), TypeError)
  assert.throws(() => recordAttempt({ ...example, picked: { kind: 'x' } } as unknown as AttemptRecord), TypeError)
  assert.equal(listAttempts().length, 1)
})
for (const [label, raw] of [
  ['not JSON', '{oops'],
  ['foreign array', '[1,2,3]'],
  ['wrong version', JSON.stringify({ version: 2, attempts: [] })],
  ['bad attempts', JSON.stringify({ version: 1, attempts: [{ qid: 1 }] })],
  ['null literal', 'null'],
] as const) {
  test(`store: corrupt value (${label}) degrades to empty, never throws`, () => {
    mem.setItem(PYQ_ATTEMPT_STORAGE_KEY, raw)
    assert.deepEqual(listAttempts(), [])
    recordAttempt(example)
    assert.equal(listAttempts().length, 1)
  })
}
test('store: clear removes only its own key', () => {
  mem.setItem('jeeguru.deck.saved.v1', '{"k":1}')
  clearAttempts()
  assert.equal(mem.getItem(PYQ_ATTEMPT_STORAGE_KEY), null)
  assert.equal(mem.getItem('jeeguru.deck.saved.v1'), '{"k":1}')
  assert.deepEqual(listAttempts(), [])
})
test('store: throwing storage degrades to memory, never throws', () => {
  const broken = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('quota') },
    removeItem() { throw new Error('denied') },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: broken, configurable: true })
  clearAttempts()
  recordAttempt(example)
  assert.equal(listAttempts().length, 1)
  Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true })
})

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
