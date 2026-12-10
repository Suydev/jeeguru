import type {
  BoardLine,
  BoardLineRole,
  CheckInGate,
  InteractiveSolutionWalkData,
  SolutionEvidenceChip,
  SolutionGate,
  SolutionStep,
  StuckDetour,
  WalkAttempt,
  WalkNotes,
  WalkReading,
  YourTurnGate,
} from '@/components/solution/types'
import { loadProviderConfig, TEACHER_UNAVAILABLE, timeoutSignal, type Passage } from '@/lib/api'
import { currentModelLabel, recordModelError } from '@/lib/errorLog'
import { parseFigureSpec } from '@/lib/figures/spec'
import type { WalkFigureSpec } from '@/components/solution/types'

export class WalkUnsupportedError extends Error {
  constructor() {
    super('This server does not generate step-by-step walks yet.')
    this.name = 'WalkUnsupportedError'
  }
}

export class WalkFailedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WalkFailedError'
  }
}

/** The connection dropped (or timed out) before the walk arrived.
 *  Not a verdict on the walk: the server keeps building it, so the
 *  caller reconnects and continues instead of failing the student. */
class WalkDroppedError extends WalkFailedError {
  constructor() {
    super(TEACHER_UNAVAILABLE)
    this.name = 'WalkDroppedError'
  }
}

export interface WalkRequest {
  question: string
  answer: string
  passages: Passage[]
  scope: 'notes' | 'notes-pyq'
  attempt?: WalkAttempt
  studentContext?: { nextQuestion?: string }
  /** Generation language: 'hi' asks for the bilingual (Hinglish) walk;
   *  anything else generates English-first. */
  language?: 'en' | 'hi'
  /** The bank question's real options, when the client knows them —
   *  they power the server's deterministic last-resort choice question. */
  options?: string[]
  correctAnswer?: string
  /** The bank question's own HTML, when the client knows it: the
   *  question panel renders its table (a match-the-lists question's
   *  content lives only in the HTML). Display-only — never sent to
   *  generation. */
  questionHtml?: string
}

const ROLES = new Set<BoardLineRole>([
  'given', 'find', 'derivation', 'correct', 'wrong', 'key-point',
])

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

function strings(v: unknown, limit = 12): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
        .map((x) => x.trim()).slice(0, limit)
    : []
}

function record(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? v as Record<string, unknown>
    : undefined
}

function parseLine(v: unknown, fallbackId: string): BoardLine | undefined {
  const r = record(v)
  if (!r) return
  const text = str(r.text)
  const tex = str(r.tex)
  if (!text && !tex) return
  const role = str(r.role) as BoardLineRole | undefined
  const line: BoardLine = {
    id: str(r.id) ?? fallbackId,
    role: role && ROLES.has(role) ? role : 'derivation',
  }
  if (text) line.text = text
  if (tex) line.tex = tex
  line.textHi = str(r.textHi ?? r.text_hi)
  line.narration = str(r.narration)
  line.narrationHi = str(r.narrationHi ?? r.narration_hi)
  line.referBackLineId = str(r.referBackLineId ?? r.refer_back_line_id)
  return line
}

function parseDiagram(v: unknown): SolutionStep['diagram'] {
  const r = record(v)
  const src = r && (str(r.src) ?? str(r.url))
  return src ? { src, caption: str(r?.caption) } : undefined
}

function parseConcepts(v: unknown, steps: SolutionStep[]): InteractiveSolutionWalkData['concepts'] {
  if (!Array.isArray(v)) return undefined
  const order = new Map(steps.map((step, i) => [step.id, i]))
  const out: Array<{ id: string; title: string; stepId: string }> = []
  const seen = new Set<string>()
  v.forEach((value, i) => {
    const r = record(value)
    const stepId = r && str(r.stepId ?? r.step_id)
    const title = r && str(r.title)
    if (!stepId || !title || !order.has(stepId) || seen.has(stepId)) return
    seen.add(stepId)
    out.push({ id: str(r?.id) ?? `c${i + 1}`, title, stepId })
  })
  out.sort((a, b) => (order.get(a.stepId) ?? 0) - (order.get(b.stepId) ?? 0))
  return out.length ? out : undefined
}

function parseStuck(v: unknown, lineIds: Set<string>): StuckDetour | undefined {
  const r = record(v)
  if (!r) return
  const title = str(r.title)
  const body = str(r.body)
  const lineId = str(r.lineId ?? r.line_id)
  if (!title || !body || !lineId || !lineIds.has(lineId)) return
  return {
    lineId,
    title,
    titleHi: str(r.titleHi ?? r.title_hi),
    body,
    bodyHi: str(r.bodyHi ?? r.body_hi),
  }
}

function parseGate(v: unknown): SolutionGate | undefined {
  const r = record(v)
  if (!r) return
  const type = str(r.type)
  const id = str(r.id)
  const prompt = str(r.prompt)
  if (!id || !prompt) return
  if (type === 'check-in') {
    const gate: CheckInGate = {
      id,
      type: 'check-in',
      prompt,
      promptHi: str(r.promptHi ?? r.prompt_hi),
    }
    return gate
  }
  if (type !== 'your-turn') return
  const options = strings(r.options, 5)
  const correctIndex = typeof r.correctIndex === 'number'
    ? r.correctIndex
    : typeof r.correct_index === 'number' ? r.correct_index : -1
  if (options.length < 2 || correctIndex < 0 || correctIndex >= options.length) return
  const gate: YourTurnGate = {
    id,
    type: 'your-turn',
    prompt,
    options,
    correctIndex,
    promptHi: str(r.promptHi ?? r.prompt_hi),
    hint: str(r.hint),
    hintHi: str(r.hintHi ?? r.hint_hi),
    wrongExplanation: str(r.wrongExplanation ?? r.wrong_explanation),
    wrongExplanationHi: str(r.wrongExplanationHi ?? r.wrong_explanation_hi),
    correctExplanation: str(r.correctExplanation ?? r.correct_explanation),
    correctExplanationHi: str(r.correctExplanationHi ?? r.correct_explanation_hi),
  }
  const optionsHi = strings(r.optionsHi ?? r.options_hi, 5)
  if (optionsHi.length === options.length) gate.optionsHi = optionsHi
  return gate
}

/** A section's figure spec (lib/figures): the strict spec parser
 *  decides whether it is well-formed; the walk's scheduling fields
 *  (line / show / new) ride along unvalidated — the QIS adapter
 *  clamps them against the section's real lines and groups. A spec
 *  that fails parsing is dropped whole: the walk plays in words. */
function parseFigure(v: unknown): WalkFigureSpec | undefined {
  const r = record(v)
  if (!r) return undefined
  // The core parser is strict about fields, so the walk's own
  // scheduling fields come off before it sees the spec.
  const { line: _line, show: _show, new: _new, ...specOnly } = r
  const parsed = parseFigureSpec(specOnly)
  if (!parsed.ok) return undefined
  const figure: WalkFigureSpec = { ...parsed.spec }
  const line = str(r?.line)
  if (line) figure.line = line
  if (Array.isArray(r?.show)) {
    const show = r.show.filter((g): g is string => typeof g === 'string')
    if (show.length) figure.show = show
  }
  if (r?.new === true) figure.new = true
  return figure
}

function parseSteps(v: unknown): SolutionStep[] {
  if (!Array.isArray(v)) return []
  const steps: SolutionStep[] = []
  v.slice(0, 16).forEach((value, stepIndex) => {
    const r = record(value)
    if (!r || !Array.isArray(r.lines)) return
    const id = str(r.id) ?? `s${stepIndex + 1}`
    const lines = r.lines
      .map((line, lineIndex) => parseLine(line, `${id}-l${lineIndex + 1}`))
      .filter((line): line is BoardLine => Boolean(line))
    if (!lines.length) return
    const lineIds = new Set(lines.map((line) => line.id))
    const step: SolutionStep = {
      id,
      lines,
      title: str(r.title),
      titleHi: str(r.titleHi ?? r.title_hi),
      diagram: parseDiagram(r.diagram),
      figure: parseFigure(r.figure),
      stuck: parseStuck(r.stuck, lineIds),
      gate: parseGate(r.gate),
    }
    steps.push(step)
  })
  const ids = new Set(steps.flatMap((step) => step.lines.map((line) => line.id)))
  steps.forEach((step) => step.lines.forEach((line) => {
    if (line.referBackLineId && !ids.has(line.referBackLineId)) {
      delete line.referBackLineId
    }
  }))
  return steps
}

function parseEvidence(v: unknown): SolutionEvidenceChip[] {
  if (!Array.isArray(v)) return []
  const out: SolutionEvidenceChip[] = []
  v.forEach((value) => {
    const r = record(value)
    const file = r && str(r.file)
    const page = r && typeof r.page === 'number' && Number.isFinite(r.page) ? r.page : undefined
    if (file && page !== undefined) out.push({ file, page })
  })
  return out
}

function parseReading(v: unknown): WalkReading | undefined {
  const r = record(v)
  if (!r || !Array.isArray(r.lines)) return undefined
  const lines = r.lines
    .map((line, i) => parseLine(line, `r-l${i + 1}`))
    .filter((line): line is BoardLine => Boolean(line))
  if (!lines.length) return undefined
  const reading: WalkReading = { lines }
  const diagram = parseDiagram(r.diagram)
  if (diagram) reading.diagram = diagram
  const figure = parseFigure(r.figure)
  if (figure) reading.figure = figure
  return reading
}

function parseNotes(v: unknown, evidence: SolutionEvidenceChip[], keyPoints: string[]): WalkNotes {
  const r = record(v)
  return {
    answer: str(r?.answer),
    method: str(r?.method),
    keyFormula: str(r?.keyFormula ?? r?.key_formula),
    keyPoints: strings(r?.keyPoints ?? r?.key_points, 8).length
      ? strings(r?.keyPoints ?? r?.key_points, 8) : keyPoints,
    evidence: parseEvidence(r?.evidence).length ? parseEvidence(r?.evidence) : evidence,
  }
}

export function parseWalk(payload: unknown, fallbackQuestion: string): InteractiveSolutionWalkData {
  const r = record(payload)
  if (!r) throw new WalkFailedError('The walk came back in a form JEE Guru could not read.')
  const steps = parseSteps(r.steps)
  if (!steps.length) throw new WalkFailedError('No usable steps were generated for this question.')
  const evidence = parseEvidence(r.evidence)
  const keyPoints = strings(r.keyPoints ?? r.key_points, 8)
  const openingRaw = record(r.opening)
  const attemptRaw = record(openingRaw?.attempt)
  const endingRaw = record(r.ending)
  const expected = typeof r.expectedSteps === 'number' ? r.expectedSteps
    : typeof r.expected_steps === 'number' ? r.expected_steps : undefined
  const truncated = Boolean(r.truncated) || (expected !== undefined && steps.length < expected)
  const walk: InteractiveSolutionWalkData = {
    schemaVersion: typeof r.schemaVersion === 'number' ? r.schemaVersion : 2,
    walkId: str(r.walkId ?? r.walk_id) ?? `walk-${Date.now().toString(36)}`,
    question: str(r.question) ?? fallbackQuestion,
    opening: {
      intro: str(openingRaw?.intro),
      introHi: str(openingRaw?.introHi ?? openingRaw?.intro_hi),
      attemptEcho: str(openingRaw?.attemptEcho ?? openingRaw?.attempt_echo),
      attempt: attemptRaw ? {
        markedAnswer: str(attemptRaw.markedAnswer ?? attemptRaw.marked_answer),
        correctAnswer: str(attemptRaw.correctAnswer ?? attemptRaw.correct_answer),
        correct: typeof attemptRaw.correct === 'boolean' ? attemptRaw.correct : undefined,
      } : undefined,
    },
    steps,
    concepts: parseConcepts(r.concepts, steps),
    reading: parseReading(r.reading),
    keyPoints,
    keyPointsHi: strings(r.keyPointsHi ?? r.key_points_hi, 8),
    insight: str(r.insight) ?? '',
    insightHi: str(r.insightHi ?? r.insight_hi),
    evidence,
    notes: parseNotes(r.notes, evidence, keyPoints),
    ending: {
      confidencePrompt: str(endingRaw?.confidencePrompt ?? endingRaw?.confidence_prompt) ?? 'How sure are you now?',
      nextQuestion: str(endingRaw?.nextQuestion ?? endingRaw?.next_question),
    },
    incomplete: truncated ? {
      message: str(r.truncatedMessage ?? r.truncated_message) ?? 'The walk stopped before the last step was written.',
      expectedSteps: expected,
    } : undefined,
  }
  const alternateRaw = Array.isArray(r.alternateSolutions) ? r.alternateSolutions : []
  const alternateSolutions = alternateRaw.flatMap((value, index) => {
    const item = record(value); const label = str(item?.label)
    if (!label) return []
    const alt: { id: string; label: string; steps?: SolutionStep[] } = {
      id: str(item?.id) ?? `alternate-${index + 1}`, label,
    }
    const altSteps = parseSteps(item?.steps)
    if (altSteps.length) alt.steps = altSteps
    return [alt]
  }).slice(0, 3)
  if (alternateSolutions.length) walk.alternateSolutions = alternateSolutions
  return walk
}

/** The server's generic generation-failure wordings (jeeguru/walk.py via
 *  the route's 502) plus this module's own parse failures. From the
 *  student's seat all of them mean the same thing — the teacher could
 *  not produce the walk this time — so they surface as the one polite
 *  line. Specific errors (no notes pages for the question, a rejected
 *  request) are NOT in this set and keep their own wording. */
const GENERIC_WALK_FAILURES = new Set([
  'The walk could not be generated this time.',
  'The walk came back in a form JEE Guru could not read.',
  'No usable steps were generated for this question.',
])

function politeWalkFailure(message: string): string {
  return GENERIC_WALK_FAILURES.has(message) ? TEACHER_UNAVAILABLE : message
}

/** Backstop mirror of the server's guarantee (jeeguru/walk.py): a walk
 *  that reaches the student always carries enough your-turn choice
 *  questions (at least ⌈steps÷3⌉, never fewer than 2, one inside the
 *  first three steps) and a reading section that writes the givens and
 *  the find target. The server enforces this before sending; if a walk
 *  ever arrives without it (an older deployment, a stale cache), the
 *  honest move is the same failure the server would have raised — never
 *  a silently gateless walk. Applied to freshly fetched walks only:
 *  walks stored by older versions keep opening as they were. */
export function assertWalkGuarantee(walk: InteractiveSolutionWalkData): void {
  const fail = () => {
    throw new WalkFailedError('No usable steps were generated for this question.')
  }
  const gateAt = walk.steps.map(
    (step) => (step.gate?.type === 'your-turn' ? 1 : 0) as number,
  )
  const gates = gateAt.reduce((a, b) => a + b, 0)
  const needed = Math.max(2, Math.ceil(walk.steps.length / 3))
  if (gates < needed) fail()
  const firstGate = gateAt.findIndex((g) => g === 1)
  if (firstGate < 0 || firstGate > 2) fail()
  const roles = new Set((walk.reading?.lines ?? []).map((line) => line.role))
  if (!roles.has('given') || !roles.has('find')) fail()
}

export interface FetchWalkOptions {
  signal?: AbortSignal
  /** Live generation-stage sentences while the walk is built
   *  ("Seeing your question…", "Planning the solution…", …). */
  onStatus?: (message: string) => void
}

async function fetchWalkOnce(
  req: WalkRequest,
  opts: FetchWalkOptions,
  reportDrop: (message: string) => void,
): Promise<InteractiveSolutionWalkData> {
  const signal = opts.signal
  // The server budgets a walk generation at ~150 s; cap the wait at
  // 180 s so a stalled lane becomes this error state, not an endless
  // "Building…" that a phone tab eventually throws away silently.
  const timeout = timeoutSignal(180_000, signal)
  // Real-reason log (Settings → Error log): record what actually
  // failed BEFORE it collapses into the friendly line below — the log
  // can tell a timeout from a dropped connection even though the
  // student sees one line for both. A caller abort (the student simply
  // navigated away) is not a failure and is not recorded.
  const logFailure = (message: string) => {
    recordModelError('Walk', currentModelLabel(loadProviderConfig).model, message, {
      mode: 'walk',
      questionLength: req.question.length,
    })
  }
  const checked = (payload: unknown): InteractiveSolutionWalkData => {
    const walk = parseWalk(payload, req.question)
    assertWalkGuarantee(walk)
    return walk
  }
  let response: Response
  try {
    response = await fetch('/api/solution-walk', {
      method: 'POST', signal: timeout.signal,
      headers: { 'content-type': 'application/json', accept: 'text/event-stream, application/json' },
      // Same provider resolution as the ask path (streamChat in lib/api):
      // the student's own model config rides along, so the walk generates
      // on the provider that just answered — not only the server lane.
      body: JSON.stringify({ ...req, provider: loadProviderConfig() ?? undefined }),
    })
  } catch (error) {
    // A timeout and a dropped connection are the same event for the
    // student: the teacher did not answer. (A caller abort lands here
    // too; the hook ignores results after unmount either way.)
    if (signal?.aborted) throw new WalkFailedError(TEACHER_UNAVAILABLE)
    reportDrop(timeout.timedOut()
      ? 'The walk request timed out after 180 seconds.'
      : `Network error while asking for the walk (${error instanceof Error && error.message ? error.message : 'connection dropped'}).`)
    throw new WalkDroppedError()
  }
  if (response.status === 404 || response.status === 501) {
    timeout.done()
    throw new WalkUnsupportedError()
  }
  if (!response.ok) {
    timeout.done()
    let message = response.status >= 500 ? TEACHER_UNAVAILABLE : 'The walk request was rejected.'
    let rawError = ''
    let rawDetail = ''
    try {
      const body = await response.json() as { error?: unknown; detail?: unknown }
      if (str(body.error)) {
        rawError = str(body.error) as string
        message = politeWalkFailure(rawError)
      }
      // The server's real provider error, when generation preserved it:
      // it belongs in the log (Settings → Error log), never on screen.
      if (str(body.detail)) rawDetail = str(body.detail) as string
    } catch { /* keep the honest status-based message */ }
    logFailure(rawDetail ? `${rawDetail} (HTTP ${response.status})`
      : rawError ? `${rawError} (HTTP ${response.status})`
      : `Walk request failed (HTTP ${response.status})`)
    throw new WalkFailedError(message)
  }
  const isStream = (response.headers.get('content-type') ?? '').includes('text/event-stream')
  if (!isStream || !response.body) {
    try {
      const walk = checked(await response.json())
      timeout.done()
      return walk
    } catch (error) {
      timeout.done()
      if (error instanceof WalkFailedError) {
        logFailure(error.message)
        throw new WalkFailedError(politeWalkFailure(error.message))
      }
      logFailure(`The walk response could not be read (${error instanceof Error && error.message ? error.message : 'invalid response'}).`)
      throw new WalkFailedError(TEACHER_UNAVAILABLE)
    }
  }
  // SSE: status events carry the real generation stages; the walk (or
  // the honest failure) arrives as its own event before `done`.
  let result: InteractiveSolutionWalkData | undefined
  let streamError: { message: string; detail?: string } | undefined
  try {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const handleBlock = (block: string) => {
      let event = 'message'
      const dataLines: string[] = []
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
      }
      if (!dataLines.length) return
      let data: Record<string, unknown>
      try { data = JSON.parse(dataLines.join('\n')) as Record<string, unknown> } catch { return }
      if (event === 'status') {
        const message = str(data.message)
        if (message) opts.onStatus?.(message)
      } else if (event === 'walk') {
        try { result = checked(data) } catch (error) {
          streamError = {
            message: error instanceof Error ? error.message : 'The walk came back in a form JEE Guru could not read.',
          }
        }
      } else if (event === 'error') {
        streamError = {
          message: str(data.message) ?? 'The walk could not be generated this time.',
          detail: str(data.detail),
        }
      }
    }
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
      let cut = buffer.indexOf('\n\n')
      while (cut >= 0) {
        handleBlock(buffer.slice(0, cut))
        buffer = buffer.slice(cut + 2)
        cut = buffer.indexOf('\n\n')
      }
    }
    if (buffer.trim()) handleBlock(buffer)
  } catch (error) {
    timeout.done()
    if (signal?.aborted) throw new WalkFailedError(TEACHER_UNAVAILABLE)
    reportDrop(timeout.timedOut()
      ? 'The walk request timed out after 180 seconds.'
      : `The walk stream dropped (${error instanceof Error && error.message ? error.message : 'connection dropped'}).`)
    throw new WalkDroppedError()
  }
  timeout.done()
  if (result) return result
  if (streamError) {
    logFailure(streamError.detail && streamError.detail !== streamError.message
      ? streamError.detail : streamError.message)
    throw new WalkFailedError(politeWalkFailure(streamError.message))
  }
  reportDrop('The walk stream ended without a walk.')
  throw new WalkDroppedError()
}

/**
 * Fetch the walk, reconnecting by itself if the connection drops.
 *
 * Suyash's rule (2026-12-10): "connection should reconnect or continue
 * if I cancel and re-press the walkthrough button." Server-side, one
 * generation per walk runs at a time and a re-press joins it or serves
 * the finished cached walk; here, a dropped stream simply reconnects
 * (backoff 1s→8s, up to ~6 minutes total) and the stage messages
 * resume. The student sees "Reconnecting…" only if the gap lasts
 * more than a moment. Honest server failures (error event, rejected
 * request, unsupported) are never retried.
 */
export async function fetchWalk(req: WalkRequest, opts: FetchWalkOptions = {}): Promise<InteractiveSolutionWalkData> {
  const deadline = Date.now() + 360_000
  let lastDrop = 'The walk stream dropped (connection dropped).'
  let backoff = 1_000
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  const clearReconnectNote = () => {
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer)
    reconnectTimer = undefined
  }
  const onStatus = (message: string) => {
    clearReconnectNote()
    opts.onStatus?.(message)
  }
  try {
    for (;;) {
      try {
        return await fetchWalkOnce(req, { ...opts, onStatus }, (m) => { lastDrop = m })
      } catch (error) {
        if (!(error instanceof WalkDroppedError)) throw error
        if (opts.signal?.aborted || Date.now() + backoff >= deadline) {
          if (!opts.signal?.aborted) {
            recordModelError('Walk', currentModelLabel(loadProviderConfig).model, lastDrop, {
              mode: 'walk',
              questionLength: req.question.length,
            })
          }
          throw new WalkFailedError(TEACHER_UNAVAILABLE)
        }
        // Plain words, only if the gap lasts more than a moment.
        clearReconnectNote()
        reconnectTimer = setTimeout(() => opts.onStatus?.('Reconnecting…'), 1_500)
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, backoff)
          opts.signal?.addEventListener('abort', () => { clearTimeout(t); resolve() }, { once: true })
        })
        backoff = Math.min(backoff * 2, 8_000)
      }
    }
  } finally {
    clearReconnectNote()
  }
}
