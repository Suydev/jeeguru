# Website skills folder

`skills/website/` is the one folder for JEE Guru website/app
design skills (Suyash, 2026-12-11). Read `skills/website/README.md`
before any UI work; it carries the read order (spacing →
9 laws → Awwwards/Charles/UI-UX Pro Max/Apple design system),
priority order, budgets and standing design rules.

- `skills/website/spacing.md` — 5 spacing rules from the Short
  studied 2026-12-11: 3 gap sizes per screen max; one scale
  4/8/12/16/24/32 with `--space-*` tokens; snap to 8; things
  that belong together sit closer; bigger text gets more
  padding. Includes JEE Guru screen recipes and the audit
  method (list values, flag off-scale, proximity check,
  phone+desktop screenshots seen with eyes).
- `skills/website/nine-laws.md` — 9-laws checklist (Jakob,
  Hick, Fitts, Von Restorff, Doherty, Miller, goal-gradient,
  aesthetic-usability, peak-end) for every screen and reel.
- `skills/website/auto-resize.md` — automatic resizing
  (Suyash, 2026-12-11): components fit their real space.
  Container queries first (`.jg-auto-resize` in index.css);
  JS measurement only for space layout cannot know —
  `web/src/lib/autoResize.ts` (`useMenuFit`, `useElementSize`,
  one shared ResizeObserver, rAF-batched) with pure maths in
  `autoResizeCore.ts` (tested `web/tests/auto_resize_test.ts`).
  The sidebar More menu measures space below/above its button,
  flips when cramped, caps via `--jg-menu-available-height`,
  and its list scrolls with a visible themed scrollbar (same
  bar on the sidebar chats scroller); viewport caps use dvh.

New website skill = new file in `skills/website/` + one line
in its README + one line here, same change. Rewrite, never
log-append.
