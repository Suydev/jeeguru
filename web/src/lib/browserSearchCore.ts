/**
 * Browser search core (Slice 3): the pure ranking rules, ported 1:1
 * from the server (jeeguru/retrieve.py, jeeguru/semantic.py,
 * jeeguru/pyq_bank.py, jeeguru/daily_challenge.py) so browser results
 * rank identically. SQL execution lives in searchWorker.ts; this file
 * is shared by the worker, the client wrapper and the node tests.
 * One measured exception: the Candidate A first search below, used
 * only as the GuruRank v2 pool (see its own header).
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


// --- Candidate A first search (GuruRank v2, measured 2026-12-11) -------
//
// The first search GuruRank v2 was measured on. Do not drift from it:
//   keyword list = cleaned question (English + Roman-Hinglish filler
//     dropped, formula symbols/constants turned into words, NO
//     Hinglish translation map — that measured worse), any-word (OR)
//     with prefix matching on terms of 5+ letters, deep 200, bm25
//   meaning list = today's LSA ranking of the RAW question, deep 200
//   merge = RRF k=60, keyword weight 1, meaning weight 0.5
//   pool handed to GuruRank = top 30 (gold page inside for 98/118,
//     English 77/96; reranked Hit@5 62/118, English 51-52/96)
// Tables below are the generic rules from the recall experiments
// (normalize.py), ported 1:1. This path runs ONLY when GuruRank is
// ready on the device: v2 is tuned for this pool and measured worse
// than v1 on the old pool-20, so the two must ship together. When
// the model is not ready, search is exactly today's hybrid above.

const CAND_A_EN_STOP = new Set(["a", "about", "again", "an", "and", "are", "as", "at", "be", "between", "by", "can", "derive", "do", "does", "during", "explain", "find", "for", "from", "he", "her", "his", "how", "i", "if", "in", "into", "is", "it", "its", "just", "me", "not", "now", "of", "on", "once", "only", "or", "over", "own", "prove", "same", "she", "should", "so", "tell", "than", "that", "the", "their", "then", "there", "they", "this", "to", "too", "under", "very", "we", "what", "when", "where", "which", "while", "who", "whom", "whose", "why", "with", "you"])
const CAND_A_HINGLISH_STOP = new Set(["aap", "aas", "aata", "aate", "aati", "aaya", "aayi", "agar", "andar", "apna", "apni", "aur", "baad", "bahar", "bahut", "bata", "bataiye", "batao", "bhi", "bina", "chahiye", "cheez", "cheezon", "dete", "di", "diya", "do", "ek", "gaya", "gaye", "gayi", "hai", "hain", "hamesha", "hi", "ho", "hoga", "hogi", "hota", "hote", "hoti", "hua", "hue", "hui", "hum", "huye", "in", "is", "isiliye", "iska", "iske", "iski", "isliye", "jab", "jata", "jate", "jati", "jaye", "jayega", "jayegi", "ka", "kab", "kabhi", "kahan", "kaise", "kam", "kar", "karke", "karne", "karo", "karta", "karte", "karti", "ke", "ki", "kis", "kisi", "kiske", "ko", "koi", "kuch", "kya", "kyu", "kyun", "kyunki", "lage", "lagta", "lagte", "lagti", "le", "lekin", "lena", "leta", "lete", "leti", "liye", "magar", "mat", "matlab", "me", "mein", "mera", "meri", "milega", "na", "nahi", "nahin", "ne", "neeche", "paas", "par", "payega", "pehle", "raha", "rahe", "rahega", "rahegi", "rahi", "sakta", "sakte", "sakti", "samjha", "samjhao", "samjhaye", "se", "sirf", "tab", "taraf", "tha", "the", "thi", "thoda", "thodi", "to", "tum", "un", "upar", "us", "uska", "uske", "uski", "wahi", "wala", "wale", "wali", "wo", "woh", "wohi", "ya", "ye", "yeh", "yehi", "zyada"])
const CAND_A_LATEX_WORDS: Record<string, string> = {
 "oint": "closed integral flux",
 "int": "integral",
 "iint": "integral",
 "frac": "fraction ratio",
 "dfrac": "fraction ratio",
 "tfrac": "fraction",
 "sqrt": "square root",
 "delta": "delta change",
 "Delta": "delta change",
 "varepsilon": "epsilon permittivity",
 "epsilon": "epsilon permittivity",
 "mu": "mu permeability micro",
 "omega": "omega angular frequency",
 "Omega": "ohm resistance",
 "lambda": "lambda wavelength",
 "Lambda": "lambda",
 "phi": "phi flux",
 "Phi": "phi flux magnetic",
 "rho": "rho density",
 "pi": "pi",
 "theta": "theta angle",
 "alpha": "alpha",
 "beta": "beta",
 "gamma": "gamma",
 "Gamma": "gamma",
 "sigma": "sigma",
 "tau": "tau torque time",
 "eta": "eta efficiency viscosity",
 "kappa": "kappa",
 "nu": "nu frequency",
 "psi": "psi",
 "chi": "chi",
 "xi": "xi",
 "zeta": "zeta",
 "vec": "vector",
 "hat": "unit vector",
 "cdot": "dot product",
 "times": "multiply product",
 "propto": "proportional",
 "infty": "infinity infinite",
 "log": "log logarithm",
 "ln": "ln natural logarithm",
 "sin": "sine sin",
 "cos": "cosine cos",
 "tan": "tangent tan",
 "cot": "cotangent",
 "sec": "secant",
 "cosec": "cosecant csc",
 "exp": "exponential",
 "lim": "limit",
 "sum": "sum series",
 "prod": "product",
 "partial": "partial derivative",
 "nabla": "gradient del",
 "approx": "approximately",
 "equiv": "equivalent",
 "neq": "not equal",
 "leq": "less equal",
 "geq": "greater equal",
 "rightarrow": "arrow reaction",
 "leftarrow": "arrow",
 "rightleftharpoons": "equilibrium reversible",
 "xrightarrow": "reaction arrow",
 "longrightarrow": "reaction arrow",
 "uparrow": "gas evolved",
 "downarrow": "precipitate",
 "oplus": "positive charge",
 "ominus": "negative charge",
 "circ": "degree standard",
 "degree": "degree",
 "text": "",
 "mathrm": "",
 "mathbf": "",
 "mathit": "",
 "left": "",
 "right": "",
 "quad": "",
 "qquad": "",
 "cdots": "series terms",
 "ldots": "series",
 "bar": "average mean",
 "dot": "rate derivative",
 "ddot": "acceleration",
 "enc": "enclosed",
 "cell": "cell",
 "net": "net total",
 "avg": "average",
 "rms": "rms root mean square",
 "max": "maximum",
 "min": "minimum",
 "eff": "effective",
 "eq": "equilibrium equivalent",
 "rxn": "reaction"
}
const CAND_A_SYMBOL_WORDS: Record<string, string> = {
 "ε": "epsilon permittivity",
 "µ": "mu micro",
 "μ": "mu permeability",
 "ω": "omega angular",
 "λ": "lambda wavelength",
 "φ": "phi flux",
 "Φ": "phi flux",
 "ρ": "rho density",
 "π": "pi",
 "θ": "theta angle",
 "α": "alpha",
 "β": "beta",
 "γ": "gamma",
 "σ": "sigma",
 "τ": "tau",
 "η": "eta",
 "∆": "delta change",
 "Δ": "delta change",
 "δ": "delta",
 "∫": "integral",
 "∮": "closed integral flux",
 "√": "square root",
 "∞": "infinity",
 "∝": "proportional",
 "°": "degree",
 "→": "arrow reaction",
 "⇌": "equilibrium reversible",
 "×": "multiply",
 "·": "dot",
 "²": "square squared",
 "³": "cube cubed",
 "½": "half",
 "Ω": "ohm resistance",
 "ν": "nu frequency",
 "ψ": "psi",
 "Å": "angstrom",
 "≡": "equivalent",
 "≈": "approximately"
}
const CAND_A_CONSTANTS: Record<string, string> = {
 "13.6": "hydrogen ground state energy ev",
 "0.059": "nernst equation log factor",
 "0.0591": "nernst equation",
 "8.314": "gas constant joule",
 "0.0821": "gas constant litre atm",
 "0.082": "gas constant litre atm",
 "9.8": "gravity acceleration",
 "9.81": "gravity acceleration",
 "6.626": "planck constant",
 "6.022": "avogadro number mole",
 "1.38": "boltzmann constant",
 "96500": "faraday constant",
 "96485": "faraday constant",
 "22.4": "molar volume gas stp",
 "0.693": "ln 2 half life",
 "2.303": "log conversion ln",
 "273": "kelvin absolute zero",
 "1.6": "electron charge",
 "3.0": "speed light",
 "0.6931": "ln 2",
 "4.18": "calorie joule heat",
 "1.008": "hydrogen atomic mass",
 "12.01": "carbon atomic mass",
 "16.00": "oxygen atomic mass",
 "0.529": "bohr radius angstrom",
 "2.18": "hydrogen energy rydberg",
 "5.67": "stefan boltzmann radiation",
 "6.67": "gravitational constant",
 "9.1": "electron mass",
 "1.67": "proton neutron mass",
 "8.85": "permittivity free space epsilon",
 "4pi": "permeability free space mu",
 "1.44": "coulomb constant ev nm"
}
const CAND_A_ABBREV: Record<string, string> = {
 "enc": "enclosed",
 "cell": "cell electrode",
 "net": "net total",
 "avg": "average mean",
 "rms": "root mean square",
 "max": "maximum",
 "min": "minimum",
 "eff": "effective efficiency",
 "eq": "equilibrium",
 "rxn": "reaction",
 "sol": "solution",
 "aq": "aqueous solution",
 "atm": "atmosphere pressure",
 "ev": "electron volt energy",
 "ph": "ph acid",
 "poh": "poh base",
 "emf": "electromotive force voltage",
 "ac": "alternating current",
 "dc": "direct current",
 "shg": "simple harmonic",
 "shm": "simple harmonic motion"
}

export const CANDIDATE_A_DEPTH = 200
export const CANDIDATE_A_LSA_WEIGHT = 0.5

const CAND_A_TOKEN_RE = /[A-Za-z0-9]+(?:\.\d+)?/g

function candAFormulaWords(text: string): string {
  const extra: string[] = []
  for (const m of text.matchAll(/\\([A-Za-z]+)/g)) {
    const cmd = m[1]
    const w = CAND_A_LATEX_WORDS[cmd] ?? CAND_A_LATEX_WORDS[cmd.toLowerCase()]
    if (w) extra.push(w)
    else if (cmd.length > 2) extra.push(cmd.toLowerCase())
  }
  for (const [ch, w] of Object.entries(CAND_A_SYMBOL_WORDS)) {
    if (text.includes(ch)) extra.push(w)
  }
  if (/(varepsilon|epsilon|ε)\s*_?\s*\{?0/.test(text)) {
    extra.push('permittivity free space')
  }
  if (/(mu|μ|µ)\s*_?\s*\{?0/.test(text)) {
    extra.push('permeability free space')
  }
  for (const tok of text.match(CAND_A_TOKEN_RE) ?? []) {
    if (CAND_A_CONSTANTS[tok]) extra.push(CAND_A_CONSTANTS[tok])
    const low = tok.toLowerCase()
    if (CAND_A_ABBREV[low]) extra.push(CAND_A_ABBREV[low])
  }
  const patterns: [RegExp, string][] = [
    [/\bpH\b/, 'ph acid hydrogen ion'],
    [/\bpOH\b/, 'poh base'],
    [/\bK_?p\b/, 'equilibrium pressure kp'],
    [/\bK_?c\b/, 'equilibrium concentration kc'],
  ]
  for (const [pat, w] of patterns) {
    if (pat.test(text)) extra.push(w)
  }
  return extra.join(' ')
}

/** Cleaned Candidate A keyword terms, deduped, order kept. */
export function candidateATerms(question: string): string[] {
  const kept: string[] = []
  for (const t of question.match(CAND_A_TOKEN_RE) ?? []) {
    const low = t.toLowerCase()
    if (CAND_A_EN_STOP.has(low) || CAND_A_HINGLISH_STOP.has(low)) continue
    if (low.length === 1 && !/\d/.test(low)) continue
    kept.push(low)
  }
  const cleaned = [...kept, candAFormulaWords(question)].join(' ')
  const terms: string[] = []
  for (const t of cleaned.toLowerCase().match(CAND_A_TOKEN_RE) ?? []) {
    if (t.length === 1 && !/\d/.test(t)) continue
    if (!terms.includes(t)) terms.push(t)
  }
  return terms
}

/** FTS5 any-word query: quoted terms, prefix match at 5+ letters. */
export function candidateAFtsQuery(question: string): string {
  return candidateATerms(question)
    .map((t) => (t.length >= 5 ? `"${t}"*` : `"${t}"`))
    .join(' OR ')
}

// --- Similar-PYQ first search (measured 2026-12-11) --------------------
//
// find_similar_pyqs used plain query terms (formula symbols dropped,
// filler kept) at bank weights 8/2/1/1/1. On the frozen 300-question
// similar-PYQ set (gold = same topic, self excluded) the returned
// gate@8 held gold for 247/300. Candidate A terms (formula symbols
// and constants turned into words, filler dropped), exact-match
// (no prefix — prefix was not in the measurement and widens the
// bank scan), first 16 terms, with chapter/topic fields weighted 2
// instead of 1 (the rich-name lever: name fields count more, like
// rich sheet text), measured 258/300 (Physics 92, Chemistry 89,
// Maths 77; pool@30 unchanged at 281/300, Maths +3). The 16-term
// cap also bounds the FTS scan on the student's phone. Subject
// guessing was measured and rejected here: a guessed-subject filter
// dropped gate@8 to 250/300 and a reserve changed nothing, so no
// subject handling ships. Notes/teacher pools were already at
// 200/200 and 198/200 gold@30 (keyword list alone, same frozen
// set), so the notes Candidate A path is untouched. Student bank
// search and search_pyq_bank keep plain terms + 8/2/1/1/1 parity.

export const SIMILAR_TERM_CAP = 16
/** bm25 weights for questions_fts (stem, solution, subject, chapter, topic). */
export const SIMILAR_BANK_WEIGHTS = '8, 2, 1, 2, 2'

/** Similar-PYQ FTS query: Candidate A terms, exact, capped. */
export function similarPyqFtsQuery(question: string): string {
  return candidateATerms(question)
    .slice(0, SIMILAR_TERM_CAP)
    .map((t) => `"${t.replaceAll('"', '""')}"`)
    .join(' OR ')
}

/**
 * Candidate A merge: RRF k=60 over the deep keyword list (weight 1)
 * and the deep LSA list (weight 0.5). The worker supplies both deep
 * lists (keyword hits in bm25 order; LSA scores for every row, cut
 * to the deep 200 here) plus rows for LSA-only hits. Ties keep
 * keyword-first insertion order, matching the measurement's stable
 * sort. Returns the top k (the GuruRank pool, 30).
 */
export function blendCandidateA(
  ftsHits: PassageHit[],
  semScores: Map<number, number>,
  semanticOnlyRows: PassageHit[],
  k: number,
): PassageHit[] {
  const topSem = [...semScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, CANDIDATE_A_DEPTH)
  const semRank = new Map(topSem.map(([rid], i) => [rid, i]))
  const semScore = new Map(topSem)
  const byRowid = new Map<number, PassageHit>()
  for (const hit of ftsHits.slice(0, CANDIDATE_A_DEPTH)) {
    byRowid.set(hit.rowid, { ...hit })
  }
  const ftsRank = new Map([...byRowid.keys()].map((rid, i) => [rid, i]))
  // LSA-only rows enter in LSA rank order, as in the measurement
  // (its score dict was built keyword list first, then LSA list).
  const extraByRowid = new Map(semanticOnlyRows.map((r) => [r.rowid, r]))
  for (const [rid] of topSem) {
    const row = extraByRowid.get(rid)
    if (row && !byRowid.has(rid)) {
      byRowid.set(rid, {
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
    if (inSem) {
      rrf += CANDIDATE_A_LSA_WEIGHT / (HYBRID_RRF_K + semRank.get(rowid)! + 1)
    }
    hit.rrf_score = rrf
    if (inSem) hit.semantic_score = semScore.get(rowid)
    if (inFts && inSem) {
      hit.retrieval_source = 'hybrid'
      hit.retrieval_strategy = 'candidate_a'
    } else if (inFts) {
      hit.retrieval_strategy = 'candidate_a'
    }
    fused.push(hit)
  }
  // Stable sort: equal RRF keeps insertion (keyword, then LSA) order.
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
