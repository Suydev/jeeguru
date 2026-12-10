import assert from 'node:assert/strict'

// In-memory browser shims, installed BEFORE the modules under test are
// imported (errorLog arms listeners and flushes at import time). The
// fetch stub never settles: the upload flush stays in flight for the
// whole run, so queue assertions see exactly what record* enqueued.
const store = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  },
})

type Handler = (event: never) => void
const windowHandlers = new Map<string, Handler[]>()
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    innerWidth: 390,
    addEventListener: (type: string, fn: Handler) => {
      const list = windowHandlers.get(type) ?? []
      list.push(fn)
      windowHandlers.set(type, list)
    },
    removeEventListener: () => {},
    dispatchEvent: () => true,
  },
})
Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  value: () => new Promise(() => {}),
})

const {
  loadModelErrors,
  recordAppError,
  recordModelError,
  clearModelErrors,
} = await import('../src/lib/errorLog.ts')
const { installAppErrorCapture, isChunkLoadMessage, describeReason } =
  await import('../src/lib/appErrorCapture.ts')
const { AppErrorBoundary } = await import('../src/lib/appErrorBoundary.ts')

const STORE_KEY = 'jeeguru:model-errors:v1'
const QUEUE_KEY = 'jeeguru:model-error-uploads:v1'
const queue = () =>
  JSON.parse(store.get(QUEUE_KEY) ?? '[]') as Array<Record<string, unknown>>

// --- recordModelError: the original path, now with a kind stamp ------
clearModelErrors()
recordModelError('Ask', 'jeerag free model', 'provider exploded quietly')
{
  const entries = loadModelErrors()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].where, 'Ask')
  assert.equal(entries[0].kind, 'provider')
  const q = queue()
  assert.equal(q.length, 1)
  assert.equal(q[0].surface, 'ask')
}

// --- recordAppError: stores, labels, and syncs lean ------------------
clearModelErrors()
recordAppError('Chats', 'api', 'Chat sync failed (500)')
{
  const entries = loadModelErrors()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].where, 'Chats')
  assert.equal(entries[0].kind, 'api')
  assert.equal(entries[0].count, 1)
  const q = queue()
  assert.equal(q.length, 1)
  assert.equal(q[0].surface, 'other')
  assert.equal((q[0].context as Record<string, unknown>).kind, 'api')
  assert.equal((q[0].context as Record<string, unknown>).where, 'Chats')
  const today = new Date().toISOString().slice(0, 10)
  assert.ok(String(q[0].dedupeKey).startsWith(`app-${today}-`))
}

// --- repeats fold into one row and never re-queue --------------------
recordAppError('Chats', 'api', 'Chat sync failed (500)')
recordAppError('Chats', 'api', 'Chat sync failed (500)')
{
  const entries = loadModelErrors()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].count, 3)
  assert.equal(queue().length, 1)
}

// --- the store cap is 200, newest first -------------------------------
clearModelErrors()
for (let i = 0; i < 205; i++) recordAppError('App', 'window', `boom ${i}`)
{
  const entries = loadModelErrors()
  assert.equal(entries.length, 200)
  assert.equal(entries[0].message, 'boom 204')
  assert.equal(entries[199].message, 'boom 5')
}

// --- entries stored by the old build (no kind/count) still load ------
store.set(
  STORE_KEY,
  JSON.stringify([
    { at: 1796630400000, where: 'Ask', model: 'jeerag free model', message: 'old shape' },
  ]),
)
{
  const entries = loadModelErrors()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].message, 'old shape')
}

// --- global capture: window errors, rejections, chunk signals --------
clearModelErrors()
installAppErrorCapture()
const fire = (type: string, event: unknown) => {
  for (const fn of windowHandlers.get(type) ?? []) {
    ;(fn as (e: unknown) => void)(event)
  }
}
fire('error', { message: 'gate window boom' })
fire('unhandledrejection', { reason: new Error('gate rejection') })
fire('error', { message: 'Failed to fetch dynamically imported module: /assets/x.js' })
fire('vite:preloadError', {})
fire('error', { message: '' }) // resource-load failure: owned by its surface, skipped
{
  const entries = loadModelErrors()
  const byKind = new Map(entries.map((e) => [`${e.where}/${e.kind}`, e]))
  assert.ok(byKind.has('App/window'), 'window error recorded')
  assert.ok(byKind.has('App/rejection'), 'rejection recorded')
  assert.equal(byKind.get('App/rejection')?.message, 'gate rejection')
  assert.equal(
    entries.filter((e) => e.kind === 'chunk').length,
    2,
    'chunk import failure + preloadError both recorded as chunk',
  )
  assert.ok(
    entries.every((e) => e.where === 'App update' || e.kind !== 'chunk'),
    'chunk failures carry the App update surface',
  )
  assert.equal(entries.length, 4, 'the empty resource error added nothing')
}
assert.equal(isChunkLoadMessage('Loading chunk 12 failed'), true)
assert.equal(isChunkLoadMessage('Cannot read properties of null'), false)
assert.equal(describeReason('plain string reason'), 'plain string reason')
assert.equal(describeReason({ code: 42 }), 'Unhandled promise rejection')

// --- the shell boundary: state derivation + the record ---------------
clearModelErrors()
assert.deepEqual(AppErrorBoundary.getDerivedStateFromError(), { failed: true })
{
  const boundary = new AppErrorBoundary({ children: null })
  boundary.componentDidCatch(new Error('gate render boom'))
  const entries = loadModelErrors()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].kind, 'render')
  assert.equal(entries[0].message, 'gate render boom')
  boundary.state = { failed: true }
  const { renderToStaticMarkup } = await import('react-dom/server')
  const html = renderToStaticMarkup(boundary.render() as never)
  assert.ok(html.includes('Reload JEE Guru'), 'fallback offers the reload')
  assert.ok(html.includes('Something went wrong'), 'fallback is honest, not blank')
}

console.log('error_log_test: all checks passed')
