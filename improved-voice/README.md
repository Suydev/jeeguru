# Improved Voice

**The improved Miles voice pipeline is ours.**

Make a plain voice recording sound warm, clear and loud enough for
YouTube Shorts / Reels — in one local command. No cloud, no keys,
nothing uploaded.

## The recipe (proven on JEE Guru reels)

1. **Clean** *(optional)* — VoiceStudio clean-audio (demucs engine)
   removes music/noise behind the voice. Honest note: an already-clean
   synthetic voice gains almost nothing here. Steps 2–4 do the work.
2. **Warm EQ** — +2 dB low shelf at 180 Hz for body, −2 dB at 6.5 kHz
   so it is less harsh on phone speakers.
3. **Gentle compression** — evens loud and quiet words, no pumping.
4. **Loudness** — −14 LUFS, true peak −1 dB. The Shorts/Reels level,
   so your voice is not quieter than everyone else's.

Measured on our reel voice: −16.4 LUFS before → −14.5 LUFS after,
peak −1.0 dB. Main gain = warmth + loudness, not cleaning.

## Use it

Needs `ffmpeg` on your PATH. Python 3, standard library only.

```sh
# warm + loud, the everyday path
python3 improve_voice.py input.mp3 output.mp3

# noisy recording? clean first (slow on CPU, ~10x clip length)
python3 improve_voice.py --demucs input.wav output.wav

# already cleaned in VoiceStudio? feed that file in
python3 improve_voice.py --cleaned cleaned.wav output.mp3
```

## Rights — read this

- **Only improve voices you have the right to use.** Never clone a real
  person without their licence/consent.
- **VoiceStudio** (debpalash/VoiceStudio) is AGPL-3.0; its default model
  weights are CC-BY-NC (non-commercial). If you use VoiceStudio or
  demucs for cleaning, their licences apply to that step.
- No voice samples, no secrets, no keys in this repo.

## Licence

MIT for the code in this repo. See [LICENSE](LICENSE).
