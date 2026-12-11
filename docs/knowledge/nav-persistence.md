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
