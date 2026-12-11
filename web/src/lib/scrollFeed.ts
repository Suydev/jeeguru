import { dataUrls } from './dataHost'

export type ScrollSubject = 'Physics' | 'Chemistry' | 'Maths'
export type ScrollCardKind = 'hook' | 'trap' | 'formula' | 'gossip' | 'challenge' | 'cliffhanger'

export interface ScrollCard {
  id: string
  kind: ScrollCardKind
  subject: ScrollSubject
  chapter: string
  topic: string
  title: string
  juicy: string
  body: string
  formula?: string
  reveal?: string
  diagram?: 'friction' | 'rolling' | 'lens' | 'equilibrium' | 'parabola' | 'vector' | 'cell'
  poll?: { question: string; options: string[]; answer: number; why: string }
  pyqWeight?: number
  voiceText: string
  nextTease?: string
}


// Scroll Reels (2026-12-11): diagrams + polls + PYQ chapter weight.
// Weight = rough JEE Main+Advanced question count for the chapter
// (Maths counts measured 2020-2026; Physics/Chemistry seed estimates,
// replace with measured counts when chapter evidence lands).
export const CHAPTER_PYQ_WEIGHT: Record<string, number> = {
  'Rotational Motion': 180, 'Electrostatics': 170, 'Current Electricity': 160,
  'Laws of Motion': 150, 'Thermodynamics': 140, 'Ray Optics': 130, 'Oscillations': 110,
  'Equilibrium': 190, 'Electrochemistry': 150, 'Chemical Bonding': 140,
  'General Organic Chemistry': 160, 'Haloalkanes and Haloarenes': 120,
  'Coordination Compounds': 130, 'Aldehydes, Ketones and Carboxylic Acids': 140,
  'Some Basic Concepts of Chemistry': 110, 'The p-Block Elements': 120,
  'Integral Calculus': 260, 'Matrices and Determinants': 290, 'Vector Algebra': 215,
  'Three-Dimensional Geometry': 299, 'Probability': 175, 'Conic Sections': 340,
  'Complex Numbers': 155, 'Sequences and Series': 234, 'Differential Equations': 200,
  'Limits and Continuity': 202,
}
/** Reels a chapter earns in a generated feed, by PYQ weight. */
export const reelQuotaForChapter = (chapter: string): number =>
  Math.max(1, Math.min(6, Math.round((CHAPTER_PYQ_WEIGHT[chapter] ?? 60) / 55)))

type ReelExtra = Pick<ScrollCard, 'diagram' | 'poll'>
const REEL_EXTRAS: Record<string, ReelExtra> = {
  'physics-friction-cycle': { diagram: 'friction', poll: { question: 'Cycle accelerating forward — friction on driven wheel?', options: ['Backward', 'Forward', 'Zero'], answer: 1, why: 'Tyre pushes road back, road pushes tyre forward.' } },
  'physics-rolling-contact': { diagram: 'rolling', poll: { question: 'Pure rolling contact point acceleration?', options: ['Zero', 'Not zero', 'Only if centre accelerates'], answer: 1, why: 'Velocity zero for an instant, acceleration is not.' } },
  'physics-lens-2f': { diagram: 'lens' },
  'physics-terminal-voltage': { diagram: 'cell', poll: { question: 'Cell being charged: terminal voltage?', options: ['E - Ir', 'E + Ir', 'E'], answer: 1, why: 'Charging current enters positive terminal.' } },
  'chemistry-kp-kc': { diagram: 'equilibrium', poll: { question: 'Delta n gas for N2 + 3H2 -> 2NH3?', options: ['+2', '-2', '0'], answer: 1, why: '2 - (1+3) = -2. Gas moles only.' } },
  'maths-parabola-focus': { diagram: 'parabola', poll: { question: 'Focus of y^2 = 12x?', options: ['(12,0)', '(3,0)', '(6,0)'], answer: 1, why: '4a=12 so a=3.' } },
  'maths-vector-dot': { diagram: 'vector' },
  'chemistry-equilibrium-catalyst': { poll: { question: 'Catalyst changes equilibrium position?', options: ['Towards products', 'No change', 'Towards reactants'], answer: 1, why: 'Faster both ways, K unchanged.' } },
  'maths-probability-independence': { poll: { question: 'Disjoint + both probable => independent?', options: ['Yes', 'Never', 'Sometimes'], answer: 1, why: 'P(A and B)=0 but P(A)P(B)>0.' } },
}

// --- Feed signals: the Shorts lesson, study edition -----------------
// Fast swipe-away (<1.7s) is the strongest negative signal; finishing,
// revealing, answering a poll and saving are positives. Scores are
// per chapter + kind, stored on device only, and re-rank tomorrow's
// feed. No dark patterns: calm end card stays, nothing autoplays on.
const SIGNALS_KEY = 'jeeguru:scroll-reels-signals:v1'
export type ReelSignal = 'skip' | 'finish' | 'reveal' | 'poll' | 'save' | 'hide' | 'step'
interface ReelSignals { chapter: Record<string, number>; kind: Record<string, number>; saved: string[]; hidden: string[] }
const readSignals = (): ReelSignals => {
  const empty: ReelSignals = { chapter: {}, kind: {}, saved: [], hidden: [] }
  try {
    const parsed = JSON.parse(localStorage.getItem(SIGNALS_KEY) ?? 'null')
    if (!parsed) return empty
    return { chapter: parsed.chapter ?? {}, kind: parsed.kind ?? {}, saved: parsed.saved ?? [], hidden: parsed.hidden ?? [] }
  } catch { return empty }
}
export function loadReelSignals(): ReelSignals { return readSignals() }
export function recordReelSignal(card: ScrollCard, signal: ReelSignal): ReelSignals {
  const s = readSignals()
  const delta = { skip: -3, finish: 2, reveal: 2, poll: 3, save: 4, hide: -8, step: 1 }[signal]
  s.chapter[card.chapter] = Math.max(-12, Math.min(12, (s.chapter[card.chapter] ?? 0) + delta))
  s.kind[card.kind] = Math.max(-8, Math.min(8, (s.kind[card.kind] ?? 0) + Math.sign(delta)))
  if (signal === 'save' && !s.saved.includes(card.id)) s.saved.push(card.id)
  if (signal === 'hide' && !s.hidden.includes(card.id)) s.hidden.push(card.id)
  try { localStorage.setItem(SIGNALS_KEY, JSON.stringify(s)) } catch { /* device full: feed still works */ }
  return s
}

type CardInput = Omit<ScrollCard, 'voiceText' | 'nextTease' | 'diagram' | 'poll' | 'pyqWeight'>

const card = (input: CardInput): ScrollCard => {
  const mayReadReveal =
    input.kind === 'hook' || input.kind === 'formula' || input.kind === 'gossip'
  const voiceText = [input.juicy, input.body, mayReadReveal ? input.reveal : undefined]
    .filter(Boolean)
    .join('\n')
  const extra = REEL_EXTRAS[input.id] ?? {}
  return { ...input, ...extra, pyqWeight: CHAPTER_PYQ_WEIGHT[input.chapter] ?? 60, voiceText }
}

export const SEED_CARDS: ScrollCard[] = [
  card({
    id: 'physics-friction-cycle',
    kind: 'hook',
    subject: 'Physics',
    chapter: 'Laws of Motion',
    topic: 'Friction',
    title: 'Friction Can Push You',
    juicy:
      'Pssst. Friction is not your enemy. Half the class blames it for slowing things down, while it literally pushes a cycle forward.',
    body:
      'Friction opposes relative slipping, not motion itself.\nThe tyre pushes the road backward, so static friction from the road pushes the driven wheel forward.\nDecide its direction from the slipping tendency at contact.',
    reveal:
      'Safe move: imagine the surfaces frictionless first. The direction in which contact would slip tells you the opposite direction of friction.',
  }),
  card({
    id: 'physics-rolling-contact',
    kind: 'trap',
    subject: 'Physics',
    chapter: 'Rotational Motion',
    topic: 'Rolling Without Slipping',
    title: 'Zero Speed, Not Acceleration',
    juicy:
      'The contact point is acting innocent because its speed is zero. Do not let it escape the acceleration question.',
    body:
      'For pure rolling on a fixed surface, the contact point has zero instantaneous velocity.\nIts acceleration is generally not zero because the point is rotating and the centre may accelerate.',
    reveal:
      'Trap: turning “instantaneously at rest” into “zero acceleration.” Combine centre-of-mass and rotational acceleration separately.',
  }),
  card({
    id: 'physics-torque-axis',
    kind: 'formula',
    subject: 'Physics',
    chapter: 'Rotational Motion',
    topic: 'Torque',
    title: 'Torque Loves Perpendicular Distance',
    juicy:
      'Torque does not care how dramatic the force looks. It only wants the perpendicular distance to the axis.',
    body:
      'Use this about a chosen origin or axis.\nHere r is from that origin to the force point, and theta is the angle between r and F.\nChanging the origin can change the torque.',
    formula: '\\vec{\\tau}=\\vec r\\times\\vec F,\\qquad |\\tau|=rF\\sin\\theta',
    reveal:
      'Fast check: a force whose line of action passes through the chosen axis has zero torque about that axis.',
  }),
  card({
    id: 'physics-shm-mean',
    kind: 'trap',
    subject: 'Physics',
    chapter: 'Oscillations',
    topic: 'Simple Harmonic Motion',
    title: 'Mean Position Has Drama',
    juicy:
      'The particle reaches the mean position and suddenly everyone says “everything is zero.” Absolutely not.',
    body:
      'In SHM, displacement and acceleration are zero at the mean position.\nSpeed and kinetic energy are maximum there.\nAt an extreme, speed is zero while acceleration magnitude is maximum.',
    reveal:
      'Trap: mixing up velocity and acceleration. Use a = -omega squared x, then read the speed from energy.',
  }),
  card({
    id: 'physics-gauss-symmetry',
    kind: 'formula',
    subject: 'Physics',
    chapter: 'Electrostatics',
    topic: 'Gauss Law',
    title: 'Gauss Needs Symmetry',
    juicy:
      'Gauss law is always true, but using it to find E everywhere? That privilege needs symmetry.',
    body:
      'The flux through any closed surface depends on enclosed charge only.\nPull E outside the integral only when symmetry makes its magnitude constant and direction relation known on each piece.',
    formula: '\\oint \\vec E\\cdot d\\vec A=\\frac{Q_{\\mathrm{enclosed}}}{\\varepsilon_0}',
    reveal:
      'Charges outside the surface can affect the local electric field, but their net flux through the closed surface is zero.',
  }),
  card({
    id: 'physics-terminal-voltage',
    kind: 'gossip',
    subject: 'Physics',
    chapter: 'Current Electricity',
    topic: 'Cells and Internal Resistance',
    title: 'The Cell Has Baggage',
    juicy:
      'A real cell says its emf is E, then delivers less voltage under load. Internal resistance ate the difference.',
    body:
      'While a cell supplies current, terminal voltage is V = E - Ir.\nWhile it is being charged, current enters the positive terminal and V = E + Ir.\nFix the current direction before choosing the sign.',
    formula: 'V=E-Ir',
    reveal:
      'Open circuit means I = 0, so terminal voltage equals emf even when internal resistance is present.',
  }),
  card({
    id: 'physics-lens-2f',
    kind: 'challenge',
    subject: 'Physics',
    chapter: 'Ray Optics',
    topic: 'Convex Lens',
    title: 'The Two-F Test',
    juicy:
      'Quick optics viva. A convex lens sees an object exactly at twice its focal length. Where is the image hiding?',
    body:
      'Use the thin-lens relation with the Cartesian sign convention.\nState the image position, size and orientation.',
    formula: '\\frac{1}{f}=\\frac{1}{v}-\\frac{1}{u}',
    reveal:
      'The image forms at 2f on the other side. It is real, inverted and the same size because the magnification is -1.',
  }),
  card({
    id: 'physics-adiabatic-temperature',
    kind: 'hook',
    subject: 'Physics',
    chapter: 'Thermodynamics',
    topic: 'Adiabatic Process',
    title: 'Adiabatic Is Not Isothermal',
    juicy:
      'No heat entered, so the temperature stayed fixed? Thermodynamics just removed you from the group chat.',
    body:
      'Adiabatic means heat transfer Q is zero, not temperature change.\nCompression can raise temperature and expansion can lower it because work changes internal energy.\nFor an ideal gas, internal energy depends only on temperature.',
    reveal:
      'Only an isothermal ideal-gas process keeps temperature fixed. Adiabatic and isothermal curves are different.',
  }),
  card({
    id: 'physics-angular-momentum',
    kind: 'trap',
    subject: 'Physics',
    chapter: 'Rotational Motion',
    topic: 'Angular Momentum',
    title: 'Choose The Origin First',
    juicy:
      'Angular momentum conservation is loyal, but only after you tell it which point you are talking about.',
    body:
      'Angular momentum about an origin is conserved when net external torque about that origin is zero.\nZero net force alone does not guarantee zero torque.\nKeep the same inertial origin throughout the argument.',
    reveal:
      'Trap: writing L initial equals L final without checking external torque about the chosen origin.',
  }),
  card({
    id: 'physics-conductor-cavity',
    kind: 'cliffhanger',
    subject: 'Physics',
    chapter: 'Electrostatics',
    topic: 'Conductors',
    title: 'The Empty Cavity Secret',
    juicy:
      'A conductor can hide charge on a surface you cannot even see. The cavity decides where the charge appears.',
    body:
      'In electrostatic equilibrium, the electric field inside conductor material is zero.\nA Gaussian surface drawn within the material must enclose zero net charge.\nCharge inside a cavity therefore induces charge on the cavity wall.',
  }),

  card({
    id: 'chemistry-mole-limiting',
    kind: 'hook',
    subject: 'Chemistry',
    chapter: 'Some Basic Concepts of Chemistry',
    topic: 'Limiting Reagent',
    title: 'The Smaller Mole Can Win',
    juicy:
      'The reactant with fewer moles is not automatically the limiting reagent. Stoichiometry wants the full screenshot.',
    body:
      'Divide available moles of each reactant by its balanced-equation coefficient.\nThe smaller ratio identifies the limiting reagent.\nProduct amount follows from that ratio, not from raw moles.',
    reveal:
      'Compare n divided by coefficient. Comparing n alone works only when the relevant coefficients are equal.',
  }),
  card({
    id: 'chemistry-bond-order',
    kind: 'trap',
    subject: 'Chemistry',
    chapter: 'Chemical Bonding',
    topic: 'Molecular Orbital Theory',
    title: 'Bond Order Counts Sides',
    juicy:
      'Bonding electrons brought snacks. Antibonding electrons arrived only to cancel the plan.',
    body:
      'Count electrons in bonding and antibonding molecular orbitals after filling them in order.\nA positive bond order suggests a stable bond in the simple MO picture.',
    formula: '\\text{Bond order}=\\frac{N_b-N_a}{2}',
    reveal:
      'Trap: counting total electrons instead of bonding versus antibonding electrons. Also check unpaired electrons separately for magnetism.',
  }),
  card({
    id: 'chemistry-equilibrium-catalyst',
    kind: 'trap',
    subject: 'Chemistry',
    chapter: 'Equilibrium',
    topic: 'Chemical Equilibrium',
    title: 'Catalyst Picks No Side',
    juicy:
      'The catalyst is fast, connected and still completely neutral. It helps both teams equally.',
    body:
      'A catalyst lowers activation energy for forward and reverse reactions.\nIt makes equilibrium arrive sooner but does not change K or the equilibrium composition at a fixed temperature.',
    reveal:
      'Trap: saying a catalyst shifts equilibrium toward products. It changes the rate of reaching equilibrium, not its position.',
  }),
  card({
    id: 'chemistry-nernst',
    kind: 'formula',
    subject: 'Chemistry',
    chapter: 'Electrochemistry',
    topic: 'Nernst Equation',
    title: 'Voltage Checks The Quotient',
    juicy:
      'A cell remembers standard voltage, then checks the reaction quotient before giving the actual answer.',
    body:
      'At 298 K, use this for the cell reaction as written.\nHere n is electrons transferred and Q excludes pure solids and pure liquids.\nReverse the reaction and both E degree and log-Q roles reverse consistently.',
    formula: 'E=E^\\circ-\\frac{0.0591}{n}\\log Q',
    reveal:
      'At equilibrium E = 0 and Q = K. Do not insert stoichiometric coefficients as random powers; build Q from the balanced reaction.',
  }),
  card({
    id: 'chemistry-goc-resonance',
    kind: 'hook',
    subject: 'Chemistry',
    chapter: 'General Organic Chemistry',
    topic: 'Resonance',
    title: 'Resonance Never Teleports Atoms',
    juicy:
      'Electrons may shift apartments. Atomic nuclei stay exactly where they are, bhai.',
    body:
      'Resonance structures differ only in electron placement, not atom positions or sigma bonds.\nThe real molecule is one resonance hybrid, not a rapid jump between structures.\nMore stable contributors influence the hybrid more.',
    reveal:
      'Move lone pairs and pi electrons with curved arrows. If atoms or sigma bonds move, you drew an isomer or reaction step instead.',
  }),
  card({
    id: 'chemistry-sn1-sn2',
    kind: 'trap',
    subject: 'Chemistry',
    chapter: 'Haloalkanes and Haloarenes',
    topic: 'Nucleophilic Substitution',
    title: 'Substrate Chooses The Route',
    juicy:
      'SN1 and SN2 saw the same haloalkane and immediately started judging its crowd level.',
    body:
      'SN2 is one-step backside attack and is favoured by less hindered substrates and strong nucleophiles.\nSN1 forms a carbocation, so carbocation stability and ionising solvent matter.\nAlways inspect substrate, nucleophile, solvent and leaving group together.',
    reveal:
      'Trap: choosing only from nucleophile strength. Tertiary centres block normal SN2, while methyl centres cannot form ordinary SN1 carbocations.',
  }),
  card({
    id: 'chemistry-magnetic-moment',
    kind: 'formula',
    subject: 'Chemistry',
    chapter: 'Coordination Compounds',
    topic: 'Magnetic Moment',
    title: 'Count Unpaired Electrons First',
    juicy:
      'The magnetic moment formula is easy. Finding n after ligand splitting is where the plot twists.',
    body:
      'Use the spin-only value when orbital contribution is neglected.\nFind the metal oxidation state, d-electron count and high-spin or low-spin arrangement first.\nThen count unpaired electrons n.',
    formula: '\\mu=\\sqrt{n(n+2)}\\ \\mathrm{BM}',
    reveal:
      'Never use the atomic d count blindly. Oxidation state and ligand-field splitting decide the complex ion’s unpaired electrons.',
  }),
  card({
    id: 'chemistry-aldehyde-test',
    kind: 'gossip',
    subject: 'Chemistry',
    chapter: 'Aldehydes, Ketones and Carboxylic Acids',
    topic: 'Oxidation Tests',
    title: 'Aldehydes Oxidise More Easily',
    juicy:
      'Aldehydes leave receipts with mild oxidising agents. Ordinary ketones usually keep the chat clean.',
    body:
      'Aldehydes are readily oxidised to carboxylic acids or carboxylates under test conditions.\nMost simple ketones resist these mild oxidation tests.\nSpecial structures can behave differently, so identify functional groups fully.',
    reveal:
      'Tollens reagent usually gives a silver mirror with aldehydes; alpha-hydroxy ketones can also respond, so it is not an aldehyde-only law.',
  }),
  card({
    id: 'chemistry-inert-pair',
    kind: 'challenge',
    subject: 'Chemistry',
    chapter: 'The p-Block Elements',
    topic: 'Inert Pair Effect',
    title: 'Which State Wins Downward?',
    juicy:
      'Down a heavy p-block group, the lower oxidation state starts gaining main-character energy. Why?',
    body:
      'For heavier group 14 elements, compare the stability of +2 and +4 oxidation states.\nName the effect responsible for the trend.',
    reveal:
      'The +2 state becomes more stable down the group because the ns squared electron pair participates less readily in bonding: the inert pair effect.',
  }),
  card({
    id: 'chemistry-kp-kc',
    kind: 'challenge',
    subject: 'Chemistry',
    chapter: 'Equilibrium',
    topic: 'Kp and Kc',
    title: 'Count Gas Moles Only',
    juicy:
      'Kp and Kc are related, but solids and liquids are not invited to the delta-n calculation.',
    body:
      'For N2 gas plus 3H2 gas forming 2NH3 gas, find delta n in Kp = Kc times RT to the power delta n.\nUse gaseous stoichiometric coefficients only.',
    formula: 'K_p=K_c(RT)^{\\Delta n_g}',
    reveal:
      'Delta n gas = 2 - (1 + 3) = -2, so Kp = Kc divided by (RT) squared.',
  }),

  card({
    id: 'maths-limit-substitution',
    kind: 'hook',
    subject: 'Maths',
    chapter: 'Limits and Continuity',
    topic: 'Indeterminate Forms',
    title: 'Zero By Zero Says Nothing',
    juicy:
      'Direct substitution returned zero by zero and the class declared the answer zero. The limit filed a complaint.',
    body:
      'Zero by zero is an indeterminate form, not a value.\nFactor, rationalise, use a standard limit or apply another valid method.\nAlso check one-sided limits when the expression changes behaviour across the point.',
    reveal:
      'A limit exists only when the left-hand and right-hand limits agree and are finite for the ordinary finite-limit case.',
  }),
  card({
    id: 'maths-definite-symmetry',
    kind: 'trap',
    subject: 'Maths',
    chapter: 'Integral Calculus',
    topic: 'Definite Integral Properties',
    title: 'Symmetry Needs The Interval',
    juicy:
      'You spotted an odd function and deleted the integral. Cute. Was the interval symmetric though?',
    body:
      'The integral of an odd function is zero over [-a, a].\nThe integral of an even function over [-a, a] is twice its integral from 0 to a.\nNeither rule applies merely because the function is odd or even.',
    reveal:
      'Trap: ignoring the limits. Verify both function parity and interval symmetry before using the shortcut.',
  }),
  card({
    id: 'maths-linear-de',
    kind: 'formula',
    subject: 'Maths',
    chapter: 'Differential Equations',
    topic: 'First-Order Linear Equation',
    title: 'Integrating Factor Runs The Show',
    juicy:
      'Once the equation dresses up as dy by dx plus Py equals Q, the integrating factor handles the paperwork.',
    body:
      'First write the equation in standard linear form, with the coefficient of dy/dx equal to one.\nP and Q may depend on x.\nMultiply every term by the integrating factor before integrating.',
    formula: '\\frac{dy}{dx}+P(x)y=Q(x),\\qquad \\mathrm{IF}=e^{\\int P(x)\\,dx}',
    reveal:
      'After multiplication, the left side becomes d of y times IF by dx, so y times IF equals the integral of Q times IF plus C.',
  }),
  card({
    id: 'maths-vector-dot',
    kind: 'gossip',
    subject: 'Maths',
    chapter: 'Vector Algebra',
    topic: 'Dot Product',
    title: 'Dot Product Judges Alignment',
    juicy:
      'Two vectors meet, and the dot product immediately asks how much they face the same way.',
    body:
      'The dot product is positive for an acute angle, zero for a right angle and negative for an obtuse angle.\nIt returns a scalar.\nUse magnitudes only when both vectors are nonzero.',
    formula: '\\vec a\\cdot\\vec b=|\\vec a||\\vec b|\\cos\\theta',
    reveal:
      'For perpendicular nonzero vectors, the dot product is zero. A zero vector also gives zero dot product but has no defined direction angle.',
  }),
  card({
    id: 'maths-probability-independence',
    kind: 'trap',
    subject: 'Maths',
    chapter: 'Probability',
    topic: 'Independent Events',
    title: 'Independent Is Not Disjoint',
    juicy:
      'Two events can ignore each other without refusing to happen together. Independent and mutually exclusive are not twins.',
    body:
      'Independent events satisfy P(A intersection B) = P(A)P(B).\nMutually exclusive events satisfy P(A intersection B) = 0.\nNonzero-probability disjoint events cannot be independent.',
    reveal:
      'Trap: replacing independence with “no common outcome.” Test the product rule instead.',
  }),
  card({
    id: 'maths-matrix-inverse',
    kind: 'formula',
    subject: 'Maths',
    chapter: 'Matrices and Determinants',
    topic: 'Matrix Inverse',
    title: 'Determinant Guards The Inverse',
    juicy:
      'A matrix asks for its inverse, but the determinant is standing at the door checking eligibility.',
    body:
      'A square matrix has an inverse only when its determinant is nonzero.\nFor a 2 by 2 matrix, swap diagonal entries, change signs of off-diagonal entries, then divide by the determinant.',
    formula: '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}^{-1}=\\frac{1}{ad-bc}\\begin{pmatrix}d&-b\\\\-c&a\\end{pmatrix}',
    reveal:
      'If ad - bc = 0, stop. Division by the determinant is invalid and the matrix is singular.',
  }),
  card({
    id: 'maths-parabola-focus',
    kind: 'challenge',
    subject: 'Maths',
    chapter: 'Conic Sections',
    topic: 'Parabola',
    title: 'Find The Focus Fast',
    juicy:
      'The parabola y squared equals 12x just dropped its location. Find the focus before it vanishes.',
    body:
      'Compare y squared = 12x with the standard right-opening parabola y squared = 4ax.\nGive the focus and directrix.',
    formula: 'y^2=4ax',
    reveal:
      'Here 4a = 12, so a = 3. The focus is (3, 0) and the directrix is x = -3.',
  }),
  card({
    id: 'maths-complex-modulus',
    kind: 'hook',
    subject: 'Maths',
    chapter: 'Complex Numbers',
    topic: 'Modulus',
    title: 'Modulus Is A Distance',
    juicy:
      'The modulus is not decoration around z. It is literally z checking its distance from the origin.',
    body:
      'For z = x + iy, its modulus is the distance from (x, y) to (0, 0).\nMore generally, |z - z0| is the distance between their Argand-plane points.\nDistance conditions become circles or perpendicular bisectors.',
    formula: '|z|=\\sqrt{x^2+y^2}',
    reveal:
      'The locus |z - z0| = r is a circle centred at z0 with radius r, provided r is positive.',
  }),
  card({
    id: 'maths-ap-sum',
    kind: 'gossip',
    subject: 'Maths',
    chapter: 'Sequences and Series',
    topic: 'Arithmetic Progression',
    title: 'Pair The Ends',
    juicy:
      'The first and last AP terms have the same combined tea as the second and second-last. Pair them.',
    body:
      'In a finite AP, terms equally far from the ends have the same sum.\nThat pair sum is first term plus last term.\nThis gives the standard sum formula without memorising magic.',
    formula: 'S_n=\\frac{n}{2}\\left[2a+(n-1)d\\right]=\\frac{n}{2}(a+l)',
    reveal:
      'The form n times (a + l) by 2 needs l to be the actual nth term.',
  }),
  card({
    id: 'maths-lines-3d',
    kind: 'cliffhanger',
    subject: 'Maths',
    chapter: 'Three-Dimensional Geometry',
    topic: 'Skew Lines',
    title: 'Lines Can Avoid Everything',
    juicy:
      'In 3D, two lines can refuse to meet and still not be parallel. That awkward relationship has a name.',
    body:
      'Skew lines are non-parallel, non-intersecting and non-coplanar.\nChecking only direction ratios is not enough.\nYou must also test whether a common point can satisfy both line equations.',
  }),
  card({ id: 'life-ncert-dropper', kind: 'gossip', subject: 'Chemistry', chapter: 'Equilibrium', topic: 'NCERT Last-Minute', title: 'Dropper Opens NCERT', juicy: 'Two months left and the dropper suddenly asks sir for a reference book. NCERT ratna era begins.', body: 'NCERT lines are where Main chemistry traps are born.\nEquilibrium: catalyst, Kp-Kc and Le Chatelier lines repeat as statements.\nRead the line, then do its PYQs the same day.', reveal: 'Gossip aside: statement PYQs punish skipped NCERT lines more than skipped modules.' }),
  card({ id: 'life-modules-vs-pyq', kind: 'gossip', subject: 'Maths', chapter: 'Integral Calculus', topic: 'Modules vs PYQs', title: 'Modules Or PYQs?', juicy: 'Reddit war, every November: grind modules or switch to PYQs? Both camps are half right.', body: 'Modules teach you. PYQs test you.\nLearn the chapter, then its PYQs chapterwise, keep the newest year as a mock.\nAnalysis of mistakes is where marks actually come from.', reveal: 'Topper routine is boring: mock, analyse, fix weak area, repeat.' }),
  card({ id: 'life-keypad-phone', kind: 'gossip', subject: 'Physics', chapter: 'Laws of Motion', topic: 'Focus', title: 'Keypad Phone Toppers', juicy: 'Kota toppers got garlands and a black keypad phone. The smartphone was the real syllabus leak.', body: 'Friction here is good: make distraction hard to start.\nPhone in another room during a mock beats willpower inside the mock.\nSame physics: oppose the slipping tendency, not the motion.', reveal: 'Your feed can wait. This reel ends, the next chapter does not start itself.' }),
  card({ id: 'life-percentile-honesty', kind: 'gossip', subject: 'Maths', chapter: 'Probability', topic: 'Percentile', title: '0.57 Percentile AMA', juicy: 'A scorecard went viral for the wrong end of the list — and the honesty got more respect than toppers.', body: 'Percentile is rank in disguise: fraction of students below you.\nOne bad mock is one sample, not your distribution.\nAnalyse, fix one chapter, resample.', reveal: 'Confusing motivation with preparation is the real trap. Systems beat mood.' }),
  card({ id: 'life-mock-analysis', kind: 'challenge', subject: 'Physics', chapter: 'Rotational Motion', topic: 'Mock Analysis', title: 'Mock Done. Now What?', juicy: 'Mock khatam, score dekha, phone uthaya. That is where the marks leaked, bhai.', body: 'After a mock: tag every loss — concept, calculation, time, or silly.\nRedo wrong questions after 2 days without seeing solutions.\nWeak chapter gets the next study block.', reveal: 'AIR routines are unglamorous: mock, analyse carefully, revise weak areas.' }),
  card({ id: 'life-kota-loop', kind: 'cliffhanger', subject: 'Chemistry', chapter: 'General Organic Chemistry', topic: 'The Loop', title: 'Stuck In The Loop?', juicy: 'Kota Factory ending hits different after results. The loop breaks when you ask for help early.', body: 'A doubt kept for a week becomes a chapter kept for a month.\nAsk the teacher, a friend, or Guru — same day.\nResonance never teleports atoms; help never teleports either, you walk to it.' }),
  card({ id: 'life-january-mock-stuck', kind: 'hook', subject: 'Maths', chapter: 'Probability', topic: 'Mock Marks Stuck', title: 'January Close. Marks Stuck?', juicy: 'Mock after mock, same score. January is close and the graph refuses to move.', body: 'Stop starting new chapters for one week.\nOpen your wrong list and name each mistake: concept, formula, or silly.\nPick one mistake, learn that concept, drill its PYQs.', reveal: 'Marks move when the same mistake stops repeating. One fix at a time.' }),
  card({ id: 'life-boards-vs-jee', kind: 'gossip', subject: 'Chemistry', chapter: 'Equilibrium', topic: 'Boards vs JEE', title: 'Boards Or JEE?', juicy: 'Class 12 group chat war: boards first or January first? Both sides are scared, both are half right.', body: 'January attempt comes first on the calendar.\nBoards derivations still earn marks in both exams.\nSplit the day: PYQ drill first, one boards answer written fully after.', reveal: 'Do not choose one and abandon the other. Sequence them.' }),
  card({ id: 'life-syllabus-panic', kind: 'trap', subject: 'Physics', chapter: 'Ray Optics', topic: 'Syllabus Panic', title: 'Deleted Topic, Still Asked?', juicy: 'A video said topics are deleted. Then an old PYQ on the same topic smiled at you.', body: 'Deleted from syllabus is not deleted from old papers.\nCheck the current syllabus list before dropping a topic.\nIf it is out, skip it calmly and spend the hour on a live chapter.', reveal: 'Panic is not a syllabus. The official list is.' }),

]

// --- Cloudflare-editable cards (2026-12-12, Suyash's order) ----------
// Cards live as plain JSON on the Cloudflare data shelf
// (browser-data/reels/cards.json on master -> cloudflare-sync ->
// jeeguru-data.pages.dev/reels/cards.json) so a reel can be edited
// or added by pushing that one file - no app deploy. The baked
// SEED_CARDS below stay as the offline/failure fallback, and the
// last good shelf copy is cached on device. A shelf file that is
// broken, tiny or malformed never replaces the fallback.
export const REELS_CARDS_PATH = 'reels/cards.json'
const REELS_CACHE_KEY = 'jeeguru:scroll-reels-cards:v1'
const KINDS = new Set(['hook','trap','formula','gossip','challenge','cliffhanger'])
const SUBJECTS = new Set(['Physics','Chemistry','Maths'])
const DIAGRAMS = new Set(['friction','rolling','lens','equilibrium','parabola','vector','cell'])
const str = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

export function parseReelCards(raw: unknown): ScrollCard[] | null {
  const list = Array.isArray(raw) ? raw
    : (raw as { cards?: unknown })?.cards
  if (!Array.isArray(list)) return null
  const seen = new Set<string>(); const out: ScrollCard[] = []
  for (const item of list) {
    const c = item as Partial<ScrollCard>
    if (!str(c.id) || seen.has(c.id) || !KINDS.has(c.kind ?? '') ||
        !SUBJECTS.has(c.subject ?? '') || !str(c.chapter) || !str(c.topic) ||
        !str(c.title) || !str(c.juicy) || !str(c.body)) continue
    seen.add(c.id)
    const poll = c.poll && str(c.poll.question) && Array.isArray(c.poll.options) &&
      c.poll.options.length >= 2 && c.poll.options.every(str) &&
      Number.isInteger(c.poll.answer) && c.poll.answer >= 0 &&
      c.poll.answer < c.poll.options.length && str(c.poll.why)
      ? c.poll : undefined
    const mayReadReveal = c.kind === 'hook' || c.kind === 'formula' || c.kind === 'gossip'
    out.push({
      id: c.id, kind: c.kind as ScrollCardKind, subject: c.subject as ScrollSubject,
      chapter: c.chapter, topic: c.topic, title: c.title, juicy: c.juicy, body: c.body,
      formula: str(c.formula) ? c.formula : undefined,
      reveal: str(c.reveal) ? c.reveal : undefined,
      diagram: DIAGRAMS.has(c.diagram ?? '') ? c.diagram : undefined,
      poll,
      pyqWeight: typeof c.pyqWeight === 'number' && c.pyqWeight > 0
        ? c.pyqWeight : CHAPTER_PYQ_WEIGHT[c.chapter] ?? 60,
      voiceText: str(c.voiceText) ? c.voiceText
        : [c.juicy, c.body, mayReadReveal ? c.reveal : undefined].filter(Boolean).join('\n'),
    })
  }
  // Guard against an accidental near-empty publish wiping the feed.
  return out.length >= 10 ? out : null
}

export async function loadReelCards(
  fetchImpl: typeof fetch = fetch,
): Promise<ScrollCard[]> {
  for (const url of dataUrls(REELS_CARDS_PATH)) {
    try {
      const res = await fetchImpl(url, { cache: 'no-cache' })
      if (!res.ok) continue
      const cards = parseReelCards(await res.json())
      if (!cards) continue
      try { localStorage.setItem(REELS_CACHE_KEY, JSON.stringify(cards)) } catch { /* full */ }
      return cards
    } catch { /* offline: cache, then baked fallback */ }
  }
  try {
    const cached = parseReelCards(JSON.parse(localStorage.getItem(REELS_CACHE_KEY) ?? 'null'))
    if (cached) return cached
  } catch { /* no cache */ }
  return SEED_CARDS
}

const PROGRESS_KEY = 'jeeguru:scroll-progress:v1'
const recallKind = (kind: ScrollCardKind) => kind === 'trap' || kind === 'challenge'

const dayString = (date = new Date()): string => {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const previousDay = (): string => {
  const date = new Date()
  date.setDate(date.getDate() - 1)
  return dayString(date)
}

const hashString = (value: string): number => {
  let hash = 2166136261
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

const seededRandom = (seed: number): (() => number) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const echoOf = (source: ScrollCard): ScrollCard => {
  const juicy = `Still remember? Before tapping, say the safe move for ${source.topic.toLowerCase()}.`
  return {
    ...source,
    id: `${source.id}-echo`,
    title: `Echo: ${source.title}`,
    juicy,
    voiceText: `${juicy}\n${source.body}`,
    nextTease: undefined,
  }
}

// Injection is the seam for future Concept Sheet traps.
// The UI contract stays unchanged when fetched cards replace these seeds.
export function buildScrollFeed(cards: ScrollCard[] = SEED_CARDS): ScrollCard[] {
  const signals = readSignals()
  cards = cards.filter((c) => !signals.hidden.includes(c.id))
  if (!cards.length) return []

  const random = seededRandom(hashString(dayString()))
  const rank = new Map(cards.map((item) => [item.id, random()]))
  const remaining = [...cards]
  const output: ScrollCard[] = []
  const pendingEchoes: Array<{ card: ScrollCard; origin: number }> = []
  let echoesMade = 0 // cap total echoes at 4, not just pending

  const strongest =
    remaining.find((item) => item.id === 'life-january-mock-stuck') ??
    remaining.find((item) => item.id === 'physics-friction-cycle') ??
    remaining
      .filter((item) => item.kind === 'hook' || item.kind === 'trap')
      .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))[0] ??
    remaining[0]

  remaining.splice(remaining.indexOf(strongest), 1)
  output.push({ ...strongest })
  if (recallKind(strongest.kind)) {
    pendingEchoes.push({ card: echoOf(strongest), origin: 0 }); echoesMade += 1
  }

  while (remaining.length || pendingEchoes.length) {
    const eligibleEchoes = pendingEchoes.filter(
      (entry) => output.length - entry.origin >= 9,
    )
    const candidates = [
      ...remaining.map((item) => ({ item, echo: false, origin: -1 })),
      ...eligibleEchoes.map((entry) => ({
        item: entry.card,
        echo: true,
        origin: entry.origin,
      })),
    ]
    const last = output.at(-1)
    const beforeLast = output.at(-2)
    const valid = candidates.filter(({ item }) => {
      const makesThree =
        last?.subject === item.subject && beforeLast?.subject === item.subject
      const adjacentRecall = Boolean(last && recallKind(last.kind) && recallKind(item.kind))
      return !makesThree && !adjacentRecall
    })
    // Tail case: only echoes left but none old enough yet — release the
    // oldest echo rather than stalling on an empty pool.
    const pool = valid.length
      ? valid
      : candidates.length
        ? candidates
        : pendingEchoes.map((entry) => ({ item: entry.card, echo: true, origin: entry.origin }))
    pool.sort((a, b) => {
      const score = (candidate: typeof a): number => {
        const item = candidate.item
        let value = rank.get(item.id.replace(/-echo$/, '')) ?? 0
        if (candidate.echo) value -= 20 + (output.length - candidate.origin) / 10
        if (!candidate.echo && pendingEchoes.length < 4 && recallKind(item.kind)) value -= 4
        value -= (signals.chapter[item.chapter] ?? 0) / 6
        value -= (signals.kind[item.kind] ?? 0) / 8
        value -= Math.min(2, (item.pyqWeight ?? 60) / 150)
        if (last?.kind === item.kind) value += 3
        if (last?.subject === item.subject) value += 1
        return value
      }
      return score(a) - score(b)
    })

    const chosen = pool[0]
    output.push({ ...chosen.item })

    if (chosen.echo) {
      const index = pendingEchoes.findIndex((entry) => entry.card.id === chosen.item.id)
      pendingEchoes.splice(index, 1)
    } else {
      remaining.splice(
        remaining.findIndex((item) => item.id === chosen.item.id),
        1,
      )
      if (echoesMade < 4 && recallKind(chosen.item.kind)) { echoesMade += 1
        pendingEchoes.push({
          card: echoOf(chosen.item),
          origin: output.length - 1,
        })
      }
    }
  }

  return output.map((item, index) => {
    const next = output[index + 1]
    if (!next) return { ...item, nextTease: undefined }
    const lead = item.kind === 'cliffhanger' ? 'next: wait for' : 'next:'
    return {
      ...item,
      nextTease: `${lead} ${next.topic} — ${next.title}`,
    }
  })
}

interface StoredProgress {
  seenIds: string[]
  lastDay: string
  streakDays: number
}

const readProgress = (): StoredProgress => {
  const empty = { seenIds: [], lastDay: '', streakDays: 0 }
  try {
    if (typeof localStorage === 'undefined') return empty
    const parsed = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? 'null')
    if (!parsed || !Array.isArray(parsed.seenIds)) return empty
    return {
      seenIds: [...new Set((parsed.seenIds as unknown[]).filter((id): id is string => typeof id === 'string'))],
      lastDay: typeof parsed.lastDay === 'string' ? parsed.lastDay : '',
      streakDays:
        Number.isInteger(parsed.streakDays) && parsed.streakDays > 0
          ? parsed.streakDays
          : 0,
    }
  } catch {
    return empty
  }
}

export function loadScrollProgress(): { seen: number; streakDays: number } {
  try {
    const progress = readProgress()
    const active =
      progress.lastDay === dayString() || progress.lastDay === previousDay()
    return {
      seen: progress.seenIds.length,
      streakDays: active ? progress.streakDays : 0,
    }
  } catch {
    return { seen: 0, streakDays: 0 }
  }
}

export function recordCardSeen(id: string): { seen: number; streakDays: number } {
  try {
    const progress = readProgress()
    const today = dayString()
    const yesterday = previousDay()
    const baseId = id.replace(/-echo$/, '')

    if (!progress.seenIds.includes(baseId)) progress.seenIds.push(baseId)
    if (progress.lastDay !== today) {
      progress.streakDays =
        progress.lastDay === yesterday ? progress.streakDays + 1 : 1
      progress.lastDay = today
    }

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress))
    }
    return { seen: progress.seenIds.length, streakDays: progress.streakDays }
  } catch {
    return loadScrollProgress()
  }
}
