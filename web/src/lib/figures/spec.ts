/**
 * The figure spec — the one "order slip" every jeerag surface uses.
 *
 * The model never draws. It writes a small spec (a SMILES string, a
 * parts list, a few numbers); the renderers in this folder turn the
 * spec into a checked drawing in the student's browser, or reject it
 * — a wrong figure is worse than no figure, so every route validates
 * before anything is shown.
 *
 * Specs are strict: an unknown kind or an unknown field is a reject,
 * never a guess. See the figure research report (2026-12-10) for the
 * method and the edge-case catalogue behind these kinds.
 */

/** One drawn primitive, in the drawing's own coordinate space.
 *  Renderers produce these; surfaces decide how to paint them (the
 *  Figure component paints SVG; the QIS walk board translates them
 *  into the player's own stroke items). */
export type DrawNode =
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; tone?: string; width?: number; dash?: boolean }
  | { t: 'arrow'; x1: number; y1: number; x2: number; y2: number; tone?: string; width?: number; dash?: boolean }
  | { t: 'path'; d: string; tone?: string; width?: number; dash?: boolean; fill?: string }
  | { t: 'circle'; cx: number; cy: number; r: number; tone?: string; fill?: string; width?: number }
  | { t: 'rect'; x: number; y: number; w: number; h: number; rotate?: number; tone?: string; fill?: string; width?: number }
  | { t: 'polygon'; points: Array<[number, number]>; tone?: string; fill?: string; width?: number }
  | { t: 'text'; x: number; y: number; text: string; size?: number; tone?: string; anchor?: 'start' | 'middle' | 'end'; italic?: boolean }
  | { t: 'plot'; f: string; x: [number, number]; origin: [number, number]; sx: number; sy: number; tone?: string }

/** A finished drawing: ordered groups, so a surface that reveals a
 *  figure piece by piece (the walk board) can draw group by group in
 *  spec order while a static surface paints them all at once. */
export interface FigureDrawing {
  width: number
  height: number
  groups: Array<{ id: string; nodes: DrawNode[] }>
  /** Computed facts the renderer verified (image distance, canonical
   *  SMILES, node counts) — for tests and honest captions. */
  facts?: Record<string, number | string>
}

export interface CircuitElementSpec {
  kind: string
  a: [number, number]
  b: [number, number]
  label?: string
}

export interface AtomRef {
  fragment: number
  atom?: number
  element?: string
  bond?: [number, number]
}

export type FigureSpec =
  | { kind: 'chem-structure'; smiles: string; caption?: string; formula?: string; heavyAtoms?: number; rings?: number; stereoCentres?: number }
  | { kind: 'chem-reaction'; reaction: string; caption?: string }
  | { kind: 'mechanism'; fragments: string[]; labels?: string[]; arrows: Array<{ from: AtomRef; to: AtomRef }>; caption?: string }
  | { kind: 'lens'; f: number; objectDistance: number; objectHeight?: number; caption?: string }
  | { kind: 'mirror'; f: number; objectDistance: number; objectHeight?: number; convex?: boolean; caption?: string }
  | { kind: 'silvered-lens'; f: number; objectDistance: number; objectHeight?: number; caption?: string }
  | { kind: 'incline'; angle: number; blockLabel?: string; hangingMass?: boolean; friction?: boolean; forces?: string[]; caption?: string }
  | { kind: 'circuit'; elements: CircuitElementSpec[]; caption?: string }
  | { kind: 'fischer'; top: string; bottom: string; centres: Array<{ left: string; right: string; tag?: string }>; caption?: string }
  | { kind: 'newman'; front: Array<{ label: string; angle: number }>; back: Array<{ label: string; angle: number }>; caption?: string }
  | {
      kind: 'plot'; expression?: string; xMin: number; xMax: number; yMin?: number; yMax?: number
      breaks?: number[]; asymptotes?: number[]; xlabel?: string; ylabel?: string
      points?: Array<{ x: number; y: number; label?: string; open?: boolean }>
      conic?: { type: 'ellipse' | 'circle' | 'parabola' | 'hyperbola'; a: number; b?: number }
      caption?: string
    }

export const FIGURE_KINDS = [
  'chem-structure', 'chem-reaction', 'mechanism', 'lens', 'mirror',
  'silvered-lens', 'incline', 'circuit', 'fischer', 'newman', 'plot',
] as const

export const CIRCUIT_PARTS = [
  'wire', 'battery', 'cell', 'resistor', 'rheostat', 'capacitor',
  'inductor', 'ammeter', 'voltmeter', 'galvanometer', 'switch',
  'diode', 'bulb', 'ground',
] as const

export const INCLINE_FORCES = ['weight', 'normal', 'tension', 'friction', 'component'] as const

const FIELDS: Record<string, string[]> = {
  'chem-structure': ['kind', 'smiles', 'caption', 'formula', 'heavyAtoms', 'rings', 'stereoCentres'],
  'chem-reaction': ['kind', 'reaction', 'caption'],
  'mechanism': ['kind', 'fragments', 'labels', 'arrows', 'caption'],
  'lens': ['kind', 'f', 'objectDistance', 'objectHeight', 'caption'],
  'mirror': ['kind', 'f', 'objectDistance', 'objectHeight', 'convex', 'caption'],
  'silvered-lens': ['kind', 'f', 'objectDistance', 'objectHeight', 'caption'],
  'incline': ['kind', 'angle', 'blockLabel', 'hangingMass', 'friction', 'forces', 'caption'],
  'circuit': ['kind', 'elements', 'caption'],
  'fischer': ['kind', 'top', 'bottom', 'centres', 'caption'],
  'newman': ['kind', 'front', 'back', 'caption'],
  'plot': ['kind', 'expression', 'xMin', 'xMax', 'yMin', 'yMax', 'breaks', 'asymptotes', 'xlabel', 'ylabel', 'points', 'conic', 'caption'],
}

const TEXT_OK = /^[^<>{}$\\]{1,40}$/
const SMILES_OK = /^[A-Za-z0-9\[\]()\\/=#@+\-.%:]+$/

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}
function isText(v: unknown): v is string {
  return typeof v === 'string' && TEXT_OK.test(v)
}
function isPoint(v: unknown): v is [number, number] {
  return Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1])
    && Math.abs(v[0]) <= 40 && Math.abs(v[1]) <= 40
}

export type ParseResult = { ok: true; spec: FigureSpec } | { ok: false; error: string }

/** Strict spec parser: shape and range checks only (the chemistry
 *  and connectivity gates live in their renderers). */
export function parseFigureSpec(raw: unknown): ParseResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'figure is not an object' }
  }
  const o = raw as Record<string, unknown>
  const kind = o.kind
  if (typeof kind !== 'string' || !(FIGURE_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, error: `unknown figure kind: ${String(kind)}` }
  }
  for (const key of Object.keys(o)) {
    if (!FIELDS[kind].includes(key)) return { ok: false, error: `unknown field "${key}" for ${kind}` }
  }
  if (o.caption !== undefined && !isText(o.caption)) return { ok: false, error: 'bad caption' }
  const bad = (error: string): ParseResult => ({ ok: false, error })
  switch (kind) {
    case 'chem-structure': {
      if (typeof o.smiles !== 'string' || o.smiles.length < 1 || o.smiles.length > 300 || !SMILES_OK.test(o.smiles)) {
        return bad('bad SMILES string')
      }
      for (const k of ['heavyAtoms', 'rings', 'stereoCentres'] as const) {
        if (o[k] !== undefined && (!Number.isInteger(o[k]) || (o[k] as number) < 0 || (o[k] as number) > 200)) {
          return bad(`bad ${k}`)
        }
      }
      if (o.formula !== undefined && (typeof o.formula !== 'string' || !/^[A-Z][A-Za-z0-9]{0,30}$/.test(o.formula))) {
        return bad('bad formula')
      }
      break
    }
    case 'chem-reaction': {
      if (typeof o.reaction !== 'string' || o.reaction.length < 3 || o.reaction.length > 500 || !o.reaction.includes('>>')) {
        return bad('reaction must be reaction SMILES containing ">>"')
      }
      break
    }
    case 'mechanism': {
      if (!Array.isArray(o.fragments) || o.fragments.length < 1 || o.fragments.length > 4
        || !o.fragments.every((f) => typeof f === 'string' && f.length <= 200 && SMILES_OK.test(f))) {
        return bad('mechanism needs 1-4 fragment SMILES')
      }
      if (!Array.isArray(o.arrows) || o.arrows.length < 1 || o.arrows.length > 6) {
        return bad('mechanism needs 1-6 arrows')
      }
      for (const a of o.arrows as Array<Record<string, unknown>>) {
        for (const end of ['from', 'to'] as const) {
          const r = a?.[end] as Record<string, unknown> | undefined
          if (!r || !Number.isInteger(r.fragment) || (r.fragment as number) < 0 || (r.fragment as number) >= o.fragments.length) {
            return bad('arrow endpoint names a missing fragment')
          }
          const hasAtom = Number.isInteger(r.atom)
          const hasElement = typeof r.element === 'string' && /^[A-Z][a-z]?$/.test(r.element)
          const hasBond = Array.isArray(r.bond) && r.bond.length === 2 && r.bond.every(Number.isInteger)
          if (!hasAtom && !hasElement && !hasBond) return bad('arrow endpoint must name an atom, element or bond')
        }
      }
      break
    }
    case 'lens':
    case 'mirror':
    case 'silvered-lens': {
      if (!isNum(o.f) || o.f <= 0 || o.f > 1000) return bad('f must be a positive number')
      if (!isNum(o.objectDistance) || o.objectDistance <= 0 || o.objectDistance > 1000) return bad('bad objectDistance')
      if (o.objectHeight !== undefined && (!isNum(o.objectHeight) || o.objectHeight <= 0 || o.objectHeight > 100)) {
        return bad('bad objectHeight')
      }
      break
    }
    case 'incline': {
      if (!isNum(o.angle) || o.angle <= 0 || o.angle >= 90) return bad('angle must be between 0 and 90')
      if (o.blockLabel !== undefined && !isText(o.blockLabel)) return bad('bad blockLabel')
      if (o.forces !== undefined && (!Array.isArray(o.forces) || o.forces.length > 5
        || !o.forces.every((f) => (INCLINE_FORCES as readonly string[]).includes(f as string)))) {
        return bad('unknown force name')
      }
      break
    }
    case 'circuit': {
      if (!Array.isArray(o.elements) || o.elements.length < 1 || o.elements.length > 40) {
        return bad('circuit needs 1-40 elements')
      }
      for (const e of o.elements as Array<Record<string, unknown>>) {
        if (!e || !(CIRCUIT_PARTS as readonly string[]).includes(e.kind as string)) return bad('unknown circuit part')
        if (!isPoint(e.a) || !isPoint(e.b)) return bad('circuit endpoints must be grid points')
        if (e.a[0] === e.b[0] && e.a[1] === e.b[1]) return bad('circuit element has zero length')
        if (e.label !== undefined && !isText(e.label)) return bad('bad element label')
      }
      break
    }
    case 'fischer': {
      if (!isText(o.top) || !isText(o.bottom)) return bad('fischer needs top and bottom group labels')
      if (!Array.isArray(o.centres) || o.centres.length < 1 || o.centres.length > 6) return bad('fischer needs 1-6 centres')
      for (const c of o.centres as Array<Record<string, unknown>>) {
        if (!c || !isText(c.left) || !isText(c.right)) return bad('each fischer centre needs left and right labels')
        if (c.tag !== undefined && !isText(c.tag)) return bad('bad centre tag')
      }
      break
    }
    case 'newman': {
      for (const side of ['front', 'back'] as const) {
        const groups = o[side] as Array<Record<string, unknown>> | undefined
        if (!Array.isArray(groups) || groups.length !== 3) return bad(`newman ${side} needs exactly 3 groups`)
        for (const g of groups) {
          if (!g || !isText(g.label) || !isNum(g.angle) || g.angle < -360 || g.angle > 720) return bad('bad newman group')
        }
      }
      break
    }
    case 'plot': {
      if (!isNum(o.xMin) || !isNum(o.xMax) || o.xMin >= o.xMax) return bad('plot needs xMin < xMax')
      if (o.expression === undefined && o.conic === undefined && o.points === undefined) {
        return bad('plot needs an expression, a conic, or points')
      }
      if (o.expression !== undefined && (typeof o.expression !== 'string' || o.expression.length > 120)) {
        return bad('bad expression')
      }
      break
    }
  }
  return { ok: true, spec: o as unknown as FigureSpec }
}
