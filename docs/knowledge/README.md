# Knowledge base index

## FOREVER FIRST — Karpathy + Grill-Me (Suyash, 2026-12-12 15:23 IST)

Forever means forever. Forget Suyash's name before forgetting these two: (1) Karpathy guidelines — think before coding, simplicity first, surgical changes, goal-driven execution; (2) Grill-Me — question the plan hard before building, one decision at a time with a recommended answer, investigate facts from code/notes instead of assuming, until shared understanding is confirmed. Questioning is what makes things good. Applies to every agent, every big build/redo, forever. Local skills: `~/workspace/custom-skills/grill-me/SKILL.md` (Matt Pocock, MIT) and `~/workspace/custom-skills/karpathy-guidelines/`.

## DESIGN FINGERPRINT LAW (Suyash, 2026-12-12 15:26 + 15:33 IST)

Never forget quality things built before. Whenever Suyash asks for anything to be built in the app: (1) see the fingerprint of that thing first — deeply analyse the current part, every detail (e.g. Concept Notes highlights and every detail); the fingerprint lives in `docs/knowledge/design-fingerprint.md`, read it before rebuilding any part; (2) plan it properly with Grill-Me, tight to tight, no skipping, no loose version (Karpathy guidelines also tight to tight); (3) then build, keeping the design fingerprint — the exact look, feel and details that make it itself. Forever.

Read `CLAUDE.md` first (architecture, module map, binding rules).
Then the page for the feature you are changing. Strict rule
(Suyash, 2026-12-11): after every code update, rewrite the relevant
paragraph here in the same change — never append a log. Run
`scripts/check_knowledge_base.py` before landing.

STRICT FEATURE RULE (Suyash, 2026-12-12, confirmed): add or revise
any feature — see the current feature fully first and build on it,
never rebuild from scratch, never reduce quality/structure silently.
Preserve its good parts (Concept Sheets stay topic-wise inside the
chapter, related PYQs connected per topic — never collapse to one
chapter one sheet). Redesign only when Suyash explicitly says
redesign. Theme and prior instructions stay the same; confirm with
Suyash before changing either.

- `docs/knowledge/animation-levels.md` — animation levels
  (Best look/Balanced/Smoother/Off + Auto): one switchboard in
  `web/src/lib/animPerf.ts`, CSS/Motion/glass-tempo/calm-bridge
  channels, Settings preview dot.
- `docs/knowledge/agent-context-suggestions.md` — context-owner
  suggestions rule: agents who read/wrote content suggest its
  design/caption/speech; every task agent returns suggestions.
- `docs/knowledge/agent-notes.md` — agent notes: written vs
  spoken teacher voice, point-then-name, guardrails
  (`jeeguru/agent_notes.py`).
- `docs/knowledge/auth-settings.md` — auth pages (magic link,
  invite, change email, reauthentication, reset, delete account)
  + Settings Account group.
- `docs/knowledge/big-files.md` — every big file/feature: what is
  written where, dependencies, how built, where to change.
- `docs/knowledge/browser-search.md` — browser search + GuruRank.
- `docs/knowledge/browser-tools.md` — Study Tools page (universal
  drop, photo EXIF/compress, calculator, converter, QR), all
  browser-only own code (`web/src/lib/toolsCore.ts`).
- `docs/knowledge/concept-topic-sheets.md` — topic-wise sheets inside
  chapter + related PYQs, strict preserve-structure rule.
- `docs/knowledge/concept-memory.md` — Remembered / Not yet marks
  per core concept + saved Concepts page (Library), store/sync map.
- `docs/knowledge/cloudflare-data-host.md` — Cloudflare data hosting,
  shards, code map.
- `docs/knowledge/drive-sync.md` — student Drive sync + export/import.
- `docs/knowledge/figure-kit.md` — figure drawing kit.
- `docs/knowledge/free-limit-openrouter.md` — free limit + BYO lane.
- `docs/knowledge/google-signin.md` — Google sign-in wiring.
- `docs/knowledge/one-harness.md` — ONE teacher agent, all tools,
  every surface; moving never kills it (`jeeguru/harness.py`).
- `docs/knowledge/maths-concept-sheets.md` — Maths + Chemistry
  sheets, per-chapter PYQ-first (Main+Advanced 2019-2026,
  solutions first), bonus concepts last, NCERT HOTS inside;
  Chemistry is the whole-notes redo (41 sheets, 2,856 notes pages,
  4,468 unique PYQs) in `jeeguru/concept_notes.json`.
- `docs/knowledge/max-github-min-vercel.md` — hosting split route table.
- `docs/knowledge/nav-persistence.md` — back restores the exact
  place (drill -> concept -> back = same drill), return stack
  (`web/src/lib/navReturn.ts`).
- `docs/knowledge/notes-ocr-index.md` — new-notes OCR (Tesseract),
  tagged index database, Concept Sheets + NCERT HOTS rule.
- `docs/knowledge/qis-live-teacher/SPEC.md` — QIS live teacher spec
  (design pages beside it).
- `docs/knowledge/rendering.md` — maths/bank/sheet rendering:
  never raw TeX, mhchem, readable chip + error log, where each
  repair lives, CI render gates.
- `docs/knowledge/retrieval.md` — notes retrieval/ranking.
- `docs/knowledge/super-admin.md` — `/admin` owner-only read-only
  panel: hard-coded elixir email in server + Supabase RLS, audit log.
- `docs/knowledge/agent-app-tools.md` — agent opens app study parts
  (sheet/drill/walk/Studio/search/…), Settings hard-blocked.
- `docs/knowledge/revision-continue.md` — revision is a whole-chapter
  course: chapter map first, Remaining topics named, liquid-glass
  Continue button resumes at the next topic.
- `docs/knowledge/rag-study-short.md` — RAG study note
  (Nem Blagojevic Short): cookbook ladder, Contextual Retrieval
  numbers, Ragas recall; verdict vs our retrieval.
- `docs/knowledge/seo.md` — Google SEO: canonical name, meta/OG/
  JSON-LD, robots, sitemap, Search Console steps.
- `docs/knowledge/scroll-reels.md` — Scroll Reels feed: signals
  ranking, PYQ-weight chapter quota, diagram/poll/KaTeX anatomy.
- `docs/knowledge/setup/README.md` — SETUP DOCS: how to use this
  knowledge base + recreate the whole system from zero (Supabase,
  Google, Vercel, Cloudflare, GitHub data, Hugging Face + Kaggle,
  APIs/env, verify).
  Read before touching any dashboard/setting.
- `docs/knowledge/studio-harness.md` — Guru Studio agent harness.
- `docs/knowledge/pyq-tags.md` — PYQ unified tagging index: one tag
  record per question (chapter/topic/subtopic/difficulty/unique-repeat/
  concept-trap/exam/year/type), redo sidecar, bank.db columns, filters.
- `docs/knowledge/voice-input.md` — chat mic voice-to-text: silent
  start, speak, Stop & send to Jeeguru agent; no parallel mic stream.
- `docs/knowledge/unique-pyqs.md` — Unique PYQs chapter-wise only:
  no full-paper/full-length unique test; browse filter hides
  year/papers, Concept Sheets carry the chapter Unique button.
- `docs/knowledge/swizzr-notes.md` — Swizzr study notes (own name,
  patterns only): their revise-only language vs our concept-first
  deep teaching; do NOT adapt revise patterns, concepts only.
- `docs/knowledge/walk-player.md` — QIS walk player.
- `docs/knowledge/website-skills.md` — website skills folder
  `skills/website/` (spacing 5 rules + 9 laws, read before UI work).
- `docs/knowledge/complete-pack.md` — COMPLETE PACK: every tool + link,
  voice truth, video/reels analysis + build recipe, setup state,
  model-switch continuity. Read after CLAUDE.md.

STRICT RULE — design fingerprint (Suyash, 2026-12-12): never forget quality things built before. Anything built in the app: read `docs/knowledge/design-fingerprint.md` first, deeply analyse the current part, grill the plan (Karpathy + Grill-Me tight to tight), then build keeping the fingerprint. Never rebuild from scratch or reduce quality/structure silently.
