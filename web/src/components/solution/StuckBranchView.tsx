import { ArrowLeft } from 'lucide-react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import { Button } from '@/components/ui/button'
import type {
  SolutionLanguage,
  SolutionStep,
  StuckBranchData,
  StuckBranchRenderer,
} from './types'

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
  if (renderBranch) {
    return (
      <div className="rounded-xl border border-border-strong bg-card p-4 sm:p-5">
        {renderBranch({ suggestion, step, stepIndex, language, onBack })}
      </div>
    )
  }

  const body =
    language === 'hi' && branch?.bodyHi ? branch.bodyHi : branch?.body
  const prepared = body ? prepareAnswer(body, []) : null
  const noopCitation = (_c: Citation) => undefined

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
        Back to step {stepIndex + 1}
      </Button>

      <p className="text-meta font-medium tracking-[0.08em] text-highlight uppercase">
        Simpler explanation
      </p>
      <h3 className="mt-2 font-serif text-question font-semibold">
        {branch?.title ?? suggestion}
      </h3>

      {prepared ? (
        <div className="mt-3 font-serif text-body">
          <AnswerBody
            prepared={prepared}
            passages={[]}
            openedKeys={new Set()}
            onOpenCitation={noopCitation}
          />
        </div>
      ) : (
        <p className="mt-3 text-ui text-ink-2">
          No simpler explanation was generated for this question. The walk will
          not invent one here; go back to the step and ask again with more
          context.
        </p>
      )}
    </section>
  )
}
