/**
 * GuruRank core: pure rules only (no network, no model, no browser
 * APIs), so node tests can prove them — same pattern as
 * browserSearchCore.ts.
 *
 * GuruRank in one line: the Candidate A first search (cleaned
 * keyword + meaning, already in the browser — see
 * browserSearchCore.ts) picks the best 30 passages; a small model
 * (Tiny, int8, ~4.5 MB) on the student's own device re-reads those
 * 30 against the question and nudges their order. It never replaces
 * first search, and any failure keeps the Candidate A order exactly
 * (see gururank.ts). When the model is not ready, search is today's
 * hybrid exactly — v2 measured worse than v1 on the old pool-20,
 * so v2 must only ever run on the Candidate A pool.
 *
 * MEASURED SHAPE — do not drift from it. The 2026-12-11 v2
 * measurement (118 questions, Candidate A top-30, gold inside for
 * 98/118) scored Hit@5 62/118, English 51-52/96 (three seeds all
 * 62; v1 in the same run 57/118, English 48/96), using exactly:
 *   passage text = topic + ". " + text[:1000], author/YouTube lines
 *                  stripped (passageText below)
 *   pair cap     = 192 tokens, longest side cut first (encodePair)
 *   fusion       = z-normalised model score
 *                  + 0.5 * 60 / (60 + Candidate A rank), rank 0-based
 *                  (fuseRerank below)
 * Changing any of these silently invalidates that measurement.
 */

export const GURURANK_POOL = 30
/** Fusion weight on the hybrid-rank term. Measured at 0.5; the sweep
 *  showed 0.3–1.0 all within noise, so the pre-chosen 0.5 stands. */
export const GURURANK_W = 0.5
/** Hard budget for one rerank, pool-ready to new-order-ready. Past
 *  this the student gets today's hybrid order. */
export const GURURANK_BUDGET_MS = 800
/** Passages scored per model run; small chunks let the worker check
 *  the clock between chunks and give up cleanly. */
export const GURURANK_CHUNK = 5
/** Token cap per (question + passage) pair — the measured value. */
export const GURURANK_MAX_TOKENS = 192

export interface Rerankable {
  gururank_score?: number
}

/**
 * Mix hybrid order with model scores, EXACTLY as measured:
 *   z = (score - mean) / (population std + 1e-9)
 *   fused = z + w * 60 / (60 + rank)      (rank = 0-based hybrid rank)
 * Highest fused first; ties keep hybrid order. All-equal scores give
 * z = 0 everywhere, so the rank term alone reproduces hybrid order.
 * Broken scores (wrong length, NaN, infinite) return the pool as-is.
 * Returns a NEW array; the input is never mutated, so the caller can
 * always fall back to it untouched.
 */
export function fuseRerank<T extends Rerankable>(
  pool: readonly T[],
  modelScores: readonly number[],
  w: number = GURURANK_W,
): T[] {
  if (pool.length !== modelScores.length || pool.length < 2) {
    return [...pool]
  }
  if (modelScores.some((s) => !Number.isFinite(s))) return [...pool]
  const n = modelScores.length
  const mean = modelScores.reduce((a, b) => a + b, 0) / n
  // Population std (divide by n), matching numpy's default in eval.
  const std = Math.sqrt(
    modelScores.reduce((a, s) => a + (s - mean) * (s - mean), 0) / n,
  )
  return pool
    .map((hit, i) => ({
      hit: { ...hit, gururank_score: modelScores[i] },
      i,
      fused: (modelScores[i] - mean) / (std + 1e-9) + w * (60 / (60 + i)),
    }))
    .sort((a, b) => b.fused - a.fused || a.i - b.i)
    .map((x) => x.hit)
}

/** The exact passage string the model was measured on. */
const STRIP_RE =
  /(AMBARISH SIR|https?:\/\/\S*youtube\S*|YOUTUBE\.COM\S*|@ambarishphysics|@thephysicsshelter)/gi

export function passageText(topic: string, text: string): string {
  return `${topic ?? ''}. ${(text ?? '').slice(0, 1000)}`.replace(STRIP_RE, '')
}

/**
 * Should this device even try downloading ~20 MB and scoring on
 * device? Cheap checks only — the real proof is the warm-up timing
 * in gururank.ts. Unknown values pass (many good phones hide these
 * numbers); clearly weak values fail: data-saver on, 2G/slow-2G,
 * under 2 GB device memory, or a single core.
 */
export function deviceLooksAble(env: {
  hardwareConcurrency?: number | null
  deviceMemoryGb?: number | null
  saveData?: boolean
  effectiveType?: string | null
}): boolean {
  if (env.saveData) return false
  if (env.effectiveType === 'slow-2g' || env.effectiveType === '2g') {
    return false
  }
  if (
    typeof env.deviceMemoryGb === 'number' &&
    env.deviceMemoryGb > 0 &&
    env.deviceMemoryGb < 2
  ) {
    return false
  }
  if (
    typeof env.hardwareConcurrency === 'number' &&
    env.hardwareConcurrency > 0 &&
    env.hardwareConcurrency < 2
  ) {
    return false
  }
  return true
}

// --- BERT WordPiece tokenizer (from tokenizer.json) -------------------
// A faithful port of the measurement harness's reader, so the browser
// feeds the model the same token ids the measurement did. A tokenizer
// mismatch would not error — it would silently score garbage — so the
// unit tests pin exact ids for fixed strings.

export interface WordPieceTokenizer {
  encodePair(
    question: string,
    passage: string,
    maxLen?: number,
  ): { inputIds: number[]; tokenTypeIds: number[] }
}

const CONTROL_RE = /[\p{Cc}\p{Cf}]/u
const ACCENT_RE = /\p{Mn}/u
const PUNCT_RE = /\p{P}/u
const EXTRA_PUNCT = new Set([...'$+<=>^`|~'])

export function makeWordPieceTokenizer(
  tokenizerJson: unknown,
): WordPieceTokenizer {
  const root = tokenizerJson as {
    model?: { vocab?: Record<string, number> }
    normalizer?: { lowercase?: boolean }
  }
  const rawVocab = root?.model?.vocab
  if (!rawVocab || typeof rawVocab !== 'object') {
    throw new Error('gururank tokenizer: vocab missing')
  }
  const vocab: Record<string, number> = rawVocab
  const unkId = vocab['[UNK]'] ?? 100
  const clsId = vocab['[CLS]'] ?? 101
  const sepId = vocab['[SEP]'] ?? 102
  const lower = root.normalizer?.lowercase ?? true

  function basicTokens(text: string): string[] {
    const cleaned = [...text]
      .filter((c) => !CONTROL_RE.test(c) || c === '\t' || c === '\n' || c === '\r')
      .join('')
    const out: string[] = []
    for (const rawTok of cleaned.split(/\s+/)) {
      if (!rawTok) continue
      let tok = rawTok
      if (lower) {
        tok = [...tok.toLowerCase().normalize('NFD')]
          .filter((c) => !ACCENT_RE.test(c))
          .join('')
      }
      let cur = ''
      for (const c of tok) {
        if (PUNCT_RE.test(c) || EXTRA_PUNCT.has(c)) {
          if (cur) out.push(cur)
          cur = ''
          out.push(c)
        } else {
          cur += c
        }
      }
      if (cur) out.push(cur)
    }
    return out
  }

  function wordPieces(word: string): number[] {
    const chars = [...word]
    if (chars.length > 100) return [unkId]
    const ids: number[] = []
    let start = 0
    while (start < chars.length) {
      let end = chars.length
      let found: number | undefined
      while (start < end) {
        const piece =
          (start > 0 ? '##' : '') + chars.slice(start, end).join('')
        found = vocab[piece]
        if (found !== undefined) break
        end--
      }
      if (found === undefined) return [unkId]
      ids.push(found)
      start = end
    }
    return ids
  }

  return {
    encodePair(question, passage, maxLen = GURURANK_MAX_TOKENS) {
      const a = basicTokens(question).flatMap(wordPieces)
      const b = basicTokens(passage).flatMap(wordPieces)
      // Longest-first truncation of the pair, as measured: keep
      // cutting the longer side until [CLS] a [SEP] b [SEP] fits.
      while (a.length + b.length + 3 > maxLen && (a.length || b.length)) {
        ;(a.length > b.length ? a : b).pop()
      }
      return {
        inputIds: [clsId, ...a, sepId, ...b, sepId],
        tokenTypeIds: [
          ...Array<number>(a.length + 2).fill(0),
          ...Array<number>(b.length + 1).fill(1),
        ],
      }
    },
  }
}
