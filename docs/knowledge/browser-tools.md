# Browser Study Tools (Jellykit lesson, own code)

Suyash, 2026-12-11, after seeing jellykit.site/security/: "every
tool and everything runs in browser… get those feature and code
from there." Adopted as an **idea only** — Jellykit's lesson is
that hundreds of tools can run fully on the device with no upload.
No Jellykit code, text or assets were copied; every line is ours.
The student-facing name is simply **Tools** (More menu → Create →
Tools, NEW tag), a proper page in the main area like Concepts and
Notebook, solid content, glass stays on navigation.

## What the student gets

1. **Drop anything (universal drop)** — drag, tap-to-pick or paste
   any file; the app figures out what it is from its magic bytes
   (JPEG/PNG/WebP/GIF/SVG/PDF/ZIP/MP3/MP4/WAV/JSON/CSV/text),
   shows size, SHA-256 fingerprint, word/line counts and a text
   preview, and routes images straight to Photo tools.
2. **Photo** — EXIF viewer (camera make/model, lens, exposure,
   ISO, dates, GPS with a plain warning when location is present),
   **lossless metadata removal** (JPEG APP1/APP13/comment segments,
   PNG eXIf/text chunks, WebP EXIF/XMP chunks are dropped; picture
   data is copied byte for byte, never re-encoded), and
   compress/convert (quality, max width, JPEG/WebP/PNG via canvas,
   before/after sizes).
3. **Calculator** — scientific, own recursive-descent parser
   (never `eval`): trig with deg/rad, ln/log/log2, roots, powers,
   factorial, percent, implicit multiplication, `ncr(n,r)` /
   `npr(n,r)`, π, e, ans, live preview, history.
4. **Converter** — length, mass, temperature, area, volume, speed,
   energy (incl. eV), pressure, angle, data, time; swap button.
5. **Social** (Jellykit social section lesson, 2026-12-11 — its
   33 social tools grouped into three student-useful tools, own
   code): post-image maker at exact platform pixels (Instagram
   post/story, X post/header, YouTube thumbnail/banner, link
   preview OG, LinkedIn post/banner, profile picture; photo
   cover-fit or plain background, headline bar, PNG download);
   caption tools (live character limits X/Threads/Instagram/
   LinkedIn/TikTok/YouTube, clean line breaks, hashtag formatter
   + extract hashtags/mentions, numbered X thread splitter,
   fancy Unicode text bold/italic/script/monospace/double-struck/
   small-caps/bubble/strikethrough/upside-down); link tools
   (tracking-parameter cleaner, UTM campaign builder). Meme and
   code-to-image shapes are covered by the headline image maker;
   no separate sprawl.
6. **QR maker** — own QR encoder, byte mode, error level M,
   versions 1–10 (about 213 bytes), mask chosen by penalty score,
   PNG download, JEE Guru link + Wi-Fi presets.

Everything runs in the browser; downloads are blobs made on the
device. Zero Vercel CPU, zero Supabase, fits the browser-first
rule. Weak phones: tools are lazy-loaded (own chunk), nothing
downloads until the student opens Tools.

## Code map

- `web/src/lib/toolsCore.ts` — pure engines, no DOM:
  `detectFile`, `readExif` (JPEG APP1 / PNG eXIf / WebP EXIF TIFF
  parser incl. GPS), `stripMetadata`, `evaluateExpression`,
  `UNIT_CATEGORIES` + `convertUnit`, `encodeQr` (GF(256)
  Reed–Solomon, format/version BCH, zigzag placement, 8 masks).
- `web/src/components/tools/ToolsPage.tsx` — the page: drop zone
  (drag/paste/pick), tool chips, photo/calculator/converter/QR/social
  sections, canvas compress + QR render, blob downloads.
- Wiring: `AuthenticatedApp.tsx` (`toolsOpen`, lazy `ToolsPage`,
  one-page-at-a-time via `closeOtherPages('tools')`),
  `AppNavItems.tsx` (`onOpenTools`, `tools` nav key, Create group).
- Tests: `web/tests/tools_core_test.ts` — `node
  web/tests/tools_core_test.ts` (56 checks: detection, hand-built
  EXIF JPEG read/strip, PNG strip, calculator incl. no-eval
  escape, converter, QR structure, social presets/limits/hashtags/
  thread/URL-clean/UTM/fancy-text). QR was additionally proven
  with an independent Python decoder (format BCH, unmask, zigzag,
  byte-mode parse, Reed–Solomon syndrome zero) for versions
  1, 2 and 7 during the build; report in the worker folder.

## Where to change

- New tool: add a pure function to `toolsCore.ts` + a section in
  `ToolsPage.tsx` + a chip in `TOOLS`; keep the no-upload rule.
- More EXIF tags: `TAG_NAMES` in `toolsCore.ts`.
- QR beyond version 10 / other error levels: extend `QR_M` spec
  table (ISO/IEC 18004 values) and the length-bit rule.
- Next candidates from the Jellykit catalogue that fit students:
  password generator, word counter (already in Drop stats),
  image resize/crop, PDF merge/split (heavier — measure first),
  hash/UUID, timestamp converter. Skip anything needing a server.
