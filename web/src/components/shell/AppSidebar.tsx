// web/src/components/shell/AppSidebar.tsx
import { motion, useReducedMotion } from 'motion/react'

import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import {
  JG_BLUR,
  JG_OPTICS_BAR,
} from '@/components/liquid-glass-jeeguru/preset'
import { AppNavItems, type AppNavKey, type AppNavProps } from './AppNavItems'

const SIDEBAR_WIDTH = 264
/** The float gap around the panel (px): the sidebar no longer touches
 *  the window edges — it floats as one curved body over the app
 *  background, so the shell's open width is the panel plus its gap. */
const FLOAT_GAP = 12
const SHELL_WIDTH = SIDEBAR_WIDTH + FLOAT_GAP * 2
/** The panel's continuous corner. Concentric with what nests inside:
 *  zone padding 12px + row radius 16px = this 28px outer curve. */
const PANEL_RADIUS = '28px'

const EASE_SHEET: [number, number, number, number] = [0.32, 0.72, 0, 1]

/**
 * Wide-screen navigation. Rendered only at lg and up; the top bar's menu
 * button collapses and restores it.
 *
 * Motion: the outer <aside> changes WIDTH between 0 and 264px, while an
 * inner column pinned at exactly 264px is clipped by overflow-hidden — so
 * labels never squish, wrap or reflow mid-glide. The chats region lives
 * inside that pinned column; its vertical scroll never disturbs the glide.
 *
 * Material (Suyash, 2026-12-10): the panel carries sidebar-scene —
 * a per-mode background image (aurora/botanicals/twilight-ridge). The
 * INNER column is a Liquid Glass host: the library engine's GlassLayer
 * at the calibrated preset (10px diffusion, saturate 1.3 in the optics,
 * neutral tint) refracts the scene image behind it — real Liquid
 * Glass, not a frosted-blur panel (his ruling: glassmorphism is a
 * different, unacceptable thing). The scene does not scroll — only
 * the chat rows scroll, above the glass — so the engine's picture of
 * the scene stays true. The drawer follows the same parent-child
 * pattern. The nav rows are PLAIN on that panel; no glass-on-glass.
 *
 * Shape (Suyash, 2026-12-10, the curve pass): the panel FLOATS — a
 * 12px gap of app background on every side and one continuous 28px
 * curve where it used to meet the content with a straight edge and a
 * border. No hairlines anywhere in the sidebar: the zones separate by
 * space alone. The drawer curves the same way on its open edge.
 */
export function AppSidebar(props: AppNavProps & { active: AppNavKey }) {
  const prefersReducedMotion = useReducedMotion()

  const shellOpenTransition = prefersReducedMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 671.875, damping: 52.5, mass: 0.82 }

  const shellCloseTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.12, ease: EASE_SHEET }

  const innerOpenTransition = prefersReducedMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 812.5, damping: 57.5, mass: 0.7 }

  const innerCloseTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.096, ease: EASE_SHEET }

  const shellVariants = {
    closed: {
      width: 0,
      opacity: prefersReducedMotion ? 1 : 0.96,
      transition: shellCloseTransition,
    },
    open: {
      width: SHELL_WIDTH,
      opacity: 1,
      transition: shellOpenTransition,
    },
  }

  const innerVariants = {
    closed: {
      x: prefersReducedMotion ? 0 : -10,
      opacity: prefersReducedMotion ? 1 : 0.68,
      transition: innerCloseTransition,
    },
    open: {
      x: 0,
      opacity: 1,
      transition: innerOpenTransition,
    },
  }

  return (
    <motion.aside
      aria-label="Primary navigation"
      className="hidden h-full flex-none overflow-hidden text-foreground lg:flex"
      data-testid="app-sidebar"
      initial={prefersReducedMotion ? false : 'closed'}
      animate="open"
      exit="closed"
      variants={shellVariants}
      style={{
        willChange: prefersReducedMotion ? undefined : 'width',
      }}
    >
      {/* The float gap: a pinned frame the width glide clips, holding
          the curved panel off every window edge. The scene lives on
          the panel itself now, so the curve clips scene and glass
          together. */}
      <div
        className="h-full w-[288px] min-w-[288px] flex-none p-3"
        style={{ width: SHELL_WIDTH, minWidth: SHELL_WIDTH }}
      >
        <div
          className="sidebar-scene h-full overflow-hidden"
          style={{ borderRadius: PANEL_RADIUS }}
        >
          <motion.div
            data-glass-host=""
            className="sidebar-glass flex h-full w-[264px] min-w-[264px] flex-col"
            initial={prefersReducedMotion ? false : 'closed'}
            animate="open"
            exit="closed"
            variants={innerVariants}
            style={{
              willChange: prefersReducedMotion ? undefined : 'transform, opacity',
            }}
          >
            <GlassLayer material="tinted" tint={0.78} blur={JG_BLUR} optics={JG_OPTICS_BAR} />
            <div className="flex h-[52px] flex-none items-center gap-2.5 px-4">
              <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
              <span className="select-none text-ui font-semibold tracking-tight">
                JEE Guru
              </span>
            </div>

            <AppNavItems {...props} />
          </motion.div>
        </div>
      </div>
    </motion.aside>
  )
}
