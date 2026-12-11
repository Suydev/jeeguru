# Concept Sheets — per-chapter PYQ-first swarm (Maths + Chemistry)

Suyash's orders (2026-12-11 11:22–11:38 IST): Maths notes alone sit
below PYQ level; redo Maths and do Chemistry the same way — one
chapter, one worker; analyse JEE Advanced + Main PYQs 2019–2026 with
solutions for that chapter first, then the notes; bonus concepts felt
via PYQs go last in the same chapter; imagination allowed, add/delete
by best judgement. NCERT extra points live inside the sheet as the
**NCERT HOTS** callout, never a separate NCERT sheet (11:07 IST).

## Where things live

- `jeeguru/maths_concept_sheets.json` — 29 Maths sheets keyed by
  PYQ-bank chapter name.
- `jeeguru/concept_notes.json` — Physics (73) + Chemistry (41)
  sheets keyed by notes file; Chemistry entries carry the swarm
  shape below, Physics untouched by this pass.
- Entry shape: `core` (highlight `marks` are exact substrings),
  `formulas` (conditions in labels), `patterns` (recognition cue →
  first move), `remember` traps, `callout` titled NCERT HOTS,
  `bonus` (3–5 PYQ-felt bonus concepts, rendered last), and
  `pyqEvidence` (`asked2019_2026`, `main`, `advanced`, `topTopics`,
  plus `sharedBankNote` where one bank chapter feeds several notes
  sheets, e.g. Hydrocarbons → Alkanes/Alkenes/Benzene).
- `jeeguru/concept_sheet.py` — `_shape_payload()` passes `bonus`
  through for every surface; `build()` answers Maths chapters
  directly, Chemistry via notes rows.
- `web/src/lib/api.ts` — `ConceptSheet.bonus?: string[]`.
- `web/src/components/shell/ConceptSheetDialog.tsx` — Bonus
  Concepts section after Remember (jump-bar entry, numbered with the
  other sections), included in Listen plain text.

## How they were built (evidence)

70 chapter packs were built from the bank (Main + Advanced
2019–2026 counts, topic split, 48 diverse sample stems+solutions per
chapter; bank stem/solution text is zlib-compressed bytes — decompress
before reading) plus the existing sheet. Each chapter worker rewrote
only its chapter: core 10–12, formulas 12–14, patterns 8, remember
8–10, NCERT HOTS callout, bonus 3–5. Sheet weight follows topic
counts (e.g. Coordination Compounds CFT leads; Definite Integration
properties lead). Shared-bank chapters state their true subset in
`sharedBankNote` instead of claiming the whole bank chapter.

## Honest limits / rebuild

Maths page numbers stay `page: null` (none invented) until new Maths
notes finish OCR/indexing. Chemistry page refs come only from the
existing notes sheets; new items anchor to the nearest same-topic
page already in the sheet. To rebuild a chapter: recount its bank
topics 2019–2026, read samples+solutions, reweight, keep the shape,
validate marks-as-substrings and counts before landing.
