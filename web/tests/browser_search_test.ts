/**
 * Slice 3 browser-search core tests (pure ranking rules).
 * Run: node --experimental-strip-types web/tests/browser_search_test.ts
 * (or the repo's TS test runner). No network, no WASM.
 */
import assert from 'node:assert'
import {
  blendCandidateA,
  blendSemantic,
  candidateAFtsQuery,
  candidateATerms,
  CANDIDATE_A_DEPTH,
  expandQueryDomain,
  generateDaily,
  queryTerms,
  relatedGate,
  sanitizeQuery,
  seedForDate,
  similarPyqFtsQuery,
  SIMILAR_BANK_WEIGHTS,
  SIMILAR_TERM_CAP,
  type DailyRow,
  type PassageHit,
} from '../src/lib/browserSearchCore.ts'

// query terms: stop words + dedupe + casefold (retrieve._query_terms)
assert.deepEqual(queryTerms('What is friction and Rolling friction?'), [
  'friction',
  'rolling',
])
assert.equal(sanitizeQuery('gauss law'), '"gauss" AND "law"')
assert.equal(sanitizeQuery('gauss law', 'OR'), '"gauss" OR "law"')

// synonyms (advanced_retrieve.expand_query_domain)
assert.equal(expandQueryDomain('friction')[0], 'friction')
assert.ok(expandQueryDomain('SHM')[1].includes('simple harmonic motion'))
assert.ok(expandQueryDomain('shm basics')[1].includes('simple harmonic motion'))
assert.ok(!expandQueryDomain('can I derive this').some((v) => v.includes('moment of inertia')))

// RRF blend: both-list row first, semantic-only tagged, score null
const hit = (rowid: number, score: number | null): PassageHit => ({
  rowid,
  text: 't',
  topic: '',
  subject: 'physics',
  file: `f${rowid}.pdf`,
  page: 1,
  score,
  retrieval_source: 'fts',
  retrieval_strategy: 'and',
  lexical_strategy: 'and',
})
const fused = blendSemantic(
  [hit(1, -10), hit(2, -8)],
  new Map([[2, 0.9], [3, 0.8]]),
  [{ ...hit(3, null), retrieval_source: '', retrieval_strategy: '' }],
  3,
)
assert.equal(fused[0].rowid, 2)
assert.equal(fused[0].retrieval_source, 'hybrid')
const semOnly = fused.find((h) => h.rowid === 3)!
assert.equal(semOnly.retrieval_source, 'semantic')
assert.equal(semOnly.score, null)

// Candidate A (GuruRank v2 pool, measured 2026-12-11): cleaned
// question, any-word + prefix, deep lists, LSA at half weight.
// Filler (English + Roman-Hinglish) drops; content words stay.
assert.deepEqual(
  candidateATerms('centripetal acceleration ka direction kya hota hai'),
  ['centripetal', 'acceleration', 'direction'],
)
// Formula symbols/constants become words; no Hinglish translation
// map (paani stays paani — the map measured worse and is not shipped).
assert.ok(candidateATerms('flux through closed surface \\oint E').includes('integral'))
assert.ok(candidateATerms('\\varepsilon_0 value').includes('permittivity'))
assert.ok(candidateATerms('0.059 factor').includes('nernst'))
assert.ok(candidateATerms('paani garam').includes('paani'))
assert.ok(!candidateATerms('paani garam').includes('water'))
// Prefix only at 5+ letters; any-word OR, never AND.
assert.equal(
  candidateAFtsQuery('gauss law flux'),
  '"gauss"* OR "law" OR "flux"',
)
assert.equal(CANDIDATE_A_DEPTH, 200)
// Merge: keyword rank 0 (1/61) beats LSA-only rank 0 (0.5/61);
// both-list row sums both terms and wins; LSA-only tagged semantic.
const candA = blendCandidateA(
  [hit(1, -10), hit(2, -8)],
  new Map([[2, 0.9], [3, 0.8]]),
  [{ ...hit(3, null), retrieval_source: '', retrieval_strategy: '' }],
  3,
)
assert.deepEqual(candA.map((h) => h.rowid), [2, 1, 3])
assert.equal(candA[0].retrieval_strategy, 'candidate_a')
assert.equal(candA[2].retrieval_source, 'semantic')
assert.ok(Math.abs((candA[1].rrf_score ?? 0) - 1 / 61) < 1e-12)
assert.ok(Math.abs((candA[2].rrf_score ?? 0) - 0.5 / 62) < 1e-12)

// similar-PYQ first search (measured 2026-12-11): Candidate A terms,
// exact match (no prefix), capped at 16, chapter/topic weighted 2.
assert.equal(SIMILAR_TERM_CAP, 16)
assert.equal(SIMILAR_BANK_WEIGHTS, '8, 2, 1, 2, 2')
assert.ok(!similarPyqFtsQuery('gauss law flux through closed surface').includes('*'))
assert.ok(similarPyqFtsQuery('flux \\oint E ds').includes('"integral"'))
assert.ok(similarPyqFtsQuery('0.059 factor in nernst equation').includes('"nernst"'))
assert.equal(
  similarPyqFtsQuery(Array.from({ length: 30 }, (_, i) => `term${i}`).join(' ')).split(' OR ').length,
  16,
)
assert.equal(similarPyqFtsQuery('what is it'), '')

// related gate: overlap >= 2 for >=3 terms, tail cut at best*0.35
const rows = [
  { qid: 'a', score: -20, text: 'friction rolling wheel' },
  { qid: 'b', score: -6, text: 'friction rolling' },
  { qid: 'c', score: -19, text: 'friction only' },
]
const gated = relatedGate('friction rolling wheel', rows, (r) => r.text, 8)
assert.deepEqual(gated.map((r) => r.qid), ['a'])

// daily: deterministic, quota 7/7/6, seed matches FNV-1a port
assert.equal(seedForDate('2026-12-10'), 3256950789)
const dailyRows: DailyRow[] = []
for (const subject of ['physics', 'chemistry', 'mathematics']) {
  for (let t = 0; t < 30; t++) {
    for (let i = 0; i < 5; i++) {
      dailyRows.push({
        qid: `${subject}-${t}-${i}`,
        exam: 'jee-main',
        year: 2024,
        subject,
        chapter: 'c',
        topic: `topic ${t}`,
        topicId: `${subject}-topic-${t}`,
        type: 'mcq',
        marks: 4,
        negMarks: 1,
        gapFlags: [],
        unscored: false,
      })
    }
  }
}
const daily = generateDaily('2026-12-10', dailyRows)
assert.equal(daily.count, 20)
assert.deepEqual(daily.qids, generateDaily('2026-12-10', dailyRows).qids)
const bySubject = daily.questions.reduce<Record<string, number>>((acc, q) => {
  acc[q.subject] = (acc[q.subject] ?? 0) + 1
  return acc
}, {})
assert.deepEqual(bySubject, { physics: 7, chemistry: 7, mathematics: 6 })

console.log('browser_search_test: all assertions passed')
