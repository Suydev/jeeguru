import { useEffect, useState } from 'react'

import PyqDrillScreen from '@/components/drill/PyqDrillScreen'
import { fetchPyqMeta, type PyqChapterMeta } from '@/lib/api'

/** Public production-component harness for the no-cloud browser gate. */
export default function DrillFixturePage() {
  const [chapter, setChapter] = useState<PyqChapterMeta | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    void fetchPyqMeta(ctrl.signal)
      .then((meta) => {
        const found = meta.chapterDetails.find((item) =>
          item.name === 'Functions' && item.subject === 'mathematics',
        )
        if (!found) throw new Error('Functions is absent from PYQ meta')
        setChapter(found)
      })
      .catch((reason: unknown) => {
        if (!ctrl.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not load drill fixture')
      })
    return () => ctrl.abort()
  }, [])

  if (error) return <p role="alert" className="min-h-dvh bg-background p-6 text-error">{error}</p>
  if (!chapter) return <p className="min-h-dvh bg-background p-6 text-ink-3">Loading Functions drill…</p>

  return (
    <PyqDrillScreen
      chapter={chapter}
      onExit={() => window.location.assign('/')}
      onWalk={() => undefined}
    />
  )
}
