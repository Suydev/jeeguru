// web/src/components/shell/LoadingData.tsx
//
// First-load screen for jeerag. Covers the whole viewport while the app pulls the
// student's study data into their browser, then bursts out of the way to reveal the app.
//
// It is driven by REAL progress from the host — either controlled props (`state`,
// `progress`, `done`/`total`) or an imperative handle (`setProgress`, `setState`).
// The bar eases toward the real value; it never fake-runs to 100% on a timer.
//
// Three host-facing states: 'loading' | 'done' | 'error'.
//  - reaching the total (or state 'done') shows "All set", then plays the reveal
//  - 'error' shows plain words + a Retry button (host `onRetry`)
//
// The reveal is modelled on the kit's GlassActionButton `sweep` (a ring that opens
// from a point and turns the page behind it) adapted to a full-screen burst. The kit
// is NOT imported — it is reference for the motion language only.
//
// `onRevealDone` fires once, exactly when the burst (or the calm cross-fade) finishes,
// so the host can unmount this component on that frame.
//
// All colour comes from the app's CSS variables (theme-tokens), so dark / light /
// scenery themes all work. No external assets, no icon libraries. MIT.

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
} from 'react'

export type LoadingState = 'loading' | 'done' | 'error'

export interface LoadingDataHandle {
  /** Report real progress. The bar eases toward done/total; total 0 means unknown. */
  setProgress: (done: number, total: number) => void
  /** Move between the three states. 'done' completes and plays the reveal. */
  setState: (state: LoadingState) => void
}

export interface LoadingDataProps {
  /** Controlled state. If omitted, use the imperative handle instead. */
  state?: LoadingState
  /** Controlled progress as a fraction 0..1. Wins over done/total if given. */
  progress?: number
  /** Controlled progress as counts (alternative to `progress`). */
  done?: number
  total?: number
  /** Reduced-animation path: no burst, just a cross-fade. If omitted, prefers-reduced-motion decides. */
  calm?: boolean
  /** Called by the Retry button in the error state. */
  onRetry?: () => void
  /** Fires once when the reveal (or calm cross-fade) finishes. Unmount here. */
  onRevealDone?: () => void
  /** Heading. Default "Loading data". */
  title?: string
  /** Friendly line under the heading while loading. */
  message?: string
  /** Plain words for the error state. */
  errorMessage?: string
  /** Show a minimal, human size line (e.g. "6.4 MB of 15 MB"). Off by default. */
  showSize?: boolean
  doneBytes?: number
  totalBytes?: number
  /** Override the size line text entirely. */
  sizeText?: string
  className?: string
}

type Phase = 'run' | 'allset' | 'reveal' | 'gone'

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n)
const EASE_STD = 'cubic-bezier(.4,0,.2,1)'
const EASE_OUT = 'cubic-bezier(.16,.84,.3,1)'
const HOLD_MS = 720 // how long "All set" holds before the reveal
const FADE_MS = 320 // calm cross-fade / fallback

function fmtMB(bytes?: number): string {
  if (bytes == null || !isFinite(bytes)) return ''
  const mb = bytes / (1024 * 1024)
  return (mb >= 10 ? Math.round(mb).toString() : mb.toFixed(1)) + ' MB'
}

function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduce(mq.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])
  return reduce
}

export const LoadingData = forwardRef<LoadingDataHandle, LoadingDataProps>(function LoadingData(
  {
    state: stateProp,
    progress: progressProp,
    done: doneProp,
    total: totalProp,
    calm,
    onRetry,
    onRevealDone,
    title = 'Loading data',
    message = 'This happens once. We’re getting your study material ready so it works right here, even without internet.',
    errorMessage = 'Something interrupted the download — check your connection and try again.',
    showSize = false,
    doneBytes,
    totalBytes,
    sizeText,
    className = '',
  },
  ref,
) {
  const reduce = useReducedMotion()
  // Explicit `calm` wins; otherwise follow the OS. Reduced motion also forces the quiet path.
  const noBurst = (calm ?? false) || reduce

  const [hostState, setHostState] = useState<LoadingState>(stateProp ?? 'loading')
  const [counts, setCounts] = useState<{ done: number; total: number }>({
    done: doneProp ?? 0,
    total: totalProp ?? 0,
  })
  const [override, setOverride] = useState<number | undefined>(progressProp)
  const [target, setTarget] = useState(0) // the real value 0..1 the bar eases toward
  const [displayed, setDisplayed] = useState(0) // the eased value actually drawn
  const [phase, setPhase] = useState<Phase>('run')

  const targetRef = useRef(0)
  const phaseRef = useRef<Phase>('run')
  const doneFired = useRef(false)
  const checkDrawn = useRef(false)

  const rootRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const markRef = useRef<HTMLDivElement>(null)
  const ringRef = useRef<HTMLDivElement>(null)
  const washRef = useRef<HTMLDivElement>(null)
  const checkRef = useRef<SVGPathElement>(null)

  // ---- imperative handle (host may use this instead of props) -------------------
  useImperativeHandle(
    ref,
    () => ({
      setProgress: (d: number, t: number) => {
        setOverride(undefined)
        setCounts({ done: d, total: t })
      },
      setState: (s: LoadingState) => setHostState(s),
    }),
    [],
  )

  // ---- keep internal state in sync with controlled props ------------------------
  useEffect(() => {
    if (stateProp) setHostState(stateProp)
  }, [stateProp])
  useEffect(() => {
    if (progressProp != null) setOverride(clamp01(progressProp))
  }, [progressProp])
  useEffect(() => {
    if (doneProp != null || totalProp != null) {
      setCounts((c) => ({ done: doneProp ?? c.done, total: totalProp ?? c.total }))
    }
  }, [doneProp, totalProp])

  // ---- derive the real target ---------------------------------------------------
  useEffect(() => {
    let t = override != null ? override : counts.total > 0 ? counts.done / counts.total : 0
    if (hostState === 'done') t = 1
    setTarget(clamp01(t))
  }, [override, counts, hostState])

  useEffect(() => {
    targetRef.current = target
  }, [target])
  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  // ---- ease the displayed value toward the real one, every frame ----------------
  useEffect(() => {
    let raf = 0
    const tick = () => {
      if (phaseRef.current === 'gone') return
      const t = targetRef.current
      setDisplayed((d) => {
        const nd = d + (t - d) * 0.12
        return Math.abs(t - nd) < 0.0005 ? t : nd // settle exactly; equal value => no re-render
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  // ---- completion: reaching the total (or state 'done') shows "All set" ---------
  useEffect(() => {
    if (phase !== 'run' || hostState === 'error') return
    const complete = hostState === 'done' || target >= 1
    if (complete && displayed >= 0.995) setPhase('allset')
  }, [phase, hostState, target, displayed])

  // ---- "All set" hold, then start the reveal ------------------------------------
  useEffect(() => {
    if (phase !== 'allset') return
    setDisplayed(1)
    const id = window.setTimeout(() => setPhase('reveal'), HOLD_MS)
    return () => window.clearTimeout(id)
  }, [phase])

  // ---- draw the check in when we land -------------------------------------------
  useEffect(() => {
    if (phase !== 'allset' || checkDrawn.current) return
    const p = checkRef.current
    if (!p) return
    checkDrawn.current = true
    if (reduce || typeof p.animate !== 'function') {
      p.style.strokeDashoffset = '0'
      return
    }
    p.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
      duration: 440,
      easing: 'cubic-bezier(.2,.8,.2,1)',
      fill: 'forwards',
    })
  }, [phase, reduce])

  // ---- the reveal: burst out, or calm cross-fade --------------------------------
  useEffect(() => {
    if (phase !== 'reveal') return
    const root = rootRef.current

    const finish = () => {
      if (doneFired.current) return
      doneFired.current = true
      setPhase('gone')
      onRevealDone?.()
    }

    // Quiet path: no WebGL-style wave, just clear the screen.
    if (noBurst || !root || typeof root.animate !== 'function') {
      if (root && typeof root.animate === 'function') {
        const a = root.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: FADE_MS,
          easing: EASE_STD,
          fill: 'forwards',
        })
        a.onfinish = finish
        a.oncancel = finish
        return () => a.cancel()
      }
      if (root) root.style.opacity = '0'
      const id = window.setTimeout(finish, FADE_MS)
      return () => window.clearTimeout(id)
    }

    // Burst: a ring and a faint wash open from the mark; the screen clears behind them.
    const card = cardRef.current
    const ring = ringRef.current
    const wash = washRef.current
    const mark = markRef.current

    const vw = window.innerWidth
    const vh = window.innerHeight
    let cx = vw / 2
    let cy = vh / 2
    if (mark) {
      const r = mark.getBoundingClientRect()
      cx = r.left + r.width / 2
      cy = r.top + r.height / 2
    }
    const far = Math.max(
      Math.hypot(cx, cy),
      Math.hypot(vw - cx, cy),
      Math.hypot(cx, vh - cy),
      Math.hypot(vw - cx, vh - cy),
    )
    const BASE = 56 // ring/wash base diameter (px)
    const scale = ((far * 2) / BASE) * 1.12

    for (const el of [ring, wash]) {
      if (!el) continue
      el.style.left = `${cx}px`
      el.style.top = `${cy}px`
    }

    const anims: Animation[] = []

    // content lifts and fades first
    if (card) {
      anims.push(
        card.animate(
          [
            { opacity: 1, transform: 'scale(1)' },
            { opacity: 0, transform: 'scale(1.05)' },
          ],
          { duration: 220, easing: EASE_STD, fill: 'forwards' },
        ),
      )
    }
    // faint highlight wash — the body of the wave
    if (wash) {
      anims.push(
        wash.animate(
          [
            { transform: 'translate(-50%,-50%) scale(0)', opacity: 0.22 },
            { transform: `translate(-50%,-50%) scale(${scale})`, opacity: 0 },
          ],
          { duration: 660, easing: EASE_OUT, fill: 'forwards' },
        ),
      )
    }
    // the leading ring
    if (ring) {
      anims.push(
        ring.animate(
          [
            { transform: 'translate(-50%,-50%) scale(0)', opacity: 0.9 },
            { opacity: 0.9, offset: 0.1 },
            { transform: `translate(-50%,-50%) scale(${scale})`, opacity: 0 },
          ],
          { duration: 740, easing: EASE_OUT, fill: 'forwards' },
        ),
      )
    }
    // the overlay itself clears from behind the wave, revealing the app
    const bg = root.animate([{ opacity: 1 }, { opacity: 1, offset: 0.32 }, { opacity: 0 }], {
      duration: 800,
      easing: EASE_STD,
      fill: 'forwards',
    })
    anims.push(bg)
    bg.onfinish = finish
    bg.oncancel = finish

    return () => anims.forEach((a) => a.cancel())
  }, [phase, noBurst, onRevealDone])

  // ---- retry --------------------------------------------------------------------
  const handleRetry = () => {
    onRetry?.()
    // If uncontrolled, respond immediately; if controlled, the host drives the state.
    if (stateProp == null) {
      doneFired.current = false
      checkDrawn.current = false
      setPhase('run')
      setHostState('loading')
    }
  }

  // ---- derived view state -------------------------------------------------------
  const isError = hostState === 'error' && phase === 'run'
  const isLanded = phase === 'allset' || phase === 'reveal'
  const burst = phase === 'reveal' && !noBurst
  const pct = Math.round(clamp01(displayed) * 100)
  const heading = isLanded ? 'All set' : title

  const sizeLine =
    sizeText ??
    (showSize && totalBytes
      ? `${fmtMB(doneBytes)} of ${fmtMB(totalBytes)}`
      : showSize && counts.total > 0
        ? `${counts.done} of ${counts.total} parts`
        : '')

  const live = isError ? errorMessage : isLanded ? 'All set' : 'Loading your study material'

  const bar: CSSProperties = { width: `${isLanded ? 100 : pct}%`, transition: 'width 90ms linear' }

  return (
    <div
      ref={rootRef}
      aria-busy={hostState === 'loading'}
      className={`fixed inset-0 z-[9999] overflow-hidden bg-[var(--bg-0)] text-[var(--text-1)] antialiased ${className}`}
      style={{ pointerEvents: phase === 'gone' ? 'none' : 'auto' }}
    >
      {/* concise live region for the state words */}
      <p role="status" aria-live="polite" className="sr-only">
        {live}
      </p>

      {/* reveal layers — only mounted for the burst path */}
      {burst && (
        <>
          <div
            ref={washRef}
            aria-hidden
            className="pointer-events-none absolute rounded-full bg-[var(--highlight)]"
            style={{ width: 56, height: 56, opacity: 0, willChange: 'transform, opacity' }}
          />
          <div
            ref={ringRef}
            aria-hidden
            className="pointer-events-none absolute rounded-full border-2 border-[var(--highlight)]"
            style={{ width: 56, height: 56, opacity: 0, willChange: 'transform, opacity' }}
          />
        </>
      )}

      {/* content */}
      <div ref={cardRef} className="absolute inset-0 grid place-items-center px-6">
        <div className="flex w-full max-w-[320px] flex-col items-center text-center">
          {/* the mark — a quiet app tile, highlight used sparingly */}
          <div className="relative mb-7 grid size-14 place-items-center rounded-[16px] border border-[var(--border)] bg-[var(--bg-1)]">
            {isError ? (
              <span
                aria-hidden
                className="block h-[3px] w-5 rounded-full bg-[var(--error-text)]"
              />
            ) : isLanded ? (
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="size-7"
                fill="none"
                stroke="var(--highlight)"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path
                  ref={checkRef}
                  d="M5 12.5l4.3 4.3L19 7"
                  pathLength={1}
                  style={{ strokeDasharray: 1, strokeDashoffset: 1 }}
                />
              </svg>
            ) : (
              // "data settling" — three bars, one in the accent; it breathes only when motion is allowed
              <div ref={markRef} className="flex h-6 items-end gap-[5px]">
                {[
                  { h: 11, c: 'var(--text-3)' },
                  { h: 19, c: 'var(--highlight)' },
                  { h: 14, c: 'var(--text-3)' },
                ].map((b, i) => (
                  <span
                    key={i}
                    className="w-[4px] rounded-full motion-safe:animate-pulse"
                    style={{ height: b.h, background: b.c, animationDelay: `${i * 160}ms` }}
                  />
                ))}
              </div>
            )}
            {/* keep a mark anchor for the burst even when the glyph above is the check/error */}
            {isLanded || isError ? (
              <span ref={markRef} aria-hidden className="pointer-events-none absolute inset-0" />
            ) : null}
          </div>

          <h1 className="text-[22px] font-semibold tracking-[-0.01em] text-[var(--text-1)]">
            {heading}
          </h1>

          {isError ? (
            <>
              <p className="mt-2 text-balance text-[14px] leading-relaxed text-[var(--text-2)]">
                {errorMessage}
              </p>
              <button
                type="button"
                onClick={handleRetry}
                className="mt-6 inline-flex h-10 cursor-pointer items-center rounded-full bg-[var(--highlight)] px-5 text-sm font-semibold text-[var(--on-highlight)] outline-none transition-colors hover:bg-[var(--highlight-hover)] focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-0)]"
              >
                Try again
              </button>
            </>
          ) : (
            <>
              <p className="mt-2 text-balance text-[14px] leading-relaxed text-[var(--text-2)]">
                {isLanded ? 'Ready to go.' : message}
              </p>

              <div className="mt-7 w-full" aria-hidden={isLanded}>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-2)]">
                  <div className="h-full rounded-full bg-[var(--highlight)]" style={bar} />
                </div>
                <div className="mt-2 flex items-center justify-between text-[13px] tabular-nums text-[var(--text-2)]">
                  <span>{sizeLine}</span>
                  <span>{isLanded ? 100 : pct}%</span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
})

export default LoadingData
