import type { ReactNode } from 'react'

export interface SolutionDiagram {
  src: string
  caption?: string
}

export interface SolutionStep {
  id: string
  /**
   * Tutor-voice explanation. May contain protected maths spans:
   * $...$, $$...$$, \(...\), \[...\].
   */
  statement: string
  /**
   * Optional Hinglish variant. The renderer falls back to `statement`
   * when this is absent.
   */
  statementHi?: string
  /**
   * Raw TeX strings. Each item is rendered as one display equation
   * through the existing answer pipeline and KaTeX renderer.
   */
  equations?: string[]
  /**
   * A real corpus diagram only. Absence means no diagram is shown.
   */
  diagram?: SolutionDiagram
  /**
   * Short margin note attached to this step. May contain maths.
   */
  annotation?: string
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
  /**
   * Simpler explanation supplied by the app. The component never invents
   * this content.
   */
  body: string
  bodyHi?: string
}

export interface InteractiveSolutionWalk {
  walkId: string
  question: string
  steps: SolutionStep[]
  insight: string
  insightHi?: string
  evidence: SolutionEvidenceChip[]
  stuckSuggestions: [string, string, string] | string[]
  /**
   * Optional branch content keyed by the exact suggestion text.
   * A parent can instead provide `renderStuckBranch`.
   */
  stuckBranches?: Record<string, StuckBranchData>
  /**
   * Optional in-board checkpoint. It appears after the matching step and
   * must be answered correctly before continuing.
   */
  mcq?: {
    afterStepId: string
    step: SolutionMcqStep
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
  walk: InteractiveSolutionWalk
  onOpenNotes: (evidence: SolutionEvidenceChip[]) => void
  onBackToAnswer?: () => void
  renderStuckBranch?: StuckBranchRenderer
  className?: string
}
