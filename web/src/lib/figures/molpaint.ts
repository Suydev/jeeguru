/**
 * molpaint.ts — our own molecule painter over RDKit layouts.
 *
 * RDKit (the engine) validates the chemistry and computes each
 * atom's 2D position; this painter turns the molblock into DrawNodes
 * whose coordinates are the atoms' real positions. That is what the
 * mechanism layer needs: a curved arrow spec names an atom or a bond,
 * and the arrow is anchored to the atom's actual coordinates — an
 * arrow naming an atom that does not exist cannot be drawn.
 */
import type { DrawNode } from './spec.ts'

export interface MolAtom {
  x: number
  y: number
  el: string
  charge: number
}
export interface MolBond {
  a: number
  b: number
  order: number
  stereo: number
}
export interface ParsedMol {
  atoms: MolAtom[]
  bonds: MolBond[]
}

export function parseMolblock(text: string): ParsedMol | null {
  const lines = text.split('\n')
  if (lines.length < 5) return null
  const nA = parseInt(lines[3].substring(0, 3), 10)
  const nB = parseInt(lines[3].substring(3, 6), 10)
  if (!Number.isFinite(nA) || !Number.isFinite(nB) || nA < 1) return null
  const atoms: MolAtom[] = []
  const bonds: MolBond[] = []
  for (let i = 0; i < nA; i++) {
    const L = lines[4 + i]
    if (!L) return null
    atoms.push({
      x: parseFloat(L.substring(0, 10)),
      y: parseFloat(L.substring(10, 20)),
      el: L.substring(31, 34).trim(),
      charge: 0,
    })
  }
  for (let i = 0; i < nB; i++) {
    const L = lines[4 + nA + i]
    if (!L) return null
    bonds.push({
      a: parseInt(L.substring(0, 3), 10) - 1,
      b: parseInt(L.substring(3, 6), 10) - 1,
      order: parseInt(L.substring(6, 9), 10),
      stereo: parseInt(L.substring(9, 12), 10) || 0,
    })
  }
  for (const L of lines.slice(4 + nA + nB)) {
    if (L.startsWith('M  CHG')) {
      const parts = L.trim().split(/\s+/)
      const n = parseInt(parts[2], 10)
      for (let i = 0; i < n; i++) {
        const idx = parseInt(parts[3 + 2 * i], 10) - 1
        if (atoms[idx]) atoms[idx].charge = parseInt(parts[4 + 2 * i], 10)
      }
    }
  }
  return { atoms, bonds }
}

const SUBS: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
}
export function subscripts(s: string): string {
  return s.replace(/(\d+)/g, (m) => [...m].map((c) => SUBS[c] ?? c).join(''))
}

function chargeText(c: number): string {
  if (c > 0) return c === 1 ? '⁺' : `${c}⁺`
  if (c < 0) return c === -1 ? '⁻' : `${-c}⁻`
  return ''
}

export interface PaintedMol {
  nodes: DrawNode[]
  /** Atom pixel positions, index-aligned with the molblock. */
  pos: Array<[number, number]>
  width: number
  height: number
}

/** Paint one molecule with its atoms laid out by the engine.
 *  Carbon atoms stay unlabelled (skeletal convention) unless an
 *  explicit label is given for that atom index. */
export function paintMol(
  mol: ParsedMol,
  opts: { ox?: number; oy?: number; scale?: number; labels?: Record<number, string> } = {},
): PaintedMol {
  const scale = opts.scale ?? 46
  const xs = mol.atoms.map((a) => a.x)
  const ys = mol.atoms.map((a) => a.y)
  const minX = Math.min(...xs)
  const maxY = Math.max(...ys)
  const ox = opts.ox ?? 0
  const oy = opts.oy ?? 0
  const X = (a: MolAtom) => ox + (a.x - minX) * scale
  const Y = (a: MolAtom) => oy + (maxY - a.y) * scale
  const labels = opts.labels ?? {}
  const labelOf = (i: number): string => {
    if (labels[i]) return labels[i]
    const a = mol.atoms[i]
    if (a.el === 'C') return ''
    // Heteroatoms carry their implicit hydrogens in the label (the
    // hydroxide oxygen reads OH, not a bare O): H count = the
    // element's usual valence minus the bond orders it already has,
    // adjusted for charge (a negative charge replaces one H).
    const valence = a.el === 'O' || a.el === 'S' ? 2 : a.el === 'N' || a.el === 'P' ? 3 : 0
    if (valence > 0) {
      const bondSum = mol.bonds
        .filter((b) => b.a === i || b.b === i)
        .reduce((sum, b) => sum + b.order, 0)
      const h = valence - bondSum + Math.min(0, a.charge) - Math.max(0, a.charge)
      if (h === 1) return `${a.el}H`
      if (h > 1) return `${a.el}H${h}`
    }
    return a.el
  }
  const nodes: DrawNode[] = []
  for (const b of mol.bonds) {
    const A = mol.atoms[b.a]
    const B = mol.atoms[b.b]
    if (!A || !B) continue
    const x1 = X(A)
    const y1 = Y(A)
    const x2 = X(B)
    const y2 = Y(B)
    const dx = x2 - x1
    const dy = y2 - y1
    const len = Math.hypot(dx, dy) || 1
    const nx = -dy / len
    const ny = dx / len
    const t1 = labelOf(b.a) ? 0.3 : 0.05
    const t2 = labelOf(b.b) ? 0.3 : 0.05
    const sx = x1 + dx * t1
    const sy = y1 + dy * t1
    const ex = x2 - dx * t2
    const ey = y2 - dy * t2
    if (b.stereo === 1) {
      const w = 6.5
      nodes.push({
        t: 'polygon',
        points: [[sx, sy], [ex + nx * w, ey + ny * w], [ex - nx * w, ey - ny * w]],
        fill: 'body', tone: 'body',
      })
    } else if (b.stereo === 6) {
      for (let i = 1; i <= 6; i++) {
        const t = i / 6
        const hx = sx + (ex - sx) * t
        const hy = sy + (ey - sy) * t
        const hw = 1 + t * 5.5
        nodes.push({ t: 'line', x1: hx - nx * hw, y1: hy - ny * hw, x2: hx + nx * hw, y2: hy + ny * hw, tone: 'body', width: 1.6 })
      }
    } else if (b.order === 2) {
      const o = 3.2
      nodes.push({ t: 'line', x1: sx + nx * o, y1: sy + ny * o, x2: ex + nx * o, y2: ey + ny * o, tone: 'body', width: 2 })
      nodes.push({ t: 'line', x1: sx - nx * o, y1: sy - ny * o, x2: ex - nx * o, y2: ey - ny * o, tone: 'body', width: 2 })
    } else if (b.order === 3) {
      nodes.push({ t: 'line', x1: sx, y1: sy, x2: ex, y2: ey, tone: 'body', width: 2 })
      const o = 4.4
      nodes.push({ t: 'line', x1: sx + nx * o, y1: sy + ny * o, x2: ex + nx * o, y2: ey + ny * o, tone: 'body', width: 1.7 })
      nodes.push({ t: 'line', x1: sx - nx * o, y1: sy - ny * o, x2: ex - nx * o, y2: ey - ny * o, tone: 'body', width: 1.7 })
    } else {
      nodes.push({ t: 'line', x1: sx, y1: sy, x2: ex, y2: ey, tone: 'body', width: 2 })
    }
  }
  const pos = mol.atoms.map((a) => [X(a), Y(a)] as [number, number])
  mol.atoms.forEach((a, i) => {
    const t = labelOf(i)
    if (t) {
      nodes.push({
        t: 'text', x: pos[i][0], y: pos[i][1] + 6,
        text: subscripts(t) + chargeText(a.charge),
        size: 19, anchor: 'middle', tone: 'chem',
      })
    } else if (a.charge !== 0) {
      nodes.push({ t: 'text', x: pos[i][0] + 8, y: pos[i][1] - 6, text: chargeText(a.charge), size: 15, tone: 'chem' })
    }
  })
  return {
    nodes, pos,
    width: (Math.max(...xs) - minX) * scale,
    height: (maxY - Math.min(...ys)) * scale,
  }
}

/** A curved electron-pushing arrow as DrawNodes (path + head). */
export function curvedArrowNodes(
  from: [number, number], control: [number, number], to: [number, number],
): DrawNode[] {
  const ang = Math.atan2(to[1] - control[1], to[0] - control[0])
  const hl = 10
  const p1: [number, number] = [to[0] - hl * Math.cos(ang - 0.45), to[1] - hl * Math.sin(ang - 0.45)]
  const p2: [number, number] = [to[0] - hl * Math.cos(ang + 0.45), to[1] - hl * Math.sin(ang + 0.45)]
  return [
    {
      t: 'path',
      d: `M ${from[0]} ${from[1]} Q ${control[0]} ${control[1]} ${to[0]} ${to[1]}`,
      tone: 'bad', width: 2.4,
    },
    { t: 'polygon', points: [to, p1, p2], fill: 'bad', tone: 'bad' },
  ]
}
