import { useMemo } from 'react'
import { Check, FileText, Globe, Image as ImageIcon } from 'lucide-react'
import { motion } from 'motion/react'

import type { DiagramRef, WebSourceItem } from '@/lib/api'
import type { Citation } from '@/lib/answerPipeline'
import { useDiagramViewer, type DiagramSlide } from '@/lib/diagramViewer'
import { safeExternalUrl } from '@/lib/safeUrl'
import { cn } from '@/lib/utils'
import { GlassLayer } from '@/components/liquid-glass/glass-layer'
import { JG_BLUR, JG_OPTICS_PILL, JG_TINT } from '@/components/liquid-glass-jeeguru/preset'

/**
 * The answer's sources as one row of small glass capsules — the list
 * itself, replacing the old Sources sheet of big cards. One capsule per
 * cited page (PDF icon), one per cited page that carries a diagram
 * (diagram icon), one per web source (globe icon). The row scrolls
 * sideways with a soft fade at the end it can scroll toward; the page
 * itself never scrolls sideways.
 *
 * A capsule is 36px tall to stay small; its tap area is padded to 44px
 * by the ::after inset, and the row's own vertical padding keeps that
 * padded area inside the row. Tapping a page capsule opens the scanned
 * page in the page viewer; a diagram capsule opens the figure viewer;
 * a web capsule opens the source in a new tab.
 */

export function shortFileLabel(file: string): string {
  const stem = file
    .replace(/\.pdf$/i, '')
    .replace(/[-_ ]?min$/i, '')
    .replace(/_/g, ' ')
    .trim()
  return stem || file
}

/** Shorten in code, not with CSS text-overflow: the label an engine
 *  paints is then exactly this string in every browser, and the full
 *  name still rides in the capsule's title and aria-label. */
export function clampLabel(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + '…'
}

/** The JS form of the app's --ease-out-expo token (index.css), so the
 *  capsules move on the same curve as the app's token-driven CSS. */
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1]

/** Entrance + press motion for one capsule, driven by Motion: a short
 *  fade-rise in, staggered a breath apart across the row, and a small
 *  settle under the finger. Motion owns the transform — no CSS
 *  transition competes with it. Reduced motion is honoured by the
 *  app's MotionConfig (reducedMotion="user"): the rise drops out and
 *  only the fade remains. */
function capsuleMotion(index: number) {
  return {
    initial: { opacity: 0, y: 4, scale: 0.97 },
    animate: { opacity: 1, y: 0, scale: 1 },
    whileTap: { scale: 0.97 },
    transition: {
      duration: 0.144,
      ease: EASE_OUT_EXPO,
      delay: Math.min(index * 0.045, 0.27),
    },
  }
}

const CAPSULE_CLASS =
  'glass-surface relative flex h-9 flex-none items-center gap-1.5 rounded-full pr-3 pl-2.5 text-meta font-medium text-foreground outline-none after:absolute after:inset-x-0 after:-inset-y-1 after:content-[""] focus-visible:ring-2 focus-visible:ring-ring'

/** The kit engine's glass for one capsule (OS-4): a GlassLayer at the
 *  calibrated pill preset, swell/pull off — Motion owns the press, the
 *  engine owns the material. The .glass-surface class underneath is
 *  the pre-glass / no-WebGL2 fallback look. */
function CapsuleGlass() {
  return (
    <GlassLayer optics={JG_OPTICS_PILL} tint={JG_TINT} blur={JG_BLUR} swell={false} pull={false} />
  )
}

export interface CitationCapsulesProps {
  citations: Citation[]
  diagrams: DiagramRef[]
  web?: WebSourceItem[]
  openedKeys: string[]
  onOpenCitation: (c: Citation) => void
}

export function CitationCapsules({
  citations,
  diagrams,
  web,
  openedKeys,
  onOpenCitation,
}: CitationCapsulesProps) {
  const { openDiagrams } = useDiagramViewer()
  const opened = useMemo(() => new Set(openedKeys), [openedKeys])

  /* The diagram gallery keeps every figure on a cited page, in answer
   * order; the capsules are one per such page, opening the gallery at
   * that page's first figure. */
  const { gallery, diagramPages } = useMemo(() => {
    const citedKeys = new Set(citations.map((c) => c.key))
    const slides: DiagramSlide[] = []
    const firstIndex = new Map<string, number>()
    for (const d of diagrams) {
      const key = `${d.file}|${d.page}`
      if (!citedKeys.has(key)) continue
      if (!firstIndex.has(key)) firstIndex.set(key, slides.length)
      slides.push({
        src: d.url,
        title: `${d.file} · p.${d.page}`,
        description: 'Source scan. Zoom and pan only.',
        alt: `Diagram from ${d.file}, page ${d.page}`,
      })
    }
    const pages = citations
      .filter((c) => firstIndex.has(c.key))
      .map((c) => ({ citation: c, index: firstIndex.get(c.key)! }))
    return { gallery: slides, diagramPages: pages }
  }, [citations, diagrams])

  const webItems = web ?? []
  if (citations.length === 0 && diagramPages.length === 0 && webItems.length === 0) {
    return null
  }

  return (
    <div
      data-citation-capsules=""
      role="group"
      aria-label="Sources for this answer"
      className="flex gap-2 overflow-x-auto py-1 [scrollbar-width:none] [mask-image:linear-gradient(to_right,black_calc(100%-1.75rem),transparent)] [&::-webkit-scrollbar]:hidden"
    >
      {citations.map((c, i) => {
        const checked = opened.has(c.key)
        return (
          <motion.button
            key={c.key}
            type="button"
            data-citation-capsule="page"
            data-glass-host=""
            aria-label={`Open ${c.file}, page ${c.page}${checked ? ', checked' : ''}`}
            title={`${c.file} · p.${c.page}`}
            onClick={() => onOpenCitation(c)}
            className={CAPSULE_CLASS}
            {...capsuleMotion(i)}
          >
            <CapsuleGlass />
            <FileText className="size-3.5 flex-none text-citation" aria-hidden />
            <span className="whitespace-nowrap">
              {clampLabel(shortFileLabel(c.file), 24)} · p.{c.page}
            </span>
            {checked && (
              <Check className="size-3.5 flex-none text-success" aria-hidden />
            )}
          </motion.button>
        )
      })}

      {diagramPages.map(({ citation: c, index }, j) => (
        <motion.button
          key={`diagram|${c.key}`}
          type="button"
          data-citation-capsule="diagram"
          data-glass-host=""
          aria-label={`Open diagram from ${c.file}, page ${c.page}`}
          title={`Diagram · ${c.file} · p.${c.page}`}
          onClick={() => openDiagrams(gallery, index)}
          className={CAPSULE_CLASS}
          {...capsuleMotion(citations.length + j)}
        >
          <CapsuleGlass />
          <ImageIcon className="size-3.5 flex-none text-citation" aria-hidden />
          <span className="whitespace-nowrap">Diagram · p.{c.page}</span>
        </motion.button>
      ))}

      {webItems.map((item, i) => {
        const safeUrl = safeExternalUrl(item.url)
        if (!safeUrl) return null
        let label = item.title?.trim() ?? ''
        if (!label) {
          try {
            label = new URL(item.url).hostname
          } catch {
            label = item.url
          }
        }
        return (
          <motion.a
            key={`${item.url}|${i}`}
            href={safeUrl}
            target="_blank"
            rel="noreferrer"
            data-citation-capsule="web"
            data-glass-host=""
            aria-label={`Open web source: ${label}`}
            title={item.url}
            className={cn(CAPSULE_CLASS, 'no-underline')}
            {...capsuleMotion(citations.length + diagramPages.length + i)}
          >
            <CapsuleGlass />
            <Globe className="size-3.5 flex-none text-citation" aria-hidden />
            <span className="whitespace-nowrap">{clampLabel(label, 28)}</span>
          </motion.a>
        )
      })}
    </div>
  )
}
