import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { toast } from 'sonner'

import { Toaster } from '@/components/ui/sonner'
import { Composer, type Mode, type Scope } from '@/components/shell/Composer'
import { TopBar } from '@/components/shell/TopBar'
import { stageDisplay, stageToOrb } from '@/lib/agentStages'
import { streamChat, type PyqChapterMeta } from '@/lib/api'
import { authClient, useAuthSnapshot } from '@/lib/auth'
import { pushLocalChats, syncOnSignIn } from '@/lib/cloudBridge'
import {
  classifyRoute,
  guardDecision,
  resolveRoute,
} from '@/lib/routeGuard'
import { prepareAnswer } from '@/lib/answerPipeline'
import type { ExchangeData } from '@/lib/exchange'
import type { PageViewerTarget } from '@/components/shell/PageViewer'
import {
  configureAccountDeck,
  syncAccountDeck,
  useDeckDue,
} from '@/lib/deckStore'
import {
  MORE_LIKE_THIS_EVENT,
  type MoreLikeThisQueue,
} from '@/lib/moreLikeThis'
import { useChatStore } from '@/lib/useChatStore'
import type { OrbState } from 'thinking-orbs'

const PageViewer = lazy(async () => {
  const m = await import('@/components/shell/PageViewer')
  return { default: m.PageViewer }
})

const PanelsMount = lazy(async () => {
  const m = await import('@/components/shell/PanelsMount')
  return { default: m.default }
})

const ExchangeView = lazy(async () => {
  const m = await import('@/components/shell/Exchange')
  return { default: m.ExchangeView }
})

const FixturePage = lazy(async () => {
  const m = await import('@/components/shell/FixturePage')
  return { default: m.FixturePage }
})

const WalkFixturePage = lazy(async () => {
  const m = await import('@/components/solution/WalkFixturePage')
  return { default: m.WalkFixturePage }
})

const DrillFixturePage = lazy(async () => {
  const m = await import('@/components/drill/DrillFixturePage')
  return { default: m.default }
})

const InteractiveSolutionPanel = lazy(async () => {
  const m = await import('@/components/solution')
  return { default: m.InteractiveSolutionPanel }
})

const PyqDrillScreen = lazy(async () => {
  const m = await import('@/components/drill/PyqDrillScreen')
  return { default: m.default }
})

// TRACK-8 pages are route-level: lazy so the shell chunk does not carry
// the landing/auth UI for signed-in app use.
const LandingPage = lazy(async () => {
  const m = await import('@/pages/landing')
  return { default: m.LandingPage }
})

const LoginPage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.LoginPage }
})

const SignupPage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.SignupPage }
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
const SCOPE_LABEL: Record<Scope, string> = {
  notes: 'Notes',
  'notes-pyq': 'Notes + PYQ',
}

const UNREACHABLE =
  "I couldn't write the answer this time. Please try again."

function NeutralHold() {
  return <div className="h-dvh bg-background" aria-hidden="true" />
}

export default function App() {
  const snapshot = useAuthSnapshot()
  const pathname = typeof window === 'undefined' ? '/' : window.location.pathname
  const hash = typeof window === 'undefined' ? '' : window.location.hash
  const route = resolveRoute(pathname, hash)
  const routeClass = classifyRoute(pathname, hash)
  const decision = guardDecision(snapshot.status, routeClass)
  const redirectTo = typeof decision === 'object' && 'redirect' in decision
    ? decision.redirect
    : null

  const accountId =
    snapshot.status === 'signed-in' && snapshot.session
      ? snapshot.session.account.id
      : null

  useLayoutEffect(() => {
    configureAccountDeck(accountId)
  }, [accountId])

  useEffect(() => {
    void authClient.refresh()
  }, [])

  useEffect(() => {
    if (redirectTo) window.location.assign(redirectTo)
  }, [redirectTo])

  if (decision === 'hold' || redirectTo) return <NeutralHold />
  if (typeof decision === 'object' && 'render' in decision) {
    return (
      <Suspense fallback={null}>
        <LandingPage />
      </Suspense>
    )
  }

  switch (route.id) {
    case 'walk-fixture':
      return (
        <Suspense fallback={null}>
          <WalkFixturePage />
        </Suspense>
      )
    case 'drill-fixture':
      return (
        <Suspense fallback={null}>
          <DrillFixturePage />
        </Suspense>
      )
    case 'fixture':
      return (
        <Suspense fallback={null}>
          <FixturePage />
        </Suspense>
      )
    case 'login':
      return (
        <Suspense fallback={null}>
          <LoginPage onSignedIn={() => window.location.assign('/')} />
        </Suspense>
      )
    case 'signup':
      return (
        <Suspense fallback={null}>
          <SignupPage onSignedUp={() => window.location.assign('/')} />
        </Suspense>
      )
    case 'app':
      return <AuthenticatedApp accountId={accountId} />
  }
}

/** Merge cloud chats before mounting the signed-in shell, bounded at 4 s. */
function AuthenticatedApp({ accountId }: { accountId: string | null }) {
  const [synced, setSynced] = useState(false)

  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      if (live) setSynced(true)
    }, 4000)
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
  const [pastChatsOpen, setPastChatsOpen] = useState(false)
  const [pyqPracticeOpen, setPyqPracticeOpen] = useState(false)
  const [activeDrillChapter, setActiveDrillChapter] = useState<PyqChapterMeta | null>(null)
  const [moreLikeThisQueue, setMoreLikeThisQueue] =
    useState<MoreLikeThisQueue | null>(null)
  const [statsOpen, setStatsOpen] = useState(false)
  const [deckOpen, setDeckOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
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
  const openPalette = opener(setPaletteOpen)
  const openPastChats = opener(setPastChatsOpen)
  const openPyqPractice = opener(setPyqPracticeOpen)
  const openStats = opener(setStatsOpen)
  const openDeck = opener(setDeckOpen)
  const openSettings = opener(setSettingsOpen)
  const deckDue = useDeckDue()

  const [draft, setDraft] = useState('')
  const [mode, setMode] = useState<Mode>('adaptive')
  const [scope, setScope] = useState<Scope>('notes-pyq')
  const [exchanges, setExchanges] = useState<ExchangeData[]>([])
  const [walkExchangeId, setWalkExchangeId] = useState<number | null>(null)
  const autoWalkIds = useRef(new Set<number>())
  const store = useChatStore()
  // TRACK-8: while signed in, local chat changes push to the cloud
  // (debounced; the bridge watermarks what already went up).
  const authSnapshot = useAuthSnapshot()
  const signedIn = authSnapshot.status === 'signed-in'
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPanelsMounted(true)
        setPaletteOpen((v) => !v)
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

  const patch = useCallback(
    (id: number, fn: (e: ExchangeData) => ExchangeData) => {
      setExchanges((xs) => xs.map((x) => (x.id === id ? fn(x) : x)))
    },
    [],
  )

  const send = (prompt?: string, options: { autoWalk?: boolean } = {}) => {
    const question = (prompt ?? draft).trim()
    if (!question) return
    const id = nextId.current++
    if (options.autoWalk) autoWalkIds.current.add(id)
    const ex: ExchangeData = {
      id,
      question,
      modeLabel: MODE_LABEL[mode],
      scopeLabel: SCOPE_LABEL[scope],
      modeKey: mode,
      scopeKey: scope,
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
      openedKeys: [],
    }
    setExchanges((xs) => [...xs, ex])
    setDraft('')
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
    const history = xs
      .filter((x) => x.id !== id && x.variants.length > 0)
      .flatMap((x) => [
        { role: 'user' as const, content: x.question },
        { role: 'assistant' as const, content: x.variants[x.variantIdx] ?? '' },
      ])
    const ctrl = new AbortController()
    controllers.current.set(id, ctrl)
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
    try {
      for await (const ev of streamChat(
        {
          question: ex.question,
          mode: MODE_API[ex.modeKey],
          kind: ex.scopeKey === 'notes' ? 'notes' : null,
          history,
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
            if (finalText.trim() && autoWalkIds.current.delete(id)) setWalkExchangeId(id)
            break
          }
          case 'error':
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
      patch(id, (e) => {
        if (e.phase !== 'running' && !e.regenerating) return e
        if (regenerate) return { ...e, regenerating: false, liveText: '' }
        return { ...e, phase: 'failed', errorMessage: UNREACHABLE, liveText: '' }
      })
    } catch (error) {
      if (flushTimer) clearTimeout(flushTimer)
      const message = error instanceof Error && error.message ? error.message : UNREACHABLE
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
        patch(id, (e) => ({ ...e, regenerating: false, liveText: '' }))
        toast("Couldn't write another version", { description: message })
      } else {
        patch(id, (e) => ({
          ...e,
          phase: 'failed',
          errorMessage: message,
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

  const walkExchange = useMemo(
    () =>
      walkExchangeId === null
        ? null
        : (exchanges.find((e) => e.id === walkExchangeId) ?? null),
    [exchanges, walkExchangeId],
  )
  const walkRequest = useMemo(
    () =>
      walkExchange
        ? {
            question: walkExchange.question,
            answer: walkExchange.variants[walkExchange.variantIdx] ?? '',
            passages: walkExchange.ctx?.passages ?? [],
            scope: walkExchange.scopeKey,
          }
        : null,
    [walkExchange],
  )

  const newChat = () => {
    stopRunning()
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

  const markChecked = useCallback(
    (key: string) => {
      if (!sourcesTarget) return
      patch(sourcesTarget.exchangeId, (e) =>
        e.openedKeys.includes(key)
          ? e
          : { ...e, openedKeys: [...e.openedKeys, key] },
      )
    },
    [sourcesTarget, patch],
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

  const viewerExchangeId = pageViewer?.exchangeId ?? null
  const onViewerPageOpened = useCallback(
    (file: string, page: number) => {
      if (viewerExchangeId === null) return
      const pageKey = `${file}|${page}`
      patch(viewerExchangeId, (exchange) =>
        exchange.openedKeys.includes(pageKey)
          ? exchange
          : { ...exchange, openedKeys: [...exchange.openedKeys, pageKey] },
      )
    },
    [viewerExchangeId, patch],
  )

  const editQuestion = (q: string) => {
    setDraft(q)
    composerRef.current?.focus()
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }

  return (
    <div
      className="flex h-dvh flex-col bg-background text-foreground"
      style={{ '--composer-h': `${composerH}px` } as CSSProperties}
    >
      <TopBar
        onNewChat={newChat}
        onOpenPalette={openPalette}
        onOpenPastChats={openPastChats}
        onOpenPyqPractice={openPyqPractice}
        onOpenDeck={openDeck}
        deckDue={deckDue}
        onOpenStats={openStats}
        onOpenSettings={openSettings}
      />

      <main ref={scrollRef} className="flex-1 overflow-y-auto">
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
                    onClick={() => setDraft(s.prompt)}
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
                onOpenSources={(id, focusKey) =>
                  openSourcesFor(id, focusKey ?? null)
                }
                onOpenCitation={(id, c) => openSourcesFor(id, c.key)}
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
      </main>

      {activeDrillChapter && (
        <Suspense fallback={null}>
          <PyqDrillScreen
            chapter={activeDrillChapter}
            onExit={() => setActiveDrillChapter(null)}
            onWalk={(question) => {
              setActiveDrillChapter(null)
              send(question, { autoWalk: true })
            }}
          />
        </Suspense>
      )}

      {walkExchange && (
        <Suspense fallback={null}>
          <InteractiveSolutionPanel
            request={walkRequest}
            className="walk-with-composer"
            seed={walkExchange.interactiveWalk}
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



      <div ref={composerBoxRef} className="flex-none">
        <Composer
          value={draft}
          onValueChange={setDraft}
          mode={mode}
          onModeChange={setMode}
          scope={scope}
          onScopeChange={setScope}
          busy={anyRunning}
          onSend={send}
          onGuidedSend={() => send(undefined, { autoWalk: true })}
          onStop={stopRunning}
          inputRef={composerRef}
        />
      </div>

      {panelsMounted && (
        <Suspense fallback={null}>
          <PanelsMount
            paletteOpen={paletteOpen}
            onPaletteChange={setPaletteOpen}
            pastChatsOpen={pastChatsOpen}
            pyqPracticeOpen={pyqPracticeOpen}
            moreLikeThisQueue={moreLikeThisQueue}
            onPyqPracticeChange={(open) => {
              setPyqPracticeOpen(open)
              if (!open) setMoreLikeThisQueue(null)
            }}
            onAskPyq={(question, walkAfterAnswer) => send(question, { autoWalk: walkAfterAnswer })}
            onStartDrill={(chapter) => setActiveDrillChapter(chapter)}
            onPastChatsChange={setPastChatsOpen}
            statsOpen={statsOpen}
            onStatsChange={setStatsOpen}
            deckOpen={deckOpen}
            onDeckChange={setDeckOpen}
            settingsOpen={settingsOpen}
            onSettingsChange={setSettingsOpen}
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
            chats={store.chats}
            activeChatId={store.activeId}
            chatsEvicted={store.evictedCount}
            chatStorageAvailable={store.storageAvailable}
            onOpenChat={restoreChat}
            onDeleteChat={store.deleteChat}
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
