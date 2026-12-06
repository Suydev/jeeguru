import { ThinkingOrb, type OrbState } from 'thinking-orbs'

import { QuestionHeader } from '@/components/shell/QuestionHeader'

const STAGE_TEXT: Record<Exclude<DemoStage, 'done'>, string> = {
  searching: 'Searching sources…',
  solving: 'Reading source passages…',
  composing: 'Composing the answer…',
}

export type DemoStage = 'searching' | 'solving' | 'composing' | 'done'

/**
 * The shell's live exchange: asking a question renders its header
 * instantly (the click caused this), runs the thinking-orb through the
 * real pipeline states, and lands on an honest shell note — the backend
 * pipeline itself is wired in Phase 2.
 */
export function DemoExchange({
  question,
  stage,
}: {
  question: string
  stage: DemoStage
}) {
  return (
    <article className="mt-12">
      <QuestionHeader eyebrow="You asked · Adaptive · Notes + PYQ" question={question} />
      {stage !== 'done' ? (
        <div className="mt-3 flex h-8 items-center gap-2.5 text-meta text-ink-2">
          <ThinkingOrb
            state={stage as OrbState}
            size={32}
            color="#F5C84B"
            aria-label={STAGE_TEXT[stage]}
          />
          <span>{STAGE_TEXT[stage]}</span>
        </div>
      ) : (
        <>
          <p className="mt-3 text-meta text-ink-2">
            Demo state — no retrieval ran for this question.
          </p>
          <div className="md mt-4 font-serif text-body">
            <p>
              This preview only demonstrates the answer layout. Ask from the
              main screen to retrieve passages and generate a cited answer.
            </p>
          </div>
        </>
      )}
    </article>
  )
}
