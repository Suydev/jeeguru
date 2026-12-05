import { useEffect, useMemo, useState } from 'react'
import {
  BarChart3,
  FileText,
  Plus,
  Search,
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
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { searchNotes, type Passage } from '@/lib/api'

interface NoteHit {
  key: string
  file: string
  page: number
  text: string
  score?: number
}

function toHits(passages: Passage[]): NoteHit[] {
  const seen = new Set<string>()
  const hits: NoteHit[] = []

  for (const p of passages) {
    const key = `${p.file}|${p.page}|${p.text.slice(0, 80)}`
    if (seen.has(key)) continue
    seen.add(key)
    hits.push({
      key,
      file: p.file,
      page: p.page,
      text: p.text,
      score: p.score,
    })
  }

  return hits.slice(0, 6)
}

export function CommandPalette({
  open,
  onOpenChange,
  onNewChat,
  onOpenPastChats,
  onOpenStats,
  onOpenSettings,
  onAskFromPalette,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNewChat: () => void
  onOpenPastChats: () => void
  onOpenStats: () => void
  onOpenSettings: () => void
  onAskFromPalette?: (prompt: string) => void
}) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<NoteHit[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)

  const trimmed = query.trim()

  useEffect(() => {
    if (!open) {
      setQuery('')
      setHits([])
      setSearching(false)
      setSearchError(null)
      return
    }

    if (trimmed.length < 2) {
      setHits([])
      setSearching(false)
      setSearchError(null)
      return
    }

    const ctrl = new AbortController()
    const timer = window.setTimeout(() => {
      setSearching(true)
      setSearchError(null)

      void searchNotes(trimmed, 'notes', ctrl.signal)
        .then((res) => {
          setHits(toHits(res.passages))
          setSearching(false)
        })
        .catch(() => {
          if (!ctrl.signal.aborted) {
            setHits([])
            setSearchError('Search could not reach your notes right now.')
            setSearching(false)
          }
        })
    }, 220)

    return () => {
      ctrl.abort()
      window.clearTimeout(timer)
    }
  }, [open, trimmed])

  const run = (fn: () => void) => () => {
    onOpenChange(false)
    fn()
  }

  const askFromHit = (hit: NoteHit) => {
    const prompt = `Explain this note from ${hit.file}, page ${hit.page}: ${hit.text.slice(0, 420)}`
    onOpenChange(false)

    if (onAskFromPalette) {
      onAskFromPalette(prompt)
      return
    }

    void navigator.clipboard?.writeText(prompt)
    toast('Prompt copied from your notes', {
      description: `${hit.file} · p.${hit.page}`,
    })
  }

  const noteGroupLabel = useMemo(() => {
    if (trimmed.length < 2) return 'Your notes'
    if (searching) return 'Searching your notes'
    return `Your notes for “${trimmed}”`
  }, [searching, trimmed])

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Command palette"
      description="Search notes, chats and actions"
    >
      <Command shouldFilter={false}>
        <CommandInput
          value={query}
          onValueChange={setQuery}
          placeholder="Search notes, chats, actions…"
        />
        <CommandList>
          <CommandEmpty>
            {trimmed.length < 2
              ? 'Type two characters to search your indexed notes.'
              : searchError ?? 'No matching passages found in your notes.'}
          </CommandEmpty>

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

          <CommandGroup heading={noteGroupLabel}>
            {trimmed.length < 2 && (
              <CommandItem disabled>
                <Search /> Search real passages from the indexed corpus
              </CommandItem>
            )}

            {searching && (
              <CommandItem disabled>
                <Search /> Searching indexed pages…
              </CommandItem>
            )}

            {!searching &&
              hits.map((hit) => (
                <CommandItem
                  key={hit.key}
                  value={`${hit.file} ${hit.page} ${hit.text}`}
                  onSelect={() => askFromHit(hit)}
                >
                  <FileText />
                  <span className="min-w-0">
                    <span className="block truncate">
                      {hit.file} · p.{hit.page}
                    </span>
                    <span className="block truncate text-meta text-ink-3">
                      {hit.text}
                    </span>
                  </span>
                </CommandItem>
              ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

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
            Honest study numbers will appear after real attempts are recorded.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border border-border bg-panel p-4">
          <p className="text-ui text-ink-2">
            No attempt history has been recorded in the React app yet. jeerag
            will only show PYQ accuracy, marks lost, topic mastery, deck due and
            median time once those events exist.
          </p>
        </div>

        <div className="grid gap-2 text-meta text-ink-3">
          <p>What will count later:</p>
          <p>• Accuracy: attempted questions with a checked answer.</p>
          <p>• Mastery: a topic repeated correctly after a delay.</p>
          <p>• Deck due: real saved doubt cards only.</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [voiceOn, setVoiceOn] = useState(true)
  const [reduceMotion, setReduceMotion] = useState(false)

  useEffect(() => {
    document.documentElement.toggleAttribute('data-reduce-motion', reduceMotion)
  }, [reduceMotion])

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
                  Warm dark is the only jeerag theme.
                </p>
              </div>
              <Switch
                id="set-theme"
                checked
                disabled
                aria-label="Dark theme, only theme"
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="set-motion">Reduce motion</Label>
                <p className="text-meta text-ink-3">
                  Calms solution-step motion and shell transitions on this
                  device.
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
                <Label htmlFor="set-voice">Voice controls</Label>
                <p className="text-meta text-ink-3">
                  When voice playback is wired, this preference will hide or
                  show Listen actions.
                </p>
              </div>
              <Switch
                id="set-voice"
                checked={voiceOn}
                onCheckedChange={(checked) => {
                  setVoiceOn(checked)
                  toast(checked ? 'Voice controls on' : 'Voice controls off')
                }}
              />
            </div>

            <VoiceBeam active={false}>
              <div className="flex h-12 items-center rounded-lg border border-border-interactive bg-raised px-3 text-ui text-ink-3">
                Listen surface preview
              </div>
            </VoiceBeam>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
