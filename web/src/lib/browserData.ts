/**
 * Browser-first data layer (Slice 2): Concept Sheets and drills read
 * content fetched as needed from the data host (lib/dataHost.ts —
 * GitHub Pages today, Cloudflare Pages once flipped, GitHub stays
 * fallback), never bulk-filled. Only the map lives on
 * the device: the catalogue (sheets index + drill meta) and the slim
 * bank-meta rows drills filter/count over. Question bodies and sheet
 * payloads are fetched one chapter at a time and cached on device.
 *
 * Every function here throws on any failure; lib/api.ts catches and
 * falls back to the server path, so a GitHub outage never breaks a
 * surface. Kill switch: localStorage 'jeeguru:browser-data' = 'off'.
 */

import { DATA_BASE, dataUrl, dataUrls } from './dataHost'
import { deviceLooksAble } from './gururankCore'
import { dataGenerationChanged } from './dataWatcherCore'
import {
  MAP_ATTEMPT_TIMEOUTS_MS,
  WATCHER_ATTEMPT_TIMEOUTS_MS,
  isPinnedCacheUrl,
  isRetryableDataError,
  retryBackoffMs,
} from './dataFetchCore'

export { dataGenerationChanged }

export { DATA_BASE }

interface Piece {
  id: string
  url: string
  sha256: string
  bytes: number
}

interface Manifest {
  generation: string
  counts: Record<string, number>
  pieces: Piece[]
  fileIds?: Record<string, string>
}

export interface BankMetaRow {
  qid: string
  /** Bank DB rowid: SQLite's tie-break when every ORDER BY key ties. */
  rowid?: number
  exam: string
  sourceExam?: string
  year: number | null
  date: string | null
  paperKey: string
  paperTitle: string
  shift: string | null
  session: number | null
  paper: number | null
  number: number | null
  subject: string
  chapter: string
  chapterId: string
  topic: string
  topicId: string
  /** Unified tags (jeeguru/pyq_tags.py); absent on older bank-meta. */
  subtopic?: string | null
  subtopicId?: string | null
  uniqueClass?: string | null
  conceptTrap?: string | null
  repeatOf?: string | null
  tags?: string[]
  type: string
  difficulty: string | null
  marks: number | null
  negMarks: number | null
  gapFlags: string[]
  unscored: boolean
  derivedClass: string | null
  extraChapters: string[]
}

export function browserDataEnabled(): boolean {
  try {
    return localStorage.getItem('jeeguru:browser-data') !== 'off'
  } catch {
    return true
  }
}

// --- slow-internet toast: plain words, at most once per stretch -------
let lastSlowToast = 0
function maybeSlowToast(started: number) {
  const now = Date.now()
  if (now - started < 4000 || now - lastSlowToast < 60000) return
  lastSlowToast = now
  void import('@/components/ui/sonner')
    .then(({ toast }) =>
      toast(
        'Your internet looks slow — moving to a better spot or checking your connection may help',
      ),
    )
    .catch(() => undefined)
}

// --- fetching with on-device cache --------------------------------------
const CACHE_NAME = 'jeeguru-browser-data-v1'
const MAX_CACHED_PIECES = 400

async function cacheGet(url: string): Promise<Response | null> {
  try {
    const cache = await caches.open(CACHE_NAME)
    return (await cache.match(url)) ?? null
  } catch {
    return null
  }
}

async function cachePut(url: string, res: Response): Promise<void> {
  try {
    const cache = await caches.open(CACHE_NAME)
    await cache.put(url, res)
    const keys = await cache.keys()
    // Simple bound (design cap 500 MB): drop oldest pieces past the cap.
    // GuruRank pieces (model + engine, ~20 MB, downloaded once in idle
    // time) are pinned: evicting them for chapter pieces would silently
    // re-download them later. Only 3 pieces, bounded.
    // The map (manifest/catalogue/bank-meta) is pinned with the model:
    // evicting it turns the next slow start into a hard failure
    // instead of "use the saved copy" (2026-12-12 timeout defect).
    const evictable = keys.filter((k) => !isPinnedCacheUrl(k.url))
    for (let i = 0; i < evictable.length - MAX_CACHED_PIECES; i++) {
      await cache.delete(evictable[i])
    }
  } catch {
    // cache is an optimisation; failure is silent
  }
}

async function fetchData(
  path: string,
  opts: {
    networkFirst?: boolean
    noStore?: boolean
    signal?: AbortSignal
    timeoutMs?: number
    awaitCache?: boolean
  } = {},
): Promise<Response> {
  const url = dataUrl(path)
  if (!opts.networkFirst) {
    // Cache is keyed by primary URL; also honour pieces cached under
    // the fallback (GitHub) URL from before a host flip.
    for (const candidate of dataUrls(path)) {
      const hit = await cacheGet(candidate)
      if (hit) return hit
    }
  }
  const started = Date.now()
  try {
    // Primary host first, fallback host second (dataHost.ts).
    let lastError: unknown = null
    for (const candidate of dataUrls(path)) {
      try {
        // A hanging primary host must not hang search forever
        // (preview fail: GuruRank/search stuck loading): each host
        // gets 8s, then the fallback host answers.
        const timeout = AbortSignal.timeout(opts.timeoutMs ?? 8000)
        const signal = opts.signal
          ? AbortSignal.any([opts.signal, timeout])
          : timeout
        const res = await fetch(candidate, {
          signal,
          ...(opts.noStore ? { cache: 'no-store' as const } : {}),
        })
        if (!res.ok) {
          const err = new Error(`browser data ${res.status}: ${path}`) as Error & {
            status?: number
          }
          err.status = res.status
          throw err
        }
        // Map files wait for the saved copy to land: a tab closed
        // right after load must still reopen on the saved map.
        if (opts.awaitCache) await cachePut(url, res.clone())
        else void cachePut(url, res.clone())
        return res
      } catch (err) {
        lastError = err
        if (opts.signal?.aborted) throw err
      }
    }
    throw lastError ?? new Error(`browser data: ${path}`)
  } catch (err) {
    if (opts.networkFirst) {
      const hit = await cacheGet(url)
      if (hit) return hit
    }
    throw err
  } finally {
    maybeSlowToast(started)
  }
}

async function fetchJson<T>(
  path: string,
  opts: {
    networkFirst?: boolean
    noStore?: boolean
    signal?: AbortSignal
    attemptTimeoutsMs?: number[]
  } = {},
): Promise<T> {
  // The retry wraps fetch AND body parse: the attempt timer keeps
  // running while the body downloads, so a slow body is exactly the
  // failure a longer second wait cures (2026-12-12: one 8s try,
  // repeated by hand x4, on a healthy host).
  let timeouts = opts.attemptTimeoutsMs ?? [8000]
  if (opts.networkFirst && timeouts.length > 1) {
    // A saved copy already on device wins over a long retry chain:
    // one normal try, then fetchData serves the saved copy.
    for (const candidate of dataUrls(path)) {
      if (await cacheGet(candidate)) {
        timeouts = [timeouts[0]]
        break
      }
    }
  }
  let lastError: unknown = null
  for (let attempt = 0; attempt < timeouts.length; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, retryBackoffMs(attempt)))
      if (opts.signal?.aborted) throw lastError
    }
    try {
      const res = await fetchData(path, {
        ...opts,
        timeoutMs: timeouts[attempt],
        awaitCache: timeouts.length > 1 || (opts.attemptTimeoutsMs?.length ?? 0) > 1,
      })
      return (await res.json()) as T
    } catch (err) {
      lastError = err
      if (opts.signal?.aborted || !isRetryableDataError(err)) throw err
    }
  }
  throw lastError ?? new Error(`browser data: ${path}`)
}

async function fetchGzJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetchData(path, { signal })
  if (!res.body || typeof DecompressionStream === 'undefined') {
    throw new Error('gzip pieces unsupported in this browser')
  }
  const stream = res.body.pipeThrough(new DecompressionStream('gzip'))
  return (await new Response(stream).json()) as T
}

// --- manifest / catalogue / bank-meta (the map) --------------------------
let manifestPromise: Promise<Manifest> | null = null
let catalogPromise: Promise<{
  generation: string
  files: unknown[]
  bankMeta: Record<string, unknown>
  topics?: TopicPieceRow[]
  stats?: Record<string, unknown>
}> | null = null
let bankMetaPromise: Promise<BankMetaRow[]> | null = null

export const DATA_GENERATION_KEY = 'jeeguru:data-generation'
let knownGeneration: string | null = null

/** Generation this page life is running on (null before first load). */
export function currentDataGeneration(): string | null {
  return knownGeneration
}

function stampGeneration(generation: string): void {
  try {
    localStorage.setItem(DATA_GENERATION_KEY, generation)
  } catch {
    // Storage blocked: the in-page watcher still works.
  }
}

export function loadManifest(signal?: AbortSignal): Promise<Manifest> {
  manifestPromise ??= fetchJson<Manifest>('idx/manifest.json', {
    networkFirst: true,
    signal,
    attemptTimeoutsMs: MAP_ATTEMPT_TIMEOUTS_MS,
  })
    .then((manifest) => {
      // First load of this page life adopts its generation: the
      // preload that follows already downloads the new map, so no
      // watcher reload is owed for it.
      knownGeneration ??= manifest.generation
      stampGeneration(manifest.generation)
      return manifest
    })
    .catch((err) => {
      manifestPromise = null
      throw err
    })
  return manifestPromise
}

/** Fresh manifest straight from Cloudflare, bypassing the page-life
 *  promise and every HTTP cache — the watcher's eyes. */
export async function fetchFreshManifest(): Promise<Manifest> {
  return fetchJson<Manifest>('idx/manifest.json', {
    networkFirst: true,
    noStore: true,
    attemptTimeoutsMs: WATCHER_ATTEMPT_TIMEOUTS_MS,
  })
}

/** Point every in-memory map at a new generation and download the
 *  changed map pieces into Cache Storage (unchanged pieces are
 *  checksum-verified on device and never re-downloaded). The known
 *  generation only moves after the warm succeeds, so a failed warm
 *  is retried on the next watcher tick instead of being forgotten. */
export async function syncDataGeneration(manifest: Manifest): Promise<void> {
  manifestPromise = Promise.resolve(manifest)
  catalogPromise = null
  bankMetaPromise = null
  await preloadBrowserData(() => {})
  knownGeneration = manifest.generation
  stampGeneration(manifest.generation)
}

async function pieceUrl(id: string, signal?: AbortSignal): Promise<string> {
  const manifest = await loadManifest(signal)
  const piece = manifest.pieces.find((p) => p.id === id)
  if (!piece) throw new Error(`browser data piece missing: ${id}`)
  return piece.url
}

/** Raw bytes of one manifest piece (Slice 3 search index pieces),
 *  fetched once and cached on device like every other piece. */
export async function fetchPieceBytes(
  id: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const url = await pieceUrl(id, signal)
  const res = await fetchData(url, { signal })
  return new Uint8Array(await res.arrayBuffer())
}

export function loadCatalog(signal?: AbortSignal) {
  catalogPromise ??= fetchJson<{
    generation: string
    files: unknown[]
    bankMeta: Record<string, unknown>
    topics?: TopicPieceRow[]
    stats?: Record<string, unknown>
  }>('idx/catalog.json', {
    networkFirst: true,
    signal,
    attemptTimeoutsMs: MAP_ATTEMPT_TIMEOUTS_MS,
  }).catch((err) => {
    catalogPromise = null
    throw err
  })
  return catalogPromise
}

export async function loadBankMeta(
  signal?: AbortSignal,
): Promise<BankMetaRow[]> {
  bankMetaPromise ??= (async () => {
    const url = await pieceUrl('bank-meta', signal)
    const payload = await fetchGzJson<{ rows: BankMetaRow[] }>(url, signal)
    if (!Array.isArray(payload.rows) || payload.rows.length === 0) {
      throw new Error('bank-meta piece empty')
    }
    return payload.rows
  })().catch((err) => {
    bankMetaPromise = null
    throw err
  })
  return bankMetaPromise
}

// --- sheets ---------------------------------------------------------------
export async function browserSheetIndex(signal?: AbortSignal) {
  const catalog = await loadCatalog(signal)
  if (!Array.isArray(catalog.files) || catalog.files.length === 0) {
    throw new Error('catalogue has no sheets')
  }
  return catalog.files
}

export async function browserSheet(
  file: string,
  topic?: string,
  signal?: AbortSignal,
) {
  const url = await pieceUrl(`sheet:${file}`, signal)
  const payload = await fetchGzJson<{
    chapter: Record<string, unknown>
    topics: Record<string, Record<string, unknown>>
  }>(url, signal)
  if (topic) {
    const topicSheet = payload.topics?.[topic]
    if (!topicSheet) throw new Error(`sheet topic missing: ${topic}`)
    return topicSheet
  }
  if (!payload.chapter) throw new Error('sheet piece has no chapter')
  return payload.chapter
}

// --- drills ---------------------------------------------------------------
export async function browserPyqMeta(signal?: AbortSignal) {
  const catalog = await loadCatalog(signal)
  if (!catalog.bankMeta || typeof catalog.bankMeta !== 'object') {
    throw new Error('catalogue has no bank meta')
  }
  return catalog.bankMeta
}

export interface DrillFilters {
  exam?: string[]
  subject?: string[]
  years?: number[]
  chapterId?: string
  topicId?: string
  topic?: string
  paperKey?: string
  type?: string[]
  difficulty?: string[]
  uniqueOnly?: boolean
  subtopic?: string
  subtopicId?: string
  uniqueClass?: string[]
}

const ci = (v: unknown) => String(v ?? '').toLowerCase()

function countBy(rows: BankMetaRow[], field: keyof BankMetaRow) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const value = row[field]
    if (value === null || value === undefined || value === '') continue
    const key = String(value)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return Object.fromEntries(
    [...counts.entries()].sort((a, b) =>
      a[0].toLowerCase().localeCompare(b[0].toLowerCase()),
    ),
  )
}

/**
 * Exact port of jeeguru/pyq_drill.py get_drill over the slim meta rows:
 * same filters (case-insensitive), same scored rule (precomputed by the
 * server's own _is_unscored at export), same ordering, same facets.
 */
export function computeDrillQueue(
  rows: BankMetaRow[],
  mode: string,
  filters: DrillFilters,
  opts: { facets?: boolean; limit?: number } = {},
) {
  let tagged = rows.filter((row) => {
    if (filters.exam?.length && !filters.exam.some((v) => ci(v) === ci(row.exam)))
      return false
    if (
      filters.subject?.length &&
      !filters.subject.some((v) => ci(v) === ci(row.subject))
    )
      return false
    if (filters.years?.length && !filters.years.includes(Number(row.year)))
      return false
    if (filters.topicId && ci(filters.topicId) !== ci(row.topicId)) return false
    if (filters.topic && ci(filters.topic) !== ci(row.topic)) return false
    if (filters.subtopic && ci(filters.subtopic) !== ci(row.subtopic)) return false
    if (filters.subtopicId && ci(filters.subtopicId) !== ci(row.subtopicId))
      return false
    if (filters.paperKey && ci(filters.paperKey) !== ci(row.paperKey))
      return false
    if (filters.type?.length && !filters.type.some((v) => ci(v) === ci(row.type)))
      return false
    if (
      filters.difficulty?.length &&
      !filters.difficulty.some((v) => ci(v) === ci(row.difficulty))
    )
      return false
    if (filters.chapterId) {
      const want = ci(filters.chapterId)
      if (
        ci(row.chapterId) !== want &&
        !(row.extraChapters ?? []).some((extra) => ci(extra) === want)
      )
        return false
    }
    return true
  })
  // Server ORDER BY year, paper, paper_key, number, qid (NULLs first in
  // SQLite ASC; paper uses COALESCE(paper,0)).
  tagged.sort(
    (a, b) =>
      (a.year ?? 0) - (b.year ?? 0) ||
      (a.paper ?? 0) - (b.paper ?? 0) ||
      (String(a.paperKey ?? '') < String(b.paperKey ?? '') ? -1 : String(a.paperKey ?? '') > String(b.paperKey ?? '') ? 1 : 0) ||
      (a.number === null ? 0 : 1) - (b.number === null ? 0 : 1) ||
      (a.number ?? 0) - (b.number ?? 0) ||
      (a.qid < b.qid ? -1 : a.qid > b.qid ? 1 : 0),
  )
  tagged = tagged.filter((row) => !row.unscored)
  if (filters.uniqueOnly || filters.uniqueClass?.length) {
    const want = new Set((filters.uniqueClass ?? []).map(ci))
    if (filters.uniqueOnly) want.add('unique')
    tagged = tagged.filter((row) =>
      want.has(ci(row.uniqueClass ?? (row.derivedClass === 'derived_unique'
        ? 'unique'
        : row.derivedClass === 'derived_repeat'
          ? 'repeat'
          : ''))),
    )
  }
  const available = tagged.length
  const facets = opts.facets
    ? {
        exam: countBy(tagged, 'exam'),
        subject: countBy(tagged, 'subject'),
        chapter: countBy(tagged, 'chapter'),
        topic: countBy(tagged, 'topic'),
        year: countBy(tagged, 'year'),
        type: countBy(tagged, 'type'),
        difficulty: countBy(tagged, 'difficulty'),
        subtopic: countBy(tagged, 'subtopic'),
        uniqueClass: countBy(tagged, 'uniqueClass'),
      }
    : undefined
  if (opts.limit) tagged = tagged.slice(0, opts.limit)
  const questions = tagged.map((row) => ({
    qid: row.qid,
    exam: row.exam,
    sourceExam: row.sourceExam || row.exam,
    year: row.year,
    date: row.date,
    paperKey: row.paperKey,
    paperTitle: row.paperTitle,
    shift: row.shift,
    session: row.session,
    paper: row.paper,
    number: row.number,
    subject: row.subject,
    chapter: row.chapter,
    chapterId: row.chapterId,
    topic: row.topic,
    topicId: row.topicId,
    subtopic: row.subtopic ?? null,
    subtopicId: row.subtopicId ?? null,
    uniqueClass: row.uniqueClass ?? null,
    derivedClass: row.derivedClass ?? null,
    conceptTrap: row.conceptTrap ?? null,
    type: row.type,
    difficulty: row.difficulty || null,
    marks: row.marks,
    negMarks: row.negMarks,
    gapFlags: row.gapFlags ?? [],
    unscored: row.unscored,
    extraChapters: row.extraChapters ?? [],
  }))
  return {
    mode,
    total: questions.length,
    available,
    qids: questions.map((q) => q.qid),
    questions,
    facets,
  }
}

export async function browserDrillQueue(
  mode: string,
  filters: DrillFilters,
  opts: { facets?: boolean; limit?: number } = {},
  signal?: AbortSignal,
) {
  const rows = await loadBankMeta(signal)
  return computeDrillQueue(rows, mode, filters, opts)
}

/** One question body: meta row locates its chapter piece, fetched once. */
export async function browserDrillQuestion(
  qid: string,
  signal?: AbortSignal,
) {
  const rows = await loadBankMeta(signal)
  const meta = rows.find((row) => row.qid === qid)
  if (!meta) throw new Error(`question not in bank-meta: ${qid}`)
  const url = await pieceUrl(`bank:${meta.subject}:${meta.chapterId}`, signal)
  const payload = await fetchGzJson<{ rows: Record<string, unknown>[] }>(
    url,
    signal,
  )
  const row = payload.rows.find((r) => r.qid === qid)
  if (!row) throw new Error(`question not in chapter piece: ${qid}`)
  const refs = Array.isArray(row.imageRefs) ? (row.imageRefs as string[]) : []
  const options = (
    Array.isArray(row.options) ? (row.options as Record<string, unknown>[]) : []
  ).map((o) => ({
    id: o.id,
    text: (o.html as string) || (o.text as string) || '',
    // Picture-only options carry empty text and the figure in html;
    // Browse/Panels show textPlain, so fill it from html or 951
    // questions show blank option rows there (render audit 2026-12-12).
    textPlain: (o.text as string) || (o.html as string) || '',
  }))
  // Exact port of pyq_bank.drill_payload + pyq_drill.get_question extras.
  return {
    qid: row.qid,
    exam: row.exam,
    sourceExam: row.sourceExam,
    paperKey: row.paperKey,
    paperTitle: row.paperTitle,
    year: row.year,
    date: row.date,
    shift: row.shift,
    session: row.session,
    paper: row.paper,
    number: row.number,
    subject: row.subject,
    chapter: row.chapter,
    chapterId: row.chapterId,
    topic: row.topic,
    topicId: row.topicId,
    subtopic: meta.subtopic ?? null,
    subtopicId: meta.subtopicId ?? null,
    uniqueClass: meta.uniqueClass ?? null,
    conceptTrap: meta.conceptTrap ?? null,
    type: row.type,
    difficulty: row.difficulty,
    marks: row.marks,
    negMarks: row.negMarks,
    stemHtml: row.stemHtml,
    stemText: row.stemText,
    options,
    correct: row.correct,
    answer: (row.answer_text as string) || null,
    answerSpec:
      row.answerSpec && Object.keys(row.answerSpec as object).length
        ? row.answerSpec
        : null,
    solutionHtml: row.solutionHtml,
    solutionText: row.solutionText,
    imageRefs: refs,
    gapFlags: row.gapFlags ?? [],
    imageUrls: refs.map((ref) => dataUrl(ref)),
    resolvedImages: refs.map((ref) => ({
      ref,
      url: dataUrl(ref),
    })),
    unscored: meta.unscored,
    derivedClass: meta.derivedClass ?? undefined,
    extraChapters: meta.extraChapters ?? [],
  }
}

// --- resumable piece download -------------------------------------------
// Closing the tab mid-download must never restart from zero (Suyash,
// 2026-12-10). Finished pieces stay in the cache and are checksum-
// verified; a half-downloaded piece keeps its bytes in IndexedDB and
// resumes with a Range request; a corrupt or changed piece (new
// manifest checksum) is dropped and fetched cleanly. Only changed
// pieces ever refetch across app updates.

const PARTIAL_DB = 'jeeguru-browser-data-partials'
const STALL_MS = 20_000

function partialDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PARTIAL_DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore('pieces')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function partialGet(key: string): Promise<Blob | null> {
  const db = await partialDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const req = db.transaction('pieces').objectStore('pieces').get(key)
      req.onsuccess = () =>
        resolve(req.result instanceof Blob ? req.result : null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function partialPut(key: string, blob: Blob): Promise<void> {
  const db = await partialDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const req = db
        .transaction('pieces', 'readwrite')
        .objectStore('pieces')
        .put(blob, key)
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

async function partialDelete(key: string): Promise<void> {
  const db = await partialDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const req = db
        .transaction('pieces', 'readwrite')
        .objectStore('pieces')
        .delete(key)
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

async function sha256Hex(buf: ArrayBuffer): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', buf)
    return [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return null
  }
}

/** A cached piece counts only if size + checksum match the manifest. */
async function verifiedCached(piece: Piece): Promise<boolean> {
  let hit: Response | null = null
  for (const candidate of dataUrls(piece.url)) {
    hit = await cacheGet(candidate)
    if (hit) break
  }
  if (!hit) return false
  try {
    const buf = await hit.arrayBuffer()
    if (piece.bytes > 0 && buf.byteLength !== piece.bytes) throw new Error()
    if (piece.sha256) {
      const hex = await sha256Hex(buf)
      if (hex && hex !== piece.sha256.toLowerCase()) throw new Error()
    }
    return true
  } catch {
    // Corrupt or stale piece: drop it so it is fetched cleanly.
    try {
      const cache = await caches.open(CACHE_NAME)
      for (const candidate of dataUrls(piece.url)) {
        await cache.delete(candidate)
      }
    } catch {
      // best effort
    }
    return false
  }
}

async function downloadPieceResumable(
  piece: Piece,
  onBytes: (pieceDone: number) => void,
): Promise<Blob> {
  const key = `${piece.id}:${piece.sha256}`
  let existing = await partialGet(key)
  if (existing && piece.bytes > 0 && existing.size >= piece.bytes) {
    // A partial at/over full size cannot be trusted to append to.
    await partialDelete(key)
    existing = null
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const have = existing?.size ?? 0
    let res: Response | null = null
    let fetchError: unknown = null
    for (const candidate of dataUrls(piece.url)) {
      try {
        // A fetch whose headers never arrive must fail like a stalled
        // body does (STALL_MS below): without this, one hanging model
        // piece held the first-load gate at a fixed percent forever,
        // with no error and no way through (localhost dummy proof
        // 2026-12-11, stuck at 6.6 of 21 MB for 4+ minutes). The
        // timer clears once headers land, so a slow-but-moving body
        // is governed only by the per-read stall guard.
        const ctrl = new AbortController()
        const headerTimer = setTimeout(() => ctrl.abort(), STALL_MS)
        let attempt: Response
        try {
          attempt = await fetch(candidate, {
            headers: have > 0 ? { Range: `bytes=${have}-` } : undefined,
            signal: ctrl.signal,
          })
        } finally {
          clearTimeout(headerTimer)
        }
        if (attempt.ok || attempt.status === 416) { res = attempt; break }
        fetchError = new Error(`browser data ${attempt.status}`)
      } catch (err) {
        fetchError = err
      }
    }
    if (!res) throw fetchError ?? new Error('browser data: piece fetch failed')
    if (res.status === 416 && have > 0) {
      await partialDelete(key)
      existing = null
      continue
    }
    if (!res.ok || !res.body) throw new Error(`browser data ${res.status}`)
    // 206 = server honoured the resume; 200 = full body, start piece over.
    const chunks: BlobPart[] =
      res.status === 206 && existing ? [existing] : []
    let pieceDone = res.status === 206 ? have : 0
    onBytes(pieceDone)
    const reader = res.body.getReader()
    let sinceSave = 0
    try {
      for (;;) {
        const read = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('download stalled')), STALL_MS),
          ),
        ])
        if (read.done) break
        if (read.value) {
          chunks.push(read.value as BlobPart)
          pieceDone += read.value.byteLength
          sinceSave += read.value.byteLength
          onBytes(Math.min(pieceDone, piece.bytes || pieceDone))
          // Persist progress as we go: a tab close here resumes from
          // these bytes, not from zero.
          if (sinceSave >= 256 * 1024) {
            sinceSave = 0
            await partialPut(key, new Blob(chunks))
          }
        }
      }
    } catch (err) {
      // Keep every byte received so far for the next attempt/reopen.
      if (chunks.length > 0) await partialPut(key, new Blob(chunks))
      try {
        await reader.cancel()
      } catch {
        // already gone
      }
      throw err
    }
    const blob = new Blob(chunks)
    if (piece.sha256) {
      const hex = await sha256Hex(await blob.arrayBuffer())
      if (hex && hex !== piece.sha256.toLowerCase()) {
        // Corrupt piece: drop it and fetch once more, cleanly.
        await partialDelete(key)
        existing = null
        if (attempt === 0) continue
        throw new Error('browser data checksum mismatch')
      }
    }
    await cachePut(
      dataUrl(piece.url),
      new Response(blob, {
        headers: { 'content-type': 'application/octet-stream' },
      }),
    )
    await partialDelete(key)
    onBytes(piece.bytes || blob.size)
    // Return the verified bytes: Cache Storage can refuse a put
    // (quota/private mode) and cachePut stays silent by design, so
    // callers must never re-read the piece from cache to check it —
    // that turned a good download into a failed Loading-data gate
    // (live checkpoint verify 2026-12-11: "piece catalog not in
    // cache after download" on every fresh login).
    return blob
  }
  throw new Error('browser data: piece fetch failed')
}

/**
 * Bytes of one manifest piece through the resumable, checksum-
 * verified path: a cached copy counts only if size + sha256 match
 * the manifest, a half download resumes with a Range request, a
 * corrupt piece is dropped and refetched once. Throws if the piece
 * is not in the manifest (GuruRank treats that as "feature off" —
 * publishing a manifest without its pieces is its kill switch).
 * Big one-time pieces (the GuruRank model + engine) must ride this
 * path, not the plain fetchPieceBytes above.
 */
export async function fetchPieceBytesResumable(
  id: string,
): Promise<Uint8Array> {
  if (!browserDataEnabled()) throw new Error('browser data off')
  const manifest = await loadManifest()
  const piece = manifest.pieces.find((p) => p.id === id)
  if (!piece) throw new Error(`browser data piece missing: ${id}`)
  if (!(await verifiedCached(piece))) {
    await downloadPieceResumable(piece, () => undefined)
  }
  const res = await fetchData(piece.url)
  return new Uint8Array(await res.arrayBuffer())
}

/**
 * First-load preload of the map (catalogue + bank-meta) PLUS the
 * GuruRank model/tokenizer/WASM pieces on able devices, with REAL
 * byte progress for the LoadingData screen. The model downloads
 * upfront, visibly, with the study map — never silently on first
 * search, where the student would read the wait as a stuck app
 * (Suyash, 2026-12-11). Weak/data-saver devices skip the model
 * entirely; a model-piece failure never fails the gate (search
 * retries later via scheduleGuruRank, hybrid order meanwhile). Resumable: finished pieces are
 * kept and checksum-verified, a half piece continues from its saved
 * bytes, progress counts everything already on the device so it never
 * goes backwards across a reopen. Returns 'cached' when the map is
 * already on device (no screen shown), 'loaded' after a download.
 * Throws on failure — the caller shows plain error + Try again (the
 * retry resumes, never restarts); the app itself still works through
 * the server fallback.
 */
export interface PreloadSizes {
  /** First-load study map only (catalogue + bank-meta). */
  mapBytes: number
  /** GuruRank model + tokenizer + WASM engine, downloaded WITH the
   *  map on able devices (0 = weak/data-saver device or kill switch:
   *  model skipped, search stays hybrid). */
  modelBytes: number
  /** Search packs that load later, when the student first searches. */
  searchBytes: number
}

/** GuruRank pieces that ride the first-load download. */
const GURURANK_PIECE_IDS = [
  'gururank-model',
  'gururank-tokenizer',
  'gururank-ort-wasm',
]

/** Same weak-device gate as gururank.ts (deviceLooksAble is pure, so
 *  no import cycle): data-saver / 2G / <2 GB RAM / single core never
 *  download the ~20 MB model, upfront or later. */
function guruRankDownloadAllowed(): boolean {
  try {
    if (localStorage.getItem('jeeguru:gururank') === 'off') return false
  } catch {
    // storage blocked: fall through to the device check
  }
  const nav = navigator as Navigator & {
    deviceMemory?: number
    connection?: { saveData?: boolean; effectiveType?: string }
  }
  return deviceLooksAble({
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemoryGb: nav.deviceMemory ?? null,
    saveData: nav.connection?.saveData,
    effectiveType: nav.connection?.effectiveType ?? null,
  })
}

export async function preloadBrowserData(
  onProgress: (doneBytes: number, totalBytes: number, sizes: PreloadSizes) => void,
): Promise<'cached' | 'loaded'> {
  if (!browserDataEnabled()) return 'cached'
  // 2026-12-10 fresh-login defect: manifest/catalog/bank-meta all
  // returned 200 yet the overlay landed FAILED — the failure was in
  // the redundant second pass after download (catalogue re-fetched
  // network-first, bank-meta gunzipped) and the error was swallowed
  // unnamed. Every step below names itself in its error, pieces
  // download side by side, and each piece is checked from the bytes
  // already on device, never a second fetch.
  let manifest: Manifest
  try {
    manifest = await loadManifest()
  } catch (err) {
    throw new Error(
      `data map step "manifest" failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
  const catalogPiece = manifest.pieces.find((p) => p.id === 'catalog')
  const metaPiece = manifest.pieces.find((p) => p.id === 'bank-meta')
  if (!catalogPiece || !metaPiece) return 'cached' // pre-Slice-2 payload
  const mapTargets = [catalogPiece, metaPiece]
  // Model pieces only when ALL THREE are published (a manifest
  // without them is the publish-side kill switch) and this device
  // is allowed to download them.
  const guruPieces = GURURANK_PIECE_IDS.map((id) =>
    manifest.pieces.find((p) => p.id === id),
  )
  const guruTargets: Piece[] =
    guruRankDownloadAllowed() && guruPieces.every((p) => p)
      ? (guruPieces as Piece[])
      : []
  const targets = [...mapTargets, ...guruTargets]
  const total = targets.reduce((sum, p) => sum + p.bytes, 0)
  // Real measured sizes from this same live manifest (never hard-coded).
  // The notes + PYQ search packs load on first search; the model
  // pieces are part of THIS download so first search never waits on
  // a silent ~20 MB model fetch.
  const sizes: PreloadSizes = {
    mapBytes: mapTargets.reduce((sum, p) => sum + p.bytes, 0),
    modelBytes: guruTargets.reduce((sum, p) => sum + p.bytes, 0),
    searchBytes: manifest.pieces
      .filter((p) => p.id === 'notes-index' || p.id === 'bank-index')
      .reduce((sum, p) => sum + p.bytes, 0),
  }
  const missing: Piece[] = []
  const partialBytes = new Map<string, number>()
  let alreadyDone = 0
  for (const piece of targets) {
    if (await verifiedCached(piece)) {
      alreadyDone += piece.bytes
    } else {
      missing.push(piece)
      const partial = await partialGet(`${piece.id}:${piece.sha256}`)
      if (partial) {
        const kept = Math.min(partial.size, piece.bytes)
        partialBytes.set(piece.id, kept)
        alreadyDone += kept
      }
    }
  }
  if (missing.length === 0) {
    // Warm the in-memory copies so first surfaces are instant. A parse
    // failure here must not fail the gate: the pieces are on device
    // and each surface falls back to the server on its own.
    await Promise.allSettled([loadCatalog(), loadBankMeta()])
    return 'cached'
  }
  onProgress(Math.min(alreadyDone, total), total, sizes)
  const perPiece = new Map<string, number>()
  const reportProgress = () => {
    const done = [...perPiece.values()].reduce((a, b) => a + b, 0)
    onProgress(Math.min(done, total), total, sizes)
  }
  for (const piece of targets) {
    perPiece.set(
      piece.id,
      missing.includes(piece) ? (partialBytes.get(piece.id) ?? 0) : piece.bytes,
    )
  }
  const downloaded = new Map<string, Blob>()
  // Model pieces: sequential chain (one resumable download at a
  // time, kinder to a weak connection), running beside the map.
  // Failure is swallowed on purpose — the gate is for the study
  // map; a missing model only means hybrid search until the
  // on-search retry (scheduleGuruRank) lands it.
  const guruDownload = (async () => {
    for (const piece of guruTargets) {
      if (!missing.includes(piece)) continue
      try {
        await downloadPieceResumable(piece, (pieceDone) => {
          perPiece.set(piece.id, Math.min(pieceDone, piece.bytes))
          reportProgress()
        })
      } catch {
        // counted complete for the bar; retry happens on search
      }
      perPiece.set(piece.id, piece.bytes)
      reportProgress()
    }
  })()
  await Promise.all([
    guruDownload,
    ...missing
      .filter((piece) => mapTargets.includes(piece))
      .map(async (piece) => {
        try {
          downloaded.set(
            piece.id,
            await downloadPieceResumable(piece, (pieceDone) => {
              perPiece.set(piece.id, Math.min(pieceDone, piece.bytes))
              reportProgress()
            }),
          )
        } catch (err) {
          throw new Error(
            `data map step "download ${piece.id}" failed: ${err instanceof Error ? err.message : String(err)}`,
          )
        }
        perPiece.set(piece.id, piece.bytes)
        reportProgress()
      }),
  ])
  // Check each piece from the bytes already on device — the old flow
  // re-downloaded the catalogue here (loadCatalog is network-first)
  // and any hiccup in that second pass failed the whole gate.
  const cachedBlob = async (piece: Piece): Promise<Blob> => {
    const fresh = downloaded.get(piece.id)
    if (fresh) return fresh
    for (const candidate of dataUrls(piece.url)) {
      const hit = await cacheGet(candidate)
      if (hit) return hit.blob()
    }
    throw new Error(`piece ${piece.id} not in cache after download`)
  }
  try {
    const catalog = JSON.parse(await (await cachedBlob(catalogPiece)).text()) as {
      generation: string
      files: unknown[]
      bankMeta: Record<string, unknown>
      topics?: TopicPieceRow[]
      stats?: Record<string, unknown>
    }
    if (!Array.isArray(catalog.files) || catalog.files.length === 0) {
      throw new Error('catalogue has no sheets')
    }
    catalogPromise = Promise.resolve(catalog)
  } catch (err) {
    throw new Error(
      `data map step "check catalog" failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
  if (typeof DecompressionStream === 'undefined') {
    // This browser cannot open gzip pieces; drills use the server
    // fallback. The map is downloaded — do not fail the gate for it.
    bankMetaPromise = null
  } else {
    try {
      const stream = (await cachedBlob(metaPiece))
        .stream()
        .pipeThrough(new DecompressionStream('gzip'))
      const payload = (await new Response(stream).json()) as {
        rows: BankMetaRow[]
      }
      if (!Array.isArray(payload.rows) || payload.rows.length === 0) {
        throw new Error('bank-meta piece empty')
      }
      bankMetaPromise = Promise.resolve(payload.rows)
    } catch (err) {
      throw new Error(
        `data map step "check bank-meta" failed: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }
  onProgress(total, total, sizes)
  return 'loaded'
}

// --- topics, stats, page text (maximum GitHub, minimum Vercel) ---------
// Restored 2026-12-10: a parallel landing truncated this section off
// the end of the file while lib/api.ts still imports browserTopics /
// browserPageText, which would have failed the next build.
export interface TopicPieceRow {
  file: string
  chapter: string
  topic: string
  subject: string
  kind: string
  pages: number
  text_pages: number
  ocr_pages: number
}

/** /api/topics from the catalogue piece; throws until a publish carries
 *  topics (caller falls back to the server route). */
export async function browserTopics(
  kind?: string,
  signal?: AbortSignal,
): Promise<TopicPieceRow[]> {
  const catalog = await loadCatalog(signal)
  if (!Array.isArray(catalog.topics) || catalog.topics.length === 0) {
    throw new Error('catalogue has no topics yet')
  }
  return kind
    ? catalog.topics.filter((t) => t.kind === kind)
    : catalog.topics
}

export async function browserStats(signal?: AbortSignal) {
  const catalog = await loadCatalog(signal)
  if (!catalog.stats) throw new Error('catalogue has no stats yet')
  return catalog.stats
}

/**
 * One notes page's text from its text/ piece on GitHub — the PDF was
 * pre-compiled to text in the pipeline, so no server compute is needed.
 * Page is 1-based like /api/page. Author name + video links are stripped
 * (student-visible rule); the server route returns them raw, so this is
 * the one intentional difference.
 */
export async function browserPageText(
  file: string,
  page: number,
  signal?: AbortSignal,
): Promise<{ file: string; page: number; text: string }> {
  const manifest = await loadManifest(signal)
  const fid = manifest.fileIds?.[file]
  if (!fid) throw new Error(`no text piece for ${file}`)
  const url = await pieceUrl(`text:${fid}`, signal)
  const payload = await fetchGzJson<{
    file: string
    pages: { page: number; text: string }[]
  }>(url, signal)
  const row = payload.pages.find((p) => p.page === page - 1)
  if (!row) throw new Error(`page ${page} missing in text piece`)
  const text = row.text
    .split('\n')
    .filter(
      (line) =>
        !/ambarish/i.test(line) && !/youtube\.com/i.test(line),
    )
    .join('\n')
  return { file, page, text }
}
