/**
 * Test-only gate for the sidebar curve pass (never part of the app
 * bundle). Mounts the real AppSidebar beside a plain content column
 * (desktop) and the real AppNavDrawer (phone, opened by the button),
 * with fixture chats — so the panel's curve, the zone separation and
 * the content frame can be screenshotted per theme, before and after.
 */
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'

import '@/index.css'
import { Button } from '@/components/ui/button'
import { AppSidebar } from '@/components/shell/AppSidebar'
import AppNavDrawer from '@/components/shell/AppNavDrawer'
import type { AppNavProps } from '@/components/shell/AppNavItems'

const noop = () => {}
const nav: AppNavProps = {
  onNewChat: noop,
  onOpenPalette: noop,
  onOpenPastChats: noop,
  onOpenPyqPractice: noop,
  onOpenDailyChallenge: noop,
  onOpenConceptSheet: noop,
  onOpenMissedConcepts: noop,
  missedCount: 3,
  onOpenDeck: noop,
  deckDue: 2,
  onOpenNotebook: noop,
  notebookCount: 5,
  onOpenStats: noop,
  onOpenSettings: noop,
  chats: [
    { id: 'c1', title: 'Rotational mechanics — rolling' },
    { id: 'c2', title: 'Match List I with List II' },
    { id: 'c3', title: 'Electrochemistry doubts' },
  ],
  pinnedIds: ['c1'],
  activeChatId: 'c2',
  onOpenChat: noop,
  onTogglePin: noop,
}

function Gate() {
  const [drawer, setDrawer] = useState(false)
  return (
    <div className="flex h-dvh bg-background text-foreground">
      <AppSidebar {...nav} active="new" />
      <main className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        <h1 className="text-lg font-semibold">Content beside the sidebar</h1>
        <p className="max-w-prose text-sm leading-relaxed text-ink-2">
          Rolling without slipping means the contact point is instantaneously at rest:
          v = ωR for the centre-of-mass motion. The friction in pure rolling is static
          and may act in either direction depending on the applied forces.
        </p>
        <div className="rounded-xl bg-panel p-4 ring-1 ring-foreground/10">
          <p className="text-sm">A content card, for the corner audit.</p>
        </div>
        <Button data-testid="open-drawer" className="lg:hidden" onClick={() => setDrawer(true)}>
          Open drawer
        </Button>
      </main>
      <AppNavDrawer {...nav} active="new" open={drawer} onOpenChange={setDrawer} />
    </div>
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
