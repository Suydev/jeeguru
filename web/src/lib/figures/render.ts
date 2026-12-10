/**
 * render.ts — the one entry point every surface uses: a raw spec in,
 * a validated drawing (or the engine's own SVG for plain chemistry
 * structures and reactions) out — or null, and the surface shows no
 * figure. Validation always runs before rendering.
 */
import type { FigureDrawing, FigureSpec } from './spec.ts'
import { parseFigureSpec } from './spec.ts'
import { renderCircuit } from './circuit.ts'
import { renderFlow } from './flow.ts'
import { renderFreehand } from './freehand.ts'
import { renderIncline, renderLens, renderMirror, renderRolling, renderSilveredLens } from './scene.ts'
import { renderFischer, renderNewman } from './templates.ts'
import { renderPlot } from './plot.ts'
import { renderMechanism, validateReaction, validateStructure } from './chem.ts'

export type FigureRender =
  | { type: 'drawing'; drawing: FigureDrawing }
  | { type: 'svg'; svg: string; facts?: Record<string, number | string> }

/** The synchronous routes (everything except the chemistry engine). */
export function renderFigureSync(spec: FigureSpec): FigureDrawing | null {
  switch (spec.kind) {
    case 'lens': return renderLens(spec)
    case 'mirror': return renderMirror(spec)
    case 'silvered-lens': return renderSilveredLens(spec)
    case 'incline': return renderIncline(spec)
    case 'rolling': return renderRolling(spec)
    case 'freehand': return renderFreehand(spec)
    case 'circuit': return renderCircuit(spec)
    case 'flow': return renderFlow(spec)
    case 'fischer': return renderFischer(spec)
    case 'newman': return renderNewman(spec)
    case 'plot': return renderPlot(spec)
    default: return null
  }
}

export function isChemKind(kind: string): boolean {
  return kind === 'chem-structure' || kind === 'chem-reaction' || kind === 'mechanism'
}

/** Full pipeline: parse (strict) → validate → render. */
export async function renderFigure(raw: unknown): Promise<FigureRender | null> {
  const parsed = parseFigureSpec(raw)
  if (!parsed.ok) {
    console.info('[figure] spec rejected:', parsed.error)
    return null
  }
  const spec = parsed.spec
  try {
    if (spec.kind === 'chem-structure') {
      const v = await validateStructure(spec)
      if (!v) return null
      return {
        type: 'svg', svg: v.svg,
        facts: { canonical: v.canonical, heavyAtoms: v.heavyAtoms, rings: v.rings },
      }
    }
    if (spec.kind === 'chem-reaction') {
      const v = await validateReaction(spec)
      if (!v) return null
      return { type: 'svg', svg: v.svg }
    }
    if (spec.kind === 'mechanism') {
      const drawing = await renderMechanism(spec)
      return drawing ? { type: 'drawing', drawing } : null
    }
    const drawing = renderFigureSync(spec)
    return drawing ? { type: 'drawing', drawing } : null
  } catch (err) {
    console.info('[figure] render failed:', err)
    return null
  }
}
