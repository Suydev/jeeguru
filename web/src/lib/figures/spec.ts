/**
 * The figure spec — the one "order slip" every jeeguru surface uses.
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

import { flowError } from './flow.ts'

export type FigureSpec =
  | { kind: 'chem-structure'; smiles: string; caption?: string; formula?: string; heavyAtoms?: number; rings?: number; stereoCentres?: number }
  | { kind: 'chem-reaction'; reaction: string; caption?: string }
  | { kind: 'mechanism'; fragments: string[]; labels?: string[]; arrows: Array<{ from: AtomRef; to: AtomRef }>; caption?: string }
  | { kind: 'lens'; f: number; objectDistance: number; objectHeight?: number; caption?: string }
  | { kind: 'mirror'; f: number; objectDistance: number; objectHeight?: number; convex?: boolean; caption?: string }
  | { kind: 'silvered-lens'; f: number; objectDistance: number; objectHeight?: number; caption?: string }
  | { kind: 'incline'; angle: number; blockLabel?: string; hangingMass?: boolean; friction?: boolean; forces?: string[]; caption?: string }
  | {
      kind: 'rolling'; angle?: number; body?: 'ring' | 'disc' | 'sphere'; bodyLabel?: string
      direction?: 'forward' | 'backward'; frictionDir?: 'forward' | 'backward'; forces?: string[]
      showVelocity?: boolean; showOmega?: boolean; caption?: string
    }
  | {
      kind: 'freehand'; strokes: Array<{ d: string; tone?: string; width?: number }>
      labels?: Array<{ text: string; at: [number, number]; size?: number }>; caption?: string
    }
  | { kind: 'circuit'; elements: CircuitElementSpec[]; caption?: string }
  | {
      kind: 'flow'; nodes: Array<{ id: string; label: string; shape?: 'box' | 'oval' | 'diamond' | 'circle' }>
      edges: Array<{ from: string; to: string; label?: string }>; direction?: 'right' | 'down'; caption?: string
    }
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
  'silvered-lens', 'incline', 'rolling', 'freehand', 'circuit', 'flow', 'fischer', 'newman', 'plot',
] as const

export const CIRCUIT_PARTS = [
  'wire', 'battery', 'cell', 'resistor', 'rheostat', 'capacitor',
  'inductor', 'ammeter', 'voltmeter', 'galvanometer', 'switch',
  'diode', 'bulb', 'ground',
] as const

export const INCLINE_FORCES = ['weight', 'normal', 'tension', 'friction', 'component'] as const

export const ROLLING_FORCES = ['weight', 'normal', 'friction'] as const

/** The freehand sketch box: the one coordinate space a freehand
 *  stroke list may use — the same 480×360 stage every scene draws on.
 *  A stroke that leaves the box is a reject, never a crop. */
export const FREEHAND_W = 480
export const FREEHAND_H = 360
export const FREEHAND_MAX_STROKES = 40
export const FREEHAND_MAX_STROKE_LEN = 2400
export const FREEHAND_MAX_TOTAL_LEN = 8000

const PATH_TOKEN = /([MLCQAZmlcqaz])|(-?\d*\.?\d+(?:e[-+]?\d+)?)/g

/** Validate one freehand stroke path: only M L C Q A Z commands,
 *  every coordinate inside the sketch box, and a sane estimated
 *  length (endpoint distances summed — curves count a little more
 *  than their chords, which is the safe direction for a cap).
 *  Returns the estimated length, or null when the path is malformed. */
export function freehandPathLength(d: unknown): number | null {
  if (typeof d !== 'string' || d.length < 2 || d.length > 700) return null
  const tokens: Array<string | number> = []
  let last = 0
  for (const m of d.matchAll(PATH_TOKEN)) {
    if (m.index !== last && d.slice(last, m.index).trim() !== '' && !/^[\s,]+$/.test(d.slice(last, m.index))) return null
    tokens.push(m[1] ?? Number(m[2]))
    last = m.index + m[0].length
  }
  if (d.slice(last).trim() !== '' || !tokens.length) return null
  let i = 0
  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  let len = 0
  let started = false
  const num = (): number | null => {
    const v = tokens[i]
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    i++
    return v
  }
  const inBox = (x: number, y: number) => x >= 0 && x <= FREEHAND_W && y >= 0 && y <= FREEHAND_H
  while (i < tokens.length) {
    const cmd = tokens[i]
    if (typeof cmd !== 'string') return null
    i++
    const rel = cmd === cmd.toLowerCase()
    const up = cmd.toUpperCase()
    if (up === 'Z') {
      if (!started) return null
      len += Math.hypot(sx - cx, sy - cy)
      cx = sx
      cy = sy
      continue
    }
    if (up !== 'M' && !started) return null
    let first = true
    // A command consumes coordinate groups until the next command.
    while (i < tokens.length && typeof tokens[i] === 'number') {
      if (up === 'M' || up === 'L') {
        const x = num(); const y = num()
        if (x === null || y === null) return null
        const ax = rel ? cx + x : x
        const ay = rel ? cy + y : y
        if (!inBox(ax, ay)) return null
        if (up === 'M' && first) { sx = ax; sy = ay; started = true } else len += Math.hypot(ax - cx, ay - cy)
        cx = ax; cy = ay
      } else if (up === 'C') {
        const pts: number[] = []
        for (let k = 0; k < 6; k++) { const v = num(); if (v === null) return null; pts.push(v) }
        const abs = pts.map((v, k) => (rel ? v + (k % 2 ? cy : cx) : v))
        for (let k = 0; k < 6; k += 2) if (!inBox(abs[k], abs[k + 1])) return null
        len += Math.hypot(abs[4] - cx, abs[5] - cy)
        cx = abs[4]; cy = abs[5]
      } else if (up === 'Q') {
        const pts: number[] = []
        for (let k = 0; k < 4; k++) { const v = num(); if (v === null) return null; pts.push(v) }
        const abs = pts.map((v, k) => (rel ? v + (k % 2 ? cy : cx) : v))
        for (let k = 0; k < 4; k += 2) if (!inBox(abs[k], abs[k + 1])) return null
        len += Math.hypot(abs[2] - cx, abs[3] - cy)
        cx = abs[2]; cy = abs[3]
      } else if (up === 'A') {
        const pts: number[] = []
        for (let k = 0; k < 7; k++) { const v = num(); if (v === null) return null; pts.push(v) }
        const [rx, ry, , laf, swf, x, y] = pts
        if (rx <= 0 || ry <= 0 || rx > FREEHAND_W || ry > FREEHAND_H) return null
        if (laf !== 0 && laf !== 1) return null
        if (swf !== 0 && swf !== 1) return null
        const ax = rel ? cx + x : x
        const ay = rel ? cy + y : y
        if (!inBox(ax, ay)) return null
        len += Math.hypot(ax - cx, ay - cy)
        cx = ax; cy = ay
      } else {
        return null
      }
      first = false
    }
  }
  return started ? len : null
}

const FIELDS: Record<string, string[]> = {
  'chem-structure': ['kind', 'smiles', 'caption', 'formula', 'heavyAtoms', 'rings', 'stereoCentres'],
  'chem-reaction': ['kind', 'reaction', 'caption'],
  'mechanism': ['kind', 'fragments', 'labels', 'arrows', 'caption'],
  'lens': ['kind', 'f', 'objectDistance', 'objectHeight', 'caption'],
  'mirror': ['kind', 'f', 'objectDistance', 'objectHeight', 'convex', 'caption'],
  'silvered-lens': ['kind', 'f', 'objectDistance', 'objectHeight', 'caption'],
  'incline': ['kind', 'angle', 'blockLabel', 'hangingMass', 'friction', 'forces', 'caption'],
  'rolling': ['kind', 'angle', 'body', 'bodyLabel', 'direction', 'frictionDir', 'forces', 'showVelocity', 'showOmega', 'caption'],
  'freehand': ['kind', 'strokes', 'labels', 'caption'],
  'circuit': ['kind', 'elements', 'caption'],
  'flow': ['kind', 'nodes', 'edges', 'direction', 'caption'],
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
    case 'rolling': {
      if (o.angle !== undefined && (!isNum(o.angle) || o.angle < 0 || o.angle > 60)) return bad('rolling angle must be 0-60')
      if (o.body !== undefined && !['ring', 'disc', 'sphere'].includes(o.body as string)) return bad('bad rolling body')
      if (o.bodyLabel !== undefined && !isText(o.bodyLabel)) return bad('bad bodyLabel')
      for (const k of ['direction', 'frictionDir'] as const) {
        if (o[k] !== undefined && !['forward', 'backward'].includes(o[k] as string)) return bad(`bad ${k}`)
      }
      if (o.forces !== undefined && (!Array.isArray(o.forces) || o.forces.length > 3
        || !o.forces.every((f) => (ROLLING_FORCES as readonly string[]).includes(f as string))
        || new Set(o.forces).size !== o.forces.length)) {
        return bad('unknown rolling force name')
      }
      const forces = (o.forces as string[] | undefined) ?? (o.frictionDir !== undefined ? ['weight', 'normal', 'friction'] : ['weight', 'normal'])
      if (forces.includes('friction') && o.frictionDir === undefined) {
        return bad('a friction arrow needs frictionDir — its direction along the surface is a choice, never a guess')
      }
      for (const k of ['showVelocity', 'showOmega'] as const) {
        if (o[k] !== undefined && typeof o[k] !== 'boolean') return bad(`bad ${k}`)
      }
      break
    }
    case 'freehand': {
      if (!Array.isArray(o.strokes) || o.strokes.length < 1 || o.strokes.length > FREEHAND_MAX_STROKES) {
        return bad(`freehand needs 1-${FREEHAND_MAX_STROKES} strokes`)
      }
      let total = 0
      for (const s of o.strokes as Array<Record<string, unknown>>) {
        if (!s || typeof s !== 'object' || Array.isArray(s)) return bad('bad freehand stroke')
        for (const key of Object.keys(s)) {
          if (!['d', 'tone', 'width'].includes(key)) return bad(`unknown freehand stroke field "${key}"`)
        }
        const len = freehandPathLength(s.d)
        if (len === null) return bad('a freehand stroke is malformed or leaves the sketch box')
        if (len > FREEHAND_MAX_STROKE_LEN) return bad('a freehand stroke runs too long')
        total += len
        if (s.tone !== undefined && (typeof s.tone !== 'string' || !/^[a-z-]{1,20}$/.test(s.tone))) return bad('bad stroke tone')
        if (s.width !== undefined && (!isNum(s.width) || s.width < 0.5 || s.width > 8)) return bad('bad stroke width')
      }
      if (total > FREEHAND_MAX_TOTAL_LEN) return bad('the freehand sketch runs too long in total')
      if (o.labels !== undefined) {
        if (!Array.isArray(o.labels) || o.labels.length > 8) return bad('freehand needs at most 8 labels')
        for (const l of o.labels as Array<Record<string, unknown>>) {
          if (!l || typeof l !== 'object') return bad('bad freehand label')
          for (const key of Object.keys(l)) {
            if (!['text', 'at', 'size'].includes(key)) return bad(`unknown freehand label field "${key}"`)
          }
          if (!isText(l.text)) return bad('bad freehand label text')
          if (!Array.isArray(l.at) || l.at.length !== 2 || !isNum(l.at[0]) || !isNum(l.at[1])
            || l.at[0] < 0 || l.at[0] > FREEHAND_W || l.at[1] < 0 || l.at[1] > FREEHAND_H) {
            return bad('freehand label sits outside the sketch box')
          }
          if (l.size !== undefined && (!isNum(l.size) || l.size < 8 || l.size > 40)) return bad('bad label size')
        }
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
    case 'flow': {
      if (o.direction !== undefined && !['right', 'down'].includes(o.direction as string)) return bad('bad flow direction')
      if (!Array.isArray(o.nodes) || !Array.isArray(o.edges)) return bad('flow needs parts and joins')
      for (const n of o.nodes as Array<Record<string, unknown>>) {
        if (!n || typeof n !== 'object' || Array.isArray(n)) return bad('bad flow part')
        for (const key of Object.keys(n)) {
          if (!['id', 'label', 'shape'].includes(key)) return bad(`unknown flow part field "${key}"`)
        }
        if (typeof n.id !== 'string' || !isText(n.label) || (n.label as string).length > 30) return bad('bad flow part')
      }
      for (const e of o.edges as Array<Record<string, unknown>>) {
        if (!e || typeof e !== 'object' || Array.isArray(e)) return bad('bad flow join')
        for (const key of Object.keys(e)) {
          if (!['from', 'to', 'label'].includes(key)) return bad(`unknown flow join field "${key}"`)
        }
        if (typeof e.from !== 'string' || typeof e.to !== 'string') return bad('bad flow join')
        if (e.label !== undefined && (!isText(e.label) || (e.label as string).length > 24)) return bad('bad flow join label')
      }
      const err = flowError(o as unknown as Extract<FigureSpec, { kind: 'flow' }>)
      if (err) return bad(err)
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
