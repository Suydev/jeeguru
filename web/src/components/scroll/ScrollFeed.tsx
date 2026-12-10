import { type CSSProperties, type ComponentType, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ChevronDown,
  Eye,
  Flame,
  MessagesSquare,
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
  loadScrollProgress,
  recordCardSeen,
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
  gossip: { label: 'Gossip', accent: 'oklch(0.75 0.14 322)', Icon: MessagesSquare },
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

function splitBody(body: string) {
  const lines = body
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length > 1) return lines
  return body
    .split(/(?<=[.!?])\s+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 4)
}

function JuicyLine({ text, active, reduced }: { text: string; active: boolean; reduced: boolean }) {
  const [shown, setShown] = useState(reduced ? text : '')

  useEffect(() => {
    if (!active || reduced) {
      setShown(text)
      return
    }

    setShown('')
    let i = 0
    const start = window.setTimeout(() => {
      const id = window.setInterval(() => {
        i += Math.max(1, Math.ceil(text.length / 54))
        setShown(text.slice(0, i))
        if (i >= text.length) window.clearInterval(id)
      }, 16)
    }, 250)

    return () => window.clearTimeout(start)
  }, [active, reduced, text])

  return (
    <p className="min-h-[4.25rem] text-[1.35rem] font-semibold leading-tight tracking-[-0.03em] text-foreground" aria-label={text}>
      {shown}
      {active && !reduced && shown.length < text.length ? <span className="text-highlight">|</span> : null}
    </p>
  )
}

function FormulaBlock({ formula, active, reduced }: { formula: string; active: boolean; reduced: boolean }) {
  return (
    <motion.div
      className="relative overflow-hidden rounded-xl border border-border bg-background/55 p-4 shadow-sm"
      initial={false}
      animate={active ? { opacity: 1, y: 0 } : { opacity: 0.72, y: reduced ? 0 : 8 }}
      transition={{ duration: reduced ? 0 : 0.28, ease: 'easeOut' }}
    >
      <div className="break-words font-serif text-[1.45rem] leading-snug tracking-[-0.02em] text-foreground">{formula}</div>
      <motion.div
        className="absolute inset-x-4 bottom-2 h-px origin-left rounded-full"
        style={{ backgroundColor: 'var(--accent)' }}
        initial={false}
        animate={{ scaleX: active ? 1 : 0.12, opacity: active ? 1 : 0.35 }}
        transition={{ duration: reduced ? 0 : 0.52, ease: 'easeOut', delay: reduced ? 0 : 0.2 }}
      />
    </motion.div>
  )
}

function RevealPayoff({
  card,
  revealed,
  onReveal,
  reduced,
}: {
  card: ScrollCard
  revealed: boolean
  onReveal: () => void
  reduced: boolean
}) {
  if (!card.reveal) return null

  const isTrap = card.kind === 'trap'
  const copy = isTrap ? 'Tap to reveal the trap' : 'Tap to reveal the answer'
  const Icon = isTrap ? TriangleAlert : Target

  return (
    <div className="pt-1">
      <AnimatePresence mode="wait" initial={false}>
        {!revealed ? (
          <motion.button
            key="closed"
            type="button"
            onClick={onReveal}
            className="group flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-border bg-raised/80 px-4 text-sm font-semibold text-foreground outline-none transition focus-visible:ring-2 focus-visible:ring-highlight"
            whileTap={reduced ? undefined : { scale: 0.98 }}
            exit={{ opacity: 0, scale: reduced ? 1 : 0.96 }}
          >
            <Icon className="size-4 text-highlight" aria-hidden />
            {copy}
          </motion.button>
        ) : (
          <motion.div
            key="open"
            className="rounded-xl border border-border bg-highlight/10 p-4 text-[1.02rem] font-semibold leading-snug text-foreground shadow-[0_0_40px_color-mix(in_oklch,var(--accent)_24%,transparent)]"
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.94 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ type: reduced ? 'tween' : 'spring', stiffness: 360, damping: 24 }}
          >
            {card.reveal}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function ScrollCardView({
  card,
  index,
  active,
  revealed,
  onReveal,
  onDoubleReveal,
  reduced,
}: {
  card: ScrollCard
  index: number
  active: boolean
  revealed: boolean
  onReveal: () => void
  onDoubleReveal: () => void
  reduced: boolean
}) {
  const kind = kindMeta[card.kind]
  const KindIcon = kind.Icon
  const bodyLines = splitBody(card.body)
  const delay = reduced ? 0 : 0.07

  return (
    <motion.article
      aria-labelledby={`scroll-card-title-${card.id}`}
      onDoubleClick={onDoubleReveal}
      className="relative mx-auto flex min-h-[calc(100dvh-7.75rem)] w-full max-w-[44rem] flex-col justify-between overflow-hidden rounded-[2rem] border border-border bg-raised/82 p-5 shadow-2xl shadow-background/30 outline-none backdrop-blur-xl sm:p-7"
      style={
        {
          '--accent': kind.accent,
          '--subject': subjectTone[card.subject],
        } as CSSProperties
      }
      initial={false}
      animate={
        active
          ? { opacity: 1, scale: 1, filter: 'blur(0px)' }
          : { opacity: 0.48, scale: reduced ? 1 : 0.96, filter: reduced ? 'blur(0px)' : 'blur(1.5px)' }
      }
      transition={{ duration: reduced ? 0 : 0.32, ease: 'easeOut' }}
    >
      <div className="pointer-events-none absolute -right-16 -top-16 size-44 rounded-full bg-[color:var(--accent)]/18 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-20 -left-16 size-52 rounded-full bg-[color:var(--subject)]/16 blur-3xl" />
      <div className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-highlight/70 to-transparent" />

      <div className="relative space-y-5">
        <div className="flex items-center justify-between gap-3">
          <motion.div
            className="flex min-w-0 flex-wrap items-center gap-2"
            initial={false}
            animate={active ? { opacity: 1, y: 0 } : { opacity: 0.58, y: reduced ? 0 : 8 }}
            transition={{ duration: reduced ? 0 : 0.25, delay }}
          >
            <span className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-background/55 px-3 text-xs font-bold uppercase tracking-[0.18em] text-ink-2">
              <span className="size-2 rounded-full bg-[color:var(--subject)]" />
              {card.subject}
            </span>
            <span className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-background/55 px-3 text-xs font-bold uppercase tracking-[0.18em] text-ink-2">
              <KindIcon className="size-3.5 text-[color:var(--accent)]" aria-hidden />
              {kind.label}
            </span>
          </motion.div>

          <span className="shrink-0 rounded-full border border-border bg-background/45 px-2.5 py-1 text-xs font-semibold text-ink-3">
            {String(index + 1).padStart(2, '0')}
          </span>
        </div>

        <motion.div
          initial={false}
          animate={active ? { opacity: 1, y: 0 } : { opacity: 0.62, y: reduced ? 0 : 10 }}
          transition={{ duration: reduced ? 0 : 0.3, delay: delay * 2 }}
        >
          <div className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-ink-3">
            {card.chapter} · {card.topic}
          </div>
          <h2
            id={`scroll-card-title-${card.id}`}
            className="max-w-[10ch] text-[3.2rem] font-black leading-[0.9] tracking-[-0.075em] text-foreground sm:text-6xl"
          >
            {card.title}
          </h2>
        </motion.div>

        <motion.div
          initial={false}
          animate={active ? { opacity: 1, y: 0 } : { opacity: 0.66, y: reduced ? 0 : 12 }}
          transition={{ duration: reduced ? 0 : 0.28, delay: delay * 3 }}
        >
          <JuicyLine text={card.juicy} active={active} reduced={reduced} />
        </motion.div>

        {card.formula ? <FormulaBlock formula={card.formula} active={active} reduced={reduced} /> : null}

        <div className="space-y-2">
          {bodyLines.map((line, lineIndex) => (
            <motion.p
              key={`${card.id}-line-${lineIndex}`}
              className="rounded-xl bg-background/35 px-3 py-2 text-base leading-snug text-ink-2"
              initial={false}
              animate={active ? { opacity: 1, y: 0 } : { opacity: 0.48, y: reduced ? 0 : 8 }}
              transition={{ duration: reduced ? 0 : 0.26, delay: delay * (4 + lineIndex) }}
            >
              {line}
            </motion.p>
          ))}
        </div>

        <RevealPayoff card={card} revealed={revealed} onReveal={onReveal} reduced={reduced} />
      </div>

      <div className="relative mt-5 flex items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          {card.nextTease ? (
            <p className="line-clamp-2 text-sm italic leading-snug text-ink-3">
              next: {card.nextTease}
              <motion.span
                className="ml-1 inline-flex"
                animate={reduced ? undefined : active ? { y: [0, 4, 0] } : { y: 0 }}
                transition={{ duration: 1.1, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
                aria-hidden
              >
                ↓
              </motion.span>
            </p>
          ) : null}
        </div>
        {active ? <ListenButton text={card.voiceText} label="Listen" /> : null}
      </div>
    </motion.article>
  )
}

function EndCard({
  count,
  streakDays,
  onAgain,
  onClose,
}: {
  count: number
  streakDays: number
  onAgain: () => void
  onClose: () => void
}) {
  return (
    <section className="flex h-[100dvh] snap-start snap-always items-center justify-center px-4 pb-10 pt-24">
      <div className="mx-auto w-full max-w-[36rem] rounded-[2rem] border border-border bg-raised/85 p-6 text-center shadow-2xl backdrop-blur-xl">
        <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-highlight/15 text-highlight">
          <Flame className="size-7" aria-hidden />
        </div>
        <h2 className="text-3xl font-black tracking-[-0.055em] text-foreground">That&apos;s today&apos;s scroll.</h2>
        <p className="mx-auto mt-3 max-w-sm text-base leading-snug text-ink-2">
          {count} concepts revised. Streak is {streakDays} day{streakDays === 1 ? '' : 's'}. Clean work, no fake infinite feed.
        </p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <Button className="min-h-11 rounded-xl" onClick={onAgain}>
            Scroll again
          </Button>
          <Button variant="ghost" className="min-h-11 rounded-xl text-ink-2" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </section>
  )
}

export function ScrollFeed({ open, onClose }: { open: boolean; onClose: () => void }) {
  const reduced = Boolean(useReducedMotion())
  const allCards = useMemo(() => buildScrollFeed(), [])
  const [filter, setFilter] = useState<SubjectFilter>('All')
  const [activeIndex, setActiveIndex] = useState(0)
  const [progress, setProgress] = useState(safeProgress)
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set())

  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Array<HTMLElement | null>>([])
  const seenThisMount = useRef<Set<string>>(new Set())
  const lastTap = useRef<{ id: string; at: number } | null>(null)

  const cards = useMemo(
    () => (filter === 'All' ? allCards : allCards.filter((card) => card.subject === filter)),
    [allCards, filter],
  )

  const progressPct = cards.length ? ((Math.min(activeIndex, cards.length - 1) + 1) / cards.length) * 100 : 100

  const scrollToIndex = useCallback(
    (index: number) => {
      const safeIndex = Math.max(0, Math.min(index, cards.length))
      itemRefs.current[safeIndex]?.scrollIntoView({
        block: 'start',
        behavior: reduced ? 'auto' : 'smooth',
      })
    },
    [cards.length, reduced],
  )

  const revealCard = useCallback((id: string) => {
    setRevealed((prev) => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }, [])

  const handleDoubleTap = useCallback(
    (card: ScrollCard) => {
      if (!card.reveal) return
      const now = Date.now()
      if (lastTap.current?.id === card.id && now - lastTap.current.at < 300) revealCard(card.id)
      lastTap.current = { id: card.id, at: now }
    },
    [revealCard],
  )

  useEffect(() => {
    if (!open) return
    setProgress(safeProgress())
    requestAnimationFrame(() => scrollToIndex(0))
  }, [open, scrollToIndex])

  useEffect(() => {
    setActiveIndex(0)
    setRevealed(new Set())
    requestAnimationFrame(() => scrollToIndex(0))
  }, [filter, scrollToIndex])

  useEffect(() => {
    if (!open) return
    const scroller = scrollerRef.current
    if (!scroller) return

    const observer = new IntersectionObserver(
      (entries) => {
        const best = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]

        const next = best?.target.getAttribute('data-index')
        if (next == null) return

        setActiveIndex(Number(next))
      },
      { root: scroller, threshold: [0.35, 0.5, 0.7, 0.9] },
    )

    itemRefs.current.forEach((item) => {
      if (item) observer.observe(item)
    })

    return () => observer.disconnect()
  }, [cards.length, open])

  useEffect(() => {
    if (!open) return
    const card = cards[activeIndex]
    if (!card || seenThisMount.current.has(card.id)) return

    seenThisMount.current.add(card.id)
    try {
      setProgress(recordCardSeen(card.id))
    } catch {
      setProgress((current) => current)
    }
  }, [activeIndex, cards, open])

  useEffect(() => {
    if (!open) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
        return
      }

      if (event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault()
        scrollToIndex(activeIndex + 1)
      }

      if (event.key === 'ArrowUp' || event.key === 'PageUp') {
        event.preventDefault()
        scrollToIndex(activeIndex - 1)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeIndex, onClose, open, scrollToIndex])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 bg-background text-foreground">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute left-1/2 top-[-18rem] size-[36rem] -translate-x-1/2 rounded-full bg-highlight/12 blur-3xl" />
        <div className="absolute bottom-[-18rem] right-[-14rem] size-[32rem] rounded-full bg-raised blur-3xl" />
      </div>

      <header className="fixed left-3 right-3 top-3 z-20 rounded-[1.45rem] border border-border bg-raised/78 p-2 shadow-xl backdrop-blur-xl">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="min-h-11 min-w-11 rounded-xl text-ink-2"
            aria-label="Close scroll feed"
            onClick={onClose}
          >
            <X className="size-5" aria-hidden />
          </Button>

          <div className="min-w-0 flex-1">
            <div className="text-lg font-black tracking-[-0.055em] text-foreground">Scroll</div>
            <div className="text-xs text-ink-3">{progress.seen} seen</div>
          </div>

          <div className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-background/45 px-3 text-sm font-bold text-foreground">
            <Flame className="size-4 text-highlight" aria-hidden />
            {progress.streakDays}
          </div>
        </div>

        <div className="mt-2 flex flex-wrap gap-2">
          {SUBJECTS.map((subject) => {
            const selected = filter === subject
            return (
              <button
                key={subject}
                type="button"
                onClick={() => setFilter(subject)}
                className={cn(
                  'min-h-11 rounded-full border px-3 text-sm font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-highlight',
                  selected ? 'border-highlight bg-highlight/14 text-foreground' : 'border-border bg-background/35 text-ink-2',
                )}
              >
                {subject}
              </button>
            )
          })}
        </div>
      </header>

      <div
        className="fixed bottom-24 right-2 top-32 z-20 w-1 overflow-hidden rounded-full bg-border/60"
        aria-hidden
      >
        <div
          className="h-full origin-top rounded-full bg-highlight transition-transform duration-300"
          style={{ transform: `scaleY(${Math.max(0.04, progressPct / 100)})` }}
        />
      </div>

      <main
        ref={scrollerRef}
        className="relative h-[100dvh] overflow-y-auto overflow-x-hidden overscroll-contain scroll-smooth snap-y snap-mandatory"
        aria-label="JEE scroll revision feed"
      >
        {cards.map((card, index) => {
          const active = index === activeIndex
          const inWindow = Math.abs(index - activeIndex) <= 2
          const isRevealed = revealed.has(card.id)

          return (
            <section
              key={card.id}
              ref={(node) => {
                itemRefs.current[index] = node
              }}
              data-index={index}
              className="flex h-[100dvh] snap-start snap-always items-center justify-center px-4 pb-10 pt-32"
            >
              {inWindow ? (
                <ScrollCardView
                  card={card}
                  index={index}
                  active={active}
                  revealed={isRevealed}
                  onReveal={() => revealCard(card.id)}
                  onDoubleReveal={() => revealCard(card.id)}
                  reduced={reduced}
                />
              ) : (
                <div
                  className="h-[calc(100dvh-7.75rem)] w-full max-w-[44rem]"
                  onPointerUp={(event) => {
                    if (event.pointerType === 'touch') handleDoubleTap(card)
                  }}
                />
              )}
            </section>
          )
        })}

        <section
          ref={(node) => {
            itemRefs.current[cards.length] = node
          }}
          data-index={cards.length}
          className="snap-start snap-always"
        >
          <EndCard count={cards.length} streakDays={progress.streakDays} onAgain={() => scrollToIndex(0)} onClose={onClose} />
        </section>
      </main>

      {activeIndex < cards.length ? (
        <button
          type="button"
          aria-label="Next card"
          onClick={() => scrollToIndex(activeIndex + 1)}
          className="fixed bottom-4 left-1/2 z-20 grid min-h-11 min-w-11 -translate-x-1/2 place-items-center rounded-full border border-border bg-raised/82 text-ink-2 shadow-lg backdrop-blur-xl outline-none focus-visible:ring-2 focus-visible:ring-highlight"
        >
          <motion.span
            animate={reduced ? undefined : { y: [0, 4, 0] }}
            transition={{ duration: 1.1, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
          >
            <ChevronDown className="size-5" aria-hidden />
          </motion.span>
        </button>
      ) : null}
    </div>
  )
}
