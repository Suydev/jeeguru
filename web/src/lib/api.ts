/**
 * api — the jeeguru backend contract, unchanged (REACT-PWA-PLAN:
 * Architecture). /api/chat streams SSE: status → context → delta* →
 * done | error | no_llm. /api/answer is the one-shot JSON twin;
 * /api/search serves passage search. Base path is relative — vite's
 * dev/preview proxy targets the local backend (JEEGURU_API_TARGET),
 * and Phase 5's vercel.json routes the same paths in production.
 */

import {
  browserDataEnabled,
  browserDrillQueue,
  browserDrillQuestion,
  browserPyqMeta,
  browserSheet,
  browserSheetIndex,
} from './browserData'

/**
 * Slice 2 (browser-first): sheets + drills read GitHub data-site pieces
 * first; any failure falls back to the server route below, unchanged.
 * Aborts are never swallowed.
 */
async function tryBrowser<T>(
  signal: AbortSignal | undefined,
  run: () => Promise<T>,
): Promise<T | null> {
  if (!browserDataEnabled()) return null
  try {
    return await run()
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}

export interface Passage {
  file: string
  page: number
  topic?: string
  subject?: string
  text: string
  score?: number
}

/**
 * The one polite failure line for teacher generation (walk + concept
 * card): the lane errored, timed out or never answered. Specific server
 * errors (unsupported, no matching notes pages, bad request) keep their
 * own wording — this replaces only the generic generation failures.
 */
export const TEACHER_UNAVAILABLE =
  'Teacher unavailable right now — give it a moment and try again.'

/**
 * A fetch signal with a hard timeout, chained with the caller's signal.
 * Generation calls (walk, concept card) pass no signal of their own and
 * the server budgets a generation at ~150 s, so without this a stalled
 * lane left the student on a "Building…" spinner until the platform's
 * 300 s cap — and on a phone the wait usually ended in a reloaded tab
 * and no error at all. 180 s: above the server budget, below the cap.
 * `timedOut()` tells a timeout apart from a caller abort.
 */
export function timeoutSignal(timeoutMs: number, caller?: AbortSignal): {
  signal: AbortSignal
  timedOut: () => boolean
  done: () => void
} {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    ctrl.abort()
  }, timeoutMs)
  const onCallerAbort = () => ctrl.abort()
  if (caller) {
    if (caller.aborted) ctrl.abort()
    else caller.addEventListener('abort', onCallerAbort, { once: true })
  }
  return {
    signal: ctrl.signal,
    timedOut: () => timedOut,
    done: () => {
      clearTimeout(timer)
      caller?.removeEventListener('abort', onCallerAbort)
    },
  }
}

export interface DiagramRef {
  file: string
  page: number
  url: string
  path?: string
}

export interface EvidenceGrade {
  file?: string
  page?: number
  label: string
}

export interface Evidence {
  label: string
  grades?: EvidenceGrade[]
}

/** One web evidence item as merged server-side (agent- or browser-gathered). */
export interface WebSourceItem {
  title: string
  url: string
  text: string
  source?: string
}

export interface ChatContext {
  passages: Passage[]
  diagrams: DiagramRef[]
  /** web evidence used for this answer, labelled WEB in the prompt */
  web?: WebSourceItem[]
  /** retrieval's candidate PYQs — the LLM's chosen set arrives in `done` */
  pyq: PyqPick[]
  evidence: Evidence
  method: string
  query_variants: string[]
  elapsed_ms: number
  loops: number
  mode: string
  kind: string | null
}

/** A chosen practice question — a full bank record, not an OCR excerpt. */
export interface PyqOption {
  id: string
  text: string
  html?: string
}

export interface PyqPick {
  qid: string
  exam?: string
  year?: number
  paper_title?: string
  subject?: string
  chapter?: string
  topic?: string
  difficulty?: string
  type?: string
  stem_text?: string
  stem_html?: string
  options?: PyqOption[]
  correct?: (string | number)[]
  answer_text?: string
  solution_text?: string
  solution_available?: boolean
  lint_flags?: string[]
  has_image?: boolean
  score?: number | null
}

/** One web action the agent teacher chose, for the browser to run. */
export interface WebSearchRequestItem {
  tool: 'web_search' | 'web_fetch'
  query?: string
  url?: string
}

export type ChatEvent =
  | { type: 'status'; stage: string; message: string }
  | { type: 'agent'; event: string; stage: string; tool?: string }
  | { type: 'context'; ctx: ChatContext }
  | { type: 'delta'; t: string }
  | { type: 'web_search_request'; requests: WebSearchRequestItem[] }
  | { type: 'done'; pyqChoice: PyqPick[]; webPending?: boolean }
  | { type: 'error'; message: string }
  | { type: 'no_llm'; message: string }

/** BYO model: config lives in this browser only (localStorage). */
export type ProviderFormat = 'openai-chat' | 'openai-responses' | 'anthropic'

export interface ProviderConfig {
  baseUrl: string
  apiKey: string
  format: ProviderFormat
  model: string
}

const PROVIDER_STORAGE_KEY = 'jeeguru.provider'
const FORMATS: ProviderFormat[] = ['openai-chat', 'openai-responses', 'anthropic']

/**
 * The config is per account, like every other personal store on this
 * device (chats, notebook, deck…): it holds the student's own API key,
 * so two accounts signing in on one device must never share it — the
 * second account would ask on the first's key and bill, and could read
 * the key back out of Settings. A signed-in account reads only
 * `jeeguru.provider:<accountId>`; the bare legacy key is the signed-out
 * scratch scope.
 */
let providerAccountScope: string | null = null

function providerStorageKey(): string {
  return providerAccountScope
    ? `${PROVIDER_STORAGE_KEY}:${providerAccountScope}`
    : PROVIDER_STORAGE_KEY
}

/**
 * Point the config at an account (or back at the signed-out scratch
 * when the id is null). Called from the shell whenever the session
 * changes, exactly like the other stores' configure* calls.
 *
 * Signing in adopts a config saved under the bare legacy key (the
 * pre-scoping layout, or signed-out scratch): the move empties the
 * bare key, so it is adopted exactly once and nobody's saved key
 * vanishes on upgrade. If the account already has its own config,
 * the bare one is dropped instead of overwriting it.
 */
export function configureAccountProvider(accountId: string | null): void {
  const next = accountId && accountId.trim() ? accountId.trim() : null
  if (next === providerAccountScope) return
  providerAccountScope = next
  if (next === null) return
  try {
    const legacy = localStorage.getItem(PROVIDER_STORAGE_KEY)
    if (legacy === null) return
    if (localStorage.getItem(providerStorageKey()) === null) {
      localStorage.setItem(providerStorageKey(), legacy)
    }
    localStorage.removeItem(PROVIDER_STORAGE_KEY)
  } catch {
    /* storage unavailable: the scoped read below simply finds nothing */
  }
}

export function loadProviderConfig(): ProviderConfig | null {
  try {
    const raw = localStorage.getItem(providerStorageKey())
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<ProviderConfig>
    if (!v.baseUrl || !v.apiKey || !v.model || !FORMATS.includes(v.format as ProviderFormat)) return null
    return v as ProviderConfig
  } catch {
    return null
  }
}

export function saveProviderConfig(v: ProviderConfig): void {
  localStorage.setItem(providerStorageKey(), JSON.stringify(v))
}

export function clearProviderConfig(): void {
  localStorage.removeItem(providerStorageKey())
}

/**
 * Model IDs that plainly cannot answer chat questions — image, video,
 * audio, speech and embedding models. Providers list them alongside
 * chat models; the Settings picker hides them so a student cannot pick
 * one by mistake and get a silent failure at ask time.
 */
const NON_CHAT_MODEL_RE =
  /(image|imagen|dall-e|diffusion|banana|video|sora|veo|kling|audio|tts|whisper|music|embed)/i

export function isLikelyChatModel(id: string): boolean {
  return !NON_CHAT_MODEL_RE.test(id)
}

/** /models via the jeeguru proxy (providers block browser CORS). */
export async function fetchProviderModels(
  v: Pick<ProviderConfig, 'baseUrl' | 'apiKey' | 'format'>,
): Promise<string[]> {
  const res = await fetch('/api/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(v),
    cache: 'no-store',
  })
  const body = (await res.json().catch(() => ({}))) as { models?: string[]; error?: string }
  if (!res.ok) throw new Error(body.error || `model fetch failed (${res.status})`)
  return body.models ?? []
}

export interface ChatRequest {
  question: string
  mode: 'quick' | 'auto' | 'deep'
  /** Thinking effort — provider's real levels; omitted = auto. */
  effort?: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  kind: 'notes' | 'pyq' | null
  history: { role: 'user' | 'assistant'; content: string }[]
  /**
   * Images the student attached to THIS question (data URLs, already
   * downscaled on the device — lib/imageAttach.ts). They ride this
   * turn only; the server validates them (count/size caps, and the
   * active model must be able to see images) and puts them on the
   * teaching turn as content parts.
   */
  images?: string[]
  /**
   * Browser-owned compaction (lib/chatBrief.ts): when a brief is
   * attached, `history` holds ONLY the turns the brief does not cover,
   * and `history_brief_upto` says how many leading turns of the full
   * chat the brief replaces — the marker that tells the server those
   * turns are already compacted and must never be squeezed again.
   */
  history_brief?: string
  history_pinned?: string[]
  history_brief_upto?: number
  /** The chat this ask belongs to, so the server can attach anything
   *  already known about work done in it (e.g. a guided walk taken
   *  from this chat). Optional: asks outside a chat omit it. */
  chat_id?: string
  /** Browser web-search evidence (lib/webSearch.ts), when present. */
  web_evidence?: { title: string; url: string; snippet: string }[]
  /**
   * Set on the resumed ask after the agent teacher chose a web search
   * and this browser ran it: 'fulfilled' carries the results in
   * `web_evidence`; 'unavailable' means the providers honestly failed
   * and the ask proceeds notes-only. Either way the server treats the
   * agent's choice as answered and never asks twice for one question.
   */
  agent_web?: 'fulfilled' | 'unavailable'
}

/**
 * Stream one chat turn. Yields events as they arrive; throws only on
 * transport failure (network down, non-200) — generation failure is an
 * `error` EVENT with a student-facing message, by backend design.
 */
export async function* streamChat(
  req: ChatRequest,
  signal: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...req, provider: loadProviderConfig() ?? undefined }),
    signal,
  })
  if (!res.ok) {
    const text = await res.text()
    let message = ''
    try {
      const body = JSON.parse(text) as { error?: unknown }
      if (typeof body.error === 'string') message = body.error.trim()
    } catch {
      message = text.trim()
    }
    throw new Error(message ? `${message} (${res.status})` : `chat request failed (${res.status})`)
  }
  if (!res.body) {
    throw new Error(`chat request failed (${res.status})`)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      const ev = parseFrame(frame)
      if (ev) yield ev
    }
  }
  if (buf.trim()) {
    const ev = parseFrame(buf)
    if (ev) yield ev
  }
}

function parseFrame(frame: string): ChatEvent | null {
  let event = 'message'
  let data = ''
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data += line.slice(5).trim()
  }
  if (!data) return null
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(data) as Record<string, unknown>
  } catch {
    return null
  }
  switch (event) {
    case 'status':
      return {
        type: 'status',
        stage: String(payload.stage ?? ''),
        message: String(payload.message ?? ''),
      }
    case 'agent_plan':
    case 'agent_replan':
    case 'agent_satisfaction':
    case 'tool':
    case 'tool_result':
      return {
        type: 'agent',
        event,
        stage: String(payload.stage ?? ''),
        tool: payload.name === undefined ? undefined : String(payload.name),
      }
    case 'context':
      return { type: 'context', ctx: payload as unknown as ChatContext }
    case 'delta':
      return { type: 'delta', t: String(payload.t ?? '') }
    case 'web_search_request':
      return {
        type: 'web_search_request',
        requests: Array.isArray(payload.requests)
          ? (payload.requests as WebSearchRequestItem[])
          : [],
      }
    case 'done':
      return {
        type: 'done',
        pyqChoice: (payload.pyq_choice as PyqPick[] | undefined) ?? [],
        webPending: payload.web_pending === true,
      }
    case 'error':
      return { type: 'error', message: String(payload.message ?? '') }
    case 'no_llm':
      return { type: 'no_llm', message: String(payload.message ?? '') }
    default:
      return null
  }
}

export type ExplainEvent =
  | { type: 'status'; message: string }
  | { type: 'delta'; t: string }
  | {
      type: 'done'
      pages: number[]
      vision: boolean
      looked: boolean
      diagrams: number
    }
  | { type: 'error'; message: string }
  | { type: 'no_llm'; message: string }

/**
 * Stream the page explainer for one scanned page. Same contract as
 * streamChat: transport failure throws, generation failure arrives as
 * an `error` event, and the `done` payload says which pages the agent
 * read and whether it actually saw the page image.
 */
export async function* streamExplainPage(
  file: string,
  page: number,
  signal: AbortSignal,
): AsyncGenerator<ExplainEvent> {
  const res = await fetch('/api/explain-page', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      file,
      page,
      provider: loadProviderConfig() ?? undefined,
    }),
    signal,
  })
  if (!res.ok) {
    const text = await res.text()
    let message = ''
    try {
      const body = JSON.parse(text) as { error?: unknown }
      if (typeof body.error === 'string') message = body.error.trim()
    } catch {
      message = text.trim()
    }
    throw new Error(
      message ? `${message} (${res.status})` : `explain request failed (${res.status})`,
    )
  }
  if (!res.body) {
    throw new Error(`explain request failed (${res.status})`)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      const ev = parseExplainFrame(frame)
      if (ev) yield ev
    }
  }
  if (buf.trim()) {
    const ev = parseExplainFrame(buf)
    if (ev) yield ev
  }
}

function parseExplainFrame(frame: string): ExplainEvent | null {
  let event = 'message'
  let data = ''
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data += line.slice(5).trim()
  }
  if (!data) return null
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(data) as Record<string, unknown>
  } catch {
    return null
  }
  switch (event) {
    case 'status':
      return { type: 'status', message: String(payload.message ?? '') }
    case 'delta':
      return { type: 'delta', t: String(payload.t ?? '') }
    case 'done':
      return {
        type: 'done',
        pages: Array.isArray(payload.pages)
          ? payload.pages.filter((n): n is number => typeof n === 'number')
          : [],
        vision: payload.vision === true,
        looked: payload.looked === true,
        diagrams: typeof payload.diagrams === 'number' ? payload.diagrams : 0,
      }
    case 'error':
      return { type: 'error', message: String(payload.message ?? '') }
    case 'no_llm':
      return { type: 'no_llm', message: String(payload.message ?? '') }
    default:
      return null
  }
}

export interface SearchResult {
  passages: Passage[]
  diagrams: DiagramRef[]
  method?: string
}

export async function searchNotes(
  q: string,
  kind?: 'notes' | 'pyq',
  signal?: AbortSignal,
): Promise<SearchResult> {
  const params = new URLSearchParams({ q })
  if (kind) params.set('kind', kind)
  const res = await fetch(`/api/search?${params.toString()}`, { signal })
  if (!res.ok) throw new Error(`search failed (${res.status})`)
  return (await res.json()) as SearchResult
}

export async function fetchHealth(signal?: AbortSignal): Promise<{
  index?: { files: number; pages: number; chunks: number; diagrams: number }
  llm?: { configured: boolean; model?: string }
}> {
  const res = await fetch('/api/health', { signal })
  if (!res.ok) throw new Error(`health failed (${res.status})`)
  return res.json()
}

export interface TopicRow {
  file: string
  chapter: string
  topic: string
  subject: string
}
export interface ConceptTopicSummary {
  name: string
  title: string
  counts: { core: number; formulas: number; patterns: number; remember: number }
  pyqCount: number
}
export interface ConceptSheet {
  chapter: string
  covered: boolean
  given: string
  find: string
  sources: { n: number; file: string; page: number; url: string }[]
  formulas: { tex: string; label: string; source: number }[]
  symbols: { symbol: string; meaning: string }[]
  concepts: { text: string; source: number }[]
  gap: string
  cached: boolean
  /** Pre-built concept note fields (absent on sheets saved before the redo). */
  subject?: string
  topic?: string
  title?: string
  core?: {
    text: string
    marks: string[]
    page: number | null
    /** Notes figures verified onto this core point (absent when none). */
    figures?: { src: string; alt: string; title?: string; page: number | null }[]
  }[]
  callout?: { title: string; lines: string[] } | null
  patterns?: { pattern: string; move: string; page: number | null }[]
  remember?: string[]
  thin?: boolean
  /** Topic-split chapters: the chapter payload lists its topic sheets;
   * the reader opens into the topic list instead of one long sheet. */
  topics?: ConceptTopicSummary[]
  /** Topic sheet payloads only: the bank questions linked to this topic
   * (present, possibly empty, on every topic sheet; absent on chapter
   * sheets). */
  pyqs?: { qid: string; exam: string; year: number | null; type: string }[]
  bankTopic?: string | null
  isTopicSheet?: boolean
  chapterFile?: string
}
export async function fetchTopics(signal?: AbortSignal): Promise<TopicRow[]> {
  const res = await fetch('/api/topics?kind=notes', { signal })
  if (!res.ok) throw new Error('chapters unavailable')
  return (await res.json()) as TopicRow[]
}
export async function fetchConceptSheet(chapter: string, topic?: string, signal?: AbortSignal): Promise<ConceptSheet> {
  const fromBrowser = await tryBrowser(signal, () =>
    browserSheet(chapter, topic, signal),
  )
  if (fromBrowser) return fromBrowser as unknown as ConceptSheet
  const q = topic ? `&topic=${encodeURIComponent(topic)}` : ''
  const res = await fetch(`/api/concept-sheet?chapter=${encodeURIComponent(chapter)}${q}`, { signal })
  if (!res.ok) throw new Error('concept sheet unavailable')
  return (await res.json()) as ConceptSheet
}

export interface ConceptSheetIndexRow {
  file: string
  chapterNo: number
  chapter: string
  topic: string
  title: string
  subject: string
  thin: boolean
  covered: boolean
  counts: { core: number; formulas: number; patterns: number; remember: number }
  syllabus: { name: string; priorityRank: number | null; priorityTier: string | null; weightageMarks: number | null }[]
  topIdeas: { idea: string; times: number; years: string }[]
  bankChapter: string | null
  bankSubject: string | null
  /** Topic-split chapters: how many topic sheets the chapter opens into
   * (0 = the chapter still reads as one sheet). */
  topicCount: number
  topics: ConceptTopicSummary[]
  searchText: string
}
export async function fetchConceptSheetIndex(signal?: AbortSignal): Promise<ConceptSheetIndexRow[]> {
  const fromBrowser = await tryBrowser(signal, () => browserSheetIndex(signal))
  if (fromBrowser) return fromBrowser as ConceptSheetIndexRow[]
  const res = await fetch('/api/concept-sheets', { signal })
  if (!res.ok) throw new Error('concept sheet index unavailable')
  const body = (await res.json()) as ConceptSheetIndexRow[]
  // A non-array body (an error page or an empty {} from a degraded
  // backend) must fail like an unavailable index: the palette stores
  // the result and calls .filter on it, so handing back a non-array
  // would crash the whole app on the next keystroke.
  if (!Array.isArray(body)) throw new Error('concept sheet index unavailable')
  return body
}

export interface PyqChapterMeta {
  id: string
  name: string
  subject: string
  count: number
}

export interface PyqPaperMeta {
  paperKey: string
  paperTitle: string
  exam: string
  year: number
  date: string | null
  count: number
}

export interface PyqMeta {
  total: number
  scoredTotal: number
  chapterDetails: PyqChapterMeta[]
  /** Scored bank counts by dimension (exam/subject/chapter/topic/year/type/difficulty). */
  breakdowns: Record<string, Record<string, number>>
  /** One entry per real exam paper in the bank, newest year first. */
  papers: PyqPaperMeta[]
  /** Dual chapter membership: qid -> extra chapter ids the question also
   * belongs to (its home chapter is unchanged). Absent on older servers. */
  extraChapters?: Record<string, string[]>
}

export async function fetchPyqMeta(signal?: AbortSignal): Promise<PyqMeta> {
  const browserMeta = await tryBrowser(signal, () => browserPyqMeta(signal))
  if (browserMeta) {
    const body = browserMeta as {
      total?: number
      scoredTotal?: number
      chapterDetails?: PyqChapterMeta[]
      breakdowns?: Record<string, Record<string, number>>
      papers?: PyqPaperMeta[]
      extraChapters?: Record<string, string[]>
    }
    if (Array.isArray(body.chapterDetails) && body.chapterDetails.length) {
      return {
        total: Number(body.total) || 0,
        scoredTotal: Number(body.scoredTotal) || 0,
        chapterDetails: body.chapterDetails,
        breakdowns: body.breakdowns ?? {},
        papers: Array.isArray(body.papers) ? body.papers : [],
        extraChapters: body.extraChapters ?? {},
      }
    }
  }
  const res = await fetch('/api/pyq/meta', {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`PYQ meta failed (${res.status})`)
  const body = (await res.json()) as {
    total?: number
    scoredTotal?: number
    chapterDetails?: PyqChapterMeta[]
    chapters?: Record<string, number>
    breakdowns?: Record<string, Record<string, number>>
    papers?: PyqPaperMeta[]
    extraChapters?: Record<string, string[]>
  }
  const chapterDetails = Array.isArray(body.chapterDetails)
    ? body.chapterDetails
    : Object.entries(body.chapters ?? {}).map(([name, count]) => ({
        id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
        name,
        subject: 'unknown',
        count: Number(count) || 0,
      }))
  return {
    total: Number(body.total) || 0,
    scoredTotal: Number(body.scoredTotal) || 0,
    chapterDetails,
    breakdowns: body.breakdowns ?? {},
    papers: Array.isArray(body.papers) ? body.papers : [],
    extraChapters: body.extraChapters ?? {},
  }
}

export interface PyqBankOption {
  id: string
  text: string
  html?: string
}

export interface PyqBankQuestion {
  qid: string
  exam?: string
  year?: number
  paper_title?: string
  subject?: string
  chapter?: string
  topic?: string
  difficulty?: string
  type?: string
  stem_text?: string
  stem_html?: string
  options?: PyqBankOption[]
  answer_text?: string
  solution_available?: boolean
}

export async function searchPyqBank(query: string, signal?: AbortSignal): Promise<PyqBankQuestion[]> {
  const q = query.trim()
  if (!q) return []
  const res = await fetch(`/api/pyq?q=${encodeURIComponent(q)}&k=10`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error('PYQ search failed')
  const body = (await res.json()) as { questions?: PyqBankQuestion[] }
  return Array.isArray(body.questions) ? body.questions : []
}

export interface DailyChallengeQuestion {
  qid: string
  exam: string
  year: number
  subject: string
  chapter: string
  topic: string
  type: string
  marks: number | null
  negMarks: number | null
  gapFlags: string[]
}

export interface DailyChallengePayload {
  date: string
  seed: number
  durationMs: number
  count: number
  target: number
  yearFrom: number
  yearTo: number
  topicsUsed?: string[]
  qids: string[]
  questions: DailyChallengeQuestion[]
}

export async function fetchDailyChallenge(
  date: string,
  signal?: AbortSignal,
): Promise<DailyChallengePayload> {
  const res = await fetch(`/api/pyq/daily-challenge?date=${encodeURIComponent(date)}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`Daily Challenge failed (${res.status})`)
  return (await res.json()) as DailyChallengePayload
}

export interface PyqDrillRow {
  qid: string
  subject?: string
  chapter?: string
  chapterId?: string
  topic?: string
  topicId?: string
  exam?: string
  year?: number
  date?: string | null
  paperKey?: string
  paperTitle?: string
  shift?: string | null
  session?: number | null
  number?: number | null
  type?: string
  difficulty?: string | null
  marks?: number | null
  negMarks?: number | null
  unscored?: boolean
}

export interface PyqDrillQueue {
  mode: string
  total: number
  available: number
  qids: string[]
  questions: PyqDrillRow[]
  /** Exact per-dimension counts over the served set (only when requested). */
  facets?: Record<string, Record<string, number>>
}

export interface PyqDrillQuestion extends PyqDrillRow {
  paperTitle?: string
  difficulty?: string | null
  marks: number | null
  negMarks: number | null
  stemHtml?: string
  stemText: string
  options: { id: string; text: string; textPlain?: string }[]
  correct: string[]
  answer: string | null
  answerSpec: import('./pyqScorer').AnswerSpec | null
  solutionHtml?: string
  solutionText?: string
  gapFlags: string[]
  imageUrls?: string[]
  unscored?: boolean
}

/** Complete scored queue for the chapter, scoped by subject for duplicate names. */
export async function fetchChapterDrill(chapter: PyqChapterMeta, signal?: AbortSignal): Promise<PyqDrillQueue> {
  const fromBrowser = await tryBrowser(signal, () =>
    browserDrillQueue(
      'chapter',
      { chapterId: chapter.id, subject: [chapter.subject] },
      {},
      signal,
    ),
  )
  if (fromBrowser) return fromBrowser as PyqDrillQueue
  const params = new URLSearchParams({
    mode: 'chapter',
    chapterId: chapter.id,
    subject: chapter.subject,
  })
  const res = await fetch(`/api/pyq/drill?${params.toString()}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`PYQ drill failed (${res.status})`)
  return (await res.json()) as PyqDrillQueue
}

/** Tag filters the drill API can combine freely (browse / paper / set views). */
export interface PyqFilterSet {
  exam?: string[]
  subject?: string[]
  years?: number[]
  chapterId?: string
  topicId?: string
  /** Topic by bank name (topic ids are not a slug of the name for every row). */
  topic?: string
  paperKey?: string
  type?: string[]
  difficulty?: string[]
  uniqueOnly?: boolean
}

/**
 * One drill-API call for any filter combination. With `facets`, the
 * response also carries exact per-dimension counts over the served set;
 * with `limit: 1` that makes a cheap, always-exact match counter.
 */
export async function fetchDrillQueue(
  filters: PyqFilterSet,
  opts?: { facets?: boolean; limit?: number },
  signal?: AbortSignal,
): Promise<PyqDrillQueue> {
  const fromBrowser = await tryBrowser(signal, () =>
    browserDrillQueue(
      filters.paperKey ? 'paper' : 'exam',
      filters,
      opts ?? {},
      signal,
    ),
  )
  if (fromBrowser) return fromBrowser as PyqDrillQueue
  const params = new URLSearchParams({ mode: filters.paperKey ? 'paper' : 'exam' })
  for (const value of filters.exam ?? []) params.append('exam', value)
  for (const value of filters.subject ?? []) params.append('subject', value)
  for (const value of filters.years ?? []) params.append('years', String(value))
  if (filters.chapterId) params.set('chapterId', filters.chapterId)
  if (filters.topicId) params.set('topicId', filters.topicId)
  if (filters.topic) params.set('topic', filters.topic)
  if (filters.paperKey) params.set('paperKey', filters.paperKey)
  for (const value of filters.type ?? []) params.append('type', value)
  for (const value of filters.difficulty ?? []) params.append('difficulty', value)
  if (filters.uniqueOnly) params.set('uniqueOnly', '1')
  if (opts?.facets) params.set('facets', '1')
  if (opts?.limit) params.set('limit', String(opts.limit))
  const res = await fetch(`/api/pyq/drill?${params.toString()}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`PYQ drill failed (${res.status})`)
  const body = (await res.json()) as Partial<PyqDrillQueue>
  return {
    mode: body.mode ?? 'exam',
    total: Number(body.total) || 0,
    available: Number(body.available) || 0,
    qids: Array.isArray(body.qids) ? body.qids : [],
    questions: Array.isArray(body.questions) ? body.questions : [],
    facets: body.facets,
  }
}

export async function fetchDrillQuestion(qid: string, signal?: AbortSignal): Promise<PyqDrillQuestion> {
  const fromBrowser = await tryBrowser(signal, () =>
    browserDrillQuestion(qid, signal),
  )
  if (fromBrowser) return fromBrowser as unknown as PyqDrillQuestion
  const res = await fetch(`/api/pyq/question/${encodeURIComponent(qid)}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`PYQ question failed (${res.status})`)
  return (await res.json()) as PyqDrillQuestion
}
