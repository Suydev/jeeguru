/**
 * Test-only gate entry for OS-2 (never part of the app bundle).
 * Mounts the real shared Dialog (normal + ConceptSheet-style fullscreen),
 * the real PastChatsSheet (glass alert + slide-to-clear) and the real
 * SourcesPanel, all against fixture data, so the presentation motion and
 * the scroll-edge system can be driven and screenshotted per theme.
 */
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'

import '@/index.css'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { PastChatsSheet } from '@/components/shell/PastChatsSheet'
import { SourcesPanel } from '@/components/shell/SourcesPanel'
import type { ChatSummary } from '@/lib/chatStore'
import type { ChatContext } from '@/lib/api'
import type { Citation } from '@/lib/answerPipeline'

const now = Date.now()
const fixtureChats: ChatSummary[] = Array.from({ length: 14 }, (_, i) => ({
  id: `rig-chat-${i + 1}`,
  title:
    i === 0
      ? 'Why does a rolling wheel not slip?'
      : `Rotational mechanics doubt ${i + 1} — torque and angular momentum`,
  createdAt: now - (i + 2) * 3_600_000,
  updatedAt: now - (i + 1) * 3_600_000,
  exchangeCount: 2 + i,
  settingsLabel: 'Adaptive · Notes + PYQ',
}))

const passages = Array.from({ length: 12 }, (_, i) => ({
  file: 'Rotational Mechanics notes.pdf',
  page: 21 + i,
  topic: 'Rotational mechanics',
  subject: 'Physics',
  text: `Rolling without slipping means the contact point is instantaneously at rest: v = ωR for the centre of mass motion, passage ${i + 1}. The friction in pure rolling is static and may act in either direction depending on the applied forces; it does no work because the point of application does not move. When an external torque acts about the centre, friction adjusts so that the no-slip condition keeps holding, and the angular acceleration follows from the equations of motion taken together.`,
  score: 0.9 - i * 0.03,
}))

const citations: Citation[] = passages.map((p, i) => ({
  n: i + 1,
  file: p.file,
  page: p.page,
  key: `${p.file}|${p.page}`,
}))

const ctx: ChatContext = {
  passages,
  diagrams: [],
  pyq: [],
  evidence: { label: 'Strong', grades: [] },
  method: 'rig',
  query_variants: [],
  elapsed_ms: 1200,
  loops: 1,
  mode: 'Adaptive',
  kind: null,
}

function Gate() {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [fullOpen, setFullOpen] = useState(false)
  const [chatsOpen, setChatsOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [chats, setChats] = useState(fixtureChats)
  const [log, setLog] = useState<string[]>([])

  const note = (line: string) => setLog((prev) => [...prev, line])

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-3 p-4">
      <h1 className="text-lg font-semibold">OS-2 gate</h1>
      <div className="flex flex-wrap gap-2">
        <Button data-testid="open-dialog" onClick={() => setDialogOpen(true)}>
          Open dialog
        </Button>
        <Button data-testid="open-full" onClick={() => setFullOpen(true)}>
          Open fullscreen dialog
        </Button>
        <Button data-testid="open-chats" onClick={() => setChatsOpen(true)}>
          Open past chats
        </Button>
        <Button data-testid="open-sources" onClick={() => setSourcesOpen(true)}>
          Open sources
        </Button>
      </div>
      <output
        data-testid="rig-log"
        className="rounded-lg border border-border bg-panel p-3 font-mono text-xs whitespace-pre-wrap"
      >
        {log.length ? log.join('\n') : 'no events yet'}
      </output>
      <p data-testid="chat-count">chats: {chats.length}</p>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save this card?</DialogTitle>
            <DialogDescription>
              A plain shared dialog: solid panel, glass-system presentation.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => setDialogOpen(false)}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={fullOpen} onOpenChange={setFullOpen}>
        <DialogContent
          data-concept-fullscreen="true"
          className="!top-0 !left-0 !h-dvh !max-h-dvh !w-screen !max-w-none !translate-x-0 !translate-y-0 !rounded-none"
        >
          <DialogHeader>
            <DialogTitle>Concept sheet — fullscreen</DialogTitle>
            <DialogDescription>
              The same primitive at full screen size, as ConceptSheetDialog
              uses it.
            </DialogDescription>
          </DialogHeader>
          <Button
            className="w-fit"
            onClick={() => setFullOpen(false)}
            data-testid="close-full"
          >
            Close
          </Button>
        </DialogContent>
      </Dialog>

      <PastChatsSheet
        open={chatsOpen}
        onOpenChange={setChatsOpen}
        chats={chats}
        activeId="rig-chat-1"
        evictedCount={0}
        storageAvailable
        onOpenChat={(id) => note(`open ${id}`)}
        onDeleteChat={(id) => {
          note(`delete ${id}`)
          setChats((prev) => prev.filter((c) => c.id !== id))
        }}
        onDownloadChat={(id) => note(`download ${id}`)}
        onClearAll={() => {
          note('clear-all')
          setChats([])
        }}
      />

      <SourcesPanel
        open={sourcesOpen}
        onOpenChange={setSourcesOpen}
        ctx={ctx}
        citations={citations}
        openedKeys={[]}
        focusKey={null}
        onMarkChecked={(key) => note(`checked ${key}`)}
        onOpenPage={(file, page) => note(`page ${file} ${page}`)}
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
      <Gate />
    </ThemeProvider>
  </StrictMode>,
)
