import { type CSSProperties, type ComponentType, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import katex from 'katex'
import {
  Bookmark,
  ChevronDown,
  Eye,
  EyeOff,
  Flame,
  MessagesSquare,
  Share2,
  Sigma,
  Swords,
  Target,
  TriangleAlert,
  X,
  Zap,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ListenButton } from '@/components/voice/ListenButton'
import { cn } from '@/lib/utils'
import {
  buildScrollFeed,
  loadReelCards,
  SEED_CARDS,
  loadReelSignals,
  loadScrollProgress,
  recordCardSeen,
  recordReelSignal,
  type ScrollCard,
  type ScrollCardKind,
  type ScrollSubject,
} from '@/lib/scrollFeed'

type SubjectFilter = 'All' | ScrollSubject
const SUBJECTS: SubjectFilter[] = ['All', 'Physics', 'Chemistry', 'Maths']

const subjectTone: Record<ScrollSubject, string> = {
  Physics: 'oklch(0.72 0.13 248)',
  Chemistry: 'oklch(0.72 0.12 158)',
  Maths: 'oklch(0.76 0.13 306)',
}

const kindMeta: Record<
  ScrollCardKind,
  { label: string; accent: string; Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }> }
> = {
  hook: { label: 'Hook', accent: 'oklch(0.76 0.15 86)', Icon: Zap },
  trap: { label: 'Trap', accent: 'oklch(0.7 0.16 28)', Icon: TriangleAlert },
  formula: { label: 'Formula', accent: 'oklch(0.73 0.13 255)', Icon: Sigma },
  gossip: { label: 'Gossip', accent: '#e879f9', Icon: MessagesSquare },
  challenge: { label: 'Challenge', accent: 'oklch(0.72 0.15 145)', Icon: Swords },
  cliffhanger: { label: 'Cliffhanger', accent: 'oklch(0.75 0.12 278)', Icon: Eye },
}

function safeProgress() {
  try {
    return loadScrollProgress()
  } catch {
    return { seen: 0, streakDays: 0 }
  }
}

/** Real maths, never raw LaTeX text (Kp/Kc screenshot bug, 2026-12-11). */
function FormulaBlock({ formula }: { formula: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(formula, { displayMode: true, throwOnError: false })
    } catch {
      return ''
    }
  }, [formula])
  if (!html) return null
  return (
    <div
      className="overflow-x-auto rounded-2xl border border-white/12 bg-black/35 px-4 py-3 text-[1.15rem] text-white [&_.katex-display]:m-0"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

/** Small white-ink diagrams, drawn live as SVG — the reel visual. */
function ReelDiagram({ kind }: { kind: NonNullable<ScrollCard['diagram']> }) {
  const stroke = 'currentColor'
  const common = 'h-28 w-full text-white/90'
  if (kind === 'friction')
    return (
      <svg viewBox="0 0 320 120" className={common} role="img" aria-label="Cycle wheel, friction pushing forward">
        <line x1="10" y1="100" x2="310" y2="100" stroke={stroke} strokeWidth="2" />
        <circle cx="110" cy="68" r="32" fill="none" stroke={stroke} strokeWidth="3" />
        <circle cx="110" cy="68" r="4" fill={stroke} />
        <path d="M110 100 L190 100 M178 92 L192 100 L178 108" fill="none" stroke="#4ade80" strokeWidth="4" />
        <text x="196" y="96" fill="#4ade80" fontSize="15" fontWeight="700">friction pushes →</text>
        <path d="M96 40 A32 32 0 0 1 140 52" fill="none" stroke={stroke} strokeWidth="2" strokeDasharray="4 4" />
      </svg>
    )
  if (kind === 'rolling')
    return (
      <svg viewBox="0 0 320 120" className={common} role="img" aria-label="Rolling wheel, contact point">
        <line x1="10" y1="102" x2="310" y2="102" stroke={stroke} strokeWidth="2" />
        <circle cx="150" cy="62" r="40" fill="none" stroke={stroke} strokeWidth="3" />
        <circle cx="150" cy="62" r="4" fill={stroke} />
        <circle cx="150" cy="102" r="5" fill="#f87171" />
        <path d="M150 102 L150 66 M141 76 L150 64 L159 76" fill="none" stroke="#f87171" strokeWidth="3" />
        <text x="166" y="80" fill="white" fontSize="14">v = 0, a ≠ 0</text>
        <path d="M196 62 L250 62 M240 54 L252 62 L240 70" fill="none" stroke={stroke} strokeWidth="3" />
        <text x="256" y="67" fill="white" fontSize="14">v</text>
      </svg>
    )
  if (kind === 'lens')
    return (
      <svg viewBox="0 0 320 120" className={common} role="img" aria-label="Convex lens, object at 2f">
        <line x1="10" y1="60" x2="310" y2="60" stroke={stroke} strokeWidth="1.5" strokeDasharray="5 4" />
        <path d="M160 12 Q182 60 160 108 Q138 60 160 12" fill="none" stroke={stroke} strokeWidth="3" />
        <path d="M60 60 L60 28 M52 38 L60 26 L68 38" fill="none" stroke="#4ade80" strokeWidth="3" />
        <path d="M260 60 L260 92 M252 82 L260 94 L268 82" fill="none" stroke="#e879f9" strokeWidth="3" />
        <text x="42" y="112" fill="white" fontSize="13">2f</text>
        <text x="246" y="112" fill="white" fontSize="13">2f</text>
        <path d="M60 28 L160 34 L260 92 M60 28 L260 92" fill="none" stroke="white" strokeOpacity="0.45" strokeWidth="1.5" />
      </svg>
    )
  if (kind === 'equilibrium')
    return (
      <svg viewBox="0 0 320 120" className={common} role="img" aria-label="Equilibrium balance, gas moles">
        <line x1="160" y1="18" x2="160" y2="92" stroke={stroke} strokeWidth="3" />
        <line x1="52" y1="34" x2="268" y2="34" stroke={stroke} strokeWidth="3" />
        <path d="M52 34 L30 66 M52 34 L74 66 M28 66 Q52 82 76 66" fill="none" stroke={stroke} strokeWidth="2.5" />
        <path d="M268 34 L246 66 M268 34 L290 66 M244 66 Q268 82 292 66" fill="none" stroke={stroke} strokeWidth="2.5" />
        <text x="18" y="102" fill="white" fontSize="14">1 + 3 gas</text>
        <text x="240" y="102" fill="#4ade80" fontSize="14" fontWeight="700">2 gas</text>
        <text x="138" y="112" fill="white" fontSize="13">Δn = −2</text>
      </svg>
    )
  if (kind === 'parabola')
    return (
      <svg viewBox="0 0 320 120" className={common} role="img" aria-label="Parabola with focus">
        <line x1="20" y1="60" x2="310" y2="60" stroke={stroke} strokeWidth="1.5" strokeDasharray="5 4" />
        <path d="M286 8 Q120 60 286 112" fill="none" stroke={stroke} strokeWidth="3" />
        <circle cx="196" cy="60" r="5" fill="#4ade80" />
        <text x="188" y="44" fill="white" fontSize="14">focus (3, 0)</text>
        <line x1="106" y1="8" x2="106" y2="112" stroke="#e879f9" strokeWidth="2" strokeDasharray="4 4" />
        <text x="70" y="112" fill="white" fontSize="13">x = −3</text>
      </svg>
    )
  if (kind === 'cell')
    return (
      <svg viewBox="0 0 320 120" className={common} role="img" aria-label="Cell with internal resistance">
        <rect x="70" y="34" width="120" height="52" rx="10" fill="none" stroke={stroke} strokeWidth="3" />
        <text x="96" y="66" fill="white" fontSize="16">E, r</text>
        <path d="M190 60 L262 60 M250 52 L264 60 L250 68" fill="none" stroke="#4ade80" strokeWidth="3" />
        <text x="196" y="44" fill="white" fontSize="14">V = E − Ir</text>
        <text x="70" y="108" fill="white" fontSize="13">supplying current</text>
      </svg>
    )
  return (
    <svg viewBox="0 0 320 120" className={common} role="img" aria-label="Two vectors and angle between them">
      <path d="M50 96 L240 96 M228 88 L242 96 L228 104" fill="none" stroke={stroke} strokeWidth="3" />
      <path d="M50 96 L190 26 M176 30 L192 24 L188 40" fill="none" stroke="#4ade80" strokeWidth="3" />
      <path d="M104 96 A54 54 0 0 0 92 70" fill="none" stroke="white" strokeWidth="2" />
      <text x="112" y="88" fill="white" fontSize="15">θ</text>
      <text x="246" y="100" fill="white" fontSize="14">a</text>
      <text x="196" y="24" fill="white" fontSize="14">b</text>
    </svg>
  )
}

function PollBlock({ card, onAnswer }: { card: ScrollCard; onAnswer: () => void }) {
  const [picked, setPicked] = useState<number | null>(null)
  if (!card.poll) return null
  const poll = card.poll
  return (
    <div className="rounded-2xl border border-white/12 bg-black/35 p-3">
      <p className="text-sm font-bold text-white">{poll.question}</p>
      <div className="mt-2 grid gap-2">
        {poll.options.map((option, i) => {
          const state =
            picked === null ? '' : i === poll.answer ? 'border-emerald-300/70 bg-emerald-400/15 text-white' : i === picked ? 'border-red-300/70 bg-red-400/15 text-white' : 'opacity-55'
          return (
            <button
              key={option}
              type="button"
              disabled={picked !== null}
              onClick={() => {
                setPicked(i)
                onAnswer()
              }}
              className={cn('min-h-11 rounded-xl border border-white/15 bg-white/5 px-3 text-left text-sm font-semibold text-white/90 outline-none transition focus-visible:ring-2 focus-visible:ring-highlight', state)}
            >
              {option}
            </button>
          )
        })}
      </div>
      {picked !== null ? <p className="mt-2 text-sm leading-snug text-white/85">{poll.why}</p> : null}
    </div>
  )
}

function ReelView({
  card,
  active,
  revealed,
  saved,
  onReveal,
  onSave,
  onHide,
  onPoll,
  onStep,
  reduced,
}: {
  card: ScrollCard
  active: boolean
  revealed: boolean
  saved: boolean
  onReveal: () => void
  onSave: () => void
  onHide: () => void
  onPoll: () => void
  onStep: () => void
  reduced: boolean
}) {
  const kind = kindMeta[card.kind]
  const KindIcon = kind.Icon
  const bodyLines = card.body.split(/\n+/).map((l) => l.trim()).filter(Boolean).slice(0, 3)
  // Slow story: hook first, then ONE idea per tap, then think, then loop.
  const [step, setStep] = useState(0)
  const [pollDone, setPollDone] = useState(false)
  const thinkStage = step >= bodyLines.length
  const loopStage = thinkStage && (revealed || pollDone || (!card.poll && !card.reveal))

  return (
    <motion.article
      aria-labelledby={`reel-title-${card.id}`}
      className="relative flex h-full w-full flex-col overflow-hidden bg-[oklch(0.16_0.02_260)] text-white"
      style={{ '--accent': kind.accent, '--subject': subjectTone[card.subject] } as CSSProperties}
      initial={false}
      animate={{ opacity: active ? 1 : 0.55, scale: active || reduced ? 1 : 0.985 }}
      transition={{ duration: reduced ? 0 : 0.25, ease: 'easeOut' }}
    >
      <div className="pointer-events-none absolute -right-20 -top-20 size-64 rounded-full bg-[color:var(--accent)]/25 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-20 size-72 rounded-full bg-[color:var(--subject)]/25 blur-3xl" />

      <div className="relative flex min-h-0 flex-1 flex-col justify-center gap-3 px-5 pb-16 pt-[8.5rem] pr-[4.75rem] sm:mx-auto sm:w-full sm:max-w-[34rem]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[11px] font-bold uppercase tracking-[0.16em]">
            <span className="size-2 rounded-full bg-[color:var(--subject)]" />
            {card.subject}
          </span>
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[11px] font-bold uppercase tracking-[0.16em]">
            <KindIcon className="size-3.5 text-[color:var(--accent)]" aria-hidden />
            {kind.label}
          </span>
          <span className="text-xs font-semibold text-white/60">
            {card.chapter} · {card.topic}
          </span>
        </div>

        <h2 id={`reel-title-${card.id}`} className="text-[2.1rem] font-black leading-[0.95] tracking-[-0.04em]">
          {card.title}
        </h2>
        <p className="text-[1.12rem] font-semibold leading-snug text-white/92">{card.juicy}</p>

        {card.diagram ? (
          <div className="rounded-2xl border border-white/12 bg-black/30 px-3 py-2">
            <ReelDiagram kind={card.diagram} />
          </div>
        ) : null}
        {card.formula ? <FormulaBlock formula={card.formula} /> : null}

        {step > 0 && !thinkStage ? (
          <motion.p key={step} className="text-[1.25rem] font-semibold leading-snug text-white/92" initial={reduced ? { opacity: 1 } : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
            {bodyLines[step - 1]}
          </motion.p>
        ) : null}

        {!thinkStage ? (
          <div>
            <button type="button" onClick={() => { setStep((v) => v + 1); onStep() }} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white text-sm font-bold text-black outline-none focus-visible:ring-2 focus-visible:ring-highlight">
              {step === 0 ? 'See it slowly' : 'Next idea'}
            </button>
            <p className="mt-2 text-center text-xs font-semibold text-white/55" aria-label={`Step ${step + 1} of ${bodyLines.length + 1}`}>
              One idea at a time · {bodyLines.map((_, i) => (i < step ? '●' : '○')).join(' ')}
            </p>
          </div>
        ) : null}

        {thinkStage ? <PollBlock card={card} onAnswer={() => { setPollDone(true); onPoll() }} /> : null}

        {thinkStage && card.reveal ? (
          <AnimatePresence mode="wait" initial={false}>
            {!revealed ? (
              <motion.button
                key="closed"
                type="button"
                onClick={onReveal}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white text-sm font-bold text-black outline-none focus-visible:ring-2 focus-visible:ring-highlight"
                whileTap={reduced ? undefined : { scale: 0.98 }}
                exit={{ opacity: 0 }}
              >
                <Target className="size-4" aria-hidden />
                {card.kind === 'trap' ? 'Reveal the trap' : 'Reveal the answer'}
              </motion.button>
            ) : (
              <motion.p
                key="open"
                className="rounded-2xl border border-emerald-300/40 bg-emerald-400/12 p-3.5 text-[0.98rem] font-semibold leading-snug"
                initial={reduced ? { opacity: 1 } : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
              >
                {card.reveal}
              </motion.p>
            )}
          </AnimatePresence>
        ) : null}

        {loopStage ? (
          <p className="rounded-2xl bg-white/10 p-3.5 text-[0.98rem] font-semibold leading-snug text-white/90">
            Loop back: {card.title}. Say the safe move in one line.
          </p>
        ) : null}

        {loopStage && card.nextTease ? <p className="text-sm italic text-white/55">{card.nextTease} ↓</p> : null}
      </div>

      {/* Right rail — Shorts muscle memory, study actions */}
      <div className="absolute bottom-20 right-3 z-10 flex flex-col items-center gap-3">
        {active ? <ListenButton text={card.voiceText} label="Listen" /> : null}
        <button
          type="button"
          aria-label={saved ? 'Saved' : 'Save this reel'}
          aria-pressed={saved}
          onClick={onSave}
          className={cn('grid size-12 place-items-center rounded-full bg-white/12 text-white outline-none backdrop-blur focus-visible:ring-2 focus-visible:ring-highlight', saved && 'bg-highlight text-black')}
        >
          <Bookmark className="size-5" aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Share this reel"
          onClick={() => {
            const text = `${card.title} — ${card.juicy}`
            if (navigator.share) void navigator.share({ title: 'JEE Guru Scroll Reels', text }).catch(() => undefined)
            else void navigator.clipboard?.writeText(text).catch(() => undefined)
          }}
          className="grid size-12 place-items-center rounded-full bg-white/12 text-white outline-none backdrop-blur focus-visible:ring-2 focus-visible:ring-highlight"
        >
          <Share2 className="size-5" aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Not interested in this chapter"
          onClick={onHide}
          className="grid size-12 place-items-center rounded-full bg-white/12 text-white/80 outline-none backdrop-blur focus-visible:ring-2 focus-visible:ring-highlight"
        >
          <EyeOff className="size-5" aria-hidden />
        </button>
      </div>
    </motion.article>
  )
}

function EndCard({ count, streakDays, onAgain, onClose }: { count: number; streakDays: number; onAgain: () => void; onClose: () => void }) {
  return (
    <section className="flex h-full items-center justify-center bg-[oklch(0.16_0.02_260)] px-5 text-white">
      <div className="w-full max-w-[30rem] text-center">
        <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-highlight/20 text-highlight">
          <Flame className="size-7" aria-hidden />
        </div>
        <h2 className="text-3xl font-black tracking-[-0.04em]">That&apos;s today&apos;s reels.</h2>
        <p className="mx-auto mt-3 max-w-sm text-base leading-snug text-white/75">
          {count} concepts done. Streak {streakDays} day{streakDays === 1 ? '' : 's'}. Feed ends here — no fake infinite scroll.
        </p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <Button className="min-h-11 rounded-xl" onClick={onAgain}>
            Watch again
          </Button>
          <Button variant="ghost" className="min-h-11 rounded-xl text-white/80" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </section>
  )
}

export function ScrollFeed({ open, onClose }: { open: boolean; onClose: () => void }) {
  const reduced = Boolean(useReducedMotion())
  const [feedSeed, setFeedSeed] = useState(0)
  const [sourceCards, setSourceCards] = useState<ScrollCard[]>(SEED_CARDS)
  const allCards = useMemo(() => buildScrollFeed(sourceCards), [feedSeed, sourceCards])
  const [filter, setFilter] = useState<SubjectFilter>('All')
  const [activeIndex, setActiveIndex] = useState(0)
  const [progress, setProgress] = useState(safeProgress)
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set())
  const [savedIds, setSavedIds] = useState<string[]>(() => loadReelSignals().saved)

  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Array<HTMLElement | null>>([])
  const seenThisMount = useRef<Set<string>>(new Set())
  const dwellStart = useRef<{ index: number; at: number }>({ index: 0, at: Date.now() })

  const cards = useMemo(
    () => (filter === 'All' ? allCards : allCards.filter((card) => card.subject === filter)),
    [allCards, filter],
  )

  const scrollToIndex = useCallback(
    (index: number) => {
      const safeIndex = Math.max(0, Math.min(index, cards.length))
      itemRefs.current[safeIndex]?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
    },
    [cards.length, reduced],
  )

  useEffect(() => {
    if (!open) return
    // Cloudflare shelf copy wins; baked cards show instantly meanwhile
    // and stay if the shelf is unreachable (offline-safe).
    let live = true
    loadReelCards().then((cards) => { if (live) setSourceCards(cards) }).catch(() => {})
    return () => { live = false }
  }, [open])

  useEffect(() => {
    if (!open) return
    setProgress(safeProgress())
    setFeedSeed((s) => s + 1)
    requestAnimationFrame(() => scrollToIndex(0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
    requestAnimationFrame(() => scrollToIndex(0))
  }, [filter, scrollToIndex])

  useEffect(() => {
    if (!open) return
    const scroller = scrollerRef.current
    if (!scroller) return
    const observer = new IntersectionObserver(
      (entries) => {
        const best = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
        const next = best?.target.getAttribute('data-index')
        if (next == null) return
        setActiveIndex((prev) => {
          const nextIndex = Number(next)
          if (nextIndex !== prev) {
            // Dwell signal: fast swipe-away vs finished reel.
            const dwellMs = Date.now() - dwellStart.current.at
            const left = cards[dwellStart.current.index]
            if (left && dwellStart.current.index !== nextIndex) {
              if (dwellMs < 1700) recordReelSignal(left, 'skip')
              else if (dwellMs > 6000) recordReelSignal(left, 'finish')
            }
            dwellStart.current = { index: nextIndex, at: Date.now() }
          }
          return nextIndex
        })
      },
      { root: scroller, threshold: [0.6] },
    )
    itemRefs.current.forEach((item) => item && observer.observe(item))
    return () => observer.disconnect()
  }, [cards, open])

  useEffect(() => {
    if (!open) return
    const card = cards[activeIndex]
    if (!card || seenThisMount.current.has(card.id)) return
    seenThisMount.current.add(card.id)
    try {
      setProgress(recordCardSeen(card.id))
    } catch {
      /* progress is best-effort */
    }
  }, [activeIndex, cards, open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault()
        scrollToIndex(activeIndex + 1)
      } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
        event.preventDefault()
        scrollToIndex(activeIndex - 1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeIndex, onClose, open, scrollToIndex])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 bg-black text-white">
      {/* Segmented progress, like a story/reel player */}
      <div className="fixed inset-x-3 top-2 z-30 flex gap-1" aria-hidden>
        {cards.slice(0, 24).map((card, i) => (
          <span key={card.id} className={cn('h-1 flex-1 rounded-full', i < activeIndex ? 'bg-white' : i === activeIndex ? 'bg-highlight' : 'bg-white/25')} />
        ))}
      </div>

      <header className="fixed inset-x-0 top-4 z-20 flex items-center gap-2 px-3">
        <Button variant="ghost" size="icon" className="min-h-11 min-w-11 rounded-full bg-black/35 text-white backdrop-blur" aria-label="Close Scroll Reels" onClick={onClose}>
          <X className="size-5" aria-hidden />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="text-lg font-black tracking-[-0.04em]">Scroll Reels</div>
          <div className="text-xs text-white/65">
            {Math.min(activeIndex + 1, cards.length)}/{cards.length} · {progress.seen} seen
          </div>
        </div>
        <div className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-black/35 px-3 text-sm font-bold backdrop-blur">
          <Flame className="size-4 text-highlight" aria-hidden />
          {progress.streakDays}
        </div>
      </header>

      <div className="fixed inset-x-0 top-[4.75rem] z-20 flex gap-2 overflow-x-auto px-3 pb-1">
        {SUBJECTS.map((subject) => (
          <button
            key={subject}
            type="button"
            onClick={() => setFilter(subject)}
            className={cn(
              'min-h-11 shrink-0 rounded-full px-4 text-sm font-bold outline-none backdrop-blur focus-visible:ring-2 focus-visible:ring-highlight',
              filter === subject ? 'bg-white text-black' : 'bg-black/35 text-white/85',
            )}
          >
            {subject}
          </button>
        ))}
      </div>

      <main
        ref={scrollerRef}
        className="relative h-[100dvh] snap-y snap-mandatory overflow-y-auto overflow-x-hidden overscroll-contain"
        aria-label="JEE Scroll Reels"
      >
        {cards.map((card, index) => (
          <section
            key={card.id}
            ref={(node) => {
              itemRefs.current[index] = node
            }}
            data-index={index}
            className="h-[100dvh] snap-start snap-always"
          >
            {Math.abs(index - activeIndex) <= 2 ? (
              <ReelView
                key={`${card.id}-${index}`}
                card={card}
                active={index === activeIndex}
                revealed={revealed.has(card.id)}
                saved={savedIds.includes(card.id)}
                reduced={reduced}
                onReveal={() => {
                  setRevealed((prev) => new Set(prev).add(card.id))
                  recordReelSignal(card, 'reveal')
                }}
                onSave={() => setSavedIds(recordReelSignal(card, 'save').saved)}
                onHide={() => {
                  recordReelSignal(card, 'hide')
                  scrollToIndex(index + 1)
                }}
                onPoll={() => recordReelSignal(card, 'poll')}
                onStep={() => recordReelSignal(card, 'step')}
              />
            ) : (
              <div className="h-full bg-[oklch(0.16_0.02_260)]" />
            )}
          </section>
        ))}
        <section
          ref={(node) => {
            itemRefs.current[cards.length] = node
          }}
          data-index={cards.length}
          className="h-[100dvh] snap-start snap-always"
        >
          <EndCard count={cards.length} streakDays={progress.streakDays} onAgain={() => scrollToIndex(0)} onClose={onClose} />
        </section>
      </main>

      {activeIndex < cards.length ? (
        <button
          type="button"
          aria-label="Next reel"
          onClick={() => scrollToIndex(activeIndex + 1)}
          className="fixed bottom-4 left-1/2 z-20 grid min-h-11 min-w-11 -translate-x-1/2 place-items-center rounded-full bg-white/12 text-white backdrop-blur outline-none focus-visible:ring-2 focus-visible:ring-highlight"
        >
          <motion.span animate={reduced ? undefined : { y: [0, 4, 0] }} transition={{ duration: 0.88, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}>
            <ChevronDown className="size-5" aria-hidden />
          </motion.span>
        </button>
      ) : null}
    </div>
  )
}
