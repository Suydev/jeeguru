# JEE Guru app — workflow, chips, testing

## Idea in easy words
Same JEE Guru web app inside a small Rust shell (Tauri 2). Rust shell = native window, icon, back button, file access. Screens stay web view, so fingerprint/features unchanged. Discord rebuilt screens themselves in Rust GPUI — bigger, months. Ours: Rust around app, not replacing app.

## Rust compiling per chip
Rust code is compiled (translated) separately for each chip family. One source, many builds:
- Android: arm64-v8a (most phones/tablets), armeabi-v7a (old), x86_64 (emulator/rare tablet), universal APK contains all.
- macOS: aarch64 Apple Silicon, x86_64 Intel, universal binary possible.
- Windows: x86_64, ARM64.
- Linux: x86_64, ARM64.
GitHub Actions matrix runs each target on matching runner / cross-compile. Tablet+mobile: same APK, responsive layout (existing app), test 360px phone + 800/1280px tablet widths.

## GitHub build
`.github/workflows/tauri.yml` in repo root (landed copy points here): manual dispatch + tag, matrix above, tauri-action, Android APK/AAB unsigned/debug for sideload proof, signed only with Suyash keystore secrets (never chat/repo). Artifacts uploaded per target.

## Bundled data
v0.1 shell loads https://jeeguru.dpdns.org (always latest, no stale bundle). Bundling map+model (~22MB) next slice after measuring install size + offline proof; search packs on demand from Cloudflare. Honest: first open still downloads packs in v0.1.

## Testing
1. Local: config JSON valid, icon present, frontend loads.
2. GitHub Actions: every matrix job green, artifacts exist.
3. Suyash device: install universal APK (sideload), sign in dummy, home/chat/sheet/PYQ/walk screenshots, back button, rotation/tablet width.
4. No store, no deploy, no secrets in this slice.
