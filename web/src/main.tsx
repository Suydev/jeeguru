// Storage rename migration (jeerag -> jeeguru) MUST be the first
// import: its Web Storage copy runs synchronously at import, before
// any other module reads a key. See lib/storageMigration.
import { migrateLegacyDatabases } from '@/lib/storageMigration'
import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
import { MotionConfig } from 'motion/react'

import './index.css'
import App from './App.tsx'
import { AppErrorBoundary } from '@/lib/appErrorBoundary'
import { installAppErrorCapture } from '@/lib/appErrorCapture'
import { installFreezeWatch } from '@/lib/freezeWatch'
import { initAppUpdate } from '@/lib/appUpdate'
import { initDataWatcher } from '@/lib/dataWatcher'
import { initAnimPerf, useEffectiveTier } from '@/lib/animPerf'
import { initWallpaper } from '@/lib/wallpaper'
import { DiagramViewerProvider } from '@/lib/diagramViewer'

/** #38 — the persisted theme key; the same name the shell's toggle reads. */
export const THEME_STORAGE_KEY = 'jeeguru:theme:v1'

// CLS: the serif face is first used by the answer body, which lives in a
// lazy chunk, so the swap landed ~1s in and re-flowed the question heading
// (measured 0.24 at 1280px). Warming both weights at boot makes them
// arrive before the first answer paints. Fire-and-forget: a failure just
// restores the old swap behaviour.
if (typeof document !== 'undefined' && document.fonts) {
  void Promise.all([
    document.fonts.load('400 1rem "STIX Two Text"'),
    document.fonts.load('600 1rem "STIX Two Text"'),
  ]).catch(() => {})
}

// Automatic app updates: watch for new builds and swap onto them at a
// safe moment (lib/appUpdate). Started before first paint so a waiting
// worker from a previous session is picked up too.
async function bootstrap(): Promise<void> {
  // IndexedDB/Cache half of the storage rename: give the copy a
  // brief head start so the wallpaper photo and chat briefs are
  // already under their new names at first paint. A timeout keeps
  // boot honest on a slow device — the old databases stay as the
  // fallback and the copy finishes in the background.
  await Promise.race([
    migrateLegacyDatabases(),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ])

  initAppUpdate()

  // Data watcher: notice a new Cloudflare study-data generation in
  // an open tab and sync cache + swap at a safe moment, no prompt
  // (lib/dataWatcher).
  initDataWatcher()

  // Global error capture (lib/appErrorCapture): uncaught errors and
  // unhandled rejections land in the on-device error log from the very
  // first moment, including failures that happen before sign-in.
  installAppErrorCapture()

  // Freeze watchdog (lib/freezeWatch): if the main thread stalls
  // hard (heavy model work, a UI bug), record it and reload once,
  // guarded against loops — never a frozen app left for the student.
  installFreezeWatch()

  // Premium wallpaper: point the scenic backdrop at the stored choice
  // (and load the student's own photo from IndexedDB, if any) before
  // first paint, so the mode never flashes the wrong photograph.
  initWallpaper()

  // Animation levels (lib/animPerf): apply the stored level before
  // first paint, then keep measuring how this device copes and offer
  // a better-fitting level once, at a safe moment, if it disagrees.
  initAnimPerf()

  /**
   * Motion's calm switch, driven by the animation level: at Smoother
   * and Off the level asks Motion for calm directly ("always": moving
   * transforms drop out, opacity still fades); at the top levels the
   * OS setting rules ("user"), exactly as before this feature.
   */
  function AnimMotionConfig({ children }: { children: ReactNode }) {
    const tier = useEffectiveTier()
    return (
      <MotionConfig reducedMotion={tier === 'smoother' || tier === 'off' ? 'always' : 'user'}>
        {children}
      </MotionConfig>
    )
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      {/* #38 — Dark by default, Light and Premium opt-in; persisted per
          device. System preference is not followed on purpose: the
          student chose. */}
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem={false}
        storageKey={THEME_STORAGE_KEY}
        themes={['dark', 'light', 'scenery']}
        disableTransitionOnChange
      >
        {/* Above App so the fixture routes get the viewer too. */}
        <DiagramViewerProvider>
          {/* The animation level's Motion switchboard (AnimMotionConfig,
              above): "user" at the top levels, "always" at Smoother/Off.
              The CSS side is covered by the tier rules in index.css. */}
          <AnimMotionConfig>
            {/* The shell's render-error boundary: a throw in the tree is
                recorded in the error log and shows a reload fallback
                instead of a blank page (lib/appErrorBoundary). */}
            <AppErrorBoundary>
              <App />
            </AppErrorBoundary>
          </AnimMotionConfig>
        </DiagramViewerProvider>
      </ThemeProvider>
    </StrictMode>,
  )
}

// Google sign-in rescue: if a one-time OAuth code lands on a page
// the shell rendered (service worker served the cached shell for
// the callback navigation, or Supabase fell back to the site URL),
// exchange it through the callback route with fetch — a fetch is
// not a navigation, so the shell cannot swallow it — then reload
// signed-in. Once per code, so a dead code cannot loop.
function forwardOAuthCode(): boolean {
  if (typeof window === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  const code = params.get('code')
  if (!code) return false
  const path = window.location.pathname
  if (path !== '/' && path !== '/api/auth/google/callback') return false
  const guard = 'jeeguru:oauth-code-forwarded'
  try {
    if (sessionStorage.getItem(guard) === code) return false
    sessionStorage.setItem(guard, code)
  } catch { /* storage blocked: still try once */ }
  void fetch(`/api/auth/google/callback?code=${encodeURIComponent(code)}`, {
    credentials: 'same-origin',
  })
    .catch(() => undefined)
    .finally(() => window.location.replace('/'))
  return true
}

if (!forwardOAuthCode()) void bootstrap()
