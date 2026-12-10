import assert from 'node:assert/strict'

import {
  clearNotebook,
  configureAccountNotebook,
  handleNotebookStorageEvent,
  isBookmarked,
  listNotebookItems,
  notebookAccountScope,
  notebookCount,
  notebookStorageKey,
  removeNotebookItem,
  setNotebookItemNote,
  toggleBookmark,
} from '../src/lib/notebookStore.ts'
import { buildNotebookGroups, chapterNameFromFile, findNotebook, matchesStanding, notebookQuestionStats, NOTEBOOK_SORTS, sortNotebooks, statusByQid } from '../src/lib/notebookViews.ts'
import type { NotebookItemInput } from '../src/lib/notebookTypes.ts'
import type { AttemptRecord } from '../src/lib/pyqAttemptStore.ts'

// Node has no DOM storage: a minimal in-memory localStorage lets the
// account-scoping rules be exercised by exactly the code the browser runs.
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

const q = (qid: string, chapter = 'Electrostatics', subject = 'Physics'): NotebookItemInput => ({
  kind: 'question',
  sourceKey: `question:${qid}`,
  subject,
  chapter,
  title: `JEE Advanced 2019 · ${qid}`,
  preview: 'A charge is placed…',
  qid,
})

check('signed-out scope is the default', () => {
  configureAccountNotebook(null)
  assert.equal(notebookAccountScope(), 'signed-out')
  assert.equal(notebookStorageKey(), 'jeeguru:notebook:v1:signed-out')
  clearNotebook()
  assert.equal(notebookCount(), 0)
})

check('toggle saves, toggle again removes (Quizrr toggle)', () => {
  const a = toggleBookmark(q('q1'))
  assert.equal(a.saved, true)
  assert.equal(isBookmarked('question:q1'), true)
  assert.equal(notebookCount(), 1)
  const b = toggleBookmark(q('q1'))
  assert.equal(b.saved, false)
  assert.equal(isBookmarked('question:q1'), false)
  assert.equal(notebookCount(), 0)
})

check('saving never duplicates a sourceKey', () => {
  toggleBookmark(q('q2'))
  toggleBookmark(q('q3'))
  assert.equal(notebookCount(), 2)
  const again = toggleBookmark(q('q2'))
  assert.equal(again.saved, false) // second tap is a remove, not a copy
  assert.equal(notebookCount(), 1)
  clearNotebook()
})

check('items persist in the envelope and reload', () => {
  toggleBookmark(q('q9'))
  const raw = localStorage.getItem('jeeguru:notebook:v1:signed-out')
  assert.ok(raw && raw.includes('"version":1') && raw.includes('question:q9'))
  assert.equal(listNotebookItems()[0]?.qid, 'q9')
})

check('accounts are isolated by scope', () => {
  configureAccountNotebook('account-a')
  assert.equal(notebookStorageKey(), 'jeeguru:notebook:v1:account-a')
  assert.equal(notebookCount(), 0) // signed-out items do not leak in
  toggleBookmark(q('qa'))
  configureAccountNotebook('account-b')
  assert.equal(notebookCount(), 0)
  assert.equal(isBookmarked('question:qa'), false)
  configureAccountNotebook('account-a')
  assert.equal(notebookCount(), 1)
  assert.equal(isBookmarked('question:qa'), true)
  clearNotebook()
  configureAccountNotebook(null)
  assert.equal(notebookCount(), 1) // the signed-out item is still there
  clearNotebook()
})

check('own note can be written and edited', () => {
  configureAccountNotebook('account-a')
  const { item } = toggleBookmark(q('qn'))
  assert.equal(item.note, '')
  setNotebookItemNote(item.id, 'Trap: sign of the field flips.')
  assert.equal(listNotebookItems()[0]?.note, 'Trap: sign of the field flips.')
  setNotebookItemNote(item.id, '')
  assert.equal(listNotebookItems()[0]?.note, '')
  clearNotebook()
})

check('remove deletes exactly one item', () => {
  const a = toggleBookmark(q('r1')).item
  toggleBookmark(q('r2'))
  removeNotebookItem(a.id)
  assert.equal(notebookCount(), 1)
  assert.equal(listNotebookItems()[0]?.sourceKey, 'question:r2')
  clearNotebook()
  configureAccountNotebook(null)
})

check('a bookmark written by another tab is picked up without a reload', () => {
  // This tab's cache is warm and empty; the other tab's store writes the
  // envelope directly, then the storage event lands here.
  assert.equal(isBookmarked('question:xt1'), false)
  const foreign = {
    id: 'nb_foreign_1',
    kind: 'question',
    sourceKey: 'question:xt1',
    subject: 'Physics',
    chapter: 'Electrostatics',
    title: 'JEE Advanced 2019 · xt1',
    preview: 'A charge is placed…',
    note: '',
    createdAt: '2026-12-10T00:00:00.000Z',
    qid: 'xt1',
  }
  localStorage.setItem(
    notebookStorageKey(),
    JSON.stringify({ version: 1, items: [foreign] }),
  )
  handleNotebookStorageEvent({ key: notebookStorageKey() })
  assert.equal(isBookmarked('question:xt1'), true)
  assert.equal(notebookCount(), 1)
})

check('another tab emptying the notebook is honoured — no resurrection from memory', () => {
  localStorage.setItem(
    notebookStorageKey(),
    JSON.stringify({ version: 1, items: [] }),
  )
  handleNotebookStorageEvent({ key: notebookStorageKey() })
  assert.equal(notebookCount(), 0)
  assert.equal(isBookmarked('question:xt1'), false)
})

check('storage events for other keys and scopes are ignored', () => {
  toggleBookmark(q('xt2'))
  handleNotebookStorageEvent({ key: 'jeeguru:notebook:v1:someone-else' })
  handleNotebookStorageEvent({ key: 'unrelated:key' })
  assert.equal(isBookmarked('question:xt2'), true)
  clearNotebook()
})

check('an unreadable stored envelope never wipes the local copy', () => {
  toggleBookmark(q('xt3'))
  // A corrupt write lands in storage (not through the store): the
  // refresh must keep this tab's good copy instead of emptying it.
  localStorage.setItem(notebookStorageKey(), '{not an envelope')
  handleNotebookStorageEvent({ key: notebookStorageKey() })
  assert.equal(isBookmarked('question:xt3'), true)
  clearNotebook()
})

check('chapter notebooks are derived and grouped by subject', () => {
  toggleBookmark(q('g1', 'Electrostatics', 'Physics'))
  toggleBookmark(q('g2', 'Electrostatics', 'Physics'))
  toggleBookmark(q('g3', 'Thermodynamics', 'Physics'))
  toggleBookmark(q('g4', 'Aldehydes and Ketones', 'Chemistry'))
  const groups = buildNotebookGroups(listNotebookItems(), 'count-desc')
  assert.deepEqual(groups.map((g) => g.subject), ['Physics', 'Chemistry'])
  assert.equal(groups[0]?.notebooks[0]?.chapter, 'Electrostatics')
  assert.equal(groups[0]?.notebooks[0]?.count, 2)
  assert.equal(groups[0]?.count, 3)
  const hit = findNotebook(groups, groups[0]!.notebooks[0]!.key)
  assert.equal(hit?.items.length, 2)
  // bookmark order inside the notebook (oldest first)
  assert.equal(hit?.items[0]?.sourceKey, 'question:g1')
})

check('notebook sorts: the six Quizrr sorts, Qs counts first', () => {
  // The fixture items were bookmarked inside one millisecond, so their
  // createdAt stamps tie; give Thermodynamics a plainly later stamp so the
  // 'newest'/'oldest' orders are exercised deterministically instead of by
  // the clock. (The store caches items in memory, so patch the list, not
  // the envelope.)
  const items = listNotebookItems().map((i) =>
    i.sourceKey === 'question:g3'
      ? { ...i, createdAt: '2027-01-01T00:00:00.000Z' }
      : i,
  )
  assert.deepEqual(
    NOTEBOOK_SORTS.map((s) => s.value),
    ['count-desc', 'count-asc', 'newest', 'oldest', 'az', 'za'],
  )
  assert.deepEqual(
    NOTEBOOK_SORTS.map((s) => s.label),
    ['Qs (High to Low)', 'Qs (Low to High)', 'New to Old', 'Old to New', 'A–Z', 'Z–A'],
  )
  const flat = (sort: Parameters<typeof buildNotebookGroups>[1]) =>
    sortNotebooks(buildNotebookGroups(items, sort)[0]!.notebooks, sort)
      .map((n) => n.chapter)
  // Electrostatics holds 2 questions, Thermodynamics 1.
  assert.deepEqual(flat('count-desc'), ['Electrostatics', 'Thermodynamics'])
  assert.deepEqual(flat('count-asc'), ['Thermodynamics', 'Electrostatics'])
  assert.deepEqual(flat('newest'), ['Thermodynamics', 'Electrostatics'])
  assert.deepEqual(flat('oldest'), ['Electrostatics', 'Thermodynamics'])
  assert.deepEqual(flat('az'), ['Electrostatics', 'Thermodynamics'])
  assert.deepEqual(flat('za'), ['Thermodynamics', 'Electrostatics'])
  const byCount = buildNotebookGroups(items, 'count-desc')[0]!
  assert.equal(byCount.notebooks[0]?.chapter, 'Electrostatics')
  assert.equal(byCount.notebooks[0]?.questionCount, 2)
})

check('search finds notebooks by chapter and by item text', () => {
  const items = listNotebookItems()
  const byChapter = buildNotebookGroups(items, 'count-desc', 'thermo')
  assert.equal(byChapter.length, 1)
  assert.equal(byChapter[0]?.notebooks[0]?.chapter, 'Thermodynamics')
  const byText = buildNotebookGroups(items, 'count-desc', 'charge is placed')
  assert.ok(byText.length >= 1)
  const none = buildNotebookGroups(items, 'count-desc', 'no-such-thing-xyz')
  assert.equal(none.length, 0)
  clearNotebook()
})

const att = (
  qid: string,
  patch: Partial<AttemptRecord>,
  checkedAt = '2026-12-09T11:00:00.000Z',
): AttemptRecord => ({
  attemptId: `att-${qid}-${checkedAt}`,
  sessionId: 'test-session',
  qid,
  mode: 'chapter',
  filtersSnapshot: {},
  picked: { kind: 'option', value: 'B' },
  correctAnswer: null,
  isCorrect: false,
  isPartial: false,
  score: null,
  maxScore: null,
  timeSpentMs: 30000,
  checkedAt,
  questionType: 'mcq',
  exam: 'jee-main',
  year: 2024,
  paperKey: 'p1',
  subject: 'Physics',
  chapterId: 'electrostatics',
  topicId: '',
  gapFlags: [],
  image_missing: false,
  ...patch,
})

check('attempt standing: latest attempt decides, unscored stays unscored', () => {
  const status = statusByQid([
    att('s1', { isCorrect: false, score: -1, maxScore: 4 }, '2026-12-08T11:00:00.000Z'),
    att('s1', { isCorrect: true, score: 4, maxScore: 4 }, '2026-12-09T11:00:00.000Z'),
    att('s2', { isCorrect: false, isPartial: true, score: 2, maxScore: 4 }),
    att('s3', { isCorrect: false, score: -1, maxScore: 4 }),
    att('s4', { isCorrect: false, score: null, maxScore: null }),
  ])
  assert.equal(status.get('s1'), 'correct') // the later attempt wins
  assert.equal(status.get('s2'), 'partial')
  assert.equal(status.get('s3'), 'wrong')
  assert.equal(status.get('s4'), 'unscored') // never folded into wrong
  assert.equal(status.get('never-tried'), undefined)
})

check('notebook stats split counts every bucket once', () => {
  const items = ['s1', 's2', 's3', 's4', 's5'].map((qid) => {
    const { item } = toggleBookmark(q(qid, 'Electrostatics', 'Physics'))
    return item
  })
  const status = statusByQid([
    att('s1', { isCorrect: true, score: 4, maxScore: 4 }),
    att('s2', { isCorrect: false, isPartial: true, score: 2, maxScore: 4 }),
    att('s3', { isCorrect: false, score: -1, maxScore: 4 }),
    att('s4', { isCorrect: false, score: null, maxScore: null }),
  ])
  const stats = notebookQuestionStats(items, status)
  assert.deepEqual(stats, {
    total: 5,
    correct: 2, // correct + partial share the "got it" bucket
    wrong: 1,
    unscored: 1,
    notAttempted: 1,
    attempted: 4,
  })
  clearNotebook()
})

check('chapter name derives from the notes file name', () => {
  assert.equal(chapterNameFromFile('34 CALORIMETRY NOTES T24J1-min.pdf'), 'Calorimetry')
  assert.equal(chapterNameFromFile('43 GAUSS LAW NOTES T24 J1watermarked-min.pdf'), 'Gauss Law')
  assert.equal(chapterNameFromFile('27 SIMPLE HARMONIC MOTION NOTES T24J1-min.pdf'), 'Simple Harmonic Motion')
})


check('one unreadable stored item does not take every bookmark with it', () => {
  configureAccountNotebook(null)
  clearNotebook()
  const good = {
    id: 'nb_good_1', kind: 'question', sourceKey: 'question:good1',
    subject: 'Physics', chapter: 'Electrostatics', title: 'JEE · good1',
    preview: 'A charge is placed…', note: '', createdAt: '2026-12-10T00:00:00.000Z',
    qid: 'good1',
  }
  // page: null is not a shape this build writes — the kind of record a
  // different build (or a half-written envelope) can leave behind.
  const bad = { ...good, id: 'nb_bad_1', sourceKey: 'question:bad1', qid: 'bad1', page: null }
  localStorage.setItem(notebookStorageKey(), JSON.stringify({ version: 1, items: [good, bad] }))
  handleNotebookStorageEvent({ key: notebookStorageKey() })
  assert.equal(notebookCount(), 1)
  assert.equal(isBookmarked('question:good1'), true)
  clearNotebook()
})

check('the correct filter shows partial-credit questions its count includes', () => {
  assert.equal(matchesStanding('correct', 'correct'), true)
  assert.equal(matchesStanding('partial', 'correct'), true)
  assert.equal(matchesStanding('wrong', 'correct'), false)
  assert.equal(matchesStanding('partial', 'wrong'), false)
  assert.equal(matchesStanding('none', 'all'), true)
})

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`)
process.exit(fails === 0 ? 0 : 1)
