import assert from 'node:assert/strict'

import type { AttemptRecord } from '../src/lib/pyqAttemptStore.ts'
import {
  attemptsToCsv,
  buildAttemptTimeline,
  formatSecondsAsMinutes,
} from '../src/lib/attemptTimeline.ts'

function attempt(overrides: Partial<AttemptRecord>): AttemptRecord {
  return {
    attemptId: 'a', sessionId: 's1', qid: 'q1', mode: 'practice',
    filtersSnapshot: {}, picked: { kind: 'option', value: 'A' },
    correctAnswer: { kind: 'options', value: ['A'] }, isCorrect: true,
    isPartial: false, score: 4, maxScore: 4, timeSpentMs: 90_000,
    checkedAt: '2026-12-01T10:00:00.000Z', questionType: 'mcq',
    exam: 'JEE Main', year: 2025, paperKey: '2025-01-22-s1',
    subject: 'Physics', chapterId: 'electrostatics', topicId: 'coulomb-law',
    gapFlags: [], image_missing: false, ...overrides,
  }
}

const seeded = [
  attempt({ attemptId: 'a1', sessionId: 's1', qid: 'q1', checkedAt: '2026-12-01T10:00:00Z', score: 4, isCorrect: true, timeSpentMs: 90_000 }),
  attempt({ attemptId: 'a2', sessionId: 's1', qid: 'q2', checkedAt: '2026-12-01T10:02:00Z', score: -1, isCorrect: false, timeSpentMs: 30_000, picked: { kind: 'option', value: 'B' } }),
  attempt({ attemptId: 'a3', sessionId: 's2', qid: 'q3', checkedAt: '2026-12-02T10:00:00Z', score: 4, isCorrect: true, timeSpentMs: 60_000 }),
  attempt({ attemptId: 'a4', sessionId: 's3', qid: 'q4', checkedAt: '2026-12-03T10:00:00Z', score: 0, isCorrect: false, timeSpentMs: 60_000 }),
  attempt({ attemptId: 'a5', sessionId: 's4', qid: 'q5', checkedAt: '2026-12-04T10:00:00Z', score: 2, isCorrect: true, timeSpentMs: 60_000 }),
  attempt({ attemptId: 'a6', sessionId: 's5', qid: 'q6', checkedAt: '2026-12-05T10:00:00Z', score: 3, isCorrect: true, timeSpentMs: 60_000 }),
  attempt({ attemptId: 'a7', sessionId: 's6', qid: 'q7', checkedAt: '2026-12-06T10:00:00Z', score: 1, isCorrect: false, timeSpentMs: 60_000 }),
]

assert.equal(formatSecondsAsMinutes(90), '1.5 min')
assert.notEqual(formatSecondsAsMinutes(90), '90 min')

const timeline = buildAttemptTimeline(seeded)
assert.equal(timeline.sittings.length, 6)
assert.equal(timeline.headlines.latest?.sessionId, 's6')
assert.equal(timeline.headlines.latest?.marks, 1)
assert.equal(timeline.headlines.lastFiveAccuracy, 60)
assert.equal(timeline.headlines.best?.sessionId, 's2')
assert.equal(timeline.headlines.best?.marks, 4)
assert.equal(timeline.headlines.scorePerMinute, 13 / 7)
assert.equal(timeline.sittings.find((s) => s.sessionId === 's1')?.seconds, 120)

// Accuracy uses the drill-stats rule: partial credit counts as correct
// (it earned marks) and unscored attempts are excluded. A sitting with
// one partial and one unscored attempt is 100%, not 0%.
const mixed = [
  attempt({ attemptId: 'p1', sessionId: 'sp', qid: 'qp', checkedAt: '2026-12-07T10:00:00Z', score: 2, maxScore: 4, isCorrect: false, isPartial: true, questionType: 'mcqm', picked: { kind: 'options', value: ['B', 'C'] }, correctAnswer: { kind: 'options', value: ['B', 'C', 'D'] } }),
  attempt({ attemptId: 'p2', sessionId: 'sp', qid: 'qu', checkedAt: '2026-12-07T10:01:00Z', score: null, maxScore: null, isCorrect: false, isPartial: false, questionType: 'mcq' }),
]
const mixedTimeline = buildAttemptTimeline(mixed)
assert.equal(mixedTimeline.sittings[0]?.accuracy, 100)
assert.equal(mixedTimeline.headlines.lastFiveAccuracy, 100)
console.log('PASS  timeline accuracy matches drill stats (partial counts, unscored excluded)')

const csv = attemptsToCsv(seeded)
const rows = csv.trim().split('\n')
assert.equal(rows.length, seeded.length + 1)
assert.equal(rows[0], 'date,exam/paper,chapter,topic,question id,answer given,correct/incorrect,marks,seconds spent')
assert.match(rows[1], /,90$/)
assert.ok(!rows[0].toLowerCase().includes('minutes'))
assert.ok(rows.some((row) => row.includes('q2,B,incorrect,-1,30')))
console.log('PASS  attempt timeline formulas, CSV rows, and second-to-minute unit safety')
