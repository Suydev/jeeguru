import { useEffect, useMemo, useRef, useState } from 'react'
import { useTheme } from 'next-themes'
import {
  BarChart3,
  BookMarked,
  Brain,
  Check,
  ChevronDown,
  History,
  FileText,
  Image as ImageIcon,
  Layers,
  NotebookText,
  Plus,
  Search,
  Settings,
  BookOpenCheck,
  Info,
  Moon,
  Sun,
  Zap,
} from 'lucide-react'
import { toast } from '@/components/ui/sonner'

import {
  GlassSearch,
  type GlassSearchItem,
  type GlassSearchLayer,
} from '@/components/liquid-glass/glass-search'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { PageShell } from '@/components/shell/PageShell'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  BUNDLED_WALLPAPERS,
  CUSTOM_WALLPAPER_ID,
  removeCustomWallpaper,
  saveCustomWallpaper,
  setWallpaperChoice,
  useWallpaper,
} from '@/lib/wallpaper'
import { loadSessionRestore, patchSessionRestore } from '@/lib/sessionRestore'
import {
  ANIM_TIER_LABELS,
  setAnimCalm,
  setAnimMode,
  useAnimCalm,
  useAnimMode,
  useDeviceVerdict,
  useEffectiveTier,
  type AnimMode,
} from '@/lib/animPerf'
import { QuestionText } from '@/components/question/QuestionText'
import { YourDataSection } from './YourDataSection'
import { FreeLimitSection, OpenRouterFreeSection } from './ModelLimitSections'
import { AttemptTimeline } from '@/components/drill/AttemptTimeline'
import PyqDrillStatsSection from '@/components/drill/PyqDrillStatsSection'
import MasteryMap from '@/components/drill/MasteryMap'
import { MoreLikeThisButton } from '@/components/shell/MoreLikeThisButton'
import PyqBrowse from '@/components/shell/PyqBrowse'
import {
  clearProviderConfig,
  fetchConceptSheetIndex,
  fetchProviderModels,
  isLikelyChatModel,
  fetchPyqMeta,
  loadProviderConfig,
  saveProviderConfig,
  searchNotes,
  searchPyqBank,
  type ConceptSheetIndexRow,
  type Passage,
  type ProviderFormat,
  type PyqChapterMeta,
  type PyqBankQuestion,
  type PyqMeta,
} from '@/lib/api'
import type { ConceptSheetTarget } from '@/components/shell/ConceptSheetDialog'
import {
  listConceptMarks,
  type ConceptMemoryMark,
} from '@/lib/conceptMemoryStore'
import { plainConceptText } from '@/components/concepts/ConceptMemoryToggle'
import type { MoreLikeThisQueue, QueuedQuestion } from '@/lib/moreLikeThis'
import {
  fetchPyqYears,
  fetchTracker,
  searchFigures,
  type FigureHit,
  type TrackerSummary,
} from '@/components/shell/corpusApi'
import {
  clearModelErrors,
  loadModelErrors,
  MODEL_ERRORS_CHANGED,
  recordModelError,
  type ModelErrorEntry,
} from '@/lib/errorLog'
import { getCachedDeck, loadAllDeckCards, loadDeck } from '@/lib/deckStore'
import { listChats, readChat } from '@/lib/chatStore'
import type { DeckSnapshot } from '@/lib/deckTypes'
import { useDiagramViewer } from '@/lib/diagramViewer'

import { readableSource } from '@/lib/sourceText'
import {
  setListenSpeed,
  setVoiceEnabled,
  useListenSpeed,
  voiceEnabled,
} from '@/lib/tts'
import { applyThemeWithSweep } from '@/lib/themeSweep'
import {
  GlassPopover,
  GlassPopoverContent,
  GlassPopoverTrigger,
} from '@/components/liquid-glass/glass-popover'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { authClient } from '@/lib/auth'

/**
 * The app accent as a literal hex, for kit controls whose colour prop
 * cannot take a CSS variable. next-themes marks the theme as a class on
 * <html> (dark / light / scenery); some surfaces also carry data-theme,
 * so both are watched with a MutationObserver and the hex follows the
 * theme live. Hexes are index.css's --highlight values per theme.
 */
function currentAppThemeName(): string {
  if (typeof document === 'undefined') return 'dark'
  const el = document.documentElement
  const dataTheme = el.getAttribute('data-theme')
  if (dataTheme) return dataTheme
  if (el.classList.contains('scenery')) return 'scenery'
  if (el.classList.contains('light')) return 'light'
  return 'dark'
}

function useAppAccent(): { hex: string; glassTheme: 'light' | 'dark' } {
  const [appTheme, setAppTheme] = useState(currentAppThemeName)
  useEffect(() => {
    const sync = () => setAppTheme(currentAppThemeName())
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    })
    return () => observer.disconnect()
  }, [])
  if (appTheme === 'light') return { hex: '#9a7b1e', glassTheme: 'light' }
  if (appTheme === 'scenery') return { hex: '#a11c49', glassTheme: 'light' }
  return { hex: '#a5b4fc', glassTheme: 'dark' }
}

/**
 * One "How these are computed" line in Study stats: the metric name stays
 * visible, and a small Info trigger beside it unfolds the explanation in
 * place (the kit's morphing GlassPopover — the only glass surface here;
 * the dialog panel itself stays solid). `explanation` is the line's full
 * original wording, shown verbatim inside the popover.
 */
function MetricInfo({
  name,
  explanation,
}: {
  name: string
  explanation: string
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-ink-2">{name}</span>
      <GlassPopover>
        <GlassPopoverTrigger
          aria-label={`How ${name} is computed`}
          style={{
            height: 24,
            minHeight: 24,
            padding: '0 8px',
            fontSize: 11,
            gap: 4,
          }}
        >
          <Info aria-hidden />
          Info
        </GlassPopoverTrigger>
        <GlassPopoverContent over="edge" side="bottom" className="w-64">
          <p className="px-1 text-sm leading-relaxed">{explanation}</p>
        </GlassPopoverContent>
      </GlassPopover>
    </div>
  )
}

interface NoteHit {
  key: string
  file: string
  page: number
  text: string
  score?: number
}

function toHits(passages: Passage[]): NoteHit[] {
  const seen = new Set<string>()
  const hits: NoteHit[] = []

  for (const p of passages) {
    const key = `${p.file}|${p.page}|${p.text.slice(0, 80)}`
    if (seen.has(key)) continue
    seen.add(key)
    hits.push({
      key,
      file: p.file,
      page: p.page,
      text: p.text,
      score: p.score,
    })
  }

  return hits.slice(0, 6)
}


/** A short window of text around the first match, for search rows. */
function snippetAround(text: string, query: string, span = 140): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  const at = clean.toLowerCase().indexOf(query.toLowerCase())
  if (at < 0) return clean.slice(0, span)
  const start = Math.max(0, at - 40)
  return `${start > 0 ? '…' : ''}${clean.slice(start, start + span)}${start + span < clean.length ? '…' : ''}`
}

export function CommandPalette({
  open,
  onOpenChange,
  onNewChat,
  onOpenPastChats,
  onOpenDeck,
  onOpenNotebook,
  onOpenStats,
  onOpenSettings,
  onOpenConceptSheet,
  onOpenPyqPractice,
  starters = [],
  onAskFromPalette,
  initialQuery,
  onOpenPage,
  onOpenConceptSheetFor,
  onOpenChat,
  onOpenConcepts,
  onOpenConceptFromSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNewChat: () => void
  onOpenPastChats: () => void
  onOpenDeck: () => void
  onOpenNotebook?: () => void
  onOpenStats: () => void
  onOpenSettings: () => void
  onOpenConceptSheet: () => void
  /** #14 — Past-year questions entry. */
  onOpenPyqPractice?: () => void
  /** #14 — the welcome starters, asked immediately on select (#19). */
  starters?: { kind: string; prompt: string }[]
  onAskFromPalette?: (prompt: string) => void
  /** #40 — the composer's figures button opens the palette on the draft. */
  initialQuery?: string
  /** #15 — a note hit opens its cited page in the page viewer. */
  onOpenPage?: (file: string, page: number, excerpt: string) => void
  /** Open the concept sheets at one chapter (palette concept results). */
  onOpenConceptSheetFor?: (target: ConceptSheetTarget) => void
  /** Open one past chat (universal-search Chats results). */
  onOpenChat?: (id: string) => void
  /** Open the saved Concepts page / jump to a marked concept. */
  onOpenConcepts?: () => void
  onOpenConceptFromSaved?: (mark: ConceptMemoryMark) => void
}) {
  // Concept-note chapters matching the query (the sheet library index,
  // fetched once when the palette first opens).
  const [sheetIndex, setSheetIndex] = useState<ConceptSheetIndexRow[] | null>(null)
  useEffect(() => {
    if (!open || sheetIndex || !onOpenConceptSheetFor) return
    const ctrl = new AbortController()
    void fetchConceptSheetIndex(ctrl.signal)
      .then(setSheetIndex)
      .catch(() => undefined)
    return () => ctrl.abort()
  }, [open, sheetIndex, onOpenConceptSheetFor])

  // A fresh search surface per open (keyed remount): the seed and the
  // per-open result stashes below start clean every time, while the
  // dialog's own exit animation still sees the surface it had.
  const [openCount, setOpenCount] = useState(0)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current) {
    wasOpen.current = true
    setOpenCount((c) => c + 1)
  }
  if (!open) wasOpen.current = false

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader className="sr-only">
        <DialogTitle>Command palette</DialogTitle>
        <DialogDescription>Search notes, chats and actions</DialogDescription>
      </DialogHeader>
      <DialogContent
        showCloseButton={false}
        className="top-1/3 translate-y-0 gap-0 overflow-visible rounded-none bg-transparent p-0 shadow-none ring-0"
      >
        {/* The palette IS the glass search field (GlassSearch): one body
            of liquid glass that grows into its layered results — Notes,
            Figures, Actions, Sheets. The dialog around it only supplies
            the dim, the focus trap and the name; it paints nothing. */}
        <PaletteSearch
          key={openCount}
          seed={initialQuery?.trim() ?? ''}
          sheetIndex={sheetIndex}
          starters={starters}
          onOpenChange={onOpenChange}
          onNewChat={onNewChat}
          onOpenPastChats={onOpenPastChats}
          onOpenDeck={onOpenDeck}
          onOpenNotebook={onOpenNotebook}
          onOpenStats={onOpenStats}
          onOpenSettings={onOpenSettings}
          onOpenConceptSheet={onOpenConceptSheet}
          onOpenPyqPractice={onOpenPyqPractice}
          onAskFromPalette={onAskFromPalette}
          onOpenPage={onOpenPage}
          onOpenConceptSheetFor={onOpenConceptSheetFor}
          onOpenChat={onOpenChat}
          onOpenConcepts={onOpenConcepts}
          onOpenConceptFromSaved={onOpenConceptFromSaved}
        />
      </DialogContent>
    </Dialog>
  )
}

/**
 * The palette's search surface, remounted on every open. GlassSearch owns
 * its field text, so the #40 seed (the composer's draft, handed in as
 * `initialQuery`) cannot be typed into the field for the student — it
 * rides the layers instead: the palette opens looking in the Figures
 * layer, and until the student types, every layer's search runs on the
 * seeded draft, which is exactly the result set the old pre-filled field
 * produced. The moment the student types, their own words take over.
 */
function PaletteSearch({
  seed,
  sheetIndex,
  starters,
  onOpenChange,
  onNewChat,
  onOpenPastChats,
  onOpenDeck,
  onOpenNotebook,
  onOpenStats,
  onOpenSettings,
  onOpenConceptSheet,
  onOpenPyqPractice,
  onAskFromPalette,
  onOpenPage,
  onOpenConceptSheetFor,
  onOpenChat,
  onOpenConcepts,
  onOpenConceptFromSaved,
}: {
  seed: string
  sheetIndex: ConceptSheetIndexRow[] | null
  starters: { kind: string; prompt: string }[]
  onOpenChange: (open: boolean) => void
  onNewChat: () => void
  onOpenPastChats: () => void
  onOpenDeck: () => void
  onOpenNotebook?: () => void
  onOpenStats: () => void
  onOpenSettings: () => void
  onOpenConceptSheet: () => void
  onOpenPyqPractice?: () => void
  onAskFromPalette?: (prompt: string) => void
  onOpenPage?: (file: string, page: number, excerpt: string) => void
  onOpenConceptSheetFor?: (target: ConceptSheetTarget) => void
  onOpenChat?: (id: string) => void
  onOpenConcepts?: () => void
  onOpenConceptFromSaved?: (mark: ConceptMemoryMark) => void
}) {
  const [query, setQuery] = useState('')
  const [searchError, setSearchError] = useState<string | null>(null)
  const [figuresFailed, setFiguresFailed] = useState(false)
  const hitsRef = useRef(new Map<string, NoteHit>())
  const figuresRef = useRef<FigureHit[]>([])
  const pyqRef = useRef(new Map<string, PyqBankQuestion>())
  const typedRef = useRef(false)
  const { openDiagrams } = useDiagramViewer()
  const { resolvedTheme, setTheme } = useTheme()

  // What a layer's search actually runs on: the student's words once
  // they type; before that, the seed (the composer's draft, #40).
  const effective = (q: string) => {
    const t = q.trim()
    return t || (typedRef.current ? '' : seed)
  }

  const run = (fn: () => void) => {
    onOpenChange(false)
    fn()
  }

  const askFromHit = (hit: NoteHit) => {
    onOpenChange(false)

    // #15 — selecting a hit opens the cited page (the legacy Search
    // drawer behaviour); asking about it stays one step away in the chat.
    if (onOpenPage) {
      onOpenPage(hit.file, hit.page, hit.text)
      return
    }

    const prompt = `Explain this note from ${hit.file}, page ${hit.page}: ${hit.text.slice(0, 420)}`
    if (onAskFromPalette) {
      onAskFromPalette(prompt)
      return
    }

    void navigator.clipboard?.writeText(prompt)
    toast('Source text copied', {
      description: `${hit.file} · p.${hit.page}`,
    })
  }

  const openFigure = (path: string) => {
    const figures = figuresRef.current
    const index = figures.findIndex((f) => f.path === path)
    if (index < 0) return
    const slides = figures.map((f) => {
      const caption = f.caption ? readableSource(f.caption).text : ''
      return {
        src: f.url,
        title: `${f.file} · p.${f.page}`,
        description: caption || undefined,
        alt: caption || `Figure from ${f.file}, page ${f.page}`,
      }
    })
    onOpenChange(false)
    openDiagrams(slides, index)
  }

  const actionItems: GlassSearchItem[] = [
    { value: 'new-chat', label: 'New chat', icon: <Plus /> },
    { value: 'past-chats', label: 'Past chats', icon: <FileText /> },
    { value: 'deck', label: 'Doubt Deck', icon: <Layers /> },
    ...(onOpenNotebook
      ? [{ value: 'notebook', label: 'Notebook', icon: <NotebookText /> } as GlassSearchItem]
      : []),
    { value: 'stats', label: 'Study stats', icon: <BarChart3 /> },
    { value: 'concept-sheet', label: 'Concept sheet', icon: <BookMarked /> },
    ...(onOpenConcepts
      ? [{ value: 'concepts', label: 'Concepts — remembered / not yet', icon: <Brain /> } as GlassSearchItem]
      : []),
    { value: 'settings', label: 'Settings', icon: <Settings /> },
    ...(onOpenPyqPractice
      ? [{ value: 'pyq', label: 'PYQ Practice', icon: <BookOpenCheck /> } as GlassSearchItem]
      : []),
    {
      value: 'theme',
      label: resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
      icon: resolvedTheme === 'dark' ? <Sun /> : <Moon />,
    },
    // #19 — the welcome starters ride the Actions layer: asking one is
    // an action, and typing finds them by their words like anything else.
    ...(onAskFromPalette
      ? starters.map(
          (s) =>
            ({
              value: `starter:${s.kind}`,
              label: s.prompt,
              description: s.kind,
              icon: <Search />,
              keywords: [s.kind],
            }) as GlassSearchItem,
        )
      : []),
  ]

  const runAction = (value: string) => {
    if (value.startsWith('starter:')) {
      const starter = starters.find((s) => `starter:${s.kind}` === value)
      if (starter) run(() => onAskFromPalette?.(starter.prompt))
      return
    }
    switch (value) {
      case 'new-chat': run(onNewChat); break
      case 'past-chats': run(onOpenPastChats); break
      case 'deck': run(onOpenDeck); break
      case 'notebook': if (onOpenNotebook) run(onOpenNotebook); break
      case 'stats': run(onOpenStats); break
      case 'concept-sheet': run(onOpenConceptSheet); break
      case 'concepts': if (onOpenConcepts) run(onOpenConcepts); break
      case 'settings': run(onOpenSettings); break
      case 'pyq': if (onOpenPyqPractice) run(onOpenPyqPractice); break
      case 'theme':
        run(() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark'))
        break
    }
  }

  // Universal search (Suyash, 2026-12-11): one field searches PYQs,
  // Concept Cards, class Notes, the Doubt Deck, past Chats and Figures.
  // Every result row carries its source label at the right edge (the
  // glass field's own layer name), and the chips narrow to one source.
  // Layer order is droplet order: the four study sources bud off first.
  const layers: GlassSearchLayer[] = [
    {
      value: 'pyqs',
      label: 'PYQs',
      icon: <BookOpenCheck />,
      search: async (q, signal) => {
        const query = effective(q)
        if (query.length < 2) return []
        try {
          const questions = await searchPyqBank(query, signal)
          pyqRef.current = new Map(questions.map((qq) => [qq.qid, qq]))
          return questions.slice(0, 6).map((qq) => ({
            value: qq.qid,
            label: (qq.stem_text ?? qq.chapter ?? 'Past-year question').replace(/\s+/g, ' ').slice(0, 90),
            description: [qq.exam, qq.year, qq.subject, qq.chapter]
              .filter(Boolean)
              .join(' · '),
            keywords: [qq.chapter ?? '', qq.subject ?? ''].filter(Boolean),
            icon: <BookOpenCheck />,
          }))
        } catch {
          return []
        }
      },
    },
    {
      value: 'sheets',
      label: 'Concept Cards',
      icon: <BookMarked />,
      search: async (q) => {
        const query = effective(q)
        if (!sheetIndex || query.length < 2) return []
        const lq = query.toLowerCase()
        const parts = lq.split(/\s+/)
        // Stem match so "capacitance" names the Capacitors chapter; a sheet
        // that only mentions the word in its body (Units) must not crowd it.
        const stem = (w: string) => w.replace(/(ance|ence|ors|er|s)$/, '')
        const named = (r: ConceptSheetIndexRow) => {
          const head = `${r.chapter} ${r.title} ${r.topic}`.toLowerCase()
          return parts.some((p) => head.includes(p) || head.split(/\W+/).some((w) => stem(w) === stem(p) && stem(p).length >= 5)) ? 0 : 1
        }
        const hits = sheetIndex
          .filter((r) => r.covered && parts.every((part) => r.searchText.includes(part)))
          .sort((a, b) => named(a) - named(b) || a.chapterNo - b.chapterNo)
        const namedHits = hits.filter((r) => named(r) === 0)
        return (namedHits.length ? namedHits : hits)
          .slice(0, 4)
          .map((row) => ({
            value: row.file,
            label: row.title || row.chapter,
            description: `${row.subject} · ${row.chapter} · ${row.counts.formulas} formulas`,
            keywords: [row.chapter, row.subject, row.topic].filter(Boolean),
            icon: <BookMarked />,
          }))
      },
    },
    {
      value: 'concepts',
      label: 'Concepts',
      icon: <Brain />,
      search: async (q) => {
        const query = effective(q)
        if (query.length < 2 || !onOpenConceptFromSaved) return []
        const lq = query.toLowerCase()
        return listConceptMarks()
          .filter((m) =>
            `${m.subject} ${m.chapter} ${m.topic ?? ''} ${m.text} ${m.status === 'remembered' ? 'remembered' : 'not yet'}`
              .toLowerCase()
              .includes(lq),
          )
          .slice(0, 4)
          .map((m) => ({
            value: m.id,
            label: plainConceptText(m.text).slice(0, 90),
            description: `${m.subject} · ${m.chapter}${m.topic ? ` · ${m.topic}` : ''} · ${m.status === 'remembered' ? 'Remembered' : 'Not yet'}`,
            icon: <Brain />,
          }))
      },
    },
    {
      value: 'notes',
      label: 'Notes',
      icon: <FileText />,
      search: async (q, signal) => {
        const query = effective(q)
        if (query.length < 2) return []
        try {
          const res = await searchNotes(query, 'notes', signal)
          const hits = toHits(res.passages)
          hitsRef.current = new Map(hits.map((h) => [h.key, h]))
          setSearchError(null)
          return hits.map((h) => ({
            value: h.key,
            label: `${h.file} · p.${h.page}`,
            description: readableSource(h.text).text,
            icon: <FileText />,
          }))
        } catch {
          if (!signal.aborted) {
            setSearchError('Source search is unavailable right now.')
          }
          return []
        }
      },
    },
    {
      value: 'deck',
      label: 'Doubt Deck',
      icon: <Layers />,
      search: async (q) => {
        const query = effective(q)
        if (query.length < 2) return []
        try {
          const cards = await loadAllDeckCards()
          const lq = query.toLowerCase()
          return cards
            .filter(
              (c) =>
                c.question.toLowerCase().includes(lq) ||
                c.answer.toLowerCase().includes(lq) ||
                (c.topic ?? '').toLowerCase().includes(lq),
            )
            .slice(0, 4)
            .map((c) => ({
              value: String(c.id),
              label: c.question.replace(/\s+/g, ' ').slice(0, 90),
              description: c.topic
                ? `${c.topic} · ${snippetAround(c.answer, query, 80)}`
                : snippetAround(c.answer, query, 100),
              icon: <Layers />,
            }))
        } catch {
          return []
        }
      },
    },
    {
      value: 'chats',
      label: 'Chats',
      icon: <History />,
      search: async (q) => {
        const query = effective(q)
        if (query.length < 2 || !onOpenChat) return []
        const lq = query.toLowerCase()
        const out: GlassSearchItem[] = []
        for (const summary of listChats()) {
          if (out.length >= 4) break
          if (summary.title.toLowerCase().includes(lq)) {
            out.push({
              value: summary.id,
              label: summary.title,
              description: 'Past chat',
              icon: <History />,
            })
            continue
          }
          const chat = readChat(summary.id)
          if (!chat) continue
          for (const ex of chat.exchanges) {
            const text = `${ex.question} ${ex.variants[ex.variantIdx] ?? ''}`
            if (text.toLowerCase().includes(lq)) {
              out.push({
                value: summary.id,
                label: summary.title,
                description: snippetAround(text, query, 110),
                icon: <History />,
              })
              break
            }
          }
        }
        return out
      },
    },
    {
      value: 'figures',
      label: 'Figures',
      icon: <ImageIcon />,
      search: async (q, signal) => {
        const query = effective(q)
        if (query.length < 2) return []
        try {
          const res = await searchFigures(query, signal)
          // Same page returned repeatedly drowned the list (capacitance p.1 x3).
          const seenPage = new Set<string>()
          const unique = res.filter((f) => {
            const k = `${f.file}|${f.page}`
            if (seenPage.has(k)) return false
            seenPage.add(k)
            return true
          }).slice(0, 4)
          figuresRef.current = unique
          setFiguresFailed(false)
          return unique.map((f) => ({
            value: f.path,
            label: `${f.file} · p.${f.page}`,
            description: f.caption ? readableSource(f.caption).text : undefined,
            icon: (
              <img
                src={f.url}
                alt=""
                loading="lazy"
                className="size-7 rounded-md border border-border bg-white object-contain"
              />
            ),
          }))
        } catch {
          if (!signal.aborted) setFiguresFailed(true)
          return []
        }
      },
    },
    {
      value: 'actions',
      label: 'Actions',
      icon: <Zap />,
      items: actionItems,
    },
  ]


  const emptyMessage =
    searchError ??
    (figuresFailed
      ? 'Figure search is unavailable right now.'
      : effective(query).length < 2
        ? 'Type two characters to search PYQs, Concept Cards, Notes, Doubt Deck and Chats.'
        : 'Nothing matched in PYQs, Concept Cards, Notes, Doubt Deck or Chats.')

  return (
    <div data-testid="command-palette">
      <GlassSearch
        label="Search PYQs, Concept Cards, Notes, Doubt Deck, Chats"
        placeholder="Search PYQs, cards, notes, deck, chats…"
        layers={layers}
        defaultLayer={seed ? 'figures' : null}
        onQueryChange={(q) => {
          setQuery(q)
          if (q.trim()) typedRef.current = true
        }}
        onAction={(item, layer) => {
          if (layer.value === 'actions') runAction(item.value)
          else if (layer.value === 'notes') {
            const hit = hitsRef.current.get(item.value)
            if (hit) askFromHit(hit)
          } else if (layer.value === 'figures') openFigure(item.value)
          else if (layer.value === 'sheets') {
            run(() => onOpenConceptSheetFor?.({ file: item.value }))
          } else if (layer.value === 'concepts') {
            const mark = listConceptMarks().find((m) => m.id === item.value)
            if (mark) run(() => onOpenConceptFromSaved?.(mark))
          }
        }}
        empty={emptyMessage}
        className="w-full"
      />
    </div>
  )
}


export function PyqPracticeDialog({
  open,
  queue,
  onOpenChange,
  onAsk,
  onStartDrill,
  onAttempt,
  onOpenChapterNote,
}: {
  open: boolean
  queue?: MoreLikeThisQueue | null
  onOpenChange: (open: boolean) => void
  onAsk: (question: string, walkAfterAnswer: boolean) => void
  onStartDrill: (chapter: PyqChapterMeta) => void
  onAttempt?: (qids: string[], startIndex: number, title?: string, opts?: { uniqueSet?: boolean; autoStartTimer?: boolean }) => void
  onOpenChapterNote?: (chapter: PyqChapterMeta) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PyqBankQuestion[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mapOpen, setMapOpen] = useState(false)
  const [chapters, setChapters] = useState<PyqChapterMeta[]>([])
  const [meta, setMeta] = useState<PyqMeta | null>(null)

  useEffect(() => {
    if (!open) setMapOpen(false)
  }, [open])

  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    void fetchPyqMeta(ctrl.signal)
      .then((m) => {
        setMeta(m)
        setChapters(m.chapterDetails)
      })
      .catch(() => undefined)
    return () => ctrl.abort()
  }, [open])

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults([])
      setError(null)
      return
    }
    const ctrl = new AbortController()
    const timer = window.setTimeout(async () => {
      setSearching(true)
      setError(null)
      try {
        const rows = await searchPyqBank(query, ctrl.signal)
        setResults(rows)
      } catch (err) {
        if (!ctrl.signal.aborted) setError('PYQ search is unavailable right now.')
      } finally {
        if (!ctrl.signal.aborted) setSearching(false)
      }
    }, 220)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [open, query])

  // #37 — year counts from the bank's own years map. PyqBrowse prefers the
  // meta breakdowns; this stays as its fallback when meta lacks them.
  const [years, setYears] = useState<{ year: number; count: number }[]>([])
  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    fetchPyqYears(ctrl.signal)
      .then(setYears)
      .catch(() => {
        // No strip rather than an invented one.
      })
    return () => ctrl.abort()
  }, [open])

  const start = (text: string, walkAfterAnswer: boolean) => {
    onOpenChange(false)
    onAsk(text, walkAfterAnswer)
  }

  const startQueued = (q: QueuedQuestion, walkAfterAnswer: boolean) => {
    const stem = (q.stemText ?? '').trim()
    const options = Array.isArray(q.options) ? q.options : []
    const askText = options.length
      ? `${stem}\nOptions: ${options.map((o) => `(${o.id}) ${o.textPlain || o.text}`).join('  ')}`
      : stem
    start(askText, walkAfterAnswer)
  }

  const startResultDrill = (q: PyqBankQuestion) => {
    const chapter = chapters.find((item) =>
      item.name === q.chapter && (!q.subject || item.subject === q.subject),
    )
    if (!chapter) {
      toast('Chapter drill is unavailable for this result.')
      return
    }
    onOpenChange(false)
    onStartDrill(chapter)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl lg:max-w-4xl xl:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookOpenCheck className="size-4 text-highlight" /> PYQ Practice
          </DialogTitle>
          <DialogDescription>
            {queue
              ? `Queued ${queue.questions.length} sibling questions: ${queue.basis}.`
              : 'Find a past-paper question, then solve it or open a guided walk.'}
          </DialogDescription>
          {!queue && !mapOpen && (
            <button
              type="button"
              onClick={() => setMapOpen(true)}
              className="mt-2 inline-flex h-8 w-fit items-center gap-1.5 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
            >
              <BarChart3 className="size-4 text-highlight" /> Chapter mastery
            </button>
          )}
        </DialogHeader>

        {queue ? (
          <div aria-live="polite" className="space-y-3">
            <div className="rounded-xl border border-highlight/35 bg-highlight/10 p-3">
              <p className="text-meta font-medium tracking-[0.08em] text-highlight uppercase">
                5 more like this
              </p>
              <p className="mt-1 text-ui text-ink-2">
                Same bank tags as the source question. {queue.available} matching sibling{queue.available === 1 ? '' : 's'} found before the five-question cap.
              </p>
            </div>
            {queue.questions.map((q, index) => {
              const stem = (q.stemText ?? '').trim()
              const options = Array.isArray(q.options) ? q.options : []
              const meta = [q.paperTitle, q.chapter, q.topic, q.difficulty]
                .filter((x): x is string => Boolean(x && String(x).trim()))
                .join(' · ')
              return (
                <div key={q.qid} data-more-like-this-qid={q.qid} className="rounded-xl border border-border bg-panel p-4">
                  <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
                    Question {index + 1}{meta ? ` · ${meta}` : ''}
                  </p>
                  <div data-question-stem className="mt-2 max-h-[40dvh] overflow-y-auto rounded-lg border border-border bg-raised p-3 text-ui text-ink-2">
                    <QuestionText text={stem} />
                  </div>
                  {options.length > 0 && (
                    <ul className="mt-2 space-y-1.5 text-ui text-ink-2">
                      {options.map((o) => (
                        <li key={o.id} data-question-option className="flex gap-2 rounded-lg border border-border bg-raised px-3 py-2">
                          <span className="font-medium text-ink-3">({o.id})</span>
                          <QuestionText text={o.textPlain || o.text} className="flex-1" />
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {onAttempt && (
                      <button type="button" data-attempt-question onClick={() => { onOpenChange(false); onAttempt(queue.questions.map((x) => x.qid), index) }} className="h-8 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised">
                        Attempt question
                      </button>
                    )}
                    <button type="button" onClick={() => startQueued(q, true)} className="h-8 rounded-lg bg-highlight px-3 text-ui font-medium text-on-highlight transition-colors duration-state hover:bg-highlight-hover">
                      Walk me through it
                    </button>
                    <button type="button" onClick={() => startQueued(q, false)} className="h-8 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised">
                      Ask for a solution
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : mapOpen ? (
          <MasteryMap
            onBack={() => setMapOpen(false)}
            onPickChapter={(chapter) => {
              // A tile is a real chapter drill (/api/pyq/drill), never a text search.
              setMapOpen(false)
              onOpenChange(false)
              onStartDrill(chapter)
            }}
          />
        ) : (<>

        <label className="block">
          <span className="sr-only">Search past-paper questions</span>
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search a topic, for example rotational mechanics"
            className="h-10 w-full rounded-lg border border-input bg-raised px-3 text-body text-foreground outline-none transition-colors duration-state placeholder:text-ink-3 focus:border-highlight focus:ring-2 focus:ring-highlight/20 md:text-ui"
          />
        </label>

        {query.trim().length < 2 && (
          <PyqBrowse
            meta={meta}
            yearsFallback={years}
            onAttempt={(qids, startIndex, title, opts) => {
              onOpenChange(false)
              onAttempt?.(qids, startIndex, title, opts)
            }}
            onOpenChapterNote={
              onOpenChapterNote
                ? (chapter) => {
                    onOpenChange(false)
                    onOpenChapterNote(chapter)
                  }
                : undefined
            }
          />
        )}

        <div aria-live="polite" className="space-y-3">
          {searching && <p className="text-ui text-ink-3">Searching past papers…</p>}
          {error && <p className="text-ui text-error">{error}</p>}
          {!searching && !error && query.trim().length >= 2 && results.length === 0 && (
            <p className="text-ui text-ink-3">No PYQs matched this search.</p>
          )}
          {results.map((q, idx) => {
            const stem = (q.stem_text ?? '').trim()
            const options = Array.isArray(q.options) ? q.options : []
            const askText = options.length
              ? `${stem}\nOptions: ${options.map((o) => `(${o.id}) ${o.text}`).join('  ')}`
              : stem
            const meta = [q.paper_title, q.year ? String(q.year) : null, q.chapter, q.topic, q.difficulty]
              .filter((x): x is string => Boolean(x && x.trim()))
              .join(' · ')
            return (
              <div key={q.qid} className="rounded-xl border border-border bg-panel p-4">
                <p className="text-meta font-medium tracking-[0.08em] text-ink-3 uppercase">
                  {meta}
                </p>
                <div
                  data-question-stem
                  className="mt-2 max-h-[40dvh] overflow-y-auto rounded-lg border border-border bg-raised p-3 text-ui text-ink-2"
                >
                  <QuestionText text={q.stem_html || stem} />
                </div>
                {options.length > 0 && (
                  <ul className="mt-2 space-y-1.5 text-ui text-ink-2">
                    {options.map((o) => (
                      <li
                        key={o.id}
                        data-question-option
                        className="flex gap-2 rounded-lg border border-border bg-raised px-3 py-2"
                      >
                        <span className="font-medium text-ink-3">({o.id})</span>
                        <QuestionText text={o.html || o.text} className="flex-1" />
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {onAttempt && (
                    <button
                      type="button"
                      data-attempt-question
                      onClick={() => { onOpenChange(false); onAttempt(results.map((r) => r.qid), idx) }}
                      className="h-8 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
                    >
                      Attempt question
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => start(askText, true)}
                    className="h-8 rounded-lg bg-highlight px-3 text-ui font-medium text-on-highlight transition-colors duration-state hover:bg-highlight-hover"
                  >
                    Walk me through it
                  </button>
                  <button
                    type="button"
                    onClick={() => start(askText, false)}
                    className="h-8 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
                  >
                    Ask for a solution
                  </button>
                  {q.chapter && (
                    <button
                      type="button"
                      onClick={() => startResultDrill(q)}
                      className="h-8 rounded-lg border border-border-interactive px-3 text-ui text-foreground transition-colors duration-state hover:bg-raised"
                    >
                      Start chapter drill
                    </button>
                  )}
                  <MoreLikeThisButton source={{
                    qid: q.qid,
                    chapter: q.chapter,
                    topic: q.topic,
                    difficulty: q.difficulty,
                    subject: q.subject,
                  }} />
                </div>
              </div>
            )
          })}
        </div>
        </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * #20 — Study stats. Every number below is read from a real source:
 * `/api/tracker` for questions asked and topic usage, the Doubt Deck
 * snapshot for cards. Numbers jeeguru does not yet record (PYQ accuracy,
 * marks lost, median time per PYQ) are named as not-yet-recorded rather
 * than shown as a zero, which would read as "you got nothing right".
 */
export function StatsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [days, setDays] = useState<7 | 30>(7)
  const [tracker, setTracker] = useState<TrackerSummary | null>(null)
  const [deck, setDeck] = useState<DeckSnapshot | null>(
    () => getCachedDeck() ?? null,
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    setLoading(true)
    setError(null)

    void fetchTracker(days, ctrl.signal)
      .then((res) => {
        setTracker(res)
        setLoading(false)
      })
      .catch(() => {
        if (ctrl.signal.aborted) return
        setTracker(null)
        setError('Study history is unavailable right now.')
        setLoading(false)
      })

    // The deck has its own contract and may legitimately be empty.
    void loadDeck()
      .then((snap) => setDeck(snap))
      .catch(() => setDeck((prev) => prev ?? null))

    return () => ctrl.abort()
  }, [open, days])

  const topics = tracker?.topics ?? []
  const asked = tracker?.queries ?? 0
  const nothingRecorded = !loading && !error && asked === 0 && !deck?.stats.total

  if (!open) return null
  return (
    <PageShell
      eyebrow="Progress"
      title="Study stats"
      description="Accuracy, marks, timing and sittings from checked PYQ drill answers on this device."
      onClose={() => onOpenChange(false)}
      closeLabel="Close study stats"
    >
      <div className="grid gap-4">

        <PyqDrillStatsSection active={open} />

        <AttemptTimeline />

        <div className="grid gap-2 text-meta text-ink-3">
          <p>How these are computed:</p>
          <MetricInfo
            name="Latest"
            explanation="Latest: marks of the most recent sitting."
          />
          <MetricInfo
            name="Last-5 average"
            explanation="Last-5 average: question accuracy across the last 5 sittings."
          />
          <MetricInfo
            name="Best"
            explanation="Best: the sitting with the highest marks."
          />
          <MetricInfo
            name="Score / minute"
            explanation="Score / minute: total marks ÷ total minutes spent."
          />
        </div>

        <div className="my-2 border-t border-border" />

        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[String(days)]}
          onValueChange={(v) => {
            const next = (v as string[])[0]
            if (next === '7' || next === '30') setDays(Number(next) as 7 | 30)
          }}
          aria-label="Stats period"
          data-testid="stats-period"
        >
          <ToggleGroupItem
            value="7"
            className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight"
          >
            7 days
          </ToggleGroupItem>
          <ToggleGroupItem
            value="30"
            className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight"
          >
            30 days
          </ToggleGroupItem>
        </ToggleGroup>

        {loading && !tracker ? (
          <p className="text-ui text-ink-3">Reading your study history…</p>
        ) : null}

        {error ? (
          <div className="rounded-lg border border-border bg-panel p-4">
            <p className="text-ui text-ink-2">{error}</p>
          </div>
        ) : null}

        {nothingRecorded ? (
          <div className="rounded-lg border border-border bg-panel p-4">
            <p className="text-ui text-ink-2">
              Nothing recorded in the last {days} days. Ask a question or save a
              doubt card and these numbers start counting.
            </p>
          </div>
        ) : null}

        {!error && !nothingRecorded ? (
          <>
            <div className="grid grid-cols-2 gap-2" data-testid="stats-numbers">
              <StatCell label={`Questions asked · ${days}d`} value={asked} />
              <StatCell
                label="Topics touched"
                value={topics.length}
              />
              <StatCell
                label="Doubt cards saved"
                value={deck?.stats.total ?? 0}
              />
              <StatCell label="Due today" value={deck?.stats.due_today ?? 0} />
            </div>

            {topics.length > 0 ? (
              <div className="grid gap-1.5">
                <p className="text-meta text-ink-3">
                  Most-asked topics, {days}-day window
                </p>
                {topics.slice(0, 6).map((t) => (
                  <div
                    key={t.topic}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-panel px-3 py-2"
                  >
                    <span className="min-w-0 truncate text-ui">{t.topic}</span>
                    <span className="font-mono text-meta text-ink-2 tabular-nums">
                      {t.count}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : null}

      </div>
    </PageShell>
  )
}

const BYO_FORMATS: { value: ProviderFormat; label: string }[] = [
  { value: 'openai-chat', label: 'Chat' },
  { value: 'openai-responses', label: 'Responses' },
  { value: 'anthropic', label: 'Anthropic' },
]

function ByoModelSection() {
  const initial = loadProviderConfig()
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? '')
  const [apiKey, setApiKey] = useState(initial?.apiKey ?? '')
  const [format, setFormat] = useState<ProviderFormat>(initial?.format ?? 'openai-chat')
  const [model, setModel] = useState(initial?.model ?? '')
  const [models, setModels] = useState<string[]>([])
  const [hiddenModels, setHiddenModels] = useState(0)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [active, setActive] = useState(initial)
  const [fetching, setFetching] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)

  // The field doubles as a search box for the fetched list — except when
  // its text is exactly a picked model, when the whole list stays visible.
  const pickerModels = useMemo(() => {
    const needle = model.trim().toLowerCase()
    const matches = !needle || models.includes(model.trim())
      ? models
      : models.filter((item) => item.toLowerCase().includes(needle))
    return matches.slice(0, 80)
  }, [models, model])

  const fetchModels = async () => {
    if (!baseUrl.trim() || !apiKey.trim()) {
      setFetchError('Enter a base URL and API key first.')
      return
    }
    setFetching(true)
    setFetchError(null)
    try {
      const list = await fetchProviderModels({ baseUrl: baseUrl.trim(), apiKey, format })
      // Providers list image, video and audio models alongside chat
      // models; those can never answer a question, so they stay out of
      // the picker (and out of the automatic first pick).
      const chatModels = list.filter(isLikelyChatModel)
      setModels(chatModels)
      setHiddenModels(list.length - chatModels.length)
      setPickerOpen(chatModels.length > 0)
      if (chatModels.length && !model) setModel(chatModels[0])
      if (!list.length) setFetchError('No models returned. Enter a model ID manually.')
      else if (!chatModels.length) setFetchError('Only image, audio or video models were returned — those cannot chat. Enter a chat model ID manually.')
    } catch (error) {
      setModels([])
      setHiddenModels(0)
      setPickerOpen(false)
      const message = error instanceof Error ? error.message : 'Could not fetch models'
      // Real-reason log (Settings → Error log, below): the
      // provider's own error text, exactly as it arrived.
      let host = baseUrl.trim()
      try { host = new URL(host).host } catch { /* keep the raw base URL */ }
      recordModelError('Your model', `${host} (model list)`, message)
      setFetchError(`${message}. Enter a model ID manually.`)
    } finally {
      setFetching(false)
    }
  }

  const save = () => {
    if (!baseUrl.trim() || !apiKey.trim() || !model.trim()) {
      toast.error('Base URL, API key and model are required')
      return
    }
    const next = { baseUrl: baseUrl.trim().replace(/\/$/, ''), apiKey, format, model: model.trim() }
    saveProviderConfig(next)
    setActive(next)
    toast.success(`Using ${next.model}`)
  }

  const clear = () => {
    clearProviderConfig()
    setApiKey('')
    setModel('')
    setModels([])
    setHiddenModels(0)
    setPickerOpen(false)
    setFetchError(null)
    setActive(null)
    toast('Using JEE Guru free model')
  }

  return (
    <section className="space-y-4" aria-labelledby="byo-heading">
      <div>
        <h3 id="byo-heading" className="text-sm font-medium text-ink-1">Bring your own model</h3>
        <p className="mt-1 text-meta text-ink-3">
          Your API key is saved only in this browser, never to your account. With each ask it passes through JEE Guru’s server to your provider, and is not stored there.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="byo-base-url">Base URL</Label>
        <Input id="byo-base-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" autoComplete="url" />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="byo-api-key">API key</Label>
        <Input id="byo-api-key" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Provider API key" autoComplete="off" />
      </div>

      <div className="space-y-1.5">
        <Label>API format</Label>
        <ToggleGroup value={[format]} onValueChange={(value) => {
          const next = value[0] as ProviderFormat | undefined
          if (next) {
            setFormat(next)
            setModels([])
            setHiddenModels(0)
            setPickerOpen(false)
            setFetchError(null)
          }
        }} variant="outline" size="sm" spacing={0} aria-label="Provider API format">
          {BYO_FORMATS.map((item) => (
            <ToggleGroupItem key={item.value} value={item.value} aria-label={item.label}>{item.label}</ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="byo-model">Model</Label>
          <Button type="button" variant="outline" size="sm" onClick={() => void fetchModels()} disabled={fetching}>
            {fetching ? 'Fetching…' : 'Fetch models'}
          </Button>
        </div>
        <Input id="byo-model" value={model} onChange={(e) => { setModel(e.target.value); setPickerOpen(true) }} onFocus={() => setPickerOpen(true)} placeholder="Choose or enter a model ID" autoComplete="off" />
        {pickerOpen && pickerModels.length > 0 && (
          <ul className="max-h-60 overflow-y-auto rounded-lg border border-border bg-panel py-1" role="listbox" aria-label="Models from your provider">
            {pickerModels.map((item) => (
              <li key={item}>
                <button
                  type="button"
                  role="option"
                  aria-selected={item === model}
                  className={`flex min-h-11 w-full items-center gap-2 px-3 text-left text-ui hover:bg-surface-2 ${item === model ? 'bg-highlight/10 font-medium text-ink-1' : 'text-ink-2'}`}
                  onClick={() => { setModel(item); setPickerOpen(false) }}
                >
                  <span className="min-w-0 flex-1 truncate">{item}</span>
                  {item === model && <Check className="size-4 shrink-0" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
        )}
        {models.length > 0 && <p className="text-meta text-ink-3">{models.length} chat models found. Tap one to use it, or type an exact ID.{hiddenModels > 0 ? ` ${hiddenModels} image, audio and video models are hidden — they cannot answer questions.` : ''}</p>}
        {fetchError && <p role="alert" className="text-meta text-destructive">{fetchError}</p>}
      </div>

      <div className="flex items-center gap-2">
        <Button type="button" size="sm" onClick={save}>Save</Button>
        <Button type="button" variant="ghost" size="sm" onClick={clear}>Clear</Button>
      </div>

      <p className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-meta text-ink-2" role="status">
        {active ? <>Active model: <span className="font-medium text-ink-1">{active.model}</span> · {BYO_FORMATS.find((item) => item.value === active.format)?.label}</> : 'Active model: JEE Guru free model'}
      </p>
    </section>
  )
}

/**
 * The error log: every failure the app recorded on this device, in
 * one scrollable window — model calls (the provider's own error text
 * and status when there is one, or the plain failure kind when there
 * isn't) and the app itself (render crashes, failed syncs, page
 * images that would not load), each under an honest surface label.
 * The full history lives on this device (lib/errorLog, newest first,
 * up to 200); model failures and a once-a-day copy of each app
 * failure also sync to jeeguru so the bugs behind them can be found
 * and fixed. On the JEE Guru free model the server may swap the
 * provider's error for a friendly line before it reaches the app, so
 * entries show what reached this device; errors from the student's
 * own model arrive exactly as their provider sent them.
 */
function ErrorLogSection() {
  const [entries, setEntries] = useState<ModelErrorEntry[]>(() => loadModelErrors())
  const [openKey, setOpenKey] = useState<string | null>(null)

  // The log lives outside React (localStorage); refresh on mount and
  // whenever a failure is recorded while Settings is open — e.g. a
  // model fetch failing in the section directly above.
  useEffect(() => {
    const refresh = () => setEntries(loadModelErrors())
    refresh()
    window.addEventListener(MODEL_ERRORS_CHANGED, refresh)
    return () => window.removeEventListener(MODEL_ERRORS_CHANGED, refresh)
  }, [])

  return (
    <section className="space-y-3" aria-labelledby="error-log-heading">
      <div className="flex items-center justify-between gap-3">
        <h3 id="error-log-heading" className="text-sm font-medium text-ink-1">Error log</h3>
        {entries.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11"
            onClick={() => { clearModelErrors(); setEntries([]); setOpenKey(null) }}
          >
            Clear
          </Button>
        )}
      </div>
      <p className="text-meta text-ink-3">
        Every error the app hits — model calls and the app itself — recorded on this device,
        newest first. Tap an entry for the full detail. On the JEE Guru free model the server may
        replace the provider's error with a friendly line before it reaches the app, so this log
        shows what reached this device; errors from your own model arrive exactly as your provider
        sent them.
      </p>
      {entries.length === 0 ? (
        <p className="text-meta text-ink-3">No errors recorded.</p>
      ) : (
        <div
          className="max-h-80 overflow-y-auto rounded-lg border border-border bg-panel"
          role="log"
          aria-label="Recorded errors"
        >
          <ul className="divide-y divide-border">
            {entries.map((entry, i) => {
              const key = `${entry.at}-${i}`
              const open = openKey === key
              const when = new Date(entry.at)
              return (
                <li key={key}>
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-2"
                    aria-expanded={open}
                    onClick={() => setOpenKey(open ? null : key)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="truncate text-meta font-medium text-ink-1">
                          {entry.where}
                          {entry.model ? ` · ${entry.model}` : ''}
                          {(entry.count ?? 1) > 1 ? ` · ×${entry.count}` : ''}
                        </span>
                        <time className="shrink-0 text-meta text-ink-3">
                          {when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </time>
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-meta text-ink-2">
                        {entry.message}
                      </span>
                    </span>
                    <ChevronDown
                      className={`size-4 shrink-0 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`}
                      aria-hidden
                    />
                  </button>
                  {open && (
                    <div className="px-3 pb-3">
                      <p className="break-words font-mono text-meta text-ink-2">{entry.message}</p>
                      <p className="mt-1 text-meta text-ink-3">
                        {when.toLocaleString()}
                        {entry.kind ? ` · ${entry.kind}` : ''}
                        {(entry.count ?? 1) > 1 ? ` · happened ${entry.count} times` : ''}
                      </p>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}

function StatCell({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border bg-panel px-3 py-2">
      <p className="font-mono text-question tabular-nums">{value}</p>
      <p className="text-meta text-ink-3">{label}</p>
    </div>
  )
}

function ChangePasswordSection() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleChange() {
    if (!current || !next) {
      setError('Enter your current password and a new one.')
      return
    }
    if (next.length < 8) {
      setError('New password must be at least 8 characters.')
      return
    }
    if (next !== confirm) {
      setError('The new passwords do not match.')
      return
    }
    setPending(true)
    setError(null)
    try {
      const result = await authClient.changePassword(current, next)
      if (result.ok) {
        setCurrent('')
        setNext('')
        setConfirm('')
        toast('Password changed')
      } else {
        setError(result.message ?? 'Could not change the password.')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="space-y-3">
      <div>
        <Label>Change password</Label>
        <p className="text-meta text-ink-3">
          For the email you log in with. You'll stay signed in here.
        </p>
      </div>
      <div className="space-y-2">
        <Input
          type="password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          placeholder="Current password"
          autoComplete="current-password"
          disabled={pending}
          className="h-11"
          aria-label="Current password"
        />
        <Input
          type="password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          placeholder="New password (8+ characters)"
          autoComplete="new-password"
          disabled={pending}
          className="h-11"
          aria-label="New password"
        />
        <Input
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder="Type the new password again"
          autoComplete="new-password"
          disabled={pending}
          className="h-11"
          aria-label="Confirm new password"
        />
      </div>
      {error ? (
        <p role="alert" className="text-ui text-error">
          {error}
        </p>
      ) : null}
      <Button onClick={handleChange} disabled={pending} className="h-11">
        {pending ? 'Changing…' : 'Change password'}
      </Button>
    </div>
  )
}


function AccountGroupSection() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [askDelete, setAskDelete] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')

  async function run(kind: string, fn: () => Promise<{ ok: boolean; message?: string }>, okMsg: string) {
    setPending(kind); setError(null)
    try {
      const r = await fn()
      if (r.ok) toast(r.message ?? okMsg)
      else setError(r.message ?? 'That did not work. Try again.')
      return r.ok
    } finally { setPending(null) }
  }

  return (
    <div className="space-y-6">
      <ChangePasswordSection />

      <section className="space-y-3" aria-labelledby="change-email-heading">
        <div>
          <Label id="change-email-heading">Change email</Label>
          <p className="text-meta text-ink-3">
            We email a confirmation link. Your login email changes only
            after you confirm from your mail.
          </p>
        </div>
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
          placeholder="New email" autoComplete="email" autoCapitalize="none"
          spellCheck={false} disabled={pending !== null} className="h-11" aria-label="New email" />
        <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
          placeholder="Your password" autoComplete="current-password"
          disabled={pending !== null} className="h-11" aria-label="Your password" />
        <Button className="h-11" disabled={pending !== null}
          onClick={() => void run('email', () => authClient.changeEmail(email.trim(), password), 'Confirmation mail sent')}>
          {pending === 'email' ? 'Sending…' : 'Send confirmation mail'}
        </Button>
      </section>

      <section className="space-y-3" aria-labelledby="invite-heading">
        <div>
          <Label id="invite-heading">Invite a friend</Label>
          <p className="text-meta text-ink-3">
            We email them an invite. They pick a password and start studying.
          </p>
        </div>
        <Input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)}
          placeholder="Friend's email" autoComplete="email" autoCapitalize="none"
          spellCheck={false} disabled={pending !== null} className="h-11" aria-label="Friend's email" />
        <Button className="h-11" disabled={pending !== null}
          onClick={() => void run('invite', () => authClient.invite(inviteEmail.trim()), 'Invite sent')}>
          {pending === 'invite' ? 'Sending…' : 'Send invite'}
        </Button>
      </section>

      <section className="space-y-3" aria-labelledby="security-heading">
        <div>
          <Label id="security-heading">Security check</Label>
          <p className="text-meta text-ink-3">
            Confirm your password and we email a fresh security code.
          </p>
        </div>
        <Button variant="outline" className="h-11" disabled={pending !== null || !password}
          onClick={() => void run('reauth', () => authClient.reauthenticate(password), 'Security code sent')}>
          {pending === 'reauth' ? 'Checking…' : 'Email me a security code'}
        </Button>
        {!password ? <p className="text-meta text-ink-3">Type your password in Change email above first.</p> : null}
      </section>

      <section className="space-y-3 rounded-xl border border-destructive/40 bg-panel p-4" aria-labelledby="delete-heading">
        <div>
          <Label id="delete-heading">Delete account</Label>
          <p className="text-meta text-ink-3">
            Deletes your account, chats, Doubt Deck and settings. This
            cannot be undone.
          </p>
        </div>
        {!askDelete ? (
          <Button variant="destructive" className="h-11" onClick={() => setAskDelete(true)}>
            Delete my account
          </Button>
        ) : (
          <div className="space-y-3">
            <p role="alert" className="text-ui font-medium text-ink-1">
              Do you really want to delete your account?
            </p>
            <Input type="password" value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              placeholder="Type your password to confirm"
              autoComplete="current-password" disabled={pending !== null}
              className="h-11" aria-label="Password to confirm deletion" />
            <div className="flex flex-wrap gap-2">
              <Button variant="destructive" className="h-11" disabled={pending !== null || !deletePassword}
                onClick={() => void run('delete', () => authClient.deleteAccount(deletePassword), 'Account deleted')
                  .then((ok) => { if (ok) window.location.assign('/login') })}>
                {pending === 'delete' ? 'Deleting…' : 'Yes, delete my account'}
              </Button>
              <Button variant="ghost" className="h-11" disabled={pending !== null}
                onClick={() => { setAskDelete(false); setDeletePassword('') }}>
                Keep my account
              </Button>
            </div>
          </div>
        )}
      </section>

      {error ? <p role="alert" className="text-ui text-error">{error}</p> : null}
    </div>
  )
}

/**
 * Premium's wallpaper picker (Settings → General, shown only while
 * Premium is the theme). Bundled photographs plus the student's own
 * photo; the photo is downscaled and kept in this device's IndexedDB
 * by lib/wallpaper — never uploaded, and the copy below says so.
 */
function WallpaperPicker() {
  const { choice, customUrl, hasCustom } = useWallpaper()
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)

  const openPicker = () => fileRef.current?.click()

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try {
      await saveCustomWallpaper(file)
      toast('Your photo is the wallpaper now — it stays on this device')
    } catch {
      toast('That photo could not be used — try a different one')
    } finally {
      setBusy(false)
    }
  }

  const onRemove = async () => {
    setBusy(true)
    try {
      await removeCustomWallpaper()
      toast('Your photo was removed')
    } finally {
      setBusy(false)
    }
  }

  const tileClass = (selected: boolean) =>
    `relative h-14 overflow-hidden rounded-xl border text-left transition-shadow duration-state focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-highlight ${
      selected
        ? 'border-highlight ring-2 ring-highlight'
        : 'border-border hover:border-border-strong'
    }`
  const tileLabel =
    'absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 via-black/25 to-transparent px-2 pb-1 pt-4 text-[11px] font-medium leading-tight text-white'
  const selectedMark = (
    <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-highlight text-on-highlight">
      <Check className="h-3 w-3" />
    </span>
  )

  return (
    <div className="space-y-3">
      <div>
        <Label id="set-wallpaper-label">Wallpaper</Label>
        <p className="text-meta text-ink-3">
          The photograph behind Premium&rsquo;s glass. Your wallpaper
          stays on this device — a photo you add is never uploaded.
        </p>
      </div>
      <div
        role="radiogroup"
        aria-labelledby="set-wallpaper-label"
        className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 sm:grid-cols-5"
      >
        {BUNDLED_WALLPAPERS.map((w) => {
          const selected = choice === w.id
          return (
            <button
              key={w.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`wallpaper-${w.id}`}
              onClick={() => setWallpaperChoice(w.id)}
              className={tileClass(selected)}
            >
              <img
                src={w.thumb}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
                loading="lazy"
              />
              <span className={tileLabel}>{w.name}</span>
              {selected ? selectedMark : null}
            </button>
          )
        })}
        {hasCustom && customUrl ? (
          <button
            type="button"
            role="radio"
            aria-checked={choice === CUSTOM_WALLPAPER_ID}
            data-testid="wallpaper-custom"
            onClick={() =>
              choice === CUSTOM_WALLPAPER_ID
                ? openPicker()
                : setWallpaperChoice(CUSTOM_WALLPAPER_ID)
            }
            className={tileClass(choice === CUSTOM_WALLPAPER_ID)}
          >
            <img
              src={customUrl}
              alt=""
              className="absolute inset-0 h-full w-full object-cover"
            />
            <span className={tileLabel}>Your photo</span>
            {choice === CUSTOM_WALLPAPER_ID ? selectedMark : null}
          </button>
        ) : (
          <button
            type="button"
            data-testid="wallpaper-add"
            onClick={openPicker}
            disabled={busy}
            className="flex h-14 flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed border-border-strong text-ink-2 transition-colors duration-state hover:border-highlight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-highlight disabled:opacity-60"
          >
            <ImageIcon className="h-5 w-5" />
            <span className="text-[11px] font-medium leading-tight">
              {busy ? 'Adding…' : 'Add yours'}
            </span>
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onFile}
        aria-hidden="true"
        tabIndex={-1}
      />
      {hasCustom ? (
        <Button
          type="button"
          variant="ghost"
          onClick={onRemove}
          disabled={busy}
          className="h-11 px-2 text-ink-2"
        >
          Remove your photo
        </Button>
      ) : null}
    </div>
  )
}

const ANIM_CHOICES: { value: AnimMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Uses the level that fits this device' },
  { value: 'full', label: 'Best look', hint: 'Every animation, as designed' },
  { value: 'balanced', label: 'Balanced', hint: 'The full look, with quicker, lighter motion' },
  { value: 'smoother', label: 'Smoother', hint: 'Calmer motion — easier on a struggling device' },
  { value: 'off', label: 'Off', hint: 'No animation at all' },
]

/**
 * Settings → General → Animations (lib/animPerf): the student's own
 * control over the animation level — a plain on/off switch, the
 * level list with Auto first, and one friendly line about how this
 * device is coping. It reads and writes the lib/animPerf store; a
 * pick applies everywhere at once and stays on this device.
 */
function AnimationsSection() {
  const mode = useAnimMode()
  const verdict = useDeviceVerdict()
  const tier = useEffectiveTier()
  const deviceLine =
    verdict === 'strong'
      ? 'This device: animations run well'
      : verdict === 'struggling'
        ? 'This device: animations feel heavy'
        : verdict === 'fine'
          ? 'This device: animations run fine'
          : 'This device: still seeing how animations run'
  return (
    <section className="space-y-3" aria-labelledby="anim-heading">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 id="anim-heading" className="text-sm font-medium text-ink-1">
            Animations
          </h3>
          <p className="mt-1 text-meta text-ink-3">
            {deviceLine} · Right now: {ANIM_TIER_LABELS[tier]}
          </p>
        </div>
        <Switch
          id="set-anim-on"
          checked={mode !== 'off'}
          onCheckedChange={(checked) => setAnimMode(checked ? 'auto' : 'off')}
          aria-label="Animations on or off"
        />
      </div>
      <div
        role="radiogroup"
        aria-label="Animation level"
        className="divide-y divide-border rounded-lg border border-border bg-panel"
      >
        {ANIM_CHOICES.map((choice) => {
          const selected = mode === choice.value
          return (
            <button
              key={choice.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setAnimMode(choice.value)}
              className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-2"
            >
              <span className="min-w-0 flex-1">
                <span className={`block text-ui ${selected ? 'font-medium text-ink-1' : 'text-ink-2'}`}>
                  {choice.label}
                </span>
                <span className="block text-meta text-ink-3">{choice.hint}</span>
              </span>
              {selected && <Check className="size-4 shrink-0" aria-hidden />}
            </button>
          )
        })}
      </div>
      {/* Live preview: the dot behaves as the level in use behaves
          (index.css .anim-preview-dot, keyed on the tier), so every
          tap shows its effect here at once. */}
      <div
        aria-hidden="true"
        className="flex items-center gap-3 rounded-lg border border-border bg-panel px-3 py-2"
      >
        <span className="text-meta text-ink-3">Preview</span>
        <span className="relative h-6 flex-1">
          <span className="anim-preview-dot absolute top-[calc(50%-0.5rem)] left-0 size-4 rounded-full bg-highlight" />
        </span>
        <span className="text-meta text-ink-2">{ANIM_TIER_LABELS[tier]}</span>
      </div>
    </section>
  )
}

export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [voiceOn, setVoiceOn] = useState(voiceEnabled)
  const [settingsTab, setSettingsTab] = useState(
    () => loadSessionRestore().settingsTab ?? 'general',
  )
  const listenSpeedValue = useListenSpeed()
  const { hex: accentHex, glassTheme } = useAppAccent()
  const themeGroupRef = useRef<HTMLDivElement | null>(null)
  const listenSpeedLabel = `${parseFloat(listenSpeedValue.toFixed(2))}×`
  // The Reduce motion switch is the calm cap in lib/animPerf: while
  // it is on, the animation level never rises above Smoother. (It
  // used to only flip a data attribute nothing read, and forget
  // itself on the next visit; now it is stored on the device.)
  const reduceMotion = useAnimCalm()
  const setReduceMotion = setAnimCalm
  // #38 — persisted by next-themes; `theme` is undefined until hydrated.
  const { theme, setTheme } = useTheme()
  const themeValue =
    theme === 'light' ? 'light' : theme === 'scenery' ? 'scenery' : 'dark'

  useEffect(() => {
    document.documentElement.toggleAttribute('data-reduce-motion', reduceMotion)
  }, [reduceMotion])

  if (!open) return null
  return (
    <PageShell
      eyebrow="Preferences"
      title="Settings"
      description="Preferences live on this device."
      onClose={() => onOpenChange(false)}
      closeLabel="Close settings"
      wide
    >

        <Tabs
          value={settingsTab}
          onValueChange={(v) => {
            setSettingsTab(v)
            patchSessionRestore({ settingsTab: v })
          }}
        >
          <div className="sticky top-2 z-10 flex justify-start overflow-x-auto pb-1">
            <TabsList className="glass-surface h-auto shrink-0 rounded-[999px] border border-border bg-panel/70 p-1 backdrop-blur-xl">
              <TabsTrigger value="general" className="min-h-11 rounded-[999px] px-4">General</TabsTrigger>
              <TabsTrigger value="voice" className="min-h-11 rounded-[999px] px-4">Voice</TabsTrigger>
              <TabsTrigger value="model" className="min-h-11 rounded-[999px] px-4">Model</TabsTrigger>
              <TabsTrigger value="account" className="min-h-11 rounded-[999px] px-4">Account</TabsTrigger>
              <TabsTrigger value="data" className="min-h-11 rounded-[999px] px-4">Your data</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="general" className="space-y-5 pt-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label id="set-theme-label">Theme</Label>
                <p className="text-meta text-ink-3">
                  Warm dark, paper light, or Premium — living glass over a
                  wallpaper; remembered on this device.
                </p>
              </div>
              <ToggleGroup
                ref={themeGroupRef}
                variant="outline"
                size="sm"
                spacing={0}
                value={[themeValue]}
                onValueChange={(v, details) => {
                  const next = (v as string[])[0]
                  if (next === 'dark' || next === 'light' || next === 'scenery')
                    applyThemeWithSweep(
                      setTheme,
                      next,
                      details?.trigger ?? themeGroupRef.current,
                    )
                }}
                aria-labelledby="set-theme-label"
                data-testid="theme-segment"
              >
                <ToggleGroupItem
                  value="dark"
                  className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight"
                >
                  Dark
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="light"
                  className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight"
                >
                  Light
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="scenery"
                  className="aria-pressed:bg-highlight aria-pressed:text-on-highlight aria-pressed:font-semibold data-[state=on]:bg-highlight data-[state=on]:text-on-highlight data-[state=on]:font-semibold data-pressed:bg-highlight data-pressed:text-on-highlight"
                >
                  Premium
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            {themeValue === 'scenery' ? <WallpaperPicker /> : null}

            <AnimationsSection />

            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="set-motion">Reduce motion</Label>
                <p className="text-meta text-ink-3">
                  Calms solution-step motion and shell transitions on this
                  device.
                </p>
              </div>
              <Switch
                id="set-motion"
                checked={reduceMotion}
                onCheckedChange={setReduceMotion}
              />
            </div>

            {/* OS-5 SEAM: perf job's Animation section mounts here (data-settings-animation-slot) — do not fill */}
            <section data-settings-animation-slot="" aria-hidden="true" />
          </TabsContent>

          <TabsContent value="voice" className="space-y-5 pt-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="set-voice">Voice controls</Label>
                <p className="text-meta text-ink-3">
                  Show or hide Listen actions for generated answers.
                </p>
              </div>
              <Switch
                id="set-voice"
                checked={voiceOn}
                onCheckedChange={(checked) => {
                  setVoiceOn(checked)
                  setVoiceEnabled(checked)
                  toast(checked ? 'Listen shown on answers' : 'Listen hidden on answers')
                }}
              />
            </div>

            <div>
              <RangeSlider
                label={`Listen speed · ${listenSpeedLabel}`}
                value={listenSpeedValue}
                onChange={setListenSpeed}
                min={0.5}
                max={2}
                step={0.25}
                showValue={false}
                color={accentHex}
                theme={glassTheme}
              />
              <p className="px-1 pt-1 text-meta text-ink-3">
                How fast Listen reads an answer aloud. Applies from the next
                line it reads, and is remembered on this device.
              </p>
            </div>

          </TabsContent>

          <TabsContent value="model" className="space-y-5 pt-4">
            <FreeLimitSection />
            <OpenRouterFreeSection />
            <ByoModelSection />
            <ErrorLogSection />
          </TabsContent>

          <TabsContent value="account" className="pt-4">
            <AccountGroupSection />
          </TabsContent>

          <TabsContent value="data" className="pt-4">
            <YourDataSection />
          </TabsContent>
        </Tabs>
    </PageShell>
  )
}
