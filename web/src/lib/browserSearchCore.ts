/**
 * Browser search core (Slice 3): the pure ranking rules, ported 1:1
 * from the server (jeeguru/retrieve.py, jeeguru/semantic.py,
 * jeeguru/pyq_bank.py, jeeguru/daily_challenge.py) so browser results
 * rank identically. SQL execution lives in searchWorker.ts; this file
 * is shared by the worker, the client wrapper and the node tests.
 */

export interface PassageHit {
  rowid: number
  text: string
  topic: string
  subject: string
  file: string
  page: number
  score: number | null
  retrieval_source: string
  retrieval_strategy: string
  lexical_strategy?: string
  rrf_score?: number
  semantic_score?: number
  /** GuruRank model score, set only when the on-device rerank ran. */
  gururank_score?: number
}

const TOKEN_RE = /[A-Za-z0-9_\-\u0080-\u024F]+(?:\.\d+)?/g
const STOP_TERMS = new Set([
  'what', 'is', 'the', 'a', 'an', 'of', 'in', 'on', 'how', 'does', 'do',
  'explain', 'tell', 'me', 'and', 'to', 'for', 'with', 'why', 'when',
  'find', 'derive', 'prove', 'can', 'you',
])
/** semantic.py's larger stop list for query embedding. */
const SEMANTIC_STOP = new Set([
  ...STOP_TERMS, 'at', 'by', 'it', 'its', 'this', 'that', 'be', 'are',
  'as', 'from', 'not', 'or', 'if', 'so',
])

export function queryTerms(q: string): string[] {
  const raw = q.match(TOKEN_RE) ?? []
  let terms = raw
    .map((t) => t.toLowerCase())
    .filter((t) => !STOP_TERMS.has(t) && t.length > 1)
  if (!terms.length) terms = raw.map((t) => t.toLowerCase())
  return [...new Set(terms)]
}

export function lexicalTerms(text: string): Set<string> {
  return new Set((text.match(TOKEN_RE) ?? []).map((t) => t.toLowerCase()))
}

export function sanitizeQuery(q: string, operator: 'AND' | 'OR' = 'AND'): string {
  return queryTerms(q)
    .map((t) => `"${t.replaceAll('"', '""')}"`)
    .join(` ${operator} `)
}

export function semanticTokens(text: string): string[] {
  return (text.match(TOKEN_RE) ?? [])
    .map((t) => t.toLowerCase())
    .filter((t) => t.length > 1 && !SEMANTIC_STOP.has(t))
}

/** Minimum token span covering all terms (retrieve._min_term_span). */
export function minTermSpan(text: string, terms: Set<string>): number | null {
  const toks = (text.match(TOKEN_RE) ?? []).map((t) => t.toLowerCase())
  const need = new Set([...terms].filter((t) => toks.includes(t)))
  if (need.size < terms.size) return null
  let best: number | null = null
  const last = new Map<string, number>()
  toks.forEach((tok, i) => {
    if (!need.has(tok)) return
    last.set(tok, i)
    if (last.size === need.size) {
      const span = i - Math.min(...last.values())
      if (best === null || span < best) best = span
    }
  })
  return best
}

export const HYBRID_RRF_K = 60
export const HYBRID_POOL = 32
export const TOPIC_GUESS_SCORE = -9.0

/**
 * RRF fusion of the FTS list with the LSA cosine ranking — exact port
 * of retrieve._blend_semantic's merge (the worker supplies the
 * semantic-only rows it fetched by rowid).
 */
export function blendSemantic(
  ftsHits: PassageHit[],
  semScores: Map<number, number>,
  semanticOnlyRows: PassageHit[],
  k: number,
): PassageHit[] {
  if (!semScores.size) return ftsHits
  const topSem = [...semScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(HYBRID_POOL, k))
  const semRank = new Map(topSem.map(([rid], i) => [rid, i]))
  const semScore = new Map(topSem)
  const byRowid = new Map<number, PassageHit>()
  for (const hit of ftsHits) byRowid.set(hit.rowid, { ...hit })
  const ftsRank = new Map([...byRowid.keys()].map((rid, i) => [rid, i]))
  for (const row of semanticOnlyRows) {
    if (!byRowid.has(row.rowid) && semRank.has(row.rowid)) {
      byRowid.set(row.rowid, {
        ...row,
        score: null,
        retrieval_source: 'semantic',
        retrieval_strategy: 'cosine',
      })
    }
  }
  const fused: PassageHit[] = []
  for (const [rowid, hit] of byRowid) {
    let rrf = 0
    const inFts = ftsRank.has(rowid)
    const inSem = semRank.has(rowid)
    if (inFts) rrf += 1 / (HYBRID_RRF_K + ftsRank.get(rowid)! + 1)
    if (inSem) rrf += 1 / (HYBRID_RRF_K + semRank.get(rowid)! + 1)
    hit.rrf_score = rrf
    if (inSem) hit.semantic_score = semScore.get(rowid)
    if (inFts && inSem) {
      hit.retrieval_source = 'hybrid'
      hit.retrieval_strategy = 'fused'
    } else if (
      inSem &&
      hit.retrieval_source !== 'fts' &&
      hit.retrieval_source !== 'hybrid'
    ) {
      hit.retrieval_source = 'semantic'
      hit.retrieval_strategy = 'cosine'
    }
    fused.push(hit)
  }
  fused.sort((a, b) => (b.rrf_score ?? 0) - (a.rrf_score ?? 0))
  return fused.slice(0, k)
}

/** Domain synonym expansion — port of advanced_retrieve.expand_query_domain. */
export const SYNONYM_TABLE: Record<string, string[]> = {
  'friction cone': ['static friction', 'limiting friction', 'angle of friction', 'cone of static friction', 'friction angle', 'μN', 'mu N'],
  'static friction': ['friction cone', 'limiting friction', 'angle of friction', 'limiting friction angle', 'μN', 'mu N'],
  'limiting friction': ['static friction', 'friction cone', 'f_max', 'fmax'],
  aod: ['application of derivatives'],
  'application of derivatives': ['aod', 'derivatives', 'differentiation', 'dy/dx'],
  shm: ['simple harmonic motion'],
  'simple harmonic motion': ['shm', 'harmonic motion', 'oscillation', 'simple harmonic'],
  com: ['centre of mass', 'center of mass', 'centre-of-mass'],
  'centre of mass': ['com', 'center of mass', 'momentum', 'centre'],
  i: ['moment of inertia', 'mo i'],
  'p&c': ['permutation and combination'],
  lcd: ['least common divisor'],
  auc: ['area under curve'],
  de: ['differential equation'],
  pyq: ['previous year question', 'jee advanced', 'jee main', 'past paper'],
  'jee main': ['jee-main', 'nta jee'],
  'jee advanced': ['jee-advanced', 'iit jee'],
  'work energy': ['work power energy', 'work-energy theorem'],
  'work power and energy': ['work energy', 'power', 'energy'],
  'rotational motion': ['rotation', 'angular momentum', 'moment of inertia'],
  'simple harmonic': ['simple harmonic motion', 'shm', 'oscillation'],
  gravitation: ['gravity', 'gravitational', 'g'],
  'current electricity': ['current electric', 'circuit', 'ohm', 'resistance'],
  'electromagnetic induction': ['emi', 'induction', 'faraday', 'lenz'],
  'ray optics': ['optics', 'refraction', 'reflection', 'lens', 'mirror'],
  'wave optics': ['diffraction', 'interference', 'polarisation', 'polarization'],
  'modern physics': ['photoelectric', 'bohr', 'radioactivity', 'nuclear'],
  semiconductor: ['diode', 'transistor', 'junction', 'p-n'],
  communication: ['modulation', 'signal', 'bandwidth'],
  'error analysis': ['least count', 'zero error', 'significant figures'],
  vernier: ['vernier calipers', 'vernier scale'],
  'screw gauge': ['micrometer', 'screw gauge', 'least count'],
  elasticity: ['youngs modulus', 'young modulus', 'stress', 'strain'],
  'surface tension': ['capillarity', 'angle of contact', 'excess pressure'],
  viscosity: ['poiseuille', 'stokes', 'terminal velocity'],
  fluid: ['fluid mechanics', 'bernoulli', 'continuity', 'pressure'],
  thermodynamics: ['heat', 'entropy', 'carnot', 'first law', 'second law'],
  'kinetic theory': ['gas laws', 'rms speed', 'maxwell'],
  oscillation: ['shm', 'damped', 'forced', 'resonance'],
  waves: ['wave motion', 'transverse', 'longitudinal', 'superposition'],
  electrostatics: ['coulomb', 'electric field', 'gauss', 'potential'],
  capacitance: ['capacitor', 'dielectric', 'energy stored'],
  current: ['current electricity', 'drift', 'mobility', 'resistivity'],
  'magnetic field': ['biot savart', 'ampere', 'lorentz', 'solenoid'],
  magnetism: ['magnetic moment', 'torque', 'hysteresis'],
  'alternating current': ['ac', 'rms', 'impedance', 'resonance'],
  'electromagnetic waves': ['em waves', 'spectrum', 'maxwell'],
  'dual nature': ['photoelectric', 'de broglie', 'compton', 'matter wave'],
  'atomic physics': ['bohr', 'spectrum', 'hydrogen', 'spectral'],
  nuclear: ['radioactivity', 'fission', 'fusion', 'half-life'],
  semiconductors: ['diode', 'transistor', 'logic gate', 'junction'],
  'communication systems': ['modulation', 'bandwidth', 'signal'],
}
const NOISE_TERMS = new Set(['jee', 'notes', 'physics', 'maths', 'question', 'answer', 'formula'])
const PRONOUN_I_CONTEXT = new Set([
  'can', 'could', 'should', 'would', 'do', 'does', 'did', 'if', 'when',
  'where', 'why', 'how', 'may', 'might', 'must', 'will', 'shall', 'let',
  'help', 'tell', 'show', 'explain', 'give', 'am', 'was', 'were',
])

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function synonymKeyMatches(query: string, key: string): boolean {
  if (key === 'i') {
    for (const m of query.matchAll(/(?<!\w)I(?!\w)/g)) {
      const before = query.slice(0, m.index).toLowerCase().match(/[a-z]+/g) ?? []
      if (!before.length || !PRONOUN_I_CONTEXT.has(before[before.length - 1])) return true
    }
    return false
  }
  if (key === 'de') return /(?<!\w)DE(?!\w)/.test(query)
  return new RegExp(`(?<!\\w)${escapeRe(key)}(?!\\w)`).test(query.toLowerCase())
}

export function expandQueryDomain(query: string): string[] {
  const extra: string[] = []
  for (const [key, syns] of Object.entries(SYNONYM_TABLE)) {
    if (!synonymKeyMatches(query, key)) continue
    for (const s of syns) {
      if (!NOISE_TERMS.has(s) && !extra.includes(s)) extra.push(s)
    }
  }
  return extra.length ? [query, `${query} ${extra.join(' ')}`] : [query]
}

/** related_pyq relevance gate over bank rows (retrieve.related_pyq). */
export function relatedGate<T extends { score?: number | null }>(
  question: string,
  rows: T[],
  searchable: (row: T) => string,
  limit: number,
): T[] {
  const terms = new Set(queryTerms(question))
  if (!terms.size || !rows.length) return []
  const required = terms.size >= 3 ? 2 : 1
  const lexical = rows.filter((row) => {
    const have = lexicalTerms(searchable(row))
    let overlap = 0
    for (const t of terms) if (have.has(t)) overlap++
    return overlap >= required
  })
  if (!lexical.length) return []
  lexical.sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
  const best = lexical[0].score
  let out = lexical
  if (typeof best === 'number' && best < 0) {
    out = lexical.filter(
      (r) => typeof r.score === 'number' && r.score <= best * 0.35,
    )
  }
  return out.slice(0, Math.max(1, limit))
}

// --- Daily Challenge (port of jeeguru/daily_challenge.py) ---------------

export interface DailyRow {
  qid: string
  exam: string
  year: number | null
  subject: string
  chapter: string
  topic: string
  topicId: string
  type: string
  marks: number | null
  negMarks: number | null
  gapFlags: string[]
  unscored: boolean
}

export function seedForDate(dateKey: string): number {
  let h = 0x811c9dc5
  for (const ch of dateKey) {
    h ^= ch.charCodeAt(0) & 0xff
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

export function mulberry32(seed: number): (n: number) => number {
  let state = seed >>> 0
  return (n: number) => {
    if (n <= 1) return 0
    state = (state + 0x6d2b79f5) >>> 0
    let z = state
    z = Math.imul(z ^ (z >>> 15), 1 | z) >>> 0
    z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) >>> 0
    z = (z ^ (z >>> 14)) >>> 0
    return z % n
  }
}

const SUBJECT_ORDER = ['physics', 'chemistry', 'mathematics']
const SUBJECT_QUOTA: Record<string, number> = {
  physics: 7,
  chemistry: 7,
  mathematics: 6,
}

export function generateDaily(dateKey: string, allRows: DailyRow[]) {
  const rows = allRows.filter(
    (r) => !r.unscored && r.year !== null && r.year >= 2013 && r.year <= 2026,
  )
  const subjectOf = (r: DailyRow) => r.subject.trim().toLowerCase()
  // topic frequency: scored rows, count desc, topicId asc
  const counts = new Map<string, { topicId: string; subject: string; topic: string; count: number }>()
  for (const r of rows) {
    const tid = r.topicId.trim()
    if (!tid) continue
    const key = `${tid}\0${subjectOf(r)}\0${r.topic.trim()}`
    const cur = counts.get(key) ?? { topicId: tid, subject: subjectOf(r), topic: r.topic.trim(), count: 0 }
    cur.count++
    counts.set(key, cur)
  }
  const ranked = [...counts.values()].sort(
    (a, b) => b.count - a.count || (a.topicId < b.topicId ? -1 : 1),
  )
  const byTopic = new Map<string, DailyRow[]>()
  for (const r of rows) {
    const tid = r.topicId.trim()
    if (!tid) continue
    const key = `${tid}\0${subjectOf(r)}`
    const bucket = byTopic.get(key) ?? []
    bucket.push(r)
    byTopic.set(key, bucket)
  }
  for (const bucket of byTopic.values()) {
    bucket.sort((a, b) => (a.qid < b.qid ? -1 : a.qid > b.qid ? 1 : 0))
  }
  const perSubject = new Map<string, typeof ranked>()
  for (const item of ranked) {
    const bucket = perSubject.get(item.subject) ?? []
    if (bucket.length < 24) bucket.push(item)
    perSubject.set(item.subject, bucket)
  }
  const below = mulberry32(seedForDate(dateKey))
  const picked: DailyRow[] = []
  const used = new Set<string>()
  const topicsUsed: string[] = []
  for (const subject of SUBJECT_ORDER) {
    const topics = perSubject.get(subject) ?? []
    const quota = SUBJECT_QUOTA[subject]
    let taken = 0
    let exhausted = false
    while (taken < quota && !exhausted) {
      exhausted = true
      for (const item of topics) {
        if (taken >= quota) break
        const pool = (byTopic.get(`${item.topicId}\0${item.subject}`) ?? []).filter(
          (r) => !used.has(r.qid),
        )
        if (!pool.length) continue
        const row = pool[below(pool.length)]
        used.add(row.qid)
        picked.push(row)
        topicsUsed.push(item.topicId)
        taken++
        exhausted = false
      }
    }
  }
  picked.sort((a, b) => {
    const ra = SUBJECT_ORDER.indexOf(subjectOf(a))
    const rb = SUBJECT_ORDER.indexOf(subjectOf(b))
    const ka = ra === -1 ? SUBJECT_ORDER.length : ra
    const kb = rb === -1 ? SUBJECT_ORDER.length : rb
    return ka - kb || (a.qid < b.qid ? -1 : a.qid > b.qid ? 1 : 0)
  })
  return {
    date: dateKey,
    seed: seedForDate(dateKey),
    durationMs: 30 * 60 * 1000,
    count: picked.length,
    target: 20,
    yearFrom: 2013,
    yearTo: 2026,
    topicsUsed: [...new Set(topicsUsed)].sort(),
    qids: picked.map((q) => q.qid),
    questions: picked.map((r) => ({
      qid: r.qid,
      exam: r.exam,
      year: r.year as number,
      subject: r.subject,
      chapter: r.chapter,
      topic: r.topic,
      type: r.type,
      marks: r.marks,
      negMarks: r.negMarks,
      gapFlags: r.gapFlags,
    })),
  }
}
