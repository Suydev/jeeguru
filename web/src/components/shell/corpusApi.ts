/**
 * Track-1-owned calls against backend routes that `lib/api.ts` (TRACK-3)
 * does not expose yet: `/api/diagrams` (#40 figures) and `/api/tracker`
 * (#20 study stats). Same relative-fetch convention as the rest of the
 * shell; nothing here is cached or invented when the route fails.
 */

export interface FigureHit {
  path: string
  file: string
  /** 1-based page, as the backend returns it. */
  page: number
  caption: string | null
  w?: number
  h?: number
  score?: number
  /** Served crop, e.g. "/diagrams/....png". */
  url: string
}

export async function searchFigures(
  q: string,
  signal?: AbortSignal,
): Promise<FigureHit[]> {
  const params = new URLSearchParams({ q })
  const res = await fetch(`/api/diagrams?${params.toString()}`, { signal })
  if (!res.ok) throw new Error(`figures failed (${res.status})`)
  const body = (await res.json()) as { diagrams?: FigureHit[]; error?: string }
  if (body.error) throw new Error(body.error)
  return (body.diagrams ?? []).filter((d) => Boolean(d && d.url))
}

/**
 * #37 — year counts for the PYQ year strip. A blank `/api/pyq` call
 * returns the bank's `years` map ({"2024": 38, …}) without listing rows.
 */
export async function fetchPyqYears(
  signal?: AbortSignal,
): Promise<{ year: number; count: number }[]> {
  const res = await fetch('/api/pyq', { signal, headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`pyq years failed (${res.status})`)
  const body = (await res.json()) as { years?: Record<string, number> }
  return Object.entries(body.years ?? {})
    .map(([y, n]) => ({ year: Number(y), count: Number(n) }))
    .filter((r) => Number.isFinite(r.year) && r.year > 0 && r.count > 0)
    .sort((a, b) => b.year - a.year)
}

export interface TrackerTopic {
  topic: string
  count: number
}

export interface TrackerSummary {
  days: number
  queries: number
  topics: TrackerTopic[]
}

export async function fetchTracker(
  days: 7 | 30,
  signal?: AbortSignal,
): Promise<TrackerSummary> {
  const res = await fetch(`/api/tracker?days=${days}`, { signal })
  if (!res.ok) throw new Error(`tracker failed (${res.status})`)
  const body = (await res.json()) as Partial<TrackerSummary>
  return {
    days: typeof body.days === 'number' ? body.days : days,
    queries: typeof body.queries === 'number' ? body.queries : 0,
    topics: Array.isArray(body.topics)
      ? body.topics.filter(
          (t) => t && typeof t.topic === 'string' && typeof t.count === 'number',
        )
      : [],
  }
}
