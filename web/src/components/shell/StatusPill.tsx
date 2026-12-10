import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

import { GlassLayer, GlassSwap } from '@/components/liquid-glass/glass-layer'
import { JG_BLUR, JG_OPTICS_PILL, JG_TINT } from '@/components/liquid-glass-jeeguru/preset'

/**
 * Glass status pill, docked in its own reserved band. While the teacher
 * works, this small capsule sits in a band of real layout space between
 * the thread and the composer (the band opens and closes with the pill),
 * carrying the jeeguru mark and a 3–4 word brief of the current real stage
 * (see lib/statusBrief — briefs come only from real backend stage events,
 * never timers).
 *
 * The band is in normal flow, so thread content can never pass beneath
 * the pill: the answer's last line stays fully readable while the stages
 * tick over — the pill used to float over the thread's bottom edge and
 * could cover the very line the student was waiting for.
 *
 * The glass is the liquid-glass kit's engine material (OS-4): a
 * GlassLayer at the calibrated pill preset refracts the thread behind
 * the capsule; the .glass-surface-strong class underneath is the
 * pre-glass / no-WebGL2 fallback look. When the stage changes, the new
 * brief arrives through the kit's GlassSwap — its letters resolve out
 * of a blur, the kit's own motion for a swapped word. It is
 * non-interactive: pointer-events-none, so it never takes a tap meant
 * for the thread.
 */
export function StatusPill({
  brief,
  inline = false,
}: {
  brief: string | null
  /** In-flow under the question (the loading state): no reserved band
   *  at the thread's foot, so the pill never strands far from the
   *  question it belongs to on a tall phone screen. */
  inline?: boolean
}) {
  const reduce = useReducedMotion() === true
  return (
    <div
      aria-live="polite"
      className={
        inline
          ? 'pointer-events-none relative z-40 mt-4 flex'
          : 'pointer-events-none relative z-40 flex-none'
      }
    >
      <AnimatePresence initial={false}>
        {brief && (
          <motion.div
            key="status-pill-band"
            initial={{ height: inline ? 'auto' : 0 }}
            animate={{ height: inline ? 'auto' : 48 }}
            exit={{ height: inline ? 'auto' : 0 }}
            transition={{
              duration: reduce ? 0.12 : 0.22,
              // Motion easing mirroring the app's --ease-out-expo token
              // (cubic-bezier(0.16, 1, 0.3, 1)) — the same settle curve
              // the dialogs use, so the band moves like the rest of the app.
              ease: [0.16, 1, 0.3, 1],
            }}
            className="overflow-hidden"
          >
            <div className={inline ? 'flex items-center' : 'flex h-12 items-center justify-center'}>
              <motion.div
                role="status"
                data-testid="status-pill"
                data-glass-host=""
                layout={!reduce}
                initial={
                  reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }
                }
                animate={
                  reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }
                }
                exit={
                  reduce ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.98 }
                }
                transition={{
                  duration: reduce ? 0.12 : 0.2,
                  // Same --ease-out-expo curve as the band itself.
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="glass-surface-strong relative flex h-9 max-w-[calc(100vw-2rem)] items-center gap-2 rounded-[999px] px-3.5 whitespace-nowrap"
              >
                <GlassLayer
                  optics={JG_OPTICS_PILL}
                  tint={JG_TINT}
                  blur={JG_BLUR}
                  swell={false}
                  pull={false}
                />
                <span
                  aria-hidden
                  className="size-1.5 flex-none rounded-[999px] bg-highlight"
                />
                <span className="flex-none text-ui font-semibold tracking-tight text-foreground">
                  JEE Guru
                </span>
                <span
                  aria-hidden
                  className="h-3.5 w-px flex-none bg-border-strong"
                />
                <span className="block min-w-0 truncate overflow-hidden text-ui text-ink-2">
                  <GlassSwap>{brief}</GlassSwap>
                </span>
              </motion.div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
