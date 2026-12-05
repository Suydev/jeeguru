import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { SolutionLanguage } from './types'

const STORAGE_VERSION = 1
const LANGUAGE_KEY = `jeerag:solution-language:v${STORAGE_VERSION}`

interface PersistedProgress {
  version: number
  activeIndex: number
  maxUnlockedIndex: number
  attemptedMcqIds: string[]
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function lastIndex(totalSteps: number) {
  return Math.max(0, totalSteps - 1)
}

export function solutionProgressKey(walkId: string) {
  return `jeerag:interactive-solution:v${STORAGE_VERSION}:${walkId}`
}

function readLanguage(): SolutionLanguage {
  try {
    return window.localStorage.getItem(LANGUAGE_KEY) === 'hi' ? 'hi' : 'en'
  } catch {
    return 'en'
  }
}

/**
 * Walk position, attempted checkpoints and language preference.
 *
 * Position is per walk and versioned by walkId; language is global,
 * because the student's reading preference is not per question.
 * Storage failures (private browsing, quota) degrade to in-memory state
 * rather than breaking the walk.
 */
export function useSolutionProgress({
  walkId,
  totalSteps,
}: {
  walkId: string
  totalSteps: number
}) {
  const storageKey = useMemo(() => solutionProgressKey(walkId), [walkId])

  const [activeIndex, setActiveIndexState] = useState(0)
  const [maxUnlockedIndex, setMaxUnlockedIndex] = useState(0)
  const [attemptedMcqIds, setAttemptedMcqIds] = useState<Set<string>>(
    () => new Set(),
  )
  const [resumeIndex, setResumeIndex] = useState(0)
  const [language, setLanguageState] = useState<SolutionLanguage>(readLanguage)

  /** Blocks the save effect until the restore pass for this walk has run. */
  const hydrated = useRef(false)

  useEffect(() => {
    hydrated.current = false
    const max = lastIndex(totalSteps)

    let restored: PersistedProgress | null = null
    try {
      const raw = window.localStorage.getItem(storageKey)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedProgress>
        if (parsed.version === STORAGE_VERSION) {
          restored = {
            version: STORAGE_VERSION,
            activeIndex: clamp(Number(parsed.activeIndex ?? 0) || 0, 0, max),
            maxUnlockedIndex: clamp(
              Number(parsed.maxUnlockedIndex ?? 0) || 0,
              0,
              max,
            ),
            attemptedMcqIds: Array.isArray(parsed.attemptedMcqIds)
              ? parsed.attemptedMcqIds.filter(
                  (id): id is string => typeof id === 'string',
                )
              : [],
          }
        }
      }
    } catch {
      restored = null
    }

    const nextActive = restored?.activeIndex ?? 0
    const nextUnlocked = Math.max(nextActive, restored?.maxUnlockedIndex ?? 0)

    setActiveIndexState(nextActive)
    setMaxUnlockedIndex(nextUnlocked)
    setAttemptedMcqIds(new Set(restored?.attemptedMcqIds ?? []))
    setResumeIndex(nextActive)
    hydrated.current = true
  }, [storageKey, totalSteps])

  useEffect(() => {
    if (!hydrated.current) return
    try {
      const payload: PersistedProgress = {
        version: STORAGE_VERSION,
        activeIndex,
        maxUnlockedIndex,
        attemptedMcqIds: Array.from(attemptedMcqIds),
      }
      window.localStorage.setItem(storageKey, JSON.stringify(payload))
    } catch {
      // Keep walking; position simply will not survive this session.
    }
  }, [activeIndex, attemptedMcqIds, maxUnlockedIndex, storageKey])

  const setLanguage = useCallback((next: SolutionLanguage) => {
    setLanguageState(next)
    try {
      window.localStorage.setItem(LANGUAGE_KEY, next)
    } catch {
      // Preference stays for this session only.
    }
  }, [])

  const setActiveIndex = useCallback(
    (index: number) => {
      const safe = clamp(index, 0, lastIndex(totalSteps))
      setActiveIndexState(safe)
      setMaxUnlockedIndex((prev) => Math.max(prev, safe))
    },
    [totalSteps],
  )

  const goBack = useCallback(() => {
    setActiveIndex(activeIndex - 1)
  }, [activeIndex, setActiveIndex])

  const goNext = useCallback(() => {
    setActiveIndex(activeIndex + 1)
  }, [activeIndex, setActiveIndex])

  const startOver = useCallback(() => {
    setActiveIndexState(0)
    setMaxUnlockedIndex(0)
    setAttemptedMcqIds(new Set())
    setResumeIndex(0)
  }, [])

  const resume = useCallback(() => {
    setActiveIndex(Math.max(resumeIndex, maxUnlockedIndex))
  }, [maxUnlockedIndex, resumeIndex, setActiveIndex])

  const markMcqAttempted = useCallback((id: string) => {
    setAttemptedMcqIds((prev) => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }, [])

  const isMcqAttempted = useCallback(
    (id: string) => attemptedMcqIds.has(id),
    [attemptedMcqIds],
  )

  return {
    activeIndex,
    maxUnlockedIndex,
    setActiveIndex,
    goBack,
    goNext,
    startOver,
    resume,
    /** True when a previous session left the student past step 1. */
    canResume: resumeIndex > 0 && activeIndex !== resumeIndex,
    language,
    setLanguage,
    markMcqAttempted,
    isMcqAttempted,
  }
}
