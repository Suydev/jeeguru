/**
 * GuruRank core tests (pure fusion + tokenizer + device gate).
 * Run: node --experimental-strip-types web/tests/gururank_test.ts
 * No network, no model. The fusion numbers and tokenizer behaviour
 * pinned here are the measured shape (2026-12-11, Tiny v2,
 * Candidate A top-30: Hit@5 62/118, English 51-52/96) — if these
 * tests need changing, the measurement must be re-run, not just
 * the tests updated.
 */
import assert from 'node:assert'
import {
  deviceLooksAble,
  GURURANK_POOL,
  fuseRerank,
  makeWordPieceTokenizer,
  passageText,
} from '../src/lib/gururankCore.ts'

assert.equal(GURURANK_POOL, 30)

const pool = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

// Measured fusion: z-normalised model score + 0.5 * 60/(60+rank).
// Scores [0,1,3,4] -> fused a=-0.765 b=-0.141 c=1.116 d=1.741
// (computed by the measurement harness), so order is d, c, b, a.
const fused = fuseRerank(pool, [0, 1, 3, 4])
assert.deepEqual(fused.map((h) => h.id), ['d', 'c', 'b', 'a'])
assert.equal(fused[0].gururank_score, 0 + 4)

// Input pool is never mutated (caller falls back to it untouched).
assert.deepEqual(pool.map((h) => h.id), ['a', 'b', 'c', 'd'])
assert.equal((pool[0] as { gururank_score?: number }).gururank_score, undefined)

// Model agrees with hybrid: order unchanged. All-equal scores: the
// model has no opinion, z = 0, rank term keeps hybrid order exactly.
assert.deepEqual(fuseRerank(pool, [4, 3, 1, 0]).map((h) => h.id), ['a', 'b', 'c', 'd'])
assert.deepEqual(fuseRerank(pool, [1, 1, 1, 1]).map((h) => h.id), ['a', 'b', 'c', 'd'])

// Broken scores / wrong length / empty: hybrid order, exactly.
assert.deepEqual(fuseRerank(pool, [1, NaN, 1, 1]).map((h) => h.id), ['a', 'b', 'c', 'd'])
assert.deepEqual(fuseRerank(pool, [1, Infinity, 1, 1]).map((h) => h.id), ['a', 'b', 'c', 'd'])
assert.deepEqual(fuseRerank(pool, [1, 2]).map((h) => h.id), ['a', 'b', 'c', 'd'])
assert.equal(fuseRerank([], []).length, 0)

// The hybrid-rank term tempers, it does not veto: with a near-tie in
// model scores the earlier hybrid hit stays ahead.
assert.deepEqual(
  fuseRerank(pool, [0, 0.01, 0, 0]).map((h) => h.id),
  ['b', 'a', 'c', 'd'],
)

// Passage text: topic + ". " + text[:1000], author/YouTube stripped.
assert.equal(
  passageText('Friction', 'AMBARISH SIR notes https://youtube.com/watch?v=x friction'),
  'Friction.  notes  friction',
)
assert.equal(passageText('T', 'x'.repeat(1500)).length, 'T. '.length + 1000)

// Tokenizer: BERT WordPiece from tokenizer.json shape. Mini vocab
// pins basic-token splitting, ## pieces, [UNK], accents, casing.
const tok = makeWordPieceTokenizer({
  normalizer: { lowercase: true },
  model: {
    vocab: {
      '[PAD]': 0, '[UNK]': 100, '[CLS]': 101, '[SEP]': 102,
      what: 2054, is: 2003, friction: 15012, '?': 1029, '.': 1012,
      opposes: 29158, relative: 5816, motion: 4367, between: 2090,
      surfaces: 9972, cafe: 5000, '##ing': 6000, roll: 7000,
    },
  },
})
assert.deepEqual(
  tok.encodePair('What is friction?', 'Friction opposes relative motion between surfaces.'),
  {
    inputIds: [101, 2054, 2003, 15012, 1029, 102, 15012, 29158, 5816, 4367, 2090, 9972, 1012, 102],
    tokenTypeIds: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1],
  },
)
// Accent strip + lowercase; ## continuation; unknown word -> [UNK].
assert.deepEqual(tok.encodePair('Café rolling', 'zzzqq').inputIds, [
  101, 5000, 7000, 6000, 102, 100, 102,
])
// Longest-first truncation: pair capped, longer side cut first.
const long = tok.encodePair('what is friction', 'friction '.repeat(50), 12)
assert.equal(long.inputIds.length, 12)
assert.equal(long.inputIds[0], 101)
assert.equal(long.inputIds[long.inputIds.length - 1], 102)
// Missing vocab is a hard error (client turns the feature off).
assert.throws(() => makeWordPieceTokenizer({}))

// Device gate: data-saver and 2G never download; unknowns pass.
assert.equal(deviceLooksAble({ saveData: true }), false)
assert.equal(deviceLooksAble({ effectiveType: '2g' }), false)
assert.equal(deviceLooksAble({ effectiveType: 'slow-2g' }), false)
assert.equal(deviceLooksAble({ deviceMemoryGb: 1 }), false)
assert.equal(deviceLooksAble({ hardwareConcurrency: 1 }), false)
assert.equal(deviceLooksAble({}), true)
assert.equal(
  deviceLooksAble({ hardwareConcurrency: 8, deviceMemoryGb: 8, effectiveType: '4g' }),
  true,
)

console.log('gururank core tests: all passed')
