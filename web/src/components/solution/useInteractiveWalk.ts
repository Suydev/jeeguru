import { useCallback, useEffect, useRef, useState } from 'react'

import {
  WalkUnsupportedError,
  fetchWalk,
  type WalkRequest,
} from '@/lib/walkApi'
import type { InteractiveSolutionWalkData } from './types'

export type WalkState =
  | { status: 'idle'; walk: null; error: null }
  | { status: 'building'; walk: null; error: null }
  | { status: 'ready'; walk: InteractiveSolutionWalkData; error: null }
  | { status: 'unsupported'; walk: null; error: string }
  | { status: 'failed'; walk: null; error: string }

/**
 * Requests one walk and reports exactly what happened. There is no cached
 * optimism and no skeleton walk: until the server returns real steps the
 * board is not rendered at all.
 *
 * `seed` lets a walk already attached to an exchange (restored from a
 * saved chat, say) skip the request entirely.
 */
export function useInteractiveWalk({
  request,
  seed,
  enabled,
}: {
  request: WalkRequest | null
  seed?: InteractiveSolutionWalkData
  enabled: boolean
}) {
  const [state, setState] = useState<WalkState>(
    seed
      ? { status: 'ready', walk: seed, error: null }
      : { status: 'idle', walk: null, error: null },
  )
  const [attempt, setAttempt] = useState(0)
  const ctrlRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (seed) {
      setState({ status: 'ready', walk: seed, error: null })
    }
  }, [seed])

  useEffect(() => {
    if (seed || !enabled || !request) return

    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    setState({ status: 'building', walk: null, error: null })

    void fetchWalk(request, ctrl.signal)
      .then((walk) => {
        if (ctrl.signal.aborted) return
        setState({ status: 'ready', walk, error: null })
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return
        const message =
          err instanceof Error ? err.message : 'The walk could not be built.'
        setState(
          err instanceof WalkUnsupportedError
            ? { status: 'unsupported', walk: null, error: message }
            : { status: 'failed', walk: null, error: message },
        )
      })

    return () => ctrl.abort()
    // `attempt` re-runs the effect on retry.
  }, [enabled, request, seed, attempt])

  useEffect(() => () => ctrlRef.current?.abort(), [])

  const retry = useCallback(() => {
    if (seed) return
    setAttempt((n) => n + 1)
  }, [seed])

  return { ...state, retry }
}
