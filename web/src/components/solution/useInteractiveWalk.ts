import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  WalkUnsupportedError,
  fetchWalk,
  type WalkRequest,
} from '@/lib/walkApi'
import type { InteractiveSolutionWalkData } from './types'

export type WalkState =
  | { status: 'idle'; walk: null; error: null; walkKey: null }
  | { status: 'building'; walk: null; error: null; walkKey: string; stageMessage: string }
  | { status: 'ready'; walk: InteractiveSolutionWalkData; error: null; walkKey: string }
  | { status: 'unsupported'; walk: null; error: string; walkKey: string }
  | { status: 'failed'; walk: null; error: string; walkKey: string }

const walkCache = new Map<string, InteractiveSolutionWalkData>()
const pendingWalks = new Map<string, Promise<InteractiveSolutionWalkData>>()
/** Latest live stage sentence per in-flight walk key, so a panel that
 *  remounts mid-build shows the current stage, not the first one. */
const stageByKey = new Map<string, string>()
/** Stage listeners per key: the promise's onStatus is bound at first
 *  mount, so a panel that remounts mid-build (navigation, update)
 *  used to freeze on a stale stage forever — Planning for minutes,
 *  then nothing. Every mounted panel registers here and stage
 *  updates broadcast to all of them. */
const stageListeners = new Map<string, Set<(message: string) => void>>()

/** A short, stable VALUE key for question + answer + scope + attempt. */
export function walkRequestKey(req: WalkRequest | null): string | null {
  if (!req) return null
  const text = JSON.stringify([
    req.question.trim(),
    req.answer.trim(),
    req.scope,
    req.attempt?.markedAnswer ?? '',
    req.attempt?.correctAnswer ?? '',
    req.language ?? '',
  ])
  // FNV-1a with two seeds. The key is also safe for localStorage names.
  let a = 0x811c9dc5, b = 0x01000193 ^ text.length
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x5bd1e995)
  }
  return `w${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`
}

function keyed(walk: InteractiveSolutionWalkData, key: string): InteractiveSolutionWalkData {
  return walk.walkId === key ? walk : { ...walk, walkId: key }
}

function cachedState(key: string | null): WalkState {
  const walk = key ? walkCache.get(key) : undefined
  return walk && key
    ? { status: 'ready', walk, error: null, walkKey: key }
    : { status: 'idle', walk: null, error: null, walkKey: null }
}

/**
 * Fetches once per value key, including across panel remounts. An identity-only
 * request change cannot enter building or replace the player. In-flight work is
 * shared rather than aborted when the panel temporarily unmounts.
 */
export function useInteractiveWalk({ request, seed, enabled }: {
  request: WalkRequest | null
  seed?: InteractiveSolutionWalkData
  enabled: boolean
}) {
  const requestKey = useMemo(() => walkRequestKey(request), [request])
  const seedKey = seed ? requestKey ?? seed.walkId : null
  if (seed && seedKey && !walkCache.has(seedKey)) walkCache.set(seedKey, keyed(seed, seedKey))
  const [state, setState] = useState<WalkState>(() => cachedState(seedKey ?? requestKey))
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!seed || !seedKey) return
    const walk = keyed(seed, seedKey)
    walkCache.set(seedKey, walk)
    setState((old) => old.status === 'ready' && old.walkKey === seedKey
      ? old : { status: 'ready', walk, error: null, walkKey: seedKey })
  }, [seed, seedKey])

  useEffect(() => {
    if (!enabled || seed || !request || !requestKey) return
    const cached = walkCache.get(requestKey)
    if (cached) {
      setState((old) => old.status === 'ready' && old.walkKey === requestKey
        ? old : { status: 'ready', walk: cached, error: null, walkKey: requestKey })
      return
    }

    let active = true
    const onStage = (message: string) => {
      if (active) {
        setState((old) => old.status === 'building' && old.walkKey === requestKey
          ? { ...old, stageMessage: message } : old)
      }
    }
    let listeners = stageListeners.get(requestKey)
    if (!listeners) { listeners = new Set(); stageListeners.set(requestKey, listeners) }
    listeners.add(onStage)
    setState((old) => old.status === 'building' && old.walkKey === requestKey
      ? old : {
          status: 'building', walk: null, error: null, walkKey: requestKey,
          stageMessage: stageByKey.get(requestKey) ?? 'Seeing your question…',
        })
    let promise = pendingWalks.get(requestKey)
    if (!promise) {
      promise = fetchWalk(request, {
        onStatus: (message: string) => {
          stageByKey.set(requestKey, message)
          stageListeners.get(requestKey)?.forEach((fn) => fn(message))
        },
      }).then((walk) => {
        const value = keyed(walk, requestKey)
        walkCache.set(requestKey, value)
        pendingWalks.delete(requestKey)
        stageByKey.delete(requestKey)
        return value
      }, (error) => {
        pendingWalks.delete(requestKey)
        stageByKey.delete(requestKey)
        throw error
      })
      pendingWalks.set(requestKey, promise)
    }
    void promise.then((walk) => {
      if (active) setState({ status: 'ready', walk, error: null, walkKey: requestKey })
    }, (err: unknown) => {
      if (!active) return
      const message = err instanceof Error ? err.message : 'The walk could not be built.'
      setState(err instanceof WalkUnsupportedError
        ? { status: 'unsupported', walk: null, error: message, walkKey: requestKey }
        : { status: 'failed', walk: null, error: message, walkKey: requestKey })
    })
    return () => {
      active = false
      listeners.delete(onStage)
      if (!listeners.size) stageListeners.delete(requestKey)
    }
  }, [attempt, enabled, request, requestKey, seed])

  const retry = useCallback(() => {
    if (!requestKey || seed) return
    walkCache.delete(requestKey)
    pendingWalks.delete(requestKey)
    setAttempt((n) => n + 1)
  }, [requestKey, seed])

  return { ...state, retry }
}
