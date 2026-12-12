# Export, QA, troubleshooting

## Export checks (every video)
```sh
ffprobe -hide_banner -show_format -show_streams out.mp4
ffmpeg -y -i out.mp4 -vf "fps=1/2,scale=320:-1,tile=5x4" contact.jpg
```
Check: size/fps per settings-exact, audio AAC, loudness about -14 LUFS,
duration = sum scenes, no black frames, captions readable on phone.

## QA loop (max 5)
1. Maker watches full video + 0.5s contact sheet, frame defects listed.
2. Fresh judges: Class 11 / 12 / dropper score watch/save/trust,
   slop-feel must be ≤3/10, product-trust ≥7/10.
3. Fix defects, rebuild, re-watch. Show Suyash. Upload only on approval.

## Troubleshooting
| Problem | Cause | Fix |
|---|---|---|
| Phone sides cut | zoom >1 / crop | scale to width only, pan vertical (v10 law) |
| Caption drift | caption words ≠ voice | same script line both, check active index |
| Voice quiet/harsh | skipped improved pipeline | run improve_voice.py, -14 LUFS |
| TTS says letters wrong | JEE/PYQ not spaced in Devanagari text | space them in TTS, normal in caption |
| Font missing | DejaVu not installed | apt fonts-dejavu-core, path in settings |
| Pillow import fail | not installed | pip install pillow==10.2.0 |
| ffmpeg not found | not on PATH | apt install ffmpeg, check -version |
| Clean-audio very slow | CPU demucs, no GPU | normal ~10x clip; skip if voice clean |
| Screenshot blurry | small shot stretched | capture 780x1688, whole width |
| File huge | CRF too low | tour CRF19, shorts CRF18, preset per table |
| Scene too short/long | pad changed | duration = voice + 0.35s |

## File pointers
README index · docs/setup-from-zero.md · docs/settings-exact.md ·
docs/workflow-laws.md · docs/tools-and-setup.md · docs/tour-process.md ·
docs/reel-psychology.md · docs/one-editing-system.md ·
templates/ (feature/tour/reel) · scripts/ (make_tour, make_feature_videos,
make_shorts) · ../improved-voice/ · config.json (machine-readable values)
