import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Copy,
  RotateCcw,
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
        From your notes — retrieved passages, not a generated answer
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
}: ExchangeViewProps) {
  const headerRef = useRef<HTMLDivElement>(null)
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
  const canWalk =
    data.phase === 'done' && Boolean(data.interactiveWalk) && Boolean(onOpenWalk)

  return (
    <article className="mt-12" data-exchange={data.id}>
      <div ref={headerRef}>
        <QuestionHeader
          eyebrow={`You asked · ${data.modeLabel} · ${data.scopeLabel}`}
          question={data.question}
          onEdit={() => onEdit(data.question)}
        />
      </div>

      {miniEligible && headerGone && (
        <div className="fixed inset-x-0 top-[52px] z-30 border-b border-border bg-background">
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
              "The teacher can't be reached right now — please try again in a moment."}
          </p>
          <p className="mt-1 text-ui text-ink-2">
            Your notes were found — the passages below are real. The written
            answer couldn't be generated this time.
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
              'No teacher is configured — showing the passages from your notes instead.'}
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

      {data.phase === 'done' && data.pyqChoice.length > 0 && (
        <div className="mt-6">
          <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
            Practice from your papers
          </p>
          <div className="mt-2 space-y-2">
            {data.pyqChoice.map((p) => (
              <div
                key={`${p.file}|${p.page}`}
                className="rounded-lg border border-border bg-panel p-3 text-ui"
              >
                {p.file} · p.{p.page}
              </div>
            ))}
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
