/**
 * scene.ts — computed physics scenes. The spec carries a few numbers
 * (focal length, object distance, slope angle); the code does the
 * physics first — image position from the lens/mirror formula, force
 * directions from the slope angle — and only then draws. Rays meet at
 * the image because the image was computed, not eyeballed.
 */
import type { DrawNode, FigureDrawing, FigureSpec } from './spec.ts'

type LensSpec = Extract<FigureSpec, { kind: 'lens' }>
type MirrorSpec = Extract<FigureSpec, { kind: 'mirror' }>
type SilveredSpec = Extract<FigureSpec, { kind: 'silvered-lens' }>
type InclineSpec = Extract<FigureSpec, { kind: 'incline' }>

const AXIS_Y = 205

function opticsScale(extent: number): number {
  return Math.min(19, 205 / Math.max(extent, 6))
}

export function renderLens(spec: LensSpec): FigureDrawing {
  const f = spec.f
  const u = spec.objectDistance
  const h = spec.objectHeight ?? 3
  const v = (u * f) / (u - f)
  const m = -v / u
  const hi = h * m
  const extent = Math.max(u, Math.abs(v), 2 * f)
  const s = opticsScale(extent)
  const cx = 240
  const objX = cx - u * s
  const imgX = cx + v * s
  const objTop = AXIS_Y - h * s
  const imgTop = AXIS_Y - hi * s
  const setup: DrawNode[] = [
    { t: 'line', x1: 24, y1: AXIS_Y, x2: 456, y2: AXIS_Y, tone: 'muted', width: 1.4 },
    {
      t: 'path',
      d: `M ${cx} ${AXIS_Y - 118} Q ${cx + 17} ${AXIS_Y} ${cx} ${AXIS_Y + 118} Q ${cx - 17} ${AXIS_Y} ${cx} ${AXIS_Y - 118} Z`,
      tone: 'accent', width: 2, fill: 'accent-soft',
    },
    { t: 'line', x1: cx, y1: AXIS_Y - 132, x2: cx, y2: AXIS_Y - 118, tone: 'accent', width: 2 },
    { t: 'line', x1: cx, y1: AXIS_Y + 118, x2: cx, y2: AXIS_Y + 132, tone: 'accent', width: 2 },
  ]
  for (const [dx, label] of [[-f, 'F'], [f, 'F'], [-2 * f, '2F'], [2 * f, '2F']] as Array<[number, string]>) {
    setup.push({ t: 'circle', cx: cx + dx * s, cy: AXIS_Y, r: 2.6, fill: 'accent' })
    setup.push({ t: 'text', x: cx + dx * s, y: AXIS_Y + 22, text: label, size: 14, tone: 'muted', anchor: 'middle' })
  }
  const object: DrawNode[] = [
    { t: 'arrow', x1: objX, y1: AXIS_Y, x2: objX, y2: objTop, tone: 'body', width: 2.6 },
    { t: 'text', x: objX, y: objTop - 10, text: 'Object', size: 14, anchor: 'middle' },
  ]
  const real = v > 0
  const image: DrawNode[] = [
    { t: 'arrow', x1: imgX, y1: AXIS_Y, x2: imgX, y2: imgTop, tone: 'good', width: 2.6, dash: !real },
    { t: 'text', x: imgX, y: imgTop + (hi < 0 ? 22 : -10), text: 'Image', size: 14, tone: 'good', anchor: 'middle' },
  ]
  const rays: DrawNode[] = []
  // Parallel ray: to the lens plane at object-tip height, then through
  // the far focal point to the image tip.
  rays.push({ t: 'line', x1: objX, y1: objTop, x2: cx, y2: objTop, tone: 'warn', width: 2 })
  rays.push({ t: 'line', x1: cx, y1: objTop, x2: imgX, y2: imgTop, tone: 'warn', width: 2, dash: !real })
  if (real) {
    rays.push({ t: 'line', x1: imgX, y1: imgTop, x2: imgX + (imgX - cx) * 0.22, y2: imgTop + (imgTop - objTop) * 0.22, tone: 'warn', width: 1.4, dash: true })
  }
  // Central ray: straight through the optical centre.
  rays.push({ t: 'line', x1: objX, y1: objTop, x2: imgX, y2: imgTop, tone: 'accent', width: 2, dash: !real })
  // Focal ray: through the near focal point, out parallel.
  const slopeY = (AXIS_Y - objTop) / (f * s) // tip -> near F point (screen coords)
  const yLens2 = objTop + slopeY * (cx - objX)
  rays.push({ t: 'line', x1: objX, y1: objTop, x2: cx, y2: yLens2, tone: 'violet', width: 2 })
  rays.push({ t: 'line', x1: cx, y1: yLens2, x2: imgX, y2: imgTop, tone: 'violet', width: 2, dash: !real })
  return {
    width: 480, height: 360,
    groups: [
      { id: 'setup', nodes: setup },
      { id: 'object', nodes: object },
      { id: 'image', nodes: image },
      { id: 'rays', nodes: rays },
    ],
    facts: { imageDistance: round2(v), magnification: round2(m) },
  }
}

function mirrorScene(spec: { f: number; u: number; h: number; silvered: boolean; convex: boolean }): FigureDrawing {
  const { u, h, silvered, convex } = spec
  const F = convex ? -spec.f : spec.f
  // Mirror formula (distances in front positive): 1/v + 1/u = 1/F.
  const v = convex ? (F * u) / (u - F) : (F * u) / (u - F)
  const m = -v / u
  const hi = h * m
  const extent = Math.max(u, Math.abs(v), 2 * Math.abs(F), 6)
  const s = opticsScale(extent)
  const poleX = 392
  const objX = poleX - u * s
  const imgX = poleX - v * s
  const objTop = AXIS_Y - h * s
  const imgTop = AXIS_Y - hi * s
  const setup: DrawNode[] = [
    { t: 'line', x1: 24, y1: AXIS_Y, x2: 456, y2: AXIS_Y, tone: 'muted', width: 1.4 },
  ]
  if (silvered) {
    setup.push({
      t: 'path',
      d: `M ${poleX} ${AXIS_Y - 118} L ${poleX} ${AXIS_Y + 118} Q ${poleX - 26} ${AXIS_Y} ${poleX} ${AXIS_Y - 118} Z`,
      tone: 'accent', width: 2, fill: 'accent-soft',
    })
    for (let y = AXIS_Y - 108; y < AXIS_Y + 108; y += 16) {
      setup.push({ t: 'line', x1: poleX + 3, y1: y, x2: poleX + 13, y2: y + 9, tone: 'muted', width: 1.4 })
    }
    setup.push({ t: 'text', x: poleX + 16, y: AXIS_Y + 142, text: 'silvered', size: 13, tone: 'muted', anchor: 'middle' })
  } else if (convex) {
    setup.push({
      t: 'path',
      d: `M ${poleX} ${AXIS_Y - 118} Q ${poleX + 22} ${AXIS_Y} ${poleX} ${AXIS_Y + 118}`,
      tone: 'accent', width: 2.4,
    })
    for (let y = AXIS_Y - 108; y < AXIS_Y + 108; y += 16) {
      const t = (y - (AXIS_Y - 118)) / 236
      const bx = poleX + 22 * 2 * t * (1 - t) * 2
      setup.push({ t: 'line', x1: bx + 2, y1: y, x2: bx + 12, y2: y + 9, tone: 'muted', width: 1.4 })
    }
  } else {
    setup.push({
      t: 'path',
      d: `M ${poleX} ${AXIS_Y - 118} Q ${poleX - 22} ${AXIS_Y} ${poleX} ${AXIS_Y + 118}`,
      tone: 'accent', width: 2.4,
    })
    for (let y = AXIS_Y - 108; y < AXIS_Y + 108; y += 16) {
      const t = (y - (AXIS_Y - 118)) / 236
      const bx = poleX - 22 * 2 * t * (1 - t) * 2
      setup.push({ t: 'line', x1: bx + 2, y1: y, x2: bx + 12, y2: y + 9, tone: 'muted', width: 1.4 })
    }
  }
  const fX = poleX - F * s
  const cX = poleX - 2 * F * s
  setup.push({ t: 'circle', cx: fX, cy: AXIS_Y, r: 2.6, fill: 'accent' })
  setup.push({ t: 'text', x: fX, y: AXIS_Y + 22, text: 'F', size: 14, tone: 'muted', anchor: 'middle' })
  if (!convex) {
    setup.push({ t: 'circle', cx: cX, cy: AXIS_Y, r: 2.6, fill: 'accent' })
    setup.push({ t: 'text', x: cX, y: AXIS_Y + 22, text: 'C', size: 14, tone: 'muted', anchor: 'middle' })
  }
  const object: DrawNode[] = [
    { t: 'arrow', x1: objX, y1: AXIS_Y, x2: objX, y2: objTop, tone: 'body', width: 2.6 },
    { t: 'text', x: objX, y: objTop - 10, text: 'Object', size: 14, anchor: 'middle' },
  ]
  const real = v > 0
  const image: DrawNode[] = [
    { t: 'arrow', x1: imgX, y1: AXIS_Y, x2: imgX, y2: imgTop, tone: 'good', width: 2.6, dash: !real },
    { t: 'text', x: imgX, y: imgTop + (hi < 0 ? 22 : -10), text: 'Image', size: 14, tone: 'good', anchor: 'middle' },
  ]
  const rays: DrawNode[] = []
  const meetX = poleX - 8
  // Parallel ray -> reflects through F.
  rays.push({ t: 'line', x1: objX, y1: objTop, x2: meetX, y2: objTop, tone: 'warn', width: 2 })
  rays.push({ t: 'line', x1: meetX, y1: objTop, x2: imgX, y2: imgTop, tone: 'warn', width: 2, dash: !real })
  // Pole ray -> reflects symmetrically to the image tip.
  rays.push({ t: 'line', x1: objX, y1: objTop, x2: poleX, y2: AXIS_Y, tone: 'accent', width: 2 })
  rays.push({ t: 'line', x1: poleX, y1: AXIS_Y, x2: imgX, y2: imgTop, tone: 'accent', width: 2, dash: !real })
  // Focal ray -> reflects parallel (concave/silvered only).
  if (!convex) {
    const yy = AXIS_Y - hi * s // reflected ray runs at image-tip height
    rays.push({ t: 'line', x1: objX, y1: objTop, x2: meetX, y2: yy, tone: 'violet', width: 2 })
    rays.push({ t: 'line', x1: meetX, y1: yy, x2: imgX, y2: imgTop, tone: 'violet', width: 2, dash: !real })
  }
  return {
    width: 480, height: 360,
    groups: [
      { id: 'setup', nodes: setup },
      { id: 'object', nodes: object },
      { id: 'image', nodes: image },
      { id: 'rays', nodes: rays },
    ],
    facts: { imageDistance: round2(v), magnification: round2(m), ...(silvered ? { effectiveF: round2(spec.f) } : {}) },
  }
}

export function renderMirror(spec: MirrorSpec): FigureDrawing {
  return mirrorScene({
    f: spec.f, u: spec.objectDistance, h: spec.objectHeight ?? 3,
    silvered: false, convex: !!spec.convex,
  })
}

export function renderSilveredLens(spec: SilveredSpec): FigureDrawing {
  // A silvered plano-convex lens acts as a concave mirror whose
  // focal length is half the lens's (light refracts in, reflects,
  // refracts out). The code does that arithmetic; the drawing then
  // follows mirror rules with F = f/2.
  return mirrorScene({
    f: spec.f / 2, u: spec.objectDistance, h: spec.objectHeight ?? 3,
    silvered: true, convex: false,
  })
}

export function renderIncline(spec: InclineSpec): FigureDrawing {
  const th = (spec.angle * Math.PI) / 180
  const base: [number, number] = [56, 302]
  const L = 308
  const top: [number, number] = [base[0] + L * Math.cos(th), base[1] - L * Math.sin(th)]
  const ux = Math.cos(th)
  const uy = -Math.sin(th) // up-slope, screen coords
  const nx = Math.sin(th)
  const ny = -Math.cos(th) // outward normal, screen coords
  const slope: DrawNode[] = [
    { t: 'line', x1: 30, y1: base[1], x2: 452, y2: base[1], tone: 'body', width: 2.2 },
    { t: 'line', x1: base[0], y1: base[1], x2: top[0], y2: top[1], tone: 'body', width: 2.4 },
    { t: 'line', x1: top[0], y1: top[1], x2: top[0], y2: base[1], tone: 'muted', width: 1.2, dash: true },
  ]
  for (let x = 38; x < 448; x += 14) {
    slope.push({ t: 'line', x1: x, y1: base[1], x2: x - 8, y2: base[1] + 8, tone: 'muted', width: 1.1 })
  }
  const arcPts: Array<[number, number]> = []
  for (let i = 0; i <= 16; i++) {
    const a = (th * i) / 16
    arcPts.push([base[0] + 52 * Math.cos(a), base[1] - 52 * Math.sin(a)])
  }
  slope.push({
    t: 'path',
    d: arcPts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
    tone: 'muted', width: 1.4,
  })
  slope.push({ t: 'text', x: base[0] + 66, y: base[1] - 8, text: `${trimNum(spec.angle)}°`, size: 15, tone: 'muted' })
  // Block centred d units up-slope, sitting on the surface.
  const d = 128
  const bw = 66
  const bh = 42
  const foot: [number, number] = [base[0] + d * ux, base[1] + d * uy]
  const corner = (a: number, b: number): [number, number] => [
    foot[0] + a * ux + b * nx, foot[1] + a * uy + b * ny,
  ]
  const blockPts: Array<[number, number]> = [corner(-bw / 2, 0), corner(bw / 2, 0), corner(bw / 2, bh), corner(-bw / 2, bh)]
  const block: DrawNode[] = [
    { t: 'polygon', points: blockPts, tone: 'warn', fill: 'warn-soft', width: 2 },
  ]
  const centre = corner(0, bh / 2)
  if (spec.blockLabel) {
    const lc = corner(0, bh + 16)
    block.push({ t: 'text', x: lc[0], y: lc[1], text: spec.blockLabel, size: 15, anchor: 'middle' })
  }
  const rope: DrawNode[] = []
  if (spec.hangingMass) {
    const pulleyC: [number, number] = [top[0] + 6, top[1] - 12]
    rope.push({ t: 'circle', cx: pulleyC[0], cy: pulleyC[1], r: 15, tone: 'accent', width: 2 })
    rope.push({ t: 'circle', cx: pulleyC[0], cy: pulleyC[1], r: 2.6, fill: 'accent' })
    rope.push({ t: 'line', x1: pulleyC[0], y1: pulleyC[1], x2: pulleyC[0] + 18, y2: pulleyC[1] - 18, tone: 'accent', width: 2 })
    const attach = corner(bw / 2, bh)
    const tanPt: [number, number] = [pulleyC[0] - 13, pulleyC[1] + 6]
    rope.push({ t: 'line', x1: attach[0], y1: attach[1], x2: tanPt[0], y2: tanPt[1], tone: 'muted', width: 1.8 })
    const hangTop: [number, number] = [pulleyC[0] + 13, pulleyC[1] + 4]
    rope.push({ t: 'line', x1: hangTop[0], y1: hangTop[1], x2: hangTop[0], y2: hangTop[1] + 62, tone: 'muted', width: 1.8 })
    rope.push({
      t: 'rect', x: hangTop[0] - 21, y: hangTop[1] + 62, w: 42, h: 34,
      tone: 'good', fill: 'good-soft', width: 2,
    })
  }
  const forcesWanted = spec.forces ?? ['weight', 'normal', ...(spec.hangingMass ? ['tension'] : []), ...(spec.friction ? ['friction'] : [])]
  const forces: DrawNode[] = []
  const O = centre
  const arrow = (dx: number, dy: number, len: number, label: string, tone: string, labelDy = 0) => {
    const mag = Math.hypot(dx, dy) || 1
    const ex = O[0] + (dx / mag) * len
    const ey = O[1] + (dy / mag) * len
    forces.push({ t: 'arrow', x1: O[0], y1: O[1], x2: ex, y2: ey, tone, width: 2.4 })
    forces.push({ t: 'text', x: ex + (dx / mag) * 14, y: ey + (dy / mag) * 14 + labelDy, text: label, size: 15, tone, anchor: 'middle' })
  }
  if (forcesWanted.includes('weight')) arrow(0, 1, 82, 'mg', 'bad', 10)
  if (forcesWanted.includes('normal')) arrow(nx, ny, 80, 'N', 'accent')
  if (forcesWanted.includes('component')) arrow(-ux, -uy, 74, 'mg sin θ', 'violet')
  if (forcesWanted.includes('tension')) arrow(ux, uy, 84, 'T', 'violet')
  if (forcesWanted.includes('friction')) arrow(ux, uy, 62, 'f', 'warn')
  return {
    width: 480, height: 360,
    groups: [
      { id: 'slope', nodes: slope },
      { id: 'block', nodes: block },
      ...(rope.length ? [{ id: 'rope', nodes: rope }] : []),
      { id: 'forces', nodes: forces },
    ],
    facts: { angle: spec.angle },
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100
}
function trimNum(v: number): string {
  return Number.isInteger(v) ? String(v) : String(round2(v))
}
