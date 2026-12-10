# The Interactive Solution walk — design and build records

Jeerag's walk ("Walk me through it") plays a question's solution as a
handwritten whiteboard lesson: the solution is written by hand on a digital
board while a teacher voice speaks, the student answers small gates along
the way, and stuck points open simpler side explanations that return to the
exact line they left. It is modelled on Quizrr's QIS (Quizrr Interactive
Solution), studied from a full screen recording of a real session
(`jeerag-redesign/QIS-RECORDING-STUDY.md`) and from the player's own code
(`jeerag-redesign/QIS-CODE.md`, `QIS-DEEP-ANALYSIS.md`).

## 1. The design target

- **Handwritten board, written live.** The solution appears stroke by
  stroke, left to right, as it is spoken — not as finished text. The pen
  is a small glowing amber nib dot sitting exactly on the stroke being
  drawn; no pen or hand graphic is shown.
- **The board never clears inside a lesson.** Ink only accumulates;
  earlier lines scroll up as the camera follows the writing down. The
  single erasure in the design is a detour panel's ink being wiped when
  the detour ends. A different solution (Standard vs an alternate route)
  is a separate lesson with its own fresh board.
- **Voice leads, pen follows.** The teacher voice speaks clause by
  clause and each board piece starts as the voice reaches its clause.
- **Reading phase first.** Every lesson opens by reading the question
  aloud in full (about 13–15% of lesson time) while a Given/Find block is
  written by hand on the board in step with the reading, and a red laser
  dot underlines each clause of the typeset question in the side panel.
  A "Skip reading" pill exists only during this phase.
- **"Your turn" gates.** At authored points a written sentence carries a
  dashed blank; the student picks from lettered chips (2–3, plus a Hint
  button). A correct pick is written into the blank in green and the
  lesson continues. A wrong pick is written in pink with a ✗, an earlier
  line that proves it is underlined, the pick is held, erased, and the
  question is re-asked. There is no timer and no auto-advance — the
  player waits in silence.
- **Check-ins.** At a line boundary the lesson can ask "Clear so far?"
  ("Yes, go on" / "Something isn't clear").
- **Stuck detours return to the exact line.** Lines that carry a circled
  "?" margin mark register in a "Stuck on a step?" list, phrased as
  student questions ("Why only the top product?"). Opening one dims the
  board, underlines the host line in pink, and writes a simpler
  explanation inside a "STUCK HERE? A SIMPLER WAY" panel while the main
  lesson clock freezes. On exit the panel ink is erased and the lesson
  resumes at the host line's next step.
- **Camera.** Fully zoomed out for reading; a working zoom following the
  pen (about 6–8 lines visible) during writing; a zoom back out to the
  whole board at the end. Diagrams are drawn on the board by the same
  pen, right of the writing column, and stay in frame once drawn.
- **Colour discipline.** White ink for the working; yellow for Given/Find
  headings, lesson titles, above-line side computations, cancellation
  highlights and section headings; green for correct gate fills and the
  final answer box; pink for wrong picks, detour host lines and detour
  annotations; blue/purple reserved for diagram elements.
- **End of lesson.** The answer is restated with the option boxed in
  green with a ✓; the Standard lesson then writes a short "Key points"
  section. An end bar offers the next alternate solution, a similar
  question, and "Rate this lesson" — a feedback modal with 5 stars,
  reached only from that button. Alternate-route lessons are watch-only:
  no gates, no check-in, no Key points (they still read the question and
  carry detour topics).

## 2. The build decision

The walk runs on **Quizrr's extracted QIS player code, adapted to
jeerag's questions and voice — not a recreation in jeerag's own code**.

- The player code was captured on 2026-12-06 from Quizrr's publicly
  served static assets — the app shell, both JS bundles and their source
  maps are public, and the source maps carry the full original source.
  No login was used or needed for the code. It lives in
  `jeerag-redesign/qis-code/` (the player runtime, the whiteboard engine
  `engine/board.js`, the lesson player `engine/lesson5.js` — the lesson
  format is called "format 5" — plus the host-side QIS source).
- Lesson *content* is not part of the code capture: questions, authored
  scripts and voice clips are served per question behind the signed-in
  API.
- The host app embeds the player in a frame and talks to it over a
  MessageChannel (`createRuntime`, then an `init` message carrying the
  question, the lesson bundle and the theme). Jeerag's side supplies its
  own lesson bundles in the same format.

## 3. The lesson bundle structure

One lesson, as the player consumes it:

- `guides/<qid>.<lang>.json` — the teaching script for one language
  (`hi` | `en`)
- `guides/<qid>.<lang>.audio.json` — that language's voice-clip map
- `guides/<qid>.<lang>.timing.json` — word-level timings for the clips
- `guides/<qid>.board.json` — the board sidecar, shared by both
  languages: per-line `lasers`, `hands`, `cues`, plus `sides` (the stuck
  detours), `answers` (the gates) and `mistakes`
- The bundle wrapper is `{files, clips, expiresAt, version}` — signed
  URLs per file and per voice clip; the host re-posts a fresh bundle
  when links near expiry.

A real captured bundle (QFT-2 Q1, from the signed-in API; full record in
`quizrr-study.md` §4): lesson key `JEEM0FB6FE4B`, about 4 minutes,
4 teaching points, 17 board lines, 6 common-mistake entries, 3 stuck side
lessons, 1 alternate route ("The exact-differential way"), a written key
point, and 134 voice clips with English and Hindi bundles both present.

## 4. The voice standard

- One teacher voice across the whole lesson, in the student's chosen
  language (Hinglish / English in the studied product; the picker offers
  a "Use for all lessons" choice).
- The voice reads the question word-for-word first, speaks each line as
  it is written, speaks the detour explanations and the Key points, and
  falls silent at gates — no nagging, no countdown.
- In jeerag the same QIS voice standard is carried by one shared voice
  module across surfaces (answers, cards, sheets, Explain, drill
  solutions): short spoken units, the teacher resting between them, and
  maths read as spoken maths. The walk's own player and clips were left
  byte-identical when that module landed (commit `93ed2296`).

## 5. Landing and proof state

- **Live:** commit `b2358cbe` on jeerag master — the walk runs the
  adapted QIS player on jeerag's questions.
- **Proven:** the live walk plays up to the first question gate.
- **Not yet proven:** the final stretch — the wrong-answer detour and
  the star rating — has not been played end-to-end on a real phone. The
  open task is a phone check: one full lesson (any answer → "Walk me
  through it"), confirming the wrong-answer detour and the star rating.
- The QIS player runtime does not run in the Obscura test browser (it
  crashes in that engine), so the remaining proof route is the real
  phone, not the test browser.
- Walk robustness on record: an interrupted walk is mirrored to storage
  and restored after a page reload, and the walk mount shows an
  "Opening the walk…" state (commit `31dfff32`).
- Generation note: a generated walk currently takes about 80 seconds,
  all-or-nothing; a streaming design for walk generation is flagged in
  the records as its own future project, not a patch.

## 5a. Walk quality rules (2026-12-10, from Suyash's live session)

- **Voice can no longer lose its race.** The clip prefetch runs both
  languages at once with a small pool of sections in flight, the mount
  deadline is 30 s, and a walk that still opens silent says so under
  the player ("Voice couldn't load this time") and logs it — silence
  is never invisible again. The player gate carries a slow-but-healthy
  voice stub so the race stays tested.
- **Statement style on the board (manual B6–B8).** Board text never
  ends with a colon and "::" never appears (the worked example writes
  "mass m", not "mass m:"); a line may not name a diagram or figure it
  does not carry; every equation is copied from, or derived on the
  board from, the supplied answer — the checker flags a walk equation
  that sits one symbol away from an answer equation (the
  `fR = I_c m α` garble) and sends the walk back for regeneration.
- **Detours are spoken lines, not paragraphs (manual D2).** A detour
  body is 3–6 short sentences, one idea each; the player writes them
  onto the board one at a time, like bullet points, and the voice
  fetches exactly those sentences.
- **Step headings are written on the board.** The adapter writes each
  step's title as its own board line at the step's start (the studied
  product writes its section headings the same way) and speaks it.
- **Gate options typeset their maths.** Bare formula text in a gate
  option, the gate prompt or the question panel is wrapped in $…$
  automatically, so choices render exactly like board lines.
- **Concepts and the seek rule (manual K1–K2).** Every walk carries
  2–6 concept marks ({id, title, stepId}); the player's segments ARE
  the concepts, and every seek — drag, segment tap, arrow keys — and
  every resume lands on a concept start, never mid-concept. The saved
  position stores the segment index (clip durations are estimates
  until the audio loads, so a saved time can drift; an index cannot).
  Walks without marks fall back to step starts as the snap points.
- **Citations never reach the voice.** Citation markers are collected
  for the evidence capsules, then stripped from board text AND
  narration at generation; the serve path strips the whole payload
  again, and the adapter's shared clean() strips once more — a cached
  walk cannot serve a file name to the board or the voice.
- **The board is the Space's board.** Flat matte #0c0f14, edge to
  edge, no card frame (a later theme rule re-rounded it once; the
  flat rule now carries the modal in its selector so it wins at any
  order). Walk popups — the line menu, the detour banner, the steps
  tip, the settings popover — and the controller strip share one
  glass material recipe in the vendor styles; the kit's true canvas
  glass conversion belongs to the Apple rebuild's Phase 3.
- **The drag lens.** While scrubbing, a glass lens pill rides the
  pointer over the segment rail and stretches with drag speed;
  releasing lands on the concept start under it.

- **Every visual is drawn live — the figure ladder (manual FG1–FG6).**
  Suyash's rule (2026-12-10): "all visuals — literal drawing, anything.
  Live pen drawing, no popping in from nowhere", and "if undrawable,
  draw it by bare hand". The ladder: (1) spec-drawn by checked kit code
  — the kit grew three kinds: `rolling` (ring/disc/sphere on flat or a
  slope; centre, contact, weight, normal and the spin sense all
  computed from rolling without slipping — the spin has no field, so it
  cannot contradict the travel), `flow` (process/chain/flowchart on the
  D2 pattern: parts + labelled joins, a small in-kit layered layout —
  no D2 engine embedded; parts drawn first in written order, joins
  after; a looping, disconnected, dangling or over-layered slip is
  rejected whole), and the existing kinds; (2) bare-hand `freehand` —
  the model's own pen strokes in a fixed 480×360 box, validated before
  serving (only M L C Q A Z commands, every coordinate in the box,
  stroke count and total length sane, labels are pen-written text,
  never letters drawn as strokes); (3) words only when even freehand
  fails. A popped-in ready-made image is banned at every tier: older
  cached walks' image diagrams now wipe in like a pen pass (vendor
  `.l5-q-img img` and the fixture player's `.walk-diagram img`).
  `chem-reaction` and `mechanism` cannot be drawn by the walk board
  (they render only on flat surfaces through the async chemistry
  engine), so in a walk they are undrawable: the cleaner drops them and
  the drop is recorded; any dropped figure — unknown kind, failed
  check, walk-undrawable — becomes a `_violations` complaint, so
  generation regenerates or fails honestly instead of serving a walk
  that promised a picture. The drop record never reaches a store or a
  student. Honest limits, seen by eye at phone size: freehand apparatus
  and waveform sketches read well; a human-eye ray sketch came out
  rough and its rays stopped at the lens instead of reaching the
  retina — where the geometry IS the physics, freehand can mislead, so
  optics stay with the checked lens/mirror kinds and freehand is for
  shapes whose exact geometry does not carry the lesson. Long reagent
  labels on a horizontal flow chain are readable but cramped; fewer
  parts or `direction: "down"` gives them room. Proof: figure gates
  4/4 at 390×844 for circuit, lens, incline (regression) and rolling,
  freehand, flow-decay, flow-reaction, with ink-growth series recorded;
  kit test and `tests/test_walk_figure_ladder.py` green.

## 6. What the walk does not include

- **No notes/transcript artefact in the walk** — by Suyash's order.
  (The studied product shows a "Your notes from this lesson" sidebar
  card; jeerag's walk deliberately leaves that artefact out.)

## Records

| Record | Where |
|---|---|
| Feature spec (original request, 2026-12-05) | `jeerag-redesign/INTERACTIVE-SOLUTION.md` |
| Real-session recording study | `jeerag-redesign/QIS-RECORDING-STUDY.md` |
| Player code study | `jeerag-redesign/QIS-CODE.md` |
| Deep code analysis | `jeerag-redesign/QIS-DEEP-ANALYSIS.md` |
| Extracted player + host source | `jeerag-redesign/qis-code/` |
| Captured lesson bundle | `quizrr-solution-study/qis-evidence/QFT2-Q1-lesson-bundle.json` |
| Landing / proof entries | task list (walk live entry; phone-check entry, open) |
