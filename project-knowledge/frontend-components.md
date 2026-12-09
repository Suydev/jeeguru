# Jeerag — Frontend Components and Their Wiring

Jeerag's frontend is a React PWA in `web/src/` (React 19 + Vite + Tailwind +
shadcn/base-ui components). This file maps the major components: what each
renders, what flows into it, what it calls, and what it hands off to.
Sources: the repo recon (`study/recon-repo.md`, master @ 31dfff32),
`pyq-practice-build.md`, `product-features.md`, `quizrr-study.md`,
`teacher-and-lanes.md`, and the redesign records in `~/workspace/jeerag-redesign/`.
Where the records do not name a file or a contract, this file says
"not in the records" instead of guessing.

## The wiring in one paragraph

The shell (`web/src/components/shell/Panels.tsx` / `PanelsMount.tsx`) mounts
the feature panels. PYQ Practice is two components in sequence —
`PyqBrowse.tsx` turns filter state into a question-id queue through
`web/src/lib/api.ts`, and hands the queue to the shared solver,
`PyqDrillScreen.tsx`. The drill records attempts in client-side stores,
scores them with `pyqScorer.ts`, and its results feed the Doubt Deck, the
Missed Concept Card component, and the stats views. The teacher chat streams
its working stages to the thinking orb while the answer streams in. One
shared voice module serves every Listen button in the app.

---

## 1. PyqBrowse.tsx — PYQ Practice browse and filters

- **Where:** `web/src/components/shell/PyqBrowse.tsx` (~26 KB), mounted from
  the shell panels.
- **Renders:** the browse/filter screen for the 19,216-question bank: an
  exam segmented control (All / JEE Main / JEE Advanced), a subject chip
  row, multi-select difficulty and type chip rows, topic chips, a
  "Clear filters" button, the live match count, and home / year /
  chapter-set views (`View` union).
- **State in:** local React state — `exam`, `subject`, `difficulties[]`,
  `types[]` (with a local `toggle(list, value, setter)` helper), plus the
  current view. Constants: `DIFFICULTIES = ['easy','medium','hard']` and a
  `TYPES` list.
- **Calls:** state is folded by `useMemo` into `baseFilters: PyqFilterSet`
  → `effectiveFilters`, and two effects fire off it through
  `web/src/lib/api.ts`: `fetchDrillQueue(filters, {facets: true, limit: 1})`
  for the exact live match count, and `fetchDrillQueue(filters)` for the
  queue itself (serialised to `GET /api/pyq/drill` query params). Topic
  chips come from the returned `facets.topic`.
- **Unique PYQs chip:** one boolean chip in the filter bar, folded into
  `baseFilters` and reset by Clear filters (landed in commit 5500c354).
  The API layer carries it as `uniqueOnly?: boolean` on `PyqFilterSet`,
  serialised as `uniqueOnly=1` by `fetchDrillQueue`; the full question
  payload it leads to carries `derivedClass` + `clusterSize`.
- **Hands off to:** pressing Practice hands the returned question ids to
  the shared solver (`PyqDrillScreen.tsx`). Browse also offers
  "Read the concept note" into a question's chapter concept note — the
  reverse link of the concept-card wiring in §5.

## 2. PyqDrillScreen.tsx — the drill solver

- **Where:** `web/src/components/drill/PyqDrillScreen.tsx` (~27 KB), with
  sibling components in `web/src/components/drill/` and state/scoring in
  `web/src/lib/`.
- **Renders:** one question at a time (stem, options, images, marking),
  the question palette, per-question actions, and after the drill the
  results review with worked solutions.
- **State/props in:** a queue of question ids — either handed over from
  `PyqBrowse.tsx`, loaded for a chapter via `fetchChapterDrill(chapter)`,
  or built by a challenge (the 99 Percentile Challenge chapter mode reuses
  the same queue, palette, and scoring). Attempts are tracked client-side
  in `web/src/lib/pyqAttemptStore.ts` and `web/src/lib/pyqDrillState.ts`.
- **Calls:** each full question via `fetchDrillQuestion(qid)` →
  `GET /api/pyq/question/<qid>` (payload: stem, options, solution, image
  URLs, marking scheme, `unscored` flag, and `derivedClass`/`clusterSize`
  when labelled). Scoring is client-side in `web/src/lib/pyqScorer.ts`
  against the stored key — real JEE marking, including Main's −1 for a
  partial multi-correct pick; un-scorable questions go to self-check.
- **The palette:** question numbers grouped under collapsible paper
  headers in the paper's own words (exam, year, paper), numbers global
  across the drill, only the current question's paper group open
  (commit 17b8c3d3). The Challenge mode uses the NTA-style palette with
  all five real states.
- **Per-question extra:** `MoreLikeThisButton`
  (`web/src/components/shell/MoreLikeThisButton.tsx`) — "5 more like this"
  builds a deterministic same-chapter, same-topic, same-difficulty queue
  via `web/src/lib/moreLikeThis.ts` (excluding the current question) and
  dispatches the `window` CustomEvent `jeerag:more-like-this`, consumed by
  the existing Practice dialog.
- **Hands off to:** the same attempt records render the results views —
  `DrillStatsView`, `MasteryMap`, `AttemptTimeline` (all in
  `components/drill/`) — and feed two other surfaces: wrong answers file
  into the **Doubt Deck** (chapter-grouped, header counts update
  instantly), and a missed question triggers the **ReviseConcept**
  component (§5). A bookmark button in the drill/attempt header files the
  question into the Notebook.

## 3. The walk player — Interactive Solution (QIS whiteboard)

- **What it is:** the "Walk me through it" lesson player, running on
  Quizrr's actual QIS player code adapted to jeerag — not a recreation in
  jeerag's own code (landed in commit b2358cbe).
- **Renders:** a handwriting whiteboard lesson on a single SVG board
  (fixed 1600×1100 world in the player engine): the solution is written
  line by line as the voice teaches, the board never clears, and the pen
  follows the voice. "Your turn" gates pause the lesson for the student
  to answer; a stuck detour opens a side lesson and returns to the exact
  line it left.
- **How it is wired (from the QIS code study, `jeerag-redesign/QIS-CODE.md`):**
  the host app embeds the player in a frame and talks to it over a
  **MessageChannel** (`createRuntime({frame, root, version, port})`;
  messages shaped `{qis: <protocol>, type, …}`). The host fetches the
  lesson and posts an `init` message carrying `{question, available, user,
  context, bundle, content, theme}`. The **bundle** maps bundle-relative
  paths and voice clips to signed URLs; the player asks for a fresh bundle
  (`needBundle`) when links near expiry. One lesson inside the bundle is:
  - `guides/<qid>.<lang>.json` — the teaching script (English / Hindi)
  - `guides/<qid>.<lang>.audio.json` — the voice-clip map
  - `guides/<qid>.<lang>.timing.json` — word-level clip timings
  - `guides/<qid>.board.json` — the sidecar: per-line lasers, hands and
    cues, plus `sides` (stuck detours), `answers` (gate answers) and
    `mistakes`
- **Jeerag side:** lessons are generated for jeerag's own questions and
  voice; the walk is mirrored to storage as it plays, so a page reload
  mid-lesson restores it instead of losing it. The exact jeerag-side React
  component name that mounts the player is **not in the records**.

## 4. The thinking orb — teacher stage display

- **What it is:** the stage-feedback orb shown while the teacher works,
  built on the **thinking-orbs** library (Jakub Antalik; npm package
  `thinking-orbs`), wired to the teacher's real pipeline stages —
  searching → reading → solving → teaching — rather than a generic
  spinner.
- **State in:** the agent teacher's live stage stream. The teacher plans,
  searches the notes and the bank with tools, checks itself, and
  re-searches if needed; each stage ticks live to the orb, and the
  written answer arrives piece by piece alongside it.
- **Hands off to:** when the stages finish, the orb gives way to the
  streamed answer in the chat (with its citations, Sources passages, and
  Listen button — §6, §7). The orb's component file name in `web/src` is
  **not in the records**.

## 5. ReviseConcept — the Missed Concept Card component

- **Where:** `web/src/components/drill/ReviseConcept.tsx` (named in the
  repo recon's drill-component listing).
- **Renders:** the Missed Concept Card for a missed drill question — the
  core idea, how JEE asks it, and the traps — inside the drill flow.
- **Calls:** the shared card store. Cards are small files on the repo's
  `concept-cards` branch (one per subject / chapter / question), loaded
  like the bank. A first miss generates the card (measured 68.0 s); every
  later serve of the same card is the stored file (measured 1.34 s,
  byte-identical, no new AI call). Failed generations are never stored,
  and simultaneous misses trigger exactly one generation.
- **State:** each student's own card state — Need revision / Memorize —
  stays per-student (per account), separate from the shared card body.
- **Hands off to:** a card can open its chapter's concept note; the
  reverse link lives in PYQ browse ("Read the concept note"). Card
  surfaces also carry the shared Listen button (§7) and a Notebook
  bookmark button.

## 6. The scanned-page opener (citations popup + page viewer)

- **Renders:** the exact scanned notes page inside the app — the real
  page image, zoomable, with page forward/back within the PDF and a
  fullscreen control — instead of ejecting the student to a new tab.
- **Entry points (what calls it):** citation pills in teacher answers
  (`CitationPill` in `lib/AnswerMarkdown.tsx` — tapping a citation opens
  the cited page in a popup viewer; landed in commits 4f1c974a +
  d1b3430c), concept-sheet page chips, Sources rows, and Notebook items
  (pages reopen their source). Diagram figures in answers open a
  zoom/pan lightbox of the diagram crop (`DiagramFigure` /
  `DiagramLightbox.tsx`).
- **Explain-this-page:** from the viewer, "Explain this page" hands the
  open page to the teacher — it starts from the page's text and can pull
  the previous or next page, or look at the actual page image when the
  text is not enough; the panel footer states honestly which it used
  (text, or the page image).
- **State:** opening a page marks it checked (the citation pills take the
  "bubbled" filled style). The viewer's own component file is
  **not in the records** under a settled name — the parity record places
  the shared viewer in `components/shell/` + `lib/diagramViewer.tsx`.

## 7. Listen — the shared voice wiring

- **What it is:** one shared voice module (the QIS voice standard) used by
  every surface, landed in commit 93ed2296. There is no per-surface TTS
  code: answers, Revise Concept cards, concept sheets, the Explain panel,
  and drill worked solutions all render the same **Listen** button.
- **Calls:** the backend's `POST /api/tts` — Microsoft Edge neural TTS
  (`edge-tts`, default voice `en-IN-NeerjaNeural`, no key, no cost). The
  backend linearises maths to spoken English first
  (`jeerag/speech.py`), synthesises in sentence chunks with hash caching,
  and the client falls back to the browser's own speech voice with the
  same words when the route fails.
- **Playback behaviour:** speech is delivered in short spoken units with
  rests (teacher pacing), units are prefetched, and on answers the block
  currently being spoken is highlighted (follow-along).
- **State:** the voice on/off toggle lives in Settings, is remembered
  across visits, and off hides Listen everywhere and stops playback.

---

## Not in the records

- The jeerag-side React component name that mounts the QIS walk player.
- The thinking orb's component file name in `web/src`.
- The scanned-page viewer's settled component file name (the parity
  record's `components/shell/` + `lib/diagramViewer.tsx` placement is the
  latest the records give).
- Per-component prop types beyond the flows above — the records describe
  wiring and state flow, not full TypeScript interfaces.
