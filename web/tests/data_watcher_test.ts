import assert from 'node:assert/strict'

// The watcher decision runs on exactly the code the browser runs.
const { dataGenerationChanged } = await import('../src/lib/dataWatcherCore.ts')

// --- only a different, non-empty generation syncs -------------------
assert.equal(dataGenerationChanged('g-aaa', 'g-aaa'), false, 'same generation: no sync')
assert.equal(dataGenerationChanged('g-aaa', 'g-bbb'), true, 'new generation: sync')
assert.equal(dataGenerationChanged(null, 'g-bbb'), false, 'nothing loaded yet: preload adopts')
assert.equal(dataGenerationChanged('g-aaa', null), false, 'missing fresh generation: never sync')
assert.equal(dataGenerationChanged('g-aaa', undefined), false)
assert.equal(dataGenerationChanged('g-aaa', ''), false, 'empty generation: never sync')
assert.equal(dataGenerationChanged('', 'g-bbb'), false)

console.log('data_watcher_test: all assertions passed')
