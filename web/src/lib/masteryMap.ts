import type { PyqChapterMeta } from './api.ts'
import type { DrillGroupStats } from './drillStats.ts'

export type MasteryBand = 'not-tried' | 'weak' | 'developing' | 'strong'

export interface MasteryTile {
  id: string
  name: string
  subject: string
  bankCount: number
  attempted: number
  scored: number
  accuracy: number | null
  band: MasteryBand
  label: string
}

function keyOf(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
}

export function bandFor(accuracy: number | null): MasteryBand {
  if (accuracy == null) return 'not-tried'
  if (accuracy < 0.5) return 'weak'
  if (accuracy < 0.75) return 'developing'
  return 'strong'
}

export function masteryLabel(accuracy: number | null): string {
  return accuracy == null ? 'Not tried yet' : `${Math.round(accuracy * 100)}%`
}

export function buildMasteryTiles(
  chapters: readonly PyqChapterMeta[],
  stats: readonly DrillGroupStats[],
): MasteryTile[] {
  const byId = new Map<string, DrillGroupStats>()
  for (const stat of stats) {
    byId.set(keyOf(stat.id), stat)
    byId.set(keyOf(stat.label), stat)
  }
  return chapters.map((chapter) => {
    const stat = byId.get(keyOf(chapter.id)) ?? byId.get(keyOf(chapter.name))
    const accuracy = stat?.accuracy ?? null
    return {
      id: chapter.id,
      name: chapter.name,
      subject: chapter.subject,
      bankCount: chapter.count,
      attempted: stat?.attempted ?? 0,
      scored: stat?.scored ?? 0,
      accuracy,
      band: bandFor(accuracy),
      label: masteryLabel(accuracy),
    }
  })
}
