import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Lightbulb,
  RotateCcw,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type {
  InteractiveSolutionWalk as InteractiveSolutionWalkData,
  InteractiveSolutionWalkProps,
  SolutionEvidenceChip,
  SolutionLanguage,
} from './types'
import { SolutionStep } from './SolutionStep'
import { SolutionMcqStep } from './SolutionMcqStep'
import { StuckBranchView } from './StuckBranchView'
import { SolutionRichText } from './SolutionRichText'
import { useSolutionProgress } from './useSolutionProgress'

function dedupeEvidence(evidence: SolutionEvidenceChip[]): SolutionEvidenceChip[] {
  const seen = new Set<string>()
  return evidence.filter((chip) => {
    const key = `${chip.file}|${chip.page}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function ProgressSegments({
  total,
  activeIndex,
  maxUnlockedIndex,
}: {
  total: number
  activeIndex: number
  maxUnlockedIndex: number
}) {
  return (
    <div className="flex gap-1" aria-hidden="true">
      {Array.from({ length: total }).map((_, idx) => (
        <div
          key={idx}
          className={cn(
            'h-1.5 flex-1 rounded-full bg-raised transition-colors duration-panel',
            idx <= maxUnlockedIndex && 'bg-border-strong',
            idx === activeIndex && 'bg-highlight',
          )}
        />
      ))}
    </div>
  )
}

function LanguageToggle({
  language,
  onChange,
}: {
  language: SolutionLanguage
  onChange: (language: SolutionLanguage) => void
}) {
  const options: [SolutionLanguage, string][] = [
    ['en', 'English'],
    ['hi', 'Hinglish'],
  ]
  return (
    <div
      role="group"
      aria-label="Step language"
      className="inline-flex rounded-lg border border-border bg-raised p-0.5"
    >
      {options.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={language === value}
          onClick={() => onChange(value)}
          className={cn(
            'rounded-md px-2.5 py-1 text-meta transition-colors duration-state',
            language === value
              ? 'bg-highlight text-on-highlight'
              : 'text-ink-2 hover:bg-muted hover:text-foreground',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function EvidenceStrip({ evidence }: { evidence: SolutionEvidenceChip[] }) {
  if (!evidence.length) return null
  return (
    <div className="mt-4 border-t border-border pt-3">
      <div className="mb-2 flex items-center gap-1.5 text-meta text-success">
        <CheckCircle2 className="size-3.5" aria-hidden="true" />
        Evidence linked
      </div>
      <ul className="flex flex-wrap gap-2">
        {evidence.map((chip) => (
          <li
            key={`${chip.file}-${chip.page}`}
            className="rounded-md border border-border bg-raised px-2 py-1 text-meta text-ink-2"
          >
            {chip.file} · p.{chip.page}
          </li>
        ))}
      </ul>
    </div>
  )
}

function QuestionRail({
  walk,
  activeIndex,
  pageCount,
  onOpenNotes,
  onStuck,
}: {
  walk: InteractiveSolutionWalkData
  activeIndex: number
  pageCount: number
  onOpenNotes: () => void
  onStuck: (suggestion: string) => void
}) {
  return (
    <aside className="grid gap-3 lg:content-start">
      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-meta font-medium uppercase tracking-[0.08em] text-ink-2">
          Question
        </p>
        <div className="mt-2 font-serif text-body text-foreground">
          <SolutionRichText text={walk.question} />
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-meta font-medium uppercase tracking-[0.08em] text-ink-2">
          Your notes from this lesson
        </p>
        <div className="mt-3 flex items-center gap-3">
          <div className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-border bg-raised">
            <BookOpen className="size-5 text-ink-2" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-ui font-medium">Saved as a revisable artefact</p>
            <button
              type="button"
              onClick={onOpenNotes}
              className="mt-1 text-meta font-medium text-citation hover:underline"
            >
              Open notes · {pageCount} {pageCount === 1 ? 'page' : 'pages'}
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-meta font-medium uppercase tracking-[0.08em] text-ink-2">
          Stuck on step {activeIndex + 1}?
        </p>
        <div className="mt-3 grid gap-2">
          {walk.stuckSuggestions.slice(0, 3).map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onStuck(suggestion)}
              className="rounded-lg border border-border bg-raised px-3 py-2 text-left text-ui text-ink-2 transition-colors duration-state hover:border-border-strong hover:text-foreground"
            >
              {suggestion}
            </button>
          ))}
        </div>
        <p className="mt-3 text-meta text-ink-3">Suggested from your notes</p>
      </section>
    </aside>
  )
}

export function InteractiveSolutionWalk({
  walk,
  onOpenNotes,
  onBackToAnswer,
  renderStuckBranch,
  className,
}: InteractiveSolutionWalkProps) {
  const reduce = useReducedMotion()
  const [branchSuggestion, setBranchSuggestion] = useState<string | null>(null)

  const {
    activeIndex,
    maxUnlockedIndex,
    goBack,
    goNext,
    startOver,
    resume,
    hasResumableProgress,
    language,
    setLanguage,
    markMcqComplete,
    isMcqComplete,
  } = useSolutionProgress({ walkId: walk.walkId, totalSteps: walk.steps.length })

  const evidence = useMemo(() => dedupeEvidence(walk.evidence), [walk.evidence])
  const pageCount = evidence.length

  if (!walk.steps.length) {
    return (
      <section className="rounded-xl border border-border bg-card p-5">
        <p className="text-ui text-ink-2">
          This answer doesn’t have a step-by-step walk yet.
        </p>
      </section>
    )
  }

  const total = walk.steps.length
  const activeStep = walk.steps[Math.min(activeIndex, total - 1)]
  const isLast = activeIndex >= total - 1
  const mcqHere =
    walk.mcq && walk.mcq.afterStepId === activeStep.id ? walk.mcq : undefined
  const mcqBlocksAdvance = Boolean(mcqHere) && !isMcqComplete(mcqHere!.step.id)

  const insightText =
    language === 'hi' && walk.insightHi ? walk.insightHi : walk.insight

  if (branchSuggestion) {
    return (
      <div
        className={cn(
          'grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]',
          className,
        )}
      >
        <StuckBranchView
          suggestion={branchSuggestion}
          branch={walk.stuckBranches?.[branchSuggestion]}
          step={activeStep}
          stepIndex={activeIndex}
          language={language}
          renderBranch={renderStuckBranch}
          onBack={() => setBranchSuggestion(null)}
        />
        <QuestionRail
          walk={walk}
          activeIndex={activeIndex}
          pageCount={pageCount}
          onOpenNotes={() => onOpenNotes(evidence)}
          onStuck={setBranchSuggestion}
        />
      </div>
    )
  }

  return (
    <div
      className={cn('grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]', className)}
    >
      <section className="min-w-0 rounded-xl border border-border bg-panel p-3 sm:p-4">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          {onBackToAnswer && (
            <Button variant="ghost" size="sm" onClick={onBackToAnswer}>
              <ArrowLeft data-icon="inline-start" />
              Back to answer
            </Button>
          )}
          <div className="min-w-[160px] flex-1">
            <ProgressSegments
              total={total}
              activeIndex={activeIndex}
              maxUnlockedIndex={maxUnlockedIndex}
            />
          </div>
          <p className="text-meta text-ink-2 tabular-nums">
            Step {activeIndex + 1} of {total}
          </p>
          <LanguageToggle language={language} onChange={setLanguage} />
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={activeStep.id}
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
            transition={{ duration: reduce ? 0.01 : 0.2 }}
          >
            <SolutionStep
              step={activeStep}
              index={activeIndex}
              language={language}
              isActive
            />
          </motion.div>
        </AnimatePresence>

        {mcqHere && (
          <div className="mt-4">
            <SolutionMcqStep
              step={mcqHere.step}
              language={language}
              alreadyCompleted={isMcqComplete(mcqHere.step.id)}
              onComplete={() => markMcqComplete(mcqHere.step.id)}
            />
          </div>
        )}

        {isLast && !mcqBlocksAdvance && (
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: reduce ? 0.01 : 0.2 }}
            className="mt-4 rounded-xl border border-highlight/60 bg-highlight/10 p-4"
          >
            <div className="flex gap-3">
              <Lightbulb
                className="mt-0.5 size-5 shrink-0 text-highlight"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-meta font-medium uppercase tracking-[0.08em] text-highlight">
                  Key insight
                </p>
                <div className="mt-1 font-serif text-body text-foreground">
                  <SolutionRichText text={insightText} />
                </div>
              </div>
            </div>
          </motion.div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={goBack}
            disabled={activeIndex === 0}
          >
            Back
          </Button>
          <Button variant="outline" size="sm" onClick={startOver}>
            <RotateCcw data-icon="inline-start" />
            Start over
          </Button>
          {hasResumableProgress && maxUnlockedIndex > activeIndex && (
            <Button variant="outline" size="sm" onClick={resume}>
              Resume
            </Button>
          )}
          <div className="flex-1" />
          <Button
            size="sm"
            onClick={goNext}
            disabled={isLast || mcqBlocksAdvance}
          >
            {isLast ? 'Finished' : 'Next step'}
          </Button>
        </div>

        <EvidenceStrip evidence={evidence} />
      </section>

      <QuestionRail
        walk={walk}
        activeIndex={activeIndex}
        pageCount={pageCount}
        onOpenNotes={() => onOpenNotes(evidence)}
        onStuck={setBranchSuggestion}
      />
    </div>
  )
}
