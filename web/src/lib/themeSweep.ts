import { flushSync } from 'react-dom'

/**
 * The theme-change animation Suyash circled on the liquid-glass docs
 * site (2026-12-10): switching Dark ↔ Light is not a hard cut — the new
 * theme arrives as a circle growing out of the control that was tapped,
 * across the whole screen, and the old theme is gone behind it.
 *
 * Built on the browser's own View Transitions: the browser photographs
 * the page before and after the theme flips, and this module grows the
 * "after" photograph inside a circle from the tap point (radius = the
 * far corner, so the circle always covers the screen when it finishes).
 * Where View Transitions are missing, the theme simply changes — the
 * same end state, no animation, never a broken half-state.
 *
 * Motion gates, in order:
 *  - the animation tier (lib/animPerf, landed on master 2026-12-10):
 *    it publishes the tier as `data-anim-tier` on <html> ("full" /
 *    "balanced" / "smoother" / "off"). "smoother" and "off" both
 *    mean: change instantly — a 450 ms circle sweep is exactly the
 *    kind of travel those levels exist to remove. This helper reads
 *    the same attribute the perf job's CSS switchboard reads; there
 *    is no second key.
 *  - the OS reduced-motion setting: instant change, always.
 *
 * The kit's own springs already freeze at their targets under
 * reduced motion; this helper is the theme flip's equivalent.
 */

type SetTheme = (theme: string) => void

/** True when big page-level motion (the theme sweep, the sign-in
 *  sweepPage wave) may play: the animation tier is Full or Balanced
 *  and the OS does not ask for reduced motion. */
export function pageMotionAllowed(): boolean {
  const tier = document.documentElement.dataset.animTier
  if (tier === 'off' || tier === 'smoother') return false
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function tierAllowsMotion(): boolean {
  return pageMotionAllowed()
}

/**
 * Change the theme with the circled sweep. Returns true when the sweep
 * played, false when the change was instant (fallback or gated off).
 * `origin` is the control that was tapped; without one the circle
 * grows from the screen's centre.
 */
export function applyThemeWithSweep(
  setTheme: SetTheme,
  next: string,
  origin?: Element | null,
): boolean {
  const doc = document as Document & {
    startViewTransition?: (cb: () => Promise<void> | void) => {
      ready: Promise<void>
      finished: Promise<void>
    }
  }
  if (!tierAllowsMotion() || typeof doc.startViewTransition !== 'function') {
    setTheme(next)
    return false
  }
  const rect = origin?.getBoundingClientRect()
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
  const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2
  const radius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  )
  try {
    const transition = doc.startViewTransition(() => {
      // flushSync: the theme class must be on <html> before the
      // browser takes the "after" photograph, and the callback must
      // resolve at once — waiting for painted frames inside it makes
      // the browser abort the transition ("DOM update timed out",
      // seen in the batch-2 rig on a slow renderer).
      flushSync(() => setTheme(next))
    })
    void transition.ready.catch(() => {}).then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${radius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 450,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)',
        },
      )
    })
    return true
  } catch {
    setTheme(next)
    return false
  }
}
