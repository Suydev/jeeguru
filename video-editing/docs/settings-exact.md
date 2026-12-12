# Exact settings — every value, measured from scripts 2026-12-12

Change a value in a script = change it here, same commit.

## Canvas / export
| Video | Size | FPS | Video codec | Quality | Preset | Audio |
|---|---|---|---|---|---|---|
| Tour | 1920x1080 | 24 | libx264 yuv420p | CRF 19 | veryfast | AAC, shortest |
| Feature | 1920x1080 | 24 | libx264 yuv420p | CRF 19 | veryfast | AAC, shortest |
| Short/Reel | 1080x1920 | 30 | libx264 yuv420p | CRF 18 | medium | AAC 160k |

Frames: Pillow RGB drawn per frame → rawvideo pipe → ffmpeg.
Scene duration = voice duration + 0.35s pad (tour/feature).

## Colours (RGB, design fingerprint)
BG (27,33,38) #1b2126 · PANEL (32,42,50) · LAV (165,180,252) #a5b4fc
GOLD (255,190,80) tour / (250,204,21) shorts · WHITE (246,246,252)
MUT (180,190,205) · Shorts ACC violet (139,92,246), GREEN (74,222,128)

## Type (DejaVu Sans Bold unless noted)
Tour: eyebrow 30, headline 84 (line +100), sub 42 regular (+56),
chips 26, caption 40, footer 30. Left text x=80, wrap width 920.
Feature: headline 80 (+96) x=840 wrap 960, sub 42, caption 40 wrap 940.
Shorts: caption 47, tag 40, headline 53.
Caption box tour: rounded 28, fill (10,12,18,225), x 64..1040, y from 736.
Progress bar: top, height 8, lavender, width = progress x 1920.
Background glow: ellipse fill (38,42,86), Gaussian blur 150, blend 0.55.

## Phone frame (tour)
x=1140 y=45 w=680 h=990, corner radius 64, outline (120,125,150) w3,
shadow offset +24. Screen inset 14, mask radius 52.
Screenshot scaled to screen width 652 — whole app width, NO side crop
(v9 1.12x zoom cut sides, rejected). Gentle vertical pan only:
offset = max_offset x 0.35 x progress (derivations scene 0.12).

## Voice (exact)
- Voice: Miles Hinglish, TTS language `hi`, speed **96**.
- Script text: Devanagari for TTS, Roman Hinglish for captions.
  JEE/PYQ spelled spaced in TTS text, normal in captions.
- Scene audio: pad 0.35s, concat, `loudnorm=I=-16:TP=-1:LRA=3` (Miles sound, Torque Ed style, Suyash 2026-12-12).
- Improved pipeline filter chain (../improved-voice/improve_voice.py):
  `equalizer=f=180:width_type=o:width=2:g=2` (+2dB body)
  `equalizer=f=6500:width_type=o:width=2:g=-2` (-2dB harshness)
  `acompressor=threshold=-18dB:ratio=3:attack=10:release=200:makeup=2`
  `loudnorm=I=-16:TP=-1:LRA=3`
- Measured: -16.4 LUFS before → -14.5 after, peak -1.0.
- Shorts mix: voice + bed weights `1 0.55`, `loudnorm=I=-14:TP=-1.5:LRA=11`.
  Best-reel recipe: no music/SFX bed unless script proves need.
- Optional clean: VoiceStudio/demucs, CPU ~99s per 10s clip,
  already-clean voice gains almost nothing.

## Captions (exact)
Captions = voice words exactly. Karaoke: active word gold, rest white.
Active index = floor(progress x word count). Wrap by measured text
width (tour 920, feature 940). Shorts caption 47px, active word gold
pill pop. Never caption drift, never words not spoken.

## Hook / timing laws
Short 20-25s, 5 scenes. Frame 1 question + wrong option, payoff hint
by 3s, scene 2 trap never definition, comment prompt before reveal.
Tour 9 scenes. Feature: pain → in use 3-4 actions → proof → CTA.
Motion every frame. Trust signals 3+. Thumbnail: no person, logo only.
