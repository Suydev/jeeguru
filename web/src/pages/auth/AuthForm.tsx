import { useId, useState, type FormEvent } from 'react'

import { GlassButton } from '@/components/liquid-glass/glass-button'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { sweepFrom, sweepPage } from '@/components/liquid-glass/glass-sweep'
import { Label } from '@/components/ui/label'
import type { AuthResult } from '@/lib/auth'
import { pageMotionAllowed } from '@/lib/themeSweep'

/** The sweep's colours, back of the wake to its front: jeeguru's own
 *  indigo family (the kit's demo palette is not ours). */
const SWEEP_COLORS = ['#141c33', '#2f4bb3', '#7d92e8', '#dfe6ff'] as const


/** Google's four-colour G, drawn inline (no outside request). */
function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/>
    </svg>
  )
}

/** Continue with Google — a plain link into the server OAuth flow
 *  (/api/auth/google -> Supabase -> Google -> back with a session).
 *  Full-width, 48px tall, theme tokens only, so it sits quietly in
 *  Light, Dark and Premium alike. */
export function GoogleSignInButton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-border" />
        <span className="text-meta text-ink-3">or</span>
        <span className="h-px flex-1 bg-border" />
      </div>
      <a
        href="/api/auth/google"
        className="flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-border bg-panel px-4 text-ui font-medium text-foreground outline-none transition-transform duration-[120ms] hover:bg-panel/80 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]"
      >
        <GoogleMark />
        Continue with Google
      </a>
    </div>
  )
}

export interface AuthFormProps {
  submitLabel: string
  pendingLabel: string
  /** Called with the trimmed email and raw password; resolves to the attempt result. */
  onSubmit: (email: string, password: string) => Promise<AuthResult>
  onSuccess?: (result: AuthResult) => void
  /** Shown under the password field, e.g. the no-reset notice on login. */
  notice?: React.ReactNode
  autoCompletePassword: 'current-password' | 'new-password'
}

function retryHint(seconds?: number): string {
  if (!seconds || seconds <= 0) return 'Too many attempts. Try again shortly.'
  if (seconds < 90) return `Too many attempts. Try again in ${seconds}s.`
  const minutes = Math.ceil(seconds / 60)
  return `Too many attempts. Try again in ${minutes} min.`
}

export function AuthForm({
  submitLabel,
  pendingLabel,
  onSubmit,
  onSuccess,
  notice,
  autoCompletePassword,
}: AuthFormProps) {
  const emailId = useId()
  const passwordId = useId()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // Captured synchronously: after the await below, React has
    // finished dispatching and event.currentTarget is null.
    const form = event.currentTarget
    const trimmed = email.trim()
    if (!trimmed || !password) {
      setError('Enter your email and a password.')
      return
    }
    setPending(true)
    setError(null)
    try {
      const result = await onSubmit(trimmed, password)
      if (result.ok) {
        // OS-9: the sign-in moment is the kit's one named sweepPage
        // use — the page leans in from the pressed button and a wave
        // crosses as the app replaces the auth screen. The animation
        // tier (Smoother/Off) and reduced motion skip it, as does no
        // WebGL2/view-transitions: sweepPage returns false and the
        // success lands directly, the same end state.
        const button = form.querySelector<HTMLElement>(
          'button[type="submit"]',
        )
        const swept =
          button && pageMotionAllowed()
            ? sweepPage({
                ...sweepFrom(button, 'center'),
                colors: [...SWEEP_COLORS],
                work: Promise.resolve(),
                change: () => onSuccess?.(result),
              })
            : false
        if (!swept) onSuccess?.(result)
        return
      }
      setError(result.locked ? retryHint(result.retryAfterSeconds) : result.message ?? 'That did not work.')
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
    <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={emailId}>Email</Label>
        {/* OS-9: the kit's GlassInput — Clear glass with the expanding
            focus band and the clear droplet; on a failed check the
            field shakes (aria-invalid below). The visible Label stays
            (forms rule: a visible label, never placeholder-only). */}
        <GlassInput
          id={emailId}
          name="email"
          type="email"
          value={email}
          onValueChange={(value) => setEmail(value)}
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={254}
          required
          disabled={pending}
          size="lg"
          className="w-full"
          aria-invalid={error ? true : undefined}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={passwordId}>Password</Label>
        <GlassInput
          id={passwordId}
          name="password"
          type="password"
          value={password}
          onValueChange={(value) => setPassword(value)}
          autoComplete={autoCompletePassword}
          required
          disabled={pending}
          size="lg"
          className="w-full"
          clearable={false}
          aria-invalid={error ? true : undefined}
        />
        {notice ? (
          <p className="mt-1 text-meta text-ink-3">{notice}</p>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-ui text-error">
          {error}
        </p>
      ) : null}
      <GlassButton type="submit" size="lg" material="tinted" disabled={pending} className="mt-1 w-full bg-primary text-primary-foreground">
        {pending ? pendingLabel : submitLabel}
      </GlassButton>
    </form>
    <GoogleSignInButton />
    </div>
  )
}
