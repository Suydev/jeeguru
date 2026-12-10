import { LogOut, UserRound } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { authClient, type AccountSession } from '@/lib/auth'

export interface AccountMenuProps {
  session: AccountSession
  onSignedOut?: () => void
}

/**
 * Account control (Apple rebuild OS-1): the kit's Liquid Glass menu
 * under jeeguru's shared dropdown adapter. It was a centred dialog;
 * an account control is a menu in Apple's language — it swells out
 * of its button as real glass, the signed-in facts sit at the top
 * as a quiet header block (not rows), and Log out is the one
 * destructive row. Same facts, same sign-out flow, same pending
 * state as the dialog had.
 */
export function AccountMenu({ session, onSignedOut }: AccountMenuProps) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)

  async function signOut() {
    setPending(true)
    try {
      await authClient.logout()
      setOpen(false)
      onSignedOut?.()
    } finally {
      setPending(false)
    }
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Account: ${session.account.name}`}
          />
        }
      >
        <UserRound />
        <span className="hidden max-w-28 truncate xl:inline">
          {session.account.name}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <div className="px-3 pt-2 pb-1">
          <p className="text-body leading-snug font-medium">
            {session.account.name}
          </p>
          <p className="mt-0.5 text-ui leading-snug text-ink-2">
            Cloud storage is on — your chats, settings and Doubt Deck are
            saved to this account.
          </p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={pending}
          onClick={signOut}
        >
          <LogOut aria-hidden />
          <span>{pending ? 'Logging out…' : 'Log out'}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
