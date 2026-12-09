import { BarChart3, BookMarked, History, Layers, Moon, MoreHorizontal, NotebookText, Settings, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export interface PhoneMoreProps {
  onOpenPastChats: () => void
  onOpenDeck: () => void
  deckDue?: number
  onOpenNotebook: () => void
  notebookCount?: number
  onOpenStats: () => void
  onOpenConceptSheet: () => void
  onOpenSettings?: () => void
}

/**
 * M5 — below md the top bar keeps four controls; the study actions that do
 * not fit (Past chats, Doubt Deck, Study stats, theme) live behind one 44px
 * "More" trigger instead of disappearing. Lazy-loaded from TopBar so the
 * menu primitive stays out of the entry chunk (shell JS budget).
 */
export default function PhoneMore({
  onOpenPastChats,
  onOpenDeck,
  deckDue,
  onOpenNotebook,
  notebookCount,
  onOpenStats,
  onOpenConceptSheet,
  onOpenSettings,
}: PhoneMoreProps) {
  const { theme, setTheme } = useTheme()
  const light = theme === 'light'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="More"
            className="relative text-ink-2 md:hidden"
            data-testid="topbar-more"
          />
        }
      >
        <MoreHorizontal />
        {deckDue ? (
          <span
            aria-hidden
            className="absolute top-1.5 right-1.5 size-2 rounded-full bg-highlight"
          />
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onClick={onOpenPastChats}>
          <History />
          Past chats
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenDeck}>
          <Layers />
          {deckDue ? `Doubt Deck · ${deckDue} due` : 'Doubt Deck'}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenNotebook}>
          <NotebookText />
          {notebookCount ? `Notebook · ${notebookCount} saved` : 'Notebook'}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenStats}>
          <BarChart3 />
          Study stats
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenConceptSheet}>
          <BookMarked />
          Concept sheet
        </DropdownMenuItem>
        {onOpenSettings ? (
          <DropdownMenuItem onClick={onOpenSettings} className="sm:hidden">
            <Settings />
            Settings
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => setTheme(light ? 'dark' : 'light')}>
          {light ? <Moon /> : <Sun />}
          {light ? 'Switch to dark theme' : 'Switch to light theme'}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
