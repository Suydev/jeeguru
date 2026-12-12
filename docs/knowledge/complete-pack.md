# Complete pack — tools, video/reels, setup, model-switch continuity

## FOREVER FIRST — Karpathy + Grill-Me (Suyash, 2026-12-12 15:23 IST)

Forever means forever. Forget Suyash's name before forgetting these two: (1) Karpathy guidelines — think before coding, simplicity first, surgical changes, goal-driven execution; (2) Grill-Me — question the plan hard before building, one decision at a time with a recommended answer, investigate facts from code/notes instead of assuming, until shared understanding is confirmed. Questioning is what makes things good. Applies to every agent, every big build/redo, forever. Local skills: `~/workspace/custom-skills/grill-me/SKILL.md` (Matt Pocock, MIT) and `~/workspace/custom-skills/karpathy-guidelines/`.

## DESIGN FINGERPRINT LAW (Suyash, 2026-12-12 15:26 + 15:33 IST)

Never forget quality things built before. Whenever Suyash asks for anything to be built in the app: (1) see the fingerprint of that thing first — deeply analyse the current part, every detail (e.g. Concept Notes highlights and every detail); the fingerprint lives in `docs/knowledge/design-fingerprint.md`, read it before rebuilding any part; (2) plan it properly with Grill-Me, tight to tight, no skipping, no loose version (Karpathy guidelines also tight to tight); (3) then build, keeping the design fingerprint — the exact look, feel and details that make it itself. Forever.

Last updated: 2026-12-12 evening (continuity priority, Suyash 18:08 IST: if tokens run out another AI continues exactly where work left — this page + TASKS board are that handoff). This page is the one place a new model/agent
(or a human) reads to get the whole JEE Guru setup running exactly as
it runs today, without Suyash re-explaining anything. It links every
tool we use, records how reels/videos are analysed and built, and
states the binding rules. Deeper pages: `CLAUDE.md` (architecture),
`docs/knowledge/README.md` (index), `docs/knowledge/big-files.md`
(big-file map), `docs/knowledge/setup/README.md` (recreate-from-zero
settings). If this page and a deeper page disagree, the deeper page
wins and this page must be fixed in the same change.

## 1. Start here (new model / switched model)

1. Read `AGENTS.md`, then `CLAUDE.md`, then this page, then the
   `docs/knowledge/` page for the feature you will touch. Read
   `docs/knowledge/setup/README.md` before touching any dashboard.
2. Explain everything to Suyash in easy words; explain any technical
   word in the same line. English only in main chat. Call him Suyash.
3. Quality first, let it take time; never replace quality with cheap
   work. Nothing is done on "should work" — hand-test as a real user,
   seen working (real Chrome first via mobile-shot wrapper, Obscura fallback, then production direct; no
   Vercel preview). Dummy account only, never his real account.
4. After every code/setup change: update the relevant knowledge
   paragraph in the same change (rewrite, never log-append), run
   `python3 scripts/check_knowledge_base.py`, land, then check the
   GitHub CI run on that exact commit until every job is green.
   Never deploy on red/unchecked CI. Production deploy only on
   Suyash's word; keep latest + one rollback deployment.
5. Secrets never go through chat, files, or this repo: passwords,
   keys, tokens, cookies, codes. Suyash pastes them himself in the
   target service (secure flow). Docs name env/secret names only.
6. No changing numbers in docs/memory (counts, sizes, quotas, moving
   hashes): point to the living file/manifest and check its date.
7. Skip anything unreliable: research first (papers/examples), attempt
   only if the method is proven; leaving it out is allowed and honest.
8. Context-owner rule: design/caption/voice/teaching decisions take
   suggestions from the agent who read/wrote that content first.
9. Student screens: simple words, mechanism invisible, Apple design
   in app theme, spacing + 9-laws check (`skills/website/README.md`).

## 2. What is live / where things are

- App (public name, use this everywhere): https://jeeguru.dpdns.org
- Repo: https://github.com/Suydev/jeeguru (branch `master`; data on
  `data-site` branch, synced to Cloudflare Pages shelves, GitHub
  fallback). Pushes via the PAT helper only, blob-diff against
  current master first, re-read master ref right before pushing,
  verify landed blobs.
- YouTube: https://www.youtube.com/@JEEGuruOfficial
- GuruRank Tiny model: https://huggingface.co/Suyashprabhuu/gururank-tiny
- Architecture: browser-first. Search index + GuruRank + agent harness
  run in the student's browser; content fetched as needed from
  Cloudflare/GitHub; Vercel is only the thin teacher-model doorway
  (free limits apply there) + tiny admin. Sign-in/sync: Supabase
  (JEE Guru's own project — never mix with the Isotope project).
  Supabase egress rule (2026-12-12): sync is incremental only —
  `since` watermark pulls, changed-only pushes, tiny acks (no
  payload echo), read-only session check, weekly-full +
  daily-delta backup. Never re-download all chats/deck per load;
  detail in `docs/knowledge/setup/supabase.md`. App-code only:
  no Supabase dashboard setting and no new migration (existing
  `updated_at` columns + account/updated indexes carry it).
  Teacher lane: OpenRouter free Ember model (generous max_tokens;
  tight caps return empty). App voice: Microsoft Edge Neerja only,
  captions exactly the spoken words.
- Email: Zoho DNS removed 2026-12-11; ImprovMX chosen for inbound
  forwarding to Gmail (records/aliases owed by Suyash, domain had no
  MX/SPF until added — re-check before claiming mail works); Brevo =
  sending only for app auth mail (Supabase custom SMTP). Detail:
  local `~/workspace/jeeguru-email-smtp/`.
- Bot protection: no bot page (breaks data fetches + students on
  shared IPs). Chosen: Cloudflare Turnstile invisible check on
  login/signup/reset only, secret pasted by Suyash into Supabase.
- Cloudflare auto-sync: GitHub Actions workflow uploads only changed
  files by fingerprint and checks the live manifest generation. It
  needs repo Actions secrets named `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID` (values pasted by Suyash in GitHub, never
  chat). If Actions still says "action required" after adding the
  token, check BOTH secret names exist, then re-run the workflow;
  PNG diagrams are carried forward by fingerprint and a bootstrap
  run seeds the PNG list before diagram deploys are allowed.
- SEO/agent discovery: title/canonical (dpdns)/share cards/structured
  data, `robots.txt` allowing Google/ChatGPT/Claude/Perplexity/Bing
  and other named crawlers (only `/api/` + `/pdfpage/` blocked),
  `sitemap.xml`, `llms.txt` + `llm.txt` + `llms-full.txt`, IndexNow
  key file. After deploy: IndexNow ping + Search Console sitemap.

## 3. Tools we use (links + what for + licence/safety state)

Rule for every downloaded tool/repo: safety-read as text first;
nothing installed/run if its execution check fails without Suyash's
explicit go-ahead; licence checked; ideas reimplemented in own code
when the licence is non-commercial.

### App / data / model
- Tesseract OCR (local, classical): notes pages → text. Ember/agent
  OCR stopped; Baidu out. Figures cut from page images, never redrawn.
  https://github.com/tesseract-ocr/tesseract
- GuruRank Tiny: own TinyBERT-L2 cross-encoder reranker, int8,
  browser ONNX/WASM worker, sha-checked, idle download upfront with
  visible progress (never first-search surprise), weak devices skip.
  v6 is shipped; v7 (more data) did NOT beat v6 (sheet job up,
  similar-PYQ down, test partly contaminated) so nothing shipped.
  Next: clean shielded judge, rebalance, false-negative cleaning,
  first-search recall (the bigger lever), research papers first.
- Kaggle (batch GPU only, never live serving) for GuruRank training;
  Hugging Face for publishing the model card + weights.
- Obscura headless browser for localhost click/screenshot proof
  (mandatory proxy flags on this VM; paint quirks are tool limits,
  pair screenshots with DOM checks). Real-phone proof still owed for
  mic/voice sync, GuruRank RAM, reels smoothness.
- OpenSEO https://github.com/every-app/open-seo — method only; its
  data needs a paid DataForSEO key (free $1 trial credit exists, no
  card; key via secure flow only). Lighthouse
  https://github.com/GoogleChrome/lighthouse — PageSpeed API quota
  can 429; never invent scores.
- Free-API lists, searched before building anything new, key-free
  only, tested live before claiming:
  https://github.com/public-apis/public-apis (use first) and
  https://github.com/cporter202/API-mega-list (mostly paid/sponsored
  leads, never trust its ranking).

### Voice (what we actually use — straight answer)
- App: Microsoft Edge Neerja (`en-IN-NeerjaNeural`) only. Settled.
- Shorts v2 sound: calm Indian teacher voice, speed 108, impact/pop/
  whoosh, loudnorm about -14 LUFS. Do not experiment without his word.
- Two-voice explainer male: library voice `avocado_v2:miles`
  ("Miles soothing", chosen by Suyash from A-D Hinglish auditions,
  speed 96, warm) — generated locally, legal, NOT a clone.
- NOT OpenVoice: https://github.com/myshell-ai/OpenVoice has no Hindi
  and its base fails on this VM's Python — wrong tool, not used.
- Future ElevenLabs alternative: Chatterbox Multilingual
  https://github.com/resemble-ai/chatterbox (MIT, Hindi, needs GPU
  batch + a consented reference; only Suyash's own recorded voice).
- Never clone a real person's voice without licence/consent, even if
  it sounds AI. Close own/library voice instead.

### Video / reels research + editing sources
- last30days (topic research before every Short; Reddit/YouTube/
  Instagram/X/web, ranked by real engagement; X needs a key, cookies
  refused): https://github.com/mvanhorn/last30days-skill
- yt-dlp + ffmpeg + PIL: own renderer (frames → 1080x1920 video),
  transcripts/frames for studying Shorts shot-by-shot.
  https://github.com/yt-dlp/yt-dlp · https://ffmpeg.org
- Animation slash-command skills (MIT, cloned read-only, install
  script NOT run — safety check failed, needs Suyash go):
  https://github.com/artemnovitckii/claude-animation-skills
  (stick-figure, zach what-if, breakdown, graph, map-route, line-art;
  style menu only).
- Higgsfield Creative Agency (PolyForm Noncommercial, not run, needs
  paid credits): brief-approve-before-spend gate only.
  https://github.com/Vibha-Ramprakash/Higgsfield-Creative-Agency-Skill
- Remotion Cinematic (PolyForm Noncommercial, not run): tour/promo
  arc only. https://github.com/Vibha-Ramprakash/remotion-cinematic-skill
- Claude Video Effects (licence conflict, stricter non-commercial
  wins, not run): effect-window-on-spoken-word idea, own code only.
  https://github.com/Vibha-Ramprakash/claude-video-effects
- Charles skills (MIT; video kits need Bun/Chrome/ffmpeg + paid key,
  not run): measured frame spec + frame budget only.
  https://github.com/LemonFace0309/charles-skills
- YouTube-mastery guides (MIT, read-only, not run — they want OAuth/
  paid keys and auto-publish): vyralcontent/content-skills (VVSA
  gate, hook rules; ignore its hidden paid-tool pitch),
  darkzOGx/youtube-automation-agent (outlier radar, 24h/7d loop),
  rushindrasinha/youtube-shorts-pipeline (anti-hallucination gate,
  burned captions + SRT).
- Kling (free credits only, no payment authorised): cinematic scene
  clips we then edit; cover its AI badge/watermark with our logo
  chips; disclose AI use on upload.
- vidIQ: channel/keyword research, titles carry "JEE Main 2027".

## 4. How reels/videos are analysed (every reference Short)

1. Download/study frame-by-frame (frames every ~2-4s + transcript):
   hook frame 0, shot table, pacing, bait, CTA, sound, captions,
   what to steal for JEE Guru, what to never copy (fake urgency,
   guaranteed rank, one-night claims, addiction hooks, cloned voice).
2. Write one analysis file per Short; merge only the unique best
   parts into the one editing system; cut duplicates. Archive clones
   stay read-only.
3. Analyses already done and merged: DevMonk Brain Gym (30 Shorts
   shot-by-shot: unfair-fight hook, wrong-way counter then trick,
   STEP labels, hard word = easy meaning same shot), Kelah Kay /
   Mr Know Everything (paradox frame 0, one world, numbered steps,
   bars, twist, collaboration audience borrowing), Hareesh Katta
   (fear hook, split proof, change ~2s, comment CTA), phonk design
   (3 lanes dragging syllabus ball, psychology hit, own beat — a
   famous track risks a claim), 9-laws Short, spacing Short
   (gaps are the design), Tarko promo (bait-for-goodwill only),
   Cloudflare bot Short (Turnstile chosen, bot page rejected),
   QIS/Quizrr (board hero, voice leads pen, your-turn gates, stuck
   detour returns to exact line; their voice is a human teacher).

## 5. How a reel is built (the one recipe)

1. Topic: last30days first — hottest real student pain. Bait
   title/opening allowed (trending curiosity 3-4s) to bring the
   unserious student in, then real topic, then JEE Guru free.
   Inside claims proven from our PYQ bank (count/year/marks written
   beside the script); no assumed numbers, no safe-score/percentile
   claims, no rank promises. Mass-clear and slow: one idea at a
   time, student can visualise; serious PYQ-level trap inside.
2. Brief gate: 6-10 hooks (visual + spoken + on-screen), pick one,
   storyboard beats. No build before the brief is sane; no paid
   generation without Suyash approval.
3. Build: PIL frames → ffmpeg 1080x1920 own renderer; predone CC0
   assets; diagram drawn/animated, formula typeset with real
   sub/superscript; captions = voice word-for-word, karaoke, safe
   zone (text inset 60px, headline y240-660, subject y650-1270,
   captions y1320-1500, nothing readable under platform chrome);
   move every 2-3s, still at most 3s, one subject + one change per
   frame; music 8-9 dB under voice, SFX at most 6/min; script read
   aloud, stiff AI lines rewritten plain. Effects are named windows
   1.5-4s on the exact spoken word, middle frame still-checked,
   never covering diagram/formula.
4. Sound: v2 sound unchanged, or two-voice (v2 female + Miles male).
   English default; Hinglish hook only with English exam words.
5. Quality gate (forced, max 5 efficient loops): maker watches the
   FULL video, contact sheet eye-checked frame by frame → 3 fresh
   aspirant judges (Class 12 Jan/boards, dropper, Class 11 scroller,
   real JEE/Reddit context) score watch/save → make 3 versions →
   test → rebuild → 3 NEW fresh judges verify. Low score = rebuild,
   never show as done. Tour videos: mobile + desktop/tablet side by
   side, border-light animation, whole app tapping, real screens
   (no loading/error/overlap frames), same quality loops.
6. Publish pack: logo thumbnail, no person, JEE MAIN 2027 pill;
   title carries JEE Main 2027; description first 125 chars search
   words + https://jeeguru.dpdns.org + one comment hook; related
   Short linked; tour mentioned at end/pinned comment; not made for
   kids, Education, English (India), comments on. Show Suyash the
   file in chat BEFORE upload; upload only on his explicit word.
7. Learn: log VVSA + retention cliff at 24h/7d; after 14 days double
   the best hook style, drop the weakest. Daily Short system and
   rulebook live with the YouTube work; this page is the repo copy.

## 6. How content quality is proven (sheets / dummy loops)

- Whole-notes rule: workers read the WHOLE notes page 1 to end plus
  diagrams, never a headings list. Before any "missing pages" claim
  prove PDF pages = page pictures = OCR text = index, per chapter.
- Concept Sheets: whole notes + all chapter PYQs 2019-2026 with
  solutions; core/formulas-with-conditions/patterns/traps/NCERT
  HOTS inside/bonus last; map strip first, numbered ideas, recall
  check before PYQs; honest page references; cross-subject PYQ links
  are dropped by guard (Maths PYQs never on Physics sheets).
- Dummy-student loops: fresh agent, Concept Sheets only (no training
  knowledge, no internet), 30 PYQs per chapter (10 tough / 10 medium
  / 10 low; JEE Advanced all papers + Main 2025-26), detailed
  solutions written before seeing keys; coordinator reviews with
  internet/internal knowledge; misses split sheet-gap vs broken
  bank/figure vs slip; only proven sheet gaps are added, clean
  chapters unchanged; retest the stuck set. Loops 1-15 done this way.
- Sheet teacher: small round play button, Neerja teaches segment by
  segment ("see here", "see the highlighted part", page/figure
  references), caption bar = her exact words, red pointer sweeps the
  spoken line and circles figures, locked to the voice clock.
- Walk (QIS): board is hero, handwriting live, voice leads pen,
  your-turn gates with maths-rendered options, stuck detour returns
  to the exact line, Speak doubt + photo pin. Harness/test-page
  screenshots are never product proof; dummy drive on localhost,
  then production, is.

## 7. Continuity checklist (token/model switch)

- This repo + `docs/knowledge/` + `skills/website/` are the pack.
  Local-only work (YouTube folder, research reports, renders) is
  summarised here and in the knowledge pages; if a summary and a
  local report disagree, re-read the report before acting.
- Before building: read the knowledge page, state assumptions, pick
  the simplest thing that solves it, touch only what the task needs,
  verify with a test/screenshot/measurement (Karpathy rules).
- Feature loop: study → read evidence yourself → build one layer →
  host localhost → screenshot → refine → separate tester → defects
  back to same builder → loop until clean → land → CI green →
  production on Suyash's word → live dummy verification.
- Update this page in the same change whenever a tool, link, voice,
  reel rule, or setup step changes. That is how the pack stays true.

## 8. Current state 2026-12-12 evening (read with TASKS board)

Local master task list (survives everything, tick only when proven):
`~/workspace/your_files/task-list/TASKS.md` — its newest board wins
over older sections. Local rules: `~/AGENTS.md`, `~/MEMORY.md`,
`~/SOUL.md`; every-agent sheet instructions:
`~/workspace/jeeguru-topic-sheets/INSTRUCTIONS-EVERY-AGENT.md`.

### Concept Sheets (deep, finalised template)
- Subject-wise rule forever: Physics = best-notes PLUS Ambarish
  Sir's notes whole + chapter PYQs (depth); Maths = concepts more
  from PYQ side + notes support; Chemistry = same sheets from
  notes, improved in place, never rebuilt (reference standard).
  Improve means improve the same thing, not rebuild it.
- Gravitation sample finalised by Suyash 2026-12-12 15:57 IST
  ("perfect"); every Physics + Maths chapter built same template:
  authored topics inside chapter, gold highlights, page chips,
  notes diagrams inside ideas, formula cards + symbols, olive
  How JEE Asks It, Remember/Bonus, Recall, Linked PYQs truly
  per-topic each question once. Counts/proof:
  `~/workspace/jeeguru-topic-sheets/deep-all/QA-REPORT.md`.
- Chemistry + Maths improved in place from chapter-wise JEE Main
  PYQs 2019-2026 (proven gaps only, 0 lost): reports in
  `~/workspace/jeeguru-chem-main-improve/REPORT.md` and
  `~/workspace/jeeguru-topic-sheets/deep-all/maths-main-improve/`.
  Book-needed theory gaps listed in chem BOOK-NEEDED.md (local chem folder); JEE
  books Suyash drops via Drive links go to
  `~/workspace/jeeguru-books/inbox/`, indexed chapter-wise,
  reference only where notes+PYQs lack theory, traceable to page,
  never copied as-is. Waiting on his links at last update.
- Derivations: last section 7 in every chapter (Physics/Maths/
  Chemistry), steps explained, notes diagram attached, then
  Assumptions taken + Traps, each earned from chapter PYQs.
  Merged + rendering landed; proof/counts:
  `~/workspace/jeeguru-derivations-merge/REPORT.md`.
- Unique PYQs: Physics/Chemistry/Maths chapter-wise only, attached
  to Concept Sheets, old labels removed, Cloudflare live; detail
  `docs/knowledge/unique-pyqs.md`, local
  `~/workspace/jeeguru-unique-redo/`.
- Rendering audit/fix: `docs/knowledge/rendering.md`, local
  `~/workspace/jeeguru-render-audit/`; remaining braced-script
  class named there, next pass owed.

### Teacher / agent
- Revision/Continue + awareness: full chapter map, Continue
  button naming next topic, resume without repeat, Hinglish and
  side-doubt handling. `docs/knowledge/revision-continue.md`,
  local `~/workspace/jeeguru-awareness-audit/REPORT.md`.
- Agent app-control tools: agent opens Concept Sheet/drill/walk/
  Studio/saved/search in front of student; Settings/account/
  payment hard-blocked. `docs/knowledge/agent-app-tools.md`.
- Main chat teacher has NO hidden background sub-agents; Studio
  background sub-tasks are visible (activity dot). Report button
  (liquid-glass red flag, Supabase table, students cannot read
  reports): local `~/workspace/jeeguru-report-button/REPORT.md`.
- Super-admin `/admin`: only Suyash's elixir app account,
  hard-coded server + Supabase RLS, read-only students/chats,
  audit log. `docs/knowledge/super-admin.md`. Never use his real
  password for testing; dummy only.

### GuruRank model mission (not training at last update)
- Live v6 shipped; v7/v8 failed honest gates, nothing fake
  shipped. 48-hour beyond-850 mission: research done, training
  not started at 2026-12-12 report. Improved first-search pools
  measured v6 alone higher; shield judge must rebuild to exact
  size before any claim, same-run v6 mandatory.
- Permanent folder: `~/workspace/model-research/` (README, INDEX,
  REPORT-2026-12-12.md, papers/SOURCES.md ranked legal sources:
  arXiv, Semantic Scholar, OpenAlex, Hugging Face Papers, CORE,
  Unpaywall; billiondollarpdf = inspiration index only).
  Mission: `~/workspace/jeeguru-gururank-850/` (plan, papers,
  data, first-search, shield). Next: shield rebuild, teacher +
  Ettin zero-shot, clean data, train, honest gate.

### Video / voice (single home from 2026-12-12)
- Open-source editing home in this repo: `video-editing/`
  (README index pointing every file, templates, scripts, process,
  tools setup). Do all editing from there. Local mirror/rules:
  `~/workspace/youtube/START-HERE-REEL-WORKFLOW.md`, RULEBOOK.md,
  editing-tools/TOUR-VIDEO-PROCESS.md (local youtube folder).
- Tour template: phone auto-acts (question typed, model responds,
  buttons clicked, right-side text updates, tabs hidden, whole
  phone visible), improved Miles voice, captions = voice. Feature
  videos use same template; save template in `video-editing/`.
- Improved voice pipeline open source: `improved-voice/` in this
  repo (README top line only claims pipeline ours; licence notices
  kept). Reel voice from now = improved Miles. App voice stays
  Neerja only.
- Tools installed/tested 2026-12-12: design-to-motion,
  ffmpeg-skill (41 tools), VoiceStudio CPU-only (AGPL app, model
  weights non-commercial, clone only with licence/consent, never
  real person without permission). Setup/start commands in
  `~/TOOLS.md` + `video-editing/` docs. Watch-video skill:
  `~/workspace/custom-skills/watch-video/SKILL.md`.

### Deploy / running / next (check TASKS board for live truth)
- Production deploy only on Suyash's word, manual, auto-deploy
  off, latest + one rollback, exact-commit CI green first.
  2026-12-12 18:01 IST he ordered deploy of everything built so
  he can review Concept Notes; deploy + dummy live proof was
  running at this update — verify deployment state on Vercel/
  live site before claiming live, never assume.
- Running/owed at this update (verify, may have finished):
  production deploy proof; feature videos + template save;
  video-editing repo arrangement; tour v10 shown, upload only on
  approval; books Drive links from Suyash; Google Drive secret
  paste + Google sign-in round-trip proof; ImprovMX records;
  Turnstile setup; QIS mobile pan port; rendering next pass.
- Continuity rule forever: every tool/setup/process/template/
  state/next-step change updates this page + TASKS + relevant
  knowledge paragraph in the same change, pointed clearly, so a
  switched model continues exactly where work left.
