# PYQ Practice — how it is built

How jeerag's PYQ Practice works end to end: what data it runs on, how the
questions are organised, how a drill flows, how answers are graded, and what
the results feed. All facts below are from the repo recon
(`study/recon-repo.md`, master @ 31dfff32), the derived-labels ship report
(`study/REPORT.md`), and the project task list.

## 1. Data in

**The bank.** The source of truth is per-paper JSON, not the database:

- `pyq-bank/papers/*.json` — 797 files, one per paper × subject, each a JSON
  object keyed by question id. Every record carries its full identity:
  `exam, sourceExam, paperKey, paperTitle, year, date, shift, session, paper,
  number, subject, chapter, chapterId, chapterGroup, unit, topic, topicId,
  concept, type, difficulty, marks, negMarks`, plus `content` (stem),
  `options`, `correct`, `answer`, `answerSpec`, `solution`, `images`,
  `source` ("spidr"), `sourceUrl`, `tags`.
- `pyq-bank/meta.json` — the derived catalogue: paper list, chapter list,
  topic list, and counts (19,216 questions, 273 papers).

**The index.** `data/index.db` (SQLite, 61 MB) is a generated artefact,
rebuilt by CI (`.github/workflows/index.yml`) whenever the paper files or
the ingest code change: `python -m jeerag.pyq_bank` ingests the paper JSONs
into a `questions` table (35 columns; stems and solutions stored
zlib-packed; an FTS5 table over stem/solution/subject/chapter/topic; a
filter index on year, exam, subject, chapter, type). The bot commits the
rebuilt DB back to master. Of the 19,216 questions, 18,383 are scored and
833 are unscored (no reliable official answer key).

**The labels sidecar.** `jeerag/derived_unique.json` — a checked-in JSON
map of 13,747 question ids (the 2019–2026 PCM Main + Advanced pool) to
derived cluster labels: 5,036 `derived_unique` (one representative per
concept cluster) and 8,711 `derived_repeat`. It sits under `jeerag/`
(following the `concept_links.json` sidecar precedent), deliberately not
under `pyq-bank/`, so updating labels does not trigger the index-rebuild
workflow. `jeerag/pyq_drill.py` loads it once at module level
(`_derived_labels()`); if the file is missing or unreadable the map is
empty and drill behaviour is unchanged.

## 2. Organisation model

Questions are organised on two axes at once:

- **By syllabus:** subject → chapter → topic (chapter and topic ids ride on
  every record, so the same filing works in the source JSON, the DB, and
  every payload).
- **By paper:** exam (JEE Main / JEE Advanced) → year → date/shift/session →
  paper → question number. A real paper opens its questions in their
  original order.

The deep-organisation rebuild (commit c94bdcad) made the browse section
walk both axes: by year, by exam, by full paper, by subject, chapter,
topic, difficulty, and question type — with filters combining freely and
every displayed count verified against what the drill endpoint actually
serves (e.g. Physics + Advanced + Hard = 154 in the section, in the data,
and in the solver). Each question shows its identity wherever it appears:
exam · year · date · shift · difficulty.

Inside a drill, the question palette groups questions under collapsible
paper headers in the paper's own words (commit 17b8c3d3) — e.g. SHM's 187
questions collapse into 139 paper groups, question numbers stay global
across the drill, and only the current question's paper group is open.

## 3. Screens and drill flow

**Backend** (`jeerag/webapp.py` routes delegating to `jeerag/pyq_drill.py`):

| Route | What it serves |
|---|---|
| `GET /api/pyq/meta` | Totals and breakdowns (exam/subject/chapter/topic/year/type/difficulty), chapter details, paper catalogue |
| `GET` or `POST /api/pyq/drill` | A drill queue for a filter set |
| `GET /api/pyq/question/<qid>` | One full question (stem, options, solution, images, marking) |
| `GET /api/pyq` | Full-text search over the bank |
| `GET /api/pyq/daily-challenge` | The daily challenge set |

**Browse screen** (`web/src/components/shell/PyqBrowse.tsx`): an exam
segmented control (All / Main / Advanced), a subject chip row, multi-select
difficulty and type chips, and home / year / chapter-set views. Filter
state becomes one `PyqFilterSet`; two calls fire off it — one for the exact
live match count (`limit: 1` with facets) and one for the queue itself.
Pressing Practice hands the returned question ids to the shared solver.

**Drill screen** (`web/src/components/drill/PyqDrillScreen.tsx`): loads a
chapter queue or a handed-over queue, fetches each question in full, and
tracks attempts client-side (`web/src/lib/pyqAttemptStore.ts`,
`pyqDrillState.ts`). The flow is:

1. **Pick** — browse filters (or a chapter, a paper, a challenge) produce
   an ordered queue of question ids.
2. **Attempt** — one question at a time, with the grouped paper palette for
   navigation; attempts are recorded as they are made.
3. **Grade** — each answer is scored against the bank's stored key (see §5).
4. **Results** — score and per-question review with worked solutions;
   drill statistics, mastery map, and attempt timeline render from the
   same attempt records (`DrillStatsView`, `MasteryMap`,
   `AttemptTimeline` components).

**Modes.** The drill request validates `mode ∈ {chapter, paper, exam,
mixed}`. Mixed mode defaults to both exams, a last-5-years window, and a
medium → easy → hard difficulty order. Per-question extras: a "5 more like
this" button (`web/src/lib/moreLikeThis.ts`) builds a same-chapter,
same-topic, same-difficulty queue excluding the current question.

## 4. Filters and the Unique PYQs chip

The filter engine lives in `jeerag/pyq_drill.py`. Value filters (exam,
subject, chapter, topic, paper, type, difficulty) become SQL `IN (...)`
matches; years and year ranges are handled alongside. `get_drill()` then
post-filters in Python: unscored/gap records are dropped unless
`includeGapRecords` is set, `excludeQid` ids are removed, ordering is
applied, exact per-dimension facet counts are computed over the served
set, and the limit (1–200) is applied. The response carries
`{mode, filters, total, available, qids, questions, facets}`.

**Unique PYQs** (commit 5500c354) slots into that post-filter stage:

- The browse filter bar carries a "Unique PYQs" chip next to the
  difficulty/type chips; it is one boolean in the same filter state and is
  reset by Clear filters.
- The frontend sends it as `uniqueOnly=1` on the drill request
  (`PyqFilterSet.uniqueOnly` in `web/src/lib/api.ts`).
- `_normalise_request()` accepts the boolean; `get_drill()` keeps only
  qids labelled `derived_unique` in the sidecar.
- Verified numbers: with gap records included, the unique-only pool is
  exactly 5,036; in the default scored-only drill it is 4,996 (40 labelled
  uniques are unscored records, which drills exclude by the bank's
  pre-existing contract — the filter itself drops nothing).
- `get_meta()` also reports `derivedUniqueTotal` (4,996 on the scored
  basis, consistent with meta's other breakdowns).

**Payload fields.** Light queue rows come from `pyq_bank.drill_payload()`:
subject, chapter, chapterId, topic, topicId, type, difficulty, marks,
negMarks. The full question payload (`get_question()`) adds image URLs,
the marking scheme, an `unscored` flag — and, when the question is
labelled, **`derivedClass`** (`"derived_unique"` or `"derived_repeat"`)
and **`clusterSize`** (the size of its concept cluster, i.e. how many
questions in the pool ask the same idea).

## 5. Grading

Scoring is honest JEE marking, applied from the bank's stored answer key
and marking fields (`marks`, `negMarks`, `answerSpec`):

- A correct answer earns the question's marks; a wrong answer earns its
  negative marks.
- **JEE Main gives no partial credit:** on multi-correct questions, a
  partial pick scores −1, exactly as in the real Main marking scheme.
- Questions without a reliable key are never silently graded: 498
  un-scorable questions were moved to **self-check** (the student compares
  against the worked solution), and unscored records are excluded from
  drills by default (see §4).
- Client-side scoring lives in `web/src/lib/pyqScorer.ts`, fed by the
  attempt store; the same attempt records drive the results review,
  drill stats, mastery map, and timeline.
- The latency work (commit 29ea17b2 and the speed fix) batched grading
  calls — grading all found items in one call instead of up to five —
  cutting the grading stage from 19.2 s to 10.0 s in the measured ask
  flow.

The 99 Percentile Challenge chapter mode (commit ac971ac8) reuses the
same queue, palette, and scoring at exam scale: pick a chapter and sit
all of its PYQs (e.g. EMI = 148 questions, max score 571) at
3 minutes per question in one countdown, with the NTA-style palette
(all five real states, grouped by paper), instant save on every tap,
and exact resume after closing.

## 6. What the results feed

A graded attempt does not end at the score:

- **Doubt Deck** — the student's revision queue (stored in Supabase with
  the rest of the user data). Wrong answers file into it grouped by
  chapter; the deck's header numbers update instantly as attempts land.
  The Notebook is a separate surface by design (bookmark home vs.
  revision queue); a bookmark button also lives in the drill/attempt
  header.
- **Missed Concept Cards** — missing a drill question generates a concept
  card for it (the idea, how JEE asks it, the traps), shown in the drill
  via the `ReviseConcept` component. Cards are generated once and shared:
  they live as small files on the repo's `concept-cards` branch, loaded
  like the bank; a second student missing the same question is served the
  stored card (measured: 68.0 s to generate, 1.34 s served shared,
  byte-identical, no new AI call). Failed generations are never stored,
  simultaneous misses trigger exactly one generation, and each student's
  own Need revision / Memorize state stays per-student. A card can open
  its chapter's concept note, and PYQ browse offers "Read the concept
  note" back the other way.
- **Stats and mastery** — attempt records feed the drill statistics view,
  the per-chapter mastery map, and the attempt timeline, so practice
  history is visible in the same place it was produced.
