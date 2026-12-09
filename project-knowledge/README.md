# Project Knowledge — Our Side: jeerag's Own Unique PYQs

This folder documents jeerag's "Unique PYQs" feature as built: the method,
the code, the data, and the numbers. Built 2026-12-09, live in jeerag the
same night. The method, the code, and the labels are all derived from the
question bank jeerag already holds.

## The idea, in plain words

JEE asks the same ideas again and again with small changes. A "unique PYQs"
view groups questions into **concept clusters** — questions that are really
the same idea re-asked. One question per cluster is the **unique** one to
practise; the rest are **repeats**. Platforms sell teacher-made versions of
this grouping. We built a machine-made version from our own bank instead.

## How ours works (the short version)

1. **Start from the bank's own filing** — group questions by subject →
   chapter → topic (511 groups). A topic holds many ideas, so this alone is
   not enough.
2. **Compare the question texts inside each topic** — clean each question
   (strip maths markup, **remove the numbers** — same problem, new numbers is
   the classic repeat), turn it into a word fingerprint (TF-IDF), and group
   questions whose fingerprints are similar enough (similarity ≥ 0.30).
   This is standard "leader clustering": walk in a fixed order (earliest
   year first), each question joins the closest existing cluster or starts
   a new one. Same input → same output, every run.
3. **Pick one representative per cluster** — if a question in the cluster is
   flagged must-do, it wins; otherwise the most "typical" question (most
   similar to the rest of its cluster) wins, ties broken by earliest year.
   The representative is labelled `derived_unique`; the rest are
   `derived_repeat`, each tagged with its cluster id and cluster size
   (our repeat frequency).

Full detail, checks, and sensitivity numbers: `study/STUDY.md`.

## The numbers

- Pool: **13,747 questions** (JEE Main + Advanced, 2019–2026, PCM)
- Result: **5,036 unique / 8,711 repeats (36.6% unique)**
- Physics 34.9% unique · Chemistry 50.8% · Maths 25.3%
- Main-only cut: 4,708 unique of 12,983 (36.3%)

## Honest limits

- **Chemistry splits too finely** (specific compound names share few words,
  so same-idea questions separate) and **Maths merges too much** (small
  formula vocabulary makes different ideas look alike). The errors partly
  cancel in the total.
- Text only — diagrams and options are ignored; clusters never cross a
  topic boundary; the 0.30 threshold is the single biggest lever.
- These are **derived** labels, and jeerag says so wherever they appear.

## Where it plugs into jeerag

- `data/labels.json` here is the same map that ships as jeerag's
  `derived_unique.json` sidecar, joined to the bank by question id.
- Question payloads carry `derivedClass` + `clusterSize`; PYQ Practice has
  the **"Unique PYQs" chip** and a `uniqueOnly` drill filter reading them.

## What's in this folder

| Path | What it is |
|---|---|
| `study/STUDY.md` | The full method, counts, checks against outside signals, threshold sensitivity, limits |
| `study/REPORT.md` | The build/landing report — what shipped, where, and the live proof |
| `study/recon-data.md` | Recon of the data we held before building (bank, meta, syllabus analysis) |
| `study/recon-repo.md` | Recon of the jeerag repo — where the feature could plug in |
| `code/build_labels.py` | The exact script that made the labels — rerun it, get the same file |
| `data/labels.json` | The per-question label map (13,747 questions: class, cluster id, cluster size) |
| `bank.md` | The question bank: totals, coverage, figures, syllabus map, production loading |
| `method-code-walkthrough.md` | The builder script explained stage by stage, with a modification quick-reference |
| `labels-data.md` | The labels file profiled: fields, cluster statistics, largest clusters |
| `jeerag-integration.md` | How the labels wire into jeerag: sidecar, payload fields, chip, filter, landing |
| `notes-and-retrieval.md` | The notes corpus and search: FTS5 + LSA, measured hit-rates, browser architecture |
| `quizrr-study.md` | The Quizrr study holdings: tokens, solutions anatomy, card system, QIS lesson data |
| `teacher-and-lanes.md` | The agent teacher, the gateway and lane watch, voice, BYO-model |
| `product-features.md` | Inventory of jeerag's 18 live features with landing commits |
| `fetching-and-data-management.md` | How all data is fetched and managed: bank, figures, cards, user data, model call |
| `pipelines.md` | The pipelines end to end: bank build, index rebuild, figures, labels, cards, deploy |
| `pyq-practice-build.md` | PYQ Practice in depth: data, organisation, drill flow, filters, grading |
| `frontend-architecture.md` | The React PWA: stack, screen map, shared shell, design system |
| `frontend-api-wiring.md` | The API client, endpoint families, streaming, auth/session, BYO wiring |
| `frontend-components.md` | The major components and what flows between them |
| `frontend-build-and-deploy.md` | Build, service-worker caching, landing route and guards, live proof |
| `thin-spots-resolved.md` | The "not in the records" gaps settled from jeerag's actual code (10 of 11) |
| `security-audit.md` | The security audit: 11 holes, fixes, commits, live-proof evidence |
| `database-and-backups.md` | The Supabase database: user-data-only rule, migrations, backups, restore drill |
| `walk-design.md` | The Interactive Solution walk: design, lesson bundles, build decision, proof state |
| `operations-and-watches.md` | The five recurring watches and when each one speaks up |
| `isotope.md` | IsotopeAI: product, deployment, free/no-payments, the docs rescue |
| `gateway-opencode2api.md` | The opencode2api gateway: fork, Vercel wrapper, lane and key behaviour |
| `studify-and-artex.md` | Studify (jeerag's workspace) and ARTEX (local install, hosted DB, Vercel blocker) |

## If you build your own version

Start from `code/build_labels.py` — it is the whole pipeline in one file:
read bank → group by topic → fingerprint → cluster → pick representatives →
write labels. The natural upgrades, in order of value:

1. Better similarity "eyes" (embeddings instead of word fingerprints) —
   fixes much of the Chemistry splitting.
2. A teacher spot-check of a sample of clusters, to choose the threshold
   from labelled examples instead of published totals.
3. Diagram awareness, so figure-only differences stop merging questions.
