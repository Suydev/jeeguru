import { Menu } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { AccountSlot } from '@/components/account/AccountSlot'
import { FullscreenButton } from './FullscreenButton'

export interface TopBarProps {
  /** Wide screens: collapse/restore the sidebar. Phones: open the drawer. */
  onMenuClick: () => void
}

/**
 * 52px opaque top bar, sparse at EVERY width (Suyash, 2026-12-09 — the
 * stuffed bar was "AI slop"): menu button, wordmark, fullscreen, account.
 * Every destination lives in the sidebar / drawer (AppNavItems); nothing
 * else may move in here. No blur, no glass.
 *
 * The menu button gets a subtle ease-out press (scale) only — enough to
 * feel physically connected to the sidebar glide it triggers. Switches off
 * under reduced motion.
 */
export function TopBar({ onMenuClick }: TopBarProps) {
  return (
    <header className="flex h-[52px] flex-none items-center gap-1 border-b border-border bg-panel px-2 sm:gap-1.5 sm:px-4 [&_button]:min-h-11 [&_button]:min-w-11">
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onMenuClick}
        aria-label="Navigation menu"
        className="text-ink-2 transition-transform duration-state ease-out active:scale-90 motion-reduce:transition-none motion-reduce:active:scale-100"
        data-testid="topbar-menu"
      >
        <Menu />
      </Button>

      <div className="flex items-center gap-2.5">
        <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
        <span className="text-ui font-semibold tracking-tight">jeerag</span>
      </div>

      <div className="flex-1" />

      <FullscreenButton />

      {/* TRACK-8 account slot: session state / login entry / menu */}
      <AccountSlot />
    </header>
  )
}
