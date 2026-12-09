import {
  BarChart3,
  BookMarked,
  BookOpenCheck,
  CalendarDays,
  Layers,
  Moon,
  MoreHorizontal,
  NotebookText,
  Plus,
  Search,
  Settings,
  Sun,
} from 'lucide-react'
import { useTheme } from 'next-themes'
import { Suspense, lazy } from 'react'

import { Button } from '@/components/ui/button'
import { AccountSlot } from '@/components/account/AccountSlot'

const PhoneMoreMenu = lazy(() => import('./PhoneMore'))

/** Same look as the real trigger while its chunk loads (no layout shift). */
function PhoneMoreFallback() {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="More"
      className="text-ink-2 md:hidden"
      data-testid="topbar-more"
    >
      <MoreHorizontal />
    </Button>
  )
}

export interface TopBarProps {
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

/**
 * #38 — top-bar theme toggle. Desktop only (M5 keeps the phone bar lean);
 * on phones the Settings segment is the path. Label names the action, not
 * the current state, so screen readers hear what pressing will do.
 */
function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const light = theme === 'light'
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={() => setTheme(light ? 'dark' : 'light')}
      aria-label={light ? 'Switch to dark theme' : 'Switch to light theme'}
      aria-pressed={light}
      className="hidden text-ink-2 md:inline-flex"
      data-testid="theme-toggle"
    >
      {light ? <Moon /> : <Sun />}
    </Button>
  )
}

/**
 * 52px opaque top bar (DESIGN-DIRECTION §2): flat accent-square mark,
 * New chat as the one accent-adjacent action.
 * No blur, no glass.
 */
export function TopBar({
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
}: TopBarProps) {
  return (
    <header className="flex h-[52px] flex-none items-center gap-1 border-b border-border bg-panel px-2 sm:gap-1.5 sm:px-4 [&_button]:min-h-11 [&_button]:min-w-11">
      <div className="flex items-center gap-2.5">
        <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
        <span className="hidden text-ui font-semibold tracking-tight sm:inline">
          jeerag
        </span>
      </div>

      <div className="flex-1" />

      <Button
        variant="ghost"
        size="sm"
        onClick={onNewChat}
        className="hidden text-highlight hover:text-highlight-hover sm:inline-flex"
      >
        <Plus data-icon="inline-start" />
        New chat
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onNewChat}
        aria-label="New chat"
        className="text-highlight sm:hidden"
      >
        <Plus />
      </Button>

      <Button
        variant="ghost"
        size="sm"
        onClick={onOpenPastChats}
        className="hidden text-ink-2 md:inline-flex"
      >
        Past chats
      </Button>

      <Button
        variant="ghost"
        size="sm"
        onClick={onOpenPyqPractice}
        className="hidden text-highlight md:inline-flex"
      >
        <BookOpenCheck data-icon="inline-start" />
        PYQ Practice
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenPyqPractice}
        aria-label="PYQ Practice"
        className="text-highlight md:hidden"
      >
        <BookOpenCheck />
      </Button>

      <Button
        variant="ghost"
        size="sm"
        onClick={onOpenDailyChallenge}
        className="hidden text-highlight md:inline-flex"
      >
        <CalendarDays data-icon="inline-start" />
        Daily Challenge
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenDailyChallenge}
        aria-label="Daily Challenge"
        className="text-highlight md:hidden"
      >
        <CalendarDays />
      </Button>

      <Button
        variant="ghost"
        size="sm"
        onClick={onOpenConceptSheet}
        className="hidden text-ink-2 lg:inline-flex"
      >
        <BookMarked data-icon="inline-start" />
        Concept sheet
      </Button>

      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenPalette}
        aria-label="Search and commands (Ctrl+K)"
        className="text-ink-2"
      >
        <Search />
      </Button>

      {/* M5 — below md the bar keeps four controls; the study actions that
          do not fit live here instead of disappearing (one 44px trigger). */}
      <Suspense fallback={<PhoneMoreFallback />}>
        <PhoneMoreMenu
          onOpenPastChats={onOpenPastChats}
          onOpenDeck={onOpenDeck}
          deckDue={deckDue}
          onOpenNotebook={onOpenNotebook}
          notebookCount={notebookCount}
          onOpenStats={onOpenStats}
          onOpenConceptSheet={onOpenConceptSheet}
          onOpenSettings={onOpenSettings}
        />
      </Suspense>

      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenDeck}
        aria-label={deckDue ? `Doubt Deck, ${deckDue} due` : 'Doubt Deck'}
        className="relative hidden text-ink-2 sm:inline-flex"
      >
        <Layers />
        {deckDue ? (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-highlight px-1 font-mono text-[10px] font-semibold text-on-highlight tabular-nums">
            {deckDue}
          </span>
        ) : null}
      </Button>

      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenNotebook}
        aria-label={notebookCount ? `Notebook, ${notebookCount} saved` : 'Notebook'}
        className="relative hidden text-ink-2 sm:inline-flex"
      >
        <NotebookText />
        {notebookCount ? (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-highlight px-1 font-mono text-[10px] font-semibold text-on-highlight tabular-nums">
            {notebookCount}
          </span>
        ) : null}
      </Button>

      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenStats}
        aria-label="Study stats"
        className="hidden text-ink-2 sm:inline-flex"
      >
        <BarChart3 />
      </Button>

      <ThemeToggle />

      {/* Below sm the gear folds into the More menu (bar space); from sm up
          it keeps its own button. */}
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenSettings}
        aria-label="Settings"
        className="hidden text-ink-2 sm:inline-flex"
      >
        <Settings />
      </Button>

      {/* TRACK-8 account slot: session state / login entry / menu */}
      <AccountSlot />
    </header>
  )
}
