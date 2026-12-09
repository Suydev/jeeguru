// web/src/components/shell/ComposerAskMenu.tsx
import { Check, MoreHorizontal } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { Mode, Scope } from './Composer'

export interface ComposerAskMenuProps {
  mode: Mode
  onModeChange: (m: Mode) => void
  scope: Scope
  onScopeChange: (s: Scope) => void
}

/*
 * The composer's only control surface (Suyash, 2026-12-09): the two pill
 * toggle groups were deleted at every size, so answer mode AND source
 * scope both live behind this one ••• button on every screen. The trigger
 * stays quiet — the dots plus the current mode's short name, no pill — so
 * the selection is glanceable without opening anything.
 *
 * The panel pops FROM the button: Base UI gives the content a
 * --transform-origin matching the trigger's anchor, and the Motion child
 * inside scales/fades from that origin on the app's expo-out curve
 * (Apple: a menu opens from the exact control that was tapped, keeping
 * their spatial relationship). Under Reduce Motion it simply appears.
 *
 * Material: the panel is BIGGER glass than the bar's capsules, so per
 * Apple's size rule it uses the thicker recipe — .glass-surface-strong
 * with the wide-bar lens map and a deeper shadow (.composer-menu-glass in
 * index.css). It is never stacked on the bar's own glass: it floats clear
 * of it, above the thread.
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
}: ComposerAskMenuProps) {
  const current = MODE_INFO.find((m) => m.value === mode) ?? MODE_INFO[1]
  const reduceMotion = useReducedMotion()
  const [open, setOpen] = useState(false)

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Answer mode: ${current.name}. Change answer mode and sources`}
            title="Answer mode and sources"
            className={cn(
              'h-9 gap-1.5 rounded-full px-3 text-ink-2 transition-transform duration-[120ms] [transition-timing-function:var(--ease-out-expo)] hover:text-foreground active:scale-[0.97] max-sm:h-11 motion-reduce:transition-none motion-reduce:active:scale-100',
              open && 'text-foreground',
            )}
            data-testid="composer-ask-menu"
          />
        }
      >
        <MoreHorizontal className="size-4" aria-hidden />
        <span className="text-ui font-medium">{current.short}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        sideOffset={10}
        // The panel is the thicker material; the inner Motion child does
        // the pop so the primitive keeps owning focus, typeahead and the
        // Escape/outside-press behaviour.
        className="composer-menu-glass w-[19rem] max-w-[calc(100vw-24px)] border-0 bg-transparent p-0 shadow-none"
      >
        <motion.div
          initial={
            reduceMotion
              ? { opacity: 1, scale: 1 }
              : { opacity: 0, scale: 0.94, y: 6 }
          }
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{
            duration: reduceMotion ? 0 : 0.18,
            // The app's --ease-out-expo settle, the same curve the status
            // pill and the dialogs use.
            ease: [0.16, 1, 0.3, 1],
          }}
          // Base UI publishes the trigger's anchor as --transform-origin:
          // the pop therefore grows out of the ••• button itself.
          style={{ transformOrigin: 'var(--transform-origin, bottom left)' }}
          className="composer-menu-inner max-h-[min(70vh,34rem)] overflow-y-auto overscroll-contain p-1.5"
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
        </motion.div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
