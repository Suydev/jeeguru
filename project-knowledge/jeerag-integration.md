# Jeerag Integration — Derived Unique PYQs

How the derived Unique PYQs feature is wired into jeerag: the sidecar file,
the join, the payload fields, the drill filter, the Practice chip, the
landing, and the production facts. Method and counts live in
`study/STUDY.md`; the build/landing record is `study/REPORT.md`.

## Production facts

| Fact | Value |
|---|---|
| Site | https://jeerag.vercel.app |
| Repo | `Suydev/jeerag`, branch `master` |
| Vercel project | `prj_Ug1X8zoHLVY3EhKxPjz0CYsSSl4T` |
| Landing commit | `5500c35438af4869279416e20db3c5885b93fffb` (base `31dfff326428e3731fb6ea31a5e25ccea294c5eb`) |
| Deployment | `J6DSfDUt8uUKaKmQPKQB7V21p6NN` — GitHub combined status: Vercel success, "Deployment has completed" |

## The sidecar: `jeerag/derived_unique.json`

- **Location:** `jeerag/derived_unique.json` in the repo — placed under
  `jeerag/`, following the `jeerag/concept_links.json` sidecar precedent,
  and deliberately **not** under `pyq-bank/`: pushes touching `pyq-bank/**`
  trigger the `.github/workflows/index.yml` bank-rebuild workflow, so a
  label file there would fire a full index rebuild on every label update.
  Under `jeerag/` it does not.
- **Contents:** 13,747 entries keyed by question id — 5,036 labelled
  `derived_unique`, 8,711 labelled `derived_repeat` — copied from the
  builder output `labels.json` (see `code/build_labels.py`), plus a
  `_meta` block recording the file's provenance as derived curation.
- **The bank itself is untouched.** The question bank's source of truth is
  the per-paper JSON files in `pyq-bank/papers/*.json` (797 files, records
  keyed by qid); `data/index.db` is a generated artefact that CI rebuilds
  from them. The labels were not written into the paper JSONs, into
  `pyq-bank/meta.json`, or into the DB schema.

## How it joins the bank

- **Join key:** the question id (`qid`) — the same key used by the paper
  JSON records and the `questions` table primary key in `data/index.db`.
- **Route: runtime sidecar, no DB rebuild.** In `jeerag/pyq_drill.py`, a
  module-level loader `_derived_labels()` reads the sidecar once and holds
  the qid → label map in memory. The loader is tolerant of absence: a
  missing or unreadable file yields an empty map and behaviour identical
  to before the feature.
- No column was added to the `questions` table and the ingest path
  (`jeerag/pyq_bank.py`) is unchanged.

## Payload fields

| Field | Where | Meaning |
|---|---|---|
| `derivedClass` | `GET /api/pyq/question/<qid>` response, via `pyq_drill.get_question()` | `"derived_unique"` or `"derived_repeat"`; present only when the qid is labelled |
| `clusterSize` | Same response | Size of the question's concept cluster — the derived repeat frequency |
| `uniqueOnly` | Drill request parameter (boolean) | When set, the drill serves only `derived_unique` questions |
| `derivedUniqueTotal` | `GET /api/pyq/meta` response, via `pyq_drill.get_meta()` | Count of derived-unique questions on the scored basis used by meta's other breakdowns: **4,996** |

Backend wiring in `jeerag/pyq_drill.py`:

- `_normalise_request()` accepts the boolean `uniqueOnly` alongside the
  existing request parameters.
- `get_drill()` applies the filter in its existing Python post-filter
  stage, after the `excludeQid` filter: rows are kept only if their qid
  is in the sidecar's `derived_unique` set. No SQL or `_FILTER_COLUMNS`
  change was needed.
- `get_question()` adds `derivedClass` + `clusterSize` to the question
  payload when the qid is labelled.
- `get_meta()` adds `derivedUniqueTotal`; this required adding `qid` to
  its SELECT.

Frontend wiring:

- `web/src/lib/api.ts` — `uniqueOnly?: boolean` on the `PyqFilterSet`
  interface; `fetchDrillQueue` serialises it as `uniqueOnly=1` when set.
- Routes are the existing thin delegations in `jeerag/webapp.py`:
  `GET /api/pyq/meta`, `GET`/`POST /api/pyq/drill`,
  `GET /api/pyq/question/<qid>`.

## The "Unique PYQs" chip and drill filter behaviour

- **Where:** `web/src/components/shell/PyqBrowse.tsx` (the PYQ Practice
  browse/filter UI). One `uniqueOnly` boolean state, folded into
  `baseFilters`, rendered as one **"Unique PYQs" Chip** in the filter bar
  using the existing Chip pattern, alongside the exam/subject/difficulty/
  type filters.
- **Clear filters:** the chip is included in the Clear-filters visibility
  condition and is reset by it, like the other filters.
- **Effect:** with the chip on, the live match count and the practice
  queue come from the same `fetchDrillQueue` calls as every other filter
  combination, now carrying `uniqueOnly=1` — so the drill serves only
  cluster representatives (one per concept cluster).
- **Counts, verified against the real 19,216-question DB:**
  - `uniqueOnly` + PCM + 2019–2026 + gap records included →
    **available = 5,036**, exactly the labelled derived-unique pool;
    every labelled qid is present in the bank.
  - `uniqueOnly` with the default scored-only drill → **available =
    4,996**. The 40-question difference is the bank's pre-existing drill
    contract: 40 labelled uniques are unscored/gap records, which drills
    exclude unless gap records are requested. The unique filter itself
    drops nothing.
- The More Like This feature was not changed.

## Landing

- **Four files changed** (blob-diff against current master before landing
  showed exactly these — 1 new, 3 modified):
  1. `jeerag/derived_unique.json` (new)
  2. `jeerag/pyq_drill.py`
  3. `web/src/lib/api.ts`
  4. `web/src/components/shell/PyqBrowse.tsx`
- Landed via the GitHub PAT API helper only (blobs → tree → commit → ref
  update, non-force), on a master ref re-read immediately before the
  update. All 4 landed blobs verified present at master head after the
  push.
- **Gates run before landing** (locally, against current master and the
  real DB): `tests.test_pyq_bank` — 9 tests OK;
  `tests/check_pyq_drill_api.py` — all 11 groups pass, meta totals
  undisturbed (19,216 total / 18,383 scored / 833 unscored); frontend
  `npm run build` passed (tsc + vite + PWA), `npm run lint` 0 errors.

## Live proof (production, public endpoints — no session needed)

- `GET /api/pyq/drill` with `uniqueOnly=1` and gap records (PCM,
  Main+Advanced, 2019–2026) → 200, **available = 5036**.
- Same request without gap records (the UI's default drill) → 200,
  **available = 4996**.
- `GET /api/pyq/meta` → total 19216, scoredTotal 18383, unscoredTotal
  833, **derivedUniqueTotal 4996**.
- `GET /api/pyq/question/01alN6iufAWi8etiNE1kmks3t98` → 200,
  **derivedClass = "derived_unique", clusterSize = 1**.
- The production JS bundle contains the "Unique PYQs" chip (found in the
  precached asset `assets/pyqAttemptStore-CFYoc0VM.js`).
