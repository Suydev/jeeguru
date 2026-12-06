import { useCallback, useMemo, useRef, useState } from 'react'
import {
  AnimatePresence,
  motion,
  useReducedMotion,
} from 'motion/react'
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Lightbulb,
  RotateCcw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { DiagramSlide } from '@/lib/diagramViewer'
import { SolutionMcqStep } from './SolutionMcqStep'
import { SolutionRichText } from './SolutionRichText'
import { SolutionStep } from './SolutionStep'
import { StuckBranchView } from './StuckBranchView'
import { useSolutionProgress } from './useSolutionProgress'
import type {
  InteractiveSolutionWalkProps,
  SolutionEvidenceChip,
  SolutionLanguage,
} from './types'

function ProgressSegments({
  total,
  activeIndex,
  maxUnlockedIndex,
  onSelect,
}: {
  total: number
  activeIndex: number
  maxUnlockedIndex: number
  onSelect: (index: number) => void
}) {
  return (
    <div className="flex gap-1">
      {Array.from({ length: total }, (_, idx) => {
        const reached = idx <= maxUnlockedIndex
        return (
          <button
            key={idx}
            type="button"
            disabled={!reached}
            aria-label={`Go to step ${idx + 1}`}
            aria-current={idx === activeIndex ? 'step' : undefined}
            onClick={() => onSelect(idx)}
            className="group h-4 flex-1 disabled:cursor-default"
          >
            <span
              className={cn(
                'block h-1.5 w-full rounded-full transition-colors duration-state',
                idx === activeIndex
                  ? 'bg-highlight'
                  : reached
                  ? 'bg-border-interactive group-hover:bg-highlight-hover'
                  : 'bg-raised',
              )}
            />
          </button>
        )
      })}
    </div>
  )
}

function LanguageToggle({
  language,
  hasHindi,
  onChange,
}: {
  language: SolutionLanguage
  hasHindi: boolean
  onChange: (next: SolutionLanguage) => void
}) {
  if (!hasHindi) return null

  return (
    <div
      role="group"
      aria-label="Step language"
      className="inline-flex rounded-lg border border-border bg-raised p-0.5"
    >
      {(
        [
          ['en', 'English'],
          ['hi', 'Hinglish'],
        ] as const
      ).map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={language === value}
          onClick={() => onChange(value)}
          className={cn(
            'rounded-sm px-2.5 py-1 text-meta transition-colors duration-state',
            language === value
              ? 'bg-highlight text-on-highlight'
              : 'text-ink-2 hover:text-foreground',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function EvidenceStrip({ evidence }: { evidence: SolutionEvidenceChip[] }) {
  if (evidence.length === 0) return null

  return (
    <div className="mt-5 border-t border-border pt-3">
      <p className="mb-2 flex items-center gap-1.5 text-meta text-[color:var(--success-text)]">
        <CheckCircle2 aria-hidden="true" className="size-3.5" />
        Evidence linked — every step traced to your pages
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {evidence.map((chip) => (
          <li
            key={`${chip.file}|${chip.page}`}
            className="rounded-sm border border-border bg-raised px-2 py-1 text-meta text-ink-2"
          >
            {chip.file} · p.{chip.page}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function InteractiveSolutionWalk({
  walk,
  onOpenNotes,
  onBackToAnswer,
  onRetryGeneration,
  renderStuckBranch,
  className,
}: InteractiveSolutionWalkProps) {
  const reduce = useReducedMotion() === true
  const boardRef = useRef<HTMLDivElement>(null)
  const savedScroll = useRef(0)
  const [branch, setBranch] = useState<string | null>(null)

  const total = walk.steps.length

  const {
    activeIndex,
    maxUnlockedIndex,
    setActiveIndex,
    goBack,
    goNext,
    startOver,
    resume,
    canResume,
    language,
    setLanguage,
    markMcqAttempted,
    isMcqAttempted,
  } = useSolutionProgress({ walkId: walk.walkId, totalSteps: total })

  const activeStep = walk.steps[activeIndex]

  const hasHindi = useMemo(
    () =>
      walk.steps.some((s) => Boolean(s.statementHi || s.annotationHi)) ||
      Boolean(walk.insightHi),
    [walk.steps, walk.insightHi],
  )

  const evidence = useMemo(() => {
    const seen = new Set<string>()
    return walk.evidence.filter((chip) => {
      const key = `${chip.file}|${chip.page}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [walk.evidence])

  const diagramGallery = useMemo<DiagramSlide[]>(
    () =>
      walk.steps.flatMap((s, i) =>
        s.diagram
          ? [{
              src: s.diagram.src,
              title: `Step ${i + 1}`,
              description:
                s.diagram.caption ?? 'Scanned from your notes. Zoom and pan only.',
              alt: s.diagram.caption ?? `Diagram for step ${i + 1}`,
            }]
          : [],
      ),
    [walk.steps],
  )

  const pageCount = evidence.length
  const insight = language === 'hi' && walk.insightHi ? walk.insightHi : walk.insight

  const mcq =
    walk.mcq && activeStep && walk.mcq.afterStepId === activeStep.id
      ? walk.mcq.step
      : null

  const mcqBlocking = mcq ? !isMcqAttempted(mcq.id) : false

  const isLast = activeIndex === total - 1
  const atEnd = isLast && !mcqBlocking

  const openBranch = useCallback((suggestion: string) => {
    savedScroll.current = boardRef.current?.scrollTop ?? 0
    setBranch(suggestion)
  }, [])

  const closeBranch = useCallback(() => {
    setBranch(null)
    requestAnimationFrame(() => {
      if (boardRef.current) boardRef.current.scrollTop = savedScroll.current
    })
  }, [])

  if (total === 0) {
    return (
      <section className={cn('rounded-xl border border-border bg-card p-5', className)}>
        <p className="text-ui text-ink-2">
          No step-by-step walk was generated for this answer.
        </p>
        {onBackToAnswer && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={onBackToAnswer}
          >
            <ArrowLeft data-icon="inline-start" /> Back to answer
          </Button>
        )}
      </section>
    )
  }

  const rail = (
    <aside className="grid gap-3 lg:content-start">
      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
          Question
        </p>
        <p className="mt-2 font-serif text-body">{walk.question}</p>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
          Your notes from this lesson
        </p>
        {pageCount > 0 ? (
          <div className="mt-3 flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex size-12 flex-none items-center justify-center rounded-lg border border-border bg-raised"
            >
              <BookOpen className="size-5 text-ink-3" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-ui">{evidence[0].file}</p>
              <button
                type="button"
                onClick={() => onOpenNotes(evidence)}
                className="mt-0.5 text-meta font-medium text-citation hover:underline"
              >
                Open notes · {pageCount} {pageCount === 1 ? 'page' : 'pages'}
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-ui text-ink-2">
            No source pages were attached to this walk.
          </p>
        )}
      </section>

      {walk.stuckSuggestions.length > 0 && (
        <section className="rounded-xl border border-border bg-card p-4">
          <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
            Stuck on step {activeIndex + 1}?
          </p>
          <div className="mt-3 grid gap-1.5">
            {walk.stuckSuggestions.slice(0, 3).map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => openBranch(suggestion)}
                className="rounded-lg border border-border bg-raised px-3 py-2 text-left text-ui text-ink-2 transition-colors duration-state hover:border-border-strong hover:text-foreground"
              >
                {suggestion}
              </button>
            ))}
          </div>
          <p className="mt-2.5 text-meta text-ink-3">Suggested from your notes</p>
        </section>
      )}
    </aside>
  )

  return (
    <div
      className={cn(
        'grid gap-4 lg:grid-cols-[minmax(0,1fr)_288px]',
        className,
      )}
    >
      <section className="min-w-0 rounded-xl border border-border bg-panel p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {onBackToAnswer && (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 text-ink-2"
              onClick={onBackToAnswer}
            >
              <ArrowLeft data-icon="inline-start" /> Answer
            </Button>
          )}
          <p className="text-meta text-ink-2 tabular-nums">
            Step {activeIndex + 1} of {total}
          </p>
          <div className="flex-1" />
          <LanguageToggle
            language={language}
            hasHindi={hasHindi}
            onChange={setLanguage}
          />
        </div>

        <div className="mt-3">
          <ProgressSegments
            total={total}
            activeIndex={activeIndex}
            maxUnlockedIndex={maxUnlockedIndex}
            onSelect={setActiveIndex}
          />
        </div>

        {walk.incomplete && (
          <div
            role="status"
            className="mt-3 rounded-lg border border-border-strong bg-raised px-3 py-2"
          >
            <p className="text-ui">{walk.incomplete.message}</p>
            <p className="mt-1 text-meta text-ink-2">
              {walk.incomplete.expectedSteps
                ? `${total} of ${walk.incomplete.expectedSteps} steps were written. The rest are missing, not hidden.`
                : 'The steps below are the ones that were written. The rest are missing, not hidden.'}
            </p>
            {onRetryGeneration && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={onRetryGeneration}
              >
                <RotateCcw data-icon="inline-start" /> Retry the walk
              </Button>
            )}
          </div>
        )}

        <div
          ref={boardRef}
          className="mt-3 max-h-[62vh] overflow-y-auto pr-0.5 lg:max-h-[68vh]"
        >
          {branch && activeStep ? (
            <StuckBranchView
              suggestion={branch}
              branch={walk.stuckBranches?.[branch]}
              step={activeStep}
              stepIndex={activeIndex}
              language={language}
              renderBranch={renderStuckBranch}
              onBack={closeBranch}
            />
          ) : (
            <>
              <div className="grid gap-3">
                {walk.steps.slice(0, activeIndex + 1).map((step, idx) => (
                  <SolutionStep
                    key={step.id}
                    step={step}
                    index={idx}
                    language={language}
                    isActive={idx === activeIndex}
                    gallery={diagramGallery}
                  />
                ))}
              </div>

              <AnimatePresence initial={false}>
                {mcq && (
                  <motion.div
                    key={mcq.id}
                    initial={{ opacity: 0, y: reduce ? 0 : 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: reduce ? 0 : 0.16 }}
                    className="mt-3"
                  >
                    <SolutionMcqStep
                      step={mcq}
                      language={language}
                      alreadyAttempted={isMcqAttempted(mcq.id)}
                      onAttempt={() => markMcqAttempted(mcq.id)}
                      onContinue={() => {
                        if (isLast) goNext()
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence initial={false}>
                {atEnd && (
                  <motion.div
                    key="insight"
                    initial={{ opacity: 0, scale: reduce ? 1 : 0.97 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: reduce ? 0 : 0.2, ease: 'easeOut' }}
                    className="mt-3 rounded-xl border border-highlight/50 bg-raised p-4"
                  >
                    <p className="flex items-center gap-1.5 text-meta font-medium tracking-[0.08em] text-highlight uppercase">
                      <Lightbulb aria-hidden="true" className="size-3.5" />
                      Key insight
                    </p>
                    <SolutionRichText
                      text={insight}
                      className="mt-1.5 font-serif text-body"
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
        </div>

        {!branch && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={activeIndex === 0}
              onClick={goBack}
            >
              Back
            </Button>

            <Button variant="ghost" size="sm" className="text-ink-2" onClick={startOver}>
              <RotateCcw data-icon="inline-start" /> Start over
            </Button>

            {canResume && (
              <Button variant="ghost" size="sm" className="text-citation" onClick={resume}>
                Resume
              </Button>
            )}

            <div className="flex-1" />

            {mcqBlocking ? (
              <p className="text-meta text-ink-2">
                Answer the checkpoint to continue
              </p>
            ) : (
              <Button size="sm" disabled={isLast} onClick={goNext}>
                {isLast ? 'Walk complete' : 'Next step'}
              </Button>
            )}
          </div>
        )}

        <EvidenceStrip evidence={evidence} />
      </section>

      {rail}
    </div>
  )
}
