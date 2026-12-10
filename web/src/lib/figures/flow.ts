/**
 * flow.ts — process, chain and flowchart figures on the D2 pattern:
 * the model declares named parts and labelled joins; checked code
 * lays them out. No layout engine is embedded. The small layout is
 * deliberately narrow and safe: a connected directed acyclic graph,
 * layered by longest path, at most five layers and three parts per
 * layer. Parts are emitted in the order the spec wrote them, then
 * joins in their written order — the order a teacher's pen uses.
 */
import type { DrawNode, FigureDrawing, FigureSpec } from './spec.ts'

export type FlowSpec = Extract<FigureSpec, { kind: 'flow' }>
type FlowNode = FlowSpec['nodes'][number]
type FlowEdge = FlowSpec['edges'][number]

const FLOW_ID = /^[A-Za-z][A-Za-z0-9_-]{0,19}$/
export const FLOW_SHAPES = ['box', 'oval', 'diamond', 'circle'] as const

function layersFor(spec: FlowSpec): string[][] | null {
  const ids = spec.nodes.map((n) => n.id)
  const indegree = new Map(ids.map((id) => [id, 0]))
  const outgoing = new Map(ids.map((id) => [id, [] as FlowEdge[]]))
  for (const e of spec.edges) {
    indegree.set(e.to, (indegree.get(e.to) ?? 0) + 1)
    outgoing.get(e.from)?.push(e)
  }
  const layer = new Map(ids.map((id) => [id, 0]))
  const queue = ids.filter((id) => indegree.get(id) === 0)
  let seen = 0
  while (queue.length) {
    const id = queue.shift()!
    seen++
    for (const e of outgoing.get(id) ?? []) {
      layer.set(e.to, Math.max(layer.get(e.to) ?? 0, (layer.get(id) ?? 0) + 1))
      indegree.set(e.to, (indegree.get(e.to) ?? 0) - 1)
      if (indegree.get(e.to) === 0) queue.push(e.to)
    }
  }
  if (seen !== ids.length) return null
  const maxLayer = Math.max(...ids.map((id) => layer.get(id) ?? 0))
  const layers: string[][] = Array.from({ length: maxLayer + 1 }, () => [])
  // Keep the model's written order inside each layer.
  for (const n of spec.nodes) layers[layer.get(n.id) ?? 0].push(n.id)
  return layers
}

/** Full graph gate for a flow slip. Returns a reason, or null. */
export function flowError(spec: FlowSpec): string | null {
  if (!Array.isArray(spec.nodes) || spec.nodes.length < 2 || spec.nodes.length > 10) {
    return 'flow needs 2-10 parts'
  }
  const byId = new Map<string, FlowNode>()
  for (const n of spec.nodes) {
    if (!n || typeof n !== 'object' || !FLOW_ID.test(n.id)) return 'bad flow part id'
    if (byId.has(n.id)) return 'flow part ids must be unique'
    if (typeof n.label !== 'string' || n.label.length < 1 || n.label.length > 30) return 'bad flow part label'
    if (n.shape !== undefined && !(FLOW_SHAPES as readonly string[]).includes(n.shape)) return 'bad flow part shape'
    byId.set(n.id, n)
  }
  if (!Array.isArray(spec.edges) || spec.edges.length < 1 || spec.edges.length > 14) {
    return 'flow needs 1-14 joins'
  }
  const pairs = new Set<string>()
  const outgoing = new Map<string, FlowEdge[]>()
  const neighbours = new Map<string, Set<string>>(spec.nodes.map((n) => [n.id, new Set()]))
  for (const e of spec.edges) {
    if (!e || typeof e !== 'object' || !byId.has(e.from) || !byId.has(e.to)) return 'a flow join names a missing part'
    if (e.from === e.to) return 'a flow part cannot join to itself'
    const pair = `${e.from}->${e.to}`
    if (pairs.has(pair)) return 'duplicate flow join'
    pairs.add(pair)
    if (e.label !== undefined && (typeof e.label !== 'string' || e.label.length < 1 || e.label.length > 24)) {
      return 'bad flow join label'
    }
    outgoing.set(e.from, [...(outgoing.get(e.from) ?? []), e])
    neighbours.get(e.from)?.add(e.to)
    neighbours.get(e.to)?.add(e.from)
  }
  for (const n of spec.nodes) {
    if (!neighbours.get(n.id)?.size) return 'every flow part must be joined'
    const out = outgoing.get(n.id) ?? []
    if ((n.shape ?? 'box') === 'diamond') {
      if (out.length !== 2) return 'a decision diamond needs exactly two exits'
      const labels = out.map((e) => e.label?.trim().toLowerCase())
      if (labels.some((l) => !l) || new Set(labels).size !== 2) {
        return 'a decision diamond needs two different labelled exits'
      }
    } else if (out.length > 3) {
      return 'a flow part has too many exits'
    }
  }
  // One connected picture: walk the undirected joins from the first part.
  const seen = new Set<string>([spec.nodes[0].id])
  const stack = [spec.nodes[0].id]
  while (stack.length) {
    const id = stack.pop()!
    for (const next of neighbours.get(id) ?? []) {
      if (!seen.has(next)) { seen.add(next); stack.push(next) }
    }
  }
  if (seen.size !== spec.nodes.length) return 'flow parts form separate pictures'
  const layers = layersFor(spec)
  if (!layers) return 'flow joins must not form a loop'
  if (layers.length > 5) return 'flow has too many layers for the board'
  if (Math.max(...layers.map((l) => l.length)) > 3) return 'flow has too many parts in one layer'
  return null
}

function wrapLabel(label: string, maxChars: number): string[] {
  const words = label.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  const push = () => { if (line) lines.push(line); line = '' }
  for (const word of words) {
    if (word.length > maxChars) {
      push()
      for (let i = 0; i < word.length; i += maxChars) lines.push(word.slice(i, i + maxChars))
      continue
    }
    const next = line ? `${line} ${word}` : word
    if (next.length > maxChars) { push(); line = word } else line = next
  }
  push()
  return lines.slice(0, 3)
}

interface Placed {
  node: FlowNode
  cx: number
  cy: number
  w: number
  h: number
}

function shapeNodes(p: Placed): DrawNode[] {
  const { node, cx, cy, w, h } = p
  const shape = node.shape ?? 'box'
  const x = cx - w / 2
  const y = cy - h / 2
  let outline: DrawNode
  if (shape === 'diamond') {
    outline = { t: 'polygon', points: [[cx, y], [x + w, cy], [cx, y + h], [x, cy]], tone: 'accent', width: 2.3 }
  } else if (shape === 'circle') {
    outline = { t: 'circle', cx, cy, r: Math.min(w, h) / 2, tone: 'accent', width: 2.3 }
  } else if (shape === 'oval') {
    const rx = w / 2
    const ry = h / 2
    outline = {
      t: 'path',
      d: `M ${x} ${cy} A ${rx} ${ry} 0 1 0 ${x + w} ${cy} A ${rx} ${ry} 0 1 0 ${x} ${cy}`,
      tone: 'accent', width: 2.3,
    }
  } else {
    outline = { t: 'rect', x, y, w, h, tone: 'body', width: 2.3 }
  }
  const size = w < 92 ? 12 : 13
  const maxChars = Math.max(6, Math.floor((w - 14) / (size * 0.56)))
  const lines = wrapLabel(node.label, maxChars)
  const lineHeight = size + 3
  const texts = lines.map((text, i) => ({
    t: 'text' as const,
    x: cx,
    y: cy + ((i - (lines.length - 1) / 2) * lineHeight) + size * 0.35,
    text,
    size,
    tone: 'body',
    anchor: 'middle' as const,
  }))
  return [outline, ...texts]
}

function arrowHead(end: [number, number], dir: [number, number]): DrawNode[] {
  const [x, y] = end
  const [dx, dy] = dir
  const back: [number, number] = [-dx, -dy]
  const perp: [number, number] = [-dy, dx]
  return [1, -1].map((s) => ({
    t: 'line' as const,
    x1: x, y1: y,
    x2: x + (back[0] * 10 + perp[0] * s * 5),
    y2: y + (back[1] * 10 + perp[1] * s * 5),
    tone: 'accent', width: 2.2,
  }))
}

export function renderFlow(spec: FlowSpec): FigureDrawing | null {
  if (flowError(spec)) return null
  const layers = layersFor(spec)
  if (!layers) return null
  const byId = new Map(spec.nodes.map((n) => [n.id, n]))
  const right = spec.direction !== 'down'
  const rankCount = layers.length
  const maxRankSize = Math.max(...layers.map((l) => l.length))
  const mainGap = rankCount > 1 ? 44 : 0
  const crossGap = maxRankSize > 1 ? 18 : 0
  const mainSize = right
    ? Math.max(76, Math.min(132, (432 - mainGap * (rankCount - 1)) / rankCount))
    : Math.max(46, Math.min(64, (304 - mainGap * (rankCount - 1)) / rankCount))
  const crossSize = right
    ? Math.max(46, Math.min(64, (304 - crossGap * (maxRankSize - 1)) / maxRankSize))
    : Math.max(76, Math.min(132, (432 - crossGap * (maxRankSize - 1)) / maxRankSize))
  const placed = new Map<string, Placed>()
  layers.forEach((ids, rank) => {
    const mainSpan = rankCount * mainSize + (rankCount - 1) * mainGap
    const mainStart = (right ? 240 : 180) - mainSpan / 2 + mainSize / 2 + rank * (mainSize + mainGap)
    const crossSpan = ids.length * crossSize + (ids.length - 1) * crossGap
    ids.forEach((id, j) => {
      const crossStart = (right ? 180 : 240) - crossSpan / 2 + crossSize / 2 + j * (crossSize + crossGap)
      const cx = right ? mainStart : crossStart
      const cy = right ? crossStart : mainStart
      const node = byId.get(id)!
      placed.set(id, { node, cx, cy, w: right ? mainSize : crossSize, h: right ? crossSize : mainSize })
    })
  })

  const nodeNodes: DrawNode[] = []
  // Parts first, in the exact order the model wrote them.
  for (const n of spec.nodes) nodeNodes.push(...shapeNodes(placed.get(n.id)!))

  const edgeNodes: DrawNode[] = []
  // Joins after all parts, also in written order.
  for (const e of spec.edges) {
    const a = placed.get(e.from)!
    const b = placed.get(e.to)!
    let d: string
    let end: [number, number]
    let dir: [number, number]
    let labelAt: [number, number]
    let labelAnchor: 'start' | 'middle' = 'middle'
    if (right) {
      const start: [number, number] = [a.cx + a.w / 2, a.cy]
      end = [b.cx - b.w / 2, b.cy]
      dir = [1, 0]
      if (Math.abs(a.cy - b.cy) < 1) {
        d = `M ${start[0]} ${start[1]} L ${end[0]} ${end[1]}`
        labelAt = [(start[0] + end[0]) / 2, start[1] - 8]
      } else {
        const midX = (start[0] + end[0]) / 2
        d = `M ${start[0]} ${start[1]} L ${midX} ${start[1]} L ${midX} ${end[1]} L ${end[0]} ${end[1]}`
        // Above the first horizontal run — centred on the vertical
        // segment it would be struck through by the line itself.
        labelAt = [midX, start[1] - 8]
      }
    } else {
      const start: [number, number] = [a.cx, a.cy + a.h / 2]
      end = [b.cx, b.cy - b.h / 2]
      dir = [0, 1]
      if (Math.abs(a.cx - b.cx) < 1) {
        d = `M ${start[0]} ${start[1]} L ${end[0]} ${end[1]}`
        labelAt = [start[0] + 8, (start[1] + end[1]) / 2 + 4]
        labelAnchor = 'start'
      } else {
        const midY = (start[1] + end[1]) / 2
        d = `M ${start[0]} ${start[1]} L ${start[0]} ${midY} L ${end[0]} ${midY} L ${end[0]} ${end[1]}`
        // Beside the target's own drop, not the source's: two exits
        // of one decision share the source point, and labels placed
        // there land on top of each other.
        labelAt = [end[0] + 8, midY + 4]
        labelAnchor = 'start'
      }
    }
    edgeNodes.push({ t: 'path', d, tone: 'accent', width: 2.2 }, ...arrowHead(end, dir))
    if (e.label) {
      // Join labels wrap to two short lines stacked away from the
      // arrow: a long reagent label on one line is wider than the
      // gap between parts and gets struck through by both boxes.
      const lines = wrapLabel(e.label, right ? 11 : 14)
      lines.forEach((text, i) => {
        edgeNodes.push({
          t: 'text', x: labelAt[0], y: labelAt[1] - (lines.length - 1 - i) * 15,
          text, size: 12, tone: 'accent', anchor: labelAnchor,
        })
      })
    }
  }

  return {
    width: 480, height: 360,
    groups: [
      { id: 'nodes', nodes: nodeNodes },
      { id: 'edges', nodes: edgeNodes },
    ],
    facts: { nodes: spec.nodes.length, edges: spec.edges.length, layers: rankCount },
  }
}
