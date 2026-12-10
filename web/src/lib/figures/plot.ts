/**
 * plot.ts — the maths plot route: a function expression (or a conic,
 * or Argand points) sampled and drawn by code. The expression runs
 * through a small safe evaluator — no `eval`, no access to anything
 * but x and the maths functions below. Declared breaks and
 * asymptotes split the curve, so the two branches of a rational
 * function can never be joined by a stray line, and step functions
 * draw as true steps with open/closed dots.
 */
import type { DrawNode, FigureDrawing, FigureSpec } from './spec.ts'

type PlotSpec = Extract<FigureSpec, { kind: 'plot' }>

type Ast =
  | { op: 'num'; v: number }
  | { op: 'x' }
  | { op: 'neg'; a: Ast }
  | { op: 'add' | 'sub' | 'mul' | 'div' | 'pow'; a: Ast; b: Ast }
  | { op: 'fn'; name: string; args: Ast[] }

const FUNCTIONS: Record<string, (args: number[]) => number> = {
  abs: ([a]) => Math.abs(a),
  floor: ([a]) => Math.floor(a),
  ceil: ([a]) => Math.ceil(a),
  frac: ([a]) => a - Math.floor(a),
  sqrt: ([a]) => Math.sqrt(a),
  sin: ([a]) => Math.sin(a),
  cos: ([a]) => Math.cos(a),
  tan: ([a]) => Math.tan(a),
  asin: ([a]) => Math.asin(a),
  acos: ([a]) => Math.acos(a),
  atan: ([a]) => Math.atan(a),
  exp: ([a]) => Math.exp(a),
  log: ([a]) => Math.log(a),
  log10: ([a]) => Math.log10(a),
  sign: ([a]) => Math.sign(a),
  min: ([a, b]) => Math.min(a, b),
  max: ([a, b]) => Math.max(a, b),
}

export function parseExpression(src: string): Ast {
  // Tokenise, inserting implicit multiplication (2x, x(x+1), )( ).
  const tokens: Array<{ t: 'num' | 'id' | 'op'; v: string }> = []
  let i = 0
  const isDigit = (c: string) => c >= '0' && c <= '9'
  const isAlpha = (c: string) => /[A-Za-z]/.test(c)
  let prev: string | null = null
  while (i < src.length) {
    const c = src[i]
    if (c === ' ' || c === '\t') { i++; continue }
    let tok: { t: 'num' | 'id' | 'op'; v: string }
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1] ?? ''))) {
      let j = i
      while (j < src.length && (isDigit(src[j]) || src[j] === '.')) j++
      tok = { t: 'num', v: src.slice(i, j) }
      i = j
    } else if (isAlpha(c)) {
      let j = i
      while (j < src.length && (isAlpha(src[j]) || isDigit(src[j]))) j++
      tok = { t: 'id', v: src.slice(i, j) }
      i = j
    } else if ('+-*/^(),'.includes(c)) {
      tok = { t: 'op', v: c }
      i++
    } else {
      throw new Error(`plot: unexpected character "${c}"`)
    }
    const valueLike = prev === 'num' || prev === ')' || prev === 'x' || prev === 'const'
    if (valueLike && (tok.t === 'num' || tok.t === 'id' || tok.v === '(')) {
      tokens.push({ t: 'op', v: '*' })
    }
    tokens.push(tok)
    prev = tok.t === 'num' ? 'num' : tok.v === ')' ? ')' : tok.t === 'id' ? (tok.v === 'x' ? 'x' : 'id') : tok.v
    if (tok.t === 'id' && (tok.v === 'pi' || tok.v === 'e')) prev = 'const'
  }
  let pos = 0
  const peek = () => tokens[pos]
  const next = () => tokens[pos++]
  function parseExpr(): Ast {
    let a = parseTerm()
    while (peek()?.v === '+' || peek()?.v === '-') {
      const op = next().v === '+' ? 'add' : 'sub'
      a = { op, a, b: parseTerm() } as Ast
    }
    return a
  }
  function parseTerm(): Ast {
    let a = parseFactor()
    while (peek()?.v === '*' || peek()?.v === '/') {
      const op = next().v === '*' ? 'mul' : 'div'
      a = { op, a, b: parseFactor() } as Ast
    }
    return a
  }
  function parseFactor(): Ast {
    const base = parseUnary()
    if (peek()?.v === '^') {
      next()
      return { op: 'pow', a: base, b: parseFactor() }
    }
    return base
  }
  function parseUnary(): Ast {
    if (peek()?.v === '-') { next(); return { op: 'neg', a: parseUnary() } }
    if (peek()?.v === '+') { next(); return parseUnary() }
    return parseAtom()
  }
  function parseAtom(): Ast {
    const tok = next()
    if (!tok) throw new Error('plot: unexpected end of expression')
    if (tok.t === 'num') return { op: 'num', v: parseFloat(tok.v) }
    if (tok.v === '(') {
      const inner = parseExpr()
      if (next()?.v !== ')') throw new Error('plot: missing closing bracket')
      return inner
    }
    if (tok.t === 'id') {
      if (tok.v === 'x') return { op: 'x' }
      if (tok.v === 'pi') return { op: 'num', v: Math.PI }
      if (tok.v === 'e') return { op: 'num', v: Math.E }
      if (FUNCTIONS[tok.v]) {
        if (next()?.v !== '(') throw new Error(`plot: ${tok.v} needs brackets`)
        const args = [parseExpr()]
        while (peek()?.v === ',') { next(); args.push(parseExpr()) }
        if (next()?.v !== ')') throw new Error('plot: missing closing bracket')
        return { op: 'fn', name: tok.v, args }
      }
      throw new Error(`plot: unknown name "${tok.v}"`)
    }
    throw new Error(`plot: unexpected "${tok.v}"`)
  }
  const ast = parseExpr()
  if (pos !== tokens.length) throw new Error('plot: trailing characters in expression')
  return ast
}

export function evaluateAst(ast: Ast, x: number): number {
  switch (ast.op) {
    case 'num': return ast.v
    case 'x': return x
    case 'neg': return -evaluateAst(ast.a, x)
    case 'add': return evaluateAst(ast.a, x) + evaluateAst(ast.b, x)
    case 'sub': return evaluateAst(ast.a, x) - evaluateAst(ast.b, x)
    case 'mul': return evaluateAst(ast.a, x) * evaluateAst(ast.b, x)
    case 'div': return evaluateAst(ast.a, x) / evaluateAst(ast.b, x)
    case 'pow': return Math.pow(evaluateAst(ast.a, x), evaluateAst(ast.b, x))
    case 'fn': return FUNCTIONS[ast.name](ast.args.map((a) => evaluateAst(a, x)))
  }
}

export function evaluateExpression(src: string, x: number): number {
  return evaluateAst(parseExpression(src), x)
}

const W = 480
const H = 360
const L = 58
const R = 452
const T = 26
const B = 322

function niceStep(range: number): number {
  const raw = range / 5
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  for (const m of [1, 2, 5, 10]) if (raw <= m * mag) return m * mag
  return 10 * mag
}

export function renderPlot(spec: PlotSpec): FigureDrawing | null {
  const { xMin, xMax } = spec
  let ast: Ast | null = null
  if (spec.expression) {
    try {
      ast = parseExpression(spec.expression)
    } catch {
      return null
    }
  }
  // Y range: declared, or sampled from the expression/conic.
  let yMin = spec.yMin
  let yMax = spec.yMax
  if (yMin === undefined || yMax === undefined) {
    const samples: number[] = []
    if (ast) {
      for (let i = 0; i <= 200; i++) {
        const y = evaluateAst(ast, xMin + ((xMax - xMin) * i) / 200)
        if (Number.isFinite(y)) samples.push(y)
      }
    }
    if (spec.conic) {
      if (spec.conic.type === 'ellipse' || spec.conic.type === 'circle') samples.push(-spec.conic.a, spec.conic.a)
      if (spec.conic.type === 'parabola') samples.push(0, (xMax * xMax) / (4 * spec.conic.a))
      if (spec.conic.type === 'hyperbola' && spec.conic.b) samples.push(-spec.conic.b, spec.conic.b)
    }
    for (const p of spec.points ?? []) samples.push(p.y)
    if (!samples.length) return null
    const lo = Math.min(...samples, 0)
    const hi = Math.max(...samples, 0)
    const pad = (hi - lo || 2) * 0.18
    yMin = lo - pad
    yMax = hi + pad
  }
  const X = (x: number) => L + ((x - xMin) / (xMax - xMin)) * (R - L)
  const Y = (y: number) => B - ((y - yMin!) / (yMax! - yMin!)) * (B - T)
  const axes: DrawNode[] = []
  const y0 = Math.min(Math.max(0, yMin!), yMax!)
  const x0 = Math.min(Math.max(0, xMin), xMax)
  axes.push({ t: 'arrow', x1: L - 8, y1: Y(y0), x2: R + 8, y2: Y(y0), tone: 'muted', width: 1.6 })
  axes.push({ t: 'arrow', x1: X(x0), y1: B + 8, x2: X(x0), y2: T - 8, tone: 'muted', width: 1.6 })
  const xStep = niceStep(xMax - xMin)
  for (let v = Math.ceil(xMin / xStep) * xStep; v <= xMax; v += xStep) {
    if (Math.abs(v) < xStep / 100) continue
    axes.push({ t: 'line', x1: X(v), y1: Y(y0) - 4, x2: X(v), y2: Y(y0) + 4, tone: 'muted', width: 1.2 })
    axes.push({ t: 'text', x: X(v), y: Y(y0) + 20, text: fmt(v), size: 13, tone: 'muted', anchor: 'middle' })
  }
  const yStep = niceStep(yMax! - yMin!)
  for (let v = Math.ceil(yMin! / yStep) * yStep; v <= yMax!; v += yStep) {
    if (Math.abs(v) < yStep / 100) continue
    axes.push({ t: 'line', x1: X(x0) - 4, y1: Y(v), x2: X(x0) + 4, y2: Y(v), tone: 'muted', width: 1.2 })
    axes.push({ t: 'text', x: X(x0) - 8, y: Y(v) + 4, text: fmt(v), size: 13, tone: 'muted', anchor: 'end' })
  }
  if (spec.xlabel) axes.push({ t: 'text', x: R + 6, y: Y(y0) - 8, text: spec.xlabel, size: 15, tone: 'muted', anchor: 'end' })
  if (spec.ylabel) axes.push({ t: 'text', x: X(x0) + 8, y: Y(yMax!) + 4, text: spec.ylabel, size: 15, tone: 'muted', anchor: 'start' })

  const curve: DrawNode[] = []
  const marks: DrawNode[] = []
  const splits = [...(spec.breaks ?? []), ...(spec.asymptotes ?? [])].sort((a, b) => a - b)
  if (ast) {
    const N = 420
    let segment: Array<[number, number]> = []
    let prevY: number | null = null
    const flush = () => {
      if (segment.length > 1) {
        curve.push({
          t: 'path',
          d: segment.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
          tone: 'accent', width: 2.4,
        })
      }
      segment = []
    }
    for (let i = 0; i <= N; i++) {
      const x = xMin + ((xMax - xMin) * i) / N
      if (splits.some((s) => Math.abs(x - s) < (xMax - xMin) / N / 2)) {
        flush()
        prevY = null
        continue
      }
      const y = evaluateAst(ast, x)
      if (!Number.isFinite(y) || y < yMin! - (yMax! - yMin!) || y > yMax! + (yMax! - yMin!)) {
        flush()
        prevY = null
        continue
      }
      const py = Y(y)
      if (prevY !== null && Math.abs(py - prevY) > 110) {
        // A jump (step function or asymptote approach): end the old
        // segment with an open dot, start the new one closed.
        const lastX = segment.length ? segment[segment.length - 1][0] : X(x)
        const lastY = segment.length ? segment[segment.length - 1][1] : prevY
        flush()
        marks.push({ t: 'circle', cx: lastX, cy: lastY, r: 3.4, fill: 'none', tone: 'accent', width: 2 })
        marks.push({ t: 'circle', cx: X(x), cy: py, r: 3.4, fill: 'accent', tone: 'accent' })
      }
      segment.push([X(x), py])
      prevY = py
    }
    flush()
    for (const s of spec.asymptotes ?? []) {
      curve.push({ t: 'line', x1: X(s), y1: T, x2: X(s), y2: B, tone: 'muted', width: 1.2, dash: true })
    }
  }
  if (spec.conic) {
    const { type, a, b } = spec.conic
    const pts: Array<[number, number]> = []
    if (type === 'ellipse' || type === 'circle') {
      const bb = type === 'circle' ? a : (b ?? a)
      for (let i = 0; i <= 120; i++) {
        const th = (i / 120) * Math.PI * 2
        pts.push([X(a * Math.cos(th)), Y(bb * Math.sin(th))])
      }
      curve.push({ t: 'path', d: pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ') + ' Z', tone: 'accent', width: 2.4 })
      const c = Math.sqrt(Math.max(0, a * a - bb * bb))
      if (c > 0) {
        for (const fx of [-c, c]) {
          marks.push({ t: 'circle', cx: X(fx), cy: Y(0), r: 3.2, fill: 'body' })
          marks.push({ t: 'text', x: X(fx), y: Y(0) + 20, text: 'F', size: 13, tone: 'muted', anchor: 'middle' })
        }
      }
    } else if (type === 'parabola') {
      const seg: Array<[number, number]> = []
      for (let i = 0; i <= 200; i++) {
        const x = xMin + ((xMax - xMin) * i) / 200
        const y = (x * x) / (4 * a)
        if (y <= yMax!) seg.push([X(x), Y(y)])
      }
      if (seg.length > 1) curve.push({ t: 'path', d: seg.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '), tone: 'accent', width: 2.4 })
      marks.push({ t: 'circle', cx: X(0), cy: Y(a), r: 3.2, fill: 'body' })
      marks.push({ t: 'text', x: X(0) + 8, y: Y(a) + 4, text: 'F', size: 13, tone: 'muted' })
    } else if (type === 'hyperbola' && b) {
      for (const sgn of [1, -1]) {
        const seg: Array<[number, number]> = []
        for (let i = 0; i <= 200; i++) {
          const x = xMin + ((xMax - xMin) * i) / 200
          if (Math.abs(x) < a) continue
          const y = sgn * b * Math.sqrt((x * x) / (a * a) - 1)
          if (y >= yMin! && y <= yMax!) seg.push([X(x), Y(y)])
          else if (seg.length > 1) break
        }
        if (seg.length > 1) curve.push({ t: 'path', d: seg.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '), tone: 'accent', width: 2.4 })
      }
    }
  }
  for (const p of spec.points ?? []) {
    marks.push({ t: 'circle', cx: X(p.x), cy: Y(p.y), r: 4, fill: p.open ? 'none' : 'accent', tone: 'accent', width: 2 })
    if (p.label) marks.push({ t: 'text', x: X(p.x) + 9, y: Y(p.y) - 8, text: p.label, size: 14, tone: 'body' })
  }
  return {
    width: W, height: H,
    groups: [
      { id: 'axes', nodes: axes },
      { id: 'curve', nodes: curve },
      { id: 'marks', nodes: marks },
    ],
    facts: { yMin: yMin!, yMax: yMax! },
  }
}

function fmt(v: number): string {
  const r = Math.round(v * 100) / 100
  return Object.is(r, -0) ? '0' : String(r)
}
