/**
 * Test-only gate entry for the Apple rebuild batch 2 (never part of the
 * app bundle). One surface per URL hash so a drive keeps exactly one
 * page alive: #landing, #auth, #viewer, #lightbox, #nav, #settings,
 * #stats, #browse, #timeline, #daily, #drill. Network routes the
 * surfaces need are stubbed by the drive; fixture data lives here.
 */
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'

import '@/index.css'
import { LandingPage } from '@/pages/landing/LandingPage'
import { AuthForm } from '@/pages/auth/AuthForm'
import { PageViewer } from '@/components/shell/PageViewer'
import DiagramLightbox from '@/components/shell/DiagramLightbox'
import { DiagramViewerProvider } from '@/lib/diagramViewer'
import { AppNavItems } from '@/components/shell/AppNavItems'
import { SettingsDialog, StatsDialog } from '@/components/shell/Panels'
import PyqBrowse from '@/components/shell/PyqBrowse'
import { AttemptTimeline } from '@/components/drill/AttemptTimeline'
import { DailyChallengeDialog } from '@/components/daily/DailyChallengeDialog'
import PyqDrillScreen from '@/components/drill/PyqDrillScreen'
import { chapterSittingId, saveProgress, startSession } from '@/lib/pyqDrillState'
import type { PyqChapterMeta, PyqMeta } from '@/lib/api'
import type { AttemptRecord } from '@/lib/pyqAttemptStore'

const noop = () => {}

const CHAPTER: PyqChapterMeta = { id: 'rotational-mechanics', name: 'Rotational Mechanics', subject: 'Physics', count: 3 }

const META: PyqMeta = {
  total: 3,
  scoredTotal: 3,
  chapterDetails: [CHAPTER],
  breakdowns: {
    exam: { 'jee-main': 3 },
    subject: { Physics: 3 },
    difficulty: { easy: 1, medium: 1, hard: 1 },
    type: { mcq: 2, integer: 1 },
  },
  papers: [],
}

const ATTEMPT_BASE = {
  mode: 'chapter', filtersSnapshot: {}, questionType: 'mcq', exam: 'jee-main',
  year: 2025, paperKey: 'main-2025-1', subject: 'Physics',
  chapterId: 'rotational-mechanics', topicId: 'torque', gapFlags: [], image_missing: false,
}
const ATTEMPTS: AttemptRecord[] = [
  {
    ...ATTEMPT_BASE,
    attemptId: 'a1', sessionId: 's1', qid: 'q1',
    picked: { kind: 'mcq', value: 'A' } as AttemptRecord['picked'],
    correctAnswer: { value: 'A' } as AttemptRecord['correctAnswer'],
    isCorrect: true, isPartial: false, score: 4, maxScore: 4, timeSpentMs: 42_000,
    checkedAt: '2026-11-02T10:00:00.000Z',
  },
  {
    ...ATTEMPT_BASE,
    attemptId: 'a2', sessionId: 's2', qid: 'q2',
    picked: { kind: 'mcq', value: 'B' } as AttemptRecord['picked'],
    correctAnswer: { value: 'C' } as AttemptRecord['correctAnswer'],
    isCorrect: false, isPartial: false, score: -1, maxScore: 4, timeSpentMs: 65_000,
    checkedAt: '2026-12-08T10:00:00.000Z',
  },
]

function AuthHarness() {
  const [done, setDone] = useState(false)
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 p-6">
      <h1 className="text-title-2 font-semibold">Welcome back</h1>
      <AuthForm
        submitLabel="Log in"
        pendingLabel="Logging in…"
        autoCompletePassword="current-password"
        onSubmit={async (email) => {
          await new Promise((r) => setTimeout(r, 350))
          if (email.startsWith('bad')) {
            return { ok: false, session: null, message: 'Email or password is incorrect.' }
          }
          return { ok: true, session: null }
        }}
        onSuccess={() => setDone(true)}
      />
      {done && <p data-testid="auth-success" className="text-ui">Signed in — the app would open now.</p>}
    </main>
  )
}

function ViewerHarness() {
  const [open, setOpen] = useState(true)
  return (
    <DiagramViewerProvider>
      <PageViewer
        open={open}
        target={{ file: 'fixture-notes.pdf', page: 3 }}
        onOpenChange={(next) => {
          const w = window as unknown as { __openChanges?: boolean[] }
          w.__openChanges = [...(w.__openChanges ?? []), next]
          setOpen(next)
        }}
        onPageOpened={noop}
      />
    </DiagramViewerProvider>
  )
}

function LightboxHarness() {
  const [open, setOpen] = useState(true)
  const [index, setIndex] = useState(0)
  return (
    <DiagramLightbox
      open={open}
      index={index}
      onIndexChange={setIndex}
      onClose={() => setOpen(false)}
      slides={[
        { src: '/icons/icon-512.png', title: 'Pulley diagram', description: 'Figure 1 — the pulley system' },
        { src: '/icons/icon-192.png', title: 'Free-body diagram', description: 'Figure 2 — forces on the block' },
      ]}
    />
  )
}

function DrillHarness() {
  const [seeded, setSeeded] = useState(false)
  useEffect(() => {
    const id = chapterSittingId(CHAPTER.id)
    startSession({
      sessionId: id, mode: 'chapter',
      filters: { chapterId: CHAPTER.id, subject: CHAPTER.subject },
      seed: 0, questionIds: ['q1', 'q2', 'q3'], nowIso: new Date().toISOString(),
    })
    saveProgress(id, {
      checked: {
        q1: {
          picked: { kind: 'mcq', value: 'A' } as never,
          result: { score: 4, maxScore: 4, isCorrect: true, isPartial: false, correct: { value: 'A' } } as never,
          timeSpentMs: 30_000,
        },
      },
      pending: {}, accumulatedMs: { q1: 30_000 }, skipped: [], attemptSessionId: 'gate-attempt',
    }, new Date().toISOString())
    setSeeded(true)
  }, [])
  if (!seeded) return null
  return <PyqDrillScreen chapter={CHAPTER} onExit={noop} onWalk={noop} />
}

function Surface() {
  const hash = window.location.hash.replace('#', '') || 'landing'
  switch (hash) {
    case 'landing':
      return <LandingPage />
    case 'auth':
      return <AuthHarness />
    case 'viewer':
      return <ViewerHarness />
    case 'lightbox':
      return <LightboxHarness />
    case 'nav':
      return (
        <div className="w-[300px] border-r border-border p-3">
          <AppNavItems
            active="new"
            onNewChat={noop} onOpenPalette={noop} onOpenPastChats={noop}
            onOpenPyqPractice={noop} onOpenDailyChallenge={noop} onOpenConceptSheet={noop}
            onOpenMissedConcepts={noop} onOpenDeck={noop} onOpenNotebook={noop}
            onOpenStats={noop} onOpenSettings={noop}
          />
        </div>
      )
    case 'settings':
      return <SettingsDialog open onOpenChange={noop} />
    case 'stats':
      return <StatsDialog open onOpenChange={noop} />
    case 'browse':
      return (
        <main className="mx-auto w-full max-w-3xl p-4">
          <PyqBrowse meta={META} yearsFallback={[]} onAttempt={noop} />
        </main>
      )
    case 'timeline':
      return (
        <main className="mx-auto w-full max-w-3xl p-4">
          <AttemptTimeline attempts={ATTEMPTS} />
        </main>
      )
    case 'daily':
      return <DailyChallengeDialog open onOpenChange={noop} />
    case 'drill':
      return <DrillHarness />
    default:
      return <p>Unknown surface</p>
  }
}

const themeParam = new URLSearchParams(window.location.search).get('theme') ?? 'dark'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme={themeParam} enableSystem={false}>
      <Surface />
    </ThemeProvider>
  </StrictMode>,
)
