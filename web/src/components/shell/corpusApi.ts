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
  // Browser-direct first (zero-Vercel CPU): notes search runs on the
  // student device over Cloudflare/GitHub data pieces and returns the
  // same diagrams with direct storage URLs. /api/diagrams is fallback.
  try {
    const { browserDataEnabled } = await import('@/lib/browserData')
    if (browserDataEnabled()) {
      const { browserNotesSearch } = await import('@/lib/browserSearch')
      const out = await browserNotesSearch(q, 8, null, signal)
      const hits = out.diagrams
        .filter((d) => Boolean(d && d.url))
        .map((d) => ({
          path: d.path, file: d.file, page: d.page,
          caption: d.topic ?? null, url: d.url,
        }))
      if (hits.length) return hits
    }
  } catch (err) {
    if (signal?.aborted) throw err
  }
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
  // Browser-direct first: count years from the bank-meta piece fetched
  // straight from Cloudflare/GitHub storage. /api/pyq is fallback only.
  try {
    const { browserDataEnabled, loadBankMeta } = await import('@/lib/browserData')
    if (browserDataEnabled()) {
      const rows = await loadBankMeta(signal)
      const counts = new Map<number, number>()
      for (const r of rows) if (r.year) counts.set(r.year, (counts.get(r.year) ?? 0) + 1)
      const years = [...counts.entries()]
        .map(([year, count]) => ({ year, count }))
        .sort((a, b) => b.year - a.year)
      if (years.length) return years
    }
  } catch (err) {
    if (signal?.aborted) throw err
  }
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
