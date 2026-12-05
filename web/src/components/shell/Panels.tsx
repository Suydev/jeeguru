import { useState } from 'react'
import {
  BarChart3,
  FileText,
  Plus,
  Settings,
} from 'lucide-react'
import { toast } from 'sonner'
import { VoiceBeam } from 'voice-glow'

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

/* ————— Command palette (cmdk via the registry `command`) ————— */

export function CommandPalette({
  open,
  onOpenChange,
  onNewChat,
  onOpenPastChats,
  onOpenStats,
  onOpenSettings,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNewChat: () => void
  onOpenPastChats: () => void
  onOpenStats: () => void
  onOpenSettings: () => void
}) {
  const run = (fn: () => void) => () => {
    onOpenChange(false)
    fn()
  }
  const noteSearch = (name: string) =>
    run(() => toast('Search arrives in Phase 3', { description: name }))()

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Command palette"
      description="Search notes, chats and actions"
    >
      <Command>
        <CommandInput placeholder="Search notes, chats, actions…" />
        <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup heading="Actions">
          <CommandItem onSelect={run(onNewChat)}>
            <Plus /> New chat
          </CommandItem>
          <CommandItem onSelect={run(onOpenPastChats)}>
            <FileText /> Past chats
          </CommandItem>
          <CommandItem onSelect={run(onOpenStats)}>
            <BarChart3 /> Study stats
          </CommandItem>
          <CommandItem onSelect={run(onOpenSettings)}>
            <Settings /> Settings
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Your notes">
          <CommandItem onSelect={() => noteSearch('11 FRICTION NOTES T25J1')}>
            <FileText /> 11 FRICTION NOTES T25J1
          </CommandItem>
          <CommandItem
            onSelect={() => noteSearch('20 ROTATION — ROLLING AND SLIPPING')}
          >
            <FileText /> 20 ROTATION — ROLLING AND SLIPPING
          </CommandItem>
          <CommandItem
            onSelect={() => noteSearch('21 ANGULAR MOMENTUM AND 3D ROTATION')}
          >
            <FileText /> 21 ANGULAR MOMENTUM AND 3D ROTATION
          </CommandItem>
        </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

/* ————— Past chats (Sheet) ————— */

export function PastChatsSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[86vw] sm:max-w-sm">
        <SheetHeader>
          <SheetTitle>Past chats</SheetTitle>
          <SheetDescription>
            Conversations are kept on this device.
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          <p className="text-ui text-ink-2">
            No past chats yet. When you start a new chat, the previous one is
            archived here — title, date and length — and restores exactly as
            it was.
          </p>
          <div className="mt-6 space-y-3" aria-hidden>
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-4/5" />
            <Skeleton className="h-12 w-3/5" />
          </div>
          <p className="mt-3 text-meta text-ink-3">
            Preview of the archived-chat rows (Phase 3 wires the real store).
          </p>
        </div>
      </SheetContent>
    </Sheet>
  )
}

/* ————— Study stats (Dialog) ————— */

const STAT_TILES = [
  'PYQ accuracy',
  'Marks lost',
  'Topic mastery',
  'Deck due today',
  'Median time / PYQ',
]

export function StatsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Study stats</DialogTitle>
          <DialogDescription>
            One coach sentence and five numbers — nothing vanity, nothing
            invented.
          </DialogDescription>
        </DialogHeader>
        <p className="text-ui text-ink-2">
          Stats light up with your first attempts. Accuracy is always shown
          with its attempted count, and mastery only counts a topic once a
          delayed re-test proves it stuck.
        </p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {STAT_TILES.map((label) => (
            <div
              key={label}
              className="rounded-lg border border-border bg-panel p-3"
            >
              <Skeleton className="h-6 w-14" />
              <p className="mt-2 text-meta text-ink-2">{label}</p>
            </div>
          ))}
        </div>
        <p className="text-meta text-ink-3">
          Shell preview — the real numbers arrive in Phase 3.
        </p>
      </DialogContent>
    </Dialog>
  )
}

/* ————— Settings (Dialog + Tabs + Switch) ————— */

export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [voiceOn, setVoiceOn] = useState(true)
  const [reduceMotion, setReduceMotion] = useState(false)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            Preferences live on this device.
          </DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="general">
          <TabsList>
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="voice">Voice</TabsTrigger>
          </TabsList>

          <TabsContent value="general" className="space-y-5 pt-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="set-theme">Theme</Label>
                <p className="text-meta text-ink-3">
                  Warm dark — the only theme jeerag ships.
                </p>
              </div>
              <Switch id="set-theme" checked disabled aria-label="Dark theme (only theme)" />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="set-motion">Reduce motion</Label>
                <p className="text-meta text-ink-3">
                  Calms the pipeline states and panel transitions.
                </p>
              </div>
              <Switch
                id="set-motion"
                checked={reduceMotion}
                onCheckedChange={setReduceMotion}
              />
            </div>
          </TabsContent>

          <TabsContent value="voice" className="space-y-5 pt-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="set-voice">Voice (Listen)</Label>
                <p className="text-meta text-ink-3">
                  Indian English neural voice, from jeerag's own backend.
                  When off, Listen buttons hide everywhere.
                </p>
              </div>
              <Switch
                id="set-voice"
                checked={voiceOn}
                onCheckedChange={(checked) => {
                  setVoiceOn(checked)
                  toast(checked ? 'Voice on' : 'Voice off', {
                    description: checked
                      ? 'Listen buttons are visible on answers.'
                      : 'Listen buttons are now hidden.',
                  })
                }}
              />
            </div>
            <div>
              <p className="mb-2 text-meta text-ink-3">
                Listen surface preview (voice-glow — inactive in the shell;
                it lights up with real playback in Phase 3):
              </p>
              <VoiceBeam active={false}>
                <div className="flex h-12 items-center rounded-lg border border-border-interactive bg-raised px-3 text-ui text-ink-3">
                  Listen to this answer
                </div>
              </VoiceBeam>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
