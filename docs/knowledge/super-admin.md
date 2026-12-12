# Super Admin Panel (Suyash only, read-only)

`/admin` on the JEE Guru website. Only Suyash's elixir account
(`elixir.suyashprabhu@gmail.com`, verified as his app account) can
open it. He sees every student (genuine active first), search,
student detail with counts, every chat, and the full chat.

## How the lock works (two layers, both hard-coded)
1. Server: `admin_panel.py` reads the session account's email from
   the `accounts` table and compares it to the hard-coded owner
   email. Client-sent email is never trusted. Non-admin gets 403
   and no data, even calling `/api/admin-panel/*` directly.
2. Supabase: migration `0011_super_admin.sql` —
   `public.jeeguru_is_super_admin()` checks the JWT email against
   the same hard-coded address; `super_admin_read` SELECT policies
   on accounts/chats/exchanges/settings/deck_entries/pyq_attempts/
   user_reports/admin_audit_log. Anon revoked. No write policy:
   admin is read-only everywhere.

## Rules
- Read-only: no edit/delete of student data in panel or policies.
- Every open (students/student/chat) writes `admin_audit_log`.
- Settings shown as keys only, never values (may hold secrets).
- Fingerprint: solid panels, glass top bar only, lavender accent,
  44px targets (`docs/knowledge/design-fingerprint.md`).
- Genuine active = has chats, not test/dummy-looking, not owner.
