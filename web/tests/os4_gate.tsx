/**
 * Test-only gate entry for OS-4 (never part of the app bundle).
 * Mounts the real OS-4 surfaces against fixture data: the GlassToaster
 * adapter (ui/sonner), the StatusPill (GlassSwap brief + engine glass),
 * CitationCapsules (engine glass), the ListenButton (GlassReveal) and
 * the PageViewer (engine-glass toolbar + zoom cluster, scan route
 * stubbed by the drive). The page itself is a long chat-like column so
 * the drive can run the EX-1 harsh-scroll measurement over the pill
 * and capsules with the window scrolling.
 */
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'

import '@/index.css'
import { Button } from '@/components/ui/button'
import { Toaster, toast } from '@/components/ui/sonner'
import { StatusPill } from '@/components/shell/StatusPill'
import { CitationCapsules } from '@/components/shell/CitationCapsules'
import { PageViewer } from '@/components/shell/PageViewer'
import { ListenButton } from '@/components/voice/ListenButton'
import { DiagramViewerProvider } from '@/lib/diagramViewer'
import type { Citation } from '@/lib/answerPipeline'

const FILE = 'Rotational Mechanics notes.pdf'
const citations: Citation[] = [21, 22, 23].map((page) => ({
  n: page - 20,
  file: FILE,
  page,
  key: `${FILE}|${page}`,
}))
const diagrams = [{ file: FILE, page: 22, url: '/pdfpage/fixture/22.png' }]

const BRIEFS = ['Planning the answer', 'Searching your notes', 'Writing the answer']

function AnswerBlock({ i }: { i: number }) {
  return (
    <section className="flex flex-col gap-2 rounded-xl bg-panel p-4">
      <h2 className="text-ui font-semibold">Answer {i + 1} — rolling without slipping</h2>
      <p className="text-sm leading-relaxed text-ink-2">
        Rolling without slipping means the contact point is instantaneously at rest:
        v = ωR for the centre-of-mass motion. The friction in pure rolling is static
        and may act in either direction depending on the applied forces; it does no
        work because the point of application does not move. When an external torque
        acts about the centre, friction adjusts so the no-slip condition keeps
        holding, and the angular acceleration follows from the equations of motion
        taken together — translation of the centre and rotation about it.
      </p>
      <CitationCapsules
        citations={citations}
        diagrams={diagrams}
        web={[{ title: 'Rolling motion — reference', url: 'https://example.org/rolling' }]}
        openedKeys={i % 2 ? [`${FILE}|21`] : []}
        onOpenCitation={() => {}}
      />
      <div>
        <ListenButton text="Rolling without slipping means the contact point is at rest." />
      </div>
    </section>
  )
}

function Gate() {
  const [brief, setBrief] = useState<string | null>(BRIEFS[0])
  const [viewerOpen, setViewerOpen] = useState(false)
  return (
    <DiagramViewerProvider>
      <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-3 p-4 pb-40">
        <h1 className="text-lg font-semibold">OS-4 gate</h1>
        <div className="flex flex-wrap gap-2">
          <Button data-testid="toast-plain" onClick={() => toast('Saved to Doubt Deck')}>
            Plain toast
          </Button>
          <Button
            data-testid="toast-success"
            onClick={() =>
              toast.success('Added to your Doubt Deck', {
                description: 'It will resurface for revision',
              })
            }
          >
            Success toast
          </Button>
          <Button
            data-testid="toast-error"
            onClick={() => toast.error('Could not save to Doubt Deck')}
          >
            Error toast
          </Button>
          {BRIEFS.map((b, i) => (
            <Button key={b} data-testid={`brief-${i}`} onClick={() => setBrief(b)}>
              Brief {i + 1}
            </Button>
          ))}
          <Button data-testid="brief-off" onClick={() => setBrief(null)}>
            Brief off
          </Button>
          <Button data-testid="open-viewer" onClick={() => setViewerOpen(true)}>
            Open viewer
          </Button>
        </div>

        {Array.from(
          { length: Number(new URLSearchParams(location.search).get('blocks') ?? 8) },
          (_, i) => (
            <AnswerBlock key={i} i={i} />
          ),
        )}

        <div className="sticky bottom-0 z-40 bg-background/60">
          <StatusPill brief={brief} />
        </div>

        <PageViewer
          open={viewerOpen}
          onOpenChange={setViewerOpen}
          target={{ file: FILE, page: 21, excerpt: 'v = ωR at the contact point' }}
          onPageOpened={() => {}}
        />
        <Toaster />
      </main>
    </DiagramViewerProvider>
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
