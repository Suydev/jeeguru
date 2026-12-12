// web/src/components/shell/AppNavItems.tsx
import {
  BarChart3,
  BookCopy,
  BookMarked,
  BookOpenCheck,
  Brain,
  CalendarDays,
  History,
  Home,
  Layers,
  MoreHorizontal,
  NotebookText,
  Pin,
  Plus,
  Search,
  Flag,
  GalleryVertical,
  Settings,
  Sparkles,
  Wrench,
} from 'lucide-react'
import { useTheme } from 'next-themes'
import { useRef, useState, type ComponentType, type CSSProperties } from 'react'

import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import {
  JG_BLUR,
  JG_OPTICS_PILL,
} from '@/components/liquid-glass-jeeguru/preset'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ReportProblem } from './ReportProblem'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useMenuFit } from '@/lib/autoResize'
import { applyThemeWithSweep } from '@/lib/themeSweep'
import { cn } from '@/lib/utils'

export interface ChatSummary {
  id: string
  title: string
}

export interface AppNavProps {
  onNewChat: () => void
  onOpenPalette: () => void
  onOpenPastChats: () => void
  onOpenPyqPractice: () => void
  onOpenDailyChallenge: () => void
  onOpenConceptSheet: () => void
  /** Saved Concepts page (Library): marked Remembered / Not yet. */
  onOpenConcepts?: () => void
  conceptsNotYet?: number
  onOpenMissedConcepts: () => void
  missedCount?: number
  onOpenDeck: () => void
  deckDue?: number
  onOpenNotebook: () => void
  notebookCount?: number
  onOpenStats: () => void
  onOpenStudio?: () => void
  /** Study Tools page: browser-only drop/photo/calc/converter/QR. */
  onOpenTools?: () => void
  onOpenScroll?: () => void
  onOpenSettings: () => void
  /**
   * Additive chats region (Suyash, 2026-12-10): the student's own chats,
   * rendered as plain title rows inside the sidebar between the fixed
   * destinations and the fixed footer. All five props are optional —
   * when absent, the region shows a single quiet empty-state line.
   * Most recent first; pinnedIds holds the ids currently pinned.
   */
  chats?: ReadonlyArray<ChatSummary>
  pinnedIds?: ReadonlyArray<string>
  activeChatId?: string | null
  onOpenChat?: (id: string) => void
  onTogglePin?: (id: string) => void
}

export type AppNavKey =
  | 'home'
  | 'new'
  | 'search'
  | 'past'
  | 'pyq'
  | 'daily'
  | 'concepts'
  | 'saved-concepts'
  | 'missed'
  | 'deck'
  | 'notebook'
  | 'stats'
  | 'studio'
  | 'scroll'
  | 'settings'
  | 'tools'
  | 'report'

type ThemeValue = 'dark' | 'light' | 'scenery'

interface NavRow {
  key: AppNavKey
  label: string
  icon: ComponentType<{ className?: string }>
  action: () => void
  accent?: boolean
  badge?: number
  badgeLabel?: string
  hint?: string
  /** Apple-style NEW tag (Suyash, 2026-12-11): depth-rebuilt
   *  Concept Sheets carry it in the Library list. */
  newTag?: boolean
}

const THEME_MODES: { value: ThemeValue; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'scenery', label: 'Premium' },
]

/**
 * The selected finish (Suyash, 2026-12-10: "Apple style means Liquid
 * Glass"): the active row is a real Liquid Glass pill — the library
 * engine's material at the calibrated preset — carrying a film of
 * the accent at 10% ON the glass, so the row reads as TINTED GLASS.
 * The accent rail and accent icon keep it identifiable without
 * colour alone. Rendered as the row's first children; the row
 * itself is the glass host. Only one nav row and one chat row can
 * wear it at a time, so the engine cost stays at two small lenses.
 */
function SelectedGlass() {
  // No tint film of its own: the engine reads the host row's own
  // CSS background (bg-highlight/10) as the glass's surface colour,
  // which is what makes the material itself read as tinted glass.
  return <GlassLayer optics={JG_OPTICS_PILL} tint={0.35} blur={JG_BLUR} />
}

function CountBadge({ count, label }: { count: number; label: string }) {
  return (
    <span
      aria-label={label}
      className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-highlight px-1.5 font-mono text-[10px] font-semibold text-on-highlight tabular-nums"
    >
      {count}
    </span>
  )
}

/**
 * Apple-style NEW tag: a small tinted pill, not glass-on-glass —
 * the More menu already wears the Liquid Glass material, so the
 * tag is a solid accent pill (Apple Store
 * "New" treatment, in the app accent). Text, not colour alone.
 */
function NewTag() {
  return (
    <span
      aria-label="New"
      className="flex h-5 shrink-0 items-center justify-center rounded-full bg-highlight px-2 text-[10px] font-bold tracking-[0.08em] text-on-highlight uppercase"
    >
      New
    </span>
  )
}

/**
 * The one navigation list, shared verbatim by the desktop sidebar and the
 * phone drawer. Three zones, stacked:
 *
 *   1. DESTINATIONS — fixed, never scrolls: the four most-used rows
 *      (Home, New chat, Search, PYQ Practice) + the triple-dot More menu
 *      holding every other destination (Suyash, 2026-12-11).
 *   2. CHATS REGION — the only scroller, flex-1 min-h-0, separated
 *      from its neighbours by space alone (the curve pass removed the
 *      hairlines that used to frame it). "Pinned" (hidden when empty)
 *      above "Chats", both rendered as plain title rows on the Liquid
 *      Glass panel — no icons, no cards, no badges. Stable scroll
 *      gutter.
 *   3. FOOTER — fixed: three-mode theme segmented control.
 *
 * Material (Suyash, 2026-12-10): the sidebar panel is Liquid Glass over
 * a per-mode scene image. Rows sit PLAIN on that material — no
 * glass-on-glass. The selected finish (open chat or active nav row) is
 * the primary-element tint: accent fill + leading rail + accent icon.
 * aria-current is the semantic cue; the rail is the second visual cue.
 *
 * Pin affordance: a pinned chat's button shows at full strength (its state
 * reads at rest); an unpinned chat's button is faintly visible at rest
 * (opacity-25) and reaches full strength on hover/focus-within — touch
 * and keyboard both reach it without hover-only discovery.
 */
export function AppNavItems({
  active,
  onNavigate,
  onNewChat,
  onOpenPalette,
  onOpenPastChats,
  onOpenPyqPractice,
  onOpenDailyChallenge,
  onOpenConceptSheet,
  onOpenConcepts,
  conceptsNotYet,
  onOpenMissedConcepts,
  missedCount,
  onOpenDeck,
  deckDue,
  onOpenNotebook,
  notebookCount,
  onOpenStats,
  onOpenStudio,
  onOpenTools,
  onOpenScroll,
  onOpenSettings,
  chats,
  pinnedIds,
  activeChatId,
  onOpenChat,
  onTogglePin,
}: AppNavProps & {
  active: AppNavKey
  /** Drawer only: close after a destination or chat is chosen. */
  onNavigate?: () => void
}) {
  const { theme, setTheme } = useTheme()
  /** The control the student actually tapped, remembered on pointer
   *  down so the theme-change animation (themeSweep) can grow from
   *  it; keyboard changes fall back to the control itself. */
  const themeOriginRef = useRef<HTMLElement | null>(null)

  const selectedTheme: ThemeValue =
    theme === 'light' || theme === 'scenery' || theme === 'dark'
      ? theme
      : 'dark'

  const rows: NavRow[] = [
    // Home (Suyash, 2026-12-11): the menu had no way home — this
    // button opens a fresh new chat, named Home so it reads as home.
    { key: 'home', label: 'Home', icon: Home, action: onNewChat, accent: true },
    { key: 'new', label: 'New chat', icon: Plus, action: onNewChat, accent: true },
    { key: 'search', label: 'Search', icon: Search, action: onOpenPalette, hint: 'Ctrl+K' },
    { key: 'past', label: 'Past chats', icon: History, action: onOpenPastChats },
    { key: 'pyq', label: 'PYQ Practice', icon: BookOpenCheck, action: onOpenPyqPractice },
    { key: 'daily', label: 'Daily Challenge', icon: CalendarDays, action: onOpenDailyChallenge },
    { key: 'concepts', label: 'Concept Sheets', icon: BookMarked, action: onOpenConceptSheet, newTag: true },
    ...(onOpenConcepts
      ? [{
          key: 'saved-concepts' as const,
          label: 'Concepts',
          icon: Brain,
          action: onOpenConcepts,
          newTag: true,
          badge: conceptsNotYet || undefined,
          badgeLabel: conceptsNotYet ? `${conceptsNotYet} concepts not yet remembered` : undefined,
        }]
      : []),
    {
      key: 'missed',
      label: 'Missed Concepts',
      icon: BookCopy,
      action: onOpenMissedConcepts,
      badge: missedCount || undefined,
      badgeLabel: missedCount ? `${missedCount} missed concepts` : undefined,
    },
    {
      key: 'deck',
      label: 'Doubt Deck',
      icon: Layers,
      action: onOpenDeck,
      badge: deckDue || undefined,
      badgeLabel: deckDue ? `${deckDue} due` : undefined,
    },
    {
      key: 'notebook',
      label: 'Notebook',
      icon: NotebookText,
      action: onOpenNotebook,
      badge: notebookCount || undefined,
      badgeLabel: notebookCount ? `${notebookCount} saved` : undefined,
    },
    { key: 'stats', label: 'Study stats', icon: BarChart3, action: onOpenStats },
    ...(onOpenStudio
      ? [{ key: 'studio' as const, label: 'Guru Studio', icon: Sparkles, action: onOpenStudio }]
      : []),
    ...(onOpenScroll
      ? [{ key: 'scroll' as const, label: 'Scroll Reels', icon: GalleryVertical, action: onOpenScroll }]
      : []),
    ...(onOpenTools
      ? [{ key: 'tools' as const, label: 'Tools', icon: Wrench, action: onOpenTools, newTag: true }]
      : []),
  ]

  // Calm sidebar (Suyash, 2026-12-11): only the four most-used
  // destinations stay visible — Home, New chat, Search, PYQ Practice — and
  // everything else lives in the triple-dot More menu beneath them,
  // so the chats list gets the space. Badges hiding in the menu stay
  // discoverable: their total rides on the More row itself.
  const byKey = (k: AppNavKey) => rows.find((r) => r.key === k)
  const visibleRows = (['home', 'new', 'search', 'pyq'] as AppNavKey[])
    .map(byKey)
    .filter((r): r is NavRow => !!r)
  const menuGroups: { label: string; rows: NavRow[] }[] = [
    { label: 'Study', rows: ['scroll', 'daily', 'missed', 'deck'] },
    { label: 'Create', rows: ['studio', 'tools'] },
    { label: 'Library', rows: ['concepts', 'saved-concepts', 'notebook', 'past', 'stats'] },
  ].map((sec) => ({
    label: sec.label,
    rows: sec.rows.map((k) => byKey(k as AppNavKey)).filter((r): r is NavRow => !!r),
  })).filter((sec) => sec.rows.length > 0)
  const menuBadgeTotal = menuGroups.reduce(
    (sum, g) => sum + g.rows.reduce((a, r) => a + (r.badge ?? 0), 0),
    0,
  )
  const menuActive = menuGroups.some((g) => g.rows.some((r) => r.key === active))
  const [moreOpen, setMoreOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  // Automatic resizing (Suyash, 2026-12-11): the More menu fits the
  // real space below/above its button and scrolls inside — it used
  // to cap at 72vh from mid-page and run off the bottom on short
  // screens. See lib/autoResize + skills/website/auto-resize.md.
  const moreAnchorRef = useRef<HTMLDivElement | null>(null)
  const moreFit = useMenuFit(moreOpen, moreAnchorRef)

  const chatList = chats ?? []
  const pinnedSet = new Set(pinnedIds ?? [])
  const pinnedChats = chatList.filter((c) => pinnedSet.has(c.id))
  const otherChats = chatList.filter((c) => !pinnedSet.has(c.id))
  const hasAnyChats = chatList.length > 0

  const rowClass = (opts: { isActive: boolean; accent?: boolean }) =>
    cn(
      'group relative flex min-h-11 w-full items-center gap-2.5 [@media(max-height:700px)]:min-h-10 rounded-[16px] px-3 text-left text-ui outline-none transition-[background-color,color,transform,box-shadow] duration-state ease-out focus-visible:ring-2 focus-visible:ring-highlight focus-visible:ring-offset-2 focus-visible:ring-offset-panel active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100',
      opts.isActive
        ? 'bg-highlight/10 font-medium text-foreground'
        : opts.accent
          ? // Label in full ink, accent stays on the icon: lavender text
            // on the bright aurora scene was near-invisible (audit P1).
            'text-foreground hover:bg-raised'
          : 'text-foreground/85 hover:bg-raised hover:text-foreground',
    )

  const renderRow = (row: NavRow) => {
    const Icon = row.icon
    const isActive =
      row.key === 'home'
        ? active === 'home' || active === 'new'
        : row.key === 'new'
          ? false
          : active === row.key

    const iconClass = cn(
      'size-5 shrink-0 transition-colors duration-state ease-out',
      isActive
        ? 'text-highlight'
        : row.accent
          ? 'text-highlight group-hover:text-highlight-hover'
          : 'text-ink-3 group-hover:text-foreground',
    )

    return (
      <button
        key={row.key}
        type="button"
        data-glass-host={isActive ? '' : undefined}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => {
          row.action()
          onNavigate?.()
        }}
        className={rowClass({ isActive, accent: row.accent })}
      >
        {isActive ? <SelectedGlass /> : null}
        {isActive ? (
          <span
            aria-hidden="true"
            className="absolute left-1 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-highlight"
          />
        ) : null}
        <Icon className={iconClass} />
        <span className="min-w-0 flex-1 truncate">{row.label}</span>
        {row.newTag ? <NewTag /> : null}
        {row.badge ? (
          <CountBadge count={row.badge} label={row.badgeLabel ?? ''} />
        ) : null}
        {row.hint ? (
          <span className="hidden font-mono text-[10px] text-ink-3 lg:inline">
            {row.hint}
          </span>
        ) : null}
      </button>
    )
  }

  const renderMenuRow = (row: NavRow) => {
    const Icon = row.icon
    const isActive =
      row.key === 'home'
        ? active === 'home' || active === 'new'
        : row.key === 'new'
          ? false
          : active === row.key
    return (
      <DropdownMenuItem
        key={row.key}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => {
          setMoreOpen(false)
          row.action()
          // Report opens a dialog owned by this list: closing the phone
          // drawer here unmounts the list (and the just-opened dialog
          // with it), so the tap looked like it did nothing (audit P0).
          // The drawer closes when the dialog does (see onClose below).
          if (row.key !== 'report') onNavigate?.()
        }}
        className={cn(
          'min-h-11 items-center gap-2.5 rounded-[14px] px-3 text-ui',
          isActive && 'bg-highlight/12 font-medium',
        )}
      >
        <Icon
          aria-hidden
          className={cn('size-5 shrink-0', isActive ? 'text-highlight' : 'text-ink-3')}
        />
        <span className="min-w-0 flex-1 truncate">{row.label}</span>
        {row.newTag ? <NewTag /> : null}
        {row.badge ? (
          <CountBadge count={row.badge} label={row.badgeLabel ?? ''} />
        ) : null}
      </DropdownMenuItem>
    )
  }

  const renderChatRow = (chat: ChatSummary, isPinned: boolean) => {
    const isOpen = activeChatId === chat.id

    return (
      <div key={chat.id} className="group relative">
        <button
          type="button"
          data-glass-host={isOpen ? '' : undefined}
          aria-current={isOpen ? 'page' : undefined}
          onClick={() => {
            onOpenChat?.(chat.id)
            onNavigate?.()
          }}
          className={cn(
            'relative flex min-h-11 w-full items-center rounded-[16px] pl-3 pr-10 text-left text-ui outline-none transition-[background-color,color,transform,box-shadow] duration-state ease-out focus-visible:ring-2 focus-visible:ring-highlight focus-visible:ring-offset-2 focus-visible:ring-offset-panel active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100',
            isOpen
              ? 'bg-highlight/10 font-medium text-foreground'
              : 'text-ink-2 hover:bg-raised hover:text-foreground',
          )}
        >
          {isOpen ? <SelectedGlass /> : null}
          {isOpen ? (
            <span
              aria-hidden="true"
              className="absolute left-1 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-highlight"
            />
          ) : null}
          <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        </button>

        {onTogglePin ? (
          <button
            type="button"
            aria-label={isPinned ? `Unpin ${chat.title}` : `Pin ${chat.title}`}
            aria-pressed={isPinned}
            onClick={() => onTogglePin(chat.id)}
            className={cn(
              'absolute right-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md outline-none transition-opacity duration-state ease-out focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-highlight focus-visible:ring-offset-2 focus-visible:ring-offset-panel motion-reduce:transition-none',
              isPinned
                ? 'text-highlight opacity-100 hover:text-highlight-hover'
                : 'text-ink-3 opacity-25 hover:text-foreground group-hover:opacity-100 group-focus-within:opacity-100',
            )}
          >
            <Pin
              aria-hidden="true"
              className={cn('size-3.5', isPinned && 'fill-current')}
            />
          </button>
        ) : null}
      </div>
    )
  }

  const renderChatsRegion = () => {
    if (!hasAnyChats) {
      return (
        <p className="py-2 text-meta text-ink-3">No chats yet</p>
      )
    }

    return (
      <>
        {pinnedChats.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            <h3
              id="sidebar-chats-pinned"
              className="px-3 pb-1 pt-1 text-[11px] font-semibold tracking-[0.08em] text-ink-3 uppercase"
            >
              Pinned
            </h3>
            <div
              role="group"
              aria-labelledby="sidebar-chats-pinned"
              className="flex flex-col gap-0.5"
            >
              {pinnedChats.map((c) => renderChatRow(c, true))}
            </div>
          </div>
        ) : null}

        {otherChats.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            <h3
              id="sidebar-chats-recent"
              className={cn(
                'pb-1 text-meta font-semibold text-ink-3',
                pinnedChats.length > 0 ? 'pt-3' : 'pt-1',
              )}
            >
              Chats
            </h3>
            <div
              role="group"
              aria-labelledby="sidebar-chats-recent"
              className="flex flex-col gap-0.5"
            >
              {otherChats.map((c) => renderChatRow(c, false))}
            </div>
          </div>
        ) : null}
      </>
    )
  }

  return (
    <>
      <nav
        aria-label="App"
        className="sidebar-chats-scroll jg-auto-resize flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {/* Zone 1 — the three most-used destinations + the triple-dot
            More menu holding everything else (Suyash, 2026-12-11).
            Zone padding is 12px so the rows' 16px radius is concentric
            with the panel's 28px. */}
        <div className="flex flex-none flex-col gap-0.5 p-3 pb-1">
          {visibleRows.map(renderRow)}
          <div ref={moreAnchorRef} className="flex-none">
          <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label={
                    menuBadgeTotal
                      ? `More destinations, ${menuBadgeTotal} waiting inside`
                      : 'More destinations'
                  }
                  aria-current={menuActive ? 'page' : undefined}
                  data-testid="nav-more"
                  className={cn(rowClass({ isActive: menuActive }), 'justify-start')}
                />
              }
            >
              <MoreHorizontal
                aria-hidden
                className={cn(
                  'size-5 shrink-0',
                  menuActive ? 'text-highlight' : 'text-ink-3',
                )}
              />
              <span className="truncate">More</span>
              {menuBadgeTotal ? (
                <span className="ml-1 inline-flex">
                  <CountBadge
                    count={menuBadgeTotal}
                    label={`${menuBadgeTotal} waiting inside More`}
                  />
                </span>
              ) : null}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              side={moreFit.side}
              sideOffset={8}
              style={
                {
                  '--jg-menu-available-height': `${moreFit.maxHeight}px`,
                } as CSSProperties
              }
              className="max-h-[var(--jg-menu-available-height,72dvh)] w-[15rem] max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain"
            >
              {menuGroups.map((group, gi) => (
                <div key={group.label}>
                  {gi > 0 ? <DropdownMenuSeparator /> : null}
                  <p
                    aria-hidden="true"
                    className="px-3 pb-1 pt-2 text-[11px] font-semibold tracking-[0.08em] text-ink-3 uppercase"
                  >
                    {group.label}
                  </p>
                  {group.rows.map(renderMenuRow)}
                </div>
              ))}
              <DropdownMenuSeparator />
              {renderMenuRow({
                key: 'report',
                label: 'Report a problem',
                icon: Flag,
                action: () => setReportOpen(true),
              })}
              {renderMenuRow({
                key: 'settings',
                label: 'Settings',
                icon: Settings,
                action: onOpenSettings,
              })}
            </DropdownMenuContent>
          </DropdownMenu>
          </div>
        </div>

        {/* Zone 2 — CHATS REGION. The only scroller. Stable gutter so
            the scrollbar never displaces row content. */}
        <div
          data-testid="sidebar-chats"
          className="flex flex-col px-3 py-2"
        >
          {renderChatsRegion()}
        </div>
      </nav>

      {/* Zone 3 — FOOTER. Fixed. Three-mode theme control only;
          Settings lives in the More menu (Suyash, 2026-12-11).
          Values (dark/light/scenery), labels (Dark/Light/Premium), one-tap
          wiring and next-themes integration are byte-identical to send 2. */}
      <div className="flex flex-none flex-col gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {/* The shared segmented control (Apple rebuild OS-3): the
            selection is the kit's travelling glass lens. It drives
            next-themes directly, so Settings and the shell cannot
            disagree — the same wiring the hand-built grid had. */}
        <span
          className="block"
          onPointerDownCapture={(event) => {
            themeOriginRef.current = event.target as HTMLElement
          }}
        >
          <SegmentedControl
            className="jg-seg-full w-full"
            aria-label="Appearance theme"
            options={THEME_MODES}
            value={selectedTheme}
            onValueChange={(value) =>
              applyThemeWithSweep(setTheme, value, themeOriginRef.current)
            }
          />
        </span>
      </div>
      <ReportProblem
        open={reportOpen}
        onClose={() => {
          setReportOpen(false)
          onNavigate?.()
        }}
      />
    </>
  )
}
