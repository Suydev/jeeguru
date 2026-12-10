/**
 * Revise Concept cards — the client half of POST /api/pyq/concept-card.
 * The server generates the card from the question, its worked solution and
 * notes excerpts, and validates it before sending; this parser re-checks
 * the shape defensively (the parseWalk pattern) so a malformed payload can
 * never reach the render layer. Status codes carry the honest states:
 * 501 = this server does not generate cards, anything else non-OK = the
 * generation failed this time — never a fake or empty card.
 */

import { loadProviderConfig, TEACHER_UNAVAILABLE, timeoutSignal } from './api.ts'
import { currentModelLabel, recordModelError } from './errorLog.ts'

export interface ConceptCard {
  qid: string
  title: string
  subject?: string
  chapter?: string
  topic?: string
  concept: string
  callout: { title: string; lines: string[] } | null
  asks: { pattern: string; move: string }[]
  remember: string[]
}

export class ConceptCardUnsupportedError extends Error {
  constructor() {
    super('This server does not generate concept cards yet.')
    this.name = 'ConceptCardUnsupportedError'
  }
}

export class ConceptCardFailedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConceptCardFailedError'
  }
}

/** The server's generic generation-failure wordings (jeeguru/concept_card.py
 *  via the route's 502) plus this module's own parse failure. From the
 *  student's seat all of them mean the same thing — the teacher could
 *  not produce the card this time — so they surface as the one polite
 *  line. Specific errors (unknown question, a record too damaged to
 *  teach from) are NOT in this set and keep their own wording. */
const GENERIC_CARD_FAILURES = new Set([
  'The card could not be generated this time.',
  'The card came back in a form JEE Guru could not read.',
])

function politeCardFailure(message: string): string {
  return GENERIC_CARD_FAILURES.has(message) ? TEACHER_UNAVAILABLE : message
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

function strings(v: unknown, limit: number): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
        .map((x) => x.trim()).slice(0, limit)
    : []
}

function record(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined
}

export function parseConceptCard(payload: unknown, fallbackQid: string): ConceptCard {
  const r = record(payload)
  if (!r) throw new ConceptCardFailedError('The card came back in a form JEE Guru could not read.')
  const title = str(r.title)
  const concept = str(r.concept)
  if (!title || !concept) {
    throw new ConceptCardFailedError('The card came back in a form JEE Guru could not read.')
  }
  const asks = (Array.isArray(r.asks) ? r.asks : [])
    .map((row) => {
      const rowRecord = record(row)
      const pattern = rowRecord && str(rowRecord.pattern)
      const move = rowRecord && str(rowRecord.move)
      return pattern && move ? { pattern, move } : null
    })
    .filter((row): row is { pattern: string; move: string } => row !== null)
    .slice(0, 5)
  const remember = strings(r.remember, 5)
  if (asks.length < 2 || remember.length < 2) {
    throw new ConceptCardFailedError('The card came back in a form JEE Guru could not read.')
  }
  const calloutRecord = record(r.callout)
  const calloutLines = calloutRecord ? strings(calloutRecord.lines, 4) : []
  return {
    qid: str(r.qid) ?? fallbackQid,
    title,
    subject: str(r.subject),
    chapter: str(r.chapter),
    topic: str(r.topic),
    concept,
    callout: calloutLines.length
      ? { title: (calloutRecord && str(calloutRecord.title)) || 'Key facts', lines: calloutLines }
      : null,
    asks,
    remember,
  }
}

export async function fetchConceptCard(
  qid: string,
  signal?: AbortSignal,
): Promise<ConceptCard> {
  // The server budgets a card generation at ~150 s; cap the wait at
  // 180 s so a stalled lane becomes this error state, not an endless
  // "Building your card…" that a phone tab eventually throws away.
  const timeout = timeoutSignal(180_000, signal)
  // Real-reason log (Settings → Error log), mirroring walkApi: record
  // what actually failed BEFORE it collapses into the friendly line —
  // a BYO provider failure now names the student's own provider there,
  // exactly like their ask and walk failures do. A caller abort (the
  // student navigated away) is not a failure and is not recorded.
  const logFailure = (message: string) => {
    recordModelError('Concept card', currentModelLabel(loadProviderConfig).model, message, {
      mode: 'concept-card',
    })
  }
  let response: Response
  try {
    response = await fetch('/api/pyq/concept-card', {
      method: 'POST',
      signal: timeout.signal,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      // The student's own (BYO) model, when one is set in Settings —
      // the same provider every other generation call carries, so the
      // card is written by their model, not the server lane.
      body: JSON.stringify({ qid, provider: loadProviderConfig() ?? undefined }),
    })
  } catch (error) {
    // A timeout and a dropped connection are the same event for the
    // student: the teacher did not answer.
    if (timeout.timedOut()) {
      logFailure('The concept card request timed out after 180 seconds.')
    } else if (!signal?.aborted) {
      logFailure(`Network error while asking for the concept card (${error instanceof Error && error.message ? error.message : 'connection dropped'}).`)
    }
    throw new ConceptCardFailedError(TEACHER_UNAVAILABLE)
  } finally {
    timeout.done()
  }
  if (response.status === 404 || response.status === 501) {
    throw new ConceptCardUnsupportedError()
  }
  if (!response.ok) {
    let message = TEACHER_UNAVAILABLE
    let rawError = ''
    try {
      const body = (await response.json()) as { error?: unknown }
      if (str(body.error)) {
        rawError = str(body.error) as string
        message = politeCardFailure(rawError)
      }
    } catch { /* keep the honest default message */ }
    logFailure(rawError ? `${rawError} (HTTP ${response.status})` : `Concept card request failed (HTTP ${response.status})`)
    throw new ConceptCardFailedError(message)
  }
  try {
    return parseConceptCard(await response.json(), qid)
  } catch (error) {
    if (error instanceof ConceptCardFailedError) {
      logFailure(error.message)
      throw new ConceptCardFailedError(politeCardFailure(error.message))
    }
    logFailure(`The concept card response could not be read (${error instanceof Error && error.message ? error.message : 'invalid response'}).`)
    throw new ConceptCardFailedError(TEACHER_UNAVAILABLE)
  }
}

/**
 * Offer a locally held card to the shared store (promotion). Cards a
 * student generated before the shared store existed live only in their
 * browser; the server re-validates the card against the real question
 * record and keeps the first good one per question. Fire-and-forget:
 * any failure simply leaves the local card as it was.
 */
export async function promoteConceptCard(card: ConceptCard): Promise<boolean> {
  try {
    const response = await fetch('/api/pyq/concept-card/promote', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ qid: card.qid, card }),
    })
    if (!response.ok) return false
    const body = (await response.json()) as { stored?: unknown }
    return body.stored === true
  } catch {
    return false
  }
}

/** Plain-text rendering of a card — the Doubt Deck answer body when a card
 *  is filed for revision. Kept inside the deck's answer cap by construction
 *  (the card fields are already capped server-side). */
export function conceptCardPlainText(card: ConceptCard): string {
  const lines: string[] = [card.concept]
  if (card.callout) {
    lines.push('', `${card.callout.title}:`, ...card.callout.lines)
  }
  lines.push('', 'How JEE asks it:')
  for (const row of card.asks) lines.push(`- ${row.pattern} -> ${row.move}`)
  lines.push('', 'Remember:')
  for (const item of card.remember) lines.push(`- ${item}`)
  return lines.join('\n')
}
