# labels.json — Data Profile

A factual profile of `data/labels.json`, the per-question label map produced
by `code/build_labels.py`. All numbers below were computed directly from the
file; per-subject figures and chapter/topic names were verified by joining
the question ids to the staged bank database
(`spidr-pyq-import/merge/staging/data/index.db`, table `questions`).

## File structure

- One JSON object, 1.37 MB.
- **13,748 top-level keys** = **13,747 question records** + **1 metadata
  record** under the key `_meta`.
- Each question record is keyed by the question's id (`qid` — the same id
  the bank database uses; the join matched 13,747 of 13,747, none missing).

### The `_meta` record

Fields: `pool`, `method`, `threshold` (0.3), `generated_from` (the three
input sources), `meta_join` (join statistics), and `counts` (per-subject and
total unique/repeat counts, which agree with the computed counts below).

### Per-question record fields

Every one of the 13,747 question records has exactly the same three fields:

| Field | Values | Meaning |
|---|---|---|
| `class` | `derived_unique` or `derived_repeat` | The representative of a cluster is `derived_unique`; every other member is `derived_repeat` |
| `cluster` | `CL-00001`-style id | The concept cluster this question belongs to |
| `cluster_size` | integer ≥ 1 | Number of questions in that cluster (the derived repeat frequency) |

The file holds no question text, subject, chapter, or options — those live
in the bank database and are joined by id when needed.

### Two real example records

A cluster representative (a singleton cluster — an idea asked once):

```json
"01alN6iufAWi8etiNE1kmks3t98": {
  "class": "derived_unique",
  "cluster": "CL-04338",
  "cluster_size": 1
}
```

A repeat inside a large cluster:

```json
"00UBMw9xgFLk3qTNH0S2d": {
  "class": "derived_repeat",
  "cluster": "CL-02816",
  "cluster_size": 48
}
```

## Totals

Pool: 13,747 questions — JEE Main 12,983 + JEE Advanced 764; years
2019–2026 (2019: 1,468 · 2020: 1,273 · 2021: 2,395 · 2022: 2,029 ·
2023: 2,184 · 2024: 1,851 · 2025: 1,455 · 2026: 1,092).

| Subject | Total | derived_unique | derived_repeat | Unique % |
|---|---:|---:|---:|---:|
| Physics | 4,408 | 1,537 | 2,871 | 34.9% |
| Chemistry | 4,468 | 2,268 | 2,200 | 50.8% |
| Mathematics | 4,871 | 1,231 | 3,640 | 25.3% |
| **Total** | **13,747** | **5,036** | **8,711** | **36.6%** |

## Clusters

- **5,036 clusters** — exactly one per `derived_unique` record. Every
  cluster has exactly one representative (verified: 5,036 clusters × 1
  unique each, no exceptions).
- Every cluster sits inside exactly one (subject, chapter, topic) group —
  0 clusters span two groups, matching the method (clustering happens
  within a topic group only).
- The `cluster_size` field agrees with the actual member count for all
  13,747 records (0 mismatches).

### Cluster-size distribution

| Cluster size | Number of clusters |
|---:|---:|
| 1 (singleton) | 3,241 |
| 2 | 730 |
| 3 | 289 |
| 4–5 | 297 |
| 6–10 | 268 |
| 11–25 | 158 |
| 26–50 | 40 |
| 51+ | 13 |
| **Total** | **5,036** |

- Singletons: **3,241 of 5,036 clusters (64.4%)** — ideas asked only once
  in 2019–2026.
- Multi-question clusters: 1,795.
- Median cluster size: **1** overall; **3** among multi-question clusters.
- Mean cluster size: 2.73.
- Largest cluster: **103 questions**.

### The 10 largest clusters

| Cluster | Size | Subject | Chapter | Topic |
|---|---:|---|---|---|
| CL-02387 | 103 | Mathematics | Area Under The Curves | Area Bounded Between The Curves |
| CL-02943 | 100 | Mathematics | Matrices and Determinants | Solutions of System of Linear Equations in Two or Three Variables using Determinants and Matrices |
| CL-02604 | 96 | Mathematics | Definite Integration | Properties of Definite Integration |
| CL-02624 | 84 | Mathematics | Differential Equations | Solution of Differential Equations by Method of Separation Variables and Homogeneous |
| CL-02615 | 81 | Mathematics | Differential Equations | Linear Differential Equations |
| CL-03952 | 80 | Physics | Electromagnetic Waves | Displacement Current and Properties of EM Waves |
| CL-03498 | 75 | Mathematics | Vector Algebra | Vector or Cross Product of Two Vectors and Its Applications |
| CL-02300 | 71 | Mathematics | 3D Geometry | Lines in Space |
| CL-04057 | 65 | Physics | Geometrical Optics | Lenses |
| CL-03328 | 60 | Mathematics | Statistics | Calculation of Standard Deviation, Variance and Mean Deviation of Grouped and Ungrouped Data |

8 of the 10 largest clusters are Mathematics — consistent with the method
note in `study/STUDY.md` that Maths' small formula vocabulary makes
different questions look word-similar and merge into bigger clusters.

## Cross-check against study/STUDY.md §4

Every published number in STUDY.md §4 was recomputed from `labels.json`
(subject splits via the database join) and **all of them match**:

- Total 13,747 · unique 5,036 · repeat 8,711 · 36.6% unique — match.
- Per-subject totals and splits (Physics 4,408/1,537/2,871; Chemistry
  4,468/2,268/2,200; Mathematics 4,871/1,231/3,640) — match.
- 5,036 clusters · 3,241 singletons (64%) · median multi-question cluster
  size 3 · largest cluster 103 — match.

One structural note, not a mismatch: a raw count of the file's top-level
keys gives 13,748, because the file also carries the `_meta` record
described above. The question-record count is 13,747, as published.
