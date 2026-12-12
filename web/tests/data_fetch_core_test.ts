import assert from 'node:assert/strict'

// The retry rules run on exactly the code the browser runs.
const {
  MAP_ATTEMPT_TIMEOUTS_MS,
  WATCHER_ATTEMPT_TIMEOUTS_MS,
  isPinnedCacheUrl,
  isRetryableDataError,
  plainDataError,
  retryBackoffMs,
} = await import('../src/lib/dataFetchCore.ts')

// --- the map gets longer waits, never the same short cutoff again ---
assert.ok(MAP_ATTEMPT_TIMEOUTS_MS.length >= 3, 'map retries by itself')
for (let i = 1; i < MAP_ATTEMPT_TIMEOUTS_MS.length; i++) {
  assert.ok(
    MAP_ATTEMPT_TIMEOUTS_MS[i] > MAP_ATTEMPT_TIMEOUTS_MS[i - 1],
    'each map wait is longer than the last',
  )
}
assert.ok(MAP_ATTEMPT_TIMEOUTS_MS[0] >= 8000, 'first try no shorter than before')
assert.ok(
  WATCHER_ATTEMPT_TIMEOUTS_MS.length >= 2 &&
    WATCHER_ATTEMPT_TIMEOUTS_MS[1] > WATCHER_ATTEMPT_TIMEOUTS_MS[0],
  'watcher also escalates, but stays shorter than the map chain',
)
assert.ok(retryBackoffMs(1) > 0 && retryBackoffMs(2) >= retryBackoffMs(1))

// --- only failures a longer wait can cure are retried ----------------
const timeout = new Error('signal timed out')
timeout.name = 'TimeoutError'
assert.equal(isRetryableDataError(timeout), true, 'timeout retries')
const dropped = new TypeError('Failed to fetch')
assert.equal(isRetryableDataError(dropped), true, 'dropped network retries')
const server = Object.assign(new Error('browser data 503'), { status: 503 })
assert.equal(isRetryableDataError(server), true, 'host 5xx retries')
const missing = Object.assign(new Error('browser data 404'), { status: 404 })
assert.equal(isRetryableDataError(missing), false, 'missing piece fails fast')
const aborted = new Error('aborted')
aborted.name = 'AbortError'
assert.equal(isRetryableDataError(aborted), false, 'caller abort never retries')
assert.equal(isRetryableDataError(new SyntaxError('bad json')), false)
assert.equal(isRetryableDataError(null), false)
assert.equal(isRetryableDataError('signal timed out'), false)

// --- the saved map is pinned; chapter pieces still evict -------------
assert.equal(
  isPinnedCacheUrl('https://jeeguru-data.pages.dev/idx/manifest.json'),
  true,
)
assert.equal(
  isPinnedCacheUrl('https://jeeguru-data.pages.dev/idx/catalog.json'),
  true,
)
assert.equal(
  isPinnedCacheUrl(
    'https://jeeguru-data.pages.dev/idx/g-abc/bank-meta.json.gz',
  ),
  true,
)
assert.equal(
  isPinnedCacheUrl('https://jeeguru-data.pages.dev/idx/gururank/x/model.onnx'),
  true,
)
assert.equal(
  isPinnedCacheUrl('https://jeeguru-data.pages.dev/sheets/physics.json.gz'),
  false,
)

// --- student words: plain, actionable, no internals ------------------
for (const err of [
  timeout,
  new Error('data map step "manifest" failed: signal timed out'),
  dropped,
  missing,
  null,
]) {
  const words = plainDataError(err)
  assert.ok(!/manifest|signal|data map/i.test(words), `no jargon: ${words}`)
  assert.match(words, /Try again/)
}
assert.match(plainDataError(timeout), /internet looks slow/)

console.log('data_fetch_core_test: all assertions passed')
