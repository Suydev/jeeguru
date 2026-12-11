# GitHub + data branches setup — exact

Last updated: 2026-12-11. Parent: `docs/knowledge/setup/README.md`.
Route table + Pages limits: `docs/knowledge/max-github-min-vercel.md`.

## Repo and branches

- Repo `Suydev/jeeguru` (renamed from `Suydev/jeerag`
  2026-12-10; old web/raw URLs redirect, Pages does NOT — code
  points at the new name everywhere). Part of private Studify.
  Spare repo `Suydev/jeerag-data` stays empty.
- `master` — app code + notes/papers PDFs (`notes/`, `papers/`)
  + question bank (`pyq-bank/`, per-paper JSON is truth) +
  migrations + docs/knowledge. Production branch for Vercel.
- `data-site` — GitHub Pages payload ONLY: figures `img/`,
  diagrams `dia/`, index pieces `idx/`, `bank/` pieces, page
  text `text/`, sheets, catalogue. Serves at
  https://suydev.github.io/jeeguru/ (HTTPS enforced). Keep under
  Pages limits: site ≤1 GB, bandwidth soft 100 GB/month,
  cache max-age 600 not configurable. Dead weight (notes-PDF
  duplicates) was deleted 2026-12-10; never re-add bulk.
  **Never delete `data-site`.** Scratch branches may be deleted
  only on Suyash's word.
- Student data NEVER in GitHub (public study content only).
  Agent memory files sync via Drive/device, never a public repo.

## Access (PAT shape)

- Pushes via fine-grained PAT helper ONLY: scoped to single
  repo `Suydev/jeeguru`, Contents + Workflows read/write (it can
  land workflow files; the general GitHub connector cannot edit
  `.github/workflows/*` and its pushes notify Suyash — do not
  use it for jeeguru pushes).
- Token value only in secure connector store; helper places it
  per request. Rate limit 5,000 requests/hour — bulk publishing
  spends one request per file blob; plan windows, stop on
  rate-limit 403, resume after refill with local state kept.
- Landing discipline: re-read master ref + blob-diff in the same
  minute, land one large verified chunk, verify landed blobs
  byte-for-byte. Auto-deploy OFF, so landing ≠ live.
- GitHub verification/sudo codes go to the elixir mailbox
  (cloud-browser Gmail), not the Gmail-connector account.

## Pages + publishing pipeline

- Pages source: branch `data-site`, path `/`. Rebuild: publish
  branch first, then enable Pages (Settings → Pages, or
  `POST /repos/Suydev/jeeguru/pages`).
- Publisher: `scripts/publish_browser_data.py` builds pieces
  (catalogue, idx, bank, text, sheets, figures, GuruRank model
  pieces from `models/gururank-tiny/`) with content hashes +
  manifest; browser fetches as needed, resumable byte-range
  downloads, checksum refetch, pinned Cache Storage.
- Workflows: `.github/workflows/index.yml` notes → index →
  publish automation (new PDF on master flows to app; also
  publishes GuruRank pieces every run);
  `.github/workflows/ci.yml` checks. Workflow files land via
  PAT route only.
- Diagrams also served via jsDelivr rewrite `/diagrams/*` →
  repo `data/diagrams/` on master (see `vercel.json`).
- GuruRank Tiny also published on Hugging Face
  (Suyashprabhuu/gururank-tiny, Apache-2.0 base) — public model
  card with honest eval; app downloads pieces from data host,
  model runs in browser RAM (worker, CPU), storage holds only
  the downloaded file. Weak/data-saver devices skip download.

## Data flow (how a student request travels)

1. Browser loads app from Vercel; service worker + device cache
   make repeats instant; silent auto-update, data preserved.
2. Search/ranking on device: SQLite WASM index + GuruRank ONNX
   WASM in a worker (RAM + CPU, screen never freezes).
3. Content pieces fetched as needed from Cloudflare (primary,
   once flipped) or GitHub Pages (fallback today), cached.
4. Teacher ask → Vercel thin pass-through → model lane
   (shared OpenRouter Ember or student BYO key) → streamed
   answer with citations; server routes stay as fallback for
   moved surfaces (kill switch `jeeguru:browser-data=off`).
5. Chats/settings/deck sync to Supabase; memory files +
   creations sync browser ↔ student Drive.

## Yearly update (system, not heroics)

New Main (Jan/Apr) + Advanced (May) papers: ingest official
papers → audit vs official PDFs → topic tags → unique refine →
clean figures (official replacement first, redraw only when no
official copy exists, never strip watermarks) → publish
data-site (+ Cloudflare shards) → update exam-date config.
Notes flow automatic; OCR local Tesseract; figures cut from
page images, never redrawn for notes.

## Recreate from zero

1. Repo with `master` + `data-site` as above; PAT scoped
   Contents+Workflows to this repo; store securely.
2. Enable Pages on `data-site`; verify
   https://suydev.github.io/jeeguru/ serves catalogue + a figure.
3. Workflows present; run index workflow once; confirm publish
   pieces + manifest update.
4. Point Vercel project at repo/master (`vercel.md`); data-host
   config defaults to GitHub Pages until Cloudflare flip.

## Common failures

- Pages 404 after rename → Pages does not redirect; code/config
  must use `/jeeguru/` path and new repo name in API calls
  (helper refuses redirects).
- Publish half-done → rate limit; keep state, resume next window,
  verify manifest hashes before calling it published.
- Site size creeping to 1 GB → prune duplicates, move primary
  to Cloudflare shards, keep GitHub as fallback only.
- Workflow edit rejected → wrong route; use PAT helper.
