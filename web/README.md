# jeeguru web — React PWA

The React 19 + Vite + TypeScript rebuild of the jeeguru frontend. The Python
app keeps serving `/api/*`, `/pdfpage/*` and `/diagrams/*`; this app builds
to `web/dist/`, which Vercel serves as static files (Phase 5 swap).

**Status: Phase 1 — scaffold.** Themed app shell (top bar, reading column,
composer) composed from ready-made registry components, with the design
tokens from `DESIGN-DIRECTION.md` as CSS variables. No API wiring yet —
answers, retrieval and the study surfaces land in Phases 2–3. The shell's
sample exchange is a design fixture, labelled as such in the UI where it
could be mistaken for live data.

## Stack

- React 19, Vite 8, TypeScript, Tailwind CSS v4
- shadcn/ui registry components on **Base UI** primitives
  (`components.json`: style `base-nova`, CSS variables on)
- Libraries.dev effects where they carry meaning: thinking-orbs (pipeline
  states), voice-glow (Listen surface), img-fx (figure reveals),
  border-beam (busy composer)
- KaTeX bundled from npm (lazy chunk with the answer renderer)
- vite-plugin-pwa (Workbox): manifest, generated icons, offline shell

## Develop

```bash
npm install
npm run dev      # vite dev server
npm run build    # tsc + vite build → dist/ (also generates PWA icons)
npm run preview  # serve the production build
```

Icons: `public/icons/icon.svg` is the source; `scripts/generate-icons.mjs`
(sharp) renders the PNG set at build time, so the PNGs are not committed.
