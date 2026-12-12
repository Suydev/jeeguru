# Big files map — what is written where, how built, where to change

Last updated: 2026-12-11. Read this before changing any big file or
feature. It says what each big file contains, what it depends on, how
it is built or generated, and the exact place to make a change.

## STRICT RULE (Suyash, 2026-12-11 — never forget)

After **every** code update, update the relevant paragraph or sentence
in this knowledge base (`CLAUDE.md`, `AGENTS.md`, `docs/knowledge/`)
in the same change. Do not append a log; rewrite the sentence that
became untrue so the docs always describe the code as it is now.
Models must read the relevant knowledge page before changing a
feature, instead of re-reading whole big files. No changing numbers
(counts, sizes, quotas) in the KB — point to the living file.
Run `scripts/check_knowledge_base.py` before landing; it fails when a
named path is gone or a new module is undocumented.

## How to use this map

Find the feature in the table, open only the named file and section,
make the change there, run the named tests, then update this page's
paragraph for that file. Big generated/data files are never edited by
hand — change the generator or source named beside them and rebuild.

## Server brain (Python, `jeeguru/`)

### `jeeguru/webapp.py` — the HTTP door (biggest own file)
What: every `/api/...` route, SSE streaming, caches (query cache,
answer cache, rendered PDF page LRU, TTS clip cache), PDF page
rendering, metrics, rate-limit hooks, static legacy UI serving.
Routes include answer/chat, auth, cards, concept sheets, diagrams,
formulas, free-limit, page, pyq drill/meta/question, search,
solution-walk, stats, studio job/run/memory, sync, topics, tracker,
tts, walk-records, error-logs, health, models, providers.
Depends on: `jeeguru/config.py`, `jeeguru/retrieve.py`,
`jeeguru/advanced_retrieve.py`, `jeeguru/speech.py`,
`jeeguru/guardrail.py`, `jeeguru/ratelimit.py`, root `auth.py`,
`cloud_store.py`, `sync.py`, `free_limit.py`.
Change here when: adding/changing an API route, response shape,
streaming event, cache behaviour, or server error wording.
Do not put feature logic here — call the feature module and keep this
file as wiring. Entry: root `app.py` re-exports `vercel_app.py`,
which bridges Vercel to this app. Tests: `tests/` API checks plus the
feature test named below.

### `jeeguru/studio_agent.py` — Guru Studio agent jobs
What: multi-step Studio creation jobs — plan parsing
(`fallback_plan`, plan normalising), chapter matching, question
picking with spread (`pick_spread`, `reason_for`), job budget/state
(`Job`), per-student agent memory files (validate name, sections,
render, migrate, summary), artefact building and honest pool counts.
Depends on: `jeeguru/studio_kinds.py`, `jeeguru/studio_round3.py`,
`jeeguru/studio_round4.py`, bank access via `jeeguru/pyq_bank.py`,
model lane config. Change here when: Studio job flow, planning,
memory-file format, or artefact shape changes. New creation kind =
builder in the kinds/round file + registration here + view in
`web/src/components/studio/`. Tests: `tests/test_studio_agent.py`.

### `jeeguru/studio_kinds.py` — launch-set Studio builders
What: builders such as Autopsy, Trap Passport, Twin Ladder, Echo
Trail; attempt loading/normalising, trap matching from concept data,
similar-question repair rows, episode lookup. Depends on attempts
data, `jeeguru/concept_topics.json` traps, bank rows passed in.
Change here when: one of those creations' content or scoring changes.
`jeeguru/studio_round3.py` and `jeeguru/studio_round4.py` hold the
later creation builders in the same pattern; views live in
`web/src/components/studio/Round3Views.tsx` and
`web/src/components/studio/Round4Views.tsx`.

### `jeeguru/walk.py` — QIS walk generation
What: builds the whiteboard lesson — cache keys, in-flight joining
(cancel/re-press continues the same build), prompt messages
(`build_walk_messages`, chunk-2 messages), notes/diagram blocks,
line/gate cleaning, diagram picking, language note. Depends on
retrieval passages, model lane, `jeeguru/speech.py` for spoken text.
Change here when: walk content, gates, detours, or generation
streaming changes. Player feel is separate:
`web/src/components/qis/lessonAdapter.ts` plus vendored player under
`web/src/vendor/qis/` (see Vendor below). Spec:
`docs/knowledge/qis-live-teacher/SPEC.md`. Tests: `tests/test_walk.py`.

### `jeeguru/speech.py` — maths-to-spoken-words
What: LaTeX/Unicode/prose linearisation for voice — fractions,
powers, units, ratios, environments, tidy-up, `linearise` cap.
Pure text in, spoken text out; no network. Change here when Neerja
mispronounces a symbol or unit. Browser playback/caching is
`web/src/lib/tts.ts`; clip synthesis route is in `jeeguru/webapp.py`
and `api/tts.py`. Tests: `tests/test_speech_maths.py`.

### `jeeguru/advanced_retrieve.py` — deep search brain
What: query expansion (domain synonyms), LLM query variants,
step-back, decomposition, HyDE, reciprocal-rank fusion, CRAG
relevance grading/rewrite, passage distillation, `AgentLoop`,
`advanced_search`. Depends on `jeeguru/retrieve.py` first-stage hits
and the model lane. Change here when: search quality, grading, or
query rewriting changes. Measure on the eval set; never claim better
without numbers. Page: `docs/knowledge/retrieval.md`.

### `jeeguru/retrieve.py` — first-stage notes search
What: SQLite FTS search over `data/index.db`, query sanitising and
distilling, semantic blend, topical-contact/strong-hit rules,
no-coverage verdict, evidence/relevance floors, related PYQs,
context building, diagram lookup. Change here when: ranking, hit
filtering, or citation evidence changes. Index built by
`jeeguru/index.py` from notes; browser twin is
`docs/knowledge/browser-search.md`.

### `jeeguru/pyq_bank.py` — question bank engine
What: bank ingest into SQLite, display sanitising (HTML/MathJax/
AsciiMath recovery), image refs, gap flags, answer recovery,
stem similarity, drill payload shaping. Truth on disk:
`pyq-bank/papers/` per-paper JSON plus `pyq-bank/meta.json`,
`pyq-bank/topic_taxonomy.json`, `pyq-bank/topic_tags.json`.
Change here when: question shape, sanitising, or ingest changes.
Never hand-edit served payloads; fix the source records in
`pyq-bank/papers/` (or ingest) and rebuild. Unique set:
`jeeguru/derived_unique.json`. Drills logic: `jeeguru/pyq_drill.py`.
Bank-defect audit 2026-12-11 (dummy loops 1-45): most Advanced
multi-correct questions are still typed mcq with a single-letter key
(only a small mcqm set carries full keys), so a key is restored to
type mcqm with the full letter set only where the record's own stored
solution explicitly proves it (summary sentence or all-four-option
verdicts, old letter a subset); statement-combo Main questions,
all-four extractions and key/solution conflicts stay untouched.
Blank keys are mostly old subjective records with no options, already
served unscored via gap flags. Figure refs in served shards all
resolve to files under browser-data/img; image-only options are
readable in the app, not missing. Chapter spillover that is provable
from the stem gets a second home in `jeeguru/extra_chapters.json`
(dual membership; home chapter unchanged), never a silent move.
2026-12-12 official-key pass: 24 more truncated keys restored from
official JEE Advanced PDFs only (2026 final solutions and 2017
answers-in-paper, jeeadv.ac.in), matched by stem text with the old
letter a subset; ambiguous combined-answer lines excluded, never
guessed. The 2014 Graham's-law passage figure was cut from the
official 2014 Paper 2 PDF page and added to both linked records.
Remaining truncated keys still need official keys per year.
Regression guard: `tests/test_bank_key_fixes.py`.

### `jeeguru/agent_teacher.py` + `jeeguru/tools.py` — teacher agent
What: planning, tool-step running, satisfaction/overlap floors,
twin gate, PYQ-first intent, harvest of tool results
(`jeeguru/agent_teacher.py`); the tools themselves — search notes/
PYQs/bank, similar, practice set, twin, paper, diagrams, open page/
page image, solve, stats, formulas, due cards (`jeeguru/tools.py`).
Prompt: `jeeguru/agent_prompt.md`. Change prompt wording in the
prompt file, tool behaviour in tools, loop behaviour in the agent.
Guardrail before retrieval: `jeeguru/guardrail.py`.

### `auth.py` — sign-in (root)
What: sessions, cookies, login attempt lockout, signup throttling,
email/password credentials, account insert/recovery, Google callback
support with `supabase_auth.py`. Change here when: auth flow,
lockout, or session lifetime changes. Never log secrets. Google
setup page: `docs/knowledge/google-signin.md`.

## Browser app (`web/src/`)

### `web/src/AuthenticatedApp.tsx` — signed-in shell
What: lazy page mounts (Panels, Studio, Settings, Stats, Deck,
Notebook, Concept Sheets, Scroll, drawer, Exchange, walk, drill),
starters, last-chat restore, scope handling, the `Shell` layout.
Change here when: navigation, page mounting, or shell layout changes.
Sidebar items: `web/src/components/shell/AppNavItems.tsx`; composer:
`web/src/components/shell/Composer.tsx`. Nav shape (2026-12-11):
only New chat / Search / PYQ Practice stay visible; the rest live
in the triple-dot More menu grouped Study / Create / Library.
Concept Sheets sits first in Library wearing the Apple-style
`NewTag` pill (depth-rebuilt sheets, Suyash 2026-12-11) — the
`newTag` flag on its `NavRow` in `AppNavItems.tsx` is the one
place to add/remove such tags; the pill is a solid accent tint,
never glass-on-glass, because the menu already wears Liquid Glass.

### `web/src/components/shell/Panels.tsx` — search + settings pages
What: command palette/universal search (`CommandPalette`,
`PaletteSearch`), PYQ practice entry, Stats, Settings sections
(BYO model, error log, change password, wallpaper, animations).
Change here when: search sources/labels, settings controls, or stats
change. Pages, not floating windows (Suyash rule 2026-12-11).

### `web/src/components/shell/ConceptSheetDialog.tsx` — Concept Sheets reader
What: sheet rendering — TeX fractions rebuilt stacked, rich text,
hand headings, page chips, legacy sheet, chapter topics, note cards.
Data from `web/src/lib/conceptSheetStore.ts` and server sheet
payloads. Change here when: sheet look or topic layout changes.
Depth/content rules live server-side in `jeeguru/concept_sheet.py`
and the sheet payloads; figures cut from pages, never redrawn.

### `web/src/components/shell/PageViewer.tsx` — scanned-page viewer
What: the full scanned-page dialog every citation pill (p.3 chips),
Sources row, palette note hit and figure opens — zoom/pan stage,
cited-pages strip, excerpt box, Explain-this-page panel, floating
paging/bookmark toolbar and zoom cluster. Change here when: page
viewing, zoom, paging or explain behaviour changes. The floating
toolbar and zoom cluster are solid tinted kit glass
(`bg-[#171717] text-white`) on a solid dark backing plate, never
clear material: clear glass bends the page behind the dialog into
the pill, so Concept Sheet text showed through the toolbar over
the scan (Suyash 2026-12-11).

### `web/src/components/notebook/NotebookPanel.tsx` — Notebook page
What: notebook home, chapter view with pager, stats ring, question
and saved-item rows, item actions. State in
`web/src/lib/notebookStore.ts` family. Change here when: notebook
layout or saved-item behaviour changes.

### `web/src/components/deck/DeckPanel.tsx` — Doubt Deck page
What: due list (grouped/flat), flashcard, view controls/sorts,
empty/loading/error states, diagram slides. State in
`web/src/lib/deckStore.ts`. Change here when: review flow changes.

### `web/src/components/drill/PyqDrillScreen.tsx` — PYQ drill screen
What: drill session, marking table, answer/scorer wiring, palette,
clock, solution speech text. Scoring in `web/src/lib/pyqScorer.ts`,
state in `web/src/lib/pyqDrillState.ts`. Drills, never tests/marks
framing (Studio tests are the one ordered exception).

### `web/src/components/qis/lessonAdapter.ts` — walk-to-player adapter
What: converts a generated walk into the QIS player lesson — board
text, maths text, question clauses/highlighting, table sanitising,
step headings/items, figure sidecar, spoken texts, sections.
Player version pinned here (`QIS_PLAYER_VERSION`). Change here
when: board wording, reading highlights, or player payload changes.
Player engine itself is vendored (below); do not fork it casually.

### `web/src/index.css` — global style ladder
What: colour tokens (dark default, light, scenery/Premium),
Devanagari subsets, `web/src/lib/mathjax.ts` lazily loads MathJax only when a walk mounts (board glyph outlines; answers render with KaTeX), so landing/login/chat first view never pays for it. KaTeX treatment (chat markdown 1.08em, concept
sheet `[data-testid='concept-sheet']` 1.02em so inline chemistry
sits on the serif line instead of KaTeX's 1.21em default, display
1.21em; sheet letters upright via `.mathnormal` override so
Br2/NH3 never read as floating italic variables), concept-sheet
fractions/dots. Floating-formula root cause (2026-12-11): concept
sheets wrap formulas in a `display:contents` span whose rect is
0 wide, so `web/src/lib/math.tsx` measured every formula wider
than its line and gave it the inline-block scroll box that hangs
above the baseline — math.tsx now walks up past contents/zero-
width ancestors to the real line box before measuring; never
measure against a contents wrapper again,
voice follow-along highlight, phone board sizing, glass surfaces and
reduced-motion/transparency rules. Change tokens here, component
layout in the component. Charles colour discipline governs; glass
for navigation only, content solid.

### `web/src/lib/api.ts` — browser-to-server contract
What: shared types (Passage, Evidence, PyqPick, ChatEvent), provider
(BYO) config storage per account, free-limit status types, timeout
signals, teacher-unavailable wording. Change here first when an API
shape changes, then the server route in `jeeguru/webapp.py`, then
callers. Keep both sides in one change.

### `web/src/lib/browserData.ts` — browser-first data
What: manifest/catalog loading from the data host, drill queue
computation, partial-download resume store, topic pieces, slow-
internet toast trigger. Address config: `web/src/lib/dataHost.ts`
(single place; GitHub primary, Cloudflare flip, fallback list).
Change data-host addresses only in `dataHost.ts`. Page:
`docs/knowledge/cloudflare-data-host.md` and
`docs/knowledge/max-github-min-vercel.md`.

### `web/src/lib/studentData.ts` — export/import + agent memory files
What: student-data bundle format/version, agent file seeds, load/
save agent files, merge files/creations/stores, collect/apply
bundle, store counting. Drive sync rides the same format
(`docs/knowledge/drive-sync.md`). Change here when: bundle shape or
memory-file handling changes; bump bundle version with migration.

### `web/src/lib/tts.ts` — voice playback
What: voice on/off + speed settings, speech-unit splitting, clip
prefetch and on-device audio cache, first-sentence fast start,
follow-along highlighting. Spoken text comes from
`jeeguru/speech.py`. Voice is Neerja only.

### `web/src/lib/scrollFeed.ts` — Scroll revision feed
What: seed cards, feed building (date-seeded order, spaced echoes),
seen/streak progress. Screen: `web/src/components/scroll/ScrollFeed.tsx`.
Change seed content here; keep gossip hook + exam-true concept,
calm end, no dark patterns.

### `web/src/lib/pdfDownload.ts` — direct PDF download (no print dialog)
What: "Download PDF" for chats (`web/src/components/shell/ChatPrintView.tsx`,
name from `web/src/components/shell/chatPdf.ts`) and Studio creations
(`web/src/components/studio/StudioPrintView.tsx`, button in
`web/src/components/studio/DocView.tsx`) re-renders with the app's own
components into a sheet root; `index.css` lays it out off-screen at
A4 width under `body.pdf-exporting` with the paper token ladder, and
this module rasterises it (html-to-image), slices it into A4 pages
keeping cards/questions whole where possible, and saves a real
.pdf file (jsPDF) in one tap. Both libraries are lazy-imported and
excluded from PWA precache in `web/vite.config.ts`, so they cost
nothing until a download. Never reintroduce `window.print()` for
downloads — Suyash rejected the print dialog (2026-12-11). Change
page size/margins/header/footer here; change sheet content in the
two PrintView components; change paper colours in the
`.chat-print-root` block in `index.css`.

### GuruRank on device
`web/src/lib/gururank.ts` (lazy download, cache, kill switch),
`web/src/lib/gururankCore.ts` (fusion/scoring),
`web/src/lib/gururankWorker.ts` (ONNX WASM worker; model runs in
RAM on CPU, file only stored on device). Model files:
`models/gururank-tiny/model_quantized.onnx` and
`models/gururank-tiny/tokenizer.json`, published by the index
workflow. Page: `docs/knowledge/browser-search.md`.

## Vendor code — do not hand-edit
`web/src/vendor/qis/` (QIS player engine: lesson, board, diagram
engine, notebook, hand moves, styles), `web/public/vendor/` (MathJax,
lazy-loaded only when the walk opens), `web/public/qis/` (pinned
player assets), `web/src/components/liquid-glass/` (Apple Liquid
Glass kit — theme hard to JEE Guru tokens, never default-theme;
biggest files are its engine/popup/sweep/layer), `jeeguru/static/`
(legacy zero-build UI). Change behaviour through adapters, props,
and tokens; replace vendor drops whole and re-verify.

## Big data files — generated, never hand-edited
- `data/index.db` — built search index; rebuild via
  `jeeguru/index.py` / index workflow from `notes/` PDFs.
- `jeeguru/concept_topics.json`, `jeeguru/concept_notes.json`,
  `jeeguru/concept_links.json` — Concept Sheet topic data; change
  the sheet builders/payloads, then regenerate.
- `jeeguru/derived_unique.json` — unique PYQ set with reasons;
  regenerated by the unique-refine pipeline, never pruned by hand.
- `pyq-bank/topic_tags.json`, `pyq-bank/meta.json` — bank tags/meta;
  regenerated by ingest/tagging, truth stays in `pyq-bank/papers/`.
- `notes/` and `papers/` PDFs — source corpus on master; new notes
  flow automatically (`docs/NOTES-FLOW.md`).
- `models/gururank-tiny/model_quantized.onnx` — trained model;
  replace only with a measured-better trained artefact.
- `web/package-lock.json` — dependency lock; change via package
  manager only.

## Build, publish, deploy wiring
- `scripts/publish_browser_data.py` — data-site publisher (manifest,
  fingerprint, change computation, drop guard, sync). Data-site
  branch serves figures/diagrams/index pieces/bank/text/sheets.
- `scripts/cloudflare/build_shards.py` builds the four Cloudflare
  Pages shards; `scripts/cloudflare/do_cloudflare.py` uploads and
  hash-verifies; `scripts/cloudflare_pages_prep.py` is the earlier
  prep. Page: `docs/knowledge/cloudflare-data-host.md`.
- `scripts/check_knowledge_base.py` — KB freshness gate (above).
- `scripts/export_jeeguru_cloud_backup.py` and
  `scripts/rebuild_jeeguru_cloud_db.py` — DB backup/rebuild;
  schema in `migrations/` and `docs/database-schema.sql`.
- Workflows in `.github/workflows/` run index/publish and CI.
  Auto-deploy OFF; manual deploy only on Suyash's word; old
  deployments auto-delete. Pushes via the PAT helper only.
