import assert from 'node:assert/strict'
import {
  CHAPTER_CHALLENGE_KEY_PREFIX,
  PER_QUESTION_MS,
  activeChapterSitting,
  chapterChallengeAccountScope,
  chapterChallengeStorageKey,
  clearChapterSittings,
  configureChapterChallengeAccount,
  formatClock,
  formatDuration,
  isExpired,
  latestChapterResult,
  listChapterSittings,
  ntaState,
  pickedFor,
  remainingMs,
  removeChapterSitting,
  saveChapterSitting,
  scoreSitting,
  sittingDurationMs,
  startChapterSitting,
  stateCounts,
  stateFor,
  type ChapterSitting,
  type ScorableQuestion,
} from '../src/lib/chapterChallenge.ts'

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

const question = (extra: Partial<ScorableQuestion>): ScorableQuestion => ({
  qid: 'q', exam: 'jee-main', year: 2025, type: 'mcq', marks: 4, negMarks: -1,
  correct: ['B'], answer: null, answerSpec: null, gapFlags: [], ...extra,
})

check('timing rule: 3 minutes per question (EMI 148 -> 7 h 24 min)', () => {
  assert.equal(PER_QUESTION_MS, 3 * 60 * 1000)
  assert.equal(sittingDurationMs(148), 148 * PER_QUESTION_MS)
  assert.equal(sittingDurationMs(148), 444 * 60 * 1000)
  assert.equal(formatDuration(sittingDurationMs(148)), '7 h 24 min')
  assert.equal(formatClock(sittingDurationMs(148)), '7:24:00')
  assert.equal(formatClock(30 * 60 * 1000), '30:00')
  assert.equal(sittingDurationMs(0), 0)
})

check('deadline maths: remaining shrinks with wall clock, expiry at zero', () => {
  const sitting = startChapterSitting({
    chapterId: 'emi', chapterName: 'EMI', subject: 'physics', qids: ['a', 'b'], nowMs: 1_000_000,
  })
  assert.equal(remainingMs(sitting, 1_000_000), 2 * PER_QUESTION_MS)
  assert.equal(remainingMs(sitting, 1_000_000 + 60_000), 2 * PER_QUESTION_MS - 60_000)
  assert.equal(isExpired(sitting, 1_000_000 + 2 * PER_QUESTION_MS - 1), false)
  assert.equal(isExpired(sitting, 1_000_000 + 2 * PER_QUESTION_MS), true)
  assert.equal(remainingMs(sitting, 1_000_000 + 99 * PER_QUESTION_MS), 0)
  removeChapterSitting(sitting.id)
})

check('all five NTA palette states derive from answer/marked/visited', () => {
  assert.equal(ntaState({ answer: 'B', marked: false, visited: true, timeMs: 0 }), 'answered')
  assert.equal(ntaState({ answer: '', marked: true, visited: true, timeMs: 0 }), 'marked')
  assert.equal(ntaState({ answer: 'B', marked: true, visited: true, timeMs: 0 }), 'answered-marked')
  assert.equal(ntaState({ answer: '', marked: false, visited: true, timeMs: 0 }), 'not-answered')
  assert.equal(ntaState({ answer: '', marked: false, visited: false, timeMs: 0 }), 'not-visited')
  // clearing an answer returns the question to not-answered, not not-visited
  assert.equal(ntaState({ answer: '  ', marked: false, visited: true, timeMs: 5 }), 'not-answered')
})

check('state counts cover the whole sitting exactly once', () => {
  const sitting = startChapterSitting({
    chapterId: 'emi', chapterName: 'EMI', subject: 'physics',
    qids: ['a', 'b', 'c', 'd', 'e'], nowMs: 5_000,
  })
  const set = (qid: string, patch: Partial<{ answer: string; marked: boolean; visited: boolean }>) => {
    sitting.states[qid] = { ...stateFor(sitting, qid), ...patch }
  }
  set('a', { answer: 'B' })                                  // answered (also first-visited)
  set('b', { visited: true, marked: true })                  // marked
  set('c', { visited: true, answer: 'A', marked: true })     // answered-marked
  set('d', { visited: true })                                // not-answered
  // 'e' untouched                                            // not-visited
  const counts = stateCounts(sitting)
  assert.deepEqual(counts, { answered: 1, marked: 1, answeredMarked: 1, notAnswered: 1, notVisited: 1 })
  removeChapterSitting(sitting.id)
})

check('picked conversion matches the daily challenge exactly', () => {
  assert.deepEqual(pickedFor('mcq', ' B '), { kind: 'option', value: 'B' })
  assert.deepEqual(pickedFor('mcqm', 'A, C'), { kind: 'options', value: ['A', 'C'] })
  assert.deepEqual(pickedFor('integer', '42'), { kind: 'numeric', value: '42' })
  assert.deepEqual(pickedFor('numerical', '2.5'), { kind: 'numeric', value: '2.5' })
  assert.equal(pickedFor('mcq', ''), null)
  assert.equal(pickedFor('mcq', '   '), null)
})

check('scoring uses the bank marking schemes (Main mcq, Advanced mcqm partial)', () => {
  const questions: ScorableQuestion[] = [
    question({ qid: 'm1' }),                                                        // Main mcq, correct B
    question({ qid: 'm2' }),                                                        // Main mcq, will answer wrong
    question({ qid: 'm3' }),                                                        // Main mcq, skipped
    question({ qid: 'a1', exam: 'jee-advanced', type: 'mcqm', marks: 4, negMarks: -2, correct: ['A', 'C'] }),
    question({ qid: 'n1', type: 'numerical', marks: 4, negMarks: 0, correct: [], answerSpec: { kind: 'exact', value: 42 } }),
  ]
  const sitting = startChapterSitting({
    chapterId: 'emi', chapterName: 'EMI', subject: 'physics',
    qids: questions.map((q) => q.qid), nowMs: 10_000,
  })
  const set = (qid: string, answer: string) => {
    sitting.states[qid] = { ...stateFor(sitting, qid), answer, visited: true }
  }
  set('m1', 'B')   // +4
  set('m2', 'A')   // -1
  set('a1', 'A')   // one of two correct, none wrong -> partial credit
  set('n1', '42')  // +4
  const result = scoreSitting(questions, sitting, 10_000 + 12 * 60_000)
  assert.equal(result.correct, 2)
  assert.equal(result.wrong, 1)
  assert.equal(result.partial, 1)
  assert.equal(result.skipped, 1)
  assert.equal(result.verdicts['m1'].score, 4)
  assert.equal(result.verdicts['m2'].score, -1)
  assert.equal(result.verdicts['m3'].status, 'skipped')
  assert.equal(result.verdicts['a1'].status, 'partial')
  assert.ok((result.verdicts['a1'].score ?? 0) > 0 && (result.verdicts['a1'].score ?? 99) < 4)
  assert.equal(result.verdicts['n1'].score, 4)
  assert.equal(result.score, 4 - 1 + (result.verdicts['a1'].score ?? 0) + 4)
  assert.equal(result.maxScore, 20)
  assert.equal(result.elapsedMs, 12 * 60_000)
  removeChapterSitting(sitting.id)
})

check('a fresh sitting pre-visits question 1 and sizes its clock from the set', () => {
  const sitting = startChapterSitting({
    chapterId: 'emi', chapterName: 'Electromagnetic Induction', subject: 'physics',
    qids: ['x', 'y', 'z'], nowMs: 77_000,
  })
  assert.equal(sitting.status, 'active')
  assert.equal(sitting.index, 0)
  assert.equal(sitting.durationMs, 3 * PER_QUESTION_MS)
  assert.equal(stateFor(sitting, 'x').visited, true)
  assert.equal(stateFor(sitting, 'y').visited, false)
  removeChapterSitting(sitting.id)
})

check('resume round-trip: saved position, answers, marks and clock survive a reload', () => {
  configureChapterChallengeAccount('student-a')
  clearChapterSittings()
  const sitting = startChapterSitting({
    chapterId: 'electromagnetic-induction', chapterName: 'Electromagnetic Induction',
    subject: 'physics', qids: ['q1', 'q2', 'q3', 'q4'], nowMs: 2_000_000,
  })
  const moved: ChapterSitting = {
    ...sitting,
    index: 2,
    states: {
      ...sitting.states,
      q1: { answer: 'B', marked: false, visited: true, timeMs: 41_000 },
      q2: { answer: '', marked: true, visited: true, timeMs: 12_000 },
      q3: { answer: 'A', marked: true, visited: true, timeMs: 3_000 },
    },
  }
  saveChapterSitting(moved)
  // A reload re-reads from storage: the same sitting must come back whole.
  const back = activeChapterSitting()
  assert.ok(back)
  assert.equal(back.id, sitting.id)
  assert.equal(back.index, 2)
  assert.equal(stateFor(back, 'q1').answer, 'B')
  assert.equal(stateFor(back, 'q2').marked, true)
  assert.equal(ntaState(stateFor(back, 'q3')), 'answered-marked')
  assert.equal(stateFor(back, 'q1').timeMs, 41_000)
  assert.equal(remainingMs(back, 2_000_000 + 5 * 60_000), 4 * PER_QUESTION_MS - 5 * 60_000)
  // Submitted sittings are results, not resume offers.
  saveChapterSitting({ ...back, status: 'submitted', submittedAt: 3_000_000, result: null })
  assert.equal(activeChapterSitting(), null)
  assert.equal(latestChapterResult('electromagnetic-induction')?.id, sitting.id)
  clearChapterSittings()
})

check('accounts are isolated; signed-out uses the scratch scope', () => {
  configureChapterChallengeAccount('student-a')
  clearChapterSittings()
  startChapterSitting({ chapterId: 'emi', chapterName: 'EMI', subject: 'physics', qids: ['q1'], nowMs: 1 })
  assert.equal(chapterChallengeStorageKey(), `${CHAPTER_CHALLENGE_KEY_PREFIX}student-a`)
  configureChapterChallengeAccount('student-b')
  assert.equal(listChapterSittings().length, 0)
  assert.equal(activeChapterSitting(), null)
  configureChapterChallengeAccount(null)
  assert.equal(chapterChallengeAccountScope(), 'signed-out')
  assert.equal(chapterChallengeStorageKey(), `${CHAPTER_CHALLENGE_KEY_PREFIX}signed-out`)
  assert.equal(listChapterSittings().length, 0)
  configureChapterChallengeAccount('student-a')
  assert.equal(listChapterSittings().length, 1)
  clearChapterSittings()
  assert.equal(listChapterSittings().length, 0)
})

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`)
process.exit(fails === 0 ? 0 : 1)
