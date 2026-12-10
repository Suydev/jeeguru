/** Mastery tile pick gate: a tile must open its own subject's chapter.
 *
 * Thermodynamics is one chapter id in Chemistry (293 questions) and one
 * in Physics (19). The map used to resolve the drill chapter by id
 * alone, so the Physics tile opened the Chemistry chapter — the first
 * id match in the subject-sorted list. */
import assert from 'node:assert/strict'

import { buildMasteryTiles, resolveTileChapter } from '../src/lib/masteryMap.ts'

let fails = 0
function check(name: string, fn: () => void) {
  try { fn(); console.log(`PASS  ${name}`) } catch (e) { fails++; console.log(`FAIL  ${name}: ${(e as Error).message}`) }
}

const chapters = [
  { id: 'thermodynamics', name: 'Thermodynamics', subject: 'chemistry', count: 293 },
  { id: 'thermodynamics', name: 'Thermodynamics', subject: 'physics', count: 19 },
  { id: 'vector-algebra', name: 'Vector Algebra', subject: 'mathematics', count: 420 },
  { id: 'vector-algebra', name: 'Vector Algebra', subject: 'physics', count: 41 },
]

check('the Physics Thermodynamics tile opens the Physics chapter', () => {
  const tiles = buildMasteryTiles(chapters, [])
  const physTile = tiles.find((tile) => tile.subject === 'physics' && tile.id === 'thermodynamics')!
  assert.ok(physTile, 'a Physics Thermodynamics tile exists')
  const picked = resolveTileChapter(chapters, physTile)
  assert.ok(picked, 'a chapter resolves')
  assert.equal(picked!.subject, 'physics')
  assert.equal(picked!.count, 19)
})

check('the Chemistry Thermodynamics tile opens the Chemistry chapter', () => {
  const tiles = buildMasteryTiles(chapters, [])
  const chemTile = tiles.find((tile) => tile.subject === 'chemistry' && tile.id === 'thermodynamics')!
  const picked = resolveTileChapter(chapters, chemTile)
  assert.equal(picked?.subject, 'chemistry')
  assert.equal(picked?.count, 293)
})

check('the Physics Vector Algebra tile opens the Physics chapter', () => {
  const tiles = buildMasteryTiles(chapters, [])
  const physTile = tiles.find((tile) => tile.subject === 'physics' && tile.id === 'vector-algebra')!
  const picked = resolveTileChapter(chapters, physTile)
  assert.equal(picked?.subject, 'physics')
  assert.equal(picked?.count, 41)
})

check('an unknown tile resolves to nothing, never to the wrong chapter', () => {
  const tiles = buildMasteryTiles(chapters, [])
  const tile = { ...tiles[0], id: 'no-such-chapter' }
  assert.equal(resolveTileChapter(chapters, tile), undefined)
})

console.log(fails === 0 ? 'CHECK: PASS' : `CHECK: FAIL (${fails})`)
if (fails > 0) process.exit(1)
