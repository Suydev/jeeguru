# REBUILD-DATABASE — how to rebuild jeeguru's database from nothing

Written 2026-12-10, after a full audit and hardening of the live
database. Plain words on purpose: this is the note a human follows on
the bad day when the Supabase project is gone.

**The one-sentence version:** create a fresh Supabase project, run one
command to build every table from the SQL files in this repo, set the
sign-in options, put the secrets back, then pour the student data back
in from the latest backup in Google Drive.

---

## What lives where

| Piece | Home |
|---|---|
| The structure (tables, rules, access locks) | `migrations/` in this repo — the living source |
| The whole structure in one file (snapshot, for reading/emergencies) | `docs/database-schema.sql` |
| The student data | Backups in Google Drive: `jeeguru-backups/cloud-db/` (newest stamp) |
| The settings record (accounts, keys' names, switches) | `docs/SETUP.md` + `docs/setup-snapshot.json` |
| Secrets themselves | **Never in this repo.** A human fetches each one fresh — the list is in step 4 |

## Step 1 — Create the new project

- In jeeguru's own Supabase account (never the Isotope one): new
  project, name `jeeguru`, region **Mumbai (ap-south-1)**, Postgres 17.
- Set a new database password when asked and keep it safe — step 4
  needs it.

## Step 2 — Build the structure (one command)

From a clone of this repo, with the new project's **transaction
pooler** address (dashboard → Connect → Transaction pooler — the
direct address does not work for the app):

```
JEEGURU_CLOUD_DATABASE_URL=<the pooler address> \
    python3 scripts/rebuild_jeeguru_cloud_db.py
```

The script applies every file in `migrations/` in order, each in its
own transaction, and writes a row per file into the
`_jeerag_migrations` ledger with the file's sha256. Re-running it is
safe: it applies only what is new, and it stops if a file that was
already applied has been edited (history is never rewritten — a
schema change is always a new numbered file).

What you should end with: **9 migrations recorded, 14 public tables.**
Check with `python3 scripts/rebuild_jeeguru_cloud_db.py --check`.

No runner available? `docs/database-schema.sql` builds the same
structure in one pass (it does not fill the ledger — prefer the
script whenever possible).

## Step 3 — Restore the sign-in (Auth) settings

In the new project's dashboard → Authentication, set (full record in
`docs/SETUP.md` §2):

- Sign-up **on**; "Confirm email" **off** (new accounts work instantly).
- Site URL: `https://jeeguru.vercel.app`; redirect allow-list:
  `https://jeeguru.vercel.app/reset-password`,
  `https://jeeguru.vercel.app/login`, `https://jeeguru.vercel.app/**`.
- Password minimum length 6; session JWT expiry 3600 s; refresh-token
  rotation on, reuse interval 10 s.
- Email sending starts on Supabase's built-in sender (limit
  2 emails/hour project-wide). For real password-reset volume, connect
  a custom SMTP provider — a manual step needing an account Suyash
  creates (known open item, `docs/SETUP.md` Gap 5).

## Step 4 — Put the secrets back (a human fetches each one fresh)

Values are never written in this repo. The four a rebuild needs:

| Secret | Where it goes | Where a fresh one comes from |
|---|---|---|
| Database password (set in step 1) | Inside `JEEGURU_CLOUD_DATABASE_URL` | Chosen at project creation; resettable in the dashboard |
| `JEEGURU_CLOUD_DATABASE_URL` | Vercel env (production; staging: production + preview) | Built from the new project's pooler address + its database password |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel env (production + preview) | New project → Settings → API keys |
| `JEEGURU_LLM_API_KEY` | Vercel env (production) | The gateway's current personal key (opencode2api project's Vercel env) |
| `JEEGURU_GITHUB_TOKEN` | Vercel env (production) | The fine-grained GitHub PAT scoped to `Suydev/jeeguru` |

The non-secret env values are listed in `docs/SETUP.md` §3.

## Step 5 — Bring the student data back

- Take the **newest** stamp in Drive `jeeguru-backups/cloud-db/`. It
  holds `dump.sql` (all user-data tables in one transaction),
  one CSV per table, and `manifest.json` (row counts + checksums —
  check the dump's hash against the manifest before loading).
- Load it into the rebuilt database: `psql -f dump.sql` (stop on
  error). Password hashes travel as-is, so every student logs in with
  their original password.
- Deliberately **not** in the backup: `sessions` and `login_attempts`
  (students simply log in fresh) and `walk_cache` (a shared cache
  that refills itself). At most the last 24 hours of activity can be
  missing — the backup runs daily.
- The `auth.users` side of Supabase Auth is **not** in `dump.sql`
  (it holds the app-level accounts table; the Auth identities are a
  separate store). After loading, students whose accounts are linked
  to Supabase Auth (the `auth_user_id` column) need their Auth
  identity back: the app's claim flow re-links an existing account to
  a fresh Auth sign-up with the same email — nobody loses chats,
  decks or attempts, because all data keys off the unchanged
  `accounts.id`. Newer backups do not change this; it is the one
  manual-feeling step of a full rebuild, and it is by design (the
  2026-12-07 drill proved the app-data half end to end).

## Step 6 — Prove it works

1. Deploy (or point the existing Vercel project at the new database
   env values and redeploy).
2. Sign up a throwaway account → ask one question → confirm the chat
   saves (the full database round-trip).
3. Sign in as a restored student → their chats, Doubt Deck and
   attempts are there.

---

## The access rules, and why they look empty

Every table has **row-level security switched ON and no policies at
all**. That is deliberate, not unfinished: jeeguru's app never uses
Supabase's data API — it connects straight to Postgres as the table
owner — so the API roles (`anon`, `authenticated`) are meant to reach
nothing. Since the 2026-12-10 hardening (migration `0008`), those
roles also hold **no table grants**, and the migration ledger
`_jeerag_migrations` has RLS on like every other table (before 0008
it did not — anyone with the project's public anon key could read
and rewrite the ledger; the drill below shows the before/after).
`service_role` keeps its grants and bypasses RLS: it is a
server-only secret and the safety valve, not a student path.

**Rule for future changes:** every new table gets RLS switched ON in
the same migration that creates it, with no policies, exactly like
0001–0008. A table that needs API access is a design decision for
Suyash first, never a silent policy added to make something work.

## The restore drill — 2026-12-10 (structure half: PASS)

Proven on a scratch PostgreSQL 16 on the work machine, using **only**
the files that ship in this repo:

1. Empty database + the rebuild script → all 9 migrations applied in
   order, **14 public tables**, ledger complete.
2. A second empty database built from `docs/database-schema.sql`
   alone → its full structure fingerprint (tables, RLS flags,
   columns, defaults, constraints, indexes, grants — 302 facts)
   is **identical** to the migrations-built database.
3. Access proof, on a scratch database dressed up with Supabase's
   roles and default grants: **before** 0008, the `anon` role could
   read all 8 ledger rows and was allowed to delete from the ledger,
   while the data tables correctly showed it 0 rows; **after** 0008,
   `anon` and `authenticated` get "permission denied" everywhere and
   hold no grants, `service_role` is untouched, and all 14 tables
   report RLS on.
4. Smoke test: one row inserted and read back in each of the 13 data
   tables (accounts → error_logs) on the hardened build — all pass.
5. The same three fixes were applied to the **live** database the
   same day (via migration 0008) and re-verified there: ledger at
   9 rows, 0 tables without RLS, 0 grants for anon/authenticated,
   service_role intact, and every table's row count unchanged.

What this drill does **not** re-prove: the data half (loading a real
backup and logging in as a restored student) — that was proven
end-to-end in the 2026-12-07 drill and is covered daily by the
backup job's own manifest checks. This drill covers structure and
access rules; the 2026-12-07 drill covered data.
