import { useEffect, useState } from 'react'

import { fetchHealth } from '@/lib/api'

export interface CorpusStats {
  files: number
  pages: number
  diagrams: number
}

export type CorpusState =
  | { status: 'loading'; stats: null; llmConfigured: boolean | null }
  | { status: 'ready'; stats: CorpusStats; llmConfigured: boolean | null }
  | { status: 'unavailable'; stats: null; llmConfigured: boolean | null }

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0
}

/**
 * Real index counts from /api/health. The index is rebuilt whenever notes
 * are added, so these numbers are never hard-coded. A missing endpoint or
 * an unexpected body reports 'unavailable' and the caller renders nothing —
 * never a remembered or invented total.
 */
export function useCorpusStats(): CorpusState {
  const [state, setState] = useState<CorpusState>({
    status: 'loading',
    stats: null,
    llmConfigured: null,
  })

  useEffect(() => {
    const ctrl = new AbortController()

    void (async () => {
      try {
        const health = await fetchHealth(ctrl.signal)
        const index = health.index
        const llmConfigured =
          typeof health.llm?.configured === 'boolean'
            ? health.llm.configured
            : null

        if (
          !index ||
          !finite(index.files) ||
          !finite(index.pages) ||
          !finite(index.diagrams)
        ) {
          setState({ status: 'unavailable', stats: null, llmConfigured })
          return
        }

        setState({
          status: 'ready',
          stats: {
            files: index.files,
            pages: index.pages,
            diagrams: index.diagrams,
          },
          llmConfigured,
        })
      } catch {
        if (!ctrl.signal.aborted) {
          setState({ status: 'unavailable', stats: null, llmConfigured: null })
        }
      }
    })()

    return () => ctrl.abort()
  }, [])

  return state
}
