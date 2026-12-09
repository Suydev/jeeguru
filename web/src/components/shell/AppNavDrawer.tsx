import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { AppNavItems, type AppNavKey, type AppNavProps } from './AppNavItems'

/**
 * Phone navigation (Suyash, 2026-12-09): the same list as the wide-screen
 * sidebar, as a left slide-in drawer over a scrim (the app's Sheet
 * primitive — Esc, scrim tap and focus handling included). Picking a
 * destination closes it. Lazy-loaded from the shell so the dialog primitive
 * stays out of the entry chunk, like every other panel.
 *
 * The panel slides its full width from the left, without its own fade, so it
 * reads as one physical surface. The shared Sheet primitive still owns focus,
 * Escape and scrim tap behaviour.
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
        className="w-[84vw] max-w-[320px] gap-0 bg-panel p-0 pt-[env(safe-area-inset-top)] data-starting-style:opacity-100 data-ending-style:opacity-100 data-[side=left]:data-starting-style:translate-x-[-100%] data-[side=left]:data-ending-style:translate-x-[-100%] lg:hidden"
        data-testid="app-nav-drawer"
      >
        <SheetHeader className="flex h-[52px] flex-none flex-row items-center gap-2.5 border-b border-border px-4 py-0">
          <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
          <SheetTitle className="text-ui font-semibold tracking-tight">
            jeerag
          </SheetTitle>
        </SheetHeader>
        <AppNavItems {...nav} onNavigate={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  )
}
