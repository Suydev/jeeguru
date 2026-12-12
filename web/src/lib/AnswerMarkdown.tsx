import { memo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Popover } from '@base-ui/react/popover'

import { DiagramFigure } from '@/components/shell/DiagramFigure'
import { Tex } from '@/lib/math'
import {
  splitSections,
  type Citation,
  type PreparedAnswer,
} from '@/lib/answerPipeline'
import type { Passage } from '@/lib/api'
import { safeExternalUrl } from '@/lib/safeUrl'
import { stripExtractionDebris } from '@/lib/sourceText'
import { cn } from '@/lib/utils'

/* ————— citation pill (§5.1: 18px, numbered, OMR ring, preview rung) ————— */

export function CitationPill({
  citation,
  excerpt,
  opened,
  onOpen,
}: {
  citation: Citation
  excerpt?: string
  opened: boolean
  onOpen: (c: Citation) => void
}) {
  const [previewOpen, setPreviewOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverIn = () => {
    timer.current = setTimeout(() => setPreviewOpen(true), 250)
  }
  const hoverOut = () => {
    if (timer.current) clearTimeout(timer.current)
    setPreviewOpen(false)
  }
  return (
    <Popover.Root open={previewOpen} onOpenChange={setPreviewOpen}>
      <Popover.Trigger
        render={
          <button
            type="button"
            aria-label={`Citation ${citation.n}, ${citation.file}, page ${citation.page}${opened ? ', checked' : ''}`}
            onClick={() => onOpen(citation)}
            onMouseEnter={hoverIn}
            onMouseLeave={hoverOut}
            className={cn(
              'mx-0.5 inline-flex h-[18px] min-w-[18px] translate-y-[-1px] items-center justify-center rounded-full px-1 align-baseline font-sans text-meta font-medium transition-colors duration-state',
              opened
                ? 'bg-highlight text-on-highlight'
                : 'border border-citation/60 text-citation hover:bg-citation/10',
            )}
          >
            {citation.n}
          </button>
        }
      />
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} className="z-50">
          <Popover.Popup
            onMouseEnter={() => {
              if (timer.current) clearTimeout(timer.current)
              setPreviewOpen(true)
            }}
            onMouseLeave={hoverOut}
            className="w-72 rounded-lg border border-border-strong bg-overlay p-3 shadow-overlay outline-none"
          >
            <p className="text-meta font-medium text-citation">
              {citation.file} · p.{citation.page}
            </p>
            {excerpt ? (
              <p className="mt-1 text-ui text-ink-2">
                {excerpt.slice(0, 200)}
                {excerpt.length > 200 ? '…' : ''}
              </p>
            ) : (
              <p className="mt-1 text-ui text-ink-2">
                Cited in this answer. Open the sources to see the passage.
              </p>
            )}
            <button
              type="button"
              className="mt-2 text-ui font-medium text-citation hover:underline"
              onClick={() => {
                setPreviewOpen(false)
                onOpen(citation)
              }}
            >
              Open in sources →
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/* ————— markdown components over the protected text ————— */

interface RenderCtx {
  prepared: PreparedAnswer
  passages: Passage[]
  openedKeys: Set<string>
  onOpenCitation: (c: Citation) => void
}

function buildComponents(ctx: RenderCtx): Components {
  const excerptFor = (c: Citation) => {
    const text = ctx.passages.find(
      (p) => p.file === c.file && p.page === c.page,
    )?.text
    return text ? stripExtractionDebris(text) : undefined
  }
  return {
    a({ href, children }) {
      if (href?.startsWith('https://jeemath.invalid/')) {
        const span = ctx.prepared.maths[parseInt(href.split('/').pop()!, 10)]
        if (!span) return <>{children}</>
        if (span.unreadable) {
          return (
            <span
              role="note"
              data-math="unreadable"
              title="The source scan lost this symbol; open the cited page."
              className={cn(
                'rounded-sm border border-border-strong bg-raised px-1.5 py-0.5 font-sans text-meta text-ink-2',
                span.display && 'my-3 block w-fit',
              )}
            >
              {span.readable || 'maths unreadable in source'}
            </span>
          )
        }
        return <Tex tex={span.tex} display={span.display} />
      }
      if (href?.startsWith('https://cite.invalid/')) {
        const c = ctx.prepared.citations[parseInt(href.split('/').pop()!, 10) - 1]
        if (!c) return <>{children}</>
        return (
          <CitationPill
            citation={c}
            excerpt={excerptFor(c)}
            opened={ctx.openedKeys.has(c.key)}
            onOpen={ctx.onOpenCitation}
          />
        )
      }
      const safe = safeExternalUrl(href)
      if (!safe) return <>{children}</>
      return (
        <a
          href={safe}
          target="_blank"
          rel="noreferrer"
          className="text-citation underline decoration-citation/40 underline-offset-2 hover:decoration-citation"
        >
          {children}
        </a>
      )
    },
    img: ({ src, alt }) =>
      typeof src === 'string' && safeExternalUrl(src, 'image') ? (
        <DiagramFigure
          slide={{ src: safeExternalUrl(src, 'image')!, alt: alt || 'Source diagram', description: 'Source scan. Zoom and pan only.' }}
          className="my-4"
          plateClassName="bg-white p-1.5"
        />
      ) : null,
    p({ node, children }) {
      // a paragraph holding only a display-maths link unwraps, so the
      // display block owns its margins (§7 display spacing)
      const kids = node?.children ?? []
      if (
        kids.length === 1 &&
        kids[0].type === 'element' &&
        kids[0].tagName === 'a' &&
        String(kids[0].properties?.href ?? '').startsWith(
          'https://jeemath.invalid/',
        )
      ) {
        const idx = parseInt(
          String(kids[0].properties.href).split('/').pop()!,
          10,
        )
        if (ctx.prepared.maths[idx]?.display) return <>{children}</>
      }
      return <p className="my-3 first:mt-0 last:mb-0">{children}</p>
    },
    h3({ children }) {
      return (
        <h4 className="mt-5 mb-2 font-serif text-body font-semibold first:mt-0">
          {children}
        </h4>
      )
    },
    ul({ children }) {
      return <ul className="my-3 list-disc space-y-1 pl-5">{children}</ul>
    },
    ol({ children }) {
      return <ol className="my-3 list-decimal space-y-1 pl-5">{children}</ol>
    },
    table({ children }) {
      return (
        <div className="my-4 overflow-x-auto">
          <table className="w-full border-collapse font-sans text-ui">
            {children}
          </table>
        </div>
      )
    },
    th({ children }) {
      return (
        <th className="border border-border bg-panel px-2 py-1.5 text-left font-medium">
          {children}
        </th>
      )
    },
    td({ children }) {
      return <td className="border border-border px-2 py-1.5">{children}</td>
    },
    code({ children }) {
      return (
        <code className="rounded-sm bg-raised px-1 py-0.5 font-mono text-[0.92em] text-ink-2">
          {children}
        </code>
      )
    },
    blockquote({ children }) {
      return (
        <blockquote className="my-3 border-l-2 border-border-strong pl-3 text-ink-2">
          {children}
        </blockquote>
      )
    },
    hr() {
      return <hr className="my-5 border-border" />
    },
  }
}

/* ————— the six-block anatomy (§7) ————— */

function SectionBody({
  body,
  components,
}: {
  body: string
  components: Components
}) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {body}
    </ReactMarkdown>
  )
}

export const AnswerBody = memo(function AnswerBody({
  prepared,
  passages,
  openedKeys,
  onOpenCitation,
}: {
  prepared: PreparedAnswer
  passages: Passage[]
  openedKeys: Set<string>
  onOpenCitation: (c: Citation) => void
}) {
  const components = buildComponents({
    prepared,
    passages,
    openedKeys,
    onOpenCitation,
  })
  // headings render through the same inline pipeline — a citation or a
  // maths span inside a heading must become a pill / KaTeX, never raw
  // link syntax (the Bernoulli fixture's "Limitations (p.25)" heading)
  const headingComponents: Components = {
    ...components,
    p: ({ children }) => <>{children}</>,
  }
  const sections = splitSections(prepared.markdown)
  // Hindi (Devanagari) answers get lang="hi" so the Devanagari font stack
  // and taller line height in index.css apply; English answers unchanged.
  const isHindi = /[\u0900-\u097F]/.test(prepared.markdown)
  return (
    <div className="md font-serif text-body" lang={isHindi ? 'hi' : undefined}>
      {sections.map((s, i) => {
        const inner: ReactNode = (
          <>
            {s.heading && (
              <h3 className="mt-6 mb-2 font-serif text-question font-semibold first:mt-0">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={headingComponents}
                >
                  {s.heading}
                </ReactMarkdown>
              </h3>
            )}
            <SectionBody body={s.body} components={components} />
          </>
        )
        if (s.kind === 'verdict') {
          return (
            <section key={i} data-block="verdict" className="border-l-2 border-highlight pl-3">
              {inner}
            </section>
          )
        }
        if (s.kind === 'pitfall') {
          return (
            <section
              key={i}
              data-block="pitfall"
              className="mt-6 rounded-lg border-l-2 border-border-strong bg-panel px-3 py-2"
            >
              {inner}
            </section>
          )
        }
        return (
          <section key={i} data-block={s.kind}>
            {inner}
          </section>
        )
      })}
    </div>
  )
})
