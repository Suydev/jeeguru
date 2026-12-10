# Retrieval — knowledge page

Last updated: 2026-12-10. Parent: `CLAUDE.md`.

Generation leads, retrieval supports: the teacher writes from the
notes, evidence attached to every answer.

- Index: `jeeguru/index.py` builds `data/index.db` (SQLite FTS5 +
  corpus-trained meaning fingerprints) from `notes/` PDFs; diagram
  crops extracted and tied to chapter/page. Notes flow automatic —
  see `docs/NOTES-FLOW.md`.
- Search: `jeeguru/retrieve.py` keyword + meaning fused;
  `advanced_retrieve.py`, `contextual_retrieval.py`, `semantic.py`,
  `rerank.py` are measured alternatives — adopt only on measured wins
  on the question set, never on vibes. Browser direction: only the
  searchable index lives on device; content fetched as needed from
  GitHub (`web/src/lib/browserData.ts`); parity with server ranking is
  the gate per surface.
- Bank search: `jeeguru/pyq_bank.py` with chapter/exam/subject/type/
  year filters; ingest lints in `jeeguru/data_quality.py` (rendered
  markup leaks are refused at ingest and cleaned at serve).
- Web search: agent chooses; browser executes
  (`web/src/lib/webSearch.ts`), results labelled not-from-notes;
  server side `jeeguru/websearch.py` is provider-pluggable.
- Strip rule applies to surfaces, not search: author's name + video
  links removed from everything student-visible.
