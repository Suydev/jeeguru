import type { ChatContext, PyqPick } from '@/lib/api'
import type { InteractiveSolutionWalkData } from '@/components/solution'
import type { OrbState } from 'thinking-orbs'

export type ExchangePhase =
  | 'running'
  | 'done'
  | 'failed'
  | 'no-llm'
  | 'stopped'

export interface ExchangeData {
  id: number
  question: string
  /**
   * Images the student attached to this question (data URLs,
   * downscaled on the device — lib/imageAttach.ts). Shown in the
   * thread under the question and stored with the chat exactly like
   * the question text, so a re-opened chat shows what was asked.
   */
  images?: string[]
  /** eyebrow fragments, e.g. 'Adaptive' / 'Notes + PYQ' */
  modeLabel: string
  scopeLabel: string
  /** the composer choices this exchange was asked with */
  modeKey: 'quick' | 'adaptive' | 'deep'
  scopeKey: 'notes' | 'notes-pyq'
  phase: ExchangePhase
  /** truthful status line while running — the backend's own words */
  statusText: string
  orbState: OrbState
  ctx: ChatContext | null
  /** completed generations, oldest first — regenerate appends, never overwrites */
  variants: string[]
  variantIdx: number
  /** in-flight generation buffer (not yet a variant) */
  liveText: string
  /** the variant currently being regenerated, if any */
  regenerating: boolean
  pyqChoice: PyqPick[]
  /** student-facing failure words — never an internal error name */
  errorMessage: string | null
  /**
   * Honest web-search note on the exchange: either that the search
   * could not run (provider down / rate-limited / offline) and the
   * ask proceeded notes-only, or that the web results came from the
   * device cache — with their age — rather than a fresh search.
   */
  webNote?: string | null
  /** citation keys ("file|page") the student has checked — the OMR bubbles */
  openedKeys: string[]
  /**
   * Structured Interactive Solution walk, when the backend or parent has
   * generated one. The answer UI never fabricates this from prose.
   */
  interactiveWalk?: InteractiveSolutionWalkData
}
