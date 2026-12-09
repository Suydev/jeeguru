# Studify and ARTEX — the side projects

Two projects that sit beside jeerag: Studify, the study workspace jeerag
belongs to, and ARTEX, a separate tool installed on this machine. Existing
things only.

## Studify

- **What it is:** Suyash's open-source study workspace — the umbrella project
  his study products live under.
- **Repo:** `Suydev/studify` on GitHub, **private**.
- **Jeerag's place in it:** jeerag is part of Studify. Jeerag is the member in
  production — it serves the React PWA at jeerag.vercel.app (since
  2026-12-06); the rest of this knowledge base documents jeerag itself.
- **Reference studies:** design and product studies for the workspace are kept
  at `~/workspace/studify-reference/` — first-hand studies of live study
  products (for example a signed-in study of Solvely's whiteboard tutor:
  passage-by-passage board/voice synchronisation, checkpoint behaviour, study
  sets), used as design input.
- **Record note:** the Studify record is brief — beyond the repo, its private
  status, and jeerag's membership, the project files hold no further Studify
  architecture or feature documentation.

## ARTEX

An autonomous penetration-testing console (Go server + web console), from the
repo `BaaRai/ARTEX` (Suyash's fork: `Suydev/ARTEX`). It exists here in two
shapes: a working local install on this VM, and a Vercel deployment that is
built and wired but blocked on startup time. No passwords or credential
values appear in this file; they live only in their protected files on the VM.

### The local install — working

- **Version:** prebuilt **v0.7.1** (official linux-amd64 release,
  SHA-256 verified), installed 2026-12-08.
- **Where it runs:** on this VM, from `/srv/artex/app/`, under two systemd
  services — `artex` and `artex-postgres`, both enabled and active, started
  in that dependency order.
- **Console:** listens on **127.0.0.1:8787, this VM only** — not reachable
  from outside the machine. Health endpoint returns `{"ok":true}`; the admin
  account (username `ARTEX`) is claimed and login is proven, including after
  a service restart. Console screenshots are kept in
  `~/workspace/artex-install/`.
- **Its database:** a **local PostgreSQL 16.4** on the same VM (standalone
  binaries, data at `/srv/artex/pgdata/`, listening on 127.0.0.1:5433 only),
  database `artex` — ARTEX's own migrations created 70 tables. This local
  install does **not** use the hosted database below; the two are separate.
- **Execution mode:** `ARTEX_SANDBOX=off` — the repo's explicit degraded
  mode, where agent commands execute locally on the host as a locked-down
  separate user (uid 10001) instead of in per-task Docker containers. The
  startup isolation self-test passes in this mode. (The Docker-isolated mode
  exists in the repo and is what a Docker-capable VPS install would use.)
- **LLM wiring:** wired to Suyash's opencode2api gateway as an
  OpenAI-compatible provider, model `deepseek-v4.1-flash-free`; proven with a
  real reply through ARTEX's own `POST /api/llm/test`. The free lane is slow
  (23 s for a one-word test reply) and rate-limited, so agent work through it
  is leisurely.
- **Limits of the local install:** no scan target has been configured and no
  end-to-end task has been run; in local mode agent commands use this host's
  tools (the curated scanner image of the Docker mode is not installed here);
  if the VM is ever replaced, `/srv` goes with it — everything needed to
  rebuild is in `~/workspace/artex-install/` or re-downloadable.
- **Records:** `~/workspace/artex-install/REPORT.md` (the full install
  report); the source tree is cloned at `~/workspace/artex/`.

### The hosted database

- A dedicated database named **`artex`** inside the **jeerag Supabase
  instance** (project ref `rpxceoxjsvfvfrgntten`, Mumbai) — a separate
  database in the same instance, distinct from jeerag's own database.
- ARTEX created it itself on first boot (`ensureDatabase`); its existence was
  verified independently through the Supabase connector.
- The Vercel deployment connects to it through Supabase's **session pooler**
  (IPv4) — the direct host resolves to IPv6, which the Vercel container
  runtime cannot route.
- The local VM install does not use this database (it has its own local
  Postgres, above).

### The Vercel attempt — built, wired, blocked on startup time

- **Project:** `artex` on Vercel; URL
  `https://artex-elixirsuyashprabhu-8133s-projects.vercel.app`, behind the
  team's Vercel SSO Deployment Protection.
- **What works, proven in runtime logs:** the container image builds; the
  process boots; the isolation self-test passes; it connects to the hosted
  `artex` database (above). The **PORT fix works**: the fix (commits
  `e2bef4f0` in `cmd/artex/main.go` and `f42e84bb` in the `Dockerfile` on
  `Suydev/ARTEX` main) makes ARTEX listen on Vercel's injected `$PORT`; the
  deployment logs show the banner `listening on :80` with config
  `"addr":":80"` — the port problem is solved.
- **The remaining blocker — startup time:** ARTEX binds its socket only at
  the very end of its boot sequence (after the isolation self-test and after
  opening its stores — migrations, secret-key handling, backfill — over the
  US (iad1) → Mumbai pooler connection). Measured in one invocation: banner
  at T+0, self-test passed ~T+2 s, store opening still in progress at
  ~T+16–18 s — that key-store segment alone takes ~16–18 s — and Vercel's
  startup allowance of ~26–27 s expires before the socket binds. Every
  request therefore fails with HTTP 500 `FUNCTION_INVOCATION_FAILED`
  ("did not accept TCP connections on that port within the startup
  timeout"). On this VM the same boot takes seconds; the wall is the
  cross-region database latency inside a serverless startup budget.
- **Setup state:** unclaimed — the process has never finished starting on
  Vercel, so no setup token has ever been printed there and no admin account
  exists on the hosted database yet.
- **Even past the probe:** the shape would deliver console + API + database
  only — the worker/runner (Docker socket) does not exist on Vercel, and
  local file state does not persist across cold containers (each cold start
  regenerates its secret key, seen in logs). Scans are not claimed for the
  Vercel shape.
- **Status:** left as-is by Suyash's order (2026-12-09). The possible
  remedies — deferring startup work until after the listener binds, or
  moving the database closer — are code changes for a later decision, not
  yet made.
- **Records:** `~/workspace/artex-vercel/REPORT.md` (first attempt),
  `REPORT2.md` (the fix), `REPORT3.md` (PORT fix landed; the startup wall
  measured).

### Warning — the mock demo is not ARTEX

- A second Vercel project, **`artex-web-demo`**, is live at
  `https://artex-web-demo-elixirsuyashprabhu-8133s-projects.vercel.app`. It
  is the repo's own sanctioned Vercel shape for the UI: `NEXT_PUBLIC_MOCK=1`
  — **the whole site runs on mock data with no backend**. It serves the real
  console's UI shell and a mock tasks view with no login; its `/api/health`
  returns the page HTML, not the Go server's health JSON.
- **Never present `artex-web-demo` as real ARTEX.** The real ARTEX is the
  local install on this VM (working) and the `artex` Vercel project
  (blocked on startup time, above).
