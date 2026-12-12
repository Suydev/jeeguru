import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, RotateCcw } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'

import { Button } from '@/components/ui/button'
import type { WalkRequest } from '@/lib/walkApi'
import type { WalkRecordContext } from '@/lib/walkRecord'
import { voiceEnabled } from '@/lib/tts'
import { recordModelError } from '@/lib/errorLog'
import { prefetchWalkClips } from '@/lib/walkVoice'
import { QisPlayerMount } from '@/components/qis/QisPlayerMount'
import type { QisClips } from '@/components/qis/lessonAdapter'
import { useInteractiveWalk } from './useInteractiveWalk'
import type {
  InteractiveSolutionWalkData,
  SolutionEvidenceChip,
  StuckBranchRenderer,
} from './types'

function Shell({ children, onBackToAnswer }: {
  children: ReactNode
  onBackToAnswer?: () => void
}) {
  // Full board from the first frame (2026-12-12: the building state
  // was a small strip above the composer — a little box at the side
  // that vanished; the student never saw a board coming). Building,
  // voice-wait and error all wear the board's own size and tokens
  // (--wb-board #15181f), so the real board replaces the skeleton
  // in place with no jump. Skeleton lines are board-shaped: title,
  // handwriting rows, a gate card, caption dock.
  return <section
    className="fixed inset-0 z-50 flex flex-col bg-[#15181f] text-[#eef0f6]"
    data-walk-shell
    data-walk-board-skeleton
  >
    <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
      {onBackToAnswer && <Button variant="ghost" size="sm" className="-ml-2 min-h-11 text-[#eef0f6]"
        onClick={onBackToAnswer}>
        <ArrowLeft data-icon="inline-start" /> Answer
      </Button>}
      <p className="text-meta font-medium tracking-[0.12em] uppercase opacity-70">Guided walk</p>
    </div>
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-5 py-8" aria-hidden="true">
      <div className="h-7 w-2/3 animate-pulse rounded-lg bg-white/10 motion-reduce:animate-none" />
      <div className="mt-8 space-y-4">
        <div className="h-5 w-11/12 animate-pulse rounded bg-white/10 motion-reduce:animate-none" />
        <div className="h-5 w-4/5 animate-pulse rounded bg-white/10 motion-reduce:animate-none" />
        <div className="h-5 w-3/5 animate-pulse rounded bg-white/10 motion-reduce:animate-none" />
        <div className="h-5 w-2/3 animate-pulse rounded bg-white/[0.07] motion-reduce:animate-none" />
      </div>
      <div className="mt-10 rounded-2xl border border-white/10 bg-white/[0.04] p-5">
        <div className="h-4 w-28 animate-pulse rounded bg-[#ffc24d]/30 motion-reduce:animate-none" />
        <div className="mt-4 flex flex-wrap gap-3">
          <div className="h-11 w-32 animate-pulse rounded-full bg-white/10 motion-reduce:animate-none" />
          <div className="h-11 w-32 animate-pulse rounded-full bg-white/10 motion-reduce:animate-none" />
        </div>
      </div>
    </div>
    <div className="border-t border-white/10 px-5 py-5">
      <div className="mx-auto w-full max-w-3xl">{children}</div>
    </div>
  </section>
}

/** The player, mounted once the walk's voice chunks are on their way.
 *  When the voice is on, every section's clips are prefetched in
 *  parallel before the player starts (bounded: if the voice service is
 *  slow, the walk opens unvoiced after 30 s rather than keeping the
 *  student waiting — lines without clips play caption-only, as they
 *  always have, and a note under the player says so). Voice off: the
 *  player opens at once. */
function PlayerWithVoice({
  walk,
  language,
  className,
  onBackToAnswer,
  recordContext,
}: {
  walk: InteractiveSolutionWalkData
  language?: 'en' | 'hi'
  className?: string
  onBackToAnswer?: () => void
  recordContext?: WalkRecordContext
}) {
  const [clips, setClips] = useState<QisClips | undefined>(undefined)
  const [ready, setReady] = useState(() => !voiceEnabled())
  const [unvoiced, setUnvoiced] = useState(false)
  // The player mounts the moment ready flips true. A clips object that
  // arrives after that must never reach it: a new clips object rebuilds
  // the bundle, the mount effect re-runs, the runtime is destroyed and
  // recreated, and the student is thrown back to the start of the walk.
  const mountedRef = useRef(false)
  const loggedRef = useRef(false)
  useEffect(() => {
    if (!voiceEnabled()) {
      setReady(true)
      return
    }
    let live = true
    const noteUnvoiced = (why: string) => {
      setUnvoiced(true)
      if (!loggedRef.current) {
        loggedRef.current = true
        recordModelError('Walk', 'walk-voice', `Walk opened without voice: ${why}`, {
          mode: 'walk',
        })
      }
    }
    // The deadline is a safety valve, not the normal path: the
    // prefetch fetches sections concurrently and normally lands well
    // inside it. At 8 s it fired on essentially every cold walk (a
    // section-by-section prefetch of a full walk cannot beat it), and
    // the whole walk then played silent with nothing shown — the
    // student discovered it by ear. 30 s keeps a hung voice service
    // from holding the walk hostage without silencing healthy ones.
    const timer = window.setTimeout(() => {
      if (live && !mountedRef.current) {
        mountedRef.current = true
        noteUnvoiced('voice clips did not arrive within 30 s')
        setReady(true)
      }
    }, 30_000)
    const langs: Array<'en' | 'hi'> = language === 'hi' ? ['hi', 'en'] : ['en', 'hi']
    void prefetchWalkClips(walk, langs)
      .then((map) => {
        if (live) {
          window.clearTimeout(timer)
          // Late clips (after the deadline mounted the player
          // unvoiced) are dropped, not applied: those lines play
          // caption-only, the documented fallback, and the walk keeps
          // the student's place instead of restarting from the top.
          if (!mountedRef.current) {
            setClips(map)
            const primary = langs[0]
            if (!map[primary] || Object.keys(map[primary]).length === 0) {
              noteUnvoiced('every voice clip failed to load')
            }
          }
          mountedRef.current = true
          setReady(true)
        }
      })
      .catch(() => {
        if (live) {
          mountedRef.current = true
          noteUnvoiced('voice prefetch failed')
          setReady(true)
        }
      })
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [walk, language])
  if (!ready) {
    return <Shell onBackToAnswer={onBackToAnswer}>
      <div className="flex items-center gap-2.5" role="status" data-walk-voice>
        <ThinkingOrb state="working" size={32} color="var(--highlight)" />
        <p className="text-ui opacity-80">Getting your first step ready…</p>
      </div>
    </Shell>
  }
  return <>
    <QisPlayerMount walk={walk} clips={clips} className={className} onBackToAnswer={onBackToAnswer} recordContext={recordContext} unvoicedNote={unvoiced} />
  </>
}

export function InteractiveSolutionPanel({
  request,
  seed,
  onOpenNotes,
  onBackToAnswer,
  renderStuckBranch,
  className,
  recordContext,
}: {
  request: WalkRequest | null
  seed?: InteractiveSolutionWalkData
  onOpenNotes: (evidence: SolutionEvidenceChip[]) => void
  onBackToAnswer?: () => void
  renderStuckBranch?: StuckBranchRenderer
  className?: string
  /** Passed straight through to the player: which chat this walk
   *  belongs to, so the teacher can remember it there. */
  recordContext?: WalkRecordContext
}) {
  const state = useInteractiveWalk({
    request,
    seed,
    enabled: true,
  })
  const { status, walk, error, retry } = state
  const stageMessage = state.status === 'building' ? state.stageMessage : undefined

  // The bank's own HTML for the question (when the request carries it)
  // rides onto the walk here, so the player's question panel can show
  // the question's table — the generated walk's plain-text question
  // keeps only a match question's lead-in line. Memoised on the walk
  // and the HTML: a fresh object every render would bust the player's
  // bundle memo, re-run its mount effect, destroy the runtime and throw
  // the student back to the start of the walk on any re-render of this
  // panel (typing in the composer, a mode tap, the palette — all legal
  // mid-walk). The hook's own guarantee ("an identity-only request
  // change cannot replace the player") stops at this spread. This hook
  // sits above the early returns below: a hook after them would run on
  // some renders and not others (React error #310), and it must tolerate
  // walk being null while the walk is still building.
  const fullWalk = useMemo(
    () =>
      walk && request?.questionHtml && !walk.questionHtml
        ? { ...walk, questionHtml: request.questionHtml }
        : walk,
    [walk, request?.questionHtml],
  )

  if (status === 'building') return <Shell onBackToAnswer={onBackToAnswer}>
    <div className="flex items-center gap-2.5" role="status" data-walk-building>
      <ThinkingOrb state="working" size={32} color="var(--highlight)" />
      <p className="text-ui opacity-80">{stageMessage ?? 'Building the walk from the pages this answer cited…'}</p>
    </div>
    {/* The wait shows ONLY the friendly stage sentence above. The cited
        pages ride in the request for the server's use; their raw file
        names are mechanism, and mechanism never renders on a student
        screen (Suyash, 2026-12-09: the building view listed them —
        "Don't show this, it's ugly"). */}
  </Shell>

  if (status === 'unsupported') return <Shell onBackToAnswer={onBackToAnswer}>
    <p className="font-serif text-body">{error}</p>
    <p className="mt-1 text-ui opacity-80">
      The written answer is unaffected. Step-by-step walks need the server to generate them.
    </p>
  </Shell>

  if (status === 'failed') return <Shell onBackToAnswer={onBackToAnswer}>
    <p className="font-serif text-body" role="alert">{error}</p>
    <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
      <RotateCcw data-icon="inline-start" /> Try again
    </Button>
  </Shell>

  // Never vanish (2026-12-12: 3 min of Planning, then nothing — no
  // board, no gate, no error). An idle state with a live request is
  // still building from the student's seat; say so.
  if (status !== 'ready' || !walk) return <Shell onBackToAnswer={onBackToAnswer}>
    <div className="flex items-center gap-2.5" role="status" data-walk-building>
      <ThinkingOrb state="working" size={32} color="var(--highlight)" />
      <p className="text-ui opacity-80">Planning the solution…</p>
    </div>
  </Shell>

  // The extracted QIS player renders the walk (web/src/vendor/qis). The previous
  // jeeguru player (InteractiveSolutionWalk) stays in the tree, unused here.
  void onOpenNotes
  void renderStuckBranch
  return <PlayerWithVoice walk={fullWalk ?? walk} language={request?.language} className={className} onBackToAnswer={onBackToAnswer} recordContext={recordContext} />
}
