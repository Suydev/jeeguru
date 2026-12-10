/**
 * Test-only gate entry for the animation levels feature (never part
 * of the app bundle). Mounts the real SettingsDialog (with the real
 * Animations section), the real toast surface, and the real
 * switchboard pieces — lib/animPerf driving MotionConfig exactly as
 * main.tsx wires it, plus a CSS-glass pill — so the measurement, the
 * suggestion, the tiers and the Settings control can be driven and
 * screenshotted under different graphics conditions.
 */
import { StrictMode, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
import { MotionConfig, motion } from 'motion/react'

import '@/index.css'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { SettingsDialog } from '@/components/shell/Panels'
import { GlassTabs } from '@/components/liquid-glass/glass-tabs'
import { GlassSwap } from '@/components/liquid-glass/glass-layer'
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog'
import {
  ANIM_TIER_LABELS,
  initAnimPerf,
  setToastSurfaceReady,
  useAnimMode,
  useDeviceVerdict,
  useEffectiveTier,
} from '@/lib/animPerf'
import { setUpdateBusy } from '@/lib/appUpdate'

// The real app adds this class from the gate script in index.html on
// Chromium engines (the only ones that draw the bending filters).
if (typeof navigator !== 'undefined' && /Chrome/.test(navigator.userAgent)) {
  document.documentElement.classList.add('lg-refract')
}

// Test plumbing: ?busy=1 pre-registers the "answer streaming" block
// BEFORE the monitor starts, so the suggestion's safe-moment rule can
// be driven deterministically. ?notoast=1 starts without a toast
// surface (like the signed-out landing) until the mount button is
// pressed, so the hold-until-there-is-a-surface rule can be driven.
const startBusy =
  typeof location !== 'undefined' && new URLSearchParams(location.search).has('busy')
if (startBusy) setUpdateBusy('stream', true)
const startNoToast =
  typeof location !== 'undefined' && new URLSearchParams(location.search).has('notoast')

initAnimPerf()

function AnimMotionConfig({ children }: { children: ReactNode }) {
  const tier = useEffectiveTier()
  return (
    <MotionConfig reducedMotion={tier === 'smoother' || tier === 'off' ? 'always' : 'user'}>
      {children}
    </MotionConfig>
  )
}

function Readout() {
  const tier = useEffectiveTier()
  const verdict = useDeviceVerdict()
  const mode = useAnimMode()
  return (
    <p data-testid="anim-readout" className="font-mono text-sm text-ink-1">
      tier={tier} ({ANIM_TIER_LABELS[tier]}) · verdict={verdict ?? 'none'} · mode={mode} · attr=
      {document.documentElement.dataset.animTier ?? 'unset'}
    </p>
  )
}

function Gate() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [busy, setBusy] = useState(startBusy)
  const [lateBox, setLateBox] = useState(false)
  const [tab, setTab] = useState('notes')
  const [word, setWord] = useState('Play')
  const [glassOpen, setGlassOpen] = useState(false)
  const [toasterOn, setToasterOn] = useState(!startNoToast)
  useEffect(() => {
    setToastSurfaceReady(toasterOn)
  }, [toasterOn])
  useEffect(() => {
    setUpdateBusy('stream', busy)
  }, [busy])
  return (
    <div className="min-h-dvh bg-bg-1 p-6 text-ink-1">
      <h1 className="text-lg font-semibold">Animation levels gate</h1>
      <Readout />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button data-testid="open-settings" onClick={() => setSettingsOpen(true)}>
          Open settings
        </Button>
        <Button data-testid="busy-toggle" variant="outline" onClick={() => setBusy((b) => !b)}>
          {busy ? 'Stop busy (stream)' : 'Start busy (stream)'}
        </Button>
        <Button data-testid="mount-late-box" variant="outline" onClick={() => setLateBox(true)}>
          Mount a fresh box
        </Button>
        {!toasterOn && (
          <Button data-testid="mount-toaster" variant="outline" onClick={() => setToasterOn(true)}>
            Mount the toast surface
          </Button>
        )}
      </div>

      {/* A box mounted only when the button is pressed: it proves a
          NEW animation starting after a level switch honours the
          level (the always-mounted box above started under the old
          level; the app itself has no endless Motion loops — every
          real surface animates on mount or interaction). */}
      {lateBox && (
        <div className="mt-4 h-16 w-64 rounded-lg border border-border bg-panel p-2">
          <motion.div
            data-testid="late-box"
            className="h-10 w-10 rounded-md bg-highlight"
            animate={{ x: [0, 180, 0] }}
            transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
          />
        </div>
      )}

      {/* A Motion-driven box: its travel is the visible proof of the
          Motion switchboard (it rests when the level asks for calm). */}
      <div className="mt-8 h-16 w-64 rounded-lg border border-border bg-panel p-2">
        <motion.div
          data-testid="motion-box"
          className="h-10 w-10 rounded-md bg-highlight"
          animate={{ x: [0, 180, 0] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
        />
      </div>

      {/* A CSS-glass pill over stripes: the bending layer shows at
          Best look, the flat blur at Smoother, a solid surface at Off. */}
      <div
        className="relative mt-8 h-28 w-64 overflow-hidden rounded-lg"
        style={{
          background:
            'repeating-linear-gradient(45deg, #d33 0 14px, #fff 14px 28px, #226 28px 42px, #fff 42px 56px)',
        }}
      >
        <div
          data-testid="glass-pill"
          className="glass-surface absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full px-5 py-2 text-sm font-medium"
        >
          Glass pill
        </div>
      </div>

      {/* The real glass kit, mounted the way surfaces mount it: the
          travelling-lens tabs, a word swap (the kit's letter play),
          and the spring dialog — so the drive can prove the level
          reaches inside the kit, not just around it. */}
      <div
        className="mt-8 inline-block rounded-lg p-4"
        style={{
          background:
            'repeating-linear-gradient(45deg, #d33 0 14px, #fff 14px 28px, #226 28px 42px, #fff 42px 56px)',
        }}
      >
        <div data-testid="glass-tabs" className="rounded-full bg-white/70 p-1">
          <GlassTabs
            aria-label="Gate sections"
            options={[
              { value: 'notes', label: 'Notes' },
              { value: 'pyq', label: 'PYQ' },
              { value: 'walk', label: 'Walk' },
            ]}
            value={tab}
            onValueChange={setTab}
          />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button data-testid="swap-word" variant="outline" onClick={() => setWord((w) => (w === 'Play' ? 'Pause' : 'Play'))}>
          <GlassSwap>{word}</GlassSwap>
        </Button>
        <Button data-testid="open-glass-dialog" variant="outline" onClick={() => setGlassOpen(true)}>
          Open glass dialog
        </Button>
      </div>

      <GlassDialog open={glassOpen} onOpenChange={setGlassOpen}>
        <GlassDialogContent>
          <GlassDialogTitle>Glass dialog</GlassDialogTitle>
          <GlassDialogDescription>
            The kit dialog, opened at whatever level is in use.
          </GlassDialogDescription>
          <GlassDialogFooter>
            <GlassDialogClose>Done</GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      {toasterOn && <Toaster />}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem={false}
      storageKey="anim-gate-theme"
      themes={['dark', 'light', 'scenery']}
      disableTransitionOnChange
    >
      <AnimMotionConfig>
        <Gate />
      </AnimMotionConfig>
    </ThemeProvider>
  </StrictMode>,
)
