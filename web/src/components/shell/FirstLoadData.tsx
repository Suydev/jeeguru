import { useEffect, useRef, useState } from 'react'

import { LoadingData } from '@/components/shell/LoadingData'
import { preloadBrowserData, type PreloadSizes } from '@/lib/browserData'
import { startGuruRankNow } from '@/lib/gururank'
import { recordAppError } from '@/lib/errorLog'
import { plainDataError } from '@/lib/dataFetchCore'

/**
 * First-load gate: downloads the study-data map (catalogue + drill
 * metadata) AND the GuruRank smart-search model + WASM engine with
 * real progress, once — upfront and visible, never silently during
 * the first search. Weak/data-saver devices skip the model. When
 * everything is already on the device this renders nothing (the
 * model still warms in the background). On failure: plain words
 * + Try again, with a quiet way through (server fallback still works).
 */
function fmtMB(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  return (mb >= 10 ? Math.round(mb).toString() : mb.toFixed(1)) + ' MB'
}

export function FirstLoadData() {
  const [phase, setPhase] = useState<'checking' | 'loading' | 'done' | 'error' | 'gone'>('checking')
  const [bytes, setBytes] = useState({ done: 0, total: 0 })
  const [sizes, setSizes] = useState<PreloadSizes | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined)
  const started = useRef(false)

  useEffect(() => {
    if (started.current && attempt === 0) return
    started.current = true
    let live = true
    preloadBrowserData((done, total, measured) => {
      if (!live) return
      setBytes({ done, total })
      setSizes(measured)
      setPhase((p) => (p === 'checking' || p === 'error' ? 'loading' : p))
    })
      .then((result) => {
        // Pieces are on device (just downloaded or already cached):
        // warm the model now so the first search never waits on it.
        startGuruRankNow()
        if (!live) return
        setPhase(result === 'cached' ? 'gone' : 'done')
      })
      .catch((err: unknown) => {
        // Name the failing step in the error log — this catch used to
        // swallow it, so a FAILED overlay left no trace of which piece
        // or check broke (2026-12-10 fresh-login defect).
        // Plain words only, even in the error log the student can
        // open: no internal step names, no browser jargon.
        recordAppError('App', 'api', plainDataError(err))
        if (live) {
          setErrorMessage(plainDataError(err))
          setPhase('error')
        }
      })
    return () => {
      live = false
    }
  }, [attempt])

  // Connection came back: resume by itself — the student should not
  // have to notice and tap Try again. Saved bytes continue, never
  // restart (lib/browserData resumable pieces).
  useEffect(() => {
    if (phase !== 'error') return
    const onOnline = () => setAttempt((a) => a + 1)
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [phase])

  if (phase === 'checking' || phase === 'gone') return null
  return (
    <>
      <LoadingData
        state={phase === 'error' ? 'error' : phase === 'done' ? 'done' : 'loading'}
        message={
          sizes && sizes.modelBytes > 0
            ? 'This happens once. Downloading the study map and the smart-search model together, so search is ready when you are.'
            : 'This happens once. This first download is only the study map — search packs load when you search.'
        }
        doneBytes={bytes.done}
        totalBytes={bytes.total}
        showSize={bytes.total > 0}
        sizeText={
          sizes && bytes.total > 0
            ? sizes.modelBytes > 0
              ? `Study map + smart search ${fmtMB(bytes.done)} of ${fmtMB(sizes.mapBytes + sizes.modelBytes)} · search packs (${fmtMB(sizes.searchBytes)}) load when you search`
              : `Study map ${fmtMB(bytes.done)} of ${fmtMB(sizes.mapBytes)} · search packs (${fmtMB(sizes.searchBytes)}) load when you search`
            : undefined
        }
        progress={bytes.total > 0 ? bytes.done / bytes.total : 0}
        errorMessage={errorMessage}
        onRetry={() => {
          setPhase('loading')
          setAttempt((a) => a + 1)
        }}
        onRevealDone={() => setPhase('gone')}
      />
      {phase === 'error' && (
        <button
          type="button"
          onClick={() => setPhase('gone')}
          className="fixed inset-x-0 bottom-10 z-[10000] mx-auto w-fit cursor-pointer text-sm text-[var(--text-2)] underline underline-offset-4"
        >
          Continue without it for now
        </button>
      )}
    </>
  )
}
