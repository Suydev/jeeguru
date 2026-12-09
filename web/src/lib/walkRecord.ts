/**
 * Walk memory recorder — silent by design.
 *
 * While a guided walk plays, the QIS player already measures what is
 * worth remembering (its own analytics events): the your-turn gates
 * and what the student picked, the simpler explanations they opened,
 * how far they got, whether they finished. This recorder folds those
 * events into ONE small record and, when the walk closes, sends it to
 * POST /api/walk-records so the teacher can remember the walk in later
 * conversation ("at the second gate you picked…").
 *
 * Nothing here renders, toasts, or writes to any log a student can
 * see — the Error log included (that log is for failures a student hit;
 * this is not one, and its failures are not errors from the student's
 * seat). Every failure is swallowed: a lost record only means the
 * teacher lacks that one memory, never a broken walk.
 */
import type { InteractiveSolutionWalkData } from '@/components/solution/types'

export interface WalkRecordContext {
  /** The chat the walk was launched from, when it was launched from one. */
  chatId?: string
  /** Bank question id, when the walked question is a known PYQ. */
  qid?: string
}

type EventProps = Record<string, unknown>

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function count(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : 0
}

interface GateMemory {
  askId: string
  step: string
  prompt: string
  options: string[]
  correctText: string
  picked: string[]
  results: string[]
  firstTryCorrect: boolean
  hints: number
  answered: boolean
}

interface DetourMemory {
  step: string
  title: string
  opens: number
}

function newRecordId(walkId: string): string {
  try {
    const uuid = (crypto as Crypto | undefined)?.randomUUID?.()
    if (uuid) return `wr-${uuid}`
  } catch { /* older engines: fall through to the timestamp id */ }
  return `wr-${walkId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export class WalkRecorder {
  private readonly walk: InteractiveSolutionWalkData
  private readonly context: WalkRecordContext
  private readonly recordId: string
  private readonly gates = new Map<string, GateMemory>()
  private readonly detours: DetourMemory[] = []
  private readonly startedAt = new Date()
  // The player closes a "session" whenever the tab hides, not only at
  // the real end — several close events can arrive for one walk. The
  // summary fields therefore MERGE across close events (furthest is a
  // max, watched time adds up, finishing sticks), and every close
  // re-sends the record: the server upserts by record id, so the row
  // always ends up holding the fullest picture.
  private reachedEnd = false
  private furthestPct = 0
  private secondsWatched = 0
  private lastStep = ''
  private closedSeen = false
  private abandonedSent = false

  constructor(walk: InteractiveSolutionWalkData, context: WalkRecordContext) {
    this.walk = walk
    this.context = context
    this.recordId = newRecordId(walk.walkId)
    const register = (steps: InteractiveSolutionWalkData['steps'], prefix: string) => {
      steps.forEach((step, index) => {
        if (step.gate?.type !== 'your-turn') return
        const gate = step.gate
        // The ask id must match the lesson the player builds
        // (lessonAdapter buildStepItems): main steps ask `${step.id}-ask`,
        // the alternate route's steps ask `alt-${step.id}-ask`.
        const askId = `${prefix}${step.id}-ask`
        this.gates.set(askId, {
          askId,
          step: step.title ?? `Step ${index + 1}`,
          prompt: gate.prompt,
          options: gate.options,
          correctText: gate.options[gate.correctIndex] ?? '',
          picked: [],
          results: [],
          firstTryCorrect: false,
          hints: 0,
          answered: false,
        })
      })
    }
    register(walk.steps, '')
    // The alternate route is a real route: its gates are answered there
    // and must be remembered like the main walk's — without this, every
    // gate a student answers on the alternate method is silently dropped.
    walk.alternateSolutions?.forEach((alt) => {
      if (alt.steps?.length) register(alt.steps, 'alt-')
    })
  }

  /** Feed every player analytics event here. Never throws. */
  handleEvent(name: string, props: EventProps): void {
    try {
      if (name === 'QIS Tap Qs Answered') this.onGateAnswered(props)
      else if (name === 'QIS Stuck Step Clicked') this.onDetourOpened(props)
      else if (name === 'QIS Closed') {
        if (text(props['Reached End']) === 'Yes') this.reachedEnd = true
        this.furthestPct = Math.max(this.furthestPct, count(props['Furthest Position %']))
        this.secondsWatched += count(props['Seconds Watched'])
        const step = text(props['Last Step Name'])
        if (step) this.lastStep = step
        this.closedSeen = true
        this.send()
      }
    } catch { /* recording must never break the walk */ }
  }

  private onGateAnswered(props: EventProps): void {
    const gate = this.gates.get(text(props['Ask Id']))
    if (!gate) return
    const letters = text(props['Picked Options']).split(',').map((s) => s.trim()).filter(Boolean)
    gate.picked = letters.map((letter) => {
      const index = letter.charCodeAt(0) - 65
      return gate.options[index] ?? letter
    })
    gate.results = text(props['Pick Results']).split(',').map((s) => s.trim()).filter(Boolean)
    gate.firstTryCorrect = gate.results[0] === 'Correct'
    gate.hints = count(props['Hints Used'])
    gate.answered = gate.picked.length > 0
    const stepName = text(props['Step Name'])
    if (stepName) gate.step = stepName
  }

  private onDetourOpened(props: EventProps): void {
    const title = text(props['Help Step Name'])
    if (!title) return
    const step = text(props['Step Name'])
    const opens = Math.max(1, count(props['Open Count For Step']) || 1)
    const existing = this.detours.find((d) => d.title === title && d.step === step)
    if (existing) existing.opens = opens
    else this.detours.push({ step, title, opens })
  }

  private buildRecord(): Record<string, unknown> {
    return {
      recordId: this.recordId,
      walkKey: this.walk.walkId,
      chatId: this.context.chatId,
      qid: this.context.qid,
      questionText: this.walk.question,
      reachedEnd: this.reachedEnd,
      furthestPct: this.furthestPct,
      lastStep: this.lastStep,
      secondsWatched: this.secondsWatched,
      gates: [...this.gates.values()].filter((g) => g.answered),
      detours: this.detours,
      startedAt: this.startedAt.toISOString(),
      endedAt: new Date().toISOString(),
    }
  }

  private send(): void {
    try {
      void fetch('/api/walk-records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.buildRecord()),
        keepalive: true,
        cache: 'no-store',
      }).catch(() => undefined)
    } catch { /* offline or signed out: the memory is simply not kept */ }
  }

  /**
   * The player is going away WITHOUT any close event (panel unmounted
   * mid-walk): send what is known, as an abandoned walk. A no-op once
   * a close event has sent the fuller record.
   */
  flushAbandoned(): void {
    if (this.closedSeen || this.abandonedSent) return
    this.abandonedSent = true
    this.send()
  }
}
