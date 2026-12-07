import { useMemo } from 'react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import type { Passage } from '@/lib/api'
import { cn } from '@/lib/utils'

const NO_PASSAGES: Passage[] = []
const NO_OPENED_KEYS = new Set<string>()
const ignoreCitation = (_: Citation): void => {}

/** Keep bank wording intact while converting its small safe HTML vocabulary. */
function questionMarkdown(text: string): string {
  return text
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/?(?:p|div)>/gi, '\n')
    .replace(/<sub>([^<$]*)<\/sub>/gi, (_match, value: string) =>
      '$' + '_{\\text{' + value + '}}' + '$',
    )
    .replace(/<sup>([^<$]*)<\/sup>/gi, (_match, value: string) =>
      '$' + '^{\\text{' + value + '}}' + '$',
    )
    // Bank figures (img/<id>.webp) have no serving route yet; never emit a
    // broken <img>. Stem text keeps its wording either way.
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    // Numeric negative options are values, not Markdown list items.
    .replace(/(^|\n)(\s*)-\s+(?=\d)/g, '$1$2\\- ')
    .trim()
}

/** The shared answer-pipeline renderer for stems, options and prompts. */
export function QuestionText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const prepared = useMemo(
    () => prepareAnswer(questionMarkdown(text), NO_PASSAGES),
    [text],
  )

  return (
    <div className={cn('min-w-0 break-words', className)} data-question-text>
      <AnswerBody
        prepared={prepared}
        passages={NO_PASSAGES}
        openedKeys={NO_OPENED_KEYS}
        onOpenCitation={ignoreCitation}
      />
    </div>
  )
}
