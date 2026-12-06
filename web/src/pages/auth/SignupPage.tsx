import { AuthForm } from '@/pages/auth/AuthForm'
import { AuthLayout } from '@/pages/auth/AuthLayout'
import { authClient, NO_PASSWORD_RESET_COPY, type AuthResult } from '@/lib/auth'

export interface SignupPageProps {
  onSignedUp?: (result: AuthResult) => void
}

export function SignupPage({ onSignedUp }: SignupPageProps) {
  return (
    <AuthLayout
      title="Create your account"
      description="Pick a name and a password. Nothing else is asked. Names are unique, and capitals do not count: Asha and asha are the same name."
      footer={
        <>
          Already have an account?{' '}
          <a className="text-citation underline-offset-4 hover:underline" href="/login">
            Log in
          </a>
        </>
      }
    >
      <AuthForm
        submitLabel="Create account"
        pendingLabel="Creating account…"
        autoCompletePassword="new-password"
        notice={NO_PASSWORD_RESET_COPY}
        onSubmit={(name, password) => authClient.signup(name, password)}
        onSuccess={onSignedUp}
      />
    </AuthLayout>
  )
}
