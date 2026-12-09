import { useEffect, useRef, useState } from 'react'
import { Square, Volume2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { prefetchSpeech, speakText, useVoiceEnabled } from '@/lib/tts'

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
  const wrapRef = useRef<HTMLSpanElement | null>(null)

  useEffect(() => () => ctrl.current?.abort(), [])

  // Prefetch on visible (voice study L5): a Listen button on screen for a
  // static text (sheet, card, solution) warms its first spoken unit in
  // the background once the page settles, so the press starts instantly.
  useEffect(() => {
    const el = wrapRef.current
    if (!el || !voiceOn) return
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        try {
          const value = typeof text === 'function' ? text() : text
          if (value.trim()) prefetchSpeech(value)
        } catch {
          /* a text that cannot resolve yet warms nothing */
        }
      },
      { threshold: 0.25 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [text, voiceOn])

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
    <span ref={wrapRef} className="inline-flex">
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
    </span>
  )
}
