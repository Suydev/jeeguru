import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ExternalLink, Flag } from 'lucide-react'
import { toast } from '@/components/ui/sonner'

import { Button } from '@/components/ui/button'
import { PassageBookmarkButton } from '@/components/notebook/PassageBookmarkButton'
import { DiagramFigure } from '@/components/shell/DiagramFigure'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { ChatContext, Passage } from '@/lib/api'
import type { Citation } from '@/lib/answerPipeline'
import type { DiagramSlide } from '@/lib/diagramViewer'
import { cn } from '@/lib/utils'
import { safeExternalUrl } from '@/lib/safeUrl'
import { stripExtractionDebris } from '@/lib/sourceText'

export interface SourcesPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  ctx: ChatContext | null
  citations: Citation[]
  openedKeys: string[]
  focusKey: string | null
  onMarkChecked: (key: string) => void
  onOpenPage: (file: string, page: number, excerpt?: string) => void
}

function useDesktop(): boolean {
  const [desktop, setDesktop] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 640,
  )
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 640px)')
    const fn = () => setDesktop(mq.matches)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [])
  return desktop
}

const WRONG_PAGES_KEY = 'jeeguru:sources:wrong-pages:v1'

function readWrongPages(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(WRONG_PAGES_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((key): key is string => typeof key === 'string')
      : []
  } catch {
    return []
  }
}

function excerpt(text: string, chars: number): string {
  if (text.length <= chars) return text
  const cut = text.slice(0, chars)
  const boundary = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(' '))
  return cut.slice(0, boundary > chars * 0.6 ? boundary + 1 : chars) + '…'
}

/** Per-source match grade dot, keyed by the grader's label for that page. */
const GRADE_DOT: Record<string, { className: string; label: string }> = {
  RELEVANT: { className: 'bg-[color:var(--success-solid)]', label: 'Graded a strong match' },
  AMBIGUOUS: { className: 'bg-highlight', label: 'Graded a partial match' },
  IRRELEVANT: { className: 'bg-[color:var(--error-solid)]', label: 'Graded a weak match' },
  UNASSESSED: { className: 'bg-ink-3', label: 'Not graded' },
}

function GradeDot({ label }: { label: string }) {
  const grade = GRADE_DOT[label] ?? GRADE_DOT.UNASSESSED
  return (
    <span
      role="img"
      aria-label={grade.label}
      title={grade.label}
      className={cn('inline-block size-2 flex-none rounded-full', grade.className)}
    />
  )
}

function PanelBody({
  ctx,
  citations,
  openedKeys,
  focusKey,
  onMarkChecked,
  onOpenPage,
}: Omit<SourcesPanelProps, 'open' | 'onOpenChange'>) {
  const focusRef = useRef<HTMLDivElement>(null)
  const [wrongPages, setWrongPages] = useState<string[]>(readWrongPages)

  const markWrong = (key: string) => {
    if (wrongPages.includes(key)) return
    const next = [...wrongPages, key].slice(-200)
    setWrongPages(next)
    try {
      localStorage.setItem(WRONG_PAGES_KEY, JSON.stringify(next))
    } catch {
      // The visible state still remains truthful for this session.
    }
    toast('Marked as a wrong page', {
      description: 'Saved on this device. The page stays available for checking.',
    })
  }
  useEffect(() => {
    if (focusKey) {
      const t = setTimeout(
        () => focusRef.current?.scrollIntoView({ block: 'center' }),
        250,
      )
      return () => clearTimeout(t)
    }
  }, [focusKey])

  // diagrams deduped by source page (QA D2) — one card per file+page
  const diagrams = useMemo(() => {
    if (!ctx) return []
    const seen = new Set<string>()
    return ctx.diagrams.filter((d) => {
      const k = `${d.file}|${d.page}|${d.url}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }, [ctx])

  /** Every figure of this answer, so the viewer can page through them. */
  const gallery = useMemo<DiagramSlide[]>(
    () =>
      diagrams.map((d) => ({
        src: d.url,
        title: `${d.file} · p.${d.page}`,
        description: 'Source scan. Zoom and pan only.',
        alt: `Diagram from ${d.file}, page ${d.page}`,
      })),
    [diagrams],
  )

  if (!ctx) {
    return (
      <p className="px-4 pb-6 text-ui text-ink-2">
        Ask a question to see its sources here.
      </p>
    )
  }

  const web = ctx.web ?? []

  const citedKeys = new Set(citations.map((c) => c.key))
  const gradeByKey = new Map<string, string>(
    (ctx.evidence?.grades ?? [])
      .filter((g) => g.file && typeof g.page === 'number')
      .map((g) => [`${g.file}|${g.page}`, g.label] as [string, string]),
  )
  const passageByKey = new Map<string, Passage>(
    ctx.passages.map((p) => [`${p.file}|${p.page}`, p]),
  )
  const alsoRetrieved = ctx.passages.filter(
    (p) => !citedKeys.has(`${p.file}|${p.page}`),
  )

  const citedRow = (c: Citation) => {
    const p: Passage | undefined = passageByKey.get(c.key)
    const opened = openedKeys.includes(c.key)
    return (
      <div
        key={c.key}
        ref={focusKey === c.key ? focusRef : undefined}
        className={cn(
          'rounded-lg border bg-panel p-3',
          focusKey === c.key ? 'border-citation/60' : 'border-border',
        )}
      >
        <button
          type="button"
          data-source-row=""
          className="block w-full rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-label={`Open ${c.file} page ${c.page}`}
          onClick={() => {
            onMarkChecked(c.key)
            onOpenPage(c.file, c.page, p ? stripExtractionDebris(p.text) : undefined)
          }}
        >
          <p className="flex items-center gap-2 text-ui font-medium">
            <span className="font-mono text-meta text-citation">
              [{c.n}]
            </span>
            <span className="min-w-0 flex-1">
              {c.file} · p.{c.page}
            </span>
            {gradeByKey.has(c.key) && <GradeDot label={gradeByKey.get(c.key)!} />}
          </p>
          {p ? (
            <p className="mt-1 text-ui text-ink-2">
              {excerpt(stripExtractionDebris(p.text), 600)}
            </p>
          ) : (
            <p className="mt-1 text-ui text-ink-2">
              Cited in the answer; this page wasn't in the retrieved set.
            </p>
          )}
        </button>
        <div className="mt-1 flex flex-wrap gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 text-citation"
            onClick={() => {
              onMarkChecked(c.key)
              onOpenPage(c.file, c.page, p ? stripExtractionDebris(p.text) : undefined)
            }}
          >
            {opened ? <Check data-icon="inline-start" /> : <ExternalLink data-icon="inline-start" />}
            {opened ? 'Checked · open page' : 'Open scanned page'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-ink-2"
            disabled={wrongPages.includes(c.key)}
            onClick={() => markWrong(c.key)}
          >
            <Flag data-icon="inline-start" />
            {wrongPages.includes(c.key) ? 'Marked wrong' : 'Wrong page'}
          </Button>
          {p ? <PassageBookmarkButton passage={p} className="size-8" /> : null}
        </div>
      </div>
    )
  }

  return (
    <div className="scroll-edge-soft overflow-y-auto px-4 pb-6">
      <Tabs defaultValue="cited">
        <TabsList>
          <TabsTrigger value="cited">Cited ({citations.length})</TabsTrigger>
          <TabsTrigger value="retrieved">
            Also retrieved ({alsoRetrieved.length})
          </TabsTrigger>
          <TabsTrigger value="diagrams">
            Diagrams ({diagrams.length})
          </TabsTrigger>
          {web.length > 0 && (
            <TabsTrigger value="web">Web ({web.length})</TabsTrigger>
          )}
          <TabsTrigger value="details">Retrieval details</TabsTrigger>
        </TabsList>

        <TabsContent value="cited" className="space-y-3 pt-4">
          {citations.length === 0 && (
            <p className="text-ui text-ink-2">
              {ctx.citation_note ??
                'This answer did not cite a source page.'}
            </p>
          )}
          {citations.map(citedRow)}
        </TabsContent>

        <TabsContent value="retrieved" className="space-y-2 pt-4">
          {alsoRetrieved.length === 0 && (
            <p className="text-ui text-ink-2">
              Nothing else was retrieved for this answer.
            </p>
          )}
          {alsoRetrieved.map((p) => (
            <div
              key={`${p.file}|${p.page}`}
              className="rounded-lg border border-border bg-panel p-3 transition-colors duration-state hover:border-border-strong hover:bg-raised"
            >
              <button
                type="button"
                data-source-row=""
                aria-label={`Open ${p.file} page ${p.page}`}
                onClick={() => {
                  onMarkChecked(`${p.file}|${p.page}`)
                  onOpenPage(p.file, p.page, stripExtractionDebris(p.text))
                }}
                className="block w-full rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <p className="flex items-center gap-2 text-ui font-medium">
                  <span className="min-w-0 flex-1">
                    {p.file} · p.{p.page}
                  </span>
                  {gradeByKey.has(`${p.file}|${p.page}`) && (
                    <GradeDot label={gradeByKey.get(`${p.file}|${p.page}`)!} />
                  )}
                </p>
                <p className="mt-1 line-clamp-2 text-ui text-ink-2">
                  {stripExtractionDebris(p.text)}
                </p>
              </button>
              <div className="mt-1 flex justify-end">
                <PassageBookmarkButton passage={p} className="size-8" />
              </div>
            </div>
          ))}
          <p className="pt-1 text-meta text-ink-3">
            Retrieved but not cited — these never inflate the counts on the
            evidence line.
          </p>
        </TabsContent>

        <TabsContent value="diagrams" className="pt-4">
          {diagrams.length === 0 ? (
            <p className="text-ui text-ink-2">
              No diagrams on the cited pages.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                {gallery.map((slide, i) => (
                  <DiagramFigure
                    key={slide.src}
                    slide={slide}
                    gallery={gallery}
                    caption={`${diagrams[i].file} · p.${diagrams[i].page}`}
                    plateClassName="bg-white p-1.5"
                  />
                ))}
              </div>
              <p className="pt-3 text-meta text-ink-3">
                Tap a figure to open it full screen — pinch or scroll to
                zoom and drag to move around. The source image is shown without
                redrawing or sharpening.
              </p>
            </>
          )}
        </TabsContent>

        {web.length > 0 && (
          <TabsContent value="web" className="space-y-3 pt-4">
            {web.map((item, i) => (
              <div
                key={`${item.url}|${i}`}
                className="rounded-lg border border-border bg-panel p-3"
              >
                <p className="font-mono text-meta text-citation">
                  WEB — not from the notes
                </p>
                {safeExternalUrl(item.url) ? (
                  <a
                    href={safeExternalUrl(item.url)!}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 block text-ui font-medium break-words underline-offset-2 hover:underline"
                  >
                    {item.title || item.url}
                  </a>
                ) : (
                  <p className="mt-1 text-ui font-medium break-words">
                    {item.title || item.url}
                  </p>
                )}
                <p className="mt-0.5 font-mono text-meta break-all text-ink-3">
                  {item.url}
                </p>
                {item.text && (
                  <p className="mt-1 text-ui text-ink-2">
                    {excerpt(stripExtractionDebris(item.text), 600)}
                  </p>
                )}
              </div>
            ))}
            <p className="pt-1 text-meta text-ink-3">
              Found on the open web for this answer — checked against the
              notes, never dressed up as one of them.
            </p>
          </TabsContent>
        )}

        <TabsContent value="details" className="pt-4">
          <div className="space-y-1 font-mono text-meta text-ink-2">
            <p>method · {ctx.method}</p>
            <p>mode · {ctx.mode}</p>
            <p>scope · {ctx.kind ?? 'notes + pyq'}</p>
            <p>
              retrieval · {(ctx.elapsed_ms / 1000).toFixed(1)}s · {ctx.loops}{' '}
              round{ctx.loops === 1 ? '' : 's'}
            </p>
            <p>evidence · {ctx.evidence?.label ?? 'UNASSESSED'}</p>
            {ctx.query_variants?.length > 0 && (
              <>
                <p className="pt-2 font-sans text-ink-3">Query variants</p>
                {ctx.query_variants.map((v, i) => (
                  <p key={i}>· {v}</p>
                ))}
              </>
            )}
            <p className="pt-2 font-sans text-ink-3">
              Provenance lives here, at the bottom — never above the
              passages.
            </p>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}

/**
 * The single audit home (§5.3): right-side sheet on desktop, bottom
 * sheet on mobile — one drawer, one job.
 */
export function SourcesPanel(props: SourcesPanelProps) {
  const desktop = useDesktop()
  const { open, onOpenChange } = props
  if (desktop) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          className="w-[430px] max-w-[92vw] sm:max-w-[430px]"
        >
          <SheetHeader>
            <SheetTitle>Sources</SheetTitle>
            <SheetDescription>
              Passages and figures used for this answer.
            </SheetDescription>
          </SheetHeader>
          <PanelBody {...props} />
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="max-h-[86dvh]">
        <DrawerHeader className="text-left">
          <DrawerTitle>Sources</DrawerTitle>
          <DrawerDescription>
            Passages and figures used for this answer.
          </DrawerDescription>
        </DrawerHeader>
        <PanelBody {...props} />
      </DrawerContent>
    </Drawer>
  )
}
