# START HERE — Reel workflow (READ FIRST, every reel)


> **VIDEO EDITING SINGLE HOME (Suyash 2026-12-12 18:08 IST):** all editing from JEE Guru repo `video-editing/` — https://github.com/Suydev/jeeguru/tree/master/video-editing — templates, process, tools+setup, scripts, improved-voice link. Local mirror `~/workspace/video-editing-open/`. New editing things land there first.

**Suyash's order, 2026-12-12 10:22 IST:** this is the FIRST file in the
YouTube folder. Whoever makes a reel/Short — main agent, subagent, side
chat, daily cron — MUST read this file before starting, then follow it.
No reading = no building. Editing from scratch is banned: it burns tokens
and gives worse quality.

Posting law: `POSTING-RULES.md` (detailed importance wording — "Free Concept Notes", never vague "free notes"; YouTube/Instagram/X rules). Full law: `RULEBOOK.md` (same folder) + skill
`~/workspace/custom-skills/god-reel-editing/SKILL.md` +
`editing-tools/ONE-EDITING-SYSTEM.md`. This page is the order of work.

## Workflow — in this order, no step skipped

1. **Hot topic first + relevance gate.** Run last30days/Reddit research:
   what JEE students are hot on right now (Reddit JEE subs first, then
   X/Instagram/YouTube). Then pass the relevance gate before anything is
   built — all three must be YES, written beside the script:
   (a) Is this a real pain a JEE student feels *today* (mock, chapter,
   exam date, rank fear with a study action attached)?
   (b) Is it at serious-aspirant level — would a Class 12 / dropper learn
   or feel something new in 20 seconds?
   (c) Does it end in a study action inside JEE Guru?
   Any NO = reject the topic, however hot it looks. Explaining basics a
   JEE student already knows (percentile, modulus, log domain) fails (b)
   on sight — RULEBOOK §2. Irrelevant/trending-for-its-own-sake = reject.
   No hot relevant topic = say so, never invent one.
2. **Research a little.** Real student pain wording from the posts, then
   proof from our bank/notes. Every number/claim proven before building
   (RULEBOOK Rule 1). Script in plain friend-talk.
3. **Pre-made animations first — never scratch.** Find ready GitHub
   animation components for each scene. Shelf (licence checked
   2026-12-12, re-check LICENSE + security-read before running code):
   HyperFrames (Apache-2.0, ~450 blocks, first shelf) · HyperMotion
   (Apache-2.0) · GSAP (free all plugins, GreenSock licence) · Motion
   Canvas / Revideo / Manim Community (MIT) · Opus Motion Library (MIT,
   Remotion licence still applies) · iart-ai/motion-skills (MIT) ·
   Reh1t/reel-pipeline (MIT, method only). Banned code: PolyForm
   Noncommercial, AGPL embedding, no-licence repos (ideas only).
   Reuse first, adapt second, hand-build only what nothing covers.
4. **Animation mapping page before render.** Scene → spoken line →
   component (repo + name + licence) → what changes → fallback.
   No mapping page = no render.
5. **Make 3 versions.** Same topic/script core, three animation
   treatments. Cheap stills/contact sheet first, full render only the
   promising ones.
6. **Maker picks or combines + animation defect check.** Score hook
   frame 0, motion every frame, captions = voice, safe zone, formula
   exact, clean sound. Pick best OR combine best scenes. Before showing:
   **frame-by-frame defect check** — contact sheet at ≤0.5s steps, LOOK
   at every frame for animation defects: element overlapping headline/
   caption, text clipped or spilling while a card pops, outline/flash/
   slam effect covering the subject, checklist/graph hiding the hero,
   jitter, dead/static frame, caption drift, anything under YouTube
   buttons. One defect = fix and re-check the whole sheet, loop until
   clean. "Contact sheet seen" without naming defects checked is not a
   check. Suyash sees ONE final + one line why it won.
   Show before upload; upload only on his approval/specific order.
7. **Token discipline.** Reuse components/renderer, script as data,
   fix by data edit not rewrite, contact-sheet check before re-render,
   do not re-read archive repos daily. Quality up, tokens down — both.

## Voice + design (locked, no experimenting)

- Mass/story reels: Voice A Miles (`avocado_v2:miles`), Hinglish,
  Devanagari TTS script → Roman Hinglish captions = spoken words,
  speed 96, **Miles sound law (Suyash 2026-12-12 19:23, Torque Ed style)**: calm even -16 LUFS / TP -1 / LRA 3, pauses 0.3-0.4s, NO music/SFX bed. Recipe `editing-tools/MILES-SOUND.md`. Open source:
  https://github.com/Suydev/jeeguru/tree/master/improved-voice
- All Shorts/reels/videos: Miles sound (RULEBOOK §3). App voice Neerja separate.
- Best-reel shape: ~20–22s, 5 scenes, motion every frame, full frame
  (no empty bottom), no AI person/mark/fake app screen, end = real app
  screenshot in phone, slow pan. Reference builder:
  `shorts/quality-gate/fixed-v5/build_fixed_v5.py`.
- Thumbnail: no person, JEE Guru logo, clean, strong hook, simple words.
- Title carries JEE Main 2027; description carries jeeguru.dpdns.org.

## Reject on sight

Topic without Reddit/last30days check · irrelevant topic · topic failing
the relevance gate · basic explainer a JEE student already knows
(percentile/modulus/log) · scratch-built animation where a licensed
component exists · unlicensed/unvetted code run · no mapping page ·
3 raw versions shown instead of one final · static slides · any
animation defect left in frame · fake numbers · caption ≠ voice ·
new voice experiment.

## Lesson — 2026-12-12 percentile reel REJECTED, DO NOT UPLOAD

The 2026-12-12 daily Short "99 percentile, phir bhi no IIT?" (original +
rebuilt FINAL, 3 versions made) was rejected by Suyash at 10:27 IST:
*"Don't upload this reel, it's so sloppy and many animated animation
defects are there in the reel. It's not even relevant to what's going
on you're explaining percentile to JEE student."*

What went wrong, so it never repeats:
1. **Relevance gate skipped.** Percentile-vs-marks was "hot" in search
   results, but explaining percentile to a JEE student is basic —
   RULEBOOK §2 already banned it and the build ignored the rule book.
   Hot ≠ relevant. Gate (b) would have killed this topic in one line.
2. **Defect check was shallow.** Contact sheets were "eye-checked" yet
   sloppy animation defects reached Suyash. Frame-by-frame means every
   frame, defects named, fix loop until clean (step 6 above).
3. **3 versions of a wrong topic is still wrong.** Version count never
   rescues an irrelevant topic; pick/combine happens only after the
   relevance gate passes.

Files marked DO NOT UPLOAD in
`shorts/daily/2026-12-12-99-percentile/` — never upload, never template.

## Target law — marks bands (Suyash, 2026-12-12 10:28 IST)
Target average students first: below 100, 100–120, 120–140, then 180+.
Every reel names its band, pain, JEE Guru feature, one study action.
Full plan + hooks: `SEGMENT-REEL-PLAN.md` (same folder) — read with this file.
Trending curiosity bait opening allowed only honest pivot to JEE pain;
unverified affair/gossip/defamation about real persons banned always.

## Retention lesson 2026-12-12 — why students left (Studio proxies)
Retention curve not ready (processing up to 2 days); use stayed/swiped + AVD.
Friction 474v 30s AVD10s stayed24% · Modulus 216v 30s AVD12s stayed21% ·
KpKc 104v 37s AVD12s stayed19% · JanFix 24v 45s AVD12s stayed40% ·
JanStop 17v 43s AVD16s stayed54% (search intent, tiny sample).
Rules: hook must be a question/trap student must answer, not a statement
they can nod at; payoff hint by second 3, full payoff by 70%; scene 2
never textbook definition; 20-25s; on-screen answer prompt before reveal;
no duplicate topic same day; generic advice = search video, not feed video.

## Reel psychology (Suyash 2026-12-12)
Read `editing-tools/REEL-PSYCHOLOGY.md` before scripting. AI-looking reel = product called slop. Every reel: 3+ trust signals (real PYQ crop/year, real app, hand solving, specific pain, honest condition), slop-feel ≤3, product-trust ≥7 in judge gate.
