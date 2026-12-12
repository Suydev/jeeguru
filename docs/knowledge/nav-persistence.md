# Navigation persistence — back restores the exact place

Rule (Suyash, 2026-12-11): a student in a PYQ drill taps Get
concept, reads the concept page, presses back — and lands back
in the SAME drill, same question. Never home. Persistence is
required everywhere surfaces jump between each other.

## Home button

The sidebar/drawer menu (`web/src/components/shell/AppNavItems.tsx`)
shows a visible **Home** row first, above New chat (Suyash,
2026-12-11: the menu had no home option). Home and New chat run
the same `onNewChat` action — a fresh new chat is the home
screen — and Home wears the active state while that screen is
open (`active` `'home'` or `'new'`); New chat itself is an
action row and never wears the active state.

## How it works

- `web/src/lib/navReturn.ts` — pure return-stack logic.
  `pushReturnPlace` / `popReturnPlace` / `peekReturnPlace`,
  bounded depth 8, no duplicate consecutive places, an empty
  drill place is never pushed. A `ReturnPlace` is either a
  drill (chapter meta and/or attempt session with position) or
  a concept page (target + chapter).
- `web/src/AuthenticatedApp.tsx` — the shell owns the stack
  (`returnStack` + ref mirror). Every jump pushes the place
  being left: drill -> concept (`openChapterNoteFromDrill`),
  concept -> attempt (`openAttempt` while concept open),
  concept -> chapter drill (`practiceChapter`), drill -> walk
  (both `onWalk` handlers). Back/close pops ONE place:
  concept close (`closeConceptSheet`, both concept
  `onOpenChange` wirings), drill exit (`exitDrill`), and the
  browser/phone back (`popstate` handler pops the stack first
  and re-arms the history entry; only an empty stack closes
  everything to home/chat).
- Drill question position itself lives in
  `web/src/lib/pyqDrillState.ts` (saved per sitting), so
  restoring the chapter/session restores the exact question,
  picks and checked state.
- Reload: `web/src/lib/sessionRestore.ts` record carries the
  behind-drill while a concept-from-drill is open; on restore
  the concept page shows first and the drill waits as the
  return place.

## Change it here

New jump between surfaces? Push the place being left before
leaving, and make that surface's close/exit pop via
`restoreReturnPlace`. A close that is really a jump elsewhere
sets `suppressConceptReturn` so it does not pop on its way out.
Tests: `web/tests/nav_return_test.ts` (8 checks).

## Sidebar height rule

The desktop sidebar (`AppSidebar.tsx`) carries explicit `h-full`;
never rely on flex stretch alone for its height. Its inner frame,
scene and glass column are all `h-full`, and the nav region is
`flex-1 min-h-0` — if the aside's height is only stretch-derived,
some engines resolve the inner percentage heights against content
instead, the nav region collapses to 0px, and the theme footer
paints over Home/Search/More (live retest 2026-12-11: panel 128px
in a 900px window, Home unclickable). The phone drawer
(`AppNavDrawer.tsx`) inner glass host is `flex-1 min-h-0 w-full`
for the same reason — percentage height inside the Sheet's flex
column is not the load-bearing size.

## One page at a time (live defect, 2026-12-12)

`closeOtherPages` in `AuthenticatedApp.tsx` is the one-page rule:
opening a surface closes Studio/Settings/Stats/Deck/Notebook/
Concept Sheets/Concepts/Tools behind it. EVERY sidebar/More
opener must run it — Search (palette), Past chats, PYQ Practice,
Daily Challenge, Scroll Reels and Missed Concepts originally did
not, so Settings stayed visible under Search and under the PYQ
drill/walk sheet (glass bleed, wrong page behind). Those openers
now call `closeOtherPages('chat')` first, like New chat. A new
nav destination that skips this call reintroduces the stacking.
