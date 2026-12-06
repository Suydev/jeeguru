import { AuthForm } from '@/pages/auth/AuthForm'
import { AuthLayout } from '@/pages/auth/AuthLayout'
import { authClient, NO_PASSWORD_RESET_COPY, type AuthResult } from '@/lib/auth'

export interface LoginPageProps {
  onSignedIn?: (result: AuthResult) => void
}

export function LoginPage({ onSignedIn }: LoginPageProps) {
  return (
    <AuthLayout
      title="Welcome back"
      description="Sign in to your study workspace."
      footer={
        <>
          New to jeerag?{' '}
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
        notice={NO_PASSWORD_RESET_COPY}
        onSubmit={(name, password) => authClient.login(name, password)}
        onSuccess={onSignedIn}
      />
    </AuthLayout>
  )
}
