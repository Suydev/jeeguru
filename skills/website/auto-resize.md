# Auto-resize skill — components fit their real space

Suyash's order (2026-12-11, with screenshot): the sidebar More
menu ran off the bottom of the page; add a scrollbar when that
happens, and get automatic resizing components into the website.
Easy words: a box must shrink to the space it really has and
scroll inside — never spill off the screen.

## What GitHub research says (checked 2026-12-11)

1. **CSS container queries first** — `react-resize-detector`
   (maslianok, ~170k repos using it) itself says: container
   queries now work in all major browsers, resolve it in pure
   CSS when you can. A component reacts to its OWN box width,
   not the window: parent `container-type: inline-size`, then
   `@container (max-width: …)` rules for children.
2. **ResizeObserver hook when JS must know a size** —
   `react-resize-detector` (`useResizeDetector`, ~2kb) and
   `@react-hook/resize-observer` (MIT): native ResizeObserver,
   no `window.resize` listeners, no polling. The good pattern:
   ONE shared observer for the page, callbacks batched in
   `requestAnimationFrame`, ignore changes under 1px.
3. **Radix/shadcn ScrollArea** is the ready-made styled
   scrollbar in the shadcn ecosystem — but our menus are the
   Liquid Glass kit's list, so the scrollbar is themed CSS on
   that list instead of a second scroll box inside it.

We built our own small version of pattern 2
(`web/src/lib/autoResize.ts`, pure maths in `autoResizeCore.ts`)
— no new dependency, nothing copied. Pattern 1 is the
`.jg-auto-resize` utility in `web/src/index.css`.

## The rules

1. **No fixed-height popup without a space check.** A menu,
   popover or sheet caps itself to the measured space around
   its trigger (`useMenuFit` → `--jg-menu-available-height`),
   flips above the trigger when below is cramped and above is
   roomier, and scrolls inside. A `72vh` cap alone is a bug:
   it ignores where the button sits.
2. **Scrollbar visible when scrollable.** Thin themed bar
   (`scrollbar-width: thin` + `::-webkit-scrollbar`, 8px,
   stable gutter) on menu lists and the sidebar scroller.
   Hidden overlay bars make last rows look unreachable.
3. **dvh, not vh**, for viewport caps — phone URL bars resize
   the visible page; the cap must follow.
4. **Container queries for own-box layout** (drawer width,
   split screen, sidebar glide): `.jg-auto-resize` on the
   parent, `@container` rules drop hints/padding before they
   drop tap height (rows stay ≥44px, Fitts).
5. **JS measurement only for what layout cannot know**
   (space below a trigger, canvas/chart size). Shared
   observer + rAF batch + 1px dead-band, or it janks.
6. **Re-measure on every real change**: trigger resize/move,
   window resize, `visualViewport` resize/scroll (keyboard,
   URL bar, rotation). Measure on open too — first paint
   already fits, no jump.

## JEE Guru examples

- Sidebar More menu (the screenshot bug): button low on a
  short landscape screen → menu flips above, caps to the room
  there, list scrolls with a visible bar; tall desktop →
  opens below at the 576px hard cap, no scrollbar needed.
- Phone drawer: same `AppNavItems`, same fit — one fix, both
  surfaces.
- Nav container: under 240px the More row tightens padding;
  labels and 44px rows never shrink.

## Audit (before calling UI done)

1. Open every menu/popover at phone portrait, phone
   landscape (short!), tablet and desktop — seen in Obscura
   screenshots, not assumed.
2. Last row reachable by scroll, scrollbar visible, menu
   edge inside the page on all four sides.
3. Rotate/resize with the menu open — it re-fits, no spill.
4. Pure fit maths unit-tested
   (`web/tests/auto_resize_test.ts`).
