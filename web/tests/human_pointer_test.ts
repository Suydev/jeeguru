// Human red pointer geometry: imperfect on purpose, stable per seed.
// Run: node --experimental-strip-types web/tests/human_pointer_test.ts
import assert from 'node:assert'
import { gesturePoints, jitterEllipse, underlinePoints } from '../src/lib/humanPointer.ts'

const a = jitterEllipse(100, 80, 60, 30, 42)
const b = jitterEllipse(100, 80, 60, 30, 42)
const c = jitterEllipse(100, 80, 60, 30, 43)
assert.deepEqual(a, b, 'same seed = same hand stroke (scroll glue stable)')
assert.notDeepEqual(a, c, 'different seed = different gesture')
assert.ok(a.length > 80, 'dense stroke points')
// Overshoot: hand passes the start angle (turns > 1), never a perfect ring.
const radii = a.map(([x, y]) => Math.hypot((x - 100) / 60, (y - 80) / 30))
assert.ok(Math.max(...radii) - Math.min(...radii) > 0.05, 'radius wobbles — not a perfect circle')
const u = underlinePoints(10, 210, 50, 7)
assert.ok(u[u.length - 1][0] > 210, 'underline flick tail overshoots the end')
assert.ok(Math.max(...u.map((p) => p[1])) - Math.min(...u.map((p) => p[1])) > 2, 'underline waves')
for (const kind of ['circle', 'underline', 'tap'] as const) {
  const pts = gesturePoints(kind, { left: 20, top: 30, width: 120, height: 40 }, 9)
  assert.ok(pts.length > 40 && pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)), `${kind} points finite`)
}
console.log('human_pointer_test: ok')
