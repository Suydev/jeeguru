/**
 * circuit.ts — circuits from a parts list on a grid, with a
 * connectivity checker that runs BEFORE anything is drawn: a node
 * with an unconnected end, or a network that is not one connected
 * whole, is rejected with a named complaint and no figure is shown.
 * Symbols follow the usual school conventions (schemdraw was the
 * design reference; the drawing itself is ours).
 */
import type { CircuitElementSpec, DrawNode, FigureDrawing, FigureSpec } from './spec.ts'

type CircuitSpec = Extract<FigureSpec, { kind: 'circuit' }>

export interface CircuitCheck {
  problems: string[]
  nodeCount: number
  elementCount: number
}

const key = (p: [number, number]) => `${p[0]},${p[1]}`

export function validateCircuit(spec: CircuitSpec): CircuitCheck {
  const problems: string[] = []
  const deg = new Map<string, number>()
  const adj = new Map<string, Set<string>>()
  const link = (p: [number, number], q: [number, number]) => {
    deg.set(key(p), (deg.get(key(p)) ?? 0) + 1)
    if (!adj.has(key(p))) adj.set(key(p), new Set())
    adj.get(key(p))!.add(key(q))
  }
  for (const e of spec.elements) {
    link(e.a, e.b)
    link(e.b, e.a)
  }
  const earthTerminals = new Set(spec.elements.filter((e) => e.kind === 'ground').map((e) => key(e.b)))
  for (const [k, d] of deg) {
    if (d < 2 && !earthTerminals.has(k)) {
      problems.push(`node ${k} dangles (degree ${d}) — an unconnected end`)
    }
  }
  const nodes = [...adj.keys()]
  if (nodes.length) {
    const seen = new Set<string>([nodes[0]])
    const stack = [nodes[0]]
    while (stack.length) {
      const n = stack.pop()!
      for (const m of adj.get(n) ?? []) {
        if (!seen.has(m)) {
          seen.add(m)
          stack.push(m)
        }
      }
    }
    if (seen.size !== nodes.length) {
      problems.push(`circuit is not one connected network (${seen.size}/${nodes.length} nodes reachable)`)
    }
  }
  return { problems, nodeCount: nodes.length, elementCount: spec.elements.length }
}

export function renderCircuit(spec: CircuitSpec): FigureDrawing | null {
  const check = validateCircuit(spec)
  if (check.problems.length) return null
  const xs = spec.elements.flatMap((e) => [e.a[0], e.b[0]])
  const ys = spec.elements.flatMap((e) => [e.a[1], e.b[1]])
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const cell = Math.min(96, 420 / Math.max(maxX - minX, 1), 290 / Math.max(maxY - minY, 1))
  const ox = 240 - ((minX + maxX) / 2) * cell
  const oy = 178 - ((minY + maxY) / 2) * cell
  const PX = (p: [number, number]): [number, number] => [ox + p[0] * cell, oy + p[1] * cell]
  const groups: Array<{ id: string; nodes: DrawNode[] }> = spec.elements.map((e, i) => ({
    id: `el${i}`,
    nodes: drawElement(e, PX),
  }))
  const deg = new Map<string, number>()
  for (const e of spec.elements) {
    deg.set(key(e.a), (deg.get(key(e.a)) ?? 0) + 1)
    deg.set(key(e.b), (deg.get(key(e.b)) ?? 0) + 1)
  }
  const junctions: DrawNode[] = []
  for (const [k, d] of deg) {
    if (d >= 3) {
      const [gx, gy] = k.split(',').map(Number)
      const [cx, cy] = PX([gx, gy])
      junctions.push({ t: 'circle', cx, cy, r: 4, fill: 'body' })
    }
  }
  if (junctions.length) groups.push({ id: 'junctions', nodes: junctions })
  return {
    width: 480, height: 360, groups,
    facts: { nodes: check.nodeCount, elements: check.elementCount },
  }
}

function drawElement(e: CircuitElementSpec, PX: (p: [number, number]) => [number, number]): DrawNode[] {
  const [ax, ay] = PX(e.a)
  const [bx, by] = PX(e.b)
  const dx = bx - ax
  const dy = by - ay
  const len = Math.hypot(dx, dy) || 1
  const vx = dx / len
  const vy = dy / len
  const nx = -vy
  const ny = vx
  const mx = (ax + bx) / 2
  const my = (ay + by) / 2
  const P = (t: number, n: number): [number, number] => [mx + vx * t + nx * n, my + vy * t + ny * n]
  const nodes: DrawNode[] = []
  const seg = (p: [number, number], q: [number, number], w = 2) => {
    nodes.push({ t: 'line', x1: p[0], y1: p[1], x2: q[0], y2: q[1], tone: 'body', width: w })
  }
  const leads = (half: number) => {
    seg([ax, ay], P(-half, 0))
    seg(P(half, 0), [bx, by])
  }
  const label = (dyOff = -18) => {
    if (e.label) nodes.push({ t: 'text', x: mx, y: my + dyOff, text: e.label, size: 15, anchor: 'middle' })
  }
  switch (e.kind) {
    case 'wire':
      seg([ax, ay], [bx, by])
      break
    case 'resistor':
    case 'rheostat': {
      const half = 19
      const n = 6
      const step = (2 * half) / n
      const amp = 8
      leads(half)
      let d = `M ${P(-half, 0)[0]} ${P(-half, 0)[1]}`
      for (let i = 1; i < n; i++) {
        const p = P(-half + step * i, i % 2 ? amp : -amp)
        d += ` L ${p[0]} ${p[1]}`
      }
      d += ` L ${P(half, 0)[0]} ${P(half, 0)[1]}`
      nodes.push({ t: 'path', d, tone: 'body', width: 2 })
      if (e.kind === 'rheostat') {
        const a1 = P(-half - 4, -16)
        const a2 = P(half + 4, 12)
        nodes.push({ t: 'arrow', x1: a1[0], y1: a1[1], x2: a2[0], y2: a2[1], tone: 'body', width: 1.8 })
      }
      label()
      break
    }
    case 'battery':
    case 'cell': {
      seg([ax, ay], P(-2, 0))
      seg(P(2, 0), [bx, by])
      seg(P(-2, -16), P(-2, 16), 2.2)
      seg(P(2, -8), P(2, 8), 5)
      label(34)
      break
    }
    case 'capacitor': {
      seg([ax, ay], P(-3, 0))
      seg(P(3, 0), [bx, by])
      seg(P(-3, -15), P(-3, 15), 2.4)
      seg(P(3, -15), P(3, 15), 2.4)
      label(-22)
      break
    }
    case 'inductor': {
      const half = 20
      const r = half / 4
      leads(half)
      let d = `M ${P(-half, 0)[0]} ${P(-half, 0)[1]}`
      for (let i = 0; i < 4; i++) {
        const end = P(-half + r * (2 * i + 2), 0)
        d += ` A ${r} ${r} 0 0 ${vy >= 0 ? 1 : 0} ${end[0]} ${end[1]}`
      }
      nodes.push({ t: 'path', d, tone: 'body', width: 2 })
      label()
      break
    }
    case 'ammeter':
    case 'voltmeter':
    case 'galvanometer': {
      leads(16)
      nodes.push({ t: 'circle', cx: mx, cy: my, r: 16, tone: 'body', width: 2, fill: 'paper' })
      nodes.push({
        t: 'text', x: mx, y: my + 6,
        text: e.kind === 'ammeter' ? 'A' : e.kind === 'voltmeter' ? 'V' : 'G',
        size: 17, anchor: 'middle',
      })
      label(-26)
      break
    }
    case 'switch': {
      seg([ax, ay], P(-14, 0))
      seg(P(14, 0), [bx, by])
      nodes.push({ t: 'circle', cx: P(-14, 0)[0], cy: P(-14, 0)[1], r: 2.8, fill: 'body' })
      nodes.push({ t: 'circle', cx: P(14, 0)[0], cy: P(14, 0)[1], r: 2.8, fill: 'body' })
      const tip = P(12, -14)
      seg(P(-14, 0), tip, 2.2)
      label(-24)
      break
    }
    case 'diode': {
      leads(13)
      const t1 = P(-13, -11)
      const t2 = P(-13, 11)
      const t3 = P(9, 0)
      nodes.push({ t: 'polygon', points: [t1, t2, t3], tone: 'body', width: 2 })
      seg(P(9, -11), P(9, 11), 2.4)
      label()
      break
    }
    case 'bulb': {
      leads(15)
      nodes.push({ t: 'circle', cx: mx, cy: my, r: 15, tone: 'body', width: 2, fill: 'paper' })
      const d1 = 15 * Math.SQRT1_2
      seg([mx - d1, my - d1], [mx + d1, my + d1], 1.6)
      seg([mx - d1, my + d1], [mx + d1, my - d1], 1.6)
      label(-25)
      break
    }
    case 'ground': {
      // Stem from a to b, then three bars across the stem's direction
      // at b, shrinking — the earth symbol.
      seg([ax, ay], [bx, by])
      for (const [off, half] of [[0, 13], [6, 8], [12, 3.5]] as Array<[number, number]>) {
        const c: [number, number] = [bx + vx * off, by + vy * off]
        nodes.push({
          t: 'line',
          x1: c[0] + nx * half, y1: c[1] + ny * half,
          x2: c[0] - nx * half, y2: c[1] - ny * half,
          tone: 'body', width: 2,
        })
      }
      label(40)
      break
    }
    default:
      seg([ax, ay], [bx, by])
  }
  return nodes
}
