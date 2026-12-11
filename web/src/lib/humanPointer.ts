/**
 * Human tablet red pointer (Suyash, 2026-12-11): a teacher pointing
 * on a tablet, not geometry. Imperfect wobbly ellipse (never a
 * perfect circle), wavy underline with a flick tail, variable pen
 * width like hand pressure, overshoot past the close, glowing tip
 * while drawing, then the stroke holds and VANISHES (fade erase).
 *
 * One shared implementation for the QIS walk board and the Concept
 * Sheet teacher. Reveal progress is driven by the caller from the
 * Neerja audio clock (currentTime/duration) — never a free timer
 * when voice is playing; a timed fallback only covers voice failure.
 */
export type PointerKind = 'circle' | 'underline' | 'tap'
export interface PointerRect { left: number; top: number; width: number; height: number }
type Pt = [number, number]

const RED = '255,64,64'

function seeded(seed: number) {
  let s = Math.floor(Math.abs(seed)) % 2147483647 || 1234567
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 }
}

/** Wobbly hand ellipse: radius wobble, slight tilt, overshoot tail. */
export function jitterEllipse(cx: number, cy: number, rx: number, ry: number, seed = 1): Pt[] {
  const rnd = seeded(seed)
  const wob: number[] = []
  for (let i = 0; i < 9; i++) wob.push(0.92 + rnd() * 0.16)
  const tilt = (rnd() - 0.5) * 0.14
  const start = -0.4 + rnd() * 0.8
  const turns = 1.12 + rnd() * 0.22 // overshoot, like a hand closing a circle
  const pts: Pt[] = []
  for (let i = 0; i <= 90; i++) {
    const p = i / 90
    const t = start + p * Math.PI * 2 * turns
    const w = wob[Math.floor(i / 10) % 9]
    const ease = 1 - Math.pow(Math.abs(p - 0.5) * 2, 3) * 0.04
    const x = Math.cos(t) * rx * w * ease
    const y = Math.sin(t) * ry * w * ease
    pts.push([
      cx + x * Math.cos(tilt) - y * Math.sin(tilt) + (rnd() - 0.5) * 2.2,
      cy + x * Math.sin(tilt) + y * Math.cos(tilt) + (rnd() - 0.5) * 2.2,
    ])
  }
  return pts
}

/** Wavy hand underline with lift and a small flick tail. */
export function underlinePoints(x1: number, x2: number, y: number, seed = 1): Pt[] {
  const rnd = seeded(seed)
  const lift = (rnd() - 0.5) * 6
  const pts: Pt[] = []
  for (let i = 0; i <= 60; i++) {
    const p = i / 60
    pts.push([x1 + (x2 - x1) * p, y + Math.sin(p * Math.PI * 2.2) * 2.4 + lift * p * p + (rnd() - 0.5) * 1.6])
  }
  pts.push([x2 + 7, y - 3], [x2 + 11, y - 7])
  return pts
}

export function gesturePoints(kind: PointerKind, r: PointerRect, seed: number): Pt[] {
  if (kind === 'underline') return underlinePoints(r.left - 2, r.left + r.width + 2, r.top + r.height + 5, seed)
  if (kind === 'tap') return jitterEllipse(r.left + r.width / 2, r.top + r.height / 2, 16, 13, seed)
  const pad = 10
  return jitterEllipse(r.left + r.width / 2, r.top + r.height / 2, r.width / 2 + pad, r.height / 2 + pad * 0.8, seed)
}

interface Stroke {
  kind: PointerKind
  /** Live target rect (canvas-local coords) — re-read every frame so
   *  the stroke stays glued while the page/board scrolls under it. */
  target: () => PointerRect | null
  seed: number
  t0: number
  dur: number
  hold: number
  /** External voice-clock progress 0..1; null = timed fallback. */
  progress: number | null
  doneAt: number | null
}

export class HumanPointerCanvas {
  private ctx: CanvasRenderingContext2D | null
  private strokes: Stroke[] = []
  private raf = 0
  private dpr = 1
  private ro: ResizeObserver | null = null
  private destroyed = false

  private canvas: HTMLCanvasElement
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.resize()
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      this.ro = new ResizeObserver(() => this.resize())
      this.ro.observe(canvas.parentElement)
    }
  }

  private resize() {
    const w = this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || window.innerHeight
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.canvas.width = Math.max(1, Math.round(w * this.dpr))
    this.canvas.height = Math.max(1, Math.round(h * this.dpr))
    this.draw(performance.now())
  }

  /** Start a gesture. Returns a handle to drive it from the voice clock. */
  gesture(kind: PointerKind, target: () => PointerRect | null, opts: { dur?: number; hold?: number; voiceDriven?: boolean } = {}) {
    const stroke: Stroke = {
      kind, target,
      seed: Math.random() * 1e9,
      t0: performance.now(),
      dur: opts.dur ?? (kind === 'underline' ? 650 : kind === 'tap' ? 420 : 850),
      hold: opts.hold ?? 1500,
      progress: opts.voiceDriven ? 0 : null,
      doneAt: null,
    }
    this.strokes.push(stroke)
    this.loop()
    return {
      /** fraction = Neerja clip currentTime/duration. The hand
       *  finishes the gesture in the first ~70% of the spoken line,
       *  then holds while she finishes the sentence. */
      setProgress: (fraction: number) => { stroke.progress = Math.min(1, Math.max(0, fraction)) },
      finish: () => { if (stroke.doneAt == null) stroke.doneAt = performance.now() },
    }
  }

  clear() { this.strokes = []; this.draw(performance.now()) }
  destroy() {
    this.destroyed = true
    cancelAnimationFrame(this.raf)
    this.ro?.disconnect()
    this.strokes = []
  }

  private loop() {
    if (this.raf || this.destroyed) return
    const tick = (t: number) => {
      this.draw(t)
      this.strokes = this.strokes.filter((s) => {
        const end = (s.doneAt ?? s.t0 + s.dur + s.hold) + 700
        return t < end || (s.progress != null && s.doneAt == null)
      })
      this.raf = this.strokes.length && !this.destroyed ? requestAnimationFrame(tick) : 0
    }
    this.raf = requestAnimationFrame(tick)
  }

  private draw(t: number) {
    const c = this.ctx
    if (!c) return
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    c.clearRect(0, 0, this.canvas.width, this.canvas.height)
    c.lineCap = 'round'
    c.lineJoin = 'round'
    const reduce = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    for (const s of this.strokes) {
      const rect = s.target()
      if (!rect || rect.width <= 0 || rect.height <= 0) continue
      const pts = gesturePoints(s.kind, rect, s.seed)
      const reveal = reduce ? 1
        : s.progress != null ? Math.min(1, s.progress / 0.7)
        : Math.min(1, (t - s.t0) / s.dur)
      const fadeT = s.doneAt ?? (s.progress != null ? Infinity : s.t0 + s.dur + s.hold)
      const alpha = t > fadeT ? Math.max(0, 1 - (t - fadeT) / 700) : 1 // vanish
      if (alpha <= 0) continue
      const n = Math.max(2, Math.floor(pts.length * reveal))
      for (let i = 1; i < n; i++) {
        const q = i / pts.length
        const pressure = Math.sin(q * Math.PI) // light start/end, pressed middle
        c.strokeStyle = `rgba(${RED},${alpha * (0.82 + 0.18 * pressure)})`
        c.lineWidth = 2.1 + 2.3 * pressure
        c.beginPath()
        c.moveTo(pts[i - 1][0], pts[i - 1][1])
        c.lineTo(pts[i][0], pts[i][1])
        c.stroke()
      }
      if (reveal < 1 && !reduce) {
        const tip = pts[n - 1]
        const g = c.createRadialGradient(tip[0], tip[1], 0, tip[0], tip[1], 11)
        g.addColorStop(0, `rgba(${RED},.95)`)
        g.addColorStop(1, `rgba(${RED},0)`)
        c.fillStyle = g
        c.beginPath()
        c.arc(tip[0], tip[1], 11, 0, 7)
        c.fill()
      }
    }
  }
}
