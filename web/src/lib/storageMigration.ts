/**
 * On-device storage rename migration (jeerag -> JEE Guru, 2026-12-10).
 *
 * Every storage name moved from `jeerag…` to `jeeguru…`:
 * localStorage/sessionStorage keys (`jeerag:chats:…`, `jeerag.voice`,
 * `jeerag-deck…`), the IndexedDB databases (`jeerag-briefs`,
 * `jeerag-audio`, `jeerag-wallpaper`) and the web-search Cache Storage
 * bucket (`jeerag-web-search-v1`).
 *
 * This module is imported FIRST in main.tsx. The Web Storage copy runs
 * synchronously at import, before any other module can read a key.
 * The IndexedDB / Cache Storage copy is async; main.tsx awaits it
 * (with a timeout) before first paint so the wallpaper photo and
 * chat briefs are already home.
 *
 * Safety rules:
 * - Copy, never move: old names are left untouched, so a rollback to
 *   the previous build still finds its data, and the old copy stays
 *   as the fallback for one release.
 * - Never overwrite: a value already stored under a new name wins.
 * - Idempotent: running on every load is a no-op once copied.
 */

const OLD_KEY = /^jeerag(?=[:.\-]|$)/

type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'>

export function migrateWebStorage(storage: StorageLike): number {
  let copied = 0
  const keys: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key) keys.push(key)
  }
  for (const key of keys) {
    if (!OLD_KEY.test(key)) continue
    const next = `jeeguru${key.slice('jeerag'.length)}`
    if (storage.getItem(next) !== null) continue
    const value = storage.getItem(key)
    if (value === null) continue
    try {
      storage.setItem(next, value)
      copied++
    } catch {
      // Quota full: the old copy remains the fallback; never throw
      // during boot over a rename.
    }
  }
  return copied
}

function migrateAllWebStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') migrateWebStorage(localStorage)
  } catch { /* storage unavailable (private mode): nothing to migrate */ }
  try {
    if (typeof sessionStorage !== 'undefined') {
      migrateWebStorage(sessionStorage)
    }
  } catch { /* as above */ }
}

// Synchronous, at import: before any other app module reads a key.
migrateAllWebStorage()

const IDB_PAIRS: Array<{ from: string; to: string; store: string }> = [
  { from: 'jeerag-briefs', to: 'jeeguru-briefs', store: 'briefs' },
  { from: 'jeerag-audio', to: 'jeeguru-audio', store: 'clips' },
  { from: 'jeerag-wallpaper', to: 'jeeguru-wallpaper', store: 'photos' },
]

function openDb(name: string, store: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(store)) {
        // Match each module's own keyPath (chatBrief/tts); wallpaper
        // uses out-of-line keys.
        if (store === 'briefs') db.createObjectStore(store, { keyPath: 'chatId' })
        else if (store === 'clips') db.createObjectStore(store, { keyPath: 'key' })
        else db.createObjectStore(store)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function readAll(
  db: IDBDatabase,
  store: string,
): Promise<Array<{ key: IDBValidKey; value: unknown }>> {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(store)) return resolve([])
    const os = db.transaction(store, 'readonly').objectStore(store)
    const valuesReq = os.getAll()
    const keysReq = os.getAllKeys()
    let values: unknown[] | null = null
    let keys: IDBValidKey[] | null = null
    const done = () => {
      if (values && keys) {
        resolve(keys.map((key, i) => ({ key, value: values![i] })))
      }
    }
    valuesReq.onsuccess = () => { values = valuesReq.result; done() }
    keysReq.onsuccess = () => { keys = keysReq.result; done() }
    valuesReq.onerror = () => reject(valuesReq.error)
    keysReq.onerror = () => reject(keysReq.error)
  })
}

function writeAll(
  db: IDBDatabase,
  store: string,
  rows: Array<{ key: IDBValidKey; value: unknown }>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    const os = tx.objectStore(store)
    for (const row of rows) {
      // keyPath stores ignore the explicit key; out-of-line stores
      // (wallpaper photos) need it.
      try { os.put(row.value, row.key) } catch { os.put(row.value) }
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function migrateIndexedDb(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  let existing: Set<string> | null = null
  try {
    if (typeof indexedDB.databases === 'function') {
      existing = new Set(
        (await indexedDB.databases())
          .map((d) => d.name)
          .filter((n): n is string => Boolean(n)),
      )
    }
  } catch { existing = null }
  for (const { from, to, store } of IDB_PAIRS) {
    // Don't create empty legacy databases on fresh installs.
    if (existing && !existing.has(from)) continue
    try {
      const oldDb = await openDb(from, store)
      const rows = await readAll(oldDb, store)
      oldDb.close()
      if (rows.length === 0) continue
      const newDb = await openDb(to, store)
      const already = await readAll(newDb, store)
      if (already.length === 0) await writeAll(newDb, store, rows)
      newDb.close()
    } catch {
      // A failed copy leaves the old database untouched as fallback.
    }
  }
}

async function migrateCacheStorage(): Promise<void> {
  if (typeof caches === 'undefined') return
  try {
    if (!(await caches.has('jeerag-web-search-v1'))) return
    const oldCache = await caches.open('jeerag-web-search-v1')
    const requests = await oldCache.keys()
    if (requests.length === 0) return
    const newCache = await caches.open('jeeguru-web-search-v1')
    if ((await newCache.keys()).length > 0) return
    for (const request of requests) {
      const response = await oldCache.match(request)
      if (response) await newCache.put(request, response)
    }
  } catch { /* cache is regenerable; old bucket stays as fallback */ }
}

/** Async half (IndexedDB + Cache Storage). Safe to await with a
 *  timeout at boot; failures never block the app. */
export function migrateLegacyDatabases(): Promise<void> {
  return Promise.allSettled([migrateIndexedDb(), migrateCacheStorage()])
    .then(() => undefined)
}
