import { useMemo } from 'react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import type { Passage } from '@/lib/api'
import {
  decodeBankProseEntities,
  decodeEntitiesInMath,
  normaliseBankText,
  rewriteDollarSpans,
} from '@/lib/bankTextNormalise'
import { cn } from '@/lib/utils'

const NO_PASSAGES: Passage[] = []
const NO_OPENED_KEYS = new Set<string>()
const ignoreCitation = (_: Citation): void => {}

/** Bank figures are published on the jeeguru data site as img/<id>.webp. */
const BANK_FIGURE_BASE = 'https://suydev.github.io/jeeguru/'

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

/** Plain sup/sub content goes inside a text group: decode entities, escape the TeX comment char. */
function scriptText(value: string): string {
  return '\\text{' + decodeBankProseEntities(value).replace(/%/g, '\\%') + '}'
}

/** Keep bank wording intact while converting its small safe HTML vocabulary. */
function questionMarkdown(text: string): string {
  return dedentHtmlLayout(rewriteDollarSpans(htmlToMarkdownText(text)))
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

function htmlToMarkdownText(text: string): string {
  return text
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/?(?:p|div)>/gi, '\n')
    // The one nested shape found in exponents: sup holding a sub.
    .replace(
      /<sup>([^<$]*)<sub>([^<$]*)<\/sub>([^<$]*)<\/sup>/gi,
      (_match, before: string, sub: string, after: string) =>
        '\\(^{' + decodeEntitiesInMath(before) + '_{' +
        decodeEntitiesInMath(sub) + '}' + decodeEntitiesInMath(after) + '}\\)',
    )
    // Parenthesis delimiters close next to digits and adjacent spans, where a
    // dollar closer is refused by the pipeline's currency rule. Same TeX, same
    // inline mode, so records that rendered before are unchanged.
    .replace(/<sub>([^<$]*)<\/sub>/gi, (_match, value: string) =>
      '\\(_{' + scriptText(value) + '}\\)',
    )
    .replace(/<sup>([^<$]*)<\/sup>/gi, (_match, value: string) =>
      '\\(^{' + scriptText(value) + '}\\)',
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
