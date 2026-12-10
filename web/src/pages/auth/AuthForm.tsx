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
  )
}
