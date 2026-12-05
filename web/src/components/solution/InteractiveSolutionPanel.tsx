import { ArrowLeft, RotateCcw } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'

import { Button } from '@/components/ui/button'
import type { WalkRequest } from '@/lib/walkApi'
import { InteractiveSolutionWalk } from './InteractiveSolutionWalk'
import { useInteractiveWalk } from './useInteractiveWalk'
import type {
  InteractiveSolutionWalkData,
  SolutionEvidenceChip,
  StuckBranchRenderer,
} from './types'

function Shell({
  children,
  onBackToAnswer,
}: {
  children: React.ReactNode
  onBackToAnswer?: () => void
}) {
  return (
    <section className="rounded-xl border border-border bg-panel p-4 sm:p-5">
      {onBackToAnswer && (
        <Button
          variant="ghost"
          size="sm"
          className="mb-3 -ml-2 text-ink-2"
          onClick={onBackToAnswer}
        >
          <ArrowLeft data-icon="inline-start" /> Answer
        </Button>
      )}
      {children}
    </section>
  )
}

/**
 * Entry point for the Interactive Solution, mounted from the answer's
 * "Walk me through it" action and from the solution sidebar.
 *
 * Every non-ready state says what is actually true: building, not
 * supported by this server, or failed with a retry. None of them draws a
 * fake board.
 */
export function InteractiveSolutionPanel({
  request,
  seed,
  onOpenNotes,
  onBackToAnswer,
  renderStuckBranch,
  className,
}: {
  request: WalkRequest | null
  seed?: InteractiveSolutionWalkData
  onOpenNotes: (evidence: SolutionEvidenceChip[]) => void
  onBackToAnswer?: () => void
  renderStuckBranch?: StuckBranchRenderer
  className?: string
}) {
  const { status, walk, error, retry } = useInteractiveWalk({
    request,
    seed,
    enabled: true,
  })

  if (status === 'building') {
    return (
      <Shell onBackToAnswer={onBackToAnswer}>
        <div className="flex items-center gap-2.5" role="status">
          <ThinkingOrb state="working" size={32} color="var(--highlight)" />
          <p className="text-ui text-ink-2">
            Building the walk from the pages this answer cited…
          </p>
        </div>
      </Shell>
    )
  }

  if (status === 'unsupported') {
    return (
      <Shell onBackToAnswer={onBackToAnswer}>
        <p className="font-serif text-body">{error}</p>
        <p className="mt-1 text-ui text-ink-2">
          The written answer above is unaffected. Step-by-step walks need the
          server to generate them.
        </p>
      </Shell>
    )
  }

  if (status === 'failed') {
    return (
      <Shell onBackToAnswer={onBackToAnswer}>
        <p className="font-serif text-body" role="alert">
          {error}
        </p>
        <p className="mt-1 text-ui text-ink-2">
          Nothing was saved from this attempt.
        </p>
        <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
          <RotateCcw data-icon="inline-start" /> Try again
        </Button>
      </Shell>
    )
  }

  if (status !== 'ready' || !walk) return null

  return (
    <InteractiveSolutionWalk
      walk={walk}
      onOpenNotes={onOpenNotes}
      onBackToAnswer={onBackToAnswer}
      onRetryGeneration={walk.incomplete ? retry : undefined}
      renderStuckBranch={renderStuckBranch}
      className={className}
    />
  )
}
