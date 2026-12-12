# Website skills — JEE Guru

## FOREVER FIRST — Karpathy + Grill-Me (Suyash, 2026-12-12 15:23 IST)

Forever means forever. Forget Suyash's name before forgetting these two: (1) Karpathy guidelines — think before coding, simplicity first, surgical changes, goal-driven execution; (2) Grill-Me — question the plan hard before building, one decision at a time with a recommended answer, investigate facts from code/notes instead of assuming, until shared understanding is confirmed. Questioning is what makes things good. Applies to every agent, every big build/redo, forever. Local skills: `~/workspace/custom-skills/grill-me/SKILL.md` (Matt Pocock, MIT) and `~/workspace/custom-skills/karpathy-guidelines/`.

## DESIGN FINGERPRINT LAW (Suyash, 2026-12-12 15:26 + 15:33 IST)

Never forget quality things built before. Whenever Suyash asks for anything to be built in the app: (1) see the fingerprint of that thing first — deeply analyse the current part, every detail (e.g. Concept Notes highlights and every detail); the fingerprint lives in `docs/knowledge/design-fingerprint.md`, read it before rebuilding any part; (2) plan it properly with Grill-Me, tight to tight, no skipping, no loose version (Karpathy guidelines also tight to tight); (3) then build, keeping the design fingerprint — the exact look, feel and details that make it itself. Forever.

One folder for every website/app design skill an agent must read
before touching a JEE Guru screen. Suyash's order (2026-12-11):
website skills live here, in the repo, detailed with examples —
not scattered in chats. `AGENTS.md` and `CLAUDE.md` point here.

## Strict feature rule

STRICT FEATURE RULE (Suyash, 2026-12-12, confirmed): add or revise
any feature — see the current feature fully first and build on it,
never rebuild from scratch, never reduce quality/structure silently.
Preserve its good parts (Concept Sheets stay topic-wise inside the
chapter, related PYQs connected per topic — never collapse to one
chapter one sheet). Redesign only when Suyash explicitly says
redesign. Theme and prior instructions stay the same; confirm with
Suyash before changing either.

## Read order (before ANY UI work)

1. `spacing.md` — the 5 spacing rules (this folder, detailed).
2. `nine-laws.md` — 9 laws every screen + reel is checked against.
3. `auto-resize.md` — components fit their real space: container
   queries first, ResizeObserver hook for measured space, menus
   cap/flip/scroll with a visible scrollbar, never off-page.
4. The standing design system (outside repo, coordinator machine):
   Awwwards skill (scoring + budgets), Charles colour skill
   (measured colour/type), UI/UX Pro Max, Apple design skill
   (shipped iOS Liquid Glass). JEE Guru is a study app:
   usability + budgets lead, creativity sparing, app theme only.
5. Form-heavy screens: form-design skill (visible labels, error
   next to the field).
6. The feature's knowledge page in `docs/knowledge/`.

## Priority order when rules fight

Accessibility → touch & interaction (targets ≥44px, spacing ≥8px
between targets) → performance → style consistency → layout &
responsive (real screen space, no sideways scroll, mobile
designed not shrunk) → typography & colour → animation →
forms & feedback → navigation.

Budgets: LCP < 1.5s, CLS < 0.05, INP < 100ms, first view < 3 MB,
60fps mid-range phone, reduced-motion honoured, keyboard works.
Quality wins over a budget number — never cut a feature, UI
quality or teacher power to hit a number; manage the number
another way (caching, splitting, loading order).

## Standing JEE Guru design rules (summary)

- Apple design, shipped iOS Liquid Glass. True Liquid Glass
  everywhere glass appears — flat frosted glassmorphism is banned.
  Neutral glass tint, darkened edge, brighter speculars.
- Gold `#9a7b1e` is the kept brand accent in light theme;
  default light accent is Apple system blue.
- ≤5 type sizes per screen. One spacing scale (`spacing.md`).
- Motion 100–150ms, never `ease-in`, never `transition: all`.
- OKLCH neutrals, surface chroma ≤0.02, no dark-mode shadows,
  accent covers 1–8% of a screen. "Dark + neon = premium" is a
  slop sign.
- Ready-made library components (shadcn/21st.dev ecosystem)
  themed hard to JEE Guru tokens — never hand-built when a
  library equivalent exists, never default-themed (template smell).
- Native unstyled controls are defects. Proper pages with
  sidebar tabs for important features — no floating windows.
  Liquid-glass navigation only; content solid.
- Student screens: simple words only, no mechanism words
  (no WebGL/FPS/GPU/renderer/token/compaction language).
- One element leads, one breaks the pattern. Delete before
  designing.
- Zero-doubt: every screen change is seen working (Obscura
  first, preview, then production; dummy account only).

## Files in this folder

- `spacing.md` — 5 spacing rules, tokens, JEE Guru examples,
  audit method. Source Short studied 2026-12-11.
- `nine-laws.md` — 9-laws checklist for screens and reels.
- `auto-resize.md` — automatic resizing: container queries,
  measured menu fit + visible scrollbar. Source: Suyash's
  More-menu screenshot + GitHub research, 2026-12-11.

Add new website skills as new files here + one line above +
one line in `docs/knowledge/website-skills.md`. Rewrite, never
log-append.
