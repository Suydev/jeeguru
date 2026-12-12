// web/src/components/shell/ComposerAskMenu.tsx
import { Check, MoreHorizontal } from 'lucide-react'
import { useRef, useState, type CSSProperties } from 'react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { useMenuFit } from '@/lib/autoResize'
import type { Effort, Mode, Scope } from './Composer'

export interface ComposerAskMenuProps {
  mode: Mode
  onModeChange: (m: Mode) => void
  scope: Scope
  onScopeChange: (s: Scope) => void
  effort: Effort
  onEffortChange: (e: Effort) => void
}

/*
 * The composer's only control surface (Suyash, 2026-12-09): the two pill
 * toggle groups were deleted at every size, so answer mode AND source
 * scope both live behind this one ••• button on every screen. The trigger
 * is icon-only (Suyash, 2026-12-10 — clean chat box, icons over text);
 * the current mode and effort live in its accessible label.
 *
 * The panel grows FROM the button: the dropdown primitive is the
 * kit's liquid-glass menu (Apple rebuild OS-1), which swells out of
 * the ••• control on a neck that thins and snaps, keeping their
 * spatial relationship; the rows arrive one after another. Under
 * Reduce Motion the kit freezes its springs and it simply appears.
 *
 * Material: the panel is the kit's glass (the thicker popup recipe),
 * floating clear of the bar — never glass stacked on glass; the rows
 * inside use fills and tint, not another material.
 *
 * Lazy-loaded from Composer so the dropdown primitive stays out of the
 * entry chunk, same as the nav drawer.
 */

const MODE_INFO: {
  value: Mode
  name: string
  short: string
  desc: string
}[] = [
  {
    value: 'quick',
    name: 'Quick',
    short: 'Quick',
    desc: 'Fast keyword search of your notes — no AI planning.',
  },
  {
    value: 'adaptive',
    name: 'Adaptive',
    short: 'Adaptive',
    desc: 'The AI plans the search and checks what it finds. Best for most questions.',
  },
  {
    value: 'deep',
    name: 'Deep research',
    short: 'Deep',
    desc: 'The widest search — many angles, re-ranked and re-checked. Slowest, most thorough.',
  },
]

const SCOPE_INFO: { value: Scope; name: string; desc: string }[] = [
  {
    value: 'notes',
    name: 'Notes',
    desc: "Only the notes.",
  },
  {
    value: 'notes-pyq',
    name: 'Notes + PYQ',
    desc: 'Notes plus past-year questions.',
  },
  {
    value: 'pyq',
    name: 'PYQ only',
    desc: 'Only past-year questions.',
  },
]

// The levels the provider actually offers (OpenRouter/Ember:
// minimal…max; other providers map to their nearest real level).
const EFFORT_INFO: { value: Effort; name: string; desc: string }[] = [
  { value: 'auto', name: 'Auto', desc: "The model's own default thinking." },
  { value: 'minimal', name: 'Minimal', desc: 'Fastest — barely thinks.' },
  { value: 'low', name: 'Low', desc: 'Faster, lighter thinking.' },
  { value: 'medium', name: 'Medium', desc: 'Balanced thinking.' },
  { value: 'high', name: 'High', desc: 'Deep thinking, more careful.' },
  { value: 'xhigh', name: 'Extra high', desc: 'Very deep thinking — slower.' },
  { value: 'max', name: 'Max', desc: 'Maximum thinking — slowest, most careful.' },
]

function GroupLabel({ children }: { children: string }) {
  return (
    <div className="px-3 pt-2.5 pb-1 text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
      {children}
    </div>
  )
}

function Row({
  name,
  desc,
  current,
  onPick,
}: {
  name: string
  desc: string
  current: boolean
  onPick: () => void
}) {
  return (
    <DropdownMenuItem
      onClick={onPick}
      aria-current={current || undefined}
      // ≥44px tall with room for the description; the selected row carries
      // a soft highlight tint (a fill ON the material, not a second glass
      // layer) plus the checkmark, so selection reads without colour alone.
      className={cn(
        'min-h-11 items-start gap-3 rounded-lg px-3 py-2.5',
        current && 'bg-highlight/12',
      )}
    >
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block text-body leading-snug',
            current && 'font-semibold',
          )}
        >
          {name}
        </span>
        <span className="mt-0.5 block text-ui leading-snug text-ink-2">
          {desc}
        </span>
      </span>
      {current ? (
        <Check className="mt-0.5 size-4 flex-none text-highlight" aria-hidden />
      ) : null}
    </DropdownMenuItem>
  )
}

export default function ComposerAskMenu({
  mode,
  onModeChange,
  scope,
  onScopeChange,
  effort,
  onEffortChange,
}: ComposerAskMenuProps) {
  const current = MODE_INFO.find((m) => m.value === mode) ?? MODE_INFO[1]
  const [open, setOpen] = useState(false)
  // Fit the real space above the composer (audit P1: last rows clipped
  // behind it). Same measured fit the More menu uses.
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const fit = useMenuFit(open, anchorRef)

  return (
    <span ref={anchorRef} className="inline-flex">
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Answer mode: ${current.name}${effort !== 'auto' ? `, effort ${effort}` : ''}. Change answer mode and sources`}
            className={cn(
              'size-10 rounded-full text-ink-2 transition-transform duration-[120ms] [transition-timing-function:var(--ease-out-expo)] hover:text-foreground active:scale-90 max-sm:size-11 motion-reduce:transition-none motion-reduce:active:scale-100',
              open && 'text-foreground',
            )}
            data-testid="composer-ask-menu"
          />
        }
      >
        <MoreHorizontal className="size-5" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side={fit.side}
        sideOffset={10}
        style={{ '--jg-menu-available-height': `${fit.maxHeight}px` } as CSSProperties}
        // Apple rebuild OS-1: the panel is the kit's liquid glass now —
        // it swells out of the ••• button on the kit's stretch opening
        // and the rows arrive one after another, so the old v3 glass
        // classes and the inner Motion pop are gone. The primitive
        // still owns focus, typeahead and Escape/outside-press.
        className="w-[19rem] max-w-[calc(100vw-24px)] max-h-[var(--jg-menu-available-height,min(70dvh,34rem))] overflow-y-auto overscroll-contain"
      >
          <GroupLabel>Answer mode</GroupLabel>
          {MODE_INFO.map((m) => (
            <Row
              key={m.value}
              name={m.name}
              desc={m.desc}
              current={m.value === mode}
              onPick={() => onModeChange(m.value)}
            />
          ))}
          <DropdownMenuSeparator className="mx-3 my-1.5 bg-border-strong" />
          <GroupLabel>Search in</GroupLabel>
          {SCOPE_INFO.map((s) => (
            <Row
              key={s.value}
              name={s.name}
              desc={s.desc}
              current={s.value === scope}
              onPick={() => onScopeChange(s.value)}
            />
          ))}
          <DropdownMenuSeparator className="mx-3 my-1.5 bg-border-strong" />
          <GroupLabel>Thinking effort</GroupLabel>
          {EFFORT_INFO.map((e) => (
            <Row
              key={e.value}
              name={e.name}
              desc={e.desc}
              current={e.value === effort}
              onPick={() => onEffortChange(e.value)}
            />
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
    </span>
  )
}
