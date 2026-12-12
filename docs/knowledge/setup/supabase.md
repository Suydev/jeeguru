# Supabase setup — exact settings + recreate

Last updated: 2026-12-11. Parent: `docs/knowledge/setup/README.md`.
Older capture: `docs/SETUP.md` + `docs/REBUILD-DATABASE.md` +
`docs/database-schema.sql` (read them; this page is the current
truth where they differ).

## What Supabase holds (and never holds)

Accounts, sessions, chats (full text, never summaries), Doubt
Deck, settings, PYQ attempts, walk records/cache, runs, error
logs, login attempts, free-limit usage days. **Never**: PYQ bank,
notes, figures, sheets — those live on GitHub/Cloudflare.
**Never mix** with Isotope's Supabase project/account; JEE Guru
has its own dedicated account (owner suyashprabhu@proton.me,
sole Owner, MFA off at last check 2026-12-10).

## Current project (verified facts)

- Project ref `rpxceoxjsvfvfrgntten`, region Mumbai
  (`ap-south-1`), Postgres 17, status ACTIVE_HEALTHY at capture.
- Dashboard name may still show the old name (jeerag); renaming
  the project display name is cosmetic and optional.
- An unused Tokyo starter project exists in the account; delete
  decision parked with Suyash — do not delete without his word.
- Supabase Storage is NOT used. No buckets.
- App connects through the **transaction pooler** (port 6543),
  never the direct database address — direct form makes cloud
  routes fail with a misleading "not configured" error.

## Auth settings (exact)

- Sign-up enabled. Confirm email OFF (`mailer_autoconfirm` true):
  new account works instantly. Known open item: turning confirm
  on needs a real sender first (built-in sender caps at
  2 emails/hour; password reset is fragile until custom SMTP).
- Email + password offered by the app; Google provider enabled
  (client from `google.md`; secret pasted dashboard-to-dashboard
  into Supabase → Authentication → Providers → Google).
- Two layers on purpose: app's own accounts/sessions (30-day
  sessions, argon2id hashes, `auth.py`) linked to Supabase Auth
  identities (`supabase_auth.py`, migration 0004). Google sign-in
  is server-side PKCE through Supabase; browser never holds a
  Supabase token. Flow + code map:
  `docs/knowledge/google-signin.md`.
- Session token life 3600 s; refresh rotation on, reuse 10 s.
- Password rules: app layer minimum 8 (security audit fix);
  Supabase Auth layer minimum 6, no mix rule, leaked-password
  check off, CAPTCHA off (Turnstile is the parked option).
- Rate limits (Auth layer): email 2/hour, OTP 30, verify 30,
  token refresh 150, anonymous 30, SMS 30. App-layer rate limits
  are separate (see `apis-env.md`).
- Email templates: Supabase defaults, no custom wording.
- MFA TOTP enabled in config; app does not offer it to students.

## URL configuration (exact, verified 2026-12-11)

Site URL: `https://jeeguru.vercel.app`

Redirect allow-list (25 entries, all verified present; dpdns five + preview-shelf six added + re-read via Management API 2026-12-11):
- `https://jeeguru.vercel.app/reset-password`
- `https://jeeguru.vercel.app/login`
- `https://jeeguru.vercel.app/**`
- `https://jeerag.vercel.app/reset-password`
- `https://jeerag.vercel.app/login`
- `https://jeerag.vercel.app/**`
- `https://jeeguru.vercel.app/api/auth/google/callback`
- `https://jeerag.vercel.app/api/auth/google/callback`
- `https://jeeguru-data.pages.dev`
- `https://jeeguru-data.pages.dev/**`
- `https://jeeguru-data.pages.dev/api/auth/google/callback`
- `https://jeeguru.pages.dev`
- `https://jeeguru.pages.dev/**`
- `https://jeeguru.pages.dev/api/auth/google/callback`
- `https://jeeguru.dpdns.org`
- `https://jeeguru.dpdns.org/reset-password`
- `https://jeeguru.dpdns.org/login`
- `https://jeeguru.dpdns.org/**`
- `https://jeeguru.dpdns.org/api/auth/google/callback`
- `https://jeeguru-app-preview.pages.dev` + `/**` + `/api/auth/google/callback`
- `https://jeeguru-preview.pages.dev` + `/**` + `/api/auth/google/callback`

Cloudflare entries were added ahead of upload (Suyash's order) so
sign-in works the moment Pages serves. Custom domain `jeeguru.dpdns.org` (DigitalPlat, Vercel-valid)
added 2026-12-11 in the five forms above; Site URL stays
`https://jeeguru.vercel.app` until Suyash flips primary.
When another custom domain arrives, add its forms the same
way BEFORE flipping DNS.

## Database as code

- `migrations/` applied in filename order (0001 accounts/auth,
  0002 chats, 0003 runs, 0004 auth link, 0005 PYQ attempts,
  0006 walk records, 0007 error logs + walk cache, 0008
  hardening, 0009 usage days). Ledger table
  `_jeerag_migrations` keeps its old name by design
  (append-only, checksummed — never rename/edit old migrations).
- Row-level security ON, unused API-role grants removed (0008).
  Student data own-account only, enforced in the data layer.
- Rebuild: `scripts/rebuild_jeeguru_cloud_db.py` +
  `docs/REBUILD-DATABASE.md`; restore drill passed 2026-12-07.
- Backups: daily scheduled export outside Supabase
  (`scripts/export_jeeguru_cloud_backup.py`; SQL dump + CSVs +
  manifest to Drive folder `jeerag-backups/cloud-db/` and local
  disk). Since 2026-12-12 the daily export is incremental: full
  weekly, delta (changed rows only, upsert dump) on other days;
  restore = latest full dump, then delta dumps in stamp order.
  The live exporter keeps its state beside the exports; a manual
  run must reset that state or the uploaded chain gains a gap.
- Egress (transfer) rules, 2026-12-12 audit + fix: sync pulls are
  incremental (`since` watermark per account on-device, 2-minute
  overlap; full pull only first time or unknown chat), pushes send
  only changed exchanges (payload hash per exchange) and the server
  acks id + updatedAt only (never echoes payloads), deck and
  settings merge onto on-device caches, and the session check is
  read-only (last-seen touched at most hourly). Before this, every
  app load re-downloaded all chats/exchanges/deck: measured pace
  was about 0.85 GB/month of the 5 GB free egress at 75 MAU. Database URL private copy lives in Drive
  `jeerag-backups/jeerag-database-url-PRIVATE.txt` — never in
  repo/chat. Free tier breaks first on DB size + egress; watch
  usage, keep the DB slim (user data only).
  This fix is app-code only: no Supabase dashboard setting was
  changed or needs changing, and no new migration was added —
  the `since` queries use existing `updated_at` columns with the
  account/updated indexes already in `docs/database-schema.sql`
  (chats, exchanges, deck_entries; settings is keyed by account).

## Recreate from zero

1. Dedicated Supabase account (never Isotope's). New project:
   Mumbai region, Postgres 17, strong database password set by
   the human/agent with access (secure store only).
2. Apply every file in `migrations/` in filename order; confirm
   ledger rows for all of them.
3. Auth: sign-up on, autoconfirm on, Site URL + redirect list
   above (swap domains if rebuilding under new ones).
4. Google provider: enable after `google.md` client exists;
   paste Client ID + Secret dashboard-to-dashboard.
5. Copy transaction-pooler connection string (Connect →
   Transaction pooler) into Vercel env (name in `apis-env.md`);
   service-role key + project URL likewise. Values never in docs.
6. Verify: sign up throwaway account → ask teacher → chat saves
   → sign out/in → chat still there; Google button round trip
   with a consent test user; reset-password link lands on
   `/reset-password` on the right domain.

## Common failures

- "Not configured" on every cloud route → direct DB address used
  instead of pooler. Fix the env value shape, redeploy.
- Google sign-in bounces → redirect URI in Google client must be
  exactly `https://<ref>.supabase.co/auth/v1/callback`, and the
  app callback must be in the allow-list above.
- Reset email never arrives → built-in sender 2/hour cap or
  autoconfirm state; custom SMTP is the real fix (Suyash creates
  provider account).
- Wrong project edited → check ref before every change; Isotope
  project must never receive JEE Guru changes.

## Student reports (2026-12-12)

More menu -> Report a problem posts to `/api/reports`; the server
stamps the account from the session and inserts into `user_reports`
(migration 0010: category, message capped 2000, page, small context,
status new/seen/fixed/wontfix). RLS on with no policy and no
anon/authenticated grants, same as every table — students cannot read
reports through the API. Review: query `user_reports` where
status='new' newest first in the SQL editor.
