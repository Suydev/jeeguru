import {
  CommandPalette,
  PastChatsSheet,
  SettingsDialog,
  SourcesDrawer,
  StatsDialog,
} from '@/components/shell/Panels'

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
  onNewChat: () => void
}

/**
 * All overlay surfaces in one lazy chunk: dialogs, the palette, the sheet
 * and the drawer are on-demand UI, so none of their code (cmdk, Base UI
 * overlays, img-fx, voice-glow) rides in the shell chunk. App mounts this
 * on the first open request.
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
      />
      <StatsDialog open={props.statsOpen} onOpenChange={props.onStatsChange} />
      <SettingsDialog
        open={props.settingsOpen}
        onOpenChange={props.onSettingsChange}
      />
      <SourcesDrawer
        open={props.sourcesOpen}
        onOpenChange={props.onSourcesChange}
      />
    </>
  )
}
