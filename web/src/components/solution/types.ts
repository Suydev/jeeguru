import type { ReactNode } from 'react'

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

export interface SolutionStep {
  id: string
  title?: string
  titleHi?: string
  lines: BoardLine[]
  diagram?: SolutionDiagram
  stuck?: StuckDetour
  gate?: SolutionGate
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
}

export interface WalkIncomplete {
  message: string
  expectedSteps?: number
}

export interface InteractiveSolutionWalkData {
  schemaVersion: 2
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
