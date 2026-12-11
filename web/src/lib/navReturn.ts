/**
 * Navigation return stack (Suyash, 2026-12-11): persistence.
 *
 * A student in a PYQ drill taps Get concept, reads the concept
 * page, presses back — and must land back in the SAME drill, same
 * question, never home. Every jump between surfaces (drill ->
 * concept, concept -> drill/attempt, drill -> walk/chat) pushes
 * the place being left onto this stack; back/close pops it and
 * restores that exact place. Only an empty stack means home.
 *
 * Pure logic, no React: the shell (AuthenticatedApp) owns the
 * places and the restoring; this file owns stack discipline —
 * bounded depth, no duplicate consecutive places, pop returns
 * the most recent place first.
 */

export type ReturnPlace =
  | {
      kind: 'drill'
      /** Chapter drill meta (serialisable), if a chapter drill. */
      drillChapter: Record<string, unknown> | null
      /** Attempt session (qids + position), if an attempt. */
      attemptSession: {
        qids: string[]
        startIndex?: number
        title: string
        uniqueSet?: boolean
        autoStartTimer?: boolean
      } | null
    }
  | {
      kind: 'concept'
      target: {
        bankChapter?: string
        bankSubject?: string
        topicHint?: string | null
        file?: string
      } | null
      chapter: string | null
    }

/** Deep enough for drill -> concept -> attempt -> concept chains,
 *  shallow enough that a stuck stack can never trap the student. */
export const MAX_RETURN_DEPTH = 8

function samePlace(a: ReturnPlace, b: ReturnPlace): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Push the place being left. Returns a NEW stack (never mutates).
 *  A place with nothing to restore (empty drill, empty concept)
 *  is not pushed — back from there really is home. */
export function pushReturnPlace(
  stack: readonly ReturnPlace[],
  place: ReturnPlace,
): ReturnPlace[] {
  if (place.kind === 'drill' && !place.drillChapter && !place.attemptSession) {
    return [...stack]
  }
  const top = stack[stack.length - 1]
  if (top && samePlace(top, place)) return [...stack]
  const next = [...stack, place]
  return next.length > MAX_RETURN_DEPTH
    ? next.slice(next.length - MAX_RETURN_DEPTH)
    : next
}

/** Pop the place back should restore. `place: null` = stack empty,
 *  back really means home/chat. */
export function popReturnPlace(stack: readonly ReturnPlace[]): {
  place: ReturnPlace | null
  stack: ReturnPlace[]
} {
  if (stack.length === 0) return { place: null, stack: [] }
  return {
    place: stack[stack.length - 1],
    stack: stack.slice(0, -1),
  }
}

/** The place back WOULD restore, without popping. */
export function peekReturnPlace(
  stack: readonly ReturnPlace[],
): ReturnPlace | null {
  return stack.length > 0 ? stack[stack.length - 1] : null
}
