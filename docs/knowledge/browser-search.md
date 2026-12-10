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
same plan ride along). Browser runs them (`lib/browserSearch.ts`)
and resumes with `search_evidence` + `agent_search: 'fulfilled'`.
Server sanitises evidence and still grades it through the relevance
floor. `agent_search: 'unavailable'` (browser failure) falls back to
server search unchanged. Kill switch:
`localStorage 'jeeguru:browser-data' = 'off'`.

## Surfaces moved
`searchNotes`, `searchPyqBank`, `fetchDailyChallenge` in
`lib/api.ts` are browser-first with server fallback. Question bodies
still fetch one chapter piece at a time — no bulk fill; only the
search index (the map) lives on device.

## Files
`web/src/lib/browserSearchCore.ts` (pure ranking rules),
`web/src/lib/searchWorker.ts` (WASM SQL + LSA),
`web/src/lib/browserSearch.ts` (piece fetch/cache, tool executor),
`jeeguru/agent_teacher.py` (`search_mode`), `jeeguru/webapp.py`
(pause/resume + evidence sanitiser).
Tests: `web/tests/browser_search_test.ts`,
`tests/check_browser_search.py`.
