# Derived Unique PYQs — build + ship report

**Status: SHIPPED AND LIVE-PROVEN.** Commit `5500c35438af4869279416e20db3c5885b93fffb`
on Suydev/jeerag master (base was `31dfff326428e3731fb6ea31a5e25ccea294c5eb`, re-read
immediately before the ref update — master had not moved). Landed via the GitHub PAT
API helper only (blobs → tree → commit → ref PATCH, non-force).

## What shipped

| File | Change |
|---|---|
| `jeerag/derived_unique.json` | NEW. Sidecar labels copied from `labels.json` (13,747 qid entries: 5,036 `derived_unique` / 8,711 `derived_repeat`), with one addition: a `_meta.note` stating this is derived curation. Placed under `jeerag/` (concept_links.json precedent), NOT `pyq-bank/`, so it does not trigger the index-rebuild workflow. |
| `jeerag/pyq_drill.py` | Module-level sidecar loader `_derived_labels()` (loaded once, tolerant of absence — missing/unreadable file → empty map, behaviour identical to before). `_normalise_request()` accepts boolean `uniqueOnly`. `get_drill()` post-filters to `derived_unique` qids in the existing Python post-filter stage (after excludeQid). `get_question()` adds `derivedClass` + `clusterSize` to the payload when the qid is labelled. `get_meta()` adds `derivedUniqueTotal` (over scored rows, matching the meta breakdown contract; required adding `qid` to its SELECT). |
| `web/src/lib/api.ts` | `uniqueOnly?: boolean` on `PyqFilterSet`; one param line in `fetchDrillQueue` (`uniqueOnly=1` when set). |
| `web/src/components/shell/PyqBrowse.tsx` | One `uniqueOnly` boolean state, folded into `baseFilters`, one "Unique PYQs" Chip in the filter bar (existing Chip pattern), included in the Clear-filters visibility condition and reset. MoreLikeThis untouched. |

Naming: `derived_unique` / `derived_repeat` everywhere in code, data and UI copy.
No file presents these labels as UPO or SpidR data (the only such mention is the
_meta disclaimer saying they are NOT that data).

## Gates (all run locally against current master + the real 19,216-question DB)

- `python -m unittest tests.test_pyq_bank` — **9 tests, OK**.
- `python3 tests/check_pyq_drill_api.py` — **ALL 11 GROUPS PASS** (meta totals
  undisturbed: 19216 / scored 18383 / unscored 833).
- Local drill verification (real DB):
  - `uniqueOnly` + PCM + 2019–2026 + `includeGapRecords` → **available = 5,036**,
    exactly the labelled derived_unique pool; every labelled qid is present in the bank.
  - `uniqueOnly` with default scored-only drill → **4,996**. The 40-question difference
    is the bank's pre-existing contract: 40 labelled uniques are unscored/gap records,
    which drills exclude unless gap records are requested. The filter itself drops nothing.
  - Known derived_unique qid `01alN6iufAWi8etiNE1kmks3t98` → payload carries
    `derivedClass: "derived_unique"`, `clusterSize: 1`.
  - `get_meta().derivedUniqueTotal` = 4,996 (scored basis, consistent with meta's
    other breakdowns).
- Frontend: `npm ci` (715 packages) → `npm run build` **passed** (tsc + vite + PWA),
  `npm run lint` **0 errors** (9,165 pre-existing warnings repo-wide).
- Blob-diff vs current master before landing: exactly the 4 intended files
  (1 NEW, 3 DIFF); the only other local diff was `data/querylog.db`, a runtime
  artefact of the local check run, not landed.

## Deployment

- GitHub combined status for the commit: **Vercel success — "Deployment has completed"**
  (deployment `J6DSfDUt8uUKaKmQPKQB7V21p6NN`). All 4 landed blobs verified present
  at master head after the push.

## Live proof (https://jeerag.vercel.app, no session needed — endpoints are public)

- `GET /api/pyq/drill?...&uniqueOnly=1&includeGapRecords=1` (PCM, Main+Advanced,
  2019–2026) → 200, **available = 5036**.
- Same request without gap records (the UI's default drill) → 200, **available = 4996**.
- `GET /api/pyq/meta` → total 19216, scoredTotal 18383, unscoredTotal 833,
  **derivedUniqueTotal 4996**.
- `GET /api/pyq/question/01alN6iufAWi8etiNE1kmks3t98` → 200,
  **derivedClass = "derived_unique", clusterSize = 1**.
- Production JS bundle contains the "Unique PYQs" chip
  (found in precached asset `assets/pyqAttemptStore-CFYoc0VM.js`).

## Working copy

`~/workspace/jeerag-upo-derived/work/` holds the fetched master tree used for the
build (node_modules/dist and the test-only copy of `data/index.db` were removed
after the gates; the landed files there are byte-identical to master head).
