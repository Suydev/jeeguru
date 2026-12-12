# Browser search (Slice 3)

Notes + PYQ bank search run in the student's browser, not on Vercel.
The published index pieces (`idx/g-<gen>/notes.db`, `bank.db` on the
GitHub data-site) are fetched once, cached on device, and queried in
a Web Worker via the official SQLite WASM build
(`@sqlite.org/sqlite-wasm`, lazy chunk — never in first view).

## Ranking parity (same rules as server)
- Notes: FTS5 bm25 (weights 1/1), AND first, OR only on empty,
  LSA cosine blend by RRF (k=60, pool 32), topic-name fallback.
  Teacher `search_notes` = advanced "direct": domain synonyms +
  phrase anchors (span ≤ 4, budget 4).
- Bank: bm25 weights 8/2/1/1/1; student box AND→OR-on-empty;
  teacher tools OR + related gate (overlap + 0.35 tail cut).
- Similar-PYQ first search (2026-12-11, measured on the frozen
  300-question similar set, gold = same topic, self excluded):
  `find_similar_pyqs` (`browserRelatedPyq`) no longer uses plain
  query terms. It uses Candidate A terms (formula symbols/constants
  as words, filler dropped), exact match, first 16 terms
  (`similarPyqFtsQuery` in `browserSearchCore.ts`), and bank bm25
  weights 8/2/1/2/2 — chapter/topic name fields weighted 2, the
  rich-name lever. Returned gate@8 gold rose 247/300 → 258/300
  (Physics 88→92, Chemistry 87→89, Maths 72→77); pool@30 stayed
  281/300 (Maths +3). All-filler questions fall back to the plain
  query in `searchWorker.ts`. Student box and `search_pyq_bank`
  are unchanged (parity). Subject guessing was measured and
  rejected for this surface (guessed filter 250/300, reserve no
  change); the sheet-topic job has no browser pool surface yet —
  rich sheet text + true subject measured 284/300 there, guess
  reserve 268/300, guess filter harmful (223/300, Maths 42/100),
  so a future sheet search must use a known subject or a soft
  reserve, never a guessed hard filter. Notes/teacher Candidate A
  pools measured 200/200 and 198/200 gold@30 (keyword list alone)
  on the same frozen set, so that path was left untouched. No new
  download: the bank index already on device is queried with a
  different query shape and weights only.
- Daily Challenge: picked in browser from bank-meta (FNV-1a +
  mulberry32, quotas 7/7/6) — same qids as server for same date.

## Teacher flow
Client sends `browser_search: true`. Agent search tools
(`search_notes`, `search_pyq_bank`, `find_similar_pyqs`,
`make_practice_set`) are collected as `pending_search`; the ask
pauses with a `search_request` SSE event (web requests chosen in the
same plan ride along). Browser runs them (`web/src/lib/browserSearch.ts`)
and resumes with `search_evidence` + `agent_search: 'fulfilled'`.
Server sanitises evidence and still grades it through the relevance
floor. Browser passages carry FTS bm25 in `score`; the sanitiser
(`_sanitise_search_evidence` in `jeeguru/webapp.py`) mirrors it into
`bm25_score`, and `retrieve._bm25_value` falls back to `score` when
`bm25_score` is None — without both, a present-but-None `bm25_score`
shadowed the real score and every browser passage was suppressed
(live "0 passages cited", fixed 2026-12-11). Change evidence shape
only together in `browserSearch.ts` (producer), the sanitiser
(trust boundary) and `retrieve.py` (floor grading).
`agent_search: 'unavailable'` (browser failure) falls back to
server search unchanged. Kill switch:
`localStorage 'jeeguru:browser-data' = 'off'`.

## First-load size line (measured, never hard-coded)
The first-load screen downloads the study map (`catalog` +
`bank-meta` manifest pieces; ~2.3 MB at generation `g-010a0f3c3daf`:
1,167,696 + 1,234,579 bytes) TOGETHER WITH the GuruRank pieces
(model + tokenizer + WASM engine, ~20 MB) on able devices —
upfront with visible progress, never silently during the first
search, where the wait read as a stuck app (Suyash, 2026-12-11).
Weak/data-saver/2G devices skip the model (hybrid search). Sizes
are measured live from the manifest piece bytes in
`preloadBrowserData` (`web/src/lib/browserData.ts`), not written in
code. It is NOT the whole browser data: the notes index
(18,694,144 B) + PYQ bank index (25,280,512 B) load on first
search, and chapter/sheet bodies fetch one at a time. A model-piece
failure never fails the gate; `scheduleGuruRank` retries in idle
time after a search. A piece fetch whose headers never arrive
fails on the same stall limit as a stalled body
(`downloadPieceResumable` in the same file), so a hanging model
piece becomes that swallowed failure instead of holding the
first-load screen at a fixed percent with no way through. After the gate, `startGuruRankNow()` warms
the worker from cache so the first search never waits on it.

## Surfaces moved
`searchNotes`, `searchPyqBank`, `fetchDailyChallenge` in
`web/src/lib/api.ts` are browser-first with server fallback. Question bodies
still fetch one chapter piece at a time — no bulk fill; only the
search index (the map) lives on device.

## GuruRank (on-device rerank)
When the model is ready on the device, student search and teacher
`search_notes` use the Candidate A first search (landed 2026-12-11,
commit `654f05de`): cleaned question (English + Roman-Hinglish filler
dropped, formula symbols/constants turned into words, no Hinglish
translation map), any-word prefix keyword list deep-200 merged with
the LSA meaning list deep-200 at half weight (RRF k=60), top-30 pool
(`retrieval_strategy: 'candidate_a'`). A small model (Tiny, int8
~4.5 MB, 5.20 MB with tokenizer) running in the student's browser
re-reads those 30 against the question and nudges their order.
Otherwise search is exactly the hybrid/direct path above — the model
never runs on the old pool-20. Fusion is exactly the measured one:
z-normalised model score + 0.5 * 60/(60 + first-search rank);
passage = topic + text[:1000]; pair cap 192 tokens. Bank search is
untouched. Current model: **v6** (v6-llmonly-maths-lr2e5-seed7,
landed 2026-12-11; v5 recipe + whole-Maths training, all 41 chapters
/ 2,286 pages; same tokenizer/size/shape as v2, model sha256
`85d80630…`). Fresh held-out test 2026-12-11, 1,000 new questions,
4 jobs, same run: Hit@5 792/1000 (notes 195/200, teacher 184/200,
similar PYQ 241/300, sheet 172/300) vs v5-seed7 780, v5 778, v1 776,
v3 711; +12 passed the pre-written 10-question noise rule
(resampling +5..+20, 95%). Limits: one fresh set/one seed,
question-level held-out for Maths, sheet topic capped by first
search (gold in pool 45/100 Maths; v1 leads that job 174 vs 172),
English only. Also published at
https://huggingface.co/Suyashprabhuu/gururank-tiny. First search is
the next lever, not another retrain.
- Upfront: pieces (`gururank-model`, `gururank-tokenizer`,
  `gururank-ort-wasm` ~14.8 MB raw engine) download with the
  first-load study map, progress visible (see above), through the
  resumable
  sha256-checked downloader, Cache Storage pinned, content-addressed
  `idx/gururank/<sha16>/` outside the generation folder. Separate
  worker, onnxruntime-web pinned exact, WASM single-thread, lazy
  chunk excluded from the PWA precache — first view pays zero.
- Fallback is silent and total: not downloaded, data-saver/2G/weak
  device, slow warm-up, 800 ms budget missed, worker error — all
  return today's hybrid order. Two slow strikes (or one hard error)
  disable it for the session. The wider pool is fetched only when
  the model is ready, so off-state search is byte-identical to today.
- Safety caps + freeze recovery (2026-12-13): the pair cap is a
  hard wall, not a suggestion — the worker cuts question/passage
  text before tokenising, caps the pool, and asserts seq ≤ 192
  whatever the caller sends, so a future model's full context
  window (e.g. Ettin's 8,192) can never reach a student's device;
  scoring stays in its own worker under the 800 ms budget. The
  shell also self-recovers (`web/src/lib/freezeWatch.ts` +
  `freezeWatchCore.ts`, installed in `web/src/main.tsx`): a main-thread
  stall past 4 s is recorded in the error log, past 8 s the app
  reloads immediately — once, under a 5-minute cooldown and a
  2-per-session cap shared with the render-error boundary
  (`web/src/lib/appErrorBoundary.ts` auto-reloads a UI crash under the same
  guard), and never over typed-but-unsent text. Hidden-tab timer
  throttling resets the heartbeat instead of faking a freeze.
- Kill switches: `localStorage 'jeeguru:gururank' = 'off'`, the
  existing `'jeeguru:browser-data' = 'off'`, or publishing a manifest
  without the pieces (no app deploy needed).
- Publish step (permanent, 2026-12-11): the model + tokenizer live in
  the repo at `models/gururank-tiny/` (licence/training note in its
  README), and `.github/workflows/index.yml` installs the web
  dependencies and exports with `--gururank-dir models/gururank-tiny`
  on every data publish, so the pieces can never be silently dropped
  by a later publish. The engine .wasm comes from the exact
  onnxruntime-web version pinned in `web/package.json`. Rollback =
  remove the `--gururank-dir` flag (next publish drops the pieces) or
  republish a manifest without them. Still owed after the app deploy:
  real-device check — student + teacher search, each kill switch,
  airplane-mode cached run, slow-device fallback.
Files: `web/src/lib/gururankCore.ts` (pure fusion/tokenizer/gate),
`gururank.ts` (download/switches/budget), `gururankWorker.ts`
(model), `browserSearchCore.ts` + `searchWorker.ts` (Candidate A
pool), `web/tests/gururank_test.ts`, `web/tests/gururank_smoke.mjs`
(real-model smoke). Candidate-A hits carry
`retrieval_strategy: 'candidate_a'`; `gururank_score` rides the
evidence sanitiser in `jeeguru/webapp.py`.

## Files
`web/src/lib/browserSearchCore.ts` (pure ranking rules),
`web/src/lib/searchWorker.ts` (WASM SQL + LSA),
`web/src/lib/browserSearch.ts` (piece fetch/cache, tool executor),
`jeeguru/agent_teacher.py` (`search_mode`), `jeeguru/webapp.py`
(pause/resume + evidence sanitiser).
Tests: `web/tests/browser_search_test.ts`,
`tests/check_browser_search.py`.

## Preview-fail fixes (2026-12-11)
GuruRank Candidate-A passages carry `score: null` + `gururank_score`;
`retrieve._strong_hit` now treats a reranked row with topical overlap
as strong evidence (before: fresh answers cited 0 passages). Empty
model completions always send a plain-words delta, never an empty
done. Data-host fetches time out per host at 8s so a hanging primary
falls back instead of search loading forever. Client voice frame text
must match `speech.py` FRAME_TEXT exactly or the first clip is
discarded and the intro waits. New chat closes open pages (Stats
overlay bug) via `closeOtherPages('chat')`.

## Universal search grouping (2026-12-12)
GlassSearch results group by source in layer order (PYQs, Concept Cards,
Concepts, Notes, Deck, Chats, Figures, Actions), best first inside a
group; rank reads label, keywords (chapter/subject) and description.
Before, crude label-only score interleaved sources: "capacitance" buried
the Capacitors concept card under duplicate figures (same page x3) and an
irrelevant Units sheet that only mentions the word. Figures dedupe by
file+page, max 4; sheet search stem-matches chapter names
(capacitance -> Capacitors) and drops body-only mentions when a named
sheet exists.
