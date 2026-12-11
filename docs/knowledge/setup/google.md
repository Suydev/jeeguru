# Google setup — OAuth, Drive, consent (exact)

Last updated: 2026-12-11. Parent: `docs/knowledge/setup/README.md`.
Feature pages: `docs/knowledge/google-signin.md`,
`docs/knowledge/drive-sync.md`.

## Current project (verified facts)

- Google account: elixir.suyashprabhu@gmail.com (Suyash's).
- Google Cloud project: "JEE Guru", id `bold-camera-517316-p5`,
  project number `1014256403648`.
- Google Drive API: enabled.
- OAuth web client: "JEE Guru Web". Client ID (public config,
  not a secret):
  `1014256403648-n6of4rgvhle0mbc5vccsavbjskvn2ia7.apps.googleusercontent.com`
  wired in `web/.env.production` as
  `VITE_GOOGLE_DRIVE_CLIENT_ID` (everything `VITE_*` ships to
  browsers — never put a secret there). Device override
  `jeeguru:drive-client-id` in localStorage wins for testing.
- Client secret exists in Google Cloud Console. It is used ONLY
  server-side: pasted dashboard-to-dashboard into Supabase Google
  provider, and into Vercel env `GOOGLE_DRIVE_CLIENT_SECRET`.
  The browser Drive token flow needs the Client ID only — the
  secret is never needed in the browser, never recorded in
  repo/docs/chat. OPEN ITEM: the Vercel copy was stored as plain
  Config at Suyash's order so he could read it; remind him to
  convert it to Secret type.
- Consent screen: External, **Testing**. Only listed test users
  can use Google sign-in/Drive (elixir account is the test
  user). Publishing is unblocked (homepage
  https://jeeguru.vercel.app/ + privacy
  https://jeeguru.vercel.app/privacy exist; source
  `web/public/privacy.html`, `vercel.json` rewrites `/privacy`)
  but NOT yet published — Suyash's call. Until published, say
  "Google wired, test users only", never "Google works for all".

## OAuth client entries (exact, verified 2026-12-11)

Authorised JavaScript origins:
- `https://jeeguru.vercel.app`
- `https://jeerag.vercel.app`
- `https://jeeguru-data.pages.dev` (added ahead of upload)
- `https://jeeguru.pages.dev` (added ahead of upload)
- `https://jeeguru.dpdns.org` (PENDING console add 2026-12-11 — exact origin to add, verify by reopening client)

Authorised redirect URIs:
- `https://rpxceoxjsvfvfrgntten.supabase.co/auth/v1/callback`
  (the one Supabase needs; keep always)
- `https://jeeguru-data.pages.dev/api/auth/google/callback`
- `https://jeeguru.pages.dev/api/auth/google/callback`
- `https://jeeguru.dpdns.org/api/auth/google/callback` (PENDING console add 2026-12-11 — exact redirect to add, verify by reopening client)

Google notes changes may take 5 minutes to a few hours to apply.
New domain later = add origin + callback here AND in Supabase
allow-list (`supabase.md`) before flipping traffic.

## What each Google piece does

- **Sign-in**: app `/api/auth/google` → Supabase authorize
  (provider=google, PKCE S256, verifier in HttpOnly cookie) →
  Google → Supabase callback → app callback → code exchanged
  server-side → app's own `jeeguru_session` cookie. Verified
  Google identity links to the existing account with same email;
  never merges two different accounts. Code: `auth.py`,
  `supabase_auth.py`, routes `jeeguru/webapp.py`, button
  `web/src/pages/auth/AuthForm.tsx`, tests
  `tests/test_google_signin.py`.
- **Drive sync**: browser talks straight to student's Drive with
  scope `drive.file` ONLY (files this app creates). Visible
  "JEE Guru" folder holds agent memory files + Studio creations.
  Token in memory only; server never sees token or files. Drive
  is an upgrade, never a gate; export/import bundle in Settings
  shares the format (`web/src/lib/studentData.ts`,
  `web/src/lib/driveSync.ts`). Keep-both rule: a locally edited
  copy is kept beside the Drive copy, never overwritten.
- **Backups**: scheduled DB export uploads to Suyash's Drive
  (`jeerag-backups/`). Separate from student Drive sync.

## Recreate from zero

1. Google Cloud project (any name; note id + number).
2. Enable Google Drive API.
3. Consent screen: External; app name JEE Guru; homepage +
   privacy URLs above; add test users while in Testing.
4. Credentials → OAuth client ID → Web application "JEE Guru
   Web": origins + redirect URIs exactly as above (swap ref/
   domains if rebuilding elsewhere).
5. Put Client ID in `web/.env.production`
   (`VITE_GOOGLE_DRIVE_CLIENT_ID`) and Vercel env
   `VITE_GOOGLE_DRIVE_CLIENT_ID` (Config, Production+Preview).
6. Paste Client ID + Secret into Supabase Google provider
   (dashboard-to-dashboard). Secret also to Vercel env
   `GOOGLE_DRIVE_CLIENT_SECRET` as **Secret** type.
7. Verify (test user): Google button round trip lands signed in
   on the same account; Settings → Your data → Connect Drive →
   folder appears in Drive → sync → second profile restores.
   Full proof steps: `docs/knowledge/drive-sync.md`.

## Common failures

- `redirect_uri_mismatch` → URI in Google client differs by even
  a trailing slash from what Supabase sends. Copy exact strings.
- "Access blocked / app not verified" for a student → consent
  still Testing and student not a test user. Publish or add user.
- Drive Connect missing in Settings → Client ID not in the
  production build (`web/.env.production` / Vercel env), or build
  predates it. Redeploy manually after env change.
- Origin error in popup → current domain missing from JavaScript
  origins list above.
