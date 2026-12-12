import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { ArrowDown } from 'lucide-react'
import { toast } from '@/components/ui/sonner'

import { Toaster } from '@/components/ui/sonner'
import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import {
  JG_BLUR,
  JG_OPTICS_PILL,
  JG_TINT,
} from '@/components/liquid-glass-jeeguru/preset'
import { Composer, type Effort, type Mode, type Scope } from '@/components/shell/Composer'
import { TopBar } from '@/components/shell/TopBar'
import { AppSidebar } from '@/components/shell/AppSidebar'
import {
  loadPinnedChats,
  savePinnedChats,
  togglePinnedChat,
} from '@/lib/pinnedChats'
import { AnimatePresence } from 'motion/react'
import type { AppNavKey } from '@/components/shell/AppNavItems'
import { stageDisplay, stageLabel, stageToOrb } from '@/lib/agentStages'
import { parseAgentAppIntent } from '@/lib/agentAppTools'
import { attachBrief } from '@/lib/chatBrief'
import { cacheAgeText, webFetch, webSearch } from '@/lib/webSearch'
import { browserDataEnabled } from '@/lib/browserData'
import {
  runSearchTools,
  type SearchEvidence,
  type SearchToolRequest,
} from '@/lib/browserSearch'
import {
  fetchDrillQueue,
  fetchPyqMeta,
  loadProviderConfig,
  streamChat,
  type PyqChapterMeta,
  type WebSearchRequestItem,
} from '@/lib/api'
import { currentModelLabel, recordModelError } from '@/lib/errorLog'
import { fileToAskImage, MAX_ATTACHMENTS } from '@/lib/imageAttach'
import type { ConceptSheetTarget } from '@/components/shell/ConceptSheetDialog'
import {
  useConceptMarks,
  type ConceptMemoryMark,
} from '@/lib/conceptMemoryStore'
import { lazyWithReload } from '@/lib/lazyWithReload'
import { consumeUpdatedNotice, setUpdateBusy } from '@/lib/appUpdate'
import { setToastSurfaceReady } from '@/lib/animPerf'
import { useAuthSnapshot } from '@/lib/auth'
import { pushLocalChats, syncOnSignIn } from '@/lib/cloudBridge'
import { ThemeMeta } from '@/components/shell/ThemeMeta'
import { prepareAnswer } from '@/lib/answerPipeline'
import type { ChatPrintJob } from '@/components/shell/ChatPrintView'
import type { ExchangeData } from '@/lib/exchange'
import type { PageViewerTarget } from '@/components/shell/PageViewer'
import { syncAccountDeck, useDeckDue } from '@/lib/deckStore'
import { useNotebookCount } from '@/lib/notebookStore'
import {
  MORE_LIKE_THIS_EVENT,
  type MoreLikeThisQueue,
} from '@/lib/moreLikeThis'
import {
  persistableExchanges,
  readChat,
  titleFor,
} from '@/lib/chatStore'
import { useChatStore } from '@/lib/useChatStore'
import {
  configureSessionRestoreAccount,
  loadSessionRestore,
  patchSessionRestore,
  type RestorablePanel,
} from '@/lib/sessionRestore'
import {
  peekReturnPlace,
  popReturnPlace,
  pushReturnPlace,
  type ReturnPlace,
} from '@/lib/navReturn'
import type { OrbState } from 'thinking-orbs'

const PageViewer = lazyWithReload(async () => {
  const m = await import('@/components/shell/PageViewer')
  return { default: m.PageViewer }
})

const ChatPrintView = lazyWithReload(async () => {
  const m = await import('@/components/shell/ChatPrintView')
  return { default: m.ChatPrintView }
})

const PanelsMount = lazyWithReload(async () => {
  const m = await import('@/components/shell/PanelsMount')
  return { default: m.default }
})

// Guru Studio is a page in the main area, not a floating window
// (Suyash, 2026-12-11): sidebar stays, chat + composer step aside.
const StudioPage = lazyWithReload(async () => {
  const m = await import('@/components/studio/StudioPanel')
  return { default: m.default }
})

// Settings, Stats, Doubt Deck, Notebook and Concept Sheets are
// pages in the main area too (Suyash, 2026-12-11) — no floating
// windows for important features. Sidebar stays; chat steps aside.
const SettingsPage = lazyWithReload(async () => {
  const m = await import('@/components/shell/Panels')
  return { default: m.SettingsDialog }
})
const StatsPage = lazyWithReload(async () => {
  const m = await import('@/components/shell/Panels')
  return { default: m.StatsDialog }
})
const DeckPage = lazyWithReload(async () => {
  const m = await import('@/components/deck/DeckPanel')
  return { default: m.default }
})
const NotebookPage = lazyWithReload(async () => {
  const m = await import('@/components/notebook/NotebookPanel')
  return { default: m.NotebookPanel }
})
const ConceptSheetPage = lazyWithReload(async () => {
  const m = await import('@/components/shell/ConceptSheetDialog')
  return { default: m.ConceptSheetDialog }
})
const ConceptsPage = lazyWithReload(async () => {
  const m = await import('@/components/concepts/ConceptsPage')
  return { default: m.ConceptsPage }
})
const ToolsPage = lazyWithReload(async () => {
  const m = await import('@/components/tools/ToolsPage')
  return { default: m.ToolsPage }
})

const ScrollFeed = lazyWithReload(async () => {
  const m = await import('@/components/scroll/ScrollFeed')
  return { default: m.ScrollFeed }
})

const AppNavDrawer = lazyWithReload(async () => {
  const m = await import('@/components/shell/AppNavDrawer')
  return { default: m.default }
})

const ExchangeView = lazyWithReload(async () => {
  const m = await import('@/components/shell/Exchange')
  return { default: m.ExchangeView }
})

const InteractiveSolutionPanel = lazyWithReload(async () => {
  const m = await import('@/components/solution')
  return { default: m.InteractiveSolutionPanel }
})

const PyqDrillScreen = lazyWithReload(async () => {
  const m = await import('@/components/drill/PyqDrillScreen')
  return { default: m.default }
})


const STARTERS = [
  { kind: 'Derive', prompt: 'Derive the time period of a conical pendulum' },
  { kind: 'Understand', prompt: 'Explain why static friction is self-adjusting' },
  { kind: 'Compare', prompt: 'Rolling vs sliding friction — when does each apply?' },
  { kind: 'Practise', prompt: 'Give me a JEE Advanced style problem on rotational mechanics' },
]

const MODE_LABEL: Record<Mode, string> = {
  quick: 'Quick',
  adaptive: 'Adaptive',
  deep: 'Deep research',
}
const MODE_API: Record<Mode, 'quick' | 'auto' | 'deep'> = {
  quick: 'quick',
  adaptive: 'auto',
  deep: 'deep',
}
/** #30 — which chat to reopen after a reload, per device. */
const LAST_CHAT_KEY = 'jeeguru:chats:last-active:v1'

/** The last-open chat is per account, like the chats themselves: the
 *  bare key is the signed-out scratch value (and the pre-fix value). */
function lastChatKey(accountId: string | null): string {
  return accountId ? `${LAST_CHAT_KEY}:${accountId}` : LAST_CHAT_KEY
}
/** Which exchange's walk was open, per device — a reload mid-generation
 *  (the PWA auto-updates into new deployments) must reopen the walk
 *  instead of silently dropping the request the student was waiting on. */
const WALK_OPEN_KEY = 'jeeguru:walk:open:v1'
/** Wide-screen sidebar collapsed or not, per device. */
const SIDEBAR_KEY = 'jeeguru:shell:sidebar:v1'
/** #31 — the half-typed question, per device. */
const DRAFT_KEY = 'jeeguru:composer:draft:v1'
/** #32 — retrieval mode and source scope, per device. */
const MODE_KEY = 'jeeguru:composer:mode:v1'
const SCOPE_KEY = 'jeeguru:composer:scope:v1'
const EFFORT_KEY = 'jeeguru:composer:effort:v1'

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v !== null && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
  } catch {
    return fallback
  }
}

function writeStored(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    // Storage pressure or private mode: the composer still works.
  }
}

const SCOPE_LABEL: Record<Scope, string> = {
  notes: 'Notes',
  'notes-pyq': 'Notes + PYQ',
  pyq: 'PYQ only',
}
/** #23 — the backend's `kind` filter: null means the whole corpus. */
const SCOPE_KIND: Record<Scope, 'notes' | 'pyq' | null> = {
  notes: 'notes',
  'notes-pyq': null,
  pyq: 'pyq',
}

/**
 * #23 — PYQ-only is a third scope, but `ExchangeData.scopeKey` is typed
 * `'notes' | 'notes-pyq'` in `lib/exchange.ts`, which TRACK-3 owns. Until
 * that union is widened (asked of TRACK-3 by board note) the real
 * choice rides alongside as `scopeChoice`: chatStore persists exchanges by
 * spread, so it survives reload, and the eyebrow label is already free text.
 */
type ScopedExchange = ExchangeData & { scopeChoice?: Scope; effortChoice?: Effort }

function scopeOf(e: ExchangeData): Scope {
  return (e as ScopedExchange).scopeChoice ?? e.scopeKey
}

const UNREACHABLE =
  "I couldn't write the answer this time. Please try again."
/** Merge cloud chats before mounting the signed-in shell, bounded at 4 s. */
export function AuthenticatedApp({ accountId }: { accountId: string | null }) {
  const [synced, setSynced] = useState(false)

  // This shell mounts the app's toast surface (below); the animation
  // level's suggestions (lib/animPerf) hold until a surface exists.
  useEffect(() => {
    setToastSurfaceReady(true)
    return () => setToastSurfaceReady(false)
  }, [])

  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      if (live) setSynced(true)
    }, 1500)
    void Promise.all([
      syncOnSignIn(),
      // A deck that cannot be pulled must never block the shell: the panel
      // retries on open and shows its own error state.
      syncAccountDeck().catch(() => undefined),
    ]).finally(() => {
      if (live) {
        clearTimeout(timer)
        setSynced(true)
      }
    })
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [accountId])

  if (!synced) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <img
          src="/icons/icon.svg"
          alt=""
          className="size-10 animate-pulse rounded-lg"
        />
      </div>
    )
  }
  return <Shell />
}

function Shell() {
  const [panelsMounted, setPanelsMounted] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  /** #40 — seed for the palette when opened from the figures button. */
  const [paletteQuery, setPaletteQuery] = useState('')
  const [pastChatsOpen, setPastChatsOpen] = useState(false)
  const [pyqPracticeOpen, setPyqPracticeOpen] = useState(false)
  const [dailyChallengeOpen, setDailyChallengeOpen] = useState(false)
  const [conceptSheetOpen, setConceptSheetOpen] = useState(false)
  const [conceptsOpen, setConceptsOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [conceptSheetTarget, setConceptSheetTarget] = useState<ConceptSheetTarget | null>(null)
  /** Notebook reopen: the concept-sheet chapter to land on, if any. */
  const [conceptSheetChapter, setConceptSheetChapter] = useState<string | null>(null)
  const [activeDrillChapter, setActiveDrillChapter] = useState<PyqChapterMeta | null>(null)
  const [attemptSession, setAttemptSession] = useState<import('@/components/drill/PyqDrillScreen').AttemptSession | null>(null)
  // Navigation persistence (Suyash, 2026-12-11): every jump between
  // surfaces pushes the place being left; back/close pops it and
  // restores that exact place (drill -> concept -> back = same
  // drill, same question — drill progress itself is saved per
  // sitting in pyqDrillState). Empty stack = home/chat.
  const [returnStack, setReturnStack] = useState<ReturnPlace[]>([])
  const returnStackRef = useRef<ReturnPlace[]>([])
  const setReturnStackBoth = (next: ReturnPlace[]) => {
    returnStackRef.current = next
    setReturnStack(next)
  }
  const pushReturn = (place: ReturnPlace) =>
    setReturnStackBoth(pushReturnPlace(returnStackRef.current, place))
  /** Concept close that is really a jump elsewhere (concept ->
   *  attempt) must not pop the stack on its way out. */
  const suppressConceptReturn = useRef(false)
  const openAttempt = (qids: string[], startIndex: number, title?: string, opts?: { uniqueSet?: boolean; autoStartTimer?: boolean }) => {
    if (conceptSheetOpen) {
      // Concept -> attempt: remember the concept page so exiting
      // the attempt returns to it, not home.
      pushReturn({
        kind: 'concept',
        target: conceptSheetTarget,
        chapter: conceptSheetChapter,
      })
      suppressConceptReturn.current = true
      setConceptSheetOpen(false)
    }
    setAttemptSession({ qids, startIndex, title: title ?? 'Attempt question', uniqueSet: opts?.uniqueSet, autoStartTimer: opts?.autoStartTimer })
  }
  const [moreLikeThisQueue, setMoreLikeThisQueue] =
    useState<MoreLikeThisQueue | null>(null)
  const [statsOpen, setStatsOpen] = useState(false)
  const [studioOpen, setStudioOpen] = useState(false)
  const [scrollOpen, setScrollOpen] = useState(false)
  const [deckOpen, setDeckOpen] = useState(false)
  const [notebookOpen, setNotebookOpen] = useState(false)
  const [missedOpen, setMissedOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [printJob, setPrintJob] = useState<ChatPrintJob | null>(null)
  const [pageViewer, setPageViewer] = useState<{
    exchangeId: number
    target: PageViewerTarget
  } | null>(null)
  const [sourcesTarget, setSourcesTarget] = useState<{
    exchangeId: number
    focusKey: string | null
  } | null>(null)

  const opener =
    (set: (open: boolean) => void) =>
    () => {
      setPanelsMounted(true)
      set(true)
    }
  // One page at a time in the main area: opening a page closes the
  // others (dialogs used to stack; pages replace each other).
  const closeOtherPages = (keep: string) => {
    if (keep !== 'studio') setStudioOpen(false)
    if (keep !== 'settings') setSettingsOpen(false)
    if (keep !== 'stats') setStatsOpen(false)
    if (keep !== 'deck') setDeckOpen(false)
    if (keep !== 'notebook') setNotebookOpen(false)
    if (keep !== 'concepts') setConceptSheetOpen(false)
    if (keep !== 'saved-concepts') setConceptsOpen(false)
    if (keep !== 'tools') setToolsOpen(false)
  }
  const pageChange =
    (keep: string, set: (open: boolean) => void) =>
    (open: boolean) => {
      if (open) closeOtherPages(keep)
      set(open)
    }
  // These surfaces replace the page behind them too: without
  // closeOtherPages, Settings (or Studio/Tools/...) stayed mounted
  // under Search/PYQ and showed through the glass (live 2026-12-12).
  const openPalette = () => { closeOtherPages('chat'); opener(setPaletteOpen)() }
  const openPastChats = () => { closeOtherPages('chat'); opener(setPastChatsOpen)() }
  const openPyqPractice = () => { closeOtherPages('chat'); opener(setPyqPracticeOpen)() }
  const openDailyChallenge = () => { closeOtherPages('chat'); opener(setDailyChallengeOpen)() }
  const openConceptSheet = () => {
    setConceptSheetTarget(null)
    closeOtherPages('concepts')
    opener(setConceptSheetOpen)()
  }
  const openConcepts = () => {
    closeOtherPages('saved-concepts')
    opener(setConceptsOpen)()
  }
  /** Concepts page tap: jump to the exact marked concept in its sheet. */
  const openConceptFromSaved = (mark: ConceptMemoryMark) => {
    openConceptSheetFor({
      file: mark.file,
      topic: mark.topic ?? undefined,
      conceptId: mark.id,
    })
  }
  /** Another surface (a missed-concept card, PYQ browse, the palette,
   *  the Concepts page) asks the sheets to open at one chapter's notes. */
  const openConceptSheetFor = (target: ConceptSheetTarget) => {
    setPanelsMounted(true)
    closeOtherPages('concepts')
    setConceptSheetTarget(target)
    setConceptSheetOpen(true)
  }
  /** From a concept note's Practice button: resolve its bank chapter
   *  against the bank metadata and start that chapter's drill. */
  const practiceChapter = async (bankChapter: string, bankSubject: string) => {
    if (conceptSheetOpen) {
      pushReturn({
        kind: 'concept',
        target: conceptSheetTarget,
        chapter: conceptSheetChapter,
      })
      suppressConceptReturn.current = true
    }
    setConceptSheetOpen(false)
    try {
      const meta = await fetchPyqMeta()
      const chapter = meta.chapterDetails.find(
        (c) =>
          c.name.toLowerCase() === bankChapter.toLowerCase() &&
          (!bankSubject || c.subject.toLowerCase() === bankSubject.toLowerCase()),
      )
      if (chapter) setActiveDrillChapter(chapter)
      else toast('Chapter drill is unavailable for this note.')
    } catch {
      toast('Chapter drill is unavailable right now.')
    }
  }
  /** Concept Sheet -> Unique PYQs: chapter-wise only, never a
   *  full-paper/full-length unique test (Suyash, 2026-12-12). */
  const practiceUniqueChapter = async (bankChapter: string, bankSubject: string) => {
    try {
      const meta = await fetchPyqMeta()
      const chapter = meta.chapterDetails.find(
        (c) =>
          c.name.toLowerCase() === bankChapter.toLowerCase() &&
          (!bankSubject || c.subject.toLowerCase() === bankSubject.toLowerCase()),
      )
      if (!chapter) { toast('Unique PYQs are unavailable for this note.'); return }
      const q = await fetchDrillQueue({ chapterId: chapter.id, subject: [chapter.subject], uniqueOnly: true })
      if (!q.qids.length) { toast('No Unique PYQs for this chapter yet.'); return }
      openAttempt(q.qids, 0, `${chapter.name} · Unique PYQs`, { uniqueSet: true })
    } catch {
      toast('Unique PYQs are unavailable right now.')
    }
  }
  /** From a drill's missed-concept card: leave the drill (the onWalk
   *  precedent) and open the question's chapter notes. */
  const openChapterNoteFromDrill = (bankChapter: string, bankSubject: string, topicHint?: string | null) => {
    // Remember the exact drill being left: back from the concept
    // page restores it (same chapter/session; pyqDrillState holds
    // the question position), never home.
    pushReturn({
      kind: 'drill',
      drillChapter: activeDrillChapter
        ? (activeDrillChapter as unknown as Record<string, unknown>)
        : null,
      attemptSession,
    })
    setActiveDrillChapter(null)
    setAttemptSession(null)
    openConceptSheetFor({ bankChapter, bankSubject, topicHint })
  }
  /** Restore the place back should land on. True if one existed. */
  const restoreReturnPlace = (): boolean => {
    const { place, stack } = popReturnPlace(returnStackRef.current)
    if (!place) return false
    setReturnStackBoth(stack)
    if (place.kind === 'drill') {
      setConceptSheetOpen(false)
      setConceptSheetTarget(null)
      if (place.drillChapter) {
        setActiveDrillChapter(place.drillChapter as unknown as PyqChapterMeta)
      }
      if (place.attemptSession) setAttemptSession(place.attemptSession)
    } else {
      setActiveDrillChapter(null)
      setAttemptSession(null)
      setPanelsMounted(true)
      setConceptSheetTarget(place.target)
      setConceptSheetChapter(place.chapter)
      setConceptSheetOpen(true)
    }
    return true
  }
  /** Concept page close (X / back): return to where the student
   *  came from (the drill), home only when the stack is empty. */
  const closeConceptSheet = () => {
    if (suppressConceptReturn.current) {
      suppressConceptReturn.current = false
      setConceptSheetOpen(false)
      setConceptSheetTarget(null)
      return
    }
    if (peekReturnPlace(returnStackRef.current)?.kind === 'drill') {
      restoreReturnPlace()
      return
    }
    setConceptSheetOpen(false)
    setConceptSheetTarget(null)
  }
  /** Drill exit: back to the concept page it was opened from. */
  const exitDrill = () => {
    if (peekReturnPlace(returnStackRef.current)?.kind === 'concept') {
      restoreReturnPlace()
      return
    }
    setActiveDrillChapter(null)
    setAttemptSession(null)
  }
  const restoreReturnPlaceRef = useRef(restoreReturnPlace)
  restoreReturnPlaceRef.current = restoreReturnPlace
  const openStats = () => { closeOtherPages('stats'); opener(setStatsOpen)() }
  const openStudio = () => { closeOtherPages('studio'); opener(setStudioOpen)() }
  const openScroll = () => { closeOtherPages('chat'); setScrollOpen(true) }
  const openTools = () => { closeOtherPages('tools'); opener(setToolsOpen)() }
  const openDeck = () => { closeOtherPages('deck'); opener(setDeckOpen)() }
  const openNotebook = () => { closeOtherPages('notebook'); opener(setNotebookOpen)() }
  const openMissed = () => { closeOtherPages('chat'); opener(setMissedOpen)() }
  const openConceptSheetAt = (chapter: string) => {
    setConceptSheetChapter(chapter)
    setPanelsMounted(true)
    closeOtherPages('concepts')
    setConceptSheetOpen(true)
  }
  const openSettings = () => { closeOtherPages('settings'); opener(setSettingsOpen)() }
  // Agent app-control tools (Suyash, 2026-12-12): teacher may open
  // every study part; Settings/account/payment hard-blocked in the
  // parser and never reachable here. Answer keeps running behind.
  const runAgentAppTool = (question: string) => {
    const a = parseAgentAppIntent(question)
    if (!a) return
    toast(a.label)
    if (a.tool === 'blocked' || a.tool === 'open_walk') return
    if (a.tool === 'open_concept_sheet')
      openConceptSheetFor({ bankChapter: a.chapter, bankSubject: '' })
    else if (a.tool === 'open_drill') void practiceChapter(a.chapter, '')
    else if (a.tool === 'navigate') {
      const pages: Record<string, () => void> = {
        studio: openStudio, saved: openConcepts, search: openPalette,
        deck: openDeck, notebook: openNotebook, tools: openTools,
        stats: openStats, missed: openMissed, daily: openDailyChallenge,
        'past-chats': openPastChats, pyq: openPyqPractice,
        concepts: openConceptSheet,
      }
      pages[a.page]?.()
    }
  }
  const deckDue = useDeckDue()
  const conceptMarks = useConceptMarks()
  const notebookCount = useNotebookCount()

  // App navigation (Suyash, 2026-12-09): a sidebar on wide screens, a
  // slide-in drawer on phones — the top bar carries only the menu button,
  // the wordmark, fullscreen and the account. The collapse choice is per
  // device; the drawer mounts lazily on first use so the dialog primitive
  // stays out of the entry chunk, like every other panel.
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== 'closed'
    } catch {
      return true
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, sidebarOpen ? 'open' : 'closed')
    } catch {
      // Storage unavailable: the sidebar still toggles this session.
    }
  }, [sidebarOpen])
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [navMounted, setNavMounted] = useState(false)
  const onMenuClick = useCallback(() => {
    if (window.matchMedia('(min-width: 1024px)').matches) {
      setSidebarOpen((v) => !v)
    } else {
      setNavMounted(true)
      setDrawerOpen(true)
    }
  }, [])

  const [draft, setDraft] = useState(() => {
    try {
      return localStorage.getItem(DRAFT_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [mode, setMode] = useState<Mode>(() =>
    readStored<Mode>(MODE_KEY, ['quick', 'adaptive', 'deep'], 'adaptive'),
  )
  const [scope, setScope] = useState<Scope>(() =>
    readStored<Scope>(SCOPE_KEY, ['notes', 'notes-pyq', 'pyq'], 'notes-pyq'),
  )
  const [effort, setEffort] = useState<Effort>(() =>
    readStored<Effort>(EFFORT_KEY, ['auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], 'auto'),
  )
  // #31 / #32 — persist as the student types or toggles. Draft writes are
  // debounced so a fast typist does not hit storage on every keystroke.
  useEffect(() => {
    const t = window.setTimeout(() => {
      // Per-account draft once the account is known (see session
      // restore); the bare key is only the signed-out scratch value.
      const who = attachmentsRestoredFor.current
      const key =
        who && who !== 'signed-out' ? `${DRAFT_KEY}:${who}` : DRAFT_KEY
      writeStored(key, draft)
    }, 250)
    return () => window.clearTimeout(t)
  }, [draft])
  useEffect(() => writeStored(MODE_KEY, mode), [mode])
  useEffect(() => writeStored(SCOPE_KEY, scope), [scope])
  useEffect(() => writeStored(EFFORT_KEY, effort), [effort])
  // Images staged in the composer for the next question (data URLs,
  // downscaled on this device by lib/imageAttach). Session-only: a
  // staged-but-unsent image is not part of any chat yet.
  const [attachments, setAttachments] = useState<string[]>([])
  const attachmentsRestoredFor = useRef<string | null>(null)
  // Staged images survive reload/update too (downscaled data URLs;
  // storage failure just means this session only).
  useEffect(() => {
    const who = attachmentsRestoredFor.current
    if (!who) return
    try {
      const key =
        who !== 'signed-out'
          ? `${DRAFT_KEY}:images:${who}`
          : `${DRAFT_KEY}:images`
      if (attachments.length > 0) {
        localStorage.setItem(key, JSON.stringify(attachments))
      } else {
        localStorage.removeItem(key)
      }
    } catch {
      // Too large for storage: images stay for this session.
    }
  }, [attachments])
  const addImages = useCallback(
    async (files: File[]) => {
      const picked = files.filter((f) => f.type.startsWith('image/'))
      if (picked.length === 0) return
      setAttachments((prev) => {
        const room = MAX_ATTACHMENTS - prev.length
        if (room <= 0) {
          toast(`Up to ${MAX_ATTACHMENTS} images per question`)
          return prev
        }
        if (picked.length > room) {
          toast(`Only the first ${MAX_ATTACHMENTS} images were kept`)
        }
        // Process in the background, then append what succeeded —
        // staging never blocks typing.
        void (async () => {
          const urls: string[] = []
          for (const f of picked.slice(0, room)) {
            try {
              urls.push(await fileToAskImage(f))
            } catch {
              toast("That image couldn't be read")
            }
          }
          if (urls.length > 0) {
            setAttachments((p) => [...p, ...urls].slice(0, MAX_ATTACHMENTS))
          }
        })()
        return prev
      })
    },
    [],
  )
  const [exchanges, setExchanges] = useState<ExchangeData[]>([])
  const [walkExchangeId, setWalkExchangeId] = useState<number | null>(null)
  // Mirror the open walk so the boot restore below can reopen it after
  // a reload; closing the walk (or leaving the chat) clears the mirror.
  // The first run is skipped: on the restoring mount this effect would
  // fire with the initial null state and delete the mirror before the
  // boot restore (declared later) has read it.
  const walkMirrorArmed = useRef(false)
  useEffect(() => {
    if (!walkMirrorArmed.current) {
      walkMirrorArmed.current = true
      return
    }
    try {
      if (walkExchangeId === null) localStorage.removeItem(WALK_OPEN_KEY)
      else localStorage.setItem(WALK_OPEN_KEY, String(walkExchangeId))
    } catch {
      // Storage unavailable: the walk still works this session.
    }
  }, [walkExchangeId])
  const autoWalkIds = useRef(new Set<number>())
  const store = useChatStore()
  // TRACK-8: while signed in, local chat changes push to the cloud
  // (debounced; the bridge watermarks what already went up).
  const authSnapshot = useAuthSnapshot()
  const signedIn = authSnapshot.status === 'signed-in'
  // Sidebar pins (Suyash, 2026-12-10): a per-account on-device set of
  // chat ids (lib/pinnedChats), keyed by the signed-in account so two
  // accounts on one device never see each other's pins. The chats
  // themselves come from the store above — the same list Past chats
  // reads, one source of truth.
  const pinAccountId = authSnapshot.session?.account.id ?? null
  const [pinnedIds, setPinnedIds] = useState<string[]>(() =>
    loadPinnedChats(pinAccountId),
  )
  useEffect(() => {
    setPinnedIds(loadPinnedChats(pinAccountId))
  }, [pinAccountId])
  // Full session restore (Suyash, 2026-12-10): whatever panel/tab
  // was open when the tab closed reopens exactly there, per account,
  // across reloads and app-update refreshes.
  const sessionRestoredFor = useRef<string | null>(null)
  const [sessionRestoreArmed, setSessionRestoreArmed] = useState(false)
  useEffect(() => {
    configureSessionRestoreAccount(pinAccountId)
    const who = pinAccountId ?? 'signed-out'
    if (sessionRestoredFor.current === who) return
    sessionRestoredFor.current = who
    const rec = loadSessionRestore()
    if (rec.panel === 'conceptSheet' && (rec.drillChapter || rec.attemptSession)) {
      // Reloaded on a concept page opened from a drill: drill
      // waits as the return place, concept page shows first.
      pushReturn({
        kind: 'drill',
        drillChapter: rec.drillChapter,
        attemptSession: rec.attemptSession,
      })
    } else {
      if (rec.drillChapter) {
        setActiveDrillChapter(rec.drillChapter as unknown as PyqChapterMeta)
      }
      if (rec.attemptSession) setAttemptSession(rec.attemptSession)
    }
    if (rec.panel) {
      setPanelsMounted(true)
      const openers: Record<RestorablePanel, () => void> = {
        pastChats: () => setPastChatsOpen(true),
        pyqPractice: () => setPyqPracticeOpen(true),
        dailyChallenge: () => setDailyChallengeOpen(true),
        conceptSheet: () => {
          setConceptSheetTarget(rec.conceptSheetTarget)
          setConceptSheetChapter(rec.conceptSheetChapter)
          setConceptSheetOpen(true)
        },
        stats: () => setStatsOpen(true),
        studio: () => setStudioOpen(true),
        deck: () => setDeckOpen(true),
        notebook: () => setNotebookOpen(true),
        missed: () => setMissedOpen(true),
        settings: () => setSettingsOpen(true),
      }
      openers[rec.panel]()
    }
    // Draft + staged images are per account: another account on this
    // device never inherits half-typed words or photos.
    try {
      const draftKey = pinAccountId ? `${DRAFT_KEY}:${pinAccountId}` : DRAFT_KEY
      const savedDraft = localStorage.getItem(draftKey)
      if (savedDraft !== null) setDraft(savedDraft)
      const rawAtt = localStorage.getItem(
        pinAccountId ? `${DRAFT_KEY}:images:${pinAccountId}` : `${DRAFT_KEY}:images`,
      )
      if (rawAtt) {
        const parsed = JSON.parse(rawAtt) as unknown
        if (Array.isArray(parsed)) {
          setAttachments(
            parsed.filter((x): x is string => typeof x === 'string'),
          )
        }
      }
      attachmentsRestoredFor.current = who
    } catch {
      attachmentsRestoredFor.current = who
    }
    setSessionRestoreArmed(true)
  }, [pinAccountId])

  const openPanelName: RestorablePanel | null = settingsOpen
    ? 'settings'
    : studioOpen
      ? 'studio'
      : conceptSheetOpen
        ? 'conceptSheet'
        : pyqPracticeOpen
          ? 'pyqPractice'
          : dailyChallengeOpen
            ? 'dailyChallenge'
            : deckOpen
              ? 'deck'
              : notebookOpen
                ? 'notebook'
                : missedOpen
                  ? 'missed'
                  : statsOpen
                    ? 'stats'
                    : pastChatsOpen
                      ? 'pastChats'
                      : null
  useEffect(() => {
    if (!sessionRestoreArmed) return
    // Concept opened FROM a drill: the drill is the return place,
    // so it rides in the record too — a reload on the concept page
    // still has the drill to go back to.
    const returnTop = peekReturnPlace(returnStack)
    const behindDrill =
      conceptSheetOpen && returnTop?.kind === 'drill' ? returnTop : null
    patchSessionRestore({
      panel: openPanelName,
      conceptSheetTarget: conceptSheetOpen ? conceptSheetTarget : null,
      conceptSheetChapter: conceptSheetOpen ? conceptSheetChapter : null,
      drillChapter: activeDrillChapter
        ? (activeDrillChapter as unknown as Record<string, unknown>)
        : (behindDrill?.drillChapter ?? null),
      attemptSession: attemptSession ?? behindDrill?.attemptSession ?? null,
    })
  }, [
    sessionRestoreArmed,
    openPanelName,
    conceptSheetOpen,
    conceptSheetTarget,
    conceptSheetChapter,
    activeDrillChapter,
    attemptSession,
    returnStack,
  ])

  // Back button closes the open panel/drill instead of leaving the
  // app — the classic phone frustration. One history entry while any
  // overlay is open; UI closes consume it silently.
  const overlayOpen = Boolean(
    openPanelName || activeDrillChapter || attemptSession || walkExchangeId,
  )
  const historyPushed = useRef(false)
  const ignorePop = useRef(false)
  useEffect(() => {
    if (!sessionRestoreArmed) return
    if (overlayOpen && !historyPushed.current) {
      historyPushed.current = true
      try {
        window.history.pushState({ jeeguruOverlay: true }, '')
      } catch {
        historyPushed.current = false
      }
    } else if (!overlayOpen && historyPushed.current) {
      historyPushed.current = false
      ignorePop.current = true
      try {
        window.history.back()
      } catch {
        ignorePop.current = false
      }
    }
  }, [overlayOpen, sessionRestoreArmed])
  useEffect(() => {
    const onPop = () => {
      if (ignorePop.current) {
        ignorePop.current = false
        return
      }
      if (!historyPushed.current) return
      historyPushed.current = false
      // Browser/phone back pops ONE place, not everything: concept
      // -> drill, drill -> concept, only an empty stack goes home.
      if (peekReturnPlace(returnStackRef.current)?.kind === 'drill') {
        setWalkExchangeId(null)
      }
      if (restoreReturnPlaceRef.current()) {
        // The restored surface is still an overlay: re-arm the
        // history entry so the next back pops the next place.
        historyPushed.current = true
        try {
          window.history.pushState({ jeeguruOverlay: true }, '')
        } catch {
          historyPushed.current = false
        }
        return
      }
      setWalkExchangeId(null)
      setAttemptSession(null)
      setActiveDrillChapter(null)
      setPastChatsOpen(false)
      setPyqPracticeOpen(false)
      setDailyChallengeOpen(false)
      setConceptSheetOpen(false)
      setStatsOpen(false)
      setStudioOpen(false)
      setDeckOpen(false)
      setNotebookOpen(false)
      setMissedOpen(false)
      setSettingsOpen(false)
      setSourcesOpen(false)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const togglePin = (id: string) => {
    setPinnedIds((prev) => {
      const next = togglePinnedChat(prev, id)
      savePinnedChats(pinAccountId, next)
      return next
    })
  }
  const chatSummaries = store.chats
  useEffect(() => {
    if (!signedIn) return
    const t = setTimeout(() => {
      void pushLocalChats()
    }, 1500)
    return () => clearTimeout(t)
  }, [signedIn, chatSummaries])
  const controllers = useRef(new Map<number, AbortController>())
  const nextId = useRef(1)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const composerBoxRef = useRef<HTMLDivElement>(null)
  // The walk panel is fixed-position; it must stop exactly where the composer
  // starts, so the mode/scope chips stay tappable while a walk is open.
  const [composerH, setComposerH] = useState(150)
  useEffect(() => {
    const node = composerBoxRef.current
    if (!node) return
    const measure = () => setComposerH(node.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const scrollRef = useRef<HTMLDivElement>(null)
  // #36 — the thread follows the stream while the student is at the
  // bottom; scrolling up releases it and shows a jump-to-latest pill.
  const stuckRef = useRef(true)
  const [showLatestPill, setShowLatestPill] = useState(false)
  const scrollSaveAt = useRef(0)
  const onThreadScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const now = Date.now()
    if (now - scrollSaveAt.current > 400) {
      scrollSaveAt.current = now
      patchSessionRestore({ scrollTop: el.scrollTop })
    }
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight
    stuckRef.current = dist < 48
    setShowLatestPill(!stuckRef.current)
  }, [])
  const scrollToLatest = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    stuckRef.current = true
    setShowLatestPill(false)
    el.scrollTo({ top: el.scrollHeight })
  }, [])
  useEffect(() => {
    if (!stuckRef.current) return
    const el = scrollRef.current
    if (!el) return
    const raf = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight
    })
    return () => cancelAnimationFrame(raf)
  }, [exchanges])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPanelsMounted(true)
        setPaletteOpen((v) => !v)
      } else if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        // #34 — Ctrl+/ jumps to the composer from anywhere.
        e.preventDefault()
        composerRef.current?.focus()
      }
    }
    const onMoreLikeThis = (event: Event) => {
      const queue = (event as CustomEvent<MoreLikeThisQueue>).detail
      if (!queue?.questions?.length) return
      setMoreLikeThisQueue(queue)
      setPanelsMounted(true)
      setPyqPracticeOpen(true)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener(MORE_LIKE_THIS_EVENT, onMoreLikeThis)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(MORE_LIKE_THIS_EVENT, onMoreLikeThis)
    }
  }, [])

  const rememberChat = store.remember

  // Autosave the live chat to this device's store (debounced inside).
  useEffect(() => {
    rememberChat(exchanges)
  }, [exchanges, rememberChat])

  // #30 — a reload restores the chat that was open. The active id is
  // remembered per device; on first mount it is reopened if it was ever
  // saved. An unsaved new chat (or one evicted since) honestly stays empty
  // rather than reopening an older chat the student had left.
  const restored = useRef(false)
  const openChatFromStore = store.openChat
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    let lastId: string | null = null
    try {
      lastId = localStorage.getItem(lastChatKey(pinAccountId))
      // Pre-fix / signed-out value: it can only ever reopen a chat this
      // account owns, because openChat reads under the account's scope —
      // another account's id quietly restores nothing.
      if (!lastId && pinAccountId) lastId = localStorage.getItem(LAST_CHAT_KEY)
    } catch {
      return
    }
    if (!lastId) return
    const chat = openChatFromStore(lastId)
    if (chat && chat.exchanges.length > 0) {
      setExchanges(chat.exchanges)
      nextId.current = Math.max(0, ...chat.exchanges.map((e) => e.id)) + 1
      // A walk was open when the page went away (a redeploy reload, a
      // discarded tab): reopen it for the same exchange. The panel
      // re-runs its request — a generation that completed server-side
      // answers from the walk cache, and one that did not now reaches
      // its error state instead of having silently vanished.
      try {
        const rawWalkId = localStorage.getItem(WALK_OPEN_KEY)
        const walkId = rawWalkId === null ? NaN : Number(rawWalkId)
        if (Number.isInteger(walkId) && chat.exchanges.some((e) => e.id === walkId)) {
          setWalkExchangeId(walkId)
        } else if (rawWalkId !== null) {
          // Stale mirror (its exchange is gone): drop it so a later
          // chat reusing the id does not reopen a walk unasked.
          localStorage.removeItem(WALK_OPEN_KEY)
        }
      } catch {
        // No mirror readable: nothing to reopen.
      }
    }
  }, [openChatFromStore])

  const activeChatId = store.activeId
  useEffect(() => {
    if (!restored.current) return
    try {
      localStorage.setItem(lastChatKey(pinAccountId), activeChatId)
    } catch {
      // Storage pressure or private mode: the live chat still works.
    }
  }, [activeChatId, pinAccountId])

  const scrollRestored = useRef(false)
  useEffect(() => {
    if (!activeChatId) return
    patchSessionRestore({ scrollChatId: activeChatId })
  }, [activeChatId])
  useEffect(() => {
    if (scrollRestored.current || exchanges.length === 0) return
    scrollRestored.current = true
    const rec = loadSessionRestore()
    if (
      rec.scrollTop === null ||
      rec.scrollChatId !== activeChatId ||
      rec.scrollTop <= 0
    ) {
      return
    }
    const top = rec.scrollTop
    // Two frames: exchanges render, then land where the student left.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const el = scrollRef.current
        if (!el) return
        const max = el.scrollHeight - el.clientHeight
        if (top < max - 48) {
          stuckRef.current = false
          el.scrollTop = top
          setShowLatestPill(true)
        }
      }),
    )
  }, [exchanges, activeChatId])

  const patch = useCallback(
    (id: number, fn: (e: ExchangeData) => ExchangeData) => {
      setExchanges((xs) => xs.map((x) => (x.id === id ? fn(x) : x)))
    },
    [],
  )

  const send = (prompt?: string, options: { autoWalk?: boolean } = {}) => {
    const question = (prompt ?? draft).trim()
    // Staged images belong to composer sends only — a programmatic
    // prompt (a starter, a PYQ card) never silently inherits them. An
    // image with no typed words is a complete question on its own.
    const images =
      prompt === undefined && attachments.length > 0 ? attachments : undefined
    if (!question && !images) return
    if (question) runAgentAppTool(question)
    const id = nextId.current++
    if (options.autoWalk) autoWalkIds.current.add(id)
    const ex: ScopedExchange = {
      id,
      question,
      images,
      modeLabel: MODE_LABEL[mode],
      scopeLabel: SCOPE_LABEL[scope],
      modeKey: mode,
      // Narrow field keeps TRACK-3's type honest; scopeChoice carries PYQ-only.
      scopeKey: scope === 'pyq' ? 'notes-pyq' : scope,
      scopeChoice: scope,
      effortChoice: effort,
      phase: 'running',
      statusText: 'Preparing your evidence search',
      orbState: 'searching',
      ctx: null,
      variants: [],
      variantIdx: 0,
      liveText: '',
      regenerating: false,
      pyqChoice: [],
      errorMessage: null,
      webNote: null,
      openedKeys: [],
    }
    setExchanges((xs) => [...xs, ex])
    setDraft('')
    if (images) setAttachments([])
    // A new question always returns the thread to the latest exchange.
    stuckRef.current = true
    setShowLatestPill(false)
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
    })
    // run after state lands so runGeneration reads the fresh list
    setTimeout(() => {
      setExchanges((xs) => {
        void runGenerationWith(xs, id, false)
        return xs
      })
    }, 0)
  }

  // runGeneration closes over `exchanges`; this indirection lets send()
  // start generation against the just-created list.
  const runGenerationWith = async (
    xs: ExchangeData[],
    id: number,
    regenerate: boolean,
  ) => {
    const ex = xs.find((x) => x.id === id)
    if (!ex) return
    const fullHistory = xs
      .filter((x) => x.id !== id && x.variants.length > 0)
      .flatMap((x) => [
        {
          role: 'user' as const,
          // Images ride only their own turn's ask; in later turns the
          // history notes that one was shared, so a follow-up about
          // "the photo" still has its context.
          content: x.images?.length
            ? x.question
              ? `${x.question}\n(An image was shared with this question.)`
              : '(The student shared an image as their question.)'
            : x.question,
        },
        { role: 'assistant' as const, content: x.variants[x.variantIdx] ?? '' },
      ])
    // Browser-owned compaction (lib/chatBrief.ts): attach the on-device
    // brief of the older turns when one is cached, and send only the
    // uncovered turns as history. This also schedules the next idle-time
    // fold in the background — the ask itself never waits on compaction.
    const briefSend = await attachBrief(store.activeId, fullHistory)
    const history = briefSend.history
    const ctrl = new AbortController()
    controllers.current.set(id, ctrl)
    // Web search is the agent teacher's choice, not a client-side gate:
    // this browser never pattern-matches the question to decide. If the
    // agent's plan calls for the web, the server pauses the ask with a
    // web_search_request event; only then does this browser run the
    // search (providers answer here, not from the server) and resume
    // the same exchange with the results as evidence — see runPass.
    const kind = SCOPE_KIND[scopeOf(ex)]
    patch(id, (e) => ({ ...e, webNote: null }))
    let live = ''
    let flushTimer: ReturnType<typeof setTimeout> | null = null
    const flush = () => {
      flushTimer = null
      const text = live
      patch(id, (e) => ({ ...e, liveText: text }))
    }
    const queueFlush = () => {
      if (!flushTimer) flushTimer = setTimeout(flush, 50)
    }
    // Real-reason log (Settings → Error log): what actually failed
    // underneath the friendly line the student sees. On the BYO path the
    // provider's own error text reaches this code; on the default lane
    // the server may substitute a friendly line first, so the log holds
    // what reached the browser — recording never throws (errorLog
    // swallows its own failures).
    const logFailure = (message: string) => {
      const label = currentModelLabel(loadProviderConfig)
      recordModelError(label.where, label.model, message, {
        chatId: store.activeId || undefined,
        mode: MODE_API[ex.modeKey],
        questionLength: ex.question.length,
      })
    }
    let sawTerminalEvent = false
    // Web requests the agent chose during this ask, if any — set by the
    // web_search_request event and acted on between the two passes.
    // (A box, because the assignment happens inside runPass's loop.)
    const agentWebBox: { requests: WebSearchRequestItem[] | null } = {
      requests: null,
    }
    // Slice 3: search-tool requests the agent chose, run in this
    // browser over the on-device index between passes.
    const agentSearchBox: { requests: SearchToolRequest[] | null } = {
      requests: null,
    }
    const runPass = async (extra: {
      webEvidence?: { title: string; url: string; snippet: string }[]
      agentWeb?: 'fulfilled' | 'unavailable'
      searchEvidence?: SearchEvidence
      agentSearch?: 'fulfilled' | 'unavailable'
    }) => {
      for await (const ev of streamChat(
        {
          question: ex.question,
          images: ex.images,
          mode: MODE_API[ex.modeKey],
          effort:
            (ex as ScopedExchange).effortChoice &&
            (ex as ScopedExchange).effortChoice !== 'auto'
              ? ((ex as ScopedExchange).effortChoice as Exclude<Effort, 'auto'>)
              : undefined,
          kind,
          history,
          web_evidence: extra.webEvidence,
          agent_web: extra.agentWeb,
          browser_search: browserDataEnabled(),
          search_evidence: extra.searchEvidence,
          agent_search: extra.agentSearch,
          history_brief: briefSend.history_brief,
          history_pinned: briefSend.history_pinned,
          history_brief_upto: briefSend.history_brief_upto,
          // The chat this ask belongs to, so the server can attach what
          // it already knows about work done in it (a guided walk taken
          // from this chat is remembered for the teacher there).
          chat_id: store.activeId || undefined,
        },
        ctrl.signal,
      )) {
        switch (ev.type) {
          case 'status':
            patch(id, (e) => ({
              ...e,
              statusText: ev.message,
              orbState: stageToOrb(ev.stage),
            }))
            break
          case 'agent': {
            // shown only when a real agent event reports a stage (no timers)
            const shown = stageDisplay(ev)
            if (ev.stage && shown.statusText) patch(id, (e) => ({ ...e, ...shown }))
            break
          }
          case 'search_request':
            agentSearchBox.requests = ev.requests
            if (ev.webRequests.length) agentWebBox.requests = ev.webRequests
            patch(id, (e) => ({
              ...e,
              statusText: stageLabel('searching', 'search_notes'),
              orbState: stageToOrb('searching'),
            }))
            break
          case 'web_search_request':
            // The agent's plan called for the web. Nothing is final
            // yet — the requests run in this browser between passes.
            agentWebBox.requests = ev.requests
            patch(id, (e) => ({
              ...e,
              statusText: stageLabel('searching', 'web_search'),
              orbState: stageToOrb('searching'),
            }))
            break
          case 'context':
            patch(id, (e) => ({
              ...e,
              ctx: ev.ctx,
              statusText: `Reading ${ev.ctx.passages.length} passages · ${ev.ctx.diagrams.length} diagrams…`,
              orbState: 'solving' as OrbState,
            }))
            break
          case 'delta':
            live += ev.t
            queueFlush()
            patch(id, (e) =>
              e.orbState === 'composing'
                ? e
                : { ...e, orbState: 'composing' as OrbState, statusText: 'Writing the answer…' },
            )
            break
          case 'done': {
            // A web_pending "done" is a pause, not an ending: the
            // agent asked this browser for a web search, and the ask
            // resumes after runPass returns. Do not finalise.
            if (ev.webPending || ev.searchPending) break
            sawTerminalEvent = true
            if (flushTimer) clearTimeout(flushTimer)
            const finalText = live
            patch(id, (e) => ({
              ...e,
              phase: 'done',
              regenerating: false,
              liveText: '',
              variants: [...e.variants, finalText],
              variantIdx: e.variants.length,
              pyqChoice: ev.pyqChoice,
            }))
            if (!finalText.trim()) logFailure('The model returned an empty answer.')
            if (finalText.trim() && autoWalkIds.current.delete(id)) setWalkExchangeId(id)
            break
          }
          case 'error':
            sawTerminalEvent = true
            logFailure(ev.message)
            if (flushTimer) clearTimeout(flushTimer)
            if (regenerate) {
              patch(id, (e) => ({ ...e, regenerating: false, liveText: '' }))
              toast("Couldn't write another version", { description: ev.message })
            } else {
              patch(id, (e) => ({
                ...e,
                phase: 'failed',
                errorMessage: ev.message,
                liveText: '',
              }))
            }
            break
          case 'no_llm':
            sawTerminalEvent = true
            logFailure(ev.message)
            if (flushTimer) clearTimeout(flushTimer)
            patch(id, (e) => ({
              ...e,
              phase: 'no-llm',
              errorMessage: ev.message,
              liveText: '',
            }))
            break
        }
      }
    }
    // Silent transport retry (2026-12-10 live first-ask defect): the
    // server-side silent retry only covers an empty model turn. When
    // the stream itself drops before any answer text arrives
    // ("error decoding response body", ~32 s), retry the whole pass
    // here up to twice instead of showing failure on the first ask.
    // Never retry after answer text (would duplicate), after a
    // terminal event (the server already answered honestly), after
    // the student pressed Stop, or on an HTTP-status error.
    const runPassRetry = async (extra: Parameters<typeof runPass>[0]) => {
      for (let attempt = 0; ; attempt++) {
        try {
          await runPass(extra)
          return
        } catch (error) {
          const message =
            error instanceof Error && error.message ? error.message : ''
          if (
            attempt >= 2 ||
            live.trim() ||
            sawTerminalEvent ||
            ctrl.signal.aborted ||
            /\(\d{3}\)$/.test(message)
          ) {
            throw error
          }
          patch(id, (e) => ({
            ...e,
            statusText: 'Connection hiccup — trying again…',
            orbState: 'searching' as OrbState,
          }))
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
        }
      }
    }
    try {
      await runPassRetry({})
      const agentSearchRequests = agentSearchBox.requests
      if (
        agentSearchRequests &&
        agentSearchRequests.length > 0 &&
        !ctrl.signal.aborted
      ) {
        patch(id, (e) => ({
          ...e,
          statusText: stageLabel('searching', 'search_notes'),
          orbState: stageToOrb('searching'),
        }))
        const evidence = await runSearchTools(
          agentSearchRequests,
          ctrl.signal,
        ).catch(() => null)
        if (ctrl.signal.aborted) {
          patch(id, (e) => ({ ...e, phase: 'stopped', liveText: '' }))
        } else if (evidence) {
          const webReqs = agentWebBox.requests ?? []
          const found: { title: string; url: string; snippet: string }[] = []
          for (const reqItem of webReqs.slice(0, 3)) {
            if (reqItem.tool === 'web_fetch' && reqItem.url) {
              const fetched = await webFetch(reqItem.url, 4000, ctrl.signal).catch(
                () => null,
              )
              if (fetched?.ok && fetched.text) {
                found.push({
                  title: fetched.title,
                  url: fetched.url,
                  snippet: fetched.text.slice(0, 2000),
                })
              }
            } else if (reqItem.query) {
              const outcome = await webSearch(reqItem.query, 5, ctrl.signal).catch(
                () => null,
              )
              if (outcome?.ok) {
                for (const r of outcome.results) {
                  found.push({ title: r.title, url: r.url, snippet: r.snippet })
                }
              }
            }
          }
          await runPassRetry({
            searchEvidence: evidence,
            agentSearch: 'fulfilled',
            webEvidence: found.length ? found : undefined,
            agentWeb: webReqs.length
              ? found.length
                ? 'fulfilled'
                : 'unavailable'
              : undefined,
          })
        } else {
          await runPassRetry({ agentSearch: 'unavailable' })
        }
      }
      const agentWebRequests =
        agentSearchRequests && agentSearchRequests.length > 0
          ? null
          : agentWebBox.requests
      if (agentWebRequests && agentWebRequests.length > 0 && !ctrl.signal.aborted) {
        // The agent chose the web: run its requests HERE, in this
        // browser — cache first, so repeats are free and say their age —
        // then resume the same exchange with the results as evidence.
        // One round trip only: the resumed ask carries agent_web, so
        // the server treats the choice as answered and never asks twice.
        patch(id, (e) => ({
          ...e,
          statusText: stageLabel('searching', 'web_search'),
          orbState: stageToOrb('searching'),
        }))
        const found: { title: string; url: string; snippet: string }[] = []
        const seenUrls = new Set<string>()
        let sawFresh = false
        let cacheAt: number | undefined
        for (const reqItem of agentWebRequests.slice(0, 3)) {
          if (reqItem.tool === 'web_fetch' && reqItem.url) {
            const fetched = await webFetch(reqItem.url, 4000, ctrl.signal).catch(
              () => null,
            )
            if (fetched && fetched.ok && fetched.text && !seenUrls.has(fetched.url)) {
              seenUrls.add(fetched.url)
              found.push({
                title: fetched.title,
                url: fetched.url,
                snippet: fetched.text.slice(0, 2000),
              })
              sawFresh = true
            }
          } else if (reqItem.query) {
            const outcome = await webSearch(reqItem.query, 5, ctrl.signal).catch(
              () => null,
            )
            if (outcome && outcome.ok) {
              if (outcome.fromCache) cacheAt = outcome.cachedAt
              else sawFresh = true
              for (const r of outcome.results) {
                if (seenUrls.has(r.url)) continue
                seenUrls.add(r.url)
                found.push({ title: r.title, url: r.url, snippet: r.snippet })
              }
            }
          }
        }
        if (ctrl.signal.aborted) {
          patch(id, (e) => ({ ...e, phase: 'stopped', liveText: '' }))
        } else if (found.length > 0) {
          if (!sawFresh && cacheAt !== undefined) {
            // Every result came from the device cache, not a fresh
            // search — the exchange says so, with the results' age.
            patch(id, (e) => ({
              ...e,
              webNote: `Web results saved on this device ${cacheAgeText(cacheAt)} — not re-searched.`,
            }))
          }
          await runPassRetry({ webEvidence: found, agentWeb: 'fulfilled' })
        } else {
          // The providers honestly failed: the ask still completes,
          // notes-only, and the exchange carries the honest note.
          patch(id, (e) => ({
            ...e,
            webNote:
              'Web search unavailable for this question — answered from the notes only.',
          }))
          await runPassRetry({ agentWeb: 'unavailable' })
        }
      }
      patch(id, (e) => {
        if (e.phase !== 'running' && !e.regenerating) return e
        if (regenerate) return { ...e, regenerating: false, liveText: '' }
        return { ...e, phase: 'failed', errorMessage: UNREACHABLE, liveText: '' }
      })
      if (!sawTerminalEvent && !ctrl.signal.aborted) {
        logFailure('The answer stream ended early — no final answer arrived.')
      }
    } catch (error) {
      if (flushTimer) clearTimeout(flushTimer)
      const message = error instanceof Error && error.message ? error.message : UNREACHABLE
      // Student-facing text: only the server's own HTTP error messages
      // (streamChat appends the status, e.g. "(413)") are written for
      // students. A transport failure's raw engine text ("error decoding
      // response body", "Failed to fetch") is not — the student gets the
      // friendly line, and the raw text still lands in the error log via
      // logFailure(message) below.
      const studentMessage = /\(\d{3}\)$/.test(message) ? message : UNREACHABLE
      if (ctrl.signal.aborted) {
        patch(id, (e) => {
          if (regenerate) return { ...e, regenerating: false, liveText: '' }
          const partial = live.trim()
          return {
            ...e,
            phase: 'stopped',
            liveText: '',
            variants: partial ? [...e.variants, live] : e.variants,
            variantIdx: partial ? e.variants.length : e.variantIdx,
          }
        })
      } else if (regenerate) {
        logFailure(message)
        patch(id, (e) => ({ ...e, regenerating: false, liveText: '' }))
        toast("Couldn't write another version", { description: studentMessage })
      } else {
        logFailure(message)
        patch(id, (e) => ({
          ...e,
          phase: 'failed',
          errorMessage: studentMessage,
          liveText: '',
        }))
      }
    } finally {
      controllers.current.delete(id)
    }
  }

  const regenerate = (id: number) => {
    patch(id, (e) => ({ ...e, regenerating: true, liveText: '' }))
    void runGenerationWith(exchanges, id, true)
  }

  const retry = (id: number) => {
    patch(id, (e) => ({
      ...e,
      phase: 'running',
      errorMessage: null,
      statusText: 'Preparing your evidence search',
      orbState: 'searching',
    }))
    void runGenerationWith(exchanges, id, false)
  }

  const stopRunning = () => {
    for (const [, ctrl] of controllers.current) ctrl.abort()
  }
  const anyRunning = exchanges.some(
    (e) => e.phase === 'running' || e.regenerating,
  )
  // Grounding honesty: when the latest finished answer found no
  // matching passages (the same state its header badges as "No
  // matches"), the composer footer must not keep claiming the answers
  // are grounded in the sources. The answer's own citations are part of
  // the test: an answer that cites passages IS grounded in them, even
  // when the retrieval bookkeeping recorded an empty set (a diverged
  // context can survive a regenerate, a cache replay or a chat
  // restore) — the footer must never contradict the answer above it.
  const lastExchange = exchanges[exchanges.length - 1]
  const lastAnswerCited =
    lastExchange?.ctx && lastExchange.phase === 'done'
      ? prepareAnswer(
          lastExchange.variants[lastExchange.variantIdx] ??
            lastExchange.liveText,
          lastExchange.ctx.passages,
        ).citations.length
      : 0
  const lastAnswerNoMatch = Boolean(
    lastExchange?.ctx &&
      lastExchange.phase === 'done' &&
      lastAnswerCited === 0 &&
      lastExchange.ctx.passages.length === 0 &&
      (lastExchange.ctx.evidence?.label === 'EMPTY' ||
        lastExchange.ctx.evidence?.label === 'IRRELEVANT'),
  )

  // One quiet line after an automatic update swapped the build —
  // shown once, nothing to act on.
  useEffect(() => {
    if (consumeUpdatedNotice()) toast('Updated to the latest version')
  }, [])


  const walkExchange = useMemo(
    () =>
      walkExchangeId === null
        ? null
        : (exchanges.find((e) => e.id === walkExchangeId) ?? null),
    [exchanges, walkExchangeId],
  )
  const walkRequest = useMemo(
    () => {
      if (!walkExchange) return null
      const base = {
        question: walkExchange.question,
        answer: walkExchange.variants[walkExchange.variantIdx] ?? '',
        passages: walkExchange.ctx?.passages ?? [],
        scope: walkExchange.scopeKey,
      }
      // The language the student last picked inside a walk (or English
      // by default): the next walk is generated in it from the start.
      let language: 'en' | 'hi' = 'en'
      try {
        if (localStorage.getItem('jeeguru.walkLang') === 'hi') language = 'hi'
      } catch { /* private mode: English */ }
      // When the question being walked is one of the bank questions the
      // teacher picked for this exchange, its real options ride along —
      // they power the walk's last-resort choice question, built from
      // the bank's own options, never invented ones.
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
      const q = norm(walkExchange.question)
      const pick = walkExchange.pyqChoice.find((p) => {
        const stem = norm(p.stem_text ?? '')
        return Boolean(stem) && (stem === q
          || (stem.length > 40 && (q.includes(stem) || stem.includes(q))))
      })
      const options = pick?.options?.map((o) => o.text).filter(Boolean) ?? []
      if (!pick || options.length < 2) return { ...base, language }
      const correctIds = new Set((pick.correct ?? []).map(String))
      const correctAnswer = pick.answer_text
        ?? pick.options?.find((o) => correctIds.has(String(o.id)))?.text
      return {
        ...base,
        language,
        options,
        ...(correctAnswer ? { correctAnswer } : {}),
        // The bank's own HTML for the question rides along so the
        // walk's question panel can show its table (a match-the-lists
        // question's lists live only in the HTML).
        ...(pick.stem_html ? { questionHtml: pick.stem_html } : {}),
      }
    },
    [walkExchange],
  )

  // Automatic app updates (lib/appUpdate) must never reload over live
  // work: an answer streaming, a walk on screen, a drill/challenge
  // open, or an unsent composer draft (text or images). While any of
  // these holds, the downloaded update waits for the first idle moment.
  useEffect(() => {
    setUpdateBusy('stream', anyRunning)
    setUpdateBusy('walk', !!walkExchange)
    setUpdateBusy('drill', !!activeDrillChapter || !!attemptSession)
    setUpdateBusy('draft', draft.trim().length > 0 || attachments.length > 0)
    return () => {
      // Leaving the signed-in shell (sign-out) clears every blocker so
      // the landing page is never held back by a stale one.
      setUpdateBusy('stream', false)
      setUpdateBusy('walk', false)
      setUpdateBusy('drill', false)
      setUpdateBusy('draft', false)
    }
  }, [anyRunning, walkExchange, activeDrillChapter, attemptSession, draft, attachments])

  const newChat = () => {
    stopRunning()
    closeOtherPages('chat')
    store.startNewChat(exchanges)
    setWalkExchangeId(null)
    autoWalkIds.current.clear()
    setExchanges([])
    setDraft('')
    toast('Started a new chat')
  }

  const restoreChat = (id: string) => {
    const chat = store.openChat(id)
    if (chat) {
      stopRunning()
      setWalkExchangeId(null)
      autoWalkIds.current.clear()
      setExchanges(chat.exchanges)
      nextId.current = Math.max(0, ...chat.exchanges.map((e) => e.id)) + 1
    }
  }

  // Addendum 3 — deleting the chat that is on screen must clear the thread
  // too. Otherwise the next autosave writes it straight back under a live
  // id and the row returns, which is what "deleted" must never mean.
  const deleteChat = (id: string) => {
    const wasOpen = id === store.activeId
    if (wasOpen) {
      stopRunning()
      setWalkExchangeId(null)
      autoWalkIds.current.clear()
      setExchanges([])
      store.startNewChat([])
    }
    store.deleteChat(id)
    toast(wasOpen ? 'Chat deleted. Started a new one.' : 'Chat deleted')
  }

  // Addendum 3 — the chat as a PDF file on the device, read from the store
  // so a chat that is not open downloads without being opened first. The
  // PDF is rasterised from ChatPrintView's re-render of the chat (the
  // old hand-rolled writer printed raw LaTeX and '?' for maths symbols);
  // the view saves the file directly — no print dialog — and unmounts.
  const downloadChat = (id: string) => {
    const chat = id === store.activeId ? null : readChat(id)
    const list = chat?.exchanges ?? persistableExchanges(exchanges)
    const title = chat?.title ?? titleFor(list)
    if (list.length === 0) {
      toast('Nothing to download in this chat yet')
      return
    }
    setPrintJob({
      title,
      exchanges: list,
      savedAt: chat?.updatedAt ?? Date.now(),
    })
  }

  const openSourcesFor = useCallback(
    (exchangeId: number, focusKey: string | null = null) => {
      setPanelsMounted(true)
      setSourcesTarget({ exchangeId, focusKey })
      setSourcesOpen(true)
    },
    [],
  )

  const sourcesExchange = useMemo(
    () => exchanges.find((x) => x.id === sourcesTarget?.exchangeId) ?? null,
    [exchanges, sourcesTarget],
  )
  const sourcesCitations = useMemo(() => {
    if (!sourcesExchange?.ctx) return []
    const text =
      sourcesExchange.variants[sourcesExchange.variantIdx] ?? ''
    return prepareAnswer(text, sourcesExchange.ctx.passages).citations
  }, [sourcesExchange])

  const markCheckedFor = useCallback(
    (exchangeId: number, key: string) => {
      patch(exchangeId, (e) =>
        e.openedKeys.includes(key)
          ? e
          : { ...e, openedKeys: [...e.openedKeys, key] },
      )
    },
    [patch],
  )

  const markChecked = useCallback(
    (key: string) => {
      if (sourcesTarget) markCheckedFor(sourcesTarget.exchangeId, key)
    },
    [sourcesTarget, markCheckedFor],
  )

  const openPageFor = useCallback(
    (exchangeId: number, file: string, page: number, excerpt?: string) => {
      const exchange = exchanges.find((e) => e.id === exchangeId)
      const citedPages = exchange?.ctx
        ? prepareAnswer(
            exchange.variants[exchange.variantIdx] ?? exchange.liveText,
            exchange.ctx.passages,
          ).citations
            .filter((citation) => citation.file === file)
            .map((citation) => citation.page)
        : [page]
      const passage = exchange?.ctx?.passages.find(
        (item) => item.file === file && item.page === page,
      )
      setPageViewer({
        exchangeId,
        target: {
          file,
          page,
          excerpt: excerpt ?? passage?.text,
          citedPages,
          nonce: Date.now(),
        },
      })
    },
    [exchanges],
  )

  // Stable while one viewer is open: the viewer's "page shown" effect must
  // fire once per page, not once per shell render.
  const viewerExchangeId = pageViewer?.exchangeId ?? null
  const onViewerPageOpened = useCallback(
    (file: string, page: number) => {
      if (viewerExchangeId !== null) {
        markCheckedFor(viewerExchangeId, `${file}|${page}`)
      }
    },
    [viewerExchangeId, markCheckedFor],
  )

  // #6 — Edit forks the thread at that question: it and everything below
  // it are discarded, and the question returns to the composer to re-ask.
  const editQuestion = (q: string, exchangeId?: number) => {
    if (exchangeId !== undefined) {
      const idx = exchanges.findIndex((x) => x.id === exchangeId)
      if (idx >= 0) {
        const dropped = exchanges.slice(idx)
        for (const x of dropped) {
          controllers.current.get(x.id)?.abort()
          autoWalkIds.current.delete(x.id)
        }
        if (walkExchangeId !== null && dropped.some((x) => x.id === walkExchangeId)) {
          setWalkExchangeId(null)
        }
        setExchanges(exchanges.slice(0, idx))
      }
    }
    setDraft(q)
    composerRef.current?.focus()
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }

  // The sidebar/drawer marks the destination whose panel is open; with
  // nothing open the student is on the chat itself.
  const activeNav: AppNavKey = paletteOpen
    ? 'search'
    : pastChatsOpen
      ? 'past'
      : pyqPracticeOpen
        ? 'pyq'
        : dailyChallengeOpen
          ? 'daily'
          : conceptsOpen
            ? 'saved-concepts'
              : conceptSheetOpen
                ? 'concepts'
                : deckOpen
                  ? 'deck'
                  : notebookOpen
                ? 'notebook'
                : missedOpen
                  ? 'missed'
                : scrollOpen
                  ? 'scroll'
                  : studioOpen
                    ? 'studio'
                  : statsOpen
                    ? 'stats'
                  : settingsOpen
                    ? 'settings'
                    : toolsOpen
                      ? 'tools'
                      : 'new'
  const navProps = {
    onNewChat: newChat,
    onOpenPalette: openPalette,
    onOpenPastChats: openPastChats,
    onOpenPyqPractice: openPyqPractice,
    onOpenDailyChallenge: openDailyChallenge,
    onOpenConceptSheet: openConceptSheet,
    onOpenConcepts: openConcepts,
    conceptsNotYet: conceptMarks.filter((m) => m.status === 'not-yet').length,
    onOpenDeck: openDeck,
    deckDue,
    onOpenNotebook: openNotebook,
    onOpenMissedConcepts: openMissed,
    notebookCount: notebookCount || undefined,
    onOpenStats: openStats,
    onOpenStudio: openStudio,
    onOpenScroll: openScroll,
    onOpenTools: openTools,
    onOpenSettings: openSettings,
    chats: store.chats,
    pinnedIds,
    activeChatId: store.activeId,
    onOpenChat: restoreChat,
    onTogglePin: togglePin,
    active: activeNav,
  }

  const pageOpen =
    studioOpen || settingsOpen || statsOpen || deckOpen || notebookOpen || conceptSheetOpen || conceptsOpen || toolsOpen

  return (
    <div
      className="flex h-dvh bg-background text-foreground"
      style={{ '--composer-h': `${composerH}px` } as CSSProperties}
    >
      <ThemeMeta />
      <AnimatePresence initial={false}>
        {sidebarOpen && <AppSidebar key="app-sidebar" {...navProps} />}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
      {/* The top panel floats on the same insets as the sidebar panel
          (Suyash, 2026-12-10): 12px off the window edges on wide
          screens, 8px on phones. With the sidebar open at lg the left
          inset comes from the sidebar shell's own float gap instead,
          so the two panels sit exactly one gap (12px) apart and their
          top edges align; the padding easing keeps the corner calm
          while the sidebar glides. */}
      <div
        data-topbar-float=""
        className={`flex-none px-2 pt-2 transition-[padding] duration-[240ms] ease-out motion-reduce:transition-none sm:px-3 sm:pt-3 ${sidebarOpen ? 'lg:pl-0' : ''}`}
      >
        <TopBar onMenuClick={onMenuClick} />
      </div>

      <main
        ref={scrollRef}
        onScroll={onThreadScroll}
        className="flex-1 overflow-y-auto"
      >
        {pageOpen ? (
          <Suspense fallback={null}>
            {studioOpen && (
              <StudioPage
                open={studioOpen}
                onOpenChange={setStudioOpen}
                accountId={pinAccountId}
                onAttemptPyq={openAttempt}
                onOpenConceptSheetAt={openConceptSheetAt}
              />
            )}
            {settingsOpen && (
              <SettingsPage open={settingsOpen} onOpenChange={setSettingsOpen} />
            )}
            {statsOpen && (
              <StatsPage open={statsOpen} onOpenChange={setStatsOpen} />
            )}
            {deckOpen && (
              <DeckPage open={deckOpen} onOpenChange={setDeckOpen} />
            )}
            {notebookOpen && (
              <NotebookPage
                open={notebookOpen}
                onOpenChange={setNotebookOpen}
                onOpenQuestion={(qid) => openAttempt([qid], 0, 'From your Notebook')}
                onPracticeQuestions={(qids, startIndex, title, autoStartTimer) =>
                  openAttempt(qids, startIndex, title, { autoStartTimer })
                }
                onOpenPage={(file, page, excerpt) => openPageFor(-1, file, page, excerpt)}
                onOpenConceptSheet={(chapter) => openConceptSheetAt(chapter)}
              />
            )}
            {toolsOpen && (
              <ToolsPage open={toolsOpen} onOpenChange={setToolsOpen} />
            )}
            {conceptsOpen && (
              <ConceptsPage
                open={conceptsOpen}
                onOpenChange={setConceptsOpen}
                onOpenConcept={openConceptFromSaved}
                onOpenConceptSheets={openConceptSheet}
              />
            )}
            {conceptSheetOpen && (
              <ConceptSheetPage
                open={conceptSheetOpen}
                onOpenChange={(open) => {
                  if (open) setConceptSheetOpen(true)
                  else closeConceptSheet()
                }}
                chapterRequest={conceptSheetChapter}
                onChapterRequestConsumed={() => setConceptSheetChapter(null)}
                target={conceptSheetTarget}
                onOpenPage={(file, page) => openPageFor(-1, file, page)}
                onPracticeChapter={(bankChapter, bankSubject) =>
                  void practiceChapter(bankChapter, bankSubject)
                }
                onPracticeUniqueChapter={(bankChapter, bankSubject) =>
                  void practiceUniqueChapter(bankChapter, bankSubject)
                }
                onAttemptPyq={openAttempt}
              />
            )}
          </Suspense>
        ) : (
        <div className="mx-auto w-full max-w-[860px] px-4 pt-10 pb-12 sm:px-6">
          {exchanges.length === 0 && (
            <>
              <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
                Study from your sources
              </p>
              <h1 className="mt-2 font-serif text-display font-semibold tracking-[-0.02em]">
                Ask a question. Work from the evidence.
              </h1>
              <p className="mt-2 max-w-[62ch] text-ui text-ink-2">
                Get an answer grounded in your notes and JEE papers, with the
                source page beside every claim.
              </p>
              <p className="mt-4 text-meta text-ink-3">
                Search → Understand → Check the source
              </p>
              <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {STARTERS.map((s) => (
                  <button
                    key={s.kind}
                    type="button"
                    onClick={() => send(s.prompt)}
                    className="rounded-lg border border-border bg-panel p-3 text-left transition-colors duration-state hover:border-border-strong hover:bg-raised"
                  >
                    <span className="text-meta font-medium tracking-[0.08em] text-highlight uppercase">
                      {s.kind}
                    </span>
                    <span className="mt-1 block text-ui">{s.prompt}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          <Suspense fallback={null}>
            {exchanges.map((ex, i) => (
              <ExchangeView
                key={ex.id}
                data={ex}
                miniEligible={i === exchanges.length - 1}
                isLatest={i === exchanges.length - 1}
                onOpenCitation={(id, c) =>
                  openPageFor(id, c.file, c.page)
                }
                onOpenWalk={
                  ex.phase === 'done' &&
                  (ex.variants[ex.variantIdx] ?? '').trim().length > 0
                    ? (id) => {
                        autoWalkIds.current.clear()
                        setWalkExchangeId(id)
                      }
                    : undefined
                }
                onAskPyq={(question, walkAfterAnswer) => {
                  setWalkExchangeId(null)
                  send(question, { autoWalk: walkAfterAnswer })
                }}
                onAttemptPyq={openAttempt}
                onContinue={
                  // #33 — resume follow-up; the partial answer travels in
                  // history. Latest exchange only, so "the previous
                  // answer" is never ambiguous. A finished revision part
                  // passes its own message naming the remaining topics,
                  // so Continue resumes the chapter course at the next
                  // named topic instead of restarting it.
                  i === exchanges.length - 1 && !anyRunning
                    ? (_id, message) =>
                        send(
                          message ??
                            'Continue the previous answer from where it stopped.',
                        )
                    : undefined
                }
                onRegenerate={regenerate}
                onRetry={retry}
                onEdit={editQuestion}
                onVariantChange={(id, idx) =>
                  patch(id, (e) => ({ ...e, variantIdx: idx }))
                }
              />
            ))}
          </Suspense>
        </div>
        )}
      </main>

      {activeDrillChapter && (
        <Suspense fallback={null}>
          <PyqDrillScreen
            chapter={activeDrillChapter}
            onExit={exitDrill}
            onWalk={(question) => {
              pushReturn({
                kind: 'drill',
                drillChapter: activeDrillChapter
                  ? (activeDrillChapter as unknown as Record<string, unknown>)
                  : null,
                attemptSession: null,
              })
              setActiveDrillChapter(null)
              send(question, { autoWalk: true })
            }}
            onOpenChapterNote={openChapterNoteFromDrill}
          />
        </Suspense>
      )}

      {attemptSession && (
        <Suspense fallback={null}>
          <PyqDrillScreen
            session={attemptSession}
            onExit={exitDrill}
            onWalk={(question) => {
              pushReturn({
                kind: 'drill',
                drillChapter: null,
                attemptSession,
              })
              setAttemptSession(null)
              send(question, { autoWalk: true })
            }}
            onOpenChapterNote={openChapterNoteFromDrill}
          />
        </Suspense>
      )}

      {walkExchange && (
        <Suspense fallback={null}>
          <InteractiveSolutionPanel
            request={walkRequest}
            className="walk-with-composer"
            seed={walkExchange.interactiveWalk}
            recordContext={{ chatId: store.activeId }}
            onBackToAnswer={() => setWalkExchangeId(null)}
            onOpenNotes={(evidence) => {
              setWalkExchangeId(null)
              openSourcesFor(
                walkExchange.id,
                evidence[0] ? `${evidence[0].file}|${evidence[0].page}` : null,
              )
            }}
          />
        </Suspense>
      )}

      {!pageOpen && showLatestPill && exchanges.length > 0 && (
        <div className="relative h-0 flex-none">
          <button
            type="button"
            onClick={scrollToLatest}
            data-testid="scroll-to-latest"
            data-glass-host=""
            className="glass-surface absolute bottom-3 left-1/2 inline-flex min-h-11 -translate-x-1/2 items-center gap-2 rounded-full px-4 text-ui font-medium text-foreground"
          >
            <GlassLayer
              optics={JG_OPTICS_PILL}
              tint={JG_TINT}
              blur={JG_BLUR}
              swell={false}
              pull={false}
            />
            <ArrowDown aria-hidden className="size-4" />
            Jump to latest
          </button>
        </div>
      )}


      {!pageOpen && (
      <div ref={composerBoxRef} className="flex-none">
        <Composer
          value={draft}
          onValueChange={setDraft}
          mode={mode}
          onModeChange={setMode}
          scope={scope}
          onScopeChange={setScope}
          effort={effort}
          onEffortChange={setEffort}
          busy={anyRunning}
          onSend={send}
          onGuidedSend={() => send(undefined, { autoWalk: true })}
          onStop={stopRunning}
          onFindFigures={() => {
            setPaletteQuery(draft.trim())
            openPalette()
          }}
          inputRef={composerRef}
          noMatch={lastAnswerNoMatch}
          attachments={attachments}
          onAddImages={(files) => void addImages(files)}
          onRemoveAttachment={(index) =>
            setAttachments((prev) => prev.filter((_, j) => j !== index))
          }
        />
      </div>
      )}
      </div>

      {scrollOpen && (
        <Suspense fallback={null}>
          <ScrollFeed open={scrollOpen} onClose={() => setScrollOpen(false)} />
        </Suspense>
      )}

      {navMounted && (
        <Suspense fallback={null}>
          <AppNavDrawer
            open={drawerOpen}
            onOpenChange={setDrawerOpen}
            {...navProps}
          />
        </Suspense>
      )}

      {panelsMounted && (
        <Suspense fallback={null}>
          <PanelsMount
            paletteOpen={paletteOpen}
            onPaletteChange={setPaletteOpen}
            pastChatsOpen={pastChatsOpen}
            pyqPracticeOpen={pyqPracticeOpen}
            dailyChallengeOpen={dailyChallengeOpen}
            onDailyChallengeChange={setDailyChallengeOpen}
            moreLikeThisQueue={moreLikeThisQueue}
            onPyqPracticeChange={(open) => {
              setPyqPracticeOpen(open)
              if (!open) setMoreLikeThisQueue(null)
            }}
            conceptSheetOpen={conceptSheetOpen}
            onConceptSheetChange={(open) => {
              if (open) {
                closeOtherPages('concepts')
                setConceptSheetOpen(true)
              } else closeConceptSheet()
            }}
            conceptSheetTarget={conceptSheetTarget}
            onOpenSheetPage={(file, page) => openPageFor(-1, file, page)}
            onPracticeChapter={(bankChapter, bankSubject) =>
              void practiceChapter(bankChapter, bankSubject)
            }
            onOpenConceptSheetFor={openConceptSheetFor}
            onOpenConcepts={openConcepts}
            onOpenConceptFromSaved={openConceptFromSaved}
            onAskPyq={(question, walkAfterAnswer) => send(question, { autoWalk: walkAfterAnswer })}
            onStartDrill={(chapter) => setActiveDrillChapter(chapter)}
            onAttemptPyq={openAttempt}
            onPastChatsChange={setPastChatsOpen}
            statsOpen={statsOpen}
            onStatsChange={pageChange('stats', setStatsOpen)}
            studioOpen={studioOpen}
            onStudioChange={pageChange('studio', setStudioOpen)}
            accountId={pinAccountId}
            deckOpen={deckOpen}
            onDeckChange={pageChange('deck', setDeckOpen)}
            notebookOpen={notebookOpen}
            onNotebookChange={pageChange('notebook', setNotebookOpen)}
            missedConceptsOpen={missedOpen}
            onMissedConceptsChange={setMissedOpen}
            onOpenConceptSheetAt={openConceptSheetAt}
            conceptSheetChapter={conceptSheetChapter}
            onConceptSheetChapterConsumed={() => setConceptSheetChapter(null)}
            onOpenNotebookPage={(file, page, excerpt) =>
              openPageFor(-1, file, page, excerpt)
            }
            settingsOpen={settingsOpen}
            onSettingsChange={pageChange('settings', setSettingsOpen)}
            sourcesOpen={sourcesOpen}
            onSourcesChange={setSourcesOpen}
            sourcesCtx={sourcesExchange?.ctx ?? null}
            sourcesCitations={sourcesCitations}
            sourcesOpenedKeys={sourcesExchange?.openedKeys ?? []}
            sourcesFocusKey={sourcesTarget?.focusKey ?? null}
            onMarkChecked={markChecked}
            onOpenPage={(file, page, excerpt) => {
              if (sourcesTarget) {
                openPageFor(sourcesTarget.exchangeId, file, page, excerpt)
              }
            }}
            onNewChat={newChat}
            onAskFromPalette={(prompt) => send(prompt)}
            onOpenPageFromPalette={(file, page, excerpt) =>
              openPageFor(-1, file, page, excerpt)
            }
            paletteQuery={paletteQuery}
            starters={STARTERS}
            chats={store.chats}
            activeChatId={store.activeId}
            chatsEvicted={store.evictedCount}
            chatStorageAvailable={store.storageAvailable}
            onOpenChat={restoreChat}
            onDeleteChat={deleteChat}
            onDownloadChat={downloadChat}
            onClearChats={store.clearAll}
          />
        </Suspense>
      )}

      <Suspense fallback={null}>
        <PageViewer
          open={pageViewer !== null}
          onOpenChange={(open) => {
            if (!open) setPageViewer(null)
          }}
          target={pageViewer?.target ?? null}
          onPageOpened={onViewerPageOpened}
        />
      </Suspense>

      {printJob && (
        <Suspense fallback={null}>
          <ChatPrintView job={printJob} onDone={() => setPrintJob(null)} />
        </Suspense>
      )}

      <Toaster
        position="bottom-center"
        style={
          {
            '--normal-bg': 'var(--bg-3)',
            '--normal-text': 'var(--text-1)',
            '--normal-border': 'var(--border-strong)',
          } as CSSProperties
        }
      />
    </div>
  )
}