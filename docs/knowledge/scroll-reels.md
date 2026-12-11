# Scroll Reels

Full-screen snap reels (`web/src/components/scroll/ScrollFeed.tsx`,
data + ranking in `web/src/lib/scrollFeed.ts`), renamed from Scroll
2026-12-11 at Suyash's order after his YouTube Shorts recording.

## How the feed works (Shorts lesson, study edition)
- Hook first: title + gossip line in the first screen, payoff behind
  reveal/poll. Fast swipe-away (<1.7s dwell) is the strongest
  negative signal; finishing (>6s), reveal, poll answer and save
  are positives (`recordReelSignal`, device-only localStorage
  `jeeguru:scroll-reels-signals:v1`). Scores per chapter + kind
  re-rank the next feed; "not interested" hides the card.
- Diversity: never 3 same-subject in a row, recall cards not
  adjacent, spaced echo reels (max 4) after 9+ cards.
- Chapter length by PYQ weight: `CHAPTER_PYQ_WEIGHT` +
  `reelQuotaForChapter()` (1-6 reels/chapter). Maths weights are
  measured 2020-2026 counts; Physics/Chemistry are seed estimates —
  replace with measured counts as chapter evidence lands.
- Calm end card, no fake infinite feed, no autoplay chain.

## Reel anatomy
Segmented progress bar, subject filter chips, right rail
(Listen/Save/Share/Not interested), white-ink SVG diagram
(`ReelDiagram`), KaTeX formula (never raw LaTeX text — Kp/Kc bug
2026-12-11), interactive poll with instant why, reveal payoff,
next-reel tease. Content must fit one phone screen: body lines
trim to 1 when diagram/poll present.

## Content rule
Gossip hook from real student life (dropper/NCERT, modules vs PYQ,
keypad phone, percentile honesty, mock analysis, Kota loop) tied
to an exam-true concept. Concept-first, never revise-only.

## Slow-story redesign (2026-12-11 evening, brainstorm first)
Brainstorm skill (obra/superpowers) read as text only; its scripts
failed the execution-risk check and were not run or copied.
Approaches: A polish dense card (rejected, keeps confusion),
B slow story inside reel (picked), C auto-playing scenes (rejected).
Each reel now: Hook (title + juicy + big diagram/formula only) ->
"See it slowly" -> ONE body line per tap with step dots -> Think
(poll 44px targets and/or reveal) -> Loop back line ("Say the safe
move in one line") -> next tease. Scroll feature kept, snap feed,
right rail and calm end unchanged. Content centred vertically.
Opening mass cards from last-30-days student research: January mock
marks stuck (pinned first), boards vs JEE, syllabus panic. No fake
numbers. New device-only 'step' signal (+1) proves viewing (VVSA);
skip/finish/reveal/poll/save unchanged.
Where to change: stages in ReelView (ScrollFeed.tsx), cards/signals
in scrollFeed.ts. Preview-first; production is Suyash's call.
