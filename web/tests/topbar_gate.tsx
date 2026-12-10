/**
 * Test-only gate for the TopBar float pass (never part of the app
 * bundle). Reproduces AuthenticatedApp's shell structure with the real
 * components: AppSidebar + the content column (TopBar + scrolling
 * thread + a composer-height block). ?float=0 renders the pre-float
 * structure (TopBar directly in the column, as on master before this
 * pass); ?float=1 renders the shipped float wrapper exactly as
 * AuthenticatedApp carries it. ?theme= picks the theme.
 */
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'

import '@/index.css'
import { AppSidebar } from '@/components/shell/AppSidebar'
import { TopBar } from '@/components/shell/TopBar'
import AppNavDrawer from '@/components/shell/AppNavDrawer'
import { cn } from '@/lib/utils'

const noop = () => {}
const params = new URLSearchParams(window.location.search)
const theme = params.get('theme') ?? 'dark'
const floated = params.get('float') !== '0'
const sidebarOpen = params.get('sidebar') !== 'closed'

const NAV = {
  active: 'new' as const,
  onNewChat: noop, onOpenPalette: noop, onOpenPastChats: noop,
  onOpenPyqPractice: noop, onOpenDailyChallenge: noop, onOpenConceptSheet: noop,
  onOpenMissedConcepts: noop, onOpenDeck: noop, onOpenNotebook: noop,
  onOpenStats: noop, onOpenSettings: noop,
  chats: [
    { id: 'c1', title: 'Rotational mechanics — torque basics' },
    { id: 'c2', title: 'Alcohols: preparation and reactions' },
  ],
  pinnedIds: [], activeChatId: 'c1', onOpenChat: noop, onTogglePin: noop,
}

function Shell() {
  const [drawerOpen, setDrawerOpen] = useState(false)
  return (
    <div className="flex h-dvh bg-background text-foreground">
      {sidebarOpen && <AppSidebar {...NAV} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {floated ? (
          <div
            data-topbar-float=""
            className={cn(
              'flex-none px-2 pt-2 transition-[padding] duration-300 ease-out motion-reduce:transition-none sm:px-3 sm:pt-3',
              sidebarOpen && 'lg:pl-0',
            )}
          >
            <TopBar onMenuClick={() => setDrawerOpen(true)} />
          </div>
        ) : (
          <TopBar onMenuClick={() => setDrawerOpen(true)} />
        )}
        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[860px] px-4 pt-10 pb-12 sm:px-6">
            <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
              Study from your sources
            </p>
            <h1 className="mt-2 font-serif text-display font-semibold tracking-[-0.02em]">
              Ask a question. Work from the evidence.
            </h1>
            {Array.from({ length: 8 }, (_, i) => (
              <section key={i} className="mt-6 rounded-xl bg-panel p-4" data-content-block="">
                <h2 className="text-ui font-semibold">Answer block {i + 1}</h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-2">
                  Rolling without slipping means the contact point is instantaneously at
                  rest: v = ωR for the centre-of-mass motion. The friction in pure rolling
                  is static and may act in either direction depending on the applied
                  forces; it does no work because the point of application does not move.
                </p>
              </section>
            ))}
          </div>
        </main>
        <div className="flex-none border-t border-border bg-panel px-4 py-3" data-composer-block="">
          <p className="text-ui text-ink-3">Ask a question…</p>
        </div>
      </div>
      <AppNavDrawer open={drawerOpen} onOpenChange={setDrawerOpen} {...NAV} />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme={theme} enableSystem={false}>
      <Shell />
    </ThemeProvider>
  </StrictMode>,
)
