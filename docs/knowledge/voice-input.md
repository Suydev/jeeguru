# Voice input (chat mic)

Mic button in composer (`web/src/components/shell/Composer.tsx`) ->
`web/src/lib/speechInput.ts` (browser SpeechRecognition, en-IN first,
hi-IN if box text is Devanagari) -> `web/src/components/voice/VoiceBar.tsx`.

Flow (Suyash, 2026-12-12): tap mic (silent, no Google sound), speak as
long as needed, tap **Stop & send** — settled text (final + last interim
words) goes straight to the Jeeguru agent through the normal send path.
Trash discards. No separate send tap.

Rules that keep it working:
- Waveform = REAL mic levels only (Suyash: fake animation is cheating):
  one `getUserMedia` analyser stream drives bar heights from actual
  sound RMS; if it fails bars stay flat, never pretend. Proof: Chrome
  fake-audio loud rms 0.67-1.0 bars ~25px, quiet rms 0 bars 7px.
- Restart after a pause is slow (700-900 ms) — every recognition start
  can beep on Android, so restarts are minimised, never rapid.
- `stop()` waits up to 1.4s for recognition's final words, then sends
  directly via `onSend(text)` — no composer value-settle race, no
  truncated interim question.
- Teach/explain questions stay in chat; only revise/open/show opens a
  Concept Sheet (opening mid-answer stopped the answer).
