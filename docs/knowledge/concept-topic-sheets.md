# Concept Sheets — topic-wise inside chapter

Strict rule (Suyash, 2026-12-12): Concept Sheets are topic-wise inside
the chapter, like the old structure, with related PYQs connected per
topic. Never one chapter one sheet; never reduce quality/structure
silently. Before altering any feature, see it fully and preserve good
parts.

Data: Chemistry topic splits live in `jeeguru/concept_topics.json`;
consolidated Physics/Maths chapter sheets
(`jeeguru/physics_concept_sheets.json`,
`jeeguru/maths_concept_sheets.json`) split into topic sheets in
`jeeguru/concept_topics_new.json` — every core/formula/pattern/
remember/bonus item lands in exactly one topic (no-loss checked).
`jeeguru/concept_sheet.py` serves chapter topics + topic payloads with
related PYQs resolved to the chapter's real bank topic tags;
`jeeguru/browser_export.py` publishes topic sheets beside the chapter
sheet so the student browser gets them from Cloudflare.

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
