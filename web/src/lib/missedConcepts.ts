/**
 * Missed Concept Cards — the derivation (Phase 3, slice 1).
 *
 * Turns a student's own practice/drill attempts into the concepts they
 * missed, grouped chapter → concept, joined to jeeguru's own Concept
 * Sheets. Pure and client-side: no server calls, no marks, no test
 * framing anywhere — a question is "missed" only in the plain sense
 * that its latest attempt was not correct.
 *
 * Rules (PHASE3-SPEC §3):
 * - The LATEST attempt of a question decides. A later correct attempt
 *   clears the question; a partial attempt counts as missed.
 * - A missed question becomes a concept card only when its topic joins
 *   to a real Concept Sheet. Misses that cannot join are counted
 *   honestly (`uncarded`), never shown as fake cards.
 * - Chapters order by missed-question count; concepts by missed count,
 *   then most recent miss.
 */

import type { ConceptSheetIndexRow } from './api.ts'
import type { AttemptRecord } from './pyqAttemptStore.ts'

/** The three subjects the surface is designed for, from day one. */
export const MISSED_CONCEPT_SUBJECTS = ['Physics', 'Chemistry', 'Mathematics'] as const

/** Normalised join key — the same slug shape bank ids already use. */
export function missedConceptKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

function subjectDisplay(value: string): string {
  const key = missedConceptKey(value)
  if (key === 'physics') return 'Physics'
  if (key === 'chemistry') return 'Chemistry'
  if (key === 'mathematics' || key === 'maths') return 'Mathematics'
  return value.trim()
}

/** One sheet-backed concept a missed topic can join to. */
export interface SheetTopicLink {
  subject: string
  /** Bank chapter id (slug), e.g. "electrostatics". */
  chapterId: string
  /** Bank chapter display name. */
  chapter: string
  /** Normalised topic keys this sheet answers to (its name and title). */
  topicKeys: string[]
  /** Display topic name on the card. */
  topic: string
  /** Card title (the sheet's own title for the topic). */
  title: string
  /** Concept-sheet file the reader opens. */
  file: string
  /** Topic-sheet key inside the file; absent for a chapter-level sheet. */
  sheetTopic?: string
  counts: { core: number; formulas: number; patterns: number; remember: number }
}

/**
 * Build the join table from the Concept Sheets index.
 *
 * A topic-split chapter contributes one link per topic — but only when
 * the sheet itself says the topic is bank-linked (its linked-PYQ count
 * is above zero); an unlinked topic is not a card, however good the
 * sheet is. A chapter with no topic split contributes its own sheet,
 * keyed by the chapter's topic label.
 */
export function buildSheetTopicLinks(
  rows: readonly ConceptSheetIndexRow[],
): SheetTopicLink[] {
  const links: SheetTopicLink[] = []
  for (const row of rows) {
    if (!row.covered) continue
    const chapter = row.bankChapter ?? row.chapter
    const chapterId = missedConceptKey(chapter)
    if (!chapterId) continue
    const subject = subjectDisplay(row.bankSubject ?? row.subject)
    if (row.topics && row.topics.length > 0) {
      for (const topic of row.topics) {
        if (topic.pyqCount <= 0) continue
        const topicKeys = [missedConceptKey(topic.name), missedConceptKey(topic.title)]
          .filter((k, i, all) => k !== '' && all.indexOf(k) === i)
        if (topicKeys.length === 0) continue
        links.push({
          subject,
          chapterId,
          chapter,
          topicKeys,
          topic: topic.name,
          title: topic.title || topic.name,
          file: row.file,
          sheetTopic: topic.name,
          counts: topic.counts,
        })
      }
    } else {
      const topicKeys = [missedConceptKey(row.topic), missedConceptKey(row.title)]
        .filter((k, i, all) => k !== '' && all.indexOf(k) === i)
      if (topicKeys.length === 0) continue
      links.push({
        subject,
        chapterId,
        chapter,
        topicKeys,
        topic: row.topic || row.chapter,
        title: row.title || row.topic || row.chapter,
        file: row.file,
        counts: row.counts,
      })
    }
  }
  return links
}

export interface MissedConcept {
  key: string
  subject: string
  chapterId: string
  chapter: string
  topicId: string
  topic: string
  title: string
  file: string
  sheetTopic?: string
  counts: { core: number; formulas: number; patterns: number; remember: number }
  missedCount: number
  missedQids: string[]
  lastMissedAt: string
}

export interface MissedChapter {
  key: string
  subject: string
  chapterId: string
  chapter: string
  missedCount: number
  lastMissedAt: string
  concepts: MissedConcept[]
}

export interface MissedSubjectSummary {
  subject: string
  chapters: number
  cards: number
  missedQuestions: number
}

export interface MissedConceptsResult {
  chapters: MissedChapter[]
  /** One summary per designed subject, in tab order — zeros included,
   *  so an empty subject is an honest empty tab, never a missing one. */
  subjects: MissedSubjectSummary[]
  totalCards: number
  totalMissedQuestions: number
  /** Missed questions whose topic has no sheet card (yet). */
  uncarded: { topics: number; questions: number }
}

function byMissedThenRecent(
  a: { missedCount: number; lastMissedAt: string },
  b: { missedCount: number; lastMissedAt: string },
): number {
  if (a.missedCount !== b.missedCount) return b.missedCount - a.missedCount
  return b.lastMissedAt.localeCompare(a.lastMissedAt)
}

export function deriveMissedConcepts(
  attempts: readonly AttemptRecord[],
  links: readonly SheetTopicLink[],
): MissedConceptsResult {
  // Latest attempt per question wins. Attempts arrive in record order,
  // so on equal timestamps the later record is the later attempt.
  const latest = new Map<string, AttemptRecord>()
  for (const attempt of attempts) {
    const prev = latest.get(attempt.qid)
    if (!prev || attempt.checkedAt >= prev.checkedAt) {
      latest.set(attempt.qid, attempt)
    }
  }

  const linkByKey = new Map<string, SheetTopicLink>()
  for (const link of links) {
    for (const topicKey of link.topicKeys) {
      const key = `${missedConceptKey(link.subject)}::${link.chapterId}::${topicKey}`
      if (!linkByKey.has(key)) linkByKey.set(key, link)
    }
  }

  const chapters = new Map<string, MissedChapter>()
  const conceptByKey = new Map<string, MissedConcept>()
  const uncardedTopics = new Set<string>()
  let uncardedQuestions = 0
  let totalMissedQuestions = 0

  for (const attempt of latest.values()) {
    // An unscored attempt carries no verdict — the question has no key
    // (a gap record), so the student only self-checks it. It is not a
    // miss, and it can never be cleared by a later correct attempt
    // because the scorer can never mark this question; counting it
    // would pin its concept on the surface forever. Scored-ness is a
    // property of the question, so skipping unscored rows leaves the
    // latest scored verdict to decide.
    if (attempt.score == null || attempt.maxScore == null) continue
    if (attempt.isCorrect) continue
    totalMissedQuestions += 1
    const subject = subjectDisplay(attempt.subject)
    const chapterId = missedConceptKey(attempt.chapterId)
    const topicId = missedConceptKey(attempt.topicId)
    const link =
      chapterId && topicId
        ? linkByKey.get(`${missedConceptKey(subject)}::${chapterId}::${topicId}`)
        : undefined
    if (!link) {
      uncardedQuestions += 1
      if (chapterId && topicId) uncardedTopics.add(`${chapterId}::${topicId}`)
      continue
    }

    const chapterKey = `${missedConceptKey(link.subject)}::${link.chapterId}`
    let chapter = chapters.get(chapterKey)
    if (!chapter) {
      chapter = {
        key: chapterKey,
        subject: link.subject,
        chapterId: link.chapterId,
        chapter: link.chapter,
        missedCount: 0,
        lastMissedAt: '',
        concepts: [],
      }
      chapters.set(chapterKey, chapter)
    }
    chapter.missedCount += 1
    if (attempt.checkedAt > chapter.lastMissedAt) {
      chapter.lastMissedAt = attempt.checkedAt
    }

    const conceptKey = `${chapterKey}::${topicId}`
    let concept = conceptByKey.get(conceptKey)
    if (!concept) {
      concept = {
        key: conceptKey,
        subject: link.subject,
        chapterId: link.chapterId,
        chapter: link.chapter,
        topicId,
        topic: link.topic,
        title: link.title,
        file: link.file,
        sheetTopic: link.sheetTopic,
        counts: link.counts,
        missedCount: 0,
        missedQids: [],
        lastMissedAt: '',
      }
      conceptByKey.set(conceptKey, concept)
      chapter.concepts.push(concept)
    }
    concept.missedCount += 1
    concept.missedQids.push(attempt.qid)
    if (attempt.checkedAt > concept.lastMissedAt) {
      concept.lastMissedAt = attempt.checkedAt
    }
  }

  const chapterList = [...chapters.values()]
  for (const chapter of chapterList) {
    chapter.concepts.sort(
      (a, b) => byMissedThenRecent(a, b) || a.title.localeCompare(b.title),
    )
  }
  chapterList.sort(
    (a, b) => byMissedThenRecent(a, b) || a.chapter.localeCompare(b.chapter),
  )

  const subjects: MissedSubjectSummary[] = MISSED_CONCEPT_SUBJECTS.map((subject) => {
    const own = chapterList.filter((c) => c.subject === subject)
    return {
      subject,
      chapters: own.length,
      cards: own.reduce((n, c) => n + c.concepts.length, 0),
      missedQuestions: own.reduce((n, c) => n + c.missedCount, 0),
    }
  })

  return {
    chapters: chapterList,
    subjects,
    totalCards: chapterList.reduce((n, c) => n + c.concepts.length, 0),
    totalMissedQuestions,
    uncarded: { topics: uncardedTopics.size, questions: uncardedQuestions },
  }
}
