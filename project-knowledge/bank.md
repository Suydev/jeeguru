# Jeerag Question Bank — What Exists

The PYQ bank that powers jeerag's practice and drills. All counts below are
counted from the staged database (`spidr-pyq-import/merge/staging/data/index.db`,
the file production is built from) or taken from the build records in
`spidr-pyq-import/` (INVENTORY.md, MERGE.md, FULL-DOWNLOAD.md).

## Totals

| | Questions |
|---|---:|
| **Total** | **19,216** |
| JEE Main | 15,517 |
| JEE Advanced | 3,699 |
| Physics | 5,730 |
| Chemistry | 6,243 |
| Mathematics | 7,243 |

By exam and subject:

| | Physics | Chemistry | Mathematics |
|---|---:|---:|---:|
| JEE Main | 4,906 | 5,124 | 5,487 |
| JEE Advanced | 824 | 1,119 | 1,756 |

- **Papers:** 273 distinct papers.
- **Years:** JEE Main 2002–2026 (AIEEE 2002 onward); JEE Advanced 1978–2026.
  The 2019–2026 window holds the bulk: 13,747 questions.
- **Question types:** MCQ 15,336 · integer 3,858 · numerical 22.
- **Difficulty (as tagged in the bank):** easy 6,530 · medium 11,406 · hard 1,280.
- **Render audit on the shipped bank:** 0 records with visible raw LaTeX,
  0 with visible HTML entities (19,216 questions / 77,438 rendered segments).

## Answers and solutions coverage

- **Answers:** 18,446 of 19,216 questions carry an answer — **95.99%**
  (JEE Main 15,514 of 15,517; JEE Advanced 2,932 of 3,699).
- **Solutions:** **93.94%** of questions carry a worked solution (build
  record). Solutions are step-by-step HTML, stored per question in the bank
  (`solution_html` / `solution_text` fields); there is no separate solutions
  file — the solution travels inside each question's record.
- Scored questions (usable answer key for drill marking): 18,383 scored /
  833 unscored on the live site.

## Source and organisation

- **Source:** the bank was built from SpidR's `jee_main` and `jee_advanced`
  banks — 20,572 raw question records (16,645 Main + 3,927 Advanced),
  reduced to the shipped 19,216 through the merge build (deduplication and
  exclusion of records whose source text was corrupt). Raw payloads are kept
  in `spidr-pyq-import/raw/questions_jee_main.jsonl` and
  `questions_jee_advanced.jsonl`.
- **Each record carries:** stem (HTML + text), options, correct answer,
  worked solution, exam, year, paper/shift, subject, chapter, topic,
  difficulty, marks, and figure references.
- **Organisation:** subject → chapter → topic, using the source bank's own
  chapter and topic names. Counted in the shipped bank: **99 subject-chapter
  pairs** (Physics 32, Chemistry 32, Mathematics 35) and **542
  chapter-scoped topics**.
- **Must-do flags:** the source chapter metas carry a human `isMustDo` flag;
  2,237 flagged questions were captured in the metas alongside the bank.

## Figures

- **11,635 figure files** (all `.webp`), counted on disk in
  `spidr-pyq-import/merge/staging/pyq-bank/img/`, named by content hash
  (`img/<hash>.webp`).
- 5,792 questions carry at least one figure; 11,786 figure references exist
  across all question records (stems, options, and solutions).
- **Where published:** the figure files are published on jeerag's data site,
  **https://suydev.github.io/jeerag/** (GitHub Pages, branch `data-site` of
  `Suydev/jeerag`). The app rewrites each question's figure reference to the
  data-site file when rendering.

## How production loads the bank

- The bank ships as **one SQLite file, `data/index.db`** (61,104,128 bytes),
  committed in the `Suydev/jeerag` repo on `master`.
- Production (https://jeerag.vercel.app) **downloads `data/index.db` from
  GitHub at cold start** and serves all bank reads from it — the `/api/pyq/*`
  routes (meta, drill, question) read only the database at runtime.
- The repo's `index.yml` workflow rebuilds `data/index.db` from the paper
  files in the repo whenever they change and commits the rebuilt file; the
  rebuilt DB was verified row-for-row identical to the staged DB
  (all 19,216 question rows byte-identical).
- The same `index.db` also carries jeerag's notes index (73 notes files /
  2,279 chunks), so one download at cold start covers both the bank and the
  notes search.

## The syllabus treasure

Captured complete from SpidR's syllabus analysis (it ships inside the site's
own JS bundle; extracted verbatim):

- **85 chapters** — Physics 31, Chemistry 25, Mathematics 29.
- Per chapter: weightage, priority rank and tier, shift statistics,
  year-by-year question counts with difficulty splits (2019–2026),
  question-format tables, topic priority checklists (301 topics), the
  analysts' written verdict and preparation notes.
- **618 most-repeated-idea entries** (`analysis.repeatedIdeas[]` per
  chapter: the idea, how many times it repeated, and in which years).
- **Files:** `spidr-pyq-import/raw/syllabus_analysis.json` (668 KB) and
  `spidr-pyq-import/raw/syllabus_index.json`; documented in
  `spidr-pyq-import/SYLLABUS-DEEP-MAP.md`.
