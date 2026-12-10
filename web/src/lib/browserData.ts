/**
 * Browser-first data layer (Slice 2): Concept Sheets and drills read
 * content fetched as needed from the GitHub data-site
 * (suydev.github.io/jeeguru), never bulk-filled. Only the map lives on
 * the device: the catalogue (sheets index + drill meta) and the slim
 * bank-meta rows drills filter/count over. Question bodies and sheet
 * payloads are fetched one chapter at a time and cached on device.
 *
 * Every function here throws on any failure; lib/api.ts catches and
 * falls back to the server path, so a GitHub outage never breaks a
 * surface. Kill switch: localStorage 'jeeguru:browser-data' = 'off'.
 */

export const DATA_BASE = 'https://suydev.github.io/jeeguru/'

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
    for (let i = 0; i < keys.length - MAX_CACHED_PIECES; i++) {
      await cache.delete(keys[i])
    }
  } catch {
    // cache is an optimisation; failure is silent
  }
}

async function fetchData(
  path: string,
  opts: { networkFirst?: boolean; signal?: AbortSignal } = {},
): Promise<Response> {
  const url = DATA_BASE + path
  if (!opts.networkFirst) {
    const hit = await cacheGet(url)
    if (hit) return hit
  }
  const started = Date.now()
  try {
    const res = await fetch(url, { signal: opts.signal })
    if (!res.ok) throw new Error(`browser data ${res.status}: ${path}`)
    void cachePut(url, res.clone())
    return res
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
  opts: { networkFirst?: boolean; signal?: AbortSignal } = {},
): Promise<T> {
  const res = await fetchData(path, opts)
  return (await res.json()) as T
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
}> | null = null
let bankMetaPromise: Promise<BankMetaRow[]> | null = null

export function loadManifest(signal?: AbortSignal): Promise<Manifest> {
  manifestPromise ??= fetchJson<Manifest>('idx/manifest.json', {
    networkFirst: true,
    signal,
  }).catch((err) => {
    manifestPromise = null
    throw err
  })
  return manifestPromise
}

async function pieceUrl(id: string, signal?: AbortSignal): Promise<string> {
  const manifest = await loadManifest(signal)
  const piece = manifest.pieces.find((p) => p.id === id)
  if (!piece) throw new Error(`browser data piece missing: ${id}`)
  return piece.url
}

export function loadCatalog(signal?: AbortSignal) {
  catalogPromise ??= fetchJson<{
    generation: string
    files: unknown[]
    bankMeta: Record<string, unknown>
    topics?: TopicPieceRow[]
    stats?: Record<string, unknown>
  }>('idx/catalog.json', { networkFirst: true, signal }).catch((err) => {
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
  if (filters.uniqueOnly) {
    tagged = tagged.filter((row) => row.derivedClass === 'derived_unique')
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
    textPlain: (o.text as string) || '',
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
    imageUrls: refs.map((ref) => DATA_BASE + ref.replace(/^\//, '')),
    resolvedImages: refs.map((ref) => ({
      ref,
      url: DATA_BASE + ref.replace(/^\//, ''),
    })),
    unscored: meta.unscored,
    derivedClass: meta.derivedClass ?? undefined,
    extraChapters: meta.extraChapters ?? [],
  }
}

/**
 * First-load preload of the map (catalogue + bank-meta) with REAL byte
 * progress for the LoadingData screen. Returns 'cached' when the map is
 * already on device (no screen shown), 'loaded' after a fresh download.
 * Throws on failure — the caller shows plain error + Try again; the app
 * itself still works through the server fallback.
 */
export async function preloadBrowserData(
  onProgress: (doneBytes: number, totalBytes: number) => void,
): Promise<'cached' | 'loaded'> {
  if (!browserDataEnabled()) return 'cached'
  const manifest = await loadManifest()
  const catalogPiece = manifest.pieces.find((p) => p.id === 'catalog')
  const metaPiece = manifest.pieces.find((p) => p.id === 'bank-meta')
  if (!catalogPiece || !metaPiece) return 'cached' // pre-Slice-2 payload
  const targets = [catalogPiece, metaPiece]
  const missing: Piece[] = []
  for (const piece of targets) {
    if (!(await cacheGet(DATA_BASE + piece.url))) missing.push(piece)
  }
  if (missing.length === 0) {
    // Warm the in-memory copies so first surfaces are instant.
    await Promise.all([loadCatalog(), loadBankMeta()])
    return 'cached'
  }
  const total = missing.reduce((sum, p) => sum + p.bytes, 0)
  let done = 0
  onProgress(0, total)
  for (const piece of missing) {
    const res = await fetch(DATA_BASE + piece.url)
    if (!res.ok || !res.body) throw new Error(`browser data ${res.status}`)
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    for (;;) {
      const { done: finished, value } = await reader.read()
      if (finished) break
      if (value) {
        chunks.push(value)
        done += value.byteLength
        onProgress(Math.min(done, total), total)
      }
    }
    const blob = new Blob(chunks as BlobPart[])
    await cachePut(
      DATA_BASE + piece.url,
      new Response(blob, {
        headers: { 'content-type': 'application/octet-stream' },
      }),
    )
  }
  catalogPromise = null
  bankMetaPromise = null
  await Promise.all([loadCatalog(), loadBankMeta()])
  onProgress(total, total)
  return 'loaded'
}

// --- topics, stats, page text (maximum GitHub, minimum Vercel) ---------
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
