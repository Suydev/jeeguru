# SETUP — jeeguru's settings and setup, as code

Written 2026-12-10 on Suyash's order: not just the database tables — the
**whole setup** must be recorded well enough that jeeguru could be rebuilt
on a fresh Supabase account and a fresh Vercel account from this record
alone. Everything below was read live from the running systems on
2026-12-10 (Supabase Management API, Vercel API, the repo, and the
scheduler), not remembered.

**Secret rule for this file:** secret *values* are never written here —
no passwords, keys or tokens. For each secret this record gives only its
name, where it is set, and where a human gets a fresh one during a
rebuild. Machine-readable copy of the same facts:
[`docs/setup-snapshot.json`](setup-snapshot.json).

---

## 1. What was already kept as code before today

### Database migrations (the tables)

`migrations/` in this repo, applied in filename order:

| File | Applied (per the database's own `_jeerag_migrations` tracker) |
|---|---|
| `0001_accounts_auth.sql` | 2026-12-06 |
| `0002_chats.sql` | 2026-12-06 |
| `0003_runs.sql` | 2026-12-06 |
| `0004_auth_link.sql` | 2026-12-09 |
| `0005_pyq_attempts.sql` | 2026-12-09 |
| `0006_walk_records.sql` | applied — see the gap note below |
| `0007_error_logs.sql` | applied — see the gap note below |
| `0007_walk_cache.sql` | applied — see the gap note below |
| `0008_db_hardening.sql` | 2026-12-10 |

Live tables in the database today (14, `public` schema):
`_jeerag_migrations`, `accounts`, `chats`, `deck_entries`, `error_logs`,
`exchanges`, `generated_items`, `login_attempts`, `pyq_attempts`, `runs`,
`sessions`, `settings`, `walk_cache`, `walk_records`.

> **Gap 1 — the tracker is behind. RESOLVED 2026-12-10.** The
> `_jeerag_migrations` table only had rows for 0001–0005, but the
> tables from 0006 and both 0007 files (`walk_records`, `walk_cache`,
> `error_logs`) existed live, so those files *were* applied — just
> not recorded in the tracker. Migration `0008_db_hardening.sql`
> backfilled the three missing rows with the files' true checksums;
> the ledger now records all 9 migrations. The same migration also
> switched row-level security ON for the ledger itself (it was the
> one table without it) and removed the unused API roles'
> (anon/authenticated) default table grants — the full audit and
> drill record is in `docs/REBUILD-DATABASE.md`, and the complete
> current structure as one SQL file is `docs/database-schema.sql`.
> On a rebuild, apply every file in `migrations/` in filename order.

### Backups

- Scheduled job `jeeguru-cloud-db-backup`, daily at ~07:27 IST.
  Last run 2026-12-09 07:29 IST — succeeded. Next run 2026-12-10 ~07:27 IST.
- Each run writes a full SQL dump (`dump.sql`) plus one CSV per table and
  a `manifest.json`. Local snapshots are kept in
  `~/workspace/jeeguru-t8-backup/out/` on the work machine (latest:
  2026-12-09, 2.1 MB and growing with the data); the job also uploads to
  Google Drive.

### App config in this repo

- `config.json` — local-development defaults only: model base URL is a
  localhost address, model `glm-5.3-flash-free`, temperature 0.7,
  rerank off, fusion `rrf`, CRAG on, hybrid retrieval on. Production
  never runs on these values — the Vercel environment variables below
  override them. (The file also carries an `llm_api_key` field holding a
  local-dev value; its value is deliberately not copied into this
  record, and production ignores it.)
- `config.json.example` — the template a fresh clone starts from.
- `vercel.json` — the build/deploy shape: build command
  `cd web && npm ci && npm run build`; function time limits
  `app.py` 300 s, `api/tts.py` 60 s; `/diagrams/*` is rewritten to the
  jsDelivr CDN view of this repo's `data/diagrams/` folder.

---

## 2. Supabase — the jeeguru project (captured live 2026-12-10)

| Fact | Value |
|---|---|
| Account | jeeguru's own dedicated Supabase account (never the Isotope one) |
| Organisation | slug `vxcmexhgvnxifrhbwuvl`, name "jeeguru" |
| Project | name `jeeguru`, ref `rpxceoxjsvfvfrgntten` |
| Region | `ap-south-1` (Mumbai) |
| Engine | Postgres 17 |
| Status | ACTIVE_HEALTHY |

### Sign-in (Auth) settings — read from the project's Auth config

| Setting | Value |
|---|---|
| Sign-up | **enabled** (`disable_signup` = false) |
| Confirm email | **off** — `mailer_autoconfirm` = true, so a new account works instantly |
| Email sign-in | enabled; magic-link sign-in is not disabled in config, but the app itself only offers email + password |
| Email sending | **No custom SMTP is set** — Supabase's built-in sender is in use, with its project-wide limit of **2 emails/hour** (`rate_limit_email_sent` = 2). This is why password-reset email is fragile; see Gap 5 |
| Session token life | JWT expiry 3600 s (1 hour); refresh-token rotation **on**, reuse interval 10 s |
| Password rules (Supabase Auth layer) | minimum length 6; no required character mix; leaked-password (HIBP) check off |
| CAPTCHA | off |
| Rate limits | email sent 2/hour · OTP 30 · verify 30 · token refresh 150 · anonymous 30 · SMS 30 |
| Site URL | `https://jeeguru.vercel.app` |
| Redirect allow-list | `https://jeeguru.vercel.app/reset-password`, `https://jeeguru.vercel.app/login`, `https://jeeguru.vercel.app/**` |
| MFA | TOTP enrol/verify are enabled in config; the app does not offer MFA to students today |
| Email templates | all default Supabase wording (no custom templates switched on) |

Two sign-in layers exist, on purpose: the app runs its **own** account
and session system (the `accounts` / `sessions` tables from migration
0001 — 30-day sessions, argon2id password hashes) and migration 0004
links those accounts to Supabase Auth identities. The table above is the
Supabase Auth layer's config; the app layer's rules live in the repo
code (`auth.py`, `supabase_auth.py`).

### Database settings

- Auth-service connection pool cap: 10 connections (`db_max_pool_size`).
- The app connects through the **transaction pooler** (port 6543), never
  the direct database address — the direct form makes every cloud route
  fail with a misleading "not configured" error (learned the hard way;
  full story in the staging connector notes). The exact pooler address
  for a fresh project comes from its dashboard (Connect → Transaction
  pooler); see Gap 6.
- **Supabase Storage is not used.** No part of jeeguru reads or writes
  storage buckets — notes, diagrams and the question bank live in this
  GitHub repo; the database holds user data only.

---

## 3. Vercel — the main project (captured live 2026-12-10)

| Fact | Value |
|---|---|
| Team | "elixirsuyashprabhu-8133's projects", id `team_6kuYGwkT9daxcsoDiNMx7uYX` |
| Project | name `jeeguru`, id `prj_Ug1X8zoHLVY3EhKxPjz0CYsSSl4T` |
| Framework preset | python |
| Node version | 26.x |
| Source | GitHub `Suydev/jeeguru`, production branch `master`, auto-deploys on push |
| Build shape | driven by `vercel.json` in the repo (see §1) |
| Domains | `jeeguru.vercel.app` (verified) + the two default project domains (`jeeguru-<team>.vercel.app`, `jeeguru-git-master-<team>.vercel.app`) |
| Deployment protection | password protection **off**; Vercel SSO protection **on** for "all except custom domains"; trusted-IP restriction off |

### Environment variables — names, targets, types (values never recorded)

| Name | Target | Type | Where a fresh value comes from on rebuild |
|---|---|---|---|
| `SUPABASE_URL` | production, preview | plain | the new Supabase project's URL |
| `SUPABASE_SERVICE_ROLE_KEY` | production, preview | sensitive (secret) | new project's Settings → API keys |
| `JEEGURU_CLOUD_DATABASE_URL` | present — see Gap 2 | secret | built from the new project's pooler address + database password |
| `JEEGURU_LLM_BASE_URL` | production | plain | `https://opencode2api-peach.vercel.app/v1` (the gateway) |
| `JEEGURU_LLM_MODEL` | production | plain | `deepseek-v4.1-flash-free` |
| `JEEGURU_LLM_API_KEY` | production | sensitive (secret) | the gateway's current personal key (Vercel env of the opencode2api project) |
| `JEEGURU_HYBRID_RETRIEVAL` | production | plain | `true` |
| `JEEGURU_GITHUB_TOKEN` | production | sensitive (secret) | the fine-grained GitHub PAT scoped to `Suydev/jeeguru` |

## 4. Vercel — the staging project (captured live 2026-12-10)

Suyash's second Vercel account (all experiments happen here first;
proven work is then applied to the main account).

| Fact | Value |
|---|---|
| Account | username `prabhusuyash6-4602`, Hobby (free) plan, team `team_LWAUy45W757IhYODSABBCdMb` |
| Project | name `jeeguru-staging`, id `prj_hwqV5hitV0sUdjAwJ3Ox9ZyxUjA3` |
| Framework / Node | python / 26.x |
| Source | GitHub `Suydev/jeeguru` (repo id 1453625928), production branch `master` |
| Domain | `jeeguru-staging.vercel.app` (verified) |
| Database | points at the **real** jeeguru database — Suyash's explicit choice (2026-12-09), so test accounts on staging must use clearly fake names |

Environment variables (7): `SUPABASE_URL` (production+preview, plain),
`SUPABASE_SERVICE_ROLE_KEY` (production+preview, sensitive),
`JEEGURU_CLOUD_DATABASE_URL` (present — see Gap 2, secret),
`JEEGURU_LLM_BASE_URL` / `JEEGURU_LLM_MODEL` / `JEEGURU_HYBRID_RETRIEVAL`
(production, plain), `JEEGURU_LLM_API_KEY` (production, sensitive).
**`JEEGURU_GITHUB_TOKEN` is NOT set on staging** — no copy of the PAT
exists outside its secure store; if staging ever needs to push to
GitHub, Suyash pastes it in the staging project's Settings →
Environment Variables himself.

---

## 5. Scheduled jobs that belong to jeeguru's operation

These live in Muse's scheduler (not in any cloud dashboard), so this
list *is* their record. Times are IST.

| Job | Schedule | What it does |
|---|---|---|
| `jeeguru-cloud-db-backup` | daily ~07:27 | full database backup (SQL dump + CSVs) to disk + Drive |
| `jeeguru-error-watch-daily` | daily ~08:44 | reads the server error log, fixes real bugs |
| `fubrione-lane-watch` | hourly | checks teacher lanes; swaps jeeguru onto the first lane that passes |
| `spidr-wall-watch` | every 2 hours | probes the SpidR wall; resumes downloads after cooldown |
| `jeeguru-unique-pyq-refine-loop` | every 2 hours | keeps refining the derived Unique PYQ set until Suyash says stop |
| `jeeguru-fresh-eyes-bugloop` | hourly | 24-hour fresh-eyes bug hunt (window ends ~2026-12-10 18:45 IST) |
| `infinall-model-watch` | every 6 hours | watches the Opus 5.5 / Fable 5.2 model list |
| `vercel-usage-watch` | daily ~10:49 | Vercel free-tier usage watch |
| `supabase-usage-watch` | daily ~10:45 | Supabase usage watch (owned by the iso-clean goal — listed here because it is part of the same daily watch set) |

---

## 6. The gaps — what cannot be captured as code, and the manual steps

1. **Migration tracker behind** (see §1): 0006 + both 0007 files were
   applied but had no tracker rows. **Resolved 2026-12-10** by
   migration 0008, which backfilled the rows; the ledger now records
   all 9 migrations. Rebuild rule stands: apply all files in order.
2. **`JEEGURU_CLOUD_DATABASE_URL` target/type is not readable** through
   either Vercel account's env-list API (the field comes back redacted).
   On rebuild: set it for production on the main project, and for
   production + preview on staging (per the staging setup record), then
   eyeball it once in the dashboard.
3. **Secret values are never in this record** — by design. A rebuild
   needs a human to fetch/set four secrets: the Supabase service-role
   key, the database password (which also feeds the pooler URL), the
   gateway API key, and the GitHub PAT. §3's table says where each one
   comes from.
4. **Vercel dashboard build fields** (build/install/output/root
   directory) are not exposed by the connector's project read. They are
   covered by `vercel.json` in the repo; on a fresh project, pick the
   python framework preset and let `vercel.json` drive the build.
5. **Email**: with no custom SMTP, a fresh Supabase project lands on
   the same built-in sender with the same 2-emails/hour ceiling. For
   real student password resets at volume, connect a custom SMTP
   provider (Brevo/Resend) — a manual dashboard step needing a provider
   account Suyash creates. Already a known open item.
6. **Pooler detail**: the Management API returned no pooler config in
   this capture. The working shape is recorded above (§2) and in the
   staging connector notes; on rebuild, copy the transaction-pooler
   connection string from the new project's dashboard.
7. **GitHub Pages** (the `data-site` branch serving the static data
   payload at `suydev.github.io/jeeguru/`) is GitHub-side setup, not
   Vercel/Supabase: on a full rebuild, re-enable Pages on the
   `data-site` branch after the branch is published.
8. **The scheduled jobs in §5** exist only in Muse's scheduler. A
   from-scratch rebuild of the whole operation recreates them from
   this list.

## 7. Rebuild checklist (fresh accounts, in order)

1. Create the Supabase project (Mumbai, Postgres 17) in a dedicated
   account; note its ref and set its database password.
2. Apply every file in `migrations/` in filename order.
3. Set the Auth config to §2's table (sign-up on, autoconfirm on,
   site URL + redirect list once the Vercel domain exists).
4. Create the Vercel project from `Suydev/jeeguru` (python preset,
   production branch `master`); confirm `jeeguru.vercel.app` (or the new
   domain) is attached.
5. Set the eight environment variables from §3's table — plain values
   from this record, secrets fetched fresh per the table's last column.
   `JEEGURU_CLOUD_DATABASE_URL` must be the **pooler** address.
6. Deploy; sign up a throwaway account; ask one question; confirm the
   chat saves (database round-trip works end to end).
7. (Optional, staging) repeat 4–6 on the second Vercel account per §4.
8. Re-enable GitHub Pages on `data-site`; recreate the §5 jobs;
   restore data from the latest backup snapshot if migrating real
   students rather than starting empty.


## 8. Deploying — manual only (Suyash, 2026-12-10)

Git pushes do **not** deploy any more. `vercel.json` carries
`"git": {"deploymentEnabled": {"*": false, "master": false}}` (same
gate on the `data-site` branch copy, which Vercel reads for that
branch). Reason: aggressive pushing hit Vercel's deployment rate
limit ("Deployment rate limited — retry in 24 hours") on 2026-12-10.
Standing rule: finish a **large chunk**, verify it, then deploy once,
manually, with the token.

Manual production deploy of current `master` (Vercel REST API, second
account; token value never recorded — it lives in the
`custom.vercel-staging` connector vault):

```text
POST https://api.vercel.com/v13/deployments?teamId=team_LWAUy45W757IhYODSABBCdMb
{
  "name": "jeeguru",
  "project": "prj_hwqV5hitV0sUdjAwJ3Ox9ZyxUjA3",
  "target": "production",
  "gitSource": {"type": "github", "repoId": 1453625928, "ref": "master"}
}
```

Then poll `GET /v13/deployments/<id>?teamId=...` until `readyState`
is `READY` (or `ERROR` — read the build logs, fix, redeploy), and
confirm https://jeeguru.vercel.app serves the new bundle (a recent
landed marker present in the served JS). Redeploying an existing
deployment: same POST with `"deploymentId": "<id>"` and
`forceNew=1` as a query parameter. If Vercel answers with the
deployment rate limit, wait for the window to lift — do not retry in
a loop. Daily work is unchanged otherwise: push large verified
chunks to `master` freely; they simply wait for the next manual
deploy.

## 9. Rename jeerag -> JEE Guru / jeeguru (2026-12-10) — sequence

Student-visible name changed first (landed `91e860c2`); domain
`jeeguru.vercel.app` added alongside `jeerag.vercel.app`. The internal
rename (this section's landing) renames every remaining code name:
Python package `jeerag/` -> `jeeguru/`, storage keys, IndexedDB and
Cache Storage names (copy-migrated on first load, old names kept as
fallback for one release — `web/src/lib/storageMigration.ts`), the
session cookie (`jeeguru_session`, old `jeerag_session` still read),
environment variables (code reads `JEEGURU_*`; `envcompat.py` +
`jeeguru/__init__.py` copy any `JEERAG_*` still set, so nothing breaks
before the dashboard step), hard-coded URLs (raw/jsDelivr/Pages now
point at `Suydev/jeeguru` / `suydev.github.io/jeeguru/`), docs.
Deliberately NOT renamed: the database migration ledger table
`_jeerag_migrations` and the historical files in `migrations/`
(append-only, checksummed), and `docs/setup-snapshot.json` (a captured
record of the pre-rename state).

External steps, IN THIS ORDER (code lands first, deploy last):

1. Rename the GitHub repo `Suydev/jeerag` -> `Suydev/jeeguru`
   (Settings -> General). GitHub redirects old web/raw/jsDelivr URLs,
   but GitHub Pages does NOT redirect: `suydev.github.io/jeerag/`
   dies and `suydev.github.io/jeeguru/` serves the data-site branch.
   That is why the code already points at `/jeeguru/` — it must go
   live in the deploy right after the repo rename, not before
   (before the rename, `/jeeguru/` does not exist yet; walk question
   figures would 404). Re-issue/extend the fine-grained PAT to the
   renamed repo and update the connector + `JEEGURU_GITHUB_TOKEN`.
2. Vercel (both projects): add the `JEEGURU_*` copies of every
   `JEERAG_*` variable — `JEEGURU_CLOUD_DATABASE_URL`,
   `JEEGURU_LLM_BASE_URL`, `JEEGURU_LLM_MODEL`, `JEEGURU_LLM_API_KEY`,
   `JEEGURU_HYBRID_RETRIEVAL`, `JEEGURU_GITHUB_TOKEN` (production
   project), plus `JEEGURU_APP_URL` = `https://jeeguru.vercel.app`
   if `JEERAG_APP_URL` was ever set (otherwise the code default is
   already the new domain). Keep the old names until the deploy is
   verified, then delete them.
3. Supabase Auth dashboard: Site URL -> `https://jeeguru.vercel.app`;
   redirect allow-list -> `https://jeeguru.vercel.app/reset-password`,
   `https://jeeguru.vercel.app/login`, `https://jeeguru.vercel.app/**`
   (keep the old-domain entries until the deploy is verified). Email
   templates are Supabase defaults and carry no app name, so no
   template text changes.
4. Manual deploy (§8), then live-verify as a student: sign-in still
   works (old cookie accepted), chats/deck/settings survive on a
   device that had them, walk question figures load from
   `suydev.github.io/jeeguru/img/…`, diagrams load via the jsDelivr
   rewrite, teacher answers, password-reset email link lands on the
   new domain.
