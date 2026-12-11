# Animation levels (Settings → General → Animations)

One switchboard: `web/src/lib/animPerf.ts`. Four levels in student
words — Best look (`full`), Balanced, Smoother, Off — plus Auto,
which follows a cheap on-device measurement (graphics probe +
frame-sampling windows, two agreeing windows before the verdict
moves) and offers a better-fitting level once per device state, at
a safe moment, never over a manual pick. The pick, the Reduce
motion calm switch, the verdict and the suggestion record live in
localStorage (`jeeguru:anim-*:v1`); the level in use sits on
`<html data-anim-tier="…">`, applied in `main.tsx` before first
paint (`initAnimPerf`).

How the level reaches every surface — all four channels must stay
wired, or the setting reads as dead (Suyash, 2026-12-12: "animation
setting in app didnt work at all" — taps and tier switching worked,
but only CSS heard the pick):

- CSS: tier rules in `web/src/index.css` keyed on `data-anim-tier`
  (Smoother drops the glass light-bending layer; Off stills every
  CSS animation/transition, delays included, glass solid). The
  Settings preview dot (`.anim-preview-dot`, Panels
  `AnimationsSection`) is keyed on the same attribute so a tap
  shows its effect on the spot.
- Motion: `main.tsx` feeds `MotionConfig` reducedMotion "always"
  at Smoother/Off, "user" above.
- Glass kit pace: `setGlassTempo` quick below Best look; kit
  "play" effects gate on `glassPlayAllowed` (Best look only).
- JavaScript-driven motion (glass engine springs — tab lens, menu
  morph — and every surface asking the reduced-motion question):
  the calm bridge in `animPerf.ts` wraps that one `matchMedia`
  query so Smoother/Off answer "yes" (OS answer OR tier), live via
  a getter, change listeners notified on OS and level flips. Kit
  files are never edited; that question is the dial they offer.
  `animPerf` itself reads the OS answer through the saved native
  `matchMedia`, never the bridge echo.

Caps: the Settings Reduce motion switch and the OS setting cap
the level at Smoother; Off only ever comes from the student's own
pick. Student screens use plain words only (Best look / Balanced /
Smoother / Off; "Animations look choppy on this device").

Tests: `web/tests/anim_perf_test.ts` (pure rules, incl.
`tierCalmsMotion`), gate page `web/tests/anim_gate.tsx` (real
Settings + glass kit + Motion box). Verify changes by driving
Settings in real Chrome with the dummy account: every tier tap,
preview dot behaviour, `matchMedia` calm answer per tier, glass
backdrop, and persistence after reload.
