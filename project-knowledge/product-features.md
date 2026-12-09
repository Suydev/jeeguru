# Jeerag — Product Features (as live in production)

A plain inventory of what jeerag does for the student today. One block per
feature: what it is, what it does, and the commit that landed it where the
record gives one.

## PYQ Practice — deep organisation

Browse the full previous-year question bank (19,216 questions) by year, by
exam (Main / Advanced), by full paper (a real paper or shift opens its
questions in order), by subject, chapter, topic, difficulty and question
type. Filters combine, every count shown matches what is served, and each
question carries its identity: exam · year · date · shift · difficulty.
Landed: commit `c94bdcad`.

## Unique PYQs chip

Inside PYQ Practice, a "Unique PYQs" chip and a `uniqueOnly` drill filter
restrict practice to one representative question per concept cluster.
Questions are grouped by chapter → topic and split into clusters by text
similarity (numbers stripped); each cluster's best question is labelled the
core one, the rest are repeats with a cluster size. Over the 2019–2026
Main + Advanced pool of 13,747 questions: 5,036 unique / 8,711 repeats.
Labels are named `derived_unique` in the data. Landed: commit `5500c354`.

## Attempt window

Every question card opens the big exam window: a timer that pauses while
checking, a question palette, previous / next navigation, and the full
worked solution. Scoring follows the real rules — in JEE Main a partially
correct multi-pick scores −1 (no partial credit); questions that cannot be
scored honestly are moved to self-check.

## Drill palette — grouped by paper

In a drill, the question-number palette is grouped under collapsible paper
headers in the paper's own words (exam, year, paper), instead of one flat
wall of numbers. Numbers stay global across the drill; only the current
paper's group opens. Landed: commit `17b8c3d3`.

## 99 Percentile Challenge — chapter mode

Pick a chapter and sit all of its PYQs in one sitting at 3 minutes per
question under one countdown (Electromagnetic Induction: 148 questions,
Main + Advanced 2002–2026, 7 h 24 min total). NTA-style palette with all
five real states, grouped by paper. Every tap saves instantly — close it,
come back, and resume exactly where you left off, clock intact. Submitting
gives the score with a full review and worked solutions.
Landed: commit `ac971ac8`.

## Daily Challenge

A daily challenge question with a per-account record of attempts and
results, kept separately for each signed-in student.

## Interactive Solution walk (QIS whiteboard)

"Walk me through it" plays the solution as a hand-written whiteboard
lesson: the board is written on as the voice teaches, the board never
clears, the pen follows the voice, and "your turn" gates pause the lesson
for the student to answer. Getting stuck opens a side detour that returns
to the exact line it left. Runs on the QIS player; the walk is mirrored to
storage so a page reload mid-lesson restores it instead of losing it.

## Revise Concept / Missed Concept Cards

Missing a drill question generates a Missed Concept Card for that question:
the core idea, how JEE asks it, and the traps. Cards are generated once and
stored in a shared store (small files on a dedicated `concept-cards`
branch, one per subject / chapter / question), so the next student who
misses the same question is served the stored card instantly with no new
generation. Per-student states — Need revision / Memorize — stay personal
to each account. Landed: commits `4b640ed0` + `98e2e633`.

## Concept Sheets

All 73 chapters rebuilt from the actual notes pages: 716 formulas, 438
pattern → move rows, 365 core concepts, 367 traps, every item cited to its
page, and page chips open the real scanned page in-app. Presented in the
Revise Concept style (dotted backdrop, handwritten headings, highlighter
on core lines, boxed formulas, pattern tables, a Remember! trap box).
Sheets are browsed as a Library → Reader: search across chapters,
formulas and patterns; subject sections with per-chapter counts, "≈N marks
in Main" and High-yield chips; a saved strip that holds only explicit
saves; prev / next chapter and a "Practice this chapter" button in the
reader. Content redo landed: commit `d5355a6c`; Library → Reader redesign
landed: commit `df55b01f`.

## Doubt Deck

A revision queue for the student's doubts: questions and cards filed for
later revision, grouped by chapter, with header counts that update
instantly as items are added or cleared.

## Notebook

One bookmark button on six surfaces (PYQ browse, the drill / Attempt
window, Sources passages, the page viewer, Missed Concept cards, concept
sheets) files four kinds of items — questions, passages, pages and cards —
each reopening its source. The Notebook panel auto-files everything into
chapter notebooks grouped by subject, with six sort orders, search, and a
personal note per item. The same item bookmarked from two surfaces is
stored once. Landed: commit `ecb7fe77`.

## Ask the teacher — modes and follow-ups

The teacher answers from the notes, concept-first, with cited passages.
Three modes sit in a three-dot menu on the question box: Quick (fast
keyword search), Adaptive (the teacher plans, searches, checks itself and
re-searches if needed), and Deep Research (widest search, re-ranked).
Follow-up messages are resolved against the chat first, so "go more deep"
or "one more example" continues the same topic instead of starting over.
Ask modes menu landed: commit `c3d9c83a`; follow-up context fix landed:
commit `c0761aec`.

## Citations popup

Tapping a citation in an answer opens the cited notes page in a popup
viewer instead of leaving the app: the exact page, with zoom, previous /
next page within the PDF, and a fullscreen control.
Landed: commits `4f1c974a` + `d1b3430c`.

## Explain-this-page

From the page viewer, "Explain this page" has the teacher explain the open
page: it starts from the page's text and can itself pull the previous or
next page, or look at the actual page image when the text is not enough.
The panel footer states honestly which it used — text, or the page image.
Landed: commits `4f1c974a` + `d1b3430c`.

## Scanned-page opener

Page references anywhere in the app — concept-sheet page chips, citations,
Notebook items — open the exact scanned notes page inside the app: the
real page image, zoomable, with page forward / back and fullscreen,
instead of ejecting the student to a new tab.

## Chat PDF export

A chat can be exported as a PDF that looks like the chat itself: the PDF is
printed from a re-render of the chat using the app's own components — dark
theme, typeset maths, citation pills, tables, code, the full answer,
Related PYQ cards with worked solutions, and a Sources section with full
passage text and diagrams. Export goes through the browser's print window
(Save as PDF) with the usual filename suggested.
Landed: commits `e9a5a188` + `d2367783`.

## Voice — Listen

One shared voice module speaks with the same teacher voice everywhere:
answers, Revise Concept cards, concept sheets, the Explain panel and drill
worked solutions all have a Listen button. Speech is delivered in short
spoken units with rests between them, maths is read as spoken maths, the
answer highlights the block being spoken, and the voice on / off choice is
remembered across visits. Landed: commit `93ed2296`.

## BYO-model Settings

In Settings, the student can bring their own model: a base URL, an API key,
a format choice (OpenAI chat / OpenAI responses / Anthropic), and a model
picked from the provider's own list. The key stays in the student's
browser only — it is never saved to the cloud or logged.
