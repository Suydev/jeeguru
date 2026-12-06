import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

const POINTS = [
  {
    title: 'Answers from the notes',
    body: "Every answer is written from Ambarish Sir's notes, and says so when the notes do not cover the question.",
  },
  {
    title: 'Evidence you can check',
    body: 'Each claim cites its page. Open the page and the diagram beside the answer and verify it yourself.',
  },
  {
    title: 'Practice that remembers',
    body: 'Previous-year questions, step-by-step solutions and a Doubt Deck for the mistakes worth revisiting.',
  },
]

/**
 * Public landing route (`/`). Static: no session read, no API call, so it
 * renders the same for a visitor with or without an account.
 */
export function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex h-[52px] flex-none items-center justify-between border-b border-border bg-panel px-4">
        <span className="flex items-center gap-2.5 text-ui font-semibold tracking-tight">
          <img src="/icons/icon.svg" alt="" className="size-7 rounded-md" />
          jeerag
        </span>
        <a
          href="/login"
          data-testid="landing-login"
          className={cn(buttonVariants({ variant: 'ghost', size: 'lg' }))}
        >
          Log in
        </a>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-4 py-12">
        <section className="flex flex-col gap-4">
          <p className="text-meta font-medium uppercase tracking-wide text-ink-3">
            JEE study workspace
          </p>
          <h1 className="font-serif text-display font-semibold tracking-[-0.02em]">
            Study from Ambarish Sir&apos;s notes, with the evidence on every answer.
          </h1>
          <p className="max-w-xl text-body text-ink-2">
            Ask a physics, chemistry or maths question. jeerag searches the notes,
            answers from what they say, and shows you the page it came from.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <a
              href="/signup"
              data-testid="landing-signup"
              className={cn(buttonVariants({ size: 'lg' }), 'px-4')}
            >
              Create an account
            </a>
            <a
              href="/login"
              className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'px-4')}
            >
              I already have one
            </a>
          </div>
          <p className="text-meta text-ink-3">
            A name and a password is all it takes. Your chats and Doubt Deck follow you
            to any device.
          </p>
        </section>

        <section className="grid gap-3 sm:grid-cols-3" aria-label="What jeerag does">
          {POINTS.map((point) => (
            <Card
              key={point.title}
              size="sm"
              className="rounded-lg border border-border bg-panel shadow-none ring-0"
            >
              <CardHeader>
                <CardTitle className="text-ui font-semibold">{point.title}</CardTitle>
              </CardHeader>
              <CardContent className="text-ui text-ink-2">{point.body}</CardContent>
            </Card>
          ))}
        </section>
      </main>

      <footer className="border-t border-border px-4 py-4 text-center text-meta text-ink-3">
        jeerag is built on Ambarish Sir&apos;s notes. Answers point to their sources so you can check them.
      </footer>
    </div>
  )
}
