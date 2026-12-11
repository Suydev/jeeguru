// web/src/components/shell/AppNavDrawer.tsx
import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import {
  JG_BLUR,
  JG_OPTICS_BAR,
} from '@/components/liquid-glass-jeeguru/preset'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { AppNavItems, type AppNavKey, type AppNavProps } from './AppNavItems'

/**
 * Phone navigation: the same shared list as the wide-screen sidebar, as a
 * left slide-in drawer over a scrim (Esc, scrim tap, focus handling via
 * the Sheet primitive). Picking a destination OR a chat closes it via
 * onNavigate. Lazy-loaded from the shell.
 *
 * Material (Suyash, 2026-12-10): the drawer follows the identical
 * parent-child architecture as the desktop sidebar — SheetContent carries
 * sidebar-scene (the per-mode background image); an inner div is the
 * Liquid Glass host whose engine layer refracts that scene image (not
 * the page behind the drawer, and not a frosted-blur panel — his
 * ruling). Geometry (84vw / max-w-320px), scrim and focus behaviour
 * are unchanged. The safe-area padding moves to the inner div so the
 * glass covers the full SheetContent area and the content is
 * correctly inset below the notch.
 *
 * Shape (the curve pass, 2026-12-10): the drawer's open edge carries
 * the same continuous 28px curve as the desktop panel, and the brand
 * row's hairline is gone — separation by space, like the sidebar.
 */
export default function AppNavDrawer({
  open,
  onOpenChange,
  ...nav
}: AppNavProps & {
  active: AppNavKey
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="sidebar-scene w-[84vw] max-w-[320px] overflow-hidden rounded-r-[28px] p-0 data-starting-style:opacity-100 data-ending-style:opacity-100 data-[side=left]:data-starting-style:translate-x-[-100%] data-[side=left]:data-ending-style:translate-x-[-100%] lg:hidden"
        data-testid="app-nav-drawer"
      >
        {/* The glass host is an inner child of sidebar-scene so the
            engine refracts the scene image on the parent — the same
            parent-child relationship the desktop sidebar uses. */}
        <div
          data-glass-host=""
          className="sidebar-glass flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-r-[28px] pt-[env(safe-area-inset-top)]"
        >
          <GlassLayer material="tinted" tint={0.78} blur={JG_BLUR} optics={JG_OPTICS_BAR} />
          <SheetHeader className="flex h-[52px] flex-none flex-row items-center gap-2.5 px-4 py-0">
            <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
            <SheetTitle className="select-none text-ui font-semibold tracking-tight">
              JEE Guru
            </SheetTitle>
          </SheetHeader>
          <AppNavItems {...nav} onNavigate={() => onOpenChange(false)} />
        </div>
      </SheetContent>
    </Sheet>
  )
}
