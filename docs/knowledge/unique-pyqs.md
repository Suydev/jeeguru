# Unique PYQs — chapter-wise only

Rule (Suyash, 2026-12-12): Unique PYQs are chapter-wise only.
No full-paper or full-length unique test anywhere. Each kept
question teaches a distinct concept, trap or method; duplicates
(same concept, same method) are removed, different traps stay.

Where students meet them:
- PYQ Practice browse (`web/src/components/shell/PyqBrowse.tsx`):
  turning on the Unique PYQs filter hides By year / papers and the
  whole-set Practice button; only the By chapter list remains.
  Opening a chapter shows that chapter's unique set.
- Concept Sheets (`web/src/components/shell/ConceptSheetDialog.tsx`):
  every sheet with a bank chapter carries a
  "Unique PYQs · <chapter>" button beside Practice chapter.
  `practiceUniqueChapter` in `web/src/AuthenticatedApp.tsx`
  resolves the bank chapter, fetches
  `{chapterId, subject, uniqueOnly: true}` through
  `fetchDrillQueue`, and opens the drill as a unique set.

Data: `derivedClass === 'derived_unique'` rows in the bank meta
(`web/src/lib/browserData.ts` computeDrillQueue), now redo-aware via
the unified tagging index (`docs/knowledge/pyq-tags.md`): chapter
sets rebuilt chapter by chapter (agent reads all chapter PYQs +
notes + Concept Sheet) land in `jeeguru/unique_redo.json` with their
concept-trap labels and win over `jeeguru/derived_unique.json`,
publishing through the index/Cloudflare sync.

Physics and Chemistry are fully redo-covered: every Physics and
Chemistry question carries a redo unique/repeat label with a
concept-trap tag, and the old derived Physics and Chemistry labels
are removed from `jeeguru/derived_unique.json` so they cannot
resurface. Small overlapping chapter slices do not overwrite the
bigger chapter's label (first chapter wins, recorded in the redo
file's `_meta`); bank questions no redo chapter covered are added
as repeats so no question is left unlabelled. Maths still uses
derived labels until its redo chapters land in the same file.
