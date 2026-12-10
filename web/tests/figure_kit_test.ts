import assert from 'node:assert/strict'

// Tests of the REAL shared figure kit (src/lib/figures) and its QIS
// walk adapter: specs parse strictly, circuits are connectivity-
// checked, optics numbers are computed by the code, plots evaluate
// safely, and a walk's figure specs become the sidecar's diagrams +
// draws in line order. Chemistry-engine checks live in the browser
// battery (RDKit is a WASM engine); here the parser must at least
// accept well-formed chemistry specs and reject malformed ones.

const { parseFigureSpec } = await import('../src/lib/figures/spec.ts')
const { validateCircuit, renderCircuit } = await import('../src/lib/figures/circuit.ts')
const { renderLens, renderSilveredLens, renderIncline } = await import('../src/lib/figures/scene.ts')
const { renderPlot, evaluateExpression } = await import('../src/lib/figures/plot.ts')
const { renderFischer, renderNewman } = await import('../src/lib/figures/templates.ts')
const { renderWalkFigures } = await import('../src/components/qis/figureToQis.ts')

// --- strict parsing -------------------------------------------------
assert.equal(parseFigureSpec({ kind: 'lens', f: 10, objectDistance: 25 }).ok, true)
assert.equal(parseFigureSpec({ kind: 'lens', f: 10, objectDistance: 25, bogus: 1 }).ok, false, 'unknown field rejected')
assert.equal(parseFigureSpec({ kind: 'teleporter' }).ok, false, 'unknown kind rejected')
assert.equal(parseFigureSpec({ kind: 'chem-structure', smiles: 'CC(=O)Oc1ccccc1C(=O)O', heavyAtoms: 13 }).ok, true)
assert.equal(parseFigureSpec({ kind: 'chem-structure', smiles: 'not a smiles!!' }).ok, false)
assert.equal(parseFigureSpec({ kind: 'incline', angle: 95 }).ok, false, 'angle out of range rejected')

// --- circuit checker --------------------------------------------------
const loop = {
  kind: 'circuit' as const,
  elements: [
    { kind: 'battery', a: [0, 0] as [number, number], b: [2, 0] as [number, number], label: 'E' },
    { kind: 'wire', a: [2, 0] as [number, number], b: [4, 0] as [number, number] },
    { kind: 'resistor', a: [4, 0] as [number, number], b: [4, 2] as [number, number], label: 'R' },
    { kind: 'wire', a: [4, 2] as [number, number], b: [0, 2] as [number, number] },
    { kind: 'ammeter', a: [0, 2] as [number, number], b: [0, 0] as [number, number] },
  ],
}
assert.deepEqual(validateCircuit(loop).problems, [], 'closed loop passes')
assert.ok(renderCircuit(loop), 'closed loop renders')
const dangling = {
  kind: 'circuit' as const,
  elements: loop.elements.map((e, i) => (i === 1 ? { ...e, b: [3, 0] as [number, number] } : e)),
}
const danglingCheck = validateCircuit(dangling)
assert.ok(danglingCheck.problems.some((p) => p.includes('dangles')), 'dangling node named')
assert.equal(renderCircuit(dangling), null, 'dangling circuit draws nothing')

// --- optics are computed ----------------------------------------------
const lens = renderLens({ kind: 'lens', f: 10, objectDistance: 25, objectHeight: 3 })
assert.equal(lens.facts?.imageDistance, 16.67, 'lens formula computed by code')
assert.equal(lens.facts?.magnification, -0.67)
const silvered = renderSilveredLens({ kind: 'silvered-lens', f: 30, objectDistance: 20, objectHeight: 3 })
assert.equal(silvered.facts?.imageDistance, 60, 'silvered lens: F = f/2 mirror maths')
assert.equal(silvered.facts?.effectiveF, 15)
const incline = renderIncline({ kind: 'incline', angle: 30, forces: ['weight', 'normal'] })
const arrows = incline.groups.flatMap((g) => g.nodes).filter((n) => n.t === 'arrow')
assert.equal(arrows.length, 2)
const weight = arrows[0] as { x1: number; y1: number; x2: number; y2: number }
assert.equal(weight.x1, weight.x2, 'weight points straight down')
const normal = arrows[1] as { x1: number; y1: number; x2: number; y2: number }
assert.ok(Math.abs((normal.x2 - normal.x1) - (normal.y1 - normal.y2) * Math.tan(Math.PI / 6)) < 2.5,
  'normal is perpendicular to the 30 degree slope')

// --- plots --------------------------------------------------------------
assert.equal(evaluateExpression('abs(x-2)', 5), 3)
assert.equal(evaluateExpression('floor(x)', 2.7), 2)
assert.equal(evaluateExpression('(x+1)/(x-1)', 3), 2)
assert.throws(() => evaluateExpression('x; process.exit()', 1), 'no eval escape')
const plot = renderPlot({ kind: 'plot', expression: '(x+1)/(x-1)', xMin: -4, xMax: 4, asymptotes: [1] })
assert.ok(plot)
const paths = plot.groups.flatMap((g) => g.nodes).filter((n) => n.t === 'path')
assert.ok(paths.length >= 2, 'asymptote splits the curve into branches')

// --- templates ------------------------------------------------------------
const fischer = renderFischer({
  kind: 'fischer', top: 'CHO', bottom: 'CH2OH',
  centres: [{ left: 'H', right: 'OH' }, { left: 'OH', right: 'H' }],
})
assert.equal(fischer.facts?.centres, 2)
const newman = renderNewman({
  kind: 'newman',
  front: [{ label: 'CH3', angle: 90 }, { label: 'H', angle: 210 }, { label: 'H', angle: 330 }],
  back: [{ label: 'CH3', angle: 270 }, { label: 'H', angle: 30 }, { label: 'H', angle: 150 }],
})
assert.ok(newman.groups[0].nodes.length > 10)

// --- the QIS adapter -------------------------------------------------------
function line(id: string) {
  return { id, role: 'derivation' as const, text: 'x', narration: 'x' }
}
const walk = {
  schemaVersion: 2, walkId: 'fig-kit', question: 'q', opening: {}, keyPoints: [],
  insight: '', evidence: [], notes: { keyPoints: [] }, ending: { confidencePrompt: 'sure?' },
  reading: {
    lines: [line('r1'), line('r2')],
    figure: { kind: 'lens', f: 15, objectDistance: 30, objectHeight: 3, show: ['setup', 'object'] },
  },
  steps: [{
    id: 's1', lines: [line('s1l1'), line('s1l2')],
    figure: { kind: 'lens', f: 15, objectDistance: 30, objectHeight: 3, show: ['image', 'rays'], line: 's1l1' },
  }],
} as never
const { diagrams, draws } = renderWalkFigures(walk)
assert.equal(diagrams.length, 1, 'one picture across reading + step')
assert.ok(draws['r1']?.length === 1 && draws['r2']?.length === 1, 'reading groups land on reading lines')
assert.ok(draws['s1l1']?.length === 1 && draws['s1l2']?.length === 1, 'step groups land on step lines in order')

const badWalk = {
  ...walk,
  reading: { lines: [line('r1')], figure: { kind: 'circuit', elements: dangling.elements } },
  steps: [],
} as never
const bad = renderWalkFigures(badWalk)
assert.equal(bad.diagrams.length, 0, 'a rejected circuit opens no picture')
assert.deepEqual(bad.draws, {}, 'a rejected circuit draws nothing')

const chemWalk = {
  ...walk,
  reading: { lines: [line('r1')], figure: { kind: 'chem-structure', smiles: 'CCO' } },
  steps: [],
} as never
const chem = renderWalkFigures(chemWalk)
assert.equal(chem.diagrams.length, 1)
const chemItems = chem.draws['r1'][0].items as Array<Record<string, unknown>>
assert.equal(chemItems[0].type, 'molecule', 'chemistry rides the board molecule item')
assert.equal(chemItems[0].smiles, 'CCO')

console.log('figure_kit_test: all assertions passed')
