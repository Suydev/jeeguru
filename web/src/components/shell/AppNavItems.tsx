import {
  BarChart3,
  BookMarked,
  BookOpenCheck,
  CalendarDays,
  History,
  Layers,
  Moon,
  NotebookText,
  Plus,
  Search,
  Settings,
  Sun,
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
  | 'deck'
  | 'notebook'
  | 'stats'
  | 'settings'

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

function CountBadge({ count, label }: { count: number; label: string }) {
  return (
    <span
      aria-label={label}
      className="flex h-5 min-w-5 items-center justify-center rounded-full bg-highlight px-1.5 font-mono text-[10px] font-semibold text-on-highlight tabular-nums"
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
 * Polish: rows ease background/colour AND give a gentle press (scale) so a
 * tap feels physical; the active row's background eases when selection
 * moves. All of it is ease-out and switches off under reduced motion
 * (motion-reduce:*), per the design law.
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
  /* The drawer toggle flips between dark and the light family; from
     Premium it goes to dark (Premium itself is picked in Settings). */
  const dark = theme === 'dark'

  const rows: NavRow[] = [
    { key: 'new', label: 'New chat', icon: Plus, action: onNewChat, accent: true },
    { key: 'search', label: 'Search', icon: Search, action: onOpenPalette, hint: 'Ctrl+K' },
    { key: 'past', label: 'Past chats', icon: History, action: onOpenPastChats },
    { key: 'pyq', label: 'PYQ Practice', icon: BookOpenCheck, action: onOpenPyqPractice },
    { key: 'daily', label: 'Daily Challenge', icon: CalendarDays, action: onOpenDailyChallenge },
    { key: 'concepts', label: 'Concept sheet', icon: BookMarked, action: onOpenConceptSheet },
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
      'flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-ui transition-[background-color,color,transform] duration-state ease-out active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100',
      opts.isActive
        ? 'bg-raised font-medium text-foreground'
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
      <div className="flex flex-none flex-col gap-0.5 border-t border-border p-2">
        {renderRow({
          key: 'settings',
          label: 'Settings',
          icon: Settings,
          action: onOpenSettings,
        })}
        <button
          type="button"
          onClick={() => setTheme(dark ? 'light' : 'dark')}
          className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-ui text-ink-2 transition-[background-color,color,transform] duration-state ease-out hover:bg-raised hover:text-foreground active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100"
        >
          {dark ? (
            <Sun className="size-5 shrink-0" />
          ) : (
            <Moon className="size-5 shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate">
            {dark ? 'Switch to light theme' : 'Switch to dark theme'}
          </span>
        </button>
      </div>
    </>
  )
}
