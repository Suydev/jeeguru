# Concept Sheets — per-chapter PYQ-first swarm (Maths + Chemistry)

Suyash's orders (2026-12-11 11:22–11:38 IST): Maths notes alone sit
below PYQ level; redo Maths and do Chemistry the same way — one
chapter, one worker; analyse JEE Advanced + Main PYQs 2019–2026 with
solutions for that chapter first, then the notes; bonus concepts felt
via PYQs go last in the same chapter; imagination allowed, add/delete
by best judgement. NCERT extra points live inside the sheet as the
**NCERT HOTS** callout, never a separate NCERT sheet (11:07 IST).

## Where things live

- `jeeguru/maths_concept_sheets.json` — 29 Maths sheets keyed by
  PYQ-bank chapter name.
- `jeeguru/concept_notes.json` — Physics (73) + Chemistry (41)
  sheets keyed by notes file; Chemistry entries carry the swarm
  shape below, Physics untouched by this pass.
- Entry shape: `core` (highlight `marks` are exact substrings),
  `formulas` (conditions in labels), `patterns` (recognition cue →
  first move), `remember` traps, `callout` titled NCERT HOTS,
  `bonus` (3–5 PYQ-felt bonus concepts, rendered last), and
  `pyqEvidence` (`asked2019_2026`, `main`, `advanced`, `topTopics`,
  plus `sharedBankNote` where one bank chapter feeds several notes
  sheets, e.g. Hydrocarbons → Alkanes/Alkenes/Benzene).
- `jeeguru/concept_sheet.py` — `_shape_payload()` passes `bonus`
  through for every surface; `build()` answers Maths chapters
  directly, Chemistry via notes rows.
- `web/src/lib/api.ts` — `ConceptSheet.bonus?: string[]`.
- `web/src/components/shell/ConceptSheetDialog.tsx` — Bonus
  Concepts section after Remember (jump-bar entry, numbered with the
  other sections), included in Listen plain text.

## How they were built (evidence)

70 chapter packs were built from the bank (Main + Advanced
2019–2026 counts, topic split, 48 diverse sample stems+solutions per
chapter; bank stem/solution text is zlib-compressed bytes — decompress
before reading) plus the existing sheet. Each chapter worker rewrote
only its chapter: core 10–12, formulas 12–14, patterns 8, remember
8–10, NCERT HOTS callout, bonus 3–5. Sheet weight follows topic
counts (e.g. Coordination Compounds CFT leads; Definite Integration
properties lead). Shared-bank chapters state their true subset in
`sharedBankNote` instead of claiming the whole bank chapter.

## Honest limits / rebuild

Maths page numbers stay `page: null` (none invented) until new Maths
notes finish OCR/indexing. Chemistry page refs come only from the
existing notes sheets; new items anchor to the nearest same-topic
page already in the sheet. To rebuild a chapter: recount its bank
topics 2019–2026, read samples+solutions, reweight, keep the shape,
validate marks-as-substrings and counts before landing.

## Deepened with solutions (2026-12-11)

Maths concept sheets (`jeeguru/maths_concept_sheets.json`, 29 chapters keyed by
PYQ-bank chapter) are built PYQ-first from all 4,123 JEE Main Maths questions
2020-2026 **with solutions**: per chapter, topic counts, MCQ/integer split,
solution coverage (4,118/4,123 non-empty; 5 empty named in each sheet's
pyqEvidence), keyword-detected solution moves and first moves are scripted
(mine.py in the build folder) and stored in each sheet's `pyqEvidence` block,
which concept_sheet.py passes through untouched. Legacy chapters Mathematical
Reasoning (82, last asked 2023) and Height and Distance (22, last asked 2023)
are folded into Sets and Relations and Properties of Triangle respectively,
labelled legacy inside those sheets, so 29 sheets cover all 4,123. Each sheet:
core ideas with marks, formulas with conditions in labels, 12 patterns
(question shape + first move, new ones carrying counted evidence), remember
traps, and an NCERT HOTS callout containing a worked micro-example (never a
separate NCERT sheet). Item `page` stays null: Maths notes headings are noisy
and Vector Algebra, Parabola, ITF, Hyperbola, Differentiation, Indefinite
Integrals and Logarithm have no notes chapter in the index, so no page chip
renders until verified pages exist; an integer page would also build a broken
`maths:<chapter>` source URL in _shape_payload. To change a sheet: edit the
authored additions, re-run build + validate (29 chapters, counts sum 4,123,
marks are substrings, JSON valid), then land; do not hand-edit counts.

## Best Maths notes pass (2026-12-11 12:25 IST, Suyash)

Special pattern restated and applied: read the chapter's PYQs
(Advanced + Main 2019–2026, with solutions) chapterwise first, then
the finished Maths OCR index notes (41/41 chapters, 2,286 pages;
headings/boxes/questions/figures tagged chapter/page/topic);
combined sheet, most relevancy earns its place, bonus concepts felt
through PYQs last in the same chapter, NCERT HOTS inside only (no
separate sheet), traps + patterns (cue → first move) + formulas with
conditions in labels. Maths `bonus` (4–5 per chapter, writer agents
per chapter group) now fills the Bonus section that already renders
last; core text is unchanged, so Remembered / Not yet marks (keyed by
concept text under `maths:<chapter>`) keep mapping exactly.

Page chips are real, never invented: each core/formula/pattern item
was matched against its mapped notes chapters in the finished index
(`notesSlugs` per sheet; Vector/Parabola/ITF/Hyperbola/
Differentiation/Indefinite/Logarithm now mapped too) and carries
`page` + `notesSlug` only on a strong distinctive-word match with a
clear margin; unmatched items stay `page: null`. `_shape_payload`
keys sources by (notesSlug, page) so pages from different notes
chapters never collide. Maths notes PDFs are not published in
`notes/` yet, so a Maths chip is a real-page label (empty source url,
label-only chip in `ConceptSheetDialog.tsx`), never a broken
`/pdfpage/maths:...` link; publishing the Maths PDFs and filling the
url is the next layer. Floating-LaTeX rule stands: sheet maths sits
upright on the text line. Caption/voice: caption = spoken words
exactly (agent-notes.md). Sheet teacher play
(`web/src/components/voice/SheetTeacherPlay.tsx`, segments built in
`ConceptSheetDialog.tsx`): small round play button instead of Listen
on the sheet; Neerja teaches segment by segment in plain words
(never 'see the highlighted part' aloud, Suyash 2026-12-12),
caption bar shows exactly her words, and the block being taught
gets a brief soft highlight for about 1.6s — no red pointer in
concept notes. Targets are `cs-teacher-*` ids on core/formula/pattern/
remember/bonus blocks and figure wrappers; Maths symbols spoken by meaning first time
(vector, delta = change, squared), never read as raw TeX. Swizzr
notes ruling stands: concept-first deep, revise patterns not adapted
beyond small touches. To rebuild: re-run the page matcher after each
index rebuild, keep bonus last, validate counts/marks/pages before
landing; do not hand-edit counts.

## Per-chapter proper redo (2026-12-11 12:33 IST, Suyash)

Suyash called the fast pass suspect and ordered it done properly:
each chapter a different worker, analysing ALL of that chapter's
PYQs with solutions plus its notes, then writing the sheet — repeated
chapter by chapter, no reuse shortcut. Done that way: 29 workers, one
per chapter, each given a pack with every PYQ of its chapter
(Main + Advanced 2019–2026, stem + solution; 4,847 in packs) and its
notes-index units with real pages. Each worker script-counted all its
rows (topics/years/types/moves), read 30–70 full questions with
solutions spread across topics/years (small chapters read all), read
its notes units, and wrote the sheet fresh: core 13–14, formulas
15–16 with conditions, patterns 12 with evidence counts, remember 12,
NCERT HOTS inside only, bonus 5 last. Totals: core 387, formulas 442,
patterns 348, remember 348, bonus 145; page chips 897/1177 core/formula/pattern items
(strong notes-heading match only, else null, never invented).
Per-chapter audit notes (evidence, moves, read counts, gaps) live with
the build packs. Honest gaps named in sheets: 24 bank rows under
alternate chapter names (Application of Integration 12, Trigonometric
Functions & Equations 9, Mathematical Induction and Binomial Theorem
3) sit outside the 29 packs; a few bank solutions are empty or wrong and were flagged,
not used. Core text is newly written, so Remembered / Not yet marks
keyed by old concept text may reset for Maths. Preview-first: Obscura
+ preview deploy + dummy-account test before production.

## Early-pages fix (2026-12-11, Suyash)

The "notes start mid-book" claim was wrong: no Maths page was lost
(PDF 2,286 = images = OCR = index). The headings/figures list for
Functions (from p.52), Complex Numbers (p.71) and Trigonometry (p.25)
was truncated, so those 3 packs/sheets missed early theory. Index
rebuilt with all units (Functions 364, Complex 419, Trigonometry 240);
the 3 packs regenerated from the fixed index and the 3 sheets rewritten
by the same per-chapter method (all chapter PYQs 2019–2026 with
solutions + full notes): Functions 162 PYQs, Complex 190, Trigonometric
Ratio 59. Early depth now in: sets/relation/function definition,
domain–codomain–range, standard families; complex definition/equality,
i-powers, division, argument quadrants; radian/arc, small-angle rule,
unit-circle signs. Page chips are index pages, honest strong matches
only (Trig Ratio chips fewer: its main notes slug carries no printed
page numbers, so unmatched items stay null). Preview-first, no
production deploy with this landing.


## Whole-notes redo 2026-12-11
Maths 29 + Chemistry 41 Concept Sheets rebuilt whole-notes style: one worker per chapter read ALL stored OCR notes pages page 1-end + all diagrams, then ALL chapter PYQs Main+Advanced 2019-2026 with solutions, then wrote sheet (core/formulas/patterns/traps/NCERT HOTS inside/bonus last, honest page chips). Stored OCR corpus proof: Maths PDF 2286 = pictures 2286 = OCR text 2286; Chemistry 2856 = 2856 = 2856. Physics OCR still running; Physics sheets queue after OCR with page-1 proof each. Packs/proof: ~/workspace/jeeguru-whole-notes-redo/ (packs/, out/, corpus-proof.json). Preview-first, no production deploy in this landing.

## Chemistry whole-notes redo (2026-12-11)

Chemistry sheets in `jeeguru/concept_notes.json` (41 entries, same
notes-file keys 74-114, Physics untouched) are now the whole-notes
redo, replacing the fast swarm pass above: each chapter worker read
the chapter's whole notes page 1 to end (2,856 pages in all; proof
PDF = pictures = prepared text = index = 2,856, and 13,627
headings/boxes/questions/figures units built where the index held
0 — see `docs/knowledge/notes-ocr-index.md`) plus every JEE Main +
Advanced PYQ 2019-2026 for the chapter with solutions (4,468 unique
Chemistry PYQs: 4,227 Main + 241 Advanced; 6 shared bank chapters
mean pack rows total 6,136 — never add pack totals as unique).
Each sheet: core 14 (marks are exact substrings, 1,700 marks),
formulas 16, patterns 12, remember 12, NCERT HOTS callout, bonus 5
last; totals core 574, formulas 656, patterns 492, remember 492,
bonus 205. Page chips are real notes pages inside the chapter's
page range; 57 core/formula items carry `page: null` (PYQ-only or
bonus points with no honest notes page — no chip renders, no page
invented). `pyqEvidence.asked2019_2026` is the chapter's own
topic-filtered share of a shared bank chapter (sums to 4,431; the
37-question difference is Basics of Organic Chemistry rows none of
General Organic Chemistry / Isomerism / Nomenclature claimed).
Honest bank gaps stay named in the sheets: 539 of 4,468 PYQs have
an empty bank solution (505 Main + 34 Advanced; stem/options/answer
present), many organic stems are image-only in the pack so some
pattern counts are approximate, and notes gaps are named per sheet
(e.g. Electrochemistry batteries/fuel cells/corrosion, Carbohydrates
tests, Chemistry in Everyday Life drug structures). The deeper
topic-split layer in `jeeguru/concept_topics.json` (41 Chemistry
chapters, 1,554 topics) is unchanged by this landing — library
counts and topic sheets still come from that layer, chapter sheets
from `concept_notes.json`. Core text is newly written, so
Remembered / Not yet marks keyed by old concept text may reset for
Chemistry. Preview-first: no production deploy with this landing.


## Dummy-student loop 2026-12-11
All 143 sheets dummy-tested sheet-only with all-sheet prerequisite access, 517 PYQs, answers before keys; 96 missing-concept additions merged (page null), retest rose every batch. Integration: Indefinite best, Definite needs toolkit/finishing chain (added). Physics mismatch/figure/key defects named in ~/workspace/jeeguru-dummy-loop/REPORT.md. Preview-first, no production deploy.

## Sheet structure for memory — dummy loop 2 (2026-12-11)
Psychology basis: retrieval practice beats rereading (Dunlosky et al.
2013; Roediger & Karpicke 2006); segmenting + signalling + advance
organiser cut extraneous load (Mayer multimedia principles; Sweller
cognitive load). Sheet flow in `ConceptSheetDialog.tsx` NoteCard:
(1) map strip first — See idea -> Lock formula -> JEE move ->
Recall then PYQs, with counts; (2) each core idea numbered
"Idea i of n" with its first mark as cue heading; (3) mark prompt
is active recall ("Cover it. Say it in your words — then mark:");
(4) Recall Check section before Linked PYQs — cover-and-say
details/summary built from the sheet's own first pattern, formula
and trap, answer revealed only on tap (feedback after recall).
Content JSON unchanged; structure is render-layer, so every sheet
(all subjects, topic sheets too) gets the flow. Public name in
reports/links: https://jeeguru.dpdns.org. Preview-first.

## Cross-subject PYQ links removed (2026-12-11, Suyash)

The Physics basic-maths tool chapters — Pre Calculus, Differentiation,
Application of Derivatives, Integration and Vectors — are Physics
notes, so they carry **no PYQ link at all**: no `bankChapter` /
`bankSubject` / syllabus chip / top-idea in
`jeeguru/concept_links.json`, and every topic `bankTopic` is `null`
in `jeeguru/concept_topics.json` (18 topic tags cleared). The
Mathematics Vector Algebra / Differentiation / Application of
Derivatives / Definite Integration PYQs they once showed belong to
the Maths sheets, not Physics. Audit of all 114 topic chapters found
no other cross-subject bank link and no orphan `bankTopic`.
`concept_sheet.py` `_link_for()` is the guard: a bank link whose
subject differs from the note's own subject is dropped whole, and
the topic payload's `bankTopic` is nulled with it.
`tests/test_concept_links_subject.py` pins all three rules. To change
a link: edit `concept_links.json` + the topic `bankTopic` together,
same subject only, run that test, land preview-first.

## Physics whole-notes redo landed (2026-12-11)

42 Physics Concept Sheets in `jeeguru/physics_concept_sheets.json`,
keyed by chapter, served by `concept_sheet.py` `_load_physics()`
exactly like the Maths sheets: library rows `physics:<chapter>`
(chapterNo 2000+), `build()` exact-chapter lookup before the old
split-notes fallback, `pyqEvidence` + `bankChapter`/`bankSubject`
in the payload. Each sheet: core 14, formulas 16, patterns 12,
remember 12, NCERT HOTS callout, bonus 5 last; totals core 588,
formulas 672, patterns 504, remember 504, bonus 210. Whole-notes
proof: 42/42 chapters PDF = page pictures = stored text = index
= 1,941 pages from page 1, 0 mismatches; packs held 4,408 unique
Physics PYQs 2019-2026 (shared bank chapters topic-filtered per
sheet, sums in each `pyqEvidence.sharedBankNote`). The library now
lists these 42 for Physics; the older 73 split Physics sheets stay
in `concept_notes.json` for topic/teacher fallback and no longer
list as duplicate chapters. Page chips are real best-notes pages
rendered as labels (those PDFs are not published yet, so no page
link is invented). Mathematical Tools carries **no PYQ link**:
bank vector questions are Mathematics, not Physics (Suyash,
2026-12-11) — its `pyqEvidence` is zeroed with the reason inside.
Highlight marks that were not exact substrings of their core text
were trimmed to exact substrings or dropped at landing (42 fixed,
57 dropped), never left as dead highlights. To change a sheet:
edit `physics_concept_sheets.json`, keep counts/shape, run
`tests/check_concept_sheet_index.py`, land preview-first.
Preview-first: no production deploy with this landing; public
name https://jeeguru.dpdns.org.

## Dummy loop 3 (2026-12-11): 30 PYQs per chapter

Method: 3 sampled chapters x 30 PYQs (10 tough / 10 medium / 10
low), pool = JEE Advanced all papers + JEE Main 2025-26 only.
Dummy solved in detail from Concept Sheets only (no internet, no
training knowledge), answers before keys; coordinator reviewed
with internal knowledge and separated bank defects from sheet
gaps. Scores: Maths Definite Integration 29/30 printed key
(30/30 defensible, one key wrong), Chemistry Ionic Equilibrium
28/30 stored key (29/30 fair, one multi-correct stored as one
option; one figure-data miss), Physics Fixed Axis Rotation
22/30 with 7 STUCK-MISSING (tough band). Additions landed from
the stuck set: Physics Rigid Body Dynamics + old Fixed Axis
sheet bonus — angular momentum $L=I\omega$, $\tau=dL/dt$,
conservation $I_1\omega_1=I_2\omega_2$ with KE not conserved,
radius of gyration $I=Mk^2$ with standard-$I$ table, rotating
fluid $dp/dr=\rho\omega^2r$; Chemistry Ionic Equilibrium bonus
— very weak acid $[H^+]^2=K_aC+K_w$, weak/weak salt $K_a$ vs
$K_b$ comparison, half-neutralisation $pH=pK_a$ / $pOH=pK_b$
figure reading. Maths needed no new concept, prerequisite
cross-links only. Preview-first, no production deploy with this
landing; fresh dummy retest on the updated sheets follows the
landing. Public name https://jeeguru.dpdns.org.

## Dummy loops 4-15 (2026-12-11): Harness-style rotation, 30 PYQs each

Toolkit from the Harness² Short (same task, rotate the setup,
keep only what works, save lessons): 12 chapters rotated across
subjects, 30 PYQs each (10 tough / 10 medium / 10 low; JEE
Advanced all years in bank + JEE Main 2025-26 only), dummy
solved sheet-only with detailed solutions, answers before keys,
misses classified sheet-gap vs figure/bank defect vs slip.
Scores: Matrices 30/30, Probability 30/30, Vectors 28/30,
Differential Equations 28/30, Gravitation 28/30 (answers matching
key), Electrochemistry 27/30, Coordination 26/30, Geometrical
Optics 25/30, Heat & Thermodynamics 25/30, Electrostatics 24/30
fair, Chemical Kinetics 23/30 fair, Aldehydes/Ketones 10/10 on
readable questions with 19 figure-blocked. NO CHANGE where no
gap was proven: Matrices, Probability, Vectors, Differential
Equations sheets untouched. Additions landed only for proven
gaps (22 lines): Coordination (CuSO4 hydrate, carbonate
weak-field, CFSE magnitude, oxide/IE3 spillover), Kinetics
(steric factor, redox balancing), Aldehydes (phloroglucinol
triketone), Electrochemistry (cation conductivity order,
corrosion anode/cathode, pH+pOH, lead-battery naming),
Gravitation (binary mass-transfer rate), Coulomb (exact dipole
field, buoyancy with suspended spheres, gravity ratio),
Thermodynamics (Carnot-only COP, extensive/intensive, gas
species/molar masses, visible range, thermoelectric),
Reflection (optical density is not mass density). Retest of
stuck sets with additions passed in every loop; remaining stuck
items are missing figures/passages or wrong keys in the bank,
not sheet gaps — multi-correct keys stored as one option remain
the biggest score distorter. Preview-first, no production
deploy with this landing. Public name https://jeeguru.dpdns.org.

## Dummy loops 16-45 (2026-12-11): 30 more chapters, same-agent retest

30 chapters rotated across Physics/Chemistry/Maths, 30 PYQs each
(10 tough / 10 medium / 10 low; JEE Advanced all years in bank +
JEE Main 2025-26 only; loop 40 Alternating Current pool had only
29 eligible, one labelled Main 2024 filler). Dummy solved
sheet-only with detailed solutions, answers before keys, misses
classified sheet-gap vs figure/bank defect vs slip. After each
loop the SAME dummy re-read the updated sheet (sheet + proven
additions) and re-solved the stuck set, YES/NO recorded, before
the next loop. Clean sheets unchanged: Work/Power/Energy, Complex
Numbers, Solutions, Sequences and Series, Periodic Table, Circle,
Alkenes/Alkynes, 3D Geometry, Oscillations, Permutations and
Combinations, Binomial Theorem needed no in-scope addition.
41 addition lines landed only for proven gaps (border facts mostly:
complex geometry + dipole/bond-length data, Hall geometry, beats/
Doppler, capacitor efflux, axial/square loop fields, MVT/Rolle,
critical angle, RC transient, amine qualitative tests, torque/
toppling, mole-concept standards). Every proven sheet-gap
question passed same-agent retest; remaining NO items are missing
figures/passages, truncated multi-correct bank keys, blank keys,
or bank chapter spillover — not sheet gaps. Generalised patterns
across all subjects: condition-check before formula; sign/
reference/direction first; count first; symmetry collapse;
scaling/ratio laws; equality/limiting cases; sheets fail at
chapter borders, not inside; memorised data orders cannot be
derived; prove every multi-correct option because bank
correct_json truncates to the first letter. Localhost preview
first, production direct on Suyash's word. Public name
https://jeeguru.dpdns.org.

## Dummy loops 46-75 (2026-12-11): 30 remaining chapters, same-agent retest

30 more chapters (Centre of Mass to Heights and Distances), 30 PYQs
each (10 tough / 10 medium / 10 low; JEE Advanced all years in bank +
JEE Main 2025-26; short pools labelled fillers: Statistics 26,
Heights and Distances 0 eligible, Polymers/Surface/EM Waves/Centre
of Mass partial). Sheet-only detailed answers before keys, misses
classified sheet-gap vs figure/bank defect vs slip, SAME dummy
re-read updated sheet and re-solved stuck set YES/NO before next
loop. 39 addition lines landed only for proven gaps; clean sheets
unchanged (Redox, s-Block, Salt Analysis, Alcohols/Phenols/Ethers,
Carboxylic Acids, Trigonometric, Inverse Trigonometric,
Determinants, Statistics). End-correction formula corrected
e approx 0.6r not 0.6d. Every proven gap passed retest; remaining
NO = missing figures/passages (organic Chemistry, Semiconductor
circuits), truncated multi-correct/blank keys, chapter spillover.
Generalised patterns: sheets fail at chapter borders not inside;
condition-to-product pairs trap; modern-physics chapters bleed;
figure loss is chapter-shaped; pool size checked before promising
30 eligible. Localhost preview first, production direct on word.
Public name https://jeeguru.dpdns.org.

## Sheet-open mapping rule (2026-12-12 live defect)

Physics/Maths library rows carry `physics:`/`maths:` prefixed file names.
Opening must work by that exact name: `concept_sheet.build()` strips the
prefix before matching, and `browser_export.py` publishes a
`sheet:<row.file>` piece for every covered library row (the notes-PDF loop
alone never published Physics/Maths pieces, so all 71 sheets showed the
honest-gap reply live). Guard: `tests/check_concept_sheet_index.py` asserts
every covered row opens by its library name.
Rows already published by the notes-PDF loop (Chemistry) are skipped in
that second pass — one piece id per sheet, never a duplicate.
