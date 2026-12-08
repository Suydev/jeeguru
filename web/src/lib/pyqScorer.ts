/**
 * PYQ Drill scorer: pure deterministic client-side scorer for Round 4.
 * No I/O, no localStorage, no clock. Callers pass the question payload,
 * the picked answer, and the resolved bank marking table.
 */

/**
 * The bank's own `type` values (CONTRACTS.md). Match-list, statement-based,
 * assertion-reason, TRUE/FALSE and passage-linked stems are all typed `mcq`
 * in the bank and are scored by the picked option; no extra aliases exist.
 */
export type KnownQuestionType = 'mcq' | 'mcqm' | 'integer' | 'numerical'

export interface AnswerSpec {
  kind: 'exact' | 'range' | 'set' | 'ranges' | 'text' | string
  value?: unknown
  values?: unknown[]
  min?: unknown
  max?: unknown
  from?: unknown
  to?: unknown
  ranges?: unknown[]
  unit?: string
  machineSafe?: boolean
  machine_safe?: boolean
  safe?: boolean
  [key: string]: unknown
}

export type PickedAnswer =
  | { kind: 'option'; value: string }
  | { kind: 'options'; value: string[] }
  | { kind: 'numeric'; value: string }

export interface QuestionPayload {
  qid: string
  exam: string
  year: number
  type: KnownQuestionType | string
  marks: number | null
  negMarks: number | null
  correct: string[]
  answer: string | null
  answerSpec: AnswerSpec | null
  gapFlags: string[]
  [key: string]: unknown
}

export interface MarkingRule {
  full: number
  neg: number
  partial: number[]
  mode: 'tiered' | 'per-correct' | string
}

export type MarkingTable = Record<
  string,
  { default?: Record<string, MarkingRule>; years?: Record<string, Record<string, MarkingRule>> }
>

export interface Sourced<T> {
  value: T
  source: string
}

export interface ResolvedMarking {
  full: Sourced<number>
  negative: Sourced<number>
  partial: Sourced<number[]>
  mode: Sourced<string>
}

export interface UnscoredMarking {
  source: 'gapFlags' | 'missingKey' | 'missingScheme' | 'unknownType' | 'unsafeTextSpec' | 'bonusKey'
  scheme: null
}

export type ScorerStatus = 'correct' | 'wrong' | 'partial' | 'unscored' | 'skipped'
export type CorrectAnswer = { kind: 'options'; value: string[] } | AnswerSpec

export interface ScorerResult {
  status: ScorerStatus
  isCorrect: boolean
  isPartial: boolean
  score: number | null
  maxScore: number | null
  correct: CorrectAnswer | null
  marking: ResolvedMarking | UnscoredMarking
}

const EPS = 1e-9
const MULTI_OPTION_TYPES = new Set(['mcqm'])
const SINGLE_OPTION_TYPES = new Set(['mcq'])
const TYPED_TYPES = new Set(['integer', 'numerical'])

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

function negativeMagnitude(value: number): number {
  return value === 0 ? 0 : -Math.abs(value)
}

function ruleFor(question: Pick<QuestionPayload, 'exam' | 'year' | 'type'>, table: MarkingTable) {
  const exam = table[question.exam]
  const type = String(question.type)
  const yearKey = String(question.year)
  const yearRule = exam?.years?.[yearKey]?.[type]
  if (yearRule) {
    return { rule: yearRule, path: `marking.json:${question.exam}.years.${yearKey}.${type}` }
  }
  const defaultRule = exam?.default?.[type]
  if (defaultRule) return { rule: defaultRule, path: `marking.json:${question.exam}.default.${type}` }
  return null
}

export function resolveMarking(
  question: Pick<QuestionPayload, 'exam' | 'year' | 'type' | 'marks' | 'negMarks'>,
  table: MarkingTable,
): ResolvedMarking | null {
  const found = ruleFor(question, table)
  const fullFromRecord = asFiniteNumber(question.marks)
  const negFromRecord = asFiniteNumber(question.negMarks)
  const full = fullFromRecord ?? found?.rule.full ?? null
  const neg = negFromRecord === null
    ? found?.rule.neg ?? null
    : negativeMagnitude(negFromRecord)
  if (full === null || neg === null) return null
  return {
    full: {
      value: full,
      source: fullFromRecord === null ? `${found?.path}.full` : 'record.marks',
    },
    negative: {
      value: negativeMagnitude(neg),
      source: negFromRecord === null ? `${found?.path}.neg` : 'record.negMarks',
    },
    partial: {
      value: found ? [...found.rule.partial] : [],
      source: found ? `${found.path}.partial` : 'none',
    },
    mode: {
      value: found?.rule.mode ?? 'tiered',
      source: found ? `${found.path}.mode` : 'none',
    },
  }
}

function unscored(source: UnscoredMarking['source']): ScorerResult {
  return {
    status: 'unscored',
    isCorrect: false,
    isPartial: false,
    score: null,
    maxScore: null,
    correct: null,
    marking: { source, scheme: null },
  }
}

function makeResult(
  status: Exclude<ScorerStatus, 'unscored'>,
  score: number,
  maxScore: number,
  correct: CorrectAnswer,
  marking: ResolvedMarking,
): ScorerResult {
  return {
    status,
    isCorrect: status === 'correct',
    isPartial: status === 'partial',
    score,
    maxScore,
    correct,
    marking,
  }
}

function cleanOption(value: string): string {
  return value.trim().toUpperCase()
}

function uniqueOptions(values: string[]): string[] {
  return [...new Set(values.map(cleanOption).filter(Boolean))]
}

function sameSet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false
  const rhs = new Set(right)
  return left.every((item) => rhs.has(item))
}

function pickedOptionSet(picked: PickedAnswer | null): string[] {
  if (!picked) return []
  if (picked.kind === 'option') return uniqueOptions([picked.value])
  if (picked.kind === 'options') return uniqueOptions(picked.value)
  return []
}

function rangeBounds(value: unknown): [number, number] | null {
  if (Array.isArray(value) && value.length >= 2) {
    const a = asFiniteNumber(value[0])
    const b = asFiniteNumber(value[1])
    return a === null || b === null ? null : [Math.min(a, b), Math.max(a, b)]
  }
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const a = asFiniteNumber(row.min ?? row.from ?? row.low ?? row.start)
  const b = asFiniteNumber(row.max ?? row.to ?? row.high ?? row.end)
  return a === null || b === null ? null : [Math.min(a, b), Math.max(a, b)]
}

function specValues(spec: AnswerSpec): unknown[] {
  if (Array.isArray(spec.values)) return spec.values
  if (Array.isArray(spec.value)) return spec.value
  return spec.value === undefined ? [] : [spec.value]
}

function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPS * Math.max(1, Math.abs(a), Math.abs(b))
}

function answerSpecFromQuestion(question: QuestionPayload): AnswerSpec | null {
  if (question.answerSpec && typeof question.answerSpec.kind === 'string') {
    return question.answerSpec
  }
  const fallback = asFiniteNumber(question.answer)
  if (fallback !== null) return { kind: 'exact', value: fallback, unit: '' }
  // A bare non-numeric `answer` with no spec is not a machine-checkable key.
  return null
}

function specMatches(spec: AnswerSpec, raw: string): boolean | null {
  const picked = asFiniteNumber(raw)
  if (spec.kind === 'exact') {
    const expected = asFiniteNumber(spec.value)
    return picked !== null && expected !== null && nearlyEqual(picked, expected)
  }
  if (spec.kind === 'range') {
    const bounds = rangeBounds(spec.value) ?? rangeBounds(spec)
    return picked !== null && bounds !== null && picked >= bounds[0] - EPS && picked <= bounds[1] + EPS
  }
  if (spec.kind === 'set') {
    return picked !== null && specValues(spec).some((value) => {
      const expected = asFiniteNumber(value)
      return expected !== null && nearlyEqual(picked, expected)
    })
  }
  if (spec.kind === 'ranges') {
    const ranges = Array.isArray(spec.ranges) ? spec.ranges : specValues(spec)
    return picked !== null && ranges.some((range) => {
      const bounds = rangeBounds(range)
      return bounds !== null && picked >= bounds[0] - EPS && picked <= bounds[1] + EPS
    })
  }
  if (spec.kind === 'text') {
    const safe = spec.machineSafe ?? spec.machine_safe ?? spec.safe ?? false
    if (!safe) return null
    const normal = raw.trim().toLowerCase()
    return specValues(spec).some((value) => String(value).trim().toLowerCase() === normal)
  }
  return null
}

function partialScore(marking: ResolvedMarking, selectedCorrectCount: number): number {
  const table = marking.partial.value
  if (selectedCorrectCount <= 0 || table.length === 0) return 0
  if (marking.mode.value === 'per-correct') return (table[0] ?? 0) * selectedCorrectCount
  // Contract fixture 04 freezes [3,2,1]: 3 selected -> 3, 2 -> 2, 1 -> 1.
  return table[table.length - selectedCorrectCount] ?? 0
}

export function scoreAttempt(
  question: QuestionPayload,
  picked: PickedAnswer | null,
  markingTable: MarkingTable,
): ScorerResult {
  if ((question.gapFlags ?? []).length > 0) return unscored('gapFlags')

  const type = String(question.type).toLowerCase()
  const marking = resolveMarking({ ...question, type }, markingTable)
  if (!marking) return unscored('missingScheme')

  if (SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type)) {
    const correct = uniqueOptions(question.correct ?? [])
    if (correct.length === 0) return unscored('missingKey')
    const correctAnswer: CorrectAnswer = { kind: 'options', value: correct }
    const selected = pickedOptionSet(picked)
    if (selected.length === 0) {
      return makeResult('skipped', 0, marking.full.value, correctAnswer, marking)
    }
    if (SINGLE_OPTION_TYPES.has(type)) {
      const ok = selected.length === 1 && correct.includes(selected[0])
      return makeResult(ok ? 'correct' : 'wrong', ok ? marking.full.value : marking.negative.value, marking.full.value, correctAnswer, marking)
    }
    if (selected.some((option) => !correct.includes(option))) {
      return makeResult('wrong', marking.negative.value, marking.full.value, correctAnswer, marking)
    }
    if (sameSet(selected, correct)) {
      return makeResult('correct', marking.full.value, marking.full.value, correctAnswer, marking)
    }
    // Partial credit exists only where the resolved scheme defines tiers
    // for it (Advanced [3,2,1] tiered, or per-correct). A scheme with no
    // partial tiers (JEE Main: all-or-nothing at the record's full/negative)
    // scores a short pick as a wrong answer, never "partial" at 0.
    const partial = partialScore(marking, selected.length)
    if (partial > 0) {
      return makeResult('partial', partial, marking.full.value, correctAnswer, marking)
    }
    return makeResult('wrong', marking.negative.value, marking.full.value, correctAnswer, marking)
  }

  if (TYPED_TYPES.has(type)) {
    const correct = answerSpecFromQuestion(question)
    if (!correct) return unscored('missingKey')
    if (correct.kind === 'bonus') return unscored('bonusKey')
    const raw = picked?.kind === 'numeric' ? picked.value.trim() : ''
    if (!raw) return makeResult('skipped', 0, marking.full.value, correct, marking)
    const ok = specMatches(correct, raw)
    // Not machine-checkable: unscored, but carry the key so the review can
    // show the expected answer for an honest self-check.
    if (ok === null) return { ...unscored('unsafeTextSpec'), correct }
    return makeResult(ok ? 'correct' : 'wrong', ok ? marking.full.value : marking.negative.value, marking.full.value, correct, marking)
  }

  return unscored('unknownType')
}
