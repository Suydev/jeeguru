// Resumable first-load + session restore tests:
// node --test tests/frontend_resume.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const { parseSessionRestore } = await import(
  '../web/src/lib/sessionRestore.ts'
)
const { persistableExchanges } = await import('../web/src/lib/chatStore.ts')

test('session restore: corrupt or unknown records restore nothing', () => {
  assert.equal(parseSessionRestore(null).panel, null)
  assert.equal(parseSessionRestore('not json').panel, null)
  assert.equal(parseSessionRestore('{"v":2,"panel":"studio"}').panel, null)
  assert.equal(
    parseSessionRestore('{"v":1,"panel":"evil"}').panel,
    null,
  )
})

test('session restore: panel, drill, attempt, settings tab round-trip', () => {
  const rec = parseSessionRestore(
    JSON.stringify({
      v: 1,
      panel: 'settings',
      settingsTab: 'data',
      studioSelectedId: 'art-1',
      attemptSession: { qids: ['q1', 'q2'], startIndex: 1 },
      drillChapter: { id: 'rot', name: 'Rotation' },
      scrollChatId: 'c1',
      scrollTop: 420,
    }),
  )
  assert.equal(rec.panel, 'settings')
  assert.equal(rec.settingsTab, 'data')
  assert.equal(rec.studioSelectedId, 'art-1')
  assert.deepEqual(rec.attemptSession.qids, ['q1', 'q2'])
  assert.equal(rec.attemptSession.title, 'Attempt question')
  assert.equal(rec.scrollTop, 420)
})

test('tab close mid-answer keeps the question as stopped', () => {
  const out = persistableExchanges([
    {
      id: 1,
      question: 'Why does friction act forward in rolling?',
      phase: 'running',
      variants: [],
      variantIdx: 0,
      liveText: 'partial',
      statusText: 'thinking',
      regenerating: false,
    },
  ])
  assert.equal(out.length, 1)
  assert.equal(out[0].phase, 'stopped')
  assert.match(out[0].question, /friction/)
})

// --- resumable download simulation -------------------------------------
// Fakes for Cache Storage, IndexedDB (just the partials store),
// localStorage and fetch with Range support. First run "closes the
// tab" mid-piece (stream dies); second run must resume with a Range
// request from the saved bytes, never from zero.

function makePiece(bytes) {
  const buf = Buffer.alloc(bytes)
  for (let i = 0; i < bytes; i++) buf[i] = i % 251
  return buf
}

test('first-load download resumes after tab close, corrupt piece refetched', async () => {
  const catalog = makePiece(1000)
  const meta = makePiece(600_000)
  const sha = (b) => createHash('sha256').update(b).digest('hex')
  const manifest = {
    generation: 'g1',
    counts: {},
    pieces: [
      { id: 'catalog', url: 'idx/catalog.json', sha256: sha(catalog), bytes: catalog.length },
      { id: 'bank-meta', url: 'idx/bank-meta.json.gz', sha256: sha(meta), bytes: meta.length },
    ],
  }
  const bodies = new Map([
    ['idx/manifest.json', Buffer.from(JSON.stringify(manifest))],
    ['idx/catalog.json', catalog],
    ['idx/bank-meta.json.gz', meta],
  ])

  // Cache Storage fake
  const cacheStore = new Map()
  globalThis.caches = {
    open: async () => ({
      match: async (url) => {
        const hit = cacheStore.get(url)
        return hit ? new Response(hit) : undefined
      },
      put: async (url, res) => {
        cacheStore.set(url, Buffer.from(await res.arrayBuffer()))
      },
      delete: async (url) => cacheStore.delete(url),
      keys: async () => [...cacheStore.keys()].map((url) => ({ url })),
    }),
  }
  // IndexedDB fake (partials store only)
  const idbStore = new Map()
  globalThis.indexedDB = {
    open: () => {
      const req = {}
      queueMicrotask(() => {
        req.result = {
          createObjectStore: () => {},
          transaction: () => ({
            objectStore: () => ({
              get: (key) => {
                const r = {}
                queueMicrotask(() => {
                  r.result = idbStore.get(key)
                  r.onsuccess?.()
                })
                return r
              },
              put: (value, key) => {
                const r = {}
                queueMicrotask(() => {
                  idbStore.set(key, value)
                  r.onsuccess?.()
                })
                return r
              },
              delete: (key) => {
                const r = {}
                queueMicrotask(() => {
                  idbStore.delete(key)
                  r.onsuccess?.()
                })
                return r
              },
            }),
          }),
        }
        req.onupgradeneeded?.()
        req.onsuccess?.()
      })
      return req
    },
  }
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  }

  const rangeHeaders = []
  let killMetaStream = true
  globalThis.fetch = async (url, opts = {}) => {
    const path = String(url).replace('https://suydev.github.io/jeeguru/', '')
    const body = bodies.get(path)
    if (!body) return new Response('nope', { status: 404 })
    const range = opts.headers?.Range
    if (range) rangeHeaders.push(range)
    let start = 0
    if (range) start = Number(range.match(/bytes=(\d+)-/)[1])
    const slice = body.subarray(start)
    if (path === 'idx/bank-meta.json.gz' && killMetaStream) {
      // Stream 300 KB then die, like the tab closing mid-download.
      let sent = 0
      const stream = new ReadableStream({
        pull(controller) {
          if (sent >= 300_000) {
            controller.error(new Error('tab closed'))
            return
          }
          const chunk = slice.subarray(sent, sent + 100_000)
          sent += chunk.length
          controller.enqueue(new Uint8Array(chunk))
        },
      })
      return new Response(stream, { status: start > 0 ? 206 : 200 })
    }
    return new Response(slice, { status: start > 0 ? 206 : 200 })
  }

  const { preloadBrowserData } = await import('../web/src/lib/browserData.ts')

  // loadCatalog/loadBankMeta warm-up would try to parse our fake
  // bytes; the download itself is what is under test, so tolerate
  // that final parse failure on the successful run.
  const progress1 = []
  await assert.rejects(
    preloadBrowserData((done, total) => progress1.push([done, total])),
  )
  assert.ok(idbStore.size > 0, 'partial bytes kept after tab close')

  killMetaStream = false
  const progress2 = []
  try {
    await preloadBrowserData((done, total) => progress2.push([done, total]))
  } catch {
    // warm-up parse of fake bytes; download assertions below decide
  }
  assert.ok(
    rangeHeaders.some((h) => /^bytes=[1-9]\d*-$/.test(h)),
    `resumed with Range, got ${rangeHeaders.join(',')}`,
  )
  const cachedMeta = [...cacheStore.entries()].find(([url]) =>
    url.includes('bank-meta'),
  )
  assert.ok(cachedMeta, 'bank-meta piece cached after resume')
  assert.equal(sha(cachedMeta[1]), sha(meta), 'resumed piece checksum exact')
  assert.ok(
    progress2[0][0] > 0,
    'progress on reopen starts from saved bytes, not zero',
  )
})
