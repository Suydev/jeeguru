import { useMemo } from 'react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'

/**
 * The one maths-aware renderer for the Interactive Solution.
 *
 * Text goes through the existing answer pipeline (span protection,
 * invalid-TeX fallback) and is rendered by AnswerBody, so the walk and
 * the answer body can never disagree about how maths looks.
 *
 * Citations are not interactive inside the walk: evidence lives in the
 * strip below the board, so pills render but open nothing.
 */
const ignoreCitation = (_: Citation): void => {}
const NO_PASSAGES = [] as const
const NO_OPENED_KEYS: ReadonlySet<string> = new Set<string>()

export function SolutionRichText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const prepared = useMemo(() => prepareAnswer(text, []), [text])

  return (
    <div className={className}>
      <AnswerBody
        prepared={prepared}
        passages={NO_PASSAGES as unknown as never[]}
        openedKeys={NO_OPENED_KEYS as Set<string>}
        onOpenCitation={ignoreCitation}
      />
    </div>
  )
}
