import { Maximize2 } from 'lucide-react'

import {
  useDiagramViewer,
  useHasDiagramViewer,
  type DiagramSlide,
} from '@/lib/diagramViewer'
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

  const image = (
    <img
      src={slide.src}
      alt={slide.alt}
      loading="lazy"
      decoding="async"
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
          onClick={() => openDiagrams(slides, index)}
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
