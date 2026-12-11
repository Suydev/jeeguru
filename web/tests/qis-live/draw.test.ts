import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  arrowHeadPoints,
  boxesOverlap,
  checkGeometry,
  labelBox,
  primitiveToSvgPath,
  renderSvg,
  validateDraw,
  type Primitive,
} from '../../src/components/qis/live/draw.ts'
import { PV_DIAGRAM } from '../../src/components/qis/live/pvDiagram.ts'

const codes = (r: ReturnType<typeof validateDraw>): string[] => r.errors.map((e) => e.code)

test('P-V acceptance diagram validates clean', () => {
  const r = validateDraw(PV_DIAGRAM)
  assert.equal(r.ok, true, JSON.stringify(r.errors))
  assert.equal(r.primitives?.length, PV_DIAGRAM.length)
})

test('every primitive kind renders an SVG path (labels render as text)', () => {
  const prims: Primitive[] = [
    { k: 'line', from: [0.1, 0.1], to: [0.4, 0.1] },
    { k: 'arrow', from: [0.1, 0.3], to: [0.4, 0.3] },
    { k: 'circle', at: [0.7, 0.7], r: 0.1 },
    { k: 'rect', at: [0.3, 0.7], w: 0.2, h: 0.15, rotate: 20 },
    { k: 'axes', xLabel: 'x', yLabel: 'y' },
    { k: 'curve', points: [[0.1, 0.9], [0.3, 0.6], [0.5, 0.85]], arrow: true },
    { k: 'label', at: [0.5, 0.5], text: 'mid' },
  ]
  for (const p of prims) {
    const d = primitiveToSvgPath(p)
    if (p.k === 'label') assert.equal(d, '')
    else assert.match(d, /^M /, `${p.k} path should start with M: ${d}`)
  }
  const svg = renderSvg(prims, { title: 'all kinds' })
  assert.match(svg, /<svg[^>]*viewBox="0 0 400 300"/)
  assert.match(svg, />mid<\/text>/)
  assert.match(svg, /<title>all kinds<\/title>/)
})

test('y is up: a higher point renders higher on screen (smaller SVG y)', () => {
  const d = primitiveToSvgPath({ k: 'line', from: [0.5, 0.1], to: [0.5, 0.9] })
  assert.equal(d, 'M 200 270 L 200 30')
})

test('curve smoothing emits cubic segments through the points', () => {
  const d = primitiveToSvgPath({
    k: 'curve',
    points: [[0.1, 0.1], [0.5, 0.9], [0.9, 0.1]],
  })
  assert.match(d, / C /)
  const straight = primitiveToSvgPath({
    k: 'curve',
    points: [[0.1, 0.1], [0.5, 0.9], [0.9, 0.1]],
    smooth: false,
  })
  assert.equal(straight, 'M 40 270 L 200 30 L 360 270')
})

test('label text is XML-escaped, never injected raw', () => {
  const svg = renderSvg([{ k: 'label', at: [0.5, 0.5], text: '<script>x</script>' }])
  assert.ok(!svg.includes('<script>'))
  assert.match(svg, /&lt;script&gt;/)
})

test('structural validation rejects junk from the model', () => {
  assert.deepEqual(codes(validateDraw('nope')), ['not-a-list'])
  assert.deepEqual(codes(validateDraw([])), ['empty'])
  assert.deepEqual(codes(validateDraw([{ k: 'freehand', points: [] }])), ['unknown-kind'])
  assert.deepEqual(codes(validateDraw([{ k: 'line', from: [0, 0] }])), ['bad-coordinate'])
  assert.deepEqual(codes(validateDraw([{ k: 'line', from: [0, 0], to: [NaN, 1] }])), [
    'bad-coordinate',
  ])
  assert.deepEqual(codes(validateDraw([{ k: 'circle', at: [0.5, 0.5], r: -1 }])), ['bad-field'])
  const many = Array.from({ length: 25 }, () => ({ k: 'label', at: [0.5, 0.5], text: 'x' }))
  assert.deepEqual(codes(validateDraw(many)), ['too-many'])
})

test('bounds: pieces spilling off the board are rejected', () => {
  assert.ok(codes(validateDraw([{ k: 'line', from: [0.1, 0.1], to: [1.2, 0.5] }])).includes('out-of-bounds'))
  assert.ok(codes(validateDraw([{ k: 'circle', at: [0.95, 0.5], r: 0.1 }])).includes('out-of-bounds'))
  assert.ok(codes(validateDraw([{ k: 'rect', at: [0.05, 0.5], w: 0.2, h: 0.2 }])).includes('out-of-bounds'))
  // Label anchored east at the right edge spills even though its point is inside.
  assert.ok(
    codes(validateDraw([{ k: 'label', at: [0.97, 0.5], text: 'edge', anchor: 'e' }])).includes(
      'out-of-bounds',
    ),
  )
  // Arrowhead wings spill when the tip hugs a corner.
  assert.ok(
    codes(validateDraw([{ k: 'arrow', from: [0.5, 0.99], to: [0.99, 0.99] }])).includes(
      'out-of-bounds',
    ),
  )
})

test('degenerate pieces are rejected', () => {
  assert.ok(codes(validateDraw([{ k: 'line', from: [0.5, 0.5], to: [0.5, 0.5] }])).includes('degenerate'))
  assert.ok(codes(validateDraw([{ k: 'circle', at: [0.5, 0.5], r: 0.001 }])).includes('degenerate'))
  assert.ok(codes(validateDraw([{ k: 'rect', at: [0.5, 0.5], w: 0.2, h: 0.001 }])).includes('degenerate'))
  assert.ok(
    codes(validateDraw([{ k: 'curve', points: [[0.5, 0.5], [0.5, 0.5], [0.8, 0.8]] }])).includes(
      'degenerate',
    ),
  )
  assert.ok(
    codes(validateDraw([{ k: 'axes', origin: [0.5, 0.5], xEnd: 0.55, yEnd: 0.9 }])).includes(
      'degenerate',
    ),
  )
})

test('label overlap is caught, including against tick labels, and names both', () => {
  const r = validateDraw([
    { k: 'label', at: [0.5, 0.5], text: 'Alpha' },
    { k: 'label', at: [0.52, 0.51], text: 'Beta' },
  ])
  assert.equal(r.ok, false)
  const overlap = r.errors.find((e) => e.code === 'label-overlap')
  assert.ok(overlap)
  assert.match(overlap.message, /Alpha/)
  assert.match(overlap.message, /Beta/)

  const againstTick = validateDraw([
    { k: 'axes', origin: [0.14, 0.14], xTicks: [{ at: 0.3, label: 'V0' }] },
    { k: 'label', at: [0.37, 0.1], text: 'V0' },
  ])
  assert.ok(codes(againstTick).includes('label-overlap'))

  // Well-separated labels pass; touching boxes do not count as overlap.
  assert.equal(
    validateDraw([
      { k: 'label', at: [0.2, 0.5], text: 'A' },
      { k: 'label', at: [0.8, 0.5], text: 'B' },
    ]).ok,
    true,
  )
  assert.equal(boxesOverlap({ x0: 0, y0: 0, x1: 0.5, y1: 0.5 }, { x0: 0.5, y0: 0, x1: 1, y1: 0.5 }), false)
})

test('custom label measurer is honoured (canvas metrics in the browser)', () => {
  const wide = () => ({ w: 0.6, h: 0.05 })
  const r = validateDraw(
    [
      { k: 'label', at: [0.3, 0.5], text: 'A' },
      { k: 'label', at: [0.7, 0.5], text: 'B' },
    ],
    { measureLabel: wide },
  )
  assert.ok(codes(r).includes('label-overlap'))
  assert.ok(labelBox([0.5, 0.5], 'A', 'e').x0 > 0.5)
  assert.ok(labelBox([0.5, 0.5], 'A', 'w').x1 < 0.5)
})

test('arrow target: hit passes, miss and missing target fail, backwards fails', () => {
  const hit = validateDraw([
    { k: 'label', id: 'B', at: [0.8, 0.8], text: 'B', anchor: 'ne' },
    { k: 'arrow', from: [0.2, 0.2], to: [0.79, 0.79], target: 'B' },
  ])
  assert.equal(hit.ok, true, JSON.stringify(hit.errors))

  const miss = validateDraw([
    { k: 'label', id: 'B', at: [0.8, 0.8], text: 'B', anchor: 'ne' },
    { k: 'arrow', from: [0.2, 0.2], to: [0.4, 0.4], target: 'B' },
  ])
  assert.ok(codes(miss).includes('arrow-target-miss'))

  const missing = validateDraw([
    { k: 'arrow', from: [0.2, 0.2], to: [0.8, 0.8], target: 'nowhere' },
  ])
  assert.ok(codes(missing).includes('arrow-target-missing'))

  const pointTarget = validateDraw([
    { k: 'arrow', from: [0.2, 0.5], to: [0.8, 0.5], target: [0.81, 0.5] },
  ])
  assert.equal(pointTarget.ok, true, JSON.stringify(pointTarget.errors))
})

test('arrowhead wings sit behind the tip', () => {
  const [w1, w2] = arrowHeadPoints([0.2, 0.5], [0.8, 0.5])
  assert.ok(w1[0] < 0.8 && w2[0] < 0.8)
  assert.ok(w1[1] < 0.5 && w2[1] > 0.5)
})

test('axes: tick order and tick label length are enforced', () => {
  const backwards = validateDraw([
    {
      k: 'axes',
      yTicks: [
        { at: 0.8, label: '2P0' },
        { at: 0.4, label: 'P0' },
      ],
    },
  ])
  assert.ok(codes(backwards).includes('ticks-not-increasing'))

  const longTick = validateDraw([{ k: 'axes', xTicks: [{ at: 0.5, label: 'volume0' }] }])
  assert.ok(codes(longTick).includes('tick-label-too-long'))
})

test('duplicate ids and over-long labels are rejected', () => {
  const dup = validateDraw([
    { k: 'label', id: 'A', at: [0.2, 0.5], text: 'A' },
    { k: 'label', id: 'A', at: [0.8, 0.5], text: 'A2' },
  ])
  assert.ok(codes(dup).includes('duplicate-id'))
  const long = validateDraw([
    { k: 'label', at: [0.5, 0.5], text: 'this label is a whole sentence' },
  ])
  assert.ok(codes(long).includes('label-too-long'))
})

test('curve self-intersection warns but does not block', () => {
  const r = validateDraw([
    { k: 'curve', points: [[0.1, 0.1], [0.9, 0.9], [0.9, 0.1], [0.1, 0.9]], smooth: false },
  ])
  assert.equal(r.ok, true, JSON.stringify(r.errors))
  assert.equal(r.warnings[0]?.code, 'curve-self-intersects')
})

test('checkGeometry works standalone on already-typed primitives', () => {
  const { errors } = checkGeometry([{ k: 'arrow', from: [0.5, 0.5], to: [0.5, 0.5] }])
  assert.ok(errors.some((e) => e.code === 'degenerate'))
})
