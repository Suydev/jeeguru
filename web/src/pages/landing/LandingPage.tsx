import { GlassButton } from '@/components/liquid-glass/glass-button'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const POINTS = [
  { title: 'Concept Sheets that solve PYQs', body: 'Whole notes + every PYQ, one chapter at a time. Core, formulas with conditions, patterns, traps and bonus — dummy-tested sheet-only.' },
  { title: 'GuruRank Tiny v6, on your phone', body: 'Our own 5.2 MB search model picks the right notes page, similar PYQs and sheet topics. 792/1000 on a fresh test. No waiting on a server.' },
  { title: 'Teacher that cites the page', body: 'Ask Physics, Chemistry or Maths. Answers come from the notes, cite the page and diagram, and say plainly when notes have a gap.' },
  { title: 'Drills, not test fear', body: 'Chapter PYQ drills with instant solutions, your time per question, and a Doubt Deck that remembers every mistake worth revisiting.' },
  { title: 'Walk-through, voice leading', body: 'Solutions written on a board step by step, Neerja voice in sync, your-turn questions, and detours that return to the exact line.' },
  { title: 'Scroll, revise, remember', body: 'Slow Scroll Reels, Saved Concepts with remembered marking, Guru Studio artefacts and search across notes, PYQs, sheets and chats.' },
]

/** Highlighter stroke: the product's one accent, used as a pen mark, not a fill. */
const MARK =
  'box-decoration-clone bg-[linear-gradient(transparent_60%,color-mix(in_oklab,var(--highlight)_38%,transparent)_60%,color-mix(in_oklab,var(--highlight)_38%,transparent)_92%,transparent_92%)] px-0.5'

/**
 * Public landing route (`/`). Static: no session read, no API call, so it
 * renders the same for a visitor with or without an account.
 */
export function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex h-[52px] flex-none items-center border-b border-border bg-panel">
        <div className="mx-auto flex w-full max-w-[800px] items-center justify-between px-4 sm:px-6">
          <a
            href="/"
            aria-label="JEE Guru home"
            className="flex min-h-11 items-center gap-2 rounded-sm text-ui font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
            JEE Guru
          </a>
          <a
            href="/login"
            data-testid="landing-login"
            className={cn(buttonVariants({ variant: 'ghost', size: 'lg' }), 'h-11')}
          >
            Log in
          </a>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[800px] flex-1 flex-col justify-center gap-12 px-4 py-16 sm:px-6 sm:py-20">
        <section className="flex flex-col gap-5">
          <p className="text-meta font-medium uppercase tracking-[0.08em] text-ink-2">
            January is close · JEE Main & Advanced 2027 · Free
          </p>
          <h1 className="max-w-[22ch] text-balance font-serif text-display font-semibold tracking-[-0.02em] sm:text-[2.25rem] sm:leading-[1.12]">
            Mock marks stuck?{' '}
            <span className={MARK}>Fix the wrong list first.</span>
          </h1>
          <p className="max-w-[60ch] text-pretty text-body text-ink-2">
            Stop starting new chapters. JEE Guru finds your weak concepts from real PYQs,
            teaches them from the best notes with page proof, then drills you till they stick.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {/* OS-9: the primary CTA is the kit's GlassButton (tinted
                with the app's primary colour — the one tinted element
                on the page, per Apple's primary-only tint rule). It
                swells on hover and grows on press on the kit's own
                springs; the anchor inside keeps the real link. */}
            <GlassButton asChild size="lg" material="tinted" className="bg-primary text-primary-foreground">
              <a href="/signup" data-testid="landing-signup">
                Start free — fix my weak topics
              </a>
            </GlassButton>
            <a
              href="/login"
              className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'h-11 px-4')}
            >
              I already have one
            </a>
          </div>
          <p className="text-meta text-ink-3">
            An email and a password is all it takes. Your chats and Doubt Deck follow you
            to any device.
          </p>
        </section>

        <section aria-label="What JEE Guru does">
          <ol className="grid gap-x-8 gap-y-6 border-t border-border pt-6 sm:grid-cols-2">
            {POINTS.map((point, index) => (
              <li key={point.title} className="flex flex-col gap-2">
                <span
                  aria-hidden="true"
                  className="font-mono text-meta tabular-nums text-highlight"
                >
                  {String(index + 1).padStart(2, '0')}
                </span>
                <h2 className="text-ui font-semibold text-foreground">{point.title}</h2>
                <p className="text-ui text-ink-2">{point.body}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer className="border-t border-border">
        <p className="mx-auto max-w-[800px] px-4 py-4 text-center text-meta text-ink-3 sm:px-6">
          JEE Guru — a study workspace for JEE Main and Advanced.{' '}
          <a
            href="/privacy"
            className="underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Privacy
          </a>
        </p>
      </footer>
    </div>
  )
}
