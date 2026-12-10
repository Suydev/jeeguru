/**
 * Test-only gate entry for the GlassSearch Command Palette (never part
 * of the app bundle). Mounts the real CommandPalette against fixture
 * handlers; the drive stubs /api/search, /api/diagrams and
 * /api/concept-sheets with fixture responses and records the requests.
 */
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'

import '@/index.css'
import { Button } from '@/components/ui/button'
import { CommandPalette } from '@/components/shell/Panels'
import { DiagramViewerProvider } from '@/lib/diagramViewer'

const starters = [
  { kind: 'Derive', prompt: 'Derive the time period of a simple pendulum' },
  { kind: 'Practise', prompt: 'Explain why static friction is self-adjusting' },
]

function Gate() {
  const [open, setOpen] = useState(false)
  const [seed, setSeed] = useState('')
  const [log, setLog] = useState<string[]>([])
  const note = (line: string) => setLog((prev) => [...prev, line])

  const openWith = (s: string) => {
    setSeed(s)
    setOpen(true)
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-3 p-4">
      <h1 className="text-lg font-semibold">Palette gate</h1>
      <p className="text-sm text-ink-2">
        A page of ordinary text under the palette, so the glass has
        something real to bend: torque, friction, rolling and rotation.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button data-testid="open-palette" onClick={() => openWith('')}>
          Open palette
        </Button>
        <Button data-testid="open-seeded" onClick={() => openWith('friction')}>
          Open seeded palette (draft: friction)
        </Button>
      </div>
      <output
        data-testid="rig-log"
        className="rounded-lg border border-border bg-panel p-3 font-mono text-xs whitespace-pre-wrap"
      >
        {log.length ? log.join('\n') : 'no events yet'}
      </output>

      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        initialQuery={seed}
        starters={starters}
        onNewChat={() => note('new-chat')}
        onOpenPastChats={() => note('past-chats')}
        onOpenDeck={() => note('deck')}
        onOpenNotebook={() => note('notebook')}
        onOpenStats={() => note('stats')}
        onOpenSettings={() => note('settings')}
        onOpenConceptSheet={() => note('concept-sheet')}
        onOpenPyqPractice={() => note('pyq')}
        onAskFromPalette={(prompt) => note(`ask: ${prompt}`)}
        onOpenPage={(file, page) => note(`page: ${file} p.${page}`)}
        onOpenConceptSheetFor={(t) => note(`sheet-for: ${t.file}`)}
      />
    </main>
  )
}

const theme = new URLSearchParams(location.search).get('theme') ?? 'dark'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider
      attribute="class"
      defaultTheme={theme}
      themes={['dark', 'light', 'scenery']}
      enableSystem={false}
    >
      <DiagramViewerProvider>
        <Gate />
      </DiagramViewerProvider>
    </ThemeProvider>
  </StrictMode>,
)
