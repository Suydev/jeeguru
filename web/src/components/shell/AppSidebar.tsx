import { AppNavItems, type AppNavKey, type AppNavProps } from './AppNavItems'

/**
 * Wide-screen navigation (Suyash, 2026-12-09): a Quizrr-style left sidebar
 * holding every destination, so the top bar can stay sparse. Rendered only
 * at lg and up; the top bar's menu button collapses and restores it.
 */
export function AppSidebar(props: AppNavProps & { active: AppNavKey }) {
  return (
    <aside
      className="hidden w-[264px] flex-none flex-col border-r border-border bg-panel lg:flex"
      data-testid="app-sidebar"
    >
      <div className="flex h-[52px] flex-none items-center gap-2.5 border-b border-border px-4">
        <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
        <span className="text-ui font-semibold tracking-tight">jeerag</span>
      </div>
      <AppNavItems {...props} />
    </aside>
  )
}
