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
  YourTurnGate,
} from '@/components/solution/types'
import { loadProviderConfig, TEACHER_UNAVAILABLE, timeoutSignal, type Passage } from '@/lib/api'
import { currentModelLabel, recordModelError } from '@/lib/errorLog'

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

export interface WalkRequest {
  question: string
  answer: string
  passages: Passage[]
  scope: 'notes' | 'notes-pyq'
  attempt?: WalkAttempt
  studentContext?: { nextQuestion?: string }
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
  if (!r) throw new WalkFailedError('The walk came back in a form jeerag could not read.')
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
    schemaVersion: 2,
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
    return label ? [{ id: str(item?.id) ?? `alternate-${index + 1}`, label }] : []
  }).slice(0, 3)
  if (alternateSolutions.length) walk.alternateSolutions = alternateSolutions
  return walk
}

/** The server's generic generation-failure wordings (jeerag/walk.py via
 *  the route's 502) plus this module's own parse failures. From the
 *  student's seat all of them mean the same thing — the teacher could
 *  not produce the walk this time — so they surface as the one polite
 *  line. Specific errors (no notes pages for the question, a rejected
 *  request) are NOT in this set and keep their own wording. */
const GENERIC_WALK_FAILURES = new Set([
  'The walk could not be generated this time.',
  'The walk came back in a form jeerag could not read.',
  'No usable steps were generated for this question.',
])

function politeWalkFailure(message: string): string {
  return GENERIC_WALK_FAILURES.has(message) ? TEACHER_UNAVAILABLE : message
}

export async function fetchWalk(req: WalkRequest, signal?: AbortSignal): Promise<InteractiveSolutionWalkData> {
  // The server budgets a walk generation at ~150 s; cap the wait at
  // 180 s so a stalled lane becomes this error state, not an endless
  // "Building…" that a phone tab eventually throws away silently.
  const timeout = timeoutSignal(180_000, signal)
  // Real-reason log (Settings → Model errors): record what actually
  // failed BEFORE it collapses into the friendly line below — the log
  // can tell a timeout from a dropped connection even though the
  // student sees one line for both. A caller abort (the student simply
  // navigated away) is not a failure and is not recorded.
  const logFailure = (message: string) => {
    recordModelError('Walk', currentModelLabel(loadProviderConfig).model, message)
  }
  let response: Response
  try {
    response = await fetch('/api/solution-walk', {
      method: 'POST', signal: timeout.signal,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      // Same provider resolution as the ask path (streamChat in lib/api):
      // the student's own model config rides along, so the walk generates
      // on the provider that just answered — not only the server lane.
      body: JSON.stringify({ ...req, provider: loadProviderConfig() ?? undefined }),
    })
  } catch (error) {
    // A timeout and a dropped connection are the same event for the
    // student: the teacher did not answer. (A caller abort lands here
    // too; the hook ignores results after unmount either way.)
    if (timeout.timedOut()) {
      logFailure('The walk request timed out after 180 seconds.')
    } else if (!signal?.aborted) {
      logFailure(`Network error while asking for the walk (${error instanceof Error && error.message ? error.message : 'connection dropped'}).`)
    }
    throw new WalkFailedError(TEACHER_UNAVAILABLE)
  } finally {
    timeout.done()
  }
  if (response.status === 404 || response.status === 501) throw new WalkUnsupportedError()
  if (!response.ok) {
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
      // it belongs in the log (Settings → Model errors), never on screen.
      if (str(body.detail)) rawDetail = str(body.detail) as string
    } catch { /* keep the honest status-based message */ }
    logFailure(rawDetail ? `${rawDetail} (HTTP ${response.status})`
      : rawError ? `${rawError} (HTTP ${response.status})`
      : `Walk request failed (HTTP ${response.status})`)
    throw new WalkFailedError(message)
  }
  try { return parseWalk(await response.json(), req.question) }
  catch (error) {
    if (error instanceof WalkFailedError) {
      logFailure(error.message)
      throw new WalkFailedError(politeWalkFailure(error.message))
    }
    logFailure(`The walk response could not be read (${error instanceof Error && error.message ? error.message : 'invalid response'}).`)
    throw new WalkFailedError(TEACHER_UNAVAILABLE)
  }
}
