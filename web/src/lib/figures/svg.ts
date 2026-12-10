/**
 * svg.ts — paint a FigureDrawing as an SVG string. Tones are CSS
 * variables with light-theme defaults, so a surface can restyle a
 * figure for dark mode by setting the variables on a wrapper.
 */
import type { DrawNode, FigureDrawing } from './spec.ts'
import { evaluateExpression } from './plot.ts'

export const TONE_VARS: Record<string, string> = {
  body: 'var(--fig-body, #23272e)',
  muted: 'var(--fig-muted, #6b7280)',
  accent: 'var(--fig-accent, #2255aa)',
  'accent-soft': 'var(--fig-accent-soft, rgba(60,120,220,0.16))',
  good: 'var(--fig-good, #1e7d46)',
  'good-soft': 'var(--fig-good-soft, rgba(46,160,90,0.18))',
  warn: 'var(--fig-warn, #b35c12)',
  'warn-soft': 'var(--fig-warn-soft, rgba(230,150,50,0.22))',
  bad: 'var(--fig-bad, #b03a2e)',
  violet: 'var(--fig-violet, #7c3aed)',
  chem: 'var(--fig-chem, #b03a2e)',
  paper: 'var(--fig-paper, #ffffff)',
}

function tone(name: string | undefined, fallback = 'body'): string {
  return TONE_VARS[name ?? fallback] ?? TONE_VARS[fallback]
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function arrowHead(x1: number, y1: number, x2: number, y2: number, color: string): string {
  const ang = Math.atan2(y2 - y1, x2 - x1)
  const hl = 9
  const p1 = [x2 - hl * Math.cos(ang - 0.42), y2 - hl * Math.sin(ang - 0.42)]
  const p2 = [x2 - hl * Math.cos(ang + 0.42), y2 - hl * Math.sin(ang + 0.42)]
  return `<path d="M ${x2} ${y2} L ${p1[0].toFixed(1)} ${p1[1].toFixed(1)} L ${p2[0].toFixed(1)} ${p2[1].toFixed(1)} Z" fill="${color}"/>`
}

export function nodeToSvg(n: DrawNode): string {
  switch (n.t) {
    case 'line':
      return `<line x1="${n.x1}" y1="${n.y1}" x2="${n.x2}" y2="${n.y2}" stroke="${tone(n.tone)}" stroke-width="${n.width ?? 2}" stroke-linecap="round"${n.dash ? ' stroke-dasharray="5 4"' : ''}/>`
    case 'arrow':
      return `<line x1="${n.x1}" y1="${n.y1}" x2="${n.x2}" y2="${n.y2}" stroke="${tone(n.tone)}" stroke-width="${n.width ?? 2}" stroke-linecap="round"${n.dash ? ' stroke-dasharray="5 4"' : ''}/>` + arrowHead(n.x1, n.y1, n.x2, n.y2, tone(n.tone))
    case 'path':
      return `<path d="${esc(n.d)}" fill="${n.fill ? tone(n.fill) : 'none'}" stroke="${tone(n.tone)}" stroke-width="${n.width ?? 2}" stroke-linecap="round" stroke-linejoin="round"${n.dash ? ' stroke-dasharray="5 4"' : ''}/>`
    case 'circle':
      return `<circle cx="${n.cx}" cy="${n.cy}" r="${n.r}" fill="${n.fill ? tone(n.fill) : 'none'}" stroke="${tone(n.tone)}" stroke-width="${n.width ?? 2}"/>`
    case 'rect': {
      const cx = n.x + n.w / 2
      const cy = n.y + n.h / 2
      return `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="${n.fill ? tone(n.fill) : 'none'}" stroke="${tone(n.tone)}" stroke-width="${n.width ?? 2}"${n.rotate ? ` transform="rotate(${n.rotate} ${cx} ${cy})"` : ''}/>`
    }
    case 'polygon':
      return `<polygon points="${n.points.map(([x, y]) => `${x},${y}`).join(' ')}" fill="${n.fill ? tone(n.fill) : 'none'}" stroke="${tone(n.tone)}" stroke-width="${n.width ?? 2}" stroke-linejoin="round"/>`
    case 'text':
      return `<text x="${n.x}" y="${n.y}" font-size="${n.size ?? 16}" fill="${tone(n.tone)}" text-anchor="${['start', 'middle', 'end'].includes(n.anchor ?? '') ? n.anchor : 'start'}"${n.italic ? ' font-style="italic"' : ''}>${esc(n.text)}</text>`
    case 'plot': {
      const pts: string[] = []
      const N = 60
      for (let i = 0; i <= N; i++) {
        const xv = n.x[0] + ((n.x[1] - n.x[0]) * i) / N
        let yv: number
        try {
          yv = evaluateExpression(n.f, xv)
        } catch {
          return ''
        }
        if (!Number.isFinite(yv)) continue
        pts.push(`${i === 0 || pts.length === 0 ? 'M' : 'L'}${(n.origin[0] + xv * n.sx).toFixed(1)},${(n.origin[1] - yv * n.sy).toFixed(1)}`)
      }
      return `<path d="${pts.join(' ')}" fill="none" stroke="${tone(n.tone, 'accent')}" stroke-width="2.2"/>`
    }
  }
}

export function drawingToSvg(drawing: FigureDrawing, opts: { groups?: string[]; className?: string } = {}): string {
  const wanted = opts.groups ? new Set(opts.groups) : null
  const inner = drawing.groups
    .filter((g) => !wanted || wanted.has(g.id))
    .flatMap((g) => g.nodes)
    .map(nodeToSvg)
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${drawing.width} ${drawing.height}" ${opts.className ? `class="${esc(opts.className)}" ` : ''}role="img" style="width:100%;height:auto;display:block">${inner}</svg>`
}
