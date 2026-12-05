import { useState } from 'react'
import { Check, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { SolutionRichText } from './SolutionRichText'
import type { SolutionLanguage, SolutionMcqStep as SolutionMcqStepData } from './types'

/**
 * Checkpoint inside the board. The walk is blocked until the student
 * submits an answer; a wrong attempt reveals the correct option and the
 * explanation, then unlocks. Attempting is the gate, not being right.
 */
export function SolutionMcqStep({
  step,
  language,
  alreadyAttempted,
  onAttempt,
  onContinue,
}: {
  step: SolutionMcqStepData
  language: SolutionLanguage
  alreadyAttempted: boolean
  onAttempt: () => void
  onContinue: () => void
}) {
  const [selected, setSelected] = useState<number | null>(
    alreadyAttempted ? step.correctIndex : null,
  )
  const [submitted, setSubmitted] = useState(alreadyAttempted)

  const prompt = language === 'hi' && step.promptHi ? step.promptHi : step.prompt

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

  function submit() {
    if (selected === null) return
    setSubmitted(true)
    onAttempt()
  }

  return (
    <section
      aria-label="Checkpoint question"
      className="rounded-xl border border-border-strong bg-card p-4 sm:p-5"
    >
      <p className="mb-2 text-meta font-medium tracking-[0.08em] text-highlight uppercase">
        Checkpoint
      </p>

      <SolutionRichText text={prompt} className="font-serif text-body" />

      <div className="mt-4 grid gap-2">
        {options.map((option, idx) => {
          const chosen = selected === idx
          const correctOption = idx === step.correctIndex
          const showCorrect = submitted && correctOption
          const showWrong = submitted && chosen && !correctOption

          return (
            <button
              key={`${step.id}-option-${idx}`}
              type="button"
              disabled={submitted}
              aria-pressed={chosen}
              onClick={() => setSelected(idx)}
              className={cn(
                'flex w-full items-start gap-3 rounded-lg border px-3 py-3 text-left transition-colors duration-state',
                !submitted &&
                  !chosen &&
                  'border-border bg-raised hover:border-border-strong',
                !submitted && chosen && 'border-highlight bg-raised',
                showCorrect &&
                  'border-[color:var(--success-solid)] bg-raised',
                showWrong && 'border-[color:var(--error-solid)] bg-raised',
                submitted && !chosen && !correctOption && 'opacity-50',
              )}
            >
              <span className="flex size-6 flex-none items-center justify-center rounded-full border border-border-strong text-meta">
                {String.fromCharCode(65 + idx)}
              </span>

              <SolutionRichText
                text={option}
                className="min-w-0 flex-1 font-serif text-body"
              />

              {showCorrect && (
                <Check
                  aria-hidden="true"
                  className="mt-0.5 size-4 flex-none text-[color:var(--success-text)]"
                />
              )}
              {showWrong && (
                <X
                  aria-hidden="true"
                  className="mt-0.5 size-4 flex-none text-[color:var(--error-text)]"
                />
              )}
            </button>
          )
        })}
      </div>

      {submitted && (
        <p
          role="status"
          className={cn(
            'mt-4 text-ui',
            isCorrect
              ? 'text-[color:var(--success-text)]'
              : 'text-[color:var(--error-text)]',
          )}
        >
          {isCorrect
            ? 'Correct.'
            : `Not this one — option ${String.fromCharCode(65 + step.correctIndex)} is correct.`}
        </p>
      )}

      {submitted && explanation && (
        <SolutionRichText
          text={explanation}
          className="mt-2 font-serif text-body text-ink-2"
        />
      )}

      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-meta text-ink-3">
          {submitted
            ? 'Checkpoint cleared.'
            : 'Answer this to continue the walk.'}
        </p>

        {submitted ? (
          <Button type="button" size="sm" onClick={onContinue}>
            Continue
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            disabled={selected === null}
            onClick={submit}
          >
            Check answer
          </Button>
        )}
      </div>
    </section>
  )
}
