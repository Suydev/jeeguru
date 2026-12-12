import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Expand,
  FileWarning,
  Maximize2,
  Minimize2,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { motion } from 'motion/react'

import { PageBookmarkButton } from '@/components/notebook/PageBookmarkButton'
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassButtonGroupText,
} from '@/components/liquid-glass/glass-button-group'
import { Button } from '@/components/ui/button'
import { ListenButton } from '@/components/voice/ListenButton'
import { SolutionRichText } from '@/components/solution/SolutionRichText'
import { streamExplainPage } from '@/lib/api'
import { recordAppError } from '@/lib/errorLog'
import { stripExtractionDebris } from '@/lib/sourceText'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/** Motion easings — the JS form of the app's CSS motion tokens in
 *  index.css (--ease-out-expo / --ease-sheet), so the viewer's
 *  Motion-driven chrome settles on the same curves as the app's
 *  token-driven CSS. Reduced motion is honoured by the app's
 *  MotionConfig (reducedMotion="user"). */
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1]
const EASE_SHEET: [number, number, number, number] = [0.32, 0.72, 0, 1]

/**
 * #27 — the full scanned-page viewer. One dialog for the whole shell:
 * citation pills, Sources rows, palette note hits and figures all land
 * here with a file + page. The scan is served by /pdfpage/<file>/<n>.png
 * and shown exactly as rendered; a 404 is an honest "unavailable" state,
 * never a blank plate.
 *
 * Like the pre-redesign viewer it zooms: pinch on touch, wheel or the
 * zoom buttons on desktop, double-tap / double-click to toggle, and drag
 * to pan while zoomed. Nothing is upscaled or sharpened — the same
 * pixels, larger.
 *
 * Opening a page is the act of checking it: every page shown here is
 * reported through `onPageOpened`, which the shell turns into the OMR
 * "checked" mark on that exchange.
 */

export interface PageViewerTarget {
  file: string
  page: number
  /** The cited passage text — pinned above the scan as the thing to find. */
  excerpt?: string
  /** Pages of this file cited by the answer, for the strip. */
  citedPages?: number[]
  /** Stable token so re-opening the same page resets the viewer. */
  nonce?: number
}

export interface PageViewerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: PageViewerTarget | null
  onPageOpened?: (file: string, page: number) => void
}

export function scanUrl(file: string, page: number): string {
  return `/pdfpage/${encodeURIComponent(file)}/${page}.png`
}

const MIN_ZOOM = 1
const MAX_ZOOM = 6
const TAP_ZOOM = 2.5

interface View {
  s: number
  x: number
  y: number
}

const FIT: View = { s: 1, x: 0, y: 0 }

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n))
}

/**
 * Pan/zoom surface. Coordinates are relative to the stage centre, which is
 * also the transform origin, so a screen point p shows content point
 * c = (p - t) / s. Zooming about p keeps c under the finger or cursor.
 */
function ZoomStage({
  src,
  alt,
  loading,
  onLoad,
  onError,
}: {
  src: string
  alt: string
  loading: boolean
  onLoad: () => void
  onError: () => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>(FIT)
  const viewRef = useRef(view)
  viewRef.current = view

  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; mx: number; my: number; v: View } | null>(null)
  const pan = useRef<{ px: number; py: number; v: View } | null>(null)
  const tap = useRef<{ t: number; x: number; y: number; moved: boolean }>({
    t: 0,
    x: 0,
    y: 0,
    moved: false,
  })

  /** Keep the page from being dragged off the stage. */
  const bounded = useCallback((v: View): View => {
    if (v.s <= MIN_ZOOM + 0.001) return FIT
    const el = stageRef.current
    if (!el) return v
    const mx = (el.clientWidth * (v.s - 1)) / 2
    const my = (el.clientHeight * (v.s - 1)) / 2
    return { s: v.s, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) }
  }, [])

  const local = (clientX: number, clientY: number) => {
    const r = stageRef.current?.getBoundingClientRect()
    if (!r) return { x: 0, y: 0 }
    return { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 }
  }

  const zoomAbout = useCallback(
    (next: number, px: number, py: number) => {
      setView((v) => {
        const s = clamp(next, MIN_ZOOM, MAX_ZOOM)
        const k = s / v.s
        return bounded({ s, x: px - (px - v.x) * k, y: py - (py - v.y) * k })
      })
    },
    [bounded],
  )

  const toggleAt = (px: number, py: number) => {
    if (viewRef.current.s > MIN_ZOOM) setView(FIT)
    else zoomAbout(TAP_ZOOM, px, py)
  }

  // Wheel zoom needs a non-passive listener to stop the page scrolling.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const factor = Math.exp(-e.deltaY / 300)
      zoomAbout(
        viewRef.current.s * factor,
        e.clientX - r.left - r.width / 2,
        e.clientY - r.top - r.height / 2,
      )
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAbout])

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()]
    const m = local((a.x + b.x) / 2, (a.y + b.y) / 2)
    pinch.current = {
      dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      mx: m.x,
      my: m.y,
      v: viewRef.current,
    }
    pan.current = null
  }

  const startPan = () => {
    const [a] = [...pointers.current.values()]
    pan.current = a ? { px: a.x, py: a.y, v: viewRef.current } : null
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) startPinch()
    else if (pointers.current.size === 1) {
      startPan()
      tap.current.moved = false
    }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      const p = pinch.current
      const s = clamp(
        (p.v.s * Math.hypot(a.x - b.x, a.y - b.y)) / p.dist,
        MIN_ZOOM,
        MAX_ZOOM,
      )
      const m = local((a.x + b.x) / 2, (a.y + b.y) / 2)
      // Content point under the starting midpoint follows the fingers.
      const cx = (p.mx - p.v.x) / p.v.s
      const cy = (p.my - p.v.y) / p.v.s
      setView(bounded({ s, x: m.x - cx * s, y: m.y - cy * s }))
      tap.current.moved = true
      return
    }
    if (pan.current) {
      const dx = e.clientX - pan.current.px
      const dy = e.clientY - pan.current.py
      if (Math.abs(dx) + Math.abs(dy) > 6) tap.current.moved = true
      if (pan.current.v.s > MIN_ZOOM) {
        setView(
          bounded({ s: pan.current.v.s, x: pan.current.v.x + dx, y: pan.current.v.y + dy }),
        )
      }
    }
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    if (pointers.current.size === 1) startPan()
    if (pointers.current.size === 0) {
      pan.current = null
      // Double-tap on touch (dblclick is unreliable with touch-action: none).
      if (e.pointerType !== 'mouse' && !tap.current.moved) {
        const now = Date.now()
        const near =
          Math.abs(e.clientX - tap.current.x) < 30 &&
          Math.abs(e.clientY - tap.current.y) < 30
        if (now - tap.current.t < 300 && near) {
          const p = local(e.clientX, e.clientY)
          toggleAt(p.x, p.y)
          tap.current.t = 0
        } else {
          tap.current = { t: now, x: e.clientX, y: e.clientY, moved: false }
        }
      }
    }
  }

  const zoomed = view.s > MIN_ZOOM

  return (
    <div
      ref={stageRef}
      data-page-stage=""
      data-zoom-scale={view.s.toFixed(2)}
      data-zoom-x={view.x.toFixed(0)}
      data-zoom-y={view.y.toFixed(0)}
      className={cn(
        'relative h-full w-full touch-none overflow-hidden select-none bg-white dark:bg-neutral-900',
        zoomed ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in',
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={(e) => {
        const p = local(e.clientX, e.clientY)
        toggleAt(p.x, p.y)
      }}
    >
      {loading && (
        <p
          role="status"
          className="absolute inset-0 flex items-center justify-center text-ui text-ink-3"
        >
          Loading scanned page…
        </p>
      )}
      <div
        className="h-full w-full origin-center will-change-transform"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          decoding="async"
          className={cn(
            'pointer-events-none h-full w-full object-contain',
            loading && 'invisible',
          )}
          onLoad={onLoad}
          onError={onError}
        />
      </div>

      <motion.div
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.12, ease: EASE_OUT_EXPO }}
        style={{ borderRadius: 999 }} className="absolute top-3 right-3 bg-[#171717] shadow-lg"
      >
        {/* The zoom cluster is one body of kit glass (GlassButtonGroup):
            the items are plain, the group swells/presses as one. Solid
            tinted glass on a solid backing plate, never clear
            material: clear glass bends the page behind the dialog
            into the pill, so sheet text bled through the toolbar
            over the scan (Suyash 2026-12-11); the solid plate keeps
            that impossible even if the glass canvas fails to paint.
            Items
            carry an inline 44px floor — the kit's lg item is 40px and
            jeeguru's target rule is ≥44px. */}
        <GlassButtonGroup aria-label="Zoom" size="lg" className="bg-[#171717] text-white">
          <GlassButtonGroupItem
            aria-label="Zoom out"
            disabled={!zoomed}
            style={{ height: 44, minWidth: 44 }}
            onClick={() => zoomAbout(viewRef.current.s / 1.6, 0, 0)}
          >
            <ZoomOut />
          </GlassButtonGroupItem>
          <GlassButtonGroupItem
            aria-label="Zoom in"
            disabled={view.s >= MAX_ZOOM}
            style={{ height: 44, minWidth: 44 }}
            onClick={() => zoomAbout(viewRef.current.s * 1.6, 0, 0)}
          >
            <ZoomIn />
          </GlassButtonGroupItem>
          <GlassButtonGroupItem
            aria-label="Fit page"
            disabled={!zoomed}
            style={{ height: 44, minWidth: 44 }}
            onClick={() => setView(FIT)}
          >
            <Maximize2 />
          </GlassButtonGroupItem>
        </GlassButtonGroup>
      </motion.div>
    </div>
  )
}

function ViewerBody({
  target,
  onPageOpened,
  fullscreen,
  onToggleFullscreen,
}: {
  target: PageViewerTarget
  onPageOpened?: (file: string, page: number) => void
  fullscreen: boolean
  onToggleFullscreen: () => void
}) {
  const [page, setPage] = useState(Math.max(1, target.page))
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>(
    'loading',
  )
  // Bumped by "Try again" on the unavailable state: remounts the stage
  // so the same page is requested again in place.
  const [attempt, setAttempt] = useState(0)

  // Showing a page is checking it — fires for the target page on mount and
  // for every page reached with Previous/Next or the strip.
  useEffect(() => {
    setStatus('loading')
    onPageOpened?.(target.file, page)
  }, [target.file, page, onPageOpened])

  const citedPages = useMemo(() => {
    const set = new Set<number>(target.citedPages ?? [])
    set.add(target.page)
    return [...set].filter((n) => n > 0).sort((a, b) => a - b)
  }, [target])

  // The excerpt is raw passage text: strip the extraction debris (the
  // notes author's name, channel links) like every other surface that
  // shows page text. This one value feeds both the pinned excerpt box
  // and the page bookmark, so both stay clean.
  const excerpt = stripExtractionDebris(target.excerpt ?? '')

  /* ————— Explain this page: the agent explainer over the page store.
   * The teacher starts from this page's text and may pull neighbouring
   * pages or look at the page image itself; the panel streams its
   * stages and the explanation, then says honestly what it read. ————— */
  const [explainOpen, setExplainOpen] = useState(false)
  const [explain, setExplain] = useState<{
    state: 'idle' | 'running' | 'done' | 'error'
    stage: string
    text: string
    pages: number[]
    vision: boolean
    message: string
    startPage: number
  }>({ state: 'idle', stage: '', text: '', pages: [], vision: false, message: '', startPage: 0 })
  const explainAbort = useRef<AbortController | null>(null)

  // ONE harness (Suyash, 2026-12-11): moving pages NEVER kills the
  // teacher. The explanation keeps running, the panel stays, and a
  // plain note says where the teacher started vs where the student
  // is now. Only tapping Explain again starts a fresh explanation.

  const runExplain = useCallback(async () => {
    explainAbort.current?.abort()
    const ctrl = new AbortController()
    explainAbort.current = ctrl
    setExplainOpen(true)
    setExplain({
      state: 'running',
      stage: `Reading page ${page}…`,
      text: '',
      pages: [page],
      vision: false,
      message: '',
      startPage: page,
    })
    let sawDone = false
    let gotText = false
    try {
      for await (const ev of streamExplainPage(target.file, page, ctrl.signal)) {
        if (ctrl.signal.aborted) return
        if (ev.type === 'status') {
          setExplain((s) => ({ ...s, stage: ev.message }))
        } else if (ev.type === 'delta') {
          gotText = true
          setExplain((s) => ({ ...s, text: s.text + ev.t }))
        } else if (ev.type === 'done') {
          sawDone = true
          setExplain((s) =>
            s.state === 'running'
              ? {
                  ...s,
                  state: 'done',
                  pages: ev.pages.length ? ev.pages : s.pages,
                  vision: ev.vision,
                }
              : s,
          )
        } else {
          // 'error' | 'no_llm'
          setExplain((s) => ({ ...s, state: 'error', message: ev.message }))
        }
      }
      // A stream that ends with no done event and no text (the lane or
      // the connection died quietly) is a failure with a retry, never
      // a panel that silently empties.
      setExplain((s) => {
        if (s.state !== 'running') return s
        if (!sawDone && !gotText) {
          return {
            ...s,
            state: 'error',
            message:
              "The teacher can't be reached right now — please try again in a moment.",
          }
        }
        return { ...s, state: 'done' }
      })
    } catch (e) {
      if (ctrl.signal.aborted) return
      setExplain((s) => ({
        ...s,
        state: 'error',
        message:
          e instanceof TypeError || !(e instanceof Error) || !e.message
            ? "The teacher can't be reached right now — please try again in a moment."
            : e.message,
      }))
    }
  }, [target.file, page])

  return (
    <>
      <DialogHeader>
        {/* Header chrome adjusts to the width it gets: on phones the
            title row is title + close only — the X sits at the top-right
            (the seat the Notebook bookmark used to hold) — and "Explain
            this page" wraps to its own full-width row below, instead of
            the three controls crushing the title into a sliver. From sm
            up it is one row again: title · Explain · X. */}
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          <div className="order-1 min-w-0 flex-1">
            <DialogTitle className="truncate">
              {target.file} · p.{page}
            </DialogTitle>
            <DialogDescription>
              Original scanned page. Pinch, scroll or double-tap to zoom; drag
              to move around.
            </DialogDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="order-3 min-h-11 flex-none max-sm:w-full sm:order-2"
            aria-label="Explain this page"
            disabled={explain.state === 'running'}
            onClick={() => {
              if (explainOpen && explain.state !== 'running') {
                setExplainOpen(false)
              } else {
                void runExplain()
              }
            }}
          >
            <Sparkles data-icon="inline-start" />
            {explain.state === 'running' ? 'Explaining…' : 'Explain this page'}
          </Button>
          <DialogClose
            render={
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="order-2 size-11 flex-none sm:order-3"
                aria-label="Close page viewer"
              />
            }
          >
            <X />
          </DialogClose>
        </div>
      </DialogHeader>

      <div className="flex-none space-y-2">
        {excerpt && (
          <div
            data-page-excerpt=""
            className="rounded-lg border border-citation/40 bg-raised px-3 py-2"
          >
            <p className="text-meta font-medium tracking-[0.08em] text-citation uppercase">
              Look for this on the page:
            </p>
            <p className="mt-1 line-clamp-2 text-ui text-ink-2 sm:line-clamp-3">
              {excerpt}
            </p>
          </div>
        )}

        {citedPages.length > 1 && (
          <div
            role="group"
            aria-label="Cited pages"
            data-cited-strip=""
            className="flex items-center gap-2 overflow-x-auto pb-1"
          >
            <span className="flex-none text-meta text-ink-3">Cited pages</span>
            {citedPages.map((n) => (
              <Button
                key={n}
                type="button"
                variant={n === page ? 'default' : 'outline'}
                size="sm"
                className="min-h-11 min-w-11 flex-none tabular-nums"
                aria-label={`Open cited page ${n}`}
                aria-current={n === page ? 'page' : undefined}
                onClick={() => setPage(n)}
              >
                {n}
              </Button>
            ))}
          </div>
        )}

        {explainOpen && (
          <div
            data-page-explain=""
            className="max-h-[36dvh] overflow-y-auto rounded-lg border border-border bg-panel px-3 py-2"
          >
            {explain.startPage > 0 && page !== explain.startPage && (
              <p data-explain-follow="" className="text-meta text-ink-3">
                You moved to page {page} — the teacher keeps explaining
                page {explain.startPage}
                {explain.pages.length > 1
                  ? ` (reading pages ${explain.pages.join(', ')})`
                  : ''}
                . Nothing stopped.
              </p>
            )}
            {explain.state === 'running' && (
              <p role="status" className="text-meta text-ink-3">
                {explain.stage || 'Reading the page…'}
              </p>
            )}
            {explain.text && (
              <SolutionRichText text={explain.text} className="text-body" />
            )}
            {explain.state === 'done' && explain.text && (
              <div className="mt-1">
                <ListenButton text={explain.text} />
              </div>
            )}
            {explain.state === 'error' && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-ui text-ink-2">
                  {explain.message || 'The explanation could not be written.'}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  onClick={() => void runExplain()}
                >
                  Try again
                </Button>
              </div>
            )}
            {explain.state === 'done' && (
              <p className="mt-2 text-meta text-ink-3">
                {explain.vision
                  ? 'The teacher looked at the actual page image'
                  : 'The teacher worked from the page’s extracted text'}
                {explain.pages.length > 0 &&
                  ` · Read page${explain.pages.length > 1 ? 's' : ''} ${explain.pages.join(', ')}`}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="relative min-h-[38dvh] flex-1 overflow-hidden rounded-lg border border-border bg-white">
        {status === 'unavailable' ? (
          <div
            role="status"
            data-page-unavailable=""
            className="flex h-full flex-col items-center justify-center bg-panel p-6 text-center"
          >
            <FileWarning className="size-8 text-ink-3" aria-hidden />
            <p className="mt-3 text-body font-semibold">
              This scanned page is unavailable.
            </p>
            <p className="mt-1 max-w-md text-ui text-ink-2">
              JEE Guru could not render {target.file}, page {page}.
              {excerpt ? ' The cited excerpt is still shown above.' : null}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-4 min-h-11"
              onClick={() => {
                setAttempt((n) => n + 1)
                setStatus('loading')
              }}
            >
              Try again
            </Button>
          </div>
        ) : (
          <ZoomStage
            key={`${target.file}|${page}|${attempt}`}
            src={scanUrl(target.file, page)}
            alt={`Scanned page ${page} of ${target.file}`}
            loading={status === 'loading'}
            onLoad={() => setStatus('ready')}
            onError={() => {
              // The unavailable state is honest on screen; the failure
              // also lands in the error log (Settings → Error log), so
              // a page the server cannot render is a findable fact,
              // not just a dead end the student walked away from.
              recordAppError(
                'Page viewer',
                'page',
                `Page image failed to load: ${target.file}, page ${page}`,
              )
              setStatus('unavailable')
            }}
          />
        )}

        {/* Floating glass toolbar — the viewer's chrome lives on the
            glass layer above the page, never in the page's own flow.
            It settles up into place on the sheet curve; Motion holds
            the -50% centring (x) so its rise (y) can't fight it. */}
        <motion.div
          data-page-toolbar=""
          initial={{ opacity: 0, x: '-50%', y: 12 }}
          animate={{ opacity: 1, x: '-50%', y: 0 }}
          transition={{ duration: 0.192, ease: EASE_SHEET }}
          style={{ borderRadius: 999 }} className="absolute bottom-3 left-1/2 z-10 bg-[#171717] shadow-lg"
        >
          {/* One toolbar, two bodies of solid tinted kit glass
              (GlassButtonGroup's group-of-groups pattern; solid, never
              clear — clear glass showed the sheet behind the dialog
              through the pill): paging + fullscreen travel
              together, the Notebook bookmark sits apart in the seat
              the close (X) button used to hold — the X moved to the
              header's top-right. The page count is the group's own
              text item, so it rides the same glass. */}
          <GlassButtonGroup aria-label="Page viewer controls" size="lg">
            <GlassButtonGroup aria-label="Paging" size="lg" className="bg-[#171717] text-white">
              <GlassButtonGroupItem
                aria-label="Previous page"
                disabled={page <= 1}
                style={{ height: 44, minWidth: 44 }}
                onClick={() => setPage((n) => Math.max(1, n - 1))}
              >
                <ChevronLeft />
              </GlassButtonGroupItem>
              <GlassButtonGroupText className="min-w-14 px-1 font-mono text-meta tabular-nums opacity-100">
                Page {page}
              </GlassButtonGroupText>
              <GlassButtonGroupItem
                aria-label="Next page"
                style={{ height: 44, minWidth: 44 }}
                onClick={() => setPage((n) => n + 1)}
              >
                <ChevronRight />
              </GlassButtonGroupItem>
              <GlassButtonGroupSeparator />
              <GlassButtonGroupItem
                aria-label={fullscreen ? 'Exit fullscreen' : 'Open fullscreen'}
                style={{ height: 44, minWidth: 44 }}
                onClick={onToggleFullscreen}
              >
                {fullscreen ? <Minimize2 /> : <Expand />}
              </GlassButtonGroupItem>
            </GlassButtonGroup>
            <GlassButtonGroup aria-label="Save" size="lg" className="bg-[#171717] text-white">
              <PageBookmarkButton
                file={target.file}
                page={page}
                excerpt={excerpt}
                className="size-11 flex-none rounded-full"
              />
            </GlassButtonGroup>
          </GlassButtonGroup>
        </motion.div>
      </div>
    </>
  )
}

export function PageViewer({
  open,
  onOpenChange,
  target,
  onPageOpened,
}: PageViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false)

  useEffect(() => {
    const onFullscreenChange = () => {
      const active = document.fullscreenElement === containerRef.current
      setFullscreen(active || fallbackFullscreen)
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [fallbackFullscreen])

  useEffect(() => {
    if (!open) {
      setFallbackFullscreen(false)
      setFullscreen(false)
    }
  }, [open])

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current
    if (!el) return
    if (document.fullscreenElement === el) {
      await document.exitFullscreen?.()
      setFullscreen(false)
      return
    }
    if (fallbackFullscreen) {
      setFallbackFullscreen(false)
      setFullscreen(false)
      return
    }
    try {
      if (!el.requestFullscreen) throw new Error('Fullscreen API unavailable')
      await el.requestFullscreen()
      setFullscreen(true)
    } catch {
      // iOS and embedded browsers may deny the API. Keep the same explicit
      // control and expand the dialog to the viewport instead.
      setFallbackFullscreen(true)
      setFullscreen(true)
    }
  }, [fallbackFullscreen])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={containerRef}
        showCloseButton={false}
        data-page-viewer=""
        data-page-fullscreen={fullscreen ? 'true' : 'false'}
        className={cn(
          'flex h-[96dvh] max-h-[96dvh] w-[min(96vw,1100px)] max-w-none flex-col gap-3 overflow-hidden p-3 sm:max-w-none sm:p-4',
          fullscreen &&
            '!top-0 !left-0 !h-dvh !max-h-dvh !w-screen !max-w-none !translate-x-0 !translate-y-0 !rounded-none',
        )}
        style={
          fullscreen
            ? {
                top: 0,
                left: 0,
                width: '100vw',
                height: '100dvh',
                maxWidth: 'none',
                maxHeight: '100dvh',
                transform: 'none',
              }
            : undefined
        }
      >
        {target && (
          <ViewerBody
            key={`${target.file}|${target.page}|${target.nonce ?? 0}`}
            target={target}
            onPageOpened={onPageOpened}
            fullscreen={fullscreen}
            onToggleFullscreen={toggleFullscreen}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
