# Maths Concept Sheets — PYQ-first

Suyash's order (2026-12-11 11:22 IST): the Maths notes alone sit
below PYQ level, so Maths sheets are built the other way round from
Physics/Chemistry — analyse every JEE Main Maths question per chapter
(2020–2026), combine with the notes, and write the most relevant deep
sheet. Imagination allowed (11:23 IST): add/delete by best judgement.

## Where things live

- `jeeguru/maths_concept_sheets.json` — the 29 sheets, keyed by
  PYQ-bank chapter name. Same entry shape as `concept_notes.json`
  (`core` with highlight `marks`, `formulas`, `patterns`, `remember`
  traps, `callout`) plus `pyqEvidence`
  (`asked2020_2026`, `topTopics`). The callout is always titled
  **NCERT HOTS** — NCERT extra points live inside the sheet, never as
  a separate NCERT sheet (Suyash, 2026-12-11 11:07 IST).
- `jeeguru/concept_sheet.py` — `_load_maths()` reads the file;
  `index()` appends Mathematics rows after the notes rows, ordered by
  PYQ weight (chapterNo 1000+), `file` = `maths:<chapter>`,
  bank-linked (`bankChapter` = chapter, `bankSubject` =
  `mathematics`) so drills/search join as usual. `build(chapter)`
  answers a Maths chapter name directly from the sheet.
- `tests/check_concept_sheet_index.py` — index length is now
  notes + maths; `maths:` rows validate against the maths file.

## How they were built (evidence)

All 4,123 JEE Main Maths questions 2020–2026 in the bank were counted
per chapter and topic; each sheet's core/patterns are weighted by
those topic counts (e.g. Definite Integration properties 206/260 lead
that sheet; 3D Geometry lines 142/299 lead that one). New-notes
headings (notes-index, OCR) were the coverage check. Deleted-syllabus
chapters were dropped by judgement: Mathematical Reasoning and Height
and Distance have no sheet; Logarithm (11 PYQs) kept, deep. Each
sheet: 10–11 core, 12–14 formulas with conditions, 8 PYQ patterns
(recognition cue → first move), 8–10 traps, 5 NCERT HOTS lines.

## Honest limits / next layer

No page numbers are invented: every item carries `page: null`, so no
page chip renders yet. When the new Maths notes finish OCR/indexing
with verified pages, fill `page` per item and chips light up with no
code change. Sample stems in the bank export were garbled, so
weighting used topic counts, not stem text. To rebuild: recount
topics from the bank, reweight, keep the same shape; validate marks
are exact substrings of their core text and TeX `$` balances.
