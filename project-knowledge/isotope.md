# Isotope (IsotopeAI) — the project as it exists

Suyash's other product, separate from jeerag. A study app the user runs on
their own device: focus timer, tasks and subjects, study sessions and stats,
habits, exams, tests and mock tests, with optional Supabase login, backup,
restore, and community features. Current version in the repo: **3.4.1**.

## Repo and deployment

- Repo: **`Suydev/isotope-code`**, branch `main`; a push auto-deploys.
- Local clone: `~/workspace/isotope-code`.
- Live: **isotope-code.vercel.app** and **isotopeai.dpdns.org** (the docs
  site hangs off the dpdns domain — docs home, dashboard, getting-started,
  architecture, API reference, database, CLI, admin, and more).
- The app is a long-running Node server (`server.mjs`, `http.createServer`).
  Vercel has no always-on server, so a two-file adapter runs it there
  (documented in the repo's `VERCEL.md`):
  - `api/index.js` — a Vercel Function entry that intercepts
    `http.createServer` before importing `server.mjs`, captures its request
    handler, fakes the `listen()` lifecycle, and re-exports the handler.
  - `vercel.json` — routes every path to the function, bundles `public/**`
    into the function via `includeFiles`, sets `outputDirectory` to an empty
    tracked folder so Vercel produces **no static output** (static serving
    would bypass the serve-time bundle patches in `server.mjs` and silently
    break features), and sets max duration 300 s (Hobby Fluid compute).
- Isotope's own Supabase project is **iso-clean** (ref
  `ifcigxxzyncbacqlewhg`) — separate from jeerag's Supabase; never mix the
  two. Isotope's `BUILD_TOKEN` (and therefore its service-worker cache
  names) rotates on every `server.mjs` change.

## Money

- **IsotopeAI has NO payments — everything is free.** (Suyash, 2026-12-04.)
- Known open friction: the **live landing page still advertises paid Pro
  plans**. The previews were corrected; the live site was not.

## Brand

- The logo is the **atom mark** in `public/icons/icon.svg` — violet
  **`#8b5cf6`** (the SVG's stroke colour, verified in the file).
- Demo screenshots must be **real screenshots of the actual workspace with
  demo data** — never the login page or placeholders.

## The docs rescue in server.mjs — do not remove

`server.mjs` carries a recovery mechanism for browsers stuck on a poisoned
old service-worker cache:

- It **rewrites docs asset URLs to `.f26` copies** — `./assets/site.css` →
  `./assets/site.f26.css`, and the same for `dashboard.css`, `site.js`,
  `dashboard.js`. The `.f26` names have no history in any service-worker
  cache, HTTP cache, or CDN, so even a stuck old service worker must fetch
  them fresh.
- The **`/docs` error-boundary modal** and the **service-worker bypass** for
  docs assets ride with it: a docs page still renders and works when an
  asset fails during a service-worker update.

This rescue is load-bearing for users on old caches. **It must not be
removed.**

## Sources

- Repo `~/workspace/isotope-code`: `README.md` (product description, docs
  links), `VERCEL.md` (the adapter), `server.mjs` (the `.f26` rewrite,
  verified at the serve-time docs patch), `public/icons/icon.svg` (atom
  mark, `#8b5cf6`), `VERSION` (3.4.1).
- Project record (memory): repo/domains/auto-deploy, iso-clean Supabase,
  no-payments decision and the live landing's Pro-plan friction, the
  docs-rescue rule, the demo-screenshot rule.
