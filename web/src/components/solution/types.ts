import type { ReactNode } from 'react'
import type { FigureSpec } from '@/lib/figures/spec'

export type SolutionLanguage = 'en' | 'hi'
export type BoardLineRole =
  | 'given'
  | 'find'
  | 'derivation'
  | 'correct'
  | 'wrong'
  | 'key-point'

export interface SolutionDiagram {
  src: string
  caption?: string
}

export interface BoardLine {
  id: string
  role: BoardLineRole
  text?: string
  textHi?: string
  tex?: string
  narration?: string
  narrationHi?: string
  referBackLineId?: string
}

export interface YourTurnGate {
  id: string
  type: 'your-turn'
  prompt: string
  promptHi?: string
  options: string[]
  optionsHi?: string[]
  correctIndex: number
  hint?: string
  hintHi?: string
  wrongExplanation?: string
  wrongExplanationHi?: string
  correctExplanation?: string
  correctExplanationHi?: string
}

export interface CheckInGate {
  id: string
  type: 'check-in'
  prompt: string
  promptHi?: string
}

export type SolutionGate = YourTurnGate | CheckInGate

export interface StuckDetour {
  lineId: string
  title: string
  titleHi?: string
  body: string
  bodyHi?: string
}

/** A figure a section asks the board to draw: the shared figure
 *  spec (lib/figures — the model writes the spec, checked code in
 *  the browser draws it) plus the walk's own scheduling fields.
 *  `line` names the line of the owning section the figure starts
 *  drawing on (absent: the section's first line); `show` limits
 *  which of the drawing's groups appear at this point, so a later
 *  step can add the image and rays to a bench the reading set up;
 *  `new` starts a fresh picture instead of adding to the current
 *  one. */
export type WalkFigureSpec = FigureSpec & {
  line?: string
  show?: string[]
  new?: boolean
}

export interface SolutionStep {
  id: string
  title?: string
  titleHi?: string
  lines: BoardLine[]
  diagram?: SolutionDiagram
  figure?: WalkFigureSpec
  stuck?: StuckDetour
  gate?: SolutionGate
}

/** A concept mark: the player may land a seek or a resume only at a
 * concept's first step — never mid-concept. Set by the model when the
 * walk is built (walk rule K1); walks without marks fall back to step
 * starts as the snap points. */
export interface WalkConcept {
  id: string
  title: string
  stepId: string
}

export interface SolutionEvidenceChip {
  file: string
  page: number
}

export interface WalkAttempt {
  markedAnswer?: string
  correctAnswer?: string
  correct?: boolean
}

export interface WalkOpening {
  intro?: string
  introHi?: string
  attemptEcho?: string
  attempt?: WalkAttempt
}

export interface WalkNotes {
  answer?: string
  method?: string
  keyFormula?: string
  keyPoints: string[]
  evidence: SolutionEvidenceChip[]
}

export interface WalkEnding {
  confidencePrompt: string
  nextQuestion?: string
}

export interface AlternateSolution {
  id: string
  label: string
  /** The alternate method's own steps, when the generator produced
   *  them — only then can the player offer the alternate route. */
  steps?: SolutionStep[]
}

export interface WalkReading {
  /** Lines written on the board while the teacher reads the question:
   *  the given data extracted, the find target, a diagram note. */
  lines: BoardLine[]
  diagram?: SolutionDiagram
  figure?: WalkFigureSpec
}

export interface WalkIncomplete {
  message: string
  expectedSteps?: number
}

export interface InteractiveSolutionWalkData {
  schemaVersion: number
  walkId: string
  question: string
  /** The bank's own HTML for this question, when the client could
   * supply it (the question is a bank pick): a match-the-lists
   * question's table lives only in the HTML — the plain-text question
   * keeps just its lead-in line. The player renders the table in the
   * question panel. Client-attached at open time, never generated. */
  questionHtml?: string
  opening: WalkOpening
  reading?: WalkReading
  concepts?: WalkConcept[]
  steps: SolutionStep[]
  keyPoints: string[]
  keyPointsHi?: string[]
  insight: string
  insightHi?: string
  evidence: SolutionEvidenceChip[]
  notes: WalkNotes
  ending: WalkEnding
  alternateSolutions?: AlternateSolution[]
  incomplete?: WalkIncomplete
}

export type StuckBranchData = StuckDetour
export interface StuckBranchRenderArgs {
  branch: StuckDetour
  language: SolutionLanguage
  onClose: () => void
}
export type StuckBranchRenderer = (args: StuckBranchRenderArgs) => ReactNode

export interface InteractiveSolutionWalkProps {
  walk: InteractiveSolutionWalkData
  onOpenNotes: (evidence: SolutionEvidenceChip[]) => void
  onBackToAnswer?: () => void
  onRetryGeneration?: () => void
  renderStuckBranch?: StuckBranchRenderer
  className?: string
}

/** Compatibility alias used by exchange serialisation. */
export type SolutionMcqStep = YourTurnGate
