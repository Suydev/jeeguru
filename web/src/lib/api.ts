/**
 * api — the jeeguru backend contract, unchanged (REACT-PWA-PLAN:
 * Architecture). /api/chat streams SSE: status → context → delta* →
 * done | error | no_llm. /api/answer is the one-shot JSON twin;
 * /api/search serves passage search. Base path is relative — vite's
 * dev/preview proxy targets the local backend (JEEGURU_API_TARGET),
 * and Phase 5's vercel.json routes the same paths in production.
 */

import type {
  StudioActivity,
  StudioArtefact,
  StudioStepState,
} from './studioStore'

import {
  browserDataEnabled,
  browserDrillQueue,
  browserDrillQuestion,
  browserPageText,
  browserPyqMeta,
  browserSheet,
  browserTopics,
  browserSheetIndex,
} from './browserData'
import {
  browserBankSearchStudent,
  browserDailyChallenge,
  browserNotesSearch,
  type SearchEvidence,
  type SearchToolRequest,
} from './browserSearch'

/**
 * Browser-direct first (Suyash ruling 2026-12-11): diagrams, figures,
 * search, GuruRank and notes data go browser -> Cloudflare/GitHub
 * storage directly, zero Vercel middleman. A transient storage-host
 * failure gets one retry before any Vercel fallback route is touched,
 * so a single blip never wakes the rented computer. Aborts are never
 * swallowed. The model doorway stays on Vercel by ruling (free limits
 * for students); only content routes use this helper.
 */
async function tryBrowser<T>(
  signal: AbortSignal | undefined,
  run: () => Promise<T>,
): Promise<T | null> {
  if (!browserDataEnabled()) return null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await run()
    } catch (err) {
      if (signal?.aborted) throw err
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 400))
        if (signal?.aborted) throw err
        continue
      }
      return null
    }
  }
  return null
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
  /** plain-words reason a photo ask has no cited passages */
  citation_note?: string
  /** question text read from the student's photo, when one was sent */
  photo_transcription?: string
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
  | { type: 'search_request'; requests: SearchToolRequest[]; webRequests: WebSearchRequestItem[] }
  | {
      type: 'done'
      pyqChoice: PyqPick[]
      webPending?: boolean
      searchPending?: boolean
    }
  | { type: 'error'; message: string }
  | { type: 'no_llm'; message: string }

/** BYO model: config is SAVED in this browser only (localStorage,
 * per account). It is sent to our server with each generation ask,
 * which forwards it to the student's provider and must not store or
 * log it (server side: jeeguru/llm/byo.py). */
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

/** Shared-lane 12-hour free limit (Settings → Model + banner). */
export interface FreeLimitKind { used: number; limit: number | null; remaining: number | null }
export interface FreeLimitStatus {
  applies: boolean
  unavailable?: boolean
  /** Owner account: no daily cap (server-decided, 2026-12-11). */
  unlimited?: boolean
  day: string
  window_start?: string
  window_hours?: number
  resets_at: string
  answers: FreeLimitKind
  walks: FreeLimitKind
}

export async function fetchFreeLimit(): Promise<FreeLimitStatus | null> {
  try {
    const res = await fetch('/api/free-limit', { cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as FreeLimitStatus
  } catch {
    return null
  }
}

/** One live free model from OpenRouter (never hardcoded client-side). */
export interface OpenRouterFreeModel {
  id: string
  name: string
  context_length: number
  tools: boolean
  image: boolean
  recommended: boolean
  why: string
}

export interface OpenRouterFreeList {
  models: OpenRouterFreeModel[]
  source: string
  keys_url: string
  base_url: string
  error?: string
}

export async function fetchOpenRouterFreeModels(): Promise<OpenRouterFreeList> {
  const res = await fetch('/api/openrouter/free-models', { cache: 'no-store' })
  const body = (await res.json().catch(() => ({}))) as Partial<OpenRouterFreeList>
  if (!res.ok) throw new Error(body.error || 'Could not reach OpenRouter just now.')
  return {
    models: body.models ?? [],
    source: body.source ?? 'unavailable',
    keys_url: body.keys_url ?? 'https://openrouter.ai/keys',
    base_url: body.base_url ?? 'https://openrouter.ai/api/v1',
    error: body.error,
  }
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
  /** Slice 3: this browser can run the teacher's search tools itself. */
  browser_search?: boolean
  /** Search evidence gathered in this browser (search_request resume). */
  search_evidence?: SearchEvidence
  agent_search?: 'fulfilled' | 'unavailable'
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
    case 'search_request':
      return {
        type: 'search_request',
        requests: Array.isArray(payload.requests)
          ? (payload.requests as SearchToolRequest[])
          : [],
        webRequests: Array.isArray(payload.web_requests)
          ? (payload.web_requests as WebSearchRequestItem[])
          : [],
      }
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
        searchPending: payload.search_pending === true,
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
  const fromBrowser = await tryBrowser(signal, () =>
    browserNotesSearch(q, 8, kind ?? null, signal),
  )
  if (fromBrowser) return fromBrowser as SearchResult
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
    notesSlug?: string | null
    /** Notes figures verified onto this core point (absent when none). */
    figures?: { src: string; alt: string; title?: string; page: number | null }[]
  }[]
  callout?: { title: string; lines: string[] } | null
  patterns?: { pattern: string; move: string; page: number | null; notesSlug?: string | null }[]
  remember?: string[]
  bonus?: string[]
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
  /** Section 7 Derivations for this topic (absent on chapter sheets and
   * sheets saved before the add-on; empty when the topic has none). */
  derivations?: {
    title: string
    resultTex: string
    resultLabel: string
    page: number | null
    steps: { text: string; marks: string[] }[]
    diagram: { src: string; alt: string; title?: string; page: number | null } | null
    assumptions: string[]
    traps: string[]
    conditions: string
  }[]
}
export async function fetchTopics(signal?: AbortSignal): Promise<TopicRow[]> {
  const fromBrowser = await tryBrowser(signal, () =>
    browserTopics('notes', signal),
  )
  if (fromBrowser) return fromBrowser as unknown as TopicRow[]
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
  const fromBrowser = await tryBrowser(signal, async () => {
    const rows = await browserBankSearchStudent(q, 10, signal)
    const out: PyqBankQuestion[] = []
    for (const row of rows) {
      const body = await tryBrowser(signal, () =>
        browserDrillQuestion(row.qid, signal),
      )
      out.push({
        qid: row.qid,
        exam: row.exam,
        year: row.year ?? undefined,
        subject: row.subject,
        chapter: row.chapter,
        topic: row.topic,
        difficulty: row.difficulty ?? undefined,
        type: row.type,
        stem_text: row.stem_text,
        stem_html: (body?.stemHtml as string) ?? undefined,
        options: (body?.options as PyqBankOption[]) ?? undefined,
        answer_text: (body?.answer as string) ?? undefined,
        solution_available: Boolean(row.solution_text),
      })
    }
    return out
  })
  if (fromBrowser) return fromBrowser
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
  const fromBrowser = await tryBrowser(signal, () =>
    browserDailyChallenge(date, signal),
  )
  if (fromBrowser) return fromBrowser as DailyChallengePayload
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
  subtopic?: string
  subtopicId?: string
  uniqueClass?: string[]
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
  if (filters.subtopic) params.set('subtopic', filters.subtopic)
  if (filters.subtopicId) params.set('subtopicId', filters.subtopicId)
  for (const value of filters.uniqueClass ?? []) params.append('uniqueClass', value)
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

/* ------------------------------------------------------------------ */
/* Guru Studio agent jobs (2026-12-10)                                 */
/*                                                                     */
/* POST /api/studio/run streams one job: plan → step/subtask ticks →   */
/* artefact(s) → done. The job lives on the server, not in this        */
/* stream: closing Studio drops the stream, never the job, and         */
/* re-POSTing the same jobId joins it again (the server replays the    */
/* plan, the step states and the artefacts so far, then live events).  */
/* GET /api/studio/job is the cheap state check between reconnects;    */
/* a 404 means the server instance recycled and forgot the job, so     */
/* the client honestly offers Resume (re-POST same jobId + goal).      */
/* ------------------------------------------------------------------ */

export type StudioEvent =
  | {
      type: 'plan'
      jobId: string
      title: string
      steps: { id: string; title: string }[]
    }
  | {
      type: 'step'
      id: string
      status: 'running' | 'done' | 'failed'
      message?: string
      activity?: StudioActivity
    }
  | {
      type: 'subtask'
      stepId: string
      id: string
      title: string
      status: 'running' | 'done' | 'failed'
      message?: string
      activity?: StudioActivity
    }
  | { type: 'artefact'; artefact: StudioArtefact }
  | { type: 'error'; message: string; detail?: string }
  | { type: 'done' }

export interface StudioJobState {
  jobId: string
  status: 'queued' | 'running' | 'done' | 'failed'
  goal: string
  title?: string
  steps: StudioStepState[]
  artefacts: StudioArtefact[]
  error?: string
}

/**
 * The composer's thinking-effort pick, read from where the shell
 * persists it (AuthenticatedApp's EFFORT_KEY) so a Studio job thinks
 * as hard as the student's chat asks do. 'auto' sends nothing.
 */
function studioEffort(): ChatRequest['effort'] {
  try {
    const raw = localStorage.getItem('jeeguru:composer:effort:v1')
    const v = raw ? (JSON.parse(raw) as unknown) : null
    if (
      v === 'minimal' ||
      v === 'low' ||
      v === 'medium' ||
      v === 'high' ||
      v === 'xhigh' ||
      v === 'max'
    ) {
      return v
    }
  } catch {
    /* storage unavailable: auto effort */
  }
  return undefined
}

/**
 * Run (or re-join) one Studio job, calling onEvent for each streamed
 * event as it arrives. Throws only on transport failure (network
 * down, non-200, stream dropped) — a job failure is an `error` EVENT
 * with a student-facing message, by backend design. The caller owns
 * reconnect: poll fetchStudioJob, then re-POST the same jobId.
 */
export async function streamStudioRun(
  goal: string,
  jobId: string,
  onEvent: (event: StudioEvent) => void,
  opts?: { signal?: AbortSignal; fields?: Record<string, unknown> },
): Promise<void> {
  const res = await fetch('/api/studio/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jobId,
      goal,
      fields: opts?.fields,
      // Same provider resolution as streamChat / fetchWalk: the
      // student's own model config rides along, so Studio builds on
      // the provider they chose — not only the server lane.
      provider: loadProviderConfig() ?? undefined,
      effort: studioEffort(),
    }),
    signal: opts?.signal,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let message = ''
    try {
      const body = JSON.parse(text) as { error?: unknown }
      if (typeof body.error === 'string') message = body.error.trim()
    } catch {
      message = text.trim()
    }
    throw new Error(
      message ? `${message} (${res.status})` : `Studio request failed (${res.status})`,
    )
  }
  if (!res.body) throw new Error(`Studio request failed (${res.status})`)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  const emit = (frame: string) => {
    const ev = parseStudioFrame(frame)
    if (ev) onEvent(ev)
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
    let idx
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      emit(buf.slice(0, idx))
      buf = buf.slice(idx + 2)
    }
  }
  if (buf.trim()) emit(buf)
}

function parseStudioFrame(frame: string): StudioEvent | null {
  let event = 'message'
  let data = ''
  for (const line of frame.split('\n')) {
    if (line.startsWith(':')) continue // heartbeat comment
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
  const str = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() ? v : undefined
  const status = (v: unknown): 'running' | 'done' | 'failed' =>
    v === 'done' || v === 'failed' ? v : 'running'
  const activity = (v: unknown): StudioActivity | undefined =>
    v === 'thinking' ||
    v === 'searching' ||
    v === 'writing' ||
    v === 'drawing' ||
    v === 'building' ||
    v === 'checking'
      ? v
      : undefined
  switch (event) {
    case 'plan':
      return {
        type: 'plan',
        jobId: String(payload.jobId ?? ''),
        title: String(payload.title ?? ''),
        steps: Array.isArray(payload.steps)
          ? payload.steps
              .filter(
                (s): s is { id: string; title: string } =>
                  !!s &&
                  typeof s === 'object' &&
                  typeof (s as { id?: unknown }).id === 'string' &&
                  typeof (s as { title?: unknown }).title === 'string',
              )
              .map((s) => ({ id: s.id, title: s.title }))
          : [],
      }
    case 'step':
      return {
        type: 'step',
        id: String(payload.id ?? ''),
        status: status(payload.status),
        message: str(payload.message),
        activity: activity(payload.activity),
      }
    case 'subtask':
      return {
        type: 'subtask',
        stepId: String(payload.stepId ?? ''),
        id: String(payload.id ?? ''),
        title: String(payload.title ?? ''),
        status: status(payload.status),
        message: str(payload.message),
        activity: activity(payload.activity),
      }
    case 'artefact': {
      const artefact = payload.artefact as StudioArtefact | undefined
      if (!artefact || typeof artefact.id !== 'string') return null
      return { type: 'artefact', artefact }
    }
    case 'error':
      return {
        type: 'error',
        message: String(payload.message ?? ''),
        detail: str(payload.detail),
      }
    case 'done':
      return { type: 'done' }
    default:
      return null
  }
}

/**
 * The server's current word on a job, or null when it has forgotten
 * it (404 — the instance recycled). Throws on network failure so the
 * caller can tell "gone" apart from "unreachable".
 */
export async function fetchStudioJob(
  id: string,
  signal?: AbortSignal,
): Promise<StudioJobState | null> {
  const res = await fetch(`/api/studio/job?id=${encodeURIComponent(id)}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Studio job check failed (${res.status})`)
  const body = (await res.json()) as Partial<StudioJobState>
  return {
    jobId: String(body.jobId ?? id),
    status:
      body.status === 'queued' ||
      body.status === 'done' ||
      body.status === 'failed'
        ? body.status
        : 'running',
    goal: String(body.goal ?? ''),
    title: typeof body.title === 'string' ? body.title : undefined,
    steps: Array.isArray(body.steps) ? body.steps : [],
    artefacts: Array.isArray(body.artefacts) ? body.artefacts : [],
    error: typeof body.error === 'string' ? body.error : undefined,
  }
}

/* ------------------------------------------------------------------ */
/* Guru's notebook about the student (Studio memory, 2026-12-10)       */
/*                                                                     */
/* A private folder of small markdown pages per account — soul.md      */
/* (how Guru teaches you), user.md (who you are), study.md (weak       */
/* spots and patterns), memory.md (recent notes), agents.md (standing  */
/* instructions), plus pages Guru or the student adds. The student     */
/* can read, edit, create or delete any page, or the whole notebook,   */
/* from Studio. 404/501 on the list means the notebook service is not  */
/* available on this server yet — the client says so plainly instead   */
/* of pretending. A 404 on one page just means that page is gone.      */
/* ------------------------------------------------------------------ */

export class StudioMemoryUnavailableError extends Error {
  constructor() {
    super('Memory is not available on this server yet.')
    this.name = 'StudioMemoryUnavailableError'
  }
}

export interface StudioMemoryFile {
  name: string
  /** When this page last changed (ms epoch), when the server says. */
  updatedAt?: number
  /** Page size in characters. */
  size: number
}

export interface StudioMemoryList {
  files: StudioMemoryFile[]
  storage?: string
}

export interface StudioMemoryFileContent {
  name: string
  markdown: string
  updatedAt?: number
}

function memoryUpdatedAt(body: Record<string, unknown>): number | undefined {
  const raw = body.updatedAt
  return typeof raw === 'number'
    ? raw
    : typeof raw === 'string' && !Number.isNaN(Date.parse(raw))
      ? Date.parse(raw)
      : undefined
}

async function memoryError(res: Response, action: string): Promise<Error> {
  if (res.status === 501) return new StudioMemoryUnavailableError()
  try {
    const body = (await res.json()) as Record<string, unknown>
    if (typeof body.error === 'string' && body.error) {
      return new Error(body.error)
    }
  } catch {
    /* fall through to the plain message */
  }
  return new Error(`Memory could not be ${action} (${res.status})`)
}

export async function fetchStudioMemoryFiles(
  signal?: AbortSignal,
): Promise<StudioMemoryList> {
  const res = await fetch('/api/studio/memory', {
    signal,
    headers: { accept: 'application/json' },
  })
  if (res.status === 404 || res.status === 501) {
    throw new StudioMemoryUnavailableError()
  }
  if (!res.ok) throw await memoryError(res, 'loaded')
  const body = (await res.json()) as Record<string, unknown>
  const files = Array.isArray(body.files)
    ? body.files
        .filter(
          (f): f is Record<string, unknown> =>
            !!f && typeof f === 'object' && typeof f.name === 'string',
        )
        .map((f) => ({
          name: f.name as string,
          updatedAt: memoryUpdatedAt(f),
          size: typeof f.size === 'number' ? f.size : 0,
        }))
    : []
  return {
    files,
    storage: typeof body.storage === 'string' ? body.storage : undefined,
  }
}

export async function fetchStudioMemoryFile(
  name: string,
  signal?: AbortSignal,
): Promise<StudioMemoryFileContent> {
  const res = await fetch(
    `/api/studio/memory/file?name=${encodeURIComponent(name)}`,
    { signal, headers: { accept: 'application/json' } },
  )
  if (!res.ok) throw await memoryError(res, 'loaded')
  const body = (await res.json()) as Record<string, unknown>
  return {
    name: typeof body.name === 'string' ? body.name : name,
    markdown: typeof body.markdown === 'string' ? body.markdown : '',
    updatedAt: memoryUpdatedAt(body),
  }
}

/** Create or update one notebook page. */
export async function saveStudioMemoryFile(
  name: string,
  markdown: string,
): Promise<StudioMemoryFileContent> {
  const res = await fetch(
    `/api/studio/memory/file?name=${encodeURIComponent(name)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown }),
    },
  )
  if (!res.ok) throw await memoryError(res, 'saved')
  const body = (await res.json()) as Record<string, unknown>
  return {
    name: typeof body.name === 'string' ? body.name : name,
    markdown: typeof body.markdown === 'string' ? body.markdown : markdown,
    updatedAt: memoryUpdatedAt(body),
  }
}

export async function deleteStudioMemoryFile(name: string): Promise<void> {
  const res = await fetch(
    `/api/studio/memory/file?name=${encodeURIComponent(name)}`,
    { method: 'DELETE' },
  )
  if (!res.ok) throw await memoryError(res, 'deleted')
}

/** Delete the whole notebook. */
export async function deleteStudioMemory(): Promise<void> {
  const res = await fetch('/api/studio/memory', { method: 'DELETE' })
  if (res.status === 404 || res.status === 501) {
    throw new StudioMemoryUnavailableError()
  }
  if (!res.ok) throw await memoryError(res, 'deleted')
}

/** One notes page's text: GitHub text/ piece first, /api/page fallback. */
export async function fetchPageText(
  file: string,
  page: number,
  signal?: AbortSignal,
): Promise<{ file: string; page: number; text: string }> {
  const fromBrowser = await tryBrowser(signal, () =>
    browserPageText(file, page, signal),
  )
  if (fromBrowser) return fromBrowser
  const res = await fetch(
    `/api/page?file=${encodeURIComponent(file)}&page=${page}`,
    { signal },
  )
  if (!res.ok) throw new Error('page text unavailable')
  return (await res.json()) as { file: string; page: number; text: string }
}
