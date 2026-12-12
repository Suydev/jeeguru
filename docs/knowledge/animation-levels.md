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

Pace (Suyash, 2026-12-12 late): every app animation plays 1.25x
faster, same shapes/easings/fingerprint — CSS and Tailwind durations
and delays x0.8 (tokens: state 96ms, panel 128ms, dialog 160ms),
Motion durations/delays x0.8 with spring stiffness x1.5625 and
damping x1.25, glass springs via `dt *= 1.25` in both spring
engines (`engine.ts`, `web/src/components/liquid-glass/controls/glass/physics.ts`) plus kit CSS
times x0.8. Teaching pace (walk voice/pen timing, QIS) and
functional timers are not animation and stay. Reduced-motion and
the four levels are unchanged: Off still stills everything.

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

## Glass-speed audit fixes (2026-12-12)

Root cause of the ~2 s freeze on every load + signup canvas loop that
never idled: on a **software renderer** (SwiftShader/llvmpipe/Basic
Render Driver, no real GPU) the vendored glass engine draws every
frame on the CPU — measured one signup frame 4.3 s, landing 8.3 s of
engine self-time in 12 s, mirror repaints every ~400 ms forever.
Fixes, fingerprint preserved (hardware GPUs untouched, same shader):

- `engine.ts` `createEngine` refuses a software renderer and returns
  null — the kit's own CSS fallback look (same path as no WebGL2).
  This is the ONE deliberate deviation from the verbatim kit; the
  marker list mirrors `animPerf.classifyRenderer`.
- `animPerf.initAnimPerf` settles a software probe to `struggling`
  immediately at init, so Auto applies Smoother on the first visit
  instead of after the first sampling window + a suggestion tap.
- Measured after (localhost, real Chrome 390×844, SwiftShader):
  signup max long task 58 ms and 10 s idle clean (was 4.5 s freeze);
  landing nothing over 85 ms after 1.3 s (was repeated ~1.1–2.8 s).

Same audit, other surfaces: Report-a-problem from the phone drawer
now opens (drawer no longer unmounts the dialog; dialog portals to
body); drawer labels full ink on a dimming backing
(`.sidebar-glass` dark veil, like light/premium already had); menus
measure fit before paint (`useMenuFit` layout effect, also wired to
composer ask/+ menus — More menu bottom 832/844, scrolls inside);
sheet reader sticky header 224→120 px (Practice/Unique share a row,
close in row 1), library sticky 120→68 px; drawer close 44 px.
