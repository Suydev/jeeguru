export type DeckCardId = number | string

export interface DeckCard {
  id: DeckCardId
  question: string
  answer: string
  file: string | null
  page: number | null
  diagram: string | null
  topic: string | null
  due: string
  interval: number
  ease: number
  reps: number
  lapses: number
  created: string
}

export interface DeckStats {
  total: number
  due_today: number
  mature: number
  lapses: number
}

export interface DeckSnapshot {
  due: DeckCard[]
  stats: DeckStats
}

export interface SaveCardInput {
  question: string
  answer: string
  file?: string | null
  page?: number | null
  diagram?: string | null
  topic?: string | null
}

export type SaveResult =
  | { status: 'saved'; id: DeckCardId }
  | { status: 'already-saved'; id: DeckCardId }
  | { status: 'error'; message: string }

export const DECK_GRADES = [
  { label: 'Again', score: 0, key: '1' },
  { label: 'Hard', score: 3, key: '2' },
  { label: 'Good', score: 4, key: '3' },
  { label: 'Easy', score: 5, key: '4' },
] as const

export type DeckGrade = (typeof DECK_GRADES)[number]
export type DeckGradeScore = DeckGrade['score']
