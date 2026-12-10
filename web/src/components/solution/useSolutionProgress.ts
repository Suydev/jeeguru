import { useCallback, useEffect, useMemo, useState } from 'react'
import type { SolutionLanguage } from './types'

const STORAGE_VERSION = 2
const LANGUAGE_KEY = `jeeguru:solution-language:v${STORAGE_VERSION}`

export function solutionProgressKey(walkId: string) {
  return `jeeguru:interactive-solution:v${STORAGE_VERSION}:${walkId}`
}

interface SavedProgress {
  cursor: number
  resolvedGates: string[]
  confidence?: string
  completed?: boolean
}

function readSaved(walkId: string): SavedProgress {
  try {
    const raw = window.localStorage.getItem(solutionProgressKey(walkId))
    const value = raw ? JSON.parse(raw) as Partial<SavedProgress> : {}
    return {
      cursor: typeof value.cursor === 'number' && value.cursor >= 0 ? value.cursor : 0,
      resolvedGates: Array.isArray(value.resolvedGates)
        ? value.resolvedGates.filter((x): x is string => typeof x === 'string') : [],
      confidence: typeof value.confidence === 'string' ? value.confidence : undefined,
      completed: value.completed === true,
    }
  } catch { return { cursor: 0, resolvedGates: [] } }
}

function readLanguage(): SolutionLanguage {
  try { return window.localStorage.getItem(LANGUAGE_KEY) === 'en' ? 'en' : 'hi' }
  catch { return 'hi' }
}

export function useSolutionProgress(walkId: string, maxCursor: number) {
  const initial = useMemo(() => readSaved(walkId), [walkId])
  const [cursor, setCursorState] = useState(Math.min(initial.cursor, maxCursor))
  const [resolvedGates, setResolvedGates] = useState<string[]>(initial.resolvedGates)
  const [confidence, setConfidence] = useState(initial.confidence)
  const [completed, setCompleted] = useState(Boolean(initial.completed))
  const [language, setLanguageState] = useState<SolutionLanguage>(readLanguage)

  useEffect(() => {
    try {
      window.localStorage.setItem(solutionProgressKey(walkId), JSON.stringify({
        cursor, resolvedGates, confidence, completed,
      }))
    } catch { /* Storage can be unavailable in private mode. */ }
  }, [walkId, cursor, resolvedGates, confidence, completed])

  const setCursor = useCallback((value: number | ((old: number) => number)) => {
    setCursorState((old) => Math.max(0, Math.min(maxCursor,
      typeof value === 'function' ? value(old) : value)))
  }, [maxCursor])

  const resolveGate = useCallback((id: string) => {
    setResolvedGates((old) => old.includes(id) ? old : [...old, id])
  }, [])

  const setLanguage = useCallback((value: SolutionLanguage) => {
    setLanguageState(value)
    try { window.localStorage.setItem(LANGUAGE_KEY, value) } catch { /* no-op */ }
  }, [])

  const reset = useCallback(() => {
    setCursorState(0); setResolvedGates([]); setConfidence(undefined); setCompleted(false)
  }, [])

  return {
    cursor, setCursor, resolvedGates, resolveGate,
    confidence, setConfidence, completed, setCompleted,
    language, setLanguage, reset,
  }
}
