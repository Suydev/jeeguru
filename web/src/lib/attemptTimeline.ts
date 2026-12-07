import type { PickedAnswer } from './pyqScorer.ts'
import type { AttemptRecord } from './pyqAttemptStore.ts'

export interface AttemptSitting {
  sessionId: string
  date: string
  mode: string
  questions: number
  marks: number
  accuracy: number
  seconds: number
}

export interface AttemptHeadlines {
  latest: AttemptSitting | null
  lastFiveAccuracy: number
  best: AttemptSitting | null
  scorePerMinute: number
}

export interface AttemptTimelineData {
  sittings: AttemptSitting[]
  headlines: AttemptHeadlines
}

function finiteScore(attempt: AttemptRecord): number {
  return attempt.score ?? 0
}

/** Storage is milliseconds; the timeline boundary exposes whole seconds. */
export function millisecondsToSeconds(milliseconds: number): number {
  return milliseconds / 1000
}

/** Accepts seconds only. A seconds value is never rendered directly as minutes. */
export function formatSecondsAsMinutes(seconds: number): string {
  const minutes = seconds / 60
  const value = Number.isInteger(minutes) ? String(minutes) : String(Number(minutes.toFixed(1)))
  return `${value} min`
}

export function buildAttemptTimeline(attempts: readonly AttemptRecord[]): AttemptTimelineData {
  const grouped = new Map<string, AttemptRecord[]>()
  for (const attempt of attempts) {
    const group = grouped.get(attempt.sessionId)
    if (group) group.push(attempt)
    else grouped.set(attempt.sessionId, [attempt])
  }

  const sittings = [...grouped.entries()].map(([sessionId, records]): AttemptSitting => {
    const ordered = [...records].sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt))
    const correct = records.filter((record) => record.isCorrect).length
    return {
      sessionId,
      date: ordered.at(-1)?.checkedAt ?? '',
      mode: records[0]?.mode ?? '',
      questions: records.length,
      marks: records.reduce((sum, record) => sum + finiteScore(record), 0),
      accuracy: records.length ? (correct / records.length) * 100 : 0,
      seconds: records.reduce((sum, record) => sum + millisecondsToSeconds(record.timeSpentMs), 0),
    }
  }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))

  const lastFive = sittings.slice(0, 5)
  const lastFiveRecords = new Set(lastFive.map((sitting) => sitting.sessionId))
  const lastFiveAttempts = attempts.filter((attempt) => lastFiveRecords.has(attempt.sessionId))
  const lastFiveAccuracy = lastFiveAttempts.length
    ? (lastFiveAttempts.filter((attempt) => attempt.isCorrect).length / lastFiveAttempts.length) * 100
    : 0
  const best = sittings.reduce<AttemptSitting | null>(
    (winner, sitting) => winner === null || sitting.marks > winner.marks ? sitting : winner,
    null,
  )
  const totalSeconds = attempts.reduce(
    (sum, attempt) => sum + millisecondsToSeconds(attempt.timeSpentMs), 0,
  )
  const totalMarks = attempts.reduce((sum, attempt) => sum + finiteScore(attempt), 0)

  return {
    sittings,
    headlines: {
      latest: sittings[0] ?? null,
      lastFiveAccuracy,
      best,
      scorePerMinute: totalSeconds > 0 ? totalMarks / (totalSeconds / 60) : 0,
    },
  }
}

function answerText(picked: PickedAnswer): string {
  return Array.isArray(picked.value) ? picked.value.join('|') : picked.value
}

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export const ATTEMPT_CSV_COLUMNS = [
  'date', 'exam/paper', 'chapter', 'topic', 'question id', 'answer given',
  'correct/incorrect', 'marks', 'seconds spent',
] as const

export function attemptsToCsv(attempts: readonly AttemptRecord[]): string {
  const rows: Array<Array<string | number>> = [Array.from(ATTEMPT_CSV_COLUMNS)]
  for (const attempt of attempts) {
    rows.push([
      attempt.checkedAt,
      [attempt.exam, attempt.paperKey].filter(Boolean).join(' / '),
      attempt.chapterId,
      attempt.topicId,
      attempt.qid,
      answerText(attempt.picked),
      attempt.isCorrect ? 'correct' : 'incorrect',
      finiteScore(attempt),
      millisecondsToSeconds(attempt.timeSpentMs),
    ])
  }
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`
}

export function downloadAttemptsCsv(
  attempts: readonly AttemptRecord[],
  filename = 'pyq-attempt-history.csv',
): void {
  const url = URL.createObjectURL(new Blob([attemptsToCsv(attempts)], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
