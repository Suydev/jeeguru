# Free limit + OpenRouter free models

Suyash, 2026-12-10: the shared lane costs server compute (Vercel
Fluid CPU — Python search/retrieval compute, not model waiting) and
shared quota, so each student gets a daily free allowance on OUR
lane, shown in Settings → Model, with their own free OpenRouter
model as the way past it.

## Free limit (`free_limit.py`, migration `0009_usage_days.sql`)

- Per account per 12-hour India window (Suyash, 2026-12-12):
  teacher answers and walk generations on the shared lane only.
  Windows 01:00-13:00 and 13:00-01:00 IST; refresh exactly at
  1 o'clock, morning and night. Defaults live in
  `free_limit.py`; env overrides `JEEGURU_FREE_ANSWERS_PER_DAY` /
  `JEEGURU_FREE_WALKS_PER_DAY` (names kept, now per window).
  Counted in `usage_windows` (migration 0012, applied live
  before deploy; old `usage_days` rows are history only).
- Counted atomically in Postgres (`usage_days`), checked BEFORE
  retrieval/generation, never mid-answer. Cached answers, cached
  walks, reconnect joins and web-evidence continuations never count.
  A student's own (BYO) model never counts.
- Fail-open: DB trouble allows the ask and logs — bookkeeping never
  locks a student out. Local install: no limit.
- At the cap: plain-words message (reset time + OpenRouter path)
  plus a limit-hit banner (`FreeLimitBanner.tsx`, mounted in
  `App.tsx`) with a live countdown to the next 01:00/13:00 IST;
  at zero it re-reads `/api/free-limit` so it clears itself on
  refresh. Dismiss hides it for that window only.
  Drills/sheets/Notebook/Deck keep working.
- `GET /api/free-limit` feeds Settings → Model "Your free limit"
  (used/remaining bars).

## OpenRouter free models (`jeeguru/openrouter_free.py`)

- Free models change over time: NOTHING hardcodes a model name.
  `GET /api/openrouter/free-models` fetches OpenRouter's public
  `/models` live (10-minute in-memory cache), keeps genuinely free
  chat models (prompt + completion price zero), ranks from live
  fields: tool calling, context, image input, reasoning; a small
  family-pattern preference only breaks ties and degrades
  gracefully when a family disappears.
- Settings → Model: steps to openrouter.ai/keys, paste key
  (browser-only, per account — existing BYO storage), pick from
  the live list with Recommended badges + one-line why.
- Vanished model: on list load, if the student's picked OpenRouter
  model is no longer served, the app switches to today's top
  recommendation and says so plainly. Never a dead end.

## CPU note

Fluid CPU is computing, not waiting: teacher/walk streaming is
cheap; Python retrieval/search compute on the server is the eater.
Moving search into the browser (browser-first Slice 3) removes
that server compute; the model pass-through remains but mostly
waits. The free limit caps the shared-lane volume meanwhile.
