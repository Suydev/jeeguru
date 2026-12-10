/**
 * figureToQis — the QIS walk board's seat for the shared figure
 * system (web/src/lib/figures). A walk section's figure spec is
 * rendered by the shared kit into a checked drawing; this adapter
 * translates the drawing's primitives into the player's own stroke
 * items and schedules them onto the section's lines, group by group
 * in spec order, so the figure draws itself as the voice reaches
 * each part — the same discipline as the handwriting.
 *
 * The spec stays abstract: if a second renderer ever replaces the
 * kit's drawing, this adapter's contract (spec in, diagrams + draws
 * out) does not change. A spec the kit rejects contributes nothing —
 * the walk plays on in words, never with a broken figure.
 */
import type { InteractiveSolutionWalkData, WalkFigureSpec } from '../solution/types.ts'
import { renderFigureSync } from '../../lib/figures/render.ts'
import type { DrawNode, FigureDrawing } from '../../lib/figures/spec.ts'

export interface QisDrawPart {
  items: Array<Record<string, unknown>>
}
export interface QisDiagramDef {
  from: string
  box: [number, number, number, number]
}
export interface QisFigures {
  diagrams: QisDiagramDef[]
  draws: Record<string, QisDrawPart[]>
}

const BOX: [number, number, number, number] = [880, 220, 480, 520]

const TONE_MAP: Record<string, string> = {
  body: 'body',
  muted: 'muted',
  accent: 'accent',
  'accent-soft': 'accent',
  good: 'good',
  'good-soft': 'good',
  warn: 'accent',
  'warn-soft': 'accent',
  bad: 'bad',
  violet: 'accent',
  chem: 'bad',
  paper: 'body',
}

function nodeToQis(n: DrawNode): Record<string, unknown> | null {
  const tone = TONE_MAP[n.tone ?? 'body'] ?? 'body'
  switch (n.t) {
    case 'line':
      return { type: 'line', from: [n.x1, n.y1], to: [n.x2, n.y2], tone, ...(n.dash ? { dashed: true } : {}) }
    case 'arrow':
      return { type: 'arrow', from: [n.x1, n.y1], to: [n.x2, n.y2], tone, ...(n.dash ? { dashed: true } : {}) }
    case 'path':
      return { type: 'path', d: n.d, tone }
    case 'circle':
      if (n.fill && n.fill !== 'none' && n.r <= 6) return { type: 'circle', c: [n.cx, n.cy], r: n.r, dot: true, tone }
      return { type: 'circle', c: [n.cx, n.cy], r: n.r, tone }
    case 'rect':
      return { type: 'rect', x: n.x, y: n.y, w: n.w, h: n.h, tone }
    case 'polygon':
      return {
        type: 'path',
        d: n.points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${Math.round(x)},${Math.round(y)}`).join(' ') + ' Z',
        tone,
      }
    case 'text': {
      const size = Math.round((n.size ?? 16) * 1.5)
      const est = n.text.length * size * 0.3
      const x = n.anchor === 'middle' ? n.x - est / 2 : n.anchor === 'end' ? n.x - est : n.x
      return { type: 'text', t: n.text, at: [Math.round(x), Math.round(n.y)], size, tone }
    }
    case 'plot':
      return { type: 'plot', f: n.f, x: n.x, origin: n.origin, sx: n.sx, sy: n.sy, tone }
    default:
      return null
  }
}

function drawingGroupItem(drawing: FigureDrawing, groupIdx: number): Record<string, unknown> | null {
  const group = drawing.groups[groupIdx]
  if (!group) return null
  const items = group.nodes.map(nodeToQis).filter(Boolean) as Array<Record<string, unknown>>
  if (!items.length) return null
  const scale = Math.min(452 / drawing.width, 492 / drawing.height)
  const at: [number, number] = [
    Math.round((480 - drawing.width * scale) / 2),
    Math.round((520 - drawing.height * scale) / 2),
  ]
  return { type: 'group', at, scale: Math.round(scale * 1000) / 1000, items }
}

interface SectionFigure {
  spec: WalkFigureSpec
  lineIds: string[]
}

/** Translate every figure spec in the walk into the sidecar's
 *  diagrams + draws. Sections are visited in play order; a figure
 *  continues the current picture unless it asks for a fresh one. */
export function renderWalkFigures(walk: InteractiveSolutionWalkData): QisFigures {
  const diagrams: QisDiagramDef[] = []
  const draws: Record<string, QisDrawPart[]> = {}
  const sections: SectionFigure[] = []
  if (walk.reading?.figure) {
    sections.push({ spec: walk.reading.figure, lineIds: walk.reading.lines.map((l) => l.id) })
  }
  for (const step of walk.steps ?? []) {
    if (step.figure) sections.push({ spec: step.figure, lineIds: step.lines.map((l) => l.id) })
  }
  let pictureOpen = false
  const addPart = (lineId: string, item: Record<string, unknown>) => {
    ;(draws[lineId] ??= []).push({ items: [item] })
  }
  for (const { spec, lineIds } of sections) {
    if (!lineIds.length) continue
    const startIdx = Math.max(0, spec.line ? lineIds.indexOf(spec.line) : 0)
    if (spec.kind === 'chem-structure') {
      if (spec.new || !pictureOpen) {
        diagrams.push({ from: lineIds[startIdx], box: BOX })
        pictureOpen = true
      }
      addPart(lineIds[startIdx], {
        type: 'molecule', smiles: spec.smiles, at: [240, 260], bond: 62,
      })
      continue
    }
    const drawing = renderFigureSync(spec)
    if (!drawing) continue
    const wanted = spec.show
      ? drawing.groups.map((g, i) => (spec.show!.includes(g.id) ? i : -1)).filter((i) => i >= 0)
      : drawing.groups.map((_, i) => i)
    if (!wanted.length) continue
    if (spec.new || !pictureOpen) {
      diagrams.push({ from: lineIds[startIdx], box: BOX })
      pictureOpen = true
    }
    wanted.forEach((groupIdx, k) => {
      const item = drawingGroupItem(drawing, groupIdx)
      if (!item) return
      const lineId = lineIds[Math.min(startIdx + k, lineIds.length - 1)]
      // A group scheduled before the picture's first line is clamped
      // onto it by the caller-visible ordering: diagrams start at the
      // earliest line used.
      addPart(lineId, item)
    })
  }
  // The picture must open no later than its first drawn part.
  if (diagrams.length && Object.keys(draws).length) {
    const order = new Map<string, number>()
    let n = 0
    if (walk.reading) for (const l of walk.reading.lines) order.set(l.id, n++)
    for (const step of walk.steps ?? []) for (const l of step.lines) order.set(l.id, n++)
    const firstDrawn = Object.keys(draws).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))[0]
    const d0 = diagrams[0]
    if ((order.get(firstDrawn) ?? 0) < (order.get(d0.from) ?? 0)) d0.from = firstDrawn
  }
  return { diagrams, draws }
}
