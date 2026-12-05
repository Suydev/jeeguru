import { ArrowLeft } from 'lucide-react'

import { Button } from '@/components/ui/button'
import type {
  SolutionLanguage,
  SolutionStep,
  StuckBranchData,
  StuckBranchRenderer,
} from './types'
import { SolutionRichText } from './SolutionRichText'

/**
 * The simpler-explanation branch for "Stuck on a step?". Content comes in
 * as data (`branch`) or via a render prop (`renderBranch`). It never
 * invents an explanation: with neither supplied it says so plainly and
 * returns the student to the exact same step.
 */
export function StuckBranchView({
  suggestion,
  branch,
  step,
  stepIndex,
  language,
  renderBranch,
  onBack,
}: {
  suggestion: string
  branch?: StuckBranchData
  step: SolutionStep
  stepIndex: number
  language: SolutionLanguage
  renderBranch?: StuckBranchRenderer
  onBack: () => void
}) {
  const backLabel = `Back to step ${stepIndex + 1}`

  if (renderBranch) {
    return (
      <section className="rounded-xl border border-border-strong bg-card p-4 sm:p-5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mb-4 text-ink-2"
          onClick={onBack}
        >
          <ArrowLeft data-icon="inline-start" />
          {backLabel}
        </Button>
        {renderBranch({ suggestion, step, stepIndex, language, onBack })}
      </section>
    )
  }

  const title =
    language === 'hi' && branch?.titleHi
      ? branch.titleHi
      : (branch?.title ?? suggestion)
  const body = language === 'hi' && branch?.bodyHi ? branch.bodyHi : branch?.body

  return (
    <section className="rounded-xl border border-border-strong bg-card p-4 sm:p-5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="mb-4 text-ink-2"
        onClick={onBack}
      >
        <ArrowLeft data-icon="inline-start" />
        {backLabel}
      </Button>

      <p className="mb-2 text-meta font-medium uppercase tracking-[0.08em] text-highlight">
        Simpler explanation
      </p>
      <h3 className="font-serif text-question font-semibold">{title}</h3>

      {body ? (
        <div className="mt-3 font-serif text-body">
          <SolutionRichText text={body} />
        </div>
      ) : (
        <p className="mt-3 text-ui text-ink-2">
          A simpler explanation for this one has not been generated yet. Nothing
          is invented here — head back to the step and ask it in your own words
          to get a fresh walk.
        </p>
      )}
    </section>
  )
}
