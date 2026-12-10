import { useId, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AuthLayout } from '@/pages/auth/AuthLayout'
import { authClient, type AuthResult } from '@/lib/auth'

export interface ClaimPageProps {
  onClaimed?: (result: AuthResult) => void
}

/** One-time step for accounts created before email login: prove the old
 * name + password, attach an email, pick the password used from now on.
 * The account itself — and every chat in it — stays exactly the same. */
export function ClaimPage({ onClaimed }: ClaimPageProps) {
  const nameId = useId()
  const oldPasswordId = useId()
  const emailId = useId()
  const newPasswordId = useId()
  const [name, setName] = useState('')
  const [oldPassword, setOldPassword] = useState('')
  const [email, setEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!name.trim() || !oldPassword || !email.trim() || !newPassword) {
      setError('Fill in all four boxes.')
      return
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.')
      return
    }
    setPending(true)
    setError(null)
    try {
      const result = await authClient.claim(
        name.trim(),
        oldPassword,
        email.trim(),
        newPassword,
      )
      if (result.ok) {
        onClaimed?.(result)
        return
      }
      setError(result.message ?? 'That did not work.')
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthLayout
      title="Welcome back — one quick step"
      description="JEE Guru logins now use email. Prove this is your account with your old name and password, then add your email. Your chats and Doubt Deck stay exactly as they are."
      footer={
        <>
          Already set up?{' '}
          <a className="text-citation underline-offset-4 hover:underline" href="/login">
            Log in with your email
          </a>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={nameId}>Your old login name</Label>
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
          <Label htmlFor={oldPasswordId}>Your old password</Label>
          <Input
            id={oldPasswordId}
            name="old-password"
            type="password"
            value={oldPassword}
            onChange={(event) => setOldPassword(event.target.value)}
            autoComplete="current-password"
            required
            disabled={pending}
            className="h-11"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={emailId}>Your email</Label>
          <Input
            id={emailId}
            name="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            required
            disabled={pending}
            className="h-11"
          />
          <p className="mt-1 text-meta text-ink-3">
            Use an email you can open — it's how you get back in if you
            forget your password.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={newPasswordId}>New password for email login</Label>
          <Input
            id={newPasswordId}
            name="new-password"
            type="password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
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
          {pending ? 'Setting up…' : 'Set up email login'}
        </Button>
      </form>
    </AuthLayout>
  )
}
