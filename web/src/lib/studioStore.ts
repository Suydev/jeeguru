// web/src/lib/studioStore.ts
/**
 * Guru Studio artefacts (Suyash, 2026-12-10): things the student asked
 * Guru to make — PYQ sets picked from the real bank, timed tests,
 * printable PDFs, written explanations, lecture series, revision
 * sheets. Kept per account on this device (same envelope pattern as
 * the notebook/pins), so two accounts on one device never see each
 * other's studio. Every action is visible and reversible: rename,
 * delete, reopen.
 *
 * v2 (agent workspace): the artefact grew the optional fields the
 * server agent emits (reasons, explanations, doc sections, episodes),
 * and a running-job snapshot is kept beside the creations so closing
 * Studio mid-job and coming back reattaches to the same job instead
 * of losing it. v1 items load unchanged — every new field is optional
 * and the v1 key is read once and carried into v2.
 */

export type StudioKind =
  | 'pyq-set'
  | 'revision-sheet'
  | 'test'
  | 'pdf'
  | 'explanation'
  | 'qis-series'
  | 'autopsy'
  | 'passport'
  | 'ladder'
  | 'echo'
  | 'challenge'
  | 'week-ago'
  | 'board-replay'
  | 'constitution'
  | 'argument'
  | 'memory-pruner'
  | 'overnight'
  | 'page-board'
  | 'detour-reel'

export interface StudioDocSection {
  heading: string
  /** Markdown-lite with $tex$ maths, rendered like a chat answer. */
  body: string
}

export interface StudioEpisode {
  id: string
  title: string
  question: string
  answer: string
  /** Server-side board check passed before delivery (when it ran). */
  checked?: boolean
}

/** One real bank question as a card (launch-set kinds). */
export interface StudioQidCard {
  qid: string
  exam?: string
  year?: number | null
  session?: string | null
  shift?: string | null
  difficulty?: string | null
  topic?: string
  chapter?: string
  /** Plain label, e.g. "JEE Main 2024 · Jan · medium". */
  label: string
}

export interface StudioTrap {
  text: string
  chapter?: string
  topic?: string
  page?: number
  notesPage?: string
}

/** Autopsy Board: one group of real wrong attempts. */
export interface StudioAutopsyCluster {
  id: string
  title: string
  count: number
  evidenceQids: string[]
  evidence: StudioQidCard[]
  trap?: StudioTrap | null
  explanation: string
}

/** Trap Passport: one trap that has caught the student. */
export interface StudioTrapStamp {
  id: string
  /** active = still catching you; stamped = escaped once since;
   *  retired = escaped twice, spaced out. */
  state: 'active' | 'stamped' | 'retired'
  trap?: StudioTrap | null
  fallenCount: number
  escapedCount: number
  lastFallenAt?: string
  evidenceQids: string[]
  drillQids: string[]
  drill: StudioQidCard[]
}

/** Twin Ladder: one real rung, easiest first. */
export interface StudioLadderRung extends StudioQidCard {
  rung: number
  isAnchor?: boolean
  caption: string
}

/** Echo Trail: one real echo, oldest first. */
export interface StudioEcho extends StudioQidCard {
  disguise: string
  attemptState?: 'right' | 'wrong'
}

/** 99 Percentile Challenge: one dated task in the plan. */
export interface StudioChallengeTask {
  id: string
  type: 'drill' | 'walk' | 'sheet' | 'test'
  title: string
  chapterName?: string
  /** Real bank ids (drill / test). */
  qids?: string[]
  /** Episode id in the artefact's episodes (walk, made on play). */
  episodeRef?: string
}

export interface StudioChallengeWeek {
  weekOf: string
  focusChapters: string[]
  days: { date: string; tasks: StudioChallengeTask[] }[]
}


/** Week-Ago Me: one dated belief capsule (Fable round 3). */
export interface WeekAgoEvidence {
  qid: string
  correct?: boolean | null
  partial?: boolean | null
  timeMs?: number | null
  checkedAt?: string | null
  exam?: string | null
  year?: number | null
  subject?: string | null
  chapter?: string | null
  topic?: string | null
}

export interface WeekAgoCapsule {
  id: string
  area?: string | null
  title?: string | null
  quoteText: string
  quoteKind?: 'verbatim' | 'summary'
  date?: string | null
  chatId?: string | null
  chatTitle?: string | null
  seq?: number | string | null
  correction: string
  signal?: 'wrong-later' | 'mixed-later' | 'right-later' | 'no-later'
  evidence: WeekAgoEvidence[]
}

/** Board Replay: reconstructed slip (Opus round 3). Never the
 *  student's exact working — source says where it came from. */
export interface StudioSlip {
  label: string
  verdict: string
  source:
    | 'matched-trap'
    | 'reconstruction'
    | 'no-wrong'
    | 'no-attempts'
    | 'unavailable'
}

export interface StudioMemoryNote {
  qid: string
  slip: string
  date: string
  chapter?: string
}


export interface StudioQidEvidence {
  qid: string
  correct?: boolean | null
  partial?: boolean | null
  timeMs?: number | null
  checkedAt?: string | null
  exam?: string | null
  year?: number | null
  subject?: string | null
  chapter?: string | null
  topic?: string | null
}

export interface ConstitutionArticle {
  id: string
  title: string
  body: string
  qids?: string[]
  reason?: string
  editable?: boolean
}

export interface ConstitutionStatBlock {
  memoryFiles?: number
  memoryLines?: number
  attempts?: number
  pointerQids?: number
}

export interface ConstitutionDiffItem {
  op: 'add' | 'remove' | 'replace' | 'keep'
  section: string
  text: string
  reason?: string
  qids?: string[]
}

export interface ArgumentClaim {
  file?: string
  lineNumber?: number | null
  text: string
  source?: string
}

export interface MemoryDiffProposal {
  action: 'keep' | 'repoint' | 'prune' | 'hold'
  targetFile: string
  lineNumber?: number | null
  oldLine: string
  newLine: string
  reason: string
  evidenceQids?: string[]
  applied?: boolean
}

export interface StudioPruneProposal {
  file: string
  op: 'remove' | 'rewrite' | 'number'
  text: string
  suggestion: string
  reason: string
  evidence: string[]
}

export interface StudioQueueItem {
  type: 'set' | 'episode' | 'sheet'
  title: string
  subtitle?: string
  qids?: string[]
  episodeId?: string
  chapter?: string
  subject?: string
  action: 'startSet' | 'play' | 'openSheetChapter'
}

export interface StudioClusterMeta {
  topic: string
  count: number
}

export interface StudioArtefact {
  id: string
  kind: StudioKind
  title: string
  /** What the student asked for, verbatim. */
  prompt: string
  /** Real bank question ids. Never invented. Empty for doc-only kinds. */
  qids: string[]
  /** Honest pool size the questions were picked from. */
  poolCount: number
  chapterName?: string
  subject?: string
  createdAt: number
  /** Why each question was picked, keyed by qid (pyq-set / test). */
  reasons?: Record<string, string>
  /** Test length in minutes. */
  durationMin?: number
  /** Per-question answer explanations, keyed by qid (test / pdf). */
  explanations?: Record<string, string>
  /** Written sections (pdf / explanation). */
  doc?: { sections: StudioDocSection[] }
  /** Source labels shown under a written piece. No author name. */
  citations?: string[]
  /** Lecture episodes (qis-series); each plays through the walk.
   *  Autopsy/ladder carry lazy walk episodes the same way. */
  episodes?: (StudioEpisode & { qid?: string })[]
  // -- launch-set kinds (all optional; older items load unchanged) --
  /** Honest limit line when evidence is thin (never invented). */
  honestNote?: string
  /** Autopsy: the verdict + the one habit costing most marks. */
  verdict?: string
  habit?: string
  attemptCount?: number
  wrongCount?: number
  slowCount?: number
  clusters?: StudioAutopsyCluster[]
  repairQids?: string[]
  /** Passport stamps + counts + one warm line. */
  stamps?: StudioTrapStamp[]
  stampCounts?: { active: number; stamped: number; retired: number }
  unmatchedWrong?: number
  encouragement?: string
  /** Ladder rungs + the top question. */
  rungs?: StudioLadderRung[]
  anchorQid?: string | null
  /** Echo trail + pattern + honest year weighting. */
  echoes?: StudioEcho[]
  patternSummary?: string
  weighting?: { years: { year: number; count: number }[]; note: string }
  rejectedCount?: number
  // -- 99 Percentile Challenge (all optional) --
  track?: 'main' | 'advanced'
  examLabel?: string
  /** Expected exam date (ISO). Labelled expected, never official. */
  examDateExpected?: string
  examDateNote?: string
  sessions?: { label: string; dateExpected: string }[]
  startDate?: string
  weeks?: StudioChallengeWeek[]
  weaknesses?: { chapter: string; evidence: string }[]
  strengthened?: { chapter: string; evidence: string }[]
  /** Tick-off state, kept on this device per account. */
  progress?: { doneTaskIds: string[]; updatedAt: number }
  intro?: string
  /** Set on a refreshed plan: the artefact it replaces. */
  refreshOf?: string | null
  // -- round 3 kinds (optional; older items load unchanged) --
  capsules?: WeekAgoCapsule[]
  beliefCount?: number
  recallCount?: number
  starterAction?: string
  evidenceCount?: number
  anchor?: StudioQidCard
  slip?: StudioSlip
  divergence?: string
  memoryNote?: StudioMemoryNote | string
  // -- round 4 kinds --
  constitutionArticles?: ConstitutionArticle[]
  constitutionStats?: ConstitutionStatBlock
  constitutionDiff?: ConstitutionDiffItem[]
  argumentClaim?: ArgumentClaim | null
  forEvidence?: StudioQidEvidence[]
  againstEvidence?: StudioQidEvidence[]
  decidingQids?: string[]
  memoryDiff?: MemoryDiffProposal | null
  proposals?: StudioPruneProposal[]
  keptCount?: number
  queue?: StudioQueueItem[]
  dawnNote?: string
  dueCount?: number | null
  pageLabel?: string
  reelClusters?: StudioClusterMeta[]
}

export type StudioStepStatus = 'pending' | 'running' | 'done' | 'failed'

/** What kind of work a step is — drives its icon + colour in the feed. */
export type StudioActivity =
  | 'thinking'
  | 'searching'
  | 'writing'
  | 'drawing'
  | 'building'
  | 'checking'

export interface StudioSubtaskState {
  id: string
  title: string
  status: Exclude<StudioStepStatus, 'pending'>
  message?: string
  activity?: StudioActivity
}

export interface StudioStepState {
  id: string
  title: string
  status: StudioStepStatus
  message?: string
  activity?: StudioActivity
  subtasks?: StudioSubtaskState[]
}

/**
 * The job Guru is still working on, saved the moment it starts so the
 * student can close Studio (or the tab) and come back to it. Cleared
 * when the job is seen finished; if the server has forgotten the job
 * by the time they return, this snapshot is what powers the honest
 * "interrupted — Resume" state.
 */
export interface StudioJobSnapshot {
  jobId: string
  goal: string
  /** Structured fields (challenge track / refresh history), kept so
   *  Resume after a server recycle replays the same ask. */
  fields?: Record<string, unknown>
  title?: string
  steps: StudioStepState[]
  startedAt: number
}

const VERSION = 2

function keyFor(accountId: string | null): string {
  return `jeeguru:studio:v${VERSION}:${accountId ?? 'signed-out'}`
}

function legacyKeyFor(accountId: string | null): string {
  return `jeeguru:studio:v1:${accountId ?? 'signed-out'}`
}

function jobKeyFor(accountId: string | null): string {
  return `jeeguru:studio:job:v${VERSION}:${accountId ?? 'signed-out'}`
}

function storage(): Storage | null {
  try {
    const s = window.localStorage
    const probe = 'jeeguru:studio:probe'
    s.setItem(probe, '1')
    s.removeItem(probe)
    return s
  } catch {
    return null
  }
}

function isArtefact(x: unknown): x is StudioArtefact {
  if (!x || typeof x !== 'object') return false
  const a = x as StudioArtefact
  return (
    typeof a.id === 'string' &&
    typeof a.title === 'string' &&
    typeof a.kind === 'string' &&
    a.kind.length > 0 &&
    Array.isArray(a.qids)
  )
}

export function loadStudio(accountId: string | null): StudioArtefact[] {
  const s = storage()
  if (!s) return []
  try {
    const raw = s.getItem(keyFor(accountId))
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed.filter(isArtefact) : []
    }
    // v1 → v2 carry-over: read the old key once, write it forward.
    const legacy = s.getItem(legacyKeyFor(accountId))
    if (!legacy) return []
    const parsed: unknown = JSON.parse(legacy)
    const items = Array.isArray(parsed) ? parsed.filter(isArtefact) : []
    if (items.length > 0) saveStudio(accountId, items)
    return items
  } catch {
    return []
  }
}

export function saveStudio(
  accountId: string | null,
  items: StudioArtefact[],
): void {
  const s = storage()
  if (!s) return
  try {
    s.setItem(keyFor(accountId), JSON.stringify(items))
  } catch {
    // Quota or private mode: the studio simply doesn't persist.
  }
}

export function loadStudioJob(
  accountId: string | null,
): StudioJobSnapshot | null {
  const s = storage()
  if (!s) return null
  try {
    const raw = s.getItem(jobKeyFor(accountId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StudioJobSnapshot>
    if (
      typeof parsed.jobId !== 'string' ||
      typeof parsed.goal !== 'string' ||
      !parsed.jobId ||
      !parsed.goal
    ) {
      return null
    }
    return {
      jobId: parsed.jobId,
      goal: parsed.goal,
      title: typeof parsed.title === 'string' ? parsed.title : undefined,
      fields:
        parsed.fields && typeof parsed.fields === 'object'
          ? (parsed.fields as Record<string, unknown>)
          : undefined,
      steps: Array.isArray(parsed.steps) ? parsed.steps : [],
      startedAt:
        typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
    }
  } catch {
    return null
  }
}

export function saveStudioJob(
  accountId: string | null,
  job: StudioJobSnapshot | null,
): void {
  const s = storage()
  if (!s) return
  try {
    if (job) s.setItem(jobKeyFor(accountId), JSON.stringify(job))
    else s.removeItem(jobKeyFor(accountId))
  } catch {
    // Quota or private mode: leave-and-return simply won't reattach.
  }
}

export function newStudioId(): string {
  return `studio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function newStudioJobId(): string {
  // Full UUID entropy, always: a signed-out job has no account to
  // bind to on the server, so knowing this id is what lets a
  // request rejoin it — it must be unguessable, never a timestamp
  // plus a few Math.random characters.
  const webCrypto: Crypto | undefined =
    typeof crypto !== 'undefined' ? crypto : undefined
  if (webCrypto?.randomUUID) {
    return `job-${webCrypto.randomUUID()}`
  }
  if (webCrypto?.getRandomValues) {
    const bytes = webCrypto.getRandomValues(new Uint8Array(16))
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
    return `job-${hex}`
  }
  // No Web Crypto at all (ancient engine): still 128 bits of
  // Math.random rather than a short guessable suffix.
  let hex = ''
  while (hex.length < 32) {
    hex += Math.floor(Math.random() * 0xffffffff)
      .toString(16)
      .padStart(8, '0')
  }
  return `job-${hex.slice(0, 32)}`
}
