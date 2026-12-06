import { Check, X } from 'lucide-react'
import { motion } from 'motion/react'

import { cn } from '@/lib/utils'
import { SolutionRichText } from './SolutionRichText'
import type { BoardLine, SolutionLanguage } from './types'

const ROLE_CLASS: Record<BoardLine['role'], string> = {
  given: 'border-l-2 border-border-strong text-ink-2',
  find: 'border-l-2 border-border-strong text-foreground',
  derivation: 'text-foreground',
  correct: 'border border-[color:var(--success-solid)]/50 bg-[color:var(--success-solid)]/15 text-[color:var(--success-text)]',
  wrong: 'border border-[color:var(--error-solid)]/50 bg-[color:var(--error-solid)]/15 text-[color:var(--error-text)]',
  'key-point': 'border border-[color:var(--highlight)]/55 text-foreground',
}

const ROLE_LABEL: Partial<Record<BoardLine['role'], string>> = {
  given: 'Given',
  find: 'Find',
  'key-point': 'Key point',
}

export function SolutionStep({
  line,
  language,
  active,
  instant,
  crossedOut = false,
}: {
  line: BoardLine
  language: SolutionLanguage
  active: boolean
  instant: boolean
  crossedOut?: boolean
}) {
  const text = language === 'hi' ? line.textHi ?? line.text : line.text
  const spokenLength = (line.narrationHi ?? line.narration ?? text ?? line.tex ?? '').length
  const duration = instant ? 0 : Math.min(12, Math.max(3.2, spokenLength / 12))
  const isCorrect = line.role === 'correct'
  const isWrong = line.role === 'wrong'

  return (
    <motion.div
      id={`walk-line-${line.id}`}
      data-walk-line={line.id}
      data-line-role={line.role}
      data-active-line={active || undefined}
      initial={instant ? false : { opacity: 0, clipPath: 'inset(0 100% 0 0)' }}
      animate={{ opacity: 1, clipPath: 'inset(0 0% 0 0)' }}
      transition={{ duration, ease: 'linear' }}
      className={cn(
        'relative rounded-lg px-3 py-2.5 scroll-mt-28',
        ROLE_CLASS[line.role],
        line.referBackLineId && 'decoration-dotted underline underline-offset-4 decoration-[color:var(--citation)]',
        crossedOut && 'line-through opacity-65',
      )}
    >
      {active && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-3 -z-10 rounded-[2rem] bg-[radial-gradient(circle,var(--bg-2)_0%,transparent_68%)] blur-md"
        />
      )}
      {ROLE_LABEL[line.role] && (
        <p className={cn(
          'mb-1 text-[0.65rem] font-semibold uppercase tracking-[0.12em]',
          line.role === 'key-point' ? 'text-[color:var(--highlight)] underline decoration-2 underline-offset-4' : 'text-ink-3',
        )}>
          {ROLE_LABEL[line.role]}
        </p>
      )}
      <div className="flex items-start gap-2">
        {isCorrect && <Check className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
        {isWrong && <X className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          {text && <SolutionRichText text={text} className="walk-board-copy" />}
          {line.tex && <SolutionRichText text={`$$${line.tex}$$`} className="mt-1 walk-board-equation" />}
        </div>
      </div>
      {!instant && active && <span className="walk-pen-spark" aria-hidden="true" />}
    </motion.div>
  )
}
