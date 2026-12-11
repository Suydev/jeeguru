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
5. **Extra AI references** (Suyash 2026-12-12) — a dropped text
   file (notes/CSV/JSON/SVG/text) can be saved with **Save as AI
   reference**. It is stored only in browser storage on that device
   (localStorage key in `toolsCore.ts`, newest first, max 20, each
   capped at 20,000 characters, re-saving the same file replaces
   it), listed with delete, and downloadable as a plain reference
   pack. Nothing is uploaded and nothing syncs to Supabase, so it
   costs no server quota. `extraReferencesForAi()` formats the
   saved list as the plain block an AI/teacher reads.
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
  (drag/paste/pick), tool chips, photo/calculator/converter/QR sections,
  extra-reference save/list/delete in Drop, canvas compress + QR render, blob downloads.
- Wiring: `AuthenticatedApp.tsx` (`toolsOpen`, lazy `ToolsPage`,
  one-page-at-a-time via `closeOtherPages('tools')`),
  `AppNavItems.tsx` (`onOpenTools`, `tools` nav key, Create group).
- Tests: `web/tests/tools_core_test.ts` — `node
  web/tests/tools_core_test.ts` (45 checks: detection, hand-built
  EXIF JPEG read/strip, PNG strip, calculator incl. no-eval
  escape, converter, QR structure, extra references). QR was additionally proven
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

## Social / post branding tools — moved out (2026-12-12)

Suyash saw the Social chip in Study Tools and ordered it out of the
student app: post-image sizes, caption/thread/hashtag/fancy text and
link/UTM tools are branding work, not study work. They now live in
the YouTube editing/branding folder as a standalone local page
(post image exact size, caption limits, hashtags, thread splitter,
fancy text, link cleaner, UTM builder, JEE Guru branding defaults).
Do not re-add a Social chip to Study Tools. Study Tools keeps only
study-relevant tools: Drop anything, Photo, Calculator, Converter,
QR maker, extra AI references.
