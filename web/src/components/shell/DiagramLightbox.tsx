import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useReducedMotion } from 'motion/react'
import { ChevronLeft, ChevronRight, ImageOff, RotateCcw, X } from 'lucide-react'
import Lightbox from 'yet-another-react-lightbox'
import Captions from 'yet-another-react-lightbox/plugins/captions'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import 'yet-another-react-lightbox/styles.css'
import 'yet-another-react-lightbox/plugins/captions.css'

import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import {
  JG_BLUR_CLEAR,
  JG_CLEAR_DIM,
  JG_OPTICS_CLEAR,
  JG_TINT_CLEAR,
} from '@/components/liquid-glass-jeeguru/preset'
import type { DiagramSlide } from '@/lib/diagramViewer'
import { fallbackDataUrl } from '@/lib/dataHost'

/**
 * The full-screen scan viewer. Lazy-chunked: this module, the lightbox
 * and its two plugins are fetched only when a diagram is first opened.
 *
 * Colours come from the token ladder through the library's own CSS
 * variables, so no new colour enters the system.
 */

/** Token-mapped lightbox chrome. */
const ROOT_STYLE: CSSProperties & Record<`--yarl__${string}`, string> = {
  '--yarl__color_backdrop': 'var(--bg-0)',
  '--yarl__color_button': 'var(--text-2)',
  '--yarl__color_button_active': 'var(--text-1)',
  '--yarl__color_button_disabled': 'var(--text-disabled)',
  '--yarl__slide_captions_container_background': 'var(--bg-1)',
  '--yarl__slide_title_color': 'var(--text-1)',
  '--yarl__slide_description_color': 'var(--text-2)',
}

export interface DiagramLightboxProps {
  open: boolean
  slides: DiagramSlide[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
}

/**
 * OS-8 — the lightbox's own controls are Apple's Clear case: they float
 * over the picture itself, so they wear Clear glass (JG preset) over
 * the documented 35% dark dimming layer (JG_CLEAR_DIM), with bold
 * glyphs — all three of Apple's conditions for Clear, or the surface
 * would fall back to Regular. The zoom plugin's buttons cannot be
 * custom-rendered; index.css gives them the same dim + Clear treatment
 * as CSS (the OS-8 block), so the whole chrome reads as one material.
 */
function ClearControl({
  label,
  onClick,
  disabled,
  className,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  /** Positioning: a custom render replaces YARL's own button wholesale,
   *  so the placement its classes carried is restated here. */
  className?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`relative grid size-11 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full text-white outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:pointer-events-none disabled:opacity-40 ${className ?? ''}`}
      style={{ background: JG_CLEAR_DIM }}
      data-clear-control=""
    >
      <GlassLayer
        material="clear"
        optics={JG_OPTICS_CLEAR}
        tint={JG_TINT_CLEAR}
        blur={JG_BLUR_CLEAR}
        swell={false}
        pull={false}
      />
      <span className="relative z-10 grid place-items-center [&_svg]:size-5 [&_svg]:stroke-[2.5]">
        {children}
      </span>
    </button>
  )
}

/** One slide with house fallback: a missing figure must never show the
 *  library's red broken-image icon (Suyash screenshot 2026-12-11). */
function SlideImage({ slide }: { slide: DiagramSlide }) {
  const [src, setSrc] = useState(slide.src)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setSrc(slide.src)
    setFailed(false)
  }, [slide.src])
  if (failed) {
    return (
      <div className="flex max-w-sm flex-col items-center gap-3 px-6 text-center text-ui text-ink-2">
        <ImageOff className="size-8" aria-hidden="true" />
        <p>This figure could not load.</p>
        <button
          type="button"
          onClick={() => {
            setFailed(false)
            setSrc(slide.src + (slide.src.includes('?') ? '&' : '?') + 'retry=' + Date.now())
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border-strong bg-panel px-4 font-medium text-foreground"
        >
          <RotateCcw className="size-4" aria-hidden="true" /> Try again
        </button>
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={slide.alt}
      draggable={false}
      onError={() => {
        const alt = fallbackDataUrl(src)
        if (alt && alt !== src) setSrc(alt)
        else setFailed(true)
      }}
      className="yarl__slide_image max-h-full max-w-full object-contain"
    />
  )
}

export default function DiagramLightbox({
  open,
  slides,
  index,
  onIndexChange,
  onClose,
}: DiagramLightboxProps) {
  const reduce = useReducedMotion() === true
  const single = slides.length <= 1
  const [coarse, setCoarse] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(pointer: coarse)').matches,
  )

  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse)')
    const fn = () => setCoarse(mq.matches)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [])

  return (
    <Lightbox
      open={open}
      close={onClose}
      index={index}
      on={{ view: ({ index: next }) => onIndexChange(next) }}
      slides={slides}
      plugins={[Zoom, Captions]}
      carousel={{ finite: true, padding: 0, spacing: '16px' }}
      controller={{ closeOnBackdropClick: true, closeOnPullDown: coarse }}
      /* One figure is not a gallery: hide the arrows and the counter.
         The arrows and Close are Clear-glass controls (OS-8, above);
         their clicks drive the same index/close state YARL's own
         buttons would. */
      render={{
        slide: ({ slide }) => <SlideImage slide={slide as DiagramSlide} />,
        buttonPrev: single
          ? () => null
          : () => (
              <ClearControl
                label="Previous diagram"
                disabled={index <= 0}
                className="absolute top-1/2 left-2 z-10 -translate-y-1/2"
                onClick={() => onIndexChange(Math.max(0, index - 1))}
              >
                <ChevronLeft />
              </ClearControl>
            ),
        buttonNext: single
          ? () => null
          : () => (
              <ClearControl
                label="Next diagram"
                disabled={index >= slides.length - 1}
                className="absolute top-1/2 right-2 z-10 -translate-y-1/2"
                onClick={() =>
                  onIndexChange(Math.min(slides.length - 1, index + 1))
                }
              >
                <ChevronRight />
              </ClearControl>
            ),
        buttonClose: () => (
          <ClearControl label="Close diagram" onClick={onClose}>
            <X />
          </ClearControl>
        ),
      }}
      animation={{
        fade: reduce ? 0 : 200,
        swipe: reduce ? 0 : 300,
        navigation: reduce ? 0 : 200,
      }}
      zoom={{
        maxZoomPixelRatio: 6,
        zoomInMultiplier: 2,
        /*
         * Handwriting needs a lot of magnification from a small crop, so
         * the ratio is generous. Nothing is upscaled or sharpened — this
         * is the same pixels, larger.
         */
        doubleTapDelay: 250,
        doubleClickDelay: 250,
        doubleClickMaxStops: 2,
        keyboardMoveDistance: 60,
        wheelZoomDistanceFactor: 100,
        pinchZoomDistanceFactor: 100,
        scrollToZoom: true,
      }}
      captions={{
        showToggle: false,
        descriptionTextAlign: 'start',
        descriptionMaxLines: 3,
      }}
      styles={{ root: ROOT_STYLE }}
      className="jeeguru-diagram-viewer"
      labels={{
        Close: 'Close diagram',
        Previous: 'Previous diagram',
        Next: 'Next diagram',
        'Zoom in': 'Zoom in',
        'Zoom out': 'Zoom out',
      }}
    />
  )
}
