// web/src/components/studio/kinds.tsx
import {
  BookMarked,
  BookOpen,
  ClipboardList,
  FileText,
  Footprints,
  ListChecks,
  MonitorPlay,
  Play,
  Clock3,
  Eraser,
  Gavel,
  Layers,
  Moon,
  ShieldCheck,
  ScanSearch,
  Sparkles,
  Stamp,
  TrendingUp,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import type { StudioArtefact, StudioKind } from '@/lib/studioStore'
import { DocView } from './DocView'
import {
  AutopsyView,
  EchoView,
  LadderView,
  PassportView,
} from './LaunchViews'
import { ChallengeView, challengeStats } from './ChallengeView'
import { BoardReplayView, WeekAgoView } from './Round3Views'
import {
  ArgumentView,
  ConstitutionView,
  DetourReelView,
  MemoryPrunerView,
  OvernightView,
  PageBoardView,
} from './Round4Views'
import { SeriesView } from './SeriesView'
import { TestPlayer } from './TestPlayer'
import { Citations, DocSections } from './shared'

/**
 * The artefact kind registry: one entry per kind of creation with
 * its student-words label, icon, list line and detail view. A new
 * kind from the agent slots in by adding one entry here — the panel,
 * the grouped list and rename/delete need no changes. A kind the
 * client does not know yet still renders (generic detail below), so
 * a server-first kind never shows up broken.
 */

export interface StudioDetailContext {
  /** Close Studio, then hand the questions to the drill. */
  startSet: (item: StudioArtefact) => void
  /** Close Studio, then open the Concept Sheet chapter. */
  openSheet: (item: StudioArtefact) => void
  /** Close Studio, then drill exactly these real questions. */
  startQids: (qids: string[], title: string) => void
  /** Close Studio, then open this chapter's Concept Sheet. */
  openSheetChapter: (chapter: string) => void
  /** Save an edited artefact in place (challenge tick-off). */
  updateItem: (item: StudioArtefact) => void
  /** Re-run the challenge job with the latest attempts. */
  refreshChallenge: (item: StudioArtefact) => void
}

export interface StudioKindDef {
  /** Group heading on the Studio home. */
  label: string
  icon: LucideIcon
  /** One honest line under the title in the list. */
  meta: (item: StudioArtefact) => string
  detail: (item: StudioArtefact, ctx: StudioDetailContext) => ReactNode
}

const dateOf = (item: StudioArtefact) =>
  new Date(item.createdAt).toLocaleDateString('en-IN')

function PyqSetDetail({
  item,
  ctx,
}: {
  item: StudioArtefact
  ctx: StudioDetailContext
}) {
  return (
    <>
      <p className="text-ui text-ink-2">
        {item.qids.length} questions picked from{' '}
        {item.poolCount.toLocaleString('en-IN')} in the bank
        {item.chapterName ? ` for ${item.chapterName}` : ''}. Every
        question is a real past-year question.
      </p>
      {item.reasons && Object.keys(item.reasons).length > 0 ? (
        <ol className="flex flex-col gap-2">
          {item.qids.map((qid, i) =>
            item.reasons?.[qid] ? (
              <li
                key={qid}
                className="rounded-xl border border-border bg-raised p-3 text-ui text-ink-2 break-words"
              >
                <span className="font-medium text-foreground">Q{i + 1}.</span>{' '}
                {item.reasons[qid]}
              </li>
            ) : null,
          )}
        </ol>
      ) : null}
      <Button className="min-h-11 self-start" onClick={() => ctx.startSet(item)}>
        <Play aria-hidden /> Start this set
      </Button>
    </>
  )
}

/** Detail for a kind this client build does not know yet. */
function GenericDetail({ item }: { item: StudioArtefact }) {
  const hasDoc = (item.doc?.sections.length ?? 0) > 0
  return (
    <>
      {hasDoc ? <DocSections item={item} /> : null}
      {item.qids.length > 0 ? (
        <p className="text-ui text-ink-2">
          {item.qids.length} real past-year questions are attached to
          this.
        </p>
      ) : null}
      {!hasDoc && item.qids.length === 0 ? (
        <p className="text-ui text-ink-2">
          Guru made this for you. Update the app to open it fully.
        </p>
      ) : null}
      <Citations item={item} />
    </>
  )
}

export const STUDIO_KINDS: Record<StudioKind, StudioKindDef> = {
  challenge: {
    label: '99 Percentile Challenge',
    icon: Trophy,
    meta: (item) => {
      const stats = challengeStats(item)
      return `${item.examLabel ?? 'Challenge'} · ${stats.done} of ${stats.total} tasks done · ${dateOf(item)}`
    },
    detail: (item, ctx) => (
      <ChallengeView key={item.id} item={item} ctx={ctx} />
    ),
  },
  autopsy: {
    label: 'Autopsy boards',
    icon: ScanSearch,
    meta: (item) =>
      item.clusters && item.clusters.length > 0
        ? `${item.wrongCount ?? 0} wrong attempts investigated · ${dateOf(item)}`
        : `Waiting for more attempts · ${dateOf(item)}`,
    detail: (item, ctx) => <AutopsyView key={item.id} item={item} ctx={ctx} />,
  },
  passport: {
    label: 'Trap passports',
    icon: Stamp,
    meta: (item) => {
      const c = item.stampCounts
      return c
        ? `${c.active} active · ${c.stamped} stamped · ${c.retired} retired · ${dateOf(item)}`
        : `Trap passport · ${dateOf(item)}`
    },
    detail: (item, ctx) => (
      <PassportView key={item.id} item={item} ctx={ctx} />
    ),
  },
  ladder: {
    label: 'Twin ladders',
    icon: TrendingUp,
    meta: (item) =>
      `${item.rungs?.length ?? item.qids.length} real rungs, easiest first · ${dateOf(item)}`,
    detail: (item, ctx) => <LadderView key={item.id} item={item} ctx={ctx} />,
  },
  echo: {
    label: 'Echo trails',
    icon: Footprints,
    meta: (item) => {
      const years = (item.echoes ?? [])
        .map((e) => e.year)
        .filter((y): y is number => typeof y === 'number')
      const span =
        years.length > 1
          ? `${Math.min(...years)}–${Math.max(...years)}`
          : years.length === 1
            ? `${years[0]}`
            : ''
      return `${item.echoes?.length ?? item.qids.length} echoes${span ? ` · ${span}` : ''} · ${dateOf(item)}`
    },
    detail: (item, ctx) => <EchoView key={item.id} item={item} ctx={ctx} />,
  },
  'week-ago': {
    label: 'Week-ago me',
    icon: Clock3,
    meta: (item) => {
      const beliefs = item.beliefCount ?? item.capsules?.length ?? 0
      return beliefs
        ? `${beliefs} old belief${beliefs === 1 ? '' : 's'} checked · ${dateOf(item)}`
        : `Waiting for more chats · ${dateOf(item)}`
    },
    detail: (item, ctx) => <WeekAgoView key={item.id} item={item} ctx={ctx} />,
  },
  'board-replay': {
    label: 'Board replays',
    icon: MonitorPlay,
    meta: (item) =>
      item.anchor
        ? `Your wrong path vs the right path · ${dateOf(item)}`
        : `Waiting for a wrong attempt · ${dateOf(item)}`,
    detail: (item, ctx) => (
      <BoardReplayView key={item.id} item={item} ctx={ctx} />
    ),
  },
  constitution: {
    label: 'Study constitution',
    icon: ShieldCheck,
    meta: (item) =>
      `${item.constitutionArticles?.length ?? 0} articles · ${dateOf(item)}`,
    detail: (item, ctx) => (
      <ConstitutionView key={item.id} item={item} ctx={ctx} />
    ),
  },
  argument: {
    label: 'The argument',
    icon: Gavel,
    meta: (item) =>
      `${item.forEvidence?.length ?? 0} for · ${item.againstEvidence?.length ?? 0} against · ${dateOf(item)}`,
    detail: (item, ctx) => <ArgumentView key={item.id} item={item} ctx={ctx} />,
  },
  'memory-pruner': {
    label: 'Memory cleanup',
    icon: Eraser,
    meta: (item) =>
      `${item.proposals?.length ?? 0} proposed · ${item.keptCount ?? 0} kept · ${dateOf(item)}`,
    detail: (item, ctx) => (
      <MemoryPrunerView key={item.id} item={item} ctx={ctx} />
    ),
  },
  overnight: {
    label: 'Overnight queue',
    icon: Moon,
    meta: (item) =>
      `${item.queue?.length ?? 0} queued for tomorrow · ${dateOf(item)}`,
    detail: (item, ctx) => <OvernightView key={item.id} item={item} ctx={ctx} />,
  },
  'page-board': {
    label: 'Page on the board',
    icon: FileText,
    meta: (item) => `${item.pageLabel ?? 'Notes page'} · ${dateOf(item)}`,
    detail: (item, ctx) => <PageBoardView key={item.id} item={item} ctx={ctx} />,
  },
  'detour-reel': {
    label: 'Detour reel',
    icon: Layers,
    meta: (item) =>
      `${item.episodes?.length ?? 0} slip${(item.episodes?.length ?? 0) === 1 ? '' : 's'} to reteach · ${dateOf(item)}`,
    detail: (item, ctx) => <DetourReelView key={item.id} item={item} ctx={ctx} />,
  },
  test: {
    label: 'Tests',
    icon: ClipboardList,
    meta: (item) =>
      `${item.qids.length} questions${item.durationMin ? ` · ${item.durationMin} minutes` : ''} · ${dateOf(item)}`,
    detail: (item) => <TestPlayer key={item.id} item={item} />,
  },
  'qis-series': {
    label: 'Lecture series',
    icon: MonitorPlay,
    meta: (item) => {
      const n = item.episodes?.length ?? 0
      return `${n} ${n === 1 ? 'episode' : 'episodes'} · ${dateOf(item)}`
    },
    detail: (item) => <SeriesView key={item.id} item={item} />,
  },
  'pyq-set': {
    label: 'Question sets',
    icon: ListChecks,
    meta: (item) =>
      `${item.qids.length} questions · from ${item.poolCount.toLocaleString('en-IN')} in the bank · ${dateOf(item)}`,
    detail: (item, ctx) => <PyqSetDetail item={item} ctx={ctx} />,
  },
  pdf: {
    label: 'PDFs to print',
    icon: FileText,
    meta: (item) =>
      `${item.qids.length > 0 ? `${item.qids.length} questions · ` : ''}ready to download · ${dateOf(item)}`,
    detail: (item) => <DocView key={item.id} item={item} />,
  },
  explanation: {
    label: 'Written explanations',
    icon: BookOpen,
    meta: (item) => `Written for you · ${dateOf(item)}`,
    detail: (item) => <DocView key={item.id} item={item} />,
  },
  'revision-sheet': {
    label: 'Revision sheets',
    icon: BookMarked,
    meta: (item) => `Revision sheet · ${dateOf(item)}`,
    detail: (item, ctx) => (
      <Button className="min-h-11 self-start" onClick={() => ctx.openSheet(item)}>
        <BookMarked aria-hidden /> Open the sheet
      </Button>
    ),
  },
}

/** Group order on the Studio home: the things you sit and do first. */
export const STUDIO_KIND_ORDER = Object.keys(STUDIO_KINDS) as StudioKind[]

const FALLBACK_KIND: StudioKindDef = {
  label: 'More creations',
  icon: Sparkles,
  meta: (item) => dateOf(item),
  detail: (item) => <GenericDetail item={item} />,
}

export function kindDef(kind: string): StudioKindDef {
  return STUDIO_KINDS[kind as StudioKind] ?? FALLBACK_KIND
}
