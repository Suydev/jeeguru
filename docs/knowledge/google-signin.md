# Google sign-in — setup record

Last updated: 2026-12-10

"Continue with Google" on log-in + sign-up. Server-side PKCE flow
through Supabase Auth (no Supabase client or token in the browser):
`/api/auth/google` -> Supabase authorize (provider=google, S256
challenge, verifier in an HttpOnly cookie) -> Google -> Supabase
callback -> `/api/auth/google/callback?code=...` -> code exchanged
server-side -> app's own `jeeguru_session` cookie -> home.
Code: `auth.py` (google_start/google_callback), `supabase_auth.py`
(google_authorize_url/exchange_pkce_code), routes in
`jeeguru/webapp.py`, button in `web/src/pages/auth/AuthForm.tsx`.
Tests: `tests/test_google_signin.py` (stubbed provider).

Account linking: Supabase links a verified Google identity to the
existing Auth user with the same email, so returning students land
on the same `accounts` row (data untouched). Same email under a
different Auth user never merges/duplicates — plain message,
password login still works. New Google students get a fresh row
under the normal signup throttle.

## Dashboard config (required before it works live)

1. Google Cloud (project `bold-camera-517316-p5`, client
   "JEE Guru Web"): add Authorized redirect URI
   `https://rpxceoxjsvfvfrgntten.supabase.co/auth/v1/callback`
   (keep existing JavaScript origins for Drive sync).
2. Supabase dashboard (jeeguru project `rpxceoxjsvfvfrgntten`):
   Authentication -> Providers -> Google: enable, paste the same
   Client ID + Client Secret. Secret lives only there (+ Vercel
   sensitive env if set) — never in code or docs.
3. Supabase Authentication -> URL Configuration: Site URL
   `https://jeeguru.vercel.app`; redirect allowlist add
   `https://jeeguru.vercel.app/api/auth/google/callback` and
   `https://jeerag.vercel.app/api/auth/google/callback`.
4. Consent screen is still Testing: only listed test users can
   sign in with Google until published (needs homepage + privacy
   URLs, both exist now).
