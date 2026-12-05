import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { toast } from 'sonner'

import { Skeleton } from '@/components/ui/skeleton'
import { Toaster } from '@/components/ui/sonner'
import { Composer, type Mode, type Scope } from '@/components/shell/Composer'
import {
  DemoExchange,
  type DemoStage,
} from '@/components/shell/DemoExchange'
import { TopBar } from '@/components/shell/TopBar'

const PanelsMount = lazy(async () => {
  const m = await import('@/components/shell/PanelsMount')
  return { default: m.default }
})

const STARTERS = [
  { kind: 'Derive', prompt: 'Derive the time period of a conical pendulum' },
  { kind: 'Understand', prompt: 'Explain why static friction is self-adjusting' },
  { kind: 'Compare', prompt: 'Rolling vs sliding friction — when does each apply?' },
  { kind: 'Practise', prompt: 'Give me a JEE Advanced style problem on rotational mechanics' },
]

const STAGE_ORDER: DemoStage[] = ['searching', 'solving', 'composing', 'done']

// The fixture exchange carries the KaTeX renderer — lazy, so the shell
// chunk stays under budget and maths loads with the first answer
// (COMPONENT-LIBRARIES.md, conflict #1; the plan's Phase 4 rule).
const FixtureExchange = lazy(async () => {
  const m = await import('@/components/shell/Exchange')
  return { default: m.FixtureExchange }
})

function FixtureFallback() {
  return (
    <div className="mt-12 space-y-3" aria-hidden>
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-7 w-3/4" />
      <Skeleton className="h-px w-full" />
      <Skeleton className="h-4 w-56" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-16 w-2/3" />
    </div>
  )
}

export default function App() {
  const [panelsMounted, setPanelsMounted] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [pastChatsOpen, setPastChatsOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)

  // Overlay surfaces live in a lazy chunk; mount it on first use.
  const opener =
    (set: (open: boolean) => void) =>
    () => {
      setPanelsMounted(true)
      set(true)
    }
  const openPalette = opener(setPaletteOpen)
  const openPastChats = opener(setPastChatsOpen)
  const openStats = opener(setStatsOpen)
  const openSettings = opener(setSettingsOpen)
  const openSources = opener(setSourcesOpen)

  const [draft, setDraft] = useState('')
  const [mode, setMode] = useState<Mode>('adaptive')
  const [scope, setScope] = useState<Scope>('notes-pyq')
  const [demo, setDemo] = useState<{ question: string; stage: DemoStage } | null>(
    null,
  )
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPanelsMounted(true)
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout)
    },
    [],
  )

  const send = () => {
    const question = draft.trim()
    if (!question) return
    timers.current.forEach(clearTimeout)
    timers.current = []
    setDraft('')
    setDemo({ question, stage: 'searching' })
    STAGE_ORDER.slice(1).forEach((stage, i) => {
      timers.current.push(
        setTimeout(() => setDemo({ question, stage }), 950 * (i + 1)),
      )
    })
  }

  const newChat = () => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setDemo(null)
    setDraft('')
    toast('Started a new chat', {
      description: 'The previous chat was archived to Past chats.',
    })
  }

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <TopBar
        onNewChat={newChat}
        onOpenPalette={openPalette}
        onOpenPastChats={openPastChats}
        onOpenDeck={() =>
          toast('Doubt Deck arrives in Phase 3', {
            description: '3 cards due today in the full build.',
          })
        }
        onOpenStats={openStats}
        onOpenSettings={openSettings}
      />

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[800px] px-4 pt-10 pb-12 sm:px-6">
          {/* Welcome — DESIGN-DIRECTION §8: one screen, no slop. */}
          <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
            Your notes · Your teacher
          </p>
          <h1 className="mt-2 font-serif text-display font-semibold tracking-[-0.02em]">
            Ask your notes anything.
          </h1>
          <p className="mt-2 max-w-[62ch] text-ui text-ink-2">
            Every answer is taught from your own scanned notes and JEE papers —
            and shows you the exact page it came from.
          </p>
          <p className="mt-4 text-meta text-ink-3">
            Search your notes → Connect the concept → Verify on the page
          </p>

          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {STARTERS.map((s) => (
              <button
                key={s.kind}
                type="button"
                onClick={() => setDraft(s.prompt)}
                className="rounded-lg border border-border bg-panel p-3 text-left transition-colors duration-state hover:border-border-strong hover:bg-raised"
              >
                <span className="text-meta font-medium tracking-[0.08em] text-highlight uppercase">
                  {s.kind}
                </span>
                <span className="mt-1 block text-ui">{s.prompt}</span>
              </button>
            ))}
          </div>

          <Suspense fallback={<FixtureFallback />}>
            <FixtureExchange onOpenSources={openSources} />
          </Suspense>

          {demo && <DemoExchange question={demo.question} stage={demo.stage} />}
        </div>
      </main>

      <Composer
        value={draft}
        onValueChange={setDraft}
        mode={mode}
        onModeChange={setMode}
        scope={scope}
        onScopeChange={setScope}
        busy={demo !== null && demo.stage !== 'done'}
        onSend={send}
      />

      {panelsMounted && (
        <Suspense fallback={null}>
          <PanelsMount
            paletteOpen={paletteOpen}
            onPaletteChange={setPaletteOpen}
            pastChatsOpen={pastChatsOpen}
            onPastChatsChange={setPastChatsOpen}
            statsOpen={statsOpen}
            onStatsChange={setStatsOpen}
            settingsOpen={settingsOpen}
            onSettingsChange={setSettingsOpen}
            sourcesOpen={sourcesOpen}
            onSourcesChange={setSourcesOpen}
            onNewChat={newChat}
          />
        </Suspense>
      )}

      <Toaster
        position="bottom-center"
        style={
          {
            '--normal-bg': 'var(--bg-3)',
            '--normal-text': 'var(--text-1)',
            '--normal-border': 'var(--border-strong)',
          } as CSSProperties
        }
      />
    </div>
  )
}
