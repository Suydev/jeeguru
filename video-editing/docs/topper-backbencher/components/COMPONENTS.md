# Components — Topper vs Backbencher story Short
Build once, reuse every episode. Original art only. Machine data: components.json.

## Characters (2, face-swap system)
- TOPPER: glasses, navy blazer, blue tie, neat hair. Poses: standing, desk-writing, hand-raise (extra sheet), holding result paper. Faces: normal, cry-streams, sweat, spiral-red-eyes (beast), rain-cloud-overhead, shocked.
- AVERAGE (backbencher): spiky hair, white shirt, blue tie. Poses: standing, hero hand-on-head, desk-stuck, holding result paper, arms-up celebrate. Faces: shocked, confident-smile, sweat, anger-vein, sunglasses-cool, cry.
- Rule: emotion = face/prop swap, no complex body animation. Readable at 270px wide.

## Sets (4 reusable backgrounds)
1. corridor: door + EXAM HALL sign + notice board + bench (before/after exam).
2. classroom: green board (subject + max marks + no cheating line), desks, wall clock.
3. result: windows wall, confetti layer toggle, rain-cloud toggle.
4. night-desk: dark room, window moon, desk lamp glow, clock cards (9PM/12AM/3AM chips).

## Emotion backgrounds (sunburst set)
yellow=confidence/hero · red=beast mode · orange=shock · blue=cool · dark-red-chevron=final punch. Full-bleed, character centre.

## Cards & props
- title-pill: red rounded, white bold, top centre, frame 1.
- time-card: solid navy/yellow, icon (bell/clock) + 2–4 words, act break.
- score-paper: white sheet, big score "99/100", label TOPPER/PASS, tilt.
- props: clock, book stack, extra sheet, pen-fire, thread ball, phone, tiffin, report card.
- board-glitch: green board text swap "BRAIN.EXE STOPPED" gag.

## Captions
Roman Hinglish, bold, black outline, bottom safe zone, ≤2 lines, speaker colour (yellow average / white topper), chunked mid-sentence, captions = voice exactly.

## Audio
Miles modified sound: calm even −16 LUFS, TP −1, LRA 3, pauses 0.3–0.4s, no music/SFX bed dominating. (Source measured −16.25 LUFS but peak +0.24 clipping — do not copy peak.)

## Scene data shape
Each scene: {act, seconds, set|sunburst, characters:[{who,pose,face,prop}], caption, speaker, punch_number}. Builder renders stills → contact sheet QA → full render. See components.json for enums + sample episode.
