import type { Primitive } from './draw.ts'

/** Acceptance figure (spec): P-V diagram, A(V0,P0) B(V0,2P0) C(2V0,2P0). */
export const PV_DIAGRAM: Primitive[] = [
  {
    k: 'axes',
    id: 'axes',
    origin: [0.14, 0.14],
    xEnd: 0.9,
    yEnd: 0.9,
    xLabel: 'V',
    yLabel: 'P',
    xTicks: [
      { at: 0.316, label: 'V0' },
      { at: 0.711, label: '2V0' },
    ],
    yTicks: [
      { at: 0.368, label: 'P0' },
      { at: 0.763, label: '2P0' },
    ],
  },
  { k: 'line', from: [0.14, 0.42], to: [0.38, 0.42], dashed: true, tone: 'muted' },
  { k: 'line', from: [0.38, 0.14], to: [0.38, 0.42], dashed: true, tone: 'muted' },
  { k: 'line', from: [0.68, 0.14], to: [0.68, 0.72], dashed: true, tone: 'muted' },
  { k: 'arrow', id: 'AB', from: [0.38, 0.42], to: [0.38, 0.72], target: 'B', tone: 'accent' },
  { k: 'arrow', id: 'BC', from: [0.38, 0.72], to: [0.68, 0.72], target: 'C', tone: 'accent' },
  { k: 'label', id: 'A', at: [0.38, 0.42], text: 'A', anchor: 'sw' },
  { k: 'label', id: 'B', at: [0.38, 0.72], text: 'B', anchor: 'n' },
  { k: 'label', id: 'C', at: [0.68, 0.72], text: 'C', anchor: 'ne' },
]

