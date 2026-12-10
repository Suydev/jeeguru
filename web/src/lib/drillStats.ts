export const DRILL_STORE_KEY = 'jeeguru:pyq-drill:v1'
export const RECENT_ACTIVITY_DAYS = 14
export const MIN_ATTEMPTS_FOR_WEAK_ORDER = 2

export type DrillPicked =
  | { kind: 'option'; value: string }
  | { kind: 'options'; value: string[] }
  | { kind: 'numeric'; value: string }

export interface DrillAttemptRecord {
  attemptId: string
  sessionId: string
  qid: string
  mode: string
  filtersSnapshot: Record<string, unknown>
  picked: DrillPicked
  correctAnswer: DrillPicked | Record<string, unknown> | null
  isCorrect: boolean
  isPartial: boolean
  score: number | null
  maxScore: number | null
  timeSpentMs: number
  checkedAt: string
  questionType: string
  exam: string
  year: number
  paperKey: string
  subject: string
  chapterId: string
  topicId: string
  gapFlags: string[]
  image_missing: boolean
}

export interface DrillStatsNameMaps {
  chapters?: Record<string, string>
  topics?: Record<string, string>
  questionTypes?: Record<string, string>
  /** Dual chapter membership (qid -> extra chapter ids) from bank meta.
   * When present, an attempt also counts toward each extra chapter its
   * question belongs to — attempts are keyed by qid, never by chapter. */
  extraChapters?: Record<string, readonly string[]>
}

export interface DrillOverallStats {
  attempted: number
  scored: number
  unscored: number
  correct: number
  partial: number
  wrong: number
  accuracy: number | null
  totalMarks: number
  availableMarks: number
  totalTimeMs: number
  avgSecondsPerQuestion: number | null
}

export interface DrillGroupStats {
  id: string
  label: string
  /** The subject this group counts, when the group is chapter- or
   * topic-scoped. Two subjects share a chapter id (Thermodynamics,
   * Vector Algebra), so a chapter group without its subject would pool
   * both subjects' attempts into one accuracy. */
  subject?: string
  attempted: number
  scored: number
  unscored: number
  correct: number
  partial: number
  wrong: number
  accuracy: number | null
  totalMarks: number
  availableMarks: number
  totalTimeMs: number
  avgSecondsPerQuestion: number | null
}

export interface DrillTopicStats extends DrillGroupStats {
  chapterId: string
}

export interface DrillExamYearStats extends DrillGroupStats {
  exam: string
  year: number
}

export interface DrillTypeStats extends DrillGroupStats {
  questionType: string
}

export interface DrillDailyActivity {
  date: string
  attempts: number
}

export interface DrillStats {
  overall: DrillOverallStats
  chapters: DrillGroupStats[]
  topics: DrillTopicStats[]
  examYears: DrillExamYearStats[]
  questionTypes: DrillTypeStats[]
  recentActivity: DrillDailyActivity[]
}

interface MutableGroup {
  id: string
  label: string
  subject?: string
  attempted: number
  scored: number
  unscored: number
  correct: number
  partial: number
  wrong: number
  totalMarks: number
  availableMarks: number
  totalTimeMs: number
  chapterId?: string
  exam?: string
  year?: number
  questionType?: string
}

function blankGroup(id: string, label: string): MutableGroup {
  return {
    id,
    label,
    attempted: 0,
    scored: 0,
    unscored: 0,
    correct: 0,
    partial: 0,
    wrong: 0,
    totalMarks: 0,
    availableMarks: 0,
    totalTimeMs: 0,
  }
}

function dayKey(d: Date): string {
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function parseDay(value: string): string | null {
  const t = Date.parse(value)
  if (!Number.isFinite(t)) return null
  return dayKey(new Date(t))
}

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

function finiteNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function typeLabel(type: string, maps: DrillStatsNameMaps): string {
  return maps.questionTypes?.[type] ?? type.toUpperCase()
}

function scoreAttempt(a: DrillAttemptRecord, g: MutableGroup): void {
  g.attempted += 1
  g.totalTimeMs += Math.max(0, a.timeSpentMs || 0)

  const score = a.score
  const maxScore = a.maxScore
  if (!finiteNumber(score) || !finiteNumber(maxScore)) {
    g.unscored += 1
    return
  }

  g.scored += 1
  g.totalMarks += score
  g.availableMarks += maxScore
  if (a.isCorrect) g.correct += 1
  else if (a.isPartial) g.partial += 1
  else g.wrong += 1
}

function accuracy(g: { correct: number; partial: number; scored: number }): number | null {
  if (g.scored <= 0) return null
  return (g.correct + g.partial) / g.scored
}

function avgSeconds(g: { attempted: number; totalTimeMs: number }): number | null {
  if (g.attempted <= 0) return null
  return g.totalTimeMs / g.attempted / 1000
}

function freezeGroup(g: MutableGroup): DrillGroupStats {
  return {
    id: g.id,
    label: g.label,
    ...(g.subject !== undefined ? { subject: g.subject } : {}),
    attempted: g.attempted,
    scored: g.scored,
    unscored: g.unscored,
    correct: g.correct,
    partial: g.partial,
    wrong: g.wrong,
    accuracy: accuracy(g),
    totalMarks: round2(g.totalMarks),
    availableMarks: round2(g.availableMarks),
    totalTimeMs: g.totalTimeMs,
    avgSecondsPerQuestion: avgSeconds(g),
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * Weakest-first ordering: groups with at least MIN_ATTEMPTS_FOR_WEAK_ORDER
 * attempts are ranked first by low accuracy, then more attempts, then label.
 * One-off groups come after those so a single bad click does not dominate.
 * Unscored-only groups get null accuracy and sort after scored groups.
 */
export function compareWeakestFirst(a: DrillGroupStats, b: DrillGroupStats): number {
  const enoughA = a.attempted >= MIN_ATTEMPTS_FOR_WEAK_ORDER
  const enoughB = b.attempted >= MIN_ATTEMPTS_FOR_WEAK_ORDER
  if (enoughA !== enoughB) return enoughA ? -1 : 1

  if (a.accuracy == null && b.accuracy != null) return 1
  if (a.accuracy != null && b.accuracy == null) return -1
  if (a.accuracy != null && b.accuracy != null && a.accuracy !== b.accuracy) {
    return a.accuracy - b.accuracy
  }

  if (a.attempted !== b.attempted) return b.attempted - a.attempted
  return a.label.localeCompare(b.label) || a.id.localeCompare(b.id)
}

export function aggregateDrillStats(
  attempts: readonly DrillAttemptRecord[],
  maps: DrillStatsNameMaps = {},
  now: Date = new Date(),
): DrillStats {
  const overallGroup = blankGroup('overall', 'Overall')
  const chapters = new Map<string, MutableGroup>()
  const topics = new Map<string, MutableGroup>()
  const examYears = new Map<string, MutableGroup>()
  const questionTypes = new Map<string, MutableGroup>()

  for (const attempt of attempts) {
    scoreAttempt(attempt, overallGroup)

    // Chapter identity is (subject, chapter id): two subjects share an
    // id, so grouping by the id alone pooled both subjects' attempts
    // into one accuracy and one tile. The group's id stays the chapter
    // id; the subject rides on the group so lookups and list keys can
    // tell the two apart.
    const subject = (attempt.subject ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
    const chapterKey = `${subject}::${attempt.chapterId}`
    const chapterLabel = maps.chapters?.[attempt.chapterId] ?? attempt.chapterId
    let chapter = chapters.get(chapterKey)
    if (!chapter) {
      chapter = { ...blankGroup(attempt.chapterId, chapterLabel), subject }
      chapters.set(chapterKey, chapter)
    }
    scoreAttempt(attempt, chapter)

    // Dual chapter membership: this attempt also counts toward every
    // extra chapter the question belongs to. It is the same attempt of
    // the same question (keyed by qid), seen from another chapter.
    // Extra chapters are same-subject as the attempt (the sidecar only
    // carries Practical Physics), so the attempt's subject scopes them.
    for (const extraId of maps.extraChapters?.[attempt.qid] ?? []) {
      if (!extraId || extraId === attempt.chapterId) continue
      const extraKey = `${subject}::${extraId}`
      let extra = chapters.get(extraKey)
      if (!extra) {
        extra = { ...blankGroup(extraId, maps.chapters?.[extraId] ?? extraId), subject }
        chapters.set(extraKey, extra)
      }
      scoreAttempt(attempt, extra)
    }

    const topicLabel = maps.topics?.[attempt.topicId] ?? attempt.topicId
    const topicKey = `${subject}::${attempt.chapterId}::${attempt.topicId}`
    let topic = topics.get(topicKey)
    if (!topic) {
      topic = { ...blankGroup(attempt.topicId, topicLabel), chapterId: attempt.chapterId, subject }
      topics.set(topicKey, topic)
    }
    scoreAttempt(attempt, topic)

    const questionType = attempt.questionType || 'unknown'
    let type = questionTypes.get(questionType)
    if (!type) {
      type = { ...blankGroup(questionType, typeLabel(questionType, maps)), questionType }
      questionTypes.set(questionType, type)
    }
    scoreAttempt(attempt, type)

    if (attempt.exam && Number.isFinite(attempt.year)) {
      const examYearKey = `${attempt.exam}::${attempt.year}`
      let examYear = examYears.get(examYearKey)
      if (!examYear) {
        examYear = {
          ...blankGroup(examYearKey, `${attempt.exam} ${attempt.year}`),
          exam: attempt.exam,
          year: attempt.year,
        }
        examYears.set(examYearKey, examYear)
      }
      scoreAttempt(attempt, examYear)
    }
  }

  const recentDays = buildRecentActivity(attempts, now)
  const chapterStats = Array.from(chapters.values()).map(freezeGroup).sort(compareWeakestFirst)
  const topicStats = Array.from(topics.values())
    .map((g) => ({ ...freezeGroup(g), chapterId: g.chapterId ?? '' }))
    .sort(compareWeakestFirst)
  const examYearStats = Array.from(examYears.values())
    .map((g) => ({ ...freezeGroup(g), exam: g.exam ?? '', year: g.year ?? 0 }))
    .sort((a, b) => a.exam.localeCompare(b.exam) || b.year - a.year)
  const typeStats = Array.from(questionTypes.values())
    .map((g) => ({ ...freezeGroup(g), questionType: g.questionType ?? g.id }))
    .sort(compareWeakestFirst)

  const o = freezeGroup(overallGroup)
  return {
    overall: o,
    chapters: chapterStats,
    topics: topicStats,
    examYears: examYearStats,
    questionTypes: typeStats,
    recentActivity: recentDays,
  }
}

export function buildRecentActivity(
  attempts: readonly DrillAttemptRecord[],
  now: Date = new Date(),
): DrillDailyActivity[] {
  const end = startOfUtcDay(now)
  const dates: string[] = []
  const counts = new Map<string, number>()
  for (let i = RECENT_ACTIVITY_DAYS - 1; i >= 0; i -= 1) {
    const d = new Date(end)
    d.setUTCDate(end.getUTCDate() - i)
    const key = dayKey(d)
    dates.push(key)
    counts.set(key, 0)
  }

  for (const attempt of attempts) {
    const key = parseDay(attempt.checkedAt)
    if (!key || !counts.has(key)) continue
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  return dates.map((date) => ({ date, attempts: counts.get(date) ?? 0 }))
}
