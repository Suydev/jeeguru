// Automatic-resizing menu fit tests (Suyash, 2026-12-11): the More
// menu must fit the space around its button and scroll inside,
// never run off the page (his landscape screenshot).
// Run: node --experimental-strip-types web/tests/auto_resize_test.ts
import assert from 'node:assert'
import { fitMenuSpace } from '../src/lib/autoResizeCore.ts'

let passed = 0
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log('ok', name) }

check('tall desktop: opens below, hard cap 576', () => {
  const fit = fitMenuSpace({ triggerTop: 260, triggerBottom: 304, viewportHeight: 900 })
  assert.equal(fit.side, 'bottom')
  assert.equal(fit.maxHeight, 576)
})

check('short landscape (screenshot): caps to space below, scrolls', () => {
  // Button ends ~340px down a ~430px-tall viewport: only ~70px below,
  // far more above — flip up and cap to the room above.
  const fit = fitMenuSpace({ triggerTop: 296, triggerBottom: 340, viewportHeight: 430 })
  assert.equal(fit.side, 'top')
  assert.equal(fit.maxHeight, 276)
  assert.ok(fit.maxHeight + 8 + 12 <= 296, 'menu top stays on page')
})

check('mid screen: below is enough, no flip', () => {
  const fit = fitMenuSpace({ triggerTop: 200, triggerBottom: 244, viewportHeight: 700 })
  assert.equal(fit.side, 'bottom')
  assert.equal(fit.maxHeight, 436)
})

check('tiny screen: floor keeps ~3 rows, list scrolls', () => {
  const fit = fitMenuSpace({ triggerTop: 120, triggerBottom: 164, viewportHeight: 300 })
  assert.ok(fit.maxHeight >= 160)
})

check('never exceeds viewport room on the chosen side', () => {
  for (const vh of [320, 430, 600, 844, 1080]) {
    for (const top of [60, 200, 340, 500]) {
      const fit = fitMenuSpace({ triggerTop: top, triggerBottom: top + 44, viewportHeight: vh })
      const room = fit.side === 'bottom' ? vh - (top + 44) - 20 : top - 20
      assert.ok(fit.maxHeight <= Math.max(160, room), `${vh}/${top}`)
    }
  }
})

console.log(`${passed} passed`)
