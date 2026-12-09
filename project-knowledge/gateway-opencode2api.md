# The opencode2api gateway

Suyash's own model gateway — the service that carries jeerag's teacher and
Muse's helper work. It is a fork, a Go program, and it runs on Vercel.

## What it is

- **opencode2api** — a gateway written in Go that sits in front of
  **OpenCode Zen** and re-serves it through the standard API shapes:
  OpenAI Chat Completions, OpenAI Responses, and Anthropic Messages
  (`POST /v1/messages`). Clients that speak any of those three can use
  Zen models without knowing Zen's own protocol; the gateway translates.
- **Lineage:** Suyash's fork `Suydev/opencode2api` of the upstream
  `jasonxu114514/opencode2api`. His fork adds the Vercel entrypoint
  (`cmd/server`) alongside the normal binary (`cmd/opencode2api`).
- **Local clone:** `~/workspace/opencode2api-deploy` — the deploy copy on
  this machine, including `DEPLOY-VERCEL.md` (the fork's own deploy
  notes), `config.example.json`, and the WebUI source under `webui/`.
- The executable includes the management WebUI; it needs no Node.js
  runtime and no database.

## Where it runs

- **Vercel project:** `opencode2api` (project id
  `prj_R0pDYkQjd8oKTS84GxqEJaC2srW2`).
- **Address:** https://opencode2api-peach.vercel.app
- **Auth:** gateway-key auth — clients send the server key as
  `Authorization: Bearer …` (OpenAI-style) or `x-api-key` (Anthropic-style).
- **How the Vercel shape works** (from the fork's deploy notes): Vercel
  gives one port, no config file, and a temp-only filesystem, so the
  wrapper builds its `config.json` from environment variables into the
  temp dir and serves everything on the single `$PORT` — the gateway owns
  `/v1/*` + `/healthz`, the WebUI owns `/api/*` + the dashboard at `/`.
  Before listening it warms up: it retries the model-catalogue refresh
  until a fresh catalogue and a healthy proxy are in place.
- **Consequence of the temp filesystem:** state (catalogue cache,
  rotation, quota counts) resets whenever the Vercel instance recycles;
  the catalogue simply refreshes again. Long streams are bounded by the
  Vercel function duration limit.

## The lane it runs: anonymous free only

- The deployment runs **only the anonymous free lane**:
  `OPENCODE2API_ANONYMOUS=true`, and **no Zen keys and no Go keys** are
  configured. The anonymous lane is OpenCode's keyless free access (the
  upstream `public` credential against `https://opencode.ai/inference`).
- The gateway itself needs **no sign-in** from callers beyond the gateway
  key — there is no user account between a client and the free lane.
- Env keys on the project are sensitive; their values are not recorded
  anywhere in the project records.

## The WebUI

- The management dashboard is served at `/` on the same address when the
  WebUI password env var is set.
- **Dashboard username: `suydev`.**
- Dashboard sessions are per-instance and in-memory, so a recycled
  instance asks for a fresh login.

## Key behaviour — the recycle rule

- **API keys created in the dashboard do NOT survive on Vercel.** The
  config is rebuilt from environment variables every time the instance
  recycles, so anything that exists only in the dashboard's runtime
  state is lost.
- **Only env-var keys persist.** A key that must keep working has to be
  set as an environment variable on the Vercel project, not created in
  the dashboard.

## Rate limits — how the 429s actually behave

- The free lane's **429s are per-IP and per-session — not a shared
  global pool** (Suyash's correction, 2026-12-07).
- Shared egress IPs burn their allowance under heavy traffic; the
  allowance **refills on a rolling window**.
- Practical shape: bursts get throttled, patience gets answers. This is
  why jeerag's teacher and the helper both treat the lane gently — short
  calls pass in conditions where long, repeated calls hit 429s.

## Who uses it

1. **Jeerag's teacher** — production jeerag calls this gateway for its
   model (`deepseek-v4.1-flash-free` through
   `https://opencode2api-peach.vercel.app/v1`); it is jeerag's current
   live lane while the hourly lane watch tests alternatives.
2. **Muse's own helper work** — the scout helper (aider in
   `~/workspace/tools/aider-venv/`, driven by
   `~/workspace/agent-harness/helper.sh`, default model
   `hy4-flash-free`) runs through this gateway. The helper only scouts
   and summarises; its text edits never land — Muse verifies and does
   all editing and deploying. Helper traffic is kept light because the
   free lane 429s under bursts.
