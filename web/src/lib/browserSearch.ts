/**
 * Browser search (Slice 3): notes + PYQ bank search run on the
 * student's device over the published index pieces, so search compute
 * leaves Vercel entirely. The index pieces (the map) are fetched once
 * from the GitHub data-site and cached on device; question bodies are
 * fetched one chapter at a time as before. Every function throws on
 * failure — lib/api.ts catches and falls back to the server path, and
 * the kill switch (localStorage 'jeeguru:browser-data' = 'off')
 * disables the whole layer.
 */
import {
  browserDataEnabled,
  browserDrillQuestion,
  fetchPieceBytes,
  loadBankMeta,
  loadManifest,
} from './browserData'
import { dataUrl } from './dataHost'
import {
  generateDaily,
  relatedGate,
  type PassageHit,
} from './browserSearchCore'
import type { BankHit } from './searchWorker'
import { guruRankReady, maybeRerank, scheduleGuruRank } from './gururank'
import { GURURANK_POOL } from './gururankCore'

export type { PassageHit }

let worker: Worker | null = null
let rpcId = 0
const pending = new Map<
  number,
  { resolve: (v: unknown) => void; reject: (e: Error) => void }
>()
const loaded = new Set<string>()
const loading = new Map<string, Promise<void>>()

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./searchWorker.ts', import.meta.url), {
      type: 'module',
    })
    worker.onmessage = (ev: MessageEvent) => {
      const { id, ok, result, error } = ev.data as {
        id: number
        ok: boolean
        result: unknown
        error?: string
      }
      const slot = pending.get(id)
      if (!slot) return
      pending.delete(id)
      if (ok) slot.resolve(result)
      else slot.reject(new Error(error ?? 'browser search failed'))
    }
    worker.onerror = () => {
      for (const slot of pending.values()) {
        slot.reject(new Error('browser search worker failed'))
      }
      pending.clear()
      worker = null
      loaded.clear()
    }
  }
  return worker
}

function rpc<T>(method: string, args: unknown[], transfer: Transferable[] = []): Promise<T> {
  const id = ++rpcId
  return new Promise<T>((resolve, reject) => {
    pending.set(id, {
      resolve: resolve as (v: unknown) => void,
      reject,
    })
    getWorker().postMessage({ id, method, args }, transfer)
  })
}

async function ensureIndex(
  name: 'notes' | 'bank',
  signal?: AbortSignal,
): Promise<void> {
  if (!browserDataEnabled()) throw new Error('browser data off')
  if (loaded.has(name)) return
  let task = loading.get(name)
  if (!task) {
    task = (async () => {
      const bytes = await fetchPieceBytes(
        name === 'notes' ? 'notes-index' : 'bank-index',
        signal,
      )
      const buf = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer
      await rpc('load', [name, buf], [buf])
      loaded.add(name)
    })().finally(() => loading.delete(name))
    loading.set(name, task)
  }
  await task
}

export interface BrowserDiagram {
  file: string
  page: number
  topic: string
  path: string
  url: string
}

let diaIndexPromise: Promise<Record<string, string>> | null = null
async function resolveDiagramUrls(
  diagrams: BrowserDiagram[],
  signal?: AbortSignal,
): Promise<BrowserDiagram[]> {
  if (!diagrams.length) return diagrams
  diaIndexPromise ??= (async () => {
    const manifest = await loadManifest(signal)
    const piece = manifest.pieces.find((p) => p.id === 'dia-index')
    if (!piece) return {}
    const res = await fetch(dataUrl(piece.url), { signal })
    if (!res.ok) return {}
    return (await res.json()) as Record<string, string>
  })().catch(() => ({}))
  const index = await diaIndexPromise
  return diagrams.map((d) => {
    const published = index[d.path]
    return published ? { ...d, url: dataUrl(published) } : d
  })
}

/** Notes search — same ranking as the server (FTS + LSA RRF blend). */
export async function browserNotesSearch(
  question: string,
  k = 8,
  kind: 'notes' | 'pyq' | null = null,
  signal?: AbortSignal,
): Promise<{ passages: PassageHit[]; diagrams: BrowserDiagram[]; method: string }> {
  await ensureIndex('notes', signal)
  // GuruRank v2: only when the model is already downloaded, warmed
  // and fast on this device do we run the Candidate A first search
  // it was measured on (top-30 pool), let it re-order, and slice to
  // k. Otherwise this is exactly today's hybrid search (same k,
  // same order) — v2 must never run on the old pool — and the first
  // successful search starts GuruRank's idle-time download.
  const ready = guruRankReady()
  const poolK = ready ? Math.max(GURURANK_POOL, k) : k
  const pool = await rpc<PassageHit[]>(ready ? 'notesCandA' : 'notes', [
    question,
    poolK,
    kind,
  ])
  scheduleGuruRank()
  const { hits, reranked } = await maybeRerank(question, pool)
  const passages = hits.slice(0, k)
  const diagrams = await resolveDiagramUrls(
    await rpc<BrowserDiagram[]>('diagrams', [passages, k]),
    signal,
  )
  return {
    passages,
    diagrams,
    method: reranked
      ? 'browser_candidate_a+gururank'
      : ready
        ? 'browser_candidate_a'
        : 'browser_hybrid',
  }
}

/** Teacher search_notes: advanced "direct" in the browser. */
export async function browserNotesDirect(
  question: string,
  k = 5,
  signal?: AbortSignal,
): Promise<{ passages: PassageHit[]; diagrams: BrowserDiagram[] }> {
  await ensureIndex('notes', signal)
  const out = await rpc<{ passages: PassageHit[]; diagrams: BrowserDiagram[] }>(
    'notesDirect',
    [question, k, 'notes'],
  )
  return { passages: out.passages, diagrams: await resolveDiagramUrls(out.diagrams, signal) }
}

export interface BankSearchFilters {
  year?: number
  subject?: string
  exam?: string
  chapter?: string
  type?: string
}

/**
 * PYQ bank search — bm25 weights 8/2/1/1/1, same as the server.
 * `similar` switches only find_similar_pyqs to the measured
 * first-search shape (Candidate A terms capped at 16, chapter/topic
 * weighted 2; see browserSearchCore.ts).
 */
export async function browserBankSearch(
  question: string,
  k = 10,
  operator: 'AND' | 'OR' = 'OR',
  filters: BankSearchFilters = {},
  signal?: AbortSignal,
  similar = false,
): Promise<BankHit[]> {
  await ensureIndex('bank', signal)
  return rpc<BankHit[]>('bank', [question, k, operator, filters, similar])
}

/** Student search box: AND first, OR only on empty (server parity). */
export async function browserBankSearchStudent(
  question: string,
  k = 10,
  signal?: AbortSignal,
): Promise<BankHit[]> {
  let rows = await browserBankSearch(question, k, 'AND', {}, signal)
  if (!rows.length) rows = await browserBankSearch(question, k, 'OR', {}, signal)
  return rows
}

/**
 * find_similar_pyqs: measured first search (Candidate A terms,
 * rich chapter/topic weights) + relevance gate + tail cut.
 */
export async function browserRelatedPyq(
  question: string,
  k = 8,
  signal?: AbortSignal,
): Promise<BankHit[]> {
  const rows = await browserBankSearch(
    question,
    Math.max(k, 12),
    'OR',
    {},
    signal,
    true,
  )
  return relatedGate(
    question,
    rows,
    (r) => `${r.stem_text} ${r.solution_text} ${r.subject} ${r.chapter} ${r.topic}`,
    k,
  )
}

/** Daily Challenge picked in the browser from the bank-meta map. */
export async function browserDailyChallenge(date: string, signal?: AbortSignal) {
  if (!browserDataEnabled()) throw new Error('browser data off')
  const rows = await loadBankMeta(signal)
  const payload = generateDaily(
    date,
    rows.map((r) => ({
      qid: r.qid,
      exam: r.exam,
      year: r.year,
      subject: r.subject,
      chapter: r.chapter,
      topic: r.topic,
      topicId: r.topicId,
      type: r.type,
      marks: r.marks,
      negMarks: r.negMarks,
      gapFlags: r.gapFlags,
      unscored: r.unscored,
    })),
  )
  if (payload.count !== payload.target) {
    throw new Error('daily challenge incomplete in browser')
  }
  return payload
}

// --- teacher tool execution in the browser --------------------------------

export interface SearchToolRequest {
  tool: string
  args: Record<string, unknown>
}

export interface SearchEvidence {
  passages: PassageHit[]
  diagrams: BrowserDiagram[]
  pyq: Record<string, unknown>[]
}

function bankQuestionShape(row: BankHit): Record<string, unknown> {
  return {
    qid: row.qid,
    exam: row.exam,
    year: row.year,
    subject: row.subject,
    chapter: row.chapter,
    topic: row.topic,
    type: row.type,
    stem_text: row.stem_text,
    solution_text: row.solution_text,
    has_image: Boolean(row.has_image),
    score: row.score,
  }
}

/**
 * Run the agent teacher's search tools here, in the student's
 * browser. Returns evidence in the server's harvest shape; the server
 * still grades it through the relevance floor before teaching.
 */
export async function runSearchTools(
  requests: SearchToolRequest[],
  signal?: AbortSignal,
): Promise<SearchEvidence> {
  const passages: PassageHit[] = []
  const diagrams: BrowserDiagram[] = []
  const pyq: Record<string, unknown>[] = []
  const seenPassage = new Set<string>()
  const seenQid = new Set<string>()
  const addPassages = (hits: PassageHit[]) => {
    for (const h of hits) {
      const key = `${h.file}\0${h.page}`
      if (!seenPassage.has(key)) {
        seenPassage.add(key)
        passages.push(h)
      }
    }
  }
  const addPyq = (rows: BankHit[]) => {
    for (const row of rows) {
      if (!seenQid.has(row.qid)) {
        seenQid.add(row.qid)
        pyq.push(bankQuestionShape(row))
      }
    }
  }
  for (const req of requests.slice(0, 6)) {
    const args = req.args ?? {}
    const query = String(args.query ?? args.question ?? '')
    const k = Math.max(1, Math.min(12, Number(args.k) || 5))
    if (req.tool === 'search_notes' && query) {
      // Same GuruRank shape as student search: Candidate A top-30
      // pool only when the model is ready, rerank inside the 800 ms
      // budget, slice to what was asked; otherwise exactly today's
      // direct search (synonyms + phrase anchors). Any rerank
      // failure keeps the Candidate A order untouched.
      const want = Math.min(48, Math.max(k, 5))
      if (guruRankReady()) {
        await ensureIndex('notes', signal)
        const pool = await rpc<PassageHit[]>('notesCandA', [
          query,
          Math.max(GURURANK_POOL, want),
          'notes',
        ])
        scheduleGuruRank()
        const { hits } = await maybeRerank(query, pool)
        const passages = hits.slice(0, want)
        addPassages(passages)
        diagrams.push(
          ...(await resolveDiagramUrls(
            await rpc<BrowserDiagram[]>('diagrams', [passages, want]),
            signal,
          )),
        )
      } else {
        const out = await browserNotesDirect(query, want, signal)
        scheduleGuruRank()
        addPassages(out.passages)
        diagrams.push(...out.diagrams)
      }
    } else if (req.tool === 'search_pyq_bank') {
      const qid = String(args.qid ?? '')
      if (qid) {
        const body = (await browserDrillQuestion(qid, signal)) as unknown as Record<string, unknown>
        if (body && !seenQid.has(qid)) {
          seenQid.add(qid)
          pyq.push(body)
        }
      } else if (query) {
        addPyq(
          await browserBankSearch(query, Math.min(8, k), 'OR', {
            subject: args.subject ? String(args.subject) : undefined,
            exam: args.exam ? String(args.exam) : undefined,
            chapter: args.chapter ? String(args.chapter) : undefined,
            type: args.qtype ? String(args.qtype) : undefined,
            year: args.year ? Number(args.year) : undefined,
          }, signal),
        )
      }
    } else if (req.tool === 'find_similar_pyqs' && query) {
      addPyq(await browserRelatedPyq(query, k, signal))
    } else if (req.tool === 'make_practice_set') {
      const qids = Array.isArray(args.qids) ? args.qids.map(String).slice(0, 12) : []
      if (qids.length) {
        for (const qid of qids) {
          if (seenQid.has(qid)) continue
          const body = (await browserDrillQuestion(qid, signal)) as unknown as Record<string, unknown>
          if (body) {
            seenQid.add(qid)
            pyq.push(body)
          }
        }
      } else if (query) {
        addPyq(await browserBankSearch(query, k, 'OR', {}, signal))
      }
    }
  }
  return { passages, diagrams, pyq }
}
