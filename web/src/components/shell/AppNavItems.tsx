import {
  BarChart3,
  BookMarked,
  BookCopy,
  BookOpenCheck,
  CalendarDays,
  Check,
  History,
  Layers,
  NotebookText,
  Plus,
  Search,
  Settings,
} from 'lucide-react'
import { useTheme } from 'next-themes'
import type { ComponentType } from 'react'

import { cn } from '@/lib/utils'

export interface AppNavProps {
  onNewChat: () => void
  onOpenPalette: () => void
  onOpenPastChats: () => void
  onOpenPyqPractice: () => void
  onOpenDailyChallenge: () => void
  onOpenConceptSheet: () => void
  onOpenMissedConcepts: () => void
  missedCount?: number
  onOpenDeck: () => void
  deckDue?: number
  onOpenNotebook: () => void
  notebookCount?: number
  onOpenStats: () => void
  onOpenSettings: () => void
}

export type AppNavKey =
  | 'new'
  | 'search'
  | 'past'
  | 'pyq'
  | 'daily'
  | 'concepts'
  | 'missed'
  | 'deck'
  | 'notebook'
  | 'stats'
  | 'settings'

type ThemeValue = 'dark' | 'light' | 'scenery'

interface NavRow {
  key: AppNavKey
  label: string
  icon: ComponentType<{ className?: string }>
  action: () => void
  accent?: boolean
  badge?: number
  badgeLabel?: string
  hint?: string
}

const THEME_MODES: { value: ThemeValue; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'scenery', label: 'Premium' },
]

function CountBadge({ count, label }: { count: number; label: string }) {
  return (
    <span
      aria-label={label}
      className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-highlight px-1.5 font-mono text-[10px] font-semibold text-on-highlight tabular-nums"
    >
      {count}
    </span>
  )
}

/**
 * The one navigation list (Suyash, 2026-12-09): every destination the old
 * stuffed top bar and phone More menu carried, in Quizrr's sidebar order —
 * create/search first, study destinations next, Settings and theme in the
 * footer. Shared verbatim by the wide-screen sidebar and the phone drawer
 * so the two can never drift apart.
 *
 * Shell polish round: the old binary light/dark footer row is now a compact
 * three-mode segmented control for Dark / Light / Premium. It still drives
 * next-themes directly, so Settings and the shell cannot disagree.
 */
export function AppNavItems({
  active,
  onNavigate,
  onNewChat,
  onOpenPalette,
  onOpenPastChats,
  onOpenPyqPractice,
  onOpenDailyChallenge,
  onOpenConceptSheet,
  onOpenMissedConcepts,
  missedCount,
  onOpenDeck,
  deckDue,
  onOpenNotebook,
  notebookCount,
  onOpenStats,
  onOpenSettings,
}: AppNavProps & {
  active: AppNavKey
  /** Drawer only: close after a destination is chosen. */
  onNavigate?: () => void
}) {
  const { theme, setTheme } = useTheme()

  const selectedTheme: ThemeValue =
    theme === 'light' || theme === 'scenery' || theme === 'dark'
      ? theme
      : 'dark'

  const rows: NavRow[] = [
    { key: 'new', label: 'New chat', icon: Plus, action: onNewChat, accent: true },
    { key: 'search', label: 'Search', icon: Search, action: onOpenPalette, hint: 'Ctrl+K' },
    { key: 'past', label: 'Past chats', icon: History, action: onOpenPastChats },
    { key: 'pyq', label: 'PYQ Practice', icon: BookOpenCheck, action: onOpenPyqPractice },
    { key: 'daily', label: 'Daily Challenge', icon: CalendarDays, action: onOpenDailyChallenge },
    { key: 'concepts', label: 'Concept sheet', icon: BookMarked, action: onOpenConceptSheet },
    {
      key: 'missed',
      label: 'Missed Concepts',
      icon: BookCopy,
      action: onOpenMissedConcepts,
      badge: missedCount || undefined,
      badgeLabel: missedCount ? `${missedCount} missed concepts` : undefined,
    },
    {
      key: 'deck',
      label: 'Doubt Deck',
      icon: Layers,
      action: onOpenDeck,
      badge: deckDue || undefined,
      badgeLabel: deckDue ? `${deckDue} due` : undefined,
    },
    {
      key: 'notebook',
      label: 'Notebook',
      icon: NotebookText,
      action: onOpenNotebook,
      badge: notebookCount || undefined,
      badgeLabel: notebookCount ? `${notebookCount} saved` : undefined,
    },
    { key: 'stats', label: 'Study stats', icon: BarChart3, action: onOpenStats },
  ]

  const rowClass = (opts: { isActive: boolean; accent?: boolean }) =>
    cn(
      'group flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-ui outline-none transition-[background-color,color,transform,box-shadow] duration-state ease-out focus-visible:ring-2 focus-visible:ring-highlight focus-visible:ring-offset-2 focus-visible:ring-offset-panel active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100',
      opts.isActive
        ? 'bg-raised font-medium text-foreground ring-1 ring-border-strong'
        : opts.accent
          ? 'text-highlight hover:bg-raised hover:text-highlight-hover'
          : 'text-ink-2 hover:bg-raised hover:text-foreground',
    )

  const renderRow = (row: NavRow) => {
    const Icon = row.icon
    const isActive = active === row.key

    return (
      <button
        key={row.key}
        type="button"
        aria-current={isActive ? 'page' : undefined}
        onClick={() => {
          row.action()
          onNavigate?.()
        }}
        className={rowClass({ isActive, accent: row.accent })}
      >
        <Icon className="size-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{row.label}</span>
        {row.badge ? (
          <CountBadge count={row.badge} label={row.badgeLabel ?? ''} />
        ) : null}
        {row.hint ? (
          <span className="hidden font-mono text-[10px] text-ink-3 lg:inline">
            {row.hint}
          </span>
        ) : null}
      </button>
    )
  }

  return (
    <>
      <nav
        aria-label="App"
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2"
      >
        {rows.map(renderRow)}
      </nav>

      <div className="flex flex-none flex-col gap-2 border-t border-border p-2">
        {renderRow({
          key: 'settings',
          label: 'Settings',
          icon: Settings,
          action: onOpenSettings,
        })}

        <div
          role="group"
          aria-label="Appearance theme"
          className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-raised p-1"
        >
          {THEME_MODES.map((mode) => {
            const isSelected = selectedTheme === mode.value

            return (
              <button
                key={mode.value}
                type="button"
                aria-label={`${mode.label} theme${isSelected ? ', selected' : ''}`}
                aria-pressed={isSelected}
                onClick={() => setTheme(mode.value)}
                className={cn(
                  'relative flex min-h-11 min-w-0 items-center justify-center rounded-lg px-1.5 text-center text-meta font-medium outline-none transition-[background-color,color,transform,box-shadow] duration-state ease-out focus-visible:ring-2 focus-visible:ring-highlight focus-visible:ring-offset-2 focus-visible:ring-offset-raised active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100',
                  isSelected
                    ? 'bg-panel text-foreground ring-1 ring-border-strong'
                    : 'text-ink-2 hover:bg-panel hover:text-foreground',
                )}
              >
                <span className="truncate">{mode.label}</span>
                {isSelected ? (
                  <Check
                    aria-hidden="true"
                    className="absolute right-1 top-1 size-3 text-highlight"
                  />
                ) : null}
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}
