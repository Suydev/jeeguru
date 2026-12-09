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
test('meta total is true 19,216', () => assert.equal(meta.total, 19216))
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
console.log(`EVIDENCE electrostatics=${e.label} bank=${e.bankCount}; thermodynamics=${t.label} bank=${t.bankCount}`)
if (fail) process.exit(1)
