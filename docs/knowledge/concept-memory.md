# Concept memory marks + saved Concepts page

Suyash's order (2026-12-11): Concept Sheets carry a remembered /
not-remembered mark per concept, and the saved section gets a NEW
"Concepts" page mapping every marked concept in.

## Where things live

- `web/src/lib/conceptMemoryStore.ts` — the marks store. One record
  per core concept: stable id = notes file + topic-sheet name + hash
  of the concept's own words (reordering a sheet never moves a mark;
  editing a concept's words starts it fresh), subject/chapter/topic,
  sheet position, a snapshot of the concept text (so the Concepts
  page renders without fetching sheets), status
  `remembered | not-yet | null` (null = tombstone for a cleared
  mark), `updatedAt`. Storage mirrors `conceptSheetStore` exactly:
  localStorage `jeeguru:concept-memory:v1` is the working copy,
  mirrored into the account's `settings` sync record under
  `conceptMemory` (read-modify-write, cloud wins per concept by
  `updatedAt`, failures silent). `useConceptMarks()` is the live
  React read; `conceptProgress(file, topic?)` feeds chapter/topic
  progress; `conceptAnchorId(id)` is the in-sheet jump anchor.
- `web/src/components/concepts/ConceptMemoryToggle.tsx` — the one
  shared control: solid 44px "Remembered" / "Not yet" choices,
  tap-again clears, words + icon carry state (never colour alone).
  Also `plainConceptText` for list rows.
- `web/src/components/concepts/ConceptsPage.tsx` — the saved
  Concepts page (proper main-area page, solid content): overall
  remembered/not-yet progress, All / Not yet / Remembered filter,
  search, grouped subject → chapter (· topic) → concepts in sheet
  order, each row tap-jumps to the exact concept in its sheet and
  carries the same toggle. Empty state sends the student to Concept
  Sheets.
- `web/src/components/shell/ConceptSheetDialog.tsx` — `NoteCard`
  takes `memoryFile` + `focusConceptId`: progress strip ("X of Y
  remembered") above The Concept, a toggle under every core concept,
  anchor + ring on the jump target. Library rows and topic rows show
  "X of Y concepts remembered" once anything is marked.
  `ConceptSheetTarget` gained `topic` + `conceptId` for the jump
  (topic-split chapters open the topic sheet, then scroll).
  `NoteCard` also takes `nav` (prev/next topic or chapter): the
  Previous/Next buttons live INSIDE the note — under the section
  jump bar and again at the note's end — never outside below it.
  The Linked PYQs section stays in the note flow but shows only
  the first 8 questions with a "Show all N PYQs" tap (reset per
  sheet), so a 60+ question list cannot bury the end of the note
  or the prev/next buttons (Suyash, 2026-12-11). Chapter-topics
  and legacy sheets keep their outside prev/next row.
- `web/src/components/shell/AppNavItems.tsx` — Library group gains
  "Concepts" (Brain icon, NEW tag, badge = not-yet count) after
  Concept Sheets. `AuthenticatedApp.tsx` owns `conceptsOpen` as a
  main-area page like Notebook/Deck and the jump handler.
- `web/src/components/shell/Panels.tsx` (palette) — "Concepts"
  action plus a Concepts search layer over marked concepts; a hit
  jumps to the concept in its sheet. Wired through `PanelsMount`.

## Rules

- Marks attach to core concepts only (the sheet's concept items),
  not formulas/patterns/traps.
- No server or schema change: the account mirror rides the existing
  `settings` sync record, same as saved sheets. Signed-out/offline,
  marks live on the device and mirror when sync next succeeds.
- To change wording/behaviour, edit the toggle/page above; to change
  identity or sync, edit the store — bump the storage key version if
  the record shape ever breaks.
