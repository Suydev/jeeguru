# TRACK-8 STORAGE DECISION — record

## Decision

jeeguru's user data lives in Supabase Postgres on the **dedicated jeeguru
account** (connector `custom.supabase-jeeguru` — never the Isotope org
account):

- Organisation: `jeeguru` (`vxcmexhgvnxifrhbwuvl`)
- Project: `jeeguru`, ref `rpxceoxjsvfvfrgntten`, region **ap-south-1
  (Mumbai)**, Postgres 17, created 2026-12-06, status ACTIVE_HEALTHY at
  creation and re-verified at landing.
- The account's Tokyo starter project (`fezjkpmpiaierqrwyyhl`) is
  untouched and out of bounds.

## What is stored — and only this

Per Suyash's final spec (2026-12-06): (1) users, (2) their password
(argon2id hash — enforced by a CHECK constraint `password_hash LIKE
'$argon2id$%'`), (3) all their chats (with exchanges and the generated
items — including generated walks — attached to them, stored once each,
full text), (4) their settings, (5) their Doubt Deck. Auth internals
(sessions, login_attempts) and transient generation state (runs) carry no
user content. The PYQ database, notes, index and diagrams NEVER touch
Supabase — they come from the GitHub repo.

## Three-axis decision (from the track spec, not re-opened)

(a) **Adapter fit:** Postgres over a pooled transaction-mode connection
fits Python/Vercel without a vendor SDK in the hot path — the app uses
psycopg3 directly, prepared statements disabled, one short-lived
connection per call; the pooler owns pooling.
(b) **₹0:** the dedicated account's free tier; any charge is gated.
(c) **First-login migration:** JSONB accepts the current local
chats/deck payloads as an upload without deleting local data.

One-line losses: hosted SQLite lost on adding a second vendor and a
thinner Python path for no gain; Vercel storage lost on third-party
marketplace continuity and free allowances.

## Free-tier limits (the budget this design is lean against)

500 MB database, 1 GB file storage (unused — no blobs), 5 GB egress /
month, 2 projects per account, projects pause after a week of
inactivity. The pause policy is the one operational risk: a paused
database surfaces as a login failure. Mitigations in place: the app
returns an honest 503 (never a 500) when the DSN is unset/unreachable,
and the daily backup export (below) reads the database every 24 h,
which is itself activity; unpausing is a one-click dashboard action and
the schema/data survive it (DB-as-code + dumps make even a lost project
recoverable — see TRACK-8-RESTORE-DRILL.md).

## Connection

Production connects through the **transaction-mode pooler** (port 6543)
via the single env var `JEEGURU_CLOUD_DATABASE_URL` on the Vercel jeeguru
project. The value is set by the coordinator only; it is never committed,
logged or written in any document.

## Rules recorded

- **Name uniqueness is case-insensitive** (`name_key = lower(name)`,
  UNIQUE). Coordinator's call, recorded here per the brief.
- **Last-writer-wins** on `updated_at` for sync; soft deletes via
  `deleted_at`. Offline two-device edit conflicts can drop the older
  edit — accepted for simplicity.
- **No password reset exists.** The login page says so in its copy.
- RLS is enabled with no policies on every table: PostgREST roles are
  denied everything; the app connects as owner over the pooler.

## Per-user footprint estimate (hard-constraint arithmetic)

Text only, each message stored once:

- account row + settings: ≈ 1.5 KB
- one chat: 20 exchanges × ≈ 4 KB payload ≈ 80 KB
- generated walks attached: 10 × ≈ 8 KB ≈ 80 KB
- Doubt Deck: 100 cards × ≈ 0.5 KB ≈ 50 KB
- runs: transient, ≈ 5 KB live at a time

Typical active user ≈ **0.2 MB**; a heavy user (5× the above) ≈ 1 MB.
The 500 MB free database therefore holds roughly **2,500 typical users**
(or ~500 heavy users) before any paid step — comfortably a real user
base for a single-student-first launch, with the daily export keeping an
exit open at every point.

## Backup

`scripts/export_jeeguru_cloud_backup.py` exports all user-data tables
(SQL dump + CSVs + manifest with sha256s) — scheduled daily by the
coordinator to the user's private Drive folder
`jeeguru-backups/cloud-db/` (RPO ≤ 24 h). Restore is proven:
TRACK-8-RESTORE-DRILL.md.
