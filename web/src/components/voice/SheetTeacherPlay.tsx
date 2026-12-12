import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { toast } from '@/components/ui/sonner'
import { speakText, useVoiceEnabled } from '@/lib/tts'

export interface TeacherSegment {
  /** Exact words Neerja speaks; the caption shows the same words. */
  speech: string
  /** Element briefly highlighted while this segment starts. */
  targetId: string
}


/**
 * Concept Sheet teacher play: a small play button instead of Listen.
 * Neerja teaches segment by segment and the caption is exactly what
 * she says. The block being taught gets a brief soft highlight for
 * a moment only (Suyash, 2026-12-12: no red pointer in concept
 * notes, and never say "see the highlighted part" aloud).
 */
export function SheetTeacherPlay({ segments, label }: { segments: TeacherSegment[]; label: string }) {
  const voiceOn = useVoiceEnabled()
  const [playing, setPlaying] = useState(false)
  const [caption, setCaption] = useState('')
  const [step, setStep] = useState(0)
  const ctrl = useRef<AbortController | null>(null)
  const highlightTimer = useRef<number | null>(null)

  const stop = () => {
    ctrl.current?.abort()
    ctrl.current = null
    if (highlightTimer.current) window.clearTimeout(highlightTimer.current)
    highlightTimer.current = null
    setPlaying(false)
    setCaption('')
    document.querySelectorAll('.sheet-teacher-active').forEach((e) => e.classList.remove('sheet-teacher-active'))
  }
  useEffect(() => () => stop(), []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!voiceOn || !segments.length) return null

  const play = async () => {
    if (playing) return stop()
    const c = new AbortController()
    ctrl.current = c
    setPlaying(true)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    try {
      for (let i = 0; i < segments.length; i++) {
        if (c.signal.aborted) return
        const seg = segments[i]
        setStep(i + 1)
        const el = document.getElementById(seg.targetId) ?? document.querySelector<HTMLElement>(`[data-teacher-target="${seg.targetId}"]`)
        document.querySelectorAll('.sheet-teacher-active').forEach((e) => e.classList.remove('sheet-teacher-active'))
        el?.classList.add('sheet-teacher-active')
        el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
        // Brief highlight only: it fades while she keeps teaching.
        if (highlightTimer.current) window.clearTimeout(highlightTimer.current)
        highlightTimer.current = window.setTimeout(
          () => el?.classList.remove('sheet-teacher-active'), 1600)
        await speakText(seg.speech, c.signal, {
          onUnit: () => setCaption(seg.speech.replace(/\$[^$]+\$/g, 'the formula')),
        })
      }
      setCaption('That is the sheet. Now cover it and say it in your words.')
    } catch (err) {
      if (!c.signal.aborted) toast("Couldn't read this aloud", { description: err instanceof Error ? err.message : undefined })
    } finally {
      if (ctrl.current === c) stop()
    }
  }

  return (
    <>
      <style>{`.sheet-teacher-active{background:rgb(245 197 66/.16);outline:1px solid rgb(245 197 66/.45);outline-offset:4px;border-radius:12px;transition:background .28s ease,outline-color .28s ease}`}</style>
      <button
        type="button"
        onClick={() => void play()}
        aria-pressed={playing}
        aria-label={playing ? 'Stop teacher voice' : `Play teacher voice: ${label}`}
        title={playing ? 'Stop' : 'Play'}
        data-testid="sheet-teacher-play"
        className="inline-flex size-11 items-center justify-center rounded-full border border-border-interactive bg-raised text-foreground transition-colors duration-state hover:bg-panel"
      >
        {playing ? <Square className="size-4 text-red-500" aria-hidden /> : <Play className="ml-0.5 size-4" aria-hidden />}
      </button>
      {playing && caption && (
        <div role="status" aria-live="polite" data-testid="sheet-teacher-caption"
          className="fixed inset-x-3 bottom-3 z-[72] mx-auto max-w-xl rounded-2xl border border-border-strong bg-panel/95 px-4 py-3 shadow-overlay backdrop-blur-sm">
          <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">Teacher · {step} of {segments.length}</p>
          <p className="mt-0.5 font-serif text-[16px] leading-snug text-foreground">{caption}</p>
        </div>
      )}
    </>
  )
}
