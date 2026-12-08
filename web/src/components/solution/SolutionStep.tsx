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

export function WritingPen({ progress }: { progress?: number }) {
  const style = progress === undefined ? undefined : {
    left: `${Math.max(0, Math.min(1, progress)) * 100}%`,
  }
  return <svg className="walk-writing-pen" data-writing-pen aria-hidden="true" width="34" height="34" viewBox="0 0 44 44" style={style}>
    <path className="walk-pen-barrel" d="M9 4.5 39.5 35 31 43.5.5 13Z" />
    <path className="walk-pen-grip" d="m4.5 9 30.5 30.5-4 4L.5 13Z" />
    <path className="walk-pen-nib" d="M.5 13 9 4.5 3.2 1.1Z" />
    <circle className="walk-pen-tip" cx="2.1" cy="2.1" r="1.55" />
  </svg>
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
      <div className="walk-ink-surface relative">
      <div className="flex items-start gap-3" style={{ clipPath: clip }}>
        {isCorrect && <Check className="mt-2 size-7 shrink-0" aria-hidden="true" />}
        {isWrong && <X className="mt-2 size-7 shrink-0" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          {text && <SolutionRichText text={text} className="walk-board-copy" />}
          {line.tex && <div style={{ opacity: mathFill }}><SolutionRichText text={`$${line.tex}$`} className="walk-board-equation" /></div>}
        </div>
      </div>
      {active && !instant && q < 1 && <WritingPen progress={q} />}
      </div>
    </div>
  )
}
