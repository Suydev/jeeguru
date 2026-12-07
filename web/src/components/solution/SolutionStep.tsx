import type { CSSProperties } from 'react'
import { Check, X } from 'lucide-react'

import { cn } from '@/lib/utils'
import { SolutionRichText } from './SolutionRichText'
import type { BoardLine, SolutionLanguage } from './types'

const ROLE_CLASS: Record<BoardLine['role'], string> = {
  given: 'text-[color:var(--wb-given)]',
  find: 'text-[color:var(--wb-find)]',
  derivation: 'text-[color:var(--wb-ink)]',
  correct: 'text-[color:var(--wb-good)]',
  wrong: 'text-[color:var(--wb-bad)]',
  'key-point': 'text-[color:var(--wb-accent)]',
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
  reveal,
  instant,
  y,
}: {
  line: BoardLine
  language: SolutionLanguage
  active: boolean
  reveal: number
  instant: boolean
  y: number
}) {
  const text = language === 'hi' ? line.textHi ?? line.text : line.text
  const q = instant ? 1 : Math.max(0, Math.min(1, reveal))
  const mathFill = line.tex ? Math.max(0, Math.min(1, (q - 0.6) / 0.4)) : 1
  const isCorrect = line.role === 'correct'
  const isWrong = line.role === 'wrong'
  const clip = q >= 1 ? 'none' : `inset(0 ${(1 - q) * 100}% 0 0)`
  const style = {
    top: y,
    '--walk-reveal': String(q),
    '--walk-math-fill': String(mathFill),
  } as CSSProperties

  return (
    <div
      id={`walk-line-${line.id}`}
      data-walk-line={line.id}
      data-line-role={line.role}
      data-active-line={active || undefined}
      data-reveal={q.toFixed(3)}
      className={cn('walk-board-row absolute left-[92px] w-[900px]', ROLE_CLASS[line.role])}
      style={style}
    >
      {ROLE_LABEL[line.role] && (
        <p className={cn(
          'walk-board-label mb-1',
          line.role === 'key-point' ? 'text-[color:var(--wb-accent)]' : 'text-[color:var(--wb-muted)]',
        )}>
          {ROLE_LABEL[line.role]}
        </p>
      )}
      {line.referBackLineId && <span className="walk-laser" aria-hidden="true" />}
      <div className="flex items-start gap-3" style={{ clipPath: clip }}>
        {isCorrect && <Check className="mt-2 size-7 shrink-0" aria-hidden="true" />}
        {isWrong && <X className="mt-2 size-7 shrink-0" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          {text && <SolutionRichText text={text} className="walk-board-copy" />}
          {line.tex && <div style={{ opacity: mathFill }}><SolutionRichText text={`$$${line.tex}$$`} className="walk-board-equation" /></div>}
        </div>
      </div>
    </div>
  )
}
