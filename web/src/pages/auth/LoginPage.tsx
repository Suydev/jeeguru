import { AuthForm } from '@/pages/auth/AuthForm'
import { AuthLayout } from '@/pages/auth/AuthLayout'
import { authClient, type AuthResult } from '@/lib/auth'

export interface LoginPageProps {
  onSignedIn?: (result: AuthResult) => void
}

const GOOGLE_MESSAGES: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled. You can try again, or log in with your email.',
  failed: 'Google sign-in did not work. Try again, or log in with your email.',
  unavailable: 'Google sign-in is unavailable right now. Log in with your email instead.',
  exists: 'An account with this email already exists. Log in with your password instead.',
  busy: 'Too many accounts created from this network. Try again later.',
}

export function LoginPage({ onSignedIn }: LoginPageProps) {
  const googleMessage =
    GOOGLE_MESSAGES[new URLSearchParams(window.location.search).get('google') ?? '']
  return (
    <AuthLayout
      title="Welcome back"
      description="Sign in with your email to your study workspace."
      footer={
        <>
          New to JEE Guru?{' '}
          <a className="text-citation underline-offset-4 hover:underline" href="/signup">
            Create an account
          </a>
        </>
      }
    >
      {googleMessage ? (
        <p role="alert" className="mb-4 text-ui text-error">
          {googleMessage}
        </p>
      ) : null}
      <AuthForm
        submitLabel="Log in"
        pendingLabel="Logging in…"
        autoCompletePassword="current-password"
        onSubmit={(email, password) => authClient.login(email, password)}
        onSuccess={onSignedIn}
      />
      <div className="mt-5 flex flex-col gap-2 text-center text-ui text-ink-2">
        <a
          className="text-citation underline-offset-4 hover:underline"
          href="/forgot-password"
        >
          Forgot your password?
        </a>
        <a
          className="text-citation underline-offset-4 hover:underline"
          href="/magic-link"
        >
          Email me a sign-in link instead
        </a>
        <a
          className="text-citation underline-offset-4 hover:underline"
          href="/claim"
        >
          Old account with a name login? Set up email login
        </a>
      </div>
    </AuthLayout>
  )
}
