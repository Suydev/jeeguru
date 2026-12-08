import { useMemo } from 'react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import { normaliseBankText } from '@/lib/bankTextNormalise'
import type { Passage } from '@/lib/api'
import { cn } from '@/lib/utils'

const NO_PASSAGES: Passage[] = []
const NO_OPENED_KEYS = new Set<string>()
const ignoreCitation = (_: Citation): void => {}

/** Bank figures are published on the jeerag data site as img/<id>.webp. */
const BANK_FIGURE_BASE = 'https://suydev.github.io/jeerag/'

/** Keep bank wording intact while converting its small safe HTML vocabulary. */
function questionMarkdown(rawText: string): string {
  // Repair stored maths first (garbled fractions, escaped entities, split
  // square roots) while the $…$ spans are still intact.
  const text = normaliseBankText(rawText)
  return text
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/?(?:p|div)>/gi, '\n')
    .replace(/<sub>([^<$]*)<\/sub>/gi, (_match, value: string) =>
      '$' + '_{\\text{' + value + '}}' + '$',
    )
    .replace(/<sup>([^<$]*)<\/sup>/gi, (_match, value: string) =>
      '$' + '^{\\text{' + value + '}}' + '$',
    )
    // Canonical bank figures become Markdown images on the data site (the
    // answer renderer draws them on a white plate, readable on dark theme).
    // Any other <img> has no serving route; never emit a broken image.
    .replace(
      /<img\b[^>]*?src="(img\/[A-Za-z0-9_-]+\.webp)"[^>]*>/gi,
      '\n\n![Question figure](' + BANK_FIGURE_BASE + '$1)\n\n',
    )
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
