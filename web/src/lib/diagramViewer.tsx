import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

/**
 * One diagram viewer for the whole app.
 *
 * Every surface that shows a scanned figure — the Sources panel, a walk
 * step, an answer body — calls `openDiagrams()` with the gallery it
 * belongs to and the index tapped. The lightbox itself is code-split and
 * only fetched the first time a student opens one, so the shell bundle
 * never carries it.
 *
 * The scan is shown as it was scanned. There is no sharpening, no
 * upscaling and no "enhance" control, because jeeguru has no enhanced
 * version of the page to show.
 */

export interface DiagramSlide {
  src: string
  /** Short provenance line, e.g. "18 ROTATIONAL STATICS.pdf · p.37". */
  title?: string
  /** The figure's own caption, when the surface has one. */
  description?: string
  alt: string
}

interface DiagramViewerValue {
  openDiagrams: (slides: DiagramSlide[], index?: number) => void
}

const DiagramViewerContext = createContext<DiagramViewerValue | null>(null)

const DiagramLightbox = lazy(
  () => import('@/components/shell/DiagramLightbox'),
)

export function DiagramViewerProvider({ children }: { children: ReactNode }) {
  const [slides, setSlides] = useState<DiagramSlide[]>([])
  const [index, setIndex] = useState(0)
  const [open, setOpen] = useState(false)
  /** Stays true once opened so closing does not unmount the loaded chunk. */
  const [mounted, setMounted] = useState(false)

  const openDiagrams = useCallback(
    (next: DiagramSlide[], at = 0) => {
      const usable = next.filter((slide) => Boolean(slide.src))
      if (usable.length === 0) return
      setSlides(usable)
      setIndex(Math.min(Math.max(at, 0), usable.length - 1))
      setMounted(true)
      setOpen(true)
    },
    [],
  )

  const value = useMemo<DiagramViewerValue>(
    () => ({ openDiagrams }),
    [openDiagrams],
  )

  return (
    <DiagramViewerContext.Provider value={value}>
      {children}
      {mounted && (
        <Suspense fallback={null}>
          <DiagramLightbox
            open={open}
            slides={slides}
            index={index}
            onIndexChange={setIndex}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </DiagramViewerContext.Provider>
  )
}

/**
 * Surfaces outside the provider (a fixture rendered standalone, a unit
 * test) get a no-op rather than a crash: a diagram that cannot expand
 * still renders as a plain figure.
 */
export function useDiagramViewer(): DiagramViewerValue {
  const ctx = useContext(DiagramViewerContext)
  return ctx ?? NOOP
}

export function useHasDiagramViewer(): boolean {
  return useContext(DiagramViewerContext) !== null
}

const NOOP: DiagramViewerValue = { openDiagrams: () => undefined }
