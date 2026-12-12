# Super Admin Panel (Suyash only, read-only)

`/admin` on the JEE Guru website. Only Suyash's two owner accounts
(`elixir.suyashprabhu@gmail.com` and `prabhusuyash6@gmail.com`,
both verified as his app accounts) can open it. He sees every student (genuine active first), search,
student detail with counts, every chat, and the full chat. Lists
load one page at a time (100 rows, Load more); a blocked visitor
sees only the refusal — no search box, no list shell.

## How the lock works (two layers, both hard-coded)
1. Server: `admin_panel.py` reads the session account's email from
   the `accounts` table and compares it to the hard-coded owner
   emails. Client-sent email is never trusted. Non-admin gets 403
   and no data, even calling `/api/admin-panel/*` directly, and
   the denied attempt itself is written to `admin_audit_log`
   (`denied_students` / `denied_student` / `denied_chat`).
   `/api/admin-panel/*` is rate-limited per IP (`admin_panel`
   bucket in `jeeguru/webapp.py`, 60/min — session rotation does
   not reset it).
2. Supabase: migrations `0011_super_admin.sql` +
   `0013_super_admin_second_owner.sql` —
   `public.jeeguru_is_super_admin()` checks the JWT email against
   the same two hard-coded addresses; `super_admin_read` SELECT policies
   on accounts/chats/exchanges/settings/deck_entries/pyq_attempts/
   user_reports/admin_audit_log. Grants are rebuilt from zero:
   ALL privileges revoked from PUBLIC, anon and authenticated,
   then SELECT alone granted back to authenticated (a fresh
   Supabase project grants broad privileges by default, so a
   rebuild must not inherit write access). No write policy:
   admin is read-only everywhere.

## Rules
- Read-only: no edit/delete of student data in panel or policies.
- Every open (students/student/chat) and every denied attempt
  writes `admin_audit_log`.
- Deleted chats are never readable, including by direct id
  (`deleted_at IS NULL` on the chat lookup); student lists and
  last-active ignore deleted chats too.
- Paged + trimmed: `limit`/`offset` on every list (page capped at
  200), responses carry `has_more`; exchange payloads never leave
  the server whole — only the question and the chosen answer text.
- Settings shown as keys only, never values (may hold secrets).
- Fingerprint: solid panels, glass top bar only, lavender accent,
  44px targets (`docs/knowledge/design-fingerprint.md`).
- Genuine active = has chats, not test/dummy-looking, not owner.
- Tests: `tests/test_admin_panel.py` (denied audit, deleted-chat
  filter, paging, field trim, migration grant order) and the
  admin-panel bucket in `tests/test_rate_limits.py`.
