import { ArrowLeft } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { SolutionRichText } from './SolutionRichText'
import type {
  SolutionLanguage,
  SolutionStep,
  StuckBranchData,
  StuckBranchRenderer,
} from './types'

/**
 * The simpler-explanation branch. Content is supplied by the app, either
 * as 'branch' data or through 'renderBranch'; this view never writes an
 * explanation of its own. "Back to step N" returns to the exact step the
 * student left, and the board restores its scroll position.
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
        {renderBranch({ suggestion, step, stepIndex, language, onBack })}
      </section>
    )
  }

  const title =
    (language === 'hi' && branch?.titleHi ? branch.titleHi : branch?.title) ??
    suggestion

  const body = language === 'hi' && branch?.bodyHi ? branch.bodyHi : branch?.body

  return (
    <section
      aria-label="Simpler explanation"
      className="rounded-xl border border-border-strong bg-card p-4 sm:p-5"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="mb-4 -ml-2 text-ink-2"
        onClick={onBack}
      >
        <ArrowLeft data-icon="inline-start" />
        {backLabel}
      </Button>

      <p className="text-meta font-medium tracking-[0.08em] text-highlight uppercase">
        Simpler explanation
      </p>

      <h3 className="mt-2 font-serif text-question font-semibold">{title}</h3>

      {body ? (
        <SolutionRichText
          text={body}
          className="mt-3 font-serif text-body"
        />
      ) : (
        <p className="mt-3 text-body text-ink-2">
          No simpler explanation has been generated for this question yet.
          Nothing is invented here — go back to the step and ask it in the
          composer to get one grounded in your notes.
        </p>
      )}
    </section>
  )
}
