# Frontend ↔ API Wiring — how jeerag's frontend talks to its backend

How the React frontend (`web/src/`) calls jeerag's backend, endpoint family
by endpoint family: the client layer, the routes, the payload shapes, the
streaming path, the session behaviour, and the bring-your-own-model
exception. Facts are from the repo recon (`study/recon-repo.md`, master @
31dfff32), `jeerag-integration.md`, `fetching-and-data-management.md`,
`pyq-practice-build.md`, `teacher-and-lanes.md`, and the static/browser
design (`~/workspace/jeerag-static-browser/DESIGN.md`). Where those records
do not give a detail, this file says so instead of guessing.

## The shape of the whole thing

- **One backend entry point.** Every browser call today is a Vercel
  function invocation: `vercel_app.py` is a WSGI bridge that replays each
  request into the unmodified Python handler in `jeerag/webapp.py`
  (BaseHTTPRequestHandler). Search, ask, drill, auth, sync and TTS all go
  through that one door.
- **Routes are thin delegations.** `webapp.py` routes match a path and hand
  off to a module function (`pyq_drill.*`, `pyq_bank.*`, `chat_stream`,
  `cloud_store`-backed auth/sync handlers, `speech` for TTS); the route
  layer itself holds no business logic.
- **The frontend's API layer** is `web/src/lib/api.ts` — typed interfaces
  for request shapes (`PyqFilterSet`) plus one fetch function per backend
  call. The records name the PYQ functions (§1); function names for the
  other families are **not in the records**.

## 1. The API client layer (`web/src/lib/api.ts`)

What the records document:

- **`PyqFilterSet`** — the drill filter interface. Fields: `exam`,
  `subject`, `years`, `chapterId`, `topicId`, `topic`, `paperKey`,
  `type`, `difficulty`, and (added by the Unique PYQs feature)
  `uniqueOnly?: boolean`.
- **`fetchDrillQueue(filters, opts)`** — serialises each `PyqFilterSet`
  field to a query parameter on `GET /api/pyq/drill`. Boolean serialisation
  is explicit: `uniqueOnly` becomes `uniqueOnly=1` when set (one param line
  in the function). `opts` carries call-level options such as
  `{facets: true, limit: 1}`.
- **`fetchPyqMeta()`** — `GET /api/pyq/meta`.
- **`fetchChapterDrill(chapter)`** — chapter drill queue (used by the drill
  screen to load chapter queues).
- **`fetchDrillQuestion(qid)`** — `GET /api/pyq/question/<qid>` (used by the
  drill screen and by More Like This hydration).

How the browse screen uses them (`web/src/components/shell/PyqBrowse.tsx`):
filter state (exam segmented control, subject chip, multi-select
difficulty/type chips) is memoised into one `baseFilters: PyqFilterSet`;
two effects fire off it — `fetchDrillQueue(filters, {facets: true,
limit: 1})` for the exact live match count, and `fetchDrillQueue(filters)`
for the practice queue. "Practice" hands the returned qids to the shared
solver (`PyqDrillScreen.tsx`). The Unique PYQs chip is one more boolean in
the same state, folded into `baseFilters` and reset by Clear filters — no
separate call path.

More Like This (`web/src/lib/moreLikeThis.ts`) is a second consumer of the
same layer: `buildMoreLikeThis(source)` builds a deterministic drill query
(mode=chapter, same chapter+topic+subject, same difficulty,
`excludeQid`=source, `order=recent`, `limit=5`), then hydrates the results
via `/api/pyq/question/<qid>`; `openMoreLikeThis(queue)` dispatches a
`window` CustomEvent (`jeerag:more-like-this`) consumed by the Practice
dialog.

## 2. PYQ endpoints (drill / question / meta / search)

All routes are in `webapp.py`; handlers delegate to `jeerag/pyq_drill.py`
and `jeerag/pyq_bank.py`.

| Route | Delegates to | Notes |
|---|---|---|
| `GET /api/pyq/meta` | `pyq_drill.get_meta(db)` | Public cache 300 s |
| `GET /api/pyq/drill` | `pyq_drill.get_drill(request_from_query(parse_qs(query)), db)` | Query-string form |
| `POST /api/pyq/drill` | `pyq_drill.get_drill(body, db)` | JSON twin of the GET form |
| `GET /api/pyq/question/<qid>` | `pyq_drill.get_question(qid, db)` | 404 if the qid is unknown |
| `GET /api/pyq` | `pyq_bank.search_questions(q, k, filters…)` | Full-text (FTS) bank search with year/subject/exam/chapter/type equality filters |
| `GET /api/pyq/daily-challenge` | `daily_challenge.generate()` | The daily challenge set |

**Request normalisation** (`pyq_drill._normalise_request`): merges a
`filters{}` object with top-level params, resolves aliases (e.g.
`chapter_id`, plural forms), validates `mode ∈ {chapter, paper, exam,
mixed}` (a `year` mode is mapped to `exam`), and parses `years[]`,
`yearRange{from,to}`, `excludeQid[]`, `limit` (1–200), `order` (only
`"recent"`), `includeGapRecords` (default false), the `facets` flag, and
the `uniqueOnly` boolean. Value filters (exam, subject, chapter, topic,
paper, type, difficulty, …) become SQL `column COLLATE NOCASE IN (...)`
matches; the remaining selection (unscored/gap drop, `excludeQid`,
`uniqueOnly`, mixed-mode difficulty sort, `order=recent` sort, facets,
limit) happens in a Python post-filter stage in `get_drill()`.

**Response shapes:**

- **Drill** — `{mode, filters, total, available, qids, questions[],
  facets?}`. The `questions[]` rows are the **light payload** from
  `pyq_bank.drill_payload(row)`: subject, chapter, chapterId, topic,
  topicId, type, difficulty, marks, negMarks — identity and filing, no
  stem/solution bodies.
- **Meta** — `total` (19,216), `scoredTotal` (18,383), `unscoredTotal`
  (833), `breakdowns` + `rawBreakdowns` (exam/subject/chapter/topic/year/
  type/difficulty), `chapterDetails[]` (id/name/subject/count), `papers[]`
  catalogue, and `derivedUniqueTotal` (4,996 — derived-unique count on
  meta's scored basis).
- **Full question** (`get_question(qid)`, wrapping
  `pyq_bank.get_drill_question()`) — the **full payload**: the drill
  payload fields plus stem/options/solution content, `imageUrls` /
  `resolvedImages` (figure refs resolved to data-site URLs),
  `marking` (from `_marking_from_payload`), an `unscored` flag — and, when
  the qid is labelled in the derived-labels sidecar, **`derivedClass`**
  (`"derived_unique"` or `"derived_repeat"`) and **`clusterSize`** (the
  size of the question's concept cluster). Light vs full is the standing
  split: queues carry light rows; the full payload is fetched per question
  when the solver opens it.

## 3. Ask / teacher — the streaming family

- **`POST /api/chat`** → `chat_stream`: a **Server-Sent Events** stream
  with the event sequence **status → context → delta\* → done** — stage
  statuses first, then the retrieved context, then the answer text in
  deltas, then done. **`/api/answer`** is the one-shot (non-streaming)
  twin of the same ask.
- **How the stream reaches the UI:** the teacher's stages (planning,
  searching, checking) stream live to the thinking orb — stage names are
  mapped for the UI by `web/src/lib/agentStages.ts` — and the written
  answer arrives piece by piece (the deltas) rather than in one chunk.
  The exact client-side stream-reading code is **not in the records**.
- **What runs behind it:** the agent teacher (`jeerag/agent_teacher.py`,
  routed at `webapp.py`) runs by default when a model key is configured:
  plan → tool calls (search notes / search bank / open page) → satisfaction
  check → teach. It uses a strengthened text-marker protocol, not native
  function-calling. Ask modes sit on top: Quick (fast keyword search),
  Adaptive (the agent teacher), Deep Research (widest, re-ranked search).
- **`/api/search`** — notes/bank search route (webapp route; the records
  name the path, not its payload shape).
- **`/api/solution-walk`** — the Interactive Solution walk route (named in
  the route list; its request/response shape is **not in the records**).
- **The model call itself** is server-side: the backend calls the
  opencode2api gateway (`deepseek-v4.1-flash-free`) with the gateway key
  held in the `JEERAG_LLM_*` environment variables — the key never reaches
  the browser (see §7 for the one exception).

## 4. Concept cards

- **Behaviour the records establish:** missing a drill question generates
  a Missed Concept Card for it, rendered in the drill by the
  `ReviseConcept` component (`web/src/components/drill/ReviseConcept.tsx`).
  Cards are generated once and shared: they live as small files on the
  repo's `concept-cards` branch, written by the server on first miss and
  served instantly to every later student (measured 68.0 s to generate vs
  1.34 s served shared); each student's own card state (Need revision /
  Memorize) stays per-student in their account data.
- **The exact jeerag route path and payload shape for card fetch/generate
  are not in the records.** (The `/api/missed-concept-cards` paths in the
  project files are Quizrr's API, from the Quizrr study — not jeerag's.)

## 5. TTS

- **`POST /api/tts`** — jeerag's backend serves speech synthesis
  (Microsoft Edge neural TTS via the `edge-tts` package; default voice
  en-IN-NeerjaNeural). Text is linearised first by `jeerag/speech.py`
  (LaTeX → spoken English), synthesised in sentence chunks, and cached by
  content hash. The Listen button appears on answers, Revise Concept
  cards, concept sheets, Explain-this-page, and drill worked solutions;
  if synthesis fails, the client falls back to the browser's own speech
  voice with the same words. The exact request/response field names are
  **not in the records**.

## 6. Auth, session, and sync

- **Routes:** `/api/auth/signup`, `/api/auth/login`, `/api/auth/logout`,
  and `/api/sync/*` — all Python handlers in the same `webapp.py` door.
- **How they work:** auth is **not** Supabase-from-the-browser.
  `cloud_store.py` connects from the Python server directly to the
  Supabase-hosted Postgres (`JEERAG_CLOUD_DATABASE_URL`, psycopg3) and the
  handlers run the auth and sync SQL themselves, verifying passwords
  against **argon2id** hashes. No Supabase anon/service-role key is used.
  What sync carries is the people data: accounts, chats (full text),
  settings, and the Doubt Deck.
- **Session behaviour on the client:** the records establish that the
  PYQ meta/drill/question endpoints are public (the live proof in
  `jeerag-integration.md` was run against production with no session),
  while chats/settings/Doubt Deck are per-account data behind the login.
  The cookie/token mechanics of the session and the exact login-check
  call the page makes on load are **not in the records**.

## 7. The BYO-model exception

Settings → Model lets a user run the teacher on their own provider:

- **Fields:** base URL, API key, format choice, and a model picked from
  the provider's own list. The three wire formats are defined in the BYO
  backend (`jeerag/llm/byo.py`): openai-chat → `{base}/chat/completions`,
  openai-responses → `{base}/responses`, anthropic → `{base}/messages`.
- **Where the key lives:** in the user's browser only (localStorage). It
  is never saved to the cloud, never stored server-side, and never
  logged; per the records it travels only in requests to jeerag's own
  backend. Clearing the settings restores the free gateway model.
- **The model-list fetch** goes through a small server proxy,
  **`/api/models`** (`webapp.py` in the BYO tree), which exists because
  browsers hit CORS when fetching arbitrary user providers' model lists
  directly.
- This is the one place a model key exists on the client at all — the
  default lane's gateway key is server-side only (§3).

## Not in the records

- Client function names in `api.ts` beyond `fetchPyqMeta`,
  `fetchDrillQueue`, `fetchChapterDrill`, `fetchDrillQuestion`.
- Jeerag's concept-card route path and payload shape (§4).
- `/api/search` and `/api/solution-walk` payload shapes (§3).
- `/api/tts` request/response field names (§5).
- Session cookie/token mechanics and the on-load login check (§6).

---

*Sources: `study/recon-repo.md` (routes, filter engine, api.ts, browse and
drill screens), `jeerag-integration.md` (sidecar fields, live proof),
`fetching-and-data-management.md` (cold start, Supabase split, model
call), `pyq-practice-build.md` (drill flow, payload fields, card store),
`teacher-and-lanes.md` (teacher streaming, TTS, BYO),
`~/workspace/jeerag-static-browser/DESIGN.md` (SSE event sequence, auth
handlers, BYO wire formats and the `/api/models` proxy).*
