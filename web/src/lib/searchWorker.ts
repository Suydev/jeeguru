/**
 * Search worker (Slice 3): runs the published SQLite index pieces
 * (notes.db / bank.db from the GitHub data-site) inside a Web Worker
 * via the official SQLite WASM build, so notes + PYQ search compute
 * happens on the student's device, not on Vercel. The client wrapper
 * (browserSearch.ts) fetches each piece once, caches it on device and
 * hands the bytes here; queries then never touch the network.
 *
 * Ranking is a 1:1 port of the server: FTS5 bm25 (same weights),
 * AND-then-OR-only-on-empty, LSA cosine blend by RRF (k=60, pool 32),
 * topic-name fallback, domain synonyms + phrase anchors for the
 * teacher's search_notes (advanced "direct"). One measured
 * exception: notesCandidateA, the GuruRank v2 pool (see
 * browserSearchCore.ts) — used only when the model is ready.
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import {
  blendCandidateA,
  blendSemantic,
  candidateAFtsQuery,
  CANDIDATE_A_DEPTH,
  expandQueryDomain,
  lexicalTerms,
  minTermSpan,
  queryTerms,
  sanitizeQuery,
  semanticTokens,
  similarPyqFtsQuery,
  SIMILAR_BANK_WEIGHTS,
  TOPIC_GUESS_SCORE,
  type PassageHit,
} from './browserSearchCore'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

let sqlite3: AnyDb = null
const dbs: Record<string, AnyDb> = {}
let semantic: {
  col: Map<string, number>
  idf: Float32Array
  components: Float32Array
  dim: number
  vectors: Float32Array
  rowids: number[]
} | null = null
let semanticTried = false

async function init() {
  sqlite3 ??= await sqlite3InitModule()
  return sqlite3
}

function openDb(name: string, bytes: Uint8Array): AnyDb {
  const db = new sqlite3.oo1.DB()
  const p = sqlite3.wasm.allocFromTypedArray(bytes)
  const rc = sqlite3.capi.sqlite3_deserialize(
    db.pointer,
    'main',
    p,
    bytes.length,
    bytes.length,
    sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE |
      sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
  )
  if (rc !== 0) throw new Error(`index piece ${name} would not open (${rc})`)
  dbs[name] = db
  return db
}

function query(db: AnyDb, sql: string, bind: unknown[] = []): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = []
  db.exec({ sql, bind, rowMode: 'object', callback: (r: Record<string, unknown>) => rows.push({ ...r }) })
  return rows
}

// --- LSA meaning search (port of jeeguru/semantic.py) --------------------

function f16(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1
  const exp = (bits >> 10) & 0x1f
  const frac = bits & 0x3ff
  if (exp === 0) return sign * (frac / 1024) * 2 ** -14
  if (exp === 31) return frac ? NaN : sign * Infinity
  return sign * (1 + frac / 1024) * 2 ** (exp - 15)
}

function loadSemantic(db: AnyDb) {
  if (semanticTried) return semantic
  semanticTried = true
  try {
    const kv = new Map<string, Uint8Array>()
    for (const row of query(db, 'SELECT key, value FROM semantic_model')) {
      kv.set(String(row.key), row.value as Uint8Array)
    }
    const vocab = JSON.parse(new TextDecoder().decode(kv.get('vocab'))) as string[]
    const dim = JSON.parse(new TextDecoder().decode(kv.get('dim'))) as number
    const idfBytes = kv.get('idf')!
    const compBytes = kv.get('components')!
    const idf = new Float32Array(idfBytes.buffer, idfBytes.byteOffset, vocab.length)
    const components = new Float32Array(
      compBytes.buffer,
      compBytes.byteOffset,
      vocab.length * dim,
    )
    const vecRows = query(db, 'SELECT rowid, vec FROM semantic_vectors ORDER BY rowid')
    if (!vecRows.length) return null
    const vectors = new Float32Array(vecRows.length * dim)
    const rowids: number[] = []
    vecRows.forEach((row, i) => {
      rowids.push(Number(row.rowid))
      const vec = row.vec as Uint8Array
      const view = new DataView(vec.buffer, vec.byteOffset, vec.byteLength)
      for (let d = 0; d < dim; d++) {
        vectors[i * dim + d] = f16(view.getUint16(d * 2, true))
      }
    })
    semantic = {
      col: new Map(vocab.map((t, i) => [t, i])),
      idf,
      components,
      dim,
      vectors,
      rowids,
    }
  } catch {
    semantic = null
  }
  return semantic
}

function semanticScores(db: AnyDb, question: string): Map<number, number> {
  const model = loadSemantic(db)
  if (!model) return new Map()
  const counts = new Map<string, number>()
  for (const t of semanticTokens(question)) counts.set(t, (counts.get(t) ?? 0) + 1)
  const v = new Float32Array(model.col.size)
  let hit = false
  for (const [t, c] of counts) {
    const j = model.col.get(t)
    if (j !== undefined) {
      v[j] = (1 + Math.log(c)) * model.idf[j]
      hit = true
    }
  }
  if (!hit) return new Map()
  let norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1
  const q = new Float32Array(model.dim)
  for (let j = 0; j < v.length; j++) {
    if (!v[j]) continue
    const w = v[j] / norm
    for (let d = 0; d < model.dim; d++) q[d] += w * model.components[j * model.dim + d]
  }
  norm = Math.sqrt(q.reduce((s, x) => s + x * x, 0))
  if (!norm) return new Map()
  for (let d = 0; d < model.dim; d++) q[d] /= norm
  const out = new Map<number, number>()
  for (let i = 0; i < model.rowids.length; i++) {
    let dot = 0
    const base = i * model.dim
    for (let d = 0; d < model.dim; d++) dot += model.vectors[base + d] * q[d]
    out.set(model.rowids[i], dot)
  }
  return out
}

// --- notes search (port of retrieve.search) ------------------------------

function notesSearch(
  question: string,
  k: number,
  kind: string | null,
): PassageHit[] {
  const db = dbs.notes
  if (!db) throw new Error('notes index not loaded')
  const kindClause = kind ? ' AND f.kind = ?' : ''
  const kindParams = kind ? [kind] : []
  const terms = queryTerms(question)
  let hits: PassageHit[] = []
  if (terms.length) {
    const runFts = (operator: 'AND' | 'OR'): PassageHit[] =>
      query(
        db,
        `SELECT c.rowid AS rowid, c.text, c.topic, c.subject, c.file, c.page,
                bm25(chunks) AS score
           FROM chunks c JOIN files f ON c.file = f.file
          WHERE chunks MATCH ?${kindClause}
          ORDER BY score LIMIT ?`,
        [sanitizeQuery(question, operator), ...kindParams, k],
      ).map((r) => ({
        ...(r as unknown as PassageHit),
        retrieval_source: 'fts',
        retrieval_strategy: operator.toLowerCase(),
        lexical_strategy: operator.toLowerCase(),
      }))
    try {
      hits = runFts('AND')
      if (!hits.length && terms.length > 1) hits = runFts('OR')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/fts5: syntax error|unterminated string|unknown special query/.test(msg)) throw err
      hits = []
    }
  }
  // Hybrid LSA blend (shipped config has it on).
  let sem = semanticScores(db, question)
  if (sem.size && kind) {
    const allowed = new Set(
      query(
        db,
        'SELECT c.rowid AS rowid FROM chunks c JOIN files f ON c.file = f.file WHERE f.kind = ?',
        [kind],
      ).map((r) => Number(r.rowid)),
    )
    sem = new Map([...sem].filter(([rid]) => allowed.has(rid)))
  }
  if (sem.size) {
    const topIds = [...sem.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, Math.max(32, k))
      .map(([rid]) => rid)
    const have = new Set(hits.map((h) => h.rowid))
    const missing = topIds.filter((rid) => !have.has(rid))
    let extra: PassageHit[] = []
    if (missing.length) {
      extra = query(
        db,
        `SELECT c.rowid AS rowid, c.text, c.topic, c.subject, c.file, c.page
           FROM chunks c JOIN files f ON c.file = f.file
          WHERE c.rowid IN (${missing.map(() => '?').join(',')})${kindClause}`,
        [...missing, ...kindParams],
      ) as unknown as PassageHit[]
    }
    hits = blendSemantic(hits, sem, extra, k)
  }
  if (hits.length < 3) {
    const first = question.match(/[A-Za-z]{4,}/)?.[0]
    if (first) {
      const extra = query(
        db,
        `SELECT c.rowid AS rowid, c.text, c.topic, c.subject, c.file, c.page
           FROM chunks c JOIN files f ON c.file = f.file
          WHERE f.topic LIKE ?${kindClause} LIMIT ?`,
        [`%${first}%`, ...kindParams, k],
      ).map((r) => ({
        ...(r as unknown as PassageHit),
        score: TOPIC_GUESS_SCORE,
        retrieval_source: 'topic_guess',
        retrieval_strategy: 'topic_like',
      }))
      const seen = new Set(hits.map((h) => `${h.file}\0${h.page}`))
      hits = hits.concat(extra.filter((h) => !seen.has(`${h.file}\0${h.page}`)))
    }
  }
  return hits
}

/**
 * Candidate A first search: the pool GuruRank v2 was measured on.
 * Keyword list deep 200 (cleaned question, any-word + prefix), LSA
 * list deep 200 from the raw question at half weight, RRF k=60,
 * top k (30) out. Same kind filter and topic fallback as
 * notesSearch; no AND step, no synonyms, no anchors — those were
 * not in the measurement.
 */
function notesCandidateA(
  question: string,
  k: number,
  kind: string | null,
): PassageHit[] {
  const db = dbs.notes
  if (!db) throw new Error('notes index not loaded')
  const kindClause = kind ? ' AND f.kind = ?' : ''
  const kindParams = kind ? [kind] : []
  let hits: PassageHit[] = []
  const match = candidateAFtsQuery(question)
  if (match) {
    try {
      hits = query(
        db,
        `SELECT c.rowid AS rowid, c.text, c.topic, c.subject, c.file, c.page,
                bm25(chunks) AS score
           FROM chunks c JOIN files f ON c.file = f.file
          WHERE chunks MATCH ?${kindClause}
          ORDER BY score LIMIT ?`,
        [match, ...kindParams, CANDIDATE_A_DEPTH],
      ).map((r) => ({
        ...(r as unknown as PassageHit),
        retrieval_source: 'fts',
        retrieval_strategy: 'candidate_a',
        lexical_strategy: 'candidate_a',
      }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/fts5: syntax error|unterminated string|unknown special query/.test(msg)) throw err
      hits = []
    }
  }
  let sem = semanticScores(db, question)
  if (sem.size && kind) {
    const allowed = new Set(
      query(
        db,
        'SELECT c.rowid AS rowid FROM chunks c JOIN files f ON c.file = f.file WHERE f.kind = ?',
        [kind],
      ).map((r) => Number(r.rowid)),
    )
    sem = new Map([...sem].filter(([rid]) => allowed.has(rid)))
  }
  if (sem.size) {
    const topIds = [...sem.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, CANDIDATE_A_DEPTH)
      .map(([rid]) => rid)
    const have = new Set(hits.map((h) => h.rowid))
    const missing = topIds.filter((rid) => !have.has(rid))
    let extra: PassageHit[] = []
    if (missing.length) {
      extra = query(
        db,
        `SELECT c.rowid AS rowid, c.text, c.topic, c.subject, c.file, c.page
           FROM chunks c JOIN files f ON c.file = f.file
          WHERE c.rowid IN (${missing.map(() => '?').join(',')})${kindClause}`,
        [...missing, ...kindParams],
      ) as unknown as PassageHit[]
    }
    hits = blendCandidateA(hits, sem, extra, k)
  } else {
    hits = hits.slice(0, k)
  }
  if (hits.length < 3) {
    const first = question.match(/[A-Za-z]{4,}/)?.[0]
    if (first) {
      const extra = query(
        db,
        `SELECT c.rowid AS rowid, c.text, c.topic, c.subject, c.file, c.page
           FROM chunks c JOIN files f ON c.file = f.file
          WHERE f.topic LIKE ?${kindClause} LIMIT ?`,
        [`%${first}%`, ...kindParams, k],
      ).map((r) => ({
        ...(r as unknown as PassageHit),
        score: TOPIC_GUESS_SCORE,
        retrieval_source: 'topic_guess',
        retrieval_strategy: 'topic_like',
      }))
      const seen = new Set(hits.map((h) => `${h.file}\0${h.page}`))
      hits = hits.concat(extra.filter((h) => !seen.has(`${h.file}\0${h.page}`)))
    }
  }
  return hits
}

/** Teacher search_notes: advanced "direct" (synonyms + phrase anchors). */
function notesDirect(question: string, k: number, kind: string | null) {
  const terms = queryTerms(question)
  const anchors: PassageHit[] = []
  if (terms.length >= 4) {
    const perPair: { best: number; idx: number; admitted: PassageHit[] }[] = []
    for (let idx = 0; idx < terms.length - 1; idx++) {
      const a = terms[idx]
      const b = terms[idx + 1]
      const admitted: PassageHit[] = []
      for (const h of notesSearch(`${a} ${b}`, Math.max(k, 8), kind)) {
        const meta = lexicalTerms(`${h.file} ${h.topic}`)
        const span = minTermSpan(h.text, new Set([a, b]))
        if ((meta.has(a) && meta.has(b)) || (span !== null && span <= 4)) {
          admitted.push({ ...h })
        }
      }
      if (admitted.length) {
        const scores = admitted
          .map((h) => h.score)
          .filter((s): s is number => typeof s === 'number')
        perPair.push({ best: scores.length ? Math.min(...scores) : 0, idx, admitted })
      }
    }
    perPair.sort((x, y) => x.best - y.best || x.idx - y.idx)
    const seen = new Set<string>()
    const budget = Math.min(4, k)
    outer: for (const { admitted } of perPair) {
      for (const h of admitted) {
        const key = `${h.file}\0${h.page}`
        if (seen.has(key)) continue
        seen.add(key)
        anchors.push(h)
        if (anchors.length >= budget) break outer
      }
    }
  }
  const seen = new Set(anchors.map((h) => `${h.file}\0${h.page}`))
  const all: PassageHit[] = []
  for (const variant of expandQueryDomain(question)) {
    for (const h of notesSearch(variant, k, kind)) {
      const key = `${h.file}\0${h.page}`
      if (!seen.has(key)) {
        seen.add(key)
        all.push(h)
      }
    }
  }
  all.sort((a, b) => {
    const ma = a.score === null
    const mb = b.score === null
    if (ma !== mb) return ma ? 1 : -1
    if (!ma && a.score !== b.score) return (a.score ?? 0) - (b.score ?? 0)
    return a.file.localeCompare(b.file) || a.page - b.page
  })
  return [...anchors, ...all].slice(0, k)
}

function diagramsFor(hits: PassageHit[], limit: number) {
  const db = dbs.notes
  const out: { file: string; page: number; topic: string; path: string; url: string }[] = []
  for (const h of hits) {
    if (h.retrieval_source === 'topic_guess') continue
    const rows = query(
      db,
      'SELECT path, page FROM diagrams WHERE file = ? AND page = ? LIMIT 3',
      [h.file, h.page - 1],
    )
    for (const r of rows) {
      const path = String(r.path)
      out.push({
        file: h.file,
        page: Number(r.page) + 1,
        topic: h.topic ?? '',
        path,
        url: `https://suydev.github.io/jeeguru/dia/${path.split('/').pop()}`,
      })
      if (out.length >= limit) return out
    }
  }
  return out
}

// --- PYQ bank search (port of pyq_bank.search_questions) ------------------

export interface BankHit {
  rowid: number
  qid: string
  exam: string
  year: number | null
  subject: string
  chapter: string
  chapter_id: string
  topic: string
  topic_id: string
  type: string
  difficulty: string | null
  marks: number | null
  neg_marks: number | null
  has_image: number
  unscored: number
  score: number
  stem_text: string
  solution_text: string
}

function bankSearch(
  question: string,
  k: number,
  operator: 'AND' | 'OR',
  filters: Record<string, string | number | undefined> = {},
  similar = false,
): BankHit[] {
  const db = dbs.bank
  if (!db) throw new Error('bank index not loaded')
  // Similar-PYQ first search (measured 2026-12-11, see
  // browserSearchCore.ts): Candidate A exact terms capped at 16 and
  // chapter/topic weighted 2. An all-filler question produces no
  // Candidate A terms; fall back to the plain query so the surface
  // never returns less than today. Every other bank surface keeps
  // plain terms at weights 8/2/1/1/1 (server parity).
  const similarMatch = similar ? similarPyqFtsQuery(question) : ''
  const match = similarMatch || sanitizeQuery(question, operator)
  if (!match) return []
  const weights = similarMatch ? SIMILAR_BANK_WEIGHTS : '8, 2, 1, 1, 1'
  const clauses: string[] = []
  const params: unknown[] = [match]
  for (const col of ['year', 'subject', 'exam', 'chapter', 'type'] as const) {
    const v = filters[col]
    if (v !== undefined && v !== '') {
      clauses.push(` AND m.${col} = ?`)
      params.push(v)
    }
  }
  params.push(Math.max(1, Math.min(100, k)))
  return query(
    db,
    `SELECT m.rowid AS rowid, m.qid, m.exam, m.year, m.subject, m.chapter,
            m.chapter_id, m.topic, m.topic_id, m.type, m.difficulty,
            m.marks, m.neg_marks, m.has_image, m.unscored,
            bm25(questions_fts, ${weights}) AS score,
            questions_fts.stem_text AS stem_text,
            questions_fts.solution_text AS solution_text
       FROM questions_fts
       JOIN question_meta m ON m.rowid = questions_fts.rowid
      WHERE questions_fts MATCH ?${clauses.join('')}
      ORDER BY score LIMIT ?`,
    params,
  ) as unknown as BankHit[]
}

// --- RPC -------------------------------------------------------------------

interface RpcMessage {
  id: number
  method: string
  args: unknown[]
}

self.onmessage = async (ev: MessageEvent<RpcMessage>) => {
  const { id, method, args } = ev.data
  try {
    await init()
    let result: unknown
    switch (method) {
      case 'load':
        openDb(String(args[0]), new Uint8Array(args[1] as ArrayBuffer))
        result = true
        break
      case 'notes':
        result = notesSearch(String(args[0]), Number(args[1]), (args[2] as string) ?? null)
        break
      case 'notesCandA':
        result = notesCandidateA(String(args[0]), Number(args[1]), (args[2] as string) ?? null)
        break
      case 'notesDirect': {
        const hits = notesDirect(String(args[0]), Number(args[1]), (args[2] as string) ?? null)
        result = { passages: hits, diagrams: diagramsFor(hits, Number(args[1])) }
        break
      }
      case 'diagrams':
        result = diagramsFor(args[0] as PassageHit[], Number(args[1]))
        break
      case 'bank':
        result = bankSearch(
          String(args[0]),
          Number(args[1]),
          args[2] as 'AND' | 'OR',
          (args[3] as Record<string, string | number | undefined>) ?? {},
          Boolean(args[4]),
        )
        break
      default:
        throw new Error(`unknown search method ${method}`)
    }
    ;(self as unknown as Worker).postMessage({ id, ok: true, result })
  } catch (err) {
    ;(self as unknown as Worker).postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
