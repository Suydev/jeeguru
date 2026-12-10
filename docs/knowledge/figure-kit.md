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
