import { useEffect, useMemo, useState } from 'react'
import {
  BarChart3,
  FileText,
  Layers,
  Plus,
  Search,
  Settings,
  BookOpenCheck,
} from 'lucide-react'
import { toast } from 'sonner'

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
import { QuestionText } from '@/components/question/QuestionText'
import { searchNotes, searchPyqBank, type Passage, type PyqBankQuestion } from '@/lib/api'
import { readableSource } from '@/lib/sourceText'
import { setVoiceEnabled, voiceEnabled } from '@/lib/tts'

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
  onOpenDeck,
  onOpenStats,
  onOpenSettings,
  onAskFromPalette,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNewChat: () => void
  onOpenPastChats: () => void
  onOpenDeck: () => void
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
            setSearchError('Source search is unavailable right now.')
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
    toast('Source text copied', {
      description: `${hit.file} · p.${hit.page}`,
    })
  }

  const noteGroupLabel = useMemo(() => {
    if (trimmed.length < 2) return 'Sources'
    if (searching) return 'Searching sources'
    return `Sources for “${trimmed}”`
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
              : searchError ?? 'No matching source passages found.'}
          </CommandEmpty>

          <CommandGroup heading="Actions">
            <CommandItem onSelect={run(onNewChat)}>
              <Plus /> New chat
            </CommandItem>
            <CommandItem onSelect={run(onOpenPastChats)}>
              <FileText /> Past chats
            </CommandItem>
            <CommandItem onSelect={run(onOpenDeck)}>
              <Layers /> Doubt Deck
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
                      {readableSource(hit.text).text}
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


export function PyqPracticeDialog({
  open,
  onOpenChange,
  onAsk,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAsk: (question: string, walkAfterAnswer: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PyqBankQuestion[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults([])
      setError(null)
      return
    }
    const ctrl = new AbortController()
    const timer = window.setTimeout(async () => {
      setSearching(true)
      setError(null)
      try {
        const rows = await searchPyqBank(query, ctrl.signal)
        setResults(rows)
      } catch (err) {
        if (!ctrl.signal.aborted) setError('PYQ search is unavailable right now.')
      } finally {
        if (!ctrl.signal.aborted) setSearching(false)
      }
    }, 220)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [open, query])

  const start = (text: string, walkAfterAnswer: boolean) => {
    onOpenChange(false)
    onAsk(text, walkAfterAnswer)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookOpenCheck className="size-4 text-highlight" /> PYQ Practice
          </DialogTitle>
          <DialogDescription>
            Find a past-paper question, then solve it or open a guided walk.
          </DialogDescription>
        </DialogHeader>

        <label className="block">
          <span className="sr-only">Search past-paper questions</span>
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search a topic, for example rotational mechanics"
            className="h-10 w-full rounded-lg border border-input bg-raised px-3 text-ui text-foreground outline-none transition-colors duration-state placeholder:text-ink-3 focus:border-highlight focus:ring-2 focus:ring-highlight/20"
          />
        </label>

        {query.trim().length < 2 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {['Rotational mechanics', 'Electrostatics', 'Thermodynamics', 'Calculus'].map((topic) => (
              <button
                key={topic}
                type="button"
                onClick={() => setQuery(topic)}
                className="rounded-lg border border-border bg-panel p-3 text-left text-ui text-ink-2 transition-colors duration-state hover:border-border-strong hover:text-foreground"
              >
                {topic}
              </button>
            ))}
          </div>
        )}

        <div aria-live="polite" className="space-y-3">
          {searching && <p className="text-ui text-ink-3">Searching past papers…</p>}
          {error && <p className="text-ui text-error">{error}</p>}
          {!searching && !error && query.trim().length >= 2 && results.length === 0 && (
            <p className="text-ui text-ink-3">No PYQs matched this search.</p>
          )}
          {results.map((q) => {
            const stem = (q.stem_text ?? '').trim()
            const options = Array.isArray(q.options) ? q.options : []
            const askText = options.length
              ? `${stem}\nOptions: ${options.map((o) => `(${o.id}) ${o.text}`).join('  ')}`
              : stem
            const meta = [q.paper_title, q.chapter, q.topic]
              .filter((x): x is string => Boolean(x && x.trim()))
              .join(' · ')
            return (
              <div key={q.qid} className="rounded-xl border border-border bg-panel p-4">
                <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
                  {meta}
                </p>
                <div
                  data-question-stem
                  className="mt-2 max-h-[40dvh] overflow-y-auto rounded-lg border border-border bg-raised p-3 text-ui text-ink-2"
                >
                  <QuestionText text={q.stem_html || stem} />
                </div>
                {options.length > 0 && (
                  <ul className="mt-2 space-y-1.5 text-ui text-ink-2">
                    {options.map((o) => (
                      <li
                        key={o.id}
                        data-question-option
                        className="flex gap-2 rounded-lg border border-border bg-raised px-3 py-2"
                      >
                        <span className="font-medium text-ink-3">({o.id})</span>
                        <QuestionText text={o.html || o.text} className="flex-1" />
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => start(askText, true)}
                    className="h-8 rounded-lg bg-highlight px-3 text-ui font-medium text-on-highlight transition-colors duration-state hover:bg-highlight-hover"
                  >
                    Walk me through it
                  </button>
                  <button
                    type="button"
                    onClick={() => start(askText, false)}
                    className="h-8 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
                  >
                    Ask for a solution
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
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
  const [voiceOn, setVoiceOn] = useState(voiceEnabled)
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
                  Show or hide Listen actions for generated answers.
                </p>
              </div>
              <Switch
                id="set-voice"
                checked={voiceOn}
                onCheckedChange={(checked) => {
                  setVoiceOn(checked)
                  setVoiceEnabled(checked)
                  toast(checked ? 'Listen shown on answers' : 'Listen hidden on answers')
                }}
              />
            </div>

          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
