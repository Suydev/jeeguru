# Setup from zero — recreate exactly (reset guide)

Goal: a new person or AI model, empty computer, recreates the JEE Guru
video system exactly. Follow top to bottom. No secrets anywhere.

## 1. Base machine (measured 2026-12-12)
- Ubuntu 24.04, Python 3.12.3, ffmpeg 8.1.2, Pillow 10.2.0, no GPU.
- Fonts: DejaVu Sans + Bold at `/usr/share/fonts/truetype/dejavu/`.

```sh
sudo apt update && sudo apt install -y ffmpeg python3 python3-pip fonts-dejavu-core
pip install pillow==10.2.0
ffmpeg -version; python3 --version; python3 -c "import PIL;print(PIL.__version__)"
```

## 2. Get the code
```sh
git clone https://github.com/Suydev/jeeguru.git
cd jeeguru/video-editing   # single home, all editing from here
ls ../improved-voice       # voice pipeline, sibling folder
```

## 3. Tools downloaded (each: why, setup, licence)
| Tool | Why | Setup | Licence / limit |
|---|---|---|---|
| ffmpeg+ffprobe 8.1.2 | cut, concat, loudnorm, encode, contact sheets | apt above, on PATH | LGPL/GPL build |
| Python 3.12 + Pillow 10.2.0 | draw every frame: phone, captions, chips | pip above | Pillow HPND |
| yt-dlp | study public videos: download, frames, transcript | `pip install yt-dlp` or release binary | Unlicense |
| Design-to-Motion skill | static design → animated MP4/GIF | read its SKILL.md before running; Figma key never printed/committed | MIT |
| FFmpeg Skill (kajisho5) | 41 local tools: reframe, look, loudness checks | read SKILL.md, scripts local only | MIT |
| VoiceStudio (debpalash) | optional clean-audio (demucs), voice work | CPU venv, backend start script, health `http://127.0.0.1:3900/health`, version 0.6.1-beta.1 measured | App AGPL-3.0; default weights CC-BY-NC non-commercial; clone only with permission, never real person without licence/consent |
| Improved voice (ours) | warm EQ + compression + loudness | `../improved-voice/improve_voice.py`, stdlib only | MIT |
| Mobile-shot / Chrome | real app screenshots, phone size | real Chrome first, Obscura fallback | — |

Security law: read any downloaded code + licence before running it.
No pirated samples, no paywall bypass, no secrets in files.

## 4. Voice source
- Reel/tour voice: Miles Hinglish. TTS text in Devanagari, captions in
  Roman Hinglish, speed **96**, language `hi`.
- Then improved pipeline (exact filters in `settings-exact.md`).
- Voice you do not own: improve only, never clone a real person
  without licence/consent.

## 5. Screenshots
Real app only (https://jeeguru.dpdns.org), dummy account, phone size
780x1688 or 390x844, whole app width visible, no side crop.
Save under `scripts/shots/` names the scene list expects, or edit
scene paths. No fake app screen, no AI person, ever.

## 6. First build (proof)
```sh
cd scripts
python3 make_tour.py            # 1920x1080 tour
python3 make_feature_videos.py  # feature set
python3 make_shorts.py          # 1080x1920 Shorts
ffprobe -hide_banner jeeguru-tour-v10.mp4
```
Watch full video + contact sheet before showing anyone.
Upload only on Suyash approval.

## 7. Reset / clean
Delete generated `*-voice-*.mp3`, `*-audio-*.mp3`, `*.mp4` outputs and
rerun. Scripts rebuild everything from scenes + screenshots + voice.
Nothing else is state. If a value changed, update `settings-exact.md`
in the same change — continuity law.
