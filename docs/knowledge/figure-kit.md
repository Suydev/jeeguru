# Figure kit — knowledge page

Last updated: 2026-12-10. Parent: `CLAUDE.md`.

All visuals are literal live pen drawing — no pop-in, ever. Ladder:
checked spec-drawn figure → bare-hand freehand (validated) → words.
The checker refuses undrawable specs rather than faking them.

- Code: `web/src/lib/figures/` — `Figure.tsx` entry, `spec.ts` spec
  shapes, `render.ts`/`scene.ts`/`svg.ts` rendering, `templates.ts`
  checked templates, `chem.ts` + `molpaint.ts` real skeletal
  structures, `circuit.ts`, `plot.ts`, `flow.ts` flow chains,
  `freehand.ts` bare-hand rails.
- Organic chemistry: real drawn skeletal compounds only — never
  name/formula box flow diagrams.
- Bank/sheet figures are different: cut from note/official-paper pages
  and indexed with chapter/page ties, never redrawn. Watermarked
  figures are replaced from official JEE sources, never stripped.
  Figure addresses serve from GitHub Pages / jsDelivr, not Vercel
  storage.
- Proof habit: rendered-board screenshots read by eye; a figure that
  looks wrong is a defect even if data is right.
- Missing-figure rule (2026-12-11): a bank figure file can be absent
  from the published data tree. `DiagramFigure` and the full-screen
  `DiagramLightbox` therefore try the other data house
  (`fallbackDataUrl` in `web/src/lib/dataHost.ts`) on image error,
  then show a plain "This figure could not load. Tap to try again"
  plate — never a broken-image strip or the lightbox library's red
  error icon. The 2026-12-11 audit's missing `img/` refs were
  recovered the same day from the local recovery image set
  (exact-name files, cross-checked against the public studio route)
  and published to the data-site tree as `img/<name>.webp` plus
  white-ink transparent `png/pyq/<name>.png` copies; living counts
  and the manifest live in ~/workspace/jeeguru-missing-figs/ (outside repo)
  (REPORT.md). Any future missing ref follows the same route:
  recover the exact file, publish both forms, verify live URLs —
  never guess a figure. Same audit's option A stored mg/s for
   mg/8; the exact whole-span shape is repaired in
  `bankTextNormalise.ts`.
