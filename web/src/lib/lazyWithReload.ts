import { createElement, lazy, type ComponentType } from 'react'

import {
  UPDATE_GUARD_KEY,
  reloadGuardAllows,
  requestReloadForStaleChunk,
} from './appUpdate'
import { recordAppError } from './errorLog'

/**
 * Lazy chunks are content-hashed per build, so a tab left open across a
 * redeploy holds a shell whose chunk URLs no longer exist on the server.
 * The import then fails and, unrecovered, the surface it powers (page
 * viewer, Sources, drill, the app shell itself…) silently never opens
 * for that tab — the citation tap that "does nothing", or the app that
 * relaunches to home. On a failed import the app updates itself through
 * the same safe path as a service-worker update (lib/appUpdate): the
 * reload waits for an idle moment instead of landing mid-answer, and
 * the shared sessionStorage stamp keeps a genuinely broken build from
 * looping — a second failure shows a friendly line instead of nothing.
 */

function ChunkLoadError() {
  return createElement(
    'div',
    {
      className:
        'flex min-h-40 items-center justify-center p-6 text-center text-ui text-muted-foreground',
      role: 'alert',
    },
    'This part of JEE Guru could not load. Check your connection, then close and reopen the app.',
  )
}

export function lazyWithReload<Props>(
  load: () => Promise<{ default: ComponentType<Props> }>,
) {
  return lazy(async () => {
    try {
      return await load()
    } catch (error) {
      // The failure is recorded before the reload path takes over, so
      // the error log keeps the trace even when the reload succeeds
      // and the student never sees anything wrong. Repeats fold into
      // one row (recordAppError), so a build that breaks many chunks
      // at once still costs one entry.
      recordAppError(
        'App update',
        'chunk',
        error instanceof Error ? error.message : 'A part of the app failed to load',
      )
      let last = 0
      try {
        last = Number(sessionStorage.getItem(UPDATE_GUARD_KEY) ?? 0)
      } catch {
        // Storage unavailable (rare webview): treat as already reloaded.
        last = Date.now()
      }
      if (reloadGuardAllows(last, Date.now())) {
        requestReloadForStaleChunk()
        return new Promise<{ default: ComponentType<Props> }>(() => {})
      }
      return { default: ChunkLoadError as ComponentType<Props> }
    }
  })
}
