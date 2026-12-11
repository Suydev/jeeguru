import { MissedConceptsPanel } from '@/components/missed/MissedConceptsPanel'
import { DailyChallengeDialog } from '@/components/daily/DailyChallengeDialog'
import type { ConceptSheetTarget } from '@/components/shell/ConceptSheetDialog'
import { CommandPalette, PyqPracticeDialog } from '@/components/shell/Panels'
import { PastChatsSheet } from '@/components/shell/PastChatsSheet'
import { ActivityDot } from '@/components/studio/ActivityDot'
import { SourcesPanel } from '@/components/shell/SourcesPanel'
import type { ChatContext } from '@/lib/api'
import type { Citation } from '@/lib/answerPipeline'
import type { ChatSummary } from '@/lib/chatStore'
import type { MoreLikeThisQueue } from '@/lib/moreLikeThis'

export interface PanelsMountProps {
  paletteOpen: boolean
  onPaletteChange: (open: boolean) => void
  pastChatsOpen: boolean
  pyqPracticeOpen: boolean
  dailyChallengeOpen: boolean
  moreLikeThisQueue: MoreLikeThisQueue | null
  onPyqPracticeChange: (open: boolean) => void
  onDailyChallengeChange: (open: boolean) => void
  conceptSheetOpen: boolean
  onConceptSheetChange: (open: boolean) => void
  onAskPyq: (question: string, walkAfterAnswer: boolean) => void
  onStartDrill: (chapter: import('@/lib/api').PyqChapterMeta) => void
  onAttemptPyq?: (
    qids: string[],
    startIndex: number,
    title?: string,
    options?: { autoStartTimer?: boolean },
  ) => void
  onPastChatsChange: (open: boolean) => void
  statsOpen: boolean
  onStatsChange: (open: boolean) => void
  studioOpen: boolean
  onStudioChange: (open: boolean) => void
  accountId: string | null
  deckOpen: boolean
  onDeckChange: (open: boolean) => void
  notebookOpen: boolean
  onNotebookChange: (open: boolean) => void
  missedConceptsOpen: boolean
  onMissedConceptsChange: (open: boolean) => void
  /** Notebook reopen: open the concept-sheet dialog at this chapter. */
  onOpenConceptSheetAt?: (chapter: string) => void
  /** Notebook reopen: open a saved page/passage without a sources context. */
  onOpenNotebookPage?: (file: string, page: number, excerpt?: string) => void
  /** Notebook reopen passes through here to the dialog as a chapter request. */
  conceptSheetChapter?: string | null
  onConceptSheetChapterConsumed?: () => void
  /** A chapter another surface asked the concept sheets to open at. */
  conceptSheetTarget?: ConceptSheetTarget | null
  /** Open a concept sheet's cited page in the page viewer. */
  onOpenSheetPage?: (file: string, page: number) => void
  /** Start the chapter drill for a concept note's bank chapter. */
  onPracticeChapter?: (bankChapter: string, bankSubject: string) => void
  /** Palette / PYQ browse asked for a chapter's concept notes. */
  onOpenConceptSheetFor?: (target: ConceptSheetTarget) => void
  /** Palette: open the saved Concepts page / jump to a marked concept. */
  onOpenConcepts?: () => void
  onOpenConceptFromSaved?: (
    mark: import('@/lib/conceptMemoryStore').ConceptMemoryMark,
  ) => void
  settingsOpen: boolean
  onSettingsChange: (open: boolean) => void
  sourcesOpen: boolean
  onSourcesChange: (open: boolean) => void
  sourcesCtx: ChatContext | null
  sourcesCitations: Citation[]
  sourcesOpenedKeys: string[]
  sourcesFocusKey: string | null
  onMarkChecked: (key: string) => void
  onOpenPage: (file: string, page: number, excerpt?: string) => void
  onNewChat: () => void
  onAskFromPalette?: (prompt: string) => void
  /** #15 — a palette note hit opens its cited page in the page viewer. */
  onOpenPageFromPalette?: (file: string, page: number, excerpt: string) => void
  /** #40 — prefill the palette (figures button sends the draft). */
  paletteQuery?: string
  /** #14 — welcome starters offered in the palette. */
  starters?: { kind: string; prompt: string }[]
  chats: ChatSummary[]
  activeChatId: string
  chatsEvicted: number
  chatStorageAvailable: boolean
  onOpenChat: (id: string) => void
  onDeleteChat: (id: string) => void
  onDownloadChat: (id: string) => void
  onClearChats: () => void
}

/**
 * Remaining overlay surfaces in one lazy chunk: palette, PYQ practice,
 * daily challenge, Past Chats, Missed Concepts and Sources. Settings,
 * Stats, Doubt Deck, Notebook, Concept Sheets and Studio are pages in
 * the main area now (AuthenticatedApp), not floating windows.
 */
export default function PanelsMount(props: PanelsMountProps) {
  return (
    <>
      <CommandPalette
        open={props.paletteOpen}
        onOpenChange={props.onPaletteChange}
        onNewChat={props.onNewChat}
        onOpenPastChats={() => props.onPastChatsChange(true)}
        onOpenDeck={() => props.onDeckChange(true)}
        onOpenNotebook={() => props.onNotebookChange(true)}
        onOpenStats={() => props.onStatsChange(true)}
        onOpenSettings={() => props.onSettingsChange(true)}
        onOpenConceptSheet={() => props.onConceptSheetChange(true)}
        onOpenPyqPractice={() => props.onPyqPracticeChange(true)}
        starters={props.starters}
        onAskFromPalette={props.onAskFromPalette}
        initialQuery={props.paletteQuery}
        onOpenPage={props.onOpenPageFromPalette}
        onOpenConceptSheetFor={props.onOpenConceptSheetFor}
        onOpenConcepts={props.onOpenConcepts}
        onOpenConceptFromSaved={props.onOpenConceptFromSaved}
        onOpenChat={props.onOpenChat}
      />

      <PyqPracticeDialog
        open={props.pyqPracticeOpen}
        queue={props.moreLikeThisQueue}
        onOpenChange={props.onPyqPracticeChange}
        onAsk={props.onAskPyq}
        onStartDrill={props.onStartDrill}
        onAttempt={props.onAttemptPyq}
        onOpenChapterNote={
          props.onOpenConceptSheetFor
            ? (chapter) =>
                props.onOpenConceptSheetFor!({
                  bankChapter: chapter.name,
                  bankSubject: chapter.subject,
                })
            : undefined
        }
      />

      <DailyChallengeDialog
        open={props.dailyChallengeOpen}
        onOpenChange={props.onDailyChallengeChange}
      />


      <PastChatsSheet
        open={props.pastChatsOpen}
        onOpenChange={props.onPastChatsChange}
        chats={props.chats}
        activeId={props.activeChatId}
        evictedCount={props.chatsEvicted}
        storageAvailable={props.chatStorageAvailable}
        onOpenChat={props.onOpenChat}
        onDeleteChat={props.onDeleteChat}
        onDownloadChat={props.onDownloadChat}
        onClearAll={props.onClearChats}
      />


      {/* Background activity dot: shows a Studio job working even
          while the panel is closed; tap for the live feed. */}
      <ActivityDot
        accountId={props.accountId}
        onOpenStudio={() => props.onStudioChange(true)}
      />




      <MissedConceptsPanel
        open={props.missedConceptsOpen}
        onOpenChange={props.onMissedConceptsChange}
        onOpenPage={props.onOpenPage}
        onAttemptPyq={props.onAttemptPyq}
        onOpenPractice={() => props.onPyqPracticeChange(true)}
      />


      <SourcesPanel
        open={props.sourcesOpen}
        onOpenChange={props.onSourcesChange}
        ctx={props.sourcesCtx}
        citations={props.sourcesCitations}
        openedKeys={props.sourcesOpenedKeys}
        focusKey={props.sourcesFocusKey}
        onMarkChecked={props.onMarkChecked}
        onOpenPage={props.onOpenPage}
      />
    </>
  )
}
