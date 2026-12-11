# Almost-zero Vercel CPU — plan + first cut (2026-12-11)

Target (Suyash): almost 0% CPU on Vercel. Easy words: Vercel is the
rented computer. Every job moved off it cuts the bill-meter.

## What still burns Vercel CPU (audited in code, master 12ed4b68)

1. **App shell + built files served by the Python function** —
   `vercel_app.py _serve_dist()` reads web/dist files and answers
   every page/asset request that is not CDN-cached. Shell is
   `no-cache`, so every fresh visit wakes Python. BIGGEST easy cut.
2. **Teacher model pass-through** — /api/chat, answer, explain-page,
   solution-walk, QIS live, Studio run. Waiting for the model is
   cheap; prompt building, search fallback, streaming glue is not.
   Shared key must stay hidden, so a doorway server must exist.
3. **Voice TTS proxy** — /api/tts fetches Microsoft Neerja clips
   server-side. Device cache helps repeat lines only.
4. **Sign-in + cloud sync** — /api/auth/*, sync, chats brief,
   attempts, cards, tracker. Small per call, many calls.
5. **Fallback search/content routes** — browser-first already;
   server fallback still wakes on cache misses and old tabs.

Already off Vercel: study data/diagrams/figures (Cloudflare Pages,
GitHub fallback), browser search + GuruRank (student phone),
Supabase database/auth storage, BYO model lane (browser-direct).

## Move plan, ranked

| Step | Move | CPU cut | Risk |
|---|---|---|---|
| 1 | Frontend to Cloudflare Pages (static dist, unlimited bandwidth) | shell/assets off Python | low, preview first |
| 2 | Voice clips: browser fetches Microsoft direct + device cache; TTS proxy fallback only | TTS proxy mostly idle | medium, CORS/ToS check |
| 3 | Auth/sync direct browser→Supabase (RLS already hardened), Vercel auth routes fallback | sign-in/sync calls off | medium, careful session move |
| 4 | Model doorway to Cloudflare Workers | teacher/walk/Studio off Vercel | honest limit below |
| 5 | Delete fallback routes after parity proof | cold wakes gone | low after proof |

## Honest limits

- Cloudflare Workers free: 10ms CPU per request, 100k requests/day.
  A thin streaming pass-through may fit (waiting is not CPU), but
  prompt building + search + guardrails in Python cannot move as-is;
  it must be rewritten small in JS and measured. Paid Workers $5/mo
  removes the 10ms wall — first paid step if free fails proof.
- Shared model key can never sit in the browser. Some doorway
  server always exists; goal is a free/cheap doorway, not none.
- Supabase free: 500MB database, 5GB/month egress — watch sync.
- Cloudflare Pages free: 20,000 files/site, 25MiB/file — dist fits.
- jeeguru.dpdns.org DNS can point at Cloudflare Pages; Vercel
  address stays as rollback during the move.

## First cut started

- This audit + knowledge page `docs/knowledge/zero-vercel-cpu.md`
  landed in repo (preview-first, production untouched).
- Next build slice: Cloudflare Pages frontend preview deploy,
  dummy-student test (login, chat, reels, sheets), then domain
  switch only on Suyash word. Vercel stays rollback.

## What cannot move / why

- Shared-key model doorway (key secrecy) — moves to Workers, not gone.
- Supabase service-role jobs (export, admin) — server-only by design,
  tiny traffic, can ride Workers cron later.

## Ruling + CPU cut execution (2026-12-11 evening)

Suyash ruling: the **model doorway stays on Vercel only** (free limits
for students) — do not move it to Workers. Frontend becomes static PWA
files on **Cloudflare Pages = file shelf, no server CPU**; the server
exists only for the model doorway + tiny admin. If a CPU-light server
language is ever needed for the doorway, evaluate then; Python stays
while it fits free limits.

Content path law: diagrams, figures, search, GuruRank and notes data
go **browser -> Cloudflare/GitHub storage direct, zero Vercel
middleman** (`web/src/lib/dataHost.ts` Cloudflare primary, GitHub
fallback; browser search/GuruRank on the student phone). Content
routes in `web/src/lib/api.ts` are browser-first with one retry on a
transient storage failure before any Vercel fallback route is touched
(`tryBrowser`), so a single blip never wakes Vercel.

Shelf config: `web/public/_worker.js` (advanced-mode Pages worker:
only `/api/*` and `/pdfpage/*` pass to the Vercel doorway, with the
same cross-site Origin guard the doorway applies, then Origin is
rewritten to the doorway so its check passes; a plain `_redirects`
rule cannot proxy outside, proven live), `web/public/_redirects`
(SPA shell fallback only) and `web/public/_headers` (same
security/cache rules as `vercel_app.py _serve_dist`). Direct-upload
deployments must send `_worker.js`/`_headers`/`_redirects`/
`_routes.json` as separate multipart form fields with filenames,
not as manifest assets, or functions silently never register
(`uses_functions: false`). `_routes.json` includes only `/api/*`
and `/pdfpage/*`, so static files never invoke the worker.

Preview shelf proven 2026-12-11: https://jeeguru-app-preview.pages.dev
(Pages project jeeguru-app-preview, static dist of master, dummy
student signed up through the shelf, session + sync via doorway,
search index/diagram/figure files browser-direct from the data
shelves, zero direct browser calls to vercel.app). Figure search and
PYQ year counts (components/shell/corpusApi.ts) read browser-direct
first; /api/diagrams, /api/pyq and /api/search still appear as
fallback calls in universal search and remain a CPU-cut item.
GuruRank model pieces ride the same data-host manifest (idle
download; not triggered in the Obscura test browser). Preview-first:
no domain switch without Suyash word; Vercel stays rollback.

Remaining Vercel calls after this cut: model doorway (/api/chat,
answer, explain-page, walk, QIS, Studio), voice /api/tts (own lite
function; browser-direct Edge clips are the next voice slice, CORS/
protocol proof owed), sign-in/sync, free-limit/models, and content
fallbacks only after browser-direct fails twice.
