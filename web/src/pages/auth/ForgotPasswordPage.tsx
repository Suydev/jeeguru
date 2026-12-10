import { useId, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AuthLayout } from '@/pages/auth/AuthLayout'
import { authClient } from '@/lib/auth'

export function ForgotPasswordPage() {
  const emailId = useId()
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [sentMessage, setSentMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!email.trim()) {
      setError('Enter your email.')
      return
    }
    setPending(true)
    setError(null)
    try {
      const result = await authClient.forgotPassword(email.trim())
      if (result.ok) {
        setSentMessage(
          result.message ??
            'If that email has a JEE Guru account, a password reset link is on its way.',
        )
      } else {
        setError(result.message ?? 'That did not work. Try again.')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthLayout
      title="Reset your password"
      description="Enter the email on your account. We'll email you a link to set a new password."
      footer={
        <>
          Remembered it?{' '}
          <a className="text-citation underline-offset-4 hover:underline" href="/login">
            Back to log in
          </a>
        </>
      }
    >
      {sentMessage ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="text-ui text-ink-2">
            {sentMessage}
          </p>
          <p className="text-meta text-ink-3">
            The link works once and expires in about an hour. Check your spam
            folder if it doesn't show up.
          </p>
        </div>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={emailId}>Email</Label>
            <Input
              id={emailId}
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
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
            {pending ? 'Sending…' : 'Email me a reset link'}
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
