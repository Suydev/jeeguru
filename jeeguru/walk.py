"""Validated QIS-style Interactive Solution generation.

The model authors numbered step objects; this module checks every object
before it reaches the player. It never invents a diagram, an evidence page,
an answer option or a student attempt.
"""
from __future__ import annotations
import collections, hashlib, json, re, threading, time
from . import agent_notes, config, retrieve, speech

WALK_CACHE_TTL=86400
WALK_CACHE_MAX=60
MAX_STEPS=16
MAX_LINES=10
MAX_OPTIONS=5
LINE_ROLES={'given','find','derivation','correct','wrong','key-point'}
GATE_TYPES={'your-turn','check-in'}
_FENCE='`'*3
_cache=collections.OrderedDict()
_lock=threading.Lock()
_CITE_RE=re.compile(r'[(]([^()]+[.]pdf)[ ]*,[ ]*p[.][ ]*([0-9]{1,4})[)]',re.I)
# Any parenthesised chunk naming a .pdf file is a citation marker,
# whatever its exact shape ("(59 ELECTROMAGNETIC WAVES T24J1-min.pdf,
# p.2)" carries a leading chapter number the strict _CITE_RE shape
# still catches, but looser variants reach the model too). Markers are
# collected for the evidence capsules, then REMOVED from every field —
# board and narration alike: the voice must never read a file name
# aloud, and a cached walk must never serve one unstripped.
_CITE_PAREN_RE=re.compile(r'\s*\([^()]*[.]pdf\b[^()]*\)',re.I)
def _strip_cites(v):
    if not isinstance(v,str): return v
    out=_CITE_PAREN_RE.sub('',v)
    out=re.sub(r'\s+',' ',out).strip()
    out=re.sub(r'\s+([.,!?])',r'\1',out)
    return out or None

_WALK_SHAPE='''Each step: {id,title,titleHi?,lines,diagram?,figure?,stuck?,gate?}. Each line: {id,role,text?,textHi?,tex?,narration?,narrationHi?,referBackLineId?}; role is exactly one of given, find, derivation, correct, wrong, key-point. tex is raw TeX without dollar signs or citations; narration is what the teacher says while that line is written.
The board is continuous: each step appends only its new lines. Cite notes ONLY as a (file.pdf, p.N) marker at the very end of a line's narration, using only the supplied excerpts — never inside text or tex (rule 6 of the TEACHING MANUAL below).
diagram may name only a file and page from DIAGRAMS AVAILABLE; omit it rather than guess.
figure is a FIGURE SPEC (FIGURE RULES in the TEACHING MANUAL below): one small object naming a kind of figure plus the few numbers or names that kind needs — a SMILES string, a circuit parts list, a focal length. Checked code on the board computes the drawing (image positions, ray paths, force directions, flow layout) from your slip, and the pen draws it live. The one exception is kind "freehand": when no checked kind can express an irregular visual, you write its pen strokes yourself inside the fixed sketch box (rule FG3). A spec that fails its check fails the walk's generation — it is never silently replaced by a picture that pops in. The reading section may carry a figure too: it draws the question's own apparatus while the question is read.
concepts (top level) is [{id,title,stepId}]: 2–6 concepts covering the whole walk in order; the first concept's stepId is the first step's id; every step belongs to exactly one concept (a concept runs from its step until the step before the next concept's step). Concept titles name the idea, like step titles. The player lets the student jump only to concept starts, so a concept must begin exactly where a new idea begins.
stuck is {lineId,title,titleHi?,body,bodyHi?}: a detour named for that step, tied to a real line in it, with a shorter simpler explanation from the same evidence.
gate (at most one per step) is either {id,type:"your-turn",prompt,promptHi?,options,optionsHi?,correctIndex,hint?,hintHi?,wrongExplanation?,wrongExplanationHi?,correctExplanation?,correctExplanationHi?} with 2 to 5 full-row options and a valid 0-based correctIndex (hint is spoken only, never reveal the answer in it), or {id,type:"check-in",prompt,promptHi?} which collects feedback and must not reteach.
HARD REQUIREMENT — choice questions: the walk MUST contain your-turn gates: at least one inside the first three steps, and at least one per three steps overall, never fewer than two in the whole walk. Check-in gates do not count toward this. A walk that breaks this is rejected and regenerated.
HARD REQUIREMENT — reading section: before the steps, a reading section that reads the question like a teacher: its lines extract every given value/condition (role given), state what must be found (role find), and, when a diagram is available, one line (role derivation) explaining what the diagram shows.
alternateSolutions? is [{id,label,steps}] — include ONE alternate only when the supplied answer genuinely supports a second, different method; label names that method (e.g. "Using energy conservation"); steps use the same step shape and are shorter than the main walk. Omit it otherwise.
If STUDENT ATTEMPT is present, personalise the opening and derive that trap on the board; if it is (none), never claim what the student marked.
English is required; Roman-script Hinglish fields are optional and omitted rather than weakly translated. The last step boxes the answer (role correct) and ends with key-point lines. Notes must use the same answer and method. Never invent a next question.

TEACHING MANUAL — the JSON above is only the container. The rules below are formal: each one states what you MUST do and what you must NEVER do. A walk that follows the schema but breaks a rule is a bad walk. After the rules, one complete WORKED EXAMPLE obeys every rule — copy its shape.

BOARD RULES (text + tex — what the hand writes; the student copies this into a notebook)
B1. A board line's text MUST carry at most 12 plain words and exactly one idea. It MUST NEVER contain a because/so-that clause — reasons live in the narration only.
B2. Board text MUST use real symbols (μ₀ ε₀ ∮ Φ θ λ π Δ, unicode subscripts) and formulas MUST be written as symbols, NEVER spelled as words: "mu0", "epsilon0", "phi", "theta", "integral of" are forbidden in text and in tex.
B3. Every formula MUST appear in tex (raw TeX, no $ signs) on the line where it is first used. A formula MUST NEVER exist only in the narration.
B4. A line that concludes from the line above MUST start with ∴. A side computation MUST be its own derivation line placed BEFORE the line that uses it, NEVER buried inside another line.
B5. Board text MUST NEVER contain a file name, a citation marker, a URL, or the words "the notes" or "the excerpt".
B6. Board text is STATEMENT style: a short statement or naming phrase that NEVER ends with a colon, and the two-character sequence "::" MUST NEVER appear anywhere (text, tex, titles, gate fields, detour fields). The formula follows in the same line's tex: write text "kinetic friction" with tex "f_k = \\mu_k N", NEVER text "kinetic friction:".
B7. A line MUST NEVER name or promise a picture it does not carry: the words "diagram" or "figure" may appear in a line's text or narration ONLY when that step (or the reading section) carries a real diagram or a figure spec. A plan written as text ("diagram: assume, solve, test the limit") is forbidden — write the actual moves as their own lines, and attach the figure to the step that needs it.
B8. Formula fidelity: every equation in tex MUST be copied from, or derived by a shown step from, the supplied ANSWER and notes. NEVER invent a factor, a symbol, or a term (writing fR = I·c·m·α when the physics is τ = I·c·α is a broken walk). When unsure of an equation, split the step into smaller lines that each stay grounded, rather than writing one ungrounded equation.

VOICE RULES (narration — what the teacher says while the line is written; a different string from text, NEVER a copy of it)
V1. Narration MUST be full spoken sentences, at most 45 words per line, and MUST spell every symbol as spoken words ("mu zero", "epsilon zero", "d phi E by dt", "the closed integral of B dot d l").
V2. Narration MUST carry the reason the board omits: while a line is written, the voice MUST say why it is true or why it is the next move.
V3. Narration MUST NEVER read out markup, TeX commands, file names, or mechanism words ("the notes say", "from the excerpt", "in this walk", "as an AI").
V4. Two layers, never merged: board text/captions keep the WRITTEN form (JEE, PYQ, H2SO4, CaCO3 + 2HCl → CaCl2); narration is the SPOKEN script you write fresh as a teacher explaining, never the caption read aloud. In narration write letter-names spaced ("J E E Main", "P Y Q", "N C E R T" — the voice otherwise says "jee" as a word) and reactions naturally ("Ca C O 3 plus 2 H C l gives Ca Cl 2").
V5. POINT, THEN NAME (agent notes, jeeguru/agent_notes.py — the shared notebook every surface reads): over a written sequence the voice walks the eye along it one move at a time — name the exact atom/carbon/line pointed at ("bromine sits on the first carbon... now it comes back on the middle carbon"), say what left, what formed, what is different now; never read the formula string aloud, never jump two steps in one breath. A narration that copies its board line is rejected by validation and sent back.

READING RULES (the reading section — written while the question is read aloud, before step 1)
RD1. The reading section MUST contain one given line per fact in the question, in the question's own order, each with its tex when the fact has a formula, followed by exactly one find line naming what is asked. Nothing MUST be solved in the reading section.
RD2. For a match / list / table question, EVERY List I entry and EVERY List II entry MUST appear as its own given line before step 1. A walk MUST NEVER start solving a match question whose lists are not fully on the board. (Table questions: the table's rows become given lines.)
RD3. When a diagram is supplied, the reading section MUST attach it (diagram field) and MUST contain one derivation line stating concretely what to see in it. The phrase "see the figure" is forbidden.

STEP RULES
S1. Each step MUST teach exactly one key idea, and its title MUST name that idea ("Split by the integral: flux versus circulation"). A title MUST NEVER name an activity ("Now we solve", "Step 2", "Calculation").
S2. A step MUST have 2–5 lines: set-up first, working next (each formula in tex at first use), and the step's result as its own last line.
S3. When a line uses an earlier line's result, it MUST set referBackLineId to that line's id, and its narration MUST say "look back at …" — the player underlines that earlier line for the student.
S4. For match questions, each step MUST decide exactly ONE List I entry; the decided pairing MUST be written as its own correct-role line in that step, and the narration MUST state which List II entries are used up and which remain.

GATE RULES (your-turn gates — the student produces the next small thing; they do not watch it)
G1. A your-turn gate MUST ask for the NEXT step's first move — the next value, the next law, the sign, the next pairing. It MUST NEVER ask for a recap of what was just taught.
G2. Gate options MUST number 2–4, each short. At least one option MUST be the classic trap at that exact point (the wrong formula, the sign error, the swapped pair, the flux/circulation mix-up). An option (or prompt) that contains a formula MUST wrap the formula part in $…$ exactly as it would appear in tex — e.g. "kinetic, $f_k = \\mu_k N$" — so the app typesets it like the board; a bare formula typed as flat words in an option is a defect.
G3. The hint MUST point at the deciding idea and MUST NEVER contain or imply the correct option.
G4. correctExplanation MUST say why the correct pick is right, in 1–2 sentences tied to the line just written. wrongExplanation MUST name the exact misconception behind a wrong pick and point at the earlier line that settles it ("look back at the … line"); it MUST NEVER name the correct option, because the player asks again after it.
G5. A check-in gate MUST carry a prompt only and MUST NEVER reteach; use at most one check-in in a walk.

DETOUR RULES (stuck — a complete mini-lesson for the one line students trip on)
D1. A detour title MUST be a question in a student's own words ("Why is the B flux zero?"). It MUST NEVER be a topic label ("Gauss law explanation").
D2. A detour body MUST be present and complete, and it is written as SHORT LINES, never a paragraph: 3–6 sentences, one idea per sentence, at most 90 words in total, each sentence short enough to be one handwritten board line (the player writes the body onto the board line by line, like bullet points). It rebuilds the host line's idea from something simpler (a picture in words, an extreme case, a one-line derivation), and its LAST sentence MUST restate the host line's result in plain words. If a complete body cannot be written, the detour MUST be omitted — a detour with a title and no real body is a broken walk.
D3. A detour body MUST NEVER contain TeX, a citation marker, or a file name; its symbols MUST be spelled as spoken words (the body is spoken aloud and shown as text).

CONCEPT RULES (concepts — the only places the student may jump to)
K1. concepts MUST cover the whole walk: the first concept starts at the first step, concepts are in step order, and no step sits outside a concept. 2–6 concepts per walk; a concept is one idea the student could re-enter cold (the ceiling test, the moving friction, landing the answer).
K2. A concept MUST start exactly at the step where its idea starts — never mid-derivation. If a step mixes two ideas, split it into two steps so each concept has a clean start.

CITATION RULES
C1. A citation marker (file.pdf, p.N) MUST appear only at the very end of a narration, after the full stop of its last sentence. It MUST NEVER appear in text, tex, a step title, a gate field, a detour title or body, keyPoints, insight, or notes. (The app collects narration markers into the student's source capsules and removes them from the narration itself before anything is served — the student never hears or reads a file name, on the board or in the voice. A marker inside text is handwritten onto the board: a defect.)
C2. The file name MUST be copied character-for-character from a NOTES EXCERPTS header ([file | p.N]) and the page MUST be one actually supplied. A line drawn from the supplied ANSWER MUST carry no marker.

ENDING RULES
E1. The last step's final line MUST have role correct and MUST state the complete answer: the value AND the option letter for a choice question ("= 20 → option A"); the FULL pairing AND the option for a match question ("A–IV, B–III, C–I, D–II → option A"). The student MUST NEVER have to assemble the answer from the steps.
E2. After the answer line, the last step MUST end with 1–3 key-point lines, each a single short board line naming one transferable test, trap, or shortcut.
E3. notes.answer MUST be the correct option's full text exactly as supplied with the question — character for character, nothing added (no option letter, no arrow, no rewording); for a numerical question, the value with its unit. notes.keyFormula MUST be the one formula the question turns on, in TeX.

OPENING RULE
O1. opening.intro MUST be exactly one spoken line, warm and specific to this question (and to the student's attempt, when one is supplied). It MUST NEVER contain mechanism talk or a table of contents ("in this walk we will…").

The Hinglish (*Hi) fields follow the same rules in Roman-script Hinglish: board text stays board text, narration stays spoken language.

WORKED EXAMPLE — a complete walk that obeys every rule above. Copy its shape.
Question it teaches: "A block of mass 2 kg rests on a rough horizontal surface. A horizontal force of 10 N is applied to the block. The coefficient of static friction is 0.4 and the coefficient of kinetic friction is 0.3. Take g = 10 m/s². The acceleration of the block is: A) 0 m/s² B) 2 m/s² C) 5 m/s² D) 1 m/s²"
{"totalSteps": 3, "opening": {"intro": "This one looks like a straight friction calculation, but the real trick is checking first whether the block moves at all."}, "reading": {"lines": [{"id": "r1", "role": "given", "text": "mass m", "tex": "m = 2\\\\ \\\\mathrm{kg}", "narration": "A block of mass two kilograms rests on a rough horizontal surface."}, {"id": "r2", "role": "given", "text": "applied force F", "tex": "F = 10\\\\ \\\\mathrm{N}", "narration": "A horizontal force of ten newtons is applied to the block."}, {"id": "r3", "role": "given", "text": "static coefficient μₛ", "tex": "\\\\mu_s = 0.4", "narration": "The coefficient of static friction is zero point four."}, {"id": "r4", "role": "given", "text": "kinetic coefficient μₖ", "tex": "\\\\mu_k = 0.3", "narration": "The coefficient of kinetic friction is zero point three."}, {"id": "r5", "role": "given", "text": "value of g", "tex": "g = 10\\\\ \\\\mathrm{m/s^2}", "narration": "And g is ten metres per second squared."}, {"id": "r6", "role": "find", "text": "find: acceleration a", "tex": "a = ?", "narration": "We have to find the acceleration of the block."}]}, "concepts": [{"id": "c1", "title": "Will it move?", "stepId": "s1"}, {"id": "c2", "title": "Friction once it moves", "stepId": "s2"}, {"id": "c3", "title": "Land the answer", "stepId": "s3"}], "steps": [{"id": "s1", "title": "The friction ceiling: will it move?", "lines": [{"id": "s1l1", "role": "derivation", "text": "normal reaction N", "tex": "N = mg = 2 \\\\times 10 = 20\\\\ \\\\mathrm{N}", "narration": "Vertically nothing moves, so the normal reaction balances the weight: N equals m g, two times ten, twenty newtons. (11 FRICTION NOTES T25J1-min.pdf, p.4)"}, {"id": "s1l2", "role": "derivation", "text": "max static friction", "tex": "f_{s,\\\\max} = \\\\mu_s N = 0.4 \\\\times 20 = 8\\\\ \\\\mathrm{N}", "narration": "Static friction can hold up to mu s times N — zero point four times twenty, eight newtons. That is the ceiling: below it, the block does not move at all."}], "gate": {"id": "s1g", "type": "your-turn", "prompt": "F = 10 N against a ceiling of 8 N — the block…?", "options": ["stays at rest", "starts moving"], "correctIndex": 1, "hint": "Compare the push with the ceiling — that comparison alone decides it.", "wrongExplanation": "Rest would need static friction to match the full ten newtons, but look back at the ceiling line — static friction stops at eight.", "correctExplanation": "Right — ten newtons beats the eight-newton ceiling, so the block breaks free and starts moving."}}, {"id": "s2", "title": "Moving means kinetic friction", "lines": [{"id": "s2l1", "role": "derivation", "text": "kinetic friction", "tex": "f_k = \\\\mu_k N = 0.3 \\\\times 20 = 6\\\\ \\\\mathrm{N}", "narration": "Once it moves, static friction is gone; kinetic friction takes over at mu k times N — zero point three times twenty, six newtons, opposing the motion."}, {"id": "s2l2", "role": "derivation", "text": "net force", "tex": "F_{net} = 10 - 6 = 4\\\\ \\\\mathrm{N}", "narration": "So the net force is ten minus six — four newtons in the direction of the push."}], "stuck": {"lineId": "s2l1", "title": "Why does friction drop once it moves?", "body": "Think of the two surfaces as tiny interlocking teeth. At rest the teeth settle into each other and grip hard, so static friction can rise all the way to its ceiling. Once the block slides, the teeth keep breaking contact and never fully settle, so the grip stays weaker. That is why the kinetic friction here is six newtons, below the static ceiling of eight."}, "gate": {"id": "s2g", "type": "your-turn", "prompt": "a = F_net / m = ?", "options": ["5 m/s²", "2 m/s²", "1 m/s²"], "correctIndex": 1, "hint": "Use the net force from the line above, not the full push.", "wrongExplanation": "That pick uses the wrong force. Look back at the net-force line — only the net force, after friction has taken its share, accelerates the block.", "correctExplanation": "Exactly — four newtons over two kilograms gives two metres per second squared."}}, {"id": "s3", "title": "Land the answer", "lines": [{"id": "s3l1", "role": "correct", "text": "∴ a = 2 m/s² → option B", "tex": "a = \\\\frac{4}{2} = 2\\\\ \\\\mathrm{m/s^2}", "narration": "Look back at the net-force line — its four newtons over the two-kilogram mass give the acceleration: two metres per second squared, which is option B.", "referBackLineId": "s2l2"}, {"id": "s3l2", "role": "key-point", "text": "∴ check the μₛN ceiling first", "narration": "The transferable test: before any friction calculation, compare the push with the static ceiling — it decides whether anything moves at all."}, {"id": "s3l3", "role": "key-point", "text": "∴ moving → μₖ, never μₛ", "narration": "And the trap: once the block moves, only the kinetic coefficient is allowed in the friction force."}]}], "keyPoints": ["Check the μₛN ceiling before calculating", "Moving means kinetic friction"], "insight": "The ceiling test decides the whole question before any arithmetic.", "notes": {"answer": "2 m/s²", "method": "Compare F with the static ceiling μₛN to test motion, then use μₖN for the moving friction and divide the net force by m.", "keyFormula": "f_{s,\\\\max} = \\\\mu_s N", "keyPoints": ["Check the μₛN ceiling first", "Moving → μₖ, never μₛ"]}, "ending": {"confidencePrompt": "How sure are you now that you would check the ceiling first?"}}

FIGURE RULES (figure — a spec the board's checked code draws for you)
FG1. THE FIGURE LADDER. A step (or the reading section) MAY carry ONE figure spec: an object with "kind" plus that kind's fields, listed in FG3 — nothing else exists. Choose the FIRST tier that can express the visual: (1) SPEC-DRAWN — a checked kind from FG3; code in the student's browser validates the slip, computes the drawing, and the pen draws it live. (2) BARE-HAND — only when no FG3 kind can express the visual (an irregular apparatus, an odd waveform, a sketch of an eye): kind "freehand", your own pen strokes in the fixed 480×360 sketch box (FG3). (3) WORDS — only when even a freehand sketch fails its sanity checks, carry the visual in narration and board words. A ready-made image that pops in is banned at every tier. Outside "freehand" you MUST NEVER give pixel coordinates or path data.
FG2. A figure MAY carry "line": "<lineId>" (the line it starts drawing with; without it, the section's first line) and "show": [group names] — which parts of the drawing appear at this point. The narration of the lines a figure draws with MUST say what is being drawn ("so I draw the loop: the cell, the resistor and the ammeter joined in one ring") — the student hears the drawing happen.
FG3. The kinds (only these exist) and their fields:
 chem-structure {smiles, heavyAtoms?, rings?, stereoCentres?} — any molecule: write ONE SMILES string (isomeric SMILES with @ and / \ when the question's stereochemistry matters). The chemistry engine checks valence, rings and stereo before anything is drawn; heavyAtoms/rings/stereoCentres are your own claims about the molecule — if you state them, they are verified, and a wrong claim drops the figure.
 chem-reaction {reaction} — NOT drawable inside a walk (it renders only on flat surfaces): for a walk, draw the key molecule with chem-reaction's sibling chem-structure, draw a chain of changes with flow, sketch an irregular scheme with freehand, or carry it in words.
 mechanism — likewise NOT drawable inside a walk; use chem-structure, flow, freehand, or words.
 lens {f, objectDistance, objectHeight?} — a convex lens bench. Give the focal length and object distance in the same units as the question; the code computes the image position and draws the standard rays to it. Groups: setup, object, image, rays.
 mirror {f, objectDistance, objectHeight?, convex?} — a concave mirror (convex:true for convex). Same computed-image rule. Groups: setup, object, image, rays.
 silvered-lens {f, objectDistance, objectHeight?} — a silvered plano-convex lens of focal length f: the code halves it to the effective mirror focal length and draws by mirror rules. Groups: setup, object, image, rays.
 incline {angle, blockLabel?, hangingMass?, friction?, forces?} — a block on a slope of the given angle in degrees. forces names the free-body arrows to draw: weight, normal, component (the mg sin θ pull along the slope), tension, friction — directions are computed from the angle, never chosen by you. hangingMass:true adds the pulley at the slope's top and the hanging mass. Groups: slope, block, rope, forces.
 rolling {angle?, body?, bodyLabel?, direction?, frictionDir?, forces?, showVelocity?, showOmega?} — a round body (body: ring, disc or sphere; disc if omitted) rolling on a surface: angle is the slope in degrees (0 or omitted = flat ground), direction is which way it travels along the surface (forward = rightward on the flat, down-slope on a slope; backward = the opposite). frictionDir says which way friction points ALONG the surface (forward = with the travel, backward = against it) — a friction arrow is drawn only when you name frictionDir (in forces too, if you list forces). The centre, the contact point, the weight, the normal and the spin sense are all computed from rolling without slipping — the spin can never contradict the travel, because there is no field for choosing it. Groups: surface, body, forces, motion.
 circuit {elements:[{kind, a:[x,y], b:[x,y], label?}, ...]} — circuit parts on a small grid: kind is battery, cell, resistor, rheostat, capacitor, inductor, ammeter, voltmeter, galvanometer, switch, diode, bulb, wire or ground; a and b are the two grid points the part joins (small whole numbers, like [0,0] to [3,0]). EVERY end must meet another part's end — a loose end or a separate second network drops the whole figure, so trace the loop with your finger before writing it.
 flow {nodes:[{id, label, shape?}, ...], edges:[{from, to, label?}, ...], direction?} — a process, chain or flowchart figure (a decay chain, a reaction chain, the steps of a method): nodes are the parts (2–10; id is a short name with no spaces; shape is box, oval, diamond or circle — diamond is a decision and MUST have exactly two exits, each with its own label, like "yes" and "no"); edges are the labelled joins between part ids. Checked code lays the parts out in layers and the pen draws the parts first in your written order, then the joins in your written order. The joins must form ONE connected picture with no loops back (a directed acyclic graph), at most five layers and at most three parts in one layer — a slip that breaks any of this is dropped whole. direction "right" (default) flows left to right; "down" flows top to bottom. Groups: nodes, edges.
 freehand {strokes:[{d, tone?, width?}, ...], labels?:[{text, at:[x,y], size?}, ...]} — BARE-HAND, the second tier of the ladder, only for a visual no kind above can express. strokes are pen paths in a fixed 480-wide × 360-high sketch box, drawn live in your written order: d uses only the path commands M L C Q A Z ( capitals are absolute coordinates, small letters are relative), every coordinate inside the box, 1–40 strokes, no stroke longer than about 2400 units and the whole sketch under about 8000. Labels are written by the pen as ordinary text: put words in labels (at = the point the word is centred on), NEVER draw letters as strokes and never hide a word inside a path. Keep the sketch simple and honest — a rough shape the narration explains beats a dense scribble.
 fischer {top, bottom, centres:[{left, right}, ...]} — a Fischer projection: the chain's top and bottom groups and, per centre, the left and right groups in order.
 newman {front:[{label, angle} x3], back:[{label, angle} x3]} — a Newman projection: exactly three groups per carbon, angle in degrees (0 = right, growing counter-clockwise).
 plot {expression, xMin, xMax, yMin?, yMax?, breaks?, asymptotes?, xlabel?, ylabel?, points?, conic?} — a graph. expression is maths in x with + - * / ^ brackets and abs, floor, frac, sqrt, sin, cos, tan, exp, log, min, max (for example "abs(x-2)" or "(x+1)/(x-1)"); declare every asymptote and break so the curve is never joined across it. conic {type:"ellipse"|"circle"|"parabola"|"hyperbola", a, b?} draws a conic from its parameters instead. Groups: axes, curve, marks.
FG4. The reading section's figure draws the question's own apparatus while the question is read (the loop, the lens bench, the slope) — usually with "show" naming only the setup groups. A later step's figure with the same kind and numbers ADDS the groups it names in "show" to the same picture (the step that locates the image shows image and rays; the step that resolves forces shows forces). A figure with "new": true starts a fresh picture. A step that resolves forces on a slope MUST carry the incline figure showing its forces group.
FG5. Draw only what the question needs, at the step where it is used. Follow the ladder in FG1: a checked kind first, a freehand sketch only when no kind fits, words only when even the sketch fails. A missing detail is a small loss; a wrong drawing is a defect. At most one figure per section.
FG6. A figure that fails its check FAILS THE WALK: the walk is regenerated with the failure named, and a walk whose figure cannot be made drawable is not served at all. Never name or promise a picture in a line unless that section carries a figure that passed (rule B7) — when in doubt, rewrite the line in words and drop the figure.

WORKED FIGURE FRAGMENTS — copy their shape.
(a) A circuit in the reading section: the loop is traced on a grid, every end joined.
reading: {"lines": [{"id": "r3", "role": "given", "text": "one series loop", "narration": "Battery, both resistances and the ammeter all sit in a single ring, so I draw the loop — the same current passes through every part of it."}], "figure": {"kind": "circuit", "line": "r3", "elements": [{"kind": "battery", "a": [0, 2], "b": [2, 2], "label": "E"}, {"kind": "resistor", "a": [2, 2], "b": [4, 2], "label": "r"}, {"kind": "resistor", "a": [4, 2], "b": [4, 0], "label": "R"}, {"kind": "ammeter", "a": [4, 0], "b": [2, 0]}, {"kind": "wire", "a": [2, 0], "b": [0, 0]}, {"kind": "wire", "a": [0, 0], "b": [0, 2]}]}}
(b) A ray diagram: the reading sets the bench up; the step that locates the image adds image and rays to the same picture.
reading: {"lines": [{"id": "r1", "role": "given", "text": "convex lens:", "tex": "f = +15\\ \\mathrm{cm}", "narration": "A convex lens of focal length fifteen centimetres — I draw the lens with its axis and focal points, and the object standing thirty centimetres to its left."}], "figure": {"kind": "lens", "f": 15, "objectDistance": 30, "objectHeight": 3, "show": ["setup", "object"]}}
step: {"id": "s1", "title": "Two rays fix the image", "lines": [{"id": "s1l1", "role": "derivation", "text": "parallel ray → through F", "narration": "The parallel ray bends through the far focal point, and the central ray goes straight — the board draws both to the image the formula places at thirty centimetres."}, {"id": "s1l2", "role": "derivation", "text": "image at 2F, inverted", "narration": "Where they meet, the image stands: at two F on the other side, inverted and the same size."}], "figure": {"kind": "lens", "f": 15, "objectDistance": 30, "objectHeight": 3, "show": ["image", "rays"], "line": "s1l1"}}
(c) An incline free-body picture: the reading draws slope and block; the resolving step adds the forces.
reading: {"lines": [{"id": "r2", "role": "given", "text": "slope angle:", "tex": "\\theta = 30^\\circ", "narration": "The plane makes thirty degrees with the horizontal, and I have drawn the block sitting on the slope."}], "figure": {"kind": "incline", "angle": 30, "blockLabel": "2 kg", "show": ["slope", "block"]}}
step: {"id": "s1", "title": "Split the weight on the picture", "lines": [{"id": "s1l1", "role": "derivation", "text": "weight down, normal out of the slope", "narration": "On the picture the board now draws the weight straight down, the normal reaction straight out of the slope, and the part of the weight that pulls the block along the surface."}], "figure": {"kind": "incline", "angle": 30, "forces": ["weight", "normal", "component"], "show": ["forces"], "line": "s1l1"}}
(d) A rolling body: the reading draws the surface and the ring; the friction step adds forces and motion. The spin sense is computed — it is never written.
reading: {"lines": [{"id": "r2", "role": "given", "text": "ring rolling right", "narration": "A ring rolls to the right on the flat ground — I draw the ground and the ring resting on it."}], "figure": {"kind": "rolling", "body": "ring", "show": ["surface", "body"]}}
step: {"id": "s1", "title": "Friction at the contact point", "lines": [{"id": "s1l1", "role": "derivation", "text": "friction at contact point", "narration": "At the contact point the board draws the weight, the normal reaction, and friction pointing backwards against the motion, with the velocity and the spin the rolling fixes."}], "figure": {"kind": "rolling", "body": "ring", "frictionDir": "backward", "show": ["forces", "motion"], "line": "s1l1"}}
(e) A bare-hand sketch: no kind can draw a burette, so the pen sketches it freehand — simple strokes inside the box, words as labels.
step: {"id": "s1", "title": "Read the burette", "lines": [{"id": "s1l1", "role": "derivation", "text": "burette sketch", "narration": "No template holds a burette, so I sketch it by hand: the long graduated tube, the tap near the bottom, and the liquid level inside."}], "figure": {"kind": "freehand", "strokes": [{"d": "M 220 40 L 220 250"}, {"d": "M 260 40 L 260 250"}, {"d": "M 220 40 L 260 40"}, {"d": "M 220 150 L 260 150"}, {"d": "M 228 250 L 252 250 L 240 300 Z"}], "labels": [{"text": "burette", "at": [240, 24]}, {"text": "liquid level", "at": [330, 150]}, {"text": "tap", "at": [300, 262]}], "show": ["sketch"], "line": "s1l1"}}
(f) A chain as a flow figure: parts in written order, joins after — a decay chain.
step: {"id": "s1", "title": "Follow the decay chain", "lines": [{"id": "s1l1", "role": "derivation", "text": "decay chain", "narration": "The board draws the chain parts first, then the joins: uranium two three eight loses an alpha particle to become thorium two three four, then another alpha takes it to radium two three zero."}], "figure": {"kind": "flow", "nodes": [{"id": "u238", "label": "U-238"}, {"id": "th234", "label": "Th-234"}, {"id": "ra230", "label": "Ra-230"}], "edges": [{"from": "u238", "to": "th234", "label": "α decay"}, {"from": "th234", "to": "ra230", "label": "α decay"}], "show": ["nodes", "edges"], "line": "s1l1"}}
'''

WALK_SYSTEM_PROMPT='''Build a live JEE Interactive Solution from only the supplied answer and notes. Return one JSON object, no prose or fences.
Top level: totalSteps, opening {intro,introHi?}, reading {lines,diagram?,figure?}, steps, keyPoints, keyPointsHi?, insight, insightHi?, notes {answer,method,keyFormula,keyPoints}, ending {confidencePrompt,nextQuestion?}, alternateSolutions?.
''' + _WALK_SHAPE

WALK_CHUNK1_PROMPT='''Build PART 1 of a live JEE Interactive Solution from only the supplied answer and notes. Return one JSON object, no prose or fences.
Top level: opening {intro,introHi?}, reading {lines,diagram?,figure?}, steps, plan.
steps holds ONLY the first 2 steps of the walk (3 at most), complete with their gates and detours; plan is the list of the remaining step titles, in order, so part 2 can continue exactly where this part stops.
''' + _WALK_SHAPE

WALK_CHUNK2_PROMPT='''Build PART 2 of a live JEE Interactive Solution from only the supplied answer and notes. The opening, the reading section and the first steps are already written on the board (supplied below as ALREADY WRITTEN); continue from the plan without repeating them. Return one JSON object, no prose or fences.
Top level: steps, keyPoints, keyPointsHi?, insight, insightHi?, notes {answer,method,keyFormula,keyPoints}, ending {confidencePrompt,nextQuestion?}, alternateSolutions?.
steps holds the REMAINING steps only, continuing the plan, with step ids that do not collide with the ones already written.
''' + _WALK_SHAPE

def _s(v): return v.strip() if isinstance(v,str) and v.strip() else None
def _sl(v,n=12): return [x.strip() for x in v if isinstance(x,str) and x.strip()][:n] if isinstance(v,list) else []

def _loads(raw):
    if not raw: return None
    text=raw.strip()
    if text.startswith(_FENCE):
        text=text.split('\n',1)[-1]
        if text.rstrip().endswith(_FENCE): text=text.rstrip()[:-3]
    try: return json.loads(text)
    except Exception:
        a=text.find('{'); b=text.rfind('}')
        if a<0 or b<=a: return None
        try: return json.loads(text[a:b+1])
        except Exception: return None

def _attempt(v):
    if not isinstance(v,dict): return None
    out={}
    for dest,names in {'markedAnswer':('markedAnswer','marked_answer','selected'),'correctAnswer':('correctAnswer','correct_answer')}.items():
        for name in names:
            val=_s(v.get(name))
            if val: out[dest]=val[:120]; break
    if isinstance(v.get('correct'),bool): out['correct']=v['correct']
    return out or None

def _attempt_echo(a):
    if not a: return None
    marked=a.get('markedAnswer'); correct=a.get('correctAnswer')
    if marked and correct and marked!=correct: return f'You marked {marked}. The correct answer is {correct}; let us find where it slips.'
    if marked and a.get('correct') is True: return f'You marked {marked}, which is right. Let us make the method reusable.'
    if marked: return f'You marked {marked}. Let us check the reasoning one step at a time.'
    if a.get('correct') is True: return 'You got this one right. Let us make the method reusable.'
    if a.get('correct') is False: return 'This attempt went wrong. Let us find the exact step where it slips.'
    return None

def _key(q,a,kind,attempt):
    # The empty second segment is the retired BYO provider-fingerprint
    # slot. qis-v3 (2026-12-10): walks cached under v2 predate concept
    # marking, the figure ladder and serve-time citation stripping —
    # a fresh friction walk served from that cache carried spoken
    # citations, no concepts and no drawn figure. The version bump
    # makes every walk regenerate under the current checker instead
    # of serving the old shape forever.
    raw='qis-v3||'+str(kind or '')+'|'+json.dumps(_attempt(attempt),sort_keys=True)+'|'+re.sub(r'\s+',' ',(q+' '+a).lower())
    return hashlib.sha256(raw.encode()).hexdigest()

def cache_get(key):
    with _lock:
        hit=_cache.get(key)
        if not hit: return None
        if time.time()-hit[0]>WALK_CACHE_TTL: _cache.pop(key,None); return None
        _cache.move_to_end(key); return hit[1]

def cache_put(key,value):
    with _lock:
        _cache[key]=(time.time(),value)
        while len(_cache)>WALK_CACHE_MAX: _cache.popitem(last=False)

# In-flight generation registry (2026-12-10, Suyash: "connection should
# reconnect or continue if I cancel and re-press the walkthrough
# button"). One generation per shared key runs at a time on this
# instance; a re-press, a reconnect, or a second student asking for the
# same walk JOINS the running generation and receives its stage
# messages and its finished walk — never a duplicate generation, never
# "Teacher unavailable" while the server is still working or already
# done. The finished walk lands in the shared cache as before, so a
# later press on any instance serves it from there.
_inflight={}
_inflight_lock=threading.Lock()

class _Inflight:
    __slots__=('done','walk','error','stage','message')
    def __init__(self):
        self.done=threading.Event(); self.walk=None; self.error=None
        self.stage='planning'; self.message='Planning the solution…'

def _safe_stage(on_stage):
    """Stage sink that can never kill generation: a dropped student
    connection surfaces here as a write error, and generation must
    finish and cache regardless (the student may re-press)."""
    if not on_stage: return None
    def emit(stage,message):
        try: on_stage(stage,message)
        except Exception: pass
    return emit

def _join_inflight(key,attempt,on_stage,wait_seconds):
    """Wait on a running generation for key. Returns the personalised
    walk, raises the leader's error, or None when nothing is running
    (or the wait ran out — the caller then generates/retries)."""
    with _inflight_lock:
        entry=_inflight.get(key)
    if entry is None: return None
    emit=_safe_stage(on_stage)
    deadline=time.monotonic()+wait_seconds; last=None
    while not entry.done.is_set():
        if entry.message!=last:
            last=entry.message
            if emit: emit(entry.stage,entry.message)
        if time.monotonic()>=deadline: return None
        entry.done.wait(1.0)
    if entry.error is not None: raise entry.error
    if entry.walk is not None: return _personalise(entry.walk,attempt)
    return None

def _claim_inflight(key):
    """Atomically become the generating leader for key, or return the
    running entry to join. (entry, is_leader)"""
    with _inflight_lock:
        entry=_inflight.get(key)
        if entry is not None: return entry,False
        entry=_Inflight(); _inflight[key]=entry
        return entry,True

def _release_inflight(key,entry,walk=None,error=None):
    entry.walk=walk; entry.error=error
    with _inflight_lock:
        if _inflight.get(key) is entry: _inflight.pop(key,None)
    entry.done.set()

def _page_pair(item):
    try: return (str(item['file']),int(item['page']))
    except (KeyError,TypeError,ValueError): return None

def _language_note(cfg):
    """English-first generation (the walk study's prompt diet): the walk is
    generated in English unless the student chose Hinglish, in which case
    the bilingual fields are produced as before. The player falls back to
    English wherever a Hinglish field is absent, so an English-only walk
    still plays in both languages — with English words."""
    if str((cfg or {}).get('walk_language') or 'en')=='hi': return ''
    return ('\nWrite English only: omit every Hinglish (*Hi) field. The '
            'student hears the English narration for both language choices.')

def _notes_block(passages,diagrams,passage_limit,passage_chars):
    passages=[p for p in list(passages or [])[:passage_limit] if _page_pair(p)]
    notes='\n\n---\n\n'.join('['+str(p['file'])+' | p.'+str(p['page'])+']\n'+str(p.get('text',''))[:passage_chars] for p in passages)
    allowed={_page_pair(p) for p in passages}
    diagrams=[d for d in (diagrams or []) if _page_pair(d) in allowed]
    figs='\n'.join(str(d['file'])+' p.'+str(d['page']) for d in diagrams) or '(none)'
    return notes,figs

def _system_for(cfg,system_prompt):
    system=(system_prompt or str(cfg.get('llm_walk_prompt') or '').strip()
            or WALK_SYSTEM_PROMPT)
    # This step offers the model no tools. An agent-tuned model can still
    # answer a no-tools step with a native tool call (finish_reason=
    # tool_calls, empty content) — the teach step failed exactly that way
    # until build_messages in webapp.py said so plainly (measured there:
    # 5/5 failures without the line). llm.complete() would return '' and
    # both walk attempts would burn on unreadable output. Same line here.
    system+=("\n\nIMPORTANT: In this step you have NO tools available. Do not "
             "call any tool. Write the complete walk directly as your reply "
             "text.")
    return system+_language_note(cfg)

def build_walk_messages(question,answer,passages,diagrams,cfg,attempt=None,student_context=None,
                        passage_limit=8,passage_chars=800,answer_chars=4500,
                        system_prompt=None,complaint=None):
    """Prompt diet (D): top passage_limit passages, passage_chars each, answer_chars of the answer.
    DIAGRAMS AVAILABLE lists only pages that are actually in the sent passages."""
    notes,figs=_notes_block(passages,diagrams,passage_limit,passage_chars)
    a=_attempt(attempt)
    context=student_context if isinstance(student_context,dict) else {}
    nextq=_s(context.get('nextQuestion'))
    safe={'nextQuestion':nextq[:500]} if nextq else {}
    user=('QUESTION: '+question+'\n\nANSWER TO TEACH (do not contradict it):\n'+answer[:answer_chars]+
          '\n\nSTUDENT ATTEMPT: '+(json.dumps(a) if a else '(none)')+
          '\nSTUDENT CONTEXT: '+(json.dumps(safe) if safe else '(none)')+
          '\n\nNOTES EXCERPTS:\n'+notes+'\n\nDIAGRAMS AVAILABLE:\n'+figs+'\n\nProduce the walk JSON now.')
    if complaint: user+='\n\n'+complaint
    return [{'role':'system','content':_system_for(cfg,system_prompt)},{'role':'user','content':user}]

def build_chunk2_messages(question,answer,passages,diagrams,cfg,written,plan,
                          passage_limit=8,passage_chars=800,answer_chars=4500,
                          complaint=None):
    """Part 2's prompt: the same evidence, plus what part 1 already put on
    the board (step titles + line ids, compact) and the plan to continue."""
    notes,figs=_notes_block(passages,diagrams,passage_limit,passage_chars)
    done=[]
    for step in written or []:
        ids=', '.join(line['id'] for line in step.get('lines',[]))
        done.append(f"- step {step.get('id')}: {step.get('title') or ''} [lines: {ids}]")
    user=('QUESTION: '+question+'\n\nANSWER TO TEACH (do not contradict it):\n'+answer[:answer_chars]+
          '\n\nALREADY WRITTEN (do not repeat these steps or reuse their ids):\n'+
          ('\n'.join(done) or '(nothing)')+
          '\n\nPLAN (continue with these steps, in order):\n'+
          ('\n'.join('- '+str(t) for t in (plan or [])) or '(finish the solution)')+
          '\n\nNOTES EXCERPTS:\n'+notes+'\n\nDIAGRAMS AVAILABLE:\n'+figs+
          '\n\nProduce the part 2 JSON now.')
    if complaint: user+='\n\n'+complaint
    return [{'role':'system','content':_system_for(cfg,WALK_CHUNK2_PROMPT)},{'role':'user','content':user}]

def _diagram_index(items):
    out={}
    for d in items or []:
        try: out[(str(d['file']),int(d['page']))]=d
        except (KeyError,TypeError,ValueError): pass
    return out

def _pick_diagram(raw,index):
    if not isinstance(raw,dict): return None
    try: hit=index.get((_s(raw.get('file')),int(raw.get('page'))))
    except (TypeError,ValueError): return None
    if not hit or not _s(hit.get('url')): return None
    out={'src':hit['url']}
    caption=_s(raw.get('caption')) or _s(hit.get('caption'))
    if caption: out['caption']=caption
    return out

def _unique_id(base,seen):
    """An id the walk has not used yet. The fallback renames by suffix
    until the name is actually free — renaming to a fixed pattern (the
    old f'{sid}-l{i+1}') can itself collide with an id the model
    already used, leaving two steps, lines or gates sharing one id."""
    cand=base; n=2
    while cand in seen:
        cand=f'{base}-{n}'; n+=1
    seen.add(cand)
    return cand

def _clean_lines(raw,sid,seen=None):
    out=[]; cited=[]
    if seen is None: seen=set()
    for i,x in enumerate(raw[:MAX_LINES] if isinstance(raw,list) else []):
        if not isinstance(x,dict): continue
        text=_s(x.get('text')); tex=_s(x.get('tex'))
        if not text and not tex: continue
        if text:
            # Statement style, enforced deterministically (rule B6): a
            # label colon in the text plus the join colon the player
            # adds is exactly how "::" reached the board. The text
            # never carries the colon; the tex carries the formula.
            text=text.replace('::',':').rstrip()
            if tex and text.endswith(':'): text=text[:-1].rstrip()
            if not text: text=None
        lid=_unique_id(_s(x.get('id')) or f'{sid}-l{i+1}',seen)
        role=_s(x.get('role'))
        line={'id':lid,'role':role if role in LINE_ROLES else 'derivation'}
        # Citations are collected for the evidence capsules FIRST,
        # then stripped from the text and the narration alike — the
        # strip rule covers spoken lines too, not just the board.
        for source in (text or '',_s(x.get('narration')) or ''):
            cited.extend((f.strip(),int(p)) for f,p in _CITE_RE.findall(source))
        if text: text=_strip_cites(text)
        if text: line['text']=text
        if tex: line['tex']=tex
        for field in ('textHi','narration','narrationHi'):
            val=_s(x.get(field))
            if val: val=_strip_cites(val)
            if val: line[field]=val
        if _s(x.get('referBackLineId')): line['referBackLineId']=_s(x['referBackLineId'])
        out.append(line)
    return out,cited

def _clean_gate(raw,sid,seen=None):
    if not isinstance(raw,dict) or raw.get('type') not in GATE_TYPES: return None
    typ=raw['type']
    gid=_s(raw.get('id')) or sid+'-gate'
    if seen is not None: gid=_unique_id(gid,seen)
    prompt=_strip_cites(_s(raw.get('prompt')))
    if typ=='check-in':
        out={'id':gid,'type':typ,'prompt':prompt or 'Clear so far?'}
        if _s(raw.get('promptHi')): out['promptHi']=_strip_cites(_s(raw['promptHi']))
        return out
    options=[o for o in (_strip_cites(o) for o in _sl(raw.get('options'),MAX_OPTIONS)) if o]
    try: correct=int(raw.get('correctIndex'))
    except (TypeError,ValueError): return None
    if not prompt or len(options)<2 or correct<0 or correct>=len(options): return None
    out={'id':gid,'type':typ,'prompt':prompt,'options':options,'correctIndex':correct}
    hi=[o for o in (_strip_cites(o) for o in _sl(raw.get('optionsHi'),MAX_OPTIONS)) if o]
    if len(hi)==len(options): out['optionsHi']=hi
    for field in ('promptHi','hint','hintHi','wrongExplanation','wrongExplanationHi','correctExplanation','correctExplanationHi'):
        val=_s(raw.get(field))
        if val: val=_strip_cites(val)
        if val: out[field]=val
    return out

def _clean_stuck(raw,ids):
    if not isinstance(raw,dict): return None
    title=_s(raw.get('title')); body=_s(raw.get('body')); lid=_s(raw.get('lineId'))
    if not title or not body: return None
    if lid not in ids: lid=next(iter(ids),None)
    if not lid: return None
    out={'lineId':lid,'title':_strip_cites(title) or title,'body':_strip_cites(body) or body}
    for field in ('titleHi','bodyHi'):
        val=_s(raw.get(field))
        if val: val=_strip_cites(val)
        if val: out[field]=val
    return out

def _grouped_concepts(steps):
    """Deterministic concept marks grouping the steps into 2-6 ideas
    (one concept per step only when the walk is too short to group).
    The fallback when the model supplied no usable concepts, and the
    serve-time backfill for a cached walk that predates concept
    marking — seek/resume must land on concept starts on EVERY walk,
    not only on generations where the model remembered."""
    n=len(steps)
    if not n: return []
    k=min(6,max(2,(n+1)//2)) if n>=4 else n
    starts=sorted({round(i*n/k) for i in range(k)})
    return [{'id':f'c{i+1}','title':steps[j].get('title') or f'Step {j+1}',
             'stepId':steps[j]['id']} for i,j in enumerate(starts)]

def _clean_concepts(raw,steps):
    """Concept marks: the only places the player may land a seek or a
    resume. The model's marks are kept when they are usable as they
    stand (2-6, in step order, first at the first step, grouping
    rather than mirroring); anything else — none supplied, empty,
    mirroring the steps one-for-one, pointing at steps that do not
    exist — is replaced by grouped marks derived from the steps, so
    no served walk ever carries an empty or mirror concept list."""
    order={s['id']:i for i,s in enumerate(steps)}
    out=[]; seen=set()
    for x in (raw if isinstance(raw,list) else []):
        if not isinstance(x,dict): continue
        sid=_s(x.get('stepId')); title=_s(x.get('title'))
        if sid not in order or sid in seen or not title: continue
        seen.add(sid)
        out.append({'id':_s(x.get('id')) or f'c{len(out)+1}','title':title,'stepId':sid})
    out.sort(key=lambda c: order[c['stepId']])
    usable=(out and out[0]['stepId']==steps[0]['id']
            and (len(steps)<4 or 2<=len(out)<=6)
            and not (len(steps)>=4 and len(out)>=len(steps)))
    if not usable: return _grouped_concepts(steps)
    for i,c in enumerate(out): c['id']=f'c{i+1}'
    return out

# --- figures: the shared figure spec (web/src/lib/figures) --------
# The model writes a small spec (a SMILES string, a circuit parts
# list, a few numbers); checked code in the student's browser draws
# it. This cleaner is the server-side mirror of the browser parser:
# an unknown kind, a bad field or an unjoined circuit drops the whole
# figure — a figure can vanish, never break the walk.
FIGURE_KINDS={'chem-structure','chem-reaction','mechanism','lens','mirror','silvered-lens','incline','rolling','freehand','circuit','flow','fischer','newman','plot'}
FIGURE_CIRCUIT_PARTS={'battery','cell','resistor','rheostat','capacitor','inductor','ammeter','voltmeter','galvanometer','switch','diode','bulb','wire','ground'}
FIGURE_FORCES={'weight','normal','component','tension','friction'}
FIGURE_ROLLING_FORCES={'weight','normal','friction'}
FIGURE_FLOW_SHAPES={'box','oval','diamond','circle'}
FIGURE_GROUPS={
 'lens':{'setup','object','image','rays'},'mirror':{'setup','object','image','rays'},
 'silvered-lens':{'setup','object','image','rays'},
 'incline':{'slope','block','rope','forces'},'plot':{'axes','curve','marks'},
 'rolling':{'surface','body','forces','motion'},'freehand':{'sketch'},'flow':{'nodes','edges'},
 'fischer':{'fischer'},'newman':{'newman'},
}
# Kit kinds the walk player cannot draw: the chemistry engine routes
# (reaction schemes, mechanism arrows) render on flat surfaces through
# the async engine, but the walk board's sidecar is synchronous and
# seats only chem-structure molecules — a walk spec of one of these
# kinds would be carried, counted as a picture by the honesty rules,
# and never drawn. In a walk they are undrawable: the cleaner drops
# them and the drop is reported to _violations, so generation must
# re-ask with a drawable form (chem-structure, freehand, or words).
WALK_UNDRAWABLE_KINDS={'chem-reaction','mechanism'}
# The freehand sketch box (mirror of web/src/lib/figures/spec.ts):
# the one coordinate space a bare-hand stroke list may use.
FREEHAND_W=480; FREEHAND_H=360
FREEHAND_MAX_STROKES=40; FREEHAND_MAX_STROKE_LEN=2400; FREEHAND_MAX_TOTAL_LEN=8000
_PATH_TOKEN_RE=re.compile(r'([MLCQAZmlcqaz])|(-?\d*\.?\d+(?:e[-+]?\d+)?)')

def _freehand_path_length(d):
    """Mirror of the browser's freehandPathLength: only M L C Q A Z
    commands, every coordinate inside the sketch box, sane estimated
    length. Returns the estimated length, or None when malformed."""
    if not isinstance(d,str) or not (2<=len(d)<=700): return None
    tokens=[]; last=0
    for m in _PATH_TOKEN_RE.finditer(d):
        gap=d[last:m.start()]
        if gap.strip(' \t\r\n,'): return None
        tokens.append(m.group(1) if m.group(1) is not None else float(m.group(2)))
        last=m.end()
    if d[last:].strip(' \t\r\n,'): return None
    if not tokens: return None
    i=0; cx=cy=sx=sy=0.0; length=0.0; started=False
    def num():
        nonlocal i
        if i>=len(tokens) or isinstance(tokens[i],str): return None
        v=tokens[i]; i+=1; return v
    def in_box(x,y): return 0<=x<=FREEHAND_W and 0<=y<=FREEHAND_H
    while i<len(tokens):
        cmd=tokens[i]
        if not isinstance(cmd,str): return None
        i+=1
        rel=cmd.islower(); up=cmd.upper()
        if up=='Z':
            if not started: return None
            length+=((sx-cx)**2+(sy-cy)**2)**0.5; cx,cy=sx,sy; continue
        if up!='M' and not started: return None
        first=True
        while i<len(tokens) and not isinstance(tokens[i],str):
            if up in ('M','L'):
                x=num(); y=num()
                if x is None or y is None: return None
                ax,ay=(cx+x,cy+y) if rel else (x,y)
                if not in_box(ax,ay): return None
                if up=='M' and first: sx,sy=ax,ay; started=True
                else: length+=((ax-cx)**2+(ay-cy)**2)**0.5
                cx,cy=ax,ay
            elif up=='C':
                pts=[num() for _ in range(6)]
                if any(v is None for v in pts): return None
                ab=[v+(cy if k%2 else cx) if rel else v for k,v in enumerate(pts)]
                if any(not in_box(ab[k],ab[k+1]) for k in (0,2,4)): return None
                length+=((ab[4]-cx)**2+(ab[5]-cy)**2)**0.5; cx,cy=ab[4],ab[5]
            elif up=='Q':
                pts=[num() for _ in range(4)]
                if any(v is None for v in pts): return None
                ab=[v+(cy if k%2 else cx) if rel else v for k,v in enumerate(pts)]
                if any(not in_box(ab[k],ab[k+1]) for k in (0,2)): return None
                length+=((ab[2]-cx)**2+(ab[3]-cy)**2)**0.5; cx,cy=ab[2],ab[3]
            elif up=='A':
                pts=[num() for _ in range(7)]
                if any(v is None for v in pts): return None
                rx,ry,_,laf,swf,x,y=pts
                if not (0<rx<=FREEHAND_W and 0<ry<=FREEHAND_H): return None
                if laf not in (0,1) or swf not in (0,1): return None
                ax,ay=(cx+x,cy+y) if rel else (x,y)
                if not in_box(ax,ay): return None
                length+=((ax-cx)**2+(ay-cy)**2)**0.5; cx,cy=ax,ay
            else:
                return None
            first=False
    return length if started else None
_FLOW_ID_RE=re.compile(r'^[A-Za-z][A-Za-z0-9_-]{0,19}$')

def _flow_layers(nodes,edges):
    """Mirror of the browser flow gate: connected, acyclic, layered
    by longest path, at most five layers and three parts per layer.
    Returns the layers, or None when the slip cannot be laid out."""
    ids=[n['id'] for n in nodes]
    if len(ids)!=len(set(ids)): return None
    by_id={n['id']:n for n in nodes}
    pairs=set(); outgoing={i:[] for i in ids}; neighbours={i:set() for i in ids}
    for e in edges:
        if e['from'] not in by_id or e['to'] not in by_id or e['from']==e['to']: return None
        pair=(e['from'],e['to'])
        if pair in pairs: return None
        pairs.add(pair); outgoing[e['from']].append(e)
        neighbours[e['from']].add(e['to']); neighbours[e['to']].add(e['from'])
    for n in nodes:
        if not neighbours[n['id']]: return None
        out=outgoing[n['id']]
        if n.get('shape','box')=='diamond':
            labels=[(e.get('label') or '').strip().lower() for e in out]
            if len(out)!=2 or any(not x for x in labels) or len(set(labels))!=2: return None
        elif len(out)>3: return None
    seen={ids[0]}; stack=[ids[0]]
    while stack:
        cur=stack.pop()
        for nxt in neighbours[cur]:
            if nxt not in seen: seen.add(nxt); stack.append(nxt)
    if len(seen)!=len(ids): return None
    indegree={i:0 for i in ids}; layer={i:0 for i in ids}
    for e in edges: indegree[e['to']]+=1
    queue=[i for i in ids if indegree[i]==0]; done=0
    while queue:
        cur=queue.pop(0); done+=1
        for e in outgoing[cur]:
            layer[e['to']]=max(layer[e['to']],layer[cur]+1)
            indegree[e['to']]-=1
            if indegree[e['to']]==0: queue.append(e['to'])
    if done!=len(ids): return None
    layers=[[] for _ in range(max(layer.values())+1)]
    for n in nodes: layers[layer[n['id']]].append(n['id'])
    if len(layers)>5 or max(len(x) for x in layers)>3: return None
    return layers

_SMILES_OK=re.compile(r'^[A-Za-z0-9\[\]()\\/=#+@\-\.%%:]+$')
_FIG_TEXT_BAD=re.compile(r'[<>{}$\\]')

def _fig_label(v,limit=40):
    val=_s(v)
    if not val or len(val)>limit or _FIG_TEXT_BAD.search(val) or _CITE_RE.search(val): return None
    return val

def _fig_num(v,lo,hi):
    if isinstance(v,bool) or not isinstance(v,(int,float)): return None
    if v<lo or v>hi: return None
    return v

def _fig_point(v):
    if not isinstance(v,(list,tuple)) or len(v)!=2: return None
    x=_fig_num(v[0],-40,40); y=_fig_num(v[1],-40,40)
    if x is None or y is None: return None
    return [x,y]

def _circuit_connected(elements):
    """The browser's connectivity gate, mirrored: every node degree
    >= 2 (an earth terminal excepted) and one connected network."""
    deg={}; adj={}
    def key(p): return f"{p[0]},{p[1]}"
    def link(p,q):
        deg[key(p)]=deg.get(key(p),0)+1
        adj.setdefault(key(p),set()).add(key(q))
    for e in elements:
        link(e['a'],e['b']); link(e['b'],e['a'])
    earth={key(e['b']) for e in elements if e['kind']=='ground'}
    for k,d in deg.items():
        if d<2 and k not in earth: return False
    nodes=list(adj)
    if not nodes: return False
    seen={nodes[0]}; stack=[nodes[0]]
    while stack:
        n=stack.pop()
        for m in adj.get(n,()):
            if m not in seen: seen.add(m); stack.append(m)
    return len(seen)==len(nodes)

def _clean_figure(raw,line_ids):
    if not isinstance(raw,dict): return None
    kind=_s(raw.get('kind'))
    if kind not in FIGURE_KINDS: return None
    if kind in WALK_UNDRAWABLE_KINDS: return None
    out={'kind':kind}
    cap=_fig_label(raw.get('caption'))
    if cap: out['caption']=cap
    if kind=='chem-structure':
        smi=_s(raw.get('smiles'))
        if not smi or len(smi)>300 or not _SMILES_OK.match(smi): return None
        out['smiles']=smi
        for f in ('heavyAtoms','rings','stereoCentres'):
            v=raw.get(f)
            if v is not None:
                if isinstance(v,bool) or not isinstance(v,int) or v<0 or v>200: return None
                out[f]=v
    elif kind=='chem-reaction':
        rxn=_s(raw.get('reaction'))
        if not rxn or len(rxn)>500 or '>>' not in rxn: return None
        out['reaction']=rxn
    elif kind=='mechanism':
        frags=raw.get('fragments'); arrows=raw.get('arrows')
        if not isinstance(frags,list) or not (1<=len(frags)<=4): return None
        frags=[_s(f) for f in frags]
        if any((not f) or len(f)>200 or not _SMILES_OK.match(f) for f in frags): return None
        if not isinstance(arrows,list) or not (1<=len(arrows)<=6): return None
        clean_arrows=[]
        for a in arrows:
            if not isinstance(a,dict): return None
            ca={}
            for end in ('from','to'):
                r=a.get(end)
                if not isinstance(r,dict): return None
                frag=r.get('fragment')
                if isinstance(frag,bool) or not isinstance(frag,int) or not (0<=frag<len(frags)): return None
                cr={'fragment':frag}
                if isinstance(r.get('atom'),int) and not isinstance(r.get('atom'),bool): cr['atom']=r['atom']
                elif isinstance(r.get('element'),str) and re.fullmatch(r'[A-Z][a-z]?',r['element']): cr['element']=r['element']
                elif isinstance(r.get('bond'),list) and len(r['bond'])==2 and all(isinstance(x,int) and not isinstance(x,bool) for x in r['bond']): cr['bond']=r['bond']
                else: return None
                ca[end]=cr
            clean_arrows.append(ca)
        out['fragments']=frags; out['arrows']=clean_arrows
        labs=raw.get('labels')
        if isinstance(labs,list):
            labs=[_fig_label(x) for x in labs[:len(frags)]]
            if all(labs): out['labels']=labs
    elif kind in ('lens','mirror','silvered-lens'):
        f=_fig_num(raw.get('f'),0.01,1000); u=_fig_num(raw.get('objectDistance'),0.01,1000)
        if f is None or u is None: return None
        out['f']=f; out['objectDistance']=u
        h=_fig_num(raw.get('objectHeight'),0.01,100)
        if h is not None: out['objectHeight']=h
        if kind=='mirror' and raw.get('convex') is True: out['convex']=True
    elif kind=='incline':
        ang=_fig_num(raw.get('angle'),0.01,89.99)
        if ang is None: return None
        out['angle']=ang
        lab=_fig_label(raw.get('blockLabel'))
        if lab: out['blockLabel']=lab
        if raw.get('hangingMass') is True: out['hangingMass']=True
        if raw.get('friction') is True: out['friction']=True
        forces=raw.get('forces')
        if isinstance(forces,list):
            forces=[f for f in forces if f in FIGURE_FORCES][:5]
            if forces: out['forces']=forces
    elif kind=='rolling':
        if raw.get('angle') is not None:
            ang=_fig_num(raw.get('angle'),0,60)
            if ang is None: return None
            out['angle']=ang
        if raw.get('body') is not None:
            if raw.get('body') not in ('ring','disc','sphere'): return None
            out['body']=raw['body']
        lab=_fig_label(raw.get('bodyLabel'))
        if raw.get('bodyLabel') is not None and not lab: return None
        if lab: out['bodyLabel']=lab
        for f in ('direction','frictionDir'):
            if raw.get(f) is not None:
                if raw.get(f) not in ('forward','backward'): return None
                out[f]=raw[f]
        forces=raw.get('forces')
        if forces is not None:
            if not isinstance(forces,list) or len(forces)>3 or len(set(forces))!=len(forces) or any(f not in FIGURE_ROLLING_FORCES for f in forces): return None
            out['forces']=forces
        wanted=out.get('forces') or (['weight','normal','friction'] if out.get('frictionDir') else ['weight','normal'])
        if 'friction' in wanted and not out.get('frictionDir'): return None
        for f in ('showVelocity','showOmega'):
            if raw.get(f) is not None:
                if not isinstance(raw.get(f),bool): return None
                out[f]=raw[f]
    elif kind=='freehand':
        strokes=raw.get('strokes')
        if not isinstance(strokes,list) or not (1<=len(strokes)<=FREEHAND_MAX_STROKES): return None
        clean=[]; total=0.0
        for s in strokes:
            if not isinstance(s,dict) or any(k not in ('d','tone','width') for k in s): return None
            length=_freehand_path_length(s.get('d'))
            if length is None or length>FREEHAND_MAX_STROKE_LEN: return None
            total+=length
            if total>FREEHAND_MAX_TOTAL_LEN: return None
            entry={'d':s['d']}
            if s.get('tone') is not None:
                if not isinstance(s.get('tone'),str) or not re.fullmatch(r'[a-z-]{1,20}',s['tone']): return None
                entry['tone']=s['tone']
            if s.get('width') is not None:
                w=_fig_num(s.get('width'),0.5,8)
                if w is None: return None
                entry['width']=w
            clean.append(entry)
        out['strokes']=clean
        labels=raw.get('labels')
        if labels is not None:
            if not isinstance(labels,list) or len(labels)>8: return None
            clean_labels=[]
            for l in labels:
                if not isinstance(l,dict) or any(k not in ('text','at','size') for k in l): return None
                text=_fig_label(l.get('text'))
                at=l.get('at')
                if not text or not isinstance(at,(list,tuple)) or len(at)!=2: return None
                x=_fig_num(at[0],0,FREEHAND_W); y=_fig_num(at[1],0,FREEHAND_H)
                if x is None or y is None: return None
                entry={'text':text,'at':[x,y]}
                if l.get('size') is not None:
                    size=_fig_num(l.get('size'),8,40)
                    if size is None: return None
                    entry['size']=size
                clean_labels.append(entry)
            out['labels']=clean_labels
    elif kind=='flow':
        nodes=raw.get('nodes'); edges=raw.get('edges')
        if not isinstance(nodes,list) or not (2<=len(nodes)<=10): return None
        if not isinstance(edges,list) or not (1<=len(edges)<=14): return None
        clean_nodes=[]
        for n in nodes:
            if not isinstance(n,dict) or any(k not in ('id','label','shape') for k in n): return None
            nid=_s(n.get('id')); label=_fig_label(n.get('label'),30)
            if not nid or not _FLOW_ID_RE.fullmatch(nid) or not label: return None
            entry={'id':nid,'label':label}
            if n.get('shape') is not None:
                if n.get('shape') not in FIGURE_FLOW_SHAPES: return None
                entry['shape']=n['shape']
            clean_nodes.append(entry)
        clean_edges=[]
        for e in edges:
            if not isinstance(e,dict) or any(k not in ('from','to','label') for k in e): return None
            frm=_s(e.get('from')); to=_s(e.get('to'))
            if not frm or not to: return None
            entry={'from':frm,'to':to}
            if e.get('label') is not None:
                label=_fig_label(e.get('label'),24)
                if not label: return None
                entry['label']=label
            clean_edges.append(entry)
        if _flow_layers(clean_nodes,clean_edges) is None: return None
        if raw.get('direction') is not None:
            if raw.get('direction') not in ('right','down'): return None
            out['direction']=raw['direction']
        out['nodes']=clean_nodes; out['edges']=clean_edges
    elif kind=='circuit':
        elements=raw.get('elements')
        if not isinstance(elements,list) or not (1<=len(elements)<=40): return None
        clean=[]
        for e in elements:
            if not isinstance(e,dict): return None
            pk=_s(e.get('kind'))
            if pk not in FIGURE_CIRCUIT_PARTS: return None
            a=_fig_point(e.get('a')); b=_fig_point(e.get('b'))
            if a is None or b is None or a==b: return None
            ce={'kind':pk,'a':a,'b':b}
            lab=_fig_label(e.get('label'))
            if lab: ce['label']=lab
            clean.append(ce)
        if not _circuit_connected(clean): return None
        out['elements']=clean
    elif kind=='fischer':
        top=_fig_label(raw.get('top')); bottom=_fig_label(raw.get('bottom'))
        centres=raw.get('centres')
        if not top or not bottom or not isinstance(centres,list) or not (1<=len(centres)<=6): return None
        cc=[]
        for c in centres:
            if not isinstance(c,dict): return None
            left=_fig_label(c.get('left')); right=_fig_label(c.get('right'))
            if not left or not right: return None
            entry={'left':left,'right':right}
            tag=_fig_label(c.get('tag'))
            if tag: entry['tag']=tag
            cc.append(entry)
        out['top']=top; out['bottom']=bottom; out['centres']=cc
    elif kind=='newman':
        for side in ('front','back'):
            groups=raw.get(side)
            if not isinstance(groups,list) or len(groups)!=3: return None
            cg=[]
            for g in groups:
                if not isinstance(g,dict): return None
                lab=_fig_label(g.get('label')); ang=_fig_num(g.get('angle'),-360,720)
                if not lab or ang is None: return None
                cg.append({'label':lab,'angle':ang})
            out[side]=cg
    elif kind=='plot':
        x0=_fig_num(raw.get('xMin'),-10000,10000); x1=_fig_num(raw.get('xMax'),-10000,10000)
        if x0 is None or x1 is None or x0>=x1: return None
        out['xMin']=x0; out['xMax']=x1
        expr=_s(raw.get('expression'))
        if expr:
            if len(expr)>120 or re.search(r'[^A-Za-z0-9+\-*/^()., ]',expr): return None
            out['expression']=expr
        conic=raw.get('conic')
        if isinstance(conic,dict) and conic.get('type') in ('ellipse','circle','parabola','hyperbola'):
            a=_fig_num(conic.get('a'),0.01,10000)
            if a is not None:
                cc={'type':conic['type'],'a':a}
                b=_fig_num(conic.get('b'),0.01,10000)
                if b is not None: cc['b']=b
                out['conic']=cc
        for f in ('breaks','asymptotes'):
            vals=raw.get(f)
            if isinstance(vals,list):
                vals=[_fig_num(v,-10000,10000) for v in vals[:8]]
                vals=[v for v in vals if v is not None]
                if vals: out[f]=vals
        for f in ('yMin','yMax'):
            v=_fig_num(raw.get(f),-100000,100000)
            if v is not None: out[f]=v
        for f in ('xlabel','ylabel'):
            lab=_fig_label(raw.get(f))
            if lab: out[f]=lab
        pts=raw.get('points')
        if isinstance(pts,list):
            cp=[]
            for p in pts[:12]:
                if not isinstance(p,dict): continue
                px=_fig_num(p.get('x'),-10000,10000); py=_fig_num(p.get('y'),-10000,10000)
                if px is None or py is None: continue
                entry={'x':px,'y':py}
                lab=_fig_label(p.get('label'))
                if lab: entry['label']=lab
                if p.get('open') is True: entry['open']=True
                cp.append(entry)
            if cp: out['points']=cp
        if 'expression' not in out and 'conic' not in out and 'points' not in out: return None
    # Walk scheduling fields: which line it starts on, which of the
    # drawing's groups appear here, and whether it opens a new picture.
    lid=_s(raw.get('line'))
    if lid and lid in line_ids: out['line']=lid
    groups=FIGURE_GROUPS.get(kind)
    if groups and isinstance(raw.get('show'),list):
        show=[g for g in raw['show'] if g in groups]
        if kind=='circuit':
            show=[g for g in raw['show'] if g=='junctions' or (isinstance(g,str) and re.fullmatch(r'el\d+',g) and int(g[2:])<len(out.get('elements',[])))]
        if show: out['show']=show
    elif kind=='circuit' and isinstance(raw.get('show'),list):
        show=[g for g in raw['show'] if g=='junctions' or (isinstance(g,str) and re.fullmatch(r'el\d+',g) and int(g[2:])<len(out.get('elements',[])))]
        if show: out['show']=show
    if raw.get('new') is True: out['new']=True
    return out

def _figure_drop(raw):
    """Why a figure the model asked for did not survive cleaning, in
    the terms _violations reports back to the model. The drop itself
    is silent on the student's screen; the complaint is not."""
    kind=raw.get('kind') if isinstance(raw,dict) else None
    if not isinstance(kind,str) or kind not in FIGURE_KINDS:
        return {'kind':kind if isinstance(kind,str) else 'unknown','why':'unknown figure kind'}
    if kind in WALK_UNDRAWABLE_KINDS:
        return {'kind':kind,'why':'not drawable in a walk'}
    return {'kind':kind,'why':'failed its drawing check'}

def _clean_steps(raw,diagrams,line_seen=None,drops=None):
    out=[]; cited=[]; seen=set(); gate_seen=set(); index=_diagram_index(diagrams)
    if line_seen is None: line_seen=set()
    for i,x in enumerate(raw[:MAX_STEPS] if isinstance(raw,list) else []):
        if not isinstance(x,dict): continue
        sid=_unique_id(_s(x.get('id')) or f's{i+1}',seen)
        lines,refs=_clean_lines(x.get('lines'),sid,line_seen)
        if not lines: continue
        step={'id':sid,'lines':lines}
        for field in ('title','titleHi'):
            val=_s(x.get(field))
            if val: step[field]=val
        fig=_pick_diagram(x.get('diagram'),index)
        if fig: step['diagram']=fig
        stuck=_clean_stuck(x.get('stuck'),[z['id'] for z in lines])
        if stuck: step['stuck']=stuck
        gate=_clean_gate(x.get('gate'),sid,gate_seen)
        if gate: step['gate']=gate
        fspec=_clean_figure(x.get('figure'),[z['id'] for z in lines])
        if fspec: step['figure']=fspec
        elif x.get('figure') is not None and drops is not None:
            drop=_figure_drop(x.get('figure')); drop['where']=sid; drops.append(drop)
        out.append(step); cited.extend(refs)
    # validate referBackLineId against ALL line ids across all steps
    all_ids={line['id'] for step in out for line in step['lines']}
    for step in out:
        for line in step['lines']:
            if line.get('referBackLineId') not in all_ids:
                line.pop('referBackLineId',None)
    return out,cited

def _clean_reading(raw,diagrams,line_seen=None,drops=None):
    """The reading section: lines the teacher writes while reading the
    question aloud — the given data extracted, the find target, and a
    diagram explanation when a real diagram exists. Cleaned with the
    same honesty rules as step lines (a diagram is only ever a real
    notes page). Reading lines share the walk's line-id set: the player
    writes them as ordinary board lines, so an id must not repeat a
    step line's."""
    if not isinstance(raw,dict): return None
    lines,cited=_clean_lines(raw.get('lines'),'r',line_seen)
    if not lines: return None
    out={'lines':lines}
    fig=_pick_diagram(raw.get('diagram'),_diagram_index(diagrams))
    if fig: out['diagram']=fig
    fspec=_clean_figure(raw.get('figure'),[z['id'] for z in lines])
    if fspec: out['figure']=fspec
    elif raw.get('figure') is not None and drops is not None:
        drop=_figure_drop(raw.get('figure')); drop['where']='reading'; drops.append(drop)
    return out

def _evidence(cited,passages):
    real=[]
    for p in passages:
        try: pair=(str(p['file']),int(p['page']))
        except (KeyError,TypeError,ValueError): continue
        if pair not in real: real.append(pair)
    chosen=[]
    for pair in cited:
        if pair in real and pair not in chosen: chosen.append(pair)
    if not chosen: chosen=real[:6]
    return [{'file':f,'page':p} for f,p in chosen]

def normalise_walk(raw,question,passages,diagrams,walk_id,attempt=None):
    data=raw if isinstance(raw,dict) else {}
    # One line-id set for the whole walk: a reading line and a step line
    # (or two step lines) must never share an id — the player and the
    # lesson use ids as keys, and a repeat conflates two different lines.
    line_seen=set()
    figure_drops=[]
    steps,cited=_clean_steps(data.get('steps'),diagrams,line_seen,figure_drops)
    if not steps: raise ValueError('no usable steps')
    evidence=_evidence(cited,passages)
    keypoints=[k for k in (_strip_cites(k) for k in _sl(data.get('keyPoints'),8)) if k]
    insight=_strip_cites(_s(data.get('insight'))) or ''
    opening={}
    raw_open=data.get('opening') if isinstance(data.get('opening'),dict) else {}
    for field in ('intro','introHi'):
        val=_s(raw_open.get(field))
        if val: val=_strip_cites(val)
        if val: opening[field]=val
    safe=_attempt(attempt); echo=_attempt_echo(safe)
    if echo: opening['attemptEcho']=echo; opening['attempt']=safe
    raw_notes=data.get('notes') if isinstance(data.get('notes'),dict) else {}
    notes={'evidence':evidence,'keyPoints':_sl(raw_notes.get('keyPoints'),8) or keypoints or ([insight] if insight else [])}
    for field in ('answer','method','keyFormula'):
        val=_s(raw_notes.get(field))
        if val: notes[field]=val
    walk={'schemaVersion':2,'walkId':walk_id,'question':question,'opening':opening,'steps':steps,
          'concepts':_clean_concepts(data.get('concepts'),steps),
          'keyPoints':keypoints,'insight':insight,'evidence':evidence,'notes':notes,
          'ending':{'confidencePrompt':'How sure are you now?'}}
    reading=_clean_reading(data.get('reading'),diagrams,line_seen,figure_drops)
    if reading: walk['reading']=reading
    if _s(data.get('insightHi')): walk['insightHi']=_s(data['insightHi'])
    if _sl(data.get('keyPointsHi'),8): walk['keyPointsHi']=_sl(data['keyPointsHi'],8)
    ending=data.get('ending') if isinstance(data.get('ending'),dict) else {}
    if _s(ending.get('confidencePrompt')): walk['ending']['confidencePrompt']=_s(ending['confidencePrompt'])
    if _s(ending.get('nextQuestion')): walk['ending']['nextQuestion']=_s(ending['nextQuestion'])
    alts=[]
    for x in (data.get('alternateSolutions') if isinstance(data.get('alternateSolutions'),list) else []):
        if isinstance(x,dict) and _s(x.get('label')):
            alt={'id':_s(x.get('id')) or f'alt-{len(alts)+1}','label':_s(x['label'])}
            # An alternate the player can actually open carries its own
            # steps (cleaned like the main walk's); a label alone stays a
            # label — the chooser offers only alternates with steps.
            alt_steps,_=_clean_steps(x.get('steps'),diagrams,None,figure_drops)
            if alt_steps: alt['steps']=alt_steps
            alts.append(alt)
    if alts: walk['alternateSolutions']=alts[:3]
    if figure_drops: walk['_figureDrops']=figure_drops
    return walk

# Generation budgets derive from the ACTIVE model's own limits
# (jeeguru.llm.limits): a chunk capped at a fixed 1800 tokens came back
# EMPTY on meta/muse-ember-1.1:free (the budget was spent on hidden
# reasoning before any walk JSON existed), and the fixed 8000/12000/
# 16384 scale that replaced it was still OUR number, not the model's.
# Now every walk call — chunked, full, diet retry — takes the model's
# own maximum output (or the window minus the call's input). A cap is
# a ceiling, not a target — a model that finishes early stops.
def walk_full_tokens(cfg, messages=None):
    from .llm import limits
    return limits.output_cap(cfg, messages)


def walk_retry_tokens(cfg, messages=None):
    from .llm import limits
    return limits.output_cap(cfg, messages)


def walk_chunk1_tokens(cfg, messages=None):
    from .llm import limits
    return limits.output_cap(cfg, messages)


def walk_chunk2_tokens(cfg, messages=None):
    from .llm import limits
    return limits.output_cap(cfg, messages)


def _walk_tokens(cfg):
    return walk_full_tokens(cfg)


def _retry_walk_tokens(cfg):
    return walk_retry_tokens(cfg)

def _walk_llm_cfg(cfg, deadline=None):
    """Bounded provider budget for the walk path only (B); the answer path never sees these keys.
    One streaming attempt per call, no non-streaming fallback, ~10 s connect + 85 s read.
    First-event budget is 45 s, not the chat path's 15: the walk prompt is
    the largest call we make and the teacher model reasons before its
    first token (measured ~12 s to first data on a healthy lane, with
    wide variance) — a 20 s budget killed healthy generations."""
    out=dict(cfg or {})
    def _n(key,default):
        try: return int(out.get(key) or default)
        except (TypeError,ValueError): return default
    out['llm_retries']=_n('llm_walk_retries',0)
    out['llm_no_complete_fallback']=True
    out['llm_read_timeout']=_n('llm_walk_read_timeout',85)
    out['llm_first_event_timeout']=_n('llm_walk_first_event_timeout',60)
    # Walk is structured rewriting of an answer already given: low
    # reasoning effort, or the heavy-reasoner lane spends the whole
    # budget thinking and the student gets Teacher unavailable
    # (cloud proof 2026-12-12, twice at 60 s+).
    out.setdefault('llm_effort','low')
    if deadline is not None:
        # Hard total cap (2026-12-12 silent-vanish fix): read/first-event
        # are idle timeouts, so a slow-drip stream could pass the
        # client's 180 s abort and Vercel's 300 s kill with no walk and
        # no error. Every call now carries the time left in the total
        # budget as a TOTAL stream deadline the provider enforces.
        remaining=max(10,int(deadline-_clock()))
        out['llm_total_timeout']=remaining
        out['llm_read_timeout']=min(out['llm_read_timeout'],remaining)
        out['llm_first_event_timeout']=min(out['llm_first_event_timeout'],remaining)
    return out

# P4: total budget across attempts. Vercel maxDuration is 300 s; one attempt can take
# connect 30 s + first-event 20 s + streaming with 85 s idle reads, so the retry may
# only START within the first 150 s, leaving room for one attempt before the cut.
WALK_TOTAL_BUDGET=240
_clock=time.monotonic

def _walk_total_budget(cfg):
    try: return float(cfg.get('llm_walk_total_budget') or WALK_TOTAL_BUDGET)
    except (TypeError,ValueError): return float(WALK_TOTAL_BUDGET)

# (passage_limit, passage_chars, answer_chars): the full attempt, then the reduced retry (A).
WALK_PLANS=((8,800,4500),(4,500,3000))
MIN_SALVAGE_STEPS=2

class _Unreadable(ValueError): pass
class _TooFewSteps(ValueError): pass

def _finish_walk(parsed,question,passages,diagrams,walk_id,attempt):
    """Salvage (C): MIN_SALVAGE_STEPS usable steps is a walk, flagged truncated when fewer than promised."""
    try: walk=normalise_walk(parsed,question,passages,diagrams,walk_id,attempt)
    except ValueError: raise _TooFewSteps('no usable steps')
    if len(walk['steps'])<MIN_SALVAGE_STEPS: raise _TooFewSteps('fewer than 2 usable steps')
    try: promised=int(parsed.get('totalSteps'))
    except (AttributeError,TypeError,ValueError): promised=None
    if promised and promised>len(walk['steps']):
        walk['truncated']=True; walk['expectedSteps']=promised
        walk['truncatedMessage']='The walk stopped before the last step was written.'
    return walk

def _walk_complete(llm,messages,cfg,max_tokens,deadline=None):
    """One walk generation call, resolved exactly like the ask path: a
    browser-supplied (BYO) config in cfg['_byo'] wins outright — a manager
    holding only the student's provider, given the walk's own timeout
    budgets — otherwise the server lane through llm.complete. Before this,
    the walk always took the server lane, so a student whose own model had
    just answered the question still got a flat refusal whenever the server
    lane was down or out of quota."""
    wcfg=_walk_llm_cfg(cfg,deadline)
    if cfg.get('_byo'):
        from .llm import byo
        mgr=byo.manager(cfg['_byo'],wcfg)
        return mgr.complete(messages,temperature=0.1,max_tokens=max_tokens)
    try: return llm.complete(messages,cfg=wcfg,max_tokens=max_tokens)
    finally:
        # llm_manager(cfg) caches the walk-bounded manager as the singleton; drop it so
        # cfg-less callers rebuild from config instead of inheriting the walk budget.
        reset=getattr(llm,'reset_manager',None)
        if reset: reset()

def _required_gates(n_steps):
    """The gate quota (walk study §3c): at least ceil(steps/3) your-turn
    gates, never fewer than 2. Check-ins never count."""
    return max(2,-(-int(n_steps)//3))

_EQ_TOKEN_RE=re.compile(r'\\[a-zA-Z]+|[A-Za-z]|\d+(?:\.\d+)?|[^\sA-Za-z0-9\\]')

def _eq_tokens(tex):
    """An equation as a symbol-token list for comparison: braces and
    spacing commands dropped, so I_c and I_{c} compare equal, while an
    inserted or missing symbol (the fR = I_c m α garble, where the
    answer's equation is fR = I_c α) shows up as a one-token difference."""
    s=str(tex or '')
    for cmd in ('\\left','\\right','\\displaystyle','\\,','\\;','\\:','\\ ','~'):
        s=s.replace(cmd,' ')
    return [t for t in _EQ_TOKEN_RE.findall(s) if t not in ('{','}')]

def _answer_equations(answer,walk):
    eqs=[]
    for span in re.findall(r'\$([^$]{3,120})\$',str(answer or '')):
        if '=' in span: eqs.append(span)
    key=((walk.get('notes') or {}).get('keyFormula') or '')
    if key and '=' in key: eqs.append(key)
    return eqs

def _one_token_off(walk_tokens,answer_tokens):
    """True when the two token lists are identical except for exactly
    one inserted (or missing) token — a near-copy of a real equation
    with one symbol garbled, not a genuinely different derived line."""
    if abs(len(walk_tokens)-len(answer_tokens))!=1: return False
    longer,shorter=(walk_tokens,answer_tokens) if len(walk_tokens)>len(answer_tokens) else (answer_tokens,walk_tokens)
    return any(longer[:i]+longer[i+1:]==shorter for i in range(len(longer)))

def _violations(walk,answer=None):
    """Why this walk may not be shown yet, in the model's own complaint
    language. Empty list = the walk keeps its guarantees: enough
    your-turn choice questions (one early), a reading section that
    writes the givens and the find target on the board, statement-style
    board text (no "::"), balanced tex, detours within their word cap,
    no line promising a picture it does not carry, concept marks that
    group the steps, and no board equation that is a one-symbol garble
    of an equation in the supplied answer."""
    out=[]
    steps=walk.get('steps') or []
    yt=[i for i,s in enumerate(steps) if (s.get('gate') or {}).get('type')=='your-turn']
    need=_required_gates(len(steps))
    if len(yt)<need:
        out.append(f'it has {len(yt)} your-turn choice question(s); at least {need} are required for {len(steps)} steps')
    if yt and yt[0]>2:
        out.append('its first your-turn choice question is after step 3; one must be inside the first three steps')
    roles={line.get('role') for line in (walk.get('reading') or {}).get('lines',[])}
    if 'given' not in roles or 'find' not in roles:
        out.append('its reading section does not write both the given data (role given) and the find target (role find) on the board')
    # Statement style + tex sanity + picture honesty + detour size.
    has_picture=bool((walk.get('reading') or {}).get('diagram') or (walk.get('reading') or {}).get('figure'))
    # The figure ladder, enforced: any figure the model asked for
    # that cleaning dropped is a generation defect, not a silent
    # words-only walk — the model must re-ask with a drawable form.
    for drop in walk.get('_figureDrops') or []:
        where=drop.get('where') or 'a section'
        kind=drop.get('kind') or 'unknown'
        if drop.get('why')=='not drawable in a walk':
            out.append(f'the figure in {where} uses kind "{kind}", which the walk board cannot draw — use chem-structure for a molecule, a flow slip for a chain or process, a freehand sketch for an irregular shape, or carry it in words (figure ladder)')
        elif drop.get('why')=='unknown figure kind':
            out.append(f'the figure in {where} uses unknown kind "{kind}" — use one of the kinds in rule FG3, a valid freehand sketch, or carry the visual in words (figure ladder)')
        else:
            out.append(f'the figure in {where} (kind "{kind}") failed its drawing check and was dropped — fix the spec, replace it with a valid freehand sketch, or rewrite the lines so no picture is promised (figure ladder)')
    all_lines=[(None,line) for line in (walk.get('reading') or {}).get('lines',[])]
    for step in steps:
        all_lines.extend((step,line) for line in step.get('lines',[]))
    for step,line in all_lines:
        text=line.get('text') or ''
        tex=line.get('tex') or ''
        if '::' in text or '::' in tex:
            out.append(f'line {line.get("id")} contains "::" — board text is statement style and never carries a label colon (rule B6)')
        if tex and tex.replace('\\{','').replace('\\}','').count('{')!=tex.replace('\\{','').replace('\\}','').count('}'):
            out.append(f'line {line.get("id")} has unbalanced braces in its tex — the formula cannot be typeset')
        if step is not None:
            for why in agent_notes.spoken_violations(line.get('narration') or '', text):
                out.append(f'line {line.get("id")} {why} (agent notes: two layers, point then name)')
        names_picture=re.search(r'\b(diagram|figure)\b',text+' '+(line.get('narration') or ''),re.I)
        step_picture=bool(step and (step.get('diagram') or step.get('figure')))
        if names_picture and not has_picture and not step_picture:
            out.append(f'line {line.get("id")} names a diagram or figure but no step carries one — attach a real diagram or a figure spec, or rewrite the line without promising a picture (rule B7)')
    for step in steps:
        if '::' in (step.get('title') or ''):
            out.append(f'step {step.get("id")} has "::" in its title (rule B6)')
        gate=step.get('gate') or {}
        for field in ('prompt','hint','wrongExplanation','correctExplanation'):
            if '::' in (gate.get(field) or ''):
                out.append(f'the gate in step {step.get("id")} contains "::" in its {field} (rule B6)')
        for opt in gate.get('options') or []:
            if '::' in opt:
                out.append(f'a gate option in step {step.get("id")} contains "::" (rule B6)')
        stuck=step.get('stuck') or {}
        body=stuck.get('body') or ''
        if '::' in (stuck.get('title') or '') or '::' in body:
            out.append(f'the detour in step {step.get("id")} contains "::" (rule B6)')
        if body and len(body.split())>90:
            out.append(f'the detour in step {step.get("id")} runs to {len(body.split())} words; a detour body is at most 90 words in short lines (rule D2)')
    # Concept marks must group the steps, not mirror them — and must
    # exist: an empty list leaves seek/resume landing on raw step
    # starts, which is how a cached pre-concepts walk played.
    concepts=walk.get('concepts') or []
    if len(steps)>=4 and not 2<=len(concepts)<=6:
        out.append(f'it carries {len(concepts)} concept mark(s); concepts must group the steps into 2–6 ideas (rule K1)')
    if len(steps)>=4 and len(concepts)>=len(steps):
        out.append('its concepts mirror the steps one-for-one; concepts must group steps into 2–6 ideas (rule K1)')
    if steps and concepts and concepts[0].get('stepId')!=steps[0].get('id'):
        out.append('its first concept does not start at the first step (rule K1)')
    # Apparatus honesty (rules B7/FG4): a walk whose steps work a
    # rolling body or an incline must carry the drawn figure for it —
    # a notes-page image in the reading section is not the pen-drawn
    # apparatus, and words alone left the friction walk pictureless.
    # Step lines only: the reading section restates the question, so
    # naming the apparatus there is not working it on the board.
    apparatus=' '.join(
        [str(step.get('title') or '') for step in steps]
        +[str(line.get('text') or '')+' '+str(line.get('narration') or '')
          for step in steps for line in step.get('lines',[])])
    drawn=bool((walk.get('reading') or {}).get('figure')
               or any(step.get('figure') for step in steps))
    if not drawn and re.search(r'\b(rolling|rolls|inclined plane|incline|slope angle|on the slope|down the slope|up the slope)\b',apparatus,re.I):
        out.append('its steps work a rolling body or an incline but no step carries a drawn figure — attach the rolling or incline figure spec (rules B7/FG4), or rewrite the lines so no apparatus is worked')
    # Formula sanity against the supplied answer (rule B8).
    if answer:
        answer_eqs=[(span,_eq_tokens(span)) for span in _answer_equations(answer,walk)]
        answer_eqs=[(span,toks) for span,toks in answer_eqs if len(toks)>=4]
        if answer_eqs:
            for step,line in all_lines:
                tex=line.get('tex') or ''
                if '=' not in tex: continue
                toks=_eq_tokens(tex)
                if len(toks)<4: continue
                for span,atoks in answer_eqs:
                    if toks!=atoks and _one_token_off(toks,atoks):
                        out.append(f'line {line.get("id")} writes "{tex}" which differs from the supplied answer\'s "{span.strip()}" by one symbol — copy the answer\'s equation exactly (rule B8)')
                        break
    return out

def _norm_text(text):
    return re.sub(r'\s+',' ',re.sub(r'[^a-z0-9]+',' ',str(text or '').lower())).strip()

def _fallback_gate(steps,options,correct_text):
    """One deterministic your-turn gate built from the question's REAL
    options (the bank's, supplied with the request — never invented):
    the final check of the walk, hosted by the second step (the first
    when there is only one). False when the data cannot support it."""
    opts=[str(o).strip() for o in (options or []) if isinstance(o,str) and o.strip()][:5]
    if len(opts)<2 or not correct_text: return False
    target=_norm_text(correct_text)
    idx=next((i for i,o in enumerate(opts) if _norm_text(o)==target),None)
    if idx is None:
        idx=next((i for i,o in enumerate(opts) if target and (target in _norm_text(o) or _norm_text(o) in target)),None)
    if idx is None: return False
    host=steps[1] if len(steps)>1 else steps[0]
    if host.get('gate'): return False
    host['gate']={'id':host['id']+'-gate','type':'your-turn',
                  'prompt':'Final check — which of these is the correct answer to this question?',
                  'options':opts,'correctIndex':idx,
                  'correctExplanation':'That is the answer the solution reached.',
                  'wrongExplanation':'That does not match the answer the solution reached. Look at the last step once more.'}
    return True

def _fallback_reading(walk):
    """A reading section assembled from the question itself (supplied
    data, not invention): its clauses become the given lines, its last
    clause the find line. False when the question cannot support it."""
    text=re.sub(r'\s+',' ',str(walk.get('question') or '')).strip()
    clauses=[c.strip() for c in re.findall(r'[^.;?]+[.;?]?',text) if c.strip()]
    if len(clauses)<2: return False
    lines=[]
    for i,clause in enumerate(clauses[:-1][:4]):
        lines.append({'id':f'r-l{i+1}','role':'given','text':clause[:220],'narration':clause[:220]})
    lines.append({'id':f'r-l{len(lines)+1}','role':'find','text':clauses[-1][:220],'narration':clauses[-1][:220]})
    reading={'lines':lines}
    for step in walk.get('steps') or []:
        if step.get('diagram'): reading['diagram']=step['diagram']; break
    walk['reading']=reading
    return True

def _apply_fallbacks(walk,options,correct_text,answer=None):
    """The deterministic last resorts, in order. Returns the walk when
    the guarantees now hold, else None (the caller fails honestly)."""
    if not _violations(walk,answer): return walk
    steps=walk.get('steps') or []
    _fallback_gate(steps,options,correct_text)
    roles={line.get('role') for line in (walk.get('reading') or {}).get('lines',[])}
    if 'given' not in roles or 'find' not in roles: _fallback_reading(walk)
    return None if _violations(walk,answer) else walk

def _strip_walk_citations(w):
    """Serve-time citation strip over a whole walk payload. Walks
    generated before the generation cleaners learned to strip carry
    citation markers in their narration (the voice read a file name
    aloud); every cached walk reaches the student through
    _personalise, so stripping here means no cached walk keeps
    serving them. Board fields are stripped too — same rule, every
    surface."""
    def strip_line(line):
        if not isinstance(line,dict): return
        for field in ('text','textHi','narration','narrationHi'):
            if isinstance(line.get(field),str):
                val=_strip_cites(line[field])
                if val and field in ('narration','narrationHi'):
                    val=speech.pronounce_for_voice(val)
                if val: line[field]=val
                else: line.pop(field,None)
    def strip_gate(gate):
        if not isinstance(gate,dict): return
        for field in ('prompt','promptHi','hint','hintHi','wrongExplanation','wrongExplanationHi','correctExplanation','correctExplanationHi'):
            if isinstance(gate.get(field),str):
                val=_strip_cites(gate[field])
                if val and field in ('hint','hintHi','wrongExplanation','wrongExplanationHi','correctExplanation','correctExplanationHi'):
                    val=speech.pronounce_for_voice(val)
                if val: gate[field]=val
                else: gate.pop(field,None)
        for field in ('options','optionsHi'):
            if isinstance(gate.get(field),list):
                gate[field]=[o for o in (_strip_cites(o) if isinstance(o,str) else o for o in gate[field]) if o]
    def strip_step(step):
        if not isinstance(step,dict): return
        for line in step.get('lines') or []: strip_line(line)
        strip_gate(step.get('gate'))
        stuck=step.get('stuck')
        if isinstance(stuck,dict):
            for field in ('title','titleHi','body','bodyHi'):
                if isinstance(stuck.get(field),str):
                    val=_strip_cites(stuck[field])
                    if val: stuck[field]=val
    for field in ('intro','introHi'):
        if isinstance((w.get('opening') or {}).get(field),str):
            val=_strip_cites(w['opening'][field])
            if val: w['opening'][field]=val
            else: w['opening'].pop(field,None)
    for line in ((w.get('reading') or {}).get('lines') or []): strip_line(line)
    for step in w.get('steps') or []: strip_step(step)
    for alt in w.get('alternateSolutions') or []:
        for step in (alt.get('steps') or []): strip_step(step)
    for field in ('keyPoints','keyPointsHi'):
        if isinstance(w.get(field),list):
            w[field]=[k for k in (_strip_cites(k) if isinstance(k,str) else k for k in w[field]) if k]
    if isinstance(w.get('insight'),str): w['insight']=_strip_cites(w['insight']) or ''
    notes=w.get('notes')
    if isinstance(notes,dict) and isinstance(notes.get('keyPoints'),list):
        notes['keyPoints']=[k for k in (_strip_cites(k) if isinstance(k,str) else k for k in notes['keyPoints']) if k]
    return w

def _personalise(walk,attempt):
    """Serve-time attempt echo for a shared walk: the stored walk is
    attempt-free; the opening echo is recomputed for THIS student."""
    w=_strip_walk_citations(json.loads(json.dumps(walk)))
    w.pop('_figureDrops',None)
    # A cached walk from before concept marking serves with grouped
    # concepts backfilled, never an empty list (seek/resume land on
    # concept starts on every walk).
    steps=w.get('steps') or []
    if steps:
        w['concepts']=_clean_concepts(w.get('concepts'),steps)
    safe=_attempt(attempt); echo=_attempt_echo(safe)
    if echo: w['opening']['attemptEcho']=echo; w['opening']['attempt']=safe
    else:
        w['opening'].pop('attemptEcho',None); w['opening'].pop('attempt',None)
    return w

def _shared_get(key):
    try:
        import walk_cache
        hit=walk_cache.get(key)
        return hit if isinstance(hit,dict) and hit.get('steps') else None
    except Exception:
        return None

def _shared_put(key,walk):
    try:
        import walk_cache
        w=json.loads(json.dumps(walk))
        w['opening'].pop('attempt',None); w['opening'].pop('attemptEcho',None)
        walk_cache.put(key,w)
    except Exception:
        pass

def _walk_attempt(llm,question,answer,passages,diagrams,cfg,walk_id,attempt,student_context,plan,max_tokens,complaint=None,deadline=None):
    passage_limit,passage_chars,answer_chars=plan
    messages=build_walk_messages(question,answer,passages,diagrams,cfg,attempt,student_context,
                                 passage_limit=passage_limit,passage_chars=passage_chars,answer_chars=answer_chars,
                                 complaint=complaint)
    raw=_walk_complete(llm,messages,cfg,max_tokens,deadline)
    parsed=_loads(raw)
    if parsed is None: raise _Unreadable('unreadable walk output')
    return _finish_walk(parsed,question,passages,diagrams,walk_id,attempt)

def _generate_chunked(llm,question,answer,passages,diagrams,cfg,walk_id,attempt,student_context,complaint,on_stage,deadline=None):
    """Two-call generation (walk study §3a): part 1 is the board-ready
    chunk — opening, reading section, first steps with their gates —
    so the board can start; part 2 continues from part 1's own plan.
    A failed chunk retries alone on the diet plan instead of
    re-running a whole-lesson generation — unless the total walk budget
    is already spent (the P4 rule binds inside the strategy too)."""
    part1=None; steps1=[]; last=None
    for plan_no,plan in enumerate(WALK_PLANS):
        if deadline is not None and deadline-_clock()<15: break
        try:
            messages=build_walk_messages(question,answer,passages,diagrams,cfg,attempt,student_context,
                                         passage_limit=plan[0],passage_chars=plan[1],answer_chars=plan[2],
                                         system_prompt=WALK_CHUNK1_PROMPT,complaint=complaint)
            parsed=_loads(_walk_complete(llm,messages,cfg,walk_chunk1_tokens(cfg,messages),deadline))
            if parsed is None: raise _Unreadable('unreadable walk output')
            steps1,_=_clean_steps(parsed.get('steps'),diagrams)
            if not steps1: raise _TooFewSteps('part 1 produced no steps')
            part1=parsed; break
        except Exception as e:
            last=e
    if part1 is None: raise last
    if on_stage: on_stage('writing-question','Writing the question on the board…')
    plan_titles=_sl(part1.get('plan'),10)
    part2=None; last=None
    for plan_no,plan in enumerate(WALK_PLANS):
        if deadline is not None and deadline-_clock()<15: break
        try:
            if on_stage: on_stage('writing-rest','Writing the rest of the lesson…')
            messages=build_chunk2_messages(question,answer,passages,diagrams,cfg,steps1,plan_titles,
                                           passage_limit=plan[0],passage_chars=plan[1],answer_chars=plan[2],
                                           complaint=complaint)
            parsed=_loads(_walk_complete(llm,messages,cfg,walk_chunk2_tokens(cfg,messages),deadline))
            if parsed is None: raise _Unreadable('unreadable walk output')
            steps2,_=_clean_steps(parsed.get('steps'),diagrams)
            if not steps2: raise _TooFewSteps('part 2 produced no steps')
            part2=parsed; break
        except Exception as e:
            last=e
    if part2 is None: raise last or RuntimeError('walk budget spent before part 2')
    merged=dict(part2)
    merged['opening']=part1.get('opening')
    merged['reading']=part1.get('reading')
    merged['concepts']=(part1.get('concepts') or [])+(part2.get('concepts') or [])
    merged['steps']=(part1.get('steps') or [])+(part2.get('steps') or [])
    # The promise part 1 made: its own totalSteps when it gave one, else
    # the steps it wrote plus the plan it announced. Under-delivery is
    # flagged as truncation by the same rule the single-call path uses.
    promised=part1.get('totalSteps')
    if not isinstance(promised,int) or promised<=0:
        promised=len(steps1)+len(plan_titles)
    merged['totalSteps']=max(promised,len(merged['steps']))
    return _finish_walk(merged,question,passages,diagrams,walk_id,attempt)

def _cfg_secrets(cfg):
    out=[]
    for field in ('llm_api_key',):
        val=cfg.get(field)
        if isinstance(val,str) and len(val)>=8: out.append(val)
    keys=cfg.get('llm_keys')
    if isinstance(keys,(list,tuple)):
        out.extend(k for k in keys if isinstance(k,str) and len(k)>=8)
    return out

def _generation_failure(cfg,last):
    """The exception a failed generation raises. With a student (BYO)
    provider the message is the ask path's own provider error — it names
    the real problem and never contains the key, so the student sees the
    same honest wording their asks get. On the server lane the message
    stays the generic line, but the raw provider error rides along as
    .detail (server keys scrubbed) so the route can hand it to the
    device error log instead of the log recording only the generic line."""
    if cfg.get('_byo'):
        from .llm import byo
        return RuntimeError(byo.provider_error(last,cfg['_byo']))
    err=RuntimeError('The walk could not be generated this time.')
    detail=str(last or '')[:300]
    for secret in _cfg_secrets(cfg):
        detail=detail.replace(secret,'***')
    err.detail=detail
    return err

def _store_walk(shared_key,walk,attempt):
    # Shared caches hold the attempt-free walk; the echo is added
    # per student at serve time (see _personalise). The generation-
    # only figure-drop record never reaches a store or a student.
    walk.pop('_figureDrops',None)
    _shared_put(shared_key,walk)
    cache_put(shared_key,walk)
    return _personalise(walk,attempt)

def generate_walk(question,answer,passages,diagrams,kind=None,cfg=None,attempt=None,student_context=None,
                  options=None,correct_answer=None,on_stage=None):
    cfg=cfg or config.load()
    shared_key=_key(question,answer,kind,None)
    shared=_shared_get(shared_key)
    if shared: return _personalise(shared,attempt)
    hit=cache_get(shared_key)
    if hit: return _personalise(hit,attempt)
    # Join a generation already running for this walk (cancel +
    # re-press, a dropped stream reconnecting, a second student):
    # continue it, never restart it.
    joined=_join_inflight(shared_key,attempt,on_stage,_walk_total_budget(cfg)+60)
    if joined is not None: return joined
    entry,is_leader=_claim_inflight(shared_key)
    if not is_leader:
        joined=_join_inflight(shared_key,attempt,on_stage,_walk_total_budget(cfg)+60)
        if joined is not None: return joined
        # The leader finished without a walk we can serve (its error
        # was raised above) or the wait ran out: fall through and
        # generate as a fresh leader below.
        entry,is_leader=_claim_inflight(shared_key)
        if not is_leader:
            joined=_join_inflight(shared_key,attempt,on_stage,_walk_total_budget(cfg)+60)
            if joined is not None: return joined
            raise RuntimeError('The walk could not be generated this time.')
    # Leader: publish every stage to joiners, and make the stage sink
    # disconnect-proof so generation finishes + caches even if this
    # student leaves mid-build.
    emit=_safe_stage(on_stage)
    def leader_stage(stage,message):
        entry.stage=stage; entry.message=message
        if emit: emit(stage,message)
    try:
        walk=_generate_walk_leader(question,answer,passages,diagrams,kind,cfg,attempt,
                                   student_context,options,correct_answer,leader_stage,shared_key)
    except BaseException as e:
        _release_inflight(shared_key,entry,error=e if isinstance(e,Exception) else None)
        raise
    _release_inflight(shared_key,entry,walk=walk)
    return _personalise(walk,attempt)

def _generate_walk_leader(question,answer,passages,diagrams,kind,cfg,attempt,
                          student_context,options,correct_answer,on_stage,shared_key):
    # Returns the attempt-free stored walk (personalised by the caller).
    from . import llm
    # A BYO student needs no server lane at all: their own provider is the
    # configuration, exactly as on the ask path.
    if not cfg.get('_byo') and not llm.configured(cfg): raise RuntimeError('no_llm')
    # Daily free walks (Suyash, 2026-12-10): only a FRESH generation
    # counts — cached walks and reconnect joins never reach here.
    if not cfg.get('_byo'):
        try:
            import free_limit
            if cfg.get('_free_limit_exhausted'):
                raise RuntimeError(free_limit.reached_message('walks'))
            _fl=free_limit.check_and_count(cfg.get('_free_limit_account'),'walks')
            if not _fl.get('allowed'):
                raise RuntimeError(free_limit.reached_message('walks',_fl))
        except RuntimeError:
            raise
        except Exception:
            pass  # fail open: bookkeeping never blocks a walk
    # Every walk is generated attempt-free so every student can share
    # it, whichever lane's model writes it; the attempt echo is
    # re-applied per student at serve time. A walk generated by a
    # student's own (BYO) model enters the shared store and the shared
    # in-process cache exactly like a server-lane walk (Suyash's parity
    # ruling, 2026-12-10: no feature or data difference because the
    # model is ours or theirs).
    prompt_attempt=None
    if on_stage: on_stage('planning','Planning the solution…')
    errors=[]
    deadline=_clock()+_walk_total_budget(cfg)
    complaint=None
    strategies=[('chunked',None,None),
                ('full',WALK_PLANS[0],_walk_tokens(cfg)),
                ('diet',WALK_PLANS[1],_retry_walk_tokens(cfg))]
    for name,plan,max_tokens in strategies:
        # P4: a later strategy starts only while the total walk budget
        # remains; once it is spent, fail fast with the honest error.
        if errors and _clock()>=deadline: break
        tries=0
        while tries<2:
            if errors and _clock()>=deadline: break
            tries+=1
            try:
                if name=='chunked':
                    walk=_generate_chunked(llm,question,answer,passages,diagrams,cfg,shared_key[:16],
                                           prompt_attempt,student_context,complaint,on_stage,deadline)
                else:
                    walk=_walk_attempt(llm,question,answer,passages,diagrams,cfg,shared_key[:16],
                                       prompt_attempt,student_context,plan,max_tokens,complaint,deadline)
            except Exception as e:
                errors.append(e); break
            violations=_violations(walk,answer)
            if not violations:
                _store_walk(shared_key,walk,attempt); return walk
            if complaint is None and tries==1:
                # One regeneration with the complaint fed back, on the
                # same strategy — the guarantee is enforced, not hoped.
                complaint=('REJECTED — your previous walk broke these rules: '+
                           '; '.join(violations)+
                           '. Fix exactly these problems and return the complete walk again.')
                continue
            fixed=_apply_fallbacks(walk,options,correct_answer or (walk.get('notes') or {}).get('answer'),answer)
            if fixed is not None:
                _store_walk(shared_key,fixed,attempt); return fixed
            errors.append(_TooFewSteps('walk failed the gate/reading guarantee'))
            break
    last=errors[-1]
    if isinstance(last,_Unreadable): raise RuntimeError('The walk came back in a form JEE Guru could not read.')
    if isinstance(last,_TooFewSteps): raise RuntimeError('No usable steps were generated for this question.')
    raise _generation_failure(cfg,last)

def walk_for_request(body,cfg=None,on_stage=None):
    """Entry point for the HTTP route. Retrieves only if no passages given."""
    cfg=dict(cfg or config.load())
    question=str(body.get('question') or '').strip(); answer=str(body.get('answer') or '').strip()
    if not question: raise ValueError('question is required')
    if not answer: raise ValueError('answer is required')
    emit=_safe_stage(on_stage)
    if emit: emit('seeing','Seeing your question…')
    on_stage=emit
    kind={'notes':'notes','notes-pyq':None}.get(body.get('scope'),None)
    # Cancel + re-press / reconnect: if this walk is already built or
    # already building, continue from there — no fresh search, no
    # fresh generation.
    shared_key=_key(question,answer,kind,None)
    shared=_shared_get(shared_key) or cache_get(shared_key)
    if shared: return _personalise(shared,body.get('attempt'))
    joined=_join_inflight(shared_key,body.get('attempt'),on_stage,_walk_total_budget(cfg)+60)
    if joined is not None: return joined
    supplied=body.get('passages')
    diagrams=None
    if isinstance(supplied,list) and supplied:
        if on_stage: on_stage('checking','Checking the pages this answer cited…')
        passages=[p for p in supplied if isinstance(p,dict) and p.get('file') and p.get('page')]
    else:
        if on_stage: on_stage('reading','Reading the notes pages…')
        passages=retrieve.search(question,k=int(cfg.get('top_k',200)),kind=kind)
        # Retrieved evidence passes the same model-derived admission
        # gate as the ask path (ceilings 200/300, window budget).
        from .llm import limits as _limits
        passages, diagrams, _adm = _limits.admit_evidence(
            passages, retrieve.diagrams_for(passages), cfg)
    if diagrams is None:
        diagrams=retrieve.diagrams_for(passages)
    if not passages: raise RuntimeError('Your notes have no pages matching this question, so there is nothing to walk through.')
    # The question's real options (the bank's, supplied by the client)
    # power the deterministic last-resort gate; when the client did not
    # supply them, the bank itself is asked for a matching question.
    options=None; correct_answer=_s(body.get('correctAnswer')) or None
    raw_options=body.get('options')
    if isinstance(raw_options,list):
        options=[str(o) for o in raw_options if isinstance(o,str) and o.strip()][:5] or None
    if not options:
        try:
            related=retrieve.related_pyq(question,cfg=cfg)
            if related and related.get('options'):
                options=[str(o) for o in related['options']][:5] or None
                correct_answer=correct_answer or _s(related.get('correctAnswer')) or None
        except Exception:
            options=None
    language=_s(body.get('language'))
    if language in ('en','hi'): cfg['walk_language']=language
    return generate_walk(question,answer,passages,diagrams,kind=kind,cfg=cfg,attempt=body.get('attempt'),
                         student_context=body.get('studentContext'),
                         options=options,correct_answer=correct_answer,on_stage=on_stage)
