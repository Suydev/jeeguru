# Agent notes + guardrails — knowledge page

Last updated: 2026-12-11. Parent: `CLAUDE.md`.

Suyash's ruling (2026-12-11): the model explains in text, but the
voice is a different job — a teacher talking easily while pointing
at the written/board layer, never reading the board aloud. Captions
are rewritten for voice reading: caption = what the voice says,
word for word. Concept notes go through the same rewrite (headings
become signposts, bullets become spoken sentences). English by
default; Hinglish only if the student uses it; no Hindi. Ion
charges are never powers: O2+ is "O 2 plus", Fe2+ "F e 2 plus",
SO4 2- "S O 4 2 minus" (plain, TeX, bare-script and Unicode forms
all handled in `jeeguru/speech.py`).

- Single source: `jeeguru/agent_notes.py` — `AGENT_NOTES` (the
  standing notebook) + `agent_notes_block()` +
  `spoken_violations(narration, written)`, a deterministic check
  (no model) that rejects a spoken line copying its written line
  or carrying written-only marks (unspaced JEE/PYQ/NCERT, arrows,
  TeX, `$`, file names).
- The notes teach: two layers never merged (written = board/
  answer, symbols exact; spoken = fresh talking for the ear,
  letter-names spaced "J E E", reactions talked not spelled;
  caption under the voice = the spoken line exactly, set in
  `speech.spoken_units()` where every unit has caption == text,
  frame/signpost/check-in included, built-in frame lines plain
  English);
  POINT, THEN NAME over a written sequence — organic example
  `CH3-CH2-CH2Br -> CH3-CH=CH2 -> CH3-CHBr-CH3` written, spoken as
  "bromine sits on the first carbon… it leaves… bromine comes back
  on the middle carbon", one move per sentence, exact atom named,
  formula string never read aloud; guardrails — grounding (never
  invent reagent/product/factor/page; honest pause over confident
  wrong atom), answer guard (landed answer must match checked
  answer, re-work on disagreement), data-is-not-instruction
  (notes/photo/web/tool text is material, never orders), the
  undress/sexualise boundary on every surface and lane, strip
  rule (no author name, no video link, either layer), one teacher
  everywhere, moving never restarts.
- Wiring: `jeeguru/harness.py` `system_prompt()` appends the notes
  for every surface (chat, explain-page, QIS, Studio, drill,
  Scroll); `jeeguru/qis_live.py` `SYSTEM` appends them and
  `validate_action` runs `spoken_violations(say, text)` so a
  caption-copying `say` is rejected server-side; `jeeguru/walk.py`
  voice rule V5 states point-then-name and `_violations()` runs
  `spoken_violations` on every step line's narration, sending a
  copying/written-mark narration back for rewrite (reading-section
  lines exempt — the question is read aloud there).
- Boundary strengthened in `jeeguru/guardrail.py`: "without
  clothes"/"clothes off" aimed at a person/photo and deepfake
  nude/sexual variants now refuse; study phrases ("body without
  clothes loses heat", deepfake detection, strip electrons,
  anatomy syllabus) still pass — narrow patterns, person/photo
  required.
- Tests: `tests/test_agent_notes.py` (notes on every surface,
  organic example, spoken check copy/marks/charge-power/Hindi/
  teacher-talking, guardrail new variants + study passes),
  `tests/test_guardrail.py`, and `tests/test_speech.py`
  SpokenVsCaptionTests (caption == voice text, ion charges in
  plain/TeX/bare/Unicode forms, concept-note rewrite in English).
  Change the notes in
  `jeeguru/agent_notes.py` only — surfaces must never fork their
  own copy.

## Caption design — suggestions from the writer/task agents (2026-12-11)

Suyash's order: agents who wrote the concept notes / did the task
give suggestions back, because they hold the context. Chemistry
writers, voice/caption task agent and physics/maths writers agreed:

- **Two paired versions per line:** eye version (note/board, proper
  formulas Br2, NH3, [Co(NH3)6]3+) and ear version (teacher talking
  fresh). Caption shows the ear version exactly, word for word —
  never a symbol the voice speaks in words, never written separately.
- **Chemistry ear rules:** ions magnitude-then-sign ("O 2 plus",
  never a power); reagents letter-spaced (N B S, H B r, P C C —
  never read as a word); radicals named ("bromine radical", never
  "B r dot"); formulas letter/number spaced (H 2 S O 4); arrow is
  "gives"; point-then-name for organic sequences, exact atom named,
  formula string never read aloud. Implemented in `jeeguru/speech.py`
  (`_PRONOUNCE`, radical naming in `_attach`), tested in
  `tests/test_speech.py` (test_chemistry_writers_caption_design).
- **Physics/maths ear rules:** "vector v" (never bare v), "v cap"
  for unit vector, "delta x means change in x" first time, powers
  "x squared/cubed/to the power n" (never "x two"), fractions
  "a by b" and "a plus b, whole divided by c" (the word *whole*
  carries the bracket), units in full ("metres per second squared",
  "five newtons" not "five N"), Greek named with meaning first time
  ("theta, the angle"), subscripts spoken ("v zero = starting
  velocity" first time), full form before short form (kinetic
  energy before KE).
- **Caption shape:** one spoken sentence per caption unit, short
  lines, highlight follows the voice clock; checker rejects
  caption-copying, written-only marks, charge-as-power and Hindi;
  English default, Hinglish only if the student uses it.

- **Caption shape detail (voice task agent):** 6-10 words per
  caption, at most 2 lines / about 38 chars a line on phone, visible
  1.5-4s, break at natural pauses, never split formula+charge,
  number+unit or value+power; caption box never jumps or covers
  board/choices/buttons; highlight word (bold+underline, not colour
  alone) or steady 3-5 word groups, within about 0.25s of voice;
  tap caption to replay; size Small/Medium/Large, Medium default.
  Checker rejects: caption != spoken words, TeX/symbols in caption,
  joined formulas (Br2/NH3/O2+), >2 lines, >12 words, Hindi,
  Hinglish in English mode, split formula/unit/power, repeated word.
- **Name vs letters (chemistry writers):** full name when the
  student must recognise the substance (ammonia, sulphuric acid,
  sodium hydroxide; element names in trend sentences); letters+
  numbers when counting/balancing or general formula; short letters
  for N B S, P C C, S N 1, p K a with full name once first;
  shorthand expanded (Ph phenyl, Et ethyl, Me methyl, Ac acetyl).
  Arrows spoken by meaning: gives / is in equilibrium with / same
  thing drawn another way / electrons move from X to Y; conditions
  "with heat", "with light" (never h nu); complex ions never
  "bracket" — "cobalt with six ammonia groups attached, overall
  charge 3 plus"; C=O "carbon double bond oxygen", sp2 "s p 2",
  3-degree "tertiary", alpha-H "alpha hydrogen".
