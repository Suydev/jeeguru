/**
 * templates.ts — the fixed-geometry chemistry templates. A Fischer
 * cross or a Newman circle cannot be drawn wrong: the geometry is
 * stored here, exact, and the spec supplies only the group labels
 * and their order — which is the chemistry.
 */
import type { DrawNode, FigureDrawing, FigureSpec } from './spec.ts'

type FischerSpec = Extract<FigureSpec, { kind: 'fischer' }>
type NewmanSpec = Extract<FigureSpec, { kind: 'newman' }>

export function renderFischer(spec: FischerSpec): FigureDrawing {
  const cx = 240
  const topY = 62
  const stepY = 88
  const arm = 58
  const n = spec.centres.length
  const botY = topY + stepY * n
  const nodes: DrawNode[] = [
    { t: 'line', x1: cx, y1: topY - 24, x2: cx, y2: botY + 24, tone: 'body', width: 2.2 },
    { t: 'text', x: cx, y: topY - 34, text: spec.top, size: 19, anchor: 'middle' },
    { t: 'text', x: cx, y: botY + 52, text: spec.bottom, size: 19, anchor: 'middle' },
  ]
  spec.centres.forEach((c, i) => {
    const y = topY + stepY * i + stepY / 2
    nodes.push({ t: 'line', x1: cx - arm, y1: y, x2: cx + arm, y2: y, tone: 'body', width: 2.2 })
    nodes.push({ t: 'text', x: cx - arm - 10, y: y + 6, text: c.left, size: 19, anchor: 'end' })
    nodes.push({ t: 'text', x: cx + arm + 10, y: y + 6, text: c.right, size: 19, anchor: 'start' })
    if (c.tag) nodes.push({ t: 'text', x: cx + arm + 74, y: y + 6, text: c.tag, size: 13, tone: 'muted', anchor: 'start' })
  })
  return {
    width: 480, height: botY + 84,
    groups: [{ id: 'fischer', nodes }],
    facts: { centres: n },
  }
}

export function renderNewman(spec: NewmanSpec): FigureDrawing {
  const cx = 240
  const cy = 180
  const R = 100
  const nodes: DrawNode[] = [
    { t: 'circle', cx, cy, r: R, tone: 'body', width: 2.2 },
  ]
  const pt = (angleDeg: number, len: number): [number, number] => {
    const a = (angleDeg * Math.PI) / 180
    return [cx + len * Math.cos(a), cy - len * Math.sin(a)]
  }
  // Back centre first (spokes run from the circle's edge outward).
  for (const g of spec.back) {
    const edge = pt(g.angle, R)
    const out = pt(g.angle, R + 16)
    nodes.push({ t: 'line', x1: edge[0], y1: edge[1], x2: out[0], y2: out[1], tone: 'body', width: 2.2 })
    const lp = pt(g.angle, R + 40)
    nodes.push({ t: 'text', x: lp[0], y: lp[1] + 6, text: g.label, size: 19, anchor: 'middle' })
  }
  for (const g of spec.front) {
    const end = pt(g.angle, R + 22)
    nodes.push({ t: 'line', x1: cx, y1: cy, x2: end[0], y2: end[1], tone: 'body', width: 2.2 })
    const lp = pt(g.angle, R + 48)
    nodes.push({ t: 'text', x: lp[0], y: lp[1] + 6, text: g.label, size: 19, anchor: 'middle' })
  }
  nodes.push({ t: 'circle', cx, cy, r: 4.5, fill: 'body' })
  return {
    width: 480, height: 360,
    groups: [{ id: 'newman', nodes }],
    facts: { front: spec.front.length, back: spec.back.length },
  }
}
