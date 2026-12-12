# Tools downloaded + setup

Everything local, free. Check licence + read code before running anything new.

| Tool | What for | Setup / start | Licence |
|---|---|---|---|
| ffmpeg + ffprobe | Cut, concat, loudnorm, encode, contact sheets | System package, on PATH. Check: `ffmpeg -version` | LGPL/GPL builds |
| Python 3 + Pillow | Scene frames, phone frame, karaoke captions | `pip install pillow` | Pillow HPND |
| yt-dlp | Watch/download public videos for study | Standalone binary in tools folder; `yt-dlp --version` | Unlicense |
| Design-to-Motion skill | Static design → animated MP4/GIF | Custom skill folder; read its SKILL.md first. Figma key: never print/commit | MIT |
| FFmpeg Skill (kajisho5) | 41 local editing tools: reframe, look, loudness | Custom skill folder; read SKILL.md, scripts local only | MIT |
| VoiceStudio (debpalash) | Clean audio, voice work, CPU only here | Backend clone, CPU venv; start backend script, health `http://127.0.0.1:3900/health` | App AGPL-3.0; default model weights CC-BY-NC non-commercial; clone only with permission, never a real person without licence/consent |
| Improved voice (ours) | Warm EQ + compression + -14 LUFS | `python3 ../improved-voice/improve_voice.py in.mp3 out.mp3` | MIT |
| Watch-video workflow | Frames + transcript notes from a video | yt-dlp download → ffmpeg scene frames → read frames + captions | Our notes MIT |

## Machine limits (honest)
No GPU, RAM tight: VoiceStudio CPU-only, clean-audio ~99s for a 10s clip.
Already-clean voice gains little from cleaning; warmth + loudness do the work.

## Banned
Pirated samples, paywall bypass, no-licence code run as-is, PolyForm
Noncommercial / AGPL embedding in shipped code, secrets in any file.
