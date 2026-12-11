# Vercel setup — exact settings + recreate

Last updated: 2026-12-11. Parent: `docs/knowledge/setup/README.md`.
Note: `docs/SETUP.md` §3/§4 captured 2026-12-10 with project/team
labels that no longer match the live dashboard; this page carries
the verified current state (manual deploys 2026-12-11).

## Role (thin server only)

App screens + sign-in doors + teacher model pass-through (shared
key hidden) + cloud sync copy. Store NOTHING new on Vercel —
GitHub/Cloudflare carry data, student's device carries cache,
Supabase carries accounts/chats. Workers-style heavy compute
does not belong here either; browser-first is the rule
(`docs/knowledge/max-github-min-vercel.md`).

## Current project (verified facts)

- Account `prabhusuyash6@gmail.com`, username
  `prabhusuyash6-4602`, team `team_LWAUy45W757IhYODSABBCdMb`
  (dashboard slug `muse-e66f`), Hobby (free) plan.
- Project name still `jeerag`, id
  `prj_hwqV5hitV0sUdjAwJ3Ox9ZyxUjA3`. Rename to jeeguru is a
  parked cosmetic step. Source: GitHub `Suydev/jeeguru`,
  production branch `master`, python preset, Node 26.x.
- Region `bom1` (Mumbai) — set in `vercel.json`.
- Live: https://jeeguru.vercel.app (primary),
  https://jeeguru.dpdns.org (custom domain, DigitalPlat DNS:
  A @ + TXT _vercel verify record added 2026-12-11, Valid),
  https://jeerag.vercel.app alongside,
  https://jeerag-staging.vercel.app (same project; real DB —
  throwaway accounts only for tests).
- Domains on project (verified 2026-12-11): jeeguru.vercel.app,
  jeeguru.dpdns.org, jeerag.vercel.app,
  jeerag-staging.vercel.app — all Valid;
  `jeerag.work.gd` present but Verification Required (needs TXT
  `_vercel` record at its DNS host + A record; not usable yet).
  `*.pages.dev` addresses can NEVER be added to Vercel (no DNS
  control over Cloudflare's zone) — they stay Cloudflare-only.
- Deployment protection: password off; Vercel SSO protection on
  for all except custom domains (capture 2026-12-10).

## Build shape (in repo, not dashboard)

`vercel.json` drives everything: build
`cd web && npm ci && npm run build`; functions `app.py`
maxDuration 300 s, `api/tts.py` 60 s; rewrites `/privacy` →
`/privacy.html`, `/diagrams/*` → jsDelivr view of repo
`data/diagrams/`; security headers (HSTS, nosniff, frame DENY,
referrer policy); year-long immutable cache for `/vendor/*` and
`/qis/*`; **auto-deploy OFF** via
`git.deploymentEnabled {"*": false, "master": false}`.
Fresh project: pick python preset, let `vercel.json` drive.

## Deploy discipline (standing law)

- **Auto-deploy OFF. Manual deploy only, significant verified
  chunks, on Suyash's word** (checkpoint deploys he authorises
  count). Reason: deployment rate limit hit 2026-12-10.
  Present landed-vs-live plainly; never lobby for a deploy.
- Manual deploy: dashboard Deployments → Create Deployment →
  Production from latest `master`, or Vercel REST
  `POST /v13/deployments?teamId=<team>` with gitSource github
  repoId `1453625928`, ref `master`, target production; poll
  until Ready; verify jeeguru.vercel.app serves the new bundle
  (landed marker in served JS / visible change as a student).
- Rate-limit answer = wait for the window; never retry in a loop.
- **Old deployments auto-delete**: retention policy 1 day
  (Canceled/Errored/Pre-Production/Production) verified on
  2026-12-11. Keep latest + one rollback; delete older by hand
  after each deploy. Function storage grows per deployment —
  this is why cleanup matters on free tier.
- Env change needs a manual redeploy to take effect.

## Environment variables (names only — values never here)

Full table with purpose + where fresh values come from:
`apis-env.md`. Current state: old `JEERAG_*` names still set,
code dual-reads (`envcompat.py` copies `JEERAG_*` → `JEEGURU_*`
when new name unset). Pending rename: add `JEEGURU_*` copies
(Suyash pastes sensitive values), verify deploy, delete old,
rename project. `VITE_GOOGLE_DRIVE_CLIENT_ID` (Config,
Production+Preview) and `GOOGLE_DRIVE_CLIENT_SECRET` (plain
Config at Suyash's order — convert to Secret, remind him) added
2026-12-10.

## Recreate from zero

1. Import `Suydev/jeeguru`, python preset, production branch
   `master`. Confirm `vercel.json` picked up (build command,
   region, auto-deploy off).
2. Domains: add jeeguru.vercel.app (+ jeerag alongside if
   keeping history). Custom domain only if Suyash owns it.
3. Env vars per `apis-env.md` (pooler DB URL, Supabase URL +
   service-role key, LLM base/model/key, hybrid flag, GitHub
   token, Google client id/secret, free-limit/unlimited names).
4. Manual deploy → verify as student (`verify-failures.md`).
5. Retention: Settings → Build and Deployment → 1-day retention
   all types; delete old deployments to latest + rollback.
6. Update Supabase Site URL/allow-list + Google origins if the
   domain differs from the recorded ones.

## Common failures

- Push landed but site unchanged → auto-deploy is OFF by design;
  manual deploy on Suyash's word.
- "Deployment rate limited" → wait; batch bigger chunks.
- Env edited but behaviour same → redeploy manually.
- Function storage quota creeping → old deployments piling up;
  retention + manual delete.
- Login slow / first ask drops → check region bom1, DB pooler
  address, teacher lane health before touching code.
