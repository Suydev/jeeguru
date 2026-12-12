# One harness — knowledge page

Last updated: 2026-12-11. Parent: `CLAUDE.md`.

Suyash's ruling (2026-12-11): explain-page, QIS walk, chat, Studio,
drill and Scroll are NOT different agents/harnesses. They are
surfaces of ONE teacher agent with ALL tools everywhere, and moving
around the app never kills the teacher.

- Registry: `jeeguru/harness.py` — `ALL_TOOLS` (the nine teacher
  tools), `SURFACES`, `SurfaceContext` (surface/file/page/
  start_page/question; `moved()` + `follow_note()` when the student
  moves mid-work), `tool_block()` and `system_prompt(ctx)` — the
  shared prompt every surface reads, so no surface can quietly ship
  with a smaller tool set again (explain-page once had only
  `open_page`/`open_page_image`; it now takes the harness prompt
  and accepts every tool in `webapp.explain_page_stream`, executing
  through the same `tools.execute` as chat).
- Page viewer (`web/src/components/shell/PageViewer.tsx`): changing
  page or closing/reopening never aborts a running explanation —
  the panel stays, `startPage` remembers where the student tapped,
  and a plain note ("You moved to page N — the teacher keeps
  explaining page M. Nothing stopped.") shows the follow. Only
  tapping Explain again starts fresh. The old abort-on-page-change
  effect was the "model died when I moved to page 4" bug.
- Server context: `/api/explain-page` accepts `start_page` beside
  `page`; `SurfaceContext.follow_note()` tells the model the
  student moved and to keep teaching (reading the new page too if
  it continues the idea) instead of restarting.
- Next surfaces adopt the same registry as they are touched: QIS
  live teacher and Studio read `harness.ALL_TOOLS` /
  `SurfaceContext` rather than defining their own tool lists.
  Tests: `tests/test_one_harness.py`.

- Chapter-teach parity (2026-12-12): one teacher prompt for Physics/Cchemistry/Maths (`jeeguru/agent_prompt.md`, no notes-author name); revision intent includes "teach me X deeply" in planner + UI parity regex; intent words (teach/deep/chapter/revise) are stripped from the relevance-floor verdict terms in `jeeguru/retrieve.py` so one-word chapters (Coordination, Solutions) keep their passages; browser-fulfilled evidence gets the same distilled retry as server evidence in `answer_retrieval`. Agent app-tools open the Concept Sheet for revise/teach-deeply chapter asks; Settings/profile/password/sign-out stay hard-blocked.
