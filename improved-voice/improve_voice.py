#!/usr/bin/env python3
"""Improved-voice pipeline: clean (optional) -> warm EQ -> gentle
compression -> loudness. One command, local only, no cloud, no keys.

Usage:
    python3 improve_voice.py input.mp3 output.mp3
    python3 improve_voice.py --demucs input.wav output.wav
    python3 improve_voice.py --cleaned cleaned.wav output.mp3

Steps:
  1. Clean (optional): VoiceStudio clean-audio / demucs removes music and
     noise behind the voice. Already-clean synthetic voice gains little
     here; the warmth + loudness steps below do the real work.
  2. Warm EQ: +2 dB low shelf at 180 Hz (body), -2 dB at 6.5 kHz
     (less harshness on phone speakers).
  3. Gentle compression: evens out loud/quiet words without pumping.
  4. Loudness: -14 LUFS integrated, true peak -1 dB (Shorts/Reels level).

Only use voices you have the right to use. This tool improves audio you
already have; it does not clone anyone.
"""
import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

# Warm EQ + gentle compression + loudness, exactly as proven on reels.
FILTER = (
    "equalizer=f=180:width_type=o:width=2:g=2,"
    "equalizer=f=6500:width_type=o:width=2:g=-2,"
    "acompressor=threshold=-18dB:ratio=3:attack=10:release=200:makeup=2,"
    "loudnorm=I=-14:TP=-1:LRA=11"
)


def run(cmd):
    print("+", " ".join(str(c) for c in cmd))
    subprocess.run(cmd, check=True)


def demucs_clean(src: Path, work: Path) -> Path:
    """Separate vocals with demucs (the engine behind VoiceStudio
    clean-audio). Slow on CPU: roughly 10x the clip length."""
    if not shutil.which("demucs"):
        sys.exit("demucs not found. Install it, or clean the audio in "
                 "VoiceStudio first and pass --cleaned cleaned.wav")
    run(["demucs", "--two-stems=vocals", "-o", str(work), str(src)])
    hits = list(work.rglob("vocals.wav"))
    if not hits:
        sys.exit("demucs finished but no vocals.wav was produced")
    return hits[0]


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("input", nargs="?", help="input audio (mp3/wav/...)")
    ap.add_argument("output", help="output audio (.mp3 or .wav)")
    ap.add_argument("--demucs", action="store_true",
                    help="clean with demucs before the warm chain")
    ap.add_argument("--cleaned", metavar="FILE",
                    help="already-cleaned audio (e.g. VoiceStudio "
                         "clean-audio output); skips the clean step")
    args = ap.parse_args()

    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg not found on PATH")
    src = Path(args.cleaned or args.input or "")
    if not src.is_file():
        sys.exit(f"input not found: {src}")
    out = Path(args.output)

    with tempfile.TemporaryDirectory() as td:
        if args.demucs and not args.cleaned:
            src = demucs_clean(src, Path(td))
        codec = ["-codec:a", "libmp3lame", "-b:a", "192k"] \
            if out.suffix.lower() == ".mp3" else []
        run(["ffmpeg", "-y", "-i", str(src), "-af", FILTER,
             "-ar", "48000", *codec, str(out)])
    print(f"done: {out}")


if __name__ == "__main__":
    main()
