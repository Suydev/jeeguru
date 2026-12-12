# Claude animation slash commands — JEE Guru setup

Source Short: https://youtube.com/shorts/zkQnxQDga6U
Jake Austin | AI & ChatGPT, 48s, "six hidden animation codes for Claude".
Transcript + meta: `~/workspace/youtube/research/short-zkQnxQDga6U/`

## Category found
Claude Code **animation skills** (slash commands that render reels on your
own computer, no footage). Main repo, MIT:
`artemnovitckii/claude-animation-skills`
Cloned read-only at `~/workspace/youtube/editing-tools/claude-animation-skills/`
(11 skills now; the Short names the first six).

## The six from the Short (real names)
1. `/zach-d-films` (Short said "sackdfilms") — 3D cartoon what-if explainer, three.js, captions timed to voice. Full engine, working session.
2. `/minimalistic-graphics` — black-white line art, dot hops steps.
3. `/stick-figure` — cartoon stick-figure explainer, whip transitions, 1–2 word captions, code music/SFX. Full engine.
4. `/breakdown` — 3D exploded view, parts labelled.
5. `/map-route` — 3D map, route draws itself, pin, ETA.
6. `/graph` — line graph builds itself, big number counts up.

Extra five in repo: `/low-poly`, `/minecraft`, `/zach-3d-films`,
`/kurzgesagt`, `/dan-koe`.

## How it works
Quick skills: small JSON spec → template.html (GSAP / three.js) →
HyperFrames render → 1080x1920 MP4 + safe-area contact sheet.
Needs ffmpeg, Node 18+, Python 3.9+. Voice engines need ~1 GB local
models (Kokoro voice + Parakeet word timings), no API key.

## JEE Guru use (rulebook still law)
- Read `~/workspace/youtube/RULEBOOK.md` + god-reel-editing skill first.
- Best fits: `/stick-figure` and `/zach-d-films` for slow mass explainers,
  `/graph` for proven bank numbers only, `/breakdown` for diagram/device
  style topics, `/kurzgesagt` for Physics space topics.
- Bait opening 3–4s, then topic, then app. Captions = voice word for word.
  Same v2 sound unless Suyash orders change. Approval before upload.

## Status
Cloned + safety-read as text only. NOT installed/run: the clone failed the
execution-risk check, so running its install script needs Suyash's explicit
go-ahead first. After approval: run install, test `/graph` with proven
numbers, contact-sheet check, then one stick-figure sample.
