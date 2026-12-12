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
