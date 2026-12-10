/**
 * Test-only gate for the OS-4 toast adapter on a LIGHT page (never part
 * of the app bundle). The full OS-4 gate carries ~50 engine-glass hosts,
 * which starves this software-GL rig's main thread so hard that timers
 * and transitions crawl — this gate isolates the toast: the real
 * adapter (ui/sonner → GlassToaster, gather ON) over plain content the
 * lean-in can visibly bend.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'

import '@/index.css'
import { Button } from '@/components/ui/button'
import { Toaster, toast } from '@/components/ui/sonner'

function Gate() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-3 p-4">
      <h1 className="text-lg font-semibold">OS-4 toast gate</h1>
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
        <Button data-testid="toast-error" onClick={() => toast.error('Could not save to Doubt Deck')}>
          Error toast
        </Button>
        <Button
          data-testid="toast-sticky"
          onClick={() =>
            toast.success('Added to your Doubt Deck', {
              description: 'It will resurface for revision',
              duration: 90000,
            })
          }
        >
          Sticky toast
        </Button>
      </div>
      {Array.from({ length: 5 }, (_, i) => (
        <section key={i} className="flex flex-col gap-2 rounded-xl bg-panel p-4">
          <h2 className="text-ui font-semibold">Notes block {i + 1}</h2>
          <p className="text-sm leading-relaxed text-ink-2">
            Rolling without slipping means the contact point is instantaneously at rest:
            v = ωR for the centre-of-mass motion. The friction in pure rolling is static
            and may act in either direction depending on the applied forces; it does no
            work because the point of application does not move.
          </p>
          <div className="flex gap-2">
            <span className="h-10 flex-1 rounded-lg bg-accent/70" />
            <span className="h-10 flex-1 rounded-lg bg-emerald-500/60" />
            <span className="h-10 flex-1 rounded-lg bg-amber-500/60" />
          </div>
        </section>
      ))}
      <Toaster />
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
