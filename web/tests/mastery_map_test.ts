/** Mastery map gate: seeded attempts -> tiles. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { aggregateDrillStats, type DrillAttemptRecord } from '../src/lib/drillStats.ts'
import { buildMasteryTiles } from '../src/lib/masteryMap.ts'

const meta = JSON.parse(readFileSync(process.argv[2], 'utf8')) as {
  total: number
  scoredTotal: number
  chapterDetails: { id: string; name: string; subject: string; count: number }[]
  extraChapters?: Record<string, string[]>
  expectedChapterSum: number
}
const chapters = meta.chapterDetails
let fail = 0
function test(name: string, fn: () => void) {
  try { fn(); console.log(`PASS  ${name}`) } catch (e) { fail += 1; console.log(`FAIL  ${name}: ${(e as Error).message}`) }
}
const electro = chapters.find((c) => c.name === 'Electrostatics')!
const thermo = chapters.find((c) => c.name.startsWith('Thermodynamics'))!
const attempts: DrillAttemptRecord[] = Array.from({ length: 10 }, (_, i) => ({
  attemptId: `a${i}`, sessionId: 's1', qid: `q${i}`, mode: 'chapter', filtersSnapshot: {},
  picked: { kind: 'option', value: 'A' }, correctAnswer: { kind: 'options', value: ['A'] },
  isCorrect: i < 7, isPartial: false, score: i < 7 ? 4 : -1, maxScore: 4, timeSpentMs: 30000,
  checkedAt: '2026-12-07T10:00:00Z', questionType: 'mcq', exam: 'jee-main', year: 2024,
  paperKey: 'p', subject: 'physics', chapterId: electro.id, topicId: 't', gapFlags: [], image_missing: false,
}))
const tiles = buildMasteryTiles(chapters, aggregateDrillStats(attempts).chapters)
const e = tiles.find((tile) => tile.id === electro.id)!
const t = tiles.find((tile) => tile.id === thermo.id)!
test('meta total is scored plus unscored', () => assert.equal(meta.total, meta.scoredTotal + meta.unscoredTotal))
test('one tile per meta chapter', () => assert.equal(tiles.length, chapters.length))
test('Electrostatics 7/10 is 70%', () => { assert.equal(e.label, '70%'); assert.equal(e.attempted, 10) })
test('Electrostatics uses true meta bank count', () => assert.equal(e.bankCount, electro.count))
test('Thermodynamics zero attempts is not tried, not 0%', () => { assert.equal(t.accuracy, null); assert.equal(t.label, 'Not tried yet') })
test('Thermodynamics uses true meta bank count', () => assert.equal(t.bankCount, thermo.count))
test('bank counts sum to scoredTotal plus dual memberships', () => assert.equal(tiles.reduce((sum, tile) => sum + tile.bankCount, 0), meta.expectedChapterSum))
test('one attempt counts in every chapter its question belongs to', () => {
  const entry = Object.entries(meta.extraChapters ?? {})[0]
  assert.ok(entry, 'meta carries dual-chapter membership')
  const [qid, extraIds] = entry
  const dualAttempt: DrillAttemptRecord = {
    ...attempts[0], attemptId: 'dual1', qid, chapterId: 'units-and-measurements',
  }
  const groups = aggregateDrillStats([dualAttempt], { extraChapters: meta.extraChapters }).chapters
  assert.equal(groups.find((g) => g.id === 'units-and-measurements')?.attempted, 1)
  for (const extraId of extraIds) {
    assert.equal(groups.find((g) => g.id === extraId)?.attempted, 1, `attempt counted in ${extraId}`)
  }
})

test('the same chapter id in two subjects keeps separate accuracy', () => {
  // Thermodynamics is one chapter id in Chemistry (293 questions) and
  // one in Physics (19). Grouping by chapter id alone pooled them, so
  // both mastery tiles showed the same combined accuracy — a student
  // perfect in Physics Thermodynamics saw 50% on the Chemistry tile
  // too, and vice versa.
  const mk = (subject: string, correct: boolean, i: number): DrillAttemptRecord => ({
    ...attempts[0],
    attemptId: `${subject}-thermo-${i}`,
    qid: `${subject}-thermo-q${i}`,
    subject,
    chapterId: 'thermodynamics',
    topicId: 'laws-of-thermodynamics',
    isCorrect: correct,
    isPartial: false,
    score: correct ? 4 : -1,
    maxScore: 4,
  })
  const mixed: DrillAttemptRecord[] = [
    ...Array.from({ length: 10 }, (_, i) => mk('physics', true, i)),
    ...Array.from({ length: 10 }, (_, i) => mk('chemistry', false, i)),
  ]
  const groups = aggregateDrillStats(mixed).chapters
  const phys = groups.find((g) => g.id === 'thermodynamics' && g.subject === 'physics')
  const chem = groups.find((g) => g.id === 'thermodynamics' && g.subject === 'chemistry')
  assert.ok(phys, 'a Physics Thermodynamics group exists')
  assert.ok(chem, 'a Chemistry Thermodynamics group exists')
  assert.equal(phys!.attempted, 10)
  assert.equal(phys!.accuracy, 1)
  assert.equal(chem!.attempted, 10)
  assert.equal(chem!.accuracy, 0)
})

test('mastery tiles for a shared chapter id read their own subject stats', () => {
  const chapters = [
    { id: 'thermodynamics', name: 'Thermodynamics', subject: 'chemistry', count: 293 },
    { id: 'thermodynamics', name: 'Thermodynamics', subject: 'physics', count: 19 },
  ]
  const mk = (subject: string, correct: boolean, i: number): DrillAttemptRecord => ({
    ...attempts[0],
    attemptId: `${subject}-tile-${i}`,
    qid: `${subject}-tile-q${i}`,
    subject,
    chapterId: 'thermodynamics',
    topicId: 'laws-of-thermodynamics',
    isCorrect: correct,
    isPartial: false,
    score: correct ? 4 : -1,
    maxScore: 4,
  })
  const stats = aggregateDrillStats([
    ...Array.from({ length: 10 }, (_, i) => mk('physics', true, i)),
    ...Array.from({ length: 10 }, (_, i) => mk('chemistry', false, i)),
  ]).chapters
  const tiles = buildMasteryTiles(chapters, stats)
  const physTile = tiles.find((tile) => tile.subject === 'physics')!
  const chemTile = tiles.find((tile) => tile.subject === 'chemistry')!
  assert.equal(physTile.accuracy, 1)
  assert.equal(physTile.label, '100%')
  assert.equal(physTile.bankCount, 19)
  assert.equal(chemTile.accuracy, 0)
  assert.equal(chemTile.label, '0%')
  assert.equal(chemTile.bankCount, 293)
})
console.log(`EVIDENCE electrostatics=${e.label} bank=${e.bankCount}; thermodynamics=${t.label} bank=${t.bankCount}`)
if (fail) process.exit(1)
