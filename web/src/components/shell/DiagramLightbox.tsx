import { useEffect, useState, type CSSProperties } from 'react'
import { useReducedMotion } from 'motion/react'
import Lightbox from 'yet-another-react-lightbox'
import Captions from 'yet-another-react-lightbox/plugins/captions'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import 'yet-another-react-lightbox/styles.css'
import 'yet-another-react-lightbox/plugins/captions.css'

import type { DiagramSlide } from '@/lib/diagramViewer'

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
      /* One figure is not a gallery: hide the arrows and the counter. */
      render={
        single
          ? { buttonPrev: () => null, buttonNext: () => null }
          : undefined
      }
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
      className="jeerag-diagram-viewer"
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
