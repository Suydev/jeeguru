import { useEffect, useState } from 'react'
import { ImageOff, Maximize2, RotateCcw } from 'lucide-react'

import {
  useDiagramViewer,
  useHasDiagramViewer,
  type DiagramSlide,
} from '@/lib/diagramViewer'
import { fallbackDataUrl } from '@/lib/dataHost'
import { cn } from '@/lib/utils'

/**
 * The one way a scanned figure appears in a page. Tapping it opens the
 * shared viewer at this figure, with the rest of its gallery available
 * by swipe or arrow.
 *
 * Without a provider above it the figure still renders — it simply does
 * not expand, rather than offering a control that does nothing.
 */
export interface DiagramFigureProps {
  slide: DiagramSlide
  /** Every figure of this answer/walk, in reading order. */
  gallery?: DiagramSlide[]
  caption?: string
  /** Extra classes for the image plate, e.g. the Sources white plate. */
  plateClassName?: string
  imgClassName?: string
  className?: string
}

export function DiagramFigure({
  slide,
  gallery,
  caption,
  plateClassName,
  imgClassName,
  className,
}: DiagramFigureProps) {
  const { openDiagrams } = useDiagramViewer()
  const enabled = useHasDiagramViewer()

  const slides = gallery && gallery.length > 0 ? gallery : [slide]
  const index = Math.max(
    slides.findIndex((s) => s.src === slide.src),
    0,
  )

  /* A figure file can be missing on one data house (617 bank refs were
     missing from the published tree on 2026-12-11). Try the other house
     before giving up, and never show a broken-image strip: the student
     gets a plain message with a retry instead. */
  const [src, setSrc] = useState(slide.src)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setSrc(slide.src)
    setFailed(false)
  }, [slide.src])

  const onError = () => {
    const alt = fallbackDataUrl(src)
    if (alt && alt !== src) setSrc(alt)
    else setFailed(true)
  }
  const retry = () => {
    setFailed(false)
    setSrc(slide.src + (slide.src.includes('?') ? '&' : '?') + 'retry=' + Date.now())
  }
  const effectiveSlides = slides.map((s) =>
    s.src === slide.src ? { ...s, src } : s,
  )

  if (failed) {
    return (
      <figure className={cn('min-w-0', className)}>
        <button
          type="button"
          onClick={retry}
          className="flex min-h-24 w-full flex-col items-center justify-center gap-2 rounded-lg border border-border bg-panel px-4 py-6 text-center text-ui text-ink-2 transition-colors duration-state hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ImageOff className="size-5" aria-hidden="true" />
          <span>This figure could not load.</span>
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <RotateCcw className="size-3.5" aria-hidden="true" /> Tap to try again
          </span>
        </button>
        {caption && (
          <figcaption className="mt-1.5 text-meta text-ink-2">{caption}</figcaption>
        )}
      </figure>
    )
  }

  const image = (
    <img
      src={src}
      alt={slide.alt}
      loading="lazy"
      decoding="async"
      onError={onError}
      className={cn('w-full', imgClassName)}
    />
  )

  return (
    <figure className={cn('min-w-0', className)}>
      {enabled ? (
        <button
          type="button"
          data-diagram-trigger=""
          aria-label={`Open ${slide.alt} full screen`}
          onClick={() => openDiagrams(effectiveSlides, index)}
          className={cn(
            'group relative block w-full cursor-zoom-in overflow-hidden rounded-lg border border-border',
            'transition-colors duration-state hover:border-border-strong',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            plateClassName,
          )}
        >
          {image}
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute right-1.5 bottom-1.5 flex size-7 items-center justify-center',
              'rounded-sm border border-border-strong bg-overlay text-ink-2',
              'transition-colors duration-state group-hover:text-foreground',
            )}
          >
            <Maximize2 className="size-3.5" />
          </span>
        </button>
      ) : (
        <div
          className={cn(
            'overflow-hidden rounded-lg border border-border',
            plateClassName,
          )}
        >
          {image}
        </div>
      )}

      {caption && (
        <figcaption className="mt-1.5 text-meta text-ink-2">
          {caption}
        </figcaption>
      )}
    </figure>
  )
}
