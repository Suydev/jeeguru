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

## Surfaces moved
`searchNotes`, `searchPyqBank`, `fetchDailyChallenge` in
`web/src/lib/api.ts` are browser-first with server fallback. Question bodies
still fetch one chapter piece at a time — no bulk fill; only the
search index (the map) lives on device.

## GuruRank (on-device rerank)
After hybrid search picks its top 20 notes passages, a small model
(Tiny, int8 ~4.5 MB) running in the student's browser re-reads those
20 against the question and nudges their order — student search and
teacher `search_notes` both. Measured 2026-12-11 (118 questions,
pool 20): Hit@5 57/118, MRR@10 0.341 vs hybrid-alone 49/118, 0.246.
Fusion is exactly the measured one: z-normalised model score +
0.5 * 60/(60 + hybrid rank); passage = topic + text[:1000]; pair cap
192 tokens. Bank search is untouched.
- Lazy: pieces (`gururank-model`, `gururank-tokenizer`,
  `gururank-ort-wasm` ~14.8 MB raw engine) download in idle time
  after the first successful notes search, through the resumable
  sha256-checked downloader, Cache Storage pinned, content-addressed
  `idx/gururank/<sha16>/` outside the generation folder. Separate
  worker, onnxruntime-web pinned exact, WASM single-thread, lazy
  chunk excluded from the PWA precache — first view pays zero.
- Fallback is silent and total: not downloaded, data-saver/2G/weak
  device, slow warm-up, 800 ms budget missed, worker error — all
  return today's hybrid order. Two slow strikes (or one hard error)
  disable it for the session. The wider pool is fetched only when
  the model is ready, so off-state search is byte-identical to today.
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
(model), `web/tests/gururank_test.ts`, `web/tests/gururank_smoke.mjs`
(real-model smoke). `method` becomes `browser_hybrid+gururank` when
the rerank ran (diagnostics only); `gururank_score` rides the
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
