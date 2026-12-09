# build_labels.py — Code Walkthrough

A stage-by-stage guide to `code/build_labels.py`, the script that derives
jeerag's Unique/Repeat PYQ labels from the local question bank. After reading
this file you should be able to find, understand, and change any part of the
script.

The script is fully deterministic and offline: no network calls, no
randomness, no timestamps in the output. Rerunning it on the same inputs
produces the same `labels.json`.

---

## How to rerun it

```bash
cd ~/workspace/project-knowledge/code
python3 build_labels.py
```

- **Reads** (all local, absolute paths built from `Path.home()`):
  - `~/workspace/spidr-pyq-import/merge/staging/data/index.db` — the staged
    bank database, table `questions`.
  - `~/workspace/spidr-pyq-import/raw/meta/*.json` — 173 chapter-meta files.
  - `~/workspace/spidr-pyq-import/raw/syllabus_analysis.json` — per-chapter
    repeated-ideas analysis (validation only).
- **Writes**: `labels.json` **in the same folder as the script**
  (`OUT_PATH = HERE / "labels.json"`, where `HERE` is the script's own
  directory). To write somewhere else, change `OUT_PATH`.
- **Prints**: one JSON stats block to stdout (per-pool summaries, threshold
  sensitivity, join coverage, linkage results). The numbers in
  `study/STUDY.md` come from this block.
- **Dependencies**: Python 3 standard library only (`collections`, `json`,
  `math`, `re`, `sqlite3`, `sys`, `zlib`, `pathlib`).

---

## Configuration (top of file)

| Name | Value | Meaning |
|---|---|---|
| `DB_PATH` | `~/workspace/spidr-pyq-import/merge/staging/data/index.db` | Bank database |
| `META_DIR` | `~/workspace/spidr-pyq-import/raw/meta` | Chapter-meta folder |
| `SYLLABUS_PATH` | `~/workspace/spidr-pyq-import/raw/syllabus_analysis.json` | Ideas file (validation only) |
| `OUT_PATH` | `labels.json` next to the script | Output |
| `THRESHOLD` | `0.30` | Minimum cosine similarity to join a cluster (Stage 4) |
| `YEAR_MIN, YEAR_MAX` | `2019, 2026` | Pool year window |
| `STOP` | 87 words | English stopword set removed during cleaning (Stage 2) |

`THRESHOLD` is the single biggest lever in the whole method: at 0.25 the
Main+Advanced pool yields 4,104 unique labels; at 0.50 it yields 8,729
(shipped value 0.30 → 5,036). See the sensitivity table in `study/STUDY.md` §6.

---

## Stage 1 — Loading the pool and the join

**Functions:** `load_pool()`, `decompress(blob)`, `load_meta()`.
Driven from the top of `main()`.

### The pool — `load_pool()`

Runs one SQL query against the `questions` table:

```sql
SELECT qid, exam, year, subject, chapter, topic, chapter_id, topic_id,
       stem_text
FROM questions
WHERE year BETWEEN 2019 AND 2026
  AND exam IN ('jee-main', 'jee-advanced')
```

Each row becomes a plain dict with keys `qid, exam, year, subject, chapter,
topic, chapter_id, topic_id, stem`. This filtered set — 13,747 questions —
is **the pool**; everything downstream works on it.

The `stem_text` column is stored zlib-compressed, so `decompress()` unwraps
it: if the value is bytes, try `zlib.decompress` and decode as UTF-8; if
decompression fails, decode the raw bytes with replacement characters; if it
is not bytes at all, stringify it. This never raises, so one bad blob cannot
kill the run.

After loading, the pool is sorted by `qid` (`pool.sort(key=lambda d:
d["qid"])`). **Why:** a fixed base order is the first of several choices that
make the whole pipeline reproducible run-to-run.

### The meta — `load_meta()`

Reads every `*.json` file in `META_DIR` in sorted filename order. Each file
has a `questions` list; every record is stored into one dict keyed by the
record's `id` field: `meta[rec["id"]] = rec`. Returns `{qid: record}` —
20,549 records in total.

### The join

There is no explicit join step: the join key is that **a meta record's `id`
is the same value as a DB row's `qid`**. Later stages look flags up with
`meta.get(d["qid"], {})`, so a missing record simply means "no flags".

`main()` measures the join before doing anything else:

- `joined` — pool rows whose `qid` exists in `meta` (13,747 of 13,747).
- `mustdo_in_pool` — pool rows whose meta record has a truthy `isMustDo`
  (1,575).
- `rfcount_nonnull` — meta records (across all 20,549) whose `rfCount` is
  not null. This is **0**: `rfCount` is empty in every held record, so the
  script deliberately never uses it. The derived repeat frequency is the
  cluster size instead (Stage 5).

**To change the pool** (years, exams): edit the SQL in `load_pool()` and
`YEAR_MIN`/`YEAR_MAX`. Note `main()` also builds a Main-only subset later by
filtering the loaded pool on `exam == "jee-main"`, so widening the SQL widens
both runs.

---

## Stage 2 — Text cleaning

**Function:** `tokens(text)`. Called for every stem in Stage 3, and again on
idea strings in Stage 6.

```python
def tokens(text):
    t = text.lower()
    t = re.sub(r"\\[a-zA-Z]+", " ", t)        # LaTeX commands
    t = re.sub(r"[^a-z]+", " ", t)            # digits + punctuation dropped
    return [w for w in t.split() if len(w) >= 2 and w not in STOP]
```

Step by step:

1. **Lowercase** everything, so `Force` and `force` are the same token.
2. **Strip LaTeX commands** — any backslash followed by letters (`\frac`,
   `\alpha`, `\sum`) becomes a space. The command names are markup, not
   content.
3. **Drop digits and punctuation** — `[^a-z]+` → space. This is the most
   consequential cleaning choice: **the same problem with different numbers
   is the classic JEE repeat**, so numbers must not separate two askings of
   one idea. A side effect is that anything written purely as symbols or
   figures leaves few or no tokens.
4. **Filter** — keep only tokens of length ≥ 2 that are not in `STOP` (the
   fixed 87-word English stopword list at the top of the file: *the, of, is,
   which, …*). Single letters (mostly variable names) and filler words carry
   no concept signal.

Returns a list of word tokens, with repetitions preserved — repetition
counts matter in Stage 3.

**To change cleaning:** edit the two regexes or the `STOP` set. Any change
here changes every fingerprint and therefore every cluster; expect the
unique count to move.

---

## Stage 3 — TF-IDF fingerprinting

**Function:** `build_vectors(pool)`. Runs once over the whole pool, before
any clustering. Attaches two new keys to every pool dict: `d["toks"]` (the
token list from Stage 2) and `d["vec"]` (the fingerprint — a sparse dict of
`{word: weight}`).

How the fingerprint is built:

1. **Document frequency** — for each question, count each distinct token
   once into `df` (a `collections.Counter`). `df[w]` = number of pool
   questions containing word `w`.
2. **IDF per word** — `idf[w] = ln((N + 1) / (df[w] + 1)) + 1`, where
   `N = len(pool)` (13,747). Words appearing in many questions get a weight
   near 1; rare words get more. The `+1`s keep the value smooth and defined
   for every word.
3. **TF-IDF per question** — for each token with raw count `c` in the
   question, weight = `(1 + ln c) × idf[w]`. The `1 + ln c` is *sublinear*
   term frequency: a word repeated five times counts more than once, but
   far less than five times — repetition inside one stem is mostly emphasis,
   not meaning.
4. **L2-normalise** — divide every weight by the vector's length
   (`sqrt(sum of squares)`, falling back to 1.0 for an empty vector). After
   this, comparing two questions is a plain cosine similarity regardless of
   stem length.

**Helper:** `cosine(a, b)` computes the cosine between two sparse vector
dicts by iterating over the smaller one and summing `x * b.get(w, 0.0)`.
Because all vectors are L2-normalised, this dot product *is* the cosine.

**Why TF-IDF:** it makes shared *distinctive* words count heavily and shared
*common* words count lightly, using only the pool itself — no external
model, no embeddings, nothing to download.

**To change fingerprinting:** the IDF formula and the sublinear TF are both
inside `build_vectors()`. Switching to raw counts, for example, is a one-line
change to the `vec = {...}` comprehension.

---

## Stage 4 — Leader clustering at threshold 0.30

**Function:** `cluster_pool(pool)`. Returns a flat list of clusters, where
each cluster is a list of pool-row dicts.

### Step 1: primary grouping

Questions are bucketed by `(subject, chapter, topic)` — the bank's own
taxonomy — into a `collections.defaultdict(list)`. This yields 511 groups
in the Main+Advanced pool. **Clusters never cross a group boundary**: the
taxonomy is a hard ceiling, and text similarity only *splits* a group, never
merges across groups.

### Step 2: greedy leader clustering inside each group

Groups are processed in sorted key order. Inside a group, members are
sorted by `(year, qid)` — earliest year first. The script then walks the
members one at a time, maintaining a list `centroids` of
`(sum_vec, [members])` pairs, one per cluster started so far:

For each question `d`:

1. Compare `d["vec"]` against **every existing cluster centroid** and keep
   the best match (`best_i`, `best_sim`). The centroid is stored as the
   *sum* of its member vectors, so the cosine is computed as
   `cosine(d["vec"], cvec) / norm(cvec)` — dividing by the sum-vector's
   length normalises it on the fly.
2. **If** the best similarity is `>= THRESHOLD` (0.30): the question joins
   that cluster — its vector is added into the cluster's `sum_vec`
   (`cvec[w] = cvec.get(w, 0.0) + x` for each word) and the row is appended
   to the member list. The centroid therefore *moves* as members join; later
   questions are compared against the cluster as it now stands.
3. **Else**: the question starts a new cluster — a copy of its own vector
   becomes the new `sum_vec`, with itself as the only member.

This is "leader" clustering: the first question of a cluster is its seed,
and membership is decided against the running centre, one pass, no
revisiting. It is O(questions × clusters-in-group), which is why the
taxonomy pre-grouping matters — comparisons only happen inside a topic.

**Why this design:** one pass, no parameters beyond the threshold, and —
because group order, member order, and tie handling are all fixed — exactly
reproducible. The known cost is order sensitivity: a borderline question
joins the first cluster that is good enough *at the moment it is visited*,
not a globally optimal grouping (see `study/STUDY.md` §7).

**To change clustering behaviour:**
- Looser/tighter clusters → change `THRESHOLD` (top of file). `main()` also
  re-runs this function at 0.25 / 0.35 / 0.40 / 0.50 for the sensitivity
  stats, temporarily mutating the module-global `THRESHOLD` and restoring it
  afterwards.
- Different visit order → change the `sorted(groups[key], key=...)` line.
- Compare against the seed question only, instead of the running centroid →
  change what is stored in `centroids` and how `sim` is computed.

### The no-splitting comparison — `topic_only_clusters(pool)`

A ten-line alternative used only for comparison stats: each
`(subject, chapter, topic)` group *is* one cluster, no text similarity at
all. It produces 511 "unique" labels for the whole pool — reported in the
study as a floor showing why text splitting is needed.

---

## Stage 5 — Picking the representative, and writing labels

**Functions:** `pick_representative(members, meta)`, `summarise(clusters,
pool)`. Label-writing happens inline in `main()`.

### `pick_representative` — one winner per cluster

Applied in strict order:

1. **Must-do preference** — `flagged = [d for d in members if
   meta.get(d["qid"], {}).get("isMustDo")]`. If any member is flagged, only
   flagged members are candidates. (In the shipped run, 1,218 of 5,036
   clusters contain a flagged member, and in all 1,218 the representative is
   flagged.)
2. **Single candidate shortcut** — if exactly one candidate remains, it wins
   immediately (this also covers every singleton cluster).
3. **Centrality** — otherwise each candidate is scored by `centrality(d)`:
   the mean cosine similarity between its vector and every *other* member of
   the cluster (all members, not just candidates). The most central question
   — the most typical asking of the idea — wins.
4. **Tie-breaks** — candidates are sorted by `(-centrality, year, qid)` and
   the first is taken: highest centrality, then earliest year, then smallest
   qid.

### Cluster ids and the label map

Back in `main()`:

1. Every cluster is paired with its representative (`decorated` list).
2. The list is sorted by `(subject, chapter, topic, representative year,
   representative qid)` so cluster numbering is stable and readable.
3. Clusters are numbered in that order: `CL-00001`, `CL-00002`, …
4. For every member, one entry is written into the `labels` dict:

```json
"<qid>": {
  "class": "derived_unique" | "derived_repeat",
  "cluster": "CL-00123",
  "cluster_size": 4
}
```

The representative gets `derived_unique`; everyone else `derived_repeat`.
**`cluster_size` is the derived repeat frequency** — how many times this
concept was asked in the pool window. (Recall from Stage 1 that the source
`rfCount` field was empty everywhere and is not used.)

### `summarise` — the counts

Given a cluster list and a pool, returns `{total, unique, repeat,
per_subject}` where `unique` = number of clusters, `repeat` = total −
unique, and per-subject uniques are counted by taking each cluster's first
member's subject (safe because clusters never mix subjects). `main()` calls
it four times: shipped method and topic-only method, each on the
Main+Advanced pool and on the Main-only subset (`main_pool`, built by
filtering the pool on `exam == "jee-main"` and re-running `cluster_pool` on
it — the identical pipeline, a different cut).

**To change representative rules:** all the logic is in
`pick_representative()`. Dropping the must-do preference, for example, is
deleting the `flagged`/`candidates` lines and scoring all members.

---

## Stage 6 — repeatedIdeas linkage (validation only)

**Functions:** `repeated_ideas_linkage(pool, clusters)`, `norm_name(name)`.

This stage **never changes any label**. It checks the derived clusters
against the 618 human-written "Most Repeated Ideas" in
`syllabus_analysis.json`, as supporting evidence for the study.

1. **Chapter matching** — the syllabus uses its own chapter names (85
   chapters), the bank uses different ones. `norm_name()` normalises both
   sides: lowercase, `&` → `and`, punctuation stripped, light singularisation
   (`ies` → `y`, trailing `s` dropped for longer words). Matching is then
   **exact** on the normalised name, per subject. There is deliberately no
   fuzzy matching: chapters that are split, merged, or renamed between the
   two taxonomies stay unmatched (44 of 85 match).
2. **Token pools** — for each cluster, the union of its members' Stage-2
   tokens is collected under `(subject, chapter)`.
3. **Linkage test** — for each idea in a matched chapter, tokenise the idea
   text (Stage 2's `tokens()`, keeping words of length ≥ 3). The idea is
   *linked* if at least 50% of its tokens appear together in at least one
   cluster's token pool in that chapter. Result on the shipped run: 247 of
   326 ideas in matched chapters linked (75.8%).

Returns a dict with chapter totals, the unmatched-chapter list, idea totals,
and the linkage rate; it lands in the stdout stats under
`repeatedIdeas_linkage`.

---

## Stage 7 — Output format

**Where:** `main()` assembles one dict and writes it to `OUT_PATH`
(`labels.json` beside the script) with `json.dump(..., indent=1,
sort_keys=True)`.

**Shape:**

```json
{
  "_meta": {
    "method": "<one-paragraph description of the pipeline, with the threshold interpolated>",
    "generated_from": ["<DB path>", "<meta dir>/*.json", "<syllabus path>"],
    "pool": {"exam": ["jee-main", "jee-advanced"], "years": [2019, 2026], "total": 13747},
    "threshold": 0.30,
    "counts": { "total": 13747, "unique": 5036, "repeat": 8711,
                "per_subject": { "...": {"unique": 0, "repeat": 0, "total": 0} } },
    "meta_join": {
      "key": "meta record id == DB qid",
      "pool_rows_joined": 13747,
      "pool_rows_total": 13747,
      "isMustDo_in_pool": 1575,
      "rfCount_nonnull_in_all_meta": 0
    }
  },
  "<qid>": {"class": "derived_unique", "cluster": "CL-00001", "cluster_size": 1},
  "<qid>": {"class": "derived_repeat", "cluster": "CL-00001", "cluster_size": 4}
}
```

- One top-level `"_meta"` key carries provenance: the method text, the exact
  input paths, the pool definition, the threshold, headline counts, and the
  join audit from Stage 1.
- Every other top-level key is a question id from the pool (13,747 entries),
  each mapping to exactly three fields: `class`, `cluster`, `cluster_size`
  (see Stage 5).
- `sort_keys=True` plus the deterministic pipeline means a rerun on unchanged
  inputs produces a byte-identical file.

**Stdout:** the stats JSON (both pools × both granularities, threshold
sensitivity `{0.25: 4104, 0.30: 5036, 0.35: 6046, 0.40: 6967, 0.50: 8729}`,
join coverage, must-do counts, linkage block, `labels_written`). Nothing
else is printed; errors surface as normal Python tracebacks.

---

## Modification quick reference

| I want to… | Change |
|---|---|
| Widen/narrow the year or exam window | SQL + `YEAR_MIN`/`YEAR_MAX` in `load_pool()` |
| Looser or tighter clusters | `THRESHOLD` (top of file) |
| Keep numbers in the text comparison | The `[^a-z]+` regex in `tokens()` |
| Add/remove stopwords | The `STOP` set (top of file) |
| Change the weighting maths | The `idf` / `vec` lines in `build_vectors()` |
| Let clusters cross topic boundaries | The grouping key in `cluster_pool()` (large effect — comparisons become pool-wide) |
| Drop or reorder the must-do preference | `pick_representative()` |
| Write output elsewhere | `OUT_PATH` (top of file) |
| Skip the comparison runs | The Main-only / topic-only / sensitivity blocks in `main()` (labels are written from the first block only) |
