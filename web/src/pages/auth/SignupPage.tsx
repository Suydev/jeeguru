import { AuthForm } from '@/pages/auth/AuthForm'
import { AuthLayout } from '@/pages/auth/AuthLayout'
import { authClient, type AuthResult } from '@/lib/auth'

export interface SignupPageProps {
  onSignedUp?: (result: AuthResult) => void
}

export function SignupPage({ onSignedUp }: SignupPageProps) {
  return (
    <AuthLayout
      title="Create your account"
      description="Your email and a password — that's all. No verification step: your account works the moment you create it."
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
        notice="Use an email you can open — it's how you get back in if you forget your password."
        onSubmit={(email, password) => authClient.signup(email, password)}
        onSuccess={onSignedUp}
      />
    </AuthLayout>
  )
}
