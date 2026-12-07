/**
 * Doubt Deck auto-views: pure groupings over the one deck store. Nothing is
 * stored or copied here; every view is derived from metadata already saved.
 *
 * Metadata on a card (see deckStore.pyqPayload / answerPayload):
 *   PYQ save    topic = "exam · year · chapter" (chapter from the bank record)
 *   answer save topic = the source note's topic (one segment)
 *
 * Rules (anything unreadable -> "Unsorted"; never dropped, never guessed):
 *   chapter  1 segment -> that segment; 3+ -> the last segment;
 *            2 segments -> the second unless it is a year.
 *   test     the sitting the card came from: the leading "exam · year" of a
 *            PYQ topic. Answer saves carry no sitting -> Unsorted.
 */
import type { DeckCard, DeckCardId } from '@/lib/deckTypes'

export const UNSORTED = 'Unsorted'
export type DeckViewMode = 'list' | 'chapter' | 'test'
export type DeckSortMode = 'newest' | 'chapter' | 'revised'
export interface DeckGroup {
  key: string
  cards: DeckCard[]
  unsorted: boolean
}

const YEAR = /^(19|20)\d{2}$/

function parts(topic: string | null | undefined): string[] {
  return (topic ?? '').split('·').map((p) => p.trim()).filter(Boolean)
}

export function chapterOf(card: DeckCard): string | null {
  const p = parts(card.topic)
  if (p.length === 0) return null
  if (p.length === 2 && YEAR.test(p[1])) return null
  return p[p.length - 1]
}

export function testOf(card: DeckCard): string | null {
  const p = parts(card.topic)
  if (p.length >= 3) return p.slice(0, -1).join(' · ')
  if (p.length === 2) return YEAR.test(p[1]) ? p.join(' · ') : p[0]
  return null
}

/** The deck's revisit count: SM-2 reps (successful reviews). */
export function revisitsOf(card: DeckCard): number {
  const n = Number(card.reps)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function createdMs(c: DeckCard): number {
  const t = Date.parse(c.created ?? '')
  return Number.isFinite(t) ? t : 0
}

const cmpText = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: 'base' })
/** Ids are numbers for local cards and strings for account cards (DeckCardId):
 *  bigger id first, numerically when both sides are numeric. */
const cmpIdDesc = (a: DeckCardId, b: DeckCardId): number => {
  const na = typeof a === 'number' ? a : Number(a)
  const nb = typeof b === 'number' ? b : Number(b)
  if (Number.isFinite(na) && Number.isFinite(nb)) return nb - na
  return cmpText(String(b), String(a))
}
const byNewest = (a: DeckCard, b: DeckCard) =>
  createdMs(b) - createdMs(a) || cmpIdDesc(a.id, b.id)

const SORTS: Record<DeckSortMode, (a: DeckCard, b: DeckCard) => number> = {
  newest: byNewest,
  chapter: (a, b) => {
    const ca = chapterOf(a)
    const cb = chapterOf(b)
    if (ca === null || cb === null) {
      return ca === cb ? byNewest(a, b) : ca === null ? 1 : -1
    }
    return cmpText(ca, cb) || byNewest(a, b)
  },
  revised: (a, b) => revisitsOf(b) - revisitsOf(a) || byNewest(a, b),
}

export function sortCards(cards: DeckCard[], sort: DeckSortMode): DeckCard[] {
  return [...cards].sort(SORTS[sort] ?? byNewest)
}

/** Search across question text and chapter names. */
export function searchCards(cards: DeckCard[], query: string): DeckCard[] {
  const q = query.trim().toLowerCase()
  if (!q) return cards
  return cards.filter((c) =>
    `${c.question}\n${chapterOf(c) ?? ''}`.toLowerCase().includes(q),
  )
}

function group(
  sorted: DeckCard[],
  label: (c: DeckCard) => string | null,
  order: (a: DeckGroup, b: DeckGroup) => number,
): DeckGroup[] {
  // Keyed case-insensitively: "friction" (note topic) and "Friction" (bank)
  // are one chapter. The first-seen spelling is the label shown.
  const map = new Map<string, DeckGroup>()
  for (const c of sorted) {
    const raw = label(c)
    const k = raw === null ? '\u0000unsorted' : raw.toLowerCase()
    const g = map.get(k)
    if (g) g.cards.push(c)
    else map.set(k, { key: raw ?? UNSORTED, cards: [c], unsorted: raw === null })
  }
  const groups = [...map.values()]
  const real = groups.filter((g) => !g.unsorted).sort(order)
  // Unsorted is a remainder, so it always sits last.
  return [...real, ...groups.filter((g) => g.unsorted)]
}

const newestIn = (g: DeckGroup) => Math.max(...g.cards.map(createdMs))
const topId = (g: DeckGroup): DeckCardId =>
  g.cards.map((c) => c.id).sort((x, y) => cmpIdDesc(x, y))[0]

export function groupByChapter(cards: DeckCard[], sort: DeckSortMode = 'newest') {
  return group(sortCards(cards, sort), chapterOf, (a, b) => cmpText(a.key, b.key))
}

/** Newest sitting first. */
export function groupByTest(cards: DeckCard[], sort: DeckSortMode = 'newest') {
  return group(
    sortCards(cards, sort),
    testOf,
    (a, b) => newestIn(b) - newestIn(a) || cmpIdDesc(topId(a), topId(b)),
  )
}

export interface DeckView {
  cards: DeckCard[]
  groups: DeckGroup[] | null
}

export function buildDeckView(
  cards: DeckCard[],
  mode: DeckViewMode,
  sort: DeckSortMode,
  query: string,
): DeckView {
  const hits = sortCards(searchCards(cards, query), sort)
  if (mode === 'chapter') return { cards: hits, groups: groupByChapter(hits, sort) }
  if (mode === 'test') return { cards: hits, groups: groupByTest(hits, sort) }
  return { cards: hits, groups: null }
}
