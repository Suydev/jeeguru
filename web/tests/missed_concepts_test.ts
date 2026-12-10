/** Missed Concept Cards derivation gate (Phase 3, slice 1): fixture
 *  attempts -> missed concepts, latest-attempt-wins, partial = missed,
 *  unlinked topics excluded and counted — never shown as fake cards. */
import assert from 'node:assert/strict'

import type { ConceptSheetIndexRow } from '../src/lib/api.ts'
import {
  buildSheetTopicLinks,
  deriveMissedConcepts,
  missedConceptKey,
} from '../src/lib/missedConcepts.ts'
import type { AttemptRecord } from '../src/lib/pyqAttemptStore.ts'

let fails = 0
function check(name: string, fn: () => void) {
  try { fn(); console.log(`PASS  ${name}`) } catch (e) { fails++; console.log(`FAIL  ${name}: ${(e as Error).message}`) }
}

const COUNTS = { core: 3, formulas: 2, patterns: 2, remember: 2 }

const row = (over: Partial<ConceptSheetIndexRow>): ConceptSheetIndexRow => ({
  file: 'notes.pdf',
  chapterNo: 1,
  chapter: 'Electrostatics',
  topic: '',
  title: '',
  subject: 'Physics',
  thin: false,
  covered: true,
  counts: COUNTS,
  syllabus: [],
  topIdeas: [],
  bankChapter: 'Electrostatics',
  bankSubject: 'Physics',
  topicCount: 0,
  topics: [],
  searchText: '',
  ...over,
})

const INDEX: ConceptSheetIndexRow[] = [
  row({
    file: 'electrostatics.pdf',
    topicCount: 3,
    topics: [
      { name: "Coulomb's Law", title: "Coulomb's Law & Superposition", counts: COUNTS, pyqCount: 5 },
      { name: 'Electric Potential', title: 'Electric Potential', counts: COUNTS, pyqCount: 3 },
      // In the sheets but NOT bank-linked: must never become a card.
      { name: 'Gauss Law', title: 'Gauss Law', counts: COUNTS, pyqCount: 0 },
    ],
  }),
  row({
    file: 'alcohols.pdf',
    chapterNo: 2,
    chapter: 'Alcohols',
    subject: 'Chemistry',
    bankChapter: 'Alcohols',
    bankSubject: 'Chemistry',
    topicCount: 1,
    topics: [
      { name: 'Acidity of Alcohols', title: 'Acidity of Alcohols', counts: COUNTS, pyqCount: 2 },
    ],
  }),
  // A chapter the notes do not cover yet: no links at all.
  row({ file: 'uncovered.pdf', chapter: 'Semiconductors', covered: false, bankChapter: 'Semiconductors' }),
]

const attempt = (over: Partial<AttemptRecord>): AttemptRecord => ({
  attemptId: `a-${over.qid ?? 'q'}-${over.checkedAt ?? ''}`,
  sessionId: 's1',
  qid: 'q0',
  mode: 'chapter',
  filtersSnapshot: {},
  picked: { kind: 'option', value: 'A' },
  correctAnswer: { kind: 'options', value: ['A'] },
  isCorrect: false,
  isPartial: false,
  score: -1,
  maxScore: 4,
  timeSpentMs: 30000,
  checkedAt: '2026-12-09T10:00:00.000Z',
  questionType: 'mcq',
  exam: 'jee-main',
  year: 2024,
  paperKey: 'p',
  subject: 'Physics',
  chapterId: 'electrostatics',
  topicId: 'coulomb-s-law',
  gapFlags: [],
  image_missing: false,
  ...over,
})

const ATTEMPTS: AttemptRecord[] = [
  // q1: missed first, then answered correctly later -> cleared.
  attempt({ qid: 'q1', checkedAt: '2026-12-09T10:00:00.000Z' }),
  attempt({ qid: 'q1', checkedAt: '2026-12-09T11:00:00.000Z', isCorrect: true, score: 4 }),
  // q2: missed, still missed at the latest attempt.
  attempt({ qid: 'q2', checkedAt: '2026-12-09T10:05:00.000Z' }),
  attempt({ qid: 'q2', checkedAt: '2026-12-09T10:06:00.000Z' }),
  // q3: partial counts as missed.
  attempt({
    qid: 'q3', topicId: 'electric-potential', isPartial: true, score: 2,
    checkedAt: '2026-12-09T10:10:00.000Z',
  }),
  // q4: missed in a sheet topic that is not bank-linked -> uncarded.
  attempt({ qid: 'q4', topicId: 'gauss-law', checkedAt: '2026-12-09T10:15:00.000Z' }),
  // q5: missed in a topic with no sheet at all -> uncarded.
  attempt({ qid: 'q5', topicId: 'van-de-graaff', checkedAt: '2026-12-09T10:20:00.000Z' }),
  // q6: a Chemistry miss -> its own subject group, from day one.
  attempt({
    qid: 'q6', subject: 'Chemistry', chapterId: 'alcohols', topicId: 'acidity-of-alcohols',
    checkedAt: '2026-12-09T10:25:00.000Z',
  }),
  // q7: correct first try -> never missed.
  attempt({ qid: 'q7', isCorrect: true, score: 4, checkedAt: '2026-12-09T10:30:00.000Z' }),
  // q8: unscored (no key — a gap record): the student self-checks, so
  // there is no verdict. It must not count as missed, and it can never
  // be cleared by a later correct attempt because the scorer can never
  // mark this question — counting it would pin the concept forever.
  attempt({
    qid: 'q8', score: null, maxScore: null,
    checkedAt: '2026-12-09T10:35:00.000Z',
  }),
  // q9: unscored twice — still no miss, still no uncarded count.
  attempt({
    qid: 'q9', topicId: 'van-de-graaff', score: null, maxScore: null,
    checkedAt: '2026-12-09T10:40:00.000Z',
  }),
]

const links = buildSheetTopicLinks(INDEX)
const result = deriveMissedConcepts(ATTEMPTS, links)

check('slug keys match the bank id shape', () => {
  assert.equal(missedConceptKey("Coulomb's Law"), 'coulomb-s-law')
  assert.equal(missedConceptKey('  Electric  Potential '), 'electric-potential')
})

check('unlinked and uncovered topics produce no links', () => {
  assert.equal(links.length, 3) // Coulomb, Potential, Acidity — not Gauss, not Semiconductors
  assert.ok(links.every((l) => l.topic !== 'Gauss Law'))
})

check('latest attempt wins: a later correct answer clears the miss', () => {
  const coulomb = result.chapters[0]?.concepts.find((c) => c.topicId === 'coulomb-s-law')
  assert.deepEqual(coulomb?.missedQids, ['q2'])
})

check('partial counts as missed', () => {
  const potential = result.chapters[0]?.concepts.find((c) => c.topicId === 'electric-potential')
  assert.equal(potential?.missedCount, 1)
  assert.deepEqual(potential?.missedQids, ['q3'])
})

check('chapters order by missed count, concepts inside likewise', () => {
  assert.equal(result.chapters[0]?.chapter, 'Electrostatics')
  assert.equal(result.chapters[0]?.missedCount, 2)
  assert.equal(result.chapters[1]?.chapter, 'Alcohols')
  assert.equal(result.chapters[1]?.missedCount, 1)
})

check('uncarded misses are counted honestly, never carded', () => {
  assert.equal(result.uncarded.questions, 2) // q4 + q5
  assert.equal(result.uncarded.topics, 2)
  assert.equal(result.totalCards, 3)
  assert.equal(result.totalMissedQuestions, 5) // q2 q3 q4 q5 q6
})

check('unscored attempts carry no verdict and never become missed concepts', () => {
  // q8 is a gap record on a linked topic: no verdict, so it must not
  // join the Coulomb card — and re-answering can never clear it, since
  // the scorer can never mark this question.
  const coulomb = result.chapters[0]?.concepts.find((c) => c.topicId === 'coulomb-s-law')
  assert.deepEqual(coulomb?.missedQids, ['q2'])
  // q9 is unscored on an unlinked topic: it must not inflate the
  // uncarded count either.
  assert.equal(result.uncarded.questions, 2)
  assert.equal(result.totalMissedQuestions, 5)
})

check('subject summaries cover all three subjects, zeros included', () => {
  assert.deepEqual(
    result.subjects.map((s) => [s.subject, s.cards, s.missedQuestions]),
    [
      ['Physics', 2, 2],
      ['Chemistry', 1, 1],
      ['Mathematics', 0, 0],
    ],
  )
})

check('no attempts -> an honestly empty result', () => {
  const empty = deriveMissedConcepts([], links)
  assert.equal(empty.totalCards, 0)
  assert.equal(empty.totalMissedQuestions, 0)
  assert.equal(empty.chapters.length, 0)
  assert.equal(empty.uncarded.questions, 0)
})

check('equal timestamps: the later record wins', () => {
  const tie = deriveMissedConcepts(
    [
      attempt({ qid: 'qx', checkedAt: '2026-12-09T12:00:00.000Z' }),
      attempt({ qid: 'qx', checkedAt: '2026-12-09T12:00:00.000Z', isCorrect: true, score: 4 }),
    ],
    links,
  )
  assert.equal(tie.totalMissedQuestions, 0)
})

console.log(fails === 0 ? 'CHECK: PASS' : `CHECK: FAIL (${fails})`)
if (fails > 0) process.exit(1)
