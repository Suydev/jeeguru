// web/src/components/studio/activityStore.ts
import { useSyncExternalStore } from 'react'

import type { JobUi } from './JobCard'

/**
 * The live Studio job, held above the panel so the background
 * activity dot can show Guru working even while Studio is closed.
 * StudioPanel is the writer while it streams; the dot seeds from the
 * saved snapshot (and polls) when the panel has not run yet, e.g.
 * after a reload mid-job. One job at a time, by design.
 */

let current: JobUi | null = null
const listeners = new Set<() => void>()

export function publishStudioJob(job: JobUi | null): void {
  if (current === job) return
  current = job
  for (const listener of listeners) listener()
}

export function studioJobNow(): JobUi | null {
  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useStudioJob(): JobUi | null {
  return useSyncExternalStore(subscribe, studioJobNow, studioJobNow)
}
