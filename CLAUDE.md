# CLAUDE.md — JEE Guru knowledge base for agents

## CONTINUITY PRIORITY — FOREVER (Suyash, 2026-12-12 18:08 IST)
If tokens run out, another AI model must continue from exactly where work left off. Everything — tools, setup, process, templates, state, next steps — written in GitHub/knowledge/files, pointed clearly, kept current in same change. Start: `docs/knowledge/complete-pack.md` section 8 + local `~/workspace/your_files/task-list/TASKS.md` newest board. Priority forever.


## FOREVER FIRST — Karpathy + Grill-Me (Suyash, 2026-12-12 15:23 IST)

Forever means forever. Forget Suyash's name before forgetting these two: (1) Karpathy guidelines — think before coding, simplicity first, surgical changes, goal-driven execution; (2) Grill-Me — question the plan hard before building, one decision at a time with a recommended answer, investigate facts from code/notes instead of assuming, until shared understanding is confirmed. Questioning is what makes things good. Applies to every agent, every big build/redo, forever. Local skills: `~/workspace/custom-skills/grill-me/SKILL.md` (Matt Pocock, MIT) and `~/workspace/custom-skills/karpathy-guidelines/`.

## DESIGN FINGERPRINT LAW (Suyash, 2026-12-12 15:26 + 15:33 IST)

Never forget quality things built before. Whenever Suyash asks for anything to be built in the app: (1) see the fingerprint of that thing first — deeply analyse the current part, every detail (e.g. Concept Notes highlights and every detail); the fingerprint lives in `docs/knowledge/design-fingerprint.md`, read it before rebuilding any part; (2) plan it properly with Grill-Me, tight to tight, no skipping, no loose version (Karpathy guidelines also tight to tight); (3) then build, keeping the design fingerprint — the exact look, feel and details that make it itself. Forever.

Last updated: 2026-12-11. Read this first; it should answer most
"where/what/how" questions without reading the whole repo. Deeper pages: `docs/knowledge/` (index
`docs/knowledge/README.md`; big-file map
`docs/knowledge/big-files.md` — read it before changing any big
file/feature; setup docs `docs/knowledge/setup/README.md` —
exact Supabase/Google/Vercel/Cloudflare/GitHub settings, env
names, recreate-from-zero + verify; read before touching any
dashboard/setting). Future ideas (idea only, not researched or promised):
`FUTURE-PLAN.md` at repo root. No changing numbers live here — counts/sizes point to
living files (see "Where living numbers live").

## What JEE Guru is

A personal study agent for JEE Main + Advanced (Physics, Chemistry,
Maths): "Study from the notes, with the evidence on every answer."
Teacher answers grounded in the notes corpus with citations; PYQ drills
from a real question bank; Concept Sheets; QIS whiteboard walks (solution
hand-written live, voice-led, "your turn" gates); Guru Studio artefacts
the agent builds for the student. Owner: Suyash. Live:
https://jeeguru.vercel.app (jeerag.vercel.app kept alongside; old name
jeerag — internal leftovers named below are deliberate).

## Architecture (browser-first)

Maximum work in the student's browser, minimum on Vercel (free tiers):

- **Browser** (`web/` React PWA): UI, agent harness + tools by default,
  searchable index only on device, content fetched as needed and cached
  (no bulk filling — never ship whole notes/bank to the browser).
- **GitHub** (`Suydev/jeeguru`): code + study content, **master only**
  (Suyash, 2026-12-11: no separate data branch, no GitHub Pages).
  `master` = app + notes PDFs (`notes/`, `papers/`) + bank
  (`pyq-bank/`) + the published browser payload in `browser-data/`
  (figures `browser-data/img/`, diagrams `browser-data/dia/`,
  `browser-data/png/`, index pieces `browser-data/idx/`,
  `browser-data/bank/`, `browser-data/text/`, `browser-data/sheets/`). Cloudflare sync sparse-checks-out
  `browser-data/` only, never the whole repo, and syncs both ways
  incrementally: new/changed/missing upload, deleted drop out,
  unchanged never re-upload. The old `data-site` branch is frozen
  rollback only — delete it only after a master `browser-data/` →
  Cloudflare sync is proven live and the app fallback no longer
  points at GitHub Pages (proof list in
  `docs/knowledge/cloudflare-data-host.md`).
- **Vercel** (thin): sign-in, model pass-through (key hidden), cloud sync
  copy. Store nothing new on Vercel. Auto-deploy OFF (see Deploy).
- **Cloudflare** (free Pages hosting for study data, 4 shards
  jeeguru-data/dia/img-1/img-2; GitHub fallback): code map, shard
  split, token-block state in `docs/knowledge/cloudflare-data-host.md`;
  app address config `web/src/lib/dataHost.ts`, build/upload scripts
  `scripts/cloudflare/build_shards.py` + `scripts/cloudflare/do_cloudflare.py`;
  auto-sync on GitHub push (only changed hashes upload, live manifest
  verified): `scripts/cloudflare/sync_pages.py` +
  `.github/workflows/cloudflare-sync.yml`, needs the two GitHub
  secrets named in the knowledge page.
- **Supabase** (slim): auth, chats (full text, never summaries), Doubt
  Deck, error logs. PYQ data never in Supabase. JEE Guru has its OWN
  Supabase project — never mix with Isotope's.
- **Student Drive sync**: agent memory files + artefacts sync
  browser↔student's Google Drive directly; server never touches them.
  Export/import bundle in Settings shares the same format. Google
  setup + Client ID wiring + live-proof steps:
  `docs/knowledge/drive-sync.md`. Privacy page: `/privacy`
  (`web/public/privacy.html`).
- Model lane: shared free lane (OpenRouter Ember) or student's own key
  (BYO: saved per account in the browser only, sent to our server
  with each ask for forwarding to the provider — never stored/logged
  server-side; audit part C corrected the old "browser-only" claim).
  Lane parity: no feature difference.
  Voice: Microsoft Edge Neerja only; clips fetched ahead, captions +
  honest note if clips fail.

## Module map

Root Python (Vercel entry + cloud): `app.py` re-exports `vercel_app.py`
(WSGI bridge); `ask.py` ask pipeline glue; `auth.py` + `supabase_auth.py`
sign-in; `cloud_store.py` + `sync.py` cloud sync; `attempts.py` drill
attempts; `runs.py` agent runs; `walk_cache.py`/`walk_records.py` walk
persistence; `error_logs.py` error records; `user_reports.py` student reports (Report button, migration 0010); `free_limit.py` shared-lane
daily free limit; `envcompat.py` dual-reads
`JEEGURU_*`/`JEERAG_*` env names; `install.py`/`uninstall.py` local setup.
`api/tts.py` voice-clip function. `vercel.json`: build, `/diagrams/*`
rewrite to jsDelivr, auto-deploy disabled.

`jeeguru/` package (server brain): `webapp.py` HTTP API + SSE;
`agent_teacher.py` + `agent_prompt.md` + `tools.py` agent teacher;
`guardrail.py` pre-retrieval refusals; `index.py` notes indexer;
`retrieve.py`/`advanced_retrieve.py`/`contextual_retrieval.py`/
`semantic.py`/`rerank.py` retrieval; `concept_sheet.py` sheets,
`concept_card.py`/`concept_card_store.py` cards, `formulas.py`;
`pyq_bank.py`/`pyq_drill.py`/`pyq_sources.py` bank + drills,
`daily_challenge.py`; `walk.py` walk generation; `compaction.py` +
`COMPACT.md` context compaction; `chat_export.py`; `browser_export.py`
browser-data exporter; `websearch.py` provider-pluggable search;
`speech.py`/`caption.py` voice text; `vision.py` photo questions;
`data_quality.py` ingest lints; `review.py`/`tracker.py` study tracking;
`eval.py`; `config.py`; `cli.py`; `mcp_server.py` MCP tools for external
agents; `ratelimit.py` per-instance rate limiting; `studio_agent.py`
Guru Studio multi-step creation jobs, `studio_kinds.py` launch-set
Studio kinds, `studio_round3.py`/`studio_round4.py` later Studio
builders; `__init__.py`. Data sidecars: `derived_unique.json` (unique PYQ
set), `extra_chapters.json` (dual chapter membership),
`concept_topics.json`/`concept_links.json`/`concept_notes.json`.
`jeeguru/static/` is the legacy zero-build UI (vendored KaTeX/marked) —
the React app in `web/` is the product surface.

`web/src/` (React PWA): `App.tsx`, `AuthenticatedApp.tsx`, `index.css`.
Components by area: `shell` (sidebar, composer, panels, sources, page
viewer), `drill`, `deck` (Doubt Deck), `daily`, `missed`, `notebook`,
`qis` (walk player mount), `solution` (interactive walk UI), `studio`
(Guru Studio), `question`, `account`, `voice`, `ui` (themed library
primitives), `liquid-glass` + `liquid-glass-jeeguru` (vendored Apple
Liquid Glass kit — theme hard, never default-theme).
`web/src/lib/` key files: `api.ts`/`auth.ts`/`cloudBridge.ts`/
`cloudSync.ts` server + sync; `browserData.ts` GitHub data fetching;
`chatStore.ts`/`useChatStore.ts`/`chatBrief.ts`/`pinnedChats.ts` chats;
`answerPipeline.ts`/`AnswerMarkdown.tsx`/`math.tsx`/`texRepair.ts`
rendering (never raw TeX: mhchem chemistry, readable chip + error
log on parse failure; page `docs/knowledge/rendering.md`); `agentStages.ts`/`exchange.ts` streaming stages;
`conceptSheetStore.ts`/`conceptCardStore.ts`/`conceptCardApi.ts` sheets;
`deckStore.ts`/`deckTypes.ts`/`deckViews.ts` deck;
`notebookStore.ts`/`notebookTypes.ts`/`notebookViews.ts`/
`notebookMeta.ts`/`notebookPrefs.ts` notebook;
`pyqDrillState.ts`/`pyqScorer.ts`/`pyqAttemptStore.ts`/
`pyqAttemptSync.ts`/`drillStats.ts`/`masteryMap.ts`/`attemptTimeline.ts`
drills; `dailyChallenge.ts`/`dailyChallengeEngine.ts`;
`missedConcepts.ts`/`missedCardStates.ts`; `studioStore.ts` Studio
artefacts; `walkApi.ts`/`walkVoice.ts`/`walkRecord.ts` walks;
`figures/` figure kit (see knowledge page); `webSearch.ts` browser web
search; `tts.ts`; `imageAttach.ts`; `storageMigration.ts` jeerag→jeeguru
storage copy-migration; `appUpdate.ts` silent auto-update;
`animPerf.ts` adaptive animation; `wallpaper.ts`; `themeSweep.ts`;
`bankTextNormalise.ts`; `sheetText.ts`/`sourceText.ts`;
`moreLikeThis.ts`; `errorLog.ts`/`appErrorCapture.ts`/
`appErrorBoundary.ts`; `routeGuard.ts`; `lazyWithReload.ts`;
`statusBrief.ts`; `diagramViewer.tsx`; `utils.ts`;
`safeUrl.ts` gate for outside links/images; `scrollFeed.ts` scroll
feed cards; `sessionRestore.ts` reopen-where-you-left-off;
`speechInput.ts` voice input; `gururank.ts`/`gururankCore.ts`/
`gururankWorker.ts` on-device rerank (see browser-search page).

Data + docs: `pyq-bank/papers/` per-paper JSON = bank truth,
`pyq-bank/meta.json`, `topic_taxonomy.json`, `topic_tags.json`,
`bank/marking.json`; `data/index.db` built search index,
`data/diagrams/` sheet diagrams; `notes/` + `papers/` PDFs on master;
`migrations/` versioned DB schema (ledger `_jeerag_migrations` kept by
design); `contracts/` payload contracts + examples; `tests/` checks
(run relevant ones; spec change → update test to assert NEW behaviour);
`scripts/publish_browser_data.py` browser-data/ publisher,
`scripts/export_jeeguru_cloud_backup.py`,
`scripts/rebuild_jeeguru_cloud_db.py`; `docs/SETUP.md` setup-as-code +
deploy + rename sequence, `docs/NOTES-FLOW.md`, `docs/ARCHITECTURE.md`,
`docs/OPERATIONS.md`, `docs/REBUILD-DATABASE.md`, `docs/TOOLS.md`,
`docs/IDEAS.md`;
`.github/workflows/index.yml` notes→index→publish automation (also
publishes the GuruRank pieces from `models/gururank-tiny/` on every
run), `.github/workflows/ci.yml`.

## Data shapes (essentials)

- **Bank question**: id, exam/session/date, subject/chapter/topic tags,
  stem + options + answer + solution (LaTeX), figure refs, marks.
  Per-paper JSON is truth; served set derives from it. Unique set =
  `derived_unique.json` (deduplicated; reasons saved, never deleted).
  Dual membership via `extra_chapters.json`; attempts keyed by question
  id, counted in every chapter it belongs to.
- **Concept Sheet**: chapter → topics, each with core points, formulas,
  patterns, 2–4 Remember traps, honest linked PYQs (unlinked named),
  figures cut from note pages (never redrawn, never guessed captions).
- **Walk (QIS)**: steps with handwriting lines, live-drawn figures,
  voice clips, gates (options typeset like the board), detours that
  return to the exact line. Generation completes server-side + caches;
  stream heartbeats; cancel/re-press continues; drops auto-reconnect.
- **Studio artefact**: id, kind, title, student's prompt verbatim, real
  bank qids + honest pool count (never invented questions), createdAt.
  Kinds grow (sets, sheets, PDFs, tests, QIS lecture series…).
- **Agent memory files**: per-student .md folder (memory.md, soul.md,
  user.md, study.md, agents.md, agent may add more): weaknesses,
  patterns, last-chat pointers. No changing numbers inside — pointers
  with last-updated; prune false/dead facts. Visible + editable by the
  student; private sync only (Drive/device), never a public repo.

## Teacher tools

Agent teacher decides, never dead-ends ("no notes" is a detour).
Tools (`jeeguru/tools.py`): `search_notes`, `search_pyqs`,
`search_pyq_bank`, `find_similar_pyqs`, `make_practice_set`,
`make_twin` (only on genuine bank emptiness), `build_paper`,
`open_page`, `open_page_image`; plus browser web search chosen by the
agent, Read Concept Sheet, past-chat search. Generation leads,
retrieval supports; answers cite evidence; mechanism invisible (no
tool/model words, no raw ids in prose).

## Rules that bind every change

- **Student screens: simple words only.** Plain errors + Try again.
  Slow internet = one gentle toast. No mechanism text.
- **Guardrail**: undress/sexualise-person requests refused instantly,
  plainly, before retrieval, both lanes. Syllabus anatomy passes.
- **Strip rule**: notes author's name + YouTube links removed from every
  student-visible surface; search itself untouched.
- **Student data**: own account only, enforced in data layer; actions
  visible + reversible; agent adds, never silently deletes/overwrites.
  BYO keys are saved on device only (transit per ask, above);
  Premium wallpaper stays on device.
- **Honesty**: real questions only, honest counts, unlinked/gaps named;
  watermarked figures replaced from official papers, never stripped.
- **Design**: Quizrr concept-card presentation; Apple Liquid Glass kit
  (shipped-iOS look, neutral tint, flat frosted blur banned); Charles
  colour/type discipline; phone-first, touch targets ≥44px, no sideways
  scroll; all visuals literal live pen drawing, no pop-in; organic
  structures drawn real, never name/formula boxes; voice↔writing sync.
  Website skills live in `skills/website/` (read its README before any
  UI work): `spacing.md` 5 spacing rules (3 sizes/screen, scale
  4/8/12/16/24/32, snap to 8, group close, pad big text) +
  `nine-laws.md` 9-laws check for every screen/reel. Knowledge:
  `docs/knowledge/website-skills.md`.
- **Quality**: premium standard; optimisation never means cuts; cost =
  free-tier headroom, reported beside quality proof; zero-doubt testing
  (hand-tested, seen working, "should" banned from done claims);
  verify as a user end-to-end before calling anything live.
- **Depth rule**: every Concept Sheet topic depth-checked against its
  own pages (mechanisms, contrasts, conditions, traps) — depth
  evidence, not counts alone.
- **Context-owner suggestions rule (Suyash, 2026-12-11 12:16 IST)**:
  when a design, caption, speech/voice, wording or teaching decision
  depends on content, bring back the agent who read or wrote that
  content and take its suggestions before finalising — only that agent
  holds the context. Example: voice reading Chemistry wrong all over
  the app (an ion spoken as a power) — the agents who read the notes
  and wrote the Chemistry Concept Notes know how each formula, ion and
  name should be spoken and captioned, so they design the captioning,
  not a fresh agent guessing. Every agent who did any task returns
  suggestions with its report (risks, next layer, design/caption/
  speech calls); the coordinator reads them, uses them, or names why
  not. If the original agent is gone, its report + knowledge page are
  the context — read them first, never restart blind. Full page:
  `docs/knowledge/agent-context-suggestions.md`.

## Push / deploy discipline

- Pushes via the PAT helper only (repo `Suydev/jeeguru`, Contents +
  Workflows — workflow files land this way). Re-read master + blob-diff
  before landing; verify landed blobs. One push per large chunk.
- **Auto-deploy OFF. Manual deploy only, significant chunks, Suyash's
  word.** Present landed-vs-live plainly; never lobby. Store nothing
  new on Vercel; old deployments auto-delete (retention).
- Env names dual-read (`JEEGURU_*` preferred, `JEERAG_*` shim) until
  dashboard rename completes. Secrets never in repo/chat/logs.

## Where living numbers live (check last-updated before quoting)

Bank size/audit → `pyq-bank/meta.json` + audit reports; unique count →
`jeeguru/derived_unique.json`; sheet depth/traps → sheet payloads +
scoreboard reports; browser-data size → master tree; quotas → provider
dashboards. This KB intentionally carries none of them.

## Yearly update pipeline

New Main (Jan, Apr) + Advanced (May) papers each year: ingest official
papers → audit vs official PDFs → topic tags → unique refine → clean
figures (official first) → publish browser-data/ → update exam-date config
(99 Percentile Challenge tracks Main/Advanced dates; label expected
dates honestly). Notes flow is automatic (`docs/NOTES-FLOW.md`): new
PDF on master → index workflow → app. OCR: local Tesseract for typed
notes; figures cut from pages, indexed with chapter/page ties.

## Strict feature rule

STRICT FEATURE RULE (Suyash, 2026-12-12, confirmed): add or revise
any feature — see the current feature fully first and build on it,
never rebuild from scratch, never reduce quality/structure silently.
Preserve its good parts (Concept Sheets stay topic-wise inside the
chapter, related PYQs connected per topic — never collapse to one
chapter one sheet). Redesign only when Suyash explicitly says
redesign. Theme and prior instructions stay the same; confirm with
Suyash before changing either.

## Knowledge base rule (Suyash, 2026-12-11 — strict, never forget)

Detailed docs for big files/features live in `docs/knowledge/`
(map: `docs/knowledge/big-files.md`): what is written in which
file, how it is built, where to change it. Setup/settings docs
live in `docs/knowledge/setup/` (index
`docs/knowledge/setup/README.md`): exact Supabase, Google,
Vercel, Cloudflare, GitHub-data settings, env names (never
values), APIs, recreate-from-zero steps and verify checks — an
agent with account access must be able to rebuild everything
from them without asking Suyash. After EVERY code or setup
update, update the relevant paragraph/sentence in the same
change — rewrite what became untrue, never append a log. Read
the relevant knowledge page before changing a feature or a
dashboard setting instead of re-reading whole big files.

## Freshness

`scripts/check_knowledge_base.py` verifies every path named here and in
`docs/knowledge/` exists, and flags new top-level modules the KB does
not mention. Run it in CI/publish; fix prose only when it flags.

STRICT RULE — design fingerprint (Suyash, 2026-12-12): never forget quality things built before. Anything built in the app: read `docs/knowledge/design-fingerprint.md` first, deeply analyse the current part, grill the plan (Karpathy + Grill-Me tight to tight), then build keeping the fingerprint. Never rebuild from scratch or reduce quality/structure silently.
