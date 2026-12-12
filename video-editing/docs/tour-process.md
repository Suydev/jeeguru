# Tour video process + editing things used (2026-12-12)

## Process followed
1. Read first: `youtube/START-HERE-REEL-WORKFLOW.md`, `RULEBOOK.md`, tour quality-loops report, design fingerprint.
2. Real app screenshots only (fingerprint shots, deep-sheet proof, drill, Studio) — no fake app screen, no AI person.
3. Script: Hinglish, Devanagari TTS text, Roman karaoke captions = voice exactly, gold active word.
4. Voice: Miles Hinglish speed 96, then **improved Miles pipeline** (`~/workspace/improved-voice/improve_voice.py`, open source in jeeguru repo): warm EQ +2dB 180Hz, -2dB 6.5kHz, gentle compression, loudness -14 LUFS / peak -1.
5. Scenes 9: hook, teacher evidence, deep sheets, highlights, derivations, unique drills, walk board, Studio, free CTA jeeguru.dpdns.org.
6. Phone framing: **whole app width visible, no side crop** (v10 fix; v9 1.12x zoom cut sides, rejected). Gentle vertical pan only.
7. Maker watches contact sheet frames, fixes defects, fresh judges, max 5 loops. Show Suyash before upload. Never upload without approval.

## Editing things used
- Python + Pillow: scene frames 1920x1080 24fps, phone frame, karaoke captions, progress bar, trust chips.
- ffmpeg: audio concat/pad, loudnorm, libx264 CRF19, AAC, contact sheet tile.
- FFmpeg Skill (custom skill, 41 local tools) available for reframe/look checks.
- Design-to-Motion skill available for static→animated MP4/GIF when needed.
- VoiceStudio clean-audio/demucs optional clean step in improved-voice pipeline (already-clean voice gains little; warmth+loudness do work).
- Files: `youtube/regular/tour-v2/make_tour_v10.py`, `jeeguru-tour-v10.mp4`, `contact-v10.jpg`, `chapters-v10.txt`.
