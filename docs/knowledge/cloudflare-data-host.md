# Cloudflare data host — 4 shards built, upload token-blocked (2026-12-11)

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
  `$JEEGURU_CF_WORK/shards/` (default `~/workspace/jeeguru-cloudflare`).
  Data-site files verified against git blob SHA-1 from the branch
  tree; `--from-dir <extracted data-site tarball>` is the fast path,
  otherwise resume-safe download from GitHub Pages. PNG diagrams
  (`$JEEGURU_PNG_DIR`, default `~/workspace/jeeguru-diagram-png/png`)
  verified by sha256. Writes `_headers` per shard + caps assert +
  `shards-manifest.json` (counts, sizes, PNG hashes — living numbers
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

## Shard split (why 4)

Free Pages caps (official docs, checked 2026-12-10/11):
20,000 files/site, 25 MiB/file, static bandwidth free + unlimited,
100 projects/account, drag-and-drop upload caps at 1,000 files
(never use it — direct upload carries the full 20,000).

- `jeeguru-data` — everything except `img/` `dia/` (idx, bank,
  sheets, text). Largest file `idx/.../bank.db` sits just under the
  25 MiB cap; watch it as the bank grows.
- `jeeguru-dia` — `dia/` diagrams + `png/pyq/` dark-board PNGs.
- `jeeguru-img-1` / `jeeguru-img-2` — `img/` figures split by first
  hex digit 0-7 / 8-f, plus `png/notes/` PNGs split the same way.

Exact file counts/sizes: `shards-manifest.json` in the work dir
(regenerated every build). `_headers` per shard: CORS open
(public study files) + year-long immutable cache, 5-minute
revalidate for the catalogue.

## State 2026-12-11

- Shards built locally + SHA-verified (data-site git SHA, PNG
  sha256); see manifest. Nothing uploaded yet.
- **Blocked: token scope.** Token is active but sees no account
  (`GET /accounts` empty, Pages 403, `jeeguru-data.pages.dev` 522).
  Fix (Suyash, dashboard): edit token → Account permissions Pages
  Edit, Workers Scripts Edit, KV Edit, D1 Edit, R2 Edit, Account
  Settings Read; **Account Resources: Include the account** (the
  missing piece); Zone Resources: All zones; reconnect via secure
  flow. Then run `scripts/cloudflare/do_cloudflare.py`.
- Google OAuth + Supabase redirect lists already carry
  `jeeguru-data.pages.dev` and `jeeguru.pages.dev` (added
  2026-12-11, verified) so sign-in works the moment Pages serves.
  Data shards themselves need no auth entries.
- Flip only after live hash proof from each `pages.dev` address;
  deploy on Suyash's word; GitHub remains automatic fallback.
- R2 (bulk storage, zero egress) needs a payment method on file —
  Suyash's call, not added. D1 not used; stay Supabase (sign-in,
  Google, row security).
- Custom domain later (optional, paid): add to the Pages project,
  app config changes one line again.
