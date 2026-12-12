# Design Fingerprint — JEE Guru (Suyash, 2026-12-12 15:26–15:33 IST)

## DESIGN FINGERPRINT LAW (Suyash, 2026-12-12 15:26 + 15:33 IST)

Never forget quality things built before. Whenever Suyash asks for anything to be built in the app: (1) see the fingerprint of that thing first — deeply analyse the current part, every detail (e.g. Concept Notes highlights and every detail); the fingerprint lives in `docs/knowledge/design-fingerprint.md`, read it before rebuilding any part; (2) plan it properly with Grill-Me, tight to tight, no skipping, no loose version (Karpathy guidelines also tight to tight); (3) then build, keeping the design fingerprint — the exact look, feel and details that make it itself. Forever.

## Opening law — never forget quality built before
Anything built in the app: **fingerprint first, plan properly, then build.**
Deeply analyse the current part (code + screenshots as student sees it),
write its fingerprint in code language, grill the plan against it
(Karpathy + Grill-Me, forever first), then rebuild keeping the fingerprint.
Never rebuild from scratch, never reduce quality/structure silently,
redesign only on Suyash's word. Evidence: his 8 screenshots 2026-12-12
15:31–15:32 IST (Coordination Compounds topic sheet + chapter/topic lists)
and 14:35 IST (drill). Measured from master code, not screenshots alone:
`web/src/index.css`, `web/src/components/shell/ConceptSheetDialog.tsx`,
`web/src/components/concepts/ConceptsPage.tsx`,
`ConceptMemoryToggle.tsx`, `SheetTeacherPlay.tsx`, `web/src/lib/sheetText.ts`,
`DiagramFigure.tsx`. Tailwind 4, spacing unit 4px, `sm`=640px.

## Tokens (`web/src/index.css` lines 40-225, 493-532)
Dark default / light `.light` / premium `.scenery`:
- canvas `--bg-0` `#1b2126` / `#f6f1e8`; panel `--bg-1` `#202a32` / `#fdfbf6`;
  raised `--bg-2` `#27333d` / `#efe8da`; overlay `--bg-3` `#3b4751` / `#e7ddcb`
- text `--text-1` `#ffffff`/`#221d14`; ink-2 `#bcc6d3`/`#57503f`;
  ink-3 `#c8cbd5`/`#6e675a`
- border `#29343d`, border-strong `#303d47`, border-interactive `#374552`
  (light: ink at 10%/20%, `#8a8172`)
- `--highlight` `#a5b4fc` dark (lavender — Practice pill, section numbers,
  checks, progress) / `#9a7b1e` light (brand gold) / `#a11c49` premium;
  on-highlight `#1b2126`/`#ffffff`; citation `#a5b4fc`/`#1d6fd6`
- Concept-only: `--cs-mark` gold highlighter `rgba(196,181,84,0.32)` dark,
  `rgba(176,148,32,0.3)` light; pattern olive `--cs-olive` `#393417`,
  alt `#2b2711`, text `#eae3b0` (light `#eae3b4`/`#ddd198`/`#45400f`)
- shadow only on note card: `0 8px 28px rgba(0,0,0,.28),0 1px 2px rgba(0,0,0,.2)`
- radius base 14px: lg 14, xl 19.6, 2xl 25.2, full pill. Borders 1px,
  formula 2px. Content solid — glass only on navigation/sticky bars
  (`bg-*/95` + blur 4px) and liquid-glass menus; never glass content cards.

## Typography
- Sans Inter Variable (UI, chips, labels); Serif Source Serif 4 400/600
  (all study prose); Caveat 600 (handwritten headings); Noto Devanagari.
- Scale: meta 12/1.4, ui 14/1.5, body 16/1.66, display 30/1.15.
- Card heading 24px/700 sans; subtitle 17px serif italic ink-2;
  section heading `HandHeading` Caveat 27px/600, number in `--highlight`
  ("2. Formulas", "3. How JEE Asks It", "5. Recall Check — Cover and Say",
  "6. Linked PYQs"); core prose serif 17px/1.625 foreground/95;
  patterns/remember/recall/PYQ serif 15.5px/1.375; chips 11px/600 uppercase.

## Highlight — the signature (`web/src/lib/sheetText.ts`, `.cs-mark`)
- Author's key phrases in core ideas only, from data `marks[]`, exact
  substring, non-overlapping, mark touching `$…$` grows over whole formula.
- Style: gold `--cs-mark` background, radius 3px, padding 0 2px,
  `box-decoration-break:clone`, no weight/underline change. Printed-notes feel.
- First mark repeats in eyebrow: `IDEA 5 OF 6 · ONLY 2 GEOMETRICAL ISOMERS`
  (11px/600 uppercase ink-2). Empty `marks[]` = fingerprint broken.
- Selection = highlight/on-highlight. Teacher voice block: gold
  `rgb(245 197 66/.16)` + outline `.45`, radius 12px, 350ms, held 1600ms;
  never say "see the highlighted part" aloud; caption = spoken words.

## Concept Note card (`ConceptSheetDialog.tsx:448-896`)
Page, not modal: max-w 880px, px16/24, pt24 pb64, entrance fade+8px rise
150ms. Card rounded-2xl, border-strong, bg-panel, p20/24, shadow-overlay.
Order, never collapsed: header chips (subject/chapter/High yield
highlight/50) + report flag + teacher play (44px pills) → crumb → heading →
serif italic one-liner → 4-step organiser tiles (rounded-xl raised/60,
p12×10) → sticky jump chips (44px pills, blur bar) → memory progress
(raised/60 box, 8px highlight bar, 300ms) → sections mt28:
1. The Concept — idea blocks space-y12, eyebrow, highlighted serif prose,
   figure (rounded-lg border, max-w384, expand badge 28px, caption
   "From your notes · p.18"), page chip, then
   "Cover it. Say it in your words — then mark:" + Remembered/Not yet pills.
   Callout box: rounded-xl border-strong bg-raised p14, Caveat title 21px
   highlight; floats right w240 at sm+, after Idea 1 on phone.
2. Formulas — grid gap10, 2 cols sm+; box rounded-xl **2px highlight/45**
   bg-raised px16 py12 centred KaTeX (display 1.21em), label 12px ink-2 +
   page chip; symbols list below (48px symbol column).
3. How JEE Asks It — table rounded-xl border-strong; left pattern cell
   olive `--cs-olive` 38% semibold, even rows alt; right move cell panel;
   cells px14 py10; stacks on phone; page chip in move cell.
4. Remember! (+ Bonus same shape) — rounded-xl border-strong raised/60
   p16, rows gap10, Check 16px highlight, serif 15.5px.
5. Recall Check — Cover and Say — intro line, native `<details>` cards
   rounded-xl raised/60 px16 py8, summary min-h44 serif 15.5/600
   ("JEE shows this shape — what is your first move? …",
   "Write the formula from memory: …", "What trap is waiting…"), no animation.
6. Linked PYQs — count line "90 past-paper questions on this topic — tap
   one to practise it. Showing the first 8."; list rounded-xl border-strong
   divide-y; row min-h44 px14 py10, exam+year serif 15.5/600, type 12px
   ink-2, ArrowRight 16px ink-3; "Show all N PYQs" full-width button,
   chevron rotates 180°. Footer provenance line + gap italic.
- Page chip `p.16`: pill, 1px citation/40, px6 py1, 11px citation,
  ml6, opens notes page. Every formula/move traces to a page.
- Remembered/Not yet (`ConceptMemoryToggle`): pills min-h44 gap8, 14/500,
  icon16; remembered active = filled highlight + on-highlight + Check, no
  border; not-yet active = highlight border + raised + highlight text +
  CircleDashed; tap active clears; focus ring 2px highlight.
- Prev/Next: two flex-1 min-h44 rounded-lg border-interactive buttons,
  eyebrow PREVIOUS/NEXT 11px uppercase + truncated topic name, arrow16.
- Toolbar: ← Topics / ← All chapters, fullscreen icon, Bookmark (36px,
  saved=highlight), **Practice \<Chapter\>** filled lavender highlight pill
  (dark) min-h44, Unique PYQs outline variant, close X. Hover raised 120ms.

## Notes-image attachment (screenshot 5, `DiagramFigure.tsx`)
Diagram is cut from the notes page itself, never redrawn: white page card
inside dark sheet, `rounded-lg` (14px), 1px border (hover border-strong),
max-width 384px, mt12 inside its idea block after the prose, left-aligned
(not full column width). Expand badge bottom-right: 28px square,
rounded-sm, border-strong, bg-overlay, Expand icon 14px; whole figure is
a zoom-in button, tap opens gallery/zoom. Caption below mt6, 12px ink-2:
"From your notes · p.18" — source page tie always shown, same page as the
idea's page chip. Failed load: min-h96 panel box, icon20, 14px ink-2.
Data must carry figure + notes file + page per idea; no figure = layer missing.

## Chapter / topic lists (screenshots 6–7)
- Library: search h44 rounded-lg raised, pl36, focus highlight ring;
  sort pill "Chapter order" (glass menu); subject eyebrow
  `CHEMISTRY · 60` 12px tracking .08em uppercase ink-3; chapter rows in
  rounded-xl panel divide-y: name 14/500, one-line description ink-2,
  counts 12px ink-3 "41 topics · 54 formulas · 47 patterns · 143 traps"
  (+ "0 of 157 concepts remembered" when marked).
- Chapter page: heading 24/700, serif italic chapter one-liner,
  `TOPICS IN THIS CHAPTER` eyebrow, topic rows p14 gap12 hover raised:
  name 14/500, italic serif one-liner 15px ink-2, counts
  "3 formulas · 2 patterns · 4 traps · 3 PYQs", ChevronRight 16 ink-3.
- Concepts page: same shell, serif display title + Brain icon highlight,
  progress card, sticky filter chips (active filled highlight), chapter
  cards rounded-2xl, concept rows serif 16/1.625 + toggle.

## Drill screen (screenshot 8)
Top glass bar: ×, "Chapter · Topic" + "Question 1 of 159", timer, bookmark,
report, counter pill 0/159. Body max-w column: exam line semibold +
meta line (date · chapter · topic · difficulty · type · +4/−1);
question card rounded-2xl panel p20+ serif prose; options A–D full-width
rounded-xl panel rows, letter in raised circle, serif 15.5px; footer bar
Previous / "A–D select · Enter check · Esc close" / Check answer lavender pill.
**BUG, not fingerprint:** `[Cr(H2O)[6]]^{2+}` garbled raw TeX in question —
rendering defect for the rendering audit; never preserve a defect.

## Motion / states
120ms colour states, 150ms entrance, 300ms progress, chevron/arrow 120ms,
smooth scroll (auto reduced-motion), global reduced-motion 0.01ms.
Disabled opacity .6. Known gap: several buttons lack focus-visible ring —
fix on rebuild, do not copy the gap.

## Grill check before any rebuild
1. Marks filled for every core idea? 2. Page chips real (file+page)?
3. Callout/patterns/remember in app shape? 4. Figures attached?
5. PYQ rows exam/year/type, first 8 + Show all? 6. Voice speaks every
section, captions exact? 7. Remembered marking + progress work?
8. Screenshot phone + desktop vs this file, eye-checked?
Any NO = not ready. Gravitation deep sample today: content sections ✅,
marks ❌ (48/48 empty), page chips ❌, figures ❌, shapes ❌, PYQ rows ❌ —
fix shape layer before Suyash finalises; do not judge depth on a plainer shell.
