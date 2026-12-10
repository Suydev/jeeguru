import { useEffect, useRef, useState } from 'react'
import { Square, Volume2 } from 'lucide-react'
import { toast } from '@/components/ui/sonner'

import { Button } from '@/components/ui/button'
import { GlassReveal } from '@/components/liquid-glass/glass-layer'
import { prefetchSpeech, speakText, useVoiceEnabled } from '@/lib/tts'

/**
 * The shared Listen button: every small speaking surface (concept card,
 * concept sheet, page explanation, worked solution) renders this, so the
 * voice — module, pacing, maths, remembered on/off — is identical
 * everywhere. Renders nothing when the voice is switched off in Settings.
 *
 * At rest the button is the speaker icon alone; the word opens beside
 * the icon when the student reaches for it (hover, focus, or touch)
 * through the kit's GlassReveal — the icon stays, the word grows out of
 * nothing beside it, the kit's own motion for this. The accessible name
 * is always the label, whatever is showing.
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
  const [reached, setReached] = useState(false)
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
        aria-label={listening ? 'Stop' : label}
        title={label}
        onClick={() => void toggle()}
        onMouseEnter={() => setReached(true)}
        onMouseLeave={() => setReached(false)}
        onFocus={() => setReached(true)}
        onBlur={() => setReached(false)}
        onPointerDown={() => setReached(true)}
      >
        {listening ? (
          <>
            <Square data-icon="inline-start" /> Stop
          </>
        ) : (
          <GlassReveal word={label} shown={reached} keep>
            <Volume2 className="size-4" aria-hidden />
          </GlassReveal>
        )}
      </Button>
    </span>
  )
}
