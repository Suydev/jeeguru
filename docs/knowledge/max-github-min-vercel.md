# Maximum GitHub, minimum Vercel

Rule (Suyash, 2026-12-10): Vercel only does sign-in, the thin model
pass-through (shared key stays hidden), and cloud sync of student data.
Everything else — study content, search, ranking — is pre-compiled in
the pipeline, stored as pieces on the GitHub data-site
(suydev.github.io/jeeguru), fetched by each student's browser as
needed, cached on device, computed in the browser. Server routes stay
as automatic fallback only (kill switch `jeeguru:browser-data=off`).

## Page-text pieces, in easy words

A notes PDF is heavy. In the pipeline we already turned every PDF page
into plain text once (pre-compiled). That text is stored on GitHub as
one small compressed piece per notes file (`text/<file-id>.<hash>.json.gz`,
133 pieces live). When the app needs one page's words, the browser
downloads that file's piece (a few KB), caches it, and reads the page —
Vercel does zero work. `browserPageText()` in web/src/lib/browserData.ts;
`fetchPageText()` in api.ts falls back to /api/page. Parity vs live
server: 8/8 sampled pages identical after the strip rule (author name +
video links removed — the one intentional difference; server is raw).

## Route audit (every /api route)

| Route | Verdict |
|---|---|
| /api/auth/* (login, signup, claim, reset, google, session) | MUST STAY — sign-in |
| /api/chat, /api/answer, /api/explain-page, /api/solution-walk | MUST STAY — model doorway, shared key hidden (BYO lane goes browser-direct) |
| /api/studio/run, /api/studio/job, /api/runs/* | MUST STAY for now — agent jobs call the model; move when browser harness lands |
| /api/sync/*, /api/chats/brief, /api/pyq/attempts, /api/walk-records, /api/cards, /api/tracker, /api/recent, /api/studio/memory* | MUST STAY — cloud sync of student data (Drive sync shrinks this over time) |
| /api/tts | MUST STAY — Microsoft voice clips fetched server-side; browser caches clips on device |
| /api/config, /api/models, /api/providers, /api/health, /api/metrics, /api/error-logs, /api/admin/*, /api/contextualize_index | MUST STAY — server truth / ops; tiny traffic |
| /api/concept-sheets, /api/concept-sheet | MOVED (Slice 2) — catalogue + sheets/ pieces |
| /api/pyq/meta, /api/pyq/drill, /api/pyq/question/* | MOVED (Slice 2) — bank-meta + bank/ pieces |
| /api/topics, /api/stats | MOVED (this change) — catalogue now carries topics + stats verbatim; browser-first, server fallback until next publish |
| /api/page | MOVED (this change) — text/ pieces, browser-first |
| /api/search, /api/pyq (PYQ search), /api/pyq/daily-challenge | MOVING — Slice 3 browser search (notes.db/bank.db pieces + browser compute) |
| /api/diagrams, /api/formulas | MOVABLE next — dia-index piece exists; formula harvest = search + text pieces in browser |
| /api/pyq/concept-card* | MOVABLE partly — card content from pieces; promote (write) stays sync |

## GitHub Pages limits (official, checked 2026-12-10)

Source: docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits

- Bandwidth: soft limit 100 GB/month. No bill, no hard wall; GitHub
  may stop serving or email suggesting a CDN. No published throttle
  number; rate limits (429) may apply to abusive bursts.
- Published site size: max 1 GB. Watch this first — pieces + figures.
- Builds soft 10/hour (custom Actions workflow exempt); deploy timeout 10 min.
- Fair use: not for business/e-commerce/SaaS hosting. JEE Guru is free,
  no payments — safe side; re-check if that ever changes.
- Caching: Fastly CDN, browser cache-control max-age=600, not
  configurable. Our on-device cache is the real protection.
- Risk maths: 100 students/day safe; 1,000/day safe with piece reuse;
  10,000/day tight unless average fresh download stays ~100 KB/day.
  Escape hatch: Cloudflare Pages in front (unlimited bandwidth free),
  which GitHub itself suggests. Custom domain early = address can move
  without breaking installed apps; it does not raise limits.

## Voice-to-text (free, no key, no student signup)

- Default stays browser Web Speech API: free, legal, Chrome/Edge/Safari.
  Weakness: hi-IN or en-IN must be chosen, Hinglish mixes get mangled.
- No official free Microsoft Edge speech-to-text exists (the Edge trick
  is text-to-speech only; hidden endpoints = ToS/breakage risk, rejected).
- Best upgrade: Oriserve Whisper-Hindi2Hinglish-Swift on-device
  (Transformers.js, Apache-2.0, Roman Hinglish, offline, voice stays on
  phone) as an optional ~110 MB one-time download. Needs our own test
  on student questions + a cheap Android before wiring.
- Groq Whisper free tier: legal but needs our server key + shared quota
  (2,000 req/day, 8 h audio/day total) — breaks past ~1,000 students.
