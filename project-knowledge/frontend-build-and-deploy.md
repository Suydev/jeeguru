# Frontend build, caching, and deploy — how jeerag's web app is built and shipped

The frontend is the React PWA in `web/` of `Suydev/jeerag`. The Python app
(`jeerag.webapp`) keeps serving `/api/*`, `/pdfpage/*` and `/diagrams/*`; the
React app builds to `web/dist/`, which Vercel serves as static files, and
`vercel.json` routes the API paths to the Python side in production — the
client only ever sees relative URLs.

## 1. The build

- **Stack:** React 19, Vite 8, TypeScript, Tailwind CSS v4; shadcn/ui
  registry components on Base UI primitives; KaTeX bundled from npm as a
  lazy chunk with the answer renderer.
- **Command:** `npm run build` = `tsc -b && vite build`. A `prebuild` step
  runs `scripts/generate-icons.mjs`, which renders the PWA icon PNG set
  from `public/icons/icon.svg` with sharp — the PNGs are generated at build
  time and are not committed.
- **Output:** `web/dist/` — the static bundle Vercel serves, including the
  generated service worker and precache manifest (see §2).
- **CI mirrors the same commands:** the React job in `.github/workflows/ci.yml`
  runs `npm ci && npm run build` and `npm run lint` (oxlint); a legacy job
  runs `node --test tests/frontend_api.test.mjs`.
- **The build passing is a landing gate, not a formality.** Every landing
  runs the full local build before pushing. Recorded example (Derived
  Unique PYQs, `5500c354`): `npm ci` (715 packages) → `npm run build`
  passed (tsc + vite + PWA) → `npm run lint` 0 errors. The gate exists
  because a landing built on a stale base once reached Vercel and failed
  there with type errors (deployment `dpl_9P4iZbLdkxmA`, ERROR, commit
  `555ff24f`); it was repaired with clean three-way merges, verified with a
  full local build, and re-landed as fix-forward `31dfff32`. Production
  never broke in that incident — the failed deployment never replaced the
  running one.

## 2. Service worker and cache versioning

- **Tooling:** `vite-plugin-pwa` (Workbox) provides the manifest, the
  generated icons, and the offline shell. The Vite config sets
  `registerType: 'autoUpdate'`: when a new version deploys, the app
  updates itself — the new service worker takes over and the page reloads
  into the new build without the student doing anything.
- **Versioning is by content hash, not by a hand-bumped number.** Vite
  emits assets with hashed filenames (the live-proof check for `5500c354`
  found the "Unique PYQs" chip string inside the precached production
  asset `assets/pyqAttemptStore-CFYoc0VM.js`). Workbox precaches the
  built assets against that build's precache manifest, so a changed file
  arrives under a new name with a new precache entry — a stale shell
  cannot serve an old copy of a file whose name it has never seen.
  (The workspace also has a literal `BUILD_TOKEN` stamp — a hash of
  version + commit + `server.mjs` mtime that rotates the service-worker
  cache names on every server change — but that mechanism belongs to
  isotope-code's `server.mjs`, not to jeerag; jeerag's equivalent
  protection is the hashed-asset + precache-manifest scheme above.)
- **What this protects against:** students running a mixture of two
  deploys — an old page shell pulling new chunks, or a new shell pulling
  old ones. Two recorded failure shapes show the edges of it:
  - **Stale chunk links in an open tab.** A tab left open across a
    redeploy holds chunk URLs that no longer exist (20+ deploys landed
    that day), so the page-viewer code silently never loaded and taps
    relaunched to home. Fixed with a self-healing loader that reloads
    once into the current build (commits `4f1c974a` + `d1b3430c`).
  - **Auto-update reloads erasing in-memory work.** Jeerag's
    auto-update reload fired mid-generation (generations run 20–150 s)
    and wiped the only copy of the in-progress state. The fixes keep the
    reload behaviour but make it survivable: 180 s timeouts on
    generation requests, the open walk mirrored to storage and restored
    after a reload, an interrupted card build reopening as "didn't
    finish building" with retry, and one shared polite error line with
    Try again on both surfaces (commits `555ff24f` + `31dfff32`).

## 3. The landing route

1. **Pushes go to `Suydev/jeerag` master through the GitHub PAT route
   only** — the API helper at
   `~/workspace/custom-connectors/custom.github-pat/bin/github_api.py`
   (blobs → tree → commit → ref update, non-force). The GitHub connector
   is not used for jeerag pushes.
2. **Vercel auto-deploys on the push.** The GitHub combined status for
   the commit reports the result — for `5500c354`: "Vercel success —
   Deployment has completed" (deployment `J6DSfDUt8uUKaKmQPKQB7V21p6NN`).
   Landings are only called done when the deployment is READY and the
   production head is verified to contain the landing.
3. **Placement is part of the route:** a runtime sidecar file goes under
   `jeerag/` (the `concept_links.json` precedent), never under
   `pyq-bank/` — paths under `pyq-bank/**` (and `jeerag/pyq_bank.py`,
   `jeerag/index.py`, `jeerag/retrieve.py`, `jeerag/webapp.py`,
   `jeerag/config.py`) trigger the `index.yml` workflow, a full bank
   rebuild that recommits `data/index.db` to master.

## 4. Landing guards

Master moves on its own: the `index.yml` bot commits a rebuilt
`data/index.db` (plus `data/diagrams/` and `papers/`) to master whenever
its trigger paths change. The guards exist because of that:

- **Blob-diff the land tree against current master before pushing** —
  the diff must be exactly the intended files. Recorded example: the
  `5500c354` landing diffed as exactly 4 files (1 new, 3 modified); the
  only other local diff, `data/querylog.db`, was a runtime artefact of
  the local check run and was not landed.
- **Re-read the master ref immediately before the ref update** — the
  `5500c354` landing records its base (`31dfff32…`) as re-read
  immediately before the update, with master confirmed not moved.
- **Re-diff the land set in the same minute as the push** — the lesson
  the `555ff24f` job recorded about itself: that landing was built on a
  stale base and its files overwrote three sibling changes (concept-sheet
  index exports, the chapter-note prop, app wiring), which is what
  failed the Vercel build. A diff taken earlier is not evidence about
  the tree being pushed now.
- **Verify the landed blobs at master head after the push** — all 4
  landed blobs for `5500c354` were verified present at head.

## 5. Live proof after deploy

A landing is not done at "deployment completed". The recorded proof for
`5500c354`, run against https://jeerag.vercel.app with no session (the
endpoints are public):

- `GET /api/pyq/drill` with the new filter on (PCM, Main+Advanced,
  2019–2026) → 200, `available = 5036`; the same request in the UI's
  default scored-only mode → 200, `available = 4996`.
- `GET /api/pyq/meta` → `total 19216`, `scoredTotal 18383`,
  `unscoredTotal 833`, and the new `derivedUniqueTotal 4996` — existing
  totals undisturbed by the change.
- `GET /api/pyq/question/<known qid>` → 200, with the new payload fields
  present (`derivedClass`, `clusterSize`).
- **Production bundle check:** the new UI string ("Unique PYQs") found
  inside the precached asset of the production bundle — proof the new
  frontend build, not a cached older one, is what production serves.

The same shape — public endpoint values, existing totals undisturbed,
and a string check inside the production bundle — is the standing
live-proof pattern for frontend landings.
