// web/src/components/studio/shared.tsx
import {
  Brain,
  Hammer,
  PenLine,
  PencilRuler,
  ScanSearch,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react'
import { useMemo } from 'react'

import { AnswerBody } from '@/lib/AnswerMarkdown'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import type { Passage } from '@/lib/api'
import type { StudioActivity, StudioArtefact } from '@/lib/studioStore'
import { cn } from '@/lib/utils'

/**
 * Shared Studio presentation. Written pieces follow the concept-card
 * presentation already in the app (ReviseConcept): numbered section
 * headings with the highlight numeral, raised callout boxes, plain
 * student words, Charles tokens only (highlight / citation / success
 * are the app's three hues — activity colours stay inside them).
 */

export interface ActivityMeta {
  label: string
  icon: LucideIcon
  /** Chip classes: tinted ground + matching ink. */
  chip: string
  dot: string
}

export const ACTIVITY_META: Record<StudioActivity, ActivityMeta> = {
  thinking: {
    label: 'Thinking',
    icon: Brain,
    chip: 'bg-highlight/12 text-highlight',
    dot: 'bg-highlight',
  },
  searching: {
    label: 'Searching your notes',
    icon: ScanSearch,
    chip: 'bg-citation/10 text-citation',
    dot: 'bg-citation',
  },
  writing: {
    label: 'Writing',
    icon: PenLine,
    chip: 'bg-success/10 text-success',
    dot: 'bg-success-solid',
  },
  drawing: {
    label: 'Drawing',
    icon: PencilRuler,
    chip: 'bg-citation/10 text-citation',
    dot: 'bg-citation',
  },
  building: {
    label: 'Building',
    icon: Hammer,
    chip: 'bg-highlight/12 text-highlight',
    dot: 'bg-highlight',
  },
  checking: {
    label: 'Checking',
    icon: ShieldCheck,
    chip: 'bg-success/10 text-success',
    dot: 'bg-success-solid',
  },
}

const NO_PASSAGES: Passage[] = []
const NO_OPENED = new Set<string>()
const ignoreCitation = (_: Citation): void => {}

/**
 * One written section body (markdown-lite + $tex$), rendered through
 * the same pipeline as a chat answer so maths looks right everywhere.
 */
export function DocBody({ body }: { body: string }) {
  const prepared = useMemo(() => prepareAnswer(body, NO_PASSAGES), [body])
  return (
    <AnswerBody
      prepared={prepared}
      passages={NO_PASSAGES}
      openedKeys={NO_OPENED}
      onOpenCitation={ignoreCitation}
    />
  )
}

/** Concept-card style: numbered headings, highlight numeral. */
export function DocSections({ item }: { item: StudioArtefact }) {
  const sections = item.doc?.sections ?? []
  if (sections.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col">
      {sections.map((section, i) => (
        <section key={`${section.heading}-${i}`} className="min-w-0">
          {section.heading ? (
            <h4 className="mt-6 mb-2 text-ui font-semibold break-words first:mt-0">
              <span className="text-highlight">{i + 1}.</span>{' '}
              {section.heading}
            </h4>
          ) : null}
          <DocBody body={section.body} />
        </section>
      ))}
    </div>
  )
}

export function Citations({ item }: { item: StudioArtefact }) {
  if (!item.citations || item.citations.length === 0) return null
  return (
    <aside className="rounded-xl border border-border bg-raised p-3">
      <p className="text-ui font-semibold">From your notes</p>
      <ul className="mt-1.5 flex flex-col gap-1">
        {item.citations.map((label) => (
          <li key={label} className="text-ui text-ink-2 break-words">
            {label}
          </li>
        ))}
      </ul>
    </aside>
  )
}

/** Small icon+colour chip naming what Guru is doing right now. */
export function ActivityChip({
  activity,
  className,
}: {
  activity: StudioActivity
  className?: string
}) {
  const meta = ACTIVITY_META[activity]
  const Icon = meta.icon
  return (
    <span
      className={cn(
        'inline-flex flex-none items-center gap-1 rounded-full px-2 py-0.5 text-meta font-semibold',
        meta.chip,
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {meta.label}
    </span>
  )
}
