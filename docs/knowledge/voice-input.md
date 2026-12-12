# Voice input (chat mic)

Mic button in composer (`web/src/components/shell/Composer.tsx`) ->
`web/src/lib/speechInput.ts` (browser SpeechRecognition, en-IN first,
hi-IN if box text is Devanagari) -> `web/src/components/voice/VoiceBar.tsx`.

Flow (Suyash, 2026-12-12): tap mic (silent, no Google sound), speak as
long as needed, tap **Stop & send** — settled text (final + last interim
words) goes straight to the Jeeguru agent through the normal send path.
Trash discards. No separate send tap.

Rules that keep it working:
- NO second `getUserMedia` stream for waveform levels — a parallel mic
  stream fights recognition on Android (words lost). Waveform animates
  without levels.
- Restart after a pause is slow (700-900 ms) — every recognition start
  can beep on Android, so restarts are minimised, never rapid.
- `stop()` returns transcript + interim tail; interim is never thrown
  away on stop/end.
