# jeeguru live QA findings — 2026-12-05, 13:52–14:11 IST (browser pass on jeeguru.vercel.app, build 429c230)

Context: two answers generated fine at the start (disc ratio, Bernoulli); from ~14:01 the
gateway returned 429 "Free usage limit reached" and every generation failed
(generation_failed: true, answer: null). Outage presentation is itself bug B1.

## BROKEN
- B1 Outage presented as an answer: answer body is literally "LLMManagerError: no provider
  produced output" with figures + PYQ cards rendered beneath and only a Retry button.
  Internal class names must never reach the student; a generation failure must show a plain
  "the teacher can't be reached right now" state, passages labelled as passages, and NO
  PYQ/figure dressing as if an answer existed.
- B2 Display equations replaced by placeholder tokens in the DEPLOYED build: Bernoulli
  derivation shows "area P4 and length P5", "gives P8", "Setting P9 constant…: ρ0",
  "with ρ1… ρ2"; the taught AC solution shows C0–C9 the same way. Local verification of the
  repo code rendered 27 KaTeX nodes — so the deployed pipeline diverges from the repo code
  somewhere (staging sync? server-side span handling?). FIND THE DIVERGENCE; the deployed
  build is the product. Inline maths on live is Unicode fallback (𝐼𝑐𝑚, "1 / 4", superscript
  chars), never KaTeX — no stacked fractions anywhere, though the KaTeX CDN + fonts load
  fine in the same browser.
- B3 Page images unavailable for notes and PYQ pages alike: "This page image is not
  available in this build. The passage text is in the sources drawer." Prev/next navigate
  but every page shows it. FIX PROPERLY: the PDFs are public in the GitHub repo — fetch the
  one needed PDF on demand (raw/jsDelivr), cache in /tmp per instance, render the page with
  PyMuPDF, serve it. A full verified local mirror also exists at ~/workspace/jeeguru-full/.
- B4 PYQs stapled with NEGATIVE relevance scores (−11.5, −8.4, −7.4), no floor, no LLM
  judgement: theory Q on static friction got JEE Adv 2014 ladder Q8; Bernoulli got AC
  resonance + helium cylinder; moment of inertia got proton/photon + an EM tube question;
  Rayleigh scattering got an MO-theory chemistry question. USER RULE: retrieval proposes,
  the LLM decides whether PYQs appear and which; below a relevance floor show none.
- B5 PYQ stems/options truncated mid-word and garbled: "separated b", "symmetrically on
  ei", "(Given gas constant", "The current varies as 1 =", "(question text unavailable)"
  with option buttons containing whole other questions, OCR junk options in 2008 Q23.
  Truncation is a code choice — cut at boundaries with sane limits or don't cut.
- B6 Regenerate destroys the only good answer: regenerating the good Bernoulli answer
  during the outage replaced it in place with the error text; no variant pager ever
  appeared on any answer; the PYQ attempt state reset too. A failed regeneration must keep
  the existing answer untouched.
- B7 Listen fails silently: "Loading…" ~1 min, then reverts; no audio, no error shown.
  Surface TTS failures; fall back to speechSynthesis audibly, not silently.
- B8 Solution sidebar "From your notes" still says "No cited passages for this one yet —
  generate the solution…" AFTER the solution was generated.
- B9 "Hint — from your notes" returns a wrong, truncated raw OCR passage (a Bernoulli
  pressure-taps passage as the "hint" for an AC-resonance PYQ, cut mid-word, channel URLs
  embedded, text clipped at the panel edge). A hint must come from the PYQ's own topic and
  read like a hint.

## DEGRADED
- D1 PYQ/question maths is plain text with lost symbols: "𝜇𝜇1" (doubled μ), ω → "«",
  "55 W" for 55 Ω, "|z|-|w]+3". (OCR-level; mitigate where deterministic.)
- D2 Same diagram rendered up to 3× per answer (dup 1/3, 2/3, 3/3); a TRUCK image filed
  under Fluid Dynamics p.13. Dedupe by diagram id; only show diagrams of cited pages.
- D3 Doubt Deck: a NEW card's Again/Hard/Good/Easy all read "1 day" (an older card read
  correctly "<10m / 1 day / 3 days / 5 days"); after grading, header still says "2 due ·
  1 new" though the queue cleared.
- D4 Evidence line unstable: same answer read "✓ 0 of 8 checked", later "✓ 2 of 8 checked"
  with no action; Retrieval details always "Not assessed" + truncated jargon sentence.
  Make the line static and truthful or simplify it to counts a student understands.
- D5 Stats: PYQ accuracy "—" despite 1 attempted; a tile presents a paper name as the
  "weakest topic".
- D6 Search results: truncated titles, no term highlighting (results themselves on-topic).
- D7 "Find figures" opens an empty Figures search instead of figures for the current question.
- D8 Drawer: Escape doesn't close it; Close unreachable when scrolled; while open it covers
  the top bar (New chat unclickable).
- D9 Duplicated accessible labels ("202 PDFs PDFs · …", "Voice on on").
- D10 Index contains future-dated "JEE Advanced 2026" papers as PYQ sources.

## CONFUSION (first-time student)
- Modes Quick/Adaptive/Deep research unexplained (one heading line only); Sources "Auto"
  unexplained — and Auto is what staples PYQs onto theory questions.
- RELATED duplicates the PYQ card directly below it; "See the figure" / thumbnail /
  "Open p.20" are three controls for the same viewer.
- "View solution" gating by "I have attempted this" is unexplained; Doubt Deck icon is a
  bare number badge; "Wrong page" unexplained. Add one-line explanations where a control's
  purpose isn't obvious; remove duplicate controls.

## WORKED CLEANLY (do not regress)
- When generation worked, answers were correct and well-ordered (disc 1:3; Bernoulli with
  the full six-block anatomy, boxed verdict, real citations in the drawer).
- Notes diagrams inline in answers load; deck cards contain images without overflow;
  PYQ attempt → solution flow works and the taught solution's verdict was correct;
  Save to Deck + grading advance the queue; voice toggle works; Search notes, Command
  palette, Stats (numbers load), theme toggle, New chat + Undo all work.
