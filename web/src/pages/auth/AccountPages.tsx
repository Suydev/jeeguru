import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AuthLayout } from '@/pages/auth/AuthLayout'
import { authClient } from '@/lib/auth'

function EmailForm({ label, pendingLabel, onSubmit }: {
  label: string
  pendingLabel: string
  onSubmit: (email: string) => Promise<{ ok: boolean; message?: string }>
}) {
  const emailId = useId()
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!email.trim()) { setError('Enter your email.'); return }
    setPending(true); setError(null)
    try {
      const r = await onSubmit(email.trim())
      if (r.ok) setDone(r.message ?? 'Check your email.')
      else setError(r.message ?? 'That did not work. Try again.')
    } finally { setPending(false) }
  }
  if (done) return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-ui text-ink-2">{done}</p>
      <p className="text-meta text-ink-3">The link works once and expires soon. Check spam if it does not show up.</p>
    </div>
  )
  return (
    <form className="flex flex-col gap-4" onSubmit={handle} noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={emailId}>Email</Label>
        <Input id={emailId} name="email" type="email" value={email}
          onChange={(e) => setEmail(e.target.value)} autoComplete="email"
          autoCapitalize="none" spellCheck={false} required disabled={pending} className="h-11" />
      </div>
      {error ? <p role="alert" className="text-ui text-error">{error}</p> : null}
      <Button type="submit" size="lg" disabled={pending} className="mt-1 h-11 w-full">
        {pending ? pendingLabel : label}
      </Button>
    </form>
  )
}

export function MagicLinkPage() {
  return (
    <AuthLayout title="Sign in with a link"
      description="Enter your email. We will send a one-time sign-in link — no password needed."
      footer={<>Prefer a password? <a className="text-citation underline-offset-4 hover:underline" href="/login">Back to log in</a></>}>
      <EmailForm label="Email me a sign-in link" pendingLabel="Sending…"
        onSubmit={(email) => authClient.magicLink(email)} />
    </AuthLayout>
  )
}

function readHashToken(): { token: string | null; type: string | null; linkError: string | null } {
  if (typeof window === 'undefined') return { token: null, type: null, linkError: null }
  const p = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const token = p.get('access_token')
  if (token) return { token, type: p.get('type'), linkError: null }
  const d = p.get('error_description')
  return { token: null, type: p.get('type'), linkError: d ?? 'This page needs the link from your email.' }
}

function useScrubHash() {
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname)
  }, [])
}

/** Landing page for magic-link / confirm / change-email mail links. */
export function AuthCallbackPage() {
  const { token, linkError } = useMemo(readHashToken, [])
  useScrubHash()
  const started = useRef(false)
  const [state, setState] = useState<'working' | 'done' | 'error'>('working')
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => {
    if (!token || started.current) return
    started.current = true
    void authClient.tokenSession(token).then((r) => {
      if (r.ok) { setState('done'); window.location.assign('/') }
      else { setState('error'); setMessage(r.message ?? 'That link did not work.') }
    })
  }, [token])
  return (
    <AuthLayout title="Signing you in"
      description="One moment while we open your study workspace."
      footer={<a className="text-citation underline-offset-4 hover:underline" href="/login">Back to log in</a>}>
      {linkError || state === 'error' ? (
        <p role="alert" className="text-ui text-error">{message ?? linkError} Request a fresh link and use it soon.</p>
      ) : (
        <p role="status" className="text-ui text-ink-2">{state === 'done' ? 'Done — opening JEE Guru…' : 'Checking your link…'}</p>
      )}
    </AuthLayout>
  )
}

/** Invite link landing: set a password, then log in. */
export function InvitePage() {
  const passwordId = useId(); const confirmId = useId()
  const { token, linkError } = useMemo(readHashToken, [])
  useScrubHash()
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('')
  const [pending, setPending] = useState(false); const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token) return
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return }
    if (password !== confirm) { setError('The two passwords do not match.'); return }
    setPending(true); setError(null)
    try {
      const r = await authClient.resetPassword(token, password)
      if (r.ok) setDone(true); else setError(r.message ?? 'That did not work. Try again.')
    } finally { setPending(false) }
  }
  return (
    <AuthLayout title="Welcome to JEE Guru"
      description="You were invited. Pick a password and your study workspace is ready."
      footer={<>Already have an account? <a className="text-citation underline-offset-4 hover:underline" href="/login">Log in</a></>}>
      {done ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="text-ui text-ink-2">Your password is set.</p>
          <Button size="lg" className="h-11 w-full" onClick={() => window.location.assign('/login')}>Log in</Button>
        </div>
      ) : linkError ? (
        <p role="alert" className="text-ui text-error">{linkError} Ask for a fresh invite.</p>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={handle} noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={passwordId}>Password</Label>
            <Input id={passwordId} name="password" type="password" value={password}
              onChange={(e) => setPassword(e.target.value)} autoComplete="new-password"
              required disabled={pending} className="h-11" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={confirmId}>Type it again</Label>
            <Input id={confirmId} name="confirm-password" type="password" value={confirm}
              onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password"
              required disabled={pending} className="h-11" />
          </div>
          {error ? <p role="alert" className="text-ui text-error">{error}</p> : null}
          <Button type="submit" size="lg" disabled={pending} className="mt-1 h-11 w-full">
            {pending ? 'Setting…' : 'Set password'}
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
