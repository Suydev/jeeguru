import { useEffect, useMemo, useRef, useState } from 'react'

import type { InteractiveSolutionWalkData } from '@/components/solution/types'
import { loadMathJax } from '@/lib/mathjax'
import { WalkRecorder, type WalkRecordContext } from '@/lib/walkRecord'
import { HumanPointerCanvas, type PointerRect } from '@/lib/humanPointer'
import { JEEGURU_QIS_LESSON_KEY, QIS_PLAYER_VERSION, toQisBundle, toQisQuestion, type QisClips } from './lessonAdapter'
import { LiveTeacherPanel, qisLiveEnabled } from './LiveTeacherPanel'

interface QisRuntime {
  destroy(): void
}

interface QisMessage {
  qis?: number
  type?: string
  height?: number
  on?: boolean
  request?: boolean
  code?: string
  detail?: string
  key?: string
}

export function QisPlayerMount({
  walk,
  clips,
  className,
  onBackToAnswer,
  recordContext,
  boardHero = true,
  unvoicedNote = false,
}: {
  walk: InteractiveSolutionWalkData
  clips?: QisClips
  className?: string
  onBackToAnswer?: () => void
  /** When present, the walk is quietly remembered for the teacher
   *  (lib/walkRecord.ts): the chat it belongs to, so later follow-ups
   *  in that chat can build on what happened in the walk. Absent on
   *  surfaces with nothing to remember for (the public fixture). */
  recordContext?: WalkRecordContext
  /** Board-hero full-screen shell. Fixture surfaces pass false so
   *  their page layout/screenshots keep meaning inline. */
  boardHero?: boolean
  /** Voice failed: note must ride INSIDE the full-screen overlay,
   *  a sibling under it would be covered and invisible. */
  unvoicedNote?: boolean
}) {
  const frameRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(240)
  // Board-hero shell (Suyash, 2026-12-11: walk was trash vs Quizrr
  // because it opened as a short inline card — question hero, board
  // squeezed, shell CSS in vendor slice1.css only applies inside the
  // lesson modal). The walk now opens full-screen from the first
  // frame: board fills, question is a strip/rail, one header, one
  // dock. Closing (player sends fullscreen request=false) returns to
  // the answer through onBackToAnswer below, as before.
  const [fullscreen, setFullscreen] = useState(boardHero)
  const fullRef = useRef(boardHero)
  const backRef = useRef(onBackToAnswer)
  backRef.current = onBackToAnswer
  const [error, setError] = useState<string | null>(null)
  const [liveOpen, setLiveOpen] = useState(false)
  const liveFlag = qisLiveEnabled()
  const [attempt, setAttempt] = useState(0)
  // One recorder per walk, created with the FIRST context it is given
  // (the chat the walk was launched from — later renders of the same
  // walk must not move the memory to a different chat).
  const recorderRef = useRef<{ walkId: string; recorder: WalkRecorder | null } | null>(null)
  if (!recorderRef.current || recorderRef.current.walkId !== walk.walkId) {
    recorderRef.current = {
      walkId: walk.walkId,
      recorder: recordContext ? new WalkRecorder(walk, recordContext) : null,
    }
  }
  const recorder = recorderRef.current.recorder
  const pointerCanvasRef = useRef<HTMLCanvasElement | null>(null)
  // Human red pointer on the real QIS board (Suyash, 2026-12-11):
  // the teacher circles the figure / underlines the spoken concept
  // like a hand on a tablet — wobbly, overshoot, then it vanishes
  // (lib/humanPointer.ts, shared with the sheet teacher). A new
  // caption line is the voice starting that line; the gesture reveal
  // is driven by the playing Neerja clip's own clock
  // (currentTime/duration), timed fallback only if no clip is found.
  useEffect(() => {
    const root = rootRef.current
    const canvas = pointerCanvasRef.current
    if (!root || !canvas) return
    const pointer = new HumanPointerCanvas(canvas)
    let lastCaption = ''
    let gesture: { setProgress: (f: number) => void; finish: () => void } | undefined
    let raf = 0
    const localRect = (el: Element): PointerRect => {
      const frame = frameRef.current?.getBoundingClientRect()
      const r = el.getBoundingClientRect()
      return { left: r.left - (frame?.left ?? 0), top: r.top - (frame?.top ?? 0), width: r.width, height: r.height }
    }
    const pickTarget = (): { el: Element; kind: 'circle' | 'underline' } | null => {
      const figures = root.querySelectorAll('svg, img')
      for (let i = figures.length - 1; i >= 0; i--) {
        const r = figures[i].getBoundingClientRect()
        if (r.width > 80 && r.height > 60) return { el: figures[i], kind: 'circle' }
      }
      const now = root.querySelector('.l5-say .now') ?? root.querySelector('.l5-say')
      return now ? { el: now, kind: 'underline' } : null
    }
    const driveFromVoice = () => {
      const audio = [...document.querySelectorAll('audio')]
        .find((a) => !a.paused && a.duration > 0 && Number.isFinite(a.duration))
      if (audio && gesture) {
        gesture.setProgress(audio.currentTime / audio.duration)
        if (audio.ended) gesture.finish()
      }
      raf = requestAnimationFrame(driveFromVoice)
    }
    raf = requestAnimationFrame(driveFromVoice)
    const observer = new MutationObserver(() => {
      const caption = root.querySelector('.l5-say')?.textContent?.trim() ?? ''
      if (!caption || caption === lastCaption) return
      lastCaption = caption
      const target = pickTarget()
      if (!target) return
      gesture?.finish()
      gesture = pointer.gesture(target.kind, () => {
        const picked = pickTarget()
        return picked ? localRect(picked.el) : null
      }, { voiceDriven: true, hold: 1500 })
      // Voice-failure fallback: if no clip ever drives it, the hand
      // still completes and vanishes instead of freezing mid-stroke.
      window.setTimeout(() => { gesture?.setProgress(1); gesture?.finish() }, 4000)
    })
    observer.observe(root, { subtree: true, childList: true, characterData: true })
    return () => { observer.disconnect(); cancelAnimationFrame(raf); pointer.destroy() }
  }, [attempt])
  // MathJax only inside a walk (see lib/mathjax.ts).
  useEffect(() => { void loadMathJax() }, [])
  // Full-screen board: page behind must not scroll under it.
  useEffect(() => {
    if (!fullscreen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [fullscreen])
  // While a walk is mounted, the page holds a media session: the
  // walk's voice is media playback, and naming the session is what
  // puts it on the phone's media controls — and keeps the tab
  // treated as a playing-media tab (the kind browsers do not freeze
  // or throw away) while the student is in another app.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: walk.question,
        artist: 'JEE Guru — guided walk',
      })
    } catch { /* a browser without media sessions: the walk still plays */ }
    return () => {
      try { navigator.mediaSession.metadata = null } catch { /* no-op */ }
    }
  }, [walk.walkId, walk.question])
  // The student's language pick inside the player (the start chooser
  // or the in-walk toggle) is remembered on this device, so the NEXT
  // walk is generated in that language from the start. The player
  // announces picks on window events (its own analytics channel);
  // its runtime reports only the structured walk events above.
  useEffect(() => {
    const remember = (lang: unknown) => {
      if (lang === 'en' || lang === 'hi') {
        try { localStorage.setItem('jeeguru.walkLang', lang) } catch { /* private mode */ }
      }
    }
    const onTrack = (event: Event) => {
      const detail = (event as CustomEvent<{ name?: string; tags?: { lang?: unknown } }>).detail
      if (detail?.name === 'qis_solution_pick' || detail?.name === 'qis_language') {
        remember(detail.tags?.lang)
      }
    }
    const onLang = (event: Event) => {
      remember((event as CustomEvent<unknown>).detail)
    }
    window.addEventListener('gs-track', onTrack)
    window.addEventListener('gs-lang', onLang)
    return () => {
      window.removeEventListener('gs-track', onTrack)
      window.removeEventListener('gs-lang', onLang)
    }
  }, [])
  // The player signals 'ready'/'size' once it is actually alive. Until
  // then the mount used to be a silent blank box — the building state
  // "went away" and nothing replaced it. Show an opening line, and if
  // no signal arrives in 20 s, land on the error state below instead.
  const [started, setStarted] = useState(false)
  const bundle = useMemo(() => toQisBundle(walk, clips), [walk, clips])
  const question = useMemo(() => toQisQuestion(walk), [walk])

  useEffect(() => {
    const frame = frameRef.current
    const root = rootRef.current
    if (!frame || !root) return

    let runtime: QisRuntime | null = null
    let dead = false
    const channel = new MessageChannel()
    const place = () => ({
      qis: 1,
      type: 'place',
      left: 0,
      top: 0,
      width: frame.clientWidth || window.innerWidth,
      scale: 1,
      mode: fullRef.current ? 'window' as const : 'inline' as const,
    })
    const init = () => ({
      qis: 1,
      type: 'init',
      question,
      test: [question],
      available: [JEEGURU_QIS_LESSON_KEY],
      user: { id: 'jeeguru-local-student', tourDone: true },
      context: { packId: 'jeeguru', testId: walk.walkId, exam: 'JEE' },
      bundle,
      content: {},
      theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
      place: { left: 0, top: 0, width: frame.clientWidth || window.innerWidth, scale: 1, mode: fullRef.current ? 'window' as const : 'inline' as const },
      caps: ['closeFeedback', 'momentFeedback', 'layoutMode'],
      entry: 'walk',
    })

    let signalled = false
    let modalSeen = false
    const watchdog = window.setTimeout(() => {
      if (!signalled) setError('The walk did not start this time. Your written answer is still there.')
    }, 20_000)

    channel.port1.onmessage = (event: MessageEvent<QisMessage>) => {
      const message = event.data
      if (!message || message.qis !== 1) return
      if (message.type === 'ready' || message.type === 'size') {
        signalled = true
        window.clearTimeout(watchdog)
        setStarted(true)
      }
      if (message.type === 'ready') channel.port1.postMessage(init())
      if (message.type === 'size' && Number.isFinite(message.height)) {
        setHeight(Math.max(180, Math.min(Number(message.height), window.innerHeight - 24)))
      }
      if (message.type === 'fullscreen') {
        // Two different signals share this type. {request} is the
        // student tapping the player's full-screen/close button.
        // {on} is the player reporting whether its lesson modal is
        // open yet — and its FIRST report is on:false, sent before
        // the modal opens. Treating that as "close" threw the
        // student back to the answer the moment the walk opened
        // (2026-12-12: skeleton flashed, walk vanished, never came).
        // Only an explicit request:false closes; on:false before
        // the modal opens is ignored, the board stays full-screen.
        if (message.on === true) modalSeen = true
        if (message.request === undefined && message.on === false && boardHero && !modalSeen) return
        const next = message.request ?? message.on ?? false
        fullRef.current = next
        setFullscreen(next)
        // The player decides phone-vs-laptop layout from the frame's size
        // when it is built (inline, short) and re-asks only on a window
        // resize or its gs-layout event. Going full screen changes the
        // frame without either, so a desktop walk could stay in the phone
        // column. Ask again once the new size has painted.
        requestAnimationFrame(() => window.dispatchEvent(new Event('gs-layout')))
        window.setTimeout(() => window.dispatchEvent(new Event('gs-layout')), 400)
        channel.port1.postMessage({ qis: 1, type: 'fullscreenState', on: next, supported: true })
        // One exit path: any fullscreen-off in board-hero mode is
        // "back to the answer" — never drop to the squeezed inline
        // card. Without a back handler (fixture) it just inlines.
        if (!next && boardHero) backRef.current?.()
      }
      if (message.type === 'needBundle') channel.port1.postMessage({ qis: 1, type: 'bundle', bundle })
      if (message.type === 'feedback' && message.key) {
        channel.port1.postMessage({ qis: 1, type: 'feedbackSaved', key: message.key })
      }
      if (message.type === 'error') {
        // A failed voice clip is NOT fatal: the player itself drops
        // that line to timed captions and plays on (gs-data clip()
        // rejects into the line's caption). The report that rides
        // along with it used to land here as a fatal error and
        // replace the whole walk with "could not open" — one bad
        // clip killed the lesson. Clip reports (and a missing audio
        // file) are the player's own business; only a real player
        // failure reaches the student, and only in plain words —
        // never a code, a path or a URL (invisible mechanism).
        const detail = message.detail ?? ''
        const voiceOnly = message.code === 'clip'
          || (message.code === 'missing' && /^(blob:|assets\/audio\/)/.test(detail))
        if (!voiceOnly) {
          setError('The walk stopped this time. Your written answer is still there.')
        }
      }
    }
    channel.port1.start()

    const resize = () => channel.port1.postMessage(place())
    window.addEventListener('resize', resize)
    // No visibility forwarding: the tab hiding used to be relayed to
    // the player as 'pause' (and showing it again as 'resume'), which
    // stopped the walk whenever the student switched tab or app
    // (Suyash's report, 2026-12-09). The walk now plays on in the
    // background — the player's voice is a media element and its
    // board follows the voice's own clock — so there is nothing to
    // relay: leaving and returning are not playback events.

    void (import('../../vendor/qis/runtime.js') as Promise<{ createRuntime: typeof import('../../vendor/qis/runtime').createRuntime }>)
      .then(({ createRuntime }) => {
        if (dead) return
        runtime = createRuntime({
          frame, root, version: QIS_PLAYER_VERSION, port: channel.port2,
          // The player's own analytics events are the walk's memory
          // source: gate picks, detour opens, the closing summary.
          onEvent: (...args: unknown[]) => {
            recorder?.handleEvent(
              typeof args[0] === 'string' ? args[0] : '',
              (args[1] ?? {}) as Record<string, unknown>)
          },
        })
      })
      .catch(() => setError('The walk could not start this time. Your written answer is still there.'))

    return () => {
      dead = true
      window.clearTimeout(watchdog)
      window.removeEventListener('resize', resize)
      channel.port1.onmessage = null
      channel.port1.close()
      runtime?.destroy()
      // Destroying the runtime closes the player, which emits its
      // closing summary through onEvent above; when no summary came
      // (the walk was cut short), this sends the partial memory as an
      // abandoned walk instead. A no-op after a real close.
      recorder?.flushAbandoned()
    }
  }, [bundle, question, walk.walkId, recorder, attempt, boardHero])

  if (liveOpen) return <LiveTeacherPanel walk={walk} onClose={() => setLiveOpen(false)} />
  if (error) return <section className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#15181f] p-6 text-center text-[#eef0f6]" role="alert" data-qis-error>
    <p className="font-serif text-body">The guided walk could not open.</p>
    <p className="mt-1 text-ui opacity-80">{error}</p>
    <div className="mt-3 flex items-center gap-4">
      <button type="button" className="text-ui font-medium text-highlight underline underline-offset-4"
        onClick={() => { setError(null); setStarted(false); setAttempt((n) => n + 1) }}>
        Try again
      </button>
      {onBackToAnswer && (
        <button type="button" className="text-ui font-medium text-highlight underline underline-offset-4"
          onClick={onBackToAnswer}>
          Back to the answer
        </button>
      )}
    </div>
  </section>

  return <section
    className={`${fullscreen ? 'fixed inset-0 z-50 bg-background' : ''} ${className ?? ''}`}
    style={{
      containerType: 'size', containerName: 'qis-vp', overflow: 'clip', willChange: 'transform',
      // The section needs an explicit height: container-type: size makes
      // its height independent of its contents, so without one it
      // collapses to 0px and the whole player is invisible (the frame
      // inside is 180px+ but clipped by the 0px section). The height
      // state is the player's own reported height, already used by the
      // frame below, so the section always matches it.
      height: fullscreen ? '100dvh' : height,
    }}
    data-qis-player
    data-qis-board-hero={fullscreen ? 'on' : 'off'}
  >
    <div
      ref={frameRef}
      className="qis-frame relative w-full"
      style={{ minHeight: fullscreen ? '100dvh' : height, height: fullscreen ? '100dvh' : height }}
    >
      {liveFlag && (
        <button type="button" onClick={() => setLiveOpen(true)}
          style={{ position: 'absolute', right: 12, top: 12, zIndex: 5, minHeight: 44, padding: '0 18px', borderRadius: 999, border: 0, background: '#b9c6ff', color: '#141a2e', fontWeight: 800 }}>
          Live teacher
        </button>
      )}
      <div id="guided-root" ref={rootRef} />
      <canvas ref={pointerCanvasRef} aria-hidden data-qis-human-pointer
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 4 }} />
      {unvoicedNote && (
        <p className="absolute inset-x-0 bottom-24 z-[6] text-center text-ui text-ink-2" role="note" data-walk-unvoiced>
          Voice couldn&rsquo;t load this time — the walk plays with captions.
        </p>
      )}
      {!started && (
        <div className="absolute inset-0 z-[7] flex flex-col bg-[#15181f] px-5 py-8 text-[#eef0f6]" role="status" data-qis-opening>
          <div className="mx-auto w-full max-w-3xl" aria-hidden="true">
            <div className="h-7 w-2/3 animate-pulse rounded-lg bg-white/10 motion-reduce:animate-none" />
            <div className="mt-8 space-y-4">
              <div className="h-5 w-11/12 animate-pulse rounded bg-white/10 motion-reduce:animate-none" />
              <div className="h-5 w-4/5 animate-pulse rounded bg-white/10 motion-reduce:animate-none" />
              <div className="h-5 w-3/5 animate-pulse rounded bg-white/10 motion-reduce:animate-none" />
            </div>
          </div>
          <p className="mt-auto text-center text-ui opacity-80">Opening the walk…</p>
        </div>
      )}
    </div>
  </section>
}
