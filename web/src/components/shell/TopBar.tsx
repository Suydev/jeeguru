import { Menu } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import {
  JG_BLUR,
  JG_OPTICS_BAR,
} from '@/components/liquid-glass-jeeguru/preset'
import { AccountSlot } from '@/components/account/AccountSlot'
import { FullscreenButton } from './FullscreenButton'

export interface TopBarProps {
  /** Wide screens: collapse/restore the sidebar. Phones: open the drawer. */
  onMenuClick: () => void
}

/**
 * The top panel FLOATS (Suyash, 2026-12-10 — the order that replaced
 * the earlier "the bar stays the frame" settling): the same treatment
 * the sidebar got in its curve pass, so the two read as ONE floating
 * system. AuthenticatedApp sets the panel off the window edges (12px
 * on wide screens, 8px on phones); the panel itself carries the
 * family's continuous curve — 28px on wide screens, 24px on phones,
 * each exactly the inset + the 16px inner-element radius, concentric
 * with the sidebar panel's 28px. No hairline anywhere: the border is
 * gone, zones separate by space alone.
 *
 * Material: the sidebar's own recipe — a Liquid Glass host (the
 * library engine's GlassLayer at the calibrated bar preset) over the
 * panel colour, which stays as the solid fallback before the glass
 * draws and wherever WebGL2 is unavailable. The scene behind this
 * panel is the plain app background, so the glass reads as one soft
 * body with the sidebar, not a second material.
 *
 * Contents stay sparse at EVERY width (Suyash, 2026-12-09 — the
 * stuffed bar was "AI slop"): menu button, wordmark, fullscreen,
 * account. Every destination lives in the sidebar / drawer
 * (AppNavItems); nothing else may move in here.
 */
export function TopBar({ onMenuClick }: TopBarProps) {
  return (
    <header
      data-glass-host=""
      className="relative flex h-[52px] flex-none items-center gap-1 overflow-hidden rounded-[24px] bg-panel px-2 text-foreground sm:gap-1.5 sm:rounded-[28px] sm:px-4 [&_button]:min-h-11 [&_button]:min-w-11"
    >
      <GlassLayer material="tinted" tint={0.78} blur={JG_BLUR} optics={JG_OPTICS_BAR} />
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onMenuClick}
        aria-label="Navigation menu"
        className="text-ink-2 outline-none transition-[color,transform] duration-state ease-out hover:text-foreground focus-visible:ring-2 focus-visible:ring-highlight focus-visible:ring-offset-2 focus-visible:ring-offset-panel active:scale-[0.96] motion-reduce:transition-none motion-reduce:active:scale-100"
        data-testid="topbar-menu"
      >
        <Menu />
      </Button>

      <div className="flex items-center gap-2.5">
        <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
        <span className="text-ui font-semibold tracking-tight">JEE Guru</span>
      </div>

      <div className="flex-1" />

      <FullscreenButton />

      {/* TRACK-8 account slot: session state / login entry / menu */}
      <AccountSlot />
    </header>
  )
}
