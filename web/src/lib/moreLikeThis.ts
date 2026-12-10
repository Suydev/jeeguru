/**
 * "5 more like this" — a deterministic bank query, never a model call.
 *
 * One source question in, up to five sibling qids out, selected by the live
 * drill API over stored bank tags: same chapter + topic, same difficulty band,
 * source qid excluded, scored records only.  The queue is handed to the
 * existing PYQ Practice dialog through a window event.
 */

export const MORE_LIKE_THIS_EVENT = 'jeeguru:more-like-this'
export const MORE_LIKE_THIS_SIZE = 5

export interface MoreLikeThisSource {
  qid: string
  chapter?: string | null
  topic?: string | null
  difficulty?: string | null
  subject?: string | null
}

export interface QueuedQuestion {
  qid: string
  exam?: string
  year?: number
  paperTitle?: string | null
  subject?: string | null
  chapter?: string | null
  topic?: string | null
  difficulty?: string | null
  type?: string | null
  stemText?: string
  options?: { id: string; text: string; textPlain?: string }[]
  answer?: string | null
  solutionText?: string | null
}

export interface MoreLikeThisQueue {
  source: MoreLikeThisSource
  /** How the pool was narrowed (shown to the student). */
  basis: string
  /** True sibling count in the bank before the five-question cap. */
  available: number
  questions: QueuedQuestion[]
}

interface DrillRow {
  qid: string
  chapter?: string | null
  topic?: string | null
  difficulty?: string | null
}

interface DrillResponse {
  total?: number
  available?: number
  questions?: DrillRow[]
}

function buildParams(
  source: MoreLikeThisSource,
  withDifficulty: boolean,
  withTopic: boolean,
): string {
  const q = new URLSearchParams()
  q.set('mode', 'chapter')
  if (source.chapter) q.set('chapter', source.chapter)
  if (source.subject) q.set('subject', source.subject)
  if (withTopic && source.topic) q.set('topic', source.topic)
  if (withDifficulty && source.difficulty) q.set('difficulty', source.difficulty)
  q.set('excludeQid', source.qid)
  q.set('order', 'recent')
  q.set('limit', String(MORE_LIKE_THIS_SIZE))
  return q.toString()
}

async function fetchDrill(
  query: string,
  signal?: AbortSignal,
): Promise<DrillResponse> {
  const res = await fetch(`/api/pyq/drill?${query}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`drill query failed (${res.status})`)
  return (await res.json()) as DrillResponse
}

async function fetchQuestion(
  qid: string,
  signal?: AbortSignal,
): Promise<QueuedQuestion | null> {
  const res = await fetch(`/api/pyq/question/${encodeURIComponent(qid)}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!res.ok) return null
  return (await res.json()) as QueuedQuestion
}

/**
 * Build a queue of up to 5 siblings for one source question.
 *
 * Difficulty comes from the bank's own `difficulty` column.  When the source
 * carries no difficulty, the band is dropped and the set falls back to
 * same chapter + topic, most-recent-first — never year/exam proximity.
 * `basis` records which path produced the set so the brief can be verified.
 */
export async function buildMoreLikeThis(
  source: MoreLikeThisSource,
  signal?: AbortSignal,
): Promise<MoreLikeThisQueue> {
  const hasDifficulty = Boolean((source.difficulty ?? '').trim())
  const hasTopic = Boolean((source.topic ?? '').trim())

  const basis = hasDifficulty
    ? 'same chapter + topic, same difficulty'
    : 'same chapter + topic, most recent first (no difficulty on this record)'

  const data = await fetchDrill(
    buildParams(source, hasDifficulty, hasTopic),
    signal,
  )
  const rows = data.questions ?? []
  const available = data.available ?? rows.length

  // Deduplicate (the API excludes the source qid, but guard against races).
  const seen = new Set<string>([source.qid])
  const picked: string[] = []
  for (const row of rows) {
    if (!row.qid || seen.has(row.qid)) continue
    seen.add(row.qid)
    picked.push(row.qid)
    if (picked.length >= MORE_LIKE_THIS_SIZE) break
  }

  const loaded = await Promise.all(
    picked.map((qid) => fetchQuestion(qid, signal)),
  )
  const questions = loaded.filter((q): q is QueuedQuestion => q !== null)

  return { source, basis, available, questions }
}

/** Open a queue in the Practice dialog (the existing solving flow). */
export function openMoreLikeThis(queue: MoreLikeThisQueue): void {
  window.dispatchEvent(
    new CustomEvent<MoreLikeThisQueue>(MORE_LIKE_THIS_EVENT, { detail: queue }),
  )
}
