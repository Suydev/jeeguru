import { AuthForm } from '@/pages/auth/AuthForm'
import { AuthLayout } from '@/pages/auth/AuthLayout'
import { authClient, type AuthResult } from '@/lib/auth'

export interface LoginPageProps {
  onSignedIn?: (result: AuthResult) => void
}

export function LoginPage({ onSignedIn }: LoginPageProps) {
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
          href="/claim"
        >
          Old account with a name login? Set up email login
        </a>
      </div>
    </AuthLayout>
  )
}
