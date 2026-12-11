# Spacing skill — your app isn't ugly, your gaps are random

Source: Short studied 2026-12-11 (16s, phone-app demo, checklist
0/5 → 5/5). Converted to JEE Guru law by Suyash's order.
Easy words: spacing = the empty gaps between things on screen.
Random gaps make a screen look cheap even when colours and
fonts are good. Fixed gaps make the same screen look premium.

## The 5 rules

### 1. Three spacing sizes per screen, max
One screen uses at most 3 different gap sizes for its main
rhythm (small / medium / large). More sizes = the eye reads
noise, not groups.
- Example (Concept Sheet reader): 8px inside an idea card
  (title→body), 16px between idea cards, 32px between sections
  (Core → Formulas → Patterns). That is the whole screen.
- Bad: 6, 10, 14, 18, 22, 30px all on one sheet screen —
  every card looks like it belongs to a different app.
- Exception: fixed chrome (status bar, tab bar height, safe
  areas) and touch-target minimums (≥44px) are not "gap sizes".

### 2. One spacing scale: 4, 8, 12, 16, 24, 32
Every gap, padding and margin in JEE Guru comes from this one
scale. No invented values (no 10, 14, 18, 20, 28, 36px gaps).
Tokens (use these names, never raw numbers in components):

```css
:root {
  --space-1: 4px;   /* icon↔label, chip inner, tight pairs */
  --space-2: 8px;   /* inside a group: title↔body, row gaps */
  --space-3: 12px;  /* card padding small, list item padding */
  --space-4: 16px;  /* card padding, screen side margin phone */
  --space-6: 24px;  /* between groups/cards, section padding */
  --space-8: 32px;  /* between sections, hero breathing room */
}
```

- Phone screen side margin: 16px. Tablet/desktop content
  margin: 24px or 32px — still from the scale.
- Card padding: 12px (dense lists) or 16px (reading cards).
  Pick one per screen family and keep it everywhere.
- Button padding: 12px vertical / 16px horizontal minimum,
  height still ≥44px for touch.

### 3. Snap everything to 8
Positions and sizes land on multiples of 8 wherever layout
allows (4 is the half-step for tiny pairs only). If a gap
measures 13px, it is wrong — it is 12 or 16.
- Example (drill screen): question card top at 16, options
  start 24 below the stem, each option row 48px tall with 8px
  between rows, submit button 24 below the last option.
- Example (sidebar): rows 44–48px, icon 24px, icon↔label 12px,
  section label 24px above its first row, 8px below it.
- Audit trick: screenshot the screen, overlay an 8px grid —
  edges that miss the grid are defects, list them.

### 4. Things that belong together sit closer
Gap size says what belongs together (proximity). Inside a
group: 4–8px. Between groups: 16–24px. Between sections:
32px. Never the reverse — a label closer to the wrong group
lies to the student.
- Example (PYQ card): exam·year·shift line sits 4px under the
  question stem (same group); the solution block starts 24px
  below the options (new group); "Practice this chapter"
  button 16px under the card, not glued to the next card.
- Example (settings): group label 8px above its first row,
  rows 0–8px apart inside the group, 24px before the next
  group label.
- Example (sheet map strip): "See idea → Lock formula → JEE
  move → Recall" chips 8px apart (one group), strip sits 24px
  above Idea 1 (separate group).

### 5. Bigger text gets more padding
Padding grows with type size, roughly half the font size or
more. Big heading in a tight box looks cramped and cheap;
small text in a huge box looks lost.
- Heading 24–28px → padding 16–24px around it.
- Card title 17–20px → padding 12–16px.
- Body 15–17px → padding 12–16px, line-height ~1.5.
- Caption/chip 12–13px → padding 4px vertical, 8–12px
  horizontal.
- Example (landing hero): headline gets 32px above, 16px to
  the sub-line, 24px to the buttons. Same hero with 8px
  everywhere reads as a squeezed banner, not premium.
- Example (reel end card): big hook text keeps ≥60px side
  inset and clear space above/below — never touching edges.

## JEE Guru screen recipes (start from these)

| Screen | Inside group | Between groups | Sections | Side margin |
|---|---|---|---|---|
| Concept Sheet | 8 | 16 | 32 | 16 phone |
| PYQ drill | 8 | 16–24 | 32 | 16 phone |
| Home / chat | 8 | 16 | 24–32 | 16 phone |
| Sidebar / lists | 4–8 | 24 | 32 | 12–16 |
| Settings | 8 | 24 | 32 | 16 |
| Landing | 8–12 | 24 | 32+ (scale steps) | 16 phone, 32 desktop |
| Scroll Reel | 8 | 16 | 24 | 16–24, safe bands kept |

Landing sections may stack scale steps (32+32=64) — still
built from the scale, never a new invented number.

## How to audit a screen (do this before calling UI done)

1. List every gap/padding value on the screen (inspect or
   measure the screenshot). Flag any value off-scale
   (not 4/8/12/16/24/32 or a sum of them).
2. Count main rhythm sizes — more than 3 = simplify.
3. Check proximity: is each label closest to its own group?
4. Check big text padding (rule 5) and touch targets ≥44px
   with ≥8px between targets.
5. Screenshot phone (390px) + desktop, look with eyes —
   numbers passing is not proof; seen working is proof.
6. Fix in tokens/components once, not per-screen patches —
   one scale change must fix every screen together.

## Common defects this kills

- Cards with 10px padding beside cards with 18px padding.
- Section heading glued to the section above it (label
  belonging to the wrong group).
- Hero headline touching screen edges on phone.
- Option rows in drills with random heights/gaps — student
  mis-taps, feels like a bug.
- Sidebar rows drifting (icon gaps 6, 9, 11px) — the whole
  nav looks hand-made.
- Reel captions crowding the diagram/formula — spacing is
  part of "never cover the diagram".
