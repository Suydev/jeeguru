// web/src/components/studio/SeriesView.tsx
import { ArrowLeft, Check, LoaderCircle, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { QisPlayerMount } from '@/components/qis/QisPlayerMount'
import type { InteractiveSolutionWalkData } from '@/components/solution/types'
import { Button } from '@/components/ui/button'
import { fetchWalk } from '@/lib/walkApi'
import type { StudioArtefact, StudioEpisode } from '@/lib/studioStore'

/**
 * Honest client-side board check: the walk player draws on real
 * <canvas> elements (vendor/qis/engine/board.js), so once an episode
 * first plays we sample the largest canvas inside the player for
 * ink — pixels that differ from the board's own background. Ink
 * found = the board is really showing writing/drawing, and the
 * episode earns its tick. No canvas, an unreadable canvas, or no
 * ink within the wait = no tick and no claim; the server-side
 * checked flag (episode.checked) still shows when it ran. Whether
 * a promised figure specifically rendered cannot be told apart from
 * handwriting ink here, so we never claim that.
 */
function boardInkRatio(root: HTMLElement): number | null {
  const canvases = Array.from(root.querySelectorAll('canvas'))
    .filter((c) => c.width > 40 && c.height > 40)
    .sort((a, b) => b.width * b.height - a.width * a.height)
  const canvas = canvases[0]
  if (!canvas) return null
  try {
    const size = 64
    const probe = document.createElement('canvas')
    probe.width = size
    probe.height = size
    const ctx = probe.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(canvas, 0, 0, size, size)
    const data = ctx.getImageData(0, 0, size, size).data
    // Background = the most common corner colour; ink = pixels that
    // differ from it (or are opaque where the board is transparent).
    const corner = [data[0], data[1], data[2], data[3]]
    let ink = 0
    let total = 0
    for (let i = 0; i < data.length; i += 4) {
      total += 1
      const diff =
        Math.abs(data[i] - corner[0]) +
        Math.abs(data[i + 1] - corner[1]) +
        Math.abs(data[i + 2] - corner[2]) +
        Math.abs(data[i + 3] - corner[3])
      if (diff > 60) ink += 1
    }
    return total > 0 ? ink / total : null
  } catch {
    return null // tainted/unreadable canvas: no claim either way
  }
}

/**
 * A lecture series: a playlist of episodes, each one a guided
 * whiteboard walk. Episodes are made when the student presses play
 * (not all upfront), with Guru's stage messages showing while the
 * lesson is being prepared; a made episode is kept for the sitting
 * so replaying it is instant.
 */
export function SeriesView({ item }: { item: StudioArtefact }) {
  const episodes = item.episodes ?? []
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [stage, setStage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [walks, setWalks] = useState<Record<string, InteractiveSolutionWalkData>>(
    {},
  )
  const abortRef = useRef<AbortController | null>(null)
  const playerWrapRef = useRef<HTMLDivElement>(null)
  /** Episodes whose board we have seen ink on, this sitting. */
  const [inkChecked, setInkChecked] = useState<Record<string, boolean>>({})

  useEffect(() => () => abortRef.current?.abort(), [])

  // First play of an episode: poll the board for ink for up to ~25 s
  // (the teacher writes as the voice goes, so early frames may be
  // legitimately near-blank). Only a positive sighting earns a tick.
  const playingWalk = playingId ? walks[playingId] : undefined
  useEffect(() => {
    if (!playingId || !playingWalk || inkChecked[playingId]) return
    let live = true
    let tries = 0
    const timer = window.setInterval(() => {
      tries += 1
      const root = playerWrapRef.current
      const ratio = root ? boardInkRatio(root) : null
      if (live && ratio !== null && ratio > 0.002) {
        setInkChecked((prev) => ({ ...prev, [playingId]: true }))
        window.clearInterval(timer)
      } else if (tries >= 25) {
        window.clearInterval(timer)
      }
    }, 1000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [playingId, playingWalk, inkChecked])

  const playing = episodes.find((e) => e.id === playingId) ?? null
  const walk = playing ? walks[playing.id] : undefined

  const play = async (episode: StudioEpisode) => {
    abortRef.current?.abort()
    setPlayingId(episode.id)
    setError(null)
    if (walks[episode.id]) {
      setStage(null)
      return
    }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setStage('Preparing your lesson…')
    try {
      const data = await fetchWalk(
        {
          question: episode.question,
          answer: episode.answer,
          passages: [],
          scope: 'notes',
        },
        {
          signal: ctrl.signal,
          onStatus: (message) => {
            if (!ctrl.signal.aborted) setStage(message)
          },
        },
      )
      if (ctrl.signal.aborted) return
      setWalks((prev) => ({ ...prev, [episode.id]: data }))
      setStage(null)
    } catch (err) {
      if (ctrl.signal.aborted) return
      setStage(null)
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'This episode could not be prepared. Give it a moment and try again.',
      )
    }
  }

  if (playing) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <button
          type="button"
          onClick={() => {
            abortRef.current?.abort()
            setPlayingId(null)
            setStage(null)
            setError(null)
          }}
          className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-full px-2 text-ui font-medium whitespace-nowrap text-ink-2 hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden /> All episodes
        </button>
        <h4 className="text-body font-semibold break-words">{playing.title}</h4>
        {walk ? (
          <>
            <div ref={playerWrapRef} className="min-w-0">
              <QisPlayerMount
                walk={walk}
                onBackToAnswer={() => setPlayingId(null)}
              />
            </div>
            {playing.checked || inkChecked[playing.id] ? (
              <p className="inline-flex items-center gap-1.5 text-meta font-semibold text-success">
                <Check className="size-3.5" aria-hidden />
                Board checked — the writing is showing
              </p>
            ) : null}
          </>
        ) : error ? (
          <div className="rounded-2xl border border-border bg-panel px-4 py-4">
            <p role="alert" className="text-ui text-error break-words">
              {error}
            </p>
            <Button className="mt-3 min-h-11" onClick={() => void play(playing)}>
              Try again
            </Button>
          </div>
        ) : (
          <div
            className="flex items-center gap-2.5 rounded-2xl border border-border bg-panel px-4 py-5"
            role="status"
          >
            <LoaderCircle
              className="size-5 flex-none animate-spin text-highlight"
              aria-hidden
            />
            <p className="text-ui text-ink-2 break-words">
              {stage ?? 'Preparing your lesson…'}
            </p>
          </div>
        )}
      </div>
    )
  }

  if (episodes.length === 0) {
    return (
      <p className="py-4 text-center text-ui text-ink-3">
        This series has no episodes yet.
      </p>
    )
  }

  return (
    <ol className="flex flex-col gap-2">
      {episodes.map((episode, i) => (
        <li key={episode.id}>
          <button
            type="button"
            onClick={() => void play(episode)}
            className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border bg-panel px-4 py-3 text-left transition-colors hover:border-border-strong hover:bg-raised"
          >
            <span className="flex size-10 flex-none items-center justify-center rounded-full bg-highlight/12 text-highlight">
              <Play className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-body font-medium break-words">
                {episode.title}
              </span>
              <span className="block text-meta text-ink-3">
                Episode {i + 1} of {episodes.length}
                {walks[episode.id] ? ' · ready to replay' : ''}
                {episode.checked || inkChecked[episode.id]
                  ? ' · board checked ✓'
                  : ''}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  )
}
