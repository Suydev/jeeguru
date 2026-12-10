import { useEffect, useRef, useState } from 'react'
import { Copy, Pencil } from 'lucide-react'
import { toast } from '@/components/ui/sonner'

import { Button } from '@/components/ui/button'
import { QuestionText } from '@/components/question/QuestionText'
import { cn } from '@/lib/utils'

/**
 * A match-the-following question arrives as flattened bank text: the
 * lead-in, then the table walked row by row, so the two lists
 * interleave ("Match List I with List II List I List II (A) … (I) …
 * (B) …"). In the collapsed header that reads as word salad, so the
 * collapsed header shows the lead-in alone; the full question stays
 * one tap away behind Show full question. Returns null for any other
 * question, which keeps its normal clamped rendering.
 */
export function matchListPreview(question: string): string | null {
  const m =
    /match\s+(?:the\s+following\s+)?list\s*-?\s*i\s+with\s+list\s*-?\s*ii/i.exec(
      question,
    )
  if (!m) return null
  const rest = question.slice(m.index + m[0].length)
  // Only cut when the flattened table actually follows the lead-in:
  // the repeated list headers or the first list item.
  if (!/^\s*(list\s+i\b|\(\s*a\s*\))/i.test(rest)) return null
  const lead = question.slice(0, m.index + m[0].length).trim()
  return lead ? `${lead} …` : null
}

/**
 * #35 — a long question clamps to three lines with a Show full question /
 * Show less toggle. The toggle only appears when the text really is
 * clamped (measured, not guessed from a character count), so a short
 * question never grows a dead control.
 */
export function QuestionHeader({
  eyebrow,
  question,
  onEdit,
}: {
  eyebrow: string
  question: string
  onEdit?: () => void
}) {
  const textRef = useRef<HTMLHeadingElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [clamped, setClamped] = useState(false)
  // A match-list question collapses to its lead-in (see matchListPreview);
  // the toggle then always shows, since the full question is longer
  // than the preview by construction.
  const preview = matchListPreview(question)
  const showPreview = preview !== null && !expanded

  useEffect(() => {
    const el = textRef.current
    if (!el || expanded) return
    const measure = () => setClamped(el.scrollHeight - el.clientHeight > 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [question, expanded])

  return (
    <div>
      <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
        {eyebrow}
      </p>
      <div className="mt-2 flex items-start justify-between gap-3">
        <h2
          ref={textRef}
          className={cn('min-w-0 text-question font-semibold', !expanded && 'line-clamp-3')}
        >
          <QuestionText
            text={showPreview ? preview : question}
            className="text-question font-semibold [&_p]:text-question [&_p]:font-semibold"
          />
        </h2>
        <div className="flex flex-none gap-1 pt-1">
          {onEdit && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Edit question"
              className="text-ink-3"
              onClick={onEdit}
            >
              <Pencil />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Copy question"
            className="text-ink-3"
            onClick={() => {
              void navigator.clipboard?.writeText(question)
              toast('Question copied')
            }}
          >
            <Copy />
          </Button>
        </div>
      </div>
      {(clamped || expanded || preview !== null) && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="mt-1 text-meta font-medium text-highlight underline-offset-2 hover:underline"
        >
          {expanded ? 'Show less' : 'Show full question'}
        </button>
      )}
      <div className="mt-4 border-b border-border" />
    </div>
  )
}
