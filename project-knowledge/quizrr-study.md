# Quizrr Study — What We Hold

Everything jeerag's design work holds from studying Quizrr (quizrr.in /
app.quizrr.in), gathered 2026-12-08 – 2026-12-09 from the signed-in account
and the app's public code. Source material on disk:
`~/workspace/jeerag-redesign/quizrr-solution-study/` — `REPORT.md`,
`REPORT-VERIFY.md`, `captures-loggedin/`, `revise-concepts/`,
`qis-evidence/`.

## 1. Design tokens (measured on the solutions page)

CSS theme variables (`--q3-*`), identical on the My Mistakes page:

| Token | Value | Role |
|---|---|---|
| surface-default | `#1b2126` | Page canvas |
| surface-dim | `#202a32` | Dimmed surface |
| stroke | `#303d47` | Borders / dividers |
| accent-normal | `#a5b4fc` | Accent |
| success-normal | `#6ee7b7` | Success / correct |
| warning-normal | `#eab308` | Warning |
| neutral-default | `#fff` | Neutral |

Outer body background: `rgb(10, 10, 10)`.

**Type — Inter throughout:**

| Element | Size / weight | Colour |
|---|---|---|
| Question stem | 16 px / 400 | `rgb(250, 250, 250)` |
| Section headings (e.g. "Think First") | 16 px / 600 | — |
| Primary button ("View Solution") | 14 px / 500 | bg `rgb(229, 229, 229)`, text `rgb(23, 23, 23)` |
| Marks chip (+4) | 12 px | bg `rgb(6, 78, 59)`, text `#6ee7b7` |

**Question-palette cell states:**

| State | Background | Text |
|---|---|---|
| Correct | `rgb(6, 78, 59)` | mint |
| Current question | `rgb(110, 231, 183)` (inverted) | dark green |
| Incorrect | `rgb(136, 19, 55)` | `rgb(253, 164, 175)` |
| Unattempted | `rgb(39, 51, 61)` | white |

## 2. Solutions-page anatomy

Working page studied: QFT-2 solutions (classic route
`/:packId/:testId/solutions`).

- **Top row:** Settings control and "Show All Qs".
- **Settings dropdown:** exactly two toggles — **Show Attempt Analysis**
  and **Question Solution Mode** ("See the solution when you reopen the
  question.") — plus **Clear All** / **Apply**.
- **Question palette:** a 360 px right-hand side panel on desktop; a
  full-screen overlay at phone width (390 px). Subject tabs
  (Mathematics / Physics / Chemistry) sit above the question and switch
  the palette with them.
- **Filters:** All / Correct / Incorrect / Unattempted. Picking a filter
  jumps to the first question of that kind.
- **Opened question:** marks chip and attempt verdict ("Your Answer •
  Correct" / "Your Answer • Incorrect"); a full text-solution body with
  Method tabs; on a wrong question, an action row with **Attempt Similar
  Qs** and **Revise Missed Concept**; a floating **Revise Concepts pill**
  is present on the page.

Captures on disk (`captures-loggedin/`, Run 2 set): solutions page desktop
+ phone (A1), Settings open + close-up (A2), wrong-question solution and
full solution body (A3), palette open desktop + phone (A4), one shot per
filter state (A5), QIS tab-row and player-state shots (C0/C1), and the
four Revise Concept verification shots listed in §3.

## 3. The Revise Concept system (as verified)

The system has **two surfaces**, fed by two different doors of the same
API (`api.quizrr.in/api/missed-concept-cards`).

### Surface 1 — the personal My Mistakes deck (mistakes only)

Served by the `/overview` door; lists only cards born from the student's
own mistakes. Fully harvested:

- **287 / 287 cards**, full bodies, one file per card
  (`revise-concepts/cards/<cardId>.md`)
- **53 tests** with mistakes · **75 chapters** · 3 subjects —
  Chemistry 121 cards, Physics 97, Mathematics 69
- **355 mistakes** behind the cards — every one a wrong attempt; this
  account's data contains no skipped-result mistakes
- **306 unique (test, question) pairs** resolved in full (question text,
  options, correct answer, solution, the student's own attempt: answered
  276, answered-and-marked-for-review 30, skipped 0)
- Student state exists on only 5 cards (3 marked "revise", 3 bookmarked);
  the rest are untouched
- Organised as `revise-concepts/INDEX.md`, `by-test.md`, `by-chapter.md`,
  plus raw API payloads in `revise-concepts/raw/`

**QFT-1** (Quizrr Full Test 1, attempted 2026-12-01) — **6 cards**, from
wrong answers to Q16, Q25, Q39, Q43, Q54, Q60: Sum of a finite GP ·
Integrals of |f|, [f] and piecewise functions · Einstein's Photoelectric
Equation · Speed, Frequency, Wavelength · Hybridisation, Electron-Pair
Geometry and Shape (VSEPR) · Acidic, Basic and Amphoteric Oxides of
Transition Metals. Full write-up: `revise-concepts/QFT-1.md`.

**QFT-2** (Quizrr Full Test 2, attempted 2026-12-08) — **5 cards**, from
wrong answers to Q4, Q5, Q55, Q61, Q72: Integral Equations: Find f ·
a, b, c and e · Counting Unpaired Electrons in a Complex · O2, O2+, O2−
and O22− by MOT · Molarity (M). Full write-up: `revise-concepts/QFT-2.md`.

### Surface 2 — the per-question catalogue (all questions)

Every question's solution view carries a concept-card block, served from
the full card catalogue through
`GET /api/missed-concept-cards/cards/by-question?questionIds=…`. The
student's result changes only the block's wording:

- **Correct** → **"Concept Revision Card"** — "You got this right. Revise
  the concept to stay sharp on similar questions." — button
  **Revise Concept**
- **Wrong** → **"Missed concept card"** — "You lost 1 mark in this
  question. Revise the concept so it doesn't cost you marks again." —
  button **Revise Missed Concept**, followed by "Why did you get the qs
  wrong?" reason chips (absent on correct questions)

Verified live on three correct questions across two tests — QFT-2 Q1
("Homogeneous equations (y = vx)", card `e31df2fd9270ba8e20fc5c41`),
QFT-2 Q2 ("Sum of n terms of an AP"), QFT-1 Q2 ("Distance of a Point
from a Line") — with QFT-2 Q4 (wrong) as the contrast. The correct-answer
cards are **not** part of the 287-card deck harvest; the deck is complete
as a deck, and the catalogue is larger than the deck. Screenshots:
`captures-loggedin/verify-correct-q1.png`, `verify-correct-q2.png`,
`verify-correct-qft1-q2.png`, `verify-wrong-q4.png`. The extracted app
code agrees: `Solutions.jsx` renders a `QuestionConceptCards` block for
every question, with the missed pitch for wrong/unattempted and the
revision pitch for the rest.

## 4. QIS lesson data (captured)

QIS is Quizrr's interactive-solution player: a lesson plays as handwritten
board work led by voice. The holding is the lesson **data**, fetched
through the signed-in API (`GET /api/v1/qis/<packId>/<testId>/<questionId>`);
the player runtime does not run in the Obscura test browser, so no
gameplay screenshots from this run exist — on-screen behaviour is on
record separately in `~/workspace/jeerag-redesign/QIS-RECORDING-STUDY.md`.

**Full bundle — QFT-2 Q1** (`qis-evidence/QFT2-Q1-lesson-bundle.json`,
240 KB):

- Lesson key `JEEM0FB6FE4B`, estimated duration ~4 minutes
- **4 teaching points** (Given/Find reading, then two working points)
- **17 board lines**
- **6 common-mistake entries**
- **3 "stuck" side lessons**
- **1 alternate route**, kind `different`, labelled "The exact-differential
  way" (18 items)
- Key point: "When only y/x appears, put y = vx: then v and x separate."
- Voice: ElevenLabs `eleven-v4-turbo` via OpenRouter; English and Hindi
  bundles both present; **134 audio clips** listed

**Summary — QFT-2 Q2:** lesson key `JEEM84535C05`, ~5 minutes,
4 teaching points, 3 side lessons, faster route labelled "The middle
term way".

## 5. Holdings map

| Holding | Where |
|---|---|
| Run reports | `quizrr-solution-study/REPORT.md`, `REPORT-VERIFY.md` |
| Screenshots + measured-style log | `quizrr-solution-study/captures-loggedin/` (incl. `NOTES.md`) |
| 287-card deck harvest | `quizrr-solution-study/revise-concepts/` (`INDEX.md`, `QFT-1.md`, `QFT-2.md`, `by-test.md`, `by-chapter.md`, `cards/`, `raw/`) |
| QIS lesson bundle | `quizrr-solution-study/qis-evidence/QFT2-Q1-lesson-bundle.json` |
| QIS on-screen behaviour study | `jeerag-redesign/QIS-RECORDING-STUDY.md` |
| App feature/code map | `jeerag-redesign/qis-code/FEATURE-CODE-MAP.md` |
