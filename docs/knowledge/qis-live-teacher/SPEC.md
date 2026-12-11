# QIS Live Teacher — merged design spec (2026-12-11)

Suyash's order: streaming live teacher on a whiteboard in the clean Quizrr QIS feel — not a pre-made file played back. Model teaches live, waits for the student, Speak button for doubts on the board, attach image → explain on board, model checks its own figure and fixes it, voice in small chunks that don't feel chunked, model chooses whiteboard tools only, asks questions and what to focus on, textbook-like concept explanation with calculations written on board.

Infinall note: Fable 5.2 + Opus 5.5 at MAX were attempted first (2026-12-11 ~08:05 IST); Infinall was down (run stuck WORKING, zero events — same as 05:47 IST model watch). Design done by Muse in the same two roles: outer design (Fable role) + engine behaviour (Opus role). Briefs: brief-fable.md, brief-opus.md. Full designs: design-fable-outer.md (1,066 lines), design-opus-engine.md (418 lines). Re-run through Fable/Opus MAX when Infinall recovers if Suyash wants a second pass.

## The design in one page
1. Phone first: board fills screen, question in slide-up strip, one bottom bar (Pause · attach photo · big Speak · ? stuck · Question). Big screens: right rail like reference (question, options, stuck card).
2. No fake Step x of y / clock (live teacher can't know) → stages Read → Plan → Solve → Check → Done.
3. Reading ritual: app itself reads question aloud phrase-by-phrase with highlights + gold underlines + Given/Find writing (no model needed, first ink <1s) while model quietly plans (~15s hidden).
4. Teacher works in small rounds of ≤6 board actions; next round prepared while student hears current — no gaps, interrupt anytime. Only 10 board tools: speak, write_line, draw (primitives, never freehand), highlight, mark_option, ask_gate, open/close detour, pin_image, fix (strikethrough, never erase), finish. Exact schemas in engine design.
5. Voice+pen locked: every line carries its spoken sentence; audio chunks silence-trimmed and joined sample-exact so it doesn't feel chopped; pen finishes just before sentence ends; offset budget ≤0.3s/line.
6. Three inks: white solving, gold detour/your-turn, blue pointing. Board never erased.
7. Speak = tap toggle, live transcript, barge-in stops voice instantly, doubt answered in gold box, return to exact line repeating last bit. Photo pinned on board, teacher arrows on it.
8. Figure self-check two layers: on-device geometry checks (free, instant, pre-display) + vision-model check when lane supports it, fixes done on board like a teacher. BYO no-vision parity via pre-checked diagram templates. Ember vision capability UNTESTED — test before promising.
9. Answer guard: if model's final answer ≠ known correct answer, block + re-work last step.
10. Counting: 1 live lesson = 1 of 10 daily walks; doubts/reconnects inside free. Resume exact line after leave/drop. Plain-words failure states, board never blanks.

## Build plan (merged slices, each seen-working before next)
1. Player feel only behind today's walk (pen+voice sync, outer layout) — zero-risk, proves feel.
2. Live engine: tool stream protocol + rounds + reading ritual + plan hiding.
3. Gates + Speak doubts + detour return-to-line.
4. Drawing primitives + on-device figure checks + vision check (after Ember vision test).
5. Photo attach → explain on board.
6. Limits, resume/reconnect hardening, replay script caching, weak-phone fallbacks.
Acceptance example throughout: P-V diagram question from reference screenshot (answer 13/3, option C).

## Decisions for Suyash (not silently picked)
- D1 Notes card: reference has one; earlier order said no notes artefact in walk. Proposal: no card during lesson, "Save board as picture" at end.
- Ember vision untested; lesson caps proposed 40 rounds / 25 min / 6 doubts; replay-script sharing across students deferred; Hinglish voice lane (Neerja en-IN only today) needs a call for Hindi/Hinglish audio.
