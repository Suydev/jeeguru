// web/src/components/studio/DocView.tsx
import { Download } from 'lucide-react'
import { useEffect, useState } from 'react'

import { QuestionText } from '@/components/question/QuestionText'
import { Button } from '@/components/ui/button'
import { fetchDrillQuestion, type PyqDrillQuestion } from '@/lib/api'
import type { StudioArtefact } from '@/lib/studioStore'
import { Citations, DocSections } from './shared'
import { StudioPrintView } from './StudioPrintView'

/**
 * A written creation. An explanation is read right here; a PDF shows
 * the same preview plus its questions, and Download prints it
 * through the branded print pipeline (answer key at the end, so it
 * works on paper).
 */
export function DocView({ item }: { item: StudioArtefact }) {
  const [questions, setQuestions] = useState<PyqDrillQuestion[] | null>(
    item.qids.length === 0 ? [] : null,
  )
  const [loadFailed, setLoadFailed] = useState(false)
  const [printing, setPrinting] = useState(false)

  useEffect(() => {
    if (item.qids.length === 0) return
    let live = true
    setQuestions(null)
    setLoadFailed(false)
    Promise.all(item.qids.map((qid) => fetchDrillQuestion(qid)))
      .then((loaded) => {
        if (live) setQuestions(loaded)
      })
      .catch(() => {
        if (live) setLoadFailed(true)
      })
    return () => {
      live = false
    }
  }, [item.qids])

  const isPdf = item.kind === 'pdf'

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {isPdf ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            className="min-h-11"
            disabled={questions === null && !loadFailed}
            onClick={() => setPrinting(true)}
          >
            <Download aria-hidden />
            {questions === null && !loadFailed
              ? 'Getting it ready…'
              : 'Download PDF'}
          </Button>
          <p className="text-meta text-ink-3">
            Opens your print screen — choose “Save as PDF”. The answer
            key prints at the end.
          </p>
        </div>
      ) : null}
      {loadFailed ? (
        <p role="alert" className="text-ui text-error">
          The questions could not be loaded, so the download would miss
          them. Check your connection, then reopen this.
        </p>
      ) : null}

      <DocSections item={item} />

      {questions && questions.length > 0 ? (
        <section aria-label="Questions in this PDF" className="min-w-0">
          <h4 className="mb-2 text-body font-semibold">
            Questions ({questions.length})
          </h4>
          <ol className="flex flex-col gap-3">
            {questions.map((q, i) => (
              <li
                key={q.qid}
                className="min-w-0 rounded-2xl border border-border bg-panel px-4 py-3"
              >
                <p className="text-meta text-ink-3">
                  Q{i + 1}
                  {[q.paperTitle, q.chapter].filter(Boolean).length > 0
                    ? ` · ${[q.paperTitle, q.chapter].filter(Boolean).join(' · ')}`
                    : ''}
                </p>
                <div className="mt-1.5 min-w-0">
                  <QuestionText
                    text={q.stemHtml || q.stemText}
                    className="text-ui"
                  />
                </div>
                {q.options.length > 0 ? (
                  <div className="mt-2 grid gap-1.5">
                    {q.options.map((o) => (
                      <div
                        key={o.id}
                        className="flex items-start gap-2.5 rounded-xl border border-border bg-raised px-3 py-2"
                      >
                        <span className="flex size-7 flex-none items-center justify-center rounded-lg border border-border bg-panel text-meta font-semibold">
                          {o.id}
                        </span>
                        <QuestionText
                          text={o.text}
                          className="min-w-0 flex-1 pt-0.5 text-ui"
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
          <p className="mt-2 text-meta text-ink-3">
            Answers stay hidden here — they print in the answer key at
            the end of the PDF.
          </p>
        </section>
      ) : null}

      <Citations item={item} />

      {printing ? (
        <StudioPrintView
          item={item}
          questions={questions ?? []}
          onDone={() => setPrinting(false)}
        />
      ) : null}
    </div>
  )
}
