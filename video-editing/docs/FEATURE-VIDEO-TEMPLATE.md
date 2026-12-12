# Feature video template — saved for future (Suyash, 2026-12-12 18:07 IST)

Same exact tour template, one video per feature. Reusable script:
`~/workspace/youtube/regular/feature-videos/make_feature_videos.py`
(run: `python3 make_feature_videos.py [slug ...]`, no slug = full set)

## Template law
1. Phone on one side, **whole app width visible, no side crop**; text on the
   other side **updates every step** (headline, sub, step count, karaoke caption).
2. Inside the phone the feature is **in use, automatic only**: question types
   itself, Ask tap, model responds / auto-scroll, buttons around it get tap
   ripples, screen changes itself. **No manual scrolling, tabs/nav themselves
   are never shown** as a tour — actions happen, chrome does not get explained.
3. Real app screenshots only, no fake screen, no AI person. Drawn overlay only
   for typing box, tap ripple, walk board (as tour v10).
4. Voice: Miles Hinglish, Devanagari TTS text, speed 96, then improved-voice
   pipeline (`~/workspace/improved-voice/improve_voice.py`). Roman karaoke
   captions = voice exactly, gold active word.
5. 1920x1080, 24fps, Pillow frames + ffmpeg libx264 CRF19, loudnorm -14 LUFS.
6. Maker eye-checks contact sheet per video, fixes defects, max 5 loops.
   Show Suyash before upload. Never upload without approval.
7. **No yellow dot clicking everywhere (Suyash, 2026-12-12 18:47 IST):**
   never a filled yellow/gold dot or cursor moving/clicking around the phone.
   Tap shown only as a subtle thin fading lavender ripple ring, no filled
   centre. Applies to every feature video and future template use.

## Add a new feature
Add one entry to `FEATURES` in the script: title + steps, each step =
headline, sub, real screenshot path, action (`typing`/`tap`/`scroll`/`show`),
typed text, tap position (fraction), Devanagari voice line, Roman caption.
Voice files cache beside script; delete a `*-voice-*.mp3` to re-voice a step.

## Set built 2026-12-12
chat-teacher, concept-sheets, derivations, pyq-drill, walk, studio,
unique-pyqs, report, agent-opens-sheet — in
`~/workspace/youtube/regular/feature-videos/` with contact sheets + REPORT.md.
Continuity: this file + script + REPORT are the resume point for any model.

## Capture rule (Suyash, 2026-12-12 18:15 IST — LaTeX defect)
Real Chrome only (mobile-shot/CDP, 390x844 @2x, dummy account). Before every
screenshot: wait `document.fonts.ready`, KaTeX count stable 3 checks, no
streaming, zero raw TeX in visible text. Reject any frame with stray vector
arrows, exploded display maths, or a formula cut at the edge — reposition or
pick a shorter-formula answer; wide display formulas overflow in the live app
(flagged, not hidden). Phone frame aspect = app aspect (390:844) so the
**full app screen shows, nothing cut** — no pan/zoom crop of the screenshot.
Eye-check frames every 0.5s (ffmpeg fps=2 tile) per video before showing.
Fixed captures live in `feature-videos/shots-fixed/`.

## Presentation structure — claims first (2026-12-12)

Borrowed as a *principle only*, in JEE Guru's own words and design
(full note: `~/workspace/youtube/torque-analysis/PRESENTATION.md`).
Never copy another channel's script, layout, colours, branding or claims.

Every feature video follows this order — no logo intro before the point:

1. **Claims-first first frame.** Frame one already states the student pain
   + the proven claim + the feature named by its full importance
   (e.g. "Free Concept Notes", never "free notes"). The viewer knows in
   the first seconds what is being claimed and why it matters for marks.
   Every claim is proven from the bank/notes first (RULEBOOK Rule 1);
   no rank/marks promise, no fake urgency.
2. **Who it is NOT for, then who it IS for.** Say the honest exclusion
   first (e.g. not for shortcut-only revision the night before), then
   the exact student it helps (class, target year, stuck point). This
   honesty is the trust signal — it filters, it does not flatter.
3. **Proof the student can verify free, themselves.** The demo is the
   proof: real app screen doing the claimed thing, then the exact taps
   the student can repeat free inside JEE Guru to check it with their
   own chapter/question. A claim without a repeatable free check does
   not go in the video.
4. **One next step only.** End on exactly one action (open the named
   feature / try the named chapter), said once, shown once. No menu of
   five asks, no subscribe-like-comment stack competing with it.

Script entry gains five fields beside title + steps: `claim` (proven,
with its source noted), `not_for`, `for`, `verify` (the free repeatable
check), `next_step` (one). A video missing any field is not ready to render.

## Honest claim beat
Frame1 honest claims list, not-for/who-for, over-explain use case, verify free, one step. No guarantee/fake urgency.
