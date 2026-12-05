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
import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import { cn } from '@/lib/utils'
import { MCQStep } from './MCQStep'
import { SolutionStepCard } from './SolutionStepCard'
import { StuckBranchView } from './StuckBranchView'
import { useSolutionProgress } from './useSolutionProgress'
import type {
  InteractiveSolutionWalk as InteractiveSolutionWalkData,
  SolutionLanguage,
  StuckBranchRenderer,
} from './types'

function canShowMcqAfterStep(
  walk: InteractiveSolutionWalkData,
  stepId: string,
  completedMcqIds: Set<string>,
) {
  return (
    walk.mcq?.afterStepId === stepId &&
    !completedMcqIds.has(walk.mcq.step.id)
  )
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
            'h-1.5 flex-1 rounded-full bg-raised',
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
  onLanguageChange,
}: {
  language: SolutionLanguage
  onLanguageChange: (language: SolutionLanguage) => void
}) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-raised p-0.5">
      {([
        ['en', 'English'],
        ['hi', 'Hinglish'],
      ] as const).map(([value, label]) => (
        <button
          key={value}
          type="button"
          onClick={() => onLanguageChange(value)}
          className={cn(
            'rounded-md px-2.5 py-1 text-meta transition-colors duration-state',
            language === value
              ? 'bg-highlight text-on-highlight'
              : 'text-ink-2 hover:bg-muted',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export function InteractiveSolutionWalk({
  walk,
  onOpenNotes,
  onBackToAnswer,
  renderStuckBranch,
  className,
}: {
  walk: InteractiveSolutionWalkData
  onOpenNotes: (evidence: { file: string; page: number }[]) => void
  onBackToAnswer?: () => void
  renderStuckBranch?: StuckBranchRenderer
  className?: string
}) {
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
    completedMcqIds,
    markMcqComplete,
  } = useSolutionProgress({
    walkId: walk.walkId,
    totalSteps: walk.steps.length,
  })

  const activeStep = walk.steps[activeIndex]
  const activeStepId = activeStep?.id
  const total = walk.steps.length
  const isLast = activeIndex === total - 1
  const showMcq =
    activeStepId && canShowMcqAfterStep(walk, activeStepId, completedMcqIds)

  const insightText =
    language === 'hi' && walk.insightHi ? walk.insightHi : walk.insight
  const preparedInsight = useMemo(
    () => prepareAnswer(insightText, []),
    [insightText],
  )
  const noopCitation = (_c: Citation) => undefined

  const uniqueEvidence = useMemo(() => {
    const seen = new Set<string>()
    return walk.evidence.filter((chip) => {
      const key = `${chip.file}|${chip.page}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [walk.evidence])

  if (!walk.steps.length) {
    return (
      <section className="rounded-xl border border-border bg-card p-5">
        <p className="text-ui text-ink-2">
          This answer does not have a step-by-step walk yet.
        </p>
      </section>
    )
  }

  if (branchSuggestion && activeStep) {
    return (
      <div className={cn('grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]', className)}>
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
          onOpenNotes={() => onOpenNotes(uniqueEvidence)}
          onStuck={setBranchSuggestion}
        />
      </div>
    )
  }

  return (
    <div className={cn('grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]', className)}>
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

          <LanguageToggle language={language} onLanguageChange={setLanguage} />
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={activeStep.id}
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
            transition={{ duration: reduce ? 0.01 : 0.2 }}
          >
            <SolutionStepCard
              step={activeStep}
              index={activeIndex}
              active
              language={language}
            />
          </motion.div>
        </AnimatePresence>

        {showMcq && walk.mcq && (
          <div className="mt-4">
            <MCQStep
              step={walk.mcq.step}
              language={language}
              completed={completedMcqIds.has(walk.mcq.step.id)}
              onComplete={() => markMcqComplete(walk.mcq!.step.id)}
            />
          </div>
        )}

        {isLast && !showMcq && (
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: reduce ? 0.01 : 0.2 }}
            className="mt-4 rounded-xl border border-highlight/60 bg-highlight/10 p-4"
          >
            <div className="flex gap-3">
              <Lightbulb className="mt-1 size-5 shrink-0 text-highlight" />
              <div>
                <p className="text-meta font-medium tracking-[0.08em] text-highlight uppercase">
                  Key insight
                </p>
                <div className="mt-1 font-serif text-body">
                  <AnswerBody
                    prepared={preparedInsight}
                    passages={[]}
                    openedKeys={new Set()}
                    onOpenCitation={noopCitation}
                  />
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

          {hasResumableProgress && (
            <Button variant="outline" size="sm" onClick={resume}>
              Resume
            </Button>
          )}

          <div className="flex-1" />

          <Button
            size="sm"
            onClick={goNext}
            disabled={isLast || Boolean(showMcq)}
          >
            {isLast ? 'Finished' : 'Next step'}
          </Button>
        </div>

        <EvidenceStrip evidence={uniqueEvidence} />
      </section>

      <QuestionRail
        walk={walk}
        activeIndex={activeIndex}
        onOpenNotes={() => onOpenNotes(uniqueEvidence)}
        onStuck={setBranchSuggestion}
      />
    </div>
  )
}

function EvidenceStrip({
  evidence,
}: {
  evidence: { file: string; page: number }[]
}) {
  if (!evidence.length) return null

  return (
    <div className="mt-4 border-t border-border pt-3">
      <div className="mb-2 flex items-center gap-2 text-meta text-success">
        <CheckCircle2 className="size-3.5" />
        Evidence linked
      </div>
      <div className="flex flex-wrap gap-2">
        {evidence.map((chip) => (
          <span
            key={`${chip.file}-${chip.page}`}
            className="rounded-md border border-border bg-raised px-2 py-1 text-meta text-ink-2"
          >
            {chip.file} · p.{chip.page}
          </span>
        ))}
      </div>
    </div>
  )
}

function QuestionRail({
  walk,
  activeIndex,
  onOpenNotes,
  onStuck,
}: {
  walk: InteractiveSolutionWalkData
  activeIndex: number
  onOpenNotes: () => void
  onStuck: (suggestion: string) => void
}) {
  const pages = new Set(walk.evidence.map((e) => `${e.file}|${e.page}`)).size

  return (
    <aside className="grid gap-3 lg:content-start">
      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
          Question
        </p>
        <p className="mt-2 text-ui font-medium">{walk.question}</p>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
          Your notes from this lesson
        </p>
        <div className="mt-3 flex items-center gap-3">
          <div className="flex size-14 items-center justify-center rounded-lg border border-border bg-raised">
            <BookOpen className="size-5 text-ink-2" />
          </div>
          <div className="min-w-0">
            <p className="text-ui font-medium">Every step saved for revision</p>
            <button
              type="button"
              onClick={onOpenNotes}
              className="mt-1 text-meta font-medium text-citation hover:underline"
            >
              Open notes · {pages} {pages === 1 ? 'page' : 'pages'}
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
          Stuck on step {activeIndex + 1}?
        </p>
        <div className="mt-3 grid gap-2">
          {walk.stuckSuggestions.slice(0, 3).map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => onStuck(suggestion)}
              className="rounded-lg border border-border bg-raised px-3 py-2 text-left text-ui text-ink-2 transition-colors duration-state hover:border-border-strong hover:text-ink-1"
            >
              {suggestion}
            </button>
          ))}
        </div>
        <p className="mt-3 text-meta text-ink-3">
          Suggested from your notes
        </p>
      </section>
    </aside>
  )
}
