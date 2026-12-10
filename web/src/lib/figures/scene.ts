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
type RollingSpec = Extract<FigureSpec, { kind: 'rolling' }>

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

/**
 * A round body rolling on a surface — flat ground or a slope. The
 * spec names the body and the choices (which way it travels, which
 * way friction points along the surface); every direction in the
 * drawing is computed: the centre sits one radius along the surface
 * normal from the contact point, the weight hangs straight down,
 * the normal is the surface normal itself, and the spin sense is
 * derived from the travel direction by rolling without slipping
 * (the contact point's rotational velocity must cancel the travel
 * velocity) — a spec cannot ask for a spin that contradicts its
 * travel, because there is no field for it.
 */
export function renderRolling(spec: RollingSpec): FigureDrawing {
  const th = ((spec.angle ?? 0) * Math.PI) / 180
  const ux = Math.cos(th)
  const uy = -Math.sin(th) // up-slope / rightward along the surface
  const nx = Math.sin(th)
  const ny = -Math.cos(th) // outward normal (surface -> centre)
  const R = 46
  const groundY = 302
  const surface: DrawNode[] = [
    { t: 'line', x1: 30, y1: groundY, x2: 452, y2: groundY, tone: 'body', width: 2.2 },
  ]
  for (let x = 38; x < 448; x += 14) {
    surface.push({ t: 'line', x1: x, y1: groundY, x2: x - 8, y2: groundY + 8, tone: 'muted', width: 1.1 })
  }
  // Contact point P and centre C.
  let P: [number, number]
  if (th > 0) {
    const base: [number, number] = [56, groundY]
    const top: [number, number] = [base[0] + 308 * ux, base[1] + 308 * uy]
    surface.push({ t: 'line', x1: base[0], y1: base[1], x2: top[0], y2: top[1], tone: 'body', width: 2.4 })
    surface.push({ t: 'line', x1: top[0], y1: top[1], x2: top[0], y2: groundY, tone: 'muted', width: 1.2, dash: true })
    const arcPts: Array<[number, number]> = []
    for (let i = 0; i <= 16; i++) {
      const a = (th * i) / 16
      arcPts.push([base[0] + 52 * Math.cos(a), base[1] - 52 * Math.sin(a)])
    }
    surface.push({
      t: 'path',
      d: arcPts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
      tone: 'muted', width: 1.4,
    })
    surface.push({ t: 'text', x: base[0] + 66, y: base[1] - 8, text: `${trimNum(spec.angle ?? 0)}°`, size: 15, tone: 'muted' })
    P = [base[0] + 168 * ux, base[1] + 168 * uy]
  } else {
    P = [216, groundY]
  }
  const C: [number, number] = [P[0] + R * nx, P[1] + R * ny]
  // Travel direction along the surface: forward is rightward on the
  // flat, down-slope on a slope; backward is its opposite.
  const fwd: [number, number] = th > 0 ? [-ux, -uy] : [1, 0]
  const tHat: [number, number] = spec.direction === 'backward' ? [-fwd[0], -fwd[1]] : fwd
  const bodyKind = spec.body ?? 'disc'
  const body: DrawNode[] = [
    { t: 'circle', cx: C[0], cy: C[1], r: R, tone: 'warn', width: 2.4 },
  ]
  if (bodyKind === 'ring') {
    body.push({ t: 'circle', cx: C[0], cy: C[1], r: R * 0.55, tone: 'warn', width: 1.8 })
  }
  if (bodyKind === 'sphere') {
    const dx = R * 0.45
    const dy = R * 0.89
    body.push({
      t: 'path',
      d: `M ${C[0] - dx} ${C[1] - dy} Q ${C[0] + R * 0.3} ${C[1]} ${C[0] - dx} ${C[1] + dy}`,
      tone: 'warn', width: 1.6,
    })
  }
  // A spoke, so the spin reads: centre dot, a line to the rim, and
  // the radius line down to the contact point.
  const spokeA = Math.atan2(ny, nx) + 0.7
  body.push({ t: 'line', x1: C[0], y1: C[1], x2: C[0] + R * Math.cos(spokeA), y2: C[1] + R * Math.sin(spokeA), tone: 'warn', width: 2 })
  body.push({ t: 'line', x1: C[0], y1: C[1], x2: P[0], y2: P[1], tone: 'muted', width: 1.2, dash: true })
  body.push({ t: 'circle', cx: C[0], cy: C[1], r: 3, fill: 'warn' })
  body.push({ t: 'circle', cx: P[0], cy: P[1], r: 3, fill: 'body' })
  if (spec.bodyLabel) {
    body.push({ t: 'text', x: C[0], y: C[1] - R - 12, text: spec.bodyLabel, size: 15, anchor: 'middle' })
  }
  const forcesWanted = spec.forces ?? (spec.frictionDir !== undefined ? ['weight', 'normal', 'friction'] : ['weight', 'normal'])
  const forces: DrawNode[] = []
  const arrowFrom = (O: [number, number], dx: number, dy: number, len: number, label: string, tone: string, side = false) => {
    const mag = Math.hypot(dx, dy) || 1
    const ex = O[0] + (dx / mag) * len
    const ey = O[1] + (dy / mag) * len
    forces.push({ t: 'arrow', x1: O[0], y1: O[1], x2: ex, y2: ey, tone, width: 2.4 })
    if (side) {
      // The label rides beside the shaft: beyond the tip it would
      // cross the surface (the weight) or bury itself in the body
      // (the normal).
      const px = (-dy / mag) * 16
      const py = (-dx / mag) * 16
      forces.push({ t: 'text', x: O[0] + (dx / mag) * len * 0.62 + px, y: O[1] + (dy / mag) * len * 0.62 + py + 5, text: label, size: 15, tone, anchor: 'middle' })
    } else {
      forces.push({ t: 'text', x: ex + (dx / mag) * 16, y: ey + (dy / mag) * 16 + 5, text: label, size: 15, tone, anchor: 'middle' })
    }
  }
  if (forcesWanted.includes('weight')) {
    // The centre sits one radius above the surface, so a weight
    // arrow longer than the vertical drop to the surface plane
    // would pierce the ground: stop just above it.
    const drop = R / Math.max(0.35, Math.cos(th))
    arrowFrom(C, 0, 1, Math.min(84, drop - 2), 'mg', 'bad', true)
  }
  if (forcesWanted.includes('normal')) arrowFrom(P, nx, ny, 80, 'N', 'accent', true)
  if (forcesWanted.includes('friction')) {
    const s = spec.frictionDir === 'backward' ? -1 : 1
    arrowFrom(P, s * tHat[0], s * tHat[1], 64, 'f', 'warn')
  }
  const motion: DrawNode[] = []
  if (spec.showVelocity !== false) {
    const ex = C[0] + tHat[0] * 82
    const ey = C[1] + tHat[1] * 82
    motion.push({ t: 'arrow', x1: C[0], y1: C[1], x2: ex, y2: ey, tone: 'good', width: 2.4 })
    motion.push({ t: 'text', x: ex + tHat[0] * 14, y: ey + tHat[1] * 14 + 5, text: 'v', size: 16, tone: 'good', anchor: 'middle' })
  }
  if (spec.showOmega !== false) {
    // Rolling without slipping: the contact point's rotational
    // velocity cancels the travel velocity. uRot is the contact
    // point's tangential direction for a screen-clockwise spin.
    const uRot: [number, number] = [ny, -nx]
    const rotSign = -Math.sign(uRot[0] * tHat[0] + uRot[1] * tHat[1]) || 1
    const rO = R + 17
    const a0 = (-150 * Math.PI) / 180
    const a1 = (-30 * Math.PI) / 180
    const pts: Array<[number, number]> = []
    const N = 20
    for (let i = 0; i <= N; i++) {
      const f = rotSign > 0 ? i / N : 1 - i / N
      const a = a0 + (a1 - a0) * f
      pts.push([C[0] + rO * Math.cos(a), C[1] + rO * Math.sin(a)])
    }
    motion.push({
      t: 'path',
      d: pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
      tone: 'good', width: 2.2,
    })
    // Arrowhead at the arc's end, along its tangent.
    const end = pts[N]
    const prev = pts[N - 2]
    const tx = end[0] - prev[0]
    const ty = end[1] - prev[1]
    const tm = Math.hypot(tx, ty) || 1
    const uxT = tx / tm
    const uyT = ty / tm
    for (const s of [1, -1]) {
      const bx = -uxT * Math.cos(0.45) + s * -uyT * Math.sin(0.45)
      const by = -uyT * Math.cos(0.45) + s * uxT * Math.sin(0.45)
      motion.push({ t: 'line', x1: end[0], y1: end[1], x2: end[0] + bx * 13, y2: end[1] + by * 13, tone: 'good', width: 2.2 })
    }
    motion.push({ t: 'text', x: C[0], y: C[1] - rO - 10, text: 'ω', size: 17, tone: 'good', anchor: 'middle' })
  }
  return {
    width: 480, height: 360,
    groups: [
      { id: 'surface', nodes: surface },
      { id: 'body', nodes: body },
      ...(forces.length ? [{ id: 'forces', nodes: forces }] : []),
      ...(motion.length ? [{ id: 'motion', nodes: motion }] : []),
    ],
    facts: { angle: spec.angle ?? 0, body: bodyKind },
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100
}
function trimNum(v: number): string {
  return Number.isInteger(v) ? String(v) : String(round2(v))
}
