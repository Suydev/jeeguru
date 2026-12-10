# Guru Studio harness — knowledge page

Last updated: 2026-12-10. Parent: `CLAUDE.md`.

Guru Studio is the artefacts place with a real multi-step agent
harness (Claude Code style for study): the agent plans visibly,
executes in streaming steps, launches background sub-tasks, and the
student can leave and return — never forced one-shot. Bar: the student
is astonished; study only.

- UI: `web/src/components/studio/` panel; creations store
  `web/src/lib/studioStore.ts` (per account, visible + reversible:
  reopen, rename, delete). Background activity: top-right dot → tap
  menu listing live work, icon + colour per activity type (thinking,
  searching, writing, drawing, building, checking).
- Artefacts: PYQ sets with reasons, custom PDFs, tests (Studio only;
  drills elsewhere stay drills), written explanations, explainer QIS
  lecture series, 99 Percentile Challenge (agent-customised to
  weaknesses + exam dates), plus the brainstormed launch set (Autopsy
  Board, Trap Passport, Twin Ladder, Echo Trail). Real bank questions
  only, honest counts, model-call budget per artefact.
- Design: Quizrr concept-card presentation for notes/cards; QIS
  diagram rules for walks; agent self-checks QIS via rendered-board
  screenshots and fixes figures before delivery.
- Memory: per-student .md folder (memory.md, soul.md, user.md,
  study.md, agents.md, agent may add files) — weaknesses, patterns,
  how last chats went; past-chat search retrieves anything the student
  points at. No changing numbers in memory files; prune dead facts;
  visible/editable; private sync (device/Drive), never public.
- Storage interface stays pluggable (device / Drive / slim Supabase);
  export/import bundle in Settings shares the format. Supabase keeps
  auth + chats + Doubt Deck + errors only.
