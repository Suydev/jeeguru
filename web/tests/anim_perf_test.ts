import assert from 'node:assert/strict'

const {
  classifyRenderer,
  summariseWindow,
  windowVerdict,
  tierForVerdict,
  resolveTier,
  suggestionEpisode,
  suggestionText,
  glassPlayAllowed,
  tierCalmsMotion,
} = await import('../src/lib/animPerf.ts')

// --- the graphics probe: software drawing is the struggling path ---
assert.equal(classifyRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))'), 'software')
assert.equal(classifyRenderer('llvmpipe (LLVM 15.0.7, 256 bits)'), 'software')
assert.equal(classifyRenderer('Microsoft Basic Render Driver'), 'software')
assert.equal(classifyRenderer('ANGLE (Apple, ANGLE Metal Renderer: Apple M1)'), 'hardware')
assert.equal(classifyRenderer('Adreno (TM) 740'), 'hardware')
assert.equal(classifyRenderer(null), 'none')
assert.equal(classifyRenderer(''), 'none')

// --- window summaries: steady 60fps, steady 30fps, a stuttery window ---
const steady = (fps: number, seconds = 2) => {
  const stamps: number[] = []
  const step = 1000 / fps
  for (let t = 0; t < seconds * 1000; t += step) stamps.push(t)
  return stamps
}
const w60 = summariseWindow(steady(60))
assert.ok(w60)
assert.equal(w60.fps, 60)
assert.equal(w60.longRatio, 0)

const w30 = summariseWindow(steady(30))
assert.ok(w30)
assert.equal(w30.fps, 30)

// every fifth frame takes 4x as long: longRatio ~0.2, median still 60fps-ish
const stutter: number[] = []
{
  let t = 0
  for (let i = 0; i < 120; i++) {
    stutter.push(t)
    t += i % 5 === 4 ? 66 : 16.7
  }
}
const wStutter = summariseWindow(stutter)
assert.ok(wStutter)
assert.ok(wStutter.longRatio > 0.15, `longRatio ${wStutter.longRatio}`)

// a sparse window still reads: 12 stamps 100 ms apart is ~10 fps,
// and that sparseness IS the struggling signal (a 30-frame floor
// would have thrown exactly these windows away)
const wSparse = summariseWindow(steady(10, 1.2))
assert.ok(wSparse)
assert.equal(wSparse.fps, 10)
assert.equal(windowVerdict('hardware', wSparse), 'struggling')
assert.equal(windowVerdict('none', wSparse), 'struggling')

// too few frames is not evidence
assert.equal(summariseWindow(steady(60, 0.1)), null)
assert.equal(summariseWindow([]), null)

// --- verdicts ---
assert.equal(windowVerdict('software', w60), 'struggling') // software beats a lucky window
assert.equal(windowVerdict('hardware', w60), 'strong')
assert.equal(windowVerdict('hardware', w30), 'struggling')
assert.equal(windowVerdict('hardware', wStutter), 'fine')
assert.equal(windowVerdict('none', w60), 'strong') // no glass engine to feed: fps rules

// --- Auto's level for a verdict ---
assert.equal(tierForVerdict('strong'), 'full')
assert.equal(tierForVerdict('fine'), 'balanced')
assert.equal(tierForVerdict('struggling'), 'smoother')
assert.equal(tierForVerdict(null), 'full') // no evidence: never downgrade

// --- resolving the level in use ---
// a Settings pick wins outright
assert.equal(resolveTier('balanced', 'struggling', false, false), 'balanced')
assert.equal(resolveTier('off', 'strong', false, false), 'off')
// Auto follows the measurement
assert.equal(resolveTier('auto', 'struggling', false, false), 'smoother')
assert.equal(resolveTier('auto', 'strong', false, false), 'full')
assert.equal(resolveTier('auto', null, false, false), 'full')
// the calm caps sit on top of either, and never switch fully off
assert.equal(resolveTier('full', null, true, false), 'smoother')
assert.equal(resolveTier('auto', 'strong', false, true), 'smoother')
assert.equal(resolveTier('balanced', null, true, false), 'smoother')
assert.equal(resolveTier('smoother', null, true, false), 'smoother')
assert.equal(resolveTier('off', null, true, false), 'off') // the student's own Off stands

// --- suggestion episodes: once per device state, Auto only ---
assert.equal(suggestionEpisode('auto', 'full', 'smoother', null), 'smoother')
assert.equal(suggestionEpisode('auto', 'full', 'smoother', 'smoother'), null) // already offered
assert.equal(suggestionEpisode('auto', 'smoother', 'full', null), 'full') // the way back up
assert.equal(suggestionEpisode('auto', 'full', 'full', null), null) // nothing to offer
assert.equal(suggestionEpisode('balanced', 'balanced', 'smoother', null), null) // a pick rules
assert.equal(suggestionEpisode('off', 'off', 'full', null), null)

// --- the suggestion names the level it would really switch to ---
assert.equal(
  suggestionText('smoother', 'full'),
  'Animations look choppy on this device — switch to Smoother mode?',
)
assert.equal(
  suggestionText('balanced', 'full'),
  'Animations look choppy on this device — switch to Balanced mode?',
)
assert.equal(
  suggestionText('full', 'smoother'),
  'This device can show the prettier animations — switch to Best look?',
)
assert.equal(
  suggestionText('balanced', 'smoother'),
  'This device can show the prettier animations — switch to Balanced?',
)

// --- the glass kit's play effects (page lean, page sweep) run at
// Best look only; below it the components stay, the play goes ---
assert.equal(glassPlayAllowed('full'), true)
assert.equal(glassPlayAllowed('balanced'), false)
assert.equal(glassPlayAllowed('smoother'), false)
assert.equal(glassPlayAllowed('off'), false)

// --- Smoother/Off calm JavaScript-driven motion too (the calm
// bridge answers the reduced-motion question yes); the top levels
// leave the device's own answer alone ---
assert.equal(tierCalmsMotion('full'), false)
assert.equal(tierCalmsMotion('balanced'), false)
assert.equal(tierCalmsMotion('smoother'), true)
assert.equal(tierCalmsMotion('off'), true)

console.log('anim_perf_test: all assertions passed')
