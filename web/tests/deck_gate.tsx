/**
 * Test-only gate entry for the Doubt Deck (never part of the app bundle).
 * Mounts DeckPanel with the real store against the real backend, plus the
 * two save controls wired exactly as TRACK-1 will wire them.
 */
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'

import '@/index.css'
import DeckPanel from '@/components/deck/DeckPanel'
import { Button } from '@/components/ui/button'
import { DiagramViewerProvider } from '@/lib/diagramViewer'
import type { DiagramRef } from '@/lib/api'
import {
  answerPayload,
  configureAccountDeck,
  getDueCount,
  isSaved,
  loadDeck,
  pyqPayload,
  saveFromAnswer,
  saveFromPyq,
  useDeckDue,
  type AnswerSaveInput,
  type PyqSaveInput,
} from '@/lib/deckStore'
import type { SaveResult } from '@/lib/deckTypes'

// Fixtures live here only. The diagram is a real scan in the jail data dir.
const diagram: DiagramRef & { topic: string } = {
  file: '10 CONSTRAINT RELATIONS AND SPRINGS T25J1 min.pdf',
  page: 12,
  url: '/diagrams/10_CONSTRAINT_RELATIONS_AND_SPRINGS_T25J1_min/p12_3.png',
  path: 'diagrams/10_CONSTRAINT_RELATIONS_AND_SPRINGS_T25J1_min/p12_3.png',
  topic: 'Deck gate answer',
}

const answerFixture: AnswerSaveInput = {
  question:
    'Deck gate answer card: why does friction satisfy $f \\leq \\mu N$ before slipping?',
  answer:
    'Static friction adjusts itself up to its limiting value $f_{\\max}=\\mu N$. If the required force is smaller, the body does not slip.',
  diagrams: [diagram],
}

const pyqFixture: PyqSaveInput = {
  stem:
    'Deck gate PYQ: a block is just about to slip on a rough incline of angle $\\theta$. Find the coefficient of friction.',
  solution:
    'At limiting equilibrium $mg\\sin\\theta=\\mu mg\\cos\\theta$, so $\\mu=\\tan\\theta$.',
  file: 'JEE Main 2023 PYQ gate fixture.pdf',
  page: 44,
  diagram: null,
  topic: 'PYQ · JEE Main 2023',
}

function resultText(result: SaveResult | null): string {
  if (!result) return 'idle'
  if (result.status === 'error') return `error: ${result.message}`
  return `${result.status}: ${result.id}`
}

declare global {
  interface Window {
    __deckGate?: {
      getDueCount: typeof getDueCount
      loadDeck: typeof loadDeck
      configureAccountDeck: typeof configureAccountDeck
      saveFromAnswer: typeof saveFromAnswer
      saveFromPyq: typeof saveFromPyq
    }
  }
}
window.__deckGate = { getDueCount, loadDeck, configureAccountDeck, saveFromAnswer, saveFromPyq }

function GateApp() {
  const [open, setOpen] = useState(false)
  const [answerResult, setAnswerResult] = useState<SaveResult | null>(null)
  const [pyqResult, setPyqResult] = useState<SaveResult | null>(null)
  const due = useDeckDue()
  const answerSaved = isSaved(answerPayload(answerFixture))
  const pyqSaved = isSaved(pyqPayload(pyqFixture))

  return (
    <main style={{ padding: 16 }}>
      <div style={{ display: 'block', lineHeight: 2.4 }}>
        <Button type="button" onClick={() => setOpen(true)} data-testid="open-deck">
          Open Doubt Deck{due ? ` (${due})` : ''}
        </Button>
        <Button
          type="button"
          variant="secondary"
          data-testid="save-answer"
          onClick={async () => setAnswerResult(await saveFromAnswer(answerFixture))}
        >
          {answerSaved ? 'Saved to Doubt Deck' : 'Save to Doubt Deck'}
        </Button>
        <Button
          type="button"
          variant="secondary"
          data-testid="save-pyq"
          onClick={async () => setPyqResult(await saveFromPyq(pyqFixture))}
        >
          {pyqSaved ? 'PYQ saved' : 'Save PYQ'}
        </Button>
        <span style={{ fontSize: 13, opacity: 0.8, marginLeft: 8 }} data-testid="answer-save-result">
          {resultText(answerResult)}
        </span>
        <span style={{ fontSize: 13, opacity: 0.8, marginLeft: 8 }} data-testid="pyq-save-result">
          {resultText(pyqResult)}
        </span>
        <span style={{ fontSize: 13, opacity: 0.8, marginLeft: 8 }} data-testid="gate-due-count">
          {due == null ? 'unknown' : String(due)}
        </span>
      </div>
      <DeckPanel open={open} onOpenChange={setOpen} />
    </main>
  )
}

const gateTheme = new URLSearchParams(window.location.search).get('theme') ?? 'dark'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme={gateTheme} forcedTheme={gateTheme} enableSystem={false}>
      <DiagramViewerProvider>
        <GateApp />
      </DiagramViewerProvider>
    </ThemeProvider>
  </StrictMode>,
)
