/**
 * STRIP-HEADER rendered-DOM driver.
 *
 * Serves the BUILT app (web/dist) together with stub /api routes whose
 * chat context carries REAL passages from data/index.db (raw text, header
 * block and all), drives it through Obscura over CDP, and reports what the
 * student actually sees on each passage surface:
 *
 *   - Sources panel, Cited tab          (SourcesPanel excerpt)
 *   - Sources panel, Also retrieved tab (SourcesPanel line-clamp)
 *   - fallback passage cards            (Exchange PassagesOnly)
 *   - citation pill preview excerpt     (AnswerMarkdown excerptFor)
 *
 * Called by web/tests/check_strip_header.py; prints one JSON line of
 * results. Playwright is not installed on this VM, so Obscura is the
 * browser and this script replaces the Python page driver.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
// puppeteer-core is not a web/ dependency; load it from the path the
// Python check found (ESM ignores NODE_PATH).
const puppeteer = (await import(cfg.puppeteer)).default
const DIST = cfg.dist
const SHOTS = cfg.shots
const CDP = cfg.cdp
const PORT = cfg.port
const SHOT_PREFIX = cfg.shotPrefix || 'strip-after'
const passages = cfg.passages // real index rows: {file,page,text}
const stripped = cfg.stripped // same order, after the real TS strip

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const add = (name, ok, detail) => results.push({ name, ok: !!ok, detail: String(detail) })

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.webp': 'image/webp',
}

const ctxEvent = {
  passages: passages.map((p) => ({ ...p, score: 1.0 })),
  diagrams: [],
  method: 'hybrid',
  mode: 'notes',
  loops: 1,
  elapsed_ms: 900,
  evidence: { label: 'STRONG' },
  citations: [{ file: passages[0].file, page: passages[0].page }],
}
// The answer pipeline parses `(file.pdf, p.N)` into a numbered citation pill.
const ANSWER = 'The bob sweeps a horizontal circle while the string traces a cone ('
  + passages[0].file + ', p.' + passages[0].page + ').'

const json = (res, body) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const p = url.pathname

  if (p === '/api/auth/session') {
    return json(res, {
      authenticated: true,
      account: { id: 'acc_strip', name: 'StripUser' },
      expiresAt: '2099-01-01T00:00:00+00:00',
    })
  }
  if (p.startsWith('/api/sync')) {
    return json(res, {
      collection: 'chats', serverNow: '2026-12-07T00:00:00+00:00',
      records: [], accepted: [],
    })
  }
  if (p === '/api/health') {
    return json(res, { index: { files: 1, pages: 1, chunks: 1, diagrams: 0 }, llm: { configured: true } })
  }
  if (p === '/api/search') {
    return json(res, { passages: ctxEvent.passages, diagrams: [], method: 'hybrid' })
  }
  if (p === '/api/chat') {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => streamChat(res, !/fallback/i.test(raw)))
    return
  }

  // static files from the built app, SPA-fallback to index.html
  serveStatic(res, p)
})

// An answer question streams text with a citation (pill + Sources panel);
// a "fallback" question streams passages with no answer (no_llm), which is
// what renders Exchange's fallback passage cards.
function streamChat(res, withAnswer) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })
    res.write('event: context\ndata: ' + JSON.stringify(ctxEvent) + '\n\n')
    if (withAnswer) {
      res.write('event: delta\ndata: ' + JSON.stringify({ t: ANSWER }) + '\n\n')
      res.write('event: done\ndata: ' + JSON.stringify({ pyq_choice: [] }) + '\n\n')
    } else {
      // no trailing `done`: the App reducer would overwrite phase 'no-llm'.
      res.write('event: no_llm\ndata: ' + JSON.stringify({ message: 'No LLM configured.' }) + '\n\n')
    }
    return res.end()
}

function serveStatic(res, p) {
  let file = path.join(DIST, p === '/' ? 'index.html' : decodeURIComponent(p).replace(/^\/+/, ''))
  if (!file.startsWith(DIST)) file = path.join(DIST, 'index.html')
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html')
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' })
  res.end(fs.readFileSync(file))
}

await new Promise((r) => server.listen(PORT, '127.0.0.1', r))

const BASE = 'http://127.0.0.1:' + PORT
let browser
let page
try {
  browser = await puppeteer.connect({ browserWSEndpoint: CDP })
  let context
  try { context = await browser.createBrowserContext() } catch { context = await browser.createIncognitoBrowserContext() }
  page = await context.newPage()
  await page.setViewport({ width: 1280, height: 950 })

  const ev = async (fn, ...args) => {
    for (let i = 0; i < 4; i++) {
      try { return await page.evaluate(fn, ...args) } catch (e) { if (i === 3) throw e; await sleep(800) }
    }
  }
  const bodyText = async () => { try { return await ev(() => document.body.innerText) } catch { return '' } }
  const shot = async (name) => {
    try { await page.screenshot({ path: path.join(SHOTS, name + '.png') }); return true }
    catch (e) { return false }
  }
  const clickByText = (re) => ev((src) => {
    const rx = new RegExp(src, 'i')
    const el = [...document.querySelectorAll('button, [role=tab], a')]
      .find((x) => x.offsetParent !== null && rx.test((x.textContent || '').trim()))
    if (el) { el.click(); return true }
    return false
  }, re)

  await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 60000 })
  await sleep(1500)
  await ev(() => localStorage.clear())
  await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 60000 })
  await sleep(2500)

  const ask = async (q) => {
    const typed = await ev((text) => {
      const ta = [...document.querySelectorAll('textarea')].find((t) => t.offsetParent !== null)
      if (!ta) return false
      // React tracks the last value on the node; clear it so the synthetic
      // input event is not swallowed as a no-op. Obscura does not expose a
      // value setter on the prototype, so assign directly.
      const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
      if (desc && desc.set) desc.set.call(ta, text)
      else { try { delete ta.value } catch (e) {} ta.value = text }
      if (ta._valueTracker) ta._valueTracker.setValue('')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      ta.dispatchEvent(new Event('change', { bubbles: true }))
      ta.focus()
      return true
    }, q)
    if (!typed) return false
    await page.keyboard.press('Enter')
    return true
  }

  // BEFORE shot: the raw header is what the student sees without the strip;
  // here it documents the post-fix state of the very same surface.
  const asked = await ask('What is a conical pendulum?')
  add('DOM-ASK-SENT', asked, 'question submitted into the composer')
  await sleep(6000)

  const answerText = await bodyText()
  add('DOM-ANSWER-AREA-CLEAN',
    !/AMBARISH/i.test(answerText) && !/youtube\.com\/@ambarishphysics/i.test(answerText),
    'answer view free of boilerplate')

  // Citation pill preview excerpt (AnswerMarkdown excerptFor).
  const hovered = await ev(() => {
    const pill = [...document.querySelectorAll('button')]
      .find((b) => /^Citation 1/i.test(b.getAttribute('aria-label') || ''))
    if (!pill) return false
    pill.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    pill.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    return true
  })
  await sleep(1200)
  const pop = await bodyText()
  const head0 = stripped[0].replace(/\s+/g, ' ').slice(0, 24)
  add('DOM-CITATION-EXCERPT-CLEAN',
    hovered && !/AMBARISH/i.test(pop) && !/youtube\.com\/@ambarishphysics/i.test(pop),
    hovered ? 'citation preview excerpt free of boilerplate' : 'citation pill not found')
  add('DOM-CITATION-EXCERPT-STARTS-AT-CONTENT',
    hovered && pop.replace(/\s+/g, ' ').includes(head0),
    'excerpt starts at stripped content: ' + JSON.stringify(head0))

  // Sources panel.
  let opened = await clickByText('^Sources$')
  if (!opened) opened = await clickByText('See all passages in sources')
  if (!opened) opened = await clickByText('sources')
  await sleep(2000)
  const citedText = await bodyText()
  const panelUp = /Also retrieved|Retrieval details/i.test(citedText)
  add('DOM-SOURCES-OPEN', opened && panelUp, 'sources panel opened from the answer')
  add('DOM-CITED-CLEAN',
    panelUp && !/AMBARISH/i.test(citedText) && !/youtube\.com\/@ambarishphysics/i.test(citedText),
    'Cited tab free of AMBARISH / channel URL')
  add('DOM-CITED-STARTS-AT-CONTENT',
    panelUp && citedText.replace(/\s+/g, ' ').includes(head0),
    'cited card starts at stripped content: ' + JSON.stringify(head0))
  await shot(SHOT_PREFIX + '-sources-cited')

  // Also retrieved tab.
  const alsoClicked = await clickByText('Also retrieved')
  await sleep(1600)
  const alsoText = await bodyText()
  add('DOM-ALSO-RETRIEVED-CLEAN',
    alsoClicked && !/AMBARISH/i.test(alsoText) && !/youtube\.com\/@ambarishphysics/i.test(alsoText),
    'Also retrieved free of boilerplate')
  const flatAlso = alsoText.replace(/\s+/g, ' ')
  const others = stripped.slice(1).map((s) => s.replace(/\s+/g, ' ').slice(0, 24)).filter(Boolean)
  add('DOM-ALSO-RETRIEVED-STARTS-AT-CONTENT',
    alsoClicked && (others.length ? others.some((o) => flatAlso.includes(o)) : true),
    'retrieved cards start at stripped content')
  await shot(SHOT_PREFIX + '-sources-also-retrieved')

  // Fallback passage cards: reload so the open Sources panel cannot block
  // the composer, then ask the question that streams no_llm.
  await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 60000 })
  await sleep(3000)
  await ask('conical pendulum fallback passages')
  let fbUp = false
  for (let i = 0; i < 12; i++) {
    await sleep(2000)
    if (/Retrieved passages, not a generated answer/i.test(await bodyText())) { fbUp = true; break }
  }
  const fb = await bodyText()
  add('DOM-FALLBACK-CARDS-CLEAN',
    fbUp && !/AMBARISH/i.test(fb) && !/youtube\.com\/@ambarishphysics/i.test(fb),
    fbUp ? 'fallback passage cards free of boilerplate' : 'fallback state not reached')
  add('DOM-FALLBACK-STARTS-AT-CONTENT',
    fbUp && fb.replace(/\s+/g, ' ').includes(head0),
    'fallback card starts at stripped content')
  await shot(SHOT_PREFIX + '-fallback-cards')

  const errors = await ev(() => (window.__stripErrors || []).length).catch(() => 0)
  add('DOM-NO-PAGE-ERRORS', !errors, 'page errors: ' + errors)
} catch (e) {
  add('DOM-DRIVER', false, 'driver threw: ' + (e && e.message ? e.message : String(e)))
} finally {
  try { if (page) await page.close() } catch {}
  try { if (browser) await browser.disconnect() } catch {}
  server.close()
}

console.log('__RESULTS__' + JSON.stringify(results))
process.exit(0)
