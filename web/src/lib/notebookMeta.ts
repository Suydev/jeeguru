import { useEffect, useState } from 'react'

import { fetchTopics, type PyqDrillRow, type TopicRow } from '@/lib/api'
import { stripBankCodeBlocks } from '@/lib/bankTextNormalise'
import type { NotebookItemInput } from '@/lib/notebookTypes'
import { chapterNameFromFile } from '@/lib/notebookViews'

export { chapterNameFromFile }

/**
 * Chapter/subject resolution for notebook bookmarks.
 *
 * Questions carry their own chapter + subject. Notes files (passages,
 * pages) resolve through the topics list (`/api/topics?kind=notes` maps
 * every notes file to its chapter, topic and subject) — fetched once and
 * cached for the session. When the list is unavailable, the chapter name
 * is derived from the file name, which follows the corpus convention
 * `34 CALORIMETRY NOTES T24J1-min.pdf`.
 */

let topicsPromise: Promise<TopicRow[]> | null = null

function loadTopics(): Promise<TopicRow[]> {
  if (!topicsPromise) {
    topicsPromise = fetchTopics().catch(() => {
      topicsPromise = null
      return [] as TopicRow[]
    })
  }
  return topicsPromise
}

export interface FileChapter {
  chapter: string
  subject: string
}

export async function chapterForFile(file: string): Promise<FileChapter> {
  const rows = await loadTopics()
  const row = rows.find((r) => r.file === file)
  if (row) return { chapter: row.topic || row.chapter, subject: row.subject }
  return { chapter: chapterNameFromFile(file), subject: 'Notes' }
}

/** React binding: resolves a notes file to its chapter, filename-derived
 *  value first (instant), topics-list value when it lands. */
export function useFileChapter(file: string): FileChapter {
  const [resolved, setResolved] = useState<FileChapter>(() => ({
    chapter: chapterNameFromFile(file),
    subject: 'Notes',
  }))
  useEffect(() => {
    let live = true
    setResolved({ chapter: chapterNameFromFile(file), subject: 'Notes' })
    void chapterForFile(file).then((fc) => {
      if (live) setResolved(fc)
    })
    return () => {
      live = false
    }
  }, [file])
  return resolved
}

const EXAM_LABEL: Record<string, string> = {
  'jee-main': 'JEE Main',
  'jee-advanced': 'JEE Advanced',
}

/** The notebook input for a PYQ question, from any row/question shape. */
export function questionNotebookItem(
  q: PyqDrillRow & { stemText?: string },
): NotebookItemInput {
  const identity = [q.exam ? (EXAM_LABEL[q.exam] ?? q.exam) : null, q.year, q.paperTitle]
    .filter(Boolean)
    .join(' · ')
  return {
    kind: 'question',
    sourceKey: `question:${q.qid}`,
    subject: q.subject || 'PYQ',
    chapter: q.chapter || q.topic || 'Previous-year questions',
    title: identity || q.chapter || 'Previous-year question',
    preview: stripBankCodeBlocks(q.stemText ?? '').slice(0, 280),
    qid: q.qid,
  }
}
