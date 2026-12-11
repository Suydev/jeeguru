# FUTURE-PLAN.md — JEE Guru future ideas

Created 2026-12-10 23:05 IST (Suyash's order). This file stores future
ideas in detail so nothing good is lost between sessions. **Idea only:**
entries here are not researched, not measured, not promised. When an idea
is picked up, it gets its own study → build → test loop, and this file
gets a dated note saying so. No changing numbers live here.

How to read each entry: **Idea** (what), **Why** (the student problem),
**Student moment** (what it feels like), **Rough shape** (first sketch of
how it could work — to be redesigned when built).

---

## 1. Scroll Revision Feed — "reels, but revision"

Added 2026-12-10.

- **Idea:** A vertical, full-screen, smooth-scroll feed (the YouTube
  Shorts / Instagram Reels gesture students already live in), where every
  card revises one concept. A version of the QIS whiteboard walk shrunk
  to scroll size: board drawing live, Neerja voice leading, motion
  graphics doing the explaining. Concepts told in juicy, everyday
  language — school-gossip energy, today's-generation words — never
  textbook voice. English first; Hinglish mirrored when the student
  speaks it.
- **Why:** Students scroll for hours anyway; the algorithm is addictive
  by design. Revision is the thing they avoid. Put revision inside the
  gesture they cannot resist and the avoidance disappears.
- **Student moment:** Opens the app for "two minutes", scrolls. Card:
  "Friction is that friend who pushes you forward when you roll — plot
  twist, it helps you move." Board draws the rolling wheel, voice tells
  it like gossip, trap reveal at the end, swipe — next concept, chosen
  from their own weak topics. Twenty minutes later they have revised
  fifteen concepts and it felt like entertainment.
- **Rough shape:** Snap-scroll cards, one concept per card, 20–40
  seconds each. Content generated from Concept Sheets + trap lists +
  the student's missed concepts; spacing algorithm resurfaces shaky
  concepts before they decay; cliffhanger structure (question first,
  reveal last) as the honest hook. Voice clips pre-fetched for the next
  few cards so scrolling never waits. 60fps motion, reduced-motion
  respected. Guardrails: study only, no fake notifications, no dark
  patterns that harm — addictive for revision, honest about it.

## 2. Our own small decision / embedding model

Added 2026-12-10.

- **Idea:** A tiny AI model (single-digit to ~30 MB class) that runs in
  the student's browser and does the judging work: re-ranking search
  results, matching a question to the right notes page, embedding
  questions and pages so meaning-search works on device. Not a
  text-generating model — those are huge; this is a small decision
  model. Pre-trained models first (search Hugging Face, measure
  honestly), then our own model trained on JEE Guru's own corpus —
  question ↔ right page pairs, hard wrong pages from the same chapter —
  so JEE Guru ships an exclusive model built for exactly this job.
- **Why:** Search scoring is what eats server CPU/RAM on Vercel today.
  In the browser it costs us nothing, works offline after download,
  and a model trained on JEE notes + PYQs can beat a general model on
  JEE questions. Balance matters: minimum phone RAM/CPU, best results,
  context window checked — the balance point wins, not smallest or
  strongest alone.
- **Student moment:** Asks a doubt; the right notes page is found
  instantly on their own phone, even on weak internet, because the
  judging happened on device. Invisible — it just feels fast and right.
- **Status 2026-12-11:** GuruRank Tiny V2 integrated behind kill
  switches: Candidate A first search (cleaned any-word+prefix
  keyword deep-200 + LSA deep-200 at half weight; gold in top-30
  for 98/118) with the v2 model re-ordering the top 30 — Hit@5
  62/118, English 51-52/96 (v1 same run 57/118, English 48/96).
  V2 runs ONLY on that pool (worse than v1 on the old pool-20);
  model not ready = today's hybrid search exactly. Model files in
  models/gururank-tiny/ ride the automatic data publish; app code
  reaches students at the next manual deploy (auto-deploy off).
  Real-device proof remains; see docs/knowledge/browser-search.md.
  Next lever is ordering quality (most gold pages are found but
  sit below top-5), then Doc2Query/HyDE-style page expansion.
- **Rough shape:** Lazy download after first paint, cached on device,
  versioned like index pieces; WASM/WebGPU inference; fallback to
  keyword search on weak devices; measured against current retrieval
  on held-out questions before it counts. Training on free GPU batch
  (Kaggle) when we build our own; licence of any base model checked.

## 3. Browser-first end state

Added 2026-12-10.

- **Idea:** Finish the architecture: only the searchable index lives in
  the browser, the full agent harness and all its tools run there by
  default, content is fetched as needed from the GitHub data-site in
  small pieces (notes page-text pieces, bank pieces, sheet pieces,
  figures), never bulk-filled. Vercel shrinks to sign-in, the thin
  model pass-through (key hidden), and the cloud sync copy. Supabase
  stays slim: auth, chats, Doubt Deck, error logs.
- **Why:** Free-tier headroom is the budget. Every route moved off
  Vercel is CPU/storage that can never run out as students grow.
- **Student moment:** App opens fast, works on poor internet, downloads
  resume where they stopped, closing and reopening lands exactly where
  they left — tab, panel, scroll, draft typing intact.
- **Rough shape:** Slice by slice (sheets/drills done; search, page
  text, Daily Challenge, PYQ search, diagrams, formulas next), parity
  measured per surface before the server path is demoted to fallback.
  Resumable piece downloads with checksums; partial piece dropped and
  refetched; updates refetch only changed pieces.

## 4. Free limit + bring-your-own model

Added 2026-12-10.

- **Idea:** A fair free limit on the shared teacher lane (answers and
  walk generations per day), shown plainly in Settings as "Your free
  limit" — used, remaining, reset time. Beside it, a guided
  bring-your-own-key path: direct link to OpenRouter, plain
  step-by-step to get a free API key, paste it here (browser-only,
  per account), then a live list of currently-free models —
  recommended first with one-line reasons — and the student picks.
  Free models change over time, so the list is fetched live, never
  hardcoded; if a chosen model disappears, fall back plainly to the
  current recommended free model, never a dead end.
- **Why:** Protects the free tier when many students arrive; heavy
  users get a free escape hatch that costs us nothing; nobody is
  surprised by a wall.
- **Student moment:** Sees "18 of 25 answers left today, resets at
  midnight" and a friendly "want unlimited? get your own free key in
  two minutes" — guided, not dumped.
- **Rough shape:** Server-side per-account counters, check before
  starting (never cut mid-answer), plain-words message at the limit.
  Live model list from the provider API with recommendation rules that
  degrade gracefully.

## 5. Yearly update system

Added 2026-12-10.

- **Idea:** Every year brings new PYQs and new exam dates; build the
  yearly update as a system, not January heroics: ingest official
  papers → audit against official PDFs → topic tags → unique refine →
  figures cleaned (official first, replace never strip) → publish
  data-site → update exam-date config, expected dates labelled
  honestly.
- **Why:** The bank staying complete and current is the product's
  spine; a system makes it boring and reliable.
- **Student moment:** New paper drops; within days its questions are in
  drills, tagged, with clean figures — and the 99 Percentile Challenge
  already counts down to the real dates.
- **Rough shape:** Pipeline stages with audit gates and reports;
  nothing publishes until counts reconcile with the official paper.

## 6. Guru Studio artefact queue (brainstorm rounds 1–4)

Added 2026-12-10. Ideas from the Fable/Opus brainstorm rounds; launch
set already built is named in the Studio knowledge page. Queue, in the
order the models ranked them:

- **Week-Ago Me / Past-Chat Resurrection** — the student's own dated
  sentence from a past chat beside the question it later cost them.
  "That trick you showed me" retrieved exactly. Purest demo of agent
  memory + past-chat search.
- **Board Replay of My Mistake** — QIS redraws the student's wrong
  path vs the right path, marks the exact divergence line; figure
  self-checked by screenshot before delivery, activity feed shows
  "diagram failed check → redrawing → checked".
- **Study Constitution** — student writes who they want to be ("I
  revise same-day, I never skip Physics numericals"); agent holds them
  to their own words when behaviour drifts. Editable memory as identity.
- **The Argument** — student challenges the agent's memory ("I'm not
  weak at thermodynamics anymore"); agent checks evidence and visibly
  changes its mind, updating its files in front of them.
- **Memory Pruner** — memory hygiene as an artefact: stale/false facts
  pruned visibly, with reasons. Ships beside agent memory.
- **Overnight Build** — queue work before sleep; background sub-agents
  build through the night; a note waits at dawn.
- **Page-to-Whiteboard** — point at a notes page, get it taught as a
  board walk.
- **Detour Reel** — the detours from past walks, replayed as a short
  revision reel of exactly where they got stuck.
- **Walk-to-School** — audio-first revision for walking/commuting:
  voice-led concepts, no screen needed.
- **Similar-But-Not-Same Duel** — two look-alike questions, one trap
  apart; student calls the difference before solving.
- **Fragile Map** — map of concepts that look learned but collapse
  under slight variation.
- **Gap Filler Capsule** — one small capsule that fills a named gap
  (a missing notes topic) from bank + sheets.
- **Memory Mirror** — see yourself as the agent remembers you; correct
  it. (The Argument may replace this.)
- **Exam-Day Rehearsal** — full rehearsal of exam morning: timing,
  order strategy, panic protocol, personalised from attempt history.
- **Longitudinal Misconception Graph** — the same wrong belief mutating
  across chapters over months; mature successor to Autopsy Board.
- **Private Notebook Index** — personal textbook grown from own
  lessons into a tricks file the teacher cites later.
- **Counterexample Hunter** — agent hunts the case that breaks the
  student's stated rule.
- **Silent Topic Finder, Pressure Curve, Teach It Back, Promise
  Tracker, Future-You Letters, Abandoned-Thread Finder, Drive Time
  Capsule, Exam-Day Card on Drive, Trap Bridge Across Subjects** —
  runners-up, one line each until picked up.

Each artefact: visible plan, streaming steps, background sub-tasks,
leave-and-return, activity dot with icon+colour per activity type,
self-check before delivery. Student moment for all of them: the agent
builds something personal while they watch — or while they sleep.

## 7. Drive sync publish + Studio cloud sync

Added 2026-12-10.

- **Idea:** Publish the Google consent screen (homepage + privacy page
  exist) so any student can connect Drive, not only test users; Studio
  creations and agent memory sync across devices through the student's
  own Drive folder; server never sees the files. Activity dot mounted
  in the shell with Suyash's example design when he sends it.
- **Why:** The student's data belongs to the student; Drive is free,
  visible, and theirs. Cross-device continuity without our storage bill.
- **Student moment:** Builds a Studio set on the phone, opens the
  laptop, it is there. Opens Drive, sees a tidy "JEE Guru" folder they
  own.
- **Rough shape:** `drive.file` scope only (files the app itself
  creates), browser↔Drive direct, export/import bundle shares the same
  format, disconnect leaves files untouched.

## 8. Hinglish voice, on device

Added 2026-12-10.

- **Idea:** Voice input today uses the browser's built-in speech
  recognition (free, Indian English, Hinglish best-effort). Future
  option: an on-device Hinglish speech model (Roman Hinglish output,
  offline, voice never leaves the phone) as an optional one-time
  download — only after testing on real student questions and a cheap
  Android phone. Language behaviour: app stays English, teacher replies
  in the student's language, Hindi script renders well when it appears.
- **Why:** Students think in Hinglish; typing every doubt is friction.
  Voice that understands them removes it.
- **Student moment:** Taps mic, says the doubt the way they'd say it to
  a friend, transcript appears live, send. No typing, no language
  embarrassment.
- **Rough shape:** Optional download, cached, plain-words permission
  and error states; browser recognition stays the default fallback.

## 9. Hosting escape hatches: Cloudflare Pages + custom domain

Added 2026-12-10.

- **Idea:** If GitHub Pages limits ever bite (soft bandwidth cap, site
  size cap), put Cloudflare Pages in front of the data-site — free
  bandwidth, GitHub itself suggests a CDN. Get a custom domain early so
  the address can move without breaking installed apps.
- **Why:** Success should not break the free architecture; the escape
  hatch is planned before it is needed.
- **Student moment:** None — invisible. That is the point.
- **Rough shape:** Same pieces, same URLs behind our domain; on-device
  cache remains the real protection either way.

## 10. Security decisions parked

Added 2026-12-10. From the security audit; each needs Suyash's call
when the time is right, not silent application:

- **Email confirmation** — today anyone can sign up with any email;
  fixing needs a real email sender first (built-in sender is capped).
- **CAPTCHA on sign-up** — bot sign-ups possible; free options exist
  but add friction for real students.
- **Exact cross-server rate limits / daily caps** — today limits are
  per server copy; exact counting needs a shared counter store.
  Recommendation at audit time: wait until abuse is seen.
- **Password rules** (letters+digits), forced-logout timer.
- **Remove inline-script allowance** in the browser rule-list — needs
  boot-script rework plus a live walk check.
- **Custom SMTP** for auth email (also unblocks email confirmation).
- **Delete the unused starter Supabase project** in the other account.

## 11. Maths Concept Sheets, born deep

Added 2026-12-10.

- **Idea:** Maths sheets built to the same depth standard as Physics
  and Chemistry from birth: mechanisms, contrasts, conditions, 2–4
  Remember traps per topic, honest PYQ links, notes gaps named — depth
  evidence per chapter, never counts alone. Waits on Maths notes OCR
  (local Tesseract; typed printed text) and figure cutting.
- **Why:** Depth is the standard for every subject; Maths students
  deserve the same traps-and-contrasts treatment.
- **Student moment:** Opens a Maths chapter sheet and finds the exact
  trap that cost them marks last mock, named before they fall in again.
- **Rough shape:** OCR → structure (boxes, headings tree, figures cut
  from pages, inbuilt questions labelled, everything tagged) → sheets
  depth-checked against their own pages.

## 12. Figure cutting completion

Added 2026-12-10.

- **Idea:** Finish cutting figures from notes pages (the Ambarish way:
  cut from page images, indexed with chapter/page ties, never redrawn)
  for every chapter still figure-less, and keep the figure pipeline
  automatic for new notes.
- **Why:** Sheets and walks are only as visual as their figures; a
  figure-less chapter teaches with one hand tied.
- **Student moment:** Every concept card and board walk has the real
  diagram from the notes, not a placeholder.
- **Rough shape:** Batch cutting with per-chapter verification;
  watermarked bank figures replaced from official papers, never
  stripped.

---

## Parking lot (one line each, expand when picked up)

- Chat export switch-on (repo + token + scope are Suyash's steps).
- Backup model-lane key test + failover rehearsal.
- Notebook cloud-sync decision (device vs Drive vs Supabase).
- Rename leftovers: env var names, Vercel project name, connector repo
  selection, junk saved login, spare domain check.
- Isotope landing page still advertises paid plans though everything
  is free — fix on the Isotope side.
- Performance pass with measured budgets on a mid-range phone.
- Throwaway proof accounts cleanup — only on Suyash's word.
