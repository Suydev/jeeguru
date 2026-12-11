/**
 * Neerja sync — the one clock every spoken surface locks to.
 *
 * Suyash (2026-12-11): Microsoft's free Neerja voice only; latency is
 * acceptable, but everything must sync automatically in the browser.
 * So latency and offset are kept apart:
 *
 * - Latency = press/request → first sound (synthesis + network +
 *   buffering). It may be seconds. Nothing on screen may move during
 *   it: no caption change, no highlight, no pen stroke. The student
 *   sees the previous line, exactly as a teacher pausing to think.
 * - Offset = first sound → caption/highlight/pen reveal. This is the
 *   defect number: beyond ~300 ms per line it is a bug (walk-player
 *   quality bar). Reveal is fired from the audio element's own
 *   `playing` event, so offset is one frame by construction, and it
 *   is measured on every unit, not assumed.
 * - Inside a unit, pen/caption progress reads the audio element's
 *   currentTime/duration on animation frames — never a wall-clock
 *   timer, which drifts when buffering stalls or speed changes.
 *
 * Pure logic only (no React, no DOM beyond types) so it is unit
 * tested directly: web/tests/voice_sync_test.ts.
 */

/** Offset beyond this per line is a defect (walk-player quality bar). */
export const SYNC_BUDGET_MS = 300

export interface VoiceSyncSample {
  unitIndex: number
  /** Request → first sound. May be large; nothing reveals during it. */
  latencyMs: number
  /** First sound → caption/highlight/pen reveal. Must stay in budget. */
  offsetMs: number
  /** Clip length once known (0 when the browser never reported it). */
  durationMs: number
}

export function makeSyncSample(input: {
  unitIndex: number
  requestedAt: number
  playingAt: number
  revealedAt: number
  durationMs?: number
}): VoiceSyncSample {
  return {
    unitIndex: input.unitIndex,
    latencyMs: Math.max(0, Math.round(input.playingAt - input.requestedAt)),
    offsetMs: Math.max(0, Math.round(input.revealedAt - input.playingAt)),
    durationMs: Math.max(0, Math.round(input.durationMs ?? 0)),
  }
}

export function withinSyncBudget(sample: VoiceSyncSample): boolean {
  return sample.offsetMs <= SYNC_BUDGET_MS
}

/** Pen/caption progress inside one clip, from the audio clock itself.
 *  Unknown or zero duration → 0 (never guess a position). */
export function progressFraction(currentMs: number, durationMs: number): number {
  if (!Number.isFinite(currentMs) || !Number.isFinite(durationMs) || durationMs <= 0) return 0
  return Math.min(1, Math.max(0, currentMs / durationMs))
}

/** Which caption word group the voice is on, from audio progress.
 *  Groups are [start, end] word-index spans in spoken order; progress
 *  is spread by word count, the same proportion the board pen uses.
 *  Returns -1 before the voice starts (nothing lit during latency). */
export function captionGroupAt(
  groups: ReadonlyArray<{ a: number; b: number }>,
  fraction: number,
  started: boolean,
): number {
  if (!started || !groups.length) return -1
  const totalWords = groups[groups.length - 1].b + 1
  if (totalWords <= 0) return -1
  const word = Math.min(totalWords - 1, Math.floor(progressFraction(fraction, 1) * totalWords))
  for (let i = 0; i < groups.length; i++) {
    if (word >= groups[i].a && word <= groups[i].b) return i
  }
  return groups.length - 1
}
