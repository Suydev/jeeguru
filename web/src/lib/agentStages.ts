import type { OrbState } from 'thinking-orbs'

/** Backend stage → orb preset. Only real, backend-reported work is mapped;
    nothing here is timed or decorative (TRACK 9 visible thinking, §B.4). */
export function stageToOrb(stage: string): OrbState {
  switch (stage) {
    case 'planning':
    case 'searching':
    case 'finding_pyqs':
      return 'searching'
    case 'reading':
      return 'connecting'
    case 'deriving':
      return 'weaving'
    case 'checking':
    case 'reranking':
    case 'retrying':
      return 'solving'
    case 'writing':
    case 'preparing_set':
    case 'creating':
      return 'composing'
    default:
      return 'working'
  }
}

/** Student-facing label for a backend-reported stage. */
export function stageLabel(stage: string, toolName?: string): string {
  switch (stage) {
    case 'searching':
      if (toolName === 'search_pyq_bank') return 'Searching the PYQ bank'
      if (toolName === 'web_search') return 'Searching the web'
      return 'Searching the notes'
    case 'finding_pyqs':
      return 'Finding similar PYQs'
    case 'preparing_set':
      return 'Preparing your practice set'
    case 'creating':
      return 'Creating a practice question'
    case 'reading':
      return 'Reading a page'
    case 'deriving':
      return 'Working out the plan'
    case 'checking':
      return 'Checking the evidence'
    case 'writing':
      return 'Writing the answer'
    default:
      return ''
  }
}

/** One agent SSE event (agent_plan / tool / tool_result / agent_replan /
    agent_satisfaction) reduced to what the orb needs. */
export interface AgentStageEvent {
  event: string
  stage: string
  tool?: string
}

/** Pure reducer: the orb/label pair for an arriving agent event. Each
    visible state change is tied to exactly one real backend event. */
export function stageDisplay(ev: AgentStageEvent): { orbState: OrbState; statusText: string } {
  return { orbState: stageToOrb(ev.stage), statusText: stageLabel(ev.stage, ev.tool) }
}
