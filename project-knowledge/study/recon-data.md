# Recon — held data for the "derived Unique PYQs" job

Date: 2026-12-09 · READ-ONLY investigation. No requests were made to spidr.in or any
SpidR endpoint; the jeerag repo was not edited. All numbers below were measured
from files already held on this machine.

Sources:
- Staged bank DB: `~/workspace/spidr-pyq-import/merge/staging/data/index.db` (59 MB, SQLite)
- `~/workspace/spidr-pyq-import/raw/syllabus_analysis.json` (653 KB)
- `~/workspace/spidr-pyq-import/SYLLABUS-DEEP-MAP.md`
- `~/workspace/spidr-pyq-import/FULL-DOWNLOAD.md`
- `~/workspace/spidr-pyq-import/explore/INVENTORY.md`
- Cross-checks: `~/workspace/spidr-pyq-import/raw/banks.json`, `raw/catalogs.json`,
  `raw/meta/*.json` (chapter-meta index files)

---

## 1. Staged bank DB — `questions` table

### 1.1 Full schema (35 columns, single question table)

Table `questions` (plus an FTS5 shadow `questions_fts(stem_text, solution_text,
subject, chapter, topic)` and a build-info table `questions_build`):

| # | Column | Type | Notes |
|---|---|---|---|
| 0 | `qid` | TEXT | PRIMARY KEY |
| 1 | `exam` | TEXT | `jee-main` / `jee-advanced` |
| 2 | `year` | INTEGER | 1978–2026 in the full table |
| 3 | `paper_key` | TEXT | |
| 4 | `paper_title` | TEXT | |
| 5 | `shift` | TEXT | |
| 6 | `subject` | TEXT | `physics` / `chemistry` / `mathematics` (lowercase) |
| 7 | `chapter` | TEXT | display name, e.g. `Aldehydes, Ketones and Carboxylic Acids` |
| 8 | `topic` | TEXT | display name, e.g. `Isomerism` |
| 9 | `unit` | TEXT | broad group, e.g. `Algebra`, `Mechanics`, `Organic Chemistry` |
| 10 | `type` | TEXT | see §1.4 |
| 11 | `difficulty` | TEXT | `easy` / `medium` / `hard` |
| 12 | `marks` | REAL | |
| 13 | `neg_marks` | REAL | |
| 14 | `stem_html` | TEXT | display fields are zlib-compressed (see note) |
| 15 | `stem_text` | TEXT (stored as BLOB) | zlib-compressed |
| 16 | `options_json` | TEXT NOT NULL | |
| 17 | `correct_json` | TEXT NOT NULL | |
| 18 | `answer_text` | TEXT | |
| 19 | `answer_spec_json` | TEXT NOT NULL | |
| 20 | `solution_html` | TEXT | zlib-compressed |
| 21 | `solution_text` | TEXT | zlib-compressed |
| 22 | `source_url` | TEXT | |
| 23 | `has_image` | INTEGER NOT NULL DEFAULT 0 | |
| 24 | `lint_flags` | TEXT NOT NULL DEFAULT `'[]'` | JSON array |
| 25 | `answer_source` | TEXT NOT NULL DEFAULT `'studio'` | all 19,216 rows = `studio` |
| 26 | `source_exam` | TEXT | |
| 27 | `date` | TEXT | |
| 28 | `session` | INTEGER | |
| 29 | `paper` | INTEGER | |
| 30 | `number` | INTEGER | question number in paper |
| 31 | `chapter_id` | TEXT | slug, e.g. `aldehydes-ketones-and-carboxylic-acids` |
| 32 | `topic_id` | TEXT | slug, e.g. `isomerism` |
| 33 | `image_refs` | TEXT NOT NULL DEFAULT `'[]'` | JSON array |
| 34 | `gap_flags` | TEXT NOT NULL DEFAULT `'[]'` | JSON array |

Index: `questions_filters ON questions(year, exam, subject, chapter, type)`.

**Storage note:** `questions_build` records `storage = "zlib-compressed-display-fields"`,
`rows_total = 19216`, `by_exam = {"jee-advanced": 3699, "jee-main": 15517}`,
`paper_files = 796`, `questions_with_image_refs = 5792`, `lint_flagged = 2032`,
`similarity_threshold = 0.55`. Stem/solution text must be zlib-decompressed before use.

**There is NO `isMustDo` column — and no must-do / unique / cluster / RF column of
any kind — in the staged DB.** See §1.5 for where that flag actually lives in held data.

### 1.2 Counts — total and 2019–2026, both pools

- **Total questions in DB: 19,216** (JEE Main 15,517 + JEE Advanced 3,699; all years 1978–2026).
  All-subject totals: Physics 5,730 · Chemistry 6,243 · Mathematics 7,243.
- **2019–2026, Main + Advanced: 13,747** (Main 12,983 + Advanced 764).
- **2019–2026, JEE Main ONLY: 12,983.**

Per subject, 2019–2026:

| Pool | Physics | Chemistry | Mathematics | Total |
|---|---|---|---|---|
| Main + Advanced | 4,408 | 4,468 | 4,871 | **13,747** |
| Main only | 4,155 | 4,227 | 4,601 | **12,983** |
| Advanced only (difference) | 253 | 241 | 270 | 764 |

Per subject per year, Main + Advanced (Main-only in brackets):

| Year | Physics | Chemistry | Mathematics | Total |
|---|---|---|---|---|
| 2019 | 498 (463) | 456 (425) | 514 (478) | 1,468 (1,366) |
| 2020 | 429 (393) | 410 (377) | 434 (398) | 1,273 (1,168) |
| 2021 | 803 (771) | 786 (753) | 806 (776) | 2,395 (2,300) |
| 2022 | 646 (619) | 663 (630) | 720 (685) | 2,029 (1,934) |
| 2023 | 723 (690) | 711 (682) | 750 (717) | 2,184 (2,089) |
| 2024 | 616 (583) | 602 (571) | 633 (599) | 1,851 (1,753) |
| 2025 | 487 (457) | 461 (434) | 507 (475) | 1,455 (1,366) |
| 2026 | 206 (179) | 379 (355) | 507 (473) | 1,092 (1,007) |
| **Total** | **4,408 (4,155)** | **4,468 (4,227)** | **4,871 (4,601)** | **13,747 (12,983)** |

Caution on 2026: it is a partial/odd year in the held bank (Physics Main only 179,
vs 355–473 for the other subjects) — treat 2026 counts as incomplete coverage,
not as a real drop.

### 1.3 Chapter / topic fields

- Chapter: `chapter` (display name) + `chapter_id` (slug). Topic: `topic` (display
  name) + `topic_id` (slug). Broader grouping: `unit` (11 values in 2019–2026:
  Algebra 2,534 · Mechanics 2,081 · Organic Chemistry 1,514 · Inorganic Chemistry
  1,514 · Physical Chemistry 1,440 · Calculus 1,426 · Electricity 1,297 ·
  Modern Physics 660 · Coordinate Geometry 635 · Optics 370 · Trigonometry 276).
- **Topic coverage 2019–2026: 13,747 / 13,747 (100%) have a non-empty `topic`**
  (same for the full table: 19,216 / 19,216). Chapter is likewise never empty in range.
- Distinct topics in 2019–2026: **480** distinct topic names.
- **Distinct chapters in 2019–2026: 97 distinct chapter names; 98 distinct
  (subject, chapter) pairs** — `Vector Algebra` exists under both Mathematics and
  Physics. Per subject (subject, chapter) pairs: Chemistry 32 · Mathematics 34 ·
  Physics 32. Main-only: 90 distinct names / 91 pairs (Physics 28 · Chemistry 32 ·
  Mathematics 31). Full table (all years): 98 distinct chapter names.
- **Comparison with the UPO claim of 88 chapters:** the staged bank's own taxonomy
  is wider — 97 names / 98 subject-chapter pairs in 2019–2026 (91 pairs Main-only).
  The syllabus-analysis taxonomy (§2) is narrower still: 85 chapters. Three
  different chapter taxonomies are in play; none of them is 88 except the UPO
  bank's own catalogue (§3).

### 1.4 Type and difficulty (exact values, 2019–2026)

- `type`: only two values — `mcq` 10,149 · `integer` 3,598. (The raw SpidR
  chapter-meta uses richer names — `singleCorrect`, `Numerical`, etc. — the staged
  DB normalised them to these two.)
- `difficulty`: `medium` 8,255 · `easy` 4,568 · `hard` 924.

### 1.5 isMustDo — not in the DB; where it is held

- In the staged DB: **0 questions carry any must-do marker** — the column does not
  exist, and no value containing "must" appears in `chapter`, `topic`, `type`,
  `difficulty`, `gap_flags`, `lint_flags` or `stem_text`.
- The flag exists in the **raw chapter-meta index files** (`raw/meta/*.json`,
  jee_main + jee_advanced), where each question record has exactly 20 fields:
  `id, qIndex, type, difficulty, difficultyTagged, year, paperTitle, topic,
  isMustDo, isOutOfSyllabus, rfCount, tags, isLocked, preview, hasDiagram,
  hasVideoSolution, videoTimestamp, setName, levelName, approximateTimeRequired`.
  Measured from those files: **2,237 must-do of 20,549 indexed JEE questions**
  (FULL-DOWNLOAD.md quotes 2,237 of 23,031 — its denominator also includes the
  2,482 non-JEE records in `raw/meta_all/`, which carry no must-do flags).
  **Restricted to 2019–2026 in the same meta files: 1,853 must-do of 14,740 indexed.**
  Note the meta index (14,740 in range) is larger than the staged DB (13,747 in
  range) — they are different cuts; do not mix denominators.
- `rfCount` (repeat-frequency count) is also present per question in the same
  chapter-meta records — the held per-question RF signal. It was **not** carried
  into the staged DB either.

### 1.6 Sample rows (2019–2026; stem zlib-decompressed, first 120 chars)

| qid | year | subject | chapter | topic | type | difficulty | stem (first 120 chars) |
|---|---|---|---|---|---|---|---|
| `0IyyWxNjhEp6Ibjt9FEi3` | 2019 | chemistry | Environmental Chemistry | Environmental Pollution | mcq | easy | Which is wrong with respect to our responsiblity as a human being to protect our environment? |
| `0SqfYkLMHfhb6iOnRu3rsa0w2w9jx53m6jc` | 2019 | chemistry | Solid State | Crystal Structure of Solids | mcq | medium | An element has a face-centred cubic (fcc) structure with a cell edge of $a$. The distance between the centres of two nea… |
| `0T30OIGXiLWPby3zBj4re` | 2019 | chemistry | Alcohols, Phenols and Ethers | Properties, Preparation and Uses of Alcohols | mcq | easy | The major product of the following reaction is : ${\rm{C}}{{\rm{H}}_3}{\rm{CH = CHC}}{{\rm{O}}_2}{\rm{CH_3 }}\buildrel {… |
| `112D08xk36Z0pDGTIn1kjljss4b` | 2019 | chemistry | Basics of Organic Chemistry | Isomerism | integer | medium | Total number of isomers, considering both structural and stereoisomers of cyclic ethers with the molecular formula $C_{4… |
| `133K4VCn7QfsukBrIHsVK` | 2019 | chemistry | Biomolecules | Proteins and Enzymes | mcq | medium | The peptide that gives positive ceric ammonium nitrate and carbylamine tests is : |

---

## 2. Syllabus analysis — `raw/syllabus_analysis.json`

### 2.1 Structure

- Top level: a dict with exactly 3 keys — `Physics`, `Chemistry`, `Mathematics` —
  each a list of chapter objects: **Physics 31 · Chemistry 25 · Mathematics 29 =
  85 chapters** (JEE Main view only; no Advanced dataset exists in the source bundle).
- Per-chapter fields: `id · name · subject · unit · classLevel (11/12) ·
  priorityRank · priorityTier · isHighYield · pdfStats{y2024,y2025,y2026,total} ·
  weightageMarks · exactAvgMarks · questionCount · shiftStats{avgQ, p10Q, p90Q,
  maxQ, shiftAppearancePct, recentTotalQ, easy24_26, mod24_26, tough24_26,
  num24_26} · priorityTopics[] · subtopics[] (list of strings) · analysis{...}`.
- `analysis` fields: `kpis[] {value,label} · verdict (text) · yearByYear[]
  {year, qs, easy, mod, tough, num} (2019–2026 + Total) · howAsked[] {format,
  allYears, recent} · howAskedNote · bookletTopics[] {topic, allYears, recent,
  difficulty} · topicsNote · howNtaAsks[] (strings) · repeatedIdeas[] ·
  repeatedIdeasNote · whereStudentsLoseMarks[] · howToPrepare[] ·
  supplementalName / supplementalVerdict / supplementalYearByYear` (present for
  only 3 chapters, as published).
- Cross-check from SYLLABUS-DEEP-MAP.md: the analysis counts questions for
  2019–2026 only and its year-by-year totals sum to **12,868** (Physics 4,467 ·
  Chemistry 4,010 · Mathematics 4,391) — a fourth, independent cut of roughly the
  same pool (held DB Main-only in range is 12,983; close, not identical).

### 2.2 The 618 "Most Repeated Ideas" — how they are represented

- Field: **`analysis.repeatedIdeas[]`** on each chapter object.
- Every one of the 618 entries has exactly the same shape:
  `{idea: string, times: int, years: string}` — a short human-written concept
  label, how many times it recurred, and a free-text year list. There is **no
  topic id, no question id, and no cluster id** — the mapping to the rest of the
  data is only through the chapter object that contains the entry (and, loosely,
  the chapter's topics by name).
- Totals: **618 entries** across 85 chapters — Physics 246 (31 chapters) ·
  Chemistry 197 (25) · Mathematics 175 (29).
- A companion free-text field, `analysis.repeatedIdeasNote` (present 82/85
  chapters), names further returning ideas in prose that are NOT in the
  structured list — so the structured 618 understate the full repeated-idea text.
- Topic priority is a separate, structured field: `priorityTopics[]` =
  `{stars (1–3), name, y2024, y2025, y2026, total, removedIn2024}` — **301 topics**
  across 85 chapters (Physics 108 · Chemistry 107 · Mathematics 86), covering
  2024–2026 only.

Five example entries, verbatim, with their chapter (all from the first chapter
in the file):

1. Chapter **Ray Optics** (Physics): `{"idea": "Lens in a liquid: new focal length or power", "times": 11, "years": "2019–2026, every year"}`
2. Chapter **Ray Optics** (Physics): `{"idea": "Lens maker's formula in air: f, R or μ", "times": 10, "years": "2019, 20, 21, 24, 25, 26"}`
3. Chapter **Ray Optics** (Physics): `{"idea": "Image by refraction at one spherical surface", "times": 8, "years": "2021, 23, 24, 25"}`
4. Chapter **Ray Optics** (Physics): `{"idea": "Apparent depth and normal shift", "times": 8, "years": "2020, 21, 23, 24, 25"}`
5. Chapter **Ray Optics** (Physics): `{"idea": "Image through two or more separated lenses", "times": 7, "years": "2019, 21, 23, 24, 26"}`

### 2.3 What SYLLABUS-DEEP-MAP.md says about repeated ideas / topic priority

- The dataset ships inside SpidR's own site JS bundle (one data object,
  `var xc = {...}`, 460 KB), not via an API; capturing the bundle captures the
  page exactly. Captured from the bundle copy dated 2026-12-07; a live refresh
  diff is still owed.
- "Most repeated ideas" block = `analysis.repeatedIdeas[]` {idea, times, years},
  **618 entries / 85 chapters**, plus `repeatedIdeasNote` (82/85 chapters).
- Topic priority checklist (2024–2026) = `priorityTopics[]` {stars 1–3, name,
  y2024, y2025, y2026, total, removedIn2024} — **301 topics / 85 chapters**.
- The syllabus taxonomy (85 chapters: Physics 31 in 7 units, Chemistry 25 in 3,
  Mathematics 29 in 5) is SpidR's own and differs from the practice catalogue's
  names/groupings (e.g. catalogue "Geometrical Optics" ↔ syllabus "Ray Optics";
  catalogue splits "Chemical Kinetics and Nuclear Chemistry" where the syllabus
  has "Chemical Kinetics"). Chapters are ranked within subject by `priorityRank`,
  with `priorityTier` and `isHighYield`.
- Blocks at 82–84/85 coverage (notes, howToPrepare, whereStudentsLoseMarks) are
  absent in SpidR's own source data for those chapters — not a capture gap.

---

## 3. The UPO bank (`komplesun_upo`) — published numbers, verified from held files

### 3.1 What FULL-DOWNLOAD.md and INVENTORY.md contain

- **INVENTORY.md contains no UPO numbers at all** (no mention of komplesun, UPO,
  12,150, 4,019 or 8,131). It only establishes that `raw/catalogs.json` holds
  per-chapter summaries for 68 catalogue banks and that the chapter-meta endpoint
  shape is known for all of them.
- **FULL-DOWNLOAD.md §1** is the source: UPO was **not downloaded** (0 of 12,150
  fetched; it was first in the queue when downloads stopped).
  Its published description, quoted verbatim there from SpidR's own catalogue:

  > Badge: "88 Chapters • 12,150 Qs"
  > Description: **"4,019 Unique PYQs + 8,131 Repeated Cluster Qs across PCM
  > (2019–2026) with toggle."**

  Catalogue counts given there: Physics 34 chapters / 4,615 · Chemistry 23 /
  3,550 · Mathematics 31 / 3,985 · **Total 88 chapters / 12,150 questions**.
  FULL-DOWNLOAD.md also notes: the standard chapter-meta record (20 fields, §1.5)
  contains **no unique/cluster marker**, so how the toggle is encoded per question
  was unconfirmed at that point — it guessed `rfCount` might be involved.

### 3.2 Verification against the held catalogue (`raw/banks.json` + `raw/catalogs.json`)

Both published artefacts are held verbatim and the numbers check out exactly:

- `raw/banks.json`: bank `komplesun_upo`, name "Komplesun UPO (Unique PYQs Only)",
  category "Curated High-Yield PYQs", badge `88 Chapters • 12,150 Qs`,
  description `4,019 Unique PYQs + 8,131 Repeated Cluster Qs across PCM
  (2019–2026) with toggle.` — matches FULL-DOWNLOAD.md word for word.
- `raw/catalogs.json` → `data.komplesun_upo` (per-chapter catalogue, held in full):
  summing `totalQuestions` reproduces **Physics 4,615 (34 chapters) · Chemistry
  3,550 (23) · Mathematics 3,985 (31) · Total 12,150 (88 chapters)** exactly.
  Per-subject year counts (from each chapter's `yearCounts`, 2019–2026 only):
  Physics 428/391/707/576/615/860/512/526 · Chemistry 334/291/549/438/410/627/454/447 ·
  Mathematics 349/315/586/505/499/791/463/477 (2019→2026); each subject's years
  sum to its total.
- **How the unique/cluster split is encoded in the held catalogue — this answers
  FULL-DOWNLOAD.md's open question:** in the UPO catalogue, each chapter's
  `topics[]` list contains **only** entries named `Unique PYQs` and
  `Repeat Cluster CL-1`, `CL-2`, … (one topic per cluster). Summing them:
  **Unique PYQs = 4,019** (Physics 1,368 · Chemistry 1,191 · Mathematics 1,460)
  and **Repeat Cluster = 8,131** (Physics 3,247 · Chemistry 2,359 · Mathematics
  2,525) — exactly the published split, per subject and in total, with no other
  topic names present.
- **Striking regularity:** in **all 88 UPO chapters**, the chapter's
  `mustDoCount` in the catalogue **equals** its `Unique PYQs` topic count
  (subject sums: Physics 1,368 · Chemistry 1,191 · Mathematics 1,460 = 4,019).
  That is consistent with the unique representatives being the questions flagged
  `isMustDo` inside the UPO bank — but it is an observed equality in the
  catalogue, **not** a confirmed per-question marker: the UPO chapter-meta itself
  was never fetched, so this remains a hypothesis to verify if the meta lands.

### 3.3 The original: Competishun's UPO (reference data supplied for this job)

UPO is originally Competishun's teacher-built curation over **JEE Main only,
2019–2026** (Competishun's own published UPO page):

- **12,018 PYQs → 4,348 unique / 7,670 repeats.**
- Physics: 4,369 total / 1,527 unique · Chemistry: 3,781 total / 1,242 unique ·
  Mathematics: 3,868 total / 1,579 unique.
- Clusters are ranked by **Repeat Frequency (RF)** — cf. the `rfCount` field held
  per question in the regular banks' chapter-meta (§1.5).

SpidR's mirror (`komplesun_upo`) reads **4,019 unique + 8,131 cluster over
12,150 total** — a slightly different pool (Main + possibly some Advanced):
+132 questions vs Competishun's pool, but −329 unique / +461 cluster. The two
published bands therefore do **not** agree with each other; a derived clustering
should be sanity-checked against both, not forced to either.

### 3.4 Held pools vs both published bands (measured, no forcing)

| Pool (held, measured) | Physics | Chemistry | Mathematics | Total |
|---|---|---|---|---|
| Staged DB, Main only, 2019–2026 | 4,155 | 4,227 | 4,601 | **12,983** |
| Staged DB, Main + Advanced, 2019–2026 | 4,408 | 4,468 | 4,871 | **13,747** |
| Competishun published pool (Main only) | 4,369 | 3,781 | 3,868 | **12,018** |
| SpidR UPO published pool | 4,615 | 3,550 | 3,985 | **12,150** |

- Held Main-only (12,983) is **965 above** Competishun's 12,018 pool; held
  Main+Advanced (13,747) is **1,597 above** SpidR's 12,150 pool. Neither held cut
  reproduces either published pool — the held bank is a superset cut (full paper
  coverage incl. the partial 2026 year), so a derived unique/cluster set built
  from it should be expected to land **above** both published totals unless the
  pool is first restricted (e.g. exact paper set / dropping 2026).
- Per-subject pattern also differs: the held bank is Mathematics-heaviest, while
  both published UPO pools are Physics-heaviest — another sign the pools are not
  the same cut. Reported as measured; no match is claimed.

---

## Bottom line for the derived-Unique-PYQs job

1. The staged DB gives a clean derivation pool — 12,983 Main-only (or 13,747
   Main+Advanced) questions for 2019–2026, 100% chapter+topic tagged, with
   `type` (mcq/integer) and `difficulty` — but it carries **no** must-do, unique,
   cluster or RF field; those signals live only in the raw chapter-meta
   (`isMustDo`, `rfCount`) and in the syllabus/catalogue data.
2. The 618 `repeatedIdeas` entries are chapter-level human labels
   {idea, times, years} with no question linkage — usable as a validation /
   naming layer for derived clusters, not as cluster membership.
3. The UPO catalogue's `Unique PYQs` vs `Repeat Cluster CL-n` topic split is held
   in full at chapter level (counts only, no question ids), and its per-chapter
   `mustDoCount` == Unique count in 88/88 chapters is the strongest held hint
   for how SpidR marks the unique representatives.
