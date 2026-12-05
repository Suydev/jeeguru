import { useState } from 'react'
import { Check, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { SolutionLanguage, SolutionMcqStep as SolutionMcqStepData } from './types'
import { SolutionRichText } from './SolutionRichText'

export function SolutionMcqStep({
  step,
  language,
  alreadyCompleted,
  onComplete,
}: {
  step: SolutionMcqStepData
  language: SolutionLanguage
  alreadyCompleted: boolean
  onComplete: () => void
}) {
  const [selected, setSelected] = useState<number | null>(
    alreadyCompleted ? step.correctIndex : null,
  )
  const [submitted, setSubmitted] = useState(alreadyCompleted)

  const prompt =
    language === 'hi' && step.promptHi ? step.promptHi : step.prompt

  const options =
    language === 'hi' &&
    step.optionsHi &&
    step.optionsHi.length === step.options.length
      ? step.optionsHi
      : step.options

  const explanation =
    language === 'hi' && step.explanationHi
      ? step.explanationHi
      : step.explanation

  const isCorrect = submitted && selected === step.correctIndex

  function handleSubmit() {
    if (selected === null) return
    setSubmitted(true)
    if (selected === step.correctIndex) {
      onComplete()
    }
  }

  return (
    <section className="rounded-xl border border-border-strong bg-card p-4 sm:p-5">
      <p className="mb-2 text-meta font-medium uppercase tracking-[0.08em] text-highlight">
        Checkpoint
      </p>

      <div className="font-serif text-body">
        <SolutionRichText text={prompt} />
      </div>

      <div className="mt-4 grid gap-2">
        {options.map((option, idx) => {
          const isChosen = selected === idx
          const isCorrectOption = idx === step.correctIndex
          const showCorrect = submitted && isCorrectOption
          const showWrong = submitted && isChosen && !isCorrectOption

          return (
            <button
              key={`${step.id}-${idx}`}
              type="button"
              disabled={submitted}
              onClick={() => setSelected(idx)}
              className={cn(
                'flex items-center gap-3 rounded-lg border px-3 py-3 text-left',
                'text-ui transition-colors duration-[120ms]',
                !submitted && !isChosen &&
                  'border-border bg-raised hover:border-border-strong',
                !submitted && isChosen && 'border-highlight bg-highlight/10',
                showCorrect && 'border-success-solid bg-success-solid/15',
                showWrong && 'border-error-solid bg-error-solid/15',
                submitted &&
                  !isChosen &&
                  !isCorrectOption &&
                  'border-border bg-raised opacity-50',
              )}
            >
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full',
                  'border border-border-strong font-mono text-meta',
                )}
              >
                {String.fromCharCode(65 + idx)}
              </span>
              <span className="min-w-0 flex-1 font-serif text-body">
                {option}
              </span>
              {showCorrect && (
                <Check
                  className="size-4 shrink-0 text-success"
                  aria-hidden="true"
                />
              )}
              {showWrong && (
                <X
                  className="size-4 shrink-0 text-error"
                  aria-hidden="true"
                />
              )}
            </button>
          )
        })}
      </div>

      {submitted && (
        <div
          role="status"
          className={cn(
            'mt-4 rounded-lg border px-3 py-2 text-ui',
            isCorrect
              ? 'border-success-solid/50 bg-success-solid/10 text-success'
              : 'border-error-solid/50 bg-error-solid/10 text-error',
          )}
        >
          {isCorrect
            ? 'Correct — you can continue the walk.'
            : 'Not quite. The correct option is highlighted. Review it before continuing.'}
        </div>
      )}

      {submitted && explanation && (
        <div className="mt-3 font-serif text-body text-muted-foreground">
          <SolutionRichText text={explanation} />
        </div>
      )}

      <div className="mt-4 flex justify-end">
        {!submitted ? (
          <Button
            type="button"
            disabled={selected === null}
            onClick={handleSubmit}
          >
            Check answer
          </Button>
        ) : !isCorrect ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setSelected(step.correctIndex)
              onComplete()
            }}
          >
            I understand — continue
          </Button>
        ) : null}
      </div>
    </section>
  )
}
