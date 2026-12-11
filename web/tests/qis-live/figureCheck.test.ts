import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildFixAction,
  checkFigure,
  parseVisionVerdict,
  summarizePrimitives,
  visionPrompt,
  type VisionChecker,
} from '../../src/components/qis/live/figureCheck.ts'
import { PV_DIAGRAM } from '../../src/components/qis/live/pvDiagram.ts'
import type { Primitive } from '../../src/components/qis/live/draw.ts'

const broken: Primitive[] = [
  { k: 'label', at: [0.5, 0.5], text: 'Alpha' },
  { k: 'label', at: [0.51, 0.5], text: 'Beta' },
]

const visionReturning = (reply: unknown): VisionChecker => ({
  available: () => true,
  check: () => Promise.resolve(reply),
})

test('geometry faults short-circuit: vision is never paid to look', async () => {
  let looked = false
  const vision: VisionChecker = {
    available: () => true,
    check: () => {
      looked = true
      return Promise.resolve({ pass: true, faults: [] })
    },
  }
  const v = await checkFigure({ diagramId: 'D1', primitives: broken, vision })
  assert.equal(v.status, 'fix')
  assert.equal(v.geometryOk, false)
  assert.equal(v.visionLooked, false)
  assert.equal(looked, false)
  assert.ok(v.faults.every((f) => f.source === 'geometry'))
  assert.match(v.faults[0].what, /overlap/)
})

test('no vision lane: honest unavailable, never a fake pass', async () => {
  const v = await checkFigure({ diagramId: 'D2', primitives: PV_DIAGRAM })
  assert.equal(v.status, 'unavailable')
  assert.equal(v.geometryOk, true)
  assert.equal(v.visionLooked, false)
  assert.match(v.message, /not available/)
  assert.match(v.message, /nobody has looked/)
  // Unchecked is not a board fault: no fix action.
  assert.equal(buildFixAction(v), null)
})

test('vision checker reporting unavailable is honoured', async () => {
  const v = await checkFigure({
    diagramId: 'D2',
    primitives: PV_DIAGRAM,
    vision: { available: () => false, check: () => Promise.resolve({ pass: true }) },
  })
  assert.equal(v.status, 'unavailable')
  assert.equal(v.visionLooked, false)
})

test('vision pass is a real pass, with the intent sent to the model', async () => {
  let seenIntent = ''
  let seenSvg = ''
  const vision: VisionChecker = {
    available: () => true,
    check: (req) => {
      seenIntent = req.intent
      seenSvg = req.svg
      return Promise.resolve('{"pass": true, "faults": []}')
    },
  }
  const v = await checkFigure({ diagramId: 'D2', primitives: PV_DIAGRAM, vision })
  assert.equal(v.status, 'pass')
  assert.equal(v.visionLooked, true)
  assert.match(seenIntent, /arrow .* pointing at "B"/)
  assert.match(seenSvg, /<svg/)
  assert.equal(buildFixAction(v), null)
})

test('vision faults become a fix action: strike through and redraw', async () => {
  const v = await checkFigure({
    diagramId: 'D2',
    primitives: PV_DIAGRAM,
    vision: visionReturning({
      pass: false,
      faults: [{ what: 'the B to C arrow points left', where: 'top edge' }],
    }),
  })
  assert.equal(v.status, 'fix')
  assert.equal(v.geometryOk, true)
  const fix = buildFixAction(v)
  assert.ok(fix)
  assert.equal(fix.kind, 'amend')
  assert.equal(fix.action, 'redraw')
  assert.equal(fix.targetId, 'D2')
  assert.equal(fix.next, 'redraw')
  assert.equal(fix.attempt, 1)
  assert.match(fix.say, /Let me fix it/)
  assert.match(fix.guidance[0], /points left/)
})

test('fix loop is bounded: redraw, redraw, simplify, then words', async () => {
  const v = await checkFigure({ diagramId: 'D3', primitives: broken })
  assert.equal(buildFixAction(v, 0)?.next, 'redraw')
  assert.equal(buildFixAction(v, 1)?.next, 'redraw')
  const simplify = buildFixAction(v, 2)
  assert.equal(simplify?.next, 'simplify')
  assert.match(simplify?.guidance.join(' ') ?? '', /at most 6 pieces/)
  const words = buildFixAction(v, 3)
  assert.equal(words?.next, 'proceed-with-caption')
  assert.match(words?.say ?? '', /in words/)
})

test('vision timeout / throw / garbage are honest errors, never passes', async () => {
  const slow: VisionChecker = {
    available: () => true,
    check: () => new Promise((resolve) => setTimeout(() => resolve({ pass: true }), 200)),
  }
  const timedOut = await checkFigure({
    diagramId: 'D2',
    primitives: PV_DIAGRAM,
    vision: slow,
    timeoutMs: 20,
  })
  assert.equal(timedOut.status, 'error')
  assert.equal(timedOut.visionLooked, false)
  assert.match(timedOut.message, /NOT confirmed/)

  const threw = await checkFigure({
    diagramId: 'D2',
    primitives: PV_DIAGRAM,
    vision: { available: () => true, check: () => Promise.reject(new Error('lane down')) },
  })
  assert.equal(threw.status, 'error')
  assert.match(threw.message, /lane down/)

  const garbage = await checkFigure({
    diagramId: 'D2',
    primitives: PV_DIAGRAM,
    vision: visionReturning('looks fine to me!'),
  })
  assert.equal(garbage.status, 'error')
  assert.equal(garbage.visionLooked, true)
})

test('parseVisionVerdict is strict about contradictions', () => {
  assert.deepEqual(parseVisionVerdict({ pass: true, faults: [] }), { pass: true, faults: [] })
  assert.equal(parseVisionVerdict({ pass: false, faults: [] }), null)
  assert.equal(parseVisionVerdict({ faults: [] }), null)
  assert.equal(parseVisionVerdict('no json here'), null)
  assert.equal(parseVisionVerdict(null), null)
  // Pass + faults: trust the faults.
  const contra = parseVisionVerdict({ pass: true, faults: ['label C is clipped'] })
  assert.equal(contra?.pass, false)
  assert.equal(contra?.faults[0].source, 'vision')
  // Fenced JSON still parses.
  const fenced = parseVisionVerdict('```json\n{"pass": true, "faults": []}\n```')
  assert.equal(fenced?.pass, true)
})

test('summarizePrimitives + visionPrompt name what to check', () => {
  const summary = summarizePrimitives(PV_DIAGRAM)
  assert.match(summary, /axes x="V"/)
  assert.match(summary, /label "C"/)
  const prompt = visionPrompt(summary)
  assert.match(prompt, /none overlap/)
  assert.match(prompt, /"pass": true/)
})
