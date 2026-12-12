# AGENTS.md — JEE Guru

## CONTINUITY PRIORITY — FOREVER (Suyash, 2026-12-12 18:08 IST)
If tokens run out, another AI model must continue from exactly where work left off. Everything — tools, setup, process, templates, state, next steps — written in GitHub/knowledge/files, pointed clearly, kept current in same change. Start: `docs/knowledge/complete-pack.md` section 8 + local `~/workspace/your_files/task-list/TASKS.md` newest board. Priority forever.


## FOREVER FIRST — Karpathy + Grill-Me (Suyash, 2026-12-12 15:23 IST)

Forever means forever. Forget Suyash's name before forgetting these two: (1) Karpathy guidelines — think before coding, simplicity first, surgical changes, goal-driven execution; (2) Grill-Me — question the plan hard before building, one decision at a time with a recommended answer, investigate facts from code/notes instead of assuming, until shared understanding is confirmed. Questioning is what makes things good. Applies to every agent, every big build/redo, forever. Local skills: `~/workspace/custom-skills/grill-me/SKILL.md` (Matt Pocock, MIT) and `~/workspace/custom-skills/karpathy-guidelines/`.

## DESIGN FINGERPRINT LAW (Suyash, 2026-12-12 15:26 + 15:33 IST)

Never forget quality things built before. Whenever Suyash asks for anything to be built in the app: (1) see the fingerprint of that thing first — deeply analyse the current part, every detail (e.g. Concept Notes highlights and every detail); the fingerprint lives in `docs/knowledge/design-fingerprint.md`, read it before rebuilding any part; (2) plan it properly with Grill-Me, tight to tight, no skipping, no loose version (Karpathy guidelines also tight to tight); (3) then build, keeping the design fingerprint — the exact look, feel and details that make it itself. Forever.

Read `CLAUDE.md` first: it is the knowledge base (architecture, module
map, data shapes, teacher tools, binding rules, push/deploy discipline,
where living numbers live, yearly update). Deeper pages in
`docs/knowledge/` (index `docs/knowledge/README.md`; big-file map
`docs/knowledge/big-files.md` — read before changing any big
file/feature; setup docs `docs/knowledge/setup/README.md` — read
before touching any Supabase/Google/Vercel/Cloudflare/GitHub
setting; walk player, figure kit, retrieval, Studio harness).

Keep the KB true with little effort: run
`python3 scripts/check_knowledge_base.py` — it flags KB paths that no
longer exist and new modules the KB does not mention. Update prose only
when it flags, and never put changing numbers (counts, sizes, quotas)
into the KB — point to the living file instead.

STRICT RULE (Suyash, 2026-12-11): after every code or setup
update, update the relevant knowledge-base paragraph in the same
change (rewrite, never log-append), so docs always describe the
code and settings as they are now. Setup pages in
`docs/knowledge/setup/` must stay accurate enough to recreate
the whole system from zero with account access alone.

STRICT RULE — context-owner suggestions (Suyash, 2026-12-11
12:16 IST): when a design, caption, speech/voice, wording or
teaching decision depends on content, bring back the agent who
read or wrote that content and take its suggestions before
finalising — only that agent holds the context. His example:
voice reading Chemistry wrong all over the app; the agents who
read the notes and wrote the Chemistry Concept Notes know how
each formula, ion and name should be spoken and captioned, so
they design the captioning. Every agent who did any task returns
suggestions with its report; the coordinator uses them or names
why not. Original agent gone = read its report + knowledge page
first, never restart blind. Full page:
`docs/knowledge/agent-context-suggestions.md`.

STRICT RULE — website skills (Suyash, 2026-12-11): before ANY
UI/website work read `skills/website/README.md` (the one folder
for website skills), then `skills/website/spacing.md` (5 spacing
rules: 3 gap sizes/screen max, one scale 4/8/12/16/24/32, snap
to 8, group-close proximity, bigger text = more padding) and
`skills/website/nine-laws.md` (9 laws, every screen + reel).
New website skill = new file in `skills/website/` + README line
+ `docs/knowledge/website-skills.md` line, same change.

STRICT RULE — check CI after every push (Suyash, 2026-12-11
21:01 IST): a push is not done when it lands. Wait for the
GitHub CI run on that exact commit, check every job passed
(Backend, React PWA, Legacy frontend transport), and if any
job is red, read the failing step, fix the cause, push the
fix and re-check until green. Never report work done, and
never deploy to production, on a red or unchecked CI run.

Complete pack (Suyash, 2026-12-11): `docs/knowledge/complete-pack.md`
— every tool/link we use, voice truth, how reels/videos are analysed
and built, setup state, and model-switch continuity. Read it after
CLAUDE.md; update it in the same change whenever a tool, link, voice,
reel rule or setup step changes.

STRICT FEATURE RULE (Suyash, 2026-12-12, confirmed): add or revise
any feature — see the current feature fully first and build on it,
never rebuild from scratch, never reduce quality/structure silently.
Preserve its good parts (Concept Sheets stay topic-wise inside the
chapter, related PYQs connected per topic — never collapse to one
chapter one sheet). Redesign only when Suyash explicitly says
redesign. Theme and prior instructions stay the same; confirm with
Suyash before changing either.

STRICT RULE — design fingerprint (Suyash, 2026-12-12): never forget quality things built before. Anything built in the app: read `docs/knowledge/design-fingerprint.md` first, deeply analyse the current part, grill the plan (Karpathy + Grill-Me tight to tight), then build keeping the fingerprint. Never rebuild from scratch or reduce quality/structure silently.
