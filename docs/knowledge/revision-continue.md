# Revision / Continue

A revision ask ("revise Thermodynamics", "every concept of
Solutions", "full chapter revision") is a whole-chapter course,
never a short list of a few topics with no way onward. This page
is the contract; the three places that must stay in step are the
teacher prompt, the planner, and the answer UI.

## The contract

1. **Chapter map first.** Part 1 opens with a numbered map of
   EVERY topic in the chapter, in teaching order — never stopped
   at four topics, never "and so on".
2. **One part at a time.** Each answer teaches one part properly
   and states progress ("Covered in this part: topics 1-3 of 12").
3. **Remaining topics named.** Every unfinished part ends with
   a `**Remaining:** topic, topic` line copied from the map,
   then "Tap **Continue** below and I will teach the next part:
   <next topic>." A vague "let me know if you want more" is a defect.
4. **Continue resumes.** The Continue message names the remaining
   topics; the teacher opens with one progress line, teaches the
   next topics in map order, and repeats the Remaining +
   Tap Continue ending. It never restarts the chapter.
5. **Finish honestly.** Only a fully covered map ends with
   `**Remaining:** none` and "Revision complete — all N topics
   covered." Long non-revision answers split into parts use the
   same Remaining + Tap Continue ending.
6. **Awareness across turns.** Typed "continue / next / aage /
   part 2" resumes the most recent unfinished course even after
   an intervening side doubt; a topic switch does not cancel it.
   Follow-ups use conversation + walk memory in context. The
   compaction fold keeps an unfinished Remaining list pinned, so
   Continue survives a long chat. Detection covers real student
   phrasings ("every smallest concept", "poora chapter samjhao",
   "sab topics", "teach me X chapter"), Remaining-label variants
   and multiline lists; "not revision complete yet" keeps the
   button, explicit `Remaining: none` hides it.

## Where it lives

- `jeeguru/agent_prompt.md` — "Revision and whole-chapter asks"
  section: the teaching contract above. This file is the single
  teacher system prompt (`jeeguru/webapp.py` loads it), so the
  server and BYO lanes share it; there is no second prompt copy.
- `jeeguru/agent_teacher.py` — planner parity: `PLAN_PROMPT`
  tells the planner a revision plans `search_notes` on the chapter
  first, and `_revision_intent` / `_revision_first` guarantee a
  notes step exists and leads, even if the planner planned only
  bank/web steps. The fallback plan names the chapter-map need.
- `web/src/lib/answerPipeline.ts` — `revisionContinueInfo(question,
  answer)`: the UI half. It detects a revision ask (or a Remaining /
  Tap Continue ending, or a long answer), parses the remaining
  topics, and builds the exact Continue message naming them.
  A completed revision returns null. A revision part that forgot
  its ending still earns the button — that missing ending is the
  defect being repaired.
- `web/src/components/shell/Exchange.tsx` — shows the liquid-glass
  Continue button (`data-testid="continue-revision"`, glass host +
  `GlassLayer` with the pill optics from
  `web/src/components/liquid-glass-jeeguru/preset.ts`) under a
  finished latest answer only, with "Next: <topic> · N topics
  left in this chapter" beside it. The stopped-answer Continue
  keeps its place and sends the same message when one exists.
- `web/src/AuthenticatedApp.tsx` — passes `onContinue` only for
  the latest exchange while nothing is running, and sends the
  message Exchange built (falling back to the plain resume line).

## Tests

`tests/test_answer_pipeline.py` (CI-run) carries
`RevisionContinueTests`: prompt contract markers, planner intent
and notes-first ordering, and the TS helper's parity markers.
The button itself is proven in real Chrome with a fixture
exchange (revision part with Remaining topics, a short revision
part with no ending, a completed revision, and a plain short
answer) before landing.
