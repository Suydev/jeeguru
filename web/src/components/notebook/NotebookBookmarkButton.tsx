import { Bookmark, BookmarkCheck } from 'lucide-react'
import { toast } from '@/components/ui/sonner'

import { toggleBookmark, useIsBookmarked } from '@/lib/notebookStore'
import type { NotebookItemInput } from '@/lib/notebookTypes'
import { cn } from '@/lib/utils'

/**
 * The one bookmark affordance used on every surface — PYQ cards, the drill
 * header, Sources passages, the page viewer, concept cards. Filled when the
 * item is in the Notebook; tapping again removes it (Quizrr's toggle).
 */
export function NotebookBookmarkButton({
  item,
  className,
  iconClassName,
  label,
}: {
  item: NotebookItemInput
  className?: string
  iconClassName?: string
  /** Visible text next to the icon (headers); omit for icon-only rows. */
  label?: string
}) {
  const saved = useIsBookmarked(item.sourceKey)
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={
        saved
          ? `Remove from Notebook (${item.chapter})`
          : `Bookmark to Notebook (${item.chapter})`
      }
      title={saved ? 'In your Notebook — tap to remove' : 'Save to Notebook'}
      onClick={(e) => {
        e.stopPropagation()
        e.preventDefault()
        const res = toggleBookmark(item)
        if (res.saved) {
          toast.success(`Saved to Notebook · ${res.item.chapter}`)
        } else {
          toast.success('Removed from Notebook')
        }
      }}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md text-ink-2 transition-colors hover:bg-raised hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        label ? 'h-9 px-2.5 text-meta font-medium' : 'size-8',
        saved && 'text-highlight hover:text-highlight',
        className,
      )}
    >
      {saved ? (
        <BookmarkCheck className={cn('size-4', iconClassName)} aria-hidden />
      ) : (
        <Bookmark className={cn('size-4', iconClassName)} aria-hidden />
      )}
      {label ? <span>{saved ? 'Saved' : label}</span> : null}
    </button>
  )
}
