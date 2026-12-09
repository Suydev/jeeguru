/**
 * Test-only gate entry for the Notebook (never part of the app bundle).
 * Mounts the real bookmark buttons, the real NotebookPanel and the real
 * page viewer against the real store, with account switching wired the
 * way App.tsx wires it — so the account-isolation and reopen contracts
 * can be exercised without a cloud account backend.
 */
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
import { Toaster } from 'sonner'

import '@/index.css'
import { NotebookBookmarkButton } from '@/components/notebook/NotebookBookmarkButton'
import { NotebookPanel } from '@/components/notebook/NotebookPanel'
import { PageBookmarkButton } from '@/components/notebook/PageBookmarkButton'
import { PassageBookmarkButton } from '@/components/notebook/PassageBookmarkButton'
import { PageViewer, type PageViewerTarget } from '@/components/shell/PageViewer'
import { Button } from '@/components/ui/button'
import type { Passage } from '@/lib/api'
import { questionNotebookItem } from '@/lib/notebookMeta'
import {
  configureAccountNotebook,
  useNotebookCount,
} from '@/lib/notebookStore'

declare global {
  interface Window {
    __nbGate?: {
      configureAccountNotebook: typeof configureAccountNotebook
      calls: string[]
    }
  }
}
const calls: string[] = []
window.__nbGate = { configureAccountNotebook, calls }
configureAccountNotebook('gate-a')

const question = questionNotebookItem({
  qid: 'gate-q-1',
  subject: 'Physics',
  chapter: 'Electrostatics',
  topic: 'Electric Potential',
  exam: 'jee-advanced',
  year: 2019,
  paperTitle: 'JEE Advanced 2019 Paper 1',
  stemText: 'Gate fixture: a charged particle is placed at the centre of a cube…',
})

const passage: Passage = {
  file: '34 CALORIMETRY NOTES T24J1-min.pdf',
  page: 3,
  text: 'Gate fixture passage: the amount of heat required to raise the temperature of a body by one degree is its heat capacity.',
}

const pageTarget: PageViewerTarget = {
  file: '34 CALORIMETRY NOTES T24J1-min.pdf',
  page: 3,
}

function GateApp() {
  const [panelOpen, setPanelOpen] = useState(false)
  const [viewerOpen, setViewerOpen] = useState(false)
  const [account, setAccount] = useState<string>('gate-a')
  const count = useNotebookCount()

  const switchAccount = (next: string) => {
    setAccount(next)
    configureAccountNotebook(next === 'signed-out' ? null : next)
  }

  return (
    <main style={{ padding: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', lineHeight: 2.4 }}>
        <Button type="button" onClick={() => setPanelOpen(true)} data-testid="open-notebook">
          Open Notebook{count ? ` (${count})` : ''}
        </Button>
        <span data-testid="gate-count">{count}</span>
        <span data-testid="gate-account">{account}</span>
        <Button type="button" variant="secondary" onClick={() => switchAccount('gate-a')} data-testid="account-a">
          Account A
        </Button>
        <Button type="button" variant="secondary" onClick={() => switchAccount('gate-b')} data-testid="account-b">
          Account B
        </Button>
        <Button type="button" variant="secondary" onClick={() => switchAccount('signed-out')} data-testid="account-out">
          Signed out
        </Button>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
        <span>Question:</span>
        <NotebookBookmarkButton item={question} label="Bookmark" />
        <span>Passage:</span>
        <PassageBookmarkButton passage={passage} />
        <span>Page:</span>
        <PageBookmarkButton file={pageTarget.file} page={pageTarget.page} />
        <Button type="button" variant="secondary" onClick={() => setViewerOpen(true)} data-testid="open-viewer">
          Open page viewer
        </Button>
      </div>
      <NotebookPanel
        open={panelOpen}
        onOpenChange={setPanelOpen}
        onOpenQuestion={(qid) => calls.push(`question:${qid}`)}
        onPracticeQuestions={(qids, startIndex, title, autoStartTimer) =>
          calls.push(
            `practice:${qids.length}:${startIndex}:${autoStartTimer ? 'auto' : 'manual'}:${title}`,
          )
        }
        onOpenPage={(file, page) => calls.push(`page:${file}|${page}`)}
        onOpenConceptSheet={(chapter) => calls.push(`concept:${chapter}`)}
      />
      <PageViewer
        open={viewerOpen}
        onOpenChange={setViewerOpen}
        target={pageTarget}
      />
      <Toaster position="bottom-center" />
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="dark" forcedTheme="dark" enableSystem={false}>
      <GateApp />
    </ThemeProvider>
  </StrictMode>,
)
