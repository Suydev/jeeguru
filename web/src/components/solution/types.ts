import type { ReactNode } from 'react'

export interface SolutionDiagram {
  src: string
  caption?: string
}

export interface SolutionStep {
  id: string
  statement: string
  statementHi?: string
  equations?: string[]
  diagram?: SolutionDiagram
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
  stuckBranches?: Record<string, StuckBranchData>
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
