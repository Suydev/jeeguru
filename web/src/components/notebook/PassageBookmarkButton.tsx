import { NotebookBookmarkButton } from '@/components/notebook/NotebookBookmarkButton'
import type { Passage } from '@/lib/api'
import { useFileChapter } from '@/lib/notebookMeta'
import { stripExtractionDebris } from '@/lib/sourceText'

/**
 * Bookmark for one retrieved/cited passage. The chapter notebook comes
 * from the notes-file → chapter map (topics list), so a passage lands in
 * the same chapter notebook as its notes page.
 */
export function PassageBookmarkButton({
  passage,
  className,
}: {
  passage: Passage
  className?: string
}) {
  const fc = useFileChapter(passage.file)
  return (
    <NotebookBookmarkButton
      className={className}
      item={{
        kind: 'passage',
        sourceKey: `passage:${passage.file}|${passage.page}`,
        subject: passage.subject || fc.subject,
        chapter: fc.chapter,
        title: `${passage.file} · p.${passage.page}`,
        preview: stripExtractionDebris(passage.text).slice(0, 280),
        file: passage.file,
        page: passage.page,
      }}
    />
  )
}
