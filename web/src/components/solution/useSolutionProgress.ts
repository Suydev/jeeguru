import { useCallback, useEffect, useMemo, useState } from 'react'

import type { SolutionLanguage } from './types'

const STORAGE_VERSION = 1

interface PersistedSolutionProgress {
  version: number
  activeIndex: number
  maxUnlockedIndex: number
  language: SolutionLanguage
  completedMcqIds: string[]
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function safeTotalMax(totalSteps: number) {
  return Math.max(0, totalSteps - 1)
}

export function solutionProgressKey(walkId: string) {
  return `jeerag:interactive-solution:v${STORAGE_VERSION}:${walkId}`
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

      const parsed = JSON.parse(raw) as Partial<PersistedSolutionProgress>
      if (parsed.version !== STORAGE_VERSION) {
        setHasResumableProgress(false)
        return
      }

      const max = safeTotalMax(totalSteps)
      const nextActiveIndex = clamp(Number(parsed.activeIndex ?? 0), 0, max)
      const nextUnlockedIndex = clamp(
        Number(parsed.maxUnlockedIndex ?? nextActiveIndex),
        0,
        max,
      )
      const nextCompletedIds = Array.isArray(parsed.completedMcqIds)
        ? parsed.completedMcqIds.filter((id): id is string => typeof id === 'string')
        : []

      setActiveIndexState(nextActiveIndex)
      setMaxUnlockedIndex(Math.max(nextActiveIndex, nextUnlockedIndex))
      setLanguage(parsed.language === 'hi' ? 'hi' : 'en')
      setCompletedMcqIds(new Set(nextCompletedIds))
      setHasResumableProgress(nextActiveIndex > 0 || nextUnlockedIndex > 0)
    } catch {
      setActiveIndexState(0)
      setMaxUnlockedIndex(0)
      setLanguage('en')
      setCompletedMcqIds(new Set())
      setHasResumableProgress(false)
    }
  }, [storageKey, totalSteps])

  useEffect(() => {
    try {
      const payload: PersistedSolutionProgress = {
        version: STORAGE_VERSION,
        activeIndex,
        maxUnlockedIndex,
        language,
        completedMcqIds: Array.from(completedMcqIds),
      }
      window.localStorage.setItem(storageKey, JSON.stringify(payload))
    } catch {
      // Private browsing or storage pressure should not break the walk.
    }
  }, [activeIndex, completedMcqIds, language, maxUnlockedIndex, storageKey])

  const setActiveIndex = useCallback(
    (index: number) => {
      const safeIndex = clamp(index, 0, safeTotalMax(totalSteps))
      setActiveIndexState(safeIndex)
      setMaxUnlockedIndex((prev) => Math.max(prev, safeIndex))
      setHasResumableProgress(safeIndex > 0)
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
    setCompletedMcqIds(new Set())
    setHasResumableProgress(false)
  }, [])

  const resume = useCallback(() => {
    setActiveIndex(maxUnlockedIndex)
  }, [maxUnlockedIndex, setActiveIndex])

  const markMcqComplete = useCallback((id: string) => {
    setCompletedMcqIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }, [])

  const isMcqComplete = useCallback(
    (id: string) => completedMcqIds.has(id),
    [completedMcqIds],
  )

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
    isMcqComplete,
  }
}
