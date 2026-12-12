// web/src/lib/autoResize.ts
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * Automatic resizing (Suyash, 2026-12-11): components fit the space
 * they actually have, instead of a fixed size that runs off the page.
 *
 * Research shape (skills/website/auto-resize.md): CSS container
 * queries first for pure layout; a ResizeObserver hook only when JS
 * must know a size (react-resize-detector / @react-hook/resize-observer
 * pattern — one shared observer, rAF-batched callbacks, no
 * window.resize polling). This is our own small version: no new
 * dependency, nothing copied.
 *
 * The bug this fixes: the sidebar More menu capped itself at 72vh
 * with no idea where its button sits, so on a short screen (landscape
 * phone, small window) the menu started mid-page and ran past the
 * bottom edge, last rows unreachable. Now the menu measures the real
 * space below (or above) its button, caps itself to that, and the
 * list scrolls inside with a visible scrollbar.
 */

export { fitMenuSpace, type MenuFit } from './autoResizeCore'
import { fitMenuSpace, type MenuFit } from './autoResizeCore'

/* One shared ResizeObserver for every useElementSize caller, with
 * rAF batching so a resize storm paints once (the pattern the
 * research libraries use; layout reads stay out of the callback). */
type SizeCb = (size: { width: number; height: number }) => void
const sizeCallbacks = new Map<Element, Set<SizeCb>>()
let sharedObserver: ResizeObserver | null = null
let rafPending = false
const pendingSizes = new Map<Element, { width: number; height: number }>()

function flushSizes() {
  rafPending = false
  for (const [el, size] of pendingSizes) {
    sizeCallbacks.get(el)?.forEach((cb) => cb(size))
  }
  pendingSizes.clear()
}

function observeSize(el: Element, cb: SizeCb): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  if (!sharedObserver) {
    sharedObserver = new ResizeObserver((entries) => {
      for (const e of entries) {
        pendingSizes.set(e.target, {
          width: e.contentRect.width,
          height: e.contentRect.height,
        })
      }
      if (!rafPending) {
        rafPending = true
        requestAnimationFrame(flushSizes)
      }
    })
  }
  let set = sizeCallbacks.get(el)
  if (!set) {
    set = new Set()
    sizeCallbacks.set(el, set)
    sharedObserver.observe(el)
  }
  set.add(cb)
  return () => {
    set.delete(cb)
    if (set.size === 0) {
      sizeCallbacks.delete(el)
      sharedObserver?.unobserve(el)
    }
  }
}

/** Live size of an element; {0,0} until first measure. */
export function useElementSize<T extends HTMLElement>(
  ref: RefObject<T | null>,
): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    setSize({ width: rect.width, height: rect.height })
    return observeSize(el, (next) =>
      setSize((prev) =>
        Math.abs(prev.width - next.width) < 1 &&
        Math.abs(prev.height - next.height) < 1
          ? prev
          : next,
      ),
    )
  }, [ref])
  return size
}

/**
 * Fit a dropdown menu to the space around its trigger. Measures on
 * open and re-measures when the trigger resizes/moves (sidebar
 * glide, drawer), the window resizes, or the visual viewport changes
 * (phone URL bar, keyboard, rotation). Returns the side to open on
 * and the px cap to hand the menu as --jg-menu-available-height.
 */
export function useMenuFit(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
): MenuFit {
  const [fit, setFit] = useState<MenuFit>({ side: 'bottom', maxHeight: 576 })
  const fitRef = useRef(fit)
  fitRef.current = fit

  // Layout effect + a synchronous first measure: the fit must be right
  // BEFORE the menu paints. Measured in a passive effect/rAF (the old
  // shape), the menu first opened at the default bottom/576px, ran off
  // the screen bottom, and the kit popup never re-placed it when the
  // fit arrived a frame later (glass-speed audit P1: More menu and
  // answer-mode menu clipped by the composer/screen edge).
  useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    let raf = 0
    const measureNow = () => {
      const trigger =
        anchor.querySelector<HTMLElement>(
          '[data-testid="nav-more"], [data-testid="composer-ask-menu"], [data-testid="composer-plus"], button',
        ) ?? anchor
      const rect = trigger.getBoundingClientRect()
      const viewportHeight =
        window.visualViewport?.height ?? window.innerHeight
      const next = fitMenuSpace({
        triggerTop: rect.top,
        triggerBottom: rect.bottom,
        viewportHeight,
      })
      const prev = fitRef.current
      if (next.side !== prev.side || Math.abs(next.maxHeight - prev.maxHeight) > 1) {
        fitRef.current = next
        setFit(next)
      }
    }
    const measure = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measureNow)
    }
    // Even while closed: the fit is then already correct on the first
    // open, not corrected after it.
    measureNow()
    if (!open) return
    const unobserve = observeSize(anchor, measure)
    window.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('scroll', measure)
    return () => {
      cancelAnimationFrame(raf)
      unobserve()
      window.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('scroll', measure)
    }
  }, [open, anchorRef])

  return fit
}
