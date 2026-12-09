import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

/**
 * Floating glass status pill. While the teacher works, this small capsule
 * floats above the composer carrying the jeerag mark and a 3–4 word brief
 * of the current real stage (see lib/statusBrief — briefs come only from
 * real backend stage events, never timers).
 *
 * The glass follows Apple's floating-material rule, in jeerag's tokens:
 * a tinted surface colour (var(--bg-2)) at partial opacity plus a
 * backdrop blur, so thread content scrolling behind it refracts through
 * the pill while the solid text-1 label on top stays readable over any
 * background — text, diagrams, either theme. It is non-interactive:
 * pointer-events-none, so it never takes a tap meant for the thread.
 */
export function StatusPill({ brief }: { brief: string | null }) {
  const reduce = useReducedMotion() === true
  return (
    <div
      aria-live="polite"
      className="pointer-events-none relative z-40 h-0 flex-none"
    >
      <AnimatePresence>
        {brief && (
          <motion.div
            key="status-pill"
            role="status"
            data-testid="status-pill"
            layout={!reduce}
            initial={
              reduce
                ? { opacity: 0, x: '-50%' }
                : { opacity: 0, x: '-50%', y: 6, scale: 0.97 }
            }
            animate={
              reduce
                ? { opacity: 1, x: '-50%' }
                : { opacity: 1, x: '-50%', y: 0, scale: 1 }
            }
            exit={
              reduce
                ? { opacity: 0, x: '-50%' }
                : { opacity: 0, x: '-50%', y: 4, scale: 0.98 }
            }
            transition={{
              duration: reduce ? 0.12 : 0.2,
              // Motion easing mirroring the app's --ease-out-expo token
              // (cubic-bezier(0.16, 1, 0.3, 1)) — the same settle curve
              // the dialogs use, so the pill moves like the rest of the app.
              ease: [0.16, 1, 0.3, 1],
            }}
            className="absolute bottom-3 left-1/2 flex h-9 max-w-[calc(100vw-2rem)] items-center gap-2 rounded-[999px] border border-border-strong px-3.5 whitespace-nowrap shadow-[var(--overlay-shadow)] backdrop-blur-md"
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--bg-2) 72%, transparent)',
            }}
          >
            <span
              aria-hidden
              className="size-1.5 flex-none rounded-[999px] bg-highlight"
            />
            <span className="flex-none text-ui font-semibold tracking-tight text-foreground">
              jeerag
            </span>
            <span aria-hidden className="h-3.5 w-px flex-none bg-border-strong" />
            <span className="block min-w-0 overflow-hidden">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={brief}
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 5 }}
                  animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: -5 }}
                  transition={{
                    duration: reduce ? 0.1 : 0.16,
                    // Same --ease-out-expo curve as the pill itself.
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  className="flex items-center"
                >
                  <span className="truncate text-ui text-ink-2">{brief}</span>
                </motion.span>
              </AnimatePresence>
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
