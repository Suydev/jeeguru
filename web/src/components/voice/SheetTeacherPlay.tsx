import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { toast } from '@/components/ui/sonner'
import { speakText, useVoiceEnabled } from '@/lib/tts'

export interface TeacherSegment {
  /** Exact words Neerja speaks; the caption shows the same words. */
  speech: string
  /** Element the red pointer follows while this segment is spoken. */
  targetId: string
  /** figure = pointer circles the picture; line = pointer sweeps the text. */
  kind: 'line' | 'figure'
}

interface PointerBox { left: number; top: number; width: number; height: number }

/**
 * Concept Sheet teacher play (Suyash, 2026-12-11): a small play button
 * instead of Listen. Neerja teaches segment by segment — "see here",
 * "see the highlighted part", "you can refer to page 6", "see the
 * figure also" — the caption is exactly what she says, and a red
 * pointer ring sweeps the line being spoken / circles the figure,
 * locked to the audio clock (onUnitProgress), never a timer.
 */
export function SheetTeacherPlay({ segments, label }: { segments: TeacherSegment[]; label: string }) {
  const voiceOn = useVoiceEnabled()
  const [playing, setPlaying] = useState(false)
  const [caption, setCaption] = useState('')
  const [step, setStep] = useState(0)
  const [box, setBox] = useState<PointerBox | null>(null)
  const [dot, setDot] = useState<{ x: number; y: number } | null>(null)
  const ctrl = useRef<AbortController | null>(null)
  const raf = useRef(0)

  const stop = () => {
    ctrl.current?.abort()
    ctrl.current = null
    cancelAnimationFrame(raf.current)
    setPlaying(false)
    setCaption('')
    setBox(null)
    setDot(null)
    document.querySelectorAll('.sheet-teacher-active').forEach((e) => e.classList.remove('sheet-teacher-active'))
  }
  useEffect(() => () => stop(), []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!voiceOn || !segments.length) return null

  const place = (seg: TeacherSegment, fraction: number) => {
    const el = document.getElementById(seg.targetId) ?? document.querySelector<HTMLElement>(`[data-teacher-target="${seg.targetId}"]`)
    if (!el) return
    const r = el.getBoundingClientRect()
    const pad = seg.kind === 'figure' ? 6 : 8
    setBox({ left: r.left - pad, top: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 })
    if (seg.kind === 'figure') {
      // Circle the figure: dot travels the ellipse around it.
      const a = fraction * Math.PI * 2 - Math.PI / 2
      setDot({ x: r.left + r.width / 2 + Math.cos(a) * (r.width / 2 + pad), y: r.top + r.height / 2 + Math.sin(a) * (r.height / 2 + pad) })
    } else {
      // Sweep the line left to right, dropping a row as it wraps.
      const rows = Math.max(1, Math.round(r.height / 28))
      const row = Math.min(rows - 1, Math.floor(fraction * rows))
      const inRow = fraction * rows - row
      setDot({ x: r.left + inRow * r.width, y: r.top + ((row + 0.85) / rows) * r.height })
    }
  }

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
        // Let the scroll settle so the ring lands on the real place.
        await new Promise((r) => setTimeout(r, reduce ? 60 : 420))
        if (c.signal.aborted) return
        place(seg, 0)
        // Keep the ring glued while the page moves under it.
        let lastFraction = 0
        const glue = () => { if (!c.signal.aborted) { place(seg, lastFraction); raf.current = requestAnimationFrame(glue) } }
        glue()
        await speakText(seg.speech, c.signal, {
          onUnit: () => setCaption(seg.speech.replace(/\$[^$]+\$/g, 'the formula')),
          onUnitProgress: (_u, fraction) => { lastFraction = fraction; place(seg, fraction) },
        })
        cancelAnimationFrame(raf.current)
        place(seg, 1)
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
      <style>{`.sheet-teacher-active{outline:2px solid rgb(239 68 68/.55);outline-offset:6px;border-radius:12px}`}</style>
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
      {playing && box && (
        <div aria-hidden className="pointer-events-none fixed z-[70] rounded-2xl border-[3px] border-red-500/90 shadow-[0_0_0_3px_rgb(239_68_68/.18)] transition-[left,top,width,height] duration-150"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }} />
      )}
      {playing && dot && (
        <div aria-hidden className="pointer-events-none fixed z-[71] size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500 shadow-[0_0_10px_rgb(239_68_68/.9)]"
          style={{ left: dot.x, top: dot.y }} />
      )}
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
