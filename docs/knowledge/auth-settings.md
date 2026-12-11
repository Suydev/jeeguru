# Auth pages + Settings Account group

Concept: every Supabase Auth email template has a real app page, in
app theme only (Apple Liquid Glass navigation, solid content, simple
words, 44px targets). Server routes live in `auth.py`, Supabase calls
only in `supabase_auth.py`, routing in `jeeguru/webapp.py`
(`/api/auth/*`), browser client in `web/src/lib/auth.ts`, pages in
`web/src/pages/auth/` (`AccountPages.tsx` = magic link, invite,
email-link landing; reset/forgot/login/signup/claim beside it),
route table in `web/src/lib/routeGuard.ts`, Settings Account group in
`web/src/components/shell/Panels.tsx` (`AccountGroupSection`).

Flows: magic link (`/magic-link` request, mail lands `/magic-link`
hash token exchanged at `/api/auth/token-session` for the app
session cookie); invite (Settings sends, `/invite` sets password via
the reset exchange); change email (Settings, password re-check,
Supabase confirmation mail, address moves only after confirm);
reauthentication (Settings security check, password + emailed code);
password reset (forgot + `/reset-password`, sessions revoked);
delete account (Settings: button, "Do you really want to delete
your account?", type password, confirm; server re-checks password,
deletes the Supabase user, deletes the `accounts` row — all student
tables cascade from it). Email-link tokens are scrubbed from the
address bar on read. Generic answers for magic/reset (no account
probing). Tests: `tests/test_auth_account_pages.py`,
`tests/test_auth_change_password.py`. Dummy accounts only for live
tests, never a real student account.
