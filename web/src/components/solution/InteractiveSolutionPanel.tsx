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
  return <section className="rounded-xl border border-border bg-panel p-4 sm:p-5" data-walk-shell>
    {onBackToAnswer && <Button variant="ghost" size="sm" className="mb-3 -ml-2 text-ink-2"
      onClick={onBackToAnswer}>
      <ArrowLeft data-icon="inline-start" /> Answer
    </Button>}
    {children}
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
        <p className="text-ui text-ink-2">Getting your first step ready…</p>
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
      <p className="text-ui text-ink-2">{stageMessage ?? 'Building the walk from the pages this answer cited…'}</p>
    </div>
    {/* The wait shows ONLY the friendly stage sentence above. The cited
        pages ride in the request for the server's use; their raw file
        names are mechanism, and mechanism never renders on a student
        screen (Suyash, 2026-12-09: the building view listed them —
        "Don't show this, it's ugly"). */}
  </Shell>

  if (status === 'unsupported') return <Shell onBackToAnswer={onBackToAnswer}>
    <p className="font-serif text-body">{error}</p>
    <p className="mt-1 text-ui text-ink-2">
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
      <p className="text-ui text-ink-2">Planning the solution…</p>
    </div>
  </Shell>

  // The extracted QIS player renders the walk (web/src/vendor/qis). The previous
  // jeeguru player (InteractiveSolutionWalk) stays in the tree, unused here.
  void onOpenNotes
  void renderStuckBranch
  return <PlayerWithVoice walk={fullWalk ?? walk} language={request?.language} className={className} onBackToAnswer={onBackToAnswer} recordContext={recordContext} />
}
