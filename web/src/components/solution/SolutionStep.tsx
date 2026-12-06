import { useMemo, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'motion/react'

import { DiagramFigure } from '@/components/shell/DiagramFigure'
import { texLooksValid } from '@/lib/answerPipeline'
import type { DiagramSlide } from '@/lib/diagramViewer'
import { cn } from '@/lib/utils'
import { SolutionRichText } from './SolutionRichText'
import type { SolutionLanguage, SolutionStep as SolutionStepData } from './types'

/** Write-on order within a step: statement, then equation, then diagram. */
const REVEAL = { statement: 0, equations: 0.12, annotation: 0.16, diagram: 0.2 }

function Reveal({
  delay,
  reduce,
  children,
  className,
}: {
  delay: number
  reduce: boolean
  children: ReactNode
  className?: string
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: reduce ? 0 : 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: reduce ? 0 : 0.16,
        delay: reduce ? 0 : delay,
        ease: 'easeOut',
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
  gallery,
}: {
  step: SolutionStepData
  index: number
  language: SolutionLanguage
  isActive: boolean
  /**
   * Every figure in this walk, in step order, so the viewer can swipe
   * between them. Omitted, the step's own figure opens alone.
   */
  gallery?: DiagramSlide[]
}) {
  const reduce = useReducedMotion() === true

  const statement =
    language === 'hi' && step.statementHi ? step.statementHi : step.statement

  const annotation =
    language === 'hi' && step.annotationHi ? step.annotationHi : step.annotation

  /**
   * Equations are split by whether the shared TeX check accepts them.
   * Valid ones are typeset; the rest are shown as raw TeX with a label,
   * because silently dropping a line the tutor wrote would hide data.
   */
  const { typeset, raw } = useMemo(() => {
    const typesetTex: string[] = []
    const rawTex: string[] = []

    for (const tex of step.equations ?? []) {
      if (typeof tex !== 'string' || tex.trim().length === 0) continue
      if (texLooksValid(tex)) typesetTex.push(tex.trim())
      else rawTex.push(tex.trim())
    }

    return {
      typeset: typesetTex.map((tex) => `$$\n${tex}\n$$`).join('\n\n'),
      raw: rawTex,
    }
  }, [step.equations])

  const slide = useMemo<DiagramSlide | null>(() => {
    if (!step.diagram) return null
    return {
      src: step.diagram.src,
      title: `Step ${index + 1}`,
      description:
        step.diagram.caption ?? 'Scanned from your notes. Zoom and pan only.',
      alt: step.diagram.caption ?? `Diagram for step ${index + 1}`,
    }
  }, [step.diagram, index])

  return (
    <article
      data-step-id={step.id}
      aria-current={isActive ? 'step' : undefined}
      className={cn(
        'rounded-xl border p-4 transition-colors duration-dialog sm:p-5',
        isActive
          ? 'border-border-strong bg-card'
          : 'border-border bg-card opacity-55',
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={cn(
            'flex size-7 flex-none items-center justify-center rounded-full border text-meta tabular-nums transition-colors duration-state',
            isActive
              ? 'border-highlight bg-highlight text-on-highlight'
              : 'border-border-strong bg-raised text-ink-2',
          )}
        >
          {index + 1}
        </span>

        <div className="min-w-0 flex-1 space-y-3">
          <Reveal delay={REVEAL.statement} reduce={reduce}>
            <SolutionRichText
              text={statement}
              className="font-serif text-body"
            />
          </Reveal>

          {typeset.length > 0 && (
            <Reveal delay={REVEAL.equations} reduce={reduce}>
              <div className="rounded-lg bg-muted px-4 py-3">
                <SolutionRichText text={typeset} className="font-serif" />
              </div>
            </Reveal>
          )}

          {raw.map((tex, i) => (
            <Reveal
              key={`${step.id}-raw-${i}`}
              delay={REVEAL.equations}
              reduce={reduce}
            >
              <div className="rounded-lg border border-border bg-muted px-4 py-3">
                <p className="mb-1 text-meta text-ink-3">
                  This line could not be typeset — shown exactly as written.
                </p>
                <code className="block overflow-x-auto whitespace-pre text-ui">
                  {tex}
                </code>
              </div>
            </Reveal>
          ))}

          {annotation && (
            <Reveal delay={REVEAL.annotation} reduce={reduce}>
              <div className="border-l-2 border-border-strong pl-3">
                <p className="mb-1 text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
                  Tutor note
                </p>
                <SolutionRichText
                  text={annotation}
                  className="font-serif text-body text-ink-2"
                />
              </div>
            </Reveal>
          )}

          {/* No diagram means no diagram. Never a placeholder frame. */}
          {slide && (
            <Reveal delay={REVEAL.diagram} reduce={reduce}>
              <DiagramFigure
                slide={slide}
                gallery={gallery}
                caption={step.diagram?.caption}
                plateClassName="bg-background"
                imgClassName="max-h-72 object-contain"
              />
            </Reveal>
          )}
        </div>
      </div>
    </article>
  )
}
