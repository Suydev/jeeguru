import { Suspense, lazy } from 'react'

import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { useAuthSnapshot } from '@/lib/auth'

// Lazy: the menu's dropdown primitive must not ride the shell chunk —
// it loads only for a signed-in session, behind the same placeholder.
const AccountMenu = lazy(async () => {
  const m = await import('@/components/account/AccountMenu')
  return { default: m.AccountMenu }
})

export interface AccountSlotProps {
  onSignedOut?: () => void
}

/**
 * Drop-in for the shell's account slot. Reads session state from auth.ts:
 * loading → quiet placeholder, signed-out → Log in link, signed-in → menu.
 */
export function AccountSlot({ onSignedOut }: AccountSlotProps) {
  const snapshot = useAuthSnapshot()

  if (snapshot.status === 'loading') {
    return <Skeleton className="h-7 w-16 rounded-md" aria-hidden="true" />
  }
  if (snapshot.status === 'signed-in' && snapshot.session) {
    return (
      <Suspense
        fallback={<Skeleton className="h-7 w-16 rounded-md" aria-hidden="true" />}
      >
        <AccountMenu session={snapshot.session} onSignedOut={onSignedOut} />
      </Suspense>
    )
  }
  return (
    <a
      href="/login"
      data-testid="account-login"
      className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'text-ink-2')}
    >
      Log in
    </a>
  )
}
