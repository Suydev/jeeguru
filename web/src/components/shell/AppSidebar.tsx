import { motion, useReducedMotion } from 'motion/react'

import { AppNavItems, type AppNavKey, type AppNavProps } from './AppNavItems'

const SIDEBAR_WIDTH = 264

/**
 * Wide-screen navigation (Suyash, 2026-12-09): a Quizrr-style left sidebar
 * holding every destination, so the top bar can stay sparse. Rendered only
 * at lg and up; the top bar's menu button collapses and restores it.
 *
 * Motion: the outer <aside> springs its WIDTH between 0 and 264px (main
 * content reflows beside it), while an inner column pinned at a fixed 264px
 * is clipped by overflow-hidden — so labels never squish, wrap or reflow
 * mid-glide. The inner column also eases a few px of x + opacity for a
 * physical, settled feel. Closing is driven by the parent's AnimatePresence
 * (exit props below). Reduced motion collapses every spring to an instant
 * cut, matching the codebase's reduced-motion rule.
 */
export function AppSidebar(props: AppNavProps & { active: AppNavKey }) {
  const prefersReducedMotion = useReducedMotion()

  const shellTransition = prefersReducedMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 430, damping: 42, mass: 0.82 }

  const innerTransition = prefersReducedMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 520, damping: 46, mass: 0.7 }

  return (
    <motion.aside
      aria-label="Primary navigation"
      className="hidden flex-none overflow-hidden border-r border-border bg-panel lg:flex"
      data-testid="app-sidebar"
      initial={prefersReducedMotion ? false : { width: 0, opacity: 0.9 }}
      animate={{ width: SIDEBAR_WIDTH, opacity: 1 }}
      exit={prefersReducedMotion ? { width: 0 } : { width: 0, opacity: 0.96 }}
      transition={shellTransition}
      style={{
        willChange: prefersReducedMotion ? undefined : 'width',
      }}
    >
      <motion.div
        className="flex h-full w-[264px] min-w-[264px] flex-col bg-panel"
        initial={prefersReducedMotion ? false : { x: -14, opacity: 0.7 }}
        animate={{ x: 0, opacity: 1 }}
        exit={prefersReducedMotion ? { x: 0 } : { x: -10, opacity: 0.6 }}
        transition={innerTransition}
        style={{
          willChange: prefersReducedMotion ? undefined : 'transform, opacity',
        }}
      >
        <div className="flex h-[52px] flex-none items-center gap-2.5 border-b border-border px-4">
          <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
          <span className="text-ui font-semibold tracking-tight">jeerag</span>
        </div>
        <AppNavItems {...props} />
      </motion.div>
    </motion.aside>
  )
}
