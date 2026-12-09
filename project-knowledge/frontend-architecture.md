# Jeerag — Frontend Architecture (as it exists)

The shape of jeerag's app as the records describe it: the stack, the screen
map, how the screens are organised, the shared shell pieces, and the design
system wiring. Where the records do not say, this file says so instead of
guessing.

## 1. The stack

- **React PWA in `web/`** (repo `Suydev/jeerag`): React 19 + Vite +
  TypeScript, Tailwind CSS v4, shadcn/ui registry components on the
  **Base UI** primitive base. Build output is `web/dist/` (`tsc -b && vite
  build`; lint is oxlint).
- **Served in production** at https://jeerag.vercel.app: Vercel serves
  `dist/` as static files and routes everything else to `index.html` (SPA
  fallback); the Python app keeps `/api/*`, `/pdfpage/*`, `/diagrams/*`.
  The frontend is a client of that unchanged API contract (`/api/health`,
  `/api/search`, `/api/answer`, `/api/chat` SSE, `/api/tts`, `/pdfpage`,
  `/diagrams`).
- **PWA wiring:** vite-plugin-pwa (Workbox) — manifest, service worker,
  offline shell. The shell itself is small (`web/dist` ≈ 3.5 MB total,
  shell index JS ≈ 149 KB per the static/browser design record). Jeerag
  auto-updates itself when a new version deploys; a tab left open across a
  redeploy self-heals by reloading once into the current build.
- **Maths:** KaTeX from npm, bundled by Vite (fonts are build assets), with
  answers rendered through react-markdown + remark-gfm + remark-math +
  rehype-katex.
- **State:** React state plus localStorage stores (deck, attempts, past
  chats, preferences) with versioned keys. Per-feature state modules live
  in `web/src/lib/` (e.g. `pyqDrillState.ts`, `pyqAttemptStore.ts`,
  `drillStats.ts`, `pyqScorer.ts`, `moreLikeThis.ts`).

## 2. Screen map

One app, one shell; the student moves between these surfaces:

| Screen / surface | What it is | How the student gets there |
|---|---|---|
| **Home / Ask** | The teacher chat: top bar, hero, the DERIVE / UNDERSTAND / COMPARE / PRACTISE cards, and the composer (question box) with the mode menu (Quick / Adaptive / Deep Research in a three-dot menu) and the Notes / PYQ source choice. Past chats live alongside, each with its own options (delete, PDF export). | The signed-in landing screen. |
| **PYQ browse** (`web/src/components/shell/PyqBrowse.tsx`) | Browse/filter the 19,216-question bank: exam segmented control (All / Main / Advanced), subject chip row, difficulty and type multi-select chips, the "Unique PYQs" chip, Clear filters; internal views home / year / chapter-set; live exact match count plus the practice queue. | Mounted from the shell panels (`Panels.tsx` / `PanelsMount.tsx`); "Practice" hands the queue's question ids to the shared solver. |
| **Drill / Attempt** (`web/src/components/drill/PyqDrillScreen.tsx`) | The solver: one question at a time, big exam window with a timer that pauses while checking, previous/next, a question palette grouped under collapsible paper headers (numbers stay global), per-question "5 more like this", worked solutions, and results with drill stats, mastery map and attempt timeline (`DrillStatsView`, `MasteryMap`, `AttemptTimeline`). | From PYQ browse (Practice), from a chapter, a paper, or a Challenge sitting — all feed the same solver. |
| **99 Percentile Challenge** | Chapter mode: all of a chapter's PYQs in one sitting at 3 min/question under one countdown, NTA-style palette, instant save and exact resume; Daily Challenge is a separate per-account daily question. | Challenge dialog from home; runs on the same queue/palette/scoring as the drill. |
| **Walk (Interactive Solution)** | "Walk me through it": the QIS whiteboard lesson — handwriting appears as the voice teaches, board never clears, "your turn" gates, stuck detours return to the exact line; the open walk is mirrored to storage so a reload restores it. | Opened from a question ("Walk me through it" / Ask for a solution). |
| **Library → Reader (Concept Sheets)** | Library: search across chapters/formulas/patterns, subject sections with per-chapter counts, "≈N marks in Main" and High-yield chips, a saved strip. Reader: the sheet itself (dotted backdrop, handwritten headings, highlighter, boxed formulas, pattern tables, Remember! trap box), prev/next chapter, "Practice this chapter", page chips opening the scanned page. | Library surface in the shell; the reader opens a chapter. |
| **Page viewer** | The exact scanned notes page in-app: zoom, previous/next page within the PDF, fullscreen; "Explain this page" panel hangs off it. | Opened by citation pills in answers, concept-sheet page chips, and Notebook items. |
| **Notebook** | One panel auto-filing bookmarked questions, passages, pages and cards into chapter notebooks grouped by subject; six sort orders, search, a personal note per item; the same item from two surfaces is stored once. | The bookmark button sits on six surfaces (PYQ browse, drill/Attempt, Sources passages, page viewer, Missed Concept cards, concept sheets). |
| **Doubt Deck** | The revision queue: doubts and cards filed for later, grouped by chapter, header counts updating instantly. | Its own panel; fed by drill results and answer saves. Separate from the Notebook by design (deck = revision queue, notebook = bookmark home). |
| **Settings** | Account and app settings dialog, including BYO-model (base URL, API key, format choice, model from the provider's list; key stays in the browser only) and the remembered voice on/off toggle. | Settings dialog from the shell. |

Missed Concept Cards and Revise Concept are not a separate screen in the
records: cards surface inside the drill results and as their own component
(`web/src/components/drill/ReviseConcept.tsx`), generated when a drill
question is missed.

## 3. How screens are organised

- **State-driven views inside one page, not URL routes.** The records show
  no client-side route table: Vercel's config sends every non-API path to
  `index.html`, and screens are React state. PyqBrowse alone carries a
  `View` union (home / year / chapter-set); PyqBrowse is mounted from the
  shell's panel components (`Panels.tsx`, `PanelsMount.tsx`), and the
  Practice flow is a shared dialog/solver that other features (More Like
  This, Challenge) hand queues to through the same components — More Like
  This literally dispatches a `window` CustomEvent (`jeerag:more-like-this`)
  that the existing Practice dialog consumes.
- **Component layout:** `web/src/components/shell/` (PyqBrowse, Panels,
  PanelsMount, MoreLikeThisButton, TopBar), `web/src/components/drill/`
  (PyqDrillScreen, DrillStatsView, MasteryMap, AttemptTimeline,
  ReviseConcept), `web/src/lib/` (API layer `api.ts`, drill/attempt/scorer
  state, moreLikeThis). The API layer serialises filter state to
  `/api/pyq/*` query params (`fetchDrillQueue`, `fetchPyqMeta`,
  `fetchChapterDrill`, `fetchDrillQuestion`).
- A full per-screen route/component inventory beyond the above is **not in
  the records**.

## 4. Shared shell pieces

- **Top bar** (`TopBar.tsx`): carries the "jeerag" name (renamed from "JEE
  Notes RAG" in the unslop landing); the old "73 PDFs · 2,279 pages ·
  4,240 diagrams" counts pill was removed from it (commit `e9a7bd5a`,
  desktop-only remnant and its dead data hook deleted). Which other
  controls the top bar holds is **not in the records** beyond the Settings
  dialog being reachable from the shell.
- **Thinking orb** (Libraries.dev thinking-orbs): the teacher's live stage
  display on the Ask surface — the agent teacher's real stages (planning →
  searching → reading → solving → composing) stream to the orb while the
  answer arrives piece by piece; `web/src/lib/agentStages.ts` already
  carries the stage wiring. The records place the orb on the ask/answer
  surface; its presence on other screens is **not in the records**.
- **Voice module** — one shared module, the QIS voice standard, on every
  surface that speaks: answers (with follow-along highlighting of the block
  being spoken), Revise Concept cards, concept sheets, the Explain panel,
  and drill worked solutions each carry a Listen button honouring the one
  remembered voice toggle (commit `93ed2296`). The walk has its own player
  and clips, untouched by that module.
- **Composer**: the question box on Home/Ask — one row on phone (mode ⋮
  menu + source choice), mode remembered across visits.
- **Bookmark button**: the shared Notebook entry point on the six surfaces
  listed above, showing "Remove from Notebook" when the item is already
  filed.

## 5. Design system wiring

- **Tokens are CSS variables; every component themes through them.**
  Ready-made components are never used with stock colours — they are
  themed hard to jeerag's tokens (the standing frontend rule).
- **Current live theme — Quizrr tokens** (landed commit `89840b07`, TASKS:
  "dark slate background, indigo buttons, bundled fonts"): measured from
  Quizrr's q3 dark theme and mapped into jeerag's tokens (mapping record:
  `~/workspace/jeerag-redesign/PALETTE.md`). Core values: canvas
  `#1b2126`, surface/card `#202a32`, raised `#27333d`, overlay `#3b4751`,
  primary text `#ffffff`, muted `#bcc6d3`, accent (periwinkle/indigo)
  `#a5b4fc`, accent-dark ground `#312e81`, success `#6ee7b7` on `#064e3b`,
  warning `#eab308`, error `#fda4af` on `#881337`, borders `#29343d` /
  `#303d47` / `#374552`.
- **Type:** Inter for UI (400/500/600/800/900), Source Serif 4 / Tinos for
  reading and question text, Caveat for handwriting (concept sheets and
  the walk's board feel). Type scale: page title 30px, section heading
  24px, body 16px, small 14px, tiny 12px. Fonts are **bundled** with the
  app (the Quizrr-fonts landing), not loaded from a CDN at runtime.
- **Concept sheets carry their own print-like styling** inside the same
  token system: dotted backdrop, Caveat headings, khaki highlighter on
  core lines, boxed formulas, olive pattern tables, Remember! trap box —
  the Revise Concept look.
- **Component libraries:** shadcn/ui registry components on Base UI
  primitives (button, input, textarea, dialog, drawer, sheet, tabs,
  toggle-group, switch, skeleton, command/cmdk, sonner toasts, Message
  Scroller/Message/Bubble for the reading column), 21st.dev as a secondary
  registry source, Libraries.dev effects (thinking-orbs, voice-glow,
  img-fx, border-beam) only where they carry meaning, lucide-react icons,
  yet-another-react-lightbox for full-screen pages,
  @tanstack/react-virtual for long lists. Hand-built only where no
  ready-made equivalent exists (the six-block teaching anatomy, PYQ exam
  cards) — and those compose ready-made primitives.
- **Earlier direction, superseded:** the original design direction (warm
  paper-tinted ladder, single accent `#F5C84B`, type scale 28/20/16/13/12,
  radii 6/10/14) governed the first React build; the Quizrr palette/fonts
  landing replaced the colour and font layer. The layout principles from
  that direction (one centred column, question-as-heading, evidence in one
  quiet layer) are what the current screens were built under.
- Motion values for the current theme are **not in the records** (the
  superseded direction specified 120/160/200 ms).

## 6. Sources

- `~/workspace/project-knowledge/study/recon-repo.md` — repo recon at
  master `31dfff32` (stack, PyqBrowse/PyqDrillScreen, API layer, mounting).
- `~/workspace/project-knowledge/product-features.md` and
  `~/workspace/project-knowledge/pyq-practice-build.md` — screens and flows.
- `~/workspace/your_files/task-list/TASKS.md` — landings (Quizrr colours
  and fonts, header-count removal, voice everywhere, mode menu, Notebook).
- `~/workspace/jeerag-redesign/` — `REACT-PWA-PLAN.md`,
  `COMPONENT-LIBRARIES.md`, `DESIGN-DIRECTION.md`, `PALETTE.md`.
- `~/workspace/jeerag-static-browser/DESIGN.md` — shell size, service
  worker, agentStages.
