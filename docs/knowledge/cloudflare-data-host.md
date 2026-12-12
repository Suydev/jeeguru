# Cloudflare data host — LIVE, 4 shards uploaded + flipped (2026-12-11)

Suyash's order: study data comes from Cloudflare Pages (free hosting,
unlimited bandwidth for static files), GitHub stays fallback. Split
into 4 Pages projects ("shards") because one free site caps at
20,000 files. Server work stays on Vercel (thin), accounts/chats on
Supabase — Cloudflare Workers free CPU is too small for the teacher
server. Own domain is not free anywhere; `*.pages.dev` is.

## Code map (exact files)

- `web/src/lib/dataHost.ts` — the ONE config for the data address.
  Every index piece, sheet, question body and figure fetch points
  through it (`dataUrl` / `dataUrls`, primary first, GitHub fallback
  second). No hard-coded data host anywhere else. Flip = set
  `VITE_DATA_BASE_URL`, `VITE_DIA_BASE_URL`, `VITE_IMG_BASE_URL`
  (may contain `{shard}` → 1/2 by figure name's first hex digit) in
  `web/.env.production`. Rollback = remove the lines.
- `scripts/cloudflare/build_shards.py` — builds the 4 shards into
  $JEEGURU_CF_WORK/shards/ (default ~/workspace/jeeguru-cloudflare).
  Data-site files verified against git blob SHA-1 from the branch
  tree; `--from-dir <extracted data-site tarball>` is the fast path,
  otherwise resume-safe download from GitHub Pages. PNG diagrams
  ($JEEGURU_PNG_DIR, default ~/workspace/jeeguru-diagram-png/png)
  verified by sha256. Writes `_headers` per shard + caps assert +
  shards-manifest.json (counts, sizes, PNG hashes — living numbers
  live there, not in this page).
- `scripts/cloudflare/do_cloudflare.py` — ONE command after the token
  fix: verify token sees account → rebuild shards → create missing
  Pages projects → direct-upload each shard (wrangler protocol:
  upload-token, blake3 asset hashes, check-missing, upload,
  upsert-hashes, deployment manifest) → hash-verify live samples →
  print flip lines. Account id from `$JEEGURU_CF_ACCOUNT` env, token
  via the `custom.cloudflare-api` connector surrogate — never in
  chat, never committed. Upload half untested until token scope fixed.
- `scripts/cloudflare_pages_prep.py` — earlier audit/headers helper
  (`audit --site <dir>` checks caps before upload).
- `scripts/cloudflare/sync_pages.py` + `.github/workflows/
  cloudflare-sync.yml` — auto-sync (below). Dry tests:
  `tests/test_cloudflare_sync.py`.

## Shard split (why 4)

Free Pages caps (official docs, checked 2026-12-10/11):
20,000 files/site, 25 MiB/file, static bandwidth free + unlimited,
100 projects/account, drag-and-drop upload caps at 1,000 files
(never use it — direct upload carries the full 20,000).

- `jeeguru-data` — everything except `img/` `dia/` (idx, bank,
  sheets, text). Largest file the idx bank.db sits just under the
  25 MiB cap; watch it as the bank grows.
- `jeeguru-dia` — `dia/` diagrams + png/pyq/ dark-board PNGs.
- `jeeguru-img-1` / `jeeguru-img-2` — `img/` figures split by first
  hex digit 0-7 / 8-f, plus png/notes/ PNGs split the same way.

Exact file counts/sizes: shards-manifest.json in the work dir
(regenerated every build). `_headers` per shard: CORS open
(public study files) + year-long immutable cache, 5-minute
revalidate for the catalogue.

## State 2026-12-11 (live)

- **Uploaded + live:** all 4 shards deployed to Cloudflare Pages
  (jeeguru-data / jeeguru-dia / jeeguru-img-1 / jeeguru-img-2
  `.pages.dev`), 45,734 files total. Live proof: sampled files from
  every shard fetched from the public address, sha256 matched the
  local shard bytes, CORS `*` present. Root of dia/img shards 404s
  (no index file — expected, they serve file paths only).
- **Flipped:** `web/.env.production` sets the three VITE_*_BASE_URL
  lines (img uses `{shard}`); GitHub Pages stays automatic fallback
  via dataHost.ts. Takes effect on the next manual deploy (deploy
  is Suyash's word; auto-deploy stays OFF). Rollback = comment the
  three lines, redeploy.
- Token fix that unblocked it: the token had only a Zone policy
  (All zones); Suyash added an **Account policy** including the
  account with Developer Platform permissions in the dashboard.
  Cloudflare sign-in from the AI browser is blocked (bot
  detection) — dashboard changes are Suyash's phone route.
- Upload lessons baked into do_cloudflare.py: parallel asset
  batches (sequential = ~100 files/batch, hours), retry on
  dropped connections, blake3 needed in /tmp/pylibs
  (`pip install --target /tmp/pylibs blake3`). check-missing
  reports already-uploaded assets as missing until upsert-hashes
  runs, so a resumed run re-uploads harmlessly.
- png/notes diagrams live in the img shards split by file-name
  hash; dataHost.ts routes only img/ and dia/ today, so png/
  paths are not app-wired yet — add routing there before using
  them in the app.
- Google OAuth + Supabase redirect lists carry
  `jeeguru-data.pages.dev` and `jeeguru.pages.dev` (verified
  2026-12-11). Data shards need no auth entries.
- R2 (bulk storage, zero egress) needs a payment method on file —
  Suyash's call, not added. D1 not used; stay Supabase (sign-in,
  Google, row security).
- Custom domain later (optional, paid): add to the Pages project,
  app config changes one line again.
- Refreshing data later: rebuild shards, rerun do_cloudflare.py —
  check-missing uploads only changed assets, new deployment
  replaces the old.

## Auto-sync: push to GitHub, Cloudflare follows (2026-12-11)

Suyash's order: whatever new lands on GitHub, the Cloudflare Pages
shards swap to it automatically, uploading only changed files.

- **How only-changed works:** Pages direct upload is
  content-addressed. `sync_pages.py` lists every shard file
  (path → blake3 asset hash), asks Cloudflare which hashes it lacks
  (check-missing), uploads only those, then creates a deployment
  pointing at the full list. A shard identical to live gets no
  deployment. After deploying it polls the live
  `/_sync-manifest.json` marker in each shard until it matches, and
  checks the live idx/manifest.json generation + catalog sha256
  against the browser-data/ copy on master.
- **Marker + png carry-over:** each shard serves
  `/_sync-manifest.json` (its file-hash list). The next run reads it
  to count changed/removed files and to carry over png/ entries
  when a sync source lacks them — carried hashes
  are already uploaded, so no local file is needed. Guard: a
  dia/img shard with no live marker and no local png/ folder is skipped
  with a warning instead of dropping the PNG diagrams.
  `--allow-drop-png` overrides, deliberately.
- **Triggers:** (1) `index.yml` runs the sync right after publishing
  browser data into `browser-data/` on master (bot pushes never
  trigger other workflows, so it must live in that job); (2)
  `cloudflare-sync.yml` on direct master pushes touching
  `browser-data/**` only, manual dispatch (dry-run option),
  repository_dispatch, and a daily drift catch. That job
  sparse-checks-out `browser-data/` + `scripts/cloudflare` only —
  the data folder, never the whole repo.
- **One-time setup (Suyash, secrets never in chat):** GitHub repo
  Settings → Secrets and variables → Actions → add
  `CLOUDFLARE_API_TOKEN` (Cloudflare dashboard token with Account →
  Cloudflare Pages → Edit, account included) and
  `CLOUDFLARE_ACCOUNT_ID`. Until both exist, sync steps warn and
  skip — publishing to GitHub is unaffected. With them, a failed
  sync fails the job loudly.
- **Bootstrap:** the first sync that can deploy dia/img needs the
  marker seeded with png entries: run once from the local shard
  folders in the jeeguru-cloudflare work dir (connector mode:
  `JEEGURU_CF_CONNECTOR=1` + `JEEGURU_CF_ACCOUNT`), limited to the
  three blocked shards with `--only jeeguru-dia --only
  jeeguru-img-1 --only jeeguru-img-2` so the already-live
  jeeguru-data shard is never re-deployed from stale local
  folders. Before trusting local shards, prove their dia/ and
  img/ files match the current `browser-data/` tree blob for
  blob, and that the png/ files hash-match the shard manifest
  and live samples. After that, CI carries png forward forever.
  png/ now lives in `browser-data/png/` on master, so new PNG
  diagrams land there like any other file. A shard whose source
  folder is empty or missing is always blocked — deploying it
  would wipe the live shard.
- **Manual/dry:** `--dry-run` prints the plan (files, changed,
  removed, carried png per shard) with no token and no upload.
  Frontend shelf projects (app preview) are not covered — data
  shards only.

## Master-only data folder (2026-12-11, Suyash's order)

No separate data branch, no GitHub Pages: everything lives on
`master`, and the published payload is the `browser-data/` folder
(`idx/ text/ bank/ sheets/ dia/ img/ png/ proof/ config.json`),
migrated from the old `data-site` branch by reusing its exact file
blobs (nothing re-uploaded; counts/sizes verified against the
branch tree in the migration report). Rules:

- **Data folder only sync:** Cloudflare sync reads `browser-data/`
  (sparse checkout), never the whole repo. `index.yml` publishes
  the generated payload into `browser-data/` on master
  (`publish_browser_data.py sync`: new/changed copy in,
  deleted/orphaned pieces removed, unchanged untouched;
  `img/ png/ proof/` preserved), commits `[skip ci]`, then syncs
  Cloudflare in the same job.
- **Both-ways incremental to Cloudflare:** `sync_pages.py` uploads
  only hashes Cloudflare lacks (new / changed / missing), deleted
  files drop out of the deployment manifest, unchanged files are
  never re-uploaded, and an unchanged shard gets no deployment.
  Never re-upload everything.
- **`.vercelignore` carries `browser-data/`** so the payload never
  enters the Vercel function bundle.
- **Branch deletion gate (do not delete `data-site` before all
  four):** (1) DONE 2026-12-11 — master `browser-data/` →
  Cloudflare sync runs succeed with both secrets, PNG shards
  bootstrapped, live markers match; (2) DONE 2026-12-11 — live
  jeeguru-data.pages.dev/idx/manifest.json generation
  g-57313b2e4c55 equals master `browser-data/`, bank.db sha256
  verified live (21,949 questions); (3) CODE DONE 2026-12-11 —
  app fallback in `web/src/lib/dataHost.ts` is Cloudflare-only,
  no `suydev.github.io` anywhere in the data host config;
  DEPLOY of this build is still owed before it counts;
  (4) GitHub Pages source disabled — only after (3) is deployed
  and dummy-proven live. Until then `data-site` stays frozen as
  rollback and nothing new lands there. Delete order after
  deploy proof: disable Pages, verify app data still loads,
  then delete `data-site`.

## CSP must name every shard (live defect 2026-12-11)

The page security header (CSP in `jeeguru/webapp.py`
SECURITY_HEADERS) must list all four shard origins
(jeeguru-data / jeeguru-dia / jeeguru-img-1 / jeeguru-img-2
`.pages.dev`) in BOTH `connect-src` (fetching data pieces) and
`img-src` (figure images). It originally named only
`suydev.github.io`; while GitHub Pages was the fallback, blocked
Cloudflare fetches silently fell back and nobody saw it. When
91b1f144 retired the fallback and that build deployed, the
first-load gate could not fetch the manifest at all and showed
"Something interrupted the download — check your connection"
on a healthy connection. Rule: any new data host or shard is
added to `web/.env.production`, `web/src/lib/dataHost.ts` AND
the CSP in the same change; `tests/test_security_gates.py`
asserts the four shard origins stay in the CSP.

## Student-browser data watcher (2026-12-12)

An open tab watches for a new data generation itself
(`web/src/lib/dataWatcher.ts`, started in `web/src/main.tsx`):
every 5 minutes, on tab-visible and on reconnect it fetches
the idx manifest fresh with `cache: no-store`, bypassing the
page-life manifest promise in `web/src/lib/browserData.ts`. Same
generation = nothing. New generation = `syncDataGeneration`
downloads the changed map pieces into Cache Storage
(checksum-verified; unchanged pieces never re-download), stamps
`jeeguru:data-generation`, then reloads through
`requestReloadForDataUpdate` in `web/src/lib/appUpdate.ts` — the
same safe-moment path as app updates, so the swap never lands
mid-answer/walk/drill/draft and never prompts. A failed sync is
silent, keeps the old known generation, and retries next tick.
Pure decision rule: `web/src/lib/dataWatcherCore.ts`, tested by
`web/tests/data_watcher_test.ts`.

## Slow-connection map retries (live defect 2026-12-12)

The study map (the manifest, then the catalogue, both under the data host's idx folder) is
fetched network-first from the single Cloudflare host — fallback is
the same house, so there is no second host to fail over to. It used
to get ONE 8-second try, and every manual Try again repeated the
same 8 seconds, so a slow phone connection failed again and again
("signal timed out" x4) while the host itself was healthy. Now
`web/src/lib/browserData.ts` retries the map by itself with longer
waits (8s, then 20s, then 35s, short pauses between; rules in the
pure `web/src/lib/dataFetchCore.ts`, tested by
`web/tests/data_fetch_core_test.ts` in CI). Only timeouts, dropped
connections and host 5xx retry — a missing piece (4xx) still fails
fast into the server fallback, and ordinary pieces keep the single
8s try. If a saved map copy is already on the device, one normal
try is made and then the saved copy is used, never a long retry
chain; the saved manifest/catalogue/bank-meta are pinned in Cache
Storage beside the GuruRank model so chapter pieces cannot evict
them. The background watcher's fresh-manifest check escalates
8s → 20s and otherwise stays silent until its next tick. Student
words stay plain ("Your study material could not download — your
internet looks slow… tap Try again"); internal step names and
browser jargon never reach the student, including the error log.
