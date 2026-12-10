import { useState } from 'react'
import { Layers } from 'lucide-react'
import { toast } from '@/components/ui/sonner'

import {
  MORE_LIKE_THIS_SIZE,
  buildMoreLikeThis,
  openMoreLikeThis,
  type MoreLikeThisSource,
} from '@/lib/moreLikeThis'

/**
 * "5 more like this" — one tap queues siblings of `source` from the bank and
 * opens them in the existing PYQ Practice flow.  Deterministic bank query:
 * no model call, no new screen.
 */
export function MoreLikeThisButton({
  source,
  className,
}: {
  source: MoreLikeThisSource
  className?: string
}) {
  const [busy, setBusy] = useState(false)

  const run = async () => {
    if (busy) return
    setBusy(true)
    try {
      const queue = await buildMoreLikeThis(source)
      if (queue.questions.length === 0) {
        toast('No other bank questions match this chapter and topic.')
        return
      }
      openMoreLikeThis(queue)
      if (queue.questions.length < MORE_LIKE_THIS_SIZE) {
        toast(
          `Only ${queue.questions.length} more like this exist in the bank.`,
        )
      }
    } catch {
      toast('The question bank is unavailable right now.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={run}
      disabled={busy || !source.qid}
      data-testid="more-like-this"
      title="Queue 5 bank questions from the same chapter, topic and difficulty"
      className={
        className ??
        'inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised disabled:opacity-60'
      }
    >
      <Layers className="size-3.5" aria-hidden="true" />
      {busy ? 'Finding…' : `${MORE_LIKE_THIS_SIZE} more like this`}
    </button>
  )
}
