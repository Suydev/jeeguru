import { useCallback, useEffect, useRef, useState } from 'react'

import type { ExchangeData } from '@/lib/exchange'
import {
  chatAccountScope,
  clearChats,
  deleteChat as removeChat,
  listChats,
  makeChatId,
  persistableExchanges,
  readChat,
  subscribeChats,
  titleFor,
  writeChat,
  type ChatSummary,
  type StoredChat,
} from '@/lib/chatStore'

const SAVE_DEBOUNCE_MS = 700

export interface ChatStore {
  chats: ChatSummary[]
  activeId: string
  /** chats evicted by storage pressure since mount — surfaced, not hidden */
  evictedCount: number
  storageAvailable: boolean
  /** debounced autosave of the live chat */
  remember: (exchanges: ExchangeData[]) => void
  /** flush immediately, e.g. before starting a new chat */
  flush: (exchanges: ExchangeData[]) => void
  startNewChat: (exchanges: ExchangeData[]) => void
  openChat: (id: string) => StoredChat | null
  deleteChat: (id: string) => void
  clearAll: () => void
  refresh: () => void
}

export function useChatStore(): ChatStore {
  const [chats, setChats] = useState<ChatSummary[]>(() => listChats())
  const [activeId, setActiveId] = useState<string>(() => makeChatId())
  const [evictedCount, setEvictedCount] = useState(0)
  const [storageAvailable, setStorageAvailable] = useState(true)

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const createdAt = useRef<number>(Date.now())
  const pending = useRef<ExchangeData[] | null>(null)
  const scopeRef = useRef<string | null>(chatAccountScope())

  const refresh = useCallback(() => setChats(listChats()), [])

  // The list is a live view of the store, not a mount-time snapshot:
  // a sign-in sync landing after the shell mounted (slow network), a
  // delete applied from another device, or a write from another tab
  // must refresh it without a reload or a local save.
  useEffect(() => {
    return subscribeChats(() => {
      const scope = chatAccountScope()
      if (scope !== scopeRef.current) {
        // The account changed under this mounted store. Every real
        // sign-in reloads the page, so this cannot happen today — but
        // if one ever did, the old account's pending autosave must
        // never land in the new account's store, and the active id
        // must not point at a chat the new account cannot see.
        scopeRef.current = scope
        if (timer.current) {
          clearTimeout(timer.current)
          timer.current = null
        }
        pending.current = null
        createdAt.current = Date.now()
        setActiveId(makeChatId())
      }
      setChats(listChats())
    })
  }, [])

  const commit = useCallback(
    (exchanges: ExchangeData[], id: string) => {
      const persistable = persistableExchanges(exchanges)
      if (persistable.length === 0) return

      const last = persistable[persistable.length - 1]
      const chat: StoredChat = {
        id,
        title: titleFor(persistable),
        createdAt: createdAt.current,
        updatedAt: Date.now(),
        exchangeCount: persistable.length,
        settingsLabel: `${last.modeLabel} · ${last.scopeLabel}`,
        exchanges: persistable,
      }

      const result = writeChat(chat)
      if (result.ok) {
        if (result.evicted > 0) setEvictedCount((n) => n + result.evicted)
        setStorageAvailable(true)
      } else {
        setStorageAvailable(result.reason !== 'unavailable')
      }
      setChats(listChats())
    },
    [],
  )

  const remember = useCallback(
    (exchanges: ExchangeData[]) => {
      pending.current = exchanges
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        timer.current = null
        const snapshot = pending.current
        pending.current = null
        if (snapshot) commit(snapshot, activeId)
      }, SAVE_DEBOUNCE_MS)
    },
    [activeId, commit],
  )

  const flush = useCallback(
    (exchanges: ExchangeData[]) => {
      if (timer.current) {
        clearTimeout(timer.current)
        timer.current = null
      }
      pending.current = null
      commit(exchanges, activeId)
    },
    [activeId, commit],
  )

  const startNewChat = useCallback(
    (exchanges: ExchangeData[]) => {
      flush(exchanges)
      createdAt.current = Date.now()
      setActiveId(makeChatId())
    },
    [flush],
  )

  const openChat = useCallback(
    (id: string) => {
      // Flush the chat being left first: its autosave is debounced,
      // and dropping the pending snapshot would lose its latest
      // exchanges (startNewChat flushes for the same reason).
      if (timer.current) {
        clearTimeout(timer.current)
        timer.current = null
      }
      if (pending.current) {
        const snapshot = pending.current
        pending.current = null
        commit(snapshot, activeId)
      }
      const chat = readChat(id)
      if (!chat) {
        setChats(listChats())
        return null
      }
      createdAt.current = chat.createdAt
      setActiveId(chat.id)
      return chat
    },
    [activeId, commit],
  )

  const deleteChat = useCallback((id: string) => {
    removeChat(id)
    setChats(listChats())
  }, [])

  const clearAll = useCallback(() => {
    clearChats()
    setChats([])
    setEvictedCount(0)
  }, [])

  // Last-chance save when the tab is hidden or closed.
  useEffect(() => {
    const save = () => {
      if (!pending.current) return
      const snapshot = pending.current
      pending.current = null
      if (timer.current) {
        clearTimeout(timer.current)
        timer.current = null
      }
      commit(snapshot, activeId)
    }

    const onHide = () => {
      if (document.visibilityState === 'hidden') save()
    }

    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [activeId, commit])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  return {
    chats,
    activeId,
    evictedCount,
    storageAvailable,
    remember,
    flush,
    startNewChat,
    openChat,
    deleteChat,
    clearAll,
    refresh,
  }
}
