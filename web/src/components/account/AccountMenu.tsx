import { LogOut, UserRound } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { authClient, type AccountSession } from '@/lib/auth'

export interface AccountMenuProps {
  session: AccountSession
  onSignedOut?: () => void
}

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
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="ghost" size="sm" aria-label={`Account: ${session.account.name}`} />
        }
      >
        <UserRound />
        <span className="hidden max-w-28 truncate lg:inline">{session.account.name}</span>
      </DialogTrigger>
      <DialogContent className="border-border-strong bg-overlay shadow-overlay sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Account</DialogTitle>
          <DialogDescription>
            Signed in as <span className="text-foreground">{session.account.name}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-ui">
          <div>
            <p className="font-medium text-foreground">Cloud storage is on</p>
            <p className="mt-1 text-ink-2">
              Your chats, settings and Doubt Deck are saved to this account.
            </p>
          </div>
          <Separator />
          <Button
            type="button"
            variant="outline"
            className="justify-start"
            onClick={signOut}
            disabled={pending}
          >
            <LogOut />
            {pending ? 'Logging out…' : 'Log out'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
