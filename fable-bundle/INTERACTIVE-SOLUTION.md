# jeeguru — Interactive Solution (feature spec)

Requested by Suyash, 2026-12-05, modelled on Quizrr's QIS (Quizrr Interactive
Solution) from its QFT papers. Suyash illustrated what he wants with two
AI-generated mockups (his words: the purplish styling is "AI slop" — the
ANATOMY is the spec, the look is not):

- `~/workspace/user/media_library/image/Screenshot_2026-12-05-15-10-46-36_96b26121e545231a3c569311a54cda96.jpg`
  — Interactive Solution open inside jeeguru: static friction, step 2 of 4.
- `~/workspace/user/media_library/image/Screenshot_2026-12-05-15-12-35-58_96b26121e545231a3c569311a54cda96.jpg`
  — the same panel applied to a prism/refraction problem with MCQ options.

## What it is

A guided, step-by-step solution mode for a question (asked directly, or a PYQ
from the answer view). Instead of the whole solution appearing at once, the
student walks a board: one step at a time, each step carrying its equation and
its diagram, with a key-insight callout, evidence links to the student's own
notes, and a "stuck on a step?" escape that explains more simply and returns to
the exact same step. This is jeeguru's teaching system made interactive — and it
is the same step/branch/resume engine Studify's whiteboard tutor is planned
around.

## Anatomy (from the mockups)

1. **Board (main panel).** Steps revealed sequentially, numbered. Each step:
   - a short statement in tutor voice (concept first, from the notes),
   - its equation(s), typeset (KaTeX),
   - the step's diagram on the right when the step needs one (FBD, prism,
     circuit) — from the corpus diagrams or the step's page.
   A highlighted **insight callout** closes the board ("Static friction is
   self-adjusting only up to its limiting value").
2. **Progress + transport.** Segmented progress bar, "Step N of M",
   Resume / Back, Start over. State persists — leaving and returning resumes
   at the same step.
3. **Evidence strip.** Chips naming the exact notes the solution is built
   from (file + page, e.g. "11 FRICTION NOTES · p.24") with an "Evidence
   linked" state — jeeguru's differentiator vs Quizrr: every step is traceable
   to the student's own pages.
4. **Question card (rail).** The question stays visible beside the board.
5. **"Your notes from this lesson" card (rail).** Thumbnail of the source
   page(s), "Open notes · N pages" — the steps are saved as a revisable
   artefact.
6. **"Stuck on a step?" (rail).** Suggested follow-up questions generated
   from the notes ("Why is friction equal to F here?", "What happens at
   limiting friction?", "Show the free-body diagram"). Tapping one opens a
   simpler explanation branch; closing it returns to the same step, same
   scroll position. Suggested from your notes — labelled as such.
7. **Practice inside the board.** A step can end in an MCQ (options as full
   rows, per the PYQ card rules) — attempt before the walk continues.
8. **Language toggle.** Hinglish / English for the step text (and, with voice
   on, the narration) — the student's choice, remembered.

## How jeeguru produces it (backend/planning notes)

- The LLM generates the solution as a STRUCTURED step list, not prose:
  per step {statement, equation(s), diagram ref (corpus diagram id or page),
  annotation}. Annotations are the tutor's margin notes ("each μ goes with the
  angle in its own medium") — short, attached to the line they explain.
- Steps are grounded in the retrieved passages for the question; the evidence
  strip is built from the steps' actual sources, never decorative.
- Diagram per step: prefer the corpus diagram for that page/concept; if none
  fits, the step carries no diagram rather than a wrong one (the QA pass's
  wrong-figure failure is the anti-pattern).
- The stuck-suggestions are generated with the steps (3 per solution, tied to
  the steps students actually trip on); a stuck answer is a short branch
  generated from the same evidence, in simpler language, then resume.
- Generation happens one step ahead of the student's position (lookahead), so
  Resume never waits; thinking-orbs show the working state while the next
  step is produced. If generation fails mid-walk, the honest-state rule
  applies: say so on the board, keep the completed steps, offer retry.

## Presentation rules

- Styling is the DESIGN-DIRECTION system (warm ladder, amber accent, closed
  type scale) — NOT the mockups' purple. The board feel comes from layout and
  motion, not from a fake handwriting skin; equations are KaTeX.
- **Animation (user's explicit ask): React animation for the walk** — steps
  animate in as they are revealed (a write-on feel: statement, then equation,
  then diagram), transitions between steps are animated, the insight callout
  lands with emphasis. Use Motion for React (motion package) for layout/step
  transitions; respect reduced-motion. Handwriting-style font is NOT
  required; if a handwritten touch is wanted for annotations only, decide at
  build time — never for body text or equations.
- Phone-first: the rail (question / notes / stuck) collapses below the board;
  the board and its transport stay usable one-handed.

## Where it lives in the build

- React PWA plan, Phase 3: the solution sidebar gains an **Interactive mode**
  alongside the static solution — "Start interactive" from any generated
  solution or PYQ. Entry also from the answer view ("Walk me through it").
- Data: the step list is part of the answer payload (new structured field);
  progress (current step, completed steps, branch history) persists in the
  same localStorage model as attempts/deck, keyed by question.
