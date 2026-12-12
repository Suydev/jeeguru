# Voice for JEE Guru reels — legal, open, no real person copied

Date: 2026-12-12. Easy words. Not legal advice — licence (the permission
paper that comes with a tool/voice) facts checked from sources below.

## Answer first

1. **Keep Miles for now** — it is already our sound (RULEBOOK §3), calm
   Hinglish, speed 96, improved pipeline. But know this: Miles is a
   provider's synthetic (computer-made) voice, **not owned by us and not
   open**. If that provider changes terms, we must move.
2. **Best open backup / future own voice: Kokoro-82M Hindi male
   (`hm_omega` or `hm_psi`), blended a little** (mix two voices so it is
   our own sound, not a copy of anyone). Licence Apache-2.0 for code
   AND weights (the trained brain file) — commercial use allowed, even
   monetised YouTube. No real person is copied. Weak point: Hindi
   voices are grade C (small training), so audition before switching.
3. **If we ever want true cloning** (copying a voice from a short clip):
   use **OpenVoice V2 (MIT licence, commercial OK)** and clone only
   **Suyash's own voice** (his consent = full rights), or a voice we
   designed. Never Torque, never any teacher/creator.
4. **Do not use for monetised reels:** XTTS-v2 (non-commercial only),
   VoiceStudio's default OmniVoice weights (CC-BY-NC = non-commercial).

## The three permissions — do not mix them

Every voice job needs all three clear:

| Layer | Question |
|---|---|
| Tool code | Can we run this program for money-making videos? |
| Model weights | Can we use the trained brain file commercially? (Often stricter than code!) |
| The voice itself | Whose voice is it? A real person needs their consent, whatever the tool licence says. |

A free tool does **not** give rights to a person's voice. That is the
whole trap.

## Tool by tool

### OpenVoice V2 (MyShell) — cloning tool, clean
- MIT licence, code and weights, free commercial use since April 2024.
- It copies the *tone colour* (how a voice sounds) from a few seconds
  of reference audio onto new speech. Native languages: English,
  Spanish, French, Chinese, Japanese, Korean — **no Hindi**, so Hinglish
  would ride on English base speech; quality must be tested.
- Verdict: **safe tool, if the reference voice is ours** (Suyash, or a
  designed synthetic voice). Unsafe only if fed someone else's voice.

### VoiceStudio (already installed here) — app clean, default brain not
- App code: AGPL-3.0 — commercial use of the app itself is allowed;
  only if we modify it and offer it to others over a network must we
  share our modified source.
- **Default model weights (OmniVoice): CC-BY-NC — non-commercial.**
  So generating reel voice with the default model for a monetised /
  business channel is **not cleared**. Same warning already written in
  `~/workspace/improved-voice/README.md`.
- Using VoiceStudio only to *clean* audio (demucs step) is a different
  step from generating voice; our everyday pipeline does not need it —
  warm EQ + compression + loudness do the work.
- Verdict: keep for cleaning/experiments; **do not generate the channel
  voice with its default weights.**

### Kokoro-82M — ready-made open voices, no cloning
- Apache-2.0 code **and** weights; commercial use welcomed. Small
  (~330 MB), runs on normal CPU (computer processor, no special card).
- 54 voices, 8 languages including Hindi: `hf_alpha`, `hf_beta`
  (female), `hm_omega`, `hm_psi` (male) — all grade C, trained on only
  minutes of Hindi, so expect weaker Hinglish than Miles. English male
  voices are stronger (grade C+).
- No cloning at all (by design) — that is a safety plus: nobody is
  copied. Voices can be **blended** (weighted mix) to make a unique
  JEE Guru voice that belongs to no person.
- Verdict: **best open, legal, own-able voice.** Audition Hindi males
  vs Miles on the same script before any switch; Suyash decides.

### Piper — fast and tiny, check each voice
- Engine now GPL-3.0 (older rhasspy version was MIT); voice files are
  published as MIT, **but** Piper itself now says it grants no licence
  over voices — rights come from each voice's training data. Some
  voices are CC BY-NC-SA (non-commercial) or research-only.
- No cloning; one file per voice; quality below Kokoro/Miles.
- Verdict: usable only voice-by-voice after reading that voice's
  MODEL_CARD. Not worth it when Kokoro is cleaner.

### XTTS-v2 (Coqui) — good cloning, licence blocks us
- Weights under Coqui Public Model License: **non-commercial only**,
  including its outputs. Coqui shut down (Jan 2024), so there is
  nobody to buy a commercial licence from.
- Verdict: **do not use for JEE Guru reels**, even "free for now" —
  channel growth/monetisation makes it commercial.

### LibriTTS / LibriVox voices — free recordings, still real people
- LibriVox recordings are public domain (free for anyone); LibriTTS /
  LibriTTS-R packaging is CC BY 4.0 (use freely, give credit).
- But those are **real volunteer readers**. Public-domain recording
  ≠ consent to clone their identity as our channel voice. Even the
  Hi-Fi TTS dataset makers sought speaker consent for TTS use.
- Verdict: fine as training/reference material with credit; **do not
  clone one named reader as the JEE Guru voice.** A blended synthetic
  voice (Kokoro) avoids this completely.

## Our existing Miles pipeline (what we already have)

- Miles (`avocado_v2:miles`), Hinglish, Devanagari script for the voice,
  Roman captions = voice word-for-word, speed 96.
- Improved chain (`~/workspace/improved-voice/improve_voice.py`, MIT,
  ours): warm EQ (+2 dB @180 Hz, −2 dB @6.5 kHz), gentle compression,
  loudness. Miles-sound law: −16 LUFS (loudness level), true peak −1,
  LRA 3 (very even), pauses 0.3–0.4 s, no music/SFX bed.
  Recipe: `~/workspace/youtube/editing-tools/MILES-SOUND.md`.
- Rights note: Miles is a Meta library synthetic voice — not owned,
  not cloned by us. Using it as provided is the provider's terms;
  cloning/modifying it into a new voice would need those terms checked
  first. Our EQ/loudness polish of audio we generated is fine.
- App voice Neerja stays separate (RULEBOOK §3).

## Test done today (no big downloads)

- VoiceStudio backend was **not running**; starting it / downloading
  Kokoro or OpenVoice weights was skipped on purpose (no need yet,
  Suyash approval first for a voice switch).
- Measured the existing sample
  `youtube/editing-tools/miles-sound/miles-torque-style-sample.mp3`
  with ffmpeg loudnorm: **−16.80 LUFS, true peak −1.04, LRA 1.30** —
  matches the Miles-sound law (−16 / −1 / even). Pipeline proof stands.
- Next test when Suyash says go: download Kokoro (~330 MB, Apache-2.0),
  render the same 15-second Hinglish script in `hm_omega`, `hm_psi`,
  and a 60/40 blend, run the same improved chain, A/B against Miles.

## YouTube disclosure (telling YouTube it is AI voice)

- YouTube requires disclosure when AI makes a **real person** appear to
  say/do something they didn't, or realistic fake scenes/music.
- Cloning your **own** voice for voiceover is listed as not needing
  disclosure; a generic synthetic narrator who imitates nobody is the
  grey area — safest habit: tick the AI-use disclosure on upload.
  It does not hurt reach/monetisation by itself.
- Our rule stays stricter: no real person's voice, ever, without
  written consent — disclosure or not.

## Recommendation in one line

Stay on Miles now; build the owned backup from **Kokoro Hindi male
blend + our improved chain**, audition it, and only clone with
**OpenVoice V2 + Suyash's own voice** if a personal voice is wanted.
Never XTTS, never VoiceStudio default weights, never Torque's voice.

## Sources

- OpenVoice MIT / commercial: https://github.com/myshell-ai/OpenVoice/blob/main/README.md
- Kokoro Apache-2.0, voices/grades: https://www.assemblyai.com/blog/free-open-source-text-to-speech · https://huggingface.co/mlx-community/Kokoro-82M-bf16/blob/main/VOICES.md
- Piper GPL engine / per-voice rights: https://www.hackerpublicradio.com/eps/hpr4787/index.html · https://www.bestfreewebresources.com/best-local-text-to-speech-2026
- XTTS CPML non-commercial: https://huggingface.co/coqui/XTTS-v2/blob/main/LICENSE.txt
- LibriTTS CC BY 4.0 / LibriVox public domain: https://github.com/franciscocarloserra/ttslibre/blob/HEAD/docs/DATASETS.md
- VoiceStudio AGPL + OmniVoice CC-BY-NC: local `~/workspace/tools/VoiceStudio/LICENSE-NOTICE.md`
- YouTube AI disclosure: https://theveltra.com/blog/youtube-ai-disclosure
