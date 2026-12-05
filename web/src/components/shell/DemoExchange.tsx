import { ThinkingOrb, type OrbState } from 'thinking-orbs'

import { QuestionHeader } from '@/components/shell/QuestionHeader'

const STAGE_TEXT: Record<Exclude<DemoStage, 'done'>, string> = {
  searching: 'Searching your notes…',
  solving: 'Reading passages from your notes…',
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
            Phase 1 shell — no retrieval ran for this question.
          </p>
          <div className="md mt-4 font-serif text-body">
            <p>
              This is the rebuilt app shell: the question header, the
              evidence line and the pipeline states above are real, working
              components. The teacher — retrieval, generation and citations
              from your notes — is wired into this exact frame in Phase 2.
            </p>
          </div>
        </>
      )}
    </article>
  )
}
