import assert from 'node:assert/strict'

import {
  clearNotebook,
  configureAccountNotebook,
  isBookmarked,
  listNotebookItems,
  notebookAccountScope,
  notebookCount,
  notebookStorageKey,
  removeNotebookItem,
  setNotebookItemNote,
  toggleBookmark,
} from '../src/lib/notebookStore.ts'
import { buildNotebookGroups, chapterNameFromFile, findNotebook, NOTEBOOK_SORTS } from '../src/lib/notebookViews.ts'
import type { NotebookItemInput } from '../src/lib/notebookTypes.ts'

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
  assert.equal(notebookStorageKey(), 'jeerag:notebook:v1:signed-out')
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
  const raw = localStorage.getItem('jeerag:notebook:v1:signed-out')
  assert.ok(raw && raw.includes('"version":1') && raw.includes('question:q9'))
  assert.equal(listNotebookItems()[0]?.qid, 'q9')
})

check('accounts are isolated by scope', () => {
  configureAccountNotebook('account-a')
  assert.equal(notebookStorageKey(), 'jeerag:notebook:v1:account-a')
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

check('notebook sorts: most items first, newest first, A to Z', () => {
  // The fixture items were bookmarked inside one millisecond, so their
  // createdAt stamps tie; give Thermodynamics a plainly later stamp so the
  // 'newest' order is exercised deterministically instead of by the clock.
  // (The store caches items in memory, so patch the list, not the envelope.)
  const items = listNotebookItems().map((i) =>
    i.sourceKey === 'question:g3'
      ? { ...i, createdAt: '2027-01-01T00:00:00.000Z' }
      : i,
  )
  assert.deepEqual(
    NOTEBOOK_SORTS.map((s) => s.value),
    ['count-desc', 'newest', 'az'],
  )
  const byCount = buildNotebookGroups(items, 'count-desc')[0]!
  assert.equal(byCount.notebooks[0]?.chapter, 'Electrostatics')
  assert.equal(byCount.notebooks[0]?.count, 2)
  const newest = buildNotebookGroups(items, 'newest')[0]!
  assert.equal(newest.notebooks[0]?.chapter, 'Thermodynamics')
  const az = buildNotebookGroups(items, 'az')[0]!
  assert.deepEqual(az.notebooks.map((n) => n.chapter), ['Electrostatics', 'Thermodynamics'])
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

check('chapter name derives from the notes file name', () => {
  assert.equal(chapterNameFromFile('34 CALORIMETRY NOTES T24J1-min.pdf'), 'Calorimetry')
  assert.equal(chapterNameFromFile('43 GAUSS LAW NOTES T24 J1watermarked-min.pdf'), 'Gauss Law')
  assert.equal(chapterNameFromFile('27 SIMPLE HARMONIC MOTION NOTES T24J1-min.pdf'), 'Simple Harmonic Motion')
})

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`)
process.exit(fails === 0 ? 0 : 1)
