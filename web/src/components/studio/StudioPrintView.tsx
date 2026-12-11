// web/src/components/studio/StudioPrintView.tsx
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

import { QuestionText } from '@/components/question/QuestionText'
import { pdfFileName } from '@/components/shell/chatPdf'
import { downloadElementAsPdf } from '@/lib/pdfDownload'
import { toast } from 'sonner'
import type { PyqDrillQuestion } from '@/lib/api'
import type { StudioArtefact } from '@/lib/studioStore'
import { Citations, DocBody, DocSections } from './shared'

/**
 * "Download PDF" for a Studio creation — the same branded sheet as
 * the chat export (ChatPrintView): the app's own components rendered
 * into the sheet root index.css lays out off-screen while
 * body.pdf-exporting is set, then lib/pdfDownload.ts saves a real
 * .pdf file in one tap — no print dialog. Questions come first, the
 * answer key with explanations at the end, so the sheet works as a
 * paper test.
 */

export function StudioPrintView({
  item,
  questions,
  onDone,
}: {
  item: StudioArtefact
  questions: PyqDrillQuestion[]
  onDone: () => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const finish = () => {
      if (!doneRef.current) {
        doneRef.current = true
        onDone()
      }
    }
    const run = async () => {
      try {
        if (rootRef.current) {
          await downloadElementAsPdf(rootRef.current, pdfFileName(item.title))
        }
        if (!cancelled) toast('PDF downloaded')
      } catch {
        if (!cancelled) {
          toast('The PDF could not be made. Please try again.')
        }
      } finally {
        if (!cancelled) finish()
      }
    }
    void run()
    return () => {
      cancelled = true
    }
    // One download per mount, like ChatPrintView.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return createPortal(
    <div ref={rootRef} className="chat-print-root" aria-hidden="true">
      <div className="w-full">
        <header className="chat-print-brand">
          <img src="/icons/icon.svg" alt="" className="chat-print-brand-mark" />
          <div className="chat-print-brand-copy">
            <p className="chat-print-wordmark">JEE Guru</p>
            <p className="chat-print-slogan">
              Study from the notes, with the evidence on every answer.
            </p>
          </div>
        </header>
        <h1 className="font-serif text-question font-semibold">{item.title}</h1>
        <p className="mt-1 text-meta text-ink-2">
          {questions.length > 0
            ? `${questions.length} ${questions.length === 1 ? 'question' : 'questions'} · `
            : ''}
          made {new Date(item.createdAt).toLocaleDateString('en-IN')} in Guru
          Studio
        </p>

        <div className="mt-6">
          <DocSections item={item} />
        </div>

        {questions.length > 0 ? (
          <>
            <h2 className="chat-print-heading mt-8 text-title font-semibold">
              Questions
            </h2>
            <ol className="mt-3 flex flex-col gap-4">
              {questions.map((q, i) => (
                <li key={q.qid} className="min-w-0">
                  <p className="text-meta text-ink-2">
                    Q{i + 1}
                    {[q.paperTitle, q.chapter].filter(Boolean).length > 0
                      ? ` · ${[q.paperTitle, q.chapter].filter(Boolean).join(' · ')}`
                      : ''}
                  </p>
                  <div className="mt-1.5 rounded-lg border border-border bg-raised p-3 font-serif text-body">
                    <QuestionText text={q.stemHtml || q.stemText} />
                  </div>
                  {q.options.length > 0 ? (
                    <div className="mt-2 space-y-1.5">
                      {q.options.map((o) => (
                        <div
                          key={o.id}
                          className="chat-print-keep flex gap-2 rounded-lg border border-border bg-raised px-3 py-2 text-ui"
                        >
                          <span className="font-medium text-ink-2">{o.id}.</span>
                          <QuestionText
                            text={o.text}
                            className="min-w-0 flex-1"
                          />
                        </div>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ol>

            <h2 className="chat-print-heading mt-10 text-title font-semibold">
              Answer key
            </h2>
            <ol className="mt-3 flex flex-col gap-3">
              {questions.map((q, i) => {
                const explanation =
                  item.explanations?.[q.qid] ?? q.solutionText ?? undefined
                const answer =
                  (q.correct ?? []).join(', ') || q.answer || 'See explanation'
                return (
                  <li key={q.qid} className="min-w-0">
                    <p className="text-ui">
                      <span className="font-semibold">Q{i + 1}.</span>{' '}
                      <span className="font-medium">{answer}</span>
                    </p>
                    {explanation ? (
                      <div className="mt-1">
                        <DocBody body={explanation} />
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </>
        ) : null}

        <div className="mt-8">
          <Citations item={item} />
        </div>
      </div>
    </div>,
    document.body,
  )
}
