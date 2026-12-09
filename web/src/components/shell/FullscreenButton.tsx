import { Maximize, Minimize } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'

/**
 * Fullscreen toggle for the whole app (Suyash, 2026-12-09): the standard
 * Fullscreen API on the document element, icon following the real state
 * via `fullscreenchange` (Esc / system gestures included). Browsers with
 * no element-fullscreen support (iPhone Safari) never render the button —
 * a dead control is worse than none.
 */
export function FullscreenButton() {
  const [supported] = useState(
    () =>
      typeof document !== 'undefined' &&
      typeof document.documentElement.requestFullscreen === 'function' &&
      document.fullscreenEnabled !== false,
  )
  const [active, setActive] = useState(false)

  useEffect(() => {
    if (!supported) return
    const sync = () => setActive(Boolean(document.fullscreenElement))
    sync()
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [supported])

  if (!supported) return null

  const toggle = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined)
    } else {
      // A denied request (an iframe without the permission, a browser
      // policy) fails quietly — the button simply does not take effect.
      void document.documentElement.requestFullscreen().catch(() => undefined)
    }
  }

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={toggle}
      aria-label={active ? 'Exit fullscreen' : 'Enter fullscreen'}
      aria-pressed={active}
      className="text-ink-2"
      data-testid="fullscreen-toggle"
    >
      {active ? <Minimize /> : <Maximize />}
    </Button>
  )
}
