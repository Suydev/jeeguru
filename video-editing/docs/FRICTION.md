# JEE Guru friction audit — first open to first study action (2026-12-12)

Easy words. Real Chrome, phone size 390x844, live jeeguru.dpdns.org,
dummy account only, fresh browser profile. Times are through this
VM's slow proxy, so treat seconds as "here", not a student's phone;
tap counts and step order are the real finding. Shots: friction-shots/,
logs: friction-drive*.log, scripts: friction-drive*.mjs.

## Measured journey

| Step | Taps | Time here | Notes |
|---|---|---|---|
| Cold open → landing readable | 0 | ~4s first run, ~1.2s second | Headline + "Start free" clear. No blank-wall defect seen. |
| Landing → signup form | 1 ("Start free — fix my weak topics") | ~3s | 2 fields only (email, password), "No verification step", Google option. Signup wall is LOW friction. No account created in this audit. |
| Login (dummy) → home, first time on device | 1 + typing | ~19s first run, ~8.4s second | One-time data load: "Study map + smart search 23 MB of 23 MB · search packs (40 MB) load when you search", then "All set / Ready to go". Clear progress, no error modal (the old CSP modal is gone live). |
| Warm reload → home usable | 0 | ~2.7s | Returning student is fine. |
| Home → first study action (ask) | 1 (tap a card) or type | instant | Home offers only Ask cards (Derive/Understand/Compare/Practise) + composer. No direct Sheets/PYQ/Drill entry on home. |
| Home → PYQ drill Q1 | 3 (menu → PYQ Practice → Practice these) | Q1 ~3s after last tap | But the PYQ screen first shows a filter wall: search, subject pills, chapter dropdown, topic dropdown, Easy/Medium/Hard, Unique, exam, year, MCQ/multi/integer/numerical — "Practice these" sits below all of it (shot 08-pyq). A new student must scroll/decide before question 1. |
| Home → Concept Sheet list | 3 (menu → More → Concept Sheets) | list ~3s after last tap | Sheets are buried one level deeper than PYQ, inside "More" under LIBRARY, mixed with Reels/Daily/Deck/Studio/Tools. List itself is good: Physics 42, search, chapter cards with topics/formulas/patterns/traps (shot 17-sheets). Chapter order starts at Electric Current, so finding e.g. Laws of Motion needs search or long scroll. Sheet open itself was proven full/not-empty earlier today (jeeguru-live-sections 22-sheet); my repeat tap on a chapter was flaky in automation, not proven an app defect. |

## Proven friction (ranked)

1. **Home has no study-surface doors.** First screen after signup is
   Ask-only. The two things the landing promises (Concept Sheets,
   PYQ drills) need 3 taps each through a hamburger, and Sheets hide
   behind "More". A new student who came for sheets/drills must hunt.
2. **PYQ opens on filters, not a question.** ~12 controls before
   "Practice these". The default (21,504 questions) already works —
   the button just needs to be first, filters second.
3. **One-time 23 MB load + 40 MB search packs later.** Explained
   well on screen, but it is the longest wait in the journey and it
   sits between signup and first study. On slow student data this
   is the drop-off risk; nothing here proves it can shrink safely.
4. **Sheets list order/search.** "Chapter order" does not start at
   chapter 1 (Electric Current first); finding a named chapter =
   search or scroll. Small, real.
5. Minor, already known today: "JEE Advanced" filter pill wraps to
   two lines; "Maths" pill cut at edge with visible scrollbar
   (shot 08-pyq; also jeeguru-live-sections D5).

## Not friction (checked, fine)

- Signup: 2 fields, no verification, Google offered. Good.
- Data-load screen: plain words, MB progress, "happens once". Good.
- Drill Q1 screen: clean, timer, options, Check answer (shot 21).
- Warm return: ~2.7s to usable home. Good.
- No console errors seen in these drives; no load-error modal.

## Fix decision: none landed here — report only

- No clean, current JEE Guru code tree exists in this workspace
  (only sparse per-job land/app snapshots at different masters, and
  landing goes through the PAT helper while other jobs land today).
  Editing a stale snapshot would break the fingerprint rule
  (see the current thing fully first) and Karpathy surgical-change
  rule. So no code was changed; no deploy; no real account touched.
- Also, home Ask-only + sidebar 4-items-plus-More is a deliberate
  2026-12-11 design (AppNavItems.tsx comments). Changing home
  doors is a design decision for Suyash, not a silent fix.

## Recommended surgical fixes (for Suyash / next builder, in order)

1. PYQ screen: move "21,504 questions match · Practice these /
   View questions" above the filter block (same components, order
   swap only). Kills friction #2 with zero redesign.
2. Home: add two quiet doors under the Ask cards — "Concept
   Sheets" and "PYQ Practice" — reusing existing openers. Needs
   Suyash's yes (home fingerprint change).
3. Sheets list: make "Chapter order" truly start at the first
   chapter, or default the search box focused with placeholder
   "Search chapter…". One-line-class fix once in a current tree.
4. Keep the 23 MB load; only revisit if student drop-off is seen.
