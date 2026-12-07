import { useId, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { AuthResult } from '@/lib/auth'

export interface AuthFormProps {
  submitLabel: string
  pendingLabel: string
  /** Called with the trimmed name and raw password; resolves to the attempt result. */
  onSubmit: (name: string, password: string) => Promise<AuthResult>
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
  const nameId = useId()
  const passwordId = useId()
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || !password) {
      setError('Enter a name and a password.')
      return
    }
    setPending(true)
    setError(null)
    try {
      const result = await onSubmit(trimmed, password)
      if (result.ok) {
        onSuccess?.(result)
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
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          name="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={40}
          required
          disabled={pending}
          className="h-11"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={passwordId}>Password</Label>
        <Input
          id={passwordId}
          name="password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete={autoCompletePassword}
          required
          disabled={pending}
          className="h-11"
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
      <Button type="submit" size="lg" disabled={pending} className="mt-1 h-11 w-full">
        {pending ? pendingLabel : submitLabel}
      </Button>
    </form>
  )
}
