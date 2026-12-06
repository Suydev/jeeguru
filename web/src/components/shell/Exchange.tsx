import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Copy,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react'
import { toast } from 'sonner'
import { ThinkingOrb } from 'thinking-orbs'

import { Button } from '@/components/ui/button'
import { QuestionHeader } from '@/components/shell/QuestionHeader'
import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import type { ExchangeData } from '@/lib/exchange'
import type { Passage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { readableSource } from '@/lib/sourceText'
import { speakText, voiceEnabled, VOICE_EVENT } from '@/lib/tts'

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
}: {
  passages: Passage[]
  onOpenSources: () => void
}) {
  if (!passages.length) return null

  return (
    <div className="mt-4">
      <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
        Retrieved passages, not a generated answer
      </p>
      <div className="mt-2 space-y-2">
        {passages.slice(0, 5).map((p) => (
          <div
            key={`${p.file}|${p.page}|${p.text.slice(0, 32)}`}
            className="rounded-lg border border-border bg-panel p-3"
          >
            <p className="text-ui font-medium">
              {p.file} · p.{p.page}
            </p>
            <p className="mt-1 line-clamp-3 text-ui text-ink-2">{p.text}</p>
          </div>
        ))}
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="mt-2 -ml-2 text-citation"
        onClick={onOpenSources}
      >
        See all passages in sources →
      </Button>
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
  onEdit: (question: string) => void
  onVariantChange: (exchangeId: number, idx: number) => void
  onOpenWalk?: (exchangeId: number) => void
  onAskPyq?: (question: string, walkAfterAnswer: boolean) => void
}

const pyqReadableState = readableSource

function pyqQuestionTitle(p: Passage, index: number): string {
  const raw = pyqReadableState(p.text).text
  const match = raw.match(/(?:^|\s)(?:Q\.?\s*)?(\d{1,2})[.)]\s+/)
  return match ? `Question ${match[1]}` : `PYQ ${index + 1}`
}

function pyqExcerpt(text: string): string {
  const { text: clean } = pyqReadableState(text)
  if (!clean) return 'Could not be read cleanly from the source page.'
  const start = clean.search(/(?:^|\s)(?:Q\.?\s*)?\d{1,2}[.)]\s+/)
  const excerpt = (start >= 0 ? clean.slice(start) : clean).trim()
  return excerpt.length > 520 ? `${excerpt.slice(0, 520).trim()}…` : excerpt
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
}: ExchangeViewProps) {
  const headerRef = useRef<HTMLDivElement>(null)
  const [listening, setListening] = useState(false)
  const listenCtrl = useRef<AbortController | null>(null)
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
      await speakText(data.variants[data.variantIdx] ?? '', ctrl.signal)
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

  const citedCount = prepared.citations.length
  const openedCount = prepared.citations.filter((c) =>
    data.openedKeys.includes(c.key),
  ).length
  const grade = data.ctx ? GRADE_BADGE[data.ctx.evidence?.label ?? ''] : undefined
  const running = data.phase === 'running'
  const hasAnswer =
    data.variants.length > 0 || (running && data.liveText.trim().length > 0)
  const canWalk = data.phase === 'done' && Boolean(onOpenWalk)
  const pickedKeys = new Set(data.pyqChoice.map((p) => `${p.file}|${p.page}`))
  const pyqPassages = data.ctx?.pyq?.length
    ? data.ctx.pyq
    : (data.ctx?.passages ?? []).filter((p) => pickedKeys.has(`${p.file}|${p.page}`))


  return (
    <article className="mt-12" data-exchange={data.id}>
      <div ref={headerRef}>
        <QuestionHeader
          eyebrow={`You asked · ${data.modeLabel} · ${data.scopeLabel}`}
          question={data.question}
          onEdit={() => onEdit(data.question)}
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
          <div className="mx-auto flex h-10 w-full max-w-[800px] items-center gap-3 px-4 sm:px-6">
            <p className="min-w-0 flex-1 truncate text-ui font-medium text-ink-2">
              {data.question}
            </p>
            <span className="flex-none text-meta text-ink-3">
              {data.modeLabel}
            </span>
          </div>
        </div>
      )}

      {running ? (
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
        <button
          type="button"
          onClick={() => onOpenSources(data.id)}
          className="mt-3 flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left text-meta text-ink-2 transition-colors duration-state hover:text-foreground"
        >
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

          <span className="text-citation">Sources →</span>
        </button>
      ) : null}

      {data.phase === 'failed' && (
        <div className="mt-4" role="alert">
          <p className="font-serif text-body">
            {data.errorMessage ??
              "I couldn't write the answer this time. Please try again."}
          </p>
          <p className="mt-1 text-ui text-ink-2">
            The source passages are still available below.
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
            onOpenSources={() => onOpenSources(data.id)}
          />
        </div>
      )}

      {data.phase === 'no-llm' && (
        <div className="mt-4">
          <p className="font-serif text-body">
            {data.errorMessage ??
              'Answer generation is not configured. Here are the relevant source passages.'}
          </p>
          <PassagesOnly
            passages={passages}
            onOpenSources={() => onOpenSources(data.id)}
          />
        </div>
      )}

      {hasAnswer && data.phase !== 'failed' && data.phase !== 'no-llm' && (
        <div className="mt-4">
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
            <p className="mt-3 text-meta text-ink-2">
              Stopped — partial answer kept.
            </p>
          )}
        </div>
      )}

      {data.phase === 'done' && pyqPassages.length > 0 && (
        <div className="mt-6 rounded-xl border border-border bg-panel p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-meta font-medium tracking-[0.08em] text-highlight uppercase">
                Related PYQs
              </p>
              <h3 className="mt-1 font-serif text-body font-semibold">
                Practise from past papers
              </h3>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenSources(data.id)}
            >
              Sources
            </Button>
          </div>

          <div className="mt-4 grid gap-3">
            {pyqPassages.map((p, i) => {
              const state = pyqReadableState(p.text)
              const question = pyqExcerpt(p.text)
              return (
                <div
                  key={`${p.file}|${p.page}|${i}`}
                  className="rounded-lg border border-border bg-card p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
                        {p.file} · p.{p.page}
                      </p>
                      <h4 className="mt-1 text-ui font-medium">
                        {pyqQuestionTitle(p, i)}
                      </h4>
                    </div>
                    {state.unclear && (
                      <span className="shrink-0 rounded-sm border border-border-strong bg-raised px-2 py-1 text-meta text-ink-2">
                        Could not be read cleanly
                      </span>
                    )}
                  </div>
                  <p className="mt-2 whitespace-pre-line text-ui text-ink-2">
                    {question}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => onAskPyq?.(question, true)}
                      disabled={!onAskPyq || state.unclear}
                    >
                      Walk me through it
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onAskPyq?.(question, false)}
                      disabled={!onAskPyq || state.unclear}
                    >
                      Ask for a solution
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-citation"
                      onClick={() => onOpenSources(data.id, `${p.file}|${p.page}`)}
                    >
                      Open source page
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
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
