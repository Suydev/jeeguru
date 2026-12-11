# APIs + env names — complete inventory (never values)

Last updated: 2026-12-11. Parent: `docs/knowledge/setup/README.md`.
Route verdicts: `docs/knowledge/max-github-min-vercel.md`.
Secret rule: names + purpose + where set + where a fresh value
comes from. Values never in repo/docs/chat/logs.

## Environment variables

Dual-read: code reads `JEEGURU_*`; `envcompat.py` copies any
`JEERAG_*` still set to its `JEEGURU_*` twin (new name wins).
Dashboard today still carries old names for several — rename
pending (add new, verify deploy, delete old).

| Name | Where set | Type | Purpose / fresh value from |
|---|---|---|---|
| `JEEGURU_CLOUD_DATABASE_URL` (old `JEERAG_…`) | Vercel prod (+preview staging) | secret | Supabase **transaction pooler** URL + DB password (dashboard Connect) |
| `SUPABASE_URL` | Vercel prod+preview | plain | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel prod+preview | secret | Supabase Settings → API keys |
| `JEEGURU_LLM_BASE_URL` (old `JEERAG_…`) | Vercel prod | plain | Shared lane base (OpenRouter `https://openrouter.ai/api/v1` today) |
| `JEEGURU_LLM_MODEL` (old `JEERAG_…`) | Vercel prod | plain | Shared lane model (`meta/muse-ember-1.1:free` today; heavy reasoner — generous max_tokens or empty answers) |
| `JEEGURU_LLM_API_KEY` (old `JEERAG_…`) | Vercel prod | secret | OpenRouter key; Suyash pastes (vault keys cannot be copied out) |
| `JEEGURU_HYBRID_RETRIEVAL` (old `JEERAG_…`) | Vercel prod | plain | `true` — hybrid retrieval on |
| `JEEGURU_GITHUB_TOKEN` | Vercel prod | secret | Fine-grained PAT, `Suydev/jeeguru` Contents+Workflows |
| `JEEGURU_APP_URL` (old `JEERAG_…`) | Vercel if set | plain | `https://jeeguru.vercel.app` (code default already) |
| `VITE_GOOGLE_DRIVE_CLIENT_ID` | Vercel Config prod+preview + `web/.env.production` | public | Google OAuth Client ID (`google.md`) |
| `GOOGLE_DRIVE_CLIENT_SECRET` | Vercel prod+preview | secret (convert from plain Config) | Google Cloud Console client secret; server-side only |
| `JEEGURU_FREE_ANSWERS_PER_DAY` | Vercel optional | plain | Free-limit override (default in `free_limit.py`: 60) |
| `JEEGURU_FREE_WALKS_PER_DAY` | Vercel optional | plain | Free-limit override (default 10) |
| `JEEGURU_UNLIMITED_EMAILS` | Vercel optional | plain | Extra unlimited accounts (Suyash's elixir account exempt server-side by DB email; browser cannot fake) |
| `VITE_DATA_BASE_URL` / `VITE_DIA_BASE_URL` / `VITE_IMG_BASE_URL` | `web/.env.production` when flipped | public | Cloudflare shard addresses (`cloudflare.md`); unset = GitHub Pages |
| `JEEGURU_CF_ACCOUNT` / `JEEGURU_CF_WORK` / `JEEGURU_PNG_DIR` | local agent env only | plain | Cloudflare scripts (`cloudflare.md`); never committed |

Local dev: `config.json` (gitignored; template
`config.json.example`) — production never runs on it.

## App API route groups (server = Vercel thin layer)

Auth/session: `/api/auth/*` (login, signup, claim, reset,
google start/callback, session). Teacher/model doorway:
`/api/chat`, `/api/answer`, `/api/explain-page`,
`/api/solution-walk`, `/api/studio/run`, `/api/studio/job`,
`/api/runs/*`. Cloud sync: `/api/sync/*`, `/api/chats/brief`,
`/api/pyq/attempts`, `/api/walk-records`, `/api/cards`,
`/api/tracker`, `/api/recent`, `/api/studio/memory*`.
Voice: `/api/tts` (Neerja clips, device-cached). Ops/truth:
`/api/config`, `/api/models`, `/api/providers`, `/api/health`,
`/api/metrics`, `/api/error-logs`, `/api/admin/*`,
`/api/free-limit`, `/api/openrouter/free-models`.
Browser-first moved surfaces (server = fallback only):
concept sheets, PYQ meta/drill/question, topics/stats, page
text, search/PYQ search/daily challenge — pieces from data
host, compute in browser. Exact verdict table:
`docs/knowledge/max-github-min-vercel.md`. Code: routes in
`jeeguru/webapp.py`, big-file map `docs/knowledge/big-files.md`.

App-layer rate limits (security audit, per instance): teacher
30/min, walk 10, Studio 6, voice 180, writes 120, reads 240.
Plain-words errors + Try again on student screens; mechanism
never shown. Guardrail refusals before retrieval, both lanes.

## External APIs used

- **OpenRouter** — shared teacher lane + live free-model list
  (`GET /models`, 10-min cache, genuinely-free filter, ranked;
  nothing hardcodes a model name). BYO student key: browser-
  saved per account, sent per ask for forwarding, never stored
  or logged server-side. Free-pool counter unreliable — never
  treat as a hard wall.
- **Supabase** — Auth (Google PKCE, email) + Postgres via
  pooler; Management API for setup/backup jobs. JEE Guru
  project only, never Isotope's.
- **Google** — OAuth (sign-in via Supabase; Drive `drive.file`
  browser token flow), Drive API (student sync + backups).
- **GitHub** — REST + Git Data API via PAT helper (landing,
  publishing); Pages serving; Actions workflows; jsDelivr CDN
  view for diagrams.
- **Cloudflare** — Pages direct-upload API via token with
  Account policy (`cloudflare.md`); token via secure connector.
- **Microsoft Edge TTS** — Neerja voice clips fetched
  server-side, played/cached in browser; captions + honest
  note if clips fail. No other voice.
- **Hugging Face** — GuruRank Tiny public model page
  (Suyashprabhuu/gururank-tiny); publishing via token in secure
  connector; app itself downloads pieces from data host.
- **Web search** — chosen by agent from student's browser
  (provider-pluggable `jeeguru/websearch.py` + browser search);
  paid/metered search APIs rejected for this.

## Kill switches / device flags

`jeeguru:browser-data=off` (server fallback for data),
`jeeguru:gururank=off` (hybrid ranking only),
`jeeguru:drive-client-id` (Drive client override, testing).
Weak-device / data-saver: GuruRank + heavy downloads skipped,
old search continues. Quality rule: speed work never cuts
quality or features (Suyash, 2026-12-11).
