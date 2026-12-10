import { useSyncExternalStore } from 'react'

/**
 * Missed Concept Cards — the student's study states.
 *
 * Every missed-concept card carries one student-set state (Quizrr's
 * Bookmarked · Memorised · Need Revision, adopted as presentation in
 * the notebook-mistakes study). The states are the student's own study
 * bookkeeping, so they live exactly where the Notebook's records live:
 * one envelope per account in localStorage, a signed-out scratch
 * scope, an in-memory fallback when storage is unavailable — the
 * `configureAccountNotebook` pattern, mirrored on purpose.
 *
 *   jeeguru:missed-concepts:v1:<accountId>   one envelope per account
 *   jeeguru:missed-concepts:v1:signed-out    the signed-out scratch one
 *
 * Device-local only: no cloud sync (the Notebook cloud-sync decision
 * governs this too — PHASE3-SPEC §8).
 */
export const MISSED_CARD_STATES_KEY_PREFIX = 'jeeguru:missed-concepts:v1:'
export const MISSED_CARD_STATES_SIGNED_OUT_SCOPE = 'signed-out'
export const MISSED_CARD_STATES_VERSION = 1 as const

export type MissedCardState = 'bookmarked' | 'memorised' | 'need-revision'

export const MISSED_CARD_STATES: readonly MissedCardState[] = [
  'bookmarked',
  'memorised',
  'need-revision',
]

interface Envelope {
  version: typeof MISSED_CARD_STATES_VERSION
  states: Record<string, MissedCardState>
}

let accountScope: string = MISSED_CARD_STATES_SIGNED_OUT_SCOPE
let cached: Record<string, MissedCardState> | undefined
const listeners = new Set<() => void>()
const memory = new Map<string, Record<string, MissedCardState>>()

function scopeKey(scope: string = accountScope): string {
  return `${MISSED_CARD_STATES_KEY_PREFIX}${scope}`
}

/** The storage key currently in use — exported so tests can assert scoping. */
export function missedCardStatesStorageKey(): string {
  return scopeKey()
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function emit() {
  for (const l of listeners) l()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Point the store at an account (or at the signed-out scratch scope
 * when the id is null). Called from the shell whenever the session
 * changes, exactly like the Notebook's configureAccountNotebook.
 */
export function configureMissedCardStates(accountId: string | null): void {
  const next =
    accountId && accountId.trim()
      ? accountId.trim()
      : MISSED_CARD_STATES_SIGNED_OUT_SCOPE
  if (next === accountScope && cached !== undefined) return
  accountScope = next
  cached = undefined
  emit()
}

function isState(value: unknown): value is MissedCardState {
  return (
    value === 'bookmarked' || value === 'memorised' || value === 'need-revision'
  )
}

function parseEnvelope(
  raw: string | null,
): Record<string, MissedCardState> | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Envelope
    if (value?.version !== MISSED_CARD_STATES_VERSION) return null
    if (!value.states || typeof value.states !== 'object') return null
    const out: Record<string, MissedCardState> = {}
    for (const [key, state] of Object.entries(value.states)) {
      if (typeof key === 'string' && key && isState(state)) out[key] = state
    }
    return out
  } catch {
    return null
  }
}

function readStates(): Record<string, MissedCardState> {
  if (cached) return cached
  let states: Record<string, MissedCardState> = {}
  const target = storage()
  if (target) {
    try {
      states = parseEnvelope(target.getItem(scopeKey())) ?? {}
    } catch {
      states = memory.get(scopeKey()) ?? {}
    }
  } else {
    states = memory.get(scopeKey()) ?? {}
  }
  cached = states
  return states
}

function writeStates(states: Record<string, MissedCardState>) {
  cached = states
  memory.set(scopeKey(), states)
  const target = storage()
  if (target) {
    try {
      const envelope: Envelope = {
        version: MISSED_CARD_STATES_VERSION,
        states,
      }
      target.setItem(scopeKey(), JSON.stringify(envelope))
    } catch {
      // Quota / private mode: the in-memory copy still holds the states.
    }
  }
  emit()
}

/** The full state map for the current account scope (defensive copy). */
export function missedCardStates(): Record<string, MissedCardState> {
  return { ...readStates() }
}

/**
 * Set a card's state, or clear it with null. Setting the state a card
 * already carries clears it (the toggle the grid and reader buttons
 * expect). Keys are MissedConcept keys from the derivation.
 */
export function setMissedCardState(
  conceptKey: string,
  state: MissedCardState | null,
): void {
  const current = readStates()
  const next = { ...current }
  if (state === null || current[conceptKey] === state) {
    delete next[conceptKey]
  } else {
    next[conceptKey] = state
  }
  writeStates(next)
}

/** Count cards (by key) per state — the grid's three counters. */
export function countMissedCardStates(
  conceptKeys: readonly string[],
): Record<MissedCardState, number> {
  const states = readStates()
  const counts: Record<MissedCardState, number> = {
    bookmarked: 0,
    memorised: 0,
    'need-revision': 0,
  }
  for (const key of conceptKeys) {
    const state = states[key]
    if (state) counts[state] += 1
  }
  return counts
}

export function useMissedCardStates(): Record<string, MissedCardState> {
  return useSyncExternalStore(subscribe, readStates, readStates)
}
