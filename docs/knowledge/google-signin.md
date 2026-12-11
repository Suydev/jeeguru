# Google sign-in — setup record

Last updated: 2026-12-11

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

## Failure 2026-12-11: consent ok, then /login?google=failed

Root cause: `OAUTH_ORIGINS` in `auth.py` listed only the two
vercel.app names. Sign-in starting on `jeeguru.dpdns.org` set the
host-only PKCE verifier cookie on dpdns, but `redirect_to` fell
back to `https://jeeguru.vercel.app/api/auth/google/callback`, so
the callback host never received the verifier and the code
exchange could not run. Proof: live start on dpdns returned a
vercel.app redirect_to; Supabase had created/linked the Google
identity and issued the auth code (`auth.flow_state` row left
unconsumed, `last_sign_in_at` still null).

Fix: every public app name is in `OAUTH_ORIGINS` (vercel.app x2,
dpdns, pages.dev x2, both preview shelves); Supabase allow-list
gained the two preview shelves (25 entries, Management API
2026-12-11). Callback also self-heals once: code without verifier
cookie restarts the flow on the callback host (retry cookie caps
it at one restart). Exchange failures now log status + error_code
server-side only. RULE: a new public domain needs three places —
`OAUTH_ORIGINS`, Supabase allow-list, Google client origins —
before traffic flips, or this exact failure returns.

Second live failure same day: callback URL with code rendered the
landing page, Log in shown, code never exchanged. Cause: Workbox
`navigateFallback` denylist held only `/privacy`, so the service
worker served the cached shell for the callback navigation.
Fix: denylist `/api/`, `/pdfpage/`, `/diagrams/` in
`web/vite.config.ts`; shell rescue in `web/src/main.tsx` exchanges
a stray `?code=` via fetch (not a navigation, shell cannot swallow
it) once per code; shelf worker's `X-Forwarded-Host` now sets the
OAuth origin in `jeeguru/webapp.py` so preview-shelf sign-in keeps
its verifier cookie host. Server callback route itself was proven
healthy by direct request (302) on every domain.
