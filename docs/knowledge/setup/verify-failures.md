# Verify + common failures — "all is set up" proof

Last updated: 2026-12-11. Parent: `docs/knowledge/setup/README.md`.

Zero-doubt rule: nothing is set up/done/live on "should work".
Hand-test as a real student, seen working, screenshots +
measured numbers. Name state precisely: designed / landed /
published / deployed / visible. Bundle/unit/test-page evidence
supports; live product as a user proves.

## End-to-end proof checklist (fresh account, phone size)

1. Landing loads fast (first view well under 3 MB budget);
   privacy page `/privacy` opens.
2. Sign up throwaway account → inside without email wait
   (autoconfirm) → login timing sane (seconds, not 15 s+).
3. Sidebar calm: New chat, Search, PYQ Practice + More menu;
   universal search returns labelled results (PYQs, Cards,
   Notes, Deck, Chats, Figures) and taps open the right place.
4. Teacher ask (notes question): streamed answer, citations
   present (>0 passages), plain words, no mechanism text.
   Photo question: transcribed, searched, cited.
5. Free limit: Settings → Model shows used/remaining bars;
   Suyash's account shows Unlimited; BYO OpenRouter list loads
   live with recommendations.
6. PYQ drill: question + figure load, answer scored, attempt
   saved, stats move. Concept Sheet opens with traps + figures.
7. Walk (QIS): generation completes, board draws live with
   voice, dock Pause/photo/Speak/stuck/Question, stages
   Read→Plan→Solve→Check→Done, gate answerable, reconnect
   resumes exact line.
8. Studio: proper page, Make/Creations/Memory tabs, creation
   builds from real bank questions, saved + reopenable.
9. Pages not floating windows: Settings, Stats, Deck,
   Notebook, Sheets open as pages, sidebar stays.
10. Scroll feed: cards snap, tap-reveal works, Listen plays
    Neerja, calm end.
11. Google: button present; round trip with test user lands on
    same account (full proof needs Suyash's account while
    consent is Testing). Drive: connect → folder → sync →
    second profile restores (steps in `google.md`).
12. Data host: figures/sheets/search pieces load from primary;
    block primary → GitHub fallback still serves. Fresh-device
    loading completes with no failed overlay.
13. Sign out/in: chats, deck, settings, drafts survive;
    auto-update preserves data with no prompt.

Record pass/fail per line with screenshots. Any fail = defect
loop: fix layer by layer (build small → host → screenshot →
refine → test → real app), land, redeploy on Suyash's word,
re-prove the failed line plus neighbours.

## Common failures (cause → fix)

- **Landed but not live** → auto-deploy OFF by design. Manual
  deploy significant chunk on Suyash's word; verify bundle.
- **Deploy rate limited** → wait for window; batch; delete old
  deployments (retention 1 day + manual latest/rollback).
- **Login 15 s+ / first ask drops** → region not bom1, direct
  DB address instead of pooler, teacher lane stall (silent
  retry exists; check lane health + error logs).
- **"Loading data failed" overlay** → download check must read
  downloaded bytes, not device-cache re-read (fixed 2026-12-11);
  if it returns, check piece hashes + data host reachability.
- **Teacher answers with 0 citations** → notes pieces/index not
  downloaded or search pool empty; check data host, browser
  search index, GuruRank fallback state.
- **Google mismatch/blocked** → exact redirect URI, origins,
  consent Testing test-user list (`google.md`).
- **Reset email missing** → built-in sender 2/hour; custom SMTP
  is the fix, not retries.
- **Cloudflare 403/522, accounts empty** → token Zone-policy
  only / Account Resources empty (`cloudflare.md`).
- **GitHub publish stalls** → PAT hourly rate limit; keep
  state, resume after refill, verify manifest.
- **Figures 404** → data-site publish incomplete or host flip
  before hash proof; GitHub fallback + republish.
- **Model empty answers** → Ember heavy reasoner + tight token
  cap; generous max_tokens. Vanished free model → app switches
  to today's recommendation plainly.
- **Walk generation slow/stuck** → heartbeat/reconnect should
  join running build; cancel + re-press continues, never kills.
- **Env change no effect** → manual redeploy; check old vs new
  env name dual-read (`apis-env.md`).

## Setup-change rule

Any dashboard/setting change updates its setup page in the same
change (rewrite paragraph, never log-append), then
`scripts/check_knowledge_base.py` before landing. If a page and
a dashboard disagree, the dashboard is truth — fix the page
immediately and say so plainly.
