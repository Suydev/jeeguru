import { useEffect, useRef, useState } from 'react'
import { Square, Volume2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { speakText, useVoiceEnabled } from '@/lib/tts'

/**
 * The shared Listen button: every small speaking surface (concept card,
 * concept sheet, page explanation, worked solution) renders this, so the
 * voice — module, pacing, maths, remembered on/off — is identical
 * everywhere. Renders nothing when the voice is switched off in Settings.
 */
export function ListenButton({
  text,
  label = 'Listen',
  className,
}: {
  /** Speakable source text (markdown is fine — the server linearises it),
   * or a function returning it, resolved at click time. */
  text: string | (() => string)
  label?: string
  className?: string
}) {
  const voiceOn = useVoiceEnabled()
  const [listening, setListening] = useState(false)
  const ctrl = useRef<AbortController | null>(null)

  useEffect(() => () => ctrl.current?.abort(), [])

  if (!voiceOn) return null

  const toggle = async () => {
    if (listening) {
      ctrl.current?.abort()
      ctrl.current = null
      setListening(false)
      return
    }
    const value = typeof text === 'function' ? text() : text
    if (!value.trim()) return
    const c = new AbortController()
    ctrl.current = c
    setListening(true)
    try {
      await speakText(value, c.signal)
    } catch (err) {
      if (!c.signal.aborted) {
        toast("Couldn't read this aloud", {
          description: err instanceof Error ? err.message : undefined,
        })
      }
    } finally {
      if (ctrl.current === c) {
        ctrl.current = null
        setListening(false)
      }
    }
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      className={listening ? `text-highlight ${className ?? ''}` : `text-ink-2 ${className ?? ''}`}
      aria-pressed={listening}
      onClick={() => void toggle()}
    >
      {listening ? (
        <>
          <Square data-icon="inline-start" /> Stop
        </>
      ) : (
        <>
          <Volume2 data-icon="inline-start" /> {label}
        </>
      )}
    </Button>
  )
}
