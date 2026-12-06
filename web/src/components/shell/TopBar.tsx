import { BarChart3, BookOpenCheck, Layers, Plus, Search, Settings } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { AccountSlot } from '@/components/account/AccountSlot'
import { useCorpusStats } from '@/lib/useCorpusStats'

export interface TopBarProps {
  onNewChat: () => void
  onOpenPalette: () => void
  onOpenPastChats: () => void
  onOpenPyqPractice: () => void
  onOpenDeck: () => void
  deckDue?: number
  onOpenStats: () => void
  onOpenSettings: () => void
}

const nf = new Intl.NumberFormat('en-IN')

function CorpusPill() {
  const { status, stats } = useCorpusStats()

  // Loading and unavailable both render nothing: an empty slot is honest,
  // a skeleton or a remembered number is not.
  if (status !== 'ready' || !stats) return null

  return (
    <span
      className="ml-1 hidden items-center rounded-full border border-border bg-raised px-2.5 py-1 font-mono text-meta text-ink-2 tabular-nums lg:inline-flex"
      title="Indexed on this device"
    >
      {nf.format(stats.files)} PDFs · {nf.format(stats.pages)} pages ·{' '}
      {nf.format(stats.diagrams)} diagrams
    </span>
  )
}

/**
 * 52px opaque top bar (DESIGN-DIRECTION §2): flat accent-square mark,
 * counts-only index pill, New chat as the one accent-adjacent action.
 * No blur, no glass.
 */
export function TopBar({
  onNewChat,
  onOpenPalette,
  onOpenPastChats,
  onOpenPyqPractice,
  onOpenDeck,
  deckDue,
  onOpenStats,
  onOpenSettings,
}: TopBarProps) {
  return (
    <header className="flex h-[52px] flex-none items-center gap-2 border-b border-border bg-panel px-3 sm:gap-3 sm:px-4">
      <div className="flex items-center gap-2.5">
        <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
        <span className="text-ui font-semibold tracking-tight">
          JEE Notes RAG
        </span>
      </div>

      <CorpusPill />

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
        size="icon-sm"
        onClick={onOpenPalette}
        aria-label="Search and commands (Ctrl+K)"
        className="text-ink-2"
      >
        <Search />
      </Button>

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
        onClick={onOpenStats}
        aria-label="Study stats"
        className="hidden text-ink-2 sm:inline-flex"
      >
        <BarChart3 />
      </Button>

      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenSettings}
        aria-label="Settings"
        className="text-ink-2"
      >
        <Settings />
      </Button>

      {/* TRACK-8 account slot: session state / login entry / menu */}
      <AccountSlot />
    </header>
  )
}
