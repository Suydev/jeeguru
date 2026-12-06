import { useSyncExternalStore } from 'react'

import type { DiagramRef } from '@/lib/api'
import type { ExchangeData } from '@/lib/exchange'
import type {
  DeckCard,
  DeckSnapshot,
  SaveCardInput,
  SaveResult,
} from '@/lib/deckTypes'

/**
 * Doubt Deck store — the one save/review contract every surface calls.
 *
 * Card content lives server-side (/api/cards, SM-2 in jeerag/review.py).
 * The only thing kept on this device is a registry of source-key → card
 * id, so a repeat save does not create a duplicate (the backend has no
 * dedupe). Without localStorage the registry is in-memory: best-effort
 * dedupe, never a blocked save.
 */

export const QUESTION_CAP = 500
export const ANSWER_CAP = 4000
export const PYQ_STEM_CAP = 300
export const PYQ_NO_SOLUTION =
  'Work this from your notes — see the solution sidebar.'

const REGISTRY_KEY = 'jeerag.deck.saved.v1'
const memoryRegistry = new Map<string, number>()

let cachedSnapshot: DeckSnapshot | undefined
let dueCount: number | undefined
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

function setSnapshot(snapshot: DeckSnapshot): DeckSnapshot {
  cachedSnapshot = snapshot
  if (dueCount !== snapshot.stats.due_today) {
    dueCount = snapshot.stats.due_today
  }
  emit()
  return snapshot
}

/* ————— registry ————— */

function storage(): Storage | null {
  try {
    const s = window.localStorage
    const probe = `${REGISTRY_KEY}.probe`
    s.setItem(probe, '1')
    s.removeItem(probe)
    return s
  } catch {
    return null
  }
}

function readRegistry(): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(memoryRegistry)
  const s = storage()
  if (!s) return out
  try {
    const raw = s.getItem(REGISTRY_KEY)
    if (!raw) return out
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return out
    }
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    }
  } catch {
    /* corrupt registry: treat as empty, never crash */
  }
  return out
}

function writeRegistry(next: Record<string, number>) {
  memoryRegistry.clear()
  for (const [k, v] of Object.entries(next)) memoryRegistry.set(k, v)
  const s = storage()
  if (!s) return
  try {
    s.setItem(REGISTRY_KEY, JSON.stringify(next))
  } catch {
    /* quota: memory registry still holds it */
  }
}

function recordSaved(key: string, id: number) {
  writeRegistry({ ...readRegistry(), [key]: id })
}

function forgetId(id: number) {
  const reg = readRegistry()
  let changed = false
  for (const [k, v] of Object.entries(reg)) {
    if (v === id) {
      delete reg[k]
      changed = true
    }
  }
  if (changed) writeRegistry(reg)
}

/** FNV-1a 32-bit, base36 — stable across sessions. */
function fnv1a(value: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

type SourceInput = Pick<SaveCardInput, 'question' | 'file' | 'page' | 'topic'>

export function sourceKey(input: SourceInput): string {
  const q = input.question.trim().slice(0, QUESTION_CAP)
  return `v1:${fnv1a(
    [q, input.file ?? '', input.page ?? '', input.topic ?? ''].join('\u001f'),
  )}`
}

/** Has this source already been saved from this device? */
export function isSaved(input: SourceInput): boolean {
  return sourceKey(input) in readRegistry()
}

/* ————— transport ————— */

async function json<T>(res: Response, what: string): Promise<T> {
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    /* fall through to status error */
  }
  if (!res.ok || body === null) {
    const err =
      body && typeof body === 'object' && 'error' in body
        ? String((body as { error: unknown }).error)
        : `${what} failed (${res.status})`
    throw new Error(err)
  }
  return body as T
}

async function postCards<T>(body: Record<string, unknown>, what: string) {
  const res = await fetch('/api/cards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return json<T>(res, what)
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/* ————— public API ————— */

export async function loadDeck(): Promise<DeckSnapshot> {
  const res = await fetch('/api/cards')
  const snap = await json<DeckSnapshot>(res, 'Loading the deck')
  if (!snap || !Array.isArray(snap.due) || !snap.stats) {
    throw new Error('The deck returned an unexpected response')
  }
  return setSnapshot(snap)
}

export function getCachedDeck(): DeckSnapshot | undefined {
  return cachedSnapshot
}

async function refreshQuietly() {
  try {
    await loadDeck()
  } catch {
    /* the mutation succeeded; the next load recovers the count */
  }
}

export async function saveCard(input: SaveCardInput): Promise<SaveResult> {
  const payload = {
    question: input.question.trim().slice(0, QUESTION_CAP),
    answer: input.answer.trim().slice(0, ANSWER_CAP),
    file: input.file ?? null,
    page: input.page ?? null,
    diagram: input.diagram ?? null,
    topic: input.topic ?? null,
  }
  if (!payload.question || !payload.answer) {
    return { status: 'error', message: 'Nothing to save yet.' }
  }
  const key = sourceKey(payload)
  const existing = readRegistry()[key]
  if (existing !== undefined) return { status: 'already-saved', id: existing }
  try {
    const res = await postCards<{ ok?: boolean; id?: number }>(
      { action: 'add', ...payload },
      'Saving the card',
    )
    if (!res.ok || typeof res.id !== 'number') {
      throw new Error('The server did not confirm the save')
    }
    recordSaved(key, res.id)
    await refreshQuietly()
    return { status: 'saved', id: res.id }
  } catch (e) {
    return { status: 'error', message: errorMessage(e) }
  }
}

export interface AnswerSaveInput {
  question: string
  answer: string
  diagrams?: DiagramRef[] | null
}

/** Legacy `deckAction` payload: the first diagram supplies the source. */
export function answerPayload(input: AnswerSaveInput): SaveCardInput {
  const d = input.diagrams?.[0] as (DiagramRef & { topic?: string }) | undefined
  return {
    question: input.question,
    answer: input.answer,
    file: d?.file ?? null,
    page: d?.page ?? null,
    diagram: d?.path ?? null,
    topic: d?.topic || null,
  }
}

export function saveFromAnswer(input: AnswerSaveInput): Promise<SaveResult> {
  return saveCard(answerPayload(input))
}

/** Convenience for Exchange: the visible variant of a finished exchange. */
export function answerInputFromExchange(e: ExchangeData): AnswerSaveInput {
  return {
    question: e.question,
    answer: e.variants[e.variantIdx] ?? '',
    diagrams: e.ctx?.diagrams ?? [],
  }
}

export interface PyqSaveInput {
  stem: string
  solution?: string | null
  file?: string | null
  page?: number | null
  diagram?: string | null
  topic?: string | null
}

/** Legacy PYQ payload: 300-char stem, fallback sentence without a solution. */
export function pyqPayload(input: PyqSaveInput): SaveCardInput {
  return {
    question: input.stem.slice(0, PYQ_STEM_CAP),
    answer: input.solution?.trim() ? input.solution : PYQ_NO_SOLUTION,
    file: input.file ?? null,
    page: input.page ?? null,
    diagram: input.diagram ?? null,
    topic: input.topic ?? null,
  }
}

export function saveFromPyq(input: PyqSaveInput): Promise<SaveResult> {
  return saveCard(pyqPayload(input))
}

export interface GradeResult {
  interval: number
  card: Pick<DeckCard, 'id' | 'due' | 'interval' | 'ease'>
}

export async function gradeCard(id: number, score: number): Promise<GradeResult> {
  const s = Math.max(0, Math.min(5, Math.round(score)))
  const res = await postCards<{
    ok?: boolean
    interval?: number
    card?: GradeResult['card'] | null
  }>({ action: 'grade', id, score: s }, 'Grading')
  if (!res.ok || !res.card) throw new Error('That card no longer exists')
  await refreshQuietly()
  return { interval: Number(res.interval ?? res.card.interval), card: res.card }
}

export async function removeCard(id: number): Promise<void> {
  const res = await postCards<{ ok?: boolean; deleted?: boolean }>(
    { action: 'delete', id },
    'Removing the card',
  )
  if (!res.deleted) throw new Error('That card was already gone')
  forgetId(id)
  await refreshQuietly()
}

/** Mirror of review.py grade(): the interval this score would schedule. */
export function previewInterval(
  card: Pick<DeckCard, 'interval' | 'ease' | 'reps'>,
  score: number,
): number {
  if (score < 3) return 1
  const ease = Math.min(
    3.0,
    card.ease + (score === 5 ? 0.1 : 0) - (score === 3 ? 0.15 : 0),
  )
  const reps = card.reps || 0
  if (reps === 0) return 1
  if (reps === 1) return score >= 4 ? 3 : 2
  return Math.max(1, pyRound(card.interval * ease))
}

/** Python's round(): banker's rounding on exact halves. */
function pyRound(x: number): number {
  const f = Math.floor(x)
  const diff = x - f
  if (Math.abs(diff - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1
  return Math.round(x)
}

/* ————— due count for the TopBar badge ————— */

export function subscribeDue(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Undefined until the first successful load — the badge stays off. */
export function getDueCount(): number | undefined {
  return dueCount
}

export function useDeckDue(): number | undefined {
  return useSyncExternalStore(subscribeDue, getDueCount, getDueCount)
}

export function useDeckSnapshot(): DeckSnapshot | undefined {
  return useSyncExternalStore(
    subscribeDue,
    () => cachedSnapshot,
    () => cachedSnapshot,
  )
}
