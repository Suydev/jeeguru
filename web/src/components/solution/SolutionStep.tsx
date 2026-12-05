import { useMemo, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'motion/react'

import { cn } from '@/lib/utils'
import { texLooksValid } from '@/lib/answerPipeline'
import type { SolutionLanguage, SolutionStep as SolutionStepData } from './types'
import { SolutionRichText } from './SolutionRichText'

function SequentialReveal({
  delay,
  reduce,
  children,
  className,
}: {
  delay: number
  reduce: boolean | null
  children: ReactNode
  className?: string
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: reduce ? 0 : 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: reduce ? 0.01 : 0.16,
        delay: reduce ? 0 : delay,
      }}
      className={className}
    >
      {children}
    </motion.div>
  )
}

export function SolutionStep({
  step,
  index,
  language,
  isActive,
}: {
  step: SolutionStepData
  index: number
  language: SolutionLanguage
  isActive: boolean
}) {
  const reduce = useReducedMotion()

  const statement =
    language === 'hi' && step.statementHi ? step.statementHi : step.statement

  const validEquations = useMemo(
    () =>
      (step.equations ?? []).filter(
        (tex) =>
          typeof tex === 'string' && tex.trim().length > 0 && texLooksValid(tex),
      ),
    [step.equations],
  )

  const equationsMarkdown = useMemo(
    () => validEquations.map((tex) => `$$\n${tex}\n$$`).join('\n\n'),
    [validEquations],
  )

  return (
    <article
      className={cn(
        'rounded-xl border p-4 sm:p-5 transition-colors duration-[160ms]',
        isActive
          ? 'border-border-strong bg-card'
          : 'border-border bg-card opacity-60',
      )}
      aria-current={isActive ? 'step' : undefined}
    >
      <div className="flex items-start gap-3">
        <div
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-full border',
            'font-mono text-meta tabular-nums transition-colors duration-[120ms]',
            isActive
              ? 'border-highlight bg-highlight text-on-highlight'
              : 'border-border-strong bg-raised text-ink-2',
          )}
          aria-hidden="true"
        >
          {index + 1}
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <SequentialReveal
            delay={0}
            reduce={reduce}
            className="font-serif text-body text-foreground"
          >
            <SolutionRichText text={statement} />
          </SequentialReveal>

          {equationsMarkdown && (
            <SequentialReveal delay={0.12} reduce={reduce}>
              <div className="rounded-lg bg-muted px-4 py-3 font-serif text-body">
                <SolutionRichText text={equationsMarkdown} />
              </div>
            </SequentialReveal>
          )}

          {step.annotation && (
            <SequentialReveal delay={0.16} reduce={reduce}>
              <div className="border-l-2 border-border-strong pl-3">
                <p className="mb-1 text-meta font-medium uppercase tracking-[0.08em] text-muted-foreground">
                  Tutor note
                </p>
                <div className="font-serif text-body text-muted-foreground">
                  <SolutionRichText text={step.annotation} />
                </div>
              </div>
            </SequentialReveal>
          )}

          {step.diagram && (
            <SequentialReveal delay={0.2} reduce={reduce}>
              <figure className="overflow-hidden rounded-lg border border-border bg-background">
                <img
                  src={step.diagram.src}
                  alt={step.diagram.caption ?? `Diagram for step ${index + 1}`}
                  className="max-h-72 w-full object-contain"
                  loading="lazy"
                />
                {step.diagram.caption && (
                  <figcaption className="border-t border-border px-3 py-2 text-meta text-muted-foreground">
                    {step.diagram.caption}
                  </figcaption>
                )}
              </figure>
            </SequentialReveal>
          )}
        </div>
      </div>
    </article>
  )
}
