import { useEffect, useState } from 'react'

export interface CorpusStats {
  pdfs: number
  pages: number
  diagrams: number
}

type State =
  | { status: 'loading'; stats: null }
  | { status: 'ready'; stats: CorpusStats }
  | { status: 'unavailable'; stats: null }

function readNumber(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return value
    }
  }
  return null
}

/**
 * Real corpus counts from the backend. The index is rebuilt whenever notes
 * are added, so these numbers are never hard-coded in the UI. When the
 * endpoint is missing or malformed the hook reports `unavailable` and the
 * caller renders nothing — no invented totals.
 */
export function useCorpusStats(): State {
  const [state, setState] = useState<State>({ status: 'loading', stats: null })

  useEffect(() => {
    const ctrl = new AbortController()

    const run = async () => {
      try {
        const res = await fetch('/api/health', {
          signal: ctrl.signal,
          headers: { accept: 'application/json' },
        })
        if (!res.ok) {
          setState({ status: 'unavailable', stats: null })
          return
        }

        const raw = (await res.json()) as Record<string, unknown>
        const nested =
          raw.corpus && typeof raw.corpus === 'object'
            ? (raw.corpus as Record<string, unknown>)
            : raw.index && typeof raw.index === 'object'
              ? (raw.index as Record<string, unknown>)
              : raw

        const pdfs = readNumber(nested, ['pdfs', 'files', 'documents'])
        const pages = readNumber(nested, ['pages', 'page_count'])
        const diagrams = readNumber(nested, ['diagrams', 'figures'])

        if (pdfs === null || pages === null || diagrams === null) {
          setState({ status: 'unavailable', stats: null })
          return
        }

        setState({ status: 'ready', stats: { pdfs, pages, diagrams } })
      } catch {
        if (!ctrl.signal.aborted) {
          setState({ status: 'unavailable', stats: null })
        }
      }
    }

    void run()
    return () => ctrl.abort()
  }, [])

  return state
}
