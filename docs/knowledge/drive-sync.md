# Drive sync — knowledge page

Last updated: 2026-12-10. Parent: `CLAUDE.md`.

The student's own Google Drive holds their agent memory files and
Guru Studio creations, in a visible "JEE Guru" folder. The browser
talks straight to Drive (Google sign-in token in memory only); our
server never sees the token or the files. Scope is `drive.file`
only — files this app creates, nothing else in the student's
Drive. Drive is an upgrade, never a gate: without it everything
works on the device, and Settings → Your data export/import shares
the same bundle format (`web/src/lib/studentData.ts`,
`web/src/lib/driveSync.ts`, `web/src/components/shell/YourDataSection.tsx`).

## Google Cloud setup (done 2026-12-10)

- Account: elixir.suyashprabhu@gmail.com (Suyash's).
- Project: `bold-camera-517316-p5`, Google Drive API enabled.
- OAuth consent screen: External, **Testing** — only listed test
  users can connect (elixir.suyashprabhu@gmail.com is the test
  user). Publishing later needs the homepage + privacy URLs:
  https://jeeguru.vercel.app/ and https://jeeguru.vercel.app/privacy
  (page source `web/public/privacy.html`, linked from the landing
  footer; `vercel.json` rewrites `/privacy` to it).
- Web client origins: https://jeeguru.vercel.app and
  https://jeerag.vercel.app.
- Client ID (public configuration, not a secret):
  1014256403648-n6of4rgvhle0mbc5vccsavbjskvn2ia7.apps.googleusercontent.com
  — wired in `web/.env.production` as
  VITE_GOOGLE_DRIVE_CLIENT_ID, so a production build switches
  Drive sync on. A device override (`jeeguru:drive-client-id` in
  localStorage) still wins for testing.
- A client secret exists in Google Cloud Console. It is never
  needed (browser token flow), never used, and never recorded
  anywhere — do not copy it into the repo, docs or chat.

## Live proof (run after the deploy that carries the Client ID)

Consent is in Testing, so connect as the test user
elixir.suyashprabhu@gmail.com:

1. Fresh browser profile → https://jeeguru.vercel.app → sign in to
   JEE Guru (throwaway account is fine; Drive account is elixir).
2. Settings → Your data: Drive section must offer Connect (not
   "not switched on yet"). Connect → Google popup → pick elixir →
   status shows connected as that email.
3. Make one Studio creation + ensure an agent memory file exists →
   Sync now → status shows a fresh last-synced time.
4. Open drive.google.com as elixir: a "JEE Guru" folder exists
   holding the synced files; open one and check its contents match.
5. Second browser profile (or cleared site data): sign in, connect
   the same Drive, sync → the creation and memory file come back;
   open the creation to prove it is usable, not just listed.
6. Sync again with no changes: nothing new is pushed (idempotent),
   and a locally edited copy is kept beside the Drive copy, never
   overwritten (keep-both rule).
7. Disconnect: status clears, files remain in Drive. Screenshot
   Settings → Your data connected + the Drive folder as proof.

Until this proof passes, say "Drive sync wired, live proof owed" —
never "Drive sync works".
