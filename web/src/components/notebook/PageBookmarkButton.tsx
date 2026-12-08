import { NotebookBookmarkButton } from '@/components/notebook/NotebookBookmarkButton'
import { useFileChapter } from '@/lib/notebookMeta'

/**
 * Bookmark for the notes page currently open in the page viewer. Files
 * into the page's chapter notebook, beside any passage saved from it.
 */
export function PageBookmarkButton({
  file,
  page,
  excerpt,
  className,
}: {
  file: string
  page: number
  excerpt?: string
  className?: string
}) {
  const fc = useFileChapter(file)
  return (
    <NotebookBookmarkButton
      className={className}
      item={{
        kind: 'page',
        sourceKey: `page:${file}|${page}`,
        subject: fc.subject,
        chapter: fc.chapter,
        title: `${file} · p.${page}`,
        preview: (excerpt ?? '').slice(0, 280),
        file,
        page,
      }}
    />
  )
}
