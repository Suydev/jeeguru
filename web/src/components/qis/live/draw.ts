/**
 * QIS Slice 4 — drawing primitives (spec: jeeguru-qis-live-teacher/SPEC.md §4,
 * design-opus-engine.md §1.3 + §4.1).
 *
 * The model never sends freehand paths or image URLs. It sends a small list of
 * primitives in normalised coordinates: x and y in [0, 1], y UP (maths style).
 * This module (a) validates them, (b) runs on-device geometry checks before
 * anything reaches the student's eyes, and (c) turns them into SVG.
 *
 * No dependencies. Runs in the browser and in Node (tests).
 */

export type Point = [number, number]
export type Tone = 'main' | 'accent' | 'muted' | 'gold' | 'correct' | 'wrong'
export type Anchor = 'c' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export interface Tick {
  /** Fraction along the axis, 0 at the origin, 1 at the axis end. */
  at: number
  label: string
}

interface Base {
  id?: string
  tone?: Tone
  /** Stroke width in SVG units (viewBox is width×height, default 400×300). */
  strokeWidth?: number
}

export interface LinePrim extends Base {
  k: 'line'
  from: Point
  to: Point
  dashed?: boolean
  /** Spec §1.3 allows line+arrow; prefer the explicit `arrow` primitive. */
  arrow?: boolean
}

export interface ArrowPrim extends Base {
  k: 'arrow'
  from: Point
  to: Point
  dashed?: boolean
  /**
   * What the tip must point at: the id or text of a label primitive, or a
   * point. When given, the geometry check fails if the tip misses it.
   */
  target?: string | Point
  /** Arrowhead length in normalised x-units. Default 0.035. */
  headSize?: number
}

export interface CirclePrim extends Base {
  k: 'circle'
  at: Point
  /** Radius in normalised x-units; rendered as a true circle on screen. */
  r: number
  dashed?: boolean
  fill?: boolean
}

export interface RectPrim extends Base {
  k: 'rect'
  /** Centre of the rectangle. */
  at: Point
  w: number
  h: number
  /** Degrees, counter-clockwise (y is up). */
  rotate?: number
  dashed?: boolean
  fill?: boolean
}

export interface AxesPrim extends Base {
  k: 'axes'
  origin?: Point
  /** X coordinate where the x-axis ends (same y as origin). Default 0.92. */
  xEnd?: number
  /** Y coordinate where the y-axis ends (same x as origin). Default 0.92. */
  yEnd?: number
  xLabel?: string
  yLabel?: string
  xTicks?: Tick[]
  yTicks?: Tick[]
}

export interface CurvePrim extends Base {
  k: 'curve'
  points: Point[]
  /** Smooth through the points (Catmull-Rom → cubic Bézier). Default true. */
  smooth?: boolean
  arrow?: boolean
  dashed?: boolean
  closed?: boolean
  target?: string | Point
}

export interface LabelPrim extends Base {
  k: 'label'
  at: Point
  text: string
  /** Where the text sits relative to `at`. Default 'c' (centred on it). */
  anchor?: Anchor
}

export type Primitive =
  | LinePrim
  | ArrowPrim
  | CirclePrim
  | RectPrim
  | AxesPrim
  | CurvePrim
  | LabelPrim

export type IssueCode =
  | 'not-a-list'
  | 'empty'
  | 'too-many'
  | 'not-an-object'
  | 'unknown-kind'
  | 'bad-field'
  | 'bad-coordinate'
  | 'out-of-bounds'
  | 'degenerate'
  | 'label-overlap'
  | 'label-too-long'
  | 'tick-label-too-long'
  | 'ticks-not-increasing'
  | 'duplicate-id'
  | 'arrow-target-missing'
  | 'arrow-target-miss'
  | 'curve-self-intersects'

export interface Issue {
  code: IssueCode
  /** Plain words, safe to hand back to the model as a tool result. */
  message: string
  /** Index into the primitives list, when the fault belongs to one piece. */
  index?: number
  primitiveId?: string
}

export interface ValidationResult {
  ok: boolean
  errors: Issue[]
  warnings: Issue[]
  /** The primitives, only when ok. Never render when ok is false. */
  primitives?: Primitive[]
}

export interface DrawOptions {
  width?: number
  height?: number
  maxPrimitives?: number
  /** How close an arrow tip must land to its target. Default 0.045. */
  arrowTargetTolerance?: number
  /**
   * Measure a label in normalised units. The browser should pass canvas
   * metrics; the default is a character-count estimate (see estimateLabelBox).
   */
  measureLabel?: (text: string) => { w: number; h: number }
}

export const MAX_PRIMITIVES = 24
export const MAX_LABEL_CHARS = 24
export const MAX_TICK_LABEL_CHARS = 6
const EPS = 1e-9
const MIN_LENGTH = 0.01
const MIN_AXIS_LENGTH = 0.1
const DEFAULT_HEAD = 0.035
const TONES: Tone[] = ['main', 'accent', 'muted', 'gold', 'correct', 'wrong']
const ANCHORS: Anchor[] = ['c', 'n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
const KINDS = ['line', 'arrow', 'circle', 'rect', 'axes', 'curve', 'label']

export const TONE_COLOURS: Record<Tone, string> = {
  main: '#f5f2ea',
  accent: '#f2c14e',
  muted: '#9aa3ad',
  gold: '#e8b64c',
  correct: '#57c785',
  wrong: '#e0655f',
}

// ---------------------------------------------------------------------------
// Small geometry helpers (exported for the player / tests)
// ---------------------------------------------------------------------------

export function dist(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export function boxesOverlap(a: Box, b: Box): boolean {
  // Touching edges is fine; only real overlap (with a hair of slack) counts.
  const slack = 0.001
  return (
    a.x0 < b.x1 - slack && b.x0 < a.x1 - slack && a.y0 < b.y1 - slack && b.y0 < a.y1 - slack
  )
}

/**
 * Estimated label size in normalised units. Height ≈ one line of board text;
 * width ≈ 0.62 × height per character (typical sans). This is an estimate —
 * pass DrawOptions.measureLabel with real canvas metrics when available.
 */
export function estimateLabelBox(text: string): { w: number; h: number } {
  const h = 0.038
  return { w: Math.max(0.012, text.length * h * 0.62), h }
}

/** Bounding box of a label, honouring its anchor. y-up coordinates. */
export function labelBox(
  at: Point,
  text: string,
  anchor: Anchor = 'c',
  measure: (t: string) => { w: number; h: number } = estimateLabelBox,
): Box {
  const { w, h } = measure(text)
  let x0 = at[0] - w / 2
  let y0 = at[1] - h / 2
  if (anchor.includes('e')) x0 = at[0] + 0.008
  if (anchor.includes('w')) x0 = at[0] - w - 0.008
  if (anchor.startsWith('n')) y0 = at[1] + 0.006
  if (anchor.startsWith('s')) y0 = at[1] - h - 0.006
  return { x0, y0, x1: x0 + w, y1: y0 + h }
}

/** The two arrowhead wing points for an arrow from→to (y-up). */
export function arrowHeadPoints(from: Point, to: Point, headSize = DEFAULT_HEAD): [Point, Point] {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0])
  const spread = 0.42 // radians, ~24°
  const wing = (sign: number): Point => [
    to[0] - headSize * Math.cos(angle + sign * spread),
    to[1] - headSize * Math.sin(angle + sign * spread),
  ]
  return [wing(1), wing(-1)]
}

function rectCorners(p: RectPrim): Point[] {
  const hw = p.w / 2
  const hh = p.h / 2
  const rot = ((p.rotate ?? 0) * Math.PI) / 180
  const cos = Math.cos(rot)
  const sin = Math.sin(rot)
  const local: Point[] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ]
  return local.map(([x, y]) => [p.at[0] + x * cos - y * sin, p.at[1] + x * sin + y * cos])
}

function axesGeometry(p: AxesPrim): { origin: Point; xTip: Point; yTip: Point } {
  const origin: Point = p.origin ?? [0.12, 0.12]
  return { origin, xTip: [p.xEnd ?? 0.92, origin[1]], yTip: [origin[0], p.yEnd ?? 0.92] }
}

/** Every label a primitive puts on the board, including axis/tick labels. */
export function primitiveLabels(
  p: Primitive,
  measure: (t: string) => { w: number; h: number } = estimateLabelBox,
): { text: string; box: Box; at: Point }[] {
  if (p.k === 'label') {
    return [{ text: p.text, box: labelBox(p.at, p.text, p.anchor ?? 'c', measure), at: p.at }]
  }
  if (p.k === 'axes') {
    const { origin, xTip, yTip } = axesGeometry(p)
    const out: { text: string; box: Box; at: Point }[] = []
    for (const t of p.xTicks ?? []) {
      const at: Point = [origin[0] + t.at * (xTip[0] - origin[0]), origin[1]]
      out.push({ text: t.label, box: labelBox(at, t.label, 's', measure), at })
    }
    for (const t of p.yTicks ?? []) {
      const at: Point = [origin[0], origin[1] + t.at * (yTip[1] - origin[1])]
      out.push({ text: t.label, box: labelBox(at, t.label, 'w', measure), at })
    }
    if (p.xLabel) {
      const at: Point = [xTip[0], origin[1]]
      out.push({ text: p.xLabel, box: labelBox(at, p.xLabel, 'se', measure), at })
    }
    if (p.yLabel) {
      const at: Point = [origin[0], yTip[1]]
      out.push({ text: p.yLabel, box: labelBox(at, p.yLabel, 'nw', measure), at })
    }
    return out
  }
  return []
}

// ---------------------------------------------------------------------------
// Validation — structural first, then geometry. Anything the model sends is
// untrusted input: validateDraw takes `unknown` on purpose.
// ---------------------------------------------------------------------------

function isPoint(v: unknown): v is Point {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1])
  )
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function cleanText(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  if (!t || /[\u0000-\u001f\u007f]/.test(t)) return null
  return t
}

function structuralCheck(raw: unknown, index: number, errors: Issue[]): Primitive | null {
  const bad = (code: IssueCode, message: string): null => {
    errors.push({ code, message, index })
    return null
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return bad('not-an-object', `Piece ${index + 1} is not an object.`)
  }
  const p = raw as Record<string, unknown>
  if (typeof p.k !== 'string' || !KINDS.includes(p.k)) {
    return bad(
      'unknown-kind',
      `Piece ${index + 1} has kind "${String(p.k)}". Use one of: ${KINDS.join(', ')}.`,
    )
  }
  if (p.id !== undefined && (typeof p.id !== 'string' || !p.id.trim())) {
    return bad('bad-field', `Piece ${index + 1}: id must be a non-empty string.`)
  }
  if (p.tone !== undefined && !TONES.includes(p.tone as Tone)) {
    return bad('bad-field', `Piece ${index + 1}: tone must be one of ${TONES.join(', ')}.`)
  }
  if (p.strokeWidth !== undefined && (!isNum(p.strokeWidth) || p.strokeWidth <= 0 || p.strokeWidth > 12)) {
    return bad('bad-field', `Piece ${index + 1}: strokeWidth must be between 0 and 12.`)
  }
  const pt = (name: string): Point | null => {
    if (!isPoint(p[name])) {
      bad('bad-coordinate', `Piece ${index + 1} (${p.k}): "${name}" must be [x, y] numbers.`)
      return null
    }
    return p[name] as Point
  }
  const base = {
    ...(p.id !== undefined ? { id: p.id as string } : {}),
    ...(p.tone !== undefined ? { tone: p.tone as Tone } : {}),
    ...(p.strokeWidth !== undefined ? { strokeWidth: p.strokeWidth as number } : {}),
  }

  switch (p.k) {
    case 'line':
    case 'arrow': {
      const from = pt('from')
      const to = pt('to')
      if (!from || !to) return null
      const out: LinePrim | ArrowPrim = {
        ...base,
        k: p.k,
        from,
        to,
        ...(p.dashed === true ? { dashed: true } : {}),
      } as LinePrim | ArrowPrim
      if (p.k === 'line' && p.arrow === true) (out as LinePrim).arrow = true
      if (p.k === 'arrow') {
        const a = out as ArrowPrim
        if (p.target !== undefined) {
          if (typeof p.target === 'string' && p.target.trim()) a.target = p.target
          else if (isPoint(p.target)) a.target = p.target
          else return bad('bad-field', `Piece ${index + 1} (arrow): target must be a label id/text or [x, y].`)
        }
        if (p.headSize !== undefined) {
          if (!isNum(p.headSize) || p.headSize <= 0 || p.headSize > 0.15) {
            return bad('bad-field', `Piece ${index + 1} (arrow): headSize must be in (0, 0.15].`)
          }
          a.headSize = p.headSize
        }
      }
      return out
    }
    case 'circle': {
      const at = pt('at')
      if (!at) return null
      if (!isNum(p.r) || p.r <= 0) return bad('bad-field', `Piece ${index + 1} (circle): r must be a positive number.`)
      return {
        ...base,
        k: 'circle',
        at,
        r: p.r,
        ...(p.dashed === true ? { dashed: true } : {}),
        ...(p.fill === true ? { fill: true } : {}),
      }
    }
    case 'rect': {
      const at = pt('at')
      if (!at) return null
      if (!isNum(p.w) || p.w <= 0 || !isNum(p.h) || p.h <= 0) {
        return bad('bad-field', `Piece ${index + 1} (rect): w and h must be positive numbers.`)
      }
      if (p.rotate !== undefined && !isNum(p.rotate)) {
        return bad('bad-field', `Piece ${index + 1} (rect): rotate must be a number of degrees.`)
      }
      return {
        ...base,
        k: 'rect',
        at,
        w: p.w,
        h: p.h,
        ...(p.rotate !== undefined ? { rotate: p.rotate } : {}),
        ...(p.dashed === true ? { dashed: true } : {}),
        ...(p.fill === true ? { fill: true } : {}),
      }
    }
    case 'axes': {
      const out: AxesPrim = { ...base, k: 'axes' }
      if (p.origin !== undefined) {
        const origin = pt('origin')
        if (!origin) return null
        out.origin = origin
      }
      for (const name of ['xEnd', 'yEnd'] as const) {
        if (p[name] !== undefined) {
          if (!isNum(p[name])) return bad('bad-field', `Piece ${index + 1} (axes): ${name} must be a number.`)
          out[name] = p[name] as number
        }
      }
      for (const name of ['xLabel', 'yLabel'] as const) {
        if (p[name] !== undefined) {
          const t = cleanText(p[name])
          if (!t) return bad('bad-field', `Piece ${index + 1} (axes): ${name} must be plain text.`)
          if (t.length > MAX_TICK_LABEL_CHARS) {
            return bad('tick-label-too-long', `Axis label "${t}" is over ${MAX_TICK_LABEL_CHARS} characters. Keep it short, like "V" or "P".`)
          }
          out[name] = t
        }
      }
      for (const name of ['xTicks', 'yTicks'] as const) {
        if (p[name] === undefined) continue
        if (!Array.isArray(p[name]) || (p[name] as unknown[]).length > 8) {
          return bad('bad-field', `Piece ${index + 1} (axes): ${name} must be a list of at most 8 ticks.`)
        }
        const ticks: Tick[] = []
        for (const rawTick of p[name] as unknown[]) {
          const t = rawTick as Record<string, unknown>
          if (!t || typeof t !== 'object' || !isNum(t.at)) {
            return bad('bad-field', `Piece ${index + 1} (axes): each tick needs a numeric "at".`)
          }
          const label = cleanText(t.label)
          if (!label) return bad('bad-field', `Piece ${index + 1} (axes): each tick needs a text label.`)
          if (label.length > MAX_TICK_LABEL_CHARS) {
            return bad('tick-label-too-long', `Tick label "${label}" is over ${MAX_TICK_LABEL_CHARS} characters.`)
          }
          ticks.push({ at: t.at, label })
        }
        out[name] = ticks
      }
      return out
    }
    case 'curve': {
      if (!Array.isArray(p.points) || p.points.length < 2 || p.points.length > 40) {
        return bad('bad-field', `Piece ${index + 1} (curve): points must be a list of 2 to 40 [x, y] points.`)
      }
      const points: Point[] = []
      for (const q of p.points as unknown[]) {
        if (!isPoint(q)) return bad('bad-coordinate', `Piece ${index + 1} (curve): every point must be [x, y] numbers.`)
        points.push(q)
      }
      const out: CurvePrim = { ...base, k: 'curve', points }
      if (p.smooth === false) out.smooth = false
      if (p.arrow === true) out.arrow = true
      if (p.dashed === true) out.dashed = true
      if (p.closed === true) out.closed = true
      if (p.target !== undefined) {
        if (typeof p.target === 'string' && p.target.trim()) out.target = p.target
        else if (isPoint(p.target)) out.target = p.target
        else return bad('bad-field', `Piece ${index + 1} (curve): target must be a label id/text or [x, y].`)
      }
      return out
    }
    case 'label': {
      const at = pt('at')
      if (!at) return null
      const text = cleanText(p.text)
      if (!text) return bad('bad-field', `Piece ${index + 1} (label): text must be plain, non-empty text.`)
      if (text.length > MAX_LABEL_CHARS) {
        return bad('label-too-long', `Label "${text}" is over ${MAX_LABEL_CHARS} characters. Labels name things; sentences go in write lines.`)
      }
      if (p.anchor !== undefined && !ANCHORS.includes(p.anchor as Anchor)) {
        return bad('bad-field', `Piece ${index + 1} (label): anchor must be one of ${ANCHORS.join(', ')}.`)
      }
      return {
        ...base,
        k: 'label',
        at,
        text,
        ...(p.anchor !== undefined ? { anchor: p.anchor as Anchor } : {}),
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// On-device geometry checks (§4.1): bounds, degenerate shapes, label overlap,
// arrow targets, tick order, curve self-intersection (warning only).
// ---------------------------------------------------------------------------

function inBounds(pt: Point): boolean {
  return pt[0] >= -EPS && pt[0] <= 1 + EPS && pt[1] >= -EPS && pt[1] <= 1 + EPS
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const orient = (p: Point, q: Point, r: Point): number =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  return o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0 && o1 !== o2 && o3 !== o4
}

export function checkGeometry(
  prims: Primitive[],
  opts: DrawOptions = {},
): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = []
  const warnings: Issue[] = []
  const measure = opts.measureLabel ?? estimateLabelBox
  const tolerance = opts.arrowTargetTolerance ?? 0.045
  const width = opts.width ?? 400
  const height = opts.height ?? 300
  const err = (code: IssueCode, message: string, index: number): void => {
    errors.push({ code, message, index, ...(prims[index]?.id ? { primitiveId: prims[index].id } : {}) })
  }

  // Duplicate ids make arrow targets and highlights ambiguous.
  const seenIds = new Set<string>()
  prims.forEach((p, i) => {
    if (p.id) {
      if (seenIds.has(p.id)) err('duplicate-id', `Two pieces share id "${p.id}". Give each piece its own id.`, i)
      seenIds.add(p.id)
    }
  })

  const labelAt = (name: string): Point | null => {
    for (const p of prims) {
      if (p.k === 'label' && (p.id === name || p.text === name)) return p.at
    }
    return null
  }

  const checkArrowTarget = (
    tip: Point,
    from: Point,
    target: string | Point | undefined,
    i: number,
    what: string,
  ): void => {
    if (target === undefined) return
    const goal = typeof target === 'string' ? labelAt(target) : target
    if (!goal) {
      err(
        'arrow-target-missing',
        `${what} points at "${String(target)}" but no label with that id or text exists. Add the label or fix the target.`,
        i,
      )
      return
    }
    if (dist(tip, goal) > tolerance) {
      err(
        'arrow-target-miss',
        `${what} tip lands at (${tip[0].toFixed(2)}, ${tip[1].toFixed(2)}) but its target is at (${goal[0].toFixed(2)}, ${goal[1].toFixed(2)}). Move the tip onto the target.`,
        i,
      )
    }
    if (dist(from, goal) < dist(tip, goal)) {
      err('arrow-target-miss', `${what} points away from its target. Swap from/to or move the tip.`, i)
    }
  }

  prims.forEach((p, i) => {
    const name = `Piece ${i + 1} (${p.k}${p.id ? ` "${p.id}"` : ''})`
    switch (p.k) {
      case 'line':
      case 'arrow': {
        for (const [which, pt] of [['from', p.from], ['to', p.to]] as const) {
          if (!inBounds(pt)) err('out-of-bounds', `${name}: ${which} (${pt[0]}, ${pt[1]}) is outside the board (0 to 1).`, i)
        }
        if (dist(p.from, p.to) < MIN_LENGTH) {
          err('degenerate', `${name} has almost no length — from and to are the same place.`, i)
        }
        const headed = p.k === 'arrow' || p.arrow === true
        if (headed && dist(p.from, p.to) >= MIN_LENGTH) {
          const head = p.k === 'arrow' ? (p.headSize ?? DEFAULT_HEAD) : DEFAULT_HEAD
          for (const wing of arrowHeadPoints(p.from, p.to, head)) {
            if (!inBounds(wing)) {
              err('out-of-bounds', `${name}: the arrowhead spills off the board. Move the tip inward.`, i)
              break
            }
          }
        }
        if (p.k === 'arrow') checkArrowTarget(p.to, p.from, p.target, i, name)
        break
      }
      case 'circle': {
        if (!inBounds(p.at)) err('out-of-bounds', `${name}: centre is outside the board.`, i)
        if (p.r < MIN_LENGTH) err('degenerate', `${name}: radius ${p.r} is too small to see.`, i)
        // Radius is in x-units; on screen it is a true circle, so the y extent
        // in normalised units scales by width/height.
        const ry = (p.r * width) / height
        if (p.at[0] - p.r < -EPS || p.at[0] + p.r > 1 + EPS || p.at[1] - ry < -EPS || p.at[1] + ry > 1 + EPS) {
          err('out-of-bounds', `${name}: the circle spills off the board. Shrink r or move the centre inward.`, i)
        }
        break
      }
      case 'rect': {
        if (p.w < MIN_LENGTH || p.h < MIN_LENGTH) {
          err('degenerate', `${name}: w and h must each be at least ${MIN_LENGTH} to be visible.`, i)
        }
        if (rectCorners(p).some((c) => !inBounds(c))) {
          err('out-of-bounds', `${name}: a corner spills off the board. Shrink it or move it inward.`, i)
        }
        break
      }
      case 'axes': {
        const { origin, xTip, yTip } = axesGeometry(p)
        if (!inBounds(origin) || !inBounds(xTip) || !inBounds(yTip)) {
          err('out-of-bounds', `${name}: the axes run off the board.`, i)
        }
        if (xTip[0] - origin[0] < MIN_AXIS_LENGTH || yTip[1] - origin[1] < MIN_AXIS_LENGTH) {
          err('degenerate', `${name}: an axis is too short (under ${MIN_AXIS_LENGTH}). Axes must run right and up from the origin.`, i)
        }
        for (const [axis, ticks] of [['x', p.xTicks ?? []], ['y', p.yTicks ?? []]] as const) {
          let prev = -Infinity
          for (const t of ticks) {
            if (t.at < 0 || t.at > 1) {
              err('out-of-bounds', `${name}: ${axis}-tick "${t.label}" sits at ${t.at}, outside the axis (0 to 1).`, i)
            }
            if (t.at <= prev) {
              err('ticks-not-increasing', `${name}: ${axis}-ticks must increase along the axis; "${t.label}" breaks the order, so bigger values would sit below smaller ones.`, i)
            }
            prev = t.at
          }
        }
        break
      }
      case 'curve': {
        p.points.forEach((pt, j) => {
          if (!inBounds(pt)) err('out-of-bounds', `${name}: point ${j + 1} (${pt[0]}, ${pt[1]}) is outside the board.`, i)
        })
        let length = 0
        for (let j = 1; j < p.points.length; j++) {
          const seg = dist(p.points[j - 1], p.points[j])
          if (seg < EPS) err('degenerate', `${name}: points ${j} and ${j + 1} are the same place. Remove the repeat.`, i)
          length += seg
        }
        if (length < MIN_LENGTH) err('degenerate', `${name}: the whole curve is a dot. Spread the points out.`, i)
        // Self-intersection is sometimes intended (loops) — warn, don't block.
        outer: for (let a = 0; a + 1 < p.points.length; a++) {
          for (let b = a + 2; b + 1 < p.points.length; b++) {
            if (segmentsCross(p.points[a], p.points[a + 1], p.points[b], p.points[b + 1])) {
              warnings.push({
                code: 'curve-self-intersects',
                message: `${name} crosses itself. Fine for a loop; a mistake for a graph.`,
                index: i,
              })
              break outer
            }
          }
        }
        if (p.arrow) {
          const tip = p.points[p.points.length - 1]
          const before = p.points[p.points.length - 2]
          checkArrowTarget(tip, before, p.target, i, name)
        }
        break
      }
      case 'label': {
        if (!inBounds(p.at)) err('out-of-bounds', `${name}: label "${p.text}" sits outside the board.`, i)
        break
      }
    }
  })

  // Label boxes: inside the board, and pairwise non-overlapping (§1.3 — the
  // common failure, caught here cheaper and more reliably than by vision).
  const allLabels: { text: string; box: Box; index: number }[] = []
  prims.forEach((p, i) => {
    for (const l of primitiveLabels(p, measure)) allLabels.push({ ...l, index: i })
  })
  for (const l of allLabels) {
    if (l.box.x0 < -EPS || l.box.x1 > 1 + EPS || l.box.y0 < -EPS || l.box.y1 > 1 + EPS) {
      err('out-of-bounds', `Label "${l.text}" spills off the board edge. Move it inward or change its anchor.`, l.index)
    }
  }
  for (let a = 0; a < allLabels.length; a++) {
    for (let b = a + 1; b < allLabels.length; b++) {
      if (boxesOverlap(allLabels[a].box, allLabels[b].box)) {
        err(
          'label-overlap',
          `Labels "${allLabels[a].text}" and "${allLabels[b].text}" overlap and would be unreadable. Move one of them.`,
          allLabels[b].index,
        )
      }
    }
  }

  return { errors, warnings }
}

/** Full gate: structure + geometry. Render only when ok. */
export function validateDraw(raw: unknown, opts: DrawOptions = {}): ValidationResult {
  const max = opts.maxPrimitives ?? MAX_PRIMITIVES
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      errors: [{ code: 'not-a-list', message: 'A drawing must be a list of pieces.' }],
      warnings: [],
    }
  }
  if (raw.length === 0) {
    return { ok: false, errors: [{ code: 'empty', message: 'A drawing needs at least one piece.' }], warnings: [] }
  }
  if (raw.length > max) {
    return {
      ok: false,
      errors: [
        {
          code: 'too-many',
          message: `A drawing may have at most ${max} pieces; this one has ${raw.length}. Split it into two drawings.`,
        },
      ],
      warnings: [],
    }
  }
  const errors: Issue[] = []
  const prims: Primitive[] = []
  raw.forEach((item, i) => {
    const p = structuralCheck(item, i, errors)
    if (p) prims.push(p)
  })
  if (errors.length > 0) return { ok: false, errors, warnings: [] }
  const geo = checkGeometry(prims, opts)
  if (geo.errors.length > 0) return { ok: false, errors: geo.errors, warnings: geo.warnings }
  return { ok: true, errors: [], warnings: geo.warnings, primitives: prims }
}

// ---------------------------------------------------------------------------
// SVG generation. y is flipped here and only here.
// ---------------------------------------------------------------------------

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100)
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

interface Projector {
  x: (pt: Point) => number
  y: (pt: Point) => number
  pt: (pt: Point) => string
  width: number
  height: number
}

function projector(opts: DrawOptions): Projector {
  const width = opts.width ?? 400
  const height = opts.height ?? 300
  return {
    width,
    height,
    x: (pt) => pt[0] * width,
    y: (pt) => (1 - pt[1]) * height,
    pt: (pt) => `${fmt(pt[0] * width)} ${fmt((1 - pt[1]) * height)}`,
  }
}

function arrowHeadPath(from: Point, to: Point, headSize: number, pr: Projector): string {
  const [w1, w2] = arrowHeadPoints(from, to, headSize)
  return `M ${pr.pt(w1)} L ${pr.pt(to)} L ${pr.pt(w2)}`
}

function curvePath(p: CurvePrim, pr: Projector): string {
  const pts = p.points
  if (p.smooth === false || pts.length < 3) {
    return `M ${pts.map((q) => pr.pt(q)).join(' L ')}${p.closed ? ' Z' : ''}`
  }
  // Catmull-Rom through every point, emitted as cubic Bézier segments.
  const get = (i: number): Point =>
    p.closed
      ? pts[(i + pts.length) % pts.length]
      : pts[Math.max(0, Math.min(pts.length - 1, i))]
  const segments = p.closed ? pts.length : pts.length - 1
  let d = `M ${pr.pt(pts[0])}`
  for (let i = 0; i < segments; i++) {
    const p0 = get(i - 1)
    const p1 = get(i)
    const p2 = get(i + 1)
    const p3 = get(i + 2)
    const c1: Point = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2: Point = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C ${pr.pt(c1)}, ${pr.pt(c2)}, ${pr.pt(p2)}`
  }
  return p.closed ? `${d} Z` : d
}

/**
 * SVG path data (`d`) for one primitive. Labels return '' — they render as
 * <text> in renderSvg, not as paths.
 */
export function primitiveToSvgPath(p: Primitive, opts: DrawOptions = {}): string {
  const pr = projector(opts)
  switch (p.k) {
    case 'line': {
      const shaft = `M ${pr.pt(p.from)} L ${pr.pt(p.to)}`
      return p.arrow ? `${shaft} ${arrowHeadPath(p.from, p.to, DEFAULT_HEAD, pr)}` : shaft
    }
    case 'arrow': {
      const shaft = `M ${pr.pt(p.from)} L ${pr.pt(p.to)}`
      return `${shaft} ${arrowHeadPath(p.from, p.to, p.headSize ?? DEFAULT_HEAD, pr)}`
    }
    case 'circle': {
      const rPx = p.r * pr.width
      const cx = pr.x(p.at)
      const cy = pr.y(p.at)
      return (
        `M ${fmt(cx - rPx)} ${fmt(cy)} ` +
        `A ${fmt(rPx)} ${fmt(rPx)} 0 1 0 ${fmt(cx + rPx)} ${fmt(cy)} ` +
        `A ${fmt(rPx)} ${fmt(rPx)} 0 1 0 ${fmt(cx - rPx)} ${fmt(cy)} Z`
      )
    }
    case 'rect': {
      const corners = rectCorners(p)
      return `M ${corners.map((c) => pr.pt(c)).join(' L ')} Z`
    }
    case 'axes': {
      const { origin, xTip, yTip } = axesGeometry(p)
      const parts = [
        `M ${pr.pt(origin)} L ${pr.pt(xTip)}`,
        arrowHeadPath(origin, xTip, 0.028, pr),
        `M ${pr.pt(origin)} L ${pr.pt(yTip)}`,
        arrowHeadPath(origin, yTip, 0.028, pr),
      ]
      const tick = 0.014
      for (const t of p.xTicks ?? []) {
        const x = origin[0] + t.at * (xTip[0] - origin[0])
        parts.push(`M ${pr.pt([x, origin[1] - tick / 2])} L ${pr.pt([x, origin[1] + tick / 2])}`)
      }
      for (const t of p.yTicks ?? []) {
        const y = origin[1] + t.at * (yTip[1] - origin[1])
        parts.push(`M ${pr.pt([origin[0] - tick / 2, y])} L ${pr.pt([origin[0] + tick / 2, y])}`)
      }
      return parts.join(' ')
    }
    case 'curve': {
      const body = curvePath(p, pr)
      if (!p.arrow) return body
      const tip = p.points[p.points.length - 1]
      const before = p.points[p.points.length - 2]
      return `${body} ${arrowHeadPath(before, tip, DEFAULT_HEAD, pr)}`
    }
    case 'label':
      return ''
  }
}

function textAnchor(anchor: Anchor): 'start' | 'middle' | 'end' {
  if (anchor.includes('e')) return 'start'
  if (anchor.includes('w')) return 'end'
  return 'middle'
}

function labelSvg(
  at: Point,
  text: string,
  anchor: Anchor,
  colour: string,
  fontSize: number,
  pr: Projector,
): string {
  // Nudge off the anchor point the same way labelBox assumes, then let SVG
  // place the text. dominant-baseline keeps vertical anchoring honest.
  const dx = anchor.includes('e') ? 4 : anchor.includes('w') ? -4 : 0
  const dy = anchor.startsWith('n') ? -4 : anchor.startsWith('s') ? 4 : 0
  const baseline = anchor.startsWith('n')
    ? 'text-after-edge'
    : anchor.startsWith('s')
      ? 'text-before-edge'
      : 'central'
  return (
    `<text x="${fmt(pr.x(at) + dx)}" y="${fmt(pr.y(at) + dy)}" fill="${colour}" ` +
    `font-size="${fontSize}" text-anchor="${textAnchor(anchor)}" ` +
    `dominant-baseline="${baseline}">${escapeXml(text)}</text>`
  )
}

export interface RenderOptions extends DrawOptions {
  /** Board background; omit for transparent. */
  background?: string
  fontSize?: number
  fontFamily?: string
  /** Accessible name for the figure. */
  title?: string
}

/**
 * Full SVG string for a validated primitive list. Call validateDraw first —
 * this renders whatever it is given (text is still XML-escaped).
 */
export function renderSvg(prims: Primitive[], opts: RenderOptions = {}): string {
  const pr = projector(opts)
  const fontSize = opts.fontSize ?? 15
  const parts: string[] = []
  if (opts.background) {
    parts.push(`<rect x="0" y="0" width="${pr.width}" height="${pr.height}" fill="${escapeXml(opts.background)}"/>`)
  }
  for (const p of prims) {
    const colour = TONE_COLOURS[p.tone ?? (p.k === 'axes' ? 'muted' : 'main')]
    if (p.k === 'label') {
      parts.push(labelSvg(p.at, p.text, p.anchor ?? 'c', colour, fontSize, pr))
      continue
    }
    const dashed =
      'dashed' in p && p.dashed ? ' stroke-dasharray="5 4"' : ''
    const filled = (p.k === 'circle' || p.k === 'rect') && p.fill
    parts.push(
      `<path d="${primitiveToSvgPath(p, opts)}" fill="${filled ? colour : 'none'}" ` +
        `fill-opacity="${filled ? '0.18' : '0'}" stroke="${colour}" ` +
        `stroke-width="${p.strokeWidth ?? 2.2}" stroke-linecap="round" stroke-linejoin="round"${dashed}/>`,
    )
    if (p.k === 'axes') {
      const { origin, xTip, yTip } = axesGeometry(p)
      for (const t of p.xTicks ?? []) {
        const at: Point = [origin[0] + t.at * (xTip[0] - origin[0]), origin[1]]
        parts.push(labelSvg(at, t.label, 's', colour, fontSize - 1, pr))
      }
      for (const t of p.yTicks ?? []) {
        const at: Point = [origin[0], origin[1] + t.at * (yTip[1] - origin[1])]
        parts.push(labelSvg(at, t.label, 'w', colour, fontSize - 1, pr))
      }
      if (p.xLabel) parts.push(labelSvg(xTip, p.xLabel, 'se', colour, fontSize, pr))
      if (p.yLabel) parts.push(labelSvg(yTip, p.yLabel, 'nw', colour, fontSize, pr))
    }
  }
  const title = opts.title ? `<title>${escapeXml(opts.title)}</title>` : ''
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pr.width} ${pr.height}" ` +
    `width="${pr.width}" height="${pr.height}" role="img" ` +
    `font-family="${escapeXml(opts.fontFamily ?? 'system-ui, sans-serif')}">${title}${parts.join('')}</svg>`
  )
}
