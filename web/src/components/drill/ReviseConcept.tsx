import { useEffect, useState } from 'react'
import { BookMarked, BookOpenCheck, Check, Loader2, Sparkles, X } from 'lucide-react'
import { toast } from '@/components/ui/sonner'

import { NotebookBookmarkButton } from '@/components/notebook/NotebookBookmarkButton'
import { QuestionText } from '@/components/question/QuestionText'
import { ListenButton } from '@/components/voice/ListenButton'
import { Button } from '@/components/ui/button'
import {
  ConceptCardFailedError,
  ConceptCardUnsupportedError,
  conceptCardPlainText,
  fetchConceptCard,
  promoteConceptCard,
  type ConceptCard,
} from '@/lib/conceptCardApi'
import { TEACHER_UNAVAILABLE } from '@/lib/api'
import { plainExcerpt } from '@/lib/bankTextNormalise'
import {
  cardGenerationInterrupted,
  clearCardGenerationPending,
  markCardGenerationPending,
  saveGeneratedCard,
  setConceptCardState,
  useStoredCard,
  type StoredConceptCard,
} from '@/lib/conceptCardStore'
import { gradeCard, saveCard } from '@/lib/deckStore'
import { cn } from '@/lib/utils'

interface BlockProps {
  qid: string
  stem: string
  topic?: string | null
  chapter?: string | null
  subject?: string | null
  outcome: 'wrong' | 'skipped'
  /** Open the concept-sheet library at this question's bank chapter. */
  onOpenChapterNote?: (bankChapter: string, bankSubject: string, topicHint?: string | null) => void
}

/**
 * The Missed Concept block (Quizrr's solutions-page block, jeeguru's build):
 * after a wrong or skipped attempt, offer the AI Revise Concept card for
 * this question. A stored card opens instantly; otherwise the first tap
 * generates it — and a failed generation says so, never fakes a card.
 */
// Cards generated before the shared store existed live only in this
// browser; offer each one to the shared store once per page session so
// other students get it instantly too (the server keeps the first good
// card per question and re-validates it against the question record).
const promotedThisSession = new Set<string>()

export function MissedConceptBlock({ qid, stem, topic, chapter, subject, outcome, onOpenChapterNote }: BlockProps) {
  const stored = useStoredCard(qid)
  useEffect(() => {
    if (stored && !promotedThisSession.has(stored.card.qid)) {
      promotedThisSession.add(stored.card.qid)
      void promoteConceptCard(stored.card)
    }
  }, [stored])
  const [generating, setGenerating] = useState(false)
  // A generation that never settled (the page reloaded mid-build — the
  // PWA auto-updates into new deployments — or the tab died) leaves a
  // pending marker behind; finding one on mount means the last attempt
  // vanished, so say so instead of showing the pristine button again.
  const [error, setError] = useState<{ message: string; unsupported: boolean } | null>(() =>
    !stored && cardGenerationInterrupted(qid)
      ? { message: `The card didn't finish building. ${TEACHER_UNAVAILABLE}`, unsupported: false }
      : null,
  )
  const [open, setOpen] = useState(false)
  // A card arriving (the interrupted generation actually completed, or
  // the shared store delivered one) supersedes the interruption notice.
  useEffect(() => {
    if (stored) setError(null)
  }, [stored])

  const generate = async () => {
    setGenerating(true)
    setError(null)
    markCardGenerationPending(qid)
    try {
      const card = await fetchConceptCard(qid)
      saveGeneratedCard(card)
      setOpen(true)
    } catch (e) {
      if (e instanceof ConceptCardUnsupportedError) {
        setError({ message: 'Concept cards are not available on this server yet.', unsupported: true })
      } else {
        setError({
          message: e instanceof ConceptCardFailedError
            ? e.message
            : 'The card could not be generated right now. Please try again in a moment.',
          unsupported: false,
        })
      }
    } finally {
      // Settled either way: the in-page result (card or error) is the
      // state now, so the interruption marker must not fire later.
      clearCardGenerationPending(qid)
      setGenerating(false)
    }
  }

  return (
    <section
      className="mt-6 rounded-xl border border-border bg-panel p-4 sm:p-6"
      aria-label="Missed concept"
      data-missed-concept-block
      data-outcome={outcome}
    >
      <p className="text-meta font-semibold tracking-wide text-ink-3 uppercase">Missed concept card</p>
      <p className="mt-1 text-ui font-semibold">
        {stored ? stored.card.title : outcome === 'skipped'
          ? 'You skipped this one'
          : 'This one slipped on a concept'}
      </p>
      <p className="mt-1 text-ui text-ink-2">
        Revise the concept so you don&apos;t miss such questions.
      </p>
      {error && (
        <p role="alert" className="mt-3 rounded-lg border border-error/30 bg-error/8 p-3 text-ui text-error">
          {error.message}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {stored ? (
          <Button size="lg" className="min-h-11" onClick={() => setOpen(true)} data-open-concept-card>
            <Sparkles />Revise missed concept
          </Button>
        ) : (
          <Button
            size="lg"
            className="min-h-11"
            disabled={generating}
            onClick={() => void generate()}
            data-generate-concept-card
          >
            {generating ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {generating ? 'Building your card…' : error && !error.unsupported ? 'Try again' : 'Revise missed concept'}
          </Button>
        )}
        {stored?.state === 'need-revision' && (
          <span className="inline-flex min-h-11 items-center gap-1.5 text-ui text-ink-2">
            <BookOpenCheck className="size-4" />In your Doubt Deck for revision
          </span>
        )}
        {stored?.state === 'memorized' && (
          <span className="inline-flex min-h-11 items-center gap-1.5 text-ui text-success">
            <Check className="size-4" />Filed as memorised
          </span>
        )}
        <NotebookBookmarkButton
          label="Notebook"
          className="min-h-11 border border-border px-3"
          item={{
            kind: 'concept',
            sourceKey: `concept:${qid}`,
            subject: stored?.card.subject || subject || 'PYQ',
            chapter: stored?.card.chapter || chapter || topic || 'Missed concepts',
            title: stored
              ? `Missed concept: ${stored.card.title}`
              : `Missed concept · ${topic || chapter || 'this question'}`,
            preview: plainExcerpt(stem, 280),
            qid,
          }}
        />
      </div>
      {open && stored && (
        <ConceptCardModal
          stored={stored}
          stem={stem}
          topic={topic}
          onClose={() => setOpen(false)}
          onOpenChapterNote={onOpenChapterNote}
        />
      )}
    </section>
  )
}

function ConceptCardModal({
  stored,
  stem,
  topic,
  onClose,
  onOpenChapterNote,
}: {
  stored: StoredConceptCard
  stem: string
  topic?: string | null
  onClose: () => void
  onOpenChapterNote?: (bankChapter: string, bankSubject: string, topicHint?: string | null) => void
}) {
  const card: ConceptCard = stored.card
  const [busy, setBusy] = useState<'revision' | 'memorize' | null>(null)
  const breadcrumb = [card.subject, card.chapter, card.topic].filter(Boolean).join(' · ')

  // "Need revision" files the card into the Doubt Deck (due today, so it
  // resurfaces in revision); the deck id is kept on the stored card.
  const needRevision = async () => {
    setBusy('revision')
    try {
      // The state moves only once the card is actually filed: setting
      // it first left a failed save stuck as "In revision" — button
      // disabled, badge claiming the card was in the Doubt Deck —
      // with nothing filed and no way to retry.
      const result = await saveCard({
        question: `Revise concept: ${card.title} — ${stem}`,
        answer: conceptCardPlainText(card),
        topic: topic ?? card.topic ?? card.chapter ?? null,
      })
      if (result.status === 'error') {
        toast.error('Could not add this card to your Doubt Deck')
      } else {
        setConceptCardState(card.qid, 'need-revision', result.id)
        toast.success('Added to your Doubt Deck — it will resurface for revision')
      }
    } finally {
      setBusy(null)
    }
  }
  // "Memorize" files the concept as known; a deck card filed earlier is
  // graded Easy so the revision flow stops resurfacing it soon.
  const memorize = async () => {
    setBusy('memorize')
    try {
      setConceptCardState(card.qid, 'memorized')
      if (stored.deckCardId !== null) {
        try {
          await gradeCard(stored.deckCardId, 5)
        } catch {
          // The concept state is saved; the deck grade is best-effort.
        }
      }
      toast.success('Filed as memorised')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Revise concept: ${card.title}`}
      data-concept-card-modal
    >
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-border bg-panel sm:rounded-2xl">
        <div className="flex items-center gap-2 border-b border-border bg-raised px-4 py-3">
          <span className="rounded-full border border-border bg-panel px-2.5 py-1 text-meta font-semibold text-ink-2">
            ◎ Question
          </span>
          {breadcrumb && <span className="min-w-0 flex-1 truncate text-meta text-ink-3">{breadcrumb}</span>}
          <ListenButton text={() => conceptCardPlainText(card)} />
          <Button variant="ghost" size="icon-lg" className="min-h-11 min-w-11" onClick={onClose} aria-label="Close concept card">
            <X />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <h2 className="text-title font-bold">{card.title}</h2>

          <h3 className="mt-6 text-ui font-semibold">
            <span className="text-highlight">1.</span> The Concept
          </h3>
          <div className="mt-2 grid gap-3 sm:grid-cols-[1fr_220px]">
            <QuestionText text={card.concept} className="text-ui" />
            {card.callout && (
              <aside className="h-fit rounded-xl border border-border bg-raised p-3" data-card-callout>
                <p className="text-ui font-semibold">{card.callout.title}</p>
                <div className="mt-2 grid gap-1.5">
                  {card.callout.lines.map((line, i) => (
                    <QuestionText key={i} text={line} className="text-ui" />
                  ))}
                </div>
              </aside>
            )}
          </div>

          <h3 className="mt-6 text-ui font-semibold">
            <span className="text-highlight">2.</span> How JEE Asks It
          </h3>
          <div className="mt-2 overflow-hidden rounded-xl border border-border" data-card-asks>
            <div className="text-ui">
              {card.asks.map((row, i) => (
                <div key={i} className={cn('grid p-3', i % 2 === 0 ? 'bg-raised' : 'bg-panel')} style={{ gridTemplateColumns: '2fr 3fr' }}>
                  <div className="min-w-0 pr-3 font-medium">
                    <QuestionText text={row.pattern} className="text-ui" />
                  </div>
                  <div className="min-w-0 text-ink-2">
                    <QuestionText text={row.move} className="text-ui" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <h3 className="mt-6 text-ui font-semibold">
            <span className="text-highlight">3.</span> Remember!
          </h3>
          <ul className="mt-2 grid gap-2 rounded-xl border border-border bg-raised p-3" data-card-remember>
            {card.remember.map((item, i) => (
              <li key={i} className="flex gap-2 text-ui">
                <Check className="mt-0.5 size-4 shrink-0 text-success" />
                <QuestionText text={item} className="min-w-0 flex-1 text-ui" />
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-none gap-2 border-t border-border bg-raised p-3">
          <Button
            size="lg"
            className="min-h-11 flex-1"
            disabled={busy !== null || stored.state === 'need-revision'}
            onClick={() => void needRevision()}
            data-need-revision
          >
            <BookOpenCheck />
            {stored.state === 'need-revision' ? 'In revision' : 'Need revision'}
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="min-h-11 flex-1"
            disabled={busy !== null || stored.state === 'memorized'}
            onClick={() => void memorize()}
            data-memorize
          >
            <Check />
            {stored.state === 'memorized' ? 'Memorised' : 'Memorize'}
          </Button>
          {onOpenChapterNote && card.chapter && (
            <Button
              size="lg"
              variant="ghost"
              className="min-h-11 flex-1"
              onClick={() => {
                onClose()
                onOpenChapterNote(card.chapter!, card.subject ?? '', card.topic ?? topic ?? null)
              }}
              data-chapter-note
            >
              <BookMarked />
              Chapter note
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
