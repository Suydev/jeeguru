# Thin Spots Resolved — the "not in the records" gaps, answered from the code

The other knowledge files marked a set of gaps "not in the records". This
file resolves them by reading jeerag's actual code on GitHub
(`Suydev/jeerag`, master, fetched 2026-12-09). One section per gap: the
answer, the file it came from, and the exact names. **10 of 11 gaps are
fully resolved; 1 is partially resolved (§11).**

---

## 1. The full `api.ts` function inventory

*Gap in `frontend-api-wiring.md` ("Not in the records" #1). Source:
`web/src/lib/api.ts` (740 lines).*

Beyond the four PYQ functions the records named, `api.ts` exports:

| Function | Call |
|---|---|
| `timeoutSignal(timeoutMs, caller?)` | helper — abort-signal with timeout |
| `loadProviderConfig()` / `saveProviderConfig(v)` / `clearProviderConfig()` | BYO provider config (localStorage) |
| `fetchProviderModels(...)` | `POST /api/models` |
| `streamChat(req, signal)` | `POST /api/chat` — async generator, §7 |
| `streamExplainPage(...)` | `POST /api/explain-page` — async generator of `ExplainEvent` |
| `searchNotes(q, kind?, signal?)` | `GET /api/search?q=…&kind=…`, §3 |
| `fetchHealth(signal?)` | `GET /api/health` → `{index?: {files, pages, chunks, diagrams}, llm?: {configured, model?}}` |
| `fetchTopics(signal?)` | `GET /api/topics?kind=notes` → `TopicRow[]` |
| `fetchConceptSheet(chapter, signal?)` | `GET /api/concept-sheet?chapter=…` |
| `fetchConceptSheetIndex(signal?)` | `GET /api/concept-sheets` → `ConceptSheetIndexRow[]` |
| `fetchPyqMeta(signal?)` | `GET /api/pyq/meta` |
| `searchPyqBank(query, signal?)` | `GET /api/pyq?q=…&k=10` → `PyqBankQuestion[]` |
| `fetchDailyChallenge(...)` | `GET /api/pyq/daily-challenge?date=…` |
| `fetchChapterDrill(chapter, signal?)` | `GET /api/pyq/drill?…` |
| `fetchDrillQueue(...)` | `GET /api/pyq/drill?…` |
| `fetchDrillQuestion(qid, signal?)` | `GET /api/pyq/question/<qid>` |

Plus the constant `TEACHER_UNAVAILABLE` and the payload types (`Passage`,
`DiagramRef`, `Evidence`, `ChatContext`, `PyqOption`, `PyqPick`,
`ChatEvent`, `ProviderConfig`, `ChatRequest`, the `Pyq*Meta` family).

Three more client modules sit beside `api.ts` and hold the functions the
records couldn't place: `web/src/lib/conceptCardApi.ts` (§2),
`web/src/lib/walkApi.ts` (§4), `web/src/lib/tts.ts` (§5),
`web/src/lib/auth.ts` (§6) — and `web/src/components/shell/corpusApi.ts`
exports `searchFigures` (`GET /api/diagrams?…`), `fetchPyqYears`
(`GET /api/pyq`), and `fetchTracker` (`GET /api/tracker?days=…`).

## 2. Jeerag's concept-card route and payload

*Gap in `frontend-api-wiring.md` §4. Sources: client
`web/src/lib/conceptCardApi.ts`; server `jeerag/webapp.py`
(`concept_card_route`, `concept_card_promote_route`, dispatch in
`do_POST`); generation in `jeerag/concept_card.py`.*

- **Fetch/generate: `POST /api/pyq/concept-card`**, body `{qid}`.
  Response is the card itself:
  `{qid, title, subject?, chapter?, topic?, concept,
  callout: {title, lines[]} | null, asks: [{pattern, move}] (2–5),
  remember: [string] (2–5)}` — the client's `ConceptCard` interface and
  its defensive `parseConceptCard()` re-check exactly this shape
  (a card with fewer than 2 asks or 2 remember items is rejected).
- **Status codes** (server docstring, mirrored by the client): 400
  malformed request or a record too damaged to teach from · 404 unknown
  qid · 501 no teacher configured (`ConceptCardUnsupportedError`) ·
  502 generation failed, body `{error}`.
- **Client timeout:** 180 s (server budget ~150 s), via `timeoutSignal`.
- **Promotion: `POST /api/pyq/concept-card/promote`**, body `{qid, card}`;
  the server re-validates the card against the real question record,
  first good card per question wins; answers `{ok, stored}`. The client
  wrapper is `promoteConceptCard()` — fire-and-forget.
- The shared store itself (files on the `concept-cards` branch) is as
  `fetching-and-data-management.md` describes; the route above is the
  door to it.

## 3. `/api/search` payload shape

*Gap in `frontend-api-wiring.md` §3. Sources: `searchNotes()` in
`web/src/lib/api.ts`; server `jeerag/webapp.py` `do_GET` `/api/search`.*

- **Request:** `GET /api/search?q=<query>&kind=<notes|pyq>` (kind
  optional). The server also accepts `k` (result count, default 8,
  clamped 1–24), `rerank=true`, `fusion` (default `rrf`), and
  `contextual=true`.
- **Response:** `{passages: Passage[], diagrams: DiagramRef[],
  method?: string}` — the client's `SearchResult`. `Passage` carries the
  chunk text and its file/page citation fields; `DiagramRef` the diagram
  pointers. Server-side it runs `advanced_retrieve.advanced_search`
  (mode `auto`) and falls back to `retrieve.search` (BM25) with
  `method: "basic_bm25"` if the advanced path throws.

## 4. `/api/solution-walk` payload shape

*Gap in `frontend-api-wiring.md` §3. Sources: client
`web/src/lib/walkApi.ts` (`fetchWalk`, `parseWalk`); server
`jeerag/webapp.py` (`solution_walk_route`); generation in
`jeerag/walk.py`.*

- **Request: `POST /api/solution-walk`**, body the `WalkRequest`:
  `{question, answer, passages: Passage[], scope: 'notes' | 'notes-pyq',
  attempt?: WalkAttempt, studentContext?: {nextQuestion?}}`.
- **Response** (walk schema version 2, `InteractiveSolutionWalkData`):
  `{walkId, question, opening: {intro, attemptEcho,
  attempt?: {markedAnswer, correctAnswer, correct}},
  steps: [≤16 × {id, title?, lines: [{id, role, text?/tex?, narration?,
  referBackLineId?}], diagram?: {src, caption?},
  stuck?: {lineId, title, body},
  gate?: {type: 'check-in', id, prompt} |
         {type: 'your-turn', id, prompt, options (2–5), correctIndex,
          hint?, wrongExplanation?, correctExplanation?}}],
  keyPoints (≤8), insight, evidence: [{file, page}],
  notes: {answer?, method?, keyFormula?, keyPoints, evidence},
  ending: {confidencePrompt, nextQuestion?},
  expectedSteps?, truncated?, alternateSolutions?: [{id, label}] (≤3)}`.
  Line roles are one of `given | find | derivation | correct | wrong |
  key-point`. Most text fields have a Hindi twin (`textHi`, `narrationHi`,
  `promptHi`, …; snake_case accepted). If fewer steps arrive than
  `expectedSteps`, the client marks the walk incomplete instead of
  failing.
- **Status codes:** 400 malformed · 501 no teacher configured
  (`WalkUnsupportedError`) · 502 generation failed, body `{error}`.
  Client timeout 180 s.

## 5. `/api/tts` request/response field names

*Gap in `frontend-api-wiring.md` §5. Sources: client `web/src/lib/tts.ts`;
server `jeerag/webapp.py` (`tts_route`); linearising in
`jeerag/speech.py`.*

One route, three modes, all `POST /api/tts` with a JSON body:

| Mode | Request body | Response |
|---|---|---|
| units (default for Listen) | `{text, mode: 'units'}` | JSON `{ok: true, voice, units: [string]}` — the linearised speech split into sentence units |
| text (browser-speech fallback) | `{text, mode: 'text'}` | JSON `{ok: true, text, voice}` — the whole linearised text |
| audio (no mode) | `{text: <one unit>}` | the MP3 itself (`audio/*` content type, returned as a Blob) |

Errors: 400 `{error}` when the text is empty (`"text required"`) or
nothing in it is speakable; 502 `{ok: false, error}` when synthesis
fails. `voice` is the configured Edge voice (default
`en-IN-NeerjaNeural`, from `tts_voice` in config). The client plays one
unit at a time and fetches each unit's audio with the no-mode call.

## 6. Session cookie mechanics and the on-load login check

*Gap in `frontend-api-wiring.md` §6. Sources: client `web/src/lib/auth.ts`
(`BrowserAuthStore`, exported as `authClient`); server `auth.py` at the
repo root (imported by `webapp.py` as `cloud_auth`).*

- **Cookie:** name **`jeerag_session`**; the value is an opaque session
  id — **no JWT**. Attributes: `Path=/; HttpOnly; Secure; SameSite=Lax;
  Expires=<expiry>`. Sessions live server-side in a `sessions` table
  (id, account_id, expires_at, last_seen_at) in the cloud Postgres;
  lifetime **`SESSION_DAYS = 30`**. Every request's cookie is looked up
  by `current_account()`, which also touches `last_seen_at`. Logout
  deletes the session row and returns a clearing cookie.
- **Client side:** every auth fetch sends `credentials: 'include'`; the
  client never sees or stores the session id itself.
- **The on-load check:** `authClient.refresh()` →
  **`GET /api/auth/session`** (8-second abort bound). A 200 body
  `{authenticated, account: {id, name, createdAt?, importedAt?},
  expiresAt, serverNow}` maps to signed-in (only if `authenticated` and
  both `account` and `expiresAt` are present) or, for
  `{authenticated: false}`, definitively signed-out. Any non-200 lands
  on an "accounts unavailable" error state in which the app runs in
  local mode and does not gate on a session.
- **Signup/login:** `POST /api/auth/signup` / `POST /api/auth/login`,
  body `{name, password}`; success returns the same session body as
  `/api/auth/session` and sets the cookie. 423/429 mean locked, with a
  `Retry-After` header the client surfaces. `POST /api/auth/logout`
  ends it.

## 7. How the client reads the chat stream

*Gap noted inside `frontend-api-wiring.md` §3. Source: `streamChat()`
and `parseFrame()` in `web/src/lib/api.ts`.*

`streamChat` is an async generator: it POSTs the `ChatRequest`
(`{question, mode: 'quick'|'auto'|'deep', kind: 'notes'|'pyq'|null,
history: [{role, content}]}` plus `provider: loadProviderConfig()` when
a BYO config exists), then reads `res.body` with a `ReadableStream`
reader, decodes with `TextDecoder` in streaming mode, and splits frames
on `\n\n`. Each frame's `event:`/`data:` lines are parsed by
`parseFrame()` into the `ChatEvent` union:

- `status` → `{type: 'status', stage, message}`
- `agent_plan` / `agent_replan` / `agent_satisfaction` / `tool` /
  `tool_result` → `{type: 'agent', event, stage, tool?}`
- `context` → `{type: 'context', ctx}` · `delta` → `{type: 'delta', t}`
- `done` → `{type: 'done', pyqChoice}` (from `pyq_choice`)
- `error` / `no_llm` → `{type, message}`

Generation failures arrive as `error` events, not throws; only
transport failures (network down, non-200) throw.

## 8. The component that mounts the QIS walk player

*Gap in `frontend-components.md` §3 and its gap list. Source:
`web/src/components/qis/QisPlayerMount.tsx`.*

**`QisPlayerMount`** in `web/src/components/qis/QisPlayerMount.tsx`.
Props: `{walk: InteractiveSolutionWalkData, clips?: QisClips,
className?: string, onBackToAnswer?: () => void}`. It converts the walk
with `toQisBundle(walk, clips)` / `toQisQuestion(walk)` from
`web/src/components/qis/lessonAdapter.ts` (which also holds
`JEERAG_QIS_LESSON_KEY` and `QIS_PLAYER_VERSION`), then hosts the
vendored player (`web/src/vendor/qis/`) over a `MessageChannel` —
host→player messages are `{qis: 1, type: 'place', …}`; the player
signals `ready`/`size`, and if no signal arrives in 20 s the mount
lands on an error state instead of a blank box. Height is
player-reported (initial 240), with a fullscreen mode.

## 9. The thinking orb's component file

*Gap in `frontend-components.md` §4 and its gap list. Sources:
`web/package.json`, `web/src/components/shell/Exchange.tsx`,
`web/src/AuthenticatedApp.tsx`, `web/src/lib/agentStages.ts`.*

There is **no jeerag-authored orb component file** — the orb is the
**`ThinkingOrb` component from the npm package `thinking-orbs`
(^0.3.2)**. It is imported and rendered in
**`web/src/components/shell/Exchange.tsx`** (`import { ThinkingOrb }
from 'thinking-orbs'`). Its state is driven from
`web/src/AuthenticatedApp.tsx`: chat stream events set `orbState` via
`stageToOrb(ev.stage)` from **`web/src/lib/agentStages.ts`** (with the
`OrbState` type imported from the same package) — e.g. a tool event →
`'solving'`, the first answer delta → `'composing'` with status text
"Writing the answer…".

## 10. The scanned-page viewer's settled component name

*Gap in `frontend-components.md` §6 and its gap list. Source:
`web/src/components/shell/PageViewer.tsx`.*

**`PageViewer`** in **`web/src/components/shell/PageViewer.tsx`** — one
dialog for the whole shell; citation pills, Sources rows, and figures
all land here. Props: `PageViewerProps {open, onOpenChange,
target: PageViewerTarget | null, onPageOpened?}` with
`PageViewerTarget {file, page, excerpt?, citedPages?, nonce?}`. The
scan image URL is built by its own `scanUrl(file, page)` →
`/pdfpage/<file>/<page>.png`. Zoom runs 1–6× (pinch/wheel/double-tap,
drag to pan). The file the parity record mentioned,
`web/src/lib/diagramViewer.tsx`, also exists — it is the separate
diagram lightbox helper, not the page viewer.

## 11. Per-component prop types — PARTIALLY resolved

*Gap in `frontend-components.md` gap list.*

The two components the gap list named now have exact prop types,
quoted in §8 (`QisPlayerMount`) and §10 (`PageViewer`) above, and the
drill/browse hand-off types live in `api.ts` (`PyqFilterSet`,
`PyqDrillQueue`, `PyqDrillQuestion`). A full prop catalogue for every
component in `web/src` (~80 component files) was not compiled — that
remains open, and the components' own files are the source when a
specific one is needed.

---

*Method: every answer above was read from the file named in its
section, fetched from `Suydev/jeerag` master on 2026-12-09 (raw file
contents and the git tree listing). Nothing here is inferred from the
older records where the code itself could be read.*
