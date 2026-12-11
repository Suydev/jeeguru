# Setup docs — recreate JEE Guru from zero

Last updated: 2026-12-11. Owner: Suyash.

Goal: an agent given access to Suyash's Google, Supabase, Vercel,
Cloudflare and GitHub accounts can rebuild the whole setup from
these pages alone, without asking Suyash, and then prove it works.
Secret **values** are never written here — only names, where each
secret is set, and where a human/agent with account access gets a
fresh one. Never paste a secret into chat, code, docs or logs.

## How to use the knowledge base (read this first)

1. `CLAUDE.md` (repo root) — architecture, module map, binding rules.
2. `docs/knowledge/README.md` — index of knowledge pages.
3. `docs/knowledge/big-files.md` — before changing any big file:
   what is written where, dependencies, exact place to change.
4. This folder (`docs/knowledge/setup/`) — every outside service:
   exact settings done, recreate-from-zero steps, verify checks,
   common failures.
5. Feature pages beside this folder (retrieval, walk player, Drive
   sync, Google sign-in, Cloudflare data host, free limit, browser
   search, Studio harness, figure kit, QIS spec).

**Strict rule (Suyash, 2026-12-11 — never forget):** after EVERY
code or setup change, update the relevant knowledge paragraph in
the SAME change. Rewrite what became untrue; never append a log.
If a setting changes in a dashboard, its setup page changes too.
Run `scripts/check_knowledge_base.py` before landing; it flags
named paths that no longer exist and new modules not documented.
No changing numbers (counts, sizes, quotas, moving hashes) in the
knowledge base — point to the living file/dashboard and check its
last-updated time before quoting.

## The whole system in one picture

- **Student browser** (`web/` React PWA): screens, agent harness +
  tools by default, search index on device, GuruRank model in RAM,
  content fetched as needed and cached. No bulk filling.
- **Vercel** (thin server): app screens + sign-in doors + teacher
  model pass-through (shared key hidden) + cloud sync copy.
  Store nothing new on Vercel.
- **Supabase** (own dedicated account/project): accounts, sessions,
  chats (full text), Doubt Deck, settings, attempts, walk records,
  error logs, free-limit usage. PYQ/notes data NEVER in Supabase.
- **GitHub** `Suydev/jeeguru`: code + study content. `master` =
  app + notes/papers PDFs + question bank. `data-site` branch =
  GitHub Pages payload (figures, diagrams, index pieces, bank
  pieces, page text, sheets) at https://suydev.github.io/jeeguru/
- **Cloudflare Pages** (free, unlimited static bandwidth): planned
  primary data host in 4 shards; GitHub Pages stays fallback.
  State + code map: `docs/knowledge/cloudflare-data-host.md` and
  `docs/knowledge/setup/cloudflare.md`.
- **Google**: sign-in (OAuth through Supabase) + student Drive sync
  (browser ↔ student's own Drive, server never touches files).
- **Model lane**: shared free lane via OpenRouter (Ember) or the
  student's own key (BYO, per account, browser-saved, forwarded
  per ask, never stored server-side). Lane parity always.
- **Voice**: Microsoft Edge Neerja only; clips cached on device.

## Pages in this folder

- `supabase.md` — project, Auth settings, redirect list, database,
  migrations, backups, recreate steps.
- `google.md` — Google Cloud project, OAuth client, origins,
  redirects, consent screen, Drive API + scope, verify.
- `vercel.md` — project, domains, env names, deploy discipline,
  retention, recreate steps.
- `cloudflare.md` — account, token policy shape, Pages shards,
  flip/rollback, failures.
- `github-data.md` — repo, branches, Pages, workflows, PAT shape,
  data publishing, yearly update.
- `huggingface-kaggle.md` — GuruRank training on Kaggle (private
  dataset, GPU kernels) + model publish on Hugging Face, exact
  steps, verify, failures.
- `apis-env.md` — every API route group, every env name (never
  values), external APIs used, kill switches.
- `verify-failures.md` — end-to-end proof checklist + common
  failures with causes and fixes.

## Recreate from zero — order that works

Do in this order; later steps need addresses from earlier ones.

1. **GitHub**: repo `Suydev/jeeguru` with `master` + `data-site`
   branches; enable Pages on `data-site`; fine-grained PAT
   (Contents + Workflows, this repo only). See `github-data.md`.
2. **Supabase**: dedicated account → project (Mumbai, Postgres 17)
   → apply `migrations/` in filename order → Auth settings +
   Google provider (needs Google client from step 3; do provider
   after step 3) → note project ref, URL, pooler address.
   See `supabase.md`.
3. **Google Cloud**: project → Drive API on → consent screen →
   web OAuth client → origins + Supabase callback redirect.
   Then back to Supabase: enable Google provider with that client.
   See `google.md`.
4. **Vercel**: import repo (python preset, production branch
   `master`) → domains → env vars (names in `apis-env.md`) →
   confirm auto-deploy OFF (`vercel.json` already carries it) →
   manual deploy. See `vercel.md`.
5. **Supabase URLs**: Site URL + redirect allow-list with the real
   Vercel domains (and Cloudflare domains when they exist).
6. **Cloudflare** (data host): token with Account policy → build
   shards → upload → hash-verify live → flip data-host lines →
   deploy on Suyash's word. See `cloudflare.md`.
7. **Prove it**: run `verify-failures.md` end to end as a student
   (fresh account, real screens, screenshots). Nothing is "set
   up" until that passes. Say plainly what is live, landed-not-
   live, or still owed.

## Access an agent needs (and must never print)

GitHub PAT (repo-scoped), Supabase management access + database
password, Vercel account access, Google Cloud console access,
Cloudflare API token (Account policy — see `cloudflare.md`),
OpenRouter key for the shared lane. Each lives in its secure
store/dashboard only. If a step needs a secret value, the agent
with account access fetches/sets it dashboard-to-dashboard; it
never travels through chat or files.
