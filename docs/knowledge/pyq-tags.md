# PYQ unified tagging index

One tag record per question, merging every tagging source, so search,
drills and filters never disagree: subject, chapter, topic, subtopic,
difficulty, unique/repeat, concept-trap, exam, year and type.

Where it lives:

- `jeeguru/pyq_tags.py` — the merge. `load_unique_index()` combines
  `jeeguru/unique_redo.json` (chapter-by-chapter redo: each kept
  question is a distinct concept/trap/method, repeats point at their
  representative with the shared concept; redo wins per question) over
  `jeeguru/derived_unique.json` (old derived labels; all removed
  once Physics, Chemistry and Maths redo coverage completed —
  only its `_meta` remains, and redo is the only label source).
  `tag_record()` builds the unified record;
  `canonical_type()` derives `multi-correct` from the answer key when
  the bank type undertags it (`mcqm` or more than one correct option);
  `canonical_names()` collapses chapter/topic/subtopic spelling
  variants to the most common name per id.
- `jeeguru/unique_redo.json` — generated sidecar, never hand-edited.
  Rebuild after new chapter results land:
  `python -m jeeguru.pyq_tags build-redo <results-dir> --clusters <chapter>-clusters.json`
  (clusters fill concept/representative for bare repeat qids). The
  builder fails if any question is counted twice or a chapter total
  does not reconcile. Coverage and counts live in the file's `_meta`
  (check there, not here — they move as chapters are redone).
- Browser index (`jeeguru/browser_export.py`, published by
  `.github/workflows/index.yml`, which now also triggers on
  `jeeguru/pyq_tags.py` and `jeeguru/unique_redo.json`): bank.db
  `question_meta` carries subtopic/subtopic_id, unique_class,
  concept_trap and repeat_of beside the legacy derived_class (now
  redo-aware; its flat `tags` column stays NULL — the tags list
  lives in bank-meta, and duplicating it here broke the size
  ceiling below); `question_topics` carries difficulty,
  unique_class and derived_class columns (its concept_trap column
  stays NULL — the text lives in `question_meta` and bank-meta, and
  duplicating it here broke the size ceiling below), so one table
  answers subject>chapter>topic>subtopic>difficulty>unique>exam/year/
  type. The bank-meta piece carries the same fields per row
  (subtopic, uniqueClass, conceptTrap, repeatOf, tags). Export verify
  fails if unique_class coverage differs from the labelled set.
- Drills: `jeeguru/pyq_drill.py` (server) and
  `web/src/lib/browserData.ts` `computeDrillQueue` (browser) accept the
  same filters — subtopic, subtopicId, uniqueClass beside uniqueOnly —
  and return subtopic/uniqueClass/conceptTrap facets and row fields.
  `web/src/lib/api.ts` `PyqFilterSet` mirrors them for the server lane.
- Student filters (`web/src/components/shell/PyqBrowse.tsx`), in study
  order: subject chips, chapter select, topic select, difficulty,
  Unique PYQs, then exam, year and type (including Multi-correct).
  Unique stays chapter-wise only (see `docs/knowledge/unique-pyqs.md`):
  turning it on clears the year, hides year/papers, and Practice needs
  a picked chapter.

Tests: `tests/test_pyq_tags.py` (canonical type/names, redo build
reconciliation, committed sidecar counts, redo-over-derived priority).

Size ceiling (2026-12-12): Cloudflare Pages refuses any single file
over 25 MiB. The tag columns took bank.db from 24.1 to 34.0 MiB and
the index publish died at the Cloudflare sync step (run 48947692231;
the earlier run 48946932166 had already stopped at the drift guard
because the concept-sheet dedupe intentionally dropped sheets
224 -> 183, which needs the workflow's allow_count_drop input once).
bank.db now uses a compact physical layout in
`jeeguru/browser_export.py` — 16 KiB pages, `question_meta` /
`question_topics` WITHOUT ROWID, no secondary indexes (no browser
query used them; search joins FTS to question_meta on the rowid
column), VACUUM before publish — same columns and values, measured
24.2 MiB. The export verify fails if any piece reaches 25 MiB, so
the next size cliff stops the export with a clear message instead of
dying at Cloudflare. Chemistry redo labels then took the simulated
bank to 25.69 MiB, so `question_topics.concept_trap` no longer
duplicates the concept text (kept in `question_meta` + bank-meta;
no browser query reads `question_topics`), bringing it back under
the ceiling with every question kept. Maths redo labels then took
the simulated bank to 25.39 MiB, so the flat `tags` text in
`question_meta` no longer duplicates the bank-meta tags list
(searchWorker never selects it; column kept, NULL), bringing
the simulated bank to 21.92 MiB with every question kept.

Formula rendering (2026-12-12): coordination-complex formulae can be
stored half in maths, half in prose — `[Cr($H_{2}$O)_{6}]^{2+}` printed
the ligand count and charge raw. `wrapBracketFormulae` in
`web/src/lib/bankTextNormalise.ts` wraps a bracketed group carrying a
braced script outside any span into one span (inner delimiters dropped),
refusing prose brackets with lowercase words. Chemistry audit: 1,179
such outside scripts in 358 questions before, 92 in 51 after (rest are
other shapes). Guarded by bracket-formula assertions in
`web/tests/bank_normalise_test.ts`.
