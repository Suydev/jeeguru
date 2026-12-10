import type { NotebookItem } from '@/lib/notebookTypes'
import type { AttemptRecord } from '@/lib/pyqAttemptStore'

/**
 * Notebook view logic — pure functions over the store's item list, kept out
 * of the component so they can be unit-tested directly (the Doubt Deck
 * keeps its view logic in deckViews.ts the same way).
 *
 * The chapter notebooks are DERIVED from the items: a chapter notebook
 * exists exactly while it holds at least one item. Nobody creates, renames
 * or files notebooks by hand — the same rule as Quizrr's auto-generated
 * chapter-wise notebooks.
 */

/** `34 CALORIMETRY NOTES T24J1-min.pdf` → `Calorimetry` — the fallback
 *  chapter name for a notes file when the topics list is unavailable.
 *  Lives here (not notebookMeta) so the pure view logic stays testable
 *  without the API module. */
export function chapterNameFromFile(file: string): string {
  let name = file.replace(/\.pdf$/i, '').replace(/-min$/i, '')
  name = name.replace(/^\d+\s+/, '').replace(/\s+T\d+\s*J\d+.*$/i, '')
  name = name.replace(/\s+NOTES$/i, '').replace(/_/g, ' ').trim()
  if (!name) return file
  return name
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

/** The six notebook sorts, mirroring Quizrr's Notebooks menu. The two
 *  "Qs" sorts order by QUESTION count (what Quizrr counts), not by total
 *  saved items. */
export type NotebookSort =
  | 'count-desc'
  | 'count-asc'
  | 'newest'
  | 'oldest'
  | 'az'
  | 'za'

export const NOTEBOOK_SORTS: { value: NotebookSort; label: string }[] = [
  { value: 'count-desc', label: 'Qs (High to Low)' },
  { value: 'count-asc', label: 'Qs (Low to High)' },
  { value: 'newest', label: 'New to Old' },
  { value: 'oldest', label: 'Old to New' },
  { value: 'az', label: 'A–Z' },
  { value: 'za', label: 'Z–A' },
]

export interface ChapterNotebook {
  /** `${subject}\n${chapter}` — the drill-in key. */
  key: string
  subject: string
  chapter: string
  items: NotebookItem[]
  count: number
  /** How many of the items are questions (Quizrr's "Bookmarked Qs"). */
  questionCount: number
  /** Newest bookmark in this notebook (ISO string). */
  latestAt: string
  /** Oldest bookmark in this notebook (ISO string). */
  earliestAt: string
}

export interface SubjectGroup {
  subject: string
  notebooks: ChapterNotebook[]
  count: number
}

const SUBJECT_ORDER = ['Physics', 'Chemistry', 'Mathematics', 'Maths']

function subjectRank(subject: string): number {
  const i = SUBJECT_ORDER.indexOf(subject)
  return i === -1 ? SUBJECT_ORDER.length : i
}

function compareNotebooks(sort: NotebookSort) {
  return (a: ChapterNotebook, b: ChapterNotebook): number => {
    switch (sort) {
      case 'count-desc':
        return (
          b.questionCount - a.questionCount ||
          b.count - a.count ||
          a.chapter.localeCompare(b.chapter)
        )
      case 'count-asc':
        return (
          a.questionCount - b.questionCount ||
          a.count - b.count ||
          a.chapter.localeCompare(b.chapter)
        )
      case 'newest':
        return (
          b.latestAt.localeCompare(a.latestAt) ||
          a.chapter.localeCompare(b.chapter)
        )
      case 'oldest':
        return (
          a.earliestAt.localeCompare(b.earliestAt) ||
          a.chapter.localeCompare(b.chapter)
        )
      case 'az':
        return a.chapter.localeCompare(b.chapter)
      case 'za':
        return b.chapter.localeCompare(a.chapter)
    }
  }
}

/** Sort a flat list of chapter notebooks (the "My Notebooks" grid). */
export function sortNotebooks(
  notebooks: ChapterNotebook[],
  sort: NotebookSort,
): ChapterNotebook[] {
  return [...notebooks].sort(compareNotebooks(sort))
}

function matchesQuery(item: NotebookItem, q: string): boolean {
  const hay = `${item.chapter} ${item.title} ${item.preview} ${item.note}`.toLowerCase()
  return hay.includes(q)
}

/**
 * Group items into subject → chapter notebooks.
 *
 * With a query, a notebook survives when its chapter name matches (whole
 * notebook shown) or when some of its items match (only those items
 * shown) — searching finds both the notebook and what is inside it.
 */
export function buildNotebookGroups(
  items: NotebookItem[],
  sort: NotebookSort = 'count-desc',
  query = '',
): SubjectGroup[] {
  const q = query.trim().toLowerCase()
  const byKey = new Map<string, ChapterNotebook>()
  for (const item of items) {
    const key = `${item.subject}\n${item.chapter}`
    let nb = byKey.get(key)
    if (!nb) {
      nb = {
        key,
        subject: item.subject,
        chapter: item.chapter,
        items: [],
        count: 0,
        questionCount: 0,
        latestAt: item.createdAt,
        earliestAt: item.createdAt,
      }
      byKey.set(key, nb)
    }
    nb.items.push(item)
    if (item.createdAt > nb.latestAt) nb.latestAt = item.createdAt
    if (item.createdAt < nb.earliestAt) nb.earliestAt = item.createdAt
  }
  const groups = new Map<string, SubjectGroup>()
  for (const nb of byKey.values()) {
    // Items inside a notebook read in bookmark order (oldest first — the
    // order the student saved them).
    nb.items.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    if (q) {
      if (!nb.chapter.toLowerCase().includes(q)) {
        const hits = nb.items.filter((i) => matchesQuery(i, q))
        if (hits.length === 0) continue
        nb.items = hits
      }
    }
    nb.count = nb.items.length
    nb.questionCount = nb.items.filter((i) => i.kind === 'question').length
    let g = groups.get(nb.subject)
    if (!g) {
      g = { subject: nb.subject, notebooks: [], count: 0 }
      groups.set(nb.subject, g)
    }
    g.notebooks.push(nb)
    g.count += nb.count
  }
  const out = [...groups.values()]
  for (const g of out) g.notebooks.sort(compareNotebooks(sort))
  out.sort(
    (a, b) =>
      subjectRank(a.subject) - subjectRank(b.subject) ||
      a.subject.localeCompare(b.subject),
  )
  return out
}

export function findNotebook(
  groups: SubjectGroup[],
  key: string,
): ChapterNotebook | null {
  for (const g of groups) {
    const hit = g.notebooks.find((n) => n.key === key)
    if (hit) return hit
  }
  return null
}

/* ————————————————————————————————————————————————————————————————————
 * Attempt standing — where each bookmarked question stands in the
 * student's real attempt history (the drills build's pyq_attempts data,
 * read through the device-local attempt store). This drives the status
 * chips and the stats ring inside a chapter notebook; the numbers are
 * always the student's own, never decorative.
 * ———————————————————————————————————————————————————————————————————— */

export type QuestionStatus =
  | 'correct'
  | 'partial'
  | 'wrong'
  | 'unscored'
  | 'none'

function finiteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/**
 * Classify one attempt the way drillStats does: an attempt only counts
 * as scored when both score and maxScore are real numbers. A scored
 * attempt is correct / partial / wrong; anything else is 'unscored'
 * (the student checked it, but the bank has no key to score it with) —
 * it is never folded into 'wrong'.
 */
export function classifyAttempt(attempt: AttemptRecord): QuestionStatus {
  if (!finiteNumber(attempt.score) || !finiteNumber(attempt.maxScore)) {
    return 'unscored'
  }
  if (attempt.isCorrect) return 'correct'
  if (attempt.isPartial) return 'partial'
  return 'wrong'
}

/** Latest attempt per question id decides the standing. */
export function statusByQid(
  attempts: AttemptRecord[],
): Map<string, QuestionStatus> {
  const latest = new Map<string, AttemptRecord>()
  for (const a of attempts) {
    const prev = latest.get(a.qid)
    if (!prev || a.checkedAt > prev.checkedAt) latest.set(a.qid, a)
  }
  const out = new Map<string, QuestionStatus>()
  for (const [qid, a] of latest) out.set(qid, classifyAttempt(a))
  return out
}

export type StandingFilter = 'all' | QuestionStatus

/**
 * Does a question's standing belong under a filter chip? The
 * "Attempted correct" chip counts correct + partial as one bucket
 * (notebookQuestionStats), so its filter must show both — filtering on
 * 'correct' alone hid every partial-credit question behind a count
 * that included it.
 */
export function matchesStanding(
  status: QuestionStatus,
  filter: StandingFilter,
): boolean {
  if (filter === 'all') return true
  if (filter === 'correct') return status === 'correct' || status === 'partial'
  return status === filter
}

export interface NotebookQuestionStats {
  total: number
  /** Correct + partially correct — one "got it" bucket, like Quizrr. */
  correct: number
  wrong: number
  /** Attempted, but the bank could not score the attempt. */
  unscored: number
  notAttempted: number
  attempted: number
}

/** Split a notebook's questions by standing; every question counts once. */
export function notebookQuestionStats(
  questions: NotebookItem[],
  status: Map<string, QuestionStatus>,
): NotebookQuestionStats {
  const stats: NotebookQuestionStats = {
    total: questions.length,
    correct: 0,
    wrong: 0,
    unscored: 0,
    notAttempted: 0,
    attempted: 0,
  }
  for (const item of questions) {
    const s = item.qid ? (status.get(item.qid) ?? 'none') : 'none'
    if (s === 'correct' || s === 'partial') stats.correct++
    else if (s === 'wrong') stats.wrong++
    else if (s === 'unscored') stats.unscored++
    else stats.notAttempted++
  }
  stats.attempted = stats.total - stats.notAttempted
  return stats
}
