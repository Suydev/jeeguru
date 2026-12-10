/**
 * freehand.ts — the bare-hand tier of the figure ladder. When no
 * spec kind can express a visual (an irregular apparatus, an odd
 * waveform, a sketch of an eye), the model draws it freehand: a
 * list of pen strokes in the shared 480×360 sketch box, in pen
 * order, plus pen-written labels. The parser (spec.ts) has already
 * validated every stroke — well-formed path commands only, every
 * coordinate inside the box, stroke count and total length sane —
 * so this renderer is a straight translation: strokes become path
 * primitives in one 'sketch' group, and the walk board draws them
 * stroke by stroke in order, exactly like handwriting. There is no
 * image anywhere in this tier: a label is text the pen writes, a
 * shape is a path the pen draws.
 */
import type { DrawNode, FigureDrawing, FigureSpec } from './spec.ts'

type FreehandSpec = Extract<FigureSpec, { kind: 'freehand' }>

export function renderFreehand(spec: FreehandSpec): FigureDrawing {
  const nodes: DrawNode[] = []
  for (const s of spec.strokes) {
    nodes.push({ t: 'path', d: s.d, tone: s.tone ?? 'body', width: s.width ?? 2.2 })
  }
  for (const l of spec.labels ?? []) {
    nodes.push({ t: 'text', x: l.at[0], y: l.at[1], text: l.text, size: l.size ?? 15, anchor: 'middle' })
  }
  return {
    width: 480, height: 360,
    groups: [{ id: 'sketch', nodes }],
    facts: { strokes: spec.strokes.length, labels: (spec.labels ?? []).length },
  }
}
