import { useState } from 'react'
import {
  FileDown,
  FolderOpen,
  MessageSquareText,
  MoreHorizontal,
  Trash2,
} from 'lucide-react'
import { cn } from 'cn'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog'
import { GlassSlideToConfirm } from '@/components/liquid-glass/glass-slide-to-confirm'
import type { ChatSummary } from '@/lib/chatStore'

const rtf = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto' })

function relative(ts: number): string {
  const diff = ts - Date.now()
  const mins = Math.round(diff / 60000)
  if (Math.abs(mins) < 60) return rtf.format(mins, 'minute')
  const hours = Math.round(mins / 60)
  if (Math.abs(hours) < 24) return rtf.format(hours, 'hour')
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 30) return rtf.format(days, 'day')
  return new Date(ts).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export interface PastChatsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  chats: ChatSummary[]
  activeId: string
  evictedCount: number
  storageAvailable: boolean
  onOpenChat: (id: string) => void
  onDeleteChat: (id: string) => void
  /** Addendum 3 — writes the chat as a PDF file to the device. */
  onDownloadChat: (id: string) => void
  onClearAll: () => void
}

/**
 * Real archived chats, read from this device's store. There is no preview
 * state and no skeleton: an empty store says it is empty.
 */
export function PastChatsSheet({
  open,
  onOpenChange,
  chats,
  activeId,
  evictedCount,
  storageAvailable,
  onOpenChat,
  onDeleteChat,
  onDownloadChat,
  onClearAll,
}: PastChatsSheetProps) {
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const confirmDeleteChat =
    chats.find((chat) => chat.id === confirmDelete) ?? null

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setConfirmClear(false)
          setConfirmDelete(null)
        }
        onOpenChange(next)
      }}
    >
      <SheetContent side="right" className="data-[side=right]:w-[86vw] sm:max-w-sm">
        <SheetHeader>
          <SheetTitle>Past chats</SheetTitle>
          <SheetDescription>
            {chats.length === 0
              ? 'Saved to your account, and kept on this device too.'
              : `${chats.length} ${chats.length === 1 ? 'chat' : 'chats'} · saved to your account.`}
          </SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
          {!storageAvailable && (
            <p className="mb-3 rounded-lg border border-border-strong bg-raised px-3 py-2 text-meta text-ink-2">
              This browser is blocking local storage, so chats cannot be saved.
              Private browsing usually causes this.
            </p>
          )}

          {evictedCount > 0 && (
            <p className="mb-3 rounded-lg border border-border bg-raised px-3 py-2 text-meta text-ink-2">
              {evictedCount} older {evictedCount === 1 ? 'chat was' : 'chats were'}{' '}
              removed to free space on this device.
            </p>
          )}

          {chats.length === 0 ? (
            <p className="text-ui text-ink-2">
              No chats saved yet. Ask a question and this chat is kept here —
              title, date and length — and reopens exactly as you left it.
            </p>
          ) : (
            <ul className="scroll-edge-soft -mx-1 min-h-0 flex-1 space-y-1 overflow-y-auto px-1">
              {chats.map((chat) => {
                const isActive = chat.id === activeId
                return (
                  <li key={chat.id}>
                    <div
                      className={cn(
                        'group flex items-start gap-2 rounded-lg border px-3 py-2.5 transition-colors duration-state',
                        isActive
                          ? 'border-border-strong bg-raised'
                          : 'border-border bg-panel hover:border-border-strong hover:bg-raised',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onOpenChat(chat.id)
                          onOpenChange(false)
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="flex items-center gap-1.5">
                          <MessageSquareText className="size-3.5 shrink-0 text-ink-3" />
                          <span className="truncate text-ui">{chat.title}</span>
                        </span>
                        <span className="mt-1 block text-meta text-ink-3">
                          {relative(chat.updatedAt)} ·{' '}
                          {chat.exchangeCount}{' '}
                          {chat.exchangeCount === 1 ? 'question' : 'questions'} ·{' '}
                          {chat.settingsLabel}
                          {isActive && ' · open now'}
                        </span>
                      </button>

                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon"
                              className="-my-1.5 -mr-1.5 size-11 shrink-0 text-ink-3"
                              aria-label={`Options for chat: ${chat.title}`}
                              data-testid="chat-options"
                            />
                          }
                        >
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          <DropdownMenuItem
                            disabled={isActive}
                            onClick={() => {
                              onOpenChat(chat.id)
                              onOpenChange(false)
                            }}
                          >
                            <FolderOpen />
                            {isActive ? 'Already open' : 'Open'}
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => onDownloadChat(chat.id)}>
                            <FileDown />
                            Download as PDF
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => setConfirmDelete(chat.id)}
                          >
                            <Trash2 />
                            Delete this chat
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          {chats.length > 0 && (
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
              {confirmClear ? (
                <>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setConfirmClear(false)}
                  >
                    Cancel
                  </Button>
                  <GlassSlideToConfirm
                    size="sm"
                    className="min-w-0 flex-1"
                    fillClassName="bg-destructive text-white"
                    successLabel="Deleted"
                    onConfirm={() => {
                      onClearAll()
                      setConfirmClear(false)
                    }}
                  >
                    {`Slide to delete all ${chats.length} ${chats.length === 1 ? 'chat' : 'chats'}`}
                  </GlassSlideToConfirm>
                </>
              ) : (
                <>
                  <span className="text-meta text-ink-3">
                    Stored in this browser
                  </span>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="text-ink-2"
                    onClick={() => setConfirmClear(true)}
                  >
                    Clear all
                  </Button>
                </>
              )}
            </div>
          )}
        </div>

        <GlassDialog
          alert
          open={confirmDeleteChat !== null}
          onOpenChange={(next) => {
            if (!next) setConfirmDelete(null)
          }}
        >
          <GlassDialogContent>
            <GlassDialogTitle>Delete this chat?</GlassDialogTitle>
            <GlassDialogDescription>
              {confirmDeleteChat
                ? `“${confirmDeleteChat.title}” will be deleted from this device.`
                : 'This chat will be deleted from this device.'}
            </GlassDialogDescription>
            <GlassDialogFooter>
              <GlassDialogClose>Cancel</GlassDialogClose>
              <GlassDialogClose
                variant="destructive"
                onClick={() => {
                  if (confirmDeleteChat) onDeleteChat(confirmDeleteChat.id)
                }}
              >
                Delete this chat
              </GlassDialogClose>
            </GlassDialogFooter>
          </GlassDialogContent>
        </GlassDialog>
      </SheetContent>
    </Sheet>
  )
}
