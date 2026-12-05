import { useMemo } from 'react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import type { Passage } from '@/lib/api'

/**
 * The one maths-aware renderer for the Interactive Solution.
 *
 * Text goes through the existing answer pipeline (span protection,
 * invalid-TeX fallback) and is rendered by AnswerBody, so the walk and
 * the answer body can never disagree about how maths looks.
 *
 * Citations are not interactive inside the walk: evidence lives in the
 * strip under the board, so pills render but open nothing.
 */
const NO_PASSAGES: Passage[] = []
const NO_OPENED_KEYS = new Set<string>()
const ignoreCitation = (_: Citation): void => {}

export function SolutionRichText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const prepared = useMemo(() => prepareAnswer(text, NO_PASSAGES), [text])

  return (
    <div className={className}>
      <AnswerBody
        prepared={prepared}
        passages={NO_PASSAGES}
        openedKeys={NO_OPENED_KEYS}
        onOpenCitation={ignoreCitation}
      />
    </div>
  )
}
