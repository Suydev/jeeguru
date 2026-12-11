# New-notes OCR, tagged index, Concept Sheets

The new-notes pack (124 chapters, 7,083 pages: Chemistry 41,
Maths 41, Physics 42) is read by **Tesseract only** — no AI OCR,
no Baidu (it misread nitrites as nitrates). Work lives outside the
repo in `~/workspace/jeerag-notes-intake/`; the living counts are
`fullrun/progress.json` + `fullrun/LEDGER.md` and the driver log
`program-ocr/bulk-parallel.log` — never quote counts from memory,
read those files and check their timestamps.

## Pipeline (where to change what)

- `program-ocr/pipeline.py` — per-page structure: `#` headings,
  `[BOX]…[/BOX]` units, `[Figure: …]` markers, `[Q pdf p.N]…[/Q]`
  inbuilt questions, `[?uncertain: …]` flags. Figures are **cut
  from the page picture, never redrawn**.
- `program-ocr/run_chapter.py SLUG raw` — one chapter, resumable
  (skips pages whose prepared file exists). Writes
  `fullrun/<slug>/prepared/<slug>/pNNN.txt`, `machine/` raw text +
  page meta, `diagrams/<slug>/` figure crops, `figures_index.json`,
  `structure.json` (headings tree, boxes, questions, figures — each
  tagged with page and subject), and the printed-page offset in
  `program-ocr/offsets/<slug>.txt`.
- `program-ocr/bulk_parallel.py 3` — the resumable driver: queue is
  chapters whose prepared files are fewer than their pages (Maths
  first, then Physics), 3 chapter workers, then per-chapter verify
  (prepared count, structure, figures, offset → `check-auto.json`)
  and serial finalize into `progress.json`/`LEDGER.md`. Restarting
  it after any stop is safe; finished pages are skipped.
- Tesseract binary: apt installs do not survive VM replacement and
  `apt-get update` can hang behind the proxy, so a self-contained
  Tesseract 5.3.4 lives in `~/workspace/tools/tesseract/bin/`
  (wrapper sets library + tessdata paths). Put that folder first on
  `PATH` before running any driver; "tesseract is not installed"
  chapter failures mean exactly this PATH step was missed.

## Tagged index database

`program-ocr/build_index.py` builds `fullrun/notes-index.db`
(SQLite + FTS5, the same shape as the Ambarish-notes index):
`chapters`, `pages`, `units` (heading | box | question | figure)
and `pages_fts`. **Every page and unit is tagged** with subject,
chapter, chapter number, PDF page, printed page (PDF page +
offset when the offset is known, else null — never guessed), and
topic (nearest heading at or before the page). Only chapters with
prepared files are indexed; rerun the builder after each OCR round
and read `fullrun/notes-index.json` for the indexed counts.


**Parallel indexing (Suyash, 2026-12-11): do not wait for a whole
subject to finish.** As Maths chapters complete OCR while the
driver keeps building the rest, rerun `build_index.py` so finished
chapters are broken and arranged at once — headings tree, boxes,
inbuilt questions and cut figures as tagged units (subject,
chapter, PDF page, printed page when offset known, topic).
Partial chapters index only their prepared pages and complete on
the next rerun; the living counts are `fullrun/notes-index.json`
(check its `built_at`), never a number copied into docs.

## Concept Sheets from the new notes

Sheets are built per chapter only after that chapter is OCR-complete
and verified — quality first, no hurry (Suyash, 2026-12-11). Maths
sheets are born deep from this pack; the depth rule for every sheet
stands (mechanisms, contrasts, conditions, 2–4 Remember traps per
topic, honest PYQ links, named gaps). **NCERT rule (Suyash,
2026-12-11): there are no separate NCERT concept notes — NCERT
extra points live only as an "NCERT HOTS" section inside the
existing Concept Sheets.**

**Milestone 2026-12-11 ~12:23 IST:** Maths OCR finished
(41/41 chapters, all pages prepared and verified chapter by
chapter) and the index was rebuilt in parallel — Maths headings,
boxes, inbuilt questions and cut figures are tagged units ready
for search and for Concept Sheet page chips (the next Maths-sheet
layer; no page number is ever invented, chips come from this
index). The same 3-worker driver rolled straight into Physics
without stopping; Physics chapters index the same way as each
finishes. **Chemistry whole-notes proof (2026-12-11):** no Chemistry page was
lost — PDF pages = page pictures = prepared text = index pages =
2,856 across 41 chapters, 0 mismatches, 0 sequence gaps, 0 empty
pages. The real fault was that no Chemistry chapter had a
headings/boxes/questions/figures list at all, so the index held
0 Chemistry units while the pages were searchable as plain text.
That list is now built page 1 to end for all 41 chapters and the
index rebuilt: 13,627 Chemistry units (3,867 headings + 2,666
boxes + 2,681 inbuilt questions + 4,413 figures), so all three
subjects break and arrange identically. Known exact limits:
Boron and Carbon Family printed pages break at PDF p.68 (printed
= PDF - 1 for pp.68-72; the index holds one offset, -2, so those
5 printed-page citations sit 1 low); 6 chapters print no page
number (offset stays empty, never guessed); a second Alkenes and
Alkynes PDF copy exists beside the manifest source (both 108
pages, not byte-identical — manifest copy used, extra copy not
indexed separately, better-scan choice still open). The rebuilt
index reaches students only with an authorised data landing.
**Physics whole-notes proof (2026-12-11):** 42/42 chapters
PDF = pictures = text = index = 1,941 pages from page 1,
0 mismatches; the 42 sheets built from them landed in
`jeeguru/physics_concept_sheets.json` (see maths-concept-sheets.md
Physics section), preview-first, no production deploy.
