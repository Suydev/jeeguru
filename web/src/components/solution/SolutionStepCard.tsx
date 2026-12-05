import { useMemo, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer } from '@/lib/answerPipeline'
import type { Citation } from '@/lib/answerPipeline'
import { cn } from '@/lib/utils'
import type { SolutionLanguage, SolutionStep } from './types'

function MotionBlock({
  children,
  delay,
  className,
}: {
  children: ReactNode
  delay: number
  className?: string
}) {
  const reduce = useReducedMotion()

  return (
    <motion.div
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
      transition={{ duration: reduce ? 0.01 : 0.16, delay: reduce ? 0 : delay }}
      className={className}
    >
      {children}
    </motion.div>
  )
}

export function SolutionStepCard({
  step,
  index,
  active,
  language,
}: {
  step: SolutionStep
  index: number
  active: boolean
  language: SolutionLanguage
}) {
  const statement =
    language === 'hi' && step.statementHi ? step.statementHi : step.statement

  const preparedStatement = useMemo(() => prepareAnswer(statement, []), [statement])
  const preparedAnnotation = useMemo(
    () => (step.annotation ? prepareAnswer(step.annotation, []) : null),
    [step.annotation],
  )

  const equationsMarkdown = useMemo(() => {
    const equations = step.equations ?? []
    if (!equations.length) return ''
    return equations.map((tex) => `$$\n${tex}\n$$`).join('\n\n')
  }, [step.equations])

  const preparedEquations = useMemo(
    () => (equationsMarkdown ? prepareAnswer(equationsMarkdown, []) : null),
    [equationsMarkdown],
  )

  const noopCitation = (_c: Citation) => undefined

  return (
    <article
      className={cn(
        'rounded-xl border bg-card p-4 sm:p-5',
        active ? 'border-border-strong' : 'border-border opacity-70',
      )}
      aria-current={active ? 'step' : undefined}
    >
      <div className="flex items-start gap-3">
        <div
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-meta tabular-nums',
            active
              ? 'border-highlight bg-highlight text-on-highlight'
              : 'border-border-strong text-ink-2',
          )}
        >
          {index + 1}
        </div>

        <div className="min-w-0 flex-1">
          <AnimatePresence mode="wait">
            <MotionBlock key={`${step.id}-statement-${language}`} delay={0}>
              <div className="font-serif text-body">
                <AnswerBody
                  prepared={preparedStatement}
                  passages={[]}
                  openedKeys={new Set()}
                  onOpenCitation={noopCitation}
                />
              </div>
            </MotionBlock>
          </AnimatePresence>

          {preparedEquations && (
            <MotionBlock delay={0.12} className="mt-3 rounded-lg bg-raised px-3 py-2">
              <div className="font-serif text-body">
                <AnswerBody
                  prepared={preparedEquations}
                  passages={[]}
                  openedKeys={new Set()}
                  onOpenCitation={noopCitation}
                />
              </div>
            </MotionBlock>
          )}

          {preparedAnnotation && (
            <MotionBlock delay={0.16} className="mt-3 border-l-2 border-border-strong pl-3">
              <p className="mb-1 text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
                Tutor note
              </p>
              <div className="font-serif text-body text-ink-2">
                <AnswerBody
                  prepared={preparedAnnotation}
                  passages={[]}
                  openedKeys={new Set()}
                  onOpenCitation={noopCitation}
                />
              </div>
            </MotionBlock>
          )}

          {step.diagram && (
            <MotionBlock delay={0.2} className="mt-4">
              <figure className="overflow-hidden rounded-lg border border-border bg-background">
                <img
                  src={step.diagram.src}
                  alt={step.diagram.caption || `Diagram for step ${index + 1}`}
                  className="max-h-72 w-full object-contain"
                  loading="lazy"
                />
                {step.diagram.caption && (
                  <figcaption className="border-t border-border px-3 py-2 text-meta text-ink-2">
                    {step.diagram.caption}
                  </figcaption>
                )}
              </figure>
            </MotionBlock>
          )}
        </div>
      </div>
    </article>
  )
}
