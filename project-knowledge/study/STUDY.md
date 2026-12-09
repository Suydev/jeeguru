# Derived Unique PYQs — method, counts, and how they compare

**What this is, in plain words.** A "Unique PYQs" view groups every exam
question into a *concept cluster* — a group of questions that are really the
same idea asked again with small changes. One question per cluster is the
"unique" one you must practise; the rest are repeats. This job **derives**
those labels from data we already hold on this machine. No network was used.
The labels are named `derived_unique` / `derived_repeat` — they are our
machine derivation.

**Files:** `labels.json` (the shippable per-question map), `build_labels.py`
(the exact script that made it — rerun it and you get the same file),
this study.

---

## 1. Inputs

| Input | What we took from it |
|---|---|
| Staged bank DB `spidr-pyq-import/merge/staging/data/index.db` | The questions themselves: subject, chapter, topic, year, exam, and the question text (stored squeezed/zlib-compressed; the script un-squeezes it). |
| Raw chapter-meta `spidr-pyq-import/raw/meta/*.json` (173 files, 20,549 records) | The `isMustDo` flag per question — used only to pick cluster representatives (see §3). |
| `spidr-pyq-import/raw/syllabus_analysis.json` | The 618 human-written "Most Repeated Ideas" per chapter — used only as a check on our clusters (see §5), never to build them. |

**The join.** Meta records carry an `id`; the DB carries a `qid`. They are the
same key: **13,747 of 13,747 pool questions joined (100%)**, and the exam
(Main/Advanced) agrees on every joined record. Two cautions:

- `rfCount` (repeat frequency) sounds useful but is **empty in every one of
  the 20,549 held meta records** — it carries no signal, so we did not use it.
  Our cluster size *is* our derived repeat frequency.
- The meta files index 14,740 questions in 2019–2026, the DB pool has 13,747 —
  different cuts of the bank. Every number below states which cut it uses.

**The pool.** JEE Main + Advanced, years 2019–2026, Physics + Chemistry +
Maths = **13,747 questions**. The Main-only subset (**12,983**) was run
through the identical pipeline separately, for the Competishun comparison.

---

## 2. How clusters were made

1. **Start from the bank's own filing system.** Questions are first grouped by
   (subject, chapter, topic) — e.g. Physics → Rotational Motion → Moment of
   Inertia. That gives 511 groups. A topic is *not* one concept, though: one
   topic can hold several different ideas, so grouping stops here only in the
   "no-splitting" comparison in §4.
2. **Compare the actual question texts inside each topic.** Each question's
   text is cleaned (LaTeX/math markup stripped, **numbers removed** — the same
   problem with different numbers is the classic repeat — common filler words
   removed) and turned into a TF-IDF word fingerprint. Questions are then
   walked through in a fixed order (earliest year first, then question id);
   each question joins the existing cluster whose centre it resembles most,
   if the resemblance (cosine similarity) is at least **0.30**; otherwise it
   starts a new cluster. This is a standard "leader clustering" method —
   simple, and it produces exactly the same answer every run.
3. **One representative per cluster** becomes `derived_unique` (§3); every
   other member becomes `derived_repeat`, tagged with its cluster id and the
   cluster's size.

Why 0.30? It is a moderate, round threshold chosen for "same concept, reworded
or renumbered" — and the sensitivity table in §6 shows exactly what other
choices would have given, so the choice is not hidden. It was **not** tuned
decimal-by-decimal to hit the published numbers.

---

## 3. Picking the representative (the "unique" question)

Deterministic rule, applied in this order:

1. If any question in the cluster is flagged `isMustDo` in the held meta,
   only flagged questions can be the representative.
2. Among the candidates, the most "central" question wins — the one whose
   text is on average most similar to the rest of the cluster (the most
   typical asking of that idea).
3. Ties: earliest year, then smallest question id.

Result: 1,218 of our 5,036 clusters contain at least one `isMustDo` question,
and in all 1,218 cases that flagged question is the representative.

---

## 4. The counts

### Shipped method (topic grouping + text-similarity splitting, threshold 0.30)

| Pool | Subject | Total | Derived unique | Derived repeat | Unique % |
|---|---|---:|---:|---:|---:|
| **Main + Advanced** | Physics | 4,408 | 1,537 | 2,871 | 34.9% |
| | Chemistry | 4,468 | 2,268 | 2,200 | 50.8% |
| | Mathematics | 4,871 | 1,231 | 3,640 | 25.3% |
| | **Total** | **13,747** | **5,036** | **8,711** | **36.6%** |
| Main only | Physics | 4,155 | 1,422 | 2,733 | 34.2% |
| | Chemistry | 4,227 | 2,147 | 2,080 | 50.8% |
| | Mathematics | 4,601 | 1,139 | 3,462 | 24.8% |
| | **Total** | **12,983** | **4,708** | **8,275** | **36.3%** |

### Alternative granularity: pure (subject, chapter, topic), NO text splitting

| Pool | Physics | Chemistry | Mathematics | Total unique | Repeat |
|---|---:|---:|---:|---:|---:|
| Main + Advanced (13,747) | 146 | 165 | 200 | **511** | 13,236 |
| Main only (12,983) | 131 | 163 | 192 | **486** | 12,497 |

Pure topic grouping says there are only ~511 "concepts" in eight years of
JEE — a unique share of 3.7%, roughly **ten times lower** than both published
UPO bands (~33–36%). A topic plainly holds many distinct concepts (one topic
group here holds up to 75 questions). That is why the shipped method splits
topics by question text, and why the topic-only view is reported just as a
floor, not a candidate.

Cluster shape under the shipped method: 5,036 clusters; 3,241 of them (64%)
are singletons — an idea asked once in 2019–2026 gets a cluster of one, which
is correct behaviour for a "unique" label. The largest cluster has 103
members (a heavily re-asked template). Median multi-question cluster size
is 3.

---

## 5. Checks against outside signals

### The 618 "Most Repeated Ideas" (syllabus analysis)

These are chapter-level human labels with no question ids, and they live in
SpidR's *syllabus* chapter list (85 chapters), which is organised differently
from the bank's chapter list (98 subject-chapter pairs). We matched chapters
by cleaned exact name only (lowercase, "&"→"and", plurals singularised) —
**44 of 85 chapters matched**. The other 41 are genuinely split, merged or
renamed between the two systems (e.g. syllabus "Ray Optics" vs bank
"Geometrical Optics"; syllabus splits "Matrices" and "Determinants" where the
bank merges them; the bank has no separate "Amines" or "Capacitance" chapter
at all). We did not force fuzzy matches.

Inside the 44 matched chapters there are 326 of the 618 ideas. An idea counts
as **linked** if at least half of its content words appear together in the
question texts of at least one of our derived clusters in that chapter:
**247 of 326 linked = 75.8%**. So three quarters of the human-named recurring
ideas are visibly present as one of our clusters where the comparison is
possible at all. The unlinked quarter is mostly ideas whose wording is
teacher shorthand ("lens in a liquid") rather than words that appear in the
question text itself. This is supporting evidence only — the ideas were never
used to build or adjust clusters.

### The `isMustDo` cross-check (read carefully — the denominators differ)

In SpidR's UPO catalogue, each chapter's `mustDoCount` equals its "Unique
PYQs" count in **88 of 88 chapters** (total 4,019). That strongly suggests
that *inside the UPO bank*, the unique representatives are exactly the
questions flagged must-do.

Our held meta tells a different-looking story: only **1,575** of the 13,747
pool questions (11.5%) carry `isMustDo` (the wider meta cut has 1,853 flagged
of 14,740 indexed — a different denominator again). Our derivation found
**5,036** unique representatives. If the UPO-catalogue pattern held in the
regular banks, the two numbers would be close; they are not even the same
order of claim. The honest reading: **in the regular banks, `isMustDo` is a
much smaller "priority subset" flag, not the unique-representative marker.**
The 88/88 equality is a property of how the UPO product itself was assembled
(its must-do list appears to have been *set to* its unique list), not evidence
that the regular banks' sparse flag secretly encodes 4,019 representatives.
We therefore used `isMustDo` only as a tie-breaking preference for picking
representatives (§3) — it decided 1,218 of 5,036 representatives — and not as
a unique/repeat label in its own right.

---

## 6. Comparison with the two published bands — and why we differ

| Source | Pool | Total | Unique | Repeat | Unique % |
|---|---|---:|---:|---:|---:|
| Competishun UPO (original, teacher-made) | Main only | 12,018 | 4,348 | 7,670 | 36.2% |
| SpidR UPO (published mirror) | Main + some Adv | 12,150 | 4,019 | 8,131 | 33.1% |
| **Ours, Main only** | Main only | 12,983 | **4,708** | 8,275 | 36.3% |
| **Ours, Main + Advanced** | Main + Adv | 13,747 | **5,036** | 8,711 | 36.6% |

**Where we land:** our unique *share* (36.3–36.6%) sits almost exactly on
Competishun's 36.2% and about 3.5 points above SpidR UPO's 33.1%. Our unique
*counts* are higher than both (4,708 vs 4,348 on the Main-only comparison;
5,036 vs 4,019 on the combined comparison) — expected, for three reasons:

1. **Our pool is bigger.** Held Main-only is 12,983 vs Competishun's 12,018
   (+965, including fuller paper coverage and a partial 2026); held combined
   is 13,747 vs SpidR's 12,150 (+1,597). More questions bring more clusters,
   not just more repeats — a new paper's questions include ideas asked for
   the first time in the window.
2. **Pool mix differs.** Both published pools are Physics-heaviest; ours is
   Mathematics-heaviest (4,871 of 13,747). Per-subject unique shares are not
   directly comparable across different pools.
3. **Machine granularity ≠ teacher granularity, per subject.** A teacher
   groups by the *idea*; our method groups by *shared words in the question
   text*, and that behaves differently per subject:
   - **Chemistry overshoots** (50.8% unique vs ~33% published): chemistry
     questions name specific compounds and reactions, so two questions on the
     same idea often share few words and get split into separate clusters.
   - **Mathematics undershoots** (25.3% unique): maths questions share a
     small formula vocabulary, so different ideas inside one topic can look
     word-similar and get merged into one cluster.
   - Physics (34.9%) lands between, close to both published per-subject
     shares (Competishun 34.9%, SpidR UPO 29.6%).
   The overall share matching Competishun's is therefore partly the two
   subject errors cancelling — we say this plainly rather than claim the
   method is teacher-accurate. Per-question, expect Chemistry clusters to be
   somewhat too fine and Maths clusters somewhat too coarse.

**Threshold sensitivity** (Main + Advanced pool, unique count by threshold):
0.25 → 4,104 · **0.30 → 5,036 (shipped)** · 0.35 → 6,046 · 0.40 → 6,967 ·
0.50 → 8,729. The count moves a lot with the threshold — this is the single
biggest lever in the method, and any future hand-tuning should be done
against teacher-labelled examples, not against the published totals.

---

## 7. Limits, stated plainly

- **Text-only similarity.** Diagrams, figures and answer options are ignored;
  two questions that differ only in a diagram land together, and a question
  whose text is mostly "the following reaction is:" carries little signal.
- **Taxonomy ceiling.** Clusters never cross a topic boundary, even when the
  same idea is filed under two topics.
- **Greedy order effects.** Leader clustering depends on visit order; we fixed
  the order (year, then question id) so results are reproducible, but a
  borderline question joins the *first good enough* cluster, not a globally
  best grouping.
- **2026 coverage is partial** in the held bank (Physics especially), so
  2026-only concepts are under-counted as singletons.
- **Not teacher labels.** These are *derived* labels for building the jeerag
  feature (a Unique-PYQs toggle with cluster sizes as repeat frequency). They
  should be presented in the product as derived, and a teacher spot-check of
  a sample of clusters is the right next validation step.
