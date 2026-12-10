// web/src/components/studio/Round4Views.tsx
// Round 4 kinds: Constitution + Argument (Fable), Memory Pruner +
// Overnight + Page Board + Detour Reel (Opus). Max-effort build.
import {
  Archive, BookOpenCheck, Check, CheckCircle2, ChevronRight,
  FileText, Gavel, Layers, Moon, PenLine, PencilLine, Play, Plus,
  Eraser, Scale, ShieldCheck, Trash2, X, XCircle,
} from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import type {
  ArgumentClaim,
  ConstitutionArticle,
  ConstitutionDiffItem,
  MemoryDiffProposal,
  StudioArtefact,
  StudioQidEvidence,
  StudioQueueItem,
} from '@/lib/studioStore'
import { cn } from '@/lib/utils'
import type { StudioDetailContext } from './kinds'
import { SeriesView } from './SeriesView'
import { DocBody } from './shared'

export interface Round4DetailContext {
  startQids?: (qids: string[], title: string) => void
  updateItem?: (item: StudioArtefact) => void
}

export function ConstitutionView({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: Round4DetailContext
}) {
  const articles = item.constitutionArticles ?? []
  const diff = item.constitutionDiff ?? []
  const stats = item.constitutionStats ?? {}
  const allQids = unique(
    articles.flatMap((article) => article.qids ?? []).concat(item.qids ?? []),
  )

  const start = (qids: string[], title?: string) => {
    if (!qids.length) return
    if (ctx.startQids) ctx.startQids(qids, title ?? item.title)
  }

  return (
    <div className="space-y-4 text-ui">
      <HeroCard
        icon={<ShieldCheck className="size-5" aria-hidden="true" />}
        title={item.title || 'Study Constitution'}
        note={
          item.honestNote ||
          'Your editable study rules, built from memory and real qid evidence.'
        }
      >
        <div className="grid grid-cols-4 gap-2">
          <MiniStat label="Files" value={stats.memoryFiles} />
          <MiniStat label="Lines" value={stats.memoryLines} />
          <MiniStat label="Attempts" value={stats.attempts} />
          <MiniStat label="Qids" value={stats.pointerQids} />
        </div>
        {allQids.length ? (
          <Button
            type="button"
            className="mt-4 min-h-11 w-full rounded-xl"
            onClick={() => start(allQids, 'Constitution evidence')}
          >
            <Play className="mr-2 size-4" aria-hidden="true" />
            Practise the evidence questions
          </Button>
        ) : null}
      </HeroCard>

      {articles.length ? (
        <div className="space-y-3">
          {articles.map((article) => (
            <ConstitutionArticleCard
              key={article.id}
              article={article}
              onStart={(qids) => start(qids, article.title)}
            />
          ))}
        </div>
      ) : (
        <EmptyCard
          title="Starter constitution only"
          body={
            item.honestNote ||
            'I need memory lines or attempt evidence to draft personal clauses.'
          }
          action={item.starterAction}
        />
      )}

      {diff.length ? (
        <section className="rounded-2xl border border-border bg-raised/80 p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-ui">
            <PencilLine className="size-4" aria-hidden="true" />
            Refresh proposal
          </div>
          <div className="space-y-2">
            {diff.map((change, index) => (
              <DiffRow key={`${change.op}-${index}`} change={change} />
            ))}
          </div>
        </section>
      ) : null}

      <MemoryNote note={typeof item.memoryNote === 'string' ? item.memoryNote : undefined} />
    </div>
  )
}

export function ArgumentView({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: Round4DetailContext
}) {
  const claim = item.argumentClaim ?? null
  const forEvidence = item.forEvidence ?? []
  const againstEvidence = item.againstEvidence ?? []
  const decidingQids = item.decidingQids ?? []
  const memoryDiff = item.memoryDiff ?? null

  const start = (qids: string[], title?: string) => {
    if (!qids.length) return
    if (ctx.startQids) ctx.startQids(qids, title ?? item.title)
  }

  return (
    <div className="space-y-4 text-ui">
      <HeroCard
        icon={<Gavel className="size-5" aria-hidden="true" />}
        title={item.title || 'The Argument'}
        note={
          item.honestNote ||
          'A memory claim tested against real for/against evidence.'
        }
      >
        {item.verdict ? (
          <div className="mt-3 rounded-xl border border-border bg-background/60 p-3 text-sm leading-6 text-ui">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-2">
              Verdict
            </div>
            {item.verdict}
          </div>
        ) : null}
      </HeroCard>

      {claim ? <ClaimCard claim={claim} /> : null}

      <EvidencePanel
        title="Evidence FOR the claim"
        tone="for"
        evidence={forEvidence}
        empty="No attempted question currently supports keeping this claim."
      />

      <EvidencePanel
        title="Evidence AGAINST the claim"
        tone="against"
        evidence={againstEvidence}
        empty="No attempted question currently argues against this claim."
      />

      <section className="rounded-2xl border border-border bg-raised/80 p-4">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-ui">
          <Scale className="size-4" aria-hidden="true" />
          Deciding questions
        </div>
        {decidingQids.length ? (
          <>
            <p className="text-sm leading-6 text-ink-2">
              These are real questions you have not attempted yet. Use them
              before changing the memory.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {decidingQids.map((qid, i) => (
                <span
                  key={qid}
                  className="rounded-full border border-border bg-background/60 px-3 py-2 text-xs text-ui"
                >
                  Question {i + 1}
                </span>
              ))}
            </div>
            <Button
              type="button"
              className="mt-4 min-h-11 w-full rounded-xl"
              onClick={() => start(decidingQids, 'Deciding questions')}
            >
              <Play className="mr-2 size-4" aria-hidden="true" />
              Start {decidingQids.length} deciding questions
            </Button>
          </>
        ) : (
          <p className="text-sm leading-6 text-ink-2">
            No fresh real questions were available for this.
          </p>
        )}
      </section>

      {memoryDiff ? <MemoryDiffCard diff={memoryDiff} /> : null}

      <MemoryNote note={typeof item.memoryNote === 'string' ? item.memoryNote : undefined} />
    </div>
  )
}

function ConstitutionArticleCard({
  article,
  onStart,
}: {
  article: ConstitutionArticle
  onStart: (qids: string[]) => void
}) {
  const qids = article.qids ?? []

  return (
    <article className="rounded-2xl border border-border bg-raised/80 p-4">
      <div className="flex items-start gap-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-background/70">
          <FileText className="size-4 text-ink-2" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold text-ui">{article.title}</h4>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-ink-2">
            {article.body}
          </p>
        </div>
      </div>

      {qids.length ? (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {qids.map((qid) => (
              <span
                key={qid}
                className="rounded-full border border-border bg-background/60 px-3 py-2 text-xs text-ui"
              >
                {qid}
              </span>
            ))}
          </div>
          <Button
            type="button"
            variant="secondary"
            className="mt-3 min-h-11 w-full rounded-xl"
            onClick={() => onStart(qids)}
          >
            Practise this clause
            <ChevronRight className="ml-2 size-4" aria-hidden="true" />
          </Button>
        </>
      ) : null}
    </article>
  )
}

function EvidencePanel({
  title,
  tone,
  evidence,
  empty,
}: {
  title: string
  tone: 'for' | 'against'
  evidence: StudioQidEvidence[]
  empty: string
}) {
  return (
    <section className="rounded-2xl border border-border bg-raised/80 p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-ui">
        {tone === 'for' ? (
          <CheckCircle2 className="size-4 text-emerald-500" aria-hidden="true" />
        ) : (
          <XCircle className="size-4 text-red-500" aria-hidden="true" />
        )}
        {title}
      </div>
      {evidence.length ? (
        <div className="space-y-2">
          {evidence.map((ev) => (
            <EvidenceRow key={ev.qid} evidence={ev} />
          ))}
        </div>
      ) : (
        <p className="text-sm leading-6 text-ink-2">{empty}</p>
      )}
    </section>
  )
}

function EvidenceRow({ evidence }: { evidence: StudioQidEvidence }) {
  const correct = evidence.correct === true
  const wrong = evidence.correct === false || evidence.partial

  return (
    <div className="flex items-start gap-3 rounded-xl border border-border bg-background/60 p-3">
      <div
        className={cn(
          'mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border',
          correct &&
            'border-emerald-500/30 bg-emerald-500/10 text-emerald-600',
          wrong && 'border-red-500/30 bg-red-500/10 text-red-600',
          !correct && !wrong && 'border-border bg-raised text-ink-2',
        )}
      >
        {correct ? (
          <CheckCircle2 className="size-4" aria-hidden="true" />
        ) : wrong ? (
          <XCircle className="size-4" aria-hidden="true" />
        ) : (
          <BookOpenCheck className="size-4" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0">
        <div className="text-sm font-medium text-ui">
          {[evidence.exam, evidence.year].filter(Boolean).join(' ') ||
            evidence.qid}
        </div>
        <div className="mt-0.5 break-words text-xs leading-5 text-ink-2">
          {[evidence.chapter, evidence.topic, formatDate(evidence.checkedAt)]
            .filter(Boolean)
            .join(' · ')}
        </div>
        <div className="mt-1 break-all text-[11px] text-ink-2">
          qid {evidence.qid}
        </div>
      </div>
    </div>
  )
}

function ClaimCard({ claim }: { claim: ArgumentClaim }) {
  return (
    <section className="rounded-2xl border border-border bg-raised/80 p-4">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-2">
        Claim under challenge
      </div>
      <blockquote className="rounded-xl border border-border bg-background/60 p-3 text-sm leading-6 text-ui">
        “{claim.text}”
      </blockquote>
      <div className="mt-2 text-xs text-ink-2">
        {['From what Guru remembers about you']
          .filter(Boolean)
          .join(' · ') || claim.source}
      </div>
    </section>
  )
}

function MemoryDiffCard({ diff }: { diff: MemoryDiffProposal }) {
  return (
    <section className="rounded-2xl border border-border bg-raised/80 p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-ui">
        <PencilLine className="size-4" aria-hidden="true" />
        Suggested memory change
      </div>
      <p className="text-sm leading-6 text-ink-2">
        Nothing is applied silently. Review this before changing memory.
      </p>
      <div className="mt-3 space-y-2 text-sm leading-6">
        {diff.oldLine ? (
          <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-ui">
            <span className="font-semibold text-red-600">- </span>
            {diff.oldLine}
          </div>
        ) : null}
        {diff.newLine ? (
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 text-ui">
            <span className="font-semibold text-emerald-600">+ </span>
            {diff.newLine}
          </div>
        ) : null}
      </div>
      {diff.reason ? (
        <p className="mt-3 text-sm leading-6 text-ink-2">{diff.reason}</p>
      ) : null}
    </section>
  )
}

function DiffRow({ change }: { change: ConstitutionDiffItem }) {
  return (
    <div className="rounded-xl border border-border bg-background/60 p-3">
      <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-2">
        {change.op === 'add' ? (
          <Plus className="size-3.5" aria-hidden="true" />
        ) : (
          <PencilLine className="size-3.5" aria-hidden="true" />
        )}
        {change.op} · {change.section}
      </div>
      <p className="text-sm leading-6 text-ui">{change.text}</p>
      {change.reason ? (
        <p className="mt-1 text-xs leading-5 text-ink-2">{change.reason}</p>
      ) : null}
    </div>
  )
}

function HeroCard({
  icon,
  title,
  note,
  children,
}: {
  icon: React.ReactNode
  title: string
  note: string
  children?: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-border bg-raised/80 p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-background/70 text-ink-2">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-ui">{title}</h3>
          <p className="mt-1 text-sm leading-6 text-ink-2">{note}</p>
        </div>
      </div>
      {children ? <div className="mt-4">{children}</div> : null}
    </section>
  )
}

function MiniStat({
  label,
  value,
}: {
  label: string
  value?: number | null
}) {
  return (
    <div className="rounded-xl border border-border bg-background/60 p-2 text-center">
      <div className="text-sm font-semibold text-ui">
        {typeof value === 'number' ? value : 0}
      </div>
      <div className="mt-0.5 text-[10px] uppercase tracking-wide text-ink-2">
        {label}
      </div>
    </div>
  )
}

function EmptyCard({
  title,
  body,
  action,
}: {
  title: string
  body: string
  action?: string
}) {
  return (
    <section className="rounded-2xl border border-border bg-raised/80 p-4">
      <h4 className="text-sm font-semibold text-ui">{title}</h4>
      <p className="mt-2 text-sm leading-6 text-ink-2">{body}</p>
      {action ? (
        <div className="mt-3 rounded-xl border border-border bg-background/60 p-3 text-sm leading-6 text-ui">
          {action}
        </div>
      ) : null}
    </section>
  )
}

function MemoryNote({ note }: { note?: string | null }) {
  if (!note) return null
  return (
    <section className="rounded-2xl border border-border bg-raised/80 p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-ui">
        <Archive className="size-4" aria-hidden="true" />
        Memory pointer
      </div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-background/70 p-3 text-xs leading-5 text-ink-2">
        {note}
      </pre>
    </section>
  )
}

function formatDate(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
  })
}

function unique(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)))
}

function Section({
  n, title, children,
}: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <h4 className="mt-6 mb-2 text-ui font-semibold break-words first:mt-0">
        <span className="text-highlight">{n}.</span> {title}
      </h4>
      {children}
    </section>
  )
}

function HonestNote({ item }: { item: StudioArtefact }) {
  if (!item.honestNote) return null
  return (
    <aside className="mt-4 rounded-xl border border-border bg-panel p-3 text-ui text-ink-2 break-words">
      {item.honestNote}
    </aside>
  )
}

// ========================================================================
// 1. MEMORY PRUNER
// ========================================================================

function ProposalCard({
  p, onApply, onKeep,
}: {
  p: NonNullable<StudioArtefact['proposals']>[number]
  onApply: () => void
  onKeep: () => void
}) {
  const badge =
    p.op === 'remove'
      ? { icon: <Trash2 className="size-3.5" />, label: 'REMOVE', tone: 'text-danger' }
      : p.op === 'number'
        ? { icon: <X className="size-3.5" />, label: 'NUMBER', tone: 'text-warning' }
        : { icon: <PenLine className="size-3.5" />, label: 'REWRITE', tone: 'text-highlight' }
  return (
    <div className="mt-2 rounded-xl border border-border bg-raised p-3">
      <p className={`inline-flex items-center gap-1.5 text-meta font-semibold ${badge.tone}`}>
        {badge.icon} {badge.label} · {p.file}
      </p>
      <p className="mt-2 text-ui text-ink-2 break-words">
        <span className="text-ink-3">“</span>{p.text}<span className="text-ink-3">”</span>
      </p>
      {p.suggestion ? (
        <p className="mt-1 text-ui text-ink-2 break-words">
          <span className="text-ink-3">to: </span>{p.suggestion}
        </p>
      ) : null}
      <p className="mt-2 text-meta text-ink-3 break-words">Why: {p.reason}</p>
      {p.evidence.length > 0 ? (
        <p className="mt-1 text-meta text-ink-3 break-words">
          Evidence: {p.evidence.join(', ')}
        </p>
      ) : null}
      <div className="mt-3 flex gap-2">
        <Button variant="outline" className="min-h-11 flex-1" onClick={onKeep}>
          Keep
        </Button>
        <Button className="min-h-11 flex-1" onClick={onApply}>
          Apply
        </Button>
      </div>
    </div>
  )
}

export function MemoryPrunerView({
  item, ctx,
}: { item: StudioArtefact; ctx: StudioDetailContext }) {
  const [applied, setApplied] = useState<Set<number>>(new Set())
  const [kept, setKept] = useState<Set<number>>(new Set())
  const proposals = item.proposals ?? []
  const open = proposals.filter((_, i) => !applied.has(i) && !kept.has(i))

  const act = (i: number, apply: boolean) => {
    const next = apply ? new Set(applied).add(i) : applied
    const nextKeep = apply ? kept : new Set(kept).add(i)
    if (apply) setApplied(next)
    else setKept(nextKeep)
    // Persist the decision on the artefact; the memory PUT is the
    // student action the host wires to ctx.updateItem (never silent).
    ctx.updateItem({
      ...item,
      proposals: proposals.map((p, idx) =>
        idx === i ? { ...p, _decided: apply ? 'applied' : 'kept' } as never : p),
    })
  }

  if (proposals.length === 0) {
    return (
      <div className="flex min-w-0 flex-col">
        <p className="text-ui text-ink-2 break-words">
          Nothing to clean up right now — everything I remember still
          matches your recent work.
        </p>
        <HonestNote item={item} />
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col">
      <p className="text-ui text-ink-2 break-words">
        I never delete on my own. Apply the ones you agree with.
      </p>
      <Section n={1} title={`Proposed changes (${open.length})`}>
        {open.length === 0 ? (
          <p className="text-ui text-ink-2">All reviewed. Nice.</p>
        ) : (
          open.map((p) => {
            const i = proposals.indexOf(p)
            return (
              <ProposalCard
                key={i} p={p}
                onApply={() => act(i, true)}
                onKeep={() => act(i, false)}
              />
            )
          })
        )}
      </Section>
      <Section n={2} title={`Kept as-is (${item.keptCount ?? 0})`}>
        <p className="text-ui text-ink-2 break-words">
          {item.keptCount ?? 0} memory line
          {(item.keptCount ?? 0) === 1 ? '' : 's'} look true and stay
          untouched.
        </p>
      </Section>
      <HonestNote item={item} />
    </div>
  )
}

// ========================================================================
// 2. OVERNIGHT
// ========================================================================

function QueueRow({
  q, ctx,
}: { q: StudioQueueItem; item: StudioArtefact; ctx: StudioDetailContext }) {
  const onClick = () => {
    if (q.action === 'startSet' && q.qids?.length) {
      ctx.startQids(q.qids, q.title)
    } else if (q.action === 'openSheetChapter' && q.chapter) {
      ctx.openSheetChapter(q.chapter)
    }
    // 'play' handled by the parent switching to SeriesView
  }
  return (
    <div className="border-b border-border py-3 last:border-0">
      <p className="text-ui text-ink-2 break-words">{q.title}</p>
      {q.subtitle ? (
        <p className="text-meta text-ink-3 break-words">{q.subtitle}</p>
      ) : null}
      {q.action !== 'play' ? (
        <Button variant="outline" className="mt-2 min-h-11" onClick={onClick}>
          {q.action === 'startSet' ? 'Start now' : 'Open sheet'}
        </Button>
      ) : null}
    </div>
  )
}

export function OvernightView({
  item, ctx,
}: { item: StudioArtefact; ctx: StudioDetailContext }) {
  const [playing, setPlaying] = useState(false)
  const queue = item.queue ?? []
  const hasEpisode = (item.episodes?.length ?? 0) > 0

  if (playing && hasEpisode) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <SeriesView item={item} />
        <Button variant="outline" className="min-h-11 self-start"
          onClick={() => setPlaying(false)}>
          Back to the queue
        </Button>
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col">
      <HonestNote item={item} />
      <Section n={1} title={`The queue (${queue.length})`}>
        {queue.length === 0 ? (
          <p className="text-ui text-ink-2 break-words">
            Nothing queued yet.
          </p>
        ) : (
          <div className="rounded-xl border border-border bg-raised px-3">
            {queue.map((q, i) => (
              <div key={i}>
                <QueueRow q={q} item={item} ctx={ctx} />
                {q.action === 'play' && hasEpisode ? (
                  <Button className="mb-3 min-h-11"
                    onClick={() => setPlaying(true)}>
                    <Play className="mr-1 size-4" /> Play
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Section>
      {item.dawnNote ? (
        <Section n={2} title="Dawn note">
          <div className="rounded-xl border border-border bg-raised p-3">
            <DocBody body={item.dawnNote} />
          </div>
        </Section>
      ) : null}
    </div>
  )
}

// ========================================================================
// 3. PAGE-BOARD
// ========================================================================

export function PageBoardView({
  item, ctx,
}: { item: StudioArtefact; ctx: StudioDetailContext }) {
  const [playing, setPlaying] = useState(false)
  const hasEpisode = (item.episodes?.length ?? 0) > 0
  const checked = item.episodes?.[0]?.checked

  if (playing && hasEpisode) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <SeriesView item={item} />
        <Button variant="outline" className="min-h-11 self-start"
          onClick={() => setPlaying(false)}>
          Back
        </Button>
      </div>
    )
  }

  if (!hasEpisode) {
    return (
      <div className="flex min-w-0 flex-col">
        <p className="text-ui text-ink-2 break-words">
          No page lesson built.
        </p>
        <HonestNote item={item} />
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col">
      <Section n={1} title="The page">
        <p className="text-ui text-ink-2 break-words">
          {item.pageLabel ? `From your notes: ${item.pageLabel}.`
            : 'From your notes.'}
        </p>
      </Section>
      <Section n={2} title="Walk this page">
        <Button className="min-h-11 w-full justify-start gap-2"
          onClick={() => setPlaying(true)}>
          <Play className="size-4" /> Draw this page on the board
        </Button>
        {checked ? (
          <p className="mt-2 inline-flex items-center gap-1.5 text-meta font-semibold text-success">
            <Check className="size-3.5" /> Board checked
          </p>
        ) : null}
      </Section>
      {item.qids && item.qids.length > 0 ? (
        <Section n={3} title={`Practise what the page teaches (${item.qids.length})`}>
          <Button variant="outline" className="min-h-11 w-full justify-start"
            onClick={() => ctx.startSet(item)}>
            Start the {item.qids.length}-PYQ set
          </Button>
        </Section>
      ) : null}
      {item.citations && item.citations.length > 0 ? (
        <p className="mt-4 text-meta text-ink-3 break-words">
          Sources: {item.citations.join('; ')} (your notes).
        </p>
      ) : null}
      <HonestNote item={item} />
    </div>
  )
}

// ========================================================================
// 4. DETOUR REEL
// ========================================================================

export function DetourReelView({
  item,
}: { item: StudioArtefact; ctx: StudioDetailContext }) {
  const episodes = item.episodes ?? []
  // SeriesView already renders an episode playlist; reuse it wholesale.
  if (episodes.length === 0) {
    return (
      <div className="flex min-w-0 flex-col">
        <p className="text-ui text-ink-2 break-words">
          No slips to reteach yet.
        </p>
        <HonestNote item={item} />
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-col">
      <p className="text-ui text-ink-2 break-words">
        Every episode comes from a question you actually got wrong.
      </p>
      <div className="mt-3">
        <SeriesView item={item} />
      </div>
      <HonestNote item={item} />
    </div>
  )
}

export const MemoryPrunerIcon = Eraser
export const OvernightIcon = Moon
export const PageBoardIcon = FileText
export const DetourReelIcon = Layers
