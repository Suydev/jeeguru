import { useCallback, useMemo, useState } from 'react'

import { ExchangeView } from '@/components/shell/Exchange'
import { PageViewer, type PageViewerTarget } from '@/components/shell/PageViewer'
import { SourcesPanel } from '@/components/shell/SourcesPanel'
import type { ChatContext, PyqPick } from '@/lib/api'
import { prepareAnswer, type Citation } from '@/lib/answerPipeline'
import type { ExchangeData } from '@/lib/exchange'

import bernoulliRaw from '../../../tests/fixtures/bernoulli.json?raw'
import acRaw from '../../../tests/fixtures/ac-resonance.json?raw'

interface Fixture {
  id: string
  question: string
  answer: string
  context: ChatContext
  pyqChoice: PyqPick[]
}

const FIXTURES: Record<string, Fixture> = {
  bernoulli: JSON.parse(bernoulliRaw) as Fixture,
  'ac-resonance': JSON.parse(acRaw) as Fixture,
}

/**
 * Golden-fixture harness (REACT-PWA-PLAN Phase 2, test-first): renders
 * a real captured answer — the Bernoulli derivation and the AC-resonance
 * solution from the 2026-12-05 QA pass — through the production
 * pipeline at #/fixture/<id>, plus a generation-failure twin at
 * #/fixture/<id>-fail. Not linked from the shell; it exists so the
 * Playwright gate can assert KaTeX nodes, zero placeholder tokens and
 * zero raw TeX in the BUILT app, at desktop and phone widths.
 */
export function FixturePage() {
  const slug = window.location.hash.replace('#/fixture/', '')
  const failed = slug.endsWith('-fail')
  const fixture = FIXTURES[failed ? slug.slice(0, -5) : slug]
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [openedKeys, setOpenedKeys] = useState<string[]>([])
  const [pageTarget, setPageTarget] = useState<PageViewerTarget | null>(null)

  // Stable identity: the viewer's "page shown" effect depends on this
  // callback, and a new function per render would reset a loaded scan to
  // its loading state.
  const markPageChecked = useCallback((file: string, page: number) => {
    const key = `${file}|${page}`
    setOpenedKeys((ks) => (ks.includes(key) ? ks : [...ks, key]))
  }, [])

  const data: ExchangeData | null = useMemo(() => {
    if (!fixture) return null
    return {
      id: 1,
      question: fixture.question,
      modeLabel: 'Adaptive',
      scopeLabel: 'Notes + PYQ',
      modeKey: 'adaptive',
      scopeKey: 'notes-pyq',
      phase: failed ? 'failed' : 'done',
      statusText: '',
      orbState: 'breathing',
      ctx: fixture.context,
      variants: failed ? [] : [fixture.answer],
      variantIdx: 0,
      liveText: '',
      regenerating: false,
      pyqChoice: fixture.pyqChoice,
      errorMessage: failed
        ? "I couldn't write the answer this time. Please try again."
        : null,
      openedKeys,
    }
  }, [fixture, failed, openedKeys])

  const citations: Citation[] = useMemo(() => {
    if (!fixture || failed) return []
    return prepareAnswer(fixture.answer, fixture.context.passages).citations
  }, [fixture, failed])

  if (!fixture || !data) {
    return (
      <div className="mx-auto w-full max-w-[860px] px-4 pt-10 text-ui text-ink-2">
        Unknown fixture: {slug}
      </div>
    )
  }

  const openSources = (_id: number, key?: string) => {
    setFocusKey(key ?? null)
    setSourcesOpen(true)
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto w-full max-w-[860px] px-4 pt-10 pb-12 sm:px-6">
        <p className="text-meta font-medium tracking-[0.08em] text-ink-2 uppercase">
          Golden fixture · {fixture.id}
          {failed ? ' · generation-failure state' : ''}
        </p>
        <ExchangeView
          data={data}
          miniEligible={false}
          onOpenSources={openSources}
          onOpenCitation={(_id, c) => {
            const citedPages = citations
              .filter((x) => x.file === c.file)
              .map((x) => x.page)
            setPageTarget({
              file: c.file,
              page: c.page,
              citedPages,
              nonce: Date.now(),
            })
          }}
          onOpenPage={(_id, file, page, excerpt) => {
            const citedPages = citations
              .filter((x) => x.file === file)
              .map((x) => x.page)
            setPageTarget({ file, page, excerpt, citedPages, nonce: Date.now() })
          }}
          onRegenerate={() => undefined}
          onRetry={() => undefined}
          onEdit={() => undefined}
          onVariantChange={() => undefined}
        />
      </div>
      <SourcesPanel
        open={sourcesOpen}
        onOpenChange={setSourcesOpen}
        ctx={fixture.context}
        citations={citations}
        openedKeys={openedKeys}
        focusKey={focusKey}
        onMarkChecked={(key) =>
          setOpenedKeys((ks) => (ks.includes(key) ? ks : [...ks, key]))
        }
        onOpenPage={(file, page, excerpt) => {
          const citedPages = citations.filter((c) => c.file === file).map((c) => c.page)
          setPageTarget({ file, page, excerpt, citedPages, nonce: Date.now() })
          markPageChecked(file, page)
        }}
      />

      <PageViewer
        open={pageTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPageTarget(null)
        }}
        target={pageTarget}
        onPageOpened={markPageChecked}
      />
    </div>
  )
}
