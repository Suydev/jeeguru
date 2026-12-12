# Design Fingerprint — JEE Guru, WHOLE APP (Suyash, 2026-12-12)

## Opening law — never forget quality built before
Anything built in the app: **fingerprint first, plan properly, then build.**
Deeply analyse the current part (code + screenshots as student sees it),
write its fingerprint in code language, grill the plan against it
(Karpathy + Grill-Me, forever first), then rebuild keeping the fingerprint.
Never rebuild from scratch, never reduce quality/structure silently,
redesign only on Suyash's word. Improve = improve the same thing.

## Evidence + honesty box (read first)
- Measured 2026-12-12 from **current master code**, commit
  `82367b223cc5e681bafd746a494d51981b5c46d2` (read via PAT helper,
  read-only): all of `web/src` UI files (296 blobs fetched; vendored
  liquid-glass/QIS engine internals excluded, their app-facing presets
  and UI read), `docs/knowledge/*`, repo `AGENTS.md`/`CLAUDE.md` tree.
- The local `~/workspace/jeeguru-topic-sheets/repo/` copy is a **partial,
  stale snapshot** (4 web files) — do not measure from it.
- Repo already carries `docs/knowledge/design-fingerprint.md` (10,176 B,
  Concept Notes + drill + lists, with the law block). This file extends
  it to the whole app; parent merges/pushes, links stay in AGENTS/CLAUDE.
- Screenshots: today's live dummy-account set
  fingerprint-shots/ (landing, home, nav glass, More, chapter/topic
  lists, Chemistry + Physics sheets, 390×844@2, real Chrome) is the
  visual evidence. A fresh mobile-shot attempt 2026-12-12 16:39 IST
  produced **no file after ~90s** — not retried, nothing invented;
  parts without shots below are code-measured only and say so.
- Design lenses checked against: Apple HIG/Liquid Glass skill,
  Charles colour (measured tokens, one accent), UI/UX Pro Max
  (44px targets, ≥8px spacing, accessibility first), Awwwards budgets
  (usability leads in a study app; signature moments sparing).

## 1. Global system — the one look every part shares
Tokens `web/src/index.css` lines 40-282, 287-373 (Tailwind 4, spacing unit 4px,
`sm`=640, `lg`=1024):
- Three themes, same geometry: **Dark** (default) canvas `--bg-0`
  `#1b2126`, panel `#202a32`, raised `#27333d`, overlay `#3b4751`, text
  `#ffffff`/`#bcc6d3`/`#c8cbd5`; **Light** warm paper `#f6f1e8` /
  `#fdfbf6` / `#efe8da` / `#e7ddcb`, ink `#221d14`/`#57503f`/`#6e675a`;
  **Premium** (`.scenery`) photo wallpaper (sakura/forest/fuji/night/
  own photo, device-only) under translucent warm veil
  `rgba(251,243,238,.33)` canvas, panel `rgba(253,248,243,.95)` —
  text never sits on raw photo; Reduce Transparency kills photo+glass.
- One accent `--highlight`: lavender `#a5b4fc` dark / brand gold
  `#9a7b1e` light / rose `#a11c49` premium; on-highlight flips for
  contrast. Accent = active/selected/progress/primary-study-action only
  (Charles 1–8% area). Send blue is separate: `#0a84ff` dark /
  `#007aff` light (Apple system blue, composer send + voice send only).
  Citation `#a5b4fc`/`#1d6fd6`/`#9c1a4b`. Success text `#6ee7b7` dark /
  `#1e7a46` light; error `#fda4af`/`#b33838`. Report red is the one
  loud exception (see §14).
- Borders 1px: `#29343d` / strong `#303d47` / interactive `#374552`
  (light: ink 10%/20%, `#8a8172`). Floating chrome has **no hairline** —
  zones separate by space alone (curve pass 2026-12-10).
- Radius: base `--radius` 14px → sm 8.4, md 11.2, lg 14, xl 19.6,
  2xl 25.2, 3xl 30.8, full pill. Concentric rule: outer = inset +
  inner (sidebar 12+16=28; top bar 12+16=28 wide, 8+16=24 phone).
  Cards rounded-xl/2xl, rows rounded-[14–16px], chips/buttons pill.
- Type: Inter Variable (UI), Source Serif 4 (ALL study prose: answers,
  sheets, questions), Caveat 600 (handwritten section headings),
  Noto Devanagari fallback (`:lang(hi)` line-height 1.8, Hindi only
  when student chooses). Scale closed set: meta 12/1.4, ui 14/1.5,
  body 16/1.66, question 24/1.35, display 30/1.15 serif semibold
  tracking −0.02em. Eyebrow everywhere: 11–12px, 500–600, uppercase,
  tracking 0.08em, ink-2/3. Numbers tabular-nums; mono only for
  counts/timer/shortcut hints/tools.
- Maths: KaTeX 1.08em in answers, 1.21em display + question text,
  1.02em upright-chemistry in concept sheets; wide formula scrolls
  inside its box, page never scrolls sideways. Raw TeX on screen =
  defect, never fingerprint.
- Material law: **content solid, glass only on navigation/floating
  chrome** (top bar, sidebar/drawer, composer, menus, pills, toasts).
  Real Liquid Glass (bilalgursen kit, vendored verbatim, never edited;
  calibration in `web/src/components/liquid-glass-jeeguru/preset.ts`): neutral
  tint (colour from content behind, never surface colour), dark
  shape-following edge outline `#000` α0.22 1px + brighter specular
  rim 1.35, saturation 1.3, diffusion ~10px; pill/bar/menu shadow
  recipes 1.0/1.25/1.8. CSS fallback `.glass-surface` blur16
  saturate1.55, bg raised 62% (strong 82% over bright scans),
  inset speculars; Chromium refraction via `html.lg-refract` SVG lens
  maps (pill/lg/bar shapes); no-backdrop-filter or Reduce
  Transparency → solid raised, same shape. Glassmorphism (frosted
  blur panel as the design) is banned — Suyash's ruling.
- Motion: tokens state 120ms, panel 160ms, dialog 200ms;
  `--ease-out-expo` cubic-bezier(.16,1,.3,1) (spring stand-in),
  `--ease-sheet` (.32,.72,0,1) full-travel slides; entrances
  fade+8px rise 150ms only where meaningful; press scale .96–.98;
  chevron rotate 120ms. Animation levels (Settings): Best look /
  Balanced / Smoother / Off + Auto (`web/src/lib/animPerf.ts`,
  `data-anim-tier`): Smoother drops refraction + calms Motion/kit,
  Off stills everything, glass solid. OS Reduce Motion + in-app
  Reduce motion cap at Smoother; Off only by student's pick.
  Global reduced-motion ≈ instant. Never ease-in, never transition:all.
- Touch/accessibility floor: min-h-11 (44px) targets on every student
  control (visual may be 36px with padded hit area, e.g. capsules);
  focus-visible ring 2px highlight (ring/50 3px on Base UI primitives);
  aria-labels name the action; disabled opacity .5–.6 (send button
  disabled = overlay bg, opacity 100). Known gap, fix don't copy:
  `web/src/components/ui/button.tsx` default h-8/sm h-7 sizes are under 44 — surfaces
  override with min-h-11; new work must too.
- Layout columns: reading/chat/composer max-w 860px; page surfaces
  (Studio/Tools/sheets) max-w 880px px4/6 pt6 pb16; landing/auth
  max-w 800px / card. Phone-first, designed not shrunk.

## 2. Landing + auth (code-measured; landing shot 00)
- Landing `/` static, no session read: 52px panel top bar (logo+name
  left, sign-in right, max-w800), hero eyebrow + serif display
  headline max-w22ch (36px sm+), body ink-2 max-w60ch, primary pill
  CTA + quiet secondary, feature grid 2col sm+ separated by top
  border, mono highlight numerals, meta footer. Same tokens, no
  marketing palette.
- Auth pages (login/signup/forgot/reset/claim/magic/invite):
  centred min-h-dvh px4 py8, logo link above, card rounded-xl border
  panel py6 shadow-none, title text-question semibold, footer strip
  border-t px6 pt5 centred ui ink-2. Google button full-width min-h-12
  rounded-xl border panel, gap3, active scale; primary submit
  full-width bg-primary. Errors plain words beside field; generic
  answers for magic/reset (no account probing). Delete account:
  button → "Do you really want to delete your account?" → type
  password → confirm. Email templates match app theme.

## 3. Shell: sidebar / drawer / top bar (shots 01–03)
- Sidebar lg+ only: floats, 12px gap all sides, panel 264px,
  radius 28 concentric, per-theme scene image (`sidebar-scene`:
  aurora dark / botanicals light / twilight premium) refracted by
  inner Liquid Glass host; scene fixed, only chat rows scroll.
  Open spring stiffness430 damping42 mass.82 (inner 520/46/.7,
  x −10→0, opacity .68→1); close 150/120ms ease-sheet; width glide
  clips pinned 264 column so labels never reflow.
- Drawer phone: 84vw max-w320, rounded-r-28, same scene+glass
  parent-child, scrim, Esc/scrim close, safe-area top inset.
- Top bar: floats (12px wide / 8px phone inset), h52, radius 28/24,
  glass over panel colour fallback, no border; menu button (phone/
  collapse), logo tile size7 rounded-md + name ui semibold tight,
  account slot right; all buttons min 44.
- Nav rows (shared list): min-h-11 rounded-[14px] px3 gap2.5 ui,
  icon size5 ink-3 → highlight when active, active bg highlight/12
  + medium; accent rows (Home/New chat) highlight icon. Order:
  Home, New chat, Search (Ctrl+K mono hint lg), Past chats,
  PYQ Practice, Daily Challenge, Concept Sheets (NEW pill),
  then More menu groups Study (Scroll Reels, Daily, Missed, Deck) /
  Create (Studio, Tools NEW) / Library (Concepts, Saved Concepts,
  Notebook, Past chats, Study stats). Count badge: h5 min-w5 pill
  highlight, mono 10px semibold on-highlight. NEW tag: h5 pill
  highlight px2 10px bold tracking.08 uppercase — tinted, not glass.
- Chats region between destinations and footer: eyebrow PINNED /
  RECENT 11px uppercase ink-3, rows min-h-11 rounded-[16px] pl3 pr10,
  pin button size8 right (fill when pinned, hover/focus reveal),
  active left tick w0.5 h5 highlight; empty = one quiet meta line.
- Footer: account + Dark/Light/Premium segmented glass pill
  (travelling lens, segments ≥44) pinned bottom, safe-area padding.
- Account menu: glass menu swelling from its button (not dialog),
  signed-in facts quiet header block, Log out sole destructive row.

## 4. Chat home + thread (shot 01; rest code-measured)
- Empty home: eyebrow "STUDY FROM YOUR SOURCES", serif display
  "Ask a question. Work from the evidence.", ui ink-2 subline max-w62ch,
  meta route line "Search → Understand → Check the source", starter
  cards grid 1→2col gap3 rounded-lg border panel p3, kind eyebrow
  highlight + ui prompt, hover raised+border-strong 120ms.
- Thread max-w860 px4/6 pt10 pb12. Question header: eyebrow meta,
  question text-question semibold clamp 3 lines + "Show full
  question" meta highlight toggle (only when really clamped),
  edit/copy icon actions, border-b divider.
- Answer: serif body 16/1.66 (.md class), headings serif (h3 question
  size mt6, h4 body mt5), KaTeX as §1, streaming caret block
  0.55em×1.05em highlight animate-pulse. Recap sticky bar h10 glass
  when question scrolls away. Version pager Previous/Next meta.
- Sources: citation capsules row — glass pill h36 (44 hit area),
  icon size3.5 citation (page/diagram) or success (web), sideways
  scroll with end fade mask, no page sideways scroll; tap opens
  page viewer / figure / new tab. No passage dump, no author name,
  no YouTube link on any surface (2026-12-07 strip rule).
- Answer actions row border-t pt2: Listen (glass reveal, §13),
  report flag (§14), copy, more-like-this; related-questions card
  rounded-xl panel, header min-h-11 eyebrow highlight + chevron.
- Status pill while teacher works: glass capsule h9 radius999 px3.5,
  logo mark + divider + 3–4 word real stage brief ui ink-2, pulsing
  highlight dot size1.5; sits in reserved band between thread and
  composer (never covers answer), or in-flow under question.
  Briefs from real stage events only, never timers.
- Jump-to-latest: glass pill min-h-11 centred above composer.
- Past chats sheet: real archived list, no skeleton theatre;
  empty store says empty plainly. Chat PDF/print view: clean
  serif print layout, chrome stripped.

## 5. Composer + menus + voice input (shot 01)
- One-row floating pill at rest (ChatGPT-clean, 2026-12-10):
  glass-surface bar radius 1.75rem, violet glow = 1px specular rim
  brightest at top + wide low falloff beneath (static, one paint;
  busy = border-beam, drag-over = dropping state). Max-w860 px3/6.
  Row: + button, field, mode/effort chip, mic, send; icons size10
  (11 phone) rounded-full ink-2 press-scale.
- Field: min-h-11 max-h-40 grows, transparent, body 15px phone /
  ui md+, placeholder ink-3; @ opens plugin picker, chosen plugin =
  inline chip highlight/15 pill ui semibold highlight with ×.
  Attachments inside pill: thumbs 64px rounded-xl border, remove
  badge size6. Send size11 rounded-full bg-send white icon,
  disabled overlay/ink-3. Stop replaces send while generating.
- + menu / ask menu: popover rounded-2xl border-strong
  bg-popover/95 blur18 saturate150 shadow-xl, eyebrow header,
  rows icon-in-raised-circle size9 + body label + ui ink-2 subline;
  "Teach step by step" lives here and in @ picker.
- Under-bar meta line centred ink-2/3 (shortcuts desktop, hint phone).
- Voice recording swaps bar content, same glass pill: live transcript
  min-h-16 body, waveform bars 2–3px ink-2, timer tabular ui ink-3,
  discard + "Stop and send" h11 pill bg-send. Mic permission/error
  in plain words.

## 6. Walk / QIS player (code + knowledge; no fresh shot)
- Full-screen board-hero overlay: header panel border-b px3 py2
  (eyebrow title tracking.12, language pill, start-over, close),
  stage rounded-xl, transport bar panel border-t; desktop side rail
  300px step cards rounded-xl panel p4. Board tokens `--wb-*`:
  board `#15181f`, ink `#eef0f6`, given blue `#6aa3ff`, find cyan
  `#4fdcf0`, good `#6fdc9c`, bad `#ff8a92`, accent amber `#ffc24d`,
  laser `#ff3048` core `#ffdcdf`, highlight amber α.26. Board never
  clears; hand-written lines, diagram left-offset world 860px,
  phone board scaling rules in index.css:542-566.
- Voice (Neerja) leads pen; captions = written form, narration =
  spoken form (pronunciation layer server-side); sync offset
  >0.3s/line = defect. Gates pause "your turn": options typeset
  maths like board, min-44, detours short bullets + real diagram,
  return to exact line. Ending card centred bottom-16 rounded-xl
  panel shadow-overlay. Confirm dialog max-w-sm rounded-xl, scrim
  black/45. Voice fail → caption-only + note inside overlay, walk
  never dies; slow voice → opens unvoiced after 30s. Generation
  states plain words + Try again; end state always board or error.
- QIS vendor UI (slice1.css): glass cards radius20/16, surface 72%
  mix, border neutral 18%, pill controls, accent button 650 16px
  Inter radius999 shadow accent 70%; help amber `#e8b34b` tint.
  Live-teacher slices are logic behind walk, not a second look.

## 7. Guru Studio + activity dot (code-measured)
- Page max-w880, eyebrow + serif display title + ui ink-2 intro
  max-w62ch; sticky glass segmented tabs pill (panel/70 blur-xl p1).
  Entrance fade+rise 150ms. Creation rows min-h-14 rounded-2xl panel
  px4 py3, icon tile size10 rounded-xl highlight/12 highlight,
  body medium title, meta ink-3 sub, chevron. Empty state rounded-2xl
  panel px5 py8 centred, max-w42ch. Running job card: plan checklist
  rows min-h-9, status disc size6 (success/15, highlight/15 spin,
  error/15, pending hollow dot), pending ink-3 / done ink-2 /
  running medium; sub-work indented pl9 meta with activity chip
  size5 icon+colour per type. Progress bar h2.5 pill highlight on
  panel. Interrupted job = honest card + Resume, never fake state.
- Activity dot shell-wide: fixed top68/76 right3/4 z40, glass-ish
  pill min-h-11 panel/95 blur shadow-lg, pulsing dot size2.5
  (activity colour / success / error) + meta semibold label; tap →
  feed card w340 max rounded-2xl panel p4 shadow-xl, same checklist
  language. Top bar itself stays sparse.

## 8. Drills + PYQ bank/search (shot 08 in old set; code-measured)
- Drill full-screen fixed z50 bg canvas: glass-strong pill strip
  min-h-14 radius-full px2/4 (exit, chapter·topic ui semibold
  truncate, Question N of M, mono timer tabular hidden phone,
  bookmark-to-deck, report, palette). Body max-w4xl centred p4/6
  pb28; question card rounded-xl panel p4/6 serif; meta line ink-3
  (date·chapter·topic·difficulty·type·+4/−1). Options min-h-14
  rounded-xl panel p3 gap3, letter tile size8 rounded-lg border
  raised → active highlight fill on-highlight; checked: key
  success border+success/10, wrong pick error+error/10. Numeric
  input min-h-12 rounded-xl raised body, focus highlight.
  Solution card rounded-xl panel, action chips min-h-11 rounded-lg
  border-interactive, stats grid 2→4col hairline cells, result pill
  success/error tint meta semibold. Footer bar min-h-16 panel
  border-t safe-area: Previous / keyboard hint meta ink-3 md+ /
  Check-answer highlight pill. Palette drawer: phone top sheet
  max-h55dvh, desktop right w80; question grid 6col state tiles.
  Error state rounded-xl error/30 border error/8 tint ui error.
  Empty/loading centred ui ink-3 py20 — plain, no fake skeleton.
- PYQ Practice browse: filter chips h8 pill border panel ink-2 →
  active highlight fill on-highlight medium; exam segmented
  rounded-lg panel p1 h8 segments; selects h11 rounded-lg panel;
  chapter/topic rows rounded-xl panel divide-y p3, index tile size8
  rounded-lg raised meta semibold tabular, ui medium name, meta
  ink-3 counts, chevron rotates 90; applied-filter chips highlight
  border + highlight/10 text highlight with ×; Practice CTA h9
  rounded-lg highlight (min-h-11 where standalone). Counts always
  served real numbers, never estimated in UI copy.
- Daily Challenge dialog + stats/mastery: same card language;
  result screen XP honest (catch-up halving stated), streak/result
  pills success tint; mastery map grid tiles highlight intensity.
  Revise-concept reuses sheet shapes (§15).

## 9. Saved: Notebook, Doubt Deck, Missed, Concepts (code-measured)
- Notebook: floating glass toolbar max-w4xl radius1.25rem (title,
  view segmented raised p0.5 min-h-11 segments active highlight,
  search h11 rounded-xl raised pl9, sort select); chapter cards
  grid 2/3/4/5col min-h-32 rounded-2xl raised p4, eyebrow meta,
  ui semibold title clamp2, big display count highlight tabular;
  question rows rounded-2xl raised p4, status chip pill tinted,
  meta lines ink-2/3 clamp; empty = icon tile size14 rounded-2xl
  raised + meta max-w64 centred py24; skeleton cards pulse rounded
  (honest, ready-gated, no flash). Bottom glass action bar max-w2xl.
  Bookmark buttons: 36–44px, saved = highlight fill.
- Doubt Deck: header card rounded-2xl border-strong panel, heading
  font-heading xl/2xl semibold tight, meta chips pill raised/border;
  glass segmented + search pill min-h-11; list rounded-2xl
  border-strong divide-y max-h22rem, row min-h-14 px4 py3, active
  left bar w1 highlight, ui medium clamp2, meta ink-3; review card
  rounded-3xl border-strong panel, progress h1 pill highlight,
  question serif lg/xl, answer raised rounded-2xl, footer raised/40;
  grade buttons grid 2/4 min-h-14 rounded-2xl; primary min-h-12 pill
  highlight px6/10 semibold; cleared empty rounded-3xl px6 py14,
  disc size16 success/12. Deck toast = glass bar radius1.25rem
  success/error border tint.
- Missed Concepts: grid + honest skeleton (Quizrr standard),
  cards same rounded-2xl raised language, status chips.
- Concepts/Saved Concepts: §15 lists; remembered toggle pills.

## 10. Settings + account + your data (code-measured)
- Dialog page-shape: sticky glass tabs pill (General / Voice /
  Model / Account / Your data, min-h-11 segments), sections space-y5
  pt4; row = label + meta ink-3 explanation left, control right gap4.
  Theme toggle group pressed = highlight fill on-highlight semibold;
  Premium reveals wallpaper picker (thumbs rounded-lg, own-photo
  device-only note). Animations: level segmented + preview dot that
  obeys tier live + plain-words device note. Reduce motion switch,
  Voice controls switch: Apple switch green `#34C759`, glass knob
  lens-drag, 44 hit area. Model tab: BYO model section, free-limit
  sections, error log (mono meta, quiet). Account: change email/
  password, invite, reauth, delete (type-password flow §2).
  Your data: export/import/Drive sync, plain honest status,
  Drive = upgrade never gate. Destructive = error-solid pill
  on-error, confirm inline card rounded-2xl border-strong.

## 11. Tools (code-measured)
- Page max-w880 eyebrow + serif display + NEW pill + ui ink-2 intro;
  close icon button size11 rounded-lg border-interactive; tool tabs
  chip row overflow-x. Drop zone min-h-44 rounded-2xl border-2
  dashed centred, serif lg title; result cards rounded-lg raised,
  mono meta for file facts, highlight/10 answer tint; calculator
  display h14 rounded-lg raised mono xl right, keys grid 4/8col
  min-h-11 rounded-lg mono active scale.97; converter selects/inputs
  h11, swap circle size11 border-interactive, result highlight/10
  mono semibold; QR preview size44 white rounded-lg border.
  Sliders accent-highlight. Tools stay in app tokens — no gadget skin.

## 12. Scroll Reels in-app + social/YouTube (code + rulebook)
- In-app reels: full-screen snap-y mandatory 100dvh, canvas
  oklch(.16 .02 260) white ink (own dark stage, theme-independent),
  subject/accent glow blobs blur-3xl 25%; segmented progress h1
  (done white / current highlight / todo white/25); top bar glass
  black/35 pills min-h-11, subject filter chips active white/black;
  content max-w34rem px5 pr19 (right rail), eyebrow chip white/10
  11px bold tracking.16 + subject dot, hook 2.1rem black leading.95
  tracking−.04, body 1.12rem semibold white/92; formula/diagram card
  rounded-2xl white/12 border black/35; poll options min-h-11
  rounded-xl white/15 border white/5, reveal emerald tint card,
  CTA min-h-12 rounded-2xl white bg black bold; right rail size12
  glass circles (Listen/Save saved=highlight/Share/Not interested);
  slow-story: hook → "See it slowly" one line per tap + step dots →
  think → loop line → next tease; calm end card, no infinite feed.
- YouTube/social (outside app, `~/workspace/youtube/RULEBOOK.md`):
  1080×1920, hook frame0 pain+numbered promise, karaoke captions =
  voice word-for-word, typeset formulas (raw ^/_ rejected), animated
  diagram, v2 sound locked, thumbnail logo-only no person + JEE
  MAIN 2027 pill, every claim proven from bank. App link in
  description/pinned comment. Never basic/childish level.

## 13. Voice everywhere
- Neerja only. Listen button shared all surfaces: speaker icon alone
  at rest, word grows beside icon on hover/focus/touch (glass
  reveal), aria-label always full; renders nothing when voice off
  in Settings. Sheet play = circular outline play, no "Listen" word,
  segment highlight gold α.16 outline α.45 radius12 350ms held
  1600ms, caption = spoken words exactly, never say "see the
  highlighted part". Walk voice §6. Voice input §5. Failure =
  plain toast ("Couldn't read this aloud"), never dead button.

## 14. Report button, toasts, errors, empty/loading
- Report: red flag in true glass pill size11, quiet at rest,
  active scale.95; only where content can be wrong (answer end
  beside Listen, concept notes, PYQ solution) + More menu; never
  nav chrome. Window: centred modal every screen size (never side
  drawer/bottom sheet), scrim black/45 + backdrop blur/saturate focus,
  glass-surface card max-w-md rounded-3xl panel/90 p5, reason select + note
  rounded-xl border min-h-11, Cancel outline pill / Send filled
  foreground pill min-h-11 disabled opacity.4.
- Toasts: liquid-glass kit stack bottom-centre (sonner swapped out,
  same call API), neutral glass every theme, page lean-in gather
  only at Best look + capable device. Copy plain short past-tense:
  "Saved to Doubt Deck", "Answer copied", "That image couldn't be
  read", "The question bank is unavailable right now." Slow-internet
  toast: one gentle plain-words toast per stall stretch, max once.
- Errors: plain words + Try again, no technical terms, no dead end;
  inline error tint cards (error/30 border, error/8 bg) in drills,
  error text token elsewhere; honest unavailable states (page
  viewer 404 = stated unavailable, never blank plate).
- Loading: first-load gate full-screen canvas, logo tile size14
  rounded16 panel, title 22 semibold, ui ink-2 balance text,
  progress h1.5 pill highlight + tabular meta, real progress only;
  failure plain + Try again + quiet way through. Skeletons only
  where shape is known (Notebook/Missed), pulse bg-muted rounded-md,
  ready-gated anti-flash. Status pill §4 for teacher stages.
  Empty states: centred icon tile + ui semibold + meta ink-2
  max-w42–64ch + one action; never fake data, never skeleton theatre.

## 15. Concept Notes + lists + drill detail
Unchanged from the pushed fingerprint — kept verbatim below so this
file stands alone. Highlights, page chips, figures, patterns table,
remember/recall, linked PYQs, remembered marking: all as written.

---

# Design Fingerprint — JEE Guru (Suyash, 2026-12-12 15:26–15:33 IST)

## Opening law — never forget quality built before
Anything built in the app: **fingerprint first, plan properly, then build.**
Deeply analyse the current part (code + screenshots as student sees it),
write its fingerprint in code language, grill the plan against it
(Karpathy + Grill-Me, forever first), then rebuild keeping the fingerprint.
Never rebuild from scratch, never reduce quality/structure silently,
redesign only on Suyash's word. Evidence: his 8 screenshots 2026-12-12
15:31–15:32 IST (Coordination Compounds topic sheet + chapter/topic lists)
and 14:35 IST (drill). Measured from master code, not screenshots alone:
`web/src/index.css`, `web/src/components/shell/ConceptSheetDialog.tsx`,
`web/src/components/concepts/ConceptsPage.tsx`,
`ConceptMemoryToggle.tsx`, `SheetTeacherPlay.tsx`, `web/src/lib/sheetText.ts`,
`DiagramFigure.tsx`. Tailwind 4, spacing unit 4px, `sm`=640px.

## Tokens (`web/src/index.css` lines 40-225, 493-532)
Dark default / light `.light` / premium `.scenery`:
- canvas `--bg-0` `#1b2126` / `#f6f1e8`; panel `--bg-1` `#202a32` / `#fdfbf6`;
  raised `--bg-2` `#27333d` / `#efe8da`; overlay `--bg-3` `#3b4751` / `#e7ddcb`
- text `--text-1` `#ffffff`/`#221d14`; ink-2 `#bcc6d3`/`#57503f`;
  ink-3 `#c8cbd5`/`#6e675a`
- border `#29343d`, border-strong `#303d47`, border-interactive `#374552`
  (light: ink at 10%/20%, `#8a8172`)
- `--highlight` `#a5b4fc` dark (lavender — Practice pill, section numbers,
  checks, progress) / `#9a7b1e` light (brand gold) / `#a11c49` premium;
  on-highlight `#1b2126`/`#ffffff`; citation `#a5b4fc`/`#1d6fd6`
- Concept-only: `--cs-mark` gold highlighter `rgba(196,181,84,0.32)` dark,
  `rgba(176,148,32,0.3)` light; pattern olive `--cs-olive` `#393417`,
  alt `#2b2711`, text `#eae3b0` (light `#eae3b4`/`#ddd198`/`#45400f`)
- shadow only on note card: `0 8px 28px rgba(0,0,0,.28),0 1px 2px rgba(0,0,0,.2)`
- radius base 14px: lg 14, xl 19.6, 2xl 25.2, full pill. Borders 1px,
  formula 2px. Content solid — glass only on navigation/sticky bars
  (`bg-*/95` + blur 4px) and liquid-glass menus; never glass content cards.

## Typography
- Sans Inter Variable (UI, chips, labels); Serif Source Serif 4 400/600
  (all study prose); Caveat 600 (handwritten headings); Noto Devanagari.
- Scale: meta 12/1.4, ui 14/1.5, body 16/1.66, display 30/1.15.
- Card heading 24px/700 sans; subtitle 17px serif italic ink-2;
  section heading `HandHeading` Caveat 27px/600, number in `--highlight`
  ("2. Formulas", "3. How JEE Asks It", "5. Recall Check — Cover and Say",
  "6. Linked PYQs"); core prose serif 17px/1.625 foreground/95;
  patterns/remember/recall/PYQ serif 15.5px/1.375; chips 11px/600 uppercase.

## Highlight — the signature (`web/src/lib/sheetText.ts`, `.cs-mark`)
- Author's key phrases in core ideas only, from data `marks[]`, exact
  substring, non-overlapping, mark touching `$…$` grows over whole formula.
- Style: gold `--cs-mark` background, radius 3px, padding 0 2px,
  `box-decoration-break:clone`, no weight/underline change. Printed-notes feel.
- First mark repeats in eyebrow: `IDEA 5 OF 6 · ONLY 2 GEOMETRICAL ISOMERS`
  (11px/600 uppercase ink-2). Empty `marks[]` = fingerprint broken.
- Selection = highlight/on-highlight. Teacher voice block: gold
  `rgb(245 197 66/.16)` + outline `.45`, radius 12px, 350ms, held 1600ms;
  never say "see the highlighted part" aloud; caption = spoken words.

## Concept Note card (`ConceptSheetDialog.tsx:448-896`)
Page, not modal: max-w 880px, px16/24, pt24 pb64, entrance fade+8px rise
150ms. Card rounded-2xl, border-strong, bg-panel, p20/24, shadow-overlay.
Order, never collapsed: header chips (subject/chapter/High yield
highlight/50) + report flag + teacher play (44px pills) → crumb → heading →
serif italic one-liner → 4-step organiser tiles (rounded-xl raised/60,
p12×10) → sticky jump chips (44px pills, blur bar) → memory progress
(raised/60 box, 8px highlight bar, 300ms) → sections mt28:
1. The Concept — idea blocks space-y12, eyebrow, highlighted serif prose,
   figure (rounded-lg border, max-w384, expand badge 28px, caption
   "From your notes · p.18"), page chip, then
   "Cover it. Say it in your words — then mark:" + Remembered/Not yet pills.
   Callout box: rounded-xl border-strong bg-raised p14, Caveat title 21px
   highlight; floats right w240 at sm+, after Idea 1 on phone.
2. Formulas — grid gap10, 2 cols sm+; box rounded-xl **2px highlight/45**
   bg-raised px16 py12 centred KaTeX (display 1.21em), label 12px ink-2 +
   page chip; symbols list below (48px symbol column).
3. How JEE Asks It — table rounded-xl border-strong; left pattern cell
   olive `--cs-olive` 38% semibold, even rows alt; right move cell panel;
   cells px14 py10; stacks on phone; page chip in move cell.
4. Remember! (+ Bonus same shape) — rounded-xl border-strong raised/60
   p16, rows gap10, Check 16px highlight, serif 15.5px.
5. Recall Check — Cover and Say — intro line, native `<details>` cards
   rounded-xl raised/60 px16 py8, summary min-h44 serif 15.5/600
   ("JEE shows this shape — what is your first move? …",
   "Write the formula from memory: …", "What trap is waiting…"), no animation.
6. Linked PYQs — count line "90 past-paper questions on this topic — tap
   one to practise it. Showing the first 8."; list rounded-xl border-strong
   divide-y; row min-h44 px14 py10, exam+year serif 15.5/600, type 12px
   ink-2, ArrowRight 16px ink-3; "Show all N PYQs" full-width button,
   chevron rotates 180°. Footer provenance line + gap italic.
- Page chip `p.16`: pill, 1px citation/40, px6 py1, 11px citation,
  ml6, opens notes page. Every formula/move traces to a page.
- Remembered/Not yet (`ConceptMemoryToggle`): pills min-h44 gap8, 14/500,
  icon16; remembered active = filled highlight + on-highlight + Check, no
  border; not-yet active = highlight border + raised + highlight text +
  CircleDashed; tap active clears; focus ring 2px highlight.
- Prev/Next: two flex-1 min-h44 rounded-lg border-interactive buttons,
  eyebrow PREVIOUS/NEXT 11px uppercase + truncated topic name, arrow16.
- Toolbar: ← Topics / ← All chapters, fullscreen icon, Bookmark (36px,
  saved=highlight), **Practice \<Chapter\>** filled lavender highlight pill
  (dark) min-h44, Unique PYQs outline variant, close X. Hover raised 120ms.

## Notes-image attachment (screenshot 5, `DiagramFigure.tsx`)
Diagram is cut from the notes page itself, never redrawn: white page card
inside dark sheet, `rounded-lg` (14px), 1px border (hover border-strong),
max-width 384px, mt12 inside its idea block after the prose, left-aligned
(not full column width). Expand badge bottom-right: 28px square,
rounded-sm, border-strong, bg-overlay, Expand icon 14px; whole figure is
a zoom-in button, tap opens gallery/zoom. Caption below mt6, 12px ink-2:
"From your notes · p.18" — source page tie always shown, same page as the
idea's page chip. Failed load: min-h96 panel box, icon20, 14px ink-2.
Data must carry figure + notes file + page per idea; no figure = layer missing.

## Chapter / topic lists (screenshots 6–7)
- Library: search h44 rounded-lg raised, pl36, focus highlight ring;
  sort pill "Chapter order" (glass menu); subject eyebrow
  `CHEMISTRY · 60` 12px tracking .08em uppercase ink-3; chapter rows in
  rounded-xl panel divide-y: name 14/500, one-line description ink-2,
  counts 12px ink-3 "41 topics · 54 formulas · 47 patterns · 143 traps"
  (+ "0 of 157 concepts remembered" when marked).
- Chapter page: heading 24/700, serif italic chapter one-liner,
  `TOPICS IN THIS CHAPTER` eyebrow, topic rows p14 gap12 hover raised:
  name 14/500, italic serif one-liner 15px ink-2, counts
  "3 formulas · 2 patterns · 4 traps · 3 PYQs", ChevronRight 16 ink-3.
- Concepts page: same shell, serif display title + Brain icon highlight,
  progress card, sticky filter chips (active filled highlight), chapter
  cards rounded-2xl, concept rows serif 16/1.625 + toggle.

## Drill screen (screenshot 8)
Top glass bar: ×, "Chapter · Topic" + "Question 1 of 159", timer, bookmark,
report, counter pill 0/159. Body max-w column: exam line semibold +
meta line (date · chapter · topic · difficulty · type · +4/−1);
question card rounded-2xl panel p20+ serif prose; options A–D full-width
rounded-xl panel rows, letter in raised circle, serif 15.5px; footer bar
Previous / "A–D select · Enter check · Esc close" / Check answer lavender pill.
**BUG, not fingerprint:** `[Cr(H2O)[6]]^{2+}` garbled raw TeX in question —
rendering defect for the rendering audit; never preserve a defect.

## Motion / states
120ms colour states, 150ms entrance, 300ms progress, chevron/arrow 120ms,
smooth scroll (auto reduced-motion), global reduced-motion 0.01ms.
Disabled opacity .6. Known gap: several buttons lack focus-visible ring —
fix on rebuild, do not copy the gap.

## Grill check before any rebuild
1. Marks filled for every core idea? 2. Page chips real (file+page)?
3. Callout/patterns/remember in app shape? 4. Figures attached?
5. PYQ rows exam/year/type, first 8 + Show all? 6. Voice speaks every
section, captions exact? 7. Remembered marking + progress work?
8. Screenshot phone + desktop vs this file, eye-checked?
Any NO = not ready. Gravitation deep sample today: content sections ✅,
marks ❌ (48/48 empty), page chips ❌, figures ❌, shapes ❌, PYQ rows ❌ —
fix shape layer before Suyash finalises; do not judge depth on a plainer shell.

## 16. Grill check before ANY rebuild (whole app)
1. Fingerprint section for this part read + screenshot compared?
2. Tokens only (no new hex), one accent, content solid / glass chrome?
3. Serif study prose, eyebrow labels, closed type scale?
4. 44px targets, focus ring, aria names, safe-area insets?
5. Motion tokens + animation levels + reduced motion honoured?
6. Empty / loading / error / offline states plain-words + Try again?
7. Counts and claims real served numbers, nothing invented?
8. Voice/captions exact where speaking; report flag where content
   can be wrong; author name + YouTube link stripped?
9. Phone + desktop screenshot vs this file, eye-checked, dummy only?
Any NO = not ready. Defects seen in current app (garbled TeX, sub-44
button sizes, sticky chrome eating phone screen in sheets) are
defects to fix — never fingerprint to preserve.
