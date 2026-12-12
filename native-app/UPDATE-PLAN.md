# Update check — signed manifest plan (stub in shell today)

Plain words: the app asks a small file "is there a newer version?" That file
must carry a signature (a stamp only we can make) so nobody else can trick
students into installing a fake update. No signature, no update card.

## What exists now
- `src/config.js` — only file with links: `updateManifestUrls` (mirrors,
  empty = check off), `updatePublicKeyId`, cadence, snooze.
- `src/logic.js` — manifest shape check + decision (show / snoozed /
  mandatory / ignore). Unsigned or wrong-key manifests are refused.
- `src/app.js` — quiet check after first paint, on return to the app, and
  every `updateCheckHours`; dismissible card, 24h snooze, mandatory only
  below `minVersion`, never shown while `body[data-busy="1"]` (mid-answer /
  walk / drill). Download/install is handed to the native layer
  (`JEEGURU_INSTALL_UPDATE`) — the web shell never installs anything.

## Manifest shape (JSON, one per channel)
`version`, `minVersion`, `notes[]` (plain words), `publishedAt`,
`artifact {url, size, sha256}`, `keyId`, `signature`.
Signature = Ed25519 over the canonical JSON without the `signature` field,
made with a private key kept offline / in CI secrets (never in repo/chat).
Public key + `keyId` ship in build config; native layer verifies and
exposes `JEEGURU_VERIFY_MANIFEST(manifest) -> bool` to the shell.
Until that exists the shell trusts nothing and shows no card — by design.

## Platform install (later slices, per DEEP-PLAN.md revision)
- Android sideload flavour: download APK to app-private storage, verify
  sha256 + package id + signing-certificate fingerprint + higher
  versionCode, then system installer (student taps Install). Never silent.
- Play flavour: no install permission, no APK code; Play in-app updates.
- Desktop: Tauri updater plugin with the same signed manifest mirrors.
- Hosting: static manifest + artifacts on existing free shelves, 2+ mirrors
  in config so one dead host cannot strand installed apps.

## Gates before calling it done
Tampered manifest refused; wrong-hash artifact refused; v0.1 -> v0.2 on a
real device with chats/settings surviving; mandatory card only below
`minVersion`; Play flavour proves no install permission.
