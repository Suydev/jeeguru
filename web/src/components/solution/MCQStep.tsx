import { useMemo, useState } from 'react'
import { Check, X } from 'lucide-react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { SolutionLanguage, SolutionMcqStep } from './types'

export function MCQStep({
  step,
  language,
  completed,
  onComplete,
}: {
  step: SolutionMcqStep
  language: SolutionLanguage
  completed: boolean
  onComplete: () => void
}) {
  const [selected, setSelected] = useState<number | null>(
    completed ? step.correctIndex : null,
  )
  const [attempted, setAttempted] = useState(completed)

  const prompt =
    language === 'hi' && step.promptHi ? step.promptHi : step.prompt
  const options =
    language === 'hi' && step.optionsHi?.length === step.options.length
      ? step.optionsHi
      : step.options
  const explanation =
    language === 'hi' && step.explanationHi
      ? step.explanationHi
      : step.explanation

  const preparedPrompt = useMemo(() => prepareAnswer(prompt, []), [prompt])
  const preparedExplanation = useMemo(
    () => (explanation ? prepareAnswer(explanation, []) : null),
    [explanation],
  )

  const noopCitation = (_c: Citation) => undefined
  const isCorrect = selected === step.correctIndex

  return (
    <section className="rounded-xl border border-border-strong bg-card p-4 sm:p-5">
      <p className="text-meta font-medium tracking-[0.08em] text-highlight uppercase">
        Checkpoint
      </p>

      <div className="mt-2 font-serif text-body">
        <AnswerBody
          prepared={preparedPrompt}
          passages={[]}
          openedKeys={new Set()}
          onOpenCitation={noopCitation}
        />
      </div>

      <div className="mt-4 grid gap-2">
        {options.map((option, idx) => {
          const chosen = selected === idx
          const correct = attempted && idx === step.correctIndex
          const wrong = attempted && chosen && idx !== step.correctIndex

          return (
            <button
              key={`${step.id}-${idx}`}
              type="button"
              disabled={attempted}
              onClick={() => setSelected(idx)}
              className={cn(
                'flex items-start gap-3 rounded-lg border px-3 py-3 text-left text-ui transition-colors duration-state',
                chosen
                  ? 'border-highlight bg-highlight/10'
                  : 'border-border bg-raised hover:border-border-strong',
                correct && 'border-success-solid bg-success-solid/15',
                wrong && 'border-error-solid bg-error-solid/15',
              )}
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border-strong font-mono text-meta">
                {String.fromCharCode(65 + idx)}
              </span>
              <span className="min-w-0 flex-1">{option}</span>
              {correct && <Check className="mt-0.5 size-4 text-success" />}
              {wrong && <X className="mt-0.5 size-4 text-error" />}
            </button>
          )
        })}
      </div>

      {attempted && (
        <div
          className={cn(
            'mt-4 rounded-lg border px-3 py-2 text-ui',
            isCorrect
              ? 'border-success-solid/60 bg-success-solid/10 text-success'
              : 'border-error-solid/60 bg-error-solid/10 text-error',
          )}
        >
          {isCorrect
            ? 'Correct. You can continue the walk.'
            : 'Not quite. Review the highlighted correct option before continuing.'}
        </div>
      )}

      {attempted && preparedExplanation && (
        <div className="mt-3 font-serif text-body text-ink-2">
          <AnswerBody
            prepared={preparedExplanation}
            passages={[]}
            openedKeys={new Set()}
            onOpenCitation={noopCitation}
          />
        </div>
      )}

      <div className="mt-4 flex justify-end">
        {!attempted ? (
          <Button
            type="button"
            disabled={selected === null}
            onClick={() => {
              setAttempted(true)
              if (selected === step.correctIndex) onComplete()
            }}
          >
            Check answer
          </Button>
        ) : isCorrect ? (
          <Button type="button" onClick={onComplete}>
            Continue
          </Button>
        ) : (
          <Button type="button" variant="outline" onClick={onComplete}>
            I understand — continue
          </Button>
        )}
      </div>
    </section>
  )
}
