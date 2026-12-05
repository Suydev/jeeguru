import type { ReactNode } from 'react'

export interface SolutionDiagram {
  src: string
  caption?: string
}

export interface SolutionStep {
  id: string
  /** Tutor-voice text. May contain $...$ and $$...$$ spans. */
  statement: string
  /** Hinglish variant. Absent means the English statement is shown. */
  statementHi?: string
  /** Raw TeX strings, one display block each. May be empty or absent. */
  equations?: string[]
  /** A real corpus figure only. Absent means this step shows no diagram. */
  diagram?: SolutionDiagram
  /** Short margin note attached to this step. May contain maths. */
  annotation?: string
  annotationHi?: string
}

export interface SolutionMcqStep {
  id: string
  prompt: string
  promptHi?: string
  options: string[]
  /** Used only when its length matches `options`. */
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
  /** Simpler explanation supplied by the app. Never generated here. */
  body: string
  bodyHi?: string
}

export interface InteractiveSolutionWalkData {
  /** Stable id for this walk; the persistence key is derived from it. */
  walkId: string
  question: string
  steps: SolutionStep[]
  insight: string
  insightHi?: string
  evidence: SolutionEvidenceChip[]
  stuckSuggestions: string[]
  /** Branch bodies keyed by the exact suggestion text. */
  stuckBranches?: Record<string, StuckBranchData>
  /** Optional checkpoint, shown after the step whose id matches. */
  mcq?: {
    afterStepId: string
    step: SolutionMcqStep
  }
  /**
   * Set when generation stopped part-way. The completed steps are still
   * shown; the board says so in plain words and offers retry.
   */
  incomplete?: {
    message: string
    expectedSteps?: number
  }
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
  /** Called when the walk is incomplete and the student asks to retry. */
  onRetryGeneration?: () => void
  /** Supply branch content imperatively instead of via `stuckBranches`. */
  renderStuckBranch?: StuckBranchRenderer
  className?: string
}
