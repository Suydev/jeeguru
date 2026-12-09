# Recon: jeerag repo — data flow & PYQ Practice UI (for "derived Unique PYQs")

Read-only investigation, 2026-12-09. No local clone of current master exists under
`~/workspace` (only stale snapshots: `jeerag-full` is a 2026-12-05 pre-SpidR tree with no
`.git`; dozens of harness workdirs are older still). All findings below are from
**master @ 31dfff326428e3731fb6ea31a5e25ccea294c5eb** (2026-12-08 20:12 UTC), read via
`~/workspace/custom-connectors/custom.github-pat/bin/github_api.py`.

## 1. Question bank: build & storage

**Source of truth = per-paper JSON files, not the DB.**

- `pyq-bank/papers/*.json` — 797 files, one per paper×subject
  (e.g. `pyq-bank/papers/aieee-2002--physics.json`). Each file is a JSON **object keyed by
  qid**; each record carries: `id, exam, sourceExam, paperKey, paperTitle, year, date,
  shift, session, paper, number, subject, chapter, chapterId, chapterGroup, unit, topic,
  topicId, concept, type, difficulty, marks, negMarks, content (stem), options, correct,
  answer, answerSpec, solution, images, source ("spidr"), sourceUrl, tags`.
  So **chapter/topic/difficulty live in source form inside these paper JSONs**.
  There is **no `isMustDo` field anywhere** — not in paper records, not in the DB schema,
  not in backend or frontend code (grep: zero hits).
- `pyq-bank/meta.json` (167 KB, `source: "spidr-staged"`, schemaVersion 1) — derived
  catalogue: `papers[]` (key/exam/year/title/count/subject counts), `chapters[]`
  (id/name/subject/group/unit), `topics[]`, `counts` {questions: 19216, papers: 273},
  `years[]`. This is the model for a derived sidecar file.
- `pyq-bank/AUDIT.py`, `pyq-bank/SAMPLE.txt` — audit tooling/sample.
- `jeerag/pyq_bank.py::ingest()` also globs `pyq-bank/gapfill/*.json` and optionally reads
  `pyq-bank/propar-advanced-answers.json` (stem-similarity crossfill of official Advanced
  answers, threshold 0.55). Neither exists on master today; both are tolerated as absent.

**Build flow — `data/index.db` is a generated artefact, rebuilt by CI:**

- `.github/workflows/index.yml` ("Index JEE PYQ papers") triggers on pushes touching
  `papers/**`, `pyq-bank/**`, `jeerag/pyq_bank.py`, `jeerag/index.py`, `jeerag/retrieve.py`,
  `jeerag/mcp_server.py`, `jeerag/webapp.py`, `jeerag/config.py`. Steps:
  1. `python -m jeerag.index --purge-pyq` (drop legacy OCR PYQ rows)
  2. `python -m jeerag.pyq_bank --bank-dir pyq-bank` → `pyq_bank.main()` → `ingest()`
  3. Bot commits `data/index.db` + `data/diagrams/` + `papers/` back to master
     ("Build index from JEE PYQ papers (<sha>)"). This is the automated process that moves
     master under landings — re-read the master ref immediately before any push.
- `ingest()` (jeerag/pyq_bank.py) drops/recreates **only** the bank tables in
  `data/index.db` (61 MB on master): `questions` (35 cols: qid PK, exam, year, paper_key,
  paper_title, shift, subject, chapter, topic, unit, type, difficulty, marks, neg_marks,
  zlib-packed stem/solution html+text, options_json, correct_json, answer_text,
  answer_spec_json, source_url, has_image, lint_flags, answer_source, source_exam, date,
  session, paper, number, chapter_id, topic_id, image_refs, gap_flags),
  `questions_fts` (FTS5 over stem/solution/subject/chapter/topic), `questions_build`
  (build-stats key/value). Index: `questions_filters ON (year, exam, subject, chapter, type)`.
  Notes/diagrams/semantic tables in the same DB are untouched. VACUUM at the end.
- DB path at runtime: `pyq_bank._database_path()` = `config.load()["data_dir"] / "index.db"`.

**Where a qid→label map ("Unique PYQs") should persist — existing patterns:**

1. **Closest precedent: `jeerag/concept_links.json`** — a checked-in, hand/editorially
   maintained qid/key→attributes JSON sidecar with a `_meta` block
   (`about`, `sources`, provenance dates) mapping note files → syllabus chapters + bank
   chapters. A `pyq-bank/unique.json` (or `jeerag/unique_pyq.json`) shaped as
   `{ "_meta": {...}, "labels": { "<qid>": "unique" | ... } }` follows this pattern exactly.
2. **`bank/marking.json`** (repo root) — another checked-in JSON config keyed by
   exam → year → type, consumed at runtime. Shows root-level JSON config is an accepted
   pattern.
3. **Two viable consumption routes:**
   - *Runtime sidecar (no DB rebuild):* `jeerag/pyq_drill.py` loads the JSON once and
     filters in Python — `get_drill()` already post-filters rows in Python
     (unscored/gap filtering, excludeQid, mixed-mode sort, facets), so a label filter fits
     the existing code shape with zero schema change. Precedent: drill selection is
     explicitly "over stored bank tags" in Python, not pure SQL.
   - *Ingest-time column (heavier):* add a column in `pyq_bank._schema()` + a value in the
     `ingest()` row tuple, sourced from the sidecar JSON. This forces a full index.yml
     rebuild (360-min workflow) and changes the 35-column INSERT; only worth it if the
     label must appear in FTS/meta too. **Recommendation: runtime sidecar in
     pyq_drill.py, following concept_links.json's `_meta` format.**
   - Do NOT put labels into the paper JSONs: they are SpidR-staged source files
     (regenerated upstream), and editing 797 files invites the stale-base overwrite class
     of bug. `meta.json` is likewise generated ("spidr-staged") — don't hand-edit it.

## 2. Backend: PYQ Practice / drill endpoints

All routes are thin delegations in **`jeerag/webapp.py`** (BaseHTTPRequestHandler):

| Route | Handler | Delegates to |
|---|---|---|
| GET `/api/pyq/meta` | webapp.py ~L1305 | `pyq_drill.get_meta(db)` (public cache 300s) |
| GET `/api/pyq/drill` | webapp.py ~L1319 | `pyq_drill.get_drill(pyq_drill.request_from_query(parse_qs(query)), db)` |
| POST `/api/pyq/drill` | webapp.py ~L1623 | `pyq_drill.get_drill(body, db)` (JSON twin) |
| GET `/api/pyq/question/<qid>` | webapp.py ~L1327 | `pyq_drill.get_question(qid, db)` → 404 if unknown |
| GET `/api/pyq` (search) | webapp.py ~L1340 | `pyq_bank.search_questions(q, k, year/subject/exam/chapter/type…)` (FTS) |
| GET `/api/pyq/daily-challenge` | webapp.py ~L1310 | `jeerag/daily_challenge.py::generate()` |

**Filter engine — `jeerag/pyq_drill.py`:**

- `_FILTER_COLUMNS` (module constant): `qid, exam, subject, chapter, chapterId→chapter_id,
  topic, topicId→topic_id, paper, paperKey→paper_key, type, difficulty` — every filter is
  a value-list matched `column COLLATE NOCASE IN (...)`.
- `_normalise_request(request, con)` — merges `filters{}` + top-level params, resolves
  aliases (e.g. `chapter_id`, plural forms), validates `mode ∈ {chapter, paper, exam,
  mixed}` (`year`→`exam`), parses `years[]`, `yearRange{from,to}`, `excludeQid[]`,
  `limit` (1–200), `order` (only `"recent"`), `includeGapRecords` (default false),
  `facets` flag. Mixed mode defaults: both exams, last-5-years range, difficulty order
  medium→easy→hard.
- `_where(filters)` — builds the SQL WHERE from `_FILTER_COLUMNS` + years/yearRange.
- `get_drill(request, db_path)` — SQL-selects light rows ordered
  year/paper/paper_key/number/qid, then **post-filters in Python**: drops unscored/gap
  records unless `includeGapRecords`, drops `excludeQid`, mixed-mode difficulty sort,
  `order=recent` sort, computes `facets` (exact per-dimension counts over the served set
  via `_count`), applies `limit`, returns `{mode, filters, total, available, qids,
  questions[] (via _light()), facets?}`.
- `get_meta(db_path)` — full-table scan; returns `total` (19216), `scoredTotal` (18383),
  `unscoredTotal` (833), `breakdowns` + `rawBreakdowns` (exam/subject/chapter/topic/year/
  type/difficulty), `chapterDetails[]` (id/name/subject/count), `papers[]` catalogue.
- `get_question(qid)` in pyq_drill wraps `pyq_bank.get_drill_question()` and adds
  `imageUrls`/`resolvedImages` (Vercel Blob base), `marking` (`_marking_from_payload`),
  `unscored`.
- `jeerag/pyq_bank.py`: `search_questions()` (FTS + exact year/subject/exam/chapter/type
  equality filters), `get_question()`, `get_drill_question()`, `get_drill_questions(qids)`
  (order-preserving batch), `drill_payload(row)` (contract payload incl.
  subject/chapter/chapterId/topic/topicId/type/difficulty/marks/negMarks),
  `row_to_question(row)`.

**A "Unique" filter slots in as:** a new boolean parsed in `_normalise_request`
(e.g. `uniqueOnly`), applied in `get_drill()`'s Python post-filter stage (alongside the
unscored/excludeQid filters) against the sidecar label set; optionally a `unique` count in
`get_meta()` breakdowns and a `unique` facet. No `_FILTER_COLUMNS`/SQL change needed for
the runtime-sidecar route.

## 3. Frontend: PYQ Practice browse/filter UI & drill screen

React PWA in `web/src/` (React 19 + Vite + Tailwind + shadcn/base-ui):

- **Browse/filter UI: `web/src/components/shell/PyqBrowse.tsx`** (26 KB). State:
  `exam` ('all'|'jee-main'|'jee-advanced', segmented button group), `subject` (single-select
  `Chip` row), `difficulties: string[]` and `types: string[]` (multi-select `Chip`s,
  `DIFFICULTIES = ['easy','medium','hard']`, `TYPES` list, local `toggle(list, value,
  setter)` helper), plus views: home / year / chapter-set (`View` union). State →
  `baseFilters: PyqFilterSet` (useMemo) → `effectiveFilters` → two effects call
  `fetchDrillQueue(filters, {facets:true, limit:1})` for the exact live match count and
  `fetchDrillQueue(filters)` for the queue; "Practice" hands the returned qids to the
  shared solver. The filter bar (exam group, subject chips, difficulty/type chip row,
  "Clear filters" button) is at ~L410–460; topic chips come from `facets.topic`.
  **A "Unique PYQs" toggle slots in exactly here:** one more `Chip` in the
  difficulty/type row (or a boolean `useState` next to `difficulties`), folded into
  `baseFilters`, and reset by the existing Clear-filters button.
- **API layer: `web/src/lib/api.ts`** — `PyqFilterSet` interface (exam/subject/years/
  chapterId/topicId/topic/paperKey/type/difficulty) and `fetchDrillQueue(filters, opts)`
  serialise each field to `/api/pyq/drill` query params; also `fetchPyqMeta()`,
  `fetchChapterDrill(chapter)`, `fetchDrillQuestion(qid)`. Adding `unique?: boolean` to
  `PyqFilterSet` + one `params.set('unique','1')` line is the whole API-layer change.
- **Drill screen: `web/src/components/drill/PyqDrillScreen.tsx`** (27 KB) — the solver;
  loads chapter queues via `fetchChapterDrill`, questions via `fetchDrillQuestion`;
  renders `MoreLikeThisButton` per question (~L346). Related:
  `web/src/lib/pyqDrillState.ts`, `web/src/lib/pyqScorer.ts`,
  `web/src/lib/pyqAttemptStore.ts`, `web/src/lib/drillStats.ts`,
  `web/src/components/drill/{DrillStatsView,MasteryMap,AttemptTimeline,ReviseConcept}.tsx`.
  PyqBrowse is mounted from the shell panels (`web/src/components/shell/Panels.tsx` /
  `PanelsMount.tsx`); the Practice dialog/solver flow is shared.

**"More like this" — YES, a full existing pattern exists:**

- `web/src/lib/moreLikeThis.ts` — `buildMoreLikeThis(source)`: deterministic drill-API
  query (mode=chapter, same chapter+topic+subject, same difficulty, `excludeQid`=source,
  `order=recent`, `limit=5`), then hydrates via `/api/pyq/question/<qid>`;
  `openMoreLikeThis(queue)` dispatches `window` CustomEvent `jeerag:more-like-this`,
  consumed by the existing Practice dialog. Backend support (`excludeQid`, `order=recent`)
  was added in `pyq_drill._normalise_request` explicitly for this feature.
- `web/src/components/shell/MoreLikeThisButton.tsx` — "5 more like this" button (Layers
  icon, sonner toasts), used in `PyqDrillScreen.tsx`.
- Test: `web/tests/check_more_like_this.py`.

## 4. Tests & landing conventions

**Backend (repo root, Python):**

- CI (`.github/workflows/ci.yml`, backend job): `python -m pip install .`,
  `python -m jeerag.cli --help`, `python -m compileall -q jeerag`,
  `python tests/test_synthetic.py`, `python -m unittest tests.test_walk -v`,
  `python -m unittest discover -s tests -p "test_advanced_retrieve.py" -v`,
  same for `test_answer_pipeline.py`, `test_mcp_answer.py`,
  `python tests/test_webapp_routes.py`, `python tests/e2e_stress.py 1`.
- PYQ-specific: `python -m unittest tests.test_pyq_bank` (tiny-bank ingest tests, builds a
  fixture bank in a temp dir — the right home for ingest/label tests),
  `python3 tests/check_pyq_drill_api.py` (boots the real webapp on port 8627 against the
  real 19,216-question DB; asserts meta totals 19216 / scored 18383 / unscored 833,
  chapter drill counts/order, GET≡POST — the right home for a Unique-filter API check),
  plus `tests/test_pyq_sources.py`, `tests/check_bankfix.py`, `tests/check_also_retrieved*.py`.
- Frontend CI: legacy job `node --test tests/frontend_api.test.mjs`; React job (in `web/`):
  `npm ci && npm run build` (= `tsc -b && vite build`) and `npm run lint` (oxlint).
- `web/tests/run_checks.py` — the local UI gate harness (Playwright; needs local backend on
  127.0.0.1:8613 + `~/workspace/jeerag-run` config; explicitly NOT a CI step per ci.yml
  comment). Per-feature checks live beside it: `web/tests/check_pyq_drill.py`,
  `check_pyq_drill_ui.py`, `check_pyq_dialog.py`, `check_drill_counts.py`,
  `check_more_like_this.py`, and TS unit tests (`pyq_drill_test.ts`,
  `pyq_drill_state_test.ts`, …).

**Landing flow:** nothing in the repo itself documents blob-diff/PAT landing
(`HANDOFF.md`/`docs/OPERATIONS.md` don't mention it). The standing conventions are the
workspace ones (from memory/AGENTS.md): blob-diff the land tree against current master
before pushing, re-read the master ref immediately before every push (the index.yml bot
commits `data/index.db` on its own schedule), push via the GitHub PAT route only (never
the GitHub connector), test before push, verify live after. Note the index.yml trigger:
touching `jeerag/pyq_bank.py` or `pyq-bank/**` fires a full bank rebuild — a runtime-sidecar
label file placed under `jeerag/` (like concept_links.json) avoids that; placed under
`pyq-bank/` it would trigger the rebuild workflow on every label update.
