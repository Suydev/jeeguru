# JEE Guru — QIS Live Teacher: Outer Design + Question Reading/Writing

**Design Round A (outer part).** Companion: Opus owns inner board behaviour
(tool calls, drawing, self-vision fix loop). This spec owns everything the
student sees around the board, plus the question-reading ritual and the
writing feel. Where the two meet, this spec defines the contract (§8) and
does not design the tool internals.

**Worked example used throughout** (from the reference screenshot):
> One mole of an ideal monatomic gas is taken through the process
> A → B → C shown in the P–V diagram. The temperature of the gas at C is
> four times its temperature at A. The ratio of the total heat supplied
> to the gas in the process A → B → C to its internal energy at A is:
> A) 19/5 · B) 3 · C) 13/3 · D) 5. Student marked **C**.
> Diagram: A = (V₀, P₀), B = (V₀, 2P₀), C = (2V₀, 2P₀) [V_C derived, not labelled].

Canonical solution the teacher will produce live (for script timings below):
T_A = P₀V₀/R; T_B = 2T_A (constant V, P doubles); T_C = 4T_A ⇒ V_C = 2V₀.
Q_AB = C_V·ΔT = (3/2)R·T_A = 1.5 P₀V₀. Q_BC = C_P·ΔT = (5/2)R·2T_A = 5 P₀V₀.
Q_total = 13/2 P₀V₀. U_A = (3/2)RT_A = 3/2 P₀V₀. Ratio = 13/3 → **C, marked
answer is correct.**

---

## 0. Decisions up front (the five that shape everything)

1. **Live means no fake playback furniture.** The reference shows
   "Step 4 of 12" and "1:45 / 3:36" because Quizrr plays a pre-made file.
   A live teacher does not know it will take 12 steps or 3:36 — a doubt
   can add two minutes. Showing invented numbers would be a lie the
   student catches the first time they interrupt. **Replace step count +
   clock with a phase strip** (Read → Plan → Solve → Check → Done) and an
   honest elapsed timer only if needed (see §1.6). Standard/Alternate
   toggle also dies in live mode: there is one live teacher; "another
   way" becomes a spoken request / doubt chip, not a parallel file.
2. **Phone portrait is the product; the rail is the luxury.** On phone
   the board owns the screen, the question lives in a bottom sheet with
   a peek strip, and every control lives in one bottom dock. Nothing
   essential is behind a hamburger.
3. **Speak is the primary button, always visible, tap-to-toggle** (not
   press-and-hold). It is the one thing the reference does not have and
   the whole point of the change. It never moves, never hides.
4. **The board never clears and never lies about state.** Every state
   (thinking, listening, waiting) is shown in plain student words in one
   fixed place — the status line in the dock — never as a spinner alone,
   never with mechanism words ("streaming", "model", "tokens" banned
   on screen).
5. **No notes card during the lesson** (Suyash's earlier order stands;
   §6 reconciles with the reference and flags the one open decision).

### Assumptions (flagged, each with fallback)

| # | Assumption | If wrong |
|---|---|---|
| A1 | Neerja clips arrive as whole-phrase audio files, no word timestamps. Highlight sync is therefore phrase-level, driven by clip start/end. | If word timings exist, tighten §2 highlights to word level; nothing else changes. |
| A2 | Teacher emits structured events (say-this, write-this, highlight-span, gate, detour) interleaved, not raw text the client must parse. Contract in §8.3. | Client-side parser becomes a build slice of its own; UI spec unchanged. |
| A3 | Voice input = Web Speech API en-IN, interim results available, may be absent (some browsers). | Typed doubt box is the always-available fallback (§4.7); Speak button becomes "Ask" opening the same sheet. |
| A4 | Student's marked answer + correct answer are known at entry when launched from a drill; absent when launched from chat/photo. | Options render without Marked pill; correct option revealed only at Check phase either way (§2.5). |
| A5 | Question stem arrives as structured spans or can be span-split client-side by sentence/clause. Figure arrives as an image with alt text. | Fallback: whole-sentence highlight; figure card still pinned/zoomable. |
| A6 | Existing board world coordinates are kept: world width 760 (phone) / 1080 (desktop), camera scale + pan (current `InteractiveSolutionWalk.tsx`). | §3 numbers are in world units and rescale linearly. |
| A7 | Hinglish/English toggle stays; it changes teacher speech + board words, not maths. Mid-lesson switch applies from the next sentence, never re-reads. | — |
| A8 | One live session = one question. "Next question" starts a fresh board. | Multi-question board needs a board-chapter divider design (not in scope). |

---

## 1. Outer layout

### 1.1 Breakpoints and regions

Three layouts, container-width driven (the walk can be inline in chat or
full-screen; use the mount's width, not the window's — current code
already measures its viewport with `ResizeObserver`, keep that).

| Layout | Width | Shape |
|---|---|---|
| Phone | < 640px | Board full-bleed; question = bottom sheet (peek/expanded); dock fixed bottom |
| Tablet | 640–1023px | Board left, rail right 300px; dock spans board column only |
| Desktop | ≥ 1024px | Board left, rail right 360px; dock spans board column only; whole player max-width 1440px, centred, 16px page gutter |

Reference proportions check (desktop): board ≈ 72% / rail ≈ 28%. At
1280px viewport: gutter 16 + board 872 + gap 16 + rail 360 + gutter 16
= 1280. Board share of inner width = 872/1248 ≈ 70%. Close to reference;
rail is wider than reference's because our rail also carries Speak-side
cards (stuck chips) that reference puts there too. Do not exceed 380px
rail — board writing legibility (§3.2) depends on board width.

### 1.2 Phone portrait (390 × 844 reference, the design centre)

Vertical budget, top to bottom, `100dvh` (dynamic viewport height so the
browser chrome collapsing does not jump the dock):

```
┌────────────────────────────────────────────┐ 0
│ Top bar                              52px  │  title · phase · close
├────────────────────────────────────────────┤ 52
│                                            │
│              BOARD (flex)                  │  ≈ 844 − 52 − 64 − 84
│         dark, edge to edge                 │  = 644px at 390×844
│                                            │
│   ┌─ doubt chips (only when offered) ─┐    │  floats 12px above peek
│   └───────────────────────────────────┘    │
├────────────────────────────────────────────┤
│ Question peek strip                  64px  │  drag handle + 1 line + fig thumb
├────────────────────────────────────────────┤
│ Dock: status line 20px + controls 56px     │  84px + safe-area-inset-bottom
└────────────────────────────────────────────┘ 844
```

- **Top bar 52px**, Liquid Glass over board colour (board scrolls under
  it only during manual scroll-back; normally board content starts
  below it). Left: "Interactive solution" small caps 11px, under it the
  current phase in plain words ("Reading the question", "Solving
  together", "Your turn", "A simpler way", "Checking the answer") 15px
  semibold, one line, ellipsis. Right: language pill (Hinglish|English,
  28px tall, 44px touch height via padding) and close ✕ (44×44).
  No Standard/Alternate toggle (Decision 1). No step count.
- **Board** flexes; minimum usable height 420px. On short screens
  (landscape phone, split view) the question peek collapses to a 44px
  "Question" button in the dock and board takes the space (§7.4).
- **Question peek 64px**: glass sheet, top corners radius 20px, drag
  handle 36×4px centred, row: figure thumbnail 44×44 (if figure exists)
  + first line of stem, 14px, 2 lines max, ellipsis + chevron-up.
  Tap or drag up → expanded sheet (§1.4). During the reading ritual the
  peek is *not* used — the sheet auto-expands (§2.2).
- **Dock 84px + safe area**: two rows. Row 1: status line (§1.6), 20px,
  13px text, centred-left. Row 2: controls (§1.5), 56px.
- Doubt chips float above the peek, right-aligned column max 3, only in
  states where they make sense (§1.7). They never cover the active
  board line: board camera keeps active line ≥ 140px above peek top.

### 1.3 Tablet / desktop rail

Rail 300px (tablet) / 360px (desktop), gap 16px, own scroll, cards
stacked with 12px gaps, radius 16px, 1px border, panel background
(§1.8 tokens):

1. **Question card** — "QUESTION" label 11px caps, stem 15px/1.55,
   figure below stem (max-height 220px, tap to zoom §2.6), options
   A–D as rows 48px min-height, letter chip 24px circle, maths rendered,
   Marked pill on student's pick. Highlight/underline states from §2
   apply here identically.
2. **Stuck on a step? card** — title 15px semibold, one-line plain
   subtext "A simpler way, then back to the same line", doubt chips as
   full-width rows 48px (§1.7). Hidden entirely when no chips offered
   and teacher is mid-sentence — an empty card is clutter; the card
   appears with a 150ms fade when the first chip exists.
3. **Your photo card** — only after attach (§5): thumbnail + "On the
   board" state. Absent otherwise.
4. **No notes card** (§6).

Top bar on desktop mirrors reference: left title + phase, centre phase
strip (§1.6), right close. Bottom bar under board column: language
toggle left, Start over, status line centre, Pause pill right — but
Speak + attach join it (§1.5), so desktop bottom bar is the same dock,
wider. One dock component, two widths. Do not maintain two control sets.

### 1.4 Question bottom sheet (phone)

Three detents: **peek 64px** (default while solving), **reading 46dvh**
(auto during §2 ritual; board visible above showing Given/Find being
written — this split is the whole point), **full 88dvh** (student drags
up or taps figure; for re-reading/zoom). Drag with velocity snap,
150–250ms spring, reduced-motion = instant (§7). Scrim only at full
detent (black 40%); at reading detent no scrim — board stays live and
tappable (tap board = pause/resume, §1.5). Sheet content = same
QuestionCard component as rail, full width, padding 16px, stem 16px/1.6
(phone reading size, larger than rail), options 52px rows.

While sheet is at reading/full detent, dock stays visible and Speak
stays reachable — a doubt about the question itself is the most likely
doubt at that moment.

### 1.5 Dock controls (the clutter answer)

Exactly five controls, fixed order, never reordered by state:

```
[ ⏸ Pause ]  [ 📎 ]  [  🎙 Speak to teacher  ]  [ ? ]  [ Question ]
  48×48      48×48        flex, 56px tall       48×48    phone only*
```

*On tablet/desktop the Question button is absent (rail shows it);
dock centres Speak with Pause left, attach + stuck right.

- **Speak** is the only filled, accent-coloured, labelled pill. Label
  changes by state: "Speak" → "Listening… tap to finish" → "Teacher is
  answering". Icon + label always (icon-only mic is ambiguous).
- **Pause/Resume** 48×48 glass circle, icon swaps; label in status line
  ("Paused — tap Resume or Speak"). Pausing freezes voice + pen at the
  exact syllable/character (§3.4); it never skips ahead on resume.
- **Attach** 48×48 glass circle, paperclip/photo icon, opens §5 sheet.
- **Stuck (?)** 48×48 glass circle; tap = "I'm stuck on this line"
  immediate detour request + reveals chips. This is the phone home of
  the reference's "Stuck on a step?" card.
- **Question** (phone) toggles sheet peek ↔ reading detent. 48×48,
  document icon. (Peek strip tap does the same; redundancy is fine,
  both are discoverable.)
- Start over, language, feedback, settings: **not in dock**. Language
  in top bar; Start over + Feedback + voice speed inside a "•••" menu
  in top bar next to close (glass popover). Reference puts all of these
  in the bottom bar; on a 390px phone that bar would hold 7 targets —
  clutter that buries Speak. Desktop may surface Start over in dock
  left (space exists); phone may not.

Touch targets: every control ≥ 44×44 hit area, ≥ 8px gaps. Dock row
height 56px gives Speak a 56px target — deliberately the biggest.

### 1.6 Status line + phase strip (honest progress)

Status line (dock row 1) is the single source of "what is happening",
plain words, 13px, with a small state dot/orb left:

| State | Status text (EN) | Dot |
|---|---|---|
| Loading | "Opening your lesson…" | pulsing grey |
| Thinking (teacher preparing) | "Teacher is thinking…" | pulsing accent |
| Speaking | "Teacher is speaking" (+ caption §4.5 if enabled) | steady accent |
| Writing only (voice gap) | "Writing on the board…" | steady white |
| Listening | "Listening — speak now" | red pulsing + level meter |
| Waiting for you (gate) | "Your turn — take your time" | gold steady |
| Detour | "A simpler way — then back to the same line" | gold steady |
| Paused | "Paused" | grey |
| Checking figure | *(silent unless > 800ms)* "Checking the drawing…" | pulsing grey |
| Stall/offline | §7.3 texts | amber |
| Done | "Done — nice work" | green |

Phase strip (desktop top-centre; phone: phase word in top bar only):
five dots labelled Read · Plan · Solve · Check · Done, current filled
accent, past filled muted, future hollow. It moves only forward except
detour (strip unchanged, gold dot badge on current phase). No numbers,
no percentages, no clock. Elapsed time is **not shown** — a live lesson
is not a video; a clock creates rush. (Assumption flagged: if Suyash
wants session length for study logs, record it silently, show it only
on the Done card.)

### 1.7 Doubt chips placement

Chips are teacher-offered, context-specific ("Where do C_V and C_P come
from?", "Why is T_B double?", "Show another way"). Rules:

- Max 3 visible. Phone: floating column above peek, right-aligned,
  each 44px min-height, glass, gold "?" icon, text 14px, max-width
  78vw, ellipsis. Desktop: rows inside Stuck card.
- Offered only at: end of a board line (briefly, until next line
  starts), gate waiting, paused, detour end, done. **Never** while
  teacher is mid-sentence — chips popping during speech steal attention
  and invite taps that barge in accidentally.
- Tapping a chip = asking that doubt (§4.6 detour flow). Chips expire
  when the teacher moves two lines past their anchor line.
- The permanent "?" dock button covers "stuck but no chip matches".

### 1.8 Visual tokens (Liquid Glass + board)

Board is always dark (chalkboard), in both app themes — reference and
current player agree; a light board would kill the handwriting feel.

| Token | Value | Use |
|---|---|---|
| `--board-bg` | `#0B0E13` with radial vignette to `#05070A` edges | board |
| `--board-ink` | `#F5F2EA` (warm white, not pure #FFF — chalk) | main writing |
| `--board-muted` | `#9AA3B2` | old lines after camera passes? No — see §3.5; used for labels |
| `--board-gold` | `#E8B34B` | detour, "your turn", given-value underlines |
| `--board-accent` | `#6EA8FF` (Apple-blue family, dark-mode) | highlights, Speak, links, phase |
| `--board-good` | `#4ADE80` | correct gate mark, correct option at Check |
| `--board-bad` | `#F87171` | wrong gate mark only, never for student generally |
| Glass (over board) | `rgba(28,32,42,.62)` + `backdrop-filter: blur(18px) saturate(1.4)`, 1px border `rgba(255,255,255,.14)`, inner top highlight `inset 0 1px 0 rgba(255,255,255,.18)`, radius 16–20px | top bar, peek, dock, chips, sheets |
| Rail card | app panel token (light/dark aware), radius 16, border 1px | question/stuck cards |

Glass rules: glass only for chrome floating over the board, never for
rail cards (they sit on app background), never nested glass-on-glass
(chips over peek: chips get the stronger blur, peek stays). Fallback
where `backdrop-filter` unsupported/slow (§7.4): solid `#161B24` at 96%
opacity — same layout, no blur. Specular edge + neutral tint per the
settled Liquid Glass direction; no coloured glass, no glassmorphism
pastel.

Type scale (chrome, not board): 11 caps label / 13 status / 14 chip /
15 card title + top-bar phase / 16 stem phone. Five sizes max per
screen. Board type in §3.2.

### 1.9 State → layout matrix

| State | Board | Question sheet/card | Dock | Chips |
|---|---|---|---|---|
| Loading | Board bg + centre orb + "Getting the board ready…" | Skeleton stem lines | Disabled, Speak greyed | — |
| Reading (§2) | Given/Find writing | Auto reading detent / rail highlight live | Pause + Speak live | — |
| Solving | Lines writing, camera follows | Peek / rail static | All live | At line ends |
| Thinking | Pen rests, last line complete, soft spotlight stays | Unchanged | Speak live (barge-in allowed) | Offered |
| Listening | Dimmed 15%, "listening" ring on dock | Unchanged | Speak = finish button, level meter | Hidden |
| Gate waiting | "Your turn" blank on board, camera holds | Options may highlight | Speak live ("ask instead of answering" allowed) | Offered |
| Detour | Gold box in board flow (§3.6) | Unchanged | "Back to the solution" pill appears above dock | Hidden |
| Paused | Frozen mid-stroke, ⏸ badge top-left of board | Unchanged | Resume + Speak live | Offered |
| Done | Final line + answer boxed, camera eases to show last ~3 lines + answer | Correct option green, Marked pill stays | Speak = "Ask about this", Start over in ••• | "Show another way", "One more like this" |
| Stall | Board kept exactly as-is (§7.3) | Unchanged | Retry in status line | Hidden |


---

## 2. Question reading ritual

The ritual is the product's signature: the teacher *reads with* the
student, the way the reference implies but a live teacher can actually
do — phrase by phrase, pen in hand. It runs once at lesson start, and
again (shorter) on re-read tap.

### 2.1 Span model

Stem is split into phrase spans before the lesson (A5). Each span:
`{ id, text, kind: 'setup'|'given'|'condition'|'find', boardNote? }`.
Worked example spans:

| # | Span text | Kind | Board note written while reading |
|---|---|---|---|
| s1 | "One mole of an ideal monatomic gas" | given | `n = 1 mol, monatomic` |
| s2 | "is taken through the process A → B → C" | setup | `A → B → C` (arrow drawn) |
| s3 | "shown in the P–V diagram." | setup | *(pen points at figure, §2.6)* |
| s4 | "The temperature of the gas at C" | condition | — |
| s5 | "is four times its temperature at A." | condition | `T_C = 4 T_A` |
| s6 | "The ratio of the total heat supplied to the gas in the process A → B → C" | find | `Find: Q_total (A→B→C)` |
| s7 | "to its internal energy at A is:" | find | `÷ U_A = ?` |

Figure givens are read off the diagram as their own spans (f1: "At A,
pressure P₀, volume V₀"; f2: "B is straight above A — same volume,
pressure 2P₀"; f3: "C is level with B — same pressure 2P₀"), each
highlighting the corresponding point/segment on the figure (§2.6).

### 2.2 Choreography (phone; desktop identical minus sheet moves)

1. **Entry (0–600ms).** Board empty except a faint title line the
   teacher writes first: the chapter/topic in small chalk caps, e.g.
   `THERMODYNAMICS · HEAT IN A PROCESS` (28 world units, muted). Sheet
   rises to reading detent (46dvh) over 300ms. Status: "Reading the
   question together".
2. **Greeting + intent (one sentence, ~3s).** Teacher speaks, pen
   idle: *"Let's read the question slowly first. I'll write down what
   we're given."* No board writing during greeting — voice leads, pen
   follows, the student learns the rhythm.
3. **Phrase loop (per span, §2.3).** Highlight span on card → speak it
   → write board note (Given column) → next span. Given notes collect
   under a gold-underlined `Given` heading written before s1; Find
   notes under `Find` heading before s6. Board layout: Given block
   left column (x=92 world), Find block below it, leaving the right
   ~40% of board width free for the teacher's own copy of the P–V
   sketch (§2.6) — drawn by the teacher, not pasted, because watching
   it drawn teaches axes.
4. **Figure reading (f1–f3).** Sheet figure gets point highlights;
   simultaneously teacher draws axes + A, B, C on board right side,
   segment A→B vertical, B→C horizontal, labels P₀, 2P₀, V₀. V_C left
   unlabelled with a chalk `?` — the first small mystery, named aloud:
   *"We don't know the volume at C yet. The temperature clue will give
   it."*
5. **Options reveal (§2.5).** Options fade in one by one (120ms
   stagger) as teacher says *"And the choices…"*; Marked pill pulses
   once on C. Teacher does **not** comment on correctness yet.
6. **Plan sentence + focus question.** Teacher writes `Plan:` and one
   line — *"Heat in two parts: A→B, then B→C."* — then asks the focus
   question (gate type check-in, §3.7): *"Before we start — which part
   feels shaky: heat formulas, or reading the diagram?"* Chips:
   [Heat formulas] [Reading the diagram] [Both fine, go ahead].
   Answer sets detour depth later (e.g. "heat formulas" → C_V/C_P
   detour pre-armed at first use, exactly the reference screenshot
   moment). This is the "asks what to focus on" requirement, placed
   where a human teacher places it: after reading, before solving.
7. **Sheet settles.** On Plan start, sheet eases to peek (400ms);
   board camera glides to first solution line. Reading phase dot fills.

Total ritual for this question: ~45–70s of speech. Skippable: a
"Skip reading" text button in sheet header (44px) appears after 4s;
tapping writes all Given/Find instantly (fade-in, no pen), jumps to
step 6. Returning students will use it; first-timers must not be
forced. Skip is remembered per student after 3 uses → ritual starts
collapsed with "Read it with me" chip offered instead. (Assumption:
preference stored in student settings sync, §8.)

### 2.3 Highlight sync rules

- Active span: background accent at 22% opacity, radius 4px, text
  full ink; transition 120ms. Previous spans: given values keep a
  **gold underline** (2px, offset 3px) for the rest of the lesson —
  "one mole", "monatomic", "four times" stay visibly marked, like a
  student's own underlining. Find spans keep accent underline.
- Sync source: clip start event for that span (A1). Highlight leads
  voice by 80ms (eye lands before ear). If a clip stalls, highlight
  holds — never advances on a timer alone.
- Board note writing starts 250ms after span speech starts (teacher
  hears themselves say it, then writes — human order) and must finish
  within 600ms after speech ends; pen speed adapts (§3.3).
- Auto-scroll: sheet/card scrolls so active span is in upper third;
  smooth 250ms; never scrolls while student is touching the sheet
  (their finger wins; highlight continues off-screen, status line
  shows "Reading…" and a "↓ follow" pill appears to re-join).

### 2.4 Given/Find board block (permanent)

This block is the lesson's anchor: it is never cleared, and the camera
returns to it at Check phase. Format rules: short lines, symbols over
words (`T_C = 4T_A`, not "temperature at C is four times…"), gold
heading underline, values in white. Max 6 Given lines; if a question
has more, teacher groups (`n = 1, monatomic` one line). A given that
gets used later gets a small chalk tick (✓, gold, 60% opacity) drawn
beside it at moment of use — student sees the checklist empty out.
In the example: ticks land on `monatomic` (at C_V line), `T_C = 4T_A`
(at V_C line), `n = 1` (at Q_AB).

### 2.5 Options handling

- **Hidden until step 5 of ritual** (sheet shows stem+figure only;
  options area shows faint "Choices will appear here" — no, simpler:
  options area collapsed, sheet shorter; expands with stagger).
  Rationale: reading options before understanding the ask teaches
  option-hunting. Exception: student drags sheet to full → options
  shown immediately (their choice beats our ritual).
- **Marked pill** stays on student's pick all lesson, neutral colour
  (accent outline) — never green/red until Check.
- **Elimination writing:** when teacher rules an option out mid-solve
  ("ratio must exceed… 5 is too big? let's see" — only when genuinely
  derivable), option row gets chalk-style strikethrough (animated
  300ms left→right, muted ink) + 45% opacity. Student can also tap an
  option during gate-waiting to mark/unmark their own elimination
  (same visual, no judgement). Eliminations are reversible by tap.
  In this question the teacher likely eliminates nothing until the end
  (values 19/5, 3, 13/3, 5 are all plausible) — spec must not force
  eliminations for show.
- **Check phase reveal:** correct option row fills good-green at 16%
  + ✓; if Marked = correct (this example), Marked pill turns green
  and teacher says so plainly: *"You marked 13/3 — that's right. Now
  you also know why."* If wrong: marked row gets bad-red outline only,
  teacher names the likely slip (from gate history) before revealing.
  No marks, no score language anywhere (drills rule).

### 2.6 Figure in question: pin, zoom, point

- Figure card inside question card: white-on-transparent diagram
  inverted to ink-on-panel per theme; min height 160px phone,
  max 260px; caption none (stem already says P–V diagram).
- **Tap figure → full-detent sheet + pinch zoom** (1×–3×, double-tap
  toggles 1×/2×), pan when zoomed. Teacher pauses while figure is
  zoomed open (status "Paused — looking at the diagram"), resumes on
  close. A student zooming is a student thinking; never talk over it.
- **Pointing:** during f-spans and later references ("this vertical
  line"), a soft accent ring (28px, 2px stroke, 150ms scale-in)
  appears at the figure coordinate; segment highlight = accent stroke
  overlay along A→B or B→C. Coordinates come with the question data
  (A5); fallback if absent: ring at figure centre + teacher's board
  sketch carries the pointing instead. Board sketch is always drawn
  regardless — the card figure is reference, the board figure is the
  teaching surface, and annotations (ticks, `V_C = 2V₀` added later)
  happen on the board copy.
- **Pin:** long-press figure (or pin icon, 44px) pins a 120px-wide
  thumbnail to board top-right corner, glass-backed, stays through
  camera moves, tap to unpin. For diagram-heavy questions where peek
  sheet is too far. Default unpinned; teacher may auto-pin when the
  plan is diagram-first, saying so ("I'll keep the diagram up here").

### 2.7 Re-read on tap

Tap any stem span (44px effective row height via padding) → teacher
pauses current line at next clause boundary, re-reads that span aloud
with highlight, re-points figure if f-span, then asks via chips:
[Back to where we were] [Explain this part]. "Back" returns camera +
voice to the exact interrupted line (§4.6 return mechanics). Tap
"Given" heading on board → same for all givens, fast (no board
re-write, ticks pulse). Re-read never re-runs the whole ritual unless
student picks "Read the whole question again" from ••• menu.

---

## 3. Writing feel

### 3.1 The pen

- A small pen nib cursor (18px, chalk-white, slight shadow) sits at the
  writing point, tilts −12°, lifts (scale 1.15, opacity 0.6) between
  words/lines, travels to next line start in 220ms ease-out arc.
  It is the student's eye anchor — the reference's spotlight glow
  follows it: radial glow 340px diameter, white 6% centre → transparent,
  centred on active line, moves with camera (§3.5).
- Stroke reveal: each glyph/segment reveals left-to-right with a
  12px soft edge (mask gradient), not character pop-in. Maths tokens
  reveal as units (§3.2). Ink has 0.5px chalk texture noise at full
  zoom; at phone scale it must read as clean white — texture is
  garnish, legibility is law.
- Pen never writes during student speech (listening state) and never
  writes faster than voice (§3.3). Silence + writing is allowed only
  for short labels (`Given`, ticks, boxing the answer) ≤ 1.2s.

### 3.2 Handwriting + maths rendering

- Font: handwriting display for words (Caveat/Kalam class — final pick
  by legibility test at 21px screen size, §9 slice 1), maths in a
  matching handwritten-italic serif with true fractions. **Rule: maths
  is typeset (KaTeX-class), then styled** — handwriting font for prose
  words, maths renderer for symbols, sizes matched so `C_V = 3/2 R`
  reads as one line. The reference board writes "Monatomic" [sic] in
  script and fractions properly stacked; we copy the stacked fractions,
  not the spelling.
- Board world units (A6): line font 44 (phone world 760 → scale
  (390−24)/760 ≈ 0.48 → ≈21px on screen, the minimum legible chalk
  size) / 40 (desktop world 1080, board 872 → scale 0.81 → ≈32px).
  Heading 34 caps letter-spaced; labels (`Given`, `Your turn`) 30 gold
  or accent. Line height: prose 92 world, maths-with-fraction 128,
  gap 34. (Current code: phone tex 214 / text 150 heights — those
  include generous padding; new layout may tighten but must reserve
  full line height *before* writing starts so camera never jumps
  mid-line. Reserve-then-write is non-negotiable.)
- Max line length: 640 world phone / 880 desktop (≈ 34–40 chars prose).
  Teacher breaks lines at `=` or `,` — never mid-fraction, never
  orphaning a unit. Long derivations step down-left (each `=` aligned
  under previous `=`), the textbook cascade.
- Colour system (three inks only): **white** = main derivation;
  **gold** = detour box, Given/Find headings + underlines, your-turn,
  ticks, the one key line per step the teacher underlines while saying
  "this is the line to remember"; **accent blue** = pointing rings,
  highlights, links back ("from Given ↑"). Green/red appear *only* as
  gate marks + final answer box (green) — never as derivation ink.
  A fourth ink is a design bug.
- Concept explanation vs calculation: concept lines are prose, shorter,
  written slower, often with a small diagram; calculation lines are
  maths cascade, faster. Teacher alternates explicitly ("First the
  idea… now the numbers") — textbook-like means heading + idea +
  worked line, not a wall of algebra.

### 3.3 Pen speed tied to voice

- Reveal progress of a line = audio progress of its sentence, mapped
  so writing **finishes 300ms before speech ends** (eye lands, ear
  confirms). Clamp pen speed to 9–26 chars/sec equivalent; if a
  sentence is long and line short, pen writes, then rests at line end
  (nib visible, gentle bob 1px/1.6s unless reduced motion) while voice
  finishes the thought. If line long and sentence short, teacher
  script must split sentence — client enforces by holding next clip
  until reveal ≥ 85% (max hold 900ms, then pen accelerates to cap).
- Between lines: 350ms beat (pen travel + breath). Between steps:
  700ms + camera glide. These beats are where chips may appear (§1.7).
- Voice chunking (outer contract): clips are sentence/clause sized,
  next clip prefetched while current plays, gapless join with 30ms
  crossfade; student must never hear chunk boundaries. If prefetch
  misses, pen rests and status shows thinking (§7.3) rather than
  dead air with a frozen pen mid-stroke.

### 3.4 Pause exactness

Pause freezes audio position + reveal fraction + pen position.
Resume continues the same sentence from the same syllable (clip
seek) and same stroke. If clip seek is unavailable on a platform,
resume restarts the current sentence and re-reveals its line from
sentence start — acceptable, announced by nothing (it feels like the
teacher repeating the line, which humans do).

### 3.5 Board scroll, zoom, never-clear

- **Never-clear rule:** nothing written is ever erased, faded to
  invisible, or overwritten. Corrections are struck through once
  (single chalk line, teacher says "scratch that") and rewritten
  below — modelling real board honesty, and it is how self-vision
  figure fixes must appear too: wrong stroke struck or redrawn beside,
  never silently swapped (student may have already copied it).
  Old lines stay full ink; the spotlight glow, not dimming, marks
  "where we are". (Dimming old lines punishes looking back.)
- Camera: auto-follows active line at 42% viewport height (current
  code's `desiredTop` rule — keep), glide 700ms ease-in-out, only
  moves when active line would leave the middle band (hysteresis
  120px) so it does not swim during short lines.
- Student scroll-back: drag board vertically anytime → camera detaches,
  "↓ Back to teacher" glass pill appears bottom-centre of board;
  teacher keeps teaching (voice continues) but pen glow indicates
  off-screen direction; tap pill or 12s idle → glide back. Pinch zoom
  0.7×–1.8× around focal point, double-tap resets to fit-width.
  While detached, gates still appear in dock/sheet so student cannot
  miss a your-turn.
- Scrollbar: none. Board position sense comes from Given block at top
  and the return pill.

### 3.6 Detour box (gold) entry/exit

Reference moment: "STUCK HERE? A SIMPLER WAY / Where do C_V and C_P
come from?" — in live mode this is one of three detour triggers:
chip tap, "?" button, or teacher noticing a gate miss. Same visual
all three.

- **Entry:** at the next line boundary (never mid-stroke), camera
  glides down one line-height; gold box draws itself in board flow:
  border stroke animates clockwise 600ms, header band fills gold 14%
  with label `STUCK HERE? A SIMPLER WAY` (30 world caps, gold) +
  doubt title in gold handwriting (`Where do C_V and C_P come from?`).
  Box width = full text column (640/880), padding 36 world, radius 24.
  Status line + top-bar phase switch to detour text. A glass pill
  above dock: "Explaining more simply · Back to the solution ↩"
  (44px, tappable anytime = exit early).
- **Inside:** white ink as normal (gold is frame + title only, per
  reference), lines: `Monatomic: 3 degrees of freedom` / `Each degree:
  ½RT per mole, so U = 3/2 RT` / `C_V = dU/dT = 3/2 R` / `C_P = C_V + R
  = 5/2 R`. Ends with a bridge line tying back: *"So back to our line:
  C_V = 3/2 R — that's what we use for A→B."*
- **Exit:** box stays on board forever (never-clear), border softens
  to 45% gold opacity; camera glides back to the **exact anchor line**
  (the line that triggered it), that line's spotlight returns, teacher
  re-speaks its last clause ("…so for A to B, heat is C_V times ΔT")
  before continuing. Return must feel like a finger kept on the page.
- Nested detours: max depth 1. A doubt inside a detour is answered
  inline in the same box (new gold sub-title), not a box in a box.
- Detour while gate waiting: gate stays armed, sheet/dock gate UI
  hides during detour, reappears on return with student's partial
  selection intact.

### 3.7 Gate ("your turn") presentation

- Board: gold `Your turn` label + prompt line written by teacher
  (e.g. *"T_B is how many times T_A?"*) + blank chalk underline
  (220 world wide) where the answer will be written. Camera holds
  prompt at 38% height.
- Answer UI: glass sheet above dock (phone) / card under board
  (desktop), options as 52px rows with maths, or check-in chips
  (Got it / Not yet / Explain again), or free spoken answer via Speak
  (teacher judges). Student may also tap "Ask instead" → Speak flow;
  gate remains.
- On answer: student pick is **written on the board blank** in white
  with ✓ green or × red + pen (§3.1), teacher speaks the verdict +
  one-line why, then derivation continues from that value. Wrong
  answer → detour offered automatically (chip pulses once), not forced.
- No timer on gates. Status: "Your turn — take your time". After 45s
  idle, one gentle nudge line spoken ("Want a hint? Tap the ?") —
  once only.
- Gate frequency: teacher's choice, design guardrail max 1 per step,
  min 2 per lesson (one early reading/diagram gate, one mid-calculation).
  In this lesson: focus check-in (§2.2), `T_B = ?` gate, `V_C = ?`
  gate, final ratio gate before reveal (options shown, student commits).

### 3.8 Stuck chip flow (end to end)

Chip tap / "?" → current sentence finishes or fades (barge rules
§4.3 if student speaks; chip tap is gentler: finish clause ≤ 1.5s) →
status "A simpler way…" → detour box (§3.6) → bridge line → return
pill auto-dismisses, anchor line re-spoken → chips refresh for new
line. Total added time is the student's choice; phase strip unchanged.

---

## 4. Speak-to-teacher UX

### 4.1 Tap toggle, not hold

Tap Speak → listening. Tap again ("Done") → send. Reasons: doubts are
sentences, not commands; holding a phone and thinking is hard;
hold-to-talk excludes motor-impaired students; accidental release
loses the doubt. Hold is offered as an *additional* gesture (press-
and-hold ≥ 350ms = talk, release = send) for students who expect it,
but tap is taught first: first-lesson hint bubble on Speak, once:
"Tap and ask me anything — I'll answer on the board."

### 4.2 Listening state

- Dock transforms: Speak pill becomes red-tinted glass "● Listening…
  tap when done", live level meter (5 bars, mic amplitude, 60fps
  transform-only), elapsed seconds small. Pause/attach/? disable
  (grey 40%); Question stays enabled.
- Board dims 15%, pen rests, teacher voice is silent (barge-in §4.3).
- Interim transcript appears in a glass caption strip directly above
  dock, 16px, max 2 lines, newest words full ink, interim tail 60%
  opacity. Student sees they are heard — the single biggest trust
  signal in voice UI.
- Silence auto-finish: 2.8s of silence after ≥ 3 words → auto-send
  with 600ms "Sending…" state cancellable by tapping Speak again
  (resumes listening, keeps transcript). No words in 6s → gentle
  prompt in caption strip "I'm listening — ask about this line", 12s
  → auto-cancel back to teaching, no scolding.
- Mic permission denied / no recogniser (A3): Speak tap opens typed
  doubt sheet instead (same flow, keyboard), status explains plainly
  once: "Voice isn't available here — type your doubt instead."

### 4.3 Barge-in (interrupting the teacher)

Student taps Speak while teacher is speaking/writing: audio fades out
120ms, pen freezes mid-line (line stays partial — never-clear), status
→ listening. The interrupted sentence + line are bookmarked
(`anchorLineId`, reveal fraction). After the doubt is answered
(§4.6), teacher returns: re-speaks the interrupted sentence from its
start and completes the line. If the doubt *changes* the path
("show another way"), teacher says so and the partial line is struck
through (§3.5) before the new path — visible, honest.
Barge-in during gate/detour/reading: same mechanics, anchor = current
context. Barge-in is always allowed; there is no state where Speak is
dead except Loading and the 600ms sending window.

### 4.4 What the student can say (taught by chips, not a manual)

Doubt ("why is C_P bigger?"), pace ("slower", "faster", "repeat
that"), path ("another way", "skip to the answer" — teacher complies
but writes the skipped lines quickly rather than vanishing them),
focus ("only the diagram part"), meta ("how long will this take?" →
honest estimate in phases, not minutes). Design requirement: every
spoken command has a visible equivalent (chips/buttons) for students
who cannot or will not speak aloud (bus, hostel room, speech
differences). Voice is an addition, never the only door.

### 4.5 Transcript + captions

- Student transcript: caption strip during listening (§4.2); after
  sending, it collapses to a one-line chip above dock ("You asked:
  why is C_P bigger?") for the duration of the answer, then fades.
  It is **not** written on the board (board is teacher's surface;
  student's words appear as the detour title, rephrased by teacher).
- Teacher captions: optional, default ON for first lesson, toggle in
  ••• menu ("Words on screen"). Caption = current sentence, glass
  strip above dock, 15px, max 2 lines, replaces student chip position
  (never both). Default-on because classrooms/hostels are noisy and
  Hinglish audio + English captions aids comprehension. Caption text
  = spoken text exactly, maths spoken-form ("C V equals three by two
  R") rendered with symbols where trivially mappable, else words.

### 4.6 Doubt answered on board, then return

1. Transcript sent → status "Teacher is thinking…" (orb pulse), board
   undims, camera glides to fresh board space below current line
   (anchor line stays visible at top of viewport if space allows).
2. Answer takes detour-box form (§3.6) when it is a concept doubt,
   with student's question as gold title; short factual answers
   ("what is R's value?") get a single gold-margin note line beside
   the anchor instead of a full box — box for concepts, margin for
   facts. Teacher decides; client renders either.
3. Bridge + return exactly as §3.6 exit, including re-speaking the
   interrupted clause. Return pill visible throughout; tapping it
   mid-answer finishes current sentence then returns (never hard-cut
   voice except barge-in).
4. If teacher cannot answer from lesson context (off-topic, needs
   image): says so plainly, offers attach (§5) or "ask in chat after"
   chip; lesson resumes. No dead end, no mechanism words.

### 4.7 Typed doubt fallback

Same sheet as attach (§5.1) with text field, "Ask on the board"
button; identical detour/return flow. Also the route for students who
tap "?" then "Type instead". Keyboard opening must not resize board
camera (dock + sheet ride above keyboard; board height shrinks,
camera re-anchors active line).


---

## 5. Attach image → explain on board

### 5.1 Entry + sheet

Attach (dock) → glass bottom sheet (phone) / popover (desktop):
[📷 Take photo] [🖼 Choose photo] [⌨ Type a doubt instead]. Camera/
gallery via native picker. On pick: preview in sheet with crop frame
(drag corners, default full), rotate button, and the ask row: text
field pre-filled "Explain this on the board" (editable) + Speak button
to say the ask instead + [Explain on board] primary. Student can ask
about a *part*: tap on preview drops a gold ring marker ("this part")
— coordinates sent with image; teacher references it ("this circled
step"). Max 1 image per ask; second attach replaces pending, not queue.

### 5.2 Processing (plain words, honest waits)

Client: strip EXIF/location, downscale to max 1600px long edge, JPEG
q0.82 (typical 300–600KB — weak-network friendly), show upload progress
in sheet only if > 1.5s ("Sending your photo…"). Teacher thinking
state as §4.6. If image is unreadable (blur/dark/cut off), teacher
says exactly what's wrong and the sheet reopens with the photo kept:
*"The middle lines are blurry — one more photo, a bit closer?"*
Never a generic error, never mechanism words ("OCR failed" banned).

### 5.3 Photo pinned on board

- On accept, photo pins into board flow at current position: white
  border 10 world, slight −1° tilt, drop shadow, width 460 world
  phone / 520 desktop (≈ 220px / 420px screen), caption in teacher
  handwriting below ("Your photo — the step you circled"). It is part
  of the board forever (never-clear), scrolls with camera, tap →
  full-screen zoom viewer (pinch 1–4×), teacher pauses while open
  (same rule as figure zoom).
- Teacher annotates *over* the pinned photo: gold rings, arrows,
  underlines drawn in board coordinates mapped to photo rect, then
  writes explanation lines below/beside it, referencing marks
  ("this arrow — here pressure is constant"). Annotation strokes
  reveal with voice like writing (§3.3).
- If the photo is a whole new question: teacher offers via chips
  [Solve this one now] [Just explain the circled part] [Back to our
  question]. "Solve now" = new lesson, current board preserved in
  session history (back returns to exact anchor). This is the
  "attach and ask explain on board" requirement's main path, not an
  edge case.
- Rail/peek: "Your photo" card/thumbnail appears (§1.3) so student can
  re-open it without scrolling board. Photo stored with chat/lesson
  record per existing sync rules; not shared anywhere else.

---

## 6. Notes card decision (conflict flagged)

**Conflict:** reference rail has "Your notes from this lesson — Every
step on paper, to revise and save · Open notes → 3 pages". Suyash's
standing order: **no QIS-style notes/transcript artefact in the walk.**
Current code already has a notes dialog (`WalkNotes`, ending card
"Open notes") — so today the order and the code already disagree; live
redesign is the moment to settle it.

**Proposal (needs Suyash's yes/no — flagged decision D1):**
1. **During lesson: no notes card, no transcript artefact.** Rail space
   goes to Question + Stuck (phone: nothing). The board *is* the notes,
   being written live; a parallel summary card splits attention and,
   in live mode, would have to be generated mid-stream — one more
   thing to be wrong.
2. **At Done: one recap line + board save.** Done card (§1.9) shows
   teacher's one-line method recap in plain words ("Heat in two parts:
   C_V for A→B, C_P for B→C; T_C = 4T_A gave V_C = 2V₀") + buttons
   [Save board as picture] [Ask about this] [One more like this].
   Save = rendered image of full board (all lines, detours, pinned
   photo) to device + chat record. That is the student's revision
   artefact, in the teacher's handwriting they watched appear — better
   than reference's typed 3 pages, and it respects the spirit of the
   no-artefact order (nothing parallel during the lesson).
3. **Memory, not artefact:** lesson events (gates, doubts, detours,
   confidence) keep flowing to teacher memory via existing recorder
   (§8.4) — invisible to student, powers "last time C_V tripped you".
   Transcript is stored with chat history as today (full text rule),
   never surfaced as a walk artefact.

If Suyash instead wants the reference card literally, cost is: rail
card + mid-lesson summary generation + phone sheet section, and it
reopens the earlier order. Recommendation stands: proposal above.

**Other flagged decisions:**
- **D2:** Phase strip instead of Step x of y + clock (Decision 1).
- **D3:** Captions default ON first lesson (§4.5).
- **D4:** Reading ritual auto-skip after 3 manual skips (§2.2).
- **D5:** Speak tap-toggle primary, hold secondary (§4.1).

---

## 7. Accessibility, reduced motion, weak phone, stalls

### 7.1 Accessibility

- All controls real buttons, visible labels or `aria-label`, focus ring
  2px accent offset 2px, keyboard order = visual order (top bar →
  question → dock). Keyboard: Space pause/resume (when not in input),
  M speak toggle, Q question sheet, ? stuck, Esc close sheet/detour-
  return, arrows scroll board when detached. Shortcuts listed in •••
  menu footer (desktop only).
- Screen reader: status line is `aria-live="polite"`; board lines
  appended to a visually-hidden list as they complete (line text +
  maths alt text), gates announced assertively, detour entry/exit
  announced. Highlight spans use `<mark>` semantics. Figure + pinned
  photo have alt text; teacher's board sketch gets generated alt
  ("P–V diagram: A at P₀,V₀; B above A at 2P₀; C right of B").
- Contrast: board ink on board bg ≥ 12:1; gold on board ≥ 7:1; status
  text on glass ≥ 4.5:1 (test over brightest board content, not empty
  board). Colour never sole signal: gate ✓/× shapes, detour label
  text, phase labels text.
- Touch: ≥44px targets, ≥8px gaps (§1.5); sheet drag has tap
  alternative; pinch zoom has double-tap alternative; no gesture is
  the only path.
- Voice-in alternatives (§4.4) and captions (§4.5) are accessibility
  features, not extras. Speech rate control 0.85×/1×/1.15× in ••• menu
  (clip playbackRate, pen speed scales with it).

### 7.2 Reduced motion

`prefers-reduced-motion` (existing hook in current player — reuse):
pen travel instant, line reveal = fade 120ms whole-line (or instant),
camera jumps without glide, sheet detents snap, detour border appears
whole, spotlight static, no bob/pulse (status dot steady). Voice
unchanged. Nothing about information order changes.

### 7.3 Stall / offline / failure (plain words, board preserved)

The board and question never blank on failure. Ladder:

| Situation | Student sees | Recovery |
|---|---|---|
| Clip/model slow > 2.5s mid-lesson | Status "Teacher is thinking…" + orb; pen rests | Auto-continues; chips + Speak stay live |
| Slow > 8s | Status "This is taking long — your board is safe" + [Keep waiting] [Ask by typing] | Typed doubt queues; lesson resumes when stream returns |
| Connection lost | Amber dot, "No internet — the board stays as it is. We'll continue when you're back." Pause state entered | Auto-resume from anchor sentence on reconnect (existing heartbeat/reconnect spirit, now client-side anchor); no restart |
| Voice clip fails, text arrived | Line writes silently at reading speed, caption shows sentence, status "Sound didn't load — reading it on screen" once | Next sentence retries voice |
| Mic/recogniser fails | §4.2 typed fallback | — |
| Teacher stream dies hard | Board kept, status "The lesson stopped here — sorry about that" + [Continue from this line] [Back to answer] | Continue re-anchors with board state summary sent to teacher |
| Slow-internet toast (standing rule) | One gentle toast max per stretch, plain words, only on real stall signals | — |

Banned on screen: stream, token, model, API, error codes, "generation".
Every failure offers a next action a student can actually take.

### 7.4 Weak-phone fallbacks

- Detect: `backdrop-filter` support + a one-time frame-time probe
  during loading; if median frame > 24ms, set `data-lite`: glass →
  solid panels, spotlight glow → static gradient, chalk texture off,
  pen = simple nib, chip animations off. Layout identical.
- Board rendering: transform-only camera (current code already
  `translate3d`+scale — keep), line components memoised, only active
  line re-renders per frame; completed lines are static. Target
  60fps mid-range, INP < 100ms on dock taps (Speak must feel instant:
  listening UI in < 100ms, recogniser warm-up behind it).
- Short screens (< 560px height): peek collapses to dock Question
  button, status line merges into dock row (icon + short text),
  board min-height rule wins.
- Data saver: clips are the payload; prefetch depth 1 sentence on
  metered/slow connections (`navigator.connection`), 2 otherwise.
  Photo upload cap §5.2. No bulk anything (browser-first rule).

---

## 8. Components, types, mapping to existing files

### 8.1 Component tree

```
LiveTeacherWalk (shell; replaces player mount for live lessons)
├─ WalkTopBar            title · phase word/strip · language · ••• · close
├─ BoardStage
│  ├─ BoardWorld         camera transform, lines, detour boxes, pinned photo
│  │  ├─ BoardLineView   (existing SolutionStep, extended roles)
│  │  ├─ DetourBox       gold frame + lines + bridge
│  │  ├─ GateMark        (existing, extended: spoken answer)
│  │  └─ PinnedPhoto     photo + annotation overlay
│  ├─ Spotlight + Pen
│  ├─ ReturnPill         "↓ Back to teacher" / detour return pill
│  └─ DoubtChips         (phone floating variant)
├─ QuestionCard          stem spans · figure · options (rail OR sheet)
│  └─ QuestionSheet      phone detents wrapping QuestionCard
├─ StuckCard             (rail variant of chips)
├─ CaptionStrip          teacher caption / student transcript / you-asked chip
├─ Dock                  status line · Pause · Attach · Speak · ? · Question
├─ GateSheet             options / check-in / ask-instead
├─ AttachSheet           photo pick · crop · ask row
├─ TypedDoubtSheet
├─ DoneCard              recap · save board · next actions
└─ ExitSheet             confirm leave (board saved to chat regardless)
```

One `QuestionCard`, two homes (rail/sheet). One `Dock`, two widths.
One chips component, two presentations. No duplicated logic by layout.

### 8.2 State shape (TypeScript)

```ts
type Phase = 'reading' | 'plan' | 'solve' | 'check' | 'done'
type TeacherState =
  | { kind: 'loading' }
  | { kind: 'speaking'; sentenceId: string }
  | { kind: 'thinking'; since: number }
  | { kind: 'listening'; transcript: string; interim: string }
  | { kind: 'sending' }
  | { kind: 'waiting-gate'; gateId: string }
  | { kind: 'paused'; resume: TeacherState }
  | { kind: 'stalled'; reason: 'slow' | 'offline' | 'voice' }
  | { kind: 'done' }

interface LiveWalkState {
  phase: Phase
  teacher: TeacherState
  detour: { anchorLineId: string; title: string; depth: 1 } | null
  board: BoardItem[]              // append-only, never-clear
  activeLineId: string | null
  reveal: number                  // 0..1 of active line
  question: {
    spans: QuestionSpan[]; activeSpanId: string | null
    options: OptionState[]        // marked / eliminated / revealed
    figurePin: boolean
  }
  chips: DoubtChip[]              // max 3, each with anchorLineId
  gate: GateState | null
  language: 'en' | 'hi'
  captionsOn: boolean
  camera: { mode: 'follow' | 'detached'; zoom: number }
  sheetDetent: 'peek' | 'reading' | 'full'   // phone only
}
type BoardItem =
  | { type: 'line'; line: BoardLine }        // existing type, extended
  | { type: 'detour'; id: string; title: string; lines: BoardLine[] }
  | { type: 'diagram'; id: string; /* strokes: Opus contract */ }
  | { type: 'photo'; id: string; src: string; mark?: {x:number;y:number} }
  | { type: 'gate-mark'; gateId: string; value: string; tone: 'good'|'bad' }
```

### 8.3 Teacher event contract (outer ← inner)

Client consumes an ordered event stream; Opus/board side produces it.
Outer spec requires these events and no others:

```ts
type TeacherEvent =
  | { t: 'phase'; phase: Phase }
  | { t: 'say'; sentenceId: string; text: string; clipUrl?: string }
  | { t: 'write'; line: BoardLine; sentenceId?: string }
  | { t: 'highlight'; spanId: string }
  | { t: 'point'; target: 'figure'|'board'; ref: string }
  | { t: 'gate'; gate: SolutionGate }              // existing types
  | { t: 'detour-start'; title: string } | { t: 'detour-end' }
  | { t: 'chips'; chips: DoubtChip[] }
  | { t: 'eliminate'; optionId: string }
  | { t: 'reveal-answer'; optionId: string }
  | { t: 'checking-figure' }                        // §1.6 silent rule
  | { t: 'done'; recap: string }
```

Student → teacher: `{ t:'gate-answer'|'doubt-text'|'doubt-chip'|
'stuck'|'photo-ask'|'pace'|'focus', … }` with anchor line id attached
to every doubt so return is exact.

### 8.4 Mapping to existing files

| Existing | Fate |
|---|---|
| `InteractiveSolutionWalk.tsx` | **Becomes the shell ancestor**: keep world/camera math (`WORLD_WIDTH 760/1080`, 42% follow, scale clamp), reduced-motion hook, gate-mark, spotlight. Replace cursor-over-premade-lines driver with event-stream reducer (§8.2). Header/footer replaced by TopBar/Dock. Rail rebuilt (Question/Stuck; evidence card removed from walk — evidence lives in chat answer, not on the board screen; flag D6). |
| `QisPlayerMount.tsx` | **Retired for live lessons** (no vendor player, no bundle, no MessageChannel). Keep only if pre-made fixture lessons still need playback; live mount is a plain React component with same props surface (`walk`-ish input → question + context, `onBackToAnswer`, `recordContext`). Recorder + language-remember effects move into live shell unchanged. |
| `walk-types.ts` | **Extended, not replaced**: `BoardLine` gains roles `'given'|'find'|'plan'|'bridge'|'margin-note'` (given/find exist), `SolutionGate` reused as-is, `StuckDetour` becomes runtime detour (title only; body streams), `WalkNotes`/`WalkEnding` shrink to Done recap (per §6), `InteractiveSolutionWalkData` (pre-made file) stays for fallback playback only. New: `QuestionSpan`, `DoubtChip`, `TeacherEvent`, `LiveWalkState`. |
| `SolutionStep` / `SolutionMcqStep` / `StuckBranchView` (referenced) | Step renderer reused with reveal-by-audio-progress; MCQ step becomes GateSheet content; stuck branch view replaced by in-board DetourBox (reference shows box *in* board, not overlay). |
| `walk.py` (server generation) | Out of outer scope; live stream replaces generate-then-play. Heartbeat/reconnect lesson carries into §7.3 client anchor-resume. |

**D6 flagged:** removing "Evidence linked" card from walk rail —
sources belong to the chat answer; board screen stays clean. Notes
author/YouTube strip rule already satisfied (nothing to strip here).

---

## 9. Build slices (in order, each seen-working before next)

Each slice ends with a hand-driven check on a real 390px viewport
(Obscura/phone) + desktop, screenshots, per zero-doubt rule. No slice
is "done" on unit tests alone.

1. **Shell + dock + states.** TopBar, Dock, status line, phase strip,
   glass tokens, lite fallback. *Check:* every §1.9 state reachable via
   a dev state-switcher on the P–V fixture; Speak target 56px; layout
   holds 360/390/768/1280 widths, no sideways scroll.
2. **Question card + sheet.** Spans, highlights, underlines, options,
   Marked pill, figure zoom/pin, sheet detents. *Check:* drive span
   highlights manually through s1–s7 + f1–f3; sheet drag/tap detents;
   figure zoom pauses (mock teacher).
3. **Board writing feel.** Pen, reveal-by-progress, line reserve,
   camera follow/detach/return, never-clear strike-through.
   *Check:* scripted line sequence for Q_AB derivation at phone scale
   reads ≥21px; camera hysteresis; scroll-back + return pill.
4. **Reading ritual end-to-end (scripted teacher).** Full §2.2 with
   canned events + real Neerja clips for this question. *Check:*
   highlight leads voice, Given/Find + sketch appear, options stagger,
   focus gate, skip path, re-read tap + return.
5. **Gates + detour box.** GateSheet, board gate-mark, gold box
   entry/exit/return, chips lifecycle. *Check:* T_B gate wrong→detour
   (C_V/C_P box as reference) → return to exact line, clause re-spoken.
6. **Speak flow.** Tap toggle, listening UI, transcript strip,
   barge-in + anchor return, typed fallback, captions. *Check:* real
   mic doubt mid-sentence; permission-denied path; silence auto-send.
7. **Attach photo.** Sheet, crop/mark, pinned photo + annotation
   overlay, new-question branch. *Check:* photo of handwritten step,
   circled part referenced, zoom pause, unreadable-photo re-ask.
8. **Live teacher wiring.** Replace scripted events with real stream;
   stall ladder §7.3; reconnect anchor-resume. *Check:* full P–V
   lesson live on phone, one spoken doubt, one chip detour, airplane
   mode mid-lesson and recovery, Done card + save-board image.
9. **Hardening.** Reduced motion, screen reader pass, keyboard,
   weak-phone lite probe, Hinglish switch mid-lesson. *Check:*
   checklist §7 item by item with evidence, not assertion.

Slices 1–7 are buildable against a scripted event source before the
live stream exists — outer design never blocks on inner board work,
and the P–V fixture is the acceptance question for every slice.

---

*End of outer spec. Open decisions for Suyash: D1 notes (§6), D2 phase
strip vs step count (§0), D3 captions default (§4.5), D4 ritual
auto-skip (§2.2), D5 tap-to-talk (§4.1), D6 evidence card removal
(§8.4). Assumptions A1–A8 in §0.*
