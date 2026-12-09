import assert from 'node:assert/strict'

// Node has no DOM storage: a minimal in-memory localStorage lets the
// choice-store rules be exercised by exactly the code the browser runs
// (same pattern as notebook_test.ts). IndexedDB is absent in Node, so
// the custom-photo paths resolve to their no-DB fallbacks here; the
// browser drive covers the real IndexedDB round-trip.
const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
}

const {
  BUNDLED_WALLPAPERS,
  CUSTOM_WALLPAPER_ID,
  DEFAULT_WALLPAPER_ID,
  WALLPAPER_CHOICE_KEY,
  bundledWallpaper,
  downscaleTarget,
  setWallpaperChoice,
  wallpaperState,
} = await import('../src/lib/wallpaper.ts')

let passed = 0
function check(name: string, fn: () => void) {
  fn()
  passed++
  console.log('PASS ', name)
}

check('registry: four bundled wallpapers, unique ids, sakura is default', () => {
  assert.equal(BUNDLED_WALLPAPERS.length, 4)
  assert.equal(new Set(BUNDLED_WALLPAPERS.map((w) => w.id)).size, 4)
  assert.equal(DEFAULT_WALLPAPER_ID, 'sakura')
  for (const w of BUNDLED_WALLPAPERS) {
    assert.ok(w.desktop.endsWith('.webp'), w.id)
    assert.ok(w.portrait.endsWith('.webp'), w.id)
    assert.ok(w.thumb.endsWith('.webp'), w.id)
    assert.ok(w.name.length > 0, w.id)
  }
})

check('bundledWallpaper falls back to the default for unknown ids', () => {
  assert.equal(bundledWallpaper('night').id, 'night')
  assert.equal(bundledWallpaper('nope').id, 'sakura')
})

check('choice defaults to sakura with empty storage', () => {
  assert.equal(wallpaperState().choice, 'sakura')
})

check('choice round-trips through storage', () => {
  setWallpaperChoice('fuji')
  assert.equal(wallpaperState().choice, 'fuji')
  const stored = JSON.parse(mem.get(WALLPAPER_CHOICE_KEY)!)
  assert.equal(stored.choice, 'fuji')
})

check('unknown choices are refused', () => {
  setWallpaperChoice('bogus')
  assert.equal(wallpaperState().choice, 'fuji')
})

check('custom cannot be chosen before a photo exists', () => {
  setWallpaperChoice(CUSTOM_WALLPAPER_ID)
  assert.equal(wallpaperState().choice, 'fuji')
  assert.equal(wallpaperState().hasCustom, false)
})

check('downscale: a 4000x3000 photo fits 1920 on the long side', () => {
  assert.deepEqual(downscaleTarget(4000, 3000), { width: 1920, height: 1440 })
})

check('downscale: portrait 1000x4000 fits by height', () => {
  assert.deepEqual(downscaleTarget(1000, 4000), { width: 480, height: 1920 })
})

check('downscale: small images are never upscaled', () => {
  assert.deepEqual(downscaleTarget(800, 600), { width: 800, height: 600 })
  assert.deepEqual(downscaleTarget(1920, 1080), { width: 1920, height: 1080 })
})

console.log(`ALL PASS (${passed})`)
