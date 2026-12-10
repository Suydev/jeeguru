import { useEffect, useId, useMemo, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AuthLayout } from '@/pages/auth/AuthLayout'
import { authClient } from '@/lib/auth'

/** The recovery email link lands here with the access token in the URL
 * fragment (#access_token=…&type=recovery). An expired or used link
 * arrives with #error=…&error_description=… instead. */
function readLinkState(): { token: string | null; linkError: string | null } {
  if (typeof window === 'undefined') return { token: null, linkError: null }
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const token = params.get('access_token')
  if (token) return { token, linkError: null }
  const description = params.get('error_description')
  if (description) return { token: null, linkError: description }
  return {
    token: null,
    linkError: 'This page needs the link from your reset email.',
  }
}

export function ResetPasswordPage() {
  const passwordId = useId()
  const confirmId = useId()
  const { token, linkError } = useMemo(readLinkState, [])
  // Scrub the one-time token from the address bar as soon as it is
  // read into memory — it must not sit in history, a copied link or
  // a screenshot while the student types (audit part C).
  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [])
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token) return
    if (password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setError('The two passwords do not match.')
      return
    }
    setPending(true)
    setError(null)
    try {
      const result = await authClient.resetPassword(token, password)
      if (result.ok) {
        setDone(true)
        // The token has done its job; scrub it from the address bar.
        window.history.replaceState(null, '', window.location.pathname)
      } else {
        setError(result.message ?? 'That did not work. Try again.')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthLayout
      title="Set a new password"
      description="Pick a new password for your JEE Guru account."
      footer={
        <>
          Need a fresh link?{' '}
          <a
            className="text-citation underline-offset-4 hover:underline"
            href="/forgot-password"
          >
            Request another reset
          </a>
        </>
      }
    >
      {done ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="text-ui text-ink-2">
            Your password has been set.
          </p>
          <Button
            size="lg"
            className="h-11 w-full"
            onClick={() => window.location.assign('/login')}
          >
            Log in with your new password
          </Button>
        </div>
      ) : linkError ? (
        <p role="alert" className="text-ui text-error">
          {linkError} Request a new link and use it soon — links expire in
          about an hour and work only once.
        </p>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={passwordId}>New password</Label>
            <Input
              id={passwordId}
              name="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              required
              disabled={pending}
              className="h-11"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={confirmId}>Type it again</Label>
            <Input
              id={confirmId}
              name="confirm-password"
              type="password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="new-password"
              required
              disabled={pending}
              className="h-11"
            />
          </div>
          {error ? (
            <p role="alert" className="text-ui text-error">
              {error}
            </p>
          ) : null}
          <Button type="submit" size="lg" disabled={pending} className="mt-1 h-11 w-full">
            {pending ? 'Setting…' : 'Set new password'}
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
