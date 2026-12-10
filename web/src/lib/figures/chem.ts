/**
 * chem.ts — the chemistry route: RDKit.js (the open-source chemistry
 * engine, compiled to WebAssembly) lazy-loaded on the first chemistry
 * figure and only then. The engine parses and sanitises the model's
 * SMILES — impossible valence, broken rings and bad stereo claims
 * are rejected and NOTHING is drawn, so a chemistry figure can fail
 * safe instead of failing wrong.
 */
import type { AtomRef, DrawNode, FigureDrawing, FigureSpec } from './spec.ts'
import { curvedArrowNodes, paintMol, parseMolblock, subscripts, type ParsedMol } from './molpaint.ts'

type ChemStructureSpec = Extract<FigureSpec, { kind: 'chem-structure' }>
type ChemReactionSpec = Extract<FigureSpec, { kind: 'chem-reaction' }>
type MechanismSpec = Extract<FigureSpec, { kind: 'mechanism' }>

interface RdKitMol {
  get_smiles(): string
  get_descriptors(): string
  get_molblock(): string
  get_svg(w: number, h: number): string
  delete(): void
}
interface RdKitReaction {
  get_svg(w: number, h: number): string
  delete(): void
}
interface RdKitModule {
  version(): string
  get_mol(smiles: string): RdKitMol | null
  get_rxn(input: string): RdKitReaction | null
}

let rdkitPromise: Promise<RdKitModule> | null = null

/** Load the engine once; later calls reuse the same promise. The
 *  WASM binary is a separate lazy asset — it is not part of the app
 *  shell and never loads for a student who sees no chemistry figure. */
export function loadRDKit(): Promise<RdKitModule> {
  if (!rdkitPromise) {
    rdkitPromise = (async () => {
      const [{ default: init }, { default: wasmUrl }] = await Promise.all([
        import('@rdkit/rdkit'),
        import('@rdkit/rdkit/RDKit_minimal.wasm?url'),
      ])
      const RDKit = (await init({ locateFile: () => wasmUrl })) as RdKitModule
      return RDKit
    })()
  }
  return rdkitPromise
}

export interface ChemValidation {
  canonical: string
  heavyAtoms: number
  rings: number
  stereoCentres: number
  unspecifiedStereoCentres: number
  svg: string
  molblock: string
}

/** Validate one SMILES with the engine. Returns null when the engine
 *  rejects it, or when the spec's own claims (formula pieces the
 *  model asserted: heavy atoms, rings, specified stereocentres) do
 *  not match what the engine found. */
export async function validateStructure(
  spec: ChemStructureSpec,
  RDKit?: RdKitModule,
): Promise<ChemValidation | null> {
  const kit = RDKit ?? (await loadRDKit())
  let mol: RdKitMol | null = null
  try {
    mol = kit.get_mol(spec.smiles)
  } catch {
    return null
  }
  if (!mol) return null
  try {
    const d = JSON.parse(mol.get_descriptors()) as Record<string, number>
    const out: ChemValidation = {
      canonical: mol.get_smiles(),
      heavyAtoms: d.NumHeavyAtoms,
      rings: d.NumRings,
      stereoCentres: d.NumAtomStereoCenters,
      unspecifiedStereoCentres: d.NumUnspecifiedAtomStereoCenters,
      svg: mol.get_svg(460, 300),
      molblock: mol.get_molblock(),
    }
    if (spec.heavyAtoms !== undefined && spec.heavyAtoms !== out.heavyAtoms) return null
    if (spec.rings !== undefined && spec.rings !== out.rings) return null
    if (spec.stereoCentres !== undefined
      && (spec.stereoCentres !== out.stereoCentres || out.unspecifiedStereoCentres !== 0)) {
      return null
    }
    // Canonical round-trip: the engine's own writing of the molecule
    // must parse back to the same molecule.
    const again = kit.get_mol(out.canonical)
    if (!again) return null
    const canonical2 = again.get_smiles()
    again.delete()
    if (canonical2 !== out.canonical) return null
    return out
  } catch {
    return null
  } finally {
    mol.delete()
  }
}

export interface ReactionValidation {
  svg: string
}

export async function validateReaction(
  spec: ChemReactionSpec,
  RDKit?: RdKitModule,
): Promise<ReactionValidation | null> {
  const kit = RDKit ?? (await loadRDKit())
  let rxn: RdKitReaction | null = null
  try {
    rxn = kit.get_rxn(spec.reaction)
  } catch {
    return null
  }
  if (!rxn) return null
  try {
    return { svg: rxn.get_svg(560, 240) }
  } catch {
    return null
  } finally {
    rxn.delete()
  }
}

function resolveRef(mols: ParsedMol[], painted: Array<{ pos: Array<[number, number]> }>, ref: AtomRef): [number, number] | null {
  const mol = mols[ref.fragment]
  const paint = painted[ref.fragment]
  if (!mol || !paint) return null
  if (ref.bond) {
    const [a, b] = ref.bond
    const bond = mol.bonds.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a))
    if (!bond) return null
    const pa = paint.pos[bond.a]
    const pb = paint.pos[bond.b]
    if (!pa || !pb) return null
    return [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]
  }
  let idx = ref.atom
  if (idx === undefined && ref.element) {
    idx = mol.atoms.findIndex((a) => a.el === ref.element)
  }
  if (idx === undefined || idx < 0 || idx >= mol.atoms.length) return null
  return paint.pos[idx] ?? null
}

/** A mechanism step: fragments validated by the engine, laid out by
 *  the engine, painted by molpaint, with curved arrows anchored to
 *  real atom/bond coordinates. Any arrow naming a missing atom or
 *  bond rejects the whole figure. */
export async function renderMechanism(
  spec: MechanismSpec,
  RDKit?: RdKitModule,
): Promise<FigureDrawing | null> {
  const kit = RDKit ?? (await loadRDKit())
  const parsed: ParsedMol[] = []
  for (const smiles of spec.fragments) {
    let mol: RdKitMol | null = null
    try {
      mol = kit.get_mol(smiles)
    } catch {
      return null
    }
    if (!mol) return null
    try {
      const p = parseMolblock(mol.get_molblock())
      if (!p) return null
      parsed.push(p)
    } finally {
      mol.delete()
    }
  }
  // Lay the fragments in a row, engine coordinates via the painter.
  const gap = 64
  let x = 16
  const painted = parsed.map((mol) => {
    const labels: Record<number, string> = {}
    mol.atoms.forEach((a, ai) => {
      if (a.el !== 'C') return
      // A carbon carrying a heteroatom neighbour gets its CHn label so
      // the arrow targets read clearly (e.g. the CH3 of bromomethane).
      const bonded = mol.bonds.some((b) => (b.a === ai || b.b === ai)
        && mol.atoms[b.a === ai ? b.b : b.a]?.el !== 'C')
      if (bonded) {
        const hCount = 4 - mol.bonds
          .filter((b) => b.a === ai || b.b === ai)
          .reduce((sum, b) => sum + b.order, 0) - Math.abs(mol.atoms[ai].charge)
        labels[ai] = hCount > 1 ? `CH${hCount}` : hCount === 1 ? 'CH' : 'C'
      }
    })
    const paintedMol = paintMol(mol, { ox: x, oy: 58, scale: 46, labels })
    x += paintedMol.width + gap
    return paintedMol
  })
  const nodes: DrawNode[] = []
  painted.forEach((p) => nodes.push(...p.nodes))
  // Plus signs between fragments.
  for (let i = 0; i < painted.length - 1; i++) {
    const right = Math.max(...painted[i].pos.map((p) => p[0]))
    const left = Math.min(...painted[i + 1].pos.map((p) => p[0]))
    nodes.push({ t: 'text', x: (right + left) / 2, y: 128, text: '+', size: 24, anchor: 'middle', tone: 'muted' })
  }
  const arrowNodes: DrawNode[] = []
  for (const arrow of spec.arrows) {
    const from = resolveRef(parsed, painted, arrow.from)
    const to = resolveRef(parsed, painted, arrow.to)
    if (!from || !to) return null
    const mid: [number, number] = [(from[0] + to[0]) / 2, Math.min(from[1], to[1]) - 44]
    const start: [number, number] = [from[0] + 10, from[1] - 12]
    const end: [number, number] = [to[0] - 4, to[1] - 14]
    arrowNodes.push(...curvedArrowNodes(start, mid, end))
  }
  const totalWidth = Math.max(320, x - gap + 16)
  const labelNodes: DrawNode[] = []
  let lastLabelX = -Infinity
  let stagger = false
  ;(spec.labels ?? []).forEach((label, i) => {
    const p = painted[i]
    if (!p || !p.pos.length) return
    const cx = p.pos.reduce((s, q) => s + q[0], 0) / p.pos.length
    const clamped = Math.min(Math.max(cx, 42), totalWidth - 42)
    // Neighbouring fragments can sit closer than their labels are
    // wide; stagger alternate labels down instead of letting them
    // run into each other.
    if (clamped - lastLabelX < 104) stagger = !stagger
    else stagger = false
    lastLabelX = clamped
    labelNodes.push({ t: 'text', x: clamped, y: stagger ? 240 : 218, text: subscripts(label), size: 14, tone: 'muted', anchor: 'middle' })
  })
  return {
    width: totalWidth, height: 250,
    groups: [
      { id: 'fragments', nodes },
      { id: 'arrows', nodes: arrowNodes },
      { id: 'labels', nodes: labelNodes },
    ],
    facts: { fragments: parsed.length, arrows: spec.arrows.length },
  }
}
