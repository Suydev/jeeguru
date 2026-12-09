import assert from 'node:assert/strict'

import { WalkRecorder } from '../src/lib/walkRecord.ts'

// Run: node --no-warnings tests/walk_record_test.ts

let posted: Record<string, unknown> | null = null
// @ts-expect-error stubbed fetch for the recorder's silent POST
globalThis.fetch = async (_url: string, opts: { body: string }) => {
  posted = JSON.parse(opts.body) as Record<string, unknown>
  return {}
}

function walkWithAlternate(): Record<string, unknown> {
  const gate = (prompt: string, options: string[], correctIndex: number) => ({
    id: 'g', type: 'your-turn', prompt, options, correctIndex,
  })
  return {
    walkId: 'w-test',
    question: 'Which force balances the weight?',
    opening: {},
    steps: [
      {
        id: 's1', title: 'Main step',
        lines: [{ id: 'l1', role: 'given', text: 'given' }],
        gate: gate('Main gate?', ['A', 'B'], 1),
      },
    ],
    alternateSolutions: [
      {
        id: 'alt-1', label: 'Energy method',
        steps: [
          {
            id: 's1', title: 'Alt step',
            lines: [{ id: 'l1', role: 'given', text: 'given' }],
            gate: gate('Alt gate?', ['C', 'D'], 0),
          },
        ],
      },
    ],
    keyPoints: [],
    insight: '',
    evidence: [],
    notes: { keyPoints: [], evidence: [] },
    ending: { confidencePrompt: 'How sure are you now?' },
  }
}

function close(rec: WalkRecorder) {
  rec.handleEvent('QIS Closed', {
    'Reached End': 'No',
    'Furthest Position %': 50,
    'Seconds Watched': 30,
    'Last Step Name': 'Alt step',
  })
}

// The alternate route's asks are named `alt-<step>-ask` by the lesson
// adapter; answering one must reach the teacher's memory, not be dropped.
{
  posted = null
  const rec = new WalkRecorder(walkWithAlternate() as never, { chatId: 'c1', qid: 'q1' })
  rec.handleEvent('QIS Tap Qs Answered', {
    'Ask Id': 'alt-s1-ask',
    'Picked Options': 'C',
    'Pick Results': 'Correct',
    'Hints Used': 0,
    'Step Name': 'Alt step',
  })
  close(rec)
  const gates = posted?.gates as Array<Record<string, unknown>>
  assert.equal(gates.length, 1, 'the alternate gate is recorded')
  assert.equal(gates[0].askId, 'alt-s1-ask')
  assert.deepEqual(gates[0].picked, ['C'])
  assert.equal(gates[0].firstTryCorrect, true)
}

// A wrong first pick then the right one keeps the full history, and the
// main route's gate is recorded alongside the alternate's — the two
// routes share step ids, so only the `alt-` prefix tells them apart.
{
  posted = null
  const rec = new WalkRecorder(walkWithAlternate() as never, { chatId: 'c1', qid: 'q1' })
  rec.handleEvent('QIS Tap Qs Answered', {
    'Ask Id': 'alt-s1-ask',
    'Picked Options': 'D,C',
    'Pick Results': 'Incorrect,Correct',
    'Hints Used': 1,
    'Step Name': 'Alt step',
  })
  rec.handleEvent('QIS Tap Qs Answered', {
    'Ask Id': 's1-ask',
    'Picked Options': 'B',
    'Pick Results': 'Correct',
    'Hints Used': 0,
    'Step Name': 'Main step',
  })
  close(rec)
  const gates = posted?.gates as Array<Record<string, unknown>>
  assert.equal(gates.length, 2, 'both routes keep their gates')
  const alt = gates.find((g) => g.askId === 'alt-s1-ask')
  assert.deepEqual(alt?.picked, ['D', 'C'])
  assert.deepEqual(alt?.results, ['Incorrect', 'Correct'])
  assert.equal(alt?.firstTryCorrect, false)
  assert.equal(alt?.hints, 1)
  const main = gates.find((g) => g.askId === 's1-ask')
  assert.deepEqual(main?.picked, ['B'])
}

console.log('walk_record_test: PASS')
