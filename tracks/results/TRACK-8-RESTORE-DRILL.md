# TRACK-8 RESTORE DRILL — evidence

Run by the landing coordinator on 2026-12-07 (IST), after the Fable build
round ended with the drill unwritten. The track spec accepts any Postgres
for the rebuild/restore gates (raw TCP to Supabase is blocked from the
build VM; production differs only by DSN), so the drill ran on the local
PostgreSQL 16.15 instance that also serves the jail gate.

## Procedure (all steps actually executed)

1. **Source database** `jeeguru_t8_dev` (local Postgres), built earlier by
   `scripts/rebuild_jeeguru_cloud_db.py` from `migrations/`.
2. **Seeded a real user through the shipped handlers** (`auth.py`,
   `sync.py`, `runs.py` — no hand-written SQL): account `DrillUser`
   (id `acc_EezMcmKKnTWTtSSdUrS_v0p3AjqefnRw`), one chat
   ("Rotational mechanics doubt"), one exchange with a full answer
   payload, one generated walk item attached to that exchange, one Doubt
   Deck entry, and one run created → heartbeated → finished.
3. **Export** with `scripts/export_jeeguru_cloud_backup.py`:
   dump directory `jeeguru-cloud-20261206T185928Z`,
   `dump.sql` sha256
   `1c83b13a589d1ae7965462fc6172c9ac5374f40efd7f4be24724c6f8d909b9a3`.
   Row counts at dump time: accounts 8 · settings 0 · chats 5 ·
   exchanges 1 · generated_items 1 · deck_entries 2 · runs 3.
   (Sessions and login_attempts are deliberately excluded — see the
   export script header.)
4. **Fresh scratch database** `jeeguru_t8_restore` created empty, then
   rebuilt with the one command:
   `scripts/rebuild_jeeguru_cloud_db.py` → all three migrations APPLIED,
   10 public tables.
5. **Loaded the dump** (`psql -f dump.sql`, ON_ERROR_STOP) — clean.
6. **Pointed the shipped handlers at the scratch database** and asserted:
   - login as `DrillUser` with the ORIGINAL password → 200, same account id;
   - login with a wrong password → 401 generic message;
   - chat, exchange (answer text intact), generated walk item (steps
     intact), deck entry and the finished run (status `done`, result
     intact) all readable by the owner;
   - a second account created on the restored database sees NONE of it
     (chats pull empty, run read returns nothing) — isolation holds after
     restore.
7. **Teardown**: scratch database dropped after evidence capture.

## Migration checksums (sha256, as recorded in `_jeerag_migrations`)

- `0001_accounts_auth.sql` — `60947aa1468aab90620e91d7b5ba8b6bc0f41f91b56b62a28c79f193790ca8f4`
- `0002_chats.sql` — `8149ebd5a3a96209c0ff1968bf7d36a1a0c63c9d6fe1a722e2c18341a2dfa433`
- `0003_runs.sql` — `ca485102d3571dcd4ae44bf128c7d8e3c4a4511d907f42f5692713178621aec8`

## Verdict

**PASS.** An empty database + the versioned migrations + a scheduled
export dump reproduce a working system in which a real user logs in with
the original password and finds chats, deck and run state intact, with
per-account isolation preserved. A lost Supabase account therefore loses
at most one backup interval (≤ 24 h) of user data and nothing structural.
