# Cloudflare data host — migration prep (2026-12-10)

Suyash's order: data comes from Cloudflare (unlimited free bandwidth
for static files), GitHub stays fallback. Account not connected yet;
everything below is ready so the flip is one config line.

## What changed in the app

- `web/src/lib/dataHost.ts` is the ONE config for the data address.
  Every index piece, sheet, question body and figure fetch points
  through it. No hard-coded data host anywhere else.
- Fetches try primary first, fallback second. Today primary =
  GitHub Pages, behaviour unchanged. After the Cloudflare copy is
  proven, set `VITE_DATA_BASE_URL` in `web/.env.production` to the
  Cloudflare address; GitHub becomes automatic fallback.
- `img/` and `dia/` can live on their own Pages projects
  (`VITE_IMG_BASE_URL`, `VITE_DIA_BASE_URL`) because of the file cap
  below. `VITE_IMG_BASE_URL` may contain `{shard}` (replaced by 1/2
  from the figure name's first hex digit) to split figures across
  two projects.

## Cloudflare Pages free limits (official docs, checked 2026-12-10)

Source: developers.cloudflare.com/pages/platform/limits and
/pages/get-started/direct-upload; static-asset requests and bandwidth
are free and unlimited on every plan (Pages pricing docs).

- 20,000 files per site (free), 100,000 paid.
- 25 MiB maximum single file.
- 500 builds/month (Git integration); direct upload via wrangler
  does not spend builds the same way — we use direct upload.
- 100 projects per account, 100 custom domains per project.
- `_headers`: max 100 rules. Pages already sends
  `Access-Control-Allow-Origin: *`; our `_headers` states it anyway
  plus year-long cache for content-hashed pieces, 5-minute
  revalidate for manifest/catalogue.
- Drag-and-drop upload caps at 1,000 files — never use it; wrangler
  direct upload carries the full 20,000.

## Our data site against those limits (measured 2026-12-10)

Data-site branch: 30,388 files, ~601 MB. One Pages project does NOT
fit the free file cap. Split plan (script:
`scripts/cloudflare_pages_prep.py audit --site <data-site-dir>`):

- `jeeguru-data`: everything except img/ and dia/ (~470 files:
  idx, bank, sheets, text) — fits easily.
- `jeeguru-dia`: dia/ diagrams, 6,036 files — fits.
- `jeeguru-img-1` + `jeeguru-img-2`: img/ figures, 23,878 files,
  sharded by first hex digit (~11,900 each) — fits.
- Largest single file: idx bank.db ~25.3 MB decimal = ~24.1 MiB,
  under the 25 MiB cap but close. Watch it as the bank grows;
  splitting bank.db or shrinking it is the fix when it nears cap.
- Two index generations are kept on the site (current + previous);
  that doubles idx size. On Cloudflare the same rule can stay —
  file count, not size, is the binding limit.

## Publish pipeline (after account connect)

1. Existing pipeline keeps publishing to the GitHub data-site branch
   (source of truth + fallback, unchanged).
2. `scripts/cloudflare_pages_prep.py headers --out <dir>` writes
   `_headers` into each project dir; audit checks caps before upload.
3. Direct upload per project (token + account id from environment,
   never chat, never committed):
   `npx wrangler pages deploy <dir> --project-name=jeeguru-data --branch=main`
   (same for jeeguru-dia, jeeguru-img-1, jeeguru-img-2).
4. Prove: fetch manifest + a figure from each pages.dev address,
   compare hashes with GitHub copies.
5. Flip: set the three `VITE_*_BASE_URL` lines in
   `web/.env.production`, deploy on Suyash's word, live-check.
   GitHub remains fallback in code; rollback = remove the lines.

## Connect guide for Suyash (easy words)

1. Create a free Cloudflare account (cloudflare.com → Sign up).
   No card needed for Pages free.
2. Connect it here when Muse sends the connect link — approve
   access; never paste a token or password in chat.
3. Muse creates the four Pages projects above and uploads the data.
4. We prove the Cloudflare copies match GitHub, then flip the app
   config and deploy on your word.
5. Custom domain later (optional): buy/own a domain, add it to the
   Pages project in Cloudflare dashboard, DNS records as shown.
   The app config changes one line again; students see no break.
