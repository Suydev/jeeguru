import { useMemo } from 'react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'

/**
 * Single maths-aware text renderer for the Interactive Solution feature.
 * Runs text through the existing answer pipeline (span protection + KaTeX)
 * and renders via AnswerBody. Never invents a second maths renderer.
 */

const noopCitation = (_: Citation): void => {}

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
        passages={[]}
        openedKeys={new Set<string>()}
        onOpenCitation={noopCitation}
      />
    </div>
  )
}
