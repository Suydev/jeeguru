# Jeeguru — Design Direction

*Redesign specification for the jeeguru web app (evidence-first JEE study workspace).
Synthesised from five parallel research briefs: AI chat interfaces, exam-prep apps,
maths-heavy typesetting, dark design systems, and citation UX. Every pattern below is
sourced; values marked (observed) are measured from live products, values marked
(inference) are reasoned extensions, everything else is quoted from the cited source.*

---

## 1. The direction

**Jeeguru should feel like a well-set textbook page that happens to answer back: a
document, not a chat.** Each exchange is a document section — the student's question
set as a heading (Perplexity's query-as-heading, not an SMS bubble), the answer set
as a serif reading page with textbook-grade maths (KaTeX used the way LaTeX uses
display skips, alignment columns and boxed results), and the evidence demoted to one
quiet, honest layer — a single collapsed line under the question and one Sources
drawer behind it — instead of today's four competing surfaces. The visual system is
a warm, paper-tinted dark ladder (the material world is ink, paper and a highlighter,
per Charles Liu's rule that neutrals are tinted by the product's world) with exactly
one accent — the highlighter yellow `#F5C84B`, which measures 11.88:1 on the new
canvas — and one semantic colour, citation blue, used for nothing else. From the
exam-prep world (Quizrr/MathonGo, Anki, Khan Academy) it borrows rigour: PYQs are
real exam cards with full date-and-shift tags and a hint-before-solution ladder, the
Doubt Deck shows its scheduling intervals like Anki, and stats report mastery and
marks lost, never vanity counts. Delete before designing: the graph-paper grid, the
shadow scale, the accent switcher, the glass top bar, and the separate evidence
panel all go.

Key sources: Perplexity design breakdown (925studios.co/blog/perplexity-design-breakdown),
NN/g AI-chatbot usability research (via lautmaler.de/blog/no-one-wants-to-talk-to-your-chatbot),
production chat-UX teardowns (setproduct.com/blog/ai-chat-interface-ui-design,
systemsdrawn.com/chapters/chat-ux-for-agents), Quizrr result-screen and MathonGo
material (staging.quizrr.in/jee-main-test-series), Anki manual (docs.ankiweb.net),
Khan Academy mastery/streaks (support.khanacademy.org, blog.khanacademy.org),
KaTeX documentation (katex.org/docs/options.html), Material dark theme
(m2.material.io/design/color/dark-theme.html), Radix colour anatomy
(colors.dotui.org/anatomy-of-a-scale), Linear/Geist token teardowns,
citation-UX research (thepromptbench.com/ai-product-ux/citations-inline-and-sticky,
aydesign.ai/blog/ai-citation-source-ui-patterns-2026, NotebookLM field guides).

> Naming note: the product the user called "Quizzr (app.quizzr.in)" is, in public
> evidence, **Quizrr — app.quizrr.in, powered by MathonGo**. Patterns attributed to
> it below come from its public pages and a captioned real result screen; the app
> itself is login-gated and was not entered.

---

## 2. Layout grid & navigation model

### Grid
- **One centred column.** Shell max-width **800px**; answer prose measure capped at
  **72ch** inside it (≈65–72 characters/line, the ChatGPT/Claude/Perplexity
  convergence: columns 720–768px observed). Diagrams, PYQ cards and display-maths
  scroll containers may use the full 800px; prose may not.
- Page padding: **16px** mobile, **24px** desktop. Column is centred; no sidebar on
  desktop (NotebookLM's 3-pane model is rejected for a single-user chat — the
  Sources drawer is the second pane, on demand only).
- Vertical rhythm between exchanges: **48px** above each question header, **16px**
  header → evidence line, **16px** evidence line → answer. Inside an answer,
  paragraph gap ≈ **16px** (paragraphs ≤3 lines, NN/g), **24px** before an in-answer
  heading.

### Navigation
- **Top bar: 52px, opaque `--bg-1`, 1px `--border` bottom edge. No blur, no glass**
  (blur makes text-under-bar contrast unmeasurable; no app design system uses it
  over scrolling reading text). Contents, left→right: logo mark (flat accent square,
  no gradient, no glow shadow), "JEE Notes RAG" (13px/600), index stat pill
  (12px mono numerals — keep the current counts-only treatment), spacer, then:
  **New chat** (text button, the only accent-adjacent chrome action), icon buttons
  Search, Doubt Deck (due-count badge), Stats, Theme, Settings. Command palette
  stays on Ctrl/⌘+K; its icon button may be dropped on desktop (keyboard-first) and
  must be dropped on mobile (already is).
- **Composer: docked, never floating.** Bottom padding of the message stream equals
  composer height + 16px so the last answer line is never covered (the most common
  mobile chat bug, per Setproduct). Composer surface `--bg-2` with the solid
  `--border-interactive` boundary (see §6) — not a shadow.
- **Drawer (Sources):** right, **430px** desktop; full-height **bottom sheet** on
  mobile. One drawer, one job (§5).
- **Page viewer:** overlay; on desktop it opens as a right-side sheet **720px** max
  with the answer still visible/scrollable behind a scrim-free left region where
  width allows; on mobile, full-screen sheet that preserves answer scroll position
  on close.

---

## 3. Chat anatomy — the question leads

The headline complaint is "questions are not shown." The fix is structural, in
three layers (Perplexity + NN/g "Lost in Conversation" research):

### 3.1 Question header (replaces the user bubble — delete `.msg.user .bubble`)
Full column width, left-aligned, in-flow, permanent:
- **Eyebrow line (12px, `--text-2`, letter-spacing 0.08em, uppercase):**
  `YOU ASKED · ADAPTIVE · NOTES + PYQ` — the retrieval mode and source scope that
  produced this answer are recorded *here*, on the question, not left in the
  composer where they vanish after send. (NotebookLM records answer style/length
  config the same way.)
- **Question text: 20px / 600 / line-height 1.35, sans (Inter), `--text-1`.**
  Sans is deliberate: the serif is reserved for the answer, so question and answer
  are distinguishable at a glance by voice alone (Claude's serif-display/sans-body
  split, inverted for document structure).
- **Maths inside a question** renders with the same KaTeX rules as answers (§7),
  inline size.
- Questions longer than 3 lines **clamp to 3 lines with an "Show full question"
  toggle** — never silently truncated, never allowed to push the answer a full
  screen down.
- **1px `--border` rule** under the header block.
- **Actions on the header** (hover on desktop, always visible on touch):
  **Edit** (pencil — re-runs from this question and forks; the single highest-value
  missing action for a student fixing a mis-typed value) and **Copy**.
  Regenerate variants live on the answer as a `< 1 / 2 >` carousel — regenerate
  must never silently overwrite a previous derivation.

### 3.2 Sticky mini-question bar (long answers)
When a question header has scrolled above the viewport while its answer is still
on screen, pin a **40px bar** directly under the top bar: question truncated to
one line (13px/500, `--text-2`), mode chip at right. It un-pins when the next
question header arrives. (Inference: a jeeguru-original extension of the Perplexity
heading + NN/g lost-in-conversation findings; no studied product ships exactly
this — validate in use. Never ship the sticky bar without the in-flow header:
the saved record and Deck exports need the question attached to its answer.)

### 3.3 Evidence line (replaces the evidence panel — see §5)
One line, ≤40px, directly under the question header. During retrieval it is the
status line (§8); after completion it becomes the sources summary (§5.2). It is
never a panel, never above the question, and never taller than one line when
collapsed.

### 3.4 Answer block
- **No bubble, no card border.** The answer is a flat page region on `--bg-0`;
  separation from the next exchange comes from the 48px gap and the next question
  header's rule. (Serious chat products have converged on flat full-width
  messages; bubbles signal casual texting and steal width from maths.)
- **Verdict first** (truncated-pyramid order: answer → evidence → exploration):
  the first block is the result — 1–3 lines, with the final value boxed (§7) —
  set at body size, optionally with a 2px accent left rule. Then Intuition, then
  Rigour/derivation, then detail. Long answers (>~600 words) collapse everything
  after the derivation behind "Full working" only when a PYQ card or follow-ups
  follow; default is fully expanded — a study tool is re-read, not skimmed once.
- **Answer actions row** (13px, ghost buttons, top border hairline): Copy ·
  Save to Deck · Open p.N (first diagram's page) · Regenerate (with `< 1/2 >`
  carousel when variants exist). Keep exactly these; Save to Deck is the
  domain action generic toolbars lack.
- **Follow-ups:** a "Related" list under the actions — max **3**, full-width rows
  with hairline dividers (Perplexity style), generated *from the retrieved
  corpus* ("Try the JEE Advanced 2023 PYQ on this", "Where does this break if
  friction is static?"), dismissible per answer. Never generic LLM suggestions,
  never non-dismissible chips under every answer.

---

## 4. PYQ presentation (an exam card, not chat prose)

When an answer contains a previous-year question, it renders as a distinct card
that breaks the prose flow (Quizrr/NTA/Embibe patterns):

1. **Tag bar (12px, `--text-2`, tabular numerals), fixed order:**
   `JEE MAIN 2024 · 27 JAN · SHIFT 1 · PHYSICS · ROTATIONAL MECHANICS · Q.14 · +4/−1`
   Exam > Year > Date > Shift > Paper > Chapter. A PYQ without year/shift reads as
   unverified to a JEE student. Chapterwise PYQ and full-paper PYQ are different
   objects; never mix them in one list.
2. **Stem:** 16px / 1.6, typeset text and maths — never a cropped scan image.
3. **Figure:** directly under the stem, centred, max **70%** card width, on a
   **white plate** (scanned figures are black-on-white; never invert in dark mode),
   1px border, caption `Fig. from original paper`.
4. **Options:** 4 full-width rows, **≥44px** tall, `(A)–(D)` in a fixed 28px
   gutter so formulae align. Numerical questions get one numeric input row + unit.
5. **Before attempting:** only two secondary actions — *Mark for review* and
   *Save to Doubt Deck*. No solution text above the options, ever.
6. **On answering — instant, in place:** correct row green, wrong selection red
   with the correct row simultaneously green (NTA palette semantics — students
   have memorised this legend: answered=green, wrong=red, marked=violet; use
   these state colours on the status chip only, not as card decoration).
   Header chip flips to `+4` or `−1`; time-to-answer recorded silently.
7. **Reveal ladder, collapsed by default, in this order:** *Hint* (one line —
   ideally a cited line from the student's own notes) → *Solution* ("Answer: (C)"
   as a single line first, then working, then a "Common trap:" line naming the
   distractor's misconception) → *Source* (full citation).
8. **After answering:** one suggested action — *Add to Doubt Deck* — only when
   wrong or slow; correct-and-fast gets no interruption.

---

## 5. Citations, sources & diagrams — one ladder, one home

The verification ladder (Prompt Bench / NN/g / NotebookLM):
**Marker → Preview → Passage → Audit list.** Jeeguru today duplicates the middle
rungs across four surfaces. The redesign keeps **three**:

### 5.1 Inline citation marker (in the answer prose)
- Replace the full `(file, p.21)` chip with an **18px-high numbered pill**:
  min-width 18px, radius 4px, **12px/500**, answer-scoped number in brackets —
  `[1]` — with the **OMR ring kept**: hollow ring = unopened, filled = opened
  ("bubbled" is jeeguru's best original idea; no competitor has it). Filled state
  also swaps the number to `--on-accent` on accent fill. Accessible name:
  "Citation 2, Rotational Mechanics, page 21, checked".
- Placement: end of the sentence/claim it supports — never paragraph-end dumps,
  never footer-only. Max 3 markers per claim; extras collapse as `[1 +2]`.
- **Uncited claims** in a grounded answer get a visibly different, text-labelled
  state (`No note source`) — never fake a chip for unsourced content.
- **Hover/tap preview (the missing rung):** popover anchored to the marker —
  file short-name · `p.21` · excerpt **≤200 characters** · thumbnail strip if the
  page has a diagram · `Open p.21 →`. Multi-source claims page inside the popover
  (`1/3`). Tap toggles on touch; Esc dismisses; focusable. A 400px five-field
  hover card is worse than this two-line preview — keep it small.

### 5.2 Sources summary line (the completed evidence line)
Content, and nothing more: thumbnail stack (up to 3 scan crops) ·
`5 passages · 1 PYQ` (counts **cited only** — retrieved-but-uncited never
inflates the headline) · grade badge `Match: Strong` (labelled as a *retrieval
match*, never "Answer: Correct"; colour + text, never colour alone) ·
checked progress `✓ 2 of 5 checked`. The whole line is the tap target that opens
the drawer. PYQs appear first when they directly support the answer.

### 5.3 The Sources drawer (the single audit home — evidence panel deleted)
- Section 1: **`Cited in this answer (N)`** — default open. Rows numbered to
  match the inline pills. Collapsed row: file · page + 2-line teaser (~180
  chars). Expanded: **600-char** excerpt + `Open p.N`. Opening the drawer from a
  specific chip scrolls to and highlights that row.
- Section 2: **`Also retrieved (M)`** — collapsed by default, one-line rows.
- Section 3: **`Diagrams (N)`** — the gallery (§5.4).
- Footer: **`Retrieval details`** — collapsed; method (`rag_fusion_rrf`), query
  variants, per-round checks, elapsed time. This is debug/provenance data and
  lives behind a power-user disclosure, at the bottom — it never pushes passages
  below the fold again.
- Per-passage relevance dot (Relevant / Partial / Weak) with text label, and a
  per-passage **`Wrong page`** action (the "challenging" state) that feeds
  retrieval. Excerpt lengths are a single ladder now: **preview 200 → drawer
  600 → viewer full page.** The 400-char panel excerpt is deleted with the panel.

### 5.4 Diagrams
- A diagram appears **immediately before the derivation block that uses it**
  (worked-example contiguity: integrated labels beat separated figure+text,
  g = 0.63 split-attention effect), captioned in prose: line 1 `File · p.21`,
  line 2 a description of what it shows, **≤150 characters** ("FBD of block on
  rotating disc — friction toward centre"), never "Image of…".
- White plate, 1px border, radius 10px. Never inverted or filtered.
- Tapping a diagram opens the **page viewer at that page with the diagram region
  highlighted** — never a context-free lightbox.
- In the drawer gallery, cards are min 150px columns (as today) with the same
  two-line caption.

### 5.5 Page viewer
- Header (sticky, two lines max): `‹ Back to answer` · file short-name ·
  `p.21 of 148`; sub-line: chapter breadcrumb (`Rotational Mechanics › Rolling`)
  — a bare page number with no location is not acceptable.
- **Locating the passage:** if a region box exists, translucent accent overlay +
  2px outline + margin flag `Cited passage`, centred on open, one pulse
  (suppressed under reduced-motion). **If no reliable region exists, do not fake
  one:** show the full page with a pinned excerpt card at top — transcribed
  passage, ~200–400 chars, labelled `Look for this on the page:`.
- Zoom: fit-width default; tapping the highlight zooms to 125–150% centred on
  the region. Prev/Next move by document page; a `Cited pages: 21 · 22 · 34`
  mini-strip appears when the claim cited several pages of one file.
- On close: the originating marker becomes bubbled and keyboard focus returns
  to it. The viewer contains **no** retrieval method, grades or other excerpts —
  its single job is "see it with your own eyes."

---

## 6. Colour tokens (dark theme — the only theme specified here)

Warm-tinted ladder (OKLCH hue ≈80°, chroma ≤0.015 on surfaces — paper's family,
not the current cool blue-grey that fights the warm accent). All ratios computed
with the WCAG relative-luminance formula against the stated surface.

| Token | Value | Ratio | Job |
|---|---|---|---|
| `--bg-0` canvas | `#131110` | — | App background |
| `--bg-1` panel | `#1A1815` | step +1 | Top bar, drawer, PYQ card |
| `--bg-2` raised | `#211E1A` | step +1 | Composer, inputs, hover on bg-1, chips |
| `--bg-3` overlay | `#2A2621` | step +1 | Dialogs, menus, pressed on bg-2 |
| `--text-1` | `#ECE9E2` | 15.53:1 on bg-0 · 12.39:1 on bg-3 | Body, headings, question |
| `--text-2` | `#A9A49B` | 7.59:1 on bg-0 · 6.69:1 on bg-2 | Metadata, labels, tag bars |
| `--text-3` | `#8B867E` | 5.21:1 on bg-0 · 4.90:1 on bg-1 | Hints, timestamps, placeholders — the quietest legal text |
| `--text-disabled` | `#6E6A63` | 3.50:1 (WCAG-exempt) | Disabled only, never information |
| `--border` | `rgba(255,255,255,.08)` | decorative | Hairlines, card edges (always paired with a ladder step) |
| `--border-strong` | `rgba(255,255,255,.14)` | decorative | Hover borders, overlay edges |
| `--border-interactive` | `#6B665E` solid | 3.31:1 on bg-0 | Composer/input boundary where the border is the only identifier (WCAG 1.4.11 ≥3:1). The current 0.07-alpha hairline composites to 1.19:1 — illegal as a sole control boundary |
| `--accent` | `#F5C84B` | 11.88:1 on bg-0 | Highlighter yellow — **kept, unchanged** |
| `--accent-hover` | `#FFD66B` | 13.52:1 on bg-0 | Hover state of accent solids |
| `--on-accent` | `#201A05` | 10.93:1 on accent | Text/icons on accent fills. **White on `#F5C84B` is 1.59:1 — banned** |
| `--citation` | `#93B4E8` | 8.91:1 on bg-0 · 7.85:1 on bg-2 | Citations/links only — the current `#8AB6F9` hue kept, desaturated per Material's dark rule |
| `--success-text` | `#7AC99A` | 9.55:1 on bg-0 | Correct/verified text + icon |
| `--success-solid` | `#277145` | white on it 5.94:1 | Correct option row, success badge |
| `--error-text` | `#FF9D97` | 9.43:1 on bg-0 | Error text + icon |
| `--error-solid` | `#B33838` | white on it 5.93:1 | Wrong option row, destructive fill |
| `--warning` | = `--accent` + ⚠ icon + text label | 11.88:1 | No separate orange ramp (indistinguishable from accent at small sizes; colour-alone is banned) |

**Accent discipline — the accent may appear only as:** (1) Send/primary button
fill, (2) focus ring, (3) active-mode indicator in the composer switch (outline,
not a filled pill), (4) the highlighter stroke behind a cited phrase, (5) the
filled OMR ring on a checked citation, (6) the boxed-result rule (§7) — sparingly.
Target share ≤ ~3–8% of any viewport. Never: headings, panel backgrounds,
gradient anything, large icons, empty-state fills.

**Elevation:** lightness steps + borders only. Resting surfaces have **no
shadow**. The single permitted shadow, overlays only:
`0 8px 28px rgba(0,0,0,.28), 0 1px 2px rgba(0,0,0,.20)` + bg-3 + border-strong.
Delete the current shadow scale (up to 64px blur — black shadow on near-black is
mud, not depth).

**Deleted with prejudice:** the graph-paper grid background (a pattern under
reading text, in the citation blue — it spends the one semantic hue as wallpaper
and locally lowers text contrast), the accent switcher (indigo/rose/amber —
breaks token pairs and the warm neutral ramp; keep light/dark, remove hue
choice), gradient logo/fills, backdrop blur.

---

## 7. Type, spacing, maths

### Type scale — five sizes, closed set (per screen)
| Size | Role |
|---|---|
| **28px** | Welcome/display headline only (serif, 600, −0.02em tracking) |
| **20px** | Question header (sans, 600, 1.35) · dialog titles (sans, 600) |
| **16px** | Answer body (STIX Two Text, 400, **1.66**) · PYQ stem (sans, 1.6) · deck question |
| **13px** | UI text: buttons, labels, composer input (500, 1.5), follow-up rows |
| **12px** | Meta: eyebrows, tag bars, chips, captions, hints (500; tabular numerals for counts/times) |

Sans = Inter for everything except the answer body and the welcome headline.
In-answer headings: `##` = 20px serif 600, block labels ("Given.", "Principle.")
= 16px bold lead-ins — no third heading size inside an answer, and never a
heading inside a derivation. All 10/11/11.5/12.5/14/15/17/22/30px one-offs in
the current CSS are deleted. Numbers in stats, tags and intervals always use
tabular numerals.

### Spacing & shape
- **One 4px scale:** 4, 8, 12, 16, 24, 32, 48. Nothing off-scale.
- **Radii, closed set:** 6px controls · 10px cards/composer/PYQ card · 14px
  dialogs · pill only for chips/badges. (Deletes the current 8/12/16/22 mix.)
- Row densities: nav/source rows 36px, deck grade buttons ≥44px touch height,
  PYQ option rows ≥44px, composer min-height 52px.
- **Motion:** 120ms ease-out for state changes, 160ms for panels/popovers,
  200ms max for dialogs. **No entrance animations** on page load, scroll, or
  answer arrival (the current staggered welcome/chip rises and message
  fade-ups go). The only loops permitted: streaming caret blink and the
  retrieval pulse. `prefers-reduced-motion` kills both.

### Maths treatment (KaTeX)
- **Sizing:** KaTeX's native 1.21em is correct for display maths — keep
  `.katex-display .katex { font-size: 1.21em }`. Inline maths is tamed to
  `.md .katex { font-size: 1.08em; line-height: 1.2 }` (≈17.3px at 16px body).
  Never set KaTeX to 1em globally (scripts become illegible); never let it
  inherit the 1.66 prose line-height (breaks its strut maths).
- **Display spacing:** `.katex-display { margin: 0.75em 0; padding: 0.25em 0 }`
  (12px/12px at 16px); 0.5em top when the preceding paragraph is short
  (LaTeX's short-skip analogue). Never 0, never ≥1.5em.
- **Derivations are one `aligned` block**, equals signs in one column, flush-left
  with 1em inset (1.5em max on desktop), ≤6 rows per block, reasons in `\text{}`
  on the row or in a one-line prose bridge. Single key equations and the final
  result are centred. Four separate centred `$$…$$` blocks for one chain is the
  current failure mode — banned.
- **Promotion rule (prompt + renderer):** any expression containing a compound
  `\frac`, `\int`/`\sum`/`\lim` with limits, `\sqrt` over an expression, a
  matrix/`cases`, or >~60 characters is display maths. Inline stays for single
  symbols, short identities, units. Inline fractions use slash form or `\tfrac`;
  `\dfrac` inline is banned (it balloons the line and breaks paragraph rhythm).
- **The result is boxed:** final line `$$\boxed{…}$$` centred, KaTeX
  `minRuleThickness: 0.06` (the 0.04em default is sub-pixel at phone DPI and
  reads as broken), units inside the box in `\text{}`. Intermediate steps are
  never boxed.
- **Equation tags:** at most 2–3 per answer (`\tag{1}` — governing equation,
  substituted form, result), referred to in prose as "from (1)". Never number
  every row.
- **Model-answer anatomy** (prompt template, enforced by structure):
  1. **Verdict** — result first, boxed. 2. **Given / Find** — lines, symbols
  defined on first use (table only if ≥4 givens). 3. **Principle** — law named,
  governing equation displayed + tagged. 4. **Derivation** — one `aligned`
  chain. 5. **Substitution & result** — numbers in one display line, boxed
  result, one-line sanity check (limiting case / order of magnitude).
  6. **Pitfall / Pattern** — ≤3 lines, muted callout with 2px left border,
  inline maths only.
- **Errors must not leak:** KaTeX `errorColor` changes from `#cc0000` to
  `--text-2`; a pre-render check in the markdown pipeline replaces an unclosed
  or invalid maths block with a muted code span (and logs it) instead of
  showing a student red raw TeX. `throwOnError: false` stays — one bad formula
  must not kill an answer. Prompt whitelist of environments: `aligned,
  gathered, cases, matrix/pmatrix/bmatrix, array` (no `\label`/`\eqref` —
  unsupported by KaTeX).
- **Wide equations on a 360–380px phone** (~328px usable ≈ 26 display-size
  characters), in this order: (1) author-break into `aligned` rows at `=`, then
  `+`/`−`; (2) scroll container — `overflow-x: auto`, `white-space: nowrap` on
  the inner KaTeX, 0.5em top padding so tall fractions don't clip, thin visible
  scrollbar or right-edge fade so the scrollability is discoverable;
  (3) mild scale only, floor 0.92em under 400px viewport. Never transform-scale
  to fit, never truncate a derivation, never `white-space: nowrap` on inline
  maths (the commonest cause of phone overflow).

---

## 8. Component states — loading, empty, error

### Turn lifecycle (8 states, each with one face — never one spinner)
1. **Submitting (<200ms):** question header renders optimistically the instant
   Ask is pressed — before any network response. This instant render is what
   "the click caused this" means.
2. **Searching:** evidence line shows the pulse + a *truthful, specific* status:
   `Searching your notes…`, then with real counts as events arrive —
   `Reading 6 passages · 2 PYQs…`. Status text is mandatory after ~3s; dots
   alone read as a hang after ~3–5s. **Never a percentage bar** (there is no
   progress to report; a fake one breaks trust).
3. **Writing:** status becomes `Writing the answer…`; first token target
   <800ms after retrieval completes.
4. **Streaming:** block caret (filled square — a dot is invisible against
   serif) at the insertion point; DOM paints batched at **40–50ms** (current
   ~80ms throttle is above the 30–60ms consensus window); incomplete maths
   renders as plain text and swaps to typeset only when its closing delimiter
   arrives — never flash raw `\frac` mid-stream. Auto-scroll only while the
   reader is within **100px** of the bottom; scrolling up locks position and
   shows the "Jump to latest" pill. Stop button lives in the composer, is
   labelled Stop, and disappears the moment streaming ends.
5. **Complete:** evidence line collapses to the sources summary (§5.2);
   progress UI is removed entirely (the current pattern of swapping the
   evidence panel in above the answer, at full weight, on every turn, is the
   density bug — 10 questions = 10 metadata panels in the reading column).
6. **Stopped:** partial answer kept, marked `Stopped — partial answer kept`,
   with Continue + Regenerate.
7. **No LLM / retrieval-only:** the note appears *in the answer position* with
   one action (`Open settings`), and the sources summary still renders — the
   passages are the product in this state.
8. **Error:** inline in the answer position, naming the cause in plain words +
   one recovery action (Retry). Never a bare "Something went wrong", never a
   toast-only failure for a failed turn.

### Empty states
- **Welcome (no chat):** the current structure survives, disciplined: eyebrow,
  28px serif headline (no highlighter swipe, no gradient text, no orb
  animation), one-line lede, the 3-step "Search → Connect → Verify" line, and
  the 4 starter cards (Derive / Understand / Compare / Practise) at 13–16px on
  `--bg-1` with hairline borders. One screen, no scroll on desktop.
- **Deck empty:** "Nothing due right now" + how cards get here (one line) — no
  illustration, no accent fill.
- **Stats empty / no matches / weak evidence:** the grade badge says it
  (`No matches`, `Match: Weak`) with one actionable sentence ("Try a chapter
  name or a more specific concept") — evidence honesty is a feature
  (NotebookLM abstains the same way).

### Control states (all components)
Hover = surface +1 ladder step; pressed/selected = +2 steps (selected mode in
the composer switch = accent outline at ≤10% alpha tint, not a filled pill);
hover border = `--border-strong`; **focus-visible =
`0 0 0 2px var(--bg-0), 0 0 0 4px var(--accent)`** (accent on canvas is
11.88:1, far above the 3:1 focus floor); disabled = `--text-disabled` +
no hover response. Transitions on state change only, 120ms ease-out.

---

## 9. Doubt Deck & study stats

### Doubt Deck (it is a Mistakes Notebook — frame it that way)
- Header line before a session: **`12 due · 3 new · ~6 min`** (Anki's deck
  overview counts). Group the queue by chapter; each card shows its source
  (PYQ tag or notes page) — a persistent, categorised mistakes queue, not a
  history list.
- Card flow: question only (16px, maths rendered) → **Show answer** → only
  then the four grade buttons, **each labelled with its next interval from the
  actual SM-2 state**: `Again <10m · Hard 1.2d · Good 2.5d · Easy 4d`. The
  interval preview is the trust device — grading without it feels arbitrary
  (Quizlet's black-box scheduler is the counterexample serious users abandon).
  Keys 1–4, Space = Good. Grade colours: Again error-text, Hard warning
  (accent+label), Good citation-neutral, Easy success-text — always colour +
  text, never colour alone.
- Progress during a session: one 4px bar, accent fill, `3 of 12`.

### Study stats (5 numbers + 1 sentence — Quizrr hierarchy, Khan mastery)
Header: **one coach sentence** naming the biggest loss bucket and the next
action ("7 of your last 20 wrong PYQs were Rotational Mechanics; 4 are due in
your Deck"). Then exactly five numbers, in this order:
1. **PYQ accuracy %** with attempted count (`21/75` style — attempted is always
   shown with accuracy).
2. **Marks lost** — split into *to negatives* and *to careless/wasted attempts*
   (Quizrr's "Marks Lost" line; Embibe's error buckets: Conceptual / Careless /
   Wasted-attempt).
3. **Topic mastery** for the top 5 topics by volume, as Khan's states —
   Attempted / Familiar / Proficient / Mastered — where Mastered requires a
   correct *delayed* re-test (a Deck Good/Easy ≥6 days later), and levels can
   go down. This replaces "top-topic bars" (activity ≠ competence).
4. **Deck due today + overdue**, with estimated minutes.
5. **Median time per PYQ by subject**, against the 2.4 min/question the real
   paper implies (180 min / 75).
Tabs if needed: Overview / Topics / Time (Quizrr's decomposition) — never 15
equal-weight numbers on one screen. Any streak is **weekly and mastery-gated**
(a week counts when ≥1 topic reaches Proficient — Khan's 2024 redesign);
there is no daily streak.
**Dropped as vanity/fabrication:** total questions asked, topics touched,
bare leaderboard rank, and any predicted percentile — jeeguru has no cohort to
calibrate one, and one invented number collapses trust in every citation the
product shows.

---

## 10. Mobile behaviour (360–380px first-class)

- Column = full width, 16px side padding. Top bar compresses: brand text
  shrinks, stat pill and palette/stats icons hide (as today), New chat becomes
  icon-only. Deck badge remains visible — due count is a today-action.
- Question header stays 20px (it is the anchor; do not shrink the anchor to
  fit chrome). Sticky mini-bar is *more* important here, not less.
- Sources drawer = bottom sheet; citation preview popover = bottom sheet too
  (hover does not exist; tap toggles).
- PYQ card: options stay ≥44px; figure plate up to 100% width.
- Diagrams in answers: single column, full width (split-attention — a 150px
  thumbnail beside nothing helps no one).
- Display maths: §7 overflow hierarchy. Composer: mode switch compresses to
  three equal segments; scope select keeps its label hidden but its value
  visible; the hint line under the composer drops the keyboard shortcuts.
- Touch targets ≥44px for anything in the answer's action path (options,
  grade buttons, Open page); chips/markers may be smaller visually but need a
  44px hit area via padding.

---

## 11. Do not — the slop list

1. **No SMS bubbles** — for the question or the answer. Bubbles signal casual
   texting and steal width from maths and diagrams.
2. **No metadata before the answer** — no telemetry panel above the prose, ever.
3. **No duplicate evidence surfaces** — one drawer; the row summarises, the
   chips point, nothing else lists passages.
4. **No graph-paper grid, gradients (fills or text), glassmorphism/blur,
   glow shadows, or neon-on-black.** Flat warm ladder + hairlines only.
5. **No accent switcher, no second accent.** Citation blue is semantic, not
   decorative; warning is accent + icon + label, not a new hue.
6. **No white text on the yellow accent** (1.59:1). No accent-coloured
   headings. No accent panel backgrounds.
7. **No entrance animations** — no staggered rises, orb rings, fade-ups on
   load or scroll. Motion is 120–200ms state feedback only.
8. **No fake progress** — no percentage bars, no theatrical typing/throttling,
   no status text that lies about what the backend is doing.
9. **No regenerate-overwrite** — variants in a carousel; no silent context
   truncation without a marker.
10. **No tiny inline fractions, no centred-everything derivations, no raw red
    TeX, no colour-as-meaning inside maths.**
11. **No gamification economy** — no XP, coins, leagues, daily streaks, or
    loss-aversion mechanics aimed at a 17-year-old in an exam year. Weekly
    mastery-gated streak or none.
12. **No invented numbers** — no predicted percentile, no rank without a real
    cohort and denominator, no counting uncited retrievals as sources.
13. **No answer-first PYQs** — solution/answer key never renders before an
    attempt; the hint→solution ladder is enforced by the component.
14. **No card soup** — the answer is one flat page region; cards exist only
    where the object is genuinely discrete (PYQ, source rows in the drawer,
    starter prompts, deck card).

---

## 12. Implementation order (highest impact first)

1. **Question header + kill the bubble** (§3.1): full-width 20px sans question,
   eyebrow with mode/scope, rule, Edit/Copy. This alone answers the headline
   complaint. Files: `chat.js` (`userMsg`), `chat.css`/`research.css`
   (`.msg.user` rules deleted).
2. **Evidence line replaces the evidence panel** (§3.3, §5.2, §8): the
   research-progress/evidence-panel DOM becomes the single-line status →
   sources-summary component; the full panel's contents move into the drawer
   (§5.3). Files: `research.js` (`progressView`, `evidenceDetails`), `panels.js`
   (`showCitations`), `research.css`.
3. **Token swap** (§6): warm ladder, 3 text roles with the faint colour
   deleted from informational use, solid interactive border, shadow scale
   deleted, grid background deleted, glass top bar → opaque. Files:
   `tokens.css`, `base.css`, `components.css`.
4. **Type & spacing closure** (§7): five sizes, 4px scale, radii 6/10/14,
   motion tokens; delete all one-off sizes across `chat.css`, `panels.css`,
   `research.css`, `components.css`.
5. **Citation pills + preview popover** (§5.1): numbered bubbled pills replace
   `(file, p.N)` chips; 200-char preview with pager; `No note source` state.
   Files: `markdown.js` (`enhanceCitations`), `chat.js` (`sourcesRow`),
   `panels.js` (opened-state already exists — reuse `markOpenedCitations`).
6. **Maths renderer pass** (§7): KaTeX sizing rules, display skips, error
   colour + invalid-block fallback, `minRuleThickness`, aligned-block and
   promotion rules in the answer prompt, wide-equation scroll treatment.
   Files: `markdown.js` (`renderMath`), `chat.css` (`.md`, `.katex-display`),
   server prompt.
7. **Page viewer upgrade** (§5.5): chapter breadcrumb, region highlight or
   honest excerpt card, cited-pages strip, focus return. Files: `panels.js`
   (`showPage`/`pvLoad`), `panels.css`.
8. **PYQ exam card** (§4): tag bar, option rows, instant feedback, reveal
   ladder. New component; renders from the existing PYQ context objects.
9. **Deck intervals + stats rebuild** (§9): interval-labelled grade buttons,
   session header line, coach sentence + five numbers, mastery states.
   Files: `panels.js` (`renderFlash`, `renderStats`), `panels.css`.
10. **Sticky mini-question bar + follow-ups + variant carousel** (§3.2, §3.4):
    the polish layer, after the structure is right.
11. **Remove the accent switcher** from Settings (keep theme toggle); delete
    `[data-accent]` variants from `tokens.css` and the swatch UI in
    `panels.js`/`theme.js`.

*End of specification. Nothing in this document requires new research to
implement; open questions are limited to the sticky mini-bar's in-use
validation (§3.2) and region-box availability for scan highlighting (§5.5).*
