# TRACK-8 WIRING REQUEST — routes, shell, requirements

Written by the Track-8 Fable build's spec (jeeguru-t8-task.md step D) and
completed by the landing coordinator on 2026-12-07, who APPLIED the items
marked RESOLVED-IN-LANDING directly (the resume-all order left no other
owner available in the window; each change is additive and reversible).
Items marked HANDED remain for the named track, with exact contracts.

## For TRACK-3 (webapp.py) — RESOLVED-IN-LANDING

Register these routes in `jeeguru/webapp.py`'s Handler, adapting the
framework-neutral handlers in the repo-root modules `auth.py`,
`sync.py`, `runs.py`, `cloud_store.py` (flat imports; repo root is on
sys.path in both the local server and the Vercel WSGI bridge):

| Method | Path | Handler | Notes |
|---|---|---|---|
| POST | /api/auth/signup | `auth.signup(req)` | body {name, password} |
| POST | /api/auth/login | `auth.login(req)` | 401 generic; 423/429 + Retry-After on lockout |
| POST | /api/auth/logout | `auth.logout(req)` | clears cookie |
| GET | /api/auth/session | `auth.session(req)` | 200 {authenticated:false} when signed out |
| GET | /api/sync/{collection} | `sync.pull(account_id, collection, since)` | collection ∈ chats, exchanges, generated_items, deck_entries, settings |
| PUT | /api/sync/{collection} | `sync.push(account_id, collection, body)` | body {records:[...]}, last-writer-wins |
| POST | /api/sync/import | `sync.import_local(account_id, body)` | one-time; idempotent |
| GET | /api/runs/{id} | `runs.get(account_id, id)` | stale heartbeat reads failed |

Adapter contract: build `auth.Request(json, cookies, ip)` from the raw
request (cookies parsed from the Cookie header; ip = first
X-Forwarded-For entry or the socket peer); write back the returned
(status, headers, body) verbatim — Set-Cookie and Retry-After ride in
headers. Session resolution for sync/runs: `auth.current_account(con,
cookies)` inside one `cloud_store.connect()`; no session → 401
{message}. When `cloud_store.configured()` is false → 503 {message:
"Cloud accounts are not configured on this server."} on every route
above (the frontend treats 503 as "accounts unavailable" and keeps the
local app fully usable). Unknown collection → 404; KeyError from
sync/runs → 404.

## For TRACK-3 — HANDED (run rows inside generation paths)

`runs.py` is landed and exposed read-only (GET /api/runs/{id}) plus the
client reattach in `web/src/lib/cloudSync.ts`. Still owed by Track 3,
at these exact points in `jeeguru/webapp.py`:

- In `chat_stream` / `answer_json` (and `solution_walk_route`): when the
  request carries a signed-in session AND a `chatId` that exists in the
  cloud store, call `runs.create(account_id, chat_id, kind, request)`
  BEFORE the first LLM call (kind: "answer" / "walk"), stream the run id
  to the client as the first SSE event `{event: "run", data: {id}}`,
  `runs.heartbeat(...)` on each progress event, and
  `runs.finish(account_id, run_id, result)` / `runs.fail(...)` at the
  terminal state. The finished result must ALSO be stored as a
  generated_item attached to the exchange (Track 8 schema) — the run row
  is the transient reattach copy only.
- Until this lands, reload-mid-generation reattach works only for runs
  created through the API surface above; the client already tolerates
  "no remembered run" silently.

## For TRACK-1 (shell) — RESOLVED-IN-LANDING

- `App.tsx`: pathname routing — `/login` → LoginPage, `/signup` →
  SignupPage (both full-page hrefs from the landing/auth pages);
  `/` gates on session state ONLY when the cloud is configured
  (session endpoint 200): signed-out → LandingPage, signed-in → shell.
  A 503 session response renders the shell ungated (local mode — every
  pre-Track-8 check keeps passing with no DSN set). Fixture hash routes
  are untouched and take precedence.
- `TopBar.tsx`: `AccountSlot` (web/src/components/account) rendered at
  the end of the bar — the shell's account slot.
- `web/src/lib/cloudBridge.ts` (new, Track-8 owned): on sign-in, pull
  cloud chats/exchanges and merge into the local chat store (cloud wins
  by updatedAt); if the cloud is empty and local chats exist, run the
  one-time import; afterwards push local chat changes (debounced,
  watermarked, tombstones included). Chats only in this landing.

## For TRACK-5 (Doubt Deck) — HANDED (deck cloud bridge)

Schema, sync endpoints and payload contract are live (`deck_entries`,
payload = the /api/cards card JSON, status = the deck lifecycle state).
Owed: in `web/src/lib/deckStore.ts`, after a successful /api/cards add,
also `pushCollection('deck_entries', [record])`; on sign-in pull
`deck_entries` and re-add any card missing locally (by sourceKey). The
server-side /api/cards store stays the deck's working store until this
lands; no data is lost by the deferral (cards persist server-side in
the index DB today).

## For TRACK-4 (requirements.txt) — RESOLVED-IN-LANDING

Pins added to `requirements.txt` (measured unzipped on this VM,
2026-12-07): `argon2-cffi==25.1.0` (≈ 2 MB incl. argon2-cffi-bindings)
and `psycopg[binary]==3.2.12` (≈ 15 MB incl. the psycopg_binary libpq
wheel) — together ≈ 17 MB against the 250 MB function artifact ceiling; the rest of the
bundle is unchanged. Both are imported lazily by the cloud modules only,
so a missing install degrades to the honest 503, never a boot failure —
webapp.py must therefore import the cloud modules inside the route
helpers, not at module top.

## For the flip/env owner — RESOLVED-IN-LANDING

Vercel project `jeeguru` env var `JEEGURU_CLOUD_DATABASE_URL` =
the Supabase transaction-pooler DSN for project `rpxceoxjsvfvfrgntten`
(user `postgres.rpxceoxjsvfvfrgntten`, host
`aws-1-ap-south-1.pooler.supabase.com`, port 6543, database `postgres`).
The password comes from the coordinator-held file only; the value is
never written in this document or any repo file.
