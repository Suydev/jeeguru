# Cloudflare setup — exact settings + recreate

Last updated: 2026-12-11. Parent: `docs/knowledge/setup/README.md`.
Deep page: `docs/knowledge/cloudflare-data-host.md` (shard split,
code map, caps). This page is the account/token/setup record.

## Role

Free Pages hosting for study **data** (notes pieces, bank pieces,
figures, diagrams, sheets) — unlimited static bandwidth.
Server work stays Vercel (Workers free CPU 10 ms/request is too
small for the teacher), accounts/chats stay Supabase (D1 has no
sign-in/Google/row security story for us), R2 not used (needs a
payment method on file — Suyash's call, never add a card).
KV would be config/notice-board only, not data. Own domain is
not free anywhere; `*.pages.dev` is. Bot protection is strong
only on a Cloudflare address; splitting load by visitor is a
paid add-on — split by job instead (files vs server vs DB).

## Current account (verified facts)

- Account email elixir.suyashprabhu@gmail.com, account id
  `327e580469942398d3ec7df3c4e0efcc`, "Default account".
- No domains registered with Cloudflare (verified screenshot
  2026-12-11). No custom domain connected.
- Pages projects planned/built as shards: `jeeguru-data`,
  `jeeguru-dia`, `jeeguru-img-1`, `jeeguru-img-2`
  (free cap 20,000 files/site, 25 MiB/file). Shards built +
  SHA-verified locally 2026-12-11; manifest with living counts
  in the Cloudflare work dir (`shards-manifest.json`), never
  copied into docs.
- Google OAuth origins + Supabase allow-list already carry
  `jeeguru-data.pages.dev` and `jeeguru.pages.dev` (verified
  2026-12-11) so sign-in works the moment Pages serves.

## API token — the exact policy shape (learned the hard way)

Token name in dashboard: `muse`. A token with only a **Zone
policy** (All zones, every permission ticked) still sees **no
account** — Pages/Workers/KV/D1/R2 are account things. The fix
Suyash applied 2026-12-11: **Add new policy → Account**:

- Account Resources: **Include → the account** (the missing
  piece; empty resources = key with powers but no account).
- Permissions (Edit): Cloudflare Pages, Workers Scripts,
  Workers KV Storage, D1, R2; Account Settings Read.
  (Suyash ticked Developer Platform fully — also fine.)
- Zone policy may stay: Include All zones.
- Token value lives only in the secure connector store
  (`custom.cloudflare-api`); never in chat/repo/docs/logs.
  A token cannot expand its own permissions via API — dashboard
  edit by Suyash (or signed-in browser) is the only route.
- Cloudflare sign-in from the AI cloud browser gets blocked
  ("Unable to sign in", no reason — likely agent-browser
  detection; Google/GitHub SSO both failed 2026-12-11). Token
  edits happen in Suyash's own signed-in dashboard.

Verify token after any edit: `GET /accounts` must return the
account (empty list = Account policy/resources still missing);
Pages list must not 403.

## Code map (exact files)

- `web/src/lib/dataHost.ts` — ONE data-address config
  (`dataUrl`/`dataUrls`, primary first, GitHub fallback second).
  Flip = set `VITE_DATA_BASE_URL`, `VITE_DIA_BASE_URL`,
  `VITE_IMG_BASE_URL` (may contain `{shard}` → 1/2 by figure
  name's first hex digit) in `web/.env.production`.
  Rollback = remove the lines. No hard-coded data host elsewhere.
- `scripts/cloudflare/build_shards.py` — builds 4 shards,
  verifies data-site files against git blob SHA-1 and PNG
  diagrams by sha256, writes `_headers` (CORS open for public
  study files, year immutable cache, catalogue 5-min
  revalidate) + manifest + caps assert.
- `scripts/cloudflare/do_cloudflare.py` — ONE command after
  token fix: verify token sees account → rebuild shards →
  create missing Pages projects → direct-upload (wrangler
  protocol; never drag-and-drop, capped 1,000 files) →
  hash-verify live samples → print flip lines. Account id from
  `$JEEGURU_CF_ACCOUNT`, work dir `$JEEGURU_CF_WORK`, PNG dir
  `$JEEGURU_PNG_DIR`; token via connector surrogate only.
- `scripts/cloudflare_pages_prep.py` — audit/headers helper.

## Recreate / first upload

1. Cloudflare account; API token with Account policy above;
   store via secure connector flow; verify `GET /accounts`.
2. Build shards (`build_shards.py`); check manifest caps.
3. Run `do_cloudflare.py`; projects created if missing; upload;
   hash-verify live samples from each `*.pages.dev` address.
4. Only after live hash proof: set flip lines in
   `web/.env.production`, land, manual deploy on Suyash's word,
   verify as student (figures/sheets/search load, GitHub
   fallback still works with Cloudflare blocked).
5. Custom domain later (optional, paid): attach to Pages
   project, add origin/callbacks in Google + Supabase first,
   one-line app config change.

## Common failures

- `GET /accounts` empty / Pages 403 / pages.dev 522 → token has
  Zone policy only or Account Resources empty. Fix policy shape
  above; reconnect token if value rotated.
- Dashboard sign-in fails in agent browser → expected; Suyash
  edits token in his own browser. Never bypass bot checks.
- File over 25 MiB or shard over 20,000 files → re-split; watch
  the bank index piece as the bank grows.
- Flip before proof → dead data address in production. Hash
  proof first, GitHub fallback always kept.
