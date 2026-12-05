import { useCallback, useEffect, useMemo, useState } from 'react'
import type { SolutionLanguage } from './types'

const VERSION = 1

interface PersistedProgress {
  version: number
  activeIndex: number
  maxUnlockedIndex: number
  language: SolutionLanguage
  completedMcqIds: string[]
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n))
}

export function solutionProgressKey(walkId: string) {
  return `jeerag:interactive-solution:v${VERSION}:${walkId}`
}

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
  const [language, setLanguage] = useState<SolutionLanguage>('en')
  const [completedMcqIds, setCompletedMcqIds] = useState<Set<string>>(
    () => new Set(),
  )
  const [hasResumableProgress, setHasResumableProgress] = useState(false)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey)
      if (!raw) {
        setActiveIndexState(0)
        setMaxUnlockedIndex(0)
        setLanguage('en')
        setCompletedMcqIds(new Set())
        setHasResumableProgress(false)
        return
      }

      const parsed = JSON.parse(raw) as Partial<PersistedProgress>
      if (parsed.version !== VERSION) return

      const max = Math.max(0, totalSteps - 1)
      const nextActive = clamp(Number(parsed.activeIndex ?? 0), 0, max)
      const nextUnlocked = clamp(
        Number(parsed.maxUnlockedIndex ?? nextActive),
        0,
        max,
      )

      setActiveIndexState(nextActive)
      setMaxUnlockedIndex(Math.max(nextActive, nextUnlocked))
      setLanguage(parsed.language === 'hi' ? 'hi' : 'en')
      setCompletedMcqIds(new Set(parsed.completedMcqIds ?? []))
      setHasResumableProgress(nextActive > 0 || nextUnlocked > 0)
    } catch {
      setHasResumableProgress(false)
    }
  }, [storageKey, totalSteps])

  useEffect(() => {
    const payload: PersistedProgress = {
      version: VERSION,
      activeIndex,
      maxUnlockedIndex,
      language,
      completedMcqIds: Array.from(completedMcqIds),
    }
    window.localStorage.setItem(storageKey, JSON.stringify(payload))
  }, [activeIndex, completedMcqIds, language, maxUnlockedIndex, storageKey])

  const setActiveIndex = useCallback(
    (idx: number) => {
      const safe = clamp(idx, 0, Math.max(0, totalSteps - 1))
      setActiveIndexState(safe)
      setMaxUnlockedIndex((v) => Math.max(v, safe))
    },
    [totalSteps],
  )

  const goBack = useCallback(() => {
    setActiveIndex((activeIndex || 0) - 1)
  }, [activeIndex, setActiveIndex])

  const goNext = useCallback(() => {
    setActiveIndex((activeIndex || 0) + 1)
  }, [activeIndex, setActiveIndex])

  const startOver = useCallback(() => {
    setActiveIndexState(0)
    setMaxUnlockedIndex(0)
    setCompletedMcqIds(new Set())
    setHasResumableProgress(false)
  }, [])

  const resume = useCallback(() => {
    setActiveIndex(maxUnlockedIndex)
  }, [maxUnlockedIndex])

  const markMcqComplete = useCallback((id: string) => {
    setCompletedMcqIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }, [])

  return {
    activeIndex,
    maxUnlockedIndex,
    setActiveIndex,
    goBack,
    goNext,
    startOver,
    resume,
    hasResumableProgress,
    language,
    setLanguage,
    completedMcqIds,
    markMcqComplete,
  }
}
