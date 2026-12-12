# Concept Sheets — topic-wise inside chapter

Strict rule (Suyash, 2026-12-12): Concept Sheets are topic-wise inside
the chapter, like the old structure, with related PYQs connected per
topic. Never one chapter one sheet; never reduce quality/structure
silently. Before altering any feature, see it fully and preserve good
parts.

Data: Chemistry topic splits live in `jeeguru/concept_topics.json`
(untouched reference standard). Physics/Maths deep topic sheets live
in `jeeguru/concept_topics_new.json` (deep rebuild 2026-12-12:
Physics = best-notes plus Ambarish Sir's notes whole plus chapter
PYQs; Maths concepts weighted from the PYQ side with notes support;
chapter title + topics per chapter). Each topic carries exact
authored `pyqIds`/`pyqs` rows — every PYQ in exactly one topic of its
subject, zero overlap, no word-overlap guessing at serve time
(`jeeguru/concept_sheet.py` serves the authored rows; older data
without them falls back to the bank-topic join). Zero-PYQ topics
(Coulomb dipole, Travelling superposition/Doppler) are teaching/
revision topics kept on purpose, shown with an honest empty PYQ
section. Mathematical Tools vector PYQs (34; Suyash said link them
2026-12-12 16:36 IST) live in Mathematical Tools topics 6-8
(22/8/4, their home) and are cross-shown in Mathematics Vector
Algebra topics by method (modulus 19, dot 9, cross 3, scalar
triple 1, geometry 2; rows carry `crossLink`). Counts honest:
Vector Algebra shows 279 (245 own + 34 cross-linked), displayed
slots across Physics/Maths 9,194, unique questions 9,160.
Library counts/title for Physics/Maths come from the deep topics.
`jeeguru/browser_export.py` publishes topic sheets beside the chapter
sheet so the student browser gets them from Cloudflare; the index
workflow also triggers on the sheet data files themselves.

STRICT FEATURE RULE (Suyash, 2026-12-12, confirmed): add or revise
any feature — see the current feature fully first and build on it,
never rebuild from scratch, never reduce quality/structure silently.
Preserve its good parts (Concept Sheets stay topic-wise inside the
chapter, related PYQs connected per topic — never collapse to one
chapter one sheet). Redesign only when Suyash explicitly says
redesign. Theme and prior instructions stay the same; confirm with
Suyash before changing either.

Chemistry improve (Suyash, 2026-12-12 15:34 IST): improve means improve
the SAME thing, not rebuild. All Chemistry PYQs analysed chapter by
chapter against the current topic sheets; proven gaps only added in
place in `jeeguru/concept_topics.json` (core/formulas/patterns/remember,
marks highlights + page chips fingerprint kept, no-loss checked,
related PYQs per topic untouched). Chemistry stays reference standard,
from notes + PYQs; books are reference only when theory is lacking.

Maths Main-improve (2026-12-12): improve means improve the SAME
sheets. All 29 Maths chapters checked against their linked JEE Main
PYQs 2019-2026; proven gaps only added in place in
`jeeguru/concept_topics_new.json` (+88 core, +29 formulas, +108
patterns, +35 remember, +6 bonus; nothing old deleted or rewritten,
no-loss checked item by item; 7 bank PYQs newly linked into their
right topic). Mathematical Tools cross-links in Vector Algebra (34)
preserved through the merge. Physics and Chemistry untouched.

Derivations section (Suyash, 2026-12-12 16:39 + 16:48 IST): extra
add-on as the LAST section of every topic sheet (section 7, after
Linked PYQs), all subjects, same design fingerprint. Chapter data
carries `derivations` beside `topics` in `concept_topics_new.json`
(Physics/Maths) and `concept_topics.json` (Chemistry); each item is
tagged to its topic with steps (gold marks), result formula card,
notes diagram where one is really attached, assumptions taken and
traps listed after the result, conditions and page chip.
`jeeguru/concept_sheet.py` shapes the topic's derivations into the
topic payload; `ConceptSheetDialog` renders them with the existing
sheet components (HandHeading, RichText marks, formula card,
DiagramFigure, Remember-shaped lists) and a Derivations jump target.
Honest gaps stay honest: Chemistry reaction/fact chapters carry an
empty list with `derivationsNoneReason` (none invented); a derivation
whose sheet topic has no notes page (2 Sets items) shows no chip;
Maths notes diagrams are not on the data host yet, so a Maths
derivation diagram without a published path renders nothing instead
of a broken image (same as Maths core figures today). PYQ-demand
evidence for every derivation lives in the overlay reports, not in
student data.

Chemistry Main-improve (2026-12-12): improve means improve the SAME
sheets. Every Chemistry JEE Main 2019-2026 PYQ in the bank (4,650
checked across six chapter groups) was read against its chapter's
topic sheets; proven gaps only were added in place in
`jeeguru/concept_topics.json` (+184 core, +129 patterns, +100
remember; nothing old deleted or rewritten, topics and related PYQs
per topic unchanged, derivations section preserved, gold marks are
exact pieces of the added text, no-loss checked item by item).
Solvable from the sheets rose from 4,261 to 4,631; the rest are 3
Coordination questions whose theory is missing from notes + PYQ
solutions and 16 image-only questions with no solution text — both
listed as book-needed, nothing invented. Books stay reference only
when theory is lacking in notes/PYQs, traced to book page, never
copied as-is.
