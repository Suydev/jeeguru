import { Check, MoreVertical } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Mode, Scope } from './Composer'

export interface ComposerAskMenuProps {
  mode: Mode
  onModeChange: (m: Mode) => void
  scope: Scope
  onScopeChange: (s: Scope) => void
}

/*
 * Phone composer overflow (Suyash, 2026-12-08): the mode and scope toggle
 * groups ate two rows of a phone screen, so below `sm` they live behind one
 * three-dot button — the pattern the top bar already uses (PhoneMore). The
 * trigger still names the current mode, and the panel marks the current
 * mode and scope with a check; picking a row applies it and closes.
 * Lazy-loaded from Composer so the menu primitive stays out of the entry
 * chunk, same as PhoneMore.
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
    desc: "Only Ambarish Sir's notes.",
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
    <div className="px-3 pt-2 pb-1 text-meta font-medium text-ink-3">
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
    <DropdownMenuItem onClick={onPick} aria-current={current || undefined}>
      <span className="min-w-0 flex-1">
        <span
          className={`block text-body leading-snug ${current ? 'font-semibold' : ''}`}
        >
          {name}
        </span>
        <span className="block text-ui leading-snug text-ink-2">{desc}</span>
      </span>
      {current ? <Check className="text-highlight" /> : null}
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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label={`Answer mode: ${current.name}. Change mode and sources`}
            className="h-9 gap-1.5 sm:hidden"
            data-testid="composer-ask-menu"
          />
        }
      >
        <MoreVertical />
        {current.short}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-24px)]">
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
        <DropdownMenuSeparator />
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
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
