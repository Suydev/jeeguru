/**
 * webSearch — web search called DIRECTLY from the browser to free
 * providers. No jeerag server, no proxy, no middleman: the student's
 * own browser talks to the search provider, and only the RESULTS are
 * sent onward (as `web_evidence` in the /api/chat body) for the teacher
 * to cite. Mirrors the server contract in jeerag/websearch.py exactly:
 *
 *   search -> { ok, provider, results: [{title, url, snippet}], source: 'web' }
 *   fetch  -> { ok, url, title, text, source: 'web' }
 *   failure -> ok: false, empty results, an honest `note` — never an
 *   exception, never an invented result. Every call is capped at 6 s,
 *   like the server tool, so a dead provider can never hang an ask.
 *
 * Provider chain (all keyless; paid/metered providers — TinyFish,
 * Firecrawl — are deliberately NOT adapted, same as the server):
 *   1. SearXNG, failover across the public instances that answer with
 *      CORS open: search.rhscz.eu, then searx.rhscz.eu (JSON format).
 *   2. DuckDuckGo Instant Answers (api.duckduckgo.com, CORS open) —
 *      an encyclopaedia lookup, not a search engine: it answers topic
 *      queries only, so as a last resort the question is retried once
 *      in topic form (question scaffolding stripped). Results are
 *      still reported truthfully under provider 'ddg'.
 * Brave's free tier needs an API key; no key exists in the browser, so
 * the Brave leg is a deliberate no-op here (the server contract's
 * "not configured" case).
 *
 * PWA cache: successful outcomes are stored in the app's own Cache
 * Storage (see the cache section below). A repeat of the same question
 * is served from the device — flagged with the results' age, which
 * the exchange labels — instead of searching again; offline, the
 * cached copy (labelled) or an honest unavailable note is what the
 * student gets. Staleness is never silent.
 */

export interface WebSearchResultItem {
  title: string
  url: string
  snippet: string
}

export interface WebSearchOutcome {
  ok: boolean
  provider: string
  results: WebSearchResultItem[]
  source: 'web'
  note?: string
  /** Set when the outcome came from the on-device cache, with the
   *  moment the results were originally fetched — the UI labels the
   *  exchange with that age, so cached results are never served
   *  as if they were fresh. */
  fromCache?: boolean
  cachedAt?: number
}

export interface WebFetchOutcome {
  ok: boolean
  url: string
  title: string
  text: string
  source: 'web'
  note?: string
}

const TIMEOUT_MS = 6000
const SEARXNG_INSTANCES = ['https://search.rhscz.eu', 'https://searx.rhscz.eu']

/** One GET with a hard timeout, chained with the caller's signal. */
async function getText(
  url: string,
  accept: string,
  caller?: AbortSignal,
): Promise<string> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  const onCallerAbort = () => ctrl.abort()
  if (caller) {
    if (caller.aborted) ctrl.abort()
    else caller.addEventListener('abort', onCallerAbort, { once: true })
  }
  try {
    const res = await fetch(url, {
      headers: { Accept: accept },
      signal: ctrl.signal,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.text()
  } finally {
    clearTimeout(timer)
    caller?.removeEventListener('abort', onCallerAbort)
  }
}

function clean(s: unknown): string {
  return typeof s === 'string' ? s.trim() : ''
}

// --- SearXNG -----------------------------------------------------------------

async function searxng(
  base: string,
  query: string,
  k: number,
  caller?: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const text = await getText(
    `${base}/search?q=${encodeURIComponent(query)}&format=json`,
    'application/json',
    caller,
  )
  const data = JSON.parse(text) as {
    results?: { title?: string; url?: string; content?: string }[]
  }
  const out: WebSearchResultItem[] = []
  for (const r of data.results ?? []) {
    const url = clean(r.url)
    if (!url) continue
    out.push({ title: clean(r.title), url, snippet: clean(r.content) })
    if (out.length >= k) break
  }
  return out
}

// --- DuckDuckGo Instant Answers ----------------------------------------------

interface DdgTopic {
  Text?: string
  FirstURL?: string
  Topics?: DdgTopic[]
}

function flattenTopics(topics: DdgTopic[] | undefined, out: DdgTopic[]): void {
  for (const t of topics ?? []) {
    if (t.Topics) flattenTopics(t.Topics, out)
    else if (t.FirstURL) out.push(t)
  }
}

function topicTitle(firstUrl: string): string {
  const tail = firstUrl.split('/').pop() ?? ''
  try {
    return decodeURIComponent(tail).replace(/_/g, ' ').trim()
  } catch {
    return tail.replace(/_/g, ' ').trim()
  }
}

async function ddgInstant(
  query: string,
  k: number,
  caller?: AbortSignal,
): Promise<WebSearchResultItem[]> {
  const text = await getText(
    `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}` +
      '&format=json&no_html=1&skip_disambig=1',
    'application/json',
    caller,
  )
  const data = JSON.parse(text) as {
    Heading?: string
    AbstractText?: string
    AbstractURL?: string
    Answer?: string
    RelatedTopics?: DdgTopic[]
    Results?: DdgTopic[]
  }
  const out: WebSearchResultItem[] = []
  const abstract = clean(data.AbstractText)
  const abstractUrl = clean(data.AbstractURL)
  if (abstract && abstractUrl) {
    out.push({
      title: clean(data.Heading) || abstractUrl,
      url: abstractUrl,
      snippet: abstract,
    })
  } else if (clean(data.Answer)) {
    out.push({ title: clean(data.Heading) || query, url: '', snippet: clean(data.Answer) })
  }
  const topics: DdgTopic[] = []
  flattenTopics(data.RelatedTopics, topics)
  flattenTopics(data.Results, topics)
  for (const t of topics) {
    const url = clean(t.FirstURL)
    const snippet = clean(t.Text)
    if (!url || !snippet) continue
    if (out.some((r) => r.url === url)) continue
    out.push({ title: topicTitle(url) || snippet.slice(0, 80), url, snippet })
    if (out.length >= k) break
  }
  return out.filter((r) => r.url).slice(0, k)
}

/**
 * Topic form of a question, for the encyclopaedia leg only: strip the
 * question scaffolding ("when is the … exam date?", "latest … news")
 * down to the subject the encyclopaedia can look up. Returns '' when
 * nothing usable remains.
 */
export function topicForm(question: string): string {
  let q = ` ${question.toLowerCase()} `
  q = q.replace(/[?!.,;:]/g, ' ')
  q = q.replace(
    /\b(when|what|who|which|whom|whose|why|how|is|are|was|were|will|would|do|does|did|can|could|tell me|give me|please|the|a|an)\b/g,
    ' ',
  )
  q = q.replace(/\b(latest|recent|current|new|news|updates?|announced|announcement|notification)\b/g, ' ')
  q = q.replace(/\b(exam dates?|exams?|dates?|schedule|timetable|deadline|session|result|registration|admit card|counselling|counseling)\b/g, ' ')
  q = q.replace(/\b(19|20)\d{2}\b/g, ' ')
  return q.replace(/\s+/g, ' ').trim()
}

// --- on-device result cache (PWA Cache Storage) --------------------------------
// Successful searches are kept in the PWA's own Cache Storage, so a
// repeated current-facts question is answered from the device instead
// of re-searching — and an offline ask can still use what the device
// already holds. Only successes are cached (failures never are), the
// store is capped, and every cached outcome is flagged with its age
// for the UI to label. Cache trouble must never break a search, so
// every operation here swallows its own errors.

const CACHE_NAME = 'jeerag-web-search-v1'
const CACHE_MAX_ENTRIES = 50

interface CachedOutcome extends WebSearchOutcome {
  cachedAt: number
}

function cacheKey(query: string, k: number): string {
  const norm = query.toLowerCase().replace(/\s+/g, ' ').trim()
  return `https://websearch.jeerag/cache?q=${encodeURIComponent(norm)}&k=${k}`
}

async function readCache(
  query: string,
  k: number,
): Promise<CachedOutcome | null> {
  try {
    if (typeof caches === 'undefined') return null
    const cache = await caches.open(CACHE_NAME)
    const res = await cache.match(cacheKey(query, k))
    if (!res) return null
    const data = (await res.json()) as CachedOutcome
    if (!data?.ok || !Array.isArray(data.results) || data.results.length === 0) {
      return null
    }
    return data
  } catch {
    return null
  }
}

async function writeCache(
  query: string,
  k: number,
  outcome: WebSearchOutcome,
): Promise<void> {
  try {
    if (typeof caches === 'undefined') return
    const cache = await caches.open(CACHE_NAME)
    const entry: CachedOutcome = { ...outcome, cachedAt: Date.now() }
    await cache.put(
      cacheKey(query, k),
      new Response(JSON.stringify(entry), {
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const keys = await cache.keys()
    if (keys.length > CACHE_MAX_ENTRIES) {
      const stamped: { req: Request; at: number }[] = []
      for (const req of keys) {
        let at = 0
        try {
          const hit = await cache.match(req)
          const parsed = hit ? ((await hit.json()) as CachedOutcome) : null
          at = parsed?.cachedAt ?? 0
        } catch {
          at = 0
        }
        stamped.push({ req, at })
      }
      stamped.sort((a, b) => a.at - b.at)
      for (const { req } of stamped.slice(0, keys.length - CACHE_MAX_ENTRIES)) {
        await cache.delete(req)
      }
    }
  } catch {
    // An optimisation only — a failed write changes nothing.
  }
}

/** Human age of a cached outcome, for the exchange's honesty label. */
export function cacheAgeText(cachedAt: number | undefined): string {
  if (!cachedAt) return 'earlier'
  const seconds = Math.max(0, Math.round((Date.now() - cachedAt) / 1000))
  if (seconds < 60) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} hr ago`
  return `${Math.round(hours / 24)} days ago`
}

// --- public API ----------------------------------------------------------------

function fail(provider: string, note: string): WebSearchOutcome {
  return { ok: false, provider, results: [], source: 'web', note }
}

/**
 * Search the web from the browser. Never throws, never invents: the
 * first leg that returns at least one real result wins, and the
 * winning provider is reported truthfully in every outcome.
 */
export async function webSearch(
  query: string,
  k = 5,
  caller?: AbortSignal,
): Promise<WebSearchOutcome> {
  const q = (query ?? '').trim()
  const limit = Math.max(1, Math.min(k || 5, 10))
  if (!q) return fail('none', 'web search unavailable: empty query')
  // Device cache first: a repeat of a question this device already
  // searched is served from the PWA cache — flagged with its age,
  // never silently passed off as fresh — online or off.
  const cached = await readCache(q, limit)
  if (cached) {
    return {
      ok: true,
      provider: cached.provider,
      results: cached.results,
      source: 'web',
      fromCache: true,
      cachedAt: cached.cachedAt,
    }
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return fail('none', 'web search unavailable: device is offline')
  }
  let lastProvider = 'none'
  let lastError = ''
  for (const base of SEARXNG_INSTANCES) {
    lastProvider = 'searxng'
    try {
      const results = await searxng(base, q, limit, caller)
      if (results.length > 0) {
        const outcome: WebSearchOutcome = {
          ok: true,
          provider: 'searxng',
          results,
          source: 'web',
        }
        await writeCache(q, limit, outcome)
        return outcome
      }
      lastError = 'no results'
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e)
    }
    if (caller?.aborted) break
  }
  lastProvider = 'ddg'
  try {
    // Each DDG attempt gets its own try: a timeout on the raw question
    // must not skip the topic-form retry — the encyclopaedia answers
    // the topic even when the full question stalls or comes back empty.
    let results: WebSearchResultItem[] = []
    try {
      results = await ddgInstant(q, limit, caller)
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e)
    }
    if (results.length === 0 && !caller?.aborted) {
      const topic = topicForm(q)
      if (topic && topic !== q.toLowerCase()) {
        try {
          results = await ddgInstant(topic, limit, caller)
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e)
        }
      }
    }
    if (results.length > 0) {
      const outcome: WebSearchOutcome = {
        ok: true,
        provider: 'ddg',
        results,
        source: 'web',
      }
      await writeCache(q, limit, outcome)
      return outcome
    }
    lastError = 'no results'
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e)
  }
  return fail(lastProvider, `web search unavailable: ${lastError || 'no results'}`)
}

const DROP_TAGS = 'script, style, noscript, svg, head, iframe, object'
const BLOCK_TAGS = 'p, div, li, h1, h2, h3, h4, h5, h6, tr, section, article, td, th'

/** Crude HTML -> text, mirroring the server's html_to_text. */
export function htmlToText(page: string): { title: string; text: string } {
  const doc = new DOMParser().parseFromString(page, 'text/html')
  const title = (doc.querySelector('title')?.textContent ?? '').trim()
  doc.querySelectorAll(DROP_TAGS).forEach((el) => el.remove())
  doc.querySelectorAll(BLOCK_TAGS).forEach((el) => {
    el.append(document.createTextNode('\n'))
  })
  const raw = doc.body?.textContent ?? ''
  const text = raw
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
  return { title, text }
}

/**
 * Fetch one public page's text from the browser. Never throws. Many
 * sites refuse browser CORS — that failure is reported honestly in
 * the note, never papered over.
 */
export async function webFetch(
  url: string,
  maxChars = 4000,
  caller?: AbortSignal,
): Promise<WebFetchOutcome> {
  const target = (url ?? '').trim()
  const cap = Math.max(200, Math.min(maxChars || 4000, 20_000))
  const base: WebFetchOutcome = { ok: false, url: target, title: '', text: '', source: 'web' }
  if (!/^https?:\/\//i.test(target)) {
    return { ...base, note: 'web fetch unavailable: http/https URLs only' }
  }
  let page: string
  try {
    page = await getText(target, 'text/html,application/xhtml+xml,text/plain,*/*', caller)
  } catch (e) {
    return { ...base, note: `web fetch unavailable: ${e instanceof Error ? e.message : String(e)}` }
  }
  const { title, text } = /<\s*html/i.test(page.slice(0, 2000)) || page.includes('<')
    ? htmlToText(page)
    : { title: '', text: page.replace(/\s+/g, ' ').trim() }
  if (!text) return { ...base, title, note: 'web fetch unavailable: no text content' }
  return {
    ok: true,
    url: target,
    title,
    text: text.length > cap ? `${text.slice(0, cap)}…` : text,
    source: 'web',
  }
}

// --- ask wiring ----------------------------------------------------------------

/**
 * Is this a question whose answer lives on the open web rather than in
 * the class notes — exam dates and schedules, "latest" patterns,
 * announcements, current facts? Deliberately narrow: plain concept
 * questions never match (notes-first is preserved), and Physics terms
 * that merely sound temporal ("current electricity") do not match —
 * "current" only counts in phrases like "current year/session".
 */
export function isWebShapedQuestion(question: string): boolean {
  const q = ` ${question.toLowerCase()} `
  if (/\b(latest|most recent|news|announced|announcement|notification)\b/.test(q)) return true
  if (/\bcurrent (year|session|date|affairs|syllabus|pattern)\b/.test(q)) return true
  const examFact =
    /\b(jee|neet|nta|exam|exams|examination|registration|application form|admit card|counselling|counseling|board exam)\b/
  const timeFact =
    /\b(date|dates|schedule|timetable|deadline|when|upcoming|postponed|rescheduled|result|results|202\d|next year|this year)\b/
  if (examFact.test(q) && timeFact.test(q)) return true
  if (/\bwhen (is|are|will|does)\b/.test(q) && examFact.test(q)) return true
  return false
}
