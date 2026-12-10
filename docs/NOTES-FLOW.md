# The notes flow — GitHub → index → app, fully automatic

How study notes travel from a file landing in this repo to a student
searching them in the app. Built 2026-12-10 to mirror the PYQ bank flow;
before this, the notes index was rebuilt by hand and a new notes file
could land without ever becoming searchable.

## The flow

1. A notes landing pushes to `master`: the chapter PDFs in `notes/`,
   and — for chapters whose figures were cut ahead of time — their
   diagram images + a `sidecar.json` marker in `data/diagrams/<slug>/`.
2. The **index workflow** (`.github/workflows/index.yml`) triggers on
   pushes touching `notes/**`, `data/diagrams/**`, `papers/**`,
   `pyq-bank/**` or the indexer code. In one job it: purges the legacy
   OCR PYQ rows, **builds the notes index** (`python -m jeeguru.index
   --notes-dir notes`), rebuilds the PYQ bank tables, regenerates the
   `extra_chapters` sidecar, prints a `derived_unique` drift report,
   and commits `data/index.db` + `data/diagrams/` back to `master`.
3. Vercel deploys the new commit; the server loads the fresh
   `data/index.db`. New chapters are searchable, citable, and listed in
   the Concept Sheets index (a chapter appears there the moment its
   files-table row exists; its sheet shows as covered once
   `concept_notes.json` carries an entry under the exact file name).
   No manual step exists anywhere in this chain.

## What the builder guarantees (`jeeguru/index.py`)

- **Changed-PDF guard.** Every indexed file stores a SHA-256 of its
  contents (`files.file_hash`). A PDF replaced under the same name is
  detected, its old rows are purged, and it is indexed fresh — a
  corrected file can never be silently skipped as "already indexed".
  First run after the guard landed only records hashes (no mass
  re-index).
- **Subjects come from the name.** File names carry the subject word in
  the subject slot (`74 CHEMISTRY ALCOHOLS NOTES BEST1-min.pdf` →
  chemistry). `tags_for` checks CHEMISTRY / MATHEMATICS / PHYSICS
  before its keyword map, so a Chemistry file can never fall through to
  the physics default. Old-corpus tags are byte-identical to before.
- **Rebuilt (sidecar) chapters.** A chapter PDF rebuilt from verified
  page text (page picture + invisible verified text layer) lands with
  `data/diagrams/<slug>/sidecar.json`. For such a file the build:
  - takes the **text path for every page** — the text layer is verified
    text however short (a title page may carry only a few characters),
    so its pages are never re-OCR'd;
  - **registers the landed diagram images** in the `diagrams` table
    (0-based pages, `diagrams/<slug>/p<page>_<n>.png` paths — the same
    shape the stock extractor writes), rebuilt from the images on disk
    on every run, so a corrected diagram landing is reflected exactly.
  - Diagram images may land later than the PDF (a second push to
    `data/diagrams/**` re-triggers the workflow and registers them).

## Landing a new notes source (the convention)

Any future intake (the rest of the 2026 pack, NCERT, …) lands the same
way — no new machinery:

1. One rebuilt PDF per chapter in `notes/`, named
   `NN SUBJECT CHAPTER WORDS NOTES <BATCH>-min.pdf` (NN continues the
   sequence; the subject word is mandatory — it is what the builder
   reads).
2. Cut figures, if any, in `data/diagrams/<slug>/` where
   `<slug> = jeeguru.index.slug_for(pdf name)`, named `p<page>_<n>.png`
   (1-based page), plus a `sidecar.json` in the same folder
   (`{"source": ..., "file": <pdf name>, "chapter": ..., "subject": ...,
   "figures": <count>}`). A chapter with no cut figures still gets its
   `sidecar.json` (empty folder + marker) so its pages take the text
   path.
3. Push. The workflow does the rest; watch the run go green and check
   the subject's count on `/api/concept-sheets`.

## GitHub Pages (the `data-site` branch) — settled 2026-12-10

The app does **not** read its index from Pages: the server loads
`data/index.db` from `master` (above), and notes diagrams are served
from `master`'s `data/diagrams/` via the `vercel.json` rewrite. The
one Pages payload the live app consumes is `img/` (bank question
figures). The branch's stale payload — the pre-SpidR bank shards
(`bank/*.json.gz`, `bank/meta.json`, `bank/chapters/`), the 2026-12-07
`data/index.db` copy, `manifest.json`, `semantic/` — was retired on
2026-12-10 so no future browser-side phase can pick it up by accident;
`publish-data.yml` now verifies what remains (`img/` + the `notes/`
archive copy). If a browser-side index is ever built, publish it fresh
from `master` at build time — never resurrect the retired shards.
