import {
  CommandPalette,
  SettingsDialog,
  StatsDialog,
} from '@/components/shell/Panels'
import { PastChatsSheet } from '@/components/shell/PastChatsSheet'
import { SourcesPanel } from '@/components/shell/SourcesPanel'
import type { ChatContext } from '@/lib/api'
import type { Citation } from '@/lib/answerPipeline'
import type { ChatSummary } from '@/lib/chatStore'

export interface PanelsMountProps {
  paletteOpen: boolean
  onPaletteChange: (open: boolean) => void
  pastChatsOpen: boolean
  onPastChatsChange: (open: boolean) => void
  statsOpen: boolean
  onStatsChange: (open: boolean) => void
  settingsOpen: boolean
  onSettingsChange: (open: boolean) => void
  sourcesOpen: boolean
  onSourcesChange: (open: boolean) => void
  sourcesCtx: ChatContext | null
  sourcesCitations: Citation[]
  sourcesOpenedKeys: string[]
  sourcesFocusKey: string | null
  onMarkChecked: (key: string) => void
  onNewChat: () => void
  chats: ChatSummary[]
  activeChatId: string
  chatsEvicted: number
  chatStorageAvailable: boolean
  onOpenChat: (id: string) => void
  onDeleteChat: (id: string) => void
  onClearChats: () => void
}

/**
 * All overlay surfaces in one lazy chunk: dialogs, the palette, the
 * sheet and the sources panel are on-demand UI, so none of their code
 * rides in the shell chunk. App mounts this on the first open request.
 */
export default function PanelsMount(props: PanelsMountProps) {
  return (
    <>
      <CommandPalette
        open={props.paletteOpen}
        onOpenChange={props.onPaletteChange}
        onNewChat={props.onNewChat}
        onOpenPastChats={() => props.onPastChatsChange(true)}
        onOpenStats={() => props.onStatsChange(true)}
        onOpenSettings={() => props.onSettingsChange(true)}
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
        onClearAll={props.onClearChats}
      />
      <StatsDialog open={props.statsOpen} onOpenChange={props.onStatsChange} />
      <SettingsDialog
        open={props.settingsOpen}
        onOpenChange={props.onSettingsChange}
      />
      <SourcesPanel
        open={props.sourcesOpen}
        onOpenChange={props.onSourcesChange}
        ctx={props.sourcesCtx}
        citations={props.sourcesCitations}
        openedKeys={props.sourcesOpenedKeys}
        focusKey={props.sourcesFocusKey}
        onMarkChecked={props.onMarkChecked}
      />
    </>
  )
}
