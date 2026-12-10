// web/src/components/voice/VoiceBar.tsx
import { ArrowUp, Square, Trash2 } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useMemo } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface VoiceBarProps {
  transcript: string
  interim: string
  seconds: number
  levels: number[] | null
  onDiscard: () => void
  onStop: () => void
  onSend: () => void
  sendDisabled?: boolean
}

const pressIcon =
  'transition-transform duration-[120ms] [transition-timing-function:var(--ease-out-expo)] active:scale-90 motion-reduce:transition-none motion-reduce:active:scale-100'

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

function Waveform({
  levels,
  reduceMotion,
}: {
  levels: number[] | null
  reduceMotion: boolean
}) {
  const bars = useMemo(() => {
    if (levels?.length) return levels.slice(-72).map((v) => Math.max(0.06, Math.min(1, v)))
    return Array.from({ length: 56 }, (_, i) => 0.22 + Math.sin(i * 0.62) * 0.12)
  }, [levels])

  return (
    <div
      aria-hidden
      className="flex h-10 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden px-2 text-ink-2"
    >
      {bars.map((level, i) => {
        const height = 6 + level * 28
        return (
          <motion.span
            key={`${bars.length}-${i}`}
            className="block w-[2px] flex-none rounded-full bg-current sm:w-[3px]"
            style={{ height }}
            animate={
              !levels && !reduceMotion
                ? { scaleY: [0.72, 1.18, 0.72] }
                : { scaleY: 1 }
            }
            transition={{
              duration: 1.4 + (i % 7) * 0.06,
              repeat: !levels && !reduceMotion ? Infinity : 0,
              ease: 'easeInOut',
              delay: (i % 9) * 0.035,
            }}
          />
        )
      })}
    </div>
  )
}

export function VoiceBar(props: VoiceBarProps) {
  const {
    transcript,
    interim,
    seconds,
    levels,
    onDiscard,
    onStop,
    onSend,
    sendDisabled,
  } = props
  const reduceMotion = Boolean(useReducedMotion())
  const hasText = transcript.trim().length > 0 || interim.trim().length > 0

  return (
    <motion.div
      layout={!reduceMotion}
      initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
      transition={{
        layout: { type: 'spring', stiffness: 300, damping: 32 },
        duration: reduceMotion ? 0 : 0.18,
        ease: [0.16, 1, 0.3, 1],
      }}
      data-testid="voice-bar"
      className="glass-surface glass-shape-bar relative rounded-[1.75rem]"
    >
      <span className="sr-only" role="status" aria-live="polite">
        Recording, speak now
      </span>

      <div
        aria-live="off"
        className={cn(
          'min-h-16 px-5 pt-4 pb-2 text-body leading-relaxed max-sm:px-4 max-sm:text-[15px]',
          hasText ? 'text-foreground' : 'text-ink-3',
        )}
      >
        {hasText ? (
          <>
            {transcript ? <span>{transcript}</span> : null}
            {transcript && interim ? <span> </span> : null}
            {interim ? <span className="text-ink-3">{interim}</span> : null}
          </>
        ) : (
          'Listening… speak now'
        )}
      </div>

      <div className="flex items-center gap-1 px-1.5 py-1.5 sm:gap-2 sm:px-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          onClick={onDiscard}
          aria-label="Discard recording"
          className={cn('size-10 flex-none rounded-full text-ink-2 max-sm:size-11', pressIcon)}
        >
          <Trash2 aria-hidden />
        </Button>

        <span className="min-w-12 flex-none text-center text-ui tabular-nums text-ink-3" aria-hidden>
          {formatTime(seconds)}
        </span>

        <Waveform levels={levels} reduceMotion={reduceMotion} />

        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          onClick={onStop}
          aria-label="Stop recording"
          className={cn(
            'size-10 flex-none rounded-full border border-border-strong bg-raised text-ink-2 max-sm:size-11',
            pressIcon,
          )}
        >
          <Square aria-hidden />
        </Button>

        <Button
          type="button"
          size="icon-lg"
          onClick={onSend}
          disabled={sendDisabled}
          aria-label="Send question"
          className={cn('size-11 flex-none rounded-full bg-send text-white hover:bg-send-hover disabled:bg-overlay disabled:text-ink-3 disabled:opacity-100', pressIcon)}
        >
          <ArrowUp className="size-5" strokeWidth={2.5} aria-hidden />
        </Button>
      </div>
    </motion.div>
  )
}
