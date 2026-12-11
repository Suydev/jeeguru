/**
 * QIS Slice 4 — figure self-check (spec §4.2–§4.4).
 *
 * Two layers, in this order:
 *  1. On-device geometry checks (draw.ts) — free, instant, every lane.
 *  2. A vision model looking at the rendered picture — only when the lane
 *     actually supports it. Ember's vision ability is UNTESTED, so nothing
 *     here assumes it: a checker must be supplied and must say it is
 *     available.
 *
 * Honesty rule: when vision is unavailable, slow, broken, or answers in a
 * shape we cannot parse, the verdict says so plainly. It never reports
 * "pass" for a picture nobody looked at. Geometry passing is reported as
 * geometry passing — a separate fact from the picture being checked.
 */

import {
  checkGeometry,
  renderSvg,
  type DrawOptions,
  type Issue,
  type Primitive,
} from './draw.ts'

export interface FigureFault {
  /** What is wrong, in plain words ("the arrow at B points left, not right"). */
  what: string
  /** Where, when known ("label B", "top right"). */
  where?: string
  source: 'geometry' | 'vision'
}

export type VerdictStatus = 'pass' | 'fix' | 'unavailable' | 'error'

export interface FigureVerdict {
  status: VerdictStatus
  diagramId: string
  /** True only when the on-device geometry checks found no errors. */
  geometryOk: boolean
  /** True only when a vision model actually looked at the picture. */
  visionLooked: boolean
  faults: FigureFault[]
  warnings: Issue[]
  /** Plain-words line for logs / the model. Never shown raw to the student. */
  message: string
}

export interface VisionCheckRequest {
  diagramId: string
  /** The rendered figure as SVG (board colours). */
  svg: string
  /**
   * PNG of the same figure, base64, when the caller rendered one
   * (spec: 768×576 via canvas). Vision lanes usually want this, not SVG.
   */
  pngBase64?: string
  /** What the teacher meant to draw, in words. */
  intent: string
  primitives: Primitive[]
  signal?: AbortSignal
}

/**
 * A vision lane. Implementations wrap whatever model the student is on
 * (shared lane or BYO). `available` must be honest and cheap: return false
 * when the model cannot see images, the student is in data-saver, the
 * per-lesson check cap is spent, etc.
 */
export interface VisionChecker {
  available: () => boolean | Promise<boolean>
  check: (req: VisionCheckRequest) => Promise<unknown>
}

/** The honest default: no vision. Geometry still runs. */
export const unavailableVisionChecker: VisionChecker = {
  available: () => false,
  check: () => Promise.reject(new Error('vision unavailable')),
}

export interface CheckFigureInput {
  diagramId: string
  primitives: Primitive[]
  /** Omit when the lane has no vision — the fallback handles it honestly. */
  vision?: VisionChecker
  pngBase64?: string
  /** Override the auto-written intent summary. */
  intent?: string
  /** Give up on vision after this long. Default 8000 ms (spec §3.4). */
  timeoutMs?: number
  drawOptions?: DrawOptions
}

/** One-line-per-piece summary of what was meant, for the vision prompt. */
export function summarizePrimitives(prims: Primitive[]): string {
  const pt = (p: [number, number]): string => `(${p[0].toFixed(2)}, ${p[1].toFixed(2)})`
  return prims
    .map((p) => {
      switch (p.k) {
        case 'line':
          return `line ${pt(p.from)} to ${pt(p.to)}${p.dashed ? ' dashed' : ''}${p.arrow ? ' with arrowhead' : ''}`
        case 'arrow':
          return `arrow ${pt(p.from)} to ${pt(p.to)}${p.target ? ` pointing at ${typeof p.target === 'string' ? `"${p.target}"` : pt(p.target)}` : ''}`
        case 'circle':
          return `circle centre ${pt(p.at)} radius ${p.r}`
        case 'rect':
          return `rectangle centre ${pt(p.at)} ${p.w} by ${p.h}${p.rotate ? ` rotated ${p.rotate} degrees` : ''}`
        case 'axes': {
          const x = (p.xTicks ?? []).map((t) => t.label).join(', ')
          const y = (p.yTicks ?? []).map((t) => t.label).join(', ')
          return `axes x="${p.xLabel ?? ''}" ticks [${x}], y="${p.yLabel ?? ''}" ticks [${y}]`
        }
        case 'curve':
          return `curve through ${p.points.map(pt).join(' ')}${p.arrow ? ' with arrowhead at the end' : ''}`
        case 'label':
          return `label "${p.text}" at ${pt(p.at)}`
      }
    })
    .join('; ')
}

/**
 * The prompt contract for the vision model. It must name each fault
 * concretely or pass — "looks fine" without checking is a prompt violation
 * we eval for (spec §4.2). Exported so every lane asks the same way.
 */
export function visionPrompt(intent: string): string {
  return [
    'You are checking a figure you just drew on a teaching whiteboard.',
    `You intended to draw: ${intent}.`,
    'Look at the image and check, one by one: every label is readable and none overlap;',
    'every arrow points the intended way and lands on its target;',
    'axis labels and tick values match the intent, with bigger values further along the axis;',
    'relative sizes are plausible; nothing is clipped at the edge.',
    'Reply with JSON only: {"pass": true, "faults": []} if it is correct, or',
    '{"pass": false, "faults": [{"what": "the concrete fault", "where": "where in the figure"}]}.',
    'Name each fault concretely. Do not pass a figure you could not read.',
  ].join(' ')
}

/**
 * Strictly parse a vision model's reply. Anything malformed returns null —
 * the caller then reports an honest error, never a pass.
 */
export function parseVisionVerdict(
  raw: unknown,
): { pass: boolean; faults: FigureFault[] } | null {
  let value: unknown = raw
  if (typeof raw === 'string') {
    // Models love wrapping JSON in prose or code fences; take the JSON object.
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      value = JSON.parse(raw.slice(start, end + 1))
    } catch {
      return null
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (typeof v.pass !== 'boolean') return null
  const faults: FigureFault[] = []
  if (v.faults !== undefined) {
    if (!Array.isArray(v.faults)) return null
    for (const f of v.faults as unknown[]) {
      if (typeof f === 'string' && f.trim()) {
        faults.push({ what: f.trim(), source: 'vision' })
      } else if (f && typeof f === 'object') {
        const fo = f as Record<string, unknown>
        if (typeof fo.what !== 'string' || !fo.what.trim()) return null
        faults.push({
          what: fo.what.trim(),
          ...(typeof fo.where === 'string' && fo.where.trim() ? { where: fo.where.trim() } : {}),
          source: 'vision',
        })
      } else {
        return null
      }
    }
  }
  // A "pass" that also lists faults is a contradiction; trust the faults.
  if (v.pass && faults.length > 0) return { pass: false, faults }
  // A "fail" with no named fault gives the teacher nothing to fix.
  if (!v.pass && faults.length === 0) return null
  return { pass: v.pass, faults }
}

const UNAVAILABLE_MESSAGE =
  'The picture-checking model is not available on this lane, so nobody has looked at the drawn picture. ' +
  'Only the on-device geometry checks ran. Do not claim the figure was visually checked.'

/**
 * Run both layers. Geometry faults short-circuit: there is no point paying
 * a vision model to look at a figure we already know is broken, and the
 * fix guidance is exact.
 */
export async function checkFigure(input: CheckFigureInput): Promise<FigureVerdict> {
  const { diagramId, primitives } = input
  const geo = checkGeometry(primitives, input.drawOptions)
  const base = { diagramId, warnings: geo.warnings }

  if (geo.errors.length > 0) {
    return {
      ...base,
      status: 'fix',
      geometryOk: false,
      visionLooked: false,
      faults: geo.errors.map((e) => ({ what: e.message, source: 'geometry' as const })),
      message: `Geometry checks found ${geo.errors.length} fault(s) before display. Fix them and redraw.`,
    }
  }

  const vision = input.vision ?? unavailableVisionChecker
  let available = false
  try {
    available = await vision.available()
  } catch {
    available = false
  }
  if (!available) {
    return {
      ...base,
      status: 'unavailable',
      geometryOk: true,
      visionLooked: false,
      faults: [],
      message: UNAVAILABLE_MESSAGE,
    }
  }

  const intent = input.intent ?? summarizePrimitives(primitives)
  const timeoutMs = input.timeoutMs ?? 8000
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const raw = await Promise.race([
      vision.check({
        diagramId,
        svg: renderSvg(primitives, { ...input.drawOptions, background: '#1c1f24' }),
        ...(input.pngBase64 ? { pngBase64: input.pngBase64 } : {}),
        intent,
        primitives,
        signal: controller.signal,
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error(`vision check timed out after ${timeoutMs} ms`))
        }, timeoutMs)
      }),
    ])
    const parsed = parseVisionVerdict(raw)
    if (!parsed) {
      return {
        ...base,
        status: 'error',
        geometryOk: true,
        visionLooked: true,
        faults: [],
        message:
          'The picture-checking model replied in a shape that could not be read, so the figure is NOT confirmed. ' +
          'Geometry checks passed; treat the picture as unchecked.',
      }
    }
    if (parsed.pass) {
      return {
        ...base,
        status: 'pass',
        geometryOk: true,
        visionLooked: true,
        faults: [],
        message: 'Geometry checks passed and the vision model looked at the picture and passed it.',
      }
    }
    return {
      ...base,
      status: 'fix',
      geometryOk: true,
      visionLooked: true,
      faults: parsed.faults,
      message: `The vision model found ${parsed.faults.length} fault(s) in the picture. Fix exactly those and redraw.`,
    }
  } catch (e) {
    return {
      ...base,
      status: 'error',
      geometryOk: true,
      visionLooked: false,
      faults: [],
      message:
        `The picture check failed (${e instanceof Error ? e.message : 'unknown error'}), so the figure is NOT confirmed. ` +
        'Geometry checks passed; treat the picture as unchecked.',
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

// ---------------------------------------------------------------------------
// The fix action: what the teacher does next, on the board, like a teacher.
// Board is never erased — the wrong figure is struck through and redrawn
// below (amend/redraw, spec §1.9). Bounded: 2 redraws, then simplify.
// ---------------------------------------------------------------------------

export const MAX_FIX_ATTEMPTS = 2

export interface FixAction {
  kind: 'amend'
  action: 'redraw'
  /** Diagram to strike through (e.g. "D2"). */
  targetId: string
  /** What the teacher says while fixing — one short, honest sentence. */
  say: string
  /** Faults to fix, handed to the model as tool-result guidance. */
  faults: FigureFault[]
  guidance: string[]
  /** 1-based count of fix attempts for this diagram, including this one. */
  attempt: number
  /**
   * redraw: draw it again fixing the faults.
   * simplify: too many failed fixes — drop to a template or ≤6 pieces.
   * proceed-with-caption: even simpler failed — state the key relation in
   * words and teach on; the lesson never blocks on a figure (spec §4.4).
   */
  next: 'redraw' | 'simplify' | 'proceed-with-caption'
}

/**
 * Build the fix action for a verdict that needs one. Returns null for
 * pass/unavailable/error verdicts — those need no board correction
 * (unavailable/error mean "unchecked", and the caller decides whether a
 * geometry-clean figure may be shown as-is; it must not be called checked).
 *
 * `priorAttempts` = fix attempts already spent on this diagram.
 */
export function buildFixAction(verdict: FigureVerdict, priorAttempts = 0): FixAction | null {
  if (verdict.status !== 'fix') return null
  const attempt = priorAttempts + 1
  const next: FixAction['next'] =
    attempt <= MAX_FIX_ATTEMPTS
      ? 'redraw'
      : attempt === MAX_FIX_ATTEMPTS + 1
        ? 'simplify'
        : 'proceed-with-caption'
  const guidance = verdict.faults.map(
    (f) => `Fix: ${f.what}${f.where ? ` (where: ${f.where})` : ''}`,
  )
  if (next === 'simplify') {
    guidance.push(
      'This figure has failed its check twice. Do not redraw the same thing: use a pre-checked diagram template, or at most 6 pieces with labels only.',
    )
  }
  if (next === 'proceed-with-caption') {
    guidance.push(
      'Stop fixing this figure. Write the key relation in words as a board line and teach on.',
    )
  }
  return {
    kind: 'amend',
    action: 'redraw',
    targetId: verdict.diagramId,
    say:
      next === 'proceed-with-caption'
        ? 'That figure is fighting us — let me write the key point in words instead.'
        : 'Wait — that figure is not right. Let me fix it.',
    faults: verdict.faults,
    guidance,
    attempt,
    next,
  }
}
