import type { ReactNode } from 'react'

export interface SolutionDiagram {
  src: string
  caption?: string
}

export interface SolutionStep {
  id: string
  /** Tutor-voice line. May contain $...$ / $$...$$ maths spans. */
  statement: string
  /** Hinglish variant; the renderer falls back to `statement`. */
  statementHi?: string
  /** Raw TeX, one display block each. Invalid TeX is dropped, never shown raw. */
  equations?: string[]
  /** A real corpus figure only. Absent means no diagram is drawn. */
  diagram?: SolutionDiagram
  /** Short margin note attached to this line. */
  annotation?: string
  annotationHi?: string
}

export interface SolutionMcqStep {
  id: string
  prompt: string
  promptHi?: string
  options: string[]
  optionsHi?: string[]
  correctIndex: number
  explanation?: string
  explanationHi?: string
}

export interface SolutionEvidenceChip {
  file: string
  page: number
}

export interface StuckBranchData {
  title?: string
  titleHi?: string
  /** Supplied by the app. The view never writes this itself. */
  body: string
  bodyHi?: string
}

/**
 * Set when generation stopped early. The board keeps the steps that were
 * written, says so in plain words, and offers a retry — it never pads the
 * walk to the expected length.
 */
export interface WalkIncomplete {
  message: string
  expectedSteps?: number
}

export interface InteractiveSolutionWalkData {
  walkId: string
  question: string
  steps: SolutionStep[]
  insight: string
  insightHi?: string
  evidence: SolutionEvidenceChip[]
  stuckSuggestions: string[]
  /** Branch content keyed by the exact suggestion text. */
  stuckBranches?: Record<string, StuckBranchData>
  /** Optional checkpoint, shown after the named step. */
  mcq?: {
    afterStepId: string
    step: SolutionMcqStep
  }
  incomplete?: WalkIncomplete
}

export type SolutionLanguage = 'en' | 'hi'

export interface StuckBranchRenderArgs {
  suggestion: string
  step: SolutionStep
  stepIndex: number
  language: SolutionLanguage
  onBack: () => void
}

export type StuckBranchRenderer = (args: StuckBranchRenderArgs) => ReactNode

export interface InteractiveSolutionWalkProps {
  walk: InteractiveSolutionWalkData
  onOpenNotes: (evidence: SolutionEvidenceChip[]) => void
  onBackToAnswer?: () => void
  /** Shown only when `walk.incomplete` is set. */
  onRetryGeneration?: () => void
  renderStuckBranch?: StuckBranchRenderer
  className?: string
}
