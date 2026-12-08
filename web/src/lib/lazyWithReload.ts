import { lazy, type ComponentType } from 'react'

/**
 * Lazy chunks are content-hashed per build, so a tab left open across a
 * redeploy holds a shell whose chunk URLs no longer exist on the server.
 * The import then fails and, unrecovered, the surface it powers (page
 * viewer, Sources, drill, the app shell itself…) silently never opens
 * for that tab — the citation tap that "does nothing", or the app that
 * relaunches to home. On a failed import, reload once into the current
 * build; the sessionStorage stamp keeps a genuinely broken build from
 * looping the reload, and a second failure renders nothing (the old
 * behaviour) instead of crashing the tree.
 */
const CHUNK_RELOAD_KEY = 'jeerag:chunk-reload'

export function lazyWithReload<Props>(
  load: () => Promise<{ default: ComponentType<Props> }>,
) {
  return lazy(async () => {
    try {
      return await load()
    } catch {
      let last = 0
      try {
        last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0)
      } catch {
        // Storage unavailable (rare webview): treat as already reloaded.
        last = Date.now()
      }
      if (Date.now() - last > 60_000) {
        try {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
        } catch {
          // The reload below still applies; only the loop guard is lost.
        }
        window.location.reload()
        return new Promise<{ default: ComponentType<Props> }>(() => {})
      }
      return { default: () => null }
    }
  })
}
