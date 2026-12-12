import {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
} from 'react'

import { authClient, useAuthSnapshot } from '@/lib/auth'
import {
  classifyRoute,
  guardDecision,
  resolveRoute,
} from '@/lib/routeGuard'
import { configureAccountDeck } from '@/lib/deckStore'
import { configureAccountChats } from '@/lib/chatStore'
import { lazyWithReload } from '@/lib/lazyWithReload'
import { configureDailyChallengeAccount } from '@/lib/dailyChallenge'
import { configureDrillStateAccount } from '@/lib/pyqDrillState'
import { configureAccountNotebook } from '@/lib/notebookStore'
import { configureMissedCardStates } from '@/lib/missedCardStates'
import { configureConceptCards } from '@/lib/conceptCardStore'
import { configureAccountProvider } from '@/lib/api'
import { FirstLoadData } from '@/components/shell/FirstLoadData'
import { FreeLimitBanner } from '@/components/shell/FreeLimitBanner'

const FixturePage = lazy(async () => {
  const m = await import('@/components/shell/FixturePage')
  return { default: m.FixturePage }
})

const WalkFixturePage = lazy(async () => {
  const m = await import('@/components/solution/WalkFixturePage')
  return { default: m.WalkFixturePage }
})

const DrillFixturePage = lazy(async () => {
  const m = await import('@/components/drill/DrillFixturePage')
  return { default: m.default }
})

const QisFixturePage = lazy(async () => {
  const m = await import('@/components/qis/QisFixturePage')
  return { default: m.QisFixturePage }
})

// TRACK-8 pages are route-level: lazy so the shell chunk does not carry
// the landing/auth UI for signed-in app use.
const LandingPage = lazyWithReload(async () => {
  const m = await import('@/pages/landing')
  return { default: m.LandingPage }
})

const AdminPage = lazy(async () => {
  const m = await import('@/pages/admin')
  return { default: m.AdminPage }
})

const LoginPage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.LoginPage }
})

const SignupPage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.SignupPage }
})

const ForgotPasswordPage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.ForgotPasswordPage }
})

const ResetPasswordPage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.ResetPasswordPage }
})

const MagicLinkPage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.MagicLinkPage }
})

const InvitePage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.InvitePage }
})

const AuthCallbackPage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.AuthCallbackPage }
})

const ClaimPage = lazy(async () => {
  const m = await import('@/pages/auth')
  return { default: m.ClaimPage }
})

const AuthenticatedApp = lazyWithReload(async () => {
  const m = await import('./AuthenticatedApp')
  return { default: m.AuthenticatedApp }
})

// The signed-out face of an app route is the landing page: start its chunk
// loading alongside the entry bundle instead of after the session check
// resolves, so the two waits overlap rather than add up.
if (
  typeof window !== 'undefined' &&
  classifyRoute(window.location.pathname, window.location.hash) === 'app'
) {
  void import('@/pages/landing')
}

/** Same splash AuthenticatedApp shows while it syncs: the shell chunk's
 * loading state matches what follows it, so nothing visually jumps. */
function ShellSplash() {
  return (
    <div className="flex h-dvh items-center justify-center bg-background">
      <img
        src="/icons/icon.svg"
        alt=""
        className="size-10 animate-pulse rounded-lg"
      />
    </div>
  )
}

function NeutralHold() {
  return <div className="h-dvh bg-background" aria-hidden="true" />
}

export default function App() {
  const snapshot = useAuthSnapshot()
  const pathname = typeof window === 'undefined' ? '/' : window.location.pathname
  const hash = typeof window === 'undefined' ? '' : window.location.hash
  const route = resolveRoute(pathname, hash)
  const routeClass = classifyRoute(pathname, hash)
  const decision = guardDecision(snapshot.status, routeClass)
  const redirectTo = typeof decision === 'object' && 'redirect' in decision
    ? decision.redirect
    : null

  const accountId =
    snapshot.status === 'signed-in' && snapshot.session
      ? snapshot.session.account.id
      : null

  useLayoutEffect(() => {
    configureAccountDeck(accountId)
    configureAccountChats(accountId)
    configureDailyChallengeAccount(accountId)
    configureDrillStateAccount(accountId)
    configureAccountNotebook(accountId)
    configureMissedCardStates(accountId)
    configureConceptCards(accountId)
    configureAccountProvider(accountId)
  }, [accountId])

  useEffect(() => {
    void authClient.refresh()
  }, [])

  useEffect(() => {
    if (redirectTo) window.location.assign(redirectTo)
  }, [redirectTo])

  if (decision === 'hold' || redirectTo) return <NeutralHold />
  if (typeof decision === 'object' && 'render' in decision) {
    return (
      <Suspense fallback={null}>
        <LandingPage />
      </Suspense>
    )
  }

  switch (route.id) {
    case 'walk-fixture':
      return (
        <Suspense fallback={null}>
          <WalkFixturePage />
        </Suspense>
      )
    case 'qis-fixture':
      return (
        <Suspense fallback={null}>
          <QisFixturePage />
        </Suspense>
      )
    case 'drill-fixture':
      return (
        <Suspense fallback={null}>
          <DrillFixturePage />
        </Suspense>
      )
    case 'fixture':
      return (
        <Suspense fallback={null}>
          <FixturePage />
        </Suspense>
      )
    case 'login':
      return (
        <Suspense fallback={null}>
          <LoginPage onSignedIn={() => window.location.assign('/')} />
        </Suspense>
      )
    case 'signup':
      return (
        <Suspense fallback={null}>
          <SignupPage onSignedUp={() => window.location.assign('/')} />
        </Suspense>
      )
    case 'forgot-password':
      return (
        <Suspense fallback={null}>
          <ForgotPasswordPage />
        </Suspense>
      )
    case 'reset-password':
      return (
        <Suspense fallback={null}>
          <ResetPasswordPage />
        </Suspense>
      )
    case 'magic-link':
      return (
        <Suspense fallback={null}>
          <MagicLinkPage />
        </Suspense>
      )
    case 'invite':
      return (
        <Suspense fallback={null}>
          <InvitePage />
        </Suspense>
      )
    case 'auth-callback':
      return (
        <Suspense fallback={null}>
          <AuthCallbackPage />
        </Suspense>
      )
    case 'claim':
      return (
        <Suspense fallback={null}>
          <ClaimPage onClaimed={() => window.location.assign('/')} />
        </Suspense>
      )
    case 'admin':
      return (
        <Suspense fallback={null}>
          <AdminPage />
        </Suspense>
      )
    case 'app':
      return (
        <>
          <Suspense fallback={<ShellSplash />}>
            <AuthenticatedApp accountId={accountId} />
          </Suspense>
          <FreeLimitBanner />
          <FirstLoadData />
        </>
      )
  }
}
