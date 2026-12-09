import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpenCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Layers,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react'
import { toast } from 'sonner'
import { ThinkingOrb } from 'thinking-orbs'

import { Button } from '@/components/ui/button'
import { MoreLikeThisButton } from '@/components/shell/MoreLikeThisButton'
import { CitationCapsules } from '@/components/shell/CitationCapsules'
import { QuestionHeader } from '@/components/shell/QuestionHeader'
import { QuestionText } from '@/components/question/QuestionText'
import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import type { ExchangeData } from '@/lib/exchange'
import { statusBrief } from '@/lib/statusBrief'
import type { Passage, PyqPick } from '@/lib/api'
import { cn } from '@/lib/utils'
import { prefetchSpeech, speakText, voiceEnabled, VOICE_EVENT } from '@/lib/tts'
import {
  answerInputFromExchange,
  answerPayload,
  isSaved,
  pyqPayload,
  saveFromAnswer,
  saveFromPyq,
  useDeckSnapshot,
  type PyqSaveInput,
} from '@/lib/deckStore'
import type { SaveResult } from '@/lib/deckTypes'

function SaveToDeckButton({
  payload,
  onSave,
}: {
  payload: Parameters<typeof isSaved>[0]
  onSave: () => Promise<SaveResult>
}) {
  const [busy, setBusy] = useState(false)
  // Re-render when the deck snapshot changes so the saved state tracks
  // saves made from anywhere (this button, the deck itself).
  useDeckSnapshot()
  const saved = isSaved(payload)
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-ink-2"
      disabled={busy || saved}
      onClick={async () => {
        setBusy(true)
        try {
          const r = await onSave()
          if (r.status === 'error') toast(r.message)
          else if (r.status === 'saved') toast('Saved to Doubt Deck')
          else toast('Already in your Doubt Deck')
        } finally {
          setBusy(false)
        }
      }}
    >
      <Layers data-icon="inline-start" />{' '}
      {saved ? 'Saved to Doubt Deck' : 'Save to Doubt Deck'}
    </Button>
  )
}

const GRADE_BADGE: Record<string, { label: string; warn?: boolean }> = {
  STRONG: { label: 'Match: Strong' },
  PARTIAL: { label: 'Match: Partial', warn: true },
  WEAK: { label: 'Match: Weak', warn: true },
  AMBIGUOUS: { label: 'Match: Unclear', warn: true },
  IRRELEVANT: { label: 'No matches', warn: true },
  EMPTY: { label: 'No matches', warn: true },
}

function PassagesOnly({
  passages,
  onOpenSources,
  onOpenPassage,
}: {
  passages: Passage[]
  /** No key opens the sources panel; a `file|page` key focuses that passage. */
  onOpenSources: (focusKey?: string) => void
  /** When given, a card opens its scanned page directly in the page
   *  viewer and the sources-panel link goes away — one surface only. */
  onOpenPassage?: (p: Passage) => void
}) {
  if (!passages.length) return null

  return (
    <div className="mt-4">
      <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
        Retrieved passages, not a generated answer
      </p>
      <div className="mt-2 space-y-2">
        {passages.slice(0, 5).map((p) => (
          <button
            key={`${p.file}|${p.page}|${p.text.slice(0, 32)}`}
            type="button"
            onClick={() =>
              onOpenPassage
                ? onOpenPassage(p)
                : onOpenSources(`${p.file}|${p.page}`)
            }
            aria-label={
              onOpenPassage
                ? `Open ${p.file} page ${p.page}`
                : `Open ${p.file} page ${p.page} in sources`
            }
            className="block w-full rounded-lg border border-border bg-panel p-3 text-left transition-colors duration-state outline-none hover:border-border-strong hover:bg-raised focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <p className="text-ui font-medium">
              {p.file} · p.{p.page}
            </p>
            <p className="mt-1 line-clamp-3 text-ui text-ink-2">{p.text}</p>
          </button>
        ))}
      </div>
      {!onOpenPassage && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 -ml-2 text-citation"
          onClick={() => onOpenSources()}
        >
          See all passages in sources →
        </Button>
      )}
    </div>
  )
}

function PyqPracticeCard({
  q,
  onAskPyq,
  onAttempt,
}: {
  q: PyqPick
  onAskPyq?: (question: string, walkAfterAnswer: boolean) => void
  onAttempt?: () => void
}) {
  const solution = q.solution_text
    ? prepareAnswer(q.solution_text, [])
    : null
  const correct = q.answer_text || (q.correct || []).join(', ')
  const hasLint = (q.lint_flags || []).length > 0
  return (
    <div className="rounded-lg border border-border bg-panel p-3 text-ui">
      <p className="text-meta text-ink-2">
        {q.paper_title || q.exam || 'PYQ'}
        {q.year ? ` · ${q.year}` : ''}
        {q.chapter ? ` · ${q.chapter}` : ''}
      </p>
      {hasLint && (
        <p className="mt-2 rounded-md border border-highlight/40 bg-highlight/10 px-2 py-1 text-meta text-highlight">
          Formula lint flagged: {(q.lint_flags || []).join(', ')}. Displayed as bank text, not verified-clean.
        </p>
      )}
      <div data-question-stem className="mt-2 max-h-[40dvh] overflow-y-auto rounded-lg border border-border bg-raised p-3 font-serif text-body">
        <QuestionText text={q.stem_html || q.stem_text || ''} />
      </div>
      {(q.options || []).length > 0 && (
        <div className="mt-3 space-y-1.5">
          {(q.options || []).map((o) => (
            <div key={o.id} data-question-option className="flex gap-2 rounded-lg border border-border bg-raised px-3 py-2 text-ui">
              <span className="font-medium text-ink-2">{o.id}.</span>
              <QuestionText text={o.html || o.text || ''} className="min-w-0 flex-1" />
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
        <details className="mt-2">
          <summary className="cursor-pointer text-ui font-medium text-citation">
            Worked solution
          </summary>
          <div className="mt-2 border-t border-border pt-2">
            <AnswerBody
              prepared={solution}
              passages={[]}
              openedKeys={new Set()}
              onOpenCitation={() => undefined}
            />
          </div>
        </details>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onAttempt}
          disabled={!onAttempt}
          data-attempt-question
        >
          Attempt question
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => onAskPyq?.(q.stem_text || '', true)}
          disabled={!onAskPyq}
        >
          Walk me through it
        </Button>
        <SaveToDeckButton
          payload={pyqPayload({
            stem: q.stem_text || '',
            solution: q.solution_text ?? null,
            topic: [q.exam, q.year, q.chapter].filter(Boolean).join(' · ') || null,
          } satisfies PyqSaveInput)}
          onSave={() =>
            saveFromPyq({
              stem: q.stem_text || '',
              solution: q.solution_text ?? null,
              topic:
                [q.exam, q.year, q.chapter].filter(Boolean).join(' · ') || null,
            })
          }
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onAskPyq?.(q.stem_text || '', false)}
          disabled={!onAskPyq}
        >
          Ask for a solution
        </Button>
        <MoreLikeThisButton source={{
          qid: q.qid,
          chapter: q.chapter,
          topic: q.topic,
          difficulty: q.difficulty,
          subject: q.subject,
        }} />
      </div>
    </div>
  )
}

export interface ExchangeViewProps {
  data: ExchangeData
  miniEligible: boolean
  onOpenSources: (exchangeId: number, focusKey?: string) => void
  onOpenCitation: (exchangeId: number, c: Citation) => void
  onRegenerate: (exchangeId: number) => void
  onRetry: (exchangeId: number) => void
  /** #6 — the id lets the shell fork the thread at this exchange. */
  onEdit: (question: string, exchangeId: number) => void
  onVariantChange: (exchangeId: number, idx: number) => void
  onOpenWalk?: (exchangeId: number) => void
  onAskPyq?: (question: string, walkAfterAnswer: boolean) => void
  /** Open this answer's PYQ cards in the attempt window, starting at startIndex. */
  onAttemptPyq?: (qids: string[], startIndex: number) => void
  /** #33 — resume a stopped answer; absent when it cannot apply. */
  onContinue?: (exchangeId: number) => void
  /** Open a passage's scanned page directly in the page viewer. When
   *  given, passage cards land there instead of the sources panel. */
  onOpenPage?: (
    exchangeId: number,
    file: string,
    page: number,
    excerpt?: string,
  ) => void
  /** The newest exchange in the thread: its working status is carried by
   *  the floating status pill (shell), so its in-flow status row hides
   *  whenever the pill has a brief for the same real stage. */
  isLatest?: boolean
}

export function ExchangeView({
  data,
  miniEligible,
  onOpenSources,
  onOpenCitation,
  onRegenerate,
  onRetry,
  onEdit,
  onVariantChange,
  onOpenWalk,
  onAskPyq,
  onAttemptPyq,
  onContinue,
  onOpenPage,
  isLatest,
}: ExchangeViewProps) {
  const headerRef = useRef<HTMLDivElement>(null)
  const [relatedOpen, setRelatedOpen] = useState(false)
  const [listening, setListening] = useState(false)
  const listenCtrl = useRef<AbortController | null>(null)
  const answerRef = useRef<HTMLDivElement>(null)
  const [voiceOn, setVoiceOn] = useState(voiceEnabled)

  useEffect(() => {
    const sync = () => setVoiceOn(voiceEnabled())
    window.addEventListener(VOICE_EVENT, sync)
    return () => {
      window.removeEventListener(VOICE_EVENT, sync)
      listenCtrl.current?.abort()
    }
  }, [])

  const stopListening = () => {
    listenCtrl.current?.abort()
    listenCtrl.current = null
    setListening(false)
  }

  const listen = async () => {
    if (listening) {
      stopListening()
      return
    }
    const ctrl = new AbortController()
    listenCtrl.current = ctrl
    setListening(true)
    try {
      await speakText(data.variants[data.variantIdx] ?? '', ctrl.signal, {
        followAlong: answerRef.current,
      })
    } catch (err) {
      if (!ctrl.signal.aborted) {
        toast("Couldn't read this answer aloud", {
          description: err instanceof Error ? err.message : undefined,
        })
      }
    } finally {
      if (listenCtrl.current === ctrl) {
        listenCtrl.current = null
        setListening(false)
      }
    }
  }
  const [headerGone, setHeaderGone] = useState(false)

  useEffect(() => {
    const el = headerRef.current
    if (!el) return

    const io = new IntersectionObserver(
      ([entry]) =>
        setHeaderGone(
          !entry.isIntersecting && entry.boundingClientRect.top < 0,
        ),
      { threshold: 0 },
    )

    io.observe(el)
    return () => io.disconnect()
  }, [])

  const passages = data.ctx?.passages ?? []
  const currentText =
    data.phase === 'running' && !data.regenerating
      ? data.liveText
      : (data.variants[data.variantIdx] ?? data.liveText)

  const prepared = useMemo(
    () =>
      prepareAnswer(currentText, passages, {
        streaming: data.phase === 'running',
      }),
    [currentText, passages, data.phase],
  )

  // Voice prefetch (L5): the moment an answer finishes rendering, warm
  // its first spoken unit in the background — a Listen press that follows
  // starts from the device cache instead of the network.
  useEffect(() => {
    if (data.phase === 'done' && voiceOn) {
      const t = data.variants[data.variantIdx] ?? ''
      if (t.trim()) prefetchSpeech(t)
    }
  }, [data.phase, data.variantIdx, data.variants, voiceOn])

  const citedCount = prepared.citations.length
  const openedCount = prepared.citations.filter((c) =>
    data.openedKeys.includes(c.key),
  ).length
  const grade = data.ctx ? GRADE_BADGE[data.ctx.evidence?.label ?? ''] : undefined
  // The floating status pill (shell) carries this exchange's working
  // status while it is the newest and no answer text has streamed yet —
  // whenever the pill has a brief for the current real stage, the in-flow
  // orb row below hides so the student never sees the same status twice.
  const pillCarries =
    Boolean(isLatest) &&
    data.liveText.trim().length === 0 &&
    statusBrief(data.statusText, data.ctx?.passages.length ?? null) !== null
  const running = data.phase === 'running'
  const hasAnswer =
    data.variants.length > 0 || (running && data.liveText.trim().length > 0)
  const canWalk = data.phase === 'done' && Boolean(onOpenWalk)


  return (
    <article className="mt-12" data-exchange={data.id}>
      <div ref={headerRef}>
        <QuestionHeader
          eyebrow={`You asked · ${data.modeLabel} · ${data.scopeLabel}`}
          question={data.question}
          onEdit={() => onEdit(data.question, data.id)}
        />
      </div>

      {/* M1: the recap bar is sticky IN FLOW inside the scroll container, not
          a fixed overlay. It occupies its own 40px row, so the action row
          below it is pushed down and can never be clipped behind it. The row
          is reserved while the bar is eligible, so sticking does not shift
          the answer. */}
      {miniEligible && (
        <div
          aria-hidden={!headerGone}
          className={cn(
            'sticky top-0 z-30 -mx-4 h-10 border-b bg-background sm:-mx-6',
            headerGone
              ? 'border-border'
              : 'pointer-events-none border-transparent opacity-0',
          )}
        >
          <div className="mx-auto flex h-10 w-full max-w-[860px] items-center gap-3 px-4 sm:px-6">
            <p className="min-w-0 flex-1 truncate text-ui font-medium text-ink-2">
              {data.question}
            </p>
            <span className="flex-none text-meta text-ink-3">
              {data.modeLabel}
            </span>
          </div>
        </div>
      )}

      {running && !pillCarries ? (
        <div
          className="mt-3 flex h-8 items-center gap-2.5 text-meta text-ink-2"
          role="status"
        >
          <ThinkingOrb
            state={data.orbState}
            size={32}
            color="var(--highlight)"
            aria-label={data.statusText}
          />
          <span>{data.statusText}</span>
        </div>
      ) : data.ctx ? (
        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-2">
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
          </div>

          {/* The sources themselves: one capsule per cited page, diagram
              or web source — tapping opens it directly. This row is the
              whole list; there is no second sources surface. */}
          <CitationCapsules
            citations={prepared.citations}
            diagrams={data.ctx.diagrams}
            web={data.ctx.web}
            openedKeys={data.openedKeys}
            onOpenCitation={(c) => onOpenCitation(data.id, c)}
          />
        </div>
      ) : null}

      {data.webNote && (
        <p className="mt-1.5 text-meta text-ink-3">{data.webNote}</p>
      )}

      {/* While the answer is still being written, the passages retrieval
          already found are real reading material, delivered by the real
          `context` event — show them so the wait is spent reading the
          actual source, not watching the orb. Gone once text streams. */}
      {running && data.ctx && !hasAnswer && passages.length > 0 && (
        <PassagesOnly
          passages={passages}
          onOpenSources={(key) => onOpenSources(data.id, key)}
          onOpenPassage={
            onOpenPage ? (p) => onOpenPage(data.id, p.file, p.page) : undefined
          }
        />
      )}

      {data.phase === 'failed' && (
        <div className="mt-4" role="alert">
          <p className="font-serif text-body">
            {data.errorMessage ??
              "I couldn't write the answer this time. Please try again."}
          </p>
          {passages.length > 0 && (
            <p className="mt-1 text-ui text-ink-2">
              The source passages are still available below.
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => onRetry(data.id)}
          >
            <RotateCcw data-icon="inline-start" /> Retry
          </Button>
          <PassagesOnly
            passages={passages}
            onOpenSources={(key) => onOpenSources(data.id, key)}
            onOpenPassage={
              onOpenPage
                ? (p) => onOpenPage(data.id, p.file, p.page)
                : undefined
            }
          />
        </div>
      )}

      {data.phase === 'no-llm' && (
        <div className="mt-4" role="alert">
          <p className="font-serif text-body">
            {data.errorMessage ??
              'Answer generation is not configured. Here are the relevant source passages.'}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => onRetry(data.id)}
          >
            <RotateCcw data-icon="inline-start" /> Retry
          </Button>
          <PassagesOnly
            passages={passages}
            onOpenSources={(key) => onOpenSources(data.id, key)}
            onOpenPassage={
              onOpenPage
                ? (p) => onOpenPage(data.id, p.file, p.page)
                : undefined
            }
          />
        </div>
      )}

      {data.phase === 'stopped' && !hasAnswer && (
        <div className="mt-4" role="alert">
          <p className="font-serif text-body">
            The answer stopped before any text arrived. Try once more.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => onRetry(data.id)}
          >
            <RotateCcw data-icon="inline-start" /> Retry
          </Button>
        </div>
      )}

      {hasAnswer && data.phase !== 'failed' && data.phase !== 'no-llm' && (
        <div className="mt-4" ref={answerRef}>
          <AnswerBody
            prepared={prepared}
            passages={passages}
            openedKeys={new Set(data.openedKeys)}
            onOpenCitation={(c) => onOpenCitation(data.id, c)}
          />
          {running && (
            <span
              aria-hidden
              className="mt-1 inline-block h-[1.05em] w-[0.55em] animate-pulse bg-highlight align-text-bottom"
            />
          )}
          {data.phase === 'stopped' && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <p className="text-meta text-ink-2">
                Stopped — partial answer kept.
              </p>
              {onContinue && (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="continue-answer"
                  onClick={() => onContinue(data.id)}
                >
                  <ChevronRight data-icon="inline-start" /> Continue
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {data.phase === 'done' && data.pyqChoice.length > 0 && (
        <div className="mt-6 rounded-xl border border-border bg-panel">
          <button
            type="button"
            aria-expanded={relatedOpen}
            aria-controls={`related-pyqs-${data.id}`}
            onClick={() => setRelatedOpen((o) => !o)}
            className="flex min-h-11 w-full items-center gap-3 rounded-xl px-4 py-2 text-left outline-none transition-colors duration-state hover:bg-raised focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span className="flex-1 text-meta font-medium tracking-[0.08em] text-highlight uppercase">
              Related PYQs · {data.pyqChoice.length}
            </span>
            <ChevronDown
              aria-hidden
              className={cn(
                'size-4 flex-none text-ink-3 transition-transform duration-state ease-out motion-reduce:transition-none',
                relatedOpen && 'rotate-180',
              )}
            />
          </button>

          {relatedOpen && (
            <div id={`related-pyqs-${data.id}`} className="px-4 pb-4">
              <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
                Practice from your papers
              </p>
              <div className="mt-2 space-y-2">
                {data.pyqChoice.map((p, idx) => (
                  <PyqPracticeCard
                    key={p.qid}
                    q={p}
                    onAskPyq={onAskPyq}
                    onAttempt={
                      onAttemptPyq
                        ? () => onAttemptPyq(data.pyqChoice.map((pick) => pick.qid), idx)
                        : undefined
                    }
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {data.phase !== 'running' && data.variants.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center gap-1 border-t border-border pt-2">
          {canWalk && (
            <Button
              variant="ghost"
              size="sm"
              className="text-highlight"
              onClick={() => onOpenWalk?.(data.id)}
            >
              <BookOpenCheck data-icon="inline-start" /> Walk me through it
            </Button>
          )}

          <Button
            variant="ghost"
            size="sm"
            className="text-ink-2"
            onClick={() => {
              void navigator.clipboard?.writeText(
                data.variants[data.variantIdx] ?? '',
              )
              toast('Answer copied')
            }}
          >
            <Copy data-icon="inline-start" /> Copy
          </Button>

          <SaveToDeckButton
            payload={answerPayload(answerInputFromExchange(data))}
            onSave={() => saveFromAnswer(answerInputFromExchange(data))}
          />

          {voiceOn && (
            <Button
              variant="ghost"
              size="sm"
              className={listening ? 'text-highlight' : 'text-ink-2'}
              aria-pressed={listening}
              onClick={() => void listen()}
            >
              {listening ? (
                <>
                  <Square data-icon="inline-start" /> Stop
                </>
              ) : (
                <>
                  <Volume2 data-icon="inline-start" /> Listen
                </>
              )}
            </Button>
          )}

          <Button
            variant="ghost"
            size="sm"
            className="text-ink-2"
            disabled={data.regenerating}
            onClick={() => onRegenerate(data.id)}
          >
            <RotateCcw data-icon="inline-start" /> Regenerate
          </Button>

          {data.variants.length > 1 && (
            <span className="ml-1 inline-flex items-center gap-0.5 text-meta text-ink-2">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Previous version"
                disabled={data.variantIdx === 0}
                onClick={() => onVariantChange(data.id, data.variantIdx - 1)}
              >
                <ChevronLeft />
              </Button>
              {data.variantIdx + 1} / {data.variants.length}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Next version"
                disabled={data.variantIdx === data.variants.length - 1}
                onClick={() => onVariantChange(data.id, data.variantIdx + 1)}
              >
                <ChevronRight />
              </Button>
            </span>
          )}

          {data.regenerating && (
            <span className="ml-2 text-meta text-ink-2">
              Writing another version…
            </span>
          )}
        </div>
      )}
    </article>
  )
}
