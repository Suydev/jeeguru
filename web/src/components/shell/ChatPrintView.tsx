import { useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer } from '@/lib/answerPipeline'
import type { Passage, PyqPick } from '@/lib/api'
import type { ExchangeData } from '@/lib/exchange'
import { stripExtractionDebris } from '@/lib/sourceText'
import { QuestionText } from '@/components/question/QuestionText'
import { pdfFileName } from '@/components/shell/chatPdf'
import { cn } from '@/lib/utils'

/**
 * "Download as PDF" — the faithful export.
 *
 * The old export was a hand-rolled PDF writer (base-14 Helvetica, WinAnsi):
 * every maths symbol degraded to '?' and all LaTeX printed raw. KaTeX output
 * is HTML/CSS and the theme is CSS variables, so no client-side PDF writer
 * can reproduce the chat — the PDF is therefore printed from a re-render of
 * the chat itself, using the very components the app renders with
 * (QuestionText, AnswerBody + prepareAnswer, the same token classes), in a
 * print-only root that index.css reveals only while `body.chat-printing`
 * is set. The browser's Save as PDF writes the file; the document title is
 * set to pdfFileName()'s base first, so the suggested file name is the one
 * the old download used.
 */

export interface ChatPrintJob {
  title: string
  exchanges: ExchangeData[]
  savedAt: number
}

/* The grade badge labels, mirrored from Exchange.tsx (the chat's own words). */
const GRADE_BADGE: Record<string, { label: string; warn?: boolean }> = {
  STRONG: { label: 'Match: Strong' },
  PARTIAL: { label: 'Match: Partial', warn: true },
  WEAK: { label: 'Match: Weak', warn: true },
  AMBIGUOUS: { label: 'Match: Unclear', warn: true },
  IRRELEVANT: { label: 'No matches', warn: true },
  EMPTY: { label: 'No matches', warn: true },
}

/* Per-passage grade words, mirrored from SourcesPanel's grade dots. */
const PASSAGE_GRADE: Record<string, string> = {
  RELEVANT: 'Graded a strong match',
  AMBIGUOUS: 'Graded a partial match',
  IRRELEVANT: 'Graded a weak match',
  UNASSESSED: 'Not graded',
}

const NOOP = () => undefined

function PrintPyqCard({ q }: { q: PyqPick }) {
  const solution = useMemo(
    () => (q.solution_text ? prepareAnswer(q.solution_text, []) : null),
    [q.solution_text],
  )
  const correct = q.answer_text || (q.correct || []).join(', ')
  return (
    <div className="rounded-lg border border-border bg-panel p-3 text-ui">
      <p className="text-meta text-ink-2">
        {q.paper_title || q.exam || 'PYQ'}
        {q.year ? ` · ${q.year}` : ''}
        {q.chapter ? ` · ${q.chapter}` : ''}
      </p>
      <div className="mt-2 rounded-lg border border-border bg-raised p-3 font-serif text-body">
        <QuestionText text={q.stem_html || q.stem_text || ''} />
      </div>
      {(q.options || []).length > 0 && (
        <div className="mt-3 space-y-1.5">
          {(q.options || []).map((o) => (
            <div
              key={o.id}
              className="chat-print-keep flex gap-2 rounded-lg border border-border bg-raised px-3 py-2 text-ui"
            >
              <span className="font-medium text-ink-2">{o.id}.</span>
              <QuestionText
                text={o.html || o.text || ''}
                className="min-w-0 flex-1"
              />
            </div>
          ))}
        </div>
      )}
      {correct && (
        <p className="mt-3 text-ui">
          <span className="font-medium">Correct answer:</span> {correct}
        </p>
      )}
      {solution && (
        <div className="mt-3 border-t border-border pt-2">
          <p className="chat-print-heading text-ui font-medium text-citation">
            Worked solution
          </p>
          <div className="mt-2">
            <AnswerBody
              prepared={solution}
              passages={[]}
              openedKeys={new Set()}
              onOpenCitation={NOOP}
            />
          </div>
        </div>
      )}
    </div>
  )
}

function PrintSources({
  data,
  citedKeys,
}: {
  data: ExchangeData
  citedKeys: Set<string>
}) {
  const ctx = data.ctx
  const diagrams = useMemo(() => {
    const seen = new Set<string>()
    return (ctx?.diagrams ?? []).filter((d) => {
      const key = `${d.file}|${d.page}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [ctx?.diagrams])
  if (!ctx) return null
  const passages = ctx.passages ?? []
  if (passages.length === 0 && diagrams.length === 0) return null
  const gradeFor = (p: Passage) =>
    ctx.evidence?.grades?.find((g) => g.file === p.file && g.page === p.page)
      ?.label
  return (
    <div className="mt-6">
      <p className="chat-print-heading text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
        Sources
      </p>
      {passages.length > 0 && (
        <div className="mt-2 space-y-2">
          {passages.map((p) => (
            <div
              key={`${p.file}|${p.page}|${p.text.slice(0, 32)}`}
              className="chat-print-keep rounded-lg border border-border bg-panel p-3"
            >
              <p className="text-ui font-medium">
                {p.file} · p.{p.page}
                {citedKeys.has(`${p.file}|${p.page}`) ? (
                  <span className="text-ink-2"> · cited in the answer</span>
                ) : (
                  <span className="text-ink-2"> · also retrieved</span>
                )}
                {gradeFor(p) ? (
                  <span className="text-ink-2">
                    {' '}
                    · {PASSAGE_GRADE[gradeFor(p) ?? ''] ?? gradeFor(p)}
                  </span>
                ) : null}
              </p>
              <p className="mt-1 text-ui text-ink-2">
                {stripExtractionDebris(p.text)}
              </p>
            </div>
          ))}
        </div>
      )}
      {diagrams.length > 0 && (
        <div className="mt-4 space-y-3">
          {diagrams.map((d) => (
            <figure key={d.url} className="min-w-0">
              <div className="overflow-hidden rounded-lg border border-border bg-white p-1.5">
                <img
                  src={d.url}
                  alt={`Diagram from ${d.file}, page ${d.page}`}
                  className="w-full"
                />
              </div>
              <figcaption className="mt-1.5 text-meta text-ink-2">
                {d.file} · p.{d.page}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </div>
  )
}

function PrintExchange({ data }: { data: ExchangeData }) {
  const passages = data.ctx?.passages ?? []
  const answerText = data.variants[data.variantIdx] ?? ''
  const prepared = useMemo(
    () => prepareAnswer(answerText, passages),
    [answerText, passages],
  )
  const citedCount = prepared.citations.length
  const openedCount = prepared.citations.filter((c) =>
    data.openedKeys.includes(c.key),
  ).length
  const grade = data.ctx
    ? GRADE_BADGE[data.ctx.evidence?.label ?? '']
    : undefined
  const citedKeys = useMemo(
    () => new Set(prepared.citations.map((c) => c.key)),
    [prepared.citations],
  )

  return (
    <article className="mt-12 first:mt-8">
      <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
        You asked · {data.modeLabel} · {data.scopeLabel}
      </p>
      <h2 className="mt-2 text-question font-semibold">
        <QuestionText
          text={data.question}
          className="text-question font-semibold [&_p]:text-question [&_p]:font-semibold"
        />
      </h2>
      <div className="mt-4 border-b border-border" />

      {data.ctx && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-2">
          <span>
            {citedCount} passages cited
            {data.pyqChoice.length > 0 &&
              ` · ${data.pyqChoice.length} PYQ chosen`}
          </span>
          {grade && (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium',
                grade.warn
                  ? 'border-highlight/50 text-highlight'
                  : 'border-[color:var(--success-solid)] text-[color:var(--success-text)]',
              )}
            >
              {grade.label}
            </span>
          )}
          {citedCount > 0 && (
            <span
              className={
                openedCount === citedCount
                  ? 'text-[color:var(--success-text)]'
                  : undefined
              }
            >
              ✓ {openedCount} of {citedCount} checked
            </span>
          )}
        </p>
      )}

      {data.phase === 'failed' ? (
        <div className="mt-4">
          <p className="font-serif text-body">
            {data.errorMessage ??
              "I couldn't write the answer this time. Please try again."}
          </p>
          {passages.length > 0 && (
            <p className="mt-1 text-ui text-ink-2">
              The source passages are still available below.
            </p>
          )}
        </div>
      ) : answerText.trim() ? (
        <div className="mt-4">
          <AnswerBody
            prepared={prepared}
            passages={passages}
            openedKeys={new Set(data.openedKeys)}
            onOpenCitation={NOOP}
          />
          {data.phase === 'stopped' && (
            <p className="mt-3 text-meta text-ink-2">
              Stopped — partial answer kept.
            </p>
          )}
        </div>
      ) : passages.length > 0 ? (
        <p className="mt-4 text-ui text-ink-2">
          No generated answer — the retrieved passages are listed under
          Sources below.
        </p>
      ) : (
        <p className="mt-4 font-serif text-body">
          {data.phase === 'stopped'
            ? '(Answer was stopped before any text arrived.)'
            : data.errorMessage
              ? `(No answer: ${data.errorMessage})`
              : '(No answer saved.)'}
        </p>
      )}

      {data.phase === 'done' && data.pyqChoice.length > 0 && (
        <div className="mt-6 rounded-xl border border-border bg-panel px-4 pt-3 pb-4">
          <p className="text-meta font-medium tracking-[0.08em] text-highlight uppercase">
            Related PYQs · {data.pyqChoice.length}
          </p>
          <p className="mt-2 text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
            Practice from your papers
          </p>
          <div className="mt-2 space-y-2">
            {data.pyqChoice.map((p) => (
              <PrintPyqCard key={p.qid} q={p} />
            ))}
          </div>
        </div>
      )}

      <PrintSources data={data} citedKeys={citedKeys} />
    </article>
  )
}

export function ChatPrintView({
  job,
  onDone,
}: {
  job: ChatPrintJob
  onDone: () => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const prevTitle = document.title
    const finish = () => {
      document.body.classList.remove('chat-printing')
      document.title = prevTitle
      if (!doneRef.current) {
        doneRef.current = true
        onDone()
      }
    }
    const onAfterPrint = () => finish()
    window.addEventListener('afterprint', onAfterPrint)
    // Safety net: if afterprint never arrives (dialog dismissed by the
    // browser without firing it), unmount anyway — the root is display:none
    // on screen, so a lingering mount would only waste memory.
    const safety = window.setTimeout(finish, 120_000)

    const run = async () => {
      try {
        await document.fonts?.ready
        const imgs = Array.from(
          rootRef.current?.querySelectorAll('img') ?? [],
        )
        await Promise.race([
          Promise.all(
            imgs.map((img) =>
              img.complete
                ? Promise.resolve()
                : new Promise<void>((resolve) => {
                    img.addEventListener('load', () => resolve(), {
                      once: true,
                    })
                    img.addEventListener('error', () => resolve(), {
                      once: true,
                    })
                  }),
            ),
          ),
          new Promise((resolve) => setTimeout(resolve, 4000)),
        ])
      } catch {
        // Fonts/images are best-effort; print with what is ready.
      }
      if (cancelled) return
      document.title = pdfFileName(job.title).replace(/\.pdf$/, '')
      document.body.classList.add('chat-printing')
      window.print()
    }
    void run()

    return () => {
      cancelled = true
      window.clearTimeout(safety)
      window.removeEventListener('afterprint', onAfterPrint)
      document.body.classList.remove('chat-printing')
      document.title = prevTitle
    }
    // The job object is created once per export click; run once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return createPortal(
    <div ref={rootRef} className="chat-print-root" aria-hidden="true">
      <div className="w-full">
        <header className="chat-print-brand">
          <img
            src="/icons/icon.svg"
            alt=""
            className="chat-print-brand-mark"
          />
          <div className="chat-print-brand-copy">
            <p className="chat-print-wordmark">JEE Guru</p>
            <p className="chat-print-slogan">
              Study from the notes, with the evidence on every answer.
            </p>
          </div>
        </header>
        <h1 className="font-serif text-question font-semibold">{job.title}</h1>
        <p className="mt-1 text-meta text-ink-2">
          {job.exchanges.length}{' '}
          {job.exchanges.length === 1 ? 'question' : 'questions'} · saved{' '}
          {new Date(job.savedAt).toLocaleString('en-IN')}
        </p>
        {job.exchanges.map((ex) => (
          <PrintExchange key={ex.id} data={ex} />
        ))}
      </div>
    </div>,
    document.body,
  )
}
