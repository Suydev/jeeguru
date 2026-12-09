import { motion, useReducedMotion } from 'motion/react'

import { AppNavItems, type AppNavKey, type AppNavProps } from './AppNavItems'

const SIDEBAR_WIDTH = 264

const EASE_SHEET: [number, number, number, number] = [0.32, 0.72, 0, 1]

/**
 * Wide-screen navigation (Suyash, 2026-12-09): a Quizrr-style left sidebar
 * holding every destination, so the top bar can stay sparse. Rendered only
 * at lg and up; the top bar's menu button collapses and restores it.
 *
 * Motion: the outer <aside> changes WIDTH between 0 and 264px, while an
 * inner column pinned at exactly 264px is clipped by overflow-hidden — so
 * labels never squish, wrap or reflow mid-glide. The sidebar is a substantial
 * shell surface, not glass: Apple's glass rule and the app GPU rule both
 * forbid a full-height refracting nav panel.
 */
export function AppSidebar(props: AppNavProps & { active: AppNavKey }) {
  const prefersReducedMotion = useReducedMotion()

  const shellOpenTransition = prefersReducedMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 430, damping: 42, mass: 0.82 }

  const shellCloseTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.15, ease: EASE_SHEET }

  const innerOpenTransition = prefersReducedMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 520, damping: 46, mass: 0.7 }

  const innerCloseTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.12, ease: EASE_SHEET }

  const shellVariants = {
    closed: {
      width: 0,
      opacity: prefersReducedMotion ? 1 : 0.96,
      transition: shellCloseTransition,
    },
    open: {
      width: SIDEBAR_WIDTH,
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
      className="hidden flex-none overflow-hidden border-r border-border bg-panel text-foreground lg:flex"
      data-testid="app-sidebar"
      initial={prefersReducedMotion ? false : 'closed'}
      animate="open"
      exit="closed"
      variants={shellVariants}
      style={{
        willChange: prefersReducedMotion ? undefined : 'width',
      }}
    >
      <motion.div
        className="flex h-full w-[264px] min-w-[264px] flex-col bg-panel"
        initial={prefersReducedMotion ? false : 'closed'}
        animate="open"
        exit="closed"
        variants={innerVariants}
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
