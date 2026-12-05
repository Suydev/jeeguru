import { BookmarkPlus, Copy, RotateCcw, Volume2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { QuestionHeader } from '@/components/shell/QuestionHeader'
import { Tex } from '@/lib/math'

function CitationPill({
  n,
  onOpen,
}: {
  n: number
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Citation ${n} — open sources`}
      className="mx-0.5 inline-flex h-[18px] min-w-[18px] translate-y-[-1px] items-center justify-center rounded-[4px] border border-citation/50 px-1 align-baseline font-sans text-meta font-medium text-citation transition-colors duration-state hover:bg-citation/10"
    >
      {n}
    </button>
  )
}

function AnswerActions() {
  const soon = (what: string) => () =>
    toast(what, { description: 'Arrives with the Phase 2 reading experience.' })
  return (
    <div className="mt-6 flex flex-wrap items-center gap-1 border-t border-border pt-2">
      <Button
        variant="ghost"
        size="sm"
        className="text-ink-2"
        onClick={() => {
          void navigator.clipboard?.writeText(
            'For a uniform disc rolling without slipping, K_rot / K_total = 1/3.',
          )
          toast('Answer copied')
        }}
      >
        <Copy data-icon="inline-start" /> Copy
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="text-ink-2"
        onClick={soon('Saved to the Doubt Deck')}
      >
        <BookmarkPlus data-icon="inline-start" /> Save to Deck
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="text-ink-2"
        onClick={soon('Listen')}
      >
        <Volume2 data-icon="inline-start" /> Listen
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="text-ink-2"
        onClick={soon('Regenerate')}
      >
        <RotateCcw data-icon="inline-start" /> Regenerate
      </Button>
    </div>
  )
}

/**
 * The design fixture exchange (DESIGN-DIRECTION §3/§7): question as a
 * document header, one-line evidence summary, serif answer with the
 * six-block anatomy and bundled KaTeX. Static in Phase 1 — it exists to
 * prove the reading experience renders exactly as specified.
 */
export function FixtureExchange({
  onOpenSources,
}: {
  onOpenSources: () => void
}) {
  return (
    <article className="mt-12">
      <QuestionHeader
        eyebrow="You asked · Adaptive · Notes + PYQ"
        question="Why does a rolling disc put exactly one-third of its kinetic energy into rotation?"
      />

      <button
        type="button"
        onClick={onOpenSources}
        className="mt-3 flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left text-meta text-ink-2 transition-colors duration-state hover:text-foreground"
      >
        <span>5 passages · 1 PYQ</span>
        <span className="inline-flex items-center gap-1 rounded-full border border-success/40 px-2 py-0.5 font-medium text-success">
          Match: Strong
        </span>
        <span className="text-success">✓ 2 of 5 checked</span>
        <span className="text-citation">Sources →</span>
      </button>

      <div className="md mt-4 font-serif text-body">
        <p className="border-l-2 border-highlight pl-3">
          For a uniform disc rolling without slipping, rotation carries
          exactly one-third of the total kinetic energy — translation carries
          the other two-thirds
          <CitationPill n={1} onOpen={onOpenSources} />.
        </p>
        <Tex
          display
          tex={String.raw`\boxed{\dfrac{K_{\mathrm{rot}}}{K_{\mathrm{total}}} = \dfrac{1}{3}}`}
        />
        <p>
          <strong>Principle.</strong> The total kinetic energy splits into
          translation of the centre of mass plus rotation about it. For the
          disc <Tex tex={String.raw`I_{\mathrm{cm}} = \tfrac{1}{2}mR^{2}`} />,
          and rolling without slipping ties the two motions together with{' '}
          <Tex tex={String.raw`v = \omega R`} />
          <CitationPill n={2} onOpen={onOpenSources} />.
        </p>
        <Tex
          display
          tex={String.raw`\begin{aligned} K &= \tfrac{1}{2}mv^{2} + \tfrac{1}{2}I_{\mathrm{cm}}\omega^{2} \\ &= \tfrac{1}{2}mv^{2} + \tfrac{1}{2}\left(\tfrac{1}{2}mR^{2}\right)\left(\tfrac{v}{R}\right)^{2} = \tfrac{3}{4}mv^{2} \end{aligned}`}
        />
        <p>
          So <Tex tex={String.raw`K_{\mathrm{rot}} = \tfrac{1}{4}mv^{2}`} />{' '}
          out of <Tex tex={String.raw`K = \tfrac{3}{4}mv^{2}`} /> — the 1:3
          split, with no step depending on the disc's size or speed.
        </p>
        <p className="rounded-lg border-l-2 border-border-strong bg-panel px-3 py-2 font-sans text-ui text-ink-2">
          <strong className="text-foreground">Pitfall.</strong> The split is
          not universal — it is set by{' '}
          <Tex tex={String.raw`I_{\mathrm{cm}}/mR^{2}`} />. A hoop splits 1:1
          and a solid sphere puts <Tex tex={String.raw`\tfrac{2}{7}`} /> of
          its energy into rotation. Quote 1:3 only for the disc.
        </p>
      </div>

      <AnswerActions />
    </article>
  )
}

