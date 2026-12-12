import { useMemo } from 'react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import type { Passage } from '@/lib/api'
import {
  convertBankHtml,
  normaliseBankText,
  rewriteDollarSpans,
} from '@/lib/bankTextNormalise'
import { cn } from '@/lib/utils'
import { dataUrl } from '@/lib/dataHost'

const NO_PASSAGES: Passage[] = []
const NO_OPENED_KEYS = new Set<string>()
const ignoreCitation = (_: Citation): void => {}


/**
 * Stripping table tags leaves each cell on a line indented by the source
 * HTML's whitespace. Four or more leading spaces make Markdown treat the line
 * as an indented code block, so maths placeholders and entities in table cells
 * show literally. Dedent only when an indented line carries maths or an
 * entity; anything else is left byte-identical.
 */
function dedentHtmlLayout(text: string): string {
  if (!/(^|\n)[ \t]{4,}[^\n]*(?:\$|\\\(|&[a-z#0-9]+;)/i.test(text)) return text
  return text.replace(/(^|\n)[ \t]+/g, '$1')
}

/** Keep bank wording intact while converting its small safe HTML vocabulary. */
function questionMarkdown(text: string): string {
  return dedentHtmlLayout(rewriteDollarSpans(convertBankHtml(text, dataUrl)))
    // Stripped table markup leaves cell-separating space runs behind. A run
    // of 4+ spaces after a list marker (or at a line start) makes Markdown
    // read the maths placeholder as an indented code block, printing the raw
    // placeholder instead of the formula. Single spaces render identically.
    .replace(/[ \t]{2,}/g, ' ')
    // The bank converter fused a Greek command with the following identifier.
    .replace(/\\Theta(?=[A-Z])/g, '\\Theta ')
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
    () => prepareAnswer(questionMarkdown(normaliseBankText(text)), NO_PASSAGES),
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
