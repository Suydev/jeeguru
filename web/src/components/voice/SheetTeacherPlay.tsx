import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { toast } from '@/components/ui/sonner'
import { speakText, useVoiceEnabled } from '@/lib/tts'
import { HumanPointerCanvas, type PointerRect } from '@/lib/humanPointer'

export interface TeacherSegment {
  /** Exact words Neerja speaks; the caption shows the same words. */
  speech: string
  /** Element the red pointer follows while this segment is spoken. */
  targetId: string
  /** figure = pointer circles the picture; line = pointer sweeps the text. */
  kind: 'line' | 'figure'
}


/**
 * Concept Sheet teacher play (Suyash, 2026-12-11): a small play button
 * instead of Listen. Neerja teaches segment by segment — "see here",
 * "see the highlighted part", "you can refer to page 6", "see the
 * figure also" — the caption is exactly what she says, and a HUMAN
 * red pointer (lib/humanPointer.ts: wobbly hand circle, wavy
 * underline, pressure width, overshoot, then it vanishes) circles
 * the figure / underlines the line being spoken, its reveal locked
 * to the Neerja audio clock (onUnitProgress), never a timer.
 */
export function SheetTeacherPlay({ segments, label }: { segments: TeacherSegment[]; label: string }) {
  const voiceOn = useVoiceEnabled()
  const [playing, setPlaying] = useState(false)
  const [caption, setCaption] = useState('')
  const [step, setStep] = useState(0)
  const ctrl = useRef<AbortController | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const pointerRef = useRef<HumanPointerCanvas | null>(null)

  const stop = () => {
    ctrl.current?.abort()
    ctrl.current = null
    pointerRef.current?.clear()
    setPlaying(false)
    setCaption('')
    document.querySelectorAll('.sheet-teacher-active').forEach((e) => e.classList.remove('sheet-teacher-active'))
  }
  useEffect(() => () => stop(), []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!voiceOn || !segments.length) return null

  /** Canvas-local rect of the segment target. For a text line the
   *  hand underlines the row being spoken (rows estimated from the
   *  block height, row chosen by the voice fraction). */
  const targetRect = (seg: TeacherSegment, fraction: number): PointerRect | null => {
    const el = document.getElementById(seg.targetId) ?? document.querySelector<HTMLElement>(`[data-teacher-target="${seg.targetId}"]`)
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (seg.kind === 'figure') return { left: r.left, top: r.top, width: r.width, height: r.height }
    const rows = Math.max(1, Math.round(r.height / 28))
    const row = Math.min(rows - 1, Math.floor(fraction * rows))
    const rowH = r.height / rows
    return { left: r.left, top: r.top + row * rowH, width: r.width, height: rowH }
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
        // Let the scroll settle so the hand lands on the real place.
        await new Promise((r) => setTimeout(r, reduce ? 60 : 420))
        if (c.signal.aborted) return
        if (canvasRef.current && !pointerRef.current) pointerRef.current = new HumanPointerCanvas(canvasRef.current)
        let lastFraction = 0
        // Human gesture, voice-driven: circle the figure, underline
        // the spoken line. Rect re-read every frame (scroll glue).
        const gesture = pointerRef.current?.gesture(
          seg.kind === 'figure' ? 'circle' : 'underline',
          () => targetRect(seg, lastFraction),
          { voiceDriven: true, hold: 1500 },
        )
        await speakText(seg.speech, c.signal, {
          onUnit: () => setCaption(seg.speech.replace(/\$[^$]+\$/g, 'the formula')),
          onUnitProgress: (_u, fraction) => { lastFraction = fraction; gesture?.setProgress(fraction) },
        })
        gesture?.setProgress(1)
        gesture?.finish() // hold, then vanish like a teacher lifting the pen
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
      {playing && (
        <canvas ref={canvasRef} aria-hidden data-testid="sheet-teacher-pointer"
          className="pointer-events-none fixed inset-0 z-[70] h-full w-full" />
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
