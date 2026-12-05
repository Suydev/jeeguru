import type {
  InteractiveSolutionWalkData,
  SolutionEvidenceChip,
  SolutionMcqStepData as SolutionMcqStep,
  SolutionStepData as SolutionStep,
  StuckBranchData,
} from '@/components/solution'
import type { Passage } from '@/lib/api'

/**
 * Client seam for the structured Interactive Solution walk.
 *
 * The walk is generated server-side from the same retrieved passages as
 * the answer. This module only validates and narrows what comes back —
 * it never derives steps from answer prose, and never fills a missing
 * field with something plausible.
 */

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
  /** The answer this walk explains, so the server stays consistent with it. */
  answer: string
  passages: Passage[]
  scope: 'notes' | 'notes-pyq'
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v : undefined
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : []
}

function parseDiagram(v: unknown): SolutionStep['diagram'] {
  if (!v || typeof v !== 'object') return undefined
  const raw = v as Record<string, unknown>
  const src = str(raw.src) ?? str(raw.url)
  if (!src) return undefined
  return { src, caption: str(raw.caption) }
}

function parseSteps(v: unknown): SolutionStep[] {
  if (!Array.isArray(v)) return []
  const steps: SolutionStep[] = []

  v.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return
    const r = raw as Record<string, unknown>
    const statement = str(r.statement)
    // A step with no statement is not a step. Dropped, not patched.
    if (!statement) return

    steps.push({
      id: str(r.id) ?? `step-${i + 1}`,
      statement,
      statementHi: str(r.statementHi ?? r.statement_hi),
      equations: strList(r.equations),
      diagram: parseDiagram(r.diagram),
      annotation: str(r.annotation),
      annotationHi: str(r.annotationHi ?? r.annotation_hi),
    })
  })

  return steps
}

function parseEvidence(v: unknown): SolutionEvidenceChip[] {
  if (!Array.isArray(v)) return []
  const out: SolutionEvidenceChip[] = []

  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const file = str(r.file)
    const page = typeof r.page === 'number' && Number.isFinite(r.page) ? r.page : null
    if (!file || page === null) continue
    out.push({ file, page })
  }

  return out
}

function parseMcq(v: unknown): InteractiveSolutionWalkData['mcq'] {
  if (!v || typeof v !== 'object') return undefined
  const r = v as Record<string, unknown>
  const afterStepId = str(r.afterStepId ?? r.after_step_id)
  const rawStep = r.step
  if (!afterStepId || !rawStep || typeof rawStep !== 'object') return undefined

  const s = rawStep as Record<string, unknown>
  const prompt = str(s.prompt)
  const options = strList(s.options)
  const correctIndex =
    typeof s.correctIndex === 'number'
      ? s.correctIndex
      : typeof s.correct_index === 'number'
        ? s.correct_index
        : -1

  // A checkpoint without a real key is worse than no checkpoint.
  if (!prompt || options.length < 2) return undefined
  if (correctIndex < 0 || correctIndex >= options.length) return undefined

  const step: SolutionMcqStep = {
    id: str(s.id) ?? `${afterStepId}-check`,
    prompt,
    promptHi: str(s.promptHi ?? s.prompt_hi),
    options,
    optionsHi: strList(s.optionsHi ?? s.options_hi),
    correctIndex,
    explanation: str(s.explanation),
    explanationHi: str(s.explanationHi ?? s.explanation_hi),
  }

  if (step.optionsHi && step.optionsHi.length !== options.length) {
    step.optionsHi = undefined
  }

  return { afterStepId, step }
}

function parseBranches(v: unknown): Record<string, StuckBranchData> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const out: Record<string, StuckBranchData> = {}

  for (const [key, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const body = str(r.body)
    if (!body) continue
    out[key] = {
      body,
      bodyHi: str(r.bodyHi ?? r.body_hi),
      title: str(r.title),
      titleHi: str(r.titleHi ?? r.title_hi),
    }
  }

  return Object.keys(out).length > 0 ? out : undefined
}

export function parseWalk(
  payload: unknown,
  fallbackQuestion: string,
): InteractiveSolutionWalkData {
  if (!payload || typeof payload !== 'object') {
    throw new WalkFailedError('The walk came back in a form jeerag could not read.')
  }

  const r = payload as Record<string, unknown>
  const steps = parseSteps(r.steps)

  if (steps.length === 0) {
    throw new WalkFailedError('No usable steps were generated for this question.')
  }

  const expected =
    typeof r.expectedSteps === 'number'
      ? r.expectedSteps
      : typeof r.expected_steps === 'number'
        ? r.expected_steps
        : undefined

  const truncated = Boolean(r.truncated) || (expected !== undefined && steps.length < expected)

  return {
    walkId: str(r.walkId ?? r.walk_id) ?? `walk-${Date.now().toString(36)}`,
    question: str(r.question) ?? fallbackQuestion,
    steps,
    insight: str(r.insight) ?? '',
    insightHi: str(r.insightHi ?? r.insight_hi),
    evidence: parseEvidence(r.evidence),
    stuckSuggestions: strList(r.stuckSuggestions ?? r.stuck_suggestions).slice(0, 3),
    stuckBranches: parseBranches(r.stuckBranches ?? r.stuck_branches),
    mcq: parseMcq(r.mcq),
    incomplete: truncated
      ? {
          message:
            str(r.truncatedMessage) ??
            'The walk stopped before the last step was written.',
          expectedSteps: expected,
        }
      : undefined,
  }
}

export async function fetchWalk(
  req: WalkRequest,
  signal?: AbortSignal,
): Promise<InteractiveSolutionWalkData> {
  let res: Response
  try {
    res = await fetch('/api/solution-walk', {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(req),
    })
  } catch {
    throw new WalkFailedError('Could not reach the server to build the walk.')
  }

  if (res.status === 404 || res.status === 501) throw new WalkUnsupportedError()

  if (!res.ok) {
    throw new WalkFailedError(
      res.status >= 500
        ? 'The server could not build the walk this time.'
        : 'The walk request was rejected.',
    )
  }

  let body: unknown
  try {
    body = await res.json()
  } catch {
    throw new WalkFailedError('The walk came back in a form jeerag could not read.')
  }

  return parseWalk(body, req.question)
}
