import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, BookOpenCheck, RefreshCw } from 'lucide-react'
import { cn } from 'cn'

import { Button } from '@/components/ui/button'
import { fetchPyqMeta, type PyqChapterMeta } from '@/lib/api'
import { aggregateDrillStats } from '@/lib/drillStats'
import { buildMasteryTiles, resolveTileChapter, type MasteryBand } from '@/lib/masteryMap'
import { listAttempts } from '@/lib/pyqAttemptStore'

export interface MasteryMapProps {
  onPickChapter: (chapter: PyqChapterMeta) => void
  onBack?: () => void
  className?: string
}

const SUBJECTS = ['physics', 'chemistry', 'mathematics'] as const
const BAND_CLASS: Record<MasteryBand, string> = {
  'not-tried': 'border-border bg-raised/40 text-ink-3',
  weak: 'border-error/35 bg-error/8 text-error',
  developing: 'border-highlight/35 bg-highlight/8 text-highlight',
  strong: 'border-success/35 bg-success/8 text-success',
}

function subjectLabel(subject: string): string {
  return subject === 'mathematics' ? 'Maths' : subject[0].toUpperCase() + subject.slice(1)
}

export default function MasteryMap({ onPickChapter, onBack, className }: MasteryMapProps) {
  const [chapters, setChapters] = useState<PyqChapterMeta[]>([])
  const [extraChapters, setExtraChapters] = useState<Record<string, string[]>>({})
  const [subject, setSubject] = useState<string>('physics')
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = () => {
    const ctrl = new AbortController()
    setLoading(true)
    setError(null)
    void fetchPyqMeta(ctrl.signal)
      .then((meta) => {
        setChapters(meta.chapterDetails)
        setExtraChapters(meta.extraChapters ?? {})
        setTotal(meta.total)
      })
      .catch((reason: unknown) => {
        if (!ctrl.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not load chapter counts')
      })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false) })
    return ctrl
  }

  useEffect(() => {
    const ctrl = load()
    return () => ctrl.abort()
  }, [])

  const stats = useMemo(
    () => aggregateDrillStats(listAttempts(), { extraChapters }).chapters,
    [chapters, extraChapters],
  )
  const tiles = useMemo(
    () => buildMasteryTiles(chapters, stats).filter((tile) => tile.subject === subject),
    [chapters, stats, subject],
  )

  return (
    <section className={cn('space-y-4', className)} aria-label="Chapter mastery map">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            {onBack && <Button variant="ghost" size="icon-sm" aria-label="Back to Practice" onClick={onBack}><ArrowLeft /></Button>}
            <BookOpenCheck className="size-4 text-highlight" />
            <h2 className="text-ui font-semibold">Chapter mastery</h2>
          </div>
          <p className="mt-1 text-meta text-ink-3">Accuracy from checked drills · {total.toLocaleString('en-IN')} questions in the bank</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Refresh mastery map" onClick={() => load()}><RefreshCw /></Button>
      </div>

      <div className="flex gap-1 rounded-lg bg-raised p-1" role="tablist" aria-label="Subject">
        {SUBJECTS.map((item) => (
          <button key={item} type="button" role="tab" aria-selected={subject === item} onClick={() => setSubject(item)}
            className={cn('h-8 flex-1 rounded-md px-2 text-meta font-medium transition-colors', subject === item ? 'bg-panel text-foreground' : 'text-ink-3 hover:text-foreground')}>
            {subjectLabel(item)}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-meta text-ink-3" aria-label="Mastery legend">
        <span>Muted: Not tried yet</span><span className="text-error">Red: under 50%</span><span className="text-highlight">Amber: 50–74%</span><span className="text-success">Green: 75%+</span>
      </div>

      {loading && <p className="py-8 text-center text-ui text-ink-3">Loading true chapter counts…</p>}
      {error && (
        <div className="rounded-lg border border-error/30 bg-error/8 p-3 text-ui text-error">
          <p>{error}</p>
          <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => load()}>
            <RefreshCw /> Retry
          </Button>
        </div>
      )}
      {!loading && !error && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-live="polite">
          {tiles.map((tile) => (
            <button key={`${tile.id}::${tile.subject}`} type="button" onClick={() => onPickChapter(resolveTileChapter(chapters, tile)!)}
              aria-label={`${tile.name}, ${tile.label}, ${tile.bankCount} questions. Start drill`}
              className={cn('min-h-28 rounded-xl border p-3 text-left transition-colors hover:border-border-interactive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-highlight', BAND_CLASS[tile.band])}>
              <span className="block text-lg font-semibold tabular-nums">{tile.label}</span>
              <span className="mt-1 block text-ui font-medium text-foreground">{tile.name}</span>
              <span className="mt-2 block text-meta text-ink-3">{tile.bankCount.toLocaleString('en-IN')} questions{tile.attempted ? ` · ${tile.attempted} tried` : ''}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
