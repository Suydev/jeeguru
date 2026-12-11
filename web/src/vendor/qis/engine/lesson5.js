// Ported from the old iframe player (js/lesson5.js); its UI is React (../ui), and the places that hand it over are marked "React:".
/* eslint-disable */
// the app's own logos (apps/frontend/public/assets/img), not copies inside the player; the bundler gives their addresses
import logoUrl from '../brand/jeeguru.svg';
import logoDarkUrl from '../brand/jeeguru.svg';
export default function (rt) {
  var fetch = rt.fetch,
    Audio = rt.Audio,
    Image = rt.Image,
    URL = rt.URL,
    setTimeout = rt.setTimeout,
    clearTimeout = rt.clearTimeout,
    setInterval = rt.setInterval,
    clearInterval = rt.clearInterval,
    requestAnimationFrame = rt.requestAnimationFrame,
    cancelAnimationFrame = rt.cancelAnimationFrame,
    ResizeObserver = rt.ResizeObserver,
    MutationObserver = rt.MutationObserver;
  /* The format-5 Guided Solution player on the new board engine (js/board.js; ADR 0008, 0011, 0012).
   *
   * window.Lesson5.mount(el, q, ctx) loads the lesson and plays it; a lesson older than format 5 is not played (card.none; the v0
   * player that played formats 2-4 was retired 2026-11-20, docs/reference/lesson-format.md).
   *
   * What's different from v0:
   *   - Real marker ink (perfect-freehand), written stroke by stroke; no pen/marker graphics shown.
   *   - The board says what the voice says, piece by piece, each piece starting on its spoken word
   *     (pieces/marks from guides/<qid>.board.json when present; otherwise each line in one go).
   *   - Word times are estimated from the clip itself (pauses + punctuation) until TTS timestamps exist.
   *   - Molecules are drawn from the lesson's `ring` item via SmilesDrawer; the camera keeps the ring in
   *     view while lines about it are written, and follows content past any edge.
   *   - A sticky note with the student's own answer, time and the real share of students who chose it.
   *   - Tap any written line, any time → a menu: "Explain again from here" (the eraser wipes back to
   *     that line and the same pre-made items replay) and that line's simpler explanations. Drag/zoom
   *     only while the board is free (ADR 0008).
   *   - "Stuck on a step?" (ADR 0013; sidecar `sides`): a chip beside the line, a "Didn't get it?" button,
   *     and the side-panel box. The explanation is an index card under the board with the rest softened;
   *     afterwards he restarts the line he was on from its first word (or asks his question again).
   *   - Asks: a "?" on the blank; a wrong pick is written in red with a ✗ beside it (the "?" steps aside); he says why (laser on
   *     the line it comes from); a concept slip opens that concept's simpler explanation; then he asks again
   *     (the question's last sentence, replayed from his own clip); 2nd miss → hint, 3rd → he shows it.
   *   - Answer on the board (ADR 0021; sidecar `answers: {<askId>: [ref per choice]}`, refs ring:<n> | ring:<group> |
   *     diagram:<label>): when every choice is a different thing already drawn, the candidates are circled on the board
   *     and tapping one answers. The buttons stay (the same control, linked by key and hover). Any check that fails →
   *     the ask is exactly the button ask. A first-time hint explains it once per device.
   *   - Focus: pointing at the question softens the board and lights the question ("Look at the question").
   *   - Pace: their time vs the question's `timeAllotted` (launch card, sticky note, faster-way offer).
   *   - Exam routes (ADR 0024, 0032): `faster` plus up to two more in `faster.also`, each `kind: shortcut | eliminate`. The
   *     full solution and every way are tabs on their own clean boards, open at any time; the ways are ordered by real
   *     data (LessonCore.orderWays). After the full solution he still offers the next way, but it opens on its own board.
   *   - Captions show formulas (Br⁺, CH₃) where `say` spells them for the voice.
   *   - Diagrams are data: a `scene` the diagram engine lays out (js/diagram-engine.js, ADR 0016), or hand-placed
   *     items (a drawing vocabulary + shared presets), brought in part by part in step with the voice (`draws`).
   *     No code is specific to a question; per-lesson differences go in `behaviour` (ADR 0014).
   *     A `say` line with an id that `draws` names (or a diagram starts on) draws on its words like a write line, and is a step. A sidecar with `slots` has no setup
   *     parts: every part has its own spoken moment (LessonCore.sayDraws, P.sayDrawing).
   *   - Pointing is the lesson's data only (`lasers`, his hand's `spot`/`trace`/marks): the player never points by itself (owner 2026-11-21).
   *   - A line is written step by step, each step on the words that say it (ADR 0046; LessonCore.boardSteps/alignParts), unless
   *     the sidecar splits it itself. His hand (`hands`): rough work, arrows, traces along a drawn part, helper parts drawn and
   *     rubbed out, look-only-here, marks; red, above the board, fading, never on a notes page.
   *   - "Say this step again" in the line menu: the sentence that wrote the tapped step, from his own clip, the rest softened.
   *   - Lines with no recorded clip play as timed captions (marked "voice not recorded yet").
   */
  (function () {
    'use strict';
    // Pure lesson logic shared with the validator (js/lesson-core.js): one copy, so they can't disagree
    var LC = rt.LessonCore;
    var norm = LC.norm,
      tokens = LC.tokens,
      Timing = LC.Timing,
      spread = LC.spread,
      fallbackTiming = LC.fallbackTiming;
    var formulaAt = LC.formulaAt,
      capGroups = LC.capGroups,
      pretty = LC.pretty,
      boardText = LC.boardText,
      termKey = LC.termKey;
    var compileExpr = LC.compileExpr,
      movePath = LC.movePath,
      placeItem = LC.placeItem;
    // The board's font. Caveat (outline, written as a left-to-right wipe) is the default; EMS Readability (single-stroke: the pen traces each letter) is the alternative.
    // Chosen by ?font=<id>; kept in localStorage; a change reloads the page.
    // (Outline fonts come from fontsource as .woff: opentype.js cannot read the .woff2 that Google Fonts serves.)
    // Our own copies (assets/vendor/): a CDN outage must not stop a lesson.
    var STROKE_DIR = 'assets/vendor/hersheytext/svg_fonts/',
      OUTLINE_DIR = 'assets/vendor/fontsource/';
    var FONTS = [
      { id: 'EMSReadability', t: 'EMS Readability · stroke' },
      {
        id: 'Caveat',
        t: 'Caveat · outline',
        outline: { url: OUTLINE_DIR + 'caveat/files/caveat-latin-500-normal.woff' },
      },
    ];
    // Where the player's data comes from (js/gs-data.js, ADR 0075). Without that file (a page or eval that loads this one alone) each of
    // these is exactly the code it replaced: the page's own address, the storage name as it is, the path as the address.
    var GD = rt.GSData || null;
    function qsearch() {
      return GD ? GD.search() : location.search;
    }
    function skey(k) {
      return GD ? GD.key(k) : k;
    }
    function curl(path) {
      return GD ? GD.url(path) : path;
    }
    function virtual(path) {
      return GD ? GD.virtual(path) : null;
    }
    var QIS = !!GD && GD.mode() === 'qis';
    var DEFAULT_FONT = 'Caveat'; // the board's default handwriting (user's pick, 2026-11-03); ?font= or the panel still override it
    var FONT = (function () {
      var n = (qsearch().match(/[?&]font=(\w+)/) || [])[1];
      try {
        n = n || localStorage.getItem(skey('gs-font'));
      } catch (e) {}
      return (
        FONTS.filter(function (f) {
          return f.id === n;
        })[0] ||
        FONTS.filter(function (f) {
          return f.id === DEFAULT_FONT;
        })[0] ||
        FONTS[0]
      );
    })();
    // the single-stroke font always loads (symbols, layout charset); an outline font then replaces its letters
    // For what the board font doesn't have: Greek and maths symbols in a handwriting font (ADR 0030). Each file is fetched only for a
    // lesson that writes a character it brings (P.moreFor; audit 2026-11-11, A2: 173 KB went to every lesson). `has` is the file's own
    // character map past Latin-1 (the board font has all of that), as hex ranges, so the need is known before the file is: read from the
    // files in assets/vendor/fontsource/playpen-sans (fontsource 5.3.0).
    var MORE_FONTS = [
      {
        url: OUTLINE_DIR + 'playpen-sans/files/playpen-sans-greek-400-normal.woff',
        k: 0.86,
        has: '374-375,37e,384-38a,38c,38e-3a1,3a3-3cf,3d7',
      },
      {
        url: OUTLINE_DIR + 'playpen-sans/files/playpen-sans-math-400-normal.woff',
        k: 0.86,
        has: '302-303,307-308,312,315,326-327,32f-330,332,338,391-3a1,3a3-3a9,3b1-3c9,2032-2033,2071,2074,2126,2202,2206,220f,2211-2212,2215,2219-221a,221e,222b,2248,2260,2264-2265,25ca,25cc',
      },
    ];
    function fontHas(m, ch) {
      var c = ch.codePointAt(0);
      m.ranges =
        m.ranges ||
        m.has.split(',').map(function (r) {
          var ab = r.split('-');
          return [parseInt(ab[0], 16), parseInt(ab[1] || ab[0], 16)];
        });
      return m.ranges.some(function (r) {
        return c >= r[0] && c <= r[1];
      });
    }
    var FONT_URL = STROKE_DIR + (FONT.outline ? 'EMSReadability' : FONT.id) + '.svg',
      FONT_OUTLINE = FONT.outline || null;
    // A phone gets the laptop's layout, scaled to fit (owner, 2026-11-20): our page lays itself out at a laptop's width there (index.html's
    // viewport) and the Quizrr page scales its frame, so narrow() is false and the board, taps and camera are the laptop's. A scaled phone
    // also gets a full-screen button and a "turn it sideways" hint, sized in its real pixels (--l5-k). ?phone=1: the phone's own layout.
    var PHONE_DEVICE = (function () {
      try {
        return rt.matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 640;
      } catch (e) {
        return false;
      }
    })();
    var PHONE_ASKED = /[?&]phone=1\b/.test(qsearch());
    // What the student did, for the Quizrr page's analytics (2026-11-22: Microsoft Clarity records the lesson; js/qis-host.js forwards it, our
    // own page ignores it). name: a fixed event name; tags: a few short values. Never the student's words.
    function track(name, tags) {
      try {
        window.dispatchEvent(new CustomEvent('gs-track', { detail: { name: name, tags: tags || {} } }));
      } catch (e) {
        /* old browsers: no analytics */
      }
    }
    // Our page's viewport on a phone (index.html): its own width, or the laptop's (1280) while the lesson is in full screen (ADR 0077)
    function viewport(laptop) {
      if (QIS || !PHONE_DEVICE || PHONE_ASKED) return;
      var m = document.querySelector('meta[name="viewport"]');
      if (m) m.setAttribute('content', laptop ? 'width=1280' : 'width=device-width, initial-scale=1.0');
    }
    function devicePortrait() {
      var o = screen.orientation && screen.orientation.type;
      return o ? /portrait/.test(o) : screen.height > screen.width;
    }
    function fullscreenOn() {
      return !!(document.fullscreenElement || document.webkitFullscreenElement);
    }
    function canFullscreen() {
      return !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
    }
    var LANG_KEY = 'gs-lang',
      LANGS = { hi: 'Hinglish', en: 'English' };
    // The text column is narrow enough that a diagram fits beside it without zooming far out
    var X0 = 64,
      Y0 = 92,
      LH = 56,
      SIZE = 36; // the board's writing grid (same for every lesson)
    var TALL_ROW = SIZE * 1.1,
      TALL_AIR = 12; // a row taller than plain writing (a fraction, a root over one): it and the row beside it keep this much air, or stacked fractions read as one block (user, 2026-11-09)
    // Defaults every lesson gets; a lesson can change any of them in its sidecar's `behaviour` block, so a
    // question that needs something different never needs code (ADR 0014).
    var DEFAULTS = {
      col: 860,
      colPhone: 600, // text column width on the board (laptop / phone)
      phoneLayout: false, // ?phone=1: a phone keeps its own column layout, not the laptop's scaled (see PHONE_DEVICE)
      noteX: 900,
      molX: 1080, // where the sticky note and a drawn molecule go
      picMoveMs: 650,
      picStayLines: 2,
      picHome: 'end', // ?pin=move: the picture's glide beside the working and home; it stays when it is used again within this many lines ('used'), or until the lesson's end ('end', owner 2026-11-13: P.pinKeep)
      // his hand's moves on a phone (P.handShow, phone frame 2026-11-13): no re-frame of the working sooner than reframeMs after the camera's
      // last move while the line being written is in view; a visit to a move that can't share the view with the line stays at most visitMs
      reframeMs: 1500,
      visitMs: 2500,
      bandMax: 0.5,
      bandSide: 8,
      bandGap: 6,
      bandTextPx: 8.8,
      bandHoldMs: 2500,
      bandRoom: 130, // a phone's picture band above the working (P.bandFit): at most this share of the stage high, px kept at each side and above/below the picture
      picLift: 0.03,
      picEdge: 8,
      picRefPx: 450,
      picMaxPx: 1800, // the glide's lift (its size dips by this at mid-way), how far outside the screen's edge a far-off home is left from, and the trip (px) that takes picMoveMs (P.pinGlide, P.pinEdge)
      noteAt: null, // the word in the opening line where the note is written (null: guides/language.json)
      // No automatic pointing (owner 2026-11-21, QIS fix #6, code removed the same day): the player never points by itself; every pointer is the
      // lesson's data (`lasers`, his hand's moves), because an automatic ring showed things nobody planned (plain-sight labels, a tap's reply).
      laserMs: 1400,
      laserHoldMs: 1100, // how long the laser circles, then rests on the thing
      roughBlock: { leftPenalty: 250, picturePenalty: 400 }, // P.noteBlock's score: board units added for a block left of the line's end (over the column) or reached across the picture
      pointInk: 0.25, // a laser fires only where at least this share of its box has ink (P.inkUnder; tools/rules/visual.json pointing.min_ink)
      // Pointing at the question while he reads it (P.qLaser): the underline never runs ahead of a reader (ms per character of the
      // passage), and rests this long after he has read it before it fades, so the eye can land on it
      qReadCharMs: 45,
      qDwellMs: 1500,
      qGroupMs: 900,
      qEarlyMs: 1500, // qGroupMs/qEarlyMs: the underline that follows his words (P.qAlong, P.qFollow)
      // an underline ends at the last word of its mark he says (P.qReadEnd): it rests qDwellMs there when his line ends with it, else only qTrailMs (he
      // has moved on to other words: a list the question gives, a comment); qMoveOnMs: how much of the line must follow its last word to count as moved on.
      // A list the question gives outside any mark (P.qList) is lit while he reads it: from his first label, and not before the underline has begun to fade (qListGapMs after it; a list that comes after the mark's words), qListLeadMs early for a list before the mark's words, qListHoldMs after his last word of it
      qTrailMs: 400,
      qMoveOnMs: 700,
      qListLeadMs: 100,
      qListGapMs: 350,
      qListHoldMs: 500,
      qList: true,
      // the clause reading (S28, docs/research/2026-11-16-question-underline-sync.md, design PJ; LC.readClauses): a clause he names in the question's
      // order GROWS with his words (qClauseCharMs: ms a character, at least qGrowMinMs a step; steps due within qGrowJoinMs of each other are one
      // stroke); one he names in another order is drawn whole as he enters it (at least qClauseMinMs, never slower than a reader); a clause shorter
      // than qClauseMinUnits joins its neighbour. A sidecar's `behaviour` overrides each.
      qClauseCharMs: 12,
      qGrowMinMs: 150,
      qClauseMinMs: 500,
      qClauseMinUnits: 3,
      qGrowJoinMs: 250,
      focusQuestion: true, // pointing at the question softens the board and lights it up
      // true: a point line's kept rows (the Given/Find row in its `hands`) are written only after his reading and its dwell (ctx.qRest),
      // board lit first (W3, 2026-11-13); every row then starts 2-6 s after its words, over silence (docs/research/2026-11-14-player-fault-
      // diagnosis.md, class 1). false (?givens=read, ADR 0057): at their own word WHILE he reads, the board lit while that ink moves
      // (P.showFocus 'question-soft'). Stays true: the pairwise gate of 2026-11-14 BLOCKED the change (Q79 teacher stand-in: pointing
      // worse, the eye split between the underline and the pen); students and teachers judged it better on Q81, Q91, Q98. Owner to decide.
      givensAfterReading: false, // owner 2026-11-16: the trail is the default (below); ?givens=after brings this back
      // DEFAULT since 2026-11-16 (owner: "givens=trail is good, make it default"; it passed 8/8 judges on 2026-11-14): each Given/Find row
      // right AFTER the question's underline has passed the words of its part (P.qPassAt), not with them (?givens=read) and not after the
      // whole reading (?givens=after, the old default)
      givensTrail: true,
      chipRows: 3, // the "Didn't get this?" chip stays for this many more rows
      headerSteps: 'ways', // when the header shows "Step k of n": 'ways' (a lesson with another way), 'all', 'off' (P.paintProgress)
      answerBox: true, // the answer line gets a box (unless its cues box it) and a tick: the "solved" moment
      boardAnswers: true, // asks with sidecar `answers` can be answered by tapping the board (ADR 0021)
      reactQuickMs: 3000,
      reactSlowMs: 20000,
      reactAwayMs: 120000, // thinking time behind his reaction (ADR 0031); longer than away: no remark on it
      // His hand (ADR 0046). steps: a line the sidecar doesn't split is written step by step on the words that say each step
      // (?steps=0 compares with the old way). noteSize: rough work, a little smaller than the board. handHoldMs: how long his
      // hand's marks stay after their sentence ends, then they fade.
      // irisAsk / irisAnswer: the spotlight's dim while a question waits / as the answer is boxed (0 = no iris there; P.askSpot, P.solved)
      irisAsk: 0.45,
      irisAnswer: 0.55,
      irisAnswerHoldMs: 900,
      steps: true,
      noteSize: 28,
      handHoldMs: 900,
      // handLateMs: how long after its word a move of his hand may start (the old pointing skip, 1.5 s; the LATE detector's bar is 2 s);
      // handFloorMs: the quickest each pointing move is drawn when the next one would otherwise be late (P.handFit; hands audit 2026-11-12)
      handLateMs: 1500,
      handFloorMs: { trace: 800, circle: 380, box: 380, together: 380, spot: 350, mark: 260 },
      // A slower lesson (speed below 1x, owner 2026-11-13): the voice is never stretched (a browser's pitch-keeping time-stretch makes speech
      // warble below 1x), it plays at its own rate and pauses longer where a teacher breathes instead (P.restPlan, beat). The line's added
      // time, (1 - speed) x its clip on the board clock, is shared over its breaks by these weights: a sentence end, a comma (, ; :), and the
      // line's end; no single pause longer than maxMs (board ms). Above 1x the voice is sped up as before.
      slowRest: { sent: 3, comma: 1, end: 3, maxMs: 1600 },
      linkColours: true, // a symbol in the maths takes its picture label's colour, only by the rules in P.linkTints (?colours=0: never)
      // The check-in, "understood so far?" (owner 2026-11-20; P.checkin): at a step boundary after a stretch of working with no tap. The
      // stretch is the ask rhythm's own limit (tools/rules/ask-rhythm.json stretch_max_steps written lines / stretch_max_s of speech, in ms of
      // the lesson clock here). At most checkinMax a lesson, never within checkinGapMs (lesson
      // clock) of the last one; the card goes on by itself after checkinAutoMs; a "Something isn't clear" left with no line picked for
      // checkinChooseMs goes back to the card. ?checkin=0 never, ?checkin=1 also under automation (off there by default).
      checkin: true,
      checkinSkipRight: true,
      checkinMax: 2,
      checkinGapMs: 60000,
      checkinAutoMs: 0,
      /* 0 = no timer: the card waits for the student's tap (owner 2026-11-20: "don't show the timer for now"); 6000 = the calm 6 s countdown that goes on by itself */ checkinChooseMs: 20000,
      checkinSteps: 3,
      checkinStretchMs: 90000,
      /* the guarantee (owner 2026-11-20: "at least one such card in every lesson", a hard requirement): a lesson with NO check-in yet gets one at the written
       line nearest its middle that can take one, at the lowest rung of relaxing the guards that lets any line take one. Rung 1: checkinMinSteps written lines since
       the last tap or the reading instead of checkinSteps. 2: also a tap right on the first try just before no longer bars it. 3: also right before or right after a
       tap, or before a later point. 4: also with only one written step still to come. 5: one written line since the last tap is enough (a lesson that asks after
       every line). Lines before checkinFrom of the lesson's written steps are taken only when no later line can. Never relaxed: the answer line and after, a mistake
       line or a branch beside it, the reading, a busy player, checkinMax. checkinFrom 0 = no guarantee. The numbers are tools/rules/ask-rhythm.json
       checkin_guarantee */ checkinFrom: 0.4,
      checkinMinSteps: 2,
      // A small gap between steps on the board (owner 2026-11-20; P.stepGap): board units added above the first row of a new step, about half
      // a row (LH 56). Never inside a step, never between the Given/Find rows of the reading block. 0 = rows as before.
      stepGap: 28,
    };
    var LETTER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
      ABORT = {},
      HINT = -2; // as many as a question has: `option:E` must find its row
    var NOTE_W = 410,
      NOTE_LINES = 3; // what fits on the sticky note, in board units and lines

    var engine = null,
      engineIn = false;
    var HOLDS = []; // every time the voice waited for the pen, in ms (see beat)
    var RESTS = []; // every pause a slower speed added to the voice: {say, word, kind, ms} (beat; Lesson5.rests, tools/board_timeline.js --speed)
    // The rate a clip plays at for a clock speed: below 1x never stretched (its pauses are made longer instead, P.restPlan), above it sped up
    function voiceRate(speed) {
      return speed > 0 && speed < 1 ? 1 : speed || 1;
    }
    var FRAMES = []; // what P.handShow planned for each move of his hand on a phone (in view, one frame with the line, a visit, skipped): tools/visual_faults.js reads it
    // What the board did during each spoken line (Lesson5.activity, ADR 0046): its sentences and every job the pen ran ({k: kind,
    // s, e} in the line's own time). A sentence during which nothing was written, drawn, marked or pointed at is talk to a still
    // board.
    var ACTS = [];
    var LATE = [];
    // the longest the voice stays held at a sentence end while the pen makes no progress at all (board ms): only a fault does that
    var HOLD_STALL = 4000;
    var INK_WAIT = 4000; // the longest a line's end waits for a stroke still moving (board ms), then goes on
    var SHOW_DWELL_MS = 700;
    var CAM_SCALE = 0.03,
      CAM_SHIFT = 0.025;
    var CAM = { skips: 0, glides: 0, held: 0, log: [] };
    function camLog(from, to, ms, pad) {
      CAM.glides++;
      if (!from || !to || !(from.w > 0) || CAM.log.length >= 500) return;
      CAM.log.push({
        t: Math.round(performance.now()),
        d: Math.round((1000 * Math.hypot(to.x - from.x, to.y - from.y)) / from.w) / 10,
        dw: Math.round((1000 * (to.w - from.w)) / from.w) / 10,
        ms: ms,
        pad: pad || 0,
      });
    }

    // The smallest scale the camera shows the board at on a laptop: every character is certified readable at a 1600-wide
    // board in about 887 px (its SCALE, 0.55 px a unit). A frame never holds more board across than that on this screen, nor more than
    // those 1600 units on a bigger one; one that would needs shows less instead (P.readable).
    var READABLE = 887 / 1600,
      READ_W = 1600;
    // the least his rough writing is drawn at, board units (tools/rules/hand-moves.json rough.floor.text; 14 px at READABLE), and the size of a
    // fraction's parts in Board's maths (js/board.js FRAC)
    var NOTE_FLOOR = 26,
      NOTE_FRAC = 0.72;
    // One pen (see beat): the rules' numbers live in js/lesson-core.js (LessonCore.PEN, shared with the validator's
    // prediction); a lesson can override them in its sidecar ("behaviour": {"pen": {...}}), so the player reads this.pen
    // MathJax is the page's own and arrives after the page is on screen (js/load.js asks again, a few times, when it fails). The board reads
    // maths with its parser, so a lesson waits for it, under the loading card. If it is only slow the student sees the slow message with a
    // retry (P.showStatus); if it never comes the lesson says so, with Retry, rather than start with worse maths.
    var MATH_WAIT = 30000,
      SLOW_MS = 6000;
    function mathReady() {
      return new Promise(function (done) {
        var t = setTimeout(function () {
          done(false);
        }, MATH_WAIT);
        rt.GSLoad.mathjax().then(function (ok) {
          clearTimeout(t);
          done(ok);
        });
      });
    }
    // MathJax's SVG output and its font (a megabyte), for the few symbols no handwriting font has. Only lessons that have one wait for
    // it (P.outlinesFor). In that order: loading both at once raced, and the font sometimes came first and failed.
    var outlinesP = null;
    function outlines() {
      if (!outlinesP)
        outlinesP = mathReady()
          .then(function (ok) {
            if (!ok) {
              outlinesP = null;
              return;
            }
            var M = window.MathJax;
            if (!M.loader || !M.loader.load || M.tex2svg) return;
            return Promise.race([
              M.loader.load('output/svg').then(function () {
                return M.loader.load('output/svg/fonts/tex');
              }),
              new Promise(function (r, no) {
                setTimeout(function () {
                  no(new Error('outlines timed out'));
                }, MATH_WAIT);
              }),
            ]);
          })
          .catch(function (e) {
            outlinesP = null;
            console.warn('maths outlines', e);
          });
      return outlinesP;
    }
    function ready() {
      // the ready-made diagram parts too: a scene is laid out with them, so they must be in before the board starts
      // A failed try is forgotten, so Retry really tries again
      if (!engine)
        engine = Promise.all([
          rt.WB.loadFont(FONT_URL, FONT_OUTLINE),
          rt.GSLoad.freehand(),
          PRESETS_READY,
          mathReady().then(function (ok) {
            if (!ok) throw new Error('the maths library did not load');
          }),
          loadLanguage(),
          REACT_READY,
          COLOURS_READY,
        ]).then(
          function (r) {
            engineIn = true;
            return r[0];
          },
          function (e) {
            engine = null;
            throw e;
          },
        );
      return engine;
    }
    var indexP = null;
    function lessonIndex() {
      // a failed fetch is not "no lessons": it is forgotten, and the mount shows a retry
      var v = indexP ? null : virtual('guides/index.json'); // qis mode: the index the Quizrr page built (a missing one is a failure, as a failed fetch)
      if (!indexP)
        indexP = (
          v
            ? v.then(function (i) {
                if (!i) throw new Error('guides/index.json: not in the bundle');
                return i;
              })
            : fetch('guides/index.json', { cache: 'no-cache' }).then(function (r) {
                if (!r.ok) throw new Error('guides/index.json: ' + r.status);
                return r.json();
              })
        ).catch(function (e) {
          indexP = null;
          throw e;
        });
      return indexP;
    }
    // ?draft=1 plays unreviewed pipeline output (guides/<qid>.<lang>.draft.json + <qid>.board.draft.json) where it
    // exists, so a generated lesson can be watched before it replaces anything; other questions play as usual.
    // ?draft=<tag> plays the drafts written with tools/write_lesson5.py --tag <tag> (<qid>.hi.draft-<tag>.json …).
    var DRAFT = (function () {
      try {
        var d = new URLSearchParams(qsearch()).get('draft');
        return !d ? '' : d === '1' ? '.draft' : /^[A-Za-z0-9_-]+$/.test(d) ? '.draft-' + d : '';
      } catch (e) {
        return '';
      }
    })();
    // Answer on the board (ADR 0021). ?boardAnswers=0 turns it off everywhere (to compare with the button asks).
    // TAP_GAP: on-screen distance between two candidates' centres below which a finger can't pick one reliably, so
    // that ask stays a button ask.
    var CHECKIN = (function () {
      try {
        return new URLSearchParams(qsearch()).get('checkin');
      } catch (e) {
        return null;
      }
    })(); // ?checkin=0 never, ?checkin=1 also under automation (P.ciOn)
    var CHECKINS = [],
      CI_HEARD = 'gs-heard-ci'; // every step boundary the check-in looked at and why it asked or not (Lesson5.checkins); the check-in lines heard, newest last (LC.pickCheckin)
    var TAP_OFF = (function () {
      try {
        return new URLSearchParams(qsearch()).get('boardAnswers') === '0';
      } catch (e) {
        return false;
      }
    })();
    var TAP_SEEN_KEY = 'gs-board-tap',
      TAP_GAP = 40,
      KEYS = 'abcdef';
    // ?steps=0: every line written in one go, as before ADR 0046 (to compare)
    var PAUSES_OFF = (function () {
      try {
        return new URLSearchParams(qsearch()).get('pauses') === '0';
      } catch (e) {
        return false;
      }
    })(); // ?pauses=0: the lesson as it was before the pauses (guides/language.json `pauses`), for comparing
    var BOARD_ASPECT = 874 / 644,
      CAM_REF_W = 874; // the board's one shape (P.fitShape); css --l5-phone-aspect is the same ratio for the phone's column
    var ASPECT_FREE = (function () {
      try {
        return new URLSearchParams(qsearch()).get('aspect') === 'free';
      } catch (e) {
        return false;
      }
    })();
    var STEPS_OFF = (function () {
      try {
        return new URLSearchParams(qsearch()).get('steps') === '0';
      } catch (e) {
        return false;
      }
    })();
    // ?givens=read: a point line's Given/Find rows written at their word while he reads (ADR 0057); ?givens=after: after the reading (the
    // default now, cfg.givensAfterReading). To compare.
    var GIVENS = (function () {
      try {
        var v = new URLSearchParams(qsearch()).get('givens');
        return /^(read|after|trail)$/.test(v || '') ? v : '';
      } catch (e) {
        return '';
      }
    })();
    // ?guide=<file> plays a lesson kept elsewhere in this site (a test's fixture, a draft), as the v0 player did: x.en.json finds x.hi.json beside it, x.board.json is its
    // sidecar, x.en.audio.json its clips. Only on the question it was written for, and only a relative path, so a link can't put someone else's lesson on the page.
    var GUIDE = (function () {
      try {
        var g = new URLSearchParams(qsearch()).get('guide') || '';
        return /^[\w\/.-]+\.(hi|en)\.json$/.test(g) && g.indexOf('..') < 0 ? g : '';
      } catch (e) {
        return '';
      }
    })();
    function guideFile(kind) {
      return GUIDE.replace(/\.(hi|en)\.json$/, '.' + kind + '.json');
    }
    function ownGuide(qid) {
      return !GUIDE
        ? Promise.resolve(false)
        : getJSON(GUIDE).then(function (j) {
            return !!j && j.questionId === qid;
          });
    }
    function listed(qid) {
      return lessonIndex().then(function (i) {
        return Array.isArray(i) ? (i.indexOf(qid) >= 0 ? ['hi'] : []) : i[qid] || [];
      });
    }
    function langsFor(qid) {
      return ownGuide(qid).then(function (own) {
        if (own)
          return Promise.all(
            ['hi', 'en'].map(function (l) {
              return getJSON(guideFile(l)).then(function (j) {
                return j ? l : null;
              });
            }),
          ).then(function (ls) {
            return ls.filter(Boolean);
          });
        if (!DRAFT) return listed(qid);
        return Promise.all(
          ['hi', 'en'].map(function (l) {
            return getJSON('guides/' + qid + '.' + l + DRAFT + '.json').then(function (j) {
              return j ? l : null;
            });
          }),
        ).then(function (ls) {
          ls = ls.filter(Boolean);
          return ls.length ? ls : listed(qid);
        });
      });
    }
    function getJSON(url) {
      var v = virtual(url);
      if (v) return v;
      return fetch(url, { cache: 'no-cache' })
        .then(function (r) {
          return r.ok ? r.json() : null;
        })
        .catch(function () {
          return null;
        });
    }
    function orDraft(base) {
      // base without ".json"
      return DRAFT
        ? getJSON(base + DRAFT + '.json').then(function (j) {
            return j || getJSON(base + '.json');
          })
        : getJSON(base + '.json');
    }
    // ?trial=<name> lays guides/trials/<qid>.<name>.json over the lesson's sidecar, in this browser only: a change to what the board
    // does (his hand, ADR 0046) can be watched on a published lesson without touching its files, so its approval stands. Objects
    // merge key by key, "+key": [...] adds to that list, anything else replaces.
    // While a trial is being judged it plays by default for a person (the owner, 2026-11-10: "make the trial things default so that I can
    // see them"): guides/trials/<qid>.hands.json, where one exists. ?trial=0 shows the lesson without it. Never by default under
    // automation (the checks expect the board as published; they ask for a trial by name) or over a lesson given with ?guide=.
    var TRIAL_ASKED = (function () {
      try {
        return new URLSearchParams(qsearch()).get('trial');
      } catch (e) {
        return null;
      }
    })();
    // Owner, 2026-11-17: no trial by default any more. A default trial (guides/trials/<qid>.hands.json, 2026-11-10) was laid over every Q76 view,
    // drafts and students included, and the checks (headless) never saw it. A trial is now only ever shown when asked for: ?trial=hands.
    var TRIAL =
      TRIAL_ASKED == null ? '' : /^[A-Za-z0-9_-]+$/.test(TRIAL_ASKED) && TRIAL_ASKED !== '0' ? TRIAL_ASKED : '';
    // A trial is made for ONE lesson (owner, 2026-11-17: a trial made for the published Q76 landed on every draft of it and showed a picture the
    // planner never saw). The file carries `for`: the SHA-1 of the lesson's hi + en + board files, bytes joined (tools/trials.py stamps it, the same
    // function the pipeline reads a lesson's picture through). Asked for or not, it is laid only over files that hash to it. A file with no `for` is
    // an old or hand-made trial: it plays only over a lesson that is not a draft and not given with ?guide=. The merge itself is
    // LessonCore.mergeTrial, the one the validator and the planner's references use too.
    function bytesOf(url) {
      return fetch(url, { cache: 'no-cache' })
        .then(function (r) {
          return r.ok ? r.arrayBuffer() : new ArrayBuffer(0);
        })
        .catch(function () {
          return new ArrayBuffer(0);
        });
    }
    function bytesOrDraft(base) {
      return DRAFT
        ? bytesOf(base + DRAFT + '.json').then(function (b) {
            return b.byteLength ? b : bytesOf(base + '.json');
          })
        : bytesOf(base + '.json');
    }
    function lessonStamp(qid) {
      if (!(window.crypto && crypto.subtle)) return Promise.resolve(null); // not a secure page: no stamp can be made, so a stamped trial is not laid
      return ownGuide(qid)
        .then(function (own) {
          return Promise.all(
            ['hi', 'en', 'board'].map(function (k) {
              return own ? bytesOf(guideFile(k)) : bytesOrDraft('guides/' + qid + '.' + k);
            }),
          );
        })
        .then(function (bs) {
          var n = bs.reduce(function (a, b) {
              return a + b.byteLength;
            }, 0),
            all = new Uint8Array(n),
            at = 0;
          bs.forEach(function (b) {
            all.set(new Uint8Array(b), at);
            at += b.byteLength;
          });
          return crypto.subtle.digest('SHA-1', all).then(function (d) {
            return [].map
              .call(new Uint8Array(d), function (x) {
                return ('0' + x.toString(16)).slice(-2);
              })
              .join('');
          });
        });
    }
    // The trial to lay over this lesson, or null (and a line in the console saying why, nothing on screen).
    function trialFits(qid, t) {
      if (!t) return Promise.resolve(null);
      if (!t['for']) {
        if (DRAFT || GUIDE) {
          console.warn(
            'trial "' + TRIAL + '" has no lesson stamp (for): not laid over a draft or a lesson given with ?guide=',
          );
          return Promise.resolve(null);
        }
        return Promise.resolve(t);
      }
      return lessonStamp(qid).then(function (h) {
        if (h === t['for']) return t;
        console.warn(
          'trial "' +
            TRIAL +
            '" was made for another lesson (' +
            String(t['for']).slice(0, 8) +
            ', these files are ' +
            (h || 'unreadable').slice(0, 8) +
            '): not laid',
        );
        return null;
      });
    }
    var mergeTrial = LC.mergeTrial;
    function load(qid, lang) {
      // The trial files are asked for with the lesson, both at once: fetched after it, one after the other, every lesson start waited
      // two more round trips (most questions have neither file). By default the board pass's result where it exists
      // (tools/board_pass.py), else the hand trial.
      var tried =
        !TRIAL || (GUIDE && TRIAL_ASKED == null)
          ? Promise.resolve(null)
          : Promise.all([
              TRIAL_ASKED == null ? getJSON('guides/trials/' + qid + '.board-pass.json') : null,
              getJSON('guides/trials/' + qid + '.' + TRIAL + '.json'),
            ]).then(function (ts) {
              return ts[0] || ts[1];
            });
      return ownGuide(qid)
        .then(function (own) {
          return Promise.all(
            own
              ? [
                  getJSON(guideFile(lang)),
                  getJSON(guideFile(lang + '.audio')),
                  getJSON(guideFile('board')),
                  lang === 'en' ? null : getJSON(guideFile('en')),
                  timingFileOf(guideFile(lang + '.timing')),
                ]
              : [
                  orDraft('guides/' + qid + '.' + lang),
                  getJSON('guides/' + qid + '.' + lang + '.audio.json'),
                  orDraft('guides/' + qid + '.board'),
                  lang === 'en' ? null : orDraft('guides/' + qid + '.en'),
                  timingFileOf('guides/' + qid + '.' + lang + '.timing.json'),
                ],
          );
        })
        .then(function (r) {
          return tried
            .then(function (t) {
              return trialFits(qid, t);
            })
            .then(function (t) {
              if (t) {
                t = JSON.parse(JSON.stringify(t));
                delete t.about;
                delete t['for'];
                r[2] = mergeTrial(r[2] || {}, t);
              }
              return r;
            });
        })
        .then(function (r) {
          // the standard notes' stamp of the files as they came (ADR 0077), before the player marks them up below (noteRoles, englishNames)
          if (r[1] && r[4] && typeof r[4] === 'object') {
            TIMINGS.set(r[1], r[4]);
            if (LC.seedDurs(r[4], r[1], DURS)) DUR_VER++;
          }
          if (r[0])
            Object.defineProperty(r[0], 'notesSig', { value: LC.notesSig(r[0], r[2] || {}), enumerable: false });
          return COLOURS_READY.then(function () {
            if (r[2]) LC.noteRoles(r[2]);
            return r;
          }); // every kept row says what it is (ADR 0053): its colour follows
        })
        .then(function (r) {
          LC.englishNames(r[0], r[3]);
          if (r[0]) Object.defineProperty(r[0], 'englishTwin', { value: r[3] || r[0], enumerable: false });
          return r;
        }); // the names on screen are English in both languages (ADR 0039)
    }
    // His reactions are recorded once and shared by every lesson in the same voice (ADR 0031). One set per TEACHER voice (2026-11-22,
    // tools/rules/teachers.json `shared_clips`): a lesson names its set in `teacher.sharedClips`; a lesson without it (written before the
    // casting, or Physics) uses "reactions-physics" (Dev/Ishaan), the set it was recorded beside. A set that isn't there plays its lines caption-only,
    // never another teacher's voice. REACT_CLIPS[set][lang] = {line: clip}.
    var REACT_SET = /^reactions(-[a-z0-9]+)*$/,
      DEFAULT_SET = 'reactions-physics',
      REACT_CLIPS = {},
      REACT_LOADS = {};
    function reactClips(set) {
      if (!REACT_LOADS[set]) {
        var clips = { hi: GD ? GD.audio(set, 'hi') : {}, en: GD ? GD.audio(set, 'en') : {} };
        if (!Object.keys(clips.hi).length && !Object.keys(clips.en).length) return Promise.resolve();
        REACT_CLIPS[set] = clips;
        REACT_LOADS[set] = Promise.resolve();
      }
      return REACT_LOADS[set];
    }
    function sharedSetOf(lesson) {
      var s = lesson && lesson.teacher && lesson.teacher.sharedClips;
      if (s === 'reactions-maths-2') s = 'reactions-maths';
      if (s === 'reactions') s = 'reactions-physics';
      return typeof s === 'string' && REACT_SET.test(s) ? s : DEFAULT_SET;
    }
    var REACT_READY = reactClips(DEFAULT_SET);
    function store(k, v) {
      try {
        if (v === undefined) return localStorage.getItem(skey(k));
        localStorage.setItem(skey(k), v);
      } catch (e) {
        return null;
      }
    }
    function h(tag, cls, html) {
      var e = document.createElement(tag);
      if (cls) e.className = cls;
      if (html != null) e.innerHTML = html;
      return e;
    }
    function esc(s) {
      return String(s).replace(/[&<>"]/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
      });
    }
    // An option as HTML: its own pictures shown as pictures, every other character escaped.
    // Picture options (chemistry structures, 8 of our questions) used to show as "<img src=…>" text.
    // What may be a picture: our assets/ files and any https address written as a plain link. An option is pasted text (a test's file), so the
    // rule is what stops data:, javascript:, http: and addresses dressed with quotes or spaces from reaching the page; a src is copied alone, so
    // nothing else of the tag can come along. A picture that isn't allowed shows nothing, as before.
    var OPT_SRC = /^(assets\/[\w\/.-]+|https:\/\/[\w.-]+(:\d+)?(\/[\w\/.\-~%+=&?#@!,;:$*()]*)?)$/;
    function optHtml(o) {
      return String(o)
        .split(/(<img\b[^>]*>)/i)
        .map(function (part) {
          var m = /^<img\b[^>]*\ssrc=["']([^"']+)["']/i.exec(part);
          if (m) return OPT_SRC.test(m[1]) ? '<img class="l5-opt-img" src="' + esc(rt.abs(m[1])) + '" alt="">' : '';
          return esc(part);
        })
        .join('');
    }
    // The question's pictures with the named parts read from them (guides/figures/<qid>.json, ADR 0029): only checked
    // boxes, and Quizrr's own spots (q.figures) win over a read part with the same name.
    function withPictureParts(q, rec) {
      var figs = (q.figures || []).map(function (f) {
        return { src: f.src, spots: Object.assign({}, f.spots || {}) };
      });
      ((rec && rec.question) || []).forEach(function (p) {
        if (!p.checked || !p.parts) return;
        var f = figs.filter(function (x) {
          return x.src === p.src;
        })[0];
        if (!f) {
          f = { src: p.src, spots: {} };
          figs.push(f);
        }
        Object.keys(p.parts).forEach(function (nm) {
          var pt = p.parts[nm];
          if (!pt.missing && !(nm in f.spots) && pt.box) f.spots[nm] = pt.box;
        });
      });
      return Object.assign({}, q, { figures: figs });
    }
    // Icons: Phosphor (MIT, loaded in index.html), one visual language for every control. Our names map to
    // Phosphor names; "fill:" uses the filled weight (play/pause read better solid).
    var ICONS = {
      full: 'corners-out',
      fullExit: 'corners-in',
      turn: 'device-rotate',
      play: 'fill:play',
      pause: 'fill:pause',
      restart: 'arrow-counter-clockwise',
      help: 'question',
      bulb: 'lightbulb',
      zap: 'fill:lightning',
      eye: 'eye',
      back: 'arrow-u-up-left',
      stepBack: 'caret-left',
      x: 'x',
      cc: 'closed-captioning',
      clock: 'clock',
      voice: 'speaker-high',
      pen: 'pencil-simple',
      tap: 'hand-tap',
      check: 'check',
      target: 'crosshair',
      follow: 'chalkboard-teacher',
      similar: 'exam',
      list: 'list',
      hand: 'hand',
      arrow: 'arrow-right',
      notebook: 'notebook',
      share: 'share-network',
      teacher: 'chalkboard-teacher',
      checkCircle: 'check-circle',
      sliders: 'sliders-horizontal',
      flag: 'flag-checkered',
      momentFlag: 'flag',
      skip: 'skip-forward',
      info: 'info',
      eliminate: 'funnel-simple',
      caret: 'caret-down',
    };
    // The filled weight, as inline shapes (audit 2026-11-11, A3): the whole filled icon font (129 KB + 13 KB of css) was fetched for the
    // play, pause and lightning icons and the intro's few. Phosphor's own fill outlines (@phosphor-icons/core 2.1.1, MIT, 256-unit grid),
    // in the <i> the font used, so sizes, colours and the checks that read an icon's name stay as they were. A filled icon not here
    // (an intro scene naming a new one) shows in the regular weight: never a blank.
    var FILLED = {
      'arrow-counter-clockwise':
        'M224,128a96,96,0,0,1-94.71,96H128A95.38,95.38,0,0,1,62.1,197.8a8,8,0,0,1,11-11.63A80,80,0,1,0,71.43,71.39a3.07,3.07,0,0,1-.26.25L60.63,81.29l17,17A8,8,0,0,1,72,112H24a8,8,0,0,1-8-8V56A8,8,0,0,1,29.66,50.3L49.31,70,60.25,60A96,96,0,0,1,224,128Z',
      'arrow-right':
        'M221.66,133.66l-72,72A8,8,0,0,1,136,200V136H40a8,8,0,0,1,0-16h96V56a8,8,0,0,1,13.66-5.66l72,72A8,8,0,0,1,221.66,133.66Z',
      'caret-left': 'M168,48V208a8,8,0,0,1-13.66,5.66l-80-80a8,8,0,0,1,0-11.32l80-80A8,8,0,0,1,168,48Z',
      'chalkboard-teacher':
        'M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H53.39a8,8,0,0,0,7.23-4.57,48,48,0,0,1,86.76,0,8,8,0,0,0,7.23,4.57H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM104,168a32,32,0,1,1,32-32A32,32,0,0,1,104,168Zm112,32H159.43a63.93,63.93,0,0,0-13.16-16H192a8,8,0,0,0,8-8V80a8,8,0,0,0-8-8H64a8,8,0,0,0-8,8v96a8,8,0,0,0,6,7.75A63.72,63.72,0,0,0,48.57,200H40V56H216Z',
      'check-circle':
        'M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm45.66,85.66-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32Z',
      eye: 'M247.31,124.76c-.35-.79-8.82-19.58-27.65-38.41C194.57,61.26,162.88,48,128,48S61.43,61.26,36.34,86.35C17.51,105.18,9,124,8.69,124.76a8,8,0,0,0,0,6.5c.35.79,8.82,19.57,27.65,38.4C61.43,194.74,93.12,208,128,208s66.57-13.26,91.66-38.34c18.83-18.83,27.3-37.61,27.65-38.4A8,8,0,0,0,247.31,124.76ZM128,168a40,40,0,1,1,40-40A40,40,0,0,1,128,168Z',
      'flag-checkered':
        'M227.32,48.75A8,8,0,0,0,218.76,50c-28,24.22-51.72,12.48-79.21-1.13C111.07,34.76,78.78,18.79,42.76,50h0A8,8,0,0,0,40,56V224a8,8,0,0,0,16,0V179.77c26.79-21.16,49.87-9.75,76.45,3.41,16.4,8.11,34.06,16.85,53,16.85,13.93,0,28.54-4.75,43.82-18a8,8,0,0,0,2.76-6V56A8,8,0,0,0,227.32,48.75ZM56,160.44V109.88c16.85-11.28,32.64-11.59,48-7.34v51.74C88.87,150.47,72.87,150.71,56,160.44ZM104,50.87c9.25,2.83,18.61,7.45,28.45,12.32,11.26,5.57,23.11,11.43,35.55,14.56v51.74c15.35,4.25,31.14,3.94,48-7.35v50.11c-16.87,13.32-32.27,13.72-48,8.91V129.49c-21.62-6-42.38-21-64-26.95Z',
      hand: 'M216,64v90.93c0,46.2-36.85,84.55-83,85.06A83.71,83.71,0,0,1,72.6,215.4C50.79,192.33,26.15,136,26.15,136a16,16,0,0,1,6.53-22.23c7.66-4,17.1-.84,21.4,6.62l21,36.44a6.09,6.09,0,0,0,6,3.09l.12,0A8.19,8.19,0,0,0,88,151.74V48a16,16,0,0,1,16.77-16c8.61.4,15.23,7.82,15.23,16.43V112a8,8,0,0,0,8.53,8,8.17,8.17,0,0,0,7.47-8.25V32a16,16,0,0,1,16.77-16c8.61.4,15.23,7.82,15.23,16.43V120a8,8,0,0,0,8.53,8,8.17,8.17,0,0,0,7.47-8.25V64.45c0-8.61,6.62-16,15.23-16.43A16,16,0,0,1,216,64Z',
      'hand-pointing':
        'M224,104v50.93c0,46.2-36.85,84.55-83,85.06A83.71,83.71,0,0,1,80.6,215.4C58.79,192.33,34.15,136,34.15,136a16,16,0,0,1,6.53-22.23c7.66-4,17.1-.84,21.4,6.62l21,36.44a6.09,6.09,0,0,0,6,3.09l.12,0A8.19,8.19,0,0,0,96,151.74V32a16,16,0,0,1,16.77-16c8.61.4,15.23,7.82,15.23,16.43V104a8,8,0,0,0,8.53,8,8.17,8.17,0,0,0,7.47-8.25V88a16,16,0,0,1,16.77-16c8.61.4,15.23,7.82,15.23,16.43V112a8,8,0,0,0,8.53,8,8.17,8.17,0,0,0,7.47-8.25v-7.28c0-8.61,6.62-16,15.23-16.43A16,16,0,0,1,224,104Z',
      'hand-tap':
        'M64,64a48,48,0,0,1,96,0,8,8,0,0,1-16,0,32,32,0,0,0-64,0,8,8,0,0,1-16,0Zm143.23,56c-8.61.4-15.23,7.82-15.23,16.43v7.28a8.17,8.17,0,0,1-7.47,8.25,8,8,0,0,1-8.53-8V120.45c0-8.61-6.62-16-15.23-16.43A16,16,0,0,0,144,120v15.73a8.17,8.17,0,0,1-7.47,8.25,8,8,0,0,1-8.53-8V64.45c0-8.61-6.62-16-15.23-16.43A16,16,0,0,0,96,64V183.74a8.19,8.19,0,0,1-6.72,8.16l-.12,0a6.09,6.09,0,0,1-6-3.09l-21-36.44c-4.3-7.46-13.74-10.57-21.4-6.62A16,16,0,0,0,34.15,168L65.1,228.05A8,8,0,0,0,72,232H208a8,8,0,0,0,7.16-4.42c.36-.72,8.84-15.06,8.84-40.65V136A16,16,0,0,0,207.23,120Z',
      lightbulb:
        'M176,232a8,8,0,0,1-8,8H88a8,8,0,0,1,0-16h80A8,8,0,0,1,176,232Zm40-128a87.55,87.55,0,0,1-33.64,69.21A16.24,16.24,0,0,0,176,186v6a16,16,0,0,1-16,16H96a16,16,0,0,1-16-16v-6a16,16,0,0,0-6.23-12.66A87.59,87.59,0,0,1,40,104.49C39.74,56.83,78.26,17.14,125.88,16A88,88,0,0,1,216,104Zm-32.11-9.34a57.6,57.6,0,0,0-46.56-46.55,8,8,0,0,0-2.66,15.78c16.57,2.79,30.63,16.85,33.44,33.45A8,8,0,0,0,176,104a9,9,0,0,0,1.35-.11A8,8,0,0,0,183.89,94.66Z',
      lightning:
        'M213.85,125.46l-112,120a8,8,0,0,1-13.69-7l14.66-73.33L45.19,143.49a8,8,0,0,1-3-13l112-120a8,8,0,0,1,13.69,7L153.18,90.9l57.63,21.61a8,8,0,0,1,3,12.95Z',
      pause:
        'M216,48V208a16,16,0,0,1-16,16H160a16,16,0,0,1-16-16V48a16,16,0,0,1,16-16h40A16,16,0,0,1,216,48ZM96,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16H96a16,16,0,0,0,16-16V48A16,16,0,0,0,96,32Z',
      play: 'M240,128a15.74,15.74,0,0,1-7.6,13.51L88.32,229.65a16,16,0,0,1-16.2.3A15.86,15.86,0,0,1,64,216.13V39.87a15.86,15.86,0,0,1,8.12-13.82,16,16,0,0,1,16.2.3L232.4,114.49A15.74,15.74,0,0,1,240,128Z',
      question:
        'M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,168a12,12,0,1,1,12-12A12,12,0,0,1,128,192Zm8-48.72V144a8,8,0,0,1-16,0v-8a8,8,0,0,1,8-8c13.23,0,24-9,24-20s-10.77-20-24-20-24,9-24,20v4a8,8,0,0,1-16,0v-4c0-19.85,17.94-36,40-36s40,16.15,40,36C168,125.38,154.24,139.93,136,143.28Z',
      'sliders-horizontal':
        'M32,80a8,8,0,0,1,8-8H77.17a28,28,0,0,1,53.66,0H216a8,8,0,0,1,0,16H130.83a28,28,0,0,1-53.66,0H40A8,8,0,0,1,32,80Zm184,88H194.83a28,28,0,0,0-53.66,0H40a8,8,0,0,0,0,16H141.17a28,28,0,0,0,53.66,0H216a8,8,0,0,0,0-16Z',
    };
    // An icon as data, the one place its class and shape are decided: written as HTML by iconHtml, rendered by React by ui/Icon.jsx
    function fillSpec(n, cls) {
      return FILLED[n] ? { cls: cls + ' ph-' + n, path: FILLED[n] } : { cls: 'ph ph-' + n + ' ' + cls };
    }
    function iconSpec(name, size) {
      var n = ICONS[name] || name,
        spec = /^fill:/.test(n) ? fillSpec(n.replace(/^fill:/, ''), 'l5-i') : { cls: 'ph ph-' + n + ' l5-i' };
      spec.size = size || 16;
      return spec;
    }
    function iconHtml(spec, style) {
      return (
        '<i class="' +
        spec.cls +
        '"' +
        style +
        ' aria-hidden="true">' +
        (spec.path
          ? '<svg viewBox="0 0 256 256" width="1em" height="1em" fill="currentColor" style="display:block"><path d="' +
            spec.path +
            '"/></svg>'
          : '') +
        '</i>'
      );
    }
    function icon(name, size) {
      var spec = iconSpec(name, size);
      return iconHtml(spec, ' style="font-size:' + spec.size + 'px"');
    }
    // Any text that can hold maths goes through this: readable at once, typeset when MathJax is ready (js/math-text.js). A panel typeset only
    // "if MathJax is already there" stayed raw TeX for the whole lesson when the tab mounted first.
    function mathIn(node) {
      if (node && rt.MathText && /[$\\]/.test(node.textContent)) rt.MathText.typeset(node);
    }
    function plainMath(t) {
      t = String(t == null ? '' : t);
      if (!rt.MathText || !/[$\\]/.test(t)) return t;
      return t.replace(/\\\$|\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g, function (m, a, b) {
        return m === '\\$' ? '$' : rt.MathText.flat(a || b);
      });
    }

    // ---------- word timing from the clip (pauses + punctuation) ----------
    // A decoded clip is about ten times its mp3, and word timing only needs where the voice sounds: decoded buffers kept for good came to
    // about 60 MB for Q52 in Hinglish and 80 MB after a language switch. So a clip's buffer lives only inside decode (it goes out of scope as soon as shapeOf
    // returns) and the answer kept is the clip's shape, a few numbers. What a later play needs from the network is the mp3 itself, so
    // those are kept, up to HOLD_BYTES, least recently used out first: a warmed clip starts without asking the network.
    // At most two clips (decodeFree) are being fetched and decoded, so warming up can't pile buffers up; the line being said goes first.
    var AC = null,
      decoded = {},
      held = {},
      heldBytes = 0,
      heldTick = 0,
      HOLD_BYTES = 10 * 1024 * 1024,
      decodeFree = 2,
      decodeLine = [];
    function hold(src, blob) {
      if (held[src]) return;
      held[src] = { blob: blob, url: URL.createObjectURL(blob), t: ++heldTick };
      heldBytes += blob.size;
      while (heldBytes > HOLD_BYTES) {
        var keys = Object.keys(held).filter(function (k) {
          return k !== src;
        });
        if (!keys.length) break;
        var old = keys.reduce(function (a, k) {
          return held[k].t < held[a].t ? k : a;
        }, keys[0]);
        heldBytes -= held[old].blob.size;
        URL.revokeObjectURL(held[old].url);
        delete held[old];
      }
    }
    function heldUrl(src) {
      var c = held[src];
      if (!c) return null;
      c.t = ++heldTick;
      return c.url;
    }
    var fetching = {};
    function clipBlob(src) {
      if (held[src]) return Promise.resolve(held[src].blob);
      if (fetching[src]) return fetching[src];
      var got = GD
        ? GD.clip(src)
        : fetch(src).then(function (r) {
            if (!r.ok) throw new Error(src + ': ' + r.status);
            return r.blob();
          });
      var p = (fetching[src] = got.then(
        function (bl) {
          delete fetching[src];
          hold(src, bl);
          return bl;
        },
        function (e) {
          delete fetching[src];
          throw e;
        },
      ));
      return p;
    }
    function local(src) {
      // the clip as an in-memory URL (seekable anywhere); the original URL if that fails
      return clipBlob(src)
        .then(function () {
          return heldUrl(src) || curl(src);
        })
        .catch(function () {
          return curl(src);
        });
    }
    function nextDecode() {
      while (decodeFree > 0 && decodeLine.length) {
        decodeFree--;
        decodeLine.shift().go();
      }
    }
    // A wait on the network or on the media element always has a way out: `p`, or `orElse` after `ms` of wall time. A stalled connection
    // sends no event at all (no loadedmetadata, no error, no stalled before the clip has started), so a wait on an event alone froze the
    // lesson before a line began, after a wrong pick, or for every later line once both decode slots held a hung fetch (audit 2026-11-10,
    // finding 5). Wall time, not the board clock: the network doesn't wait for the lesson's speed.
    function within(p, ms, orElse) {
      var t;
      return Promise.race([
        p,
        new Promise(function (r) {
          t = setTimeout(function () {
            r(orElse);
          }, ms);
        }),
      ]).then(function (v) {
        clearTimeout(t);
        return v;
      });
    }
    // How long a line may wait for its clip's length (metadata) and for its word timing (the decoded shape), from the line's own estimated length
    // (`est`): a little for a short line, never past the freeze a student would notice. Past it the line goes on its estimate, as timed captions.
    function metaWait(est) {
      return Math.min(4000, Math.max(1500, est / 2));
    }
    function shapeWait(est) {
      return Math.min(2500, Math.max(800, est / 4));
    } // the voice is already playing meanwhile, so the board's wait is kept short
    var TIMINGS = new WeakMap();
    var TIMING_WARNS = !!import.meta.env.DEV;
    function warnTiming(m) {
      console.warn(m);
    }
    function exactTimingFor(player, src, say, dur) {
      var file = player && player.clips ? TIMINGS.get(player.clips) : null;
      return file ? LC.exactTiming(file, src, say, dur, TIMING_WARNS ? warnTiming : null) : null;
    }
    function timingFileOf(url) {
      return within(getJSON(url), 3000, null).catch(function () {
        return null;
      });
    }
    var DURS = {},
      SHAPES = {},
      DUR_VER = 0; // each decoded clip's length and voice shape (decode): the steps bar's times are the clips' own (P.timeline)
    var DECODE_MS = 15000; // one clip's fetch and decode: past this its slot is freed for the next (a later play tries again)
    function decode(src, first) {
      // the clip's shape (null if it can't be had; that is not remembered, so a later play tries again)
      if (decoded[src]) {
        if (first)
          decodeLine.some(function (w, i) {
            if (w.src !== src) return false;
            decodeLine.unshift(decodeLine.splice(i, 1)[0]);
            return true;
          });
        return decoded[src];
      }
      decoded[src] = new Promise(function (go) {
        decodeLine[first ? 'unshift' : 'push']({ src: src, go: go });
        nextDecode();
      })
        .then(function () {
          return within(
            clipBlob(src)
              .then(function (bl) {
                return bl.arrayBuffer();
              })
              .then(function (buf) {
                AC = AC || new rt.AudioContext();
                return new Promise(function (res, rej) {
                  AC.decodeAudioData(buf, res, rej);
                });
              })
              .then(shapeOf),
            DECODE_MS,
            null,
          );
        })
        .then(
          function (shape) {
            decodeFree++;
            nextDecode();
            if (!shape) delete decoded[src];
            else if (!SHAPES[src]) {
              SHAPES[src] = shape;
              DURS[src] = shape.dur;
              DUR_VER++;
            }
            return shape;
          },
          function () {
            decodeFree++;
            nextDecode();
            delete decoded[src];
            return null;
          },
        );
      return decoded[src];
    }
    function shapeOf(ab) {
      // where the voice sounds in a clip: all that word timing needs from it
      var ch = ab.getChannelData(0),
        sr = ab.sampleRate,
        hop = Math.round(sr * 0.01),
        n = Math.floor(ch.length / hop),
        rms = new Float32Array(n),
        i,
        j;
      for (i = 0; i < n; i++) {
        var sum = 0;
        for (j = i * hop; j < (i + 1) * hop; j++) sum += ch[j] * ch[j];
        rms[i] = Math.sqrt(sum / hop);
      }
      var sorted = Array.from(rms).sort(function (a, b) {
          return a - b;
        }),
        thr = Math.max(0.006, sorted[Math.floor(n * 0.9)] * 0.12);
      var segs = [],
        cur = null;
      for (i = 0; i < n; i++)
        if (rms[i] > thr) {
          if (cur && i - cur.e <= 12) cur.e = i;
          else {
            cur = { s: i, e: i };
            segs.push(cur);
          }
        }
      segs = segs
        .filter(function (s) {
          return s.e - s.s >= 4;
        })
        .map(function (s) {
          return { s: s.s * 10, e: (s.e + 1) * 10 };
        });
      return { segs: segs, dur: ab.duration * 1000 };
    }
    function analyse(shape, say) {
      var segs = shape.segs,
        i,
        toks = tokens(say),
        dur = shape.dur;
      if (!segs.length || !toks.length) return null;
      var phrases = [[]];
      toks.forEach(function (t, k) {
        phrases[phrases.length - 1].push(t);
        if (t.brk && k < toks.length - 1) phrases.push([]);
      });
      var voicedTotal = segs.reduce(function (a, s) {
          return a + s.e - s.s;
        }, 0),
        Wt = toks.reduce(function (a, t) {
          return a + t.wt;
        }, 0);
      function voicedToReal(v) {
        for (var i = 0; i < segs.length; i++) {
          var d = segs[i].e - segs[i].s;
          if (v <= d) return segs[i].s + v;
          v -= d;
        }
        return segs[segs.length - 1].e;
      }
      var gaps = [];
      for (i = 0; i + 1 < segs.length; i++) gaps.push({ s: segs[i].e, e: segs[i + 1].s });
      // Each break in the text (a sentence end, a comma) is put on a real pause in the audio. Matching each break to
      // the gap nearest its estimate, one by one, picked short dips inside words (a stop consonant, ~100-150 ms) over
      // the real pause a little further on (a voice pauses ~300-500 ms between sentences): Q48's sentence ends came out
      // 0.3-0.6 s early, so the voice was held mid-word and a re-asked question replayed the end of the sentence before
      // it. So all breaks are matched at once, in order (a small dynamic programme), and a gap too short for its kind of
      // break costs as much as missing it.
      var B = [],
        acc = 0;
      for (var p = 0; p < phrases.length - 1; p++) {
        acc += phrases[p].reduce(function (a, t) {
          return a + t.wt;
        }, 0);
        B.push({ te: voicedToReal((acc / Wt) * voicedTotal), brk: phrases[p][phrases[p].length - 1].brk });
      }
      var MISS = 600,
        memo = {};
      function gcost(k, g) {
        var len = gaps[g].e - gaps[g].s,
          mid = (gaps[g].s + gaps[g].e) / 2,
          off = Math.abs(mid - B[k].te);
        if (off > dur * 0.3) return Infinity;
        return off - 0.6 * Math.min(len, 500) + (len < (B[k].brk === 2 ? 220 : 120) ? 700 : 0);
      }
      function best(k, g) {
        // the cheapest way to place breaks k.. on gaps g..: [cost, choice per break]
        if (k === B.length) return [0, []];
        var key = k + ':' + g;
        if (memo[key]) return memo[key];
        var r = best(k + 1, g),
          out = [r[0] + MISS, [-1].concat(r[1])]; // break k on no pause (its estimate)
        if (g < gaps.length) {
          var sk = best(k, g + 1); // gap g is not a break
          if (sk[0] < out[0]) out = sk;
          var c = gcost(k, g);
          if (c < Infinity) {
            var t = best(k + 1, g + 1);
            if (c + t[0] < out[0]) out = [c + t[0], [g].concat(t[1])];
          }
        }
        return (memo[key] = out);
      }
      var pick = best(0, 0)[1],
        cuts = [],
        prevE = segs[0].s;
      B.forEach(function (bk, k) {
        var c = pick[k] >= 0 ? gaps[pick[k]] : { s: Math.max(bk.te, prevE + 50), e: Math.max(bk.te, prevE + 50) };
        cuts.push(c);
        prevE = c.e;
      });
      var words = [],
        start = segs[0].s;
      phrases.forEach(function (ph, k) {
        var end = k < cuts.length ? cuts[k].s : segs[segs.length - 1].e;
        words = words.concat(spread(ph, start, Math.max(start + 50, end), segs));
        if (k < cuts.length) start = cuts[k].e;
      });
      return new Timing(words, dur);
    }

    // Captions show what is meant (Br⁺, CH₃) where `say` spells it for the voice: formulaAt/capGroups/pretty
    // in js/lesson-core.js.

    // Ready diagram parts (guides/diagram-presets.json), shared by every lesson: `use {name, at, scale}`.
    var PRESETS = {};
    // Every word and phrase the player says or writes by itself (guides/language.json, ADR 0028): nothing in this file
    var langIn,
      LANG_READY = new Promise(function (r) {
        langIn = r;
      });
    function loadLanguage() {
      // shared with js/load.js, so a message about failing to load has its words too
      return rt.GSLoad.language().then(function (d) {
        if (!d) throw new Error('guides/language.json');
        LC.setLanguage(d);
        langIn();
      });
    }
    loadLanguage().catch(function () {});
    // The board's colours by role (guides/board-colors.json, ADR 0053), written once into the page's --wb-* variables for both themes: every
    // line, kept row, mark, diagram tone and his hand takes its colour from the data (a role's old tone name, `ink` `good` `bad` `accent`
    // `muted`, is the same variable), and the notes page's own paper colours (PAPER) get the roles' paper shades. css/lesson5.css holds
    // the same values for what shows before this arrives. A file that can't be read
    // leaves those values: never a reason not to start.
    var COLOURS_READY = getJSON('guides/board-colors.json').then(function (d) {
      if (d) applyColours(d);
    });
    function applyColours(d) {
      LC.setPalette(d);
      rt.WB.PALETTE = d;
      var R = d.roles || {};
      var of = function (r, th) {
        var x = R[r] || {};
        return x[th] || (x.same && R[x.same] && R[x.same][th]) || null;
      };
      var vars = function (th, tones) {
        return Object.keys(R)
          .reduce(function (out, r) {
            var c = of(r, th),
              hl = R[r].highlight && R[r].highlight[th];
            if (c) {
              out.push('--wb-' + r + ':' + c);
              if (tones && R[r].tone) out.push('--wb-' + R[r].tone + ':' + c);
            }
            if (c && R[r].core && R[r].core[th]) out.push('--wb-' + r + '-core:' + R[r].core[th]); // the laser's hot core (a light, not ink)
            if (hl && tones) out.push('--wb-hl:' + hl);
            return out;
          }, [])
          .join(';');
      };
      var st = document.getElementById('wb-roles');
      if (!st) {
        st = document.createElement('style');
        st.id = 'wb-roles';
        document.head.appendChild(st);
        rt.own(st);
      }
      st.textContent =
        '.l5-launch, .l5-modal {' +
        vars('light', true) +
        '}\n:where(.qis-frame).dark .l5-launch, :where(.qis-frame).dark .l5-modal {' +
        vars('board', true) +
        '}';
      PAPER = PAPER.replace('}', ';' + vars('paper', false) + '}'); // the roles' own variables only: a notes style's ink (notebook.js inked) still wins
    }
    function T(group, key, vals) {
      return LC.fill(((LC.language() || {})[group] || {})[key], vals);
    } // a text from it, filled in
    function U(key, vals) {
      return esc(T('player', key, vals));
    } // the player's own words (`player`), ready for HTML
    var PRESETS_READY = getJSON('guides/diagram-presets.json').then(
      function (p) {
        if (p && p.presets) PRESETS = p.presets;
        if (p && p.parts && rt.DiagramEngine) rt.DiagramEngine.setParts(p.parts);
      },
      function () {},
    );
    // A benzene ring with groups at positions, as SMILES for SmilesDrawer: c1(C)c(C)cccc1
    function ringSpec(it) {
      var smi = '',
        idx = 0,
        positions = {},
        labels = {};
      for (var p = 1; p <= 6; p++) {
        smi += 'c' + (p === 1 || p === 6 ? '1' : '');
        positions[p] = idx++;
        if (it.subs && it.subs[p]) {
          smi += '(C)';
          labels[idx++] = String(it.subs[p]);
        }
      }
      return { smiles: smi, bond: 78, labels: labels, positions: positions, orient: { top: 1, clockwise: 2 } };
    }

    // ---------- one player per question ----------
    function Player(q, lesson, clips, extra, ctx, langs, lang) {
      LC.formulaScope(q && q.subject); // an ion's charge in captions only for a chemistry question (lesson-core formulaAt)
      this.q = q;
      this.lesson = lesson;
      this.clips = clips || {};
      this.extra = extra || {};
      this.ctx = ctx;
      this._sig = (lesson && lesson.notesSig) || null; // the stamp the standard notes must carry (ADR 0077; P.load takes it as the files came)
      // QIS fix #20(a) (2026-11-21): a sketch entry's own `replaces` (Q121: NH3+ over NH2) becomes the `replaces` of the draws part that shows it,
      // so the old part is hidden as a draws `replaces` already hides one (js/diagram-engine.js drawsReplaces; a lesson with none: the same draws)
      if (rt.DiagramEngine && rt.DiagramEngine.drawsReplaces && this.extra.draws) {
        var dsr = [].concat(this.extra.diagrams || [], this.extra.diagram ? [this.extra.diagram] : []);
        dsr.forEach(function (d) {
          if (d && d.scene) this.extra.draws = rt.DiagramEngine.drawsReplaces(d.scene, this.extra.draws);
        }, this);
      }
      var me = this; // the pictures' named parts arrive before any pointing (that waits for the lesson to start)
      getJSON('guides/figures/' + q.id + '.json').then(
        function (rec) {
          if (rec && me.q === q) me.q = withPictureParts(q, rec);
        },
        function () {},
      );
      this.langs = langs;
      this.lang = lang;
      this.view = ''; // prototype: "view as a student who…"
      this.cfg = Object.assign({}, DEFAULTS, this.extra.behaviour || {});
      if (PHONE_ASKED) this.cfg.phoneLayout = true;
      this.scaledPhone = PHONE_DEVICE && !this.cfg.phoneLayout;
      if (STEPS_OFF) this.cfg.steps = false;
      if (GIVENS) {
        this.cfg.givensAfterReading = GIVENS === 'after';
        this.cfg.givensTrail = GIVENS === 'trail';
      }
      this.pen = LC.penOpts(this.cfg.pen);
      this.teacher = (lesson.teacher && lesson.teacher.name) || ''; // always in the lesson data (the compiler sets it); no name since 2026-11-21
      this.sharedSet = sharedSetOf(lesson); // whose voice says the shared lines (reactions, openings, check-ins): this lesson's teacher's
      this.teacherGender = (lesson.teacher && lesson.teacher.gender) || ''; // a female teacher says a shared line's `_female` twin (P.ciSay)
      this.sharedReady = reactClips(this.sharedSet);
      this.clock = new rt.WB.Clock();
      this.run = 0;
      this.mode = 'idle';
      this.audio = null;
      this.teacherView = null;
      this.S = null;
      this.build();
    }
    var P = Player.prototype;

    // Two pieces of UI: a compact launch card inside the Quizrr tab (this.el), and the lesson itself in
    // a full-screen view (this.modal) so the board, the question, the captions and the controls all fit
    // on one screen with no page scrolling.
    // The thumbnail's play mark (card 3, 2026-11-12): a ring and an equilateral triangle, centred by its CENTROID, not its box. A triangle's
    // box centre sits w/2 from its base but its visual weight sits at the centroid, w/3 from the base, so a box-centred triangle looks pushed
    // left (the owner: "no proper alignment"). Placing the centroid on the ring's centre moves it w/6 right of box-centred. Round joins grow an
    // equilateral triangle evenly on every side (its centroid is its incentre), so they keep that centre.
    P.build = function () {
      var self = this,
        L = this.lesson;
      // The launch card (owner, 2026-11-12; card 3 the same day): exactly what the platform will show, nothing of the prototype. A thumbnail
      // that is a real still of this lesson's board (P.thumb), the product's name and a play mark on it, the question as the student would ask
      // it, one line about what they did, one Start button and the other ways. What the product is sits behind the (i) in the card's corner.
      // A section, not a button: a click on it still opens the lesson (tools and tests rely on it), but only the thumbnail, Start and the ways
      // react to the pointer, each on its own (owner: the card is a container); the keyboard and a screen reader get one real button, Start.
      // React: the launch card (ui/LaunchCard.jsx). The engine keeps its model: this.launchSet(what changed)
      var launch = rt.ui.launch(this, { iconSpec: iconSpec, mathIn: mathIn }, { startLabel: T('player', 'start') });
      var el = (this.el = launch.host);
      this.launchSet = launch.set;
      var modal = (this.modal = h('div', 'l5-modal'));
      modal.hidden = true;
      // React: the lesson window's markup (ui/LessonWindow.jsx), rendered once; its islands' stores are in this.win
      var win = (this.win = rt.ui.lessonWindow(modal, this, {
        t: T,
        iconSpec: iconSpec,
        assets: { logo: logoUrl, logoDark: logoDarkUrl },
        langs: self.langs.map(function (l) {
          return {
            code: l,
            label: LANGS[l] || l,
            on: l === self.lang,
            short: (((LC.language() || {}).player || {}).langShort || {})[l] || '',
          };
        }),
      }));
      var $ = function (s) {
        return modal.querySelector(s);
      };
      this.$ = $;
      this.ui = $('.l5');
      this.ui.dataset.lang = this.lang;
      this.svg = $('.l5-board');
      this.renderQuestion();
      // React: the bar's notes button, Close, the flag, Skip reading, Play, Start over, full screen, the languages, the detour's Back, the
      // raised hand, the help chip and Follow are ui/LessonWindow.jsx's buttons; they call the Player's own methods.
      rt.on(window, 'gs-notebook-closed', function () {
        self.unhold('notes');
      }); // js/notebook.js close()
      // React: the card's click (it opens the lesson) and the (i) popover are ui/LaunchCard.jsx's
      this.card();
      this.an = rt.QisAnalytics.create(this);
      this.hook();
      modal.addEventListener('click', function (e) {
        if (e.target === modal) self.requestClose();
      }); // click outside the lesson
      // the flag's label on a laptop; on a touch screen its icon, with a dot until the student has used it once (owner 2026-11-22, ADR 0077)
      this.ui.dataset.touch = PHONE_DEVICE ? '1' : '';
      this.layoutNow();
      rt.on(window, 'gs-layout', function () {
        self.layoutNow();
        self.fitPhoneK();
        if (self.layoutNow() === 'scaled') self.showTurn();
      }); // js/qis-host.js: the page's place.mode
      this.ui.dataset.flagUsed = store(FLAG_USED) ? '1' : '';
      // Another tab or app (Suyash's rule, 2026-12-09): leaving must NOT stop the walk. The browser stops the board's
      // clock (animation frames) but not the audio, and the lesson's voice time is read from the audio element's own
      // clock (P.beat's now()), while the board clock keeps real time through a stall (board.js, the Clock's stall
      // watchdog) — so the lesson goes on with the voice while the student is away, and on return the board is
      // already where the voice is. An earlier rule paused the lesson on leaving: the student came back to a walk
      // that had stopped, and the silenced tab was the kind a phone browser freezes or throws away (the page then
      // reloads and the walk is gone). So visibility changes no longer touch playback at all; _autoPaused stays
      // in the code (the pause nudge reads it) and is simply never set by a tab switch any more.
      this._online = function () {
        var w = self._warm;
        if (w) {
          w.next = w.pos;
          self.warmOn();
        }
      };
      this._vis = function () {
        // Deliberately nothing: the tab hiding or showing never pauses or resumes the lesson (the rule above).
        // The handler stays registered (P.open/P.close add and remove it) so the wiring around it is unchanged.
      };
      // Full screen on every small screen, touch or not (owner 2026-11-22): css shows the button in the column layout and while full screen is
      // on (so it can always be left), never on a laptop's own layout. Where a page element can't go full screen (an iPhone) the laptop's layout
      // fills the window instead (P.toggleFull; in QIS the page does it, place.mode 'window'). A page that sends no place.mode can't: hidden.
      var full = $('.l5-full');
      full.hidden = false;
      this.paintFull(false);
      rt.on(window, 'gs-fullscreen', function (e) {
        var d = e.detail || {};
        if (d.supported === false && !(rt.QisHost && rt.QisHost.layout)) full.hidden = true;
        self.paintFull(d.on);
      }); // QIS: js/qis-host.js
      var ownFull = function () {
        if (QIS) return;
        if (!fullscreenOn() && screen.orientation && screen.orientation.unlock) {
          try {
            screen.orientation.unlock();
          } catch (x) {}
        }
        self.paintFull(fullscreenOn());
      };
      rt.on(document, 'fullscreenchange', ownFull);
      rt.on(document, 'webkitfullscreenchange', ownFull);
      rt.on(window, 'resize', function () {
        self.layoutNow();
      }); // a window made narrow or wide: the column or the laptop's layout
      if (this.scaledPhone) {
        var turned = function () {
          if (!devicePortrait()) self.hideTurn();
          self.fitPhoneK();
        };
        if (screen.orientation && screen.orientation.addEventListener) rt.on(screen.orientation, 'change', turned);
        rt.on(window, 'orientationchange', turned);
        rt.on(window, 'resize', turned);
        this.fitPhoneK();
      }
      // React: the settings menu (ui/SettingsMenu.jsx); the speed it sets is P.setSpeed
      if (window.ResizeObserver)
        new ResizeObserver(function () {
          self.fitHeadState();
          self.fitBanner();
          self.fitNotes();
        }).observe($('.l5-head')); // the state line's room changes with the window
      // The caption strip is not shown (owner, 2026-11-12): P.caption still keeps the words and their timing, and ?captions=1 puts the strip back
      // in the bar (an aid for someone who cannot hear the voice; there is no button for it). A lesson with lines not voiced yet shows it too.
      this.capsFor();
      this.$('.l5-cap').dataset.nov = T('player', 'noVoice'); // the strip's tag on a line with no clip (css: attr(data-nov))
      this.$('.l5-cap').dataset.novShort = T('player', 'noVoiceShort'); // a phone's (css: attr(data-nov-short))
      // a press anywhere else in the lesson (panel, captions…) closes an open menu, and he carries on
      this.ui.addEventListener('pointerdown', function (e) {
        self._viaKey = false; // a press (mouse or finger) puts the focus where it is, not the keyboard (P.seekKey)
        if (!e.target.closest('.l5-menu, .l5-raise, .l5-board, .l5-help')) self.closeMenu();
        if (!e.target.closest('.l5-routes')) self.routeSheet(false);
        // the first-time hint about answering on the board: any press outside it means "got it"
        if (!e.target.closest('.l5-coach')) self.closeCoach(true);
      });
      this._key = function (e) {
        if (self.modal.hidden || self.covered()) return; // the notes page (or another dialog) over the lesson has the keys
        if (e.key === 'Tab') self._viaKey = true; // the focus is moving by the keyboard from here (P.seekKey)
        if (self._ci && self.ciKeys(e)) return; // the check-in's keys (Enter, Esc, arrows while a line is being picked)
        if (e.key === 'Escape' && self._intro) {
          e.preventDefault();
          self._intro.skip();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          self.escape();
        } else if (e.key === 'Tab') self.trapTab(e);
        else if (self.seekKey(e))
          return; // the steps bar's keys (S23): arrows, Home/End, and Up/Down/Enter on the bar itself
        else if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName)) {
          e.preventDefault();
          self.toggle();
        }
      };
      this.stepsWire();
      this.engineUp();
    };
    // The board's parts: fonts, ink, MathJax, words, and for this lesson molecules and maths outlines if it has them. Whichever try gets
    // there first wins: Retry starts a new one without giving up on one that may only be slow.
    P.molecules = function (lesson) {
      return /"smiles":|"type":"ring"/.test(JSON.stringify([lesson || this.lesson, this.extra]))
        ? rt.WB.ensureSmiles()
        : Promise.resolve();
    };
    P.outlinesFor = function (data) {
      var need = false,
        seen = {};
      try {
        var b = new rt.WB.Board(document.createElementNS('http://www.w3.org/2000/svg', 'svg'), {
          font: this._font,
          clock: { tickers: [] },
          tools: false,
        }); // a throwaway, to try the maths on, off the real clock
        var font = this._font;
        (function walk(o, key) {
          if (need) return;
          if (typeof o === 'string') {
            (o.match(/\$[^$]+\$/g) || []).forEach(function (m) {
              var t = m.slice(1, -1);
              if (!seen[t]) {
                seen[t] = 1;
                need = need || b.needsOutlines(t);
              }
            });
            // A character written as PLAIN text (a rough note's "∵" or "↔", a label) that no handwriting font has comes from MathJax's outlines too
            // (Board.text), and used to come out as "?" when no `$…$` of the lesson had made the page load them (F5, rh5 review: Q81's board and
            // notes; Q77 drew its ∵ only because it also had maths). Only the keys that are WRITTEN count (the board's own list of text-bearing keys, as tools/seeing.py LABEL_KEYS), never ids, refs or spoken text; Devanagari is never on the board (ADR 0039).
            if (
              !need &&
              /^(board|text|t|label|labels|head|cells|title|name|note|sign|points|choices|options)$/.test(key || '')
            )
              need = P.textNeedsOutlines(o.replace(/\$[^$]*\$/g, ' '), font);
          } else if (o && typeof o === 'object')
            Object.keys(o).forEach(function (k) {
              walk(o[k], Array.isArray(o) ? key : k);
            });
        })(data, '');
      } catch (e) {
        console.warn('maths check', e);
        need = true;
      }
      this.outlinesNeeded = need; // what the last look found
      return need ? outlines() : Promise.resolve();
    };
    // Does any character of this plain text have no glyph in the board's fonts (so it can only be drawn from MathJax's outlines)? Pure: the
    // coverage check calls it for every lesson with the real font.
    P.textNeedsOutlines = function (text, font) {
      return (
        !!font &&
        Array.from(String(text)).some(function (ch) {
          return ch.trim() && !/[\u0900-\u097F]/.test(ch) && !rt.WB.glyphOf(font, ch);
        })
      );
    };
    // The extra fonts (MORE_FONTS) this lesson needs: every character it can write on the board (any text of the lesson, its sidecar and
    // the question's options, not what he says), maths read as handMath reads it, that the board font has no outline for and no measured
    // choice (guides/glyph-choice.json) settles, and that a file brings. Loaded before the board starts, so before any line needs one.
    P.moreFor = function (data) {
      var f = this._font,
        chars = {},
        add = function (s) {
          Array.from(String(s)).forEach(function (ch) {
            chars[ch] = 1;
          });
        };
      if (!f) return Promise.resolve();
      (function walk(o, key) {
        if (typeof o === 'string') {
          if (/^(say|caption|speak|hi)$/.test(key)) return; // spoken, never written; the board is English (ADR 0039)
          add(o.replace(/\$[^$]*\$/g, ' '));
          (o.match(/\$[^$]+\$/g) || []).forEach(function (m) {
            var c = rt.WB.texChars(m.slice(1, -1));
            add(c == null ? m : c);
          });
        } else if (o && typeof o === 'object')
          Object.keys(o).forEach(function (k) {
            walk(o[k], Array.isArray(o) ? key : k);
          });
      })(data, '');
      var open = Object.keys(chars).filter(function (ch) {
        var g = f.glyphs[ch],
          o = f.og && ch.length === 1 && f.og.font.charToGlyph(ch);
        return !(g && (g.og || g.chosen)) && !(o && o.index); // the board font's outline has it (WB.glyphOf asks it first)
      });
      // each character from the first file in the chain that has it, as the board takes it (π is in both: the Greek file alone)
      var want = MORE_FONTS.filter(function (m, i) {
        return open.some(function (ch) {
          return (
            fontHas(m, ch) &&
            !MORE_FONTS.slice(0, i).some(function (e) {
              return fontHas(e, ch);
            })
          );
        });
      });
      this._more = want.map(function (m) {
        return m.url;
      }); // tests: which files this lesson asked for, and for which characters
      this._moreChars = open
        .filter(function (ch) {
          return want.some(function (m) {
            return fontHas(m, ch);
          });
        })
        .join('');
      return want.length
        ? rt.WB.addFonts(f, want).catch(function (e) {
            console.warn('board fonts', e);
          })
        : Promise.resolve();
    };
    P.engineUp = function () {
      var self = this,
        me = (this._engineTry = (this._engineTry || 0) + 1),
        $ = this.$;
      Promise.all([ready(), this.molecules(), this.sharedReady])
        .then(function (r) {
          // the teacher's shared clips before the first line
          self._font = r[0];
          return self.moreFor([self.lesson, self.extra, self.q.options]);
        })
        .then(function () {
          return self.outlinesFor([self.lesson, self.extra]);
        })
        .then(function () {
          if (self.board) return; // another try got here first
          self.board = self.makeBoard(self.svg);
          var first = self.routeList()[0];
          first.board = self.board;
          first.svg = self.svg;
          try {
            self.diagramDefs().forEach(function (d) {
              self.sceneLayout(d);
            });
          } catch (e) {
            console.error('diagram layout', e);
          } // a bad scene never stops the lesson
          self.fitShape();
          self.board.setView(self.startView());
          if (window.ResizeObserver)
            new ResizeObserver(function () {
              self.fitShape(true);
              self.placeSpots();
            }).observe(self.$('.l5-stage'));
          self.playFace(null, false);
          self._loadFailed = false;
          self.showStatus(null);
          self.setMode('idle');
          self.paintRoutes();
          self.warmSays(self.pathSays(self.routeList()[0]).slice(0, 1)); // the line a press on Start begins with, so its first word doesn't wait (P.warm)
          if (self._pending && !self.modal.hidden) {
            var how = self._pending;
            self._pending = null;
            self.fitShape(true);
            if (typeof how === 'number') self.begin(how);
            else
              self.chooseThen(function (i) {
                self.begin(i == null ? undefined : i);
              }); // Start pressed while loading: the same choice
          }
        })
        .catch(function (e) {
          if (self.board || me !== self._engineTry) return;
          console.warn(e);
          self._loadFailed = true;
          if (!self.modal.hidden) self.showStatus('failed');
        });
    };
    // Over the board while it isn't ready: loading; slow, with a retry, if that goes on; failed, with a retry and the lesson's words to read.
    // Never a spinner with no way out, and never in the captions row, which is hidden unless captions are on.
    var RETRY_PATH = 'M20 12a8 8 0 1 1-2.6-5.9M20 3v5h-5'; // one arrow for every Retry: this HTML, and React's (ui/MountCards.jsx RetryIcon)
    P.showStatus = function (kind) {
      // React: ui/Status.jsx (the words, the spinner, Retry, and the lesson to read when there is no board)
      var self = this;
      clearTimeout(this._slowT);
      if (!kind) {
        this.win.status.set({ view: null });
        return;
      }
      if (kind === 'loading')
        this._slowT = setTimeout(function () {
          if (!self.board && !self.modal.hidden) self.showStatus('slow');
        }, SLOW_MS);
      this.win.status.set({
        view: {
          kind: kind,
          words: T('status', kind === 'failed' ? 'noBoard' : kind),
          retry: T('status', 'retry') || '',
          retryPath: RETRY_PATH,
          read: kind === 'failed' ? this.readInstead() : null,
          onRetry: function () {
            if (kind === 'stopped') self.retryRun();
            else self.retryEngine();
          },
        },
      });
    };
    // A run that stopped on an error (not ABORT, a newer run): the student is told, on the board, with a way on. Before, the error went to the
    // console or into the captions row (hidden unless captions are on) and the mode stayed "talking": a board that had stopped with Pause
    // showing (audit 2026-11-10, finding 4). The lesson pauses on the step it had reached; Retry (or Resume) plays that step again.
    P.failed = function (e, token) {
      if (e === ABORT) return;
      console.error(e);
      if (token != null && token !== this.run) return; // a newer run plays now: this one's end is not the student's
      this.rvEnd(false);
      this.ffStop();
      this.clock.paused = true;
      if (this.audio) this.audio.pause();
      this._stopped = { route: this.route, idx: this.S ? this.S.idx : 0 };
      this.mode = 'talking';
      this.pause(); // the Play button says "Resume", which retries
      this.showStatus('stopped');
    };
    P.retryRun = function () {
      var at = this._stopped;
      if (!at) return;
      this._stopped = null;
      this.showStatus(null);
      if (at.route !== this.route) return;
      if (this.S && this.S.cps[at.idx]) return this.rewindTo(at.idx, { quiet: true });
      return this.replay();
    };
    P.clearStopped = function () {
      if (this._stopped) {
        this._stopped = null;
        this.showStatus(null);
      }
    }; // any new run takes the card away
    P.retryEngine = function () {
      this._loadFailed = false;
      if (!engineIn) engine = null; // a hung fetch would otherwise be waited on for ever
      this.showStatus('loading');
      this.engineUp();
    };
    // Without a board there is still the lesson's words: the same captions, in order, to read (the voice needs the board's clock)
    P.readInstead = function () {
      // { title, rows } or null
      var self = this,
        rows = [];
      (function walk(items) {
        items.forEach(function (it) {
          if (it.type === 'branch') {
            walk(self.caseFor(it));
            return;
          }
          if (it.type === 'mistake' && !self.mistakeFor(it.when)) return;
          var say = self.lang === 'en' ? it.say || it.caption : it.caption; // English outside the board (ADR 0039)
          if (!say) return;
          var t = capGroups(
            fallbackTiming(say, 1000).words.map(function (w) {
              return w.w;
            }),
          )
            .map(function (g) {
              return g.t;
            })
            .join(' ');
          rows.push(t);
        });
      })((this.route && this.route.items) || this.lesson.scenes[0].items);
      return rows.length ? { title: T('status', 'readInstead') || '', rows: rows } : null;
    };
    // The keyboard in the lesson window (product critique 2026-11-12). Esc closes the topmost thing open, one at a time, and the lesson only when
    // nothing else is: with the speed menu open and the focus elsewhere (Safari and iPad never focus a clicked button) it used to close the whole
    // lesson and leave the menu open under it. Tab stays inside the window (it walked on to the page behind), focus goes in when the window
    // opens and back to what opened it when it closes.
    // The shelf (ui/NotesShelf.jsx) opens the notes: a sheet at its page, growing out of it; anywhere else on the shelf = the first page
    P.notesBusy = function (on) {
      var self = this;
      this._notesBusy = on;
      var shelf = this.$('.l5-saved'),
        stack = this.$('.l5-nb-stack'),
        open = this.$('.l5-nb-open');
      if (shelf) shelf.classList.toggle('busy', on);
      if (stack) stack.classList.toggle('loading', on);
      if (open) open.setAttribute('aria-busy', on ? 'true' : 'false');
      clearTimeout(this._notesBusyT);
      if (on)
        this._notesBusyT = setTimeout(function () {
          self.notesBusy(false);
        }, 20000);
    };
    P.openShelfNotes = function () {
      return; // Lesson notes removed (owner's order, 2026-12-09): the walk makes no notes artefact for the student.
      var self = this;
      if (this._dc) return; // a help card is explaining: the shelf waits (css dims it)
      if (this._notesBusy) return;
      this.notesBusy(true);
      this.hold('notes'); // the notes open over a lesson that may be playing (they are there from the start, ADR 0077): it waits for them
      this.notesSoon(function () {
        var shown = self.showNotes({ sheet: 0, image: 0, from: self.$('.l5-nb-top'), back: self.$('.l5-nb-open') });
        var done = function () {
          self.notesBusy(false);
        };
        Promise.resolve(shown).then(done, done);
      });
    };
    // The bar's notes button (a phone's notes page): the notes grow out of it
    P.notesFromBar = function (b) {
      return; // Lesson notes removed (owner's order, 2026-12-09): the walk makes no notes artefact for the student.
      var self = this;
      if (this._notesBusy) return;
      this.notesBusy(true);
      this.hold('notes');
      this.notesSoon(function () {
        var shown = self.showNotes({ from: b });
        var done = function () {
          self.notesBusy(false);
        };
        Promise.resolve(shown).then(done, done);
      });
    };
    // "Follow": back to the teacher's view of the board
    P.followTeacher = function () {
      var self = this;
      this._studentView = false;
      this.board.glide(this.teacherView, 600).then(function () {
        self.pill();
      });
    };
    // The student's speed, from the settings menu (ui/SettingsMenu.jsx)
    P.setSpeed = function (v) {
      this.an.speed(v);
      if (this._ff) this._ff.speed = v;
      else this.clock.speed = v; // a jump's fast-play: its speed after it (P.ffStop)
      if (this.audio) this.audio.playbackRate = voiceRate(this.clock.speed); // below 1x the voice keeps its own rate and pauses longer (beat)
      if (this._dc && !this._dc.skip) this._dc.speed = this.clock.speed; // a help card open: its pen and voice keep together at the new speed
    };
    P.settingsOpen = function () {
      return this.win.settings.get().open;
    };
    P.covered = function () {
      // another dialog over the lesson (the notes page): its own keys, not ours
      var self = this;
      return [].some.call(rt.body.querySelectorAll('[aria-modal="true"]'), function (d) {
        return !self.modal.contains(d) && d.getClientRects().length > 0;
      });
    };
    P.escape = function () {
      if (this._choose) return this.close(); // nothing has started: Esc on the choice closes the lesson
      var set = this.win.settings; // React: closed, and the keyboard back on the gear (ui/SettingsMenu.jsx)
      if (set.get().open) {
        set.set({ open: false, refocus: set.get().refocus + 1 });
        return;
      }
      var dd = [].filter.call(this.modal.querySelectorAll('.l5-dd-menu'), function (m) {
        return !m.hidden;
      })[0];
      if (dd) {
        dd.hidden = true;
        var db = dd.parentNode.querySelector('.l5-dd-btn');
        if (db) {
          db.setAttribute('aria-expanded', 'false');
          db.focus();
        }
        return;
      }
      if (this.routeSheet(false) || this.closeCoach(true) || this.closeMenu()) return;
      if (this._dc) {
        this.skipDetour(true);
        return;
      } // a help card: back to the solution, as its banner's button
      this.requestClose();
    };
    P.focusables = function () {
      return [].filter.call(
        this.modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
        function (x) {
          return (
            !x.disabled &&
            x.getClientRects().length > 0 &&
            getComputedStyle(x).visibility !== 'hidden' &&
            !x.closest('[hidden], [inert], [aria-hidden="true"]')
          );
        },
      );
    };
    P.trapTab = function (e) {
      var f = this.focusables(),
        i = f.indexOf(document.activeElement);
      if (!f.length) return;
      if (i < 0) {
        e.preventDefault();
        (e.shiftKey ? f[f.length - 1] : f[0]).focus();
      } else if (!e.shiftKey && i === f.length - 1) {
        e.preventDefault();
        f[0].focus();
      } else if (e.shiftKey && i === 0) {
        e.preventDefault();
        f[f.length - 1].focus();
      }
    };
    // The full-screen button (a scaled phone, owner 2026-11-20). In QIS the page makes its own frame full screen (message `fullscreen`
    // {request}) and answers with `fullscreenState`; on our site the page itself. Landscape is locked where a browser allows it (not iOS).
    P.toggleFull = function () {
      var on = !this._full,
        d = document,
        el = d.documentElement;
      track('qis_full_screen', { on: on ? 'yes' : 'no' });
      if (QIS) {
        if (rt.QisHost) rt.QisHost.fullscreen(on);
        return;
      }
      if (on) {
        viewport(true); // our page: the laptop's layout while full screen (index.html: a phone's own width otherwise)
        var rq = el.requestFullscreen || el.webkitRequestFullscreen,
          self = this;
        // no full screen for a page (an iPhone) or refused: the laptop's layout fills the window instead (owner 2026-11-22), and the same button leaves it
        if (rq)
          Promise.resolve(rq.call(el))
            .then(function () {
              return screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape');
            })
            .catch(function () {
              if (!fullscreenOn()) self.paintFull(true);
            });
        else this.paintFull(true);
      } else {
        var ex = d.exitFullscreen || d.webkitExitFullscreen;
        if (fullscreenOn() && ex) Promise.resolve(ex.call(d)).catch(function () {});
        else this.paintFull(false);
      }
    };
    P.paintFull = function (on) {
      this._full = !!on;
      if (this.ui) this.ui.dataset.full = on ? '1' : '';
      if (!QIS && !on) viewport(false);
      this.layoutNow();
      if (this.win)
        this.win.full.set({
          on: !!on,
          label: T('phone', on ? 'exitFull' : 'full'),
          icon: iconSpec(on ? 'fullExit' : 'full', 20),
        }); // React: ui/Bits.jsx FullButton
    };
    // Frame pixels per real pixel on our page (QIS: js/qis-host.js sets --l5-k from the host's scale)
    P.fitPhoneK = function () {
      if (QIS) return;
      var real = devicePortrait() ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
      rt.html.style.setProperty('--l5-k', String(this.layoutNow() === 'scaled' ? 1280 / Math.max(1, real) : 1));
    };
    // ---------- the layout (owner 2026-11-22, ADR 0077) ----------
    // 'laptop': not a phone. 'phone': a phone, the page at its own width: the board full width at the laptop frame's shape, the question above it,
    // "Stuck on a step?" and the notes below (css [data-layout="phone"]). 'scaled': a phone in full screen, the laptop's layout scaled to it.
    // QIS: the page says which (place.mode, js/qis-host.js QisHost.layout); a page that does not say scales a phone, as it did before. Our own
    // page: full screen or not (P.toggleFull sets the viewport). Explicit on the lesson as data-layout, never guessed from a width.
    P.layoutNow = function () {
      var H = rt.QisHost,
        mode = QIS ? (H && H.layout) || null : null;
      var m = !this.scaledPhone
        ? rt.matchMedia && rt.matchMedia(COLUMN).matches
          ? 'phone'
          : 'laptop'
        : QIS
          ? mode === 'inline' || mode === 'overlay'
            ? 'phone'
            : 'scaled'
          : this._full
            ? 'scaled'
            : 'phone'; // a narrow window without touch: the same column (owner 2026-11-22: the laptop's board shape everywhere)
      if (this.ui && this.ui.dataset.layout !== m) {
        this.ui.dataset.layout = m;
        if (m !== 'scaled') this.hideTurn();
      }
      return m;
    };
    // "Turn your phone sideways" (a scaled phone held upright): once per opening, at the top, never in the way. It goes when the phone
    // is turned, on its ×, or after a while.
    P.showTurn = function () {
      if (!this.scaledPhone || this.layoutNow() !== 'scaled' || !devicePortrait() || this.win.turn.get().open) return;
      var self = this;
      this.win.turn.set({ open: true }); // React: ui/Bits.jsx TurnHint
      clearTimeout(this._turnT);
      this._turnT = setTimeout(function () {
        self.hideTurn();
      }, 9000);
    };
    P.hideTurn = function () {
      clearTimeout(this._turnT);
      if (this.win) this.win.turn.set({ open: false });
    };
    P.open = function (how) {
      if (this.modal.hidden || !this.modal.parentNode) {
        track('qis_lesson_open', { qid: this.q.id, lang: this.lang });
        this.an.opened(how);
      }
      // A second tap while it opens does nothing. It used to start the lesson twice, and to remember the page as already locked,
      // so closing the lesson left the page unable to scroll.
      if (!this.modal.hidden && this.modal.parentNode) return;
      if (!this.modal.parentNode) rt.body.appendChild(this.modal);
      this.modal.hidden = false;
      // and a double tap's second tap must not land on whatever just appeared under the finger
      var mod = this.modal;
      mod.classList.add('opening');
      clearTimeout(this._openingT);
      this._openingT = setTimeout(function () {
        mod.classList.remove('opening');
      }, 350);
      this.fitShape(true);
      this._overflow = rt.html.style.overflow;
      rt.html.style.overflow = 'hidden'; // the page behind doesn't scroll
      rt.html.classList.add('l5-on'); // and its floating buttons step aside
      this.findNext(); // the end card's "Next" is known long before the end, so the end's frame keeps room for it (P.finished)
      rt.on(document, 'keydown', this._key);
      rt.on(document, 'visibilitychange', this._vis);
      rt.on(window, 'online', this._online);
      this.stdNotes(); // the standard notes, for the card from the first second (ADR 0077); a lesson without them grows its own
      if (this.board && this.mode === 'idle')
        try {
          this.warm();
        } catch (e) {}
      // QIS: the file (~0.3 MB, immutable) is asked for as the lesson opens, not at the first step, so a press on the card in the first seconds
      // finds it in and the pages drawn (P.shelfUpgrade); the first step asks again, for a try that failed
      setTimeout(
        function (me) {
          if (me.modal && !me.modal.hidden && me.stdWanted()) me.stdData().then(null, function () {});
        },
        600,
        this,
      );
      var self = this,
        was = document.activeElement;
      this.showTurn();
      this._opener = was && was !== document.body && !this.modal.contains(was) ? was : null; // focus goes back there on close
      var dlg = this.ui;
      dlg.setAttribute('tabindex', '-1');
      requestAnimationFrame(function () {
        self.modal.classList.add('in');
        if (!self.modal.contains(document.activeElement)) dlg.focus({ preventScroll: true });
      });
      if (!this.board) {
        this._pending = how || 'start';
        this.showStatus(this._loadFailed ? 'failed' : 'loading');
      } // engine still loading: start when it's ready
      else if (this._dc) {
        if (this._dc.paused) this.toggle();
      } // a help path was open: carry on with it
      else if (this._intro) {
        if (this.mode === 'paused') this.resume();
      } // the intro was playing: carry on with it
      else if (this.board && typeof how === 'number') {
        if (this.mode === 'idle') this.begin(how);
        else this.switchRoute(this.routeList()[how]);
      } else if (this.board && this.mode === 'idle')
        this.chooseThen(function (i) {
          self.begin(i == null ? undefined : i);
        });
      else if (this.board && this.mode === 'done')
        this.chooseThen(function (i) {
          if (i == null) self.replay();
          else self.switchRoute(self.routeList()[i]);
        });
      else if (this.mode === 'paused') {
        this.an.viewed(true);
        this.resume();
      }
    };
    P.close = function () {
      this.an.closed('Close Button');
      this._pending = null;
      this._held = null;
      this._closeAsk = null; // whatever the student had open over the lesson goes with it (P.hold)
      this.nudgeGone();
      this.chooserGone();
      if (rt.Feedback && rt.Feedback.dismiss) rt.Feedback.dismiss(this); // a flag's sheet left open (the page closing the lesson): nothing saved
      this.handDone();
      this.stopSayStep(); // "say this step again" plays while the lesson is paused: a closed lesson must not go on speaking
      clearTimeout(this._slowT);
      this.closeMenu(false);
      if (this._dc) {
        if (!this._dc.paused) this.toggle();
      } else this.pause();
      this.modal.classList.remove('in');
      this.modal.hidden = true;
      this.hideTurn();
      if (this._full) this.toggleFull(); // out of full screen with the lesson
      rt.html.style.overflow = this._overflow || '';
      rt.html.classList.remove('l5-on');
      rt.off(document, 'keydown', this._key);
      rt.off(document, 'visibilitychange', this._vis);
      rt.off(window, 'online', this._online);
      this._autoPaused = false;
      this.launchState();
      var back = this._opener;
      this._opener = null;
      if (back && document.contains(back) && back.getClientRects().length) back.focus({ preventScroll: true });
    };
    // ---------- "Skip reading" (ADR 0077, owner 2026-11-22) ----------
    // While he reads the question out (LC.readingSpan: the points after the opening), a pill at the board's corner jumps to the first step of
    // the solution; its ring empties as the reading runs out. The personal opening is never skipped. On every method of the question (the
    // standard solution and each way after it: each is its own list of items, read by the same rule, nothing new in the lesson), only while
    // the lesson is on screen and playing or paused there; never in the tour, a help card, a jump being built, or once the reading is past.
    // A method whose items open with no point at the question has no reading to skip, and shows no pill.
    // readingOf(r): the span of a route's reading (r omitted: the standard solution's, which is what the question's fold follows).
    P.readingOf = function (r) {
      r = r || this.routeList()[0];
      if (!r) return null;
      if (r._readOf !== r.items) {
        r._readOf = r.items;
        r._read = LC.readingSpan(r.items);
      }
      return r._read;
    };
    P.paintSkip = function () {
      var b = this.$ && this.$('.l5-skip');
      if (!b) return;
      var cur = this.route,
        sp = cur && this.readingOf(cur),
        S = this.S,
        on = false,
        left = 0;
      if (
        sp &&
        cur.state === 'live' &&
        S &&
        S.idx >= sp.from &&
        S.idx < sp.to &&
        (this.mode === 'talking' || this.mode === 'paused') &&
        !this._intro &&
        !this._dc &&
        !this._choose &&
        !this.held() &&
        !this.ui.dataset.building &&
        !this.ui.dataset.seeking &&
        !this.modal.hidden
      ) {
        var tl = this.timeline(cur),
          a = tl.items[sp.from],
          z = tl.items[sp.to];
        if (a && z && z.t0 > a.t0) {
          left = Math.max(0, Math.min(1, (z.t0 - this.tNow()) / (z.t0 - a.t0)));
          on = left > 0;
        }
      }
      if (on) b.querySelector('.l5-skip-bar b').style.transform = 'scaleX(' + left.toFixed(3) + ')'; // the time left of the reading, as a bar that runs down
      if (b.hidden === !on) return;
      if (on) {
        b.hidden = false;
        b.classList.remove('out');
      } else if (STILL || b.classList.contains('out')) b.hidden = true;
      else {
        b.classList.add('out');
        setTimeout(function () {
          if (b.classList.contains('out')) {
            b.hidden = true;
            b.classList.remove('out');
          }
        }, 220);
      }
    };
    P.skipReading = function () {
      var sp = this.route && this.readingOf(this.route);
      if (!sp || this.route.state !== 'live' || !this.canSeek()) return;
      // one jump only: a second click on its way (the build is on, `seeking`), or after it has landed (the reading is behind), is nothing. The
      // second would have taken the lesson back to the first line again, over the voice that had just begun.
      if (this.ui.dataset.seeking || this._ffWant || !this.S || this.S.idx >= sp.to) return;
      track('qis_skip_reading', { qid: this.q.id });
      this.an.skipReading(sp.to);
      this.$('.l5-skip').hidden = true;
      // the same jump as the steps bar (frozen picture, the reading built without voice, then the solution), landing on the very start of the
      // first line after the reading and waiting SEEK.settleMs there: the student looks at the board that has just been built, then he speaks
      this.seekTo(sp.to, 0, null, { settle: SEEK.settleMs });
    };
    // ---------- pauses the student holds (ADR 0077) ----------
    // A sheet the student opened over the lesson (a flag, the rating on close, the notes) pauses it, and only that sheet lets it go: the page
    // showing its QIS tab again (`resume`, P._vis) or another sheet closing never sets it going under one still open. why: 'flag', 'rate', 'notes'.
    P.going = function () {
      return this._dc ? !this._dc.paused : this.mode === 'talking';
    };
    P.held = function () {
      return !!this._held && Object.keys(this._held).length > 0;
    };
    P.hold = function (why) {
      var was = this.going();
      if (was) this.toggle();
      this._held = this._held || {};
      this._held[why] = { resume: !!(was || (this._held[why] && this._held[why].resume)) };
    };
    P.unhold = function (why, resume) {
      var h = this._held && this._held[why];
      if (!h) return;
      delete this._held[why];
      if (resume === false || !h.resume || this.held() || this.modal.hidden) return;
      if (this._dc ? this._dc.paused : this.mode === 'paused') this.toggle(); // only a lesson this sheet paused, and nothing else holds it
    };
    // Has this play begun (its first step reached)? Before that a close asks nothing: nothing has been watched to rate.
    P.playStarted = function () {
      if (!this.board || this._intro || this.mode === 'idle') return false;
      return this.anyDone() || !!(this.route && this.route.state !== 'new' && this._tb && this._tb.S === this.S);
    };
    // ✕, Esc, a click outside: the rating once per play, then closed (owner 2026-11-22, ADR 0077; js/feedback.js atClose decides whether it
    // asks). feedback.js is fetched here if it is not yet: a close never waits on it for more than CLOSE_WAIT ms.
    var CLOSE_WAIT = 2500;
    var FLAG_USED = 'gs-flag-used'; // this student has used the flag once: no dot on it any more (a touch screen)
    P.requestClose = function () {
      var self = this;
      if (this._closeAsk) return; // already asking: a second ✕ does nothing
      if (!this.playStarted() || !rt.GSLoad || !rt.GSLoad.feedback) return this.close();
      var ask = (this._closeAsk = {});
      this.hold('rate');
      var late = new Promise(function (ok) {
        setTimeout(function () {
          ok(null);
        }, CLOSE_WAIT);
      });
      Promise.race([rt.GSLoad.feedback(), late])
        .then(function (F) {
          if (self._closeAsk !== ask) return false;
          return F && F.atClose ? F.atClose(self) : false;
        })
        .catch(function () {
          return false;
        })
        .then(function () {
          if (self._closeAsk !== ask) return; // closed some other way meanwhile
          self._closeAsk = null;
          self.close();
        });
    };
    // Where in the lesson the student is (or the line they tapped): the anchor a flag or a close-rating carries. each: how many items on
    // either side of it go in `window`, the range around the moment. An item without its own id is named by its place ('@3').
    P.anchor = function (each, idx) {
      var r = this.route || this.routeList()[0],
        items = (r && r.items) || [],
        i = idx != null && items[idx] ? idx : this.S ? this.S.idx : 0;
      var n = Math.max(0, Math.min(4, +each || 0)),
        name = function (k) {
          return (items[k] && items[k].id) || '@' + k;
        },
        win = [];
      for (var k = Math.max(0, i - n); k <= Math.min(items.length - 1, i + n); k++) win.push(name(k));
      return {
        route: r && r.way ? String(r.way.id || r.id) : 'standard',
        itemId: name(i),
        idx: i,
        side: this._dc ? this._sideOn || null : null,
        window: win,
        secondsIn: Math.round(this.tNow() / 100) / 10,
        speed: this.clock ? this.clock.speed : 1,
      };
    };
    // ---------- "Feedback on this step" (ADR 0077) ----------
    // Offered only once js/feedback.js says flags are on here (guides/feedback.json, the page's caps, never under automation unless ?feedback=1),
    // and only while a solution plays: not before the first step, not in the intro, not at an end card, not while a sheet is open.
    P.flagOn = function () {
      var b = this.$ && this.$('.l5-flag');
      if (!b) return;
      if (!this._flagsAsked && this.playStarted()) this.flagsReady(); // fetched at the first step, never at open: opening costs nothing more
      if (this._flagged && this._flagged !== this._fbSession) this._flagged = false; // flagged in an earlier play: this one may nudge again
      var on = !!this._flagsOk && this.playStarted() && this.mode !== 'done' && !this._closeAsk && !this._choose;
      if (!on) b.classList.remove('nudge');
      if (b.hidden === !on) return;
      b.hidden = !on;
    };
    P.flagsReady = function () {
      var self = this;
      if (this._flagsAsked || !rt.GSLoad || !rt.GSLoad.feedback) return;
      this._flagsAsked = true;
      var F = null;
      rt.GSLoad.feedback()
        .then(function (f) {
          F = f;
          return F && F.momentOn ? F.momentOn() : false;
        })
        .then(function (on) {
          self._flagsOk = !!on;
          self.flagOn();
          return on && F.policy ? F.policy() : null;
        })
        .then(
          function (pol) {
            self._nudgePol = (pol && pol.moment && pol.moment.nudge) || null;
          },
          function () {},
        );
    };
    // ---------- the flag's nudge (owner 2026-11-22, ADR 0077) ----------
    // When what the student does says a step went wrong for them (they asked for it again, opened a simpler explanation, went back over it, or
    // sat paused on it), the flag glows and says "Something unclear here? Tell us" for a few seconds, then tucks back in. Nothing pauses, nothing
    // covers the board. guides/feedback.json moment.nudge: `max` a play, `gapMs` between two, `showMs`, `pauseMs` (how long a pause counts),
    // `on`. Never while a tap question is up, a sheet is open, the tab is hidden, or once they have flagged in this play.
    P.nudgeFlag = function (why, delay) {
      var self = this,
        n = this._nudgePol,
        b = this.$ && this.$('.l5-flag');
      if (!n || n.on === false || !b) return;
      clearTimeout(this._nudgeWait);
      this._nudgeWait = setTimeout(function () {
        var now = Date.now();
        if (self._nudgeOf !== self._fbSession) {
          self._nudgeOf = self._fbSession;
          self._nudges = 0;
        } // counted a play at a time (a rewind is the same play)
        if (
          b.hidden ||
          self.held() ||
          self._asking ||
          self._autoPaused ||
          self._flagged ||
          self.modal.hidden ||
          self._dc ||
          self._choose
        )
          return;
        if ((self._nudges || 0) >= (+n.max || 0) || now - (self._nudgeAt || 0) < (+n.gapMs || 0)) return;
        self._nudges = (self._nudges || 0) + 1;
        self._nudgeAt = now;
        self._nudgeWhy = why;
        b.classList.remove('nudge');
        void b.offsetWidth;
        b.classList.add('nudge');
        clearTimeout(self._nudgeT);
        self._nudgeT = setTimeout(function () {
          b.classList.remove('nudge');
        }, +n.showMs || 4000);
      }, delay || 0);
    };
    P.nudgeGone = function () {
      clearTimeout(this._nudgeWait);
      clearTimeout(this._nudgeT);
      clearTimeout(this._pauseNudge);
      var b = this.$ && this.$('.l5-flag');
      if (b) b.classList.remove('nudge');
    };
    // idx: the line tapped in the line menu (null: where he is now); resumeAfter: the menu had paused a playing lesson
    P.flagAt = function (idx, resumeAfter) {
      var self = this;
      if (!this._flagsOk || !this.playStarted() || this.held() || !rt.Feedback || !rt.Feedback.moment) return;
      this.closeMenu(false);
      this.nudgeGone();
      this._flagged = this._fbSession;
      if (!store(FLAG_USED)) {
        store(FLAG_USED, '1');
        this.ui.dataset.flagUsed = '1';
      }
      this.hold('flag');
      if (resumeAfter && this._held.flag) this._held.flag.resume = true;
      rt.Feedback.moment(this, idx).then(
        function () {
          self.unhold('flag');
        },
        function () {
          self.unhold('flag');
        },
      );
    };
    // ---------- which solution (ADR 0077) ----------
    // Before a fresh start of a lesson with an alternate: Standard Solution, or Alternate Solution with the way's own name, nothing claimed about
    // either. Never on Resume; the launch card's own Alternate chip goes straight there. Hidden under automation unless ?choose=1 (the evals
    // play the lessons as they always did); ?choose=0 never.
    var CHOOSE = (function () {
      try {
        return new URLSearchParams(qsearch()).get('choose');
      } catch (e) {
        return null;
      }
    })();
    // Every lesson asks the language here, with "Use for all lessons" (owner 2026-11-22): preselected with the student's default (else Hinglish).
    // A lesson with one solution: the language and Start.
    P.chooseThen = function (go) {
      var self = this,
        list = this.routeList();
      if (CHOOSE === '0' || (navigator.webdriver && CHOOSE !== '1')) return go(null);
      this.chooserGone();
      var box = (this._choose = h('div', 'l5-choose')),
        id = 'l5-ch-' + String(this.q.id).replace(/\W/g, ''),
        many = list.length > 1,
        pick = this.lang,
        busy = false;
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'false');
      if (many) box.setAttribute('aria-labelledby', id);
      else box.setAttribute('aria-label', T('player', 'start')); // one solution: no heading over its one button (owner 2026-11-23: "Ready when you are" says nothing)
      var start = function (i, all) {
        if (busy) return; // a double tap starts once
        busy = true;
        box.classList.add('busy');
        self.an.picked(all);
        track('qis_solution_pick', { route: i ? 'alternate' : 'standard', lang: pick, all: all ? 'yes' : 'no' });
        Promise.resolve(self.switchLang(pick, all))
          .catch(function () {})
          .then(function () {
            if (self._choose !== box) return; // closed meanwhile
            self.chooserGone();
            go(i ? i : null);
          });
      };
      // React: the card (ui/Chooser.jsx), into the box; the box (its role, place and `busy`) stays the engine's: css places it as the modal's child
      box._ui = rt.ui.into(box, 'chooser', {
        id: id,
        many: many,
        pick: pick,
        words: {
          language: T('player', 'language'),
          all: T('ways', 'chooseAll'),
          title: T('ways', 'chooseTitle'),
          aria: T('ways', 'chooseAria'),
        },
        langs: this.langs.map(function (l) {
          return { code: l, label: LANGS[l] || l };
        }),
        onLang: function (l) {
          pick = l;
        },
        onStart: start,
        opts: list.map(function (r) {
          var own = r.way ? plainMath(self.waySub(r.way)) : '';
          return {
            alt: !!r.way,
            icon: self.routeIconSpec(r, 20),
            go: iconSpec('arrow', 16),
            name: many ? self.routeName(r) : T('player', 'start'),
            sub: own ? own.charAt(0).toUpperCase() + own.slice(1) : '',
          };
        }),
      });
      var row = box.querySelector('.l5-choose-list');
      // over the board on a laptop; over the whole lesson in the column, where the board is too small to hold it (owner 2026-11-22)
      (this.layoutNow() === 'phone' ? this.modal : this.$('.l5-stage')).appendChild(box);
      this.flagOn();
      var first = row.firstChild;
      requestAnimationFrame(function () {
        setTimeout(function () {
          if (self._choose === box) first.focus({ preventScroll: true });
        }, 0);
      }); // after P.open's own focus (its frame)
    };
    P.chooserGone = function () {
      var box = this._choose;
      this._choose = null;
      if (box && box._ui) box._ui.destroy();
      if (box && box.parentNode) box.parentNode.removeChild(box);
    };
    // The side panel lists every simpler explanation the lesson has reached so far (newest one pulses),
    // and says how many more are coming, so the box is never a mystery.
    P.markPath = function (id) {
      // which "Stuck on a step?" row is open now (null: none): aria-current, styled in css/lesson5.css
      this._sideOn = id;
      [].forEach.call(this.$('.l5-paths-list').querySelectorAll('.l5-path'), function (b) {
        if (id && b.dataset.side === id) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      });
    };
    // The step a line is, counted as the header counts them (P.routeSteps): null when it is not one
    P.stepOf = function (id) {
      var extra = this.extra,
        items = (this.route && this.route.items) || this.lesson.scenes[0].items,
        n = 0;
      for (var i = 0; i < items.length; i++) {
        var it = items[i],
          step = it.type === 'write' || it.type === 'ask' || LC.sayDraws(it, extra);
        if (step) n++;
        if (it.id === id) return step ? n : null;
      }
      return null;
    };
    P.listPaths = function () {
      var self = this,
        box = this.$('.l5-paths-list'),
        seen = {},
        n = 0,
        had = this._listed || {},
        list = [];
      this._listed = {};
      (this.S ? this.S.rows : []).forEach(function (r) {
        if (!r.id || seen[r.id]) return;
        seen[r.id] = 1;
        self.sidesFor(r.id).forEach(function (sd) {
          n++;
          self._listed[sd.id] = 1;
          // (ADR 0056) under its question, shown at the end only (css): the step it explains and the first line he writes on its card, so the
          // student can see what pressing it gives before pressing it. Its words are the lesson's own (the card's board text, English)
          var k = self.stepOf(r.id),
            first = ((sd.steps || [])[0] || {}).board || '';
          list.push({
            id: sd.id,
            i: n - 1,
            isNew: !had[sd.id],
            label: self.sideLabel(sd),
            step: k ? T('player', 'stuckStep', { k: k }) : '',
            first: first ? boardText(first) : '',
            current: !!(self._dc && self._sideOn === sd.id),
            open: function (bt) {
              if (self._dc) return;
              if (self.mode === 'talking') self.pause();
              self.openSide(sd, bt, 'Stuck List');
            },
          });
        });
      });
      // React: the list's buttons (ui/HelpList.jsx), new elements on every call as before; their maths typeset here once they are in
      this._pathsSeq = (this._pathsSeq || 0) + 1;
      this.win.paths.set({ seq: this._pathsSeq, list: list });
      mathIn(box);
      var panel = this.$('.l5-paths'),
        appeared = n > 0 && !panel.classList.contains('has');
      panel.classList.toggle('has', n > 0);
      // the panel just appeared and may sit below the fold of the side column: bring it into view
      // (never in the column layout: there it is below the board, and scrolling to it would take the student off the lesson)
      if (appeared && this.ui.dataset.layout !== 'phone')
        requestAnimationFrame(function () {
          panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
    };

    // ---------- who am I teaching? ----------
    // What this student did (LessonCore.attemptState: unseen, skipped, correct, the wrong option's id, wrong). A host that passes none (the
    // notebook's "open lesson") gets it from the question's own data: it used to fall back to "skipped", a remark about the student.
    P.kind = function () {
      return this.view || (this.ctx && this.ctx.attemptKind) || LC.attemptState(this.q);
    };
    P.choiceIndex = function () {
      // the option the student marked (or -1)
      var k = this.kind(),
        q = this.q;
      if (!LC.answered(k)) return -1;
      if (k === 'correct')
        return q.options.findIndex(function (o) {
          return o.isCorrect;
        });
      return q.options.findIndex(function (o) {
        return o.id === k;
      });
    };
    // Several right options: marking a part of them is not correct, whichever option comes first (app.js outcome).
    P.manyRight = function () {
      return (
        !this.numeric() &&
        this.q.options.filter(function (o) {
          return o.isCorrect;
        }).length > 1
      );
    };
    P.branchKind = function () {
      // lesson branches use "correct" for whoever got it right
      var i = this.choiceIndex(),
        q = this.q;
      if (this.manyRight()) return this.kind();
      return i >= 0 && q.options[i].isCorrect ? 'correct' : this.kind();
    };
    // The items of a branch for this student. A student who never opened the question hears NOTHING at the opening (owner, 2026-11-17: "Test में
    // तुमने ये question खोला नहीं था।" sounds bad in Hindi, and a shared lead-in after nothing has nothing to follow): no line of their own, no
    // lead-in, and never the `skipped` case's "you left this one" (untrue for them) in its place, whatever the lesson file holds (an `unseen`
    // case, or only `skipped`). The sticky note ("You didn't open this one", a status label outside the voice) is still written, silently
    // (P.item -> P.note with no line). Before this, R31 (2026-11-17) played a lesson's own `unseen` case and swapped the `skipped` opening for
    // phrases.unseen in one that had none.
    // A student who marked part of a several-correct answer (a right option with the others unmarked, or with a wrong one beside it) and whose
    // lesson has no case for what they marked, hears the same swap with guides/language.json phrases.partly: it claims only that part of
    // their answer is right, which holds for both, and no figure (ADR 0064 item 3; captions only until the next voicing records its clip).
    P.partlyRight = function () {
      var q = this.q,
        marked = q.markedOptions || [];
      return (
        this.manyRight() &&
        !this.view &&
        LC.answered(this.kind()) &&
        q.options.some(function (o) {
          return o.isCorrect && marked.indexOf(o.id) >= 0;
        })
      );
    };
    // The shared `partly` lead-ins say something was missed ("Some options are still missing"): true only when every option they marked is
    // right and some right option is unmarked. A student who marked every right option plus a wrong one gets the `wrong` set instead
    // (2026-11-17, type sweep: the approved partly lines were false for them). phrases.partly (the old swap) keeps partlyRight.
    P.partlyMissing = function () {
      if (!this.partlyRight()) return false;
      var marked = this.q.markedOptions || [],
        opts = this.q.options;
      var wrongMarked = opts.some(function (o) {
        return !o.isCorrect && marked.indexOf(o.id) >= 0;
      });
      var rightMissed = opts.some(function (o) {
        return o.isCorrect && marked.indexOf(o.id) < 0;
      });
      return !wrongMarked && rightMissed;
    };
    P.caseFor = function (it) {
      var want = this.branchKind(),
        pick = function (k) {
          return it.cases.filter(function (c) {
            return c.when && c.when.kind === k;
          })[0];
        };
      if (want === 'unseen') return []; // owner, 2026-11-17: said nothing at the opening, the lesson starts at once
      var cs = pick(want),
        key = !cs && this.partlyRight() ? 'partly' : null;
      var led = this.openingLead(key ? pick('skipped') : cs, key);
      if (led) return led;
      if (!key) return cs ? cs.items : [];
      var left = pick('skipped'),
        ph = LC.PHRASES[key],
        lang = this.lang,
        swapped = false;
      if (!left || (key === 'partly' && !ph)) return [];
      return left.items.reduce(function (out, x) {
        if (x.type !== 'say' || swapped) return out.concat([x]);
        swapped = true; // the case's opening line, the one the sticky note is written on
        return ph ? out.concat([{ type: 'say', say: ph[lang] || ph.en, caption: lang === 'hi' ? ph.en : '' }]) : out;
      }, []);
    };
    // R30 (owner, 2026-11-17): a case the writer marked `lead: "shared"` says only its own part ("You marked D, about one point one five.");
    // the lead-in after it is one of guides/language.json `openings` for this student's case (LC.openingKey: right, right and quick or slow
    // by their time against the question's own timeAllotted, wrong, skipped, never opened, part of several right), never one they heard
    // recently, across lessons (LC.pickOpening; the device keeps `gs-heard-openings`, as the reactions keep `gs-heard`: their own list, so a
    // lesson's five reactions can't push the opening out of memory). Picked once per lesson (warming and playing hear the same one); it is
    // remembered as heard only when it plays (P.item). A recorded lead-in is preferred under a recorded opening line; with none recorded it
    // plays as timed captions, as phrases.partly does. A case without the mark (every published lesson: its own line already says "That is
    // right. Let us see once how it comes.") is played as before.
    P.openingLead = function (base, key) {
      if (!base || base.lead !== 'shared') return null;
      var self = this,
        lang = this.lang,
        q = this.q || {};
      var want =
        key === 'partly' && !this.partlyMissing()
          ? 'wrong' // nothing was missed: the partly lines would be false
          : key || LC.openingKey(this.branchKind(), { partly: this.partlyMissing(), pace: this.pace().kind });
      if (!this._lead || this._lead.want !== want || this._lead.lang !== lang) {
        var recent = [],
          has = {
            faster_way: (q.otherWays || []).some(function (w) {
              return w && w.quick;
            }),
          };
        try {
          recent = JSON.parse(store('gs-heard-openings') || '[]');
        } catch (e) {
          recent = [];
        }
        var own = (base.items || []).filter(function (x) {
          return x && x.type === 'say';
        })[0];
        var got =
          (key || !own || this.src(own.say)
            ? LC.pickOpening(
                want,
                lang,
                has,
                function (e) {
                  return !!self.src(e.say);
                },
                recent,
              )
            : null) || LC.pickOpening(want, lang, has, null, recent);
        this._lead = { want: want, lang: lang, got: got };
      }
      if (!this._lead.got) return null;
      return LC.withLead(base.items, this._lead.got.entry, lang, !!key);
    };
    P.heardOpening = function (id) {
      // a lead-in just played: newest last, the oldest forgotten
      var recent = [];
      try {
        recent = JSON.parse(store('gs-heard-openings') || '[]');
      } catch (e) {
        recent = [];
      }
      store(
        'gs-heard-openings',
        JSON.stringify(
          recent
            .filter(function (x) {
              return x !== id;
            })
            .concat([id])
            .slice(-24),
        ),
      );
    };
    // What the student answered, the same way for option and numerical questions: null (skipped) or
    // { k: option index (-1 for a typed value), text, right }. Numerical: kind is correct / wrong and the
    // value is q.inputValue (null in the prototype's "view as" mode, which has no value to show).
    P.numeric = function () {
      return this.q.type === 'numerical';
    };
    P.mine = function () {
      var q = this.q,
        kd = this.kind();
      if (!LC.answered(kd)) return null;
      if (this.numeric())
        return { k: -1, text: q.inputValue == null || this.view ? '' : fmtNum(q.inputValue), right: kd === 'correct' };
      var k = this.choiceIndex();
      if (this.manyRight()) {
        // what they marked is a set: its letters, and right only when it is all of them
        var marked = this.view ? [] : q.markedOptions || [];
        var letters = q.options.reduce(function (a, o, i) {
          if (marked.indexOf(o.id) >= 0 || (kd === 'correct' && o.isCorrect)) a.push(LETTER[i]);
          return a;
        }, []);
        return { k: k, text: '', letters: letters.join(', '), right: kd === 'correct' };
      }
      return k < 0 ? null : { k: k, text: this.lesson.question.options[k], right: !!q.options[k].isCorrect };
    };
    P.rightText = function () {
      // the correct answer as the note writes it: "(C)", "(A, C)" or the value
      var q = this.q;
      if (this.numeric()) return fmtNum(q.correctValue);
      return (
        '(' +
        q.options
          .reduce(function (a, o, i) {
            if (o.isCorrect) a.push(LETTER[i]);
            return a;
          }, [])
          .join(', ') +
        ')'
      );
    };
    // An option's text as the sticky note can write it, as lines. A picture can't be written by hand: the letter above it
    // says which they marked, so nothing is added. Tags go. Long text is wrapped on words, never inside $maths$, and what
    // doesn't fit in the note's lines ends in an ellipsis.
    P.noteLines = function (text, size, room) {
      // room: the width the lines may take (default: the whole note)
      var plain = String(text == null ? '' : text),
        W = room || NOTE_W;
      if (/<img\b/i.test(plain)) return [];
      plain = plain
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!plain) return [];
      var M = this.board && this.board.metrics && this.board.metrics(),
        lines = [],
        cur = '';
      var width = function (s) {
        return LC.textWidth(s, size, M);
      };
      plain
        .split(/(\$[^$]*\$)|\s+/)
        .filter(Boolean)
        .forEach(function (word) {
          var next = cur ? cur + ' ' + word : word;
          if (cur && width(next) > W) {
            lines.push(cur);
            cur = word;
          } else cur = next;
        });
      if (cur) lines.push(cur);
      if (lines.length > NOTE_LINES) {
        lines = lines.slice(0, NOTE_LINES);
        var tail = lines[NOTE_LINES - 1];
        while (tail && width(tail + ' …') > W) tail = tail.replace(/\s*\S+$/, '');
        lines[NOTE_LINES - 1] = (tail || '') + ' …';
      }
      return lines;
    };
    function fmtNum(v) {
      v = String(v == null ? '' : v).trim();
      return /^-?\d+(\.\d+)?$/.test(v) ? String(parseFloat(v)) : v;
    }
    // a mistake line is for this student when it names their option, their outcome ("wrong"), or the
    // value they typed ("value:1.5", numerical questions)
    // value, or "wrong" only when no line names their value (one mistake line per student, never two)
    P.mistakeFor = function (when) {
      var self = this,
        typed = function (w) {
          var m = /^value:(.+)$/.exec(String(w || ''));
          return (
            !!m &&
            !self.view &&
            self.numeric() &&
            self.kind() !== 'correct' &&
            self.q.inputValue != null &&
            parseFloat(m[1]) === parseFloat(self.q.inputValue)
          );
        };
      if (typed(when)) return true;
      if (when !== this.kind()) return false;
      if (when !== 'wrong') return true;
      var own = false;
      (function walk(items) {
        (items || []).forEach(function (it) {
          if (it.type === 'mistake' && typed(it.when)) own = true;
          (it.cases || []).forEach(function (c) {
            walk(c.items);
          });
        });
      })((this.route && this.route.items) || this.lesson.scenes[0].items); // this solution's own lines (a way has its own mistake lines)
      return !own;
    };

    // Their time against the time the test allots this question (`timeAllotted`, the optimal time;
    // real data only). unseen = no time at all; rushed = well under it; long = well over it.
    P.pace = function () {
      var t = this.q.timeTaken | 0,
        set = +this.q.timeAllotted || null;
      if (this.view) return { kind: 'n/a', t: 0, set: set };
      return { kind: LC.paceKind(t, set), t: t, set: set }; // one rule with the opening's lead-in (R30)
    };
    P.hook = function () {
      var self = this;
      LANG_READY.then(function () {
        self.hookNow();
      });
    }; // its text is data
    P.hookNow = function () {
      // the question as the student would ask it ("What is the oil's refractive index?"): the lesson's poster title, written that way; its
      // `title` (a notes heading, often a label) only for a lesson that has none
      var L = this.lesson,
        w = this.cardWords();
      this.win.head.set({ title: T('card', 'product') }); // the header says what this is, not the lesson's title
      // React: the card's words (ui/LaunchCard.jsx); an unseen question says nothing about what the student did (owner, 2026-11-16)
      this.launchSet({
        about: (L.poster && L.poster.title) || L.title || T('card', 'product'),
        infoLabel: T('card', 'infoLabel'),
        aboutTitle: T('card', 'aboutTitle'),
        aboutText: T('card', 'about'),
        hook: { head: w.head || '', body: w.body },
        playLabel: T('card', 'play'),
      });
      this.launchWays();
    };
    // The card's words, all from guides/language.json `card` and the student's own attempt (LC.attemptState via P.kind; owner's words,
    // 2026-11-12): what they did (`did`), what the lesson does about it (`next`). No length/asks line any more (card 3: the owner did not ask
    // for it and it was one more thing to read).
    P.cardWords = function () {
      var C = (LC.language() || {}).card || {},
        did = C.did || {},
        next = C.next || {},
        kd = this.kind(),
        mine = this.mine(),
        q = this.q;
      var key,
        nextKey,
        vals = {};
      if (!mine || kd === 'unseen' || kd === 'skipped') key = nextKey = kd === 'unseen' ? 'unseen' : 'skipped';
      else if (mine.right) {
        // "and a quicker one" only when the lesson has a way that is quicker; a way that is only different says so; no way, no clause
        var ways = this.routeList()
          .slice(1)
          .map(function (r) {
            return wayLook(r.way);
          });
        key = 'correct';
        nextKey = ways.length ? 'correctOther' : 'correct'; // never "and a quicker one": an alternate is not always quicker (ADR 0077)
      } else if (this.numeric()) {
        key = 'value';
        nextKey = 'wrong';
      } // a typed value has no letter to name
      else {
        // the letters they marked: every one of several right options' marks (as in the test), or the option this view names
        var ids =
          this.manyRight() && !this.view
            ? q.markedOptions || []
            : [this.choiceIndex() >= 0 ? q.options[this.choiceIndex()].id : null];
        var letters = q.options.reduce(function (a, o, i) {
          if (ids.indexOf(o.id) >= 0) a.push(LETTER[i]);
          return a;
        }, []);
        vals.letter =
          letters.length > 1
            ? letters.slice(0, -1).join(', ') + (C.and || ' ') + letters[letters.length - 1]
            : letters.join('');
        key = nextKey = kd === 'wrong' && this.manyRight() ? 'partly' : 'marked'; // only some of several right options, none wrong
        if (key === 'marked') nextKey = 'wrong';
        if (!letters.length) {
          key = 'value';
          nextKey = 'wrong';
        }
      }
      return { state: kd, head: LC.fill(did[key], vals), body: LC.fill(next[nextKey], vals), keys: [key, nextKey] };
    };
    // The card and the lesson as a student who did v: '' (as in the test), an option id, correct / wrong (numerical), skipped, unseen (evals)
    P.viewAs = function (v) {
      this.view = v || '';
      this.renderQuestion();
      this.hook();
    };
    // The card goes into the host's tab
    P.into = function (container) {
      LC.formulaScope(this.q && this.q.subject);
      container.innerHTML = '';
      container.appendChild(this.el);
      this.keepClear();
    };
    // Start is never left under the host's floating things (product critique 2026-11-12: Quizrr's "Attempt Similar Qs" pill, fixed over the
    // page's foot, sat on Start when the tab opened low on the screen). The card can't go over the pill: anything above it is also above the
    // page's own bottom bar (measured: the card then covered Previous/Next), and the host's element is not ours to move. So when the card
    // goes on the page with Start on screen but under something fixed, the page is scrolled just enough for Start to clear it. Nothing
    // happens when Start is free or off screen; a student scrolling it under the pill later is the host's floating pill doing what it does.
    P.keepClear = function () {
      var self = this;
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          var b = self.el.querySelector('.l5-open');
          if (!b || !self.el.isConnected || !b.offsetParent) return;
          var r = b.getBoundingClientRect(),
            h = r.height,
            y = r.top + h / 2;
          if (y <= 0 || y >= rt.vh()) return;
          // the highest fixed thing across the button's width at height yc (a wide phone button can be half under the prototype's own panel and
          // half under the pill); Infinity = nothing fixed there
          var coverAt = function (yc, own) {
            var top = Infinity;
            [0.08, 0.5, 0.92].forEach(function (f) {
              var hit = rt.elementFromPoint(r.left + r.width * f, yc);
              if (!hit || (own && self.el.contains(hit))) return;
              var cover = hit;
              while (cover && getComputedStyle(cover).position !== 'fixed') cover = cover.parentElement;
              if (cover && !cover.contains(self.el))
                top = Math.min(top, hit.getBoundingClientRect().top, cover.getBoundingClientRect().top);
            });
            return top;
          };
          var top = coverAt(y, true);
          if (top === Infinity) return;
          // where Start will land must be free too: moved above each fixed thing it would meet on the way up (at most a few)
          for (var k = 0, at = top - 16 - h / 2, next; k < 4 && at > h && (next = coverAt(at, false)) < Infinity; k++) {
            top = Math.min(top, next);
            at = next - 16 - h / 2;
          }
          var by = r.bottom - (at + h / 2); // Start's bottom 16 px above the highest of them
          var sc = self.el.parentElement;
          while (sc && !(/(auto|scroll)/.test(getComputedStyle(sc).overflowY) && sc.scrollHeight > sc.clientHeight))
            sc = sc.parentElement;
          sc = sc || document.scrollingElement;
          if (by > 0 && sc) sc.scrollBy({ top: by, behavior: STILL ? 'auto' : 'smooth' });
        });
      });
    };
    // ---------- the compact question beside the board (marks land here) ----------
    P.renderQuestion = function () {
      var self = this,
        qd = this.lesson.question,
        box = this.$('.l5-q'),
        mine = this.choiceIndex(),
        stats = this.ctx && this.ctx.stats,
        q = this.q;
      var text = String(qd.text).replace(/\[\[(\w+)\|([\s\S]+?)\]\](?!\])/g, '<span data-mark="$1">$2</span>'); // the phrase may hold "]" ("[nearest integer]"): it ends at the first "]]" not followed by one more "]" (as MARK_RE in tools/write_lesson.py)
      box.classList.add('fold');
      var lz = box.querySelector('svg.l5-qlaser');
      if (lz) lz.remove(); // the pointer's layer goes with the old question, as the HTML's rewrite took it
      // React: ui/QuestionCard.jsx (the question's own HTML goes in as it is; the engine then wraps its pictures, typesets it and points at it)
      var numeric = this.numeric(),
        my = this.mine();
      this._qSeq = (this._qSeq || 0) + 1;
      this.win.q.set({
        seq: this._qSeq,
        folded: true,
        answered: false,
        text: text,
        numeric: numeric,
        mineText: numeric && my && my.text ? my.text : null,
        mineRight: !!(my && my.right),
        correct: numeric ? fmtNum(q.correctValue) : null,
        opts: numeric
          ? []
          : qd.options.map(function (o, i) {
              return {
                key: LETTER[i],
                html: optHtml(o),
                mine: i === mine,
                right: !!(q.options[i] && q.options[i].isCorrect),
              };
            }),
      });
      box.dataset.answered = 'false';
      this.syncAnswer();
      box.querySelectorAll('.l5-q-text img').forEach(function (img) {
        // every picture, so spots can sit on any of them
        var w = h('span', 'l5-q-img');
        img.parentNode.insertBefore(w, img);
        w.appendChild(img);
        img.removeAttribute('style');
      });
      mathIn(box);
    };
    P.qToggle = function () {
      // the student's "Show full" / "Fold" (opened by the student, it stays open: P.frame)
      var box = this.$('.l5-q'),
        f = !box.classList.contains('fold');
      box._student = !f;
      if (f) this.qMarksGone();
      this.qFold(f);
    };
    P.qFold = function (f) {
      var box = this.$('.l5-q');
      box.classList.toggle('fold', f);
      this.win.q.set({ folded: f });
    };
    P.refold = function () {
      // on phones the question goes back to a strip once he has finished pointing
      var box = this.$('.l5-q');
      if (!this.strip() || box.classList.contains('fold')) return;
      var self = this,
        tries = 0;
      (function later() {
        // after he has finished marking it (a reading's underline still drawing: wait, up to ~12 s)
        setTimeout(
          function () {
            if (box.classList.contains('fold') || box._student || self.inReading()) return;
            if (self.qMarksLive() && ++tries < 15) return later();
            self.qMarksGone();
            self.qFold(true);
          },
          tries ? 800 : 1500,
        );
      })();
    };
    // Showing, not writing: pointing at the question is a laser (the same red dot as on the board), never a
    // pen mark that stays. target = a [[mark|…]] id, "option:A", "img:x,y,w,h" (% of the picture), "picture" / "picture:2" (a whole picture) or a node.
    // Named parts of the question's pictures: sent with the question (`q.figures[i].spots`, % of that
    // picture), plus any the sidecar adds (`spots`). name → "img<n>:x,y,w,h".
    P.spotList = function () {
      var out = {},
        box = this.$('.l5-q'),
        srcs = [].map.call(box.querySelectorAll('.l5-q-img img'), function (im) {
          return im.getAttribute('src') || '';
        });
      (this.q.figures || []).forEach(function (f, i) {
        var n = srcs.indexOf(f.src) + 1 || i + 1;
        Object.keys(f.spots || {}).forEach(function (nm) {
          out[nm] = 'img' + n + ':' + f.spots[nm].join(',');
        });
      });
      return Object.assign(out, this.extra.spots || {});
    };
    P.qTarget = function (target) {
      var box = this.$('.l5-q');
      if (typeof target === 'string' && /^spot:/.test(target)) return this.qTarget(this.spotList()[target.slice(5)]);
      var whole = /^picture(?::(\d+))?$/.exec(typeof target === 'string' ? target : ''); // the whole of a question picture ("picture", "picture:2"), when he explains it
      if (whole) {
        var pic = box.querySelectorAll('.l5-q-img')[(+whole[1] || 1) - 1];
        return pic ? { wrap: pic, pct: [0, 0, 100, 100] } : null;
      }
      var m = /^img(\d*):([\d.]+),([\d.]+),([\d.]+),([\d.]+)/.exec(typeof target === 'string' ? target : '');
      if (m) {
        var wrap = box.querySelectorAll('.l5-q-img')[(+m[1] || 1) - 1];
        return wrap ? { wrap: wrap, pct: m.slice(2).map(Number) } : null;
      }
      if (typeof target !== 'string') return target ? { node: target } : null;
      var o = /^option:([A-Z])/.exec(target);
      var node = o
        ? box.querySelectorAll('.l5-q-opts li')[LETTER.indexOf(o[1])]
        : box.querySelector('[data-mark="' + target + '"]');
      return node ? { node: node } : null;
    };
    // The lines a passage of the question covers in the panel, one box each. A passage's client rects are one per inline piece, and each
    // piece of maths in it is a piece of its own: Q77's four lines came as eleven rects, so the laser drew eleven strokes in 1.2 s.
    function lineRows(rects) {
      var rows = [];
      rects.forEach(function (c) {
        var mid = c.y + c.h / 2,
          r = rows.filter(function (q) {
            return mid > q.y && mid < q.y + q.h;
          })[0];
        if (!r) {
          rows.push({ x: c.x, y: c.y, w: c.w, h: c.h });
          return;
        }
        var x1 = Math.max(r.x + r.w, c.x + c.w),
          y1 = Math.max(r.y + r.h, c.y + c.h);
        r.x = Math.min(r.x, c.x);
        r.y = Math.min(r.y, c.y);
        r.w = x1 - r.x;
        r.h = y1 - r.y;
      });
      return rows.sort(function (a, b) {
        return a.y - b.y;
      });
    }
    // When he has read a passage of the question aloud: the end of the last sentence, from his pointing word on, that brings in a word
    // of it he had not said before in this line. He reads the question in its own words in either language (they are its technical
    // terms: "parallel plate capacitor", "dielectrics"), so its words find where he reads it; a later sentence that only says them
    // again ("Energy density means ...") explains it, it doesn't read it. With no word found: the sentence he points in.
    // last: the end of the sentence where he names its words for the LAST time in the line, not the first. He reads a passage once
    // and may come back to it ("We want the local minimum values of f … Then we add those values"): the sweep follows the reading, the
    // underline stays until he is done with it (Q83, owner 2026-11-11: it faded while he was still talking about those words).
    // (owner 2026-11-23, Q126: "the underline stays under 'Consider' the whole time the list A to E is read") "Done with it" is the END OF
    // HIS LAST WORD of the passage, not the end of the sentence that word stands in: a mark covers some of a sentence, and what he says after its last
    // word (the list the question gives, a comment) is not what it marks. A line in which no word of the passage is found keeps the sentence he points in.
    P.qReadEnd = function (ctx, el, from, last) {
      var end = null,
        seen = {};
      String(el.textContent || '')
        .split(/\s+/)
        .forEach(function (w) {
          var n = norm(w);
          if (n.length < 4 || !LC.weight(n) || seen[n]) return; // the words that carry meaning ("the", "with" don't)
          seen[n] = 1;
          var t = ctx.at([n.slice(0, 5)]); // the first time he says it; a stem, so "dielectrics" is "dielectric" too
          if (last)
            for (var k = 2; k <= 24; k++) {
              var u = ctx.at({ w: [n.slice(0, 5)], n: k });
              if (u == null) break;
              t = u;
            }
          if (t != null && t >= from) {
            var e = ctx.wordEnd ? ctx.wordEnd(t) : ctx.sentEnd ? ctx.sentEnd(t) : ctx.dur;
            end = end == null ? e : Math.max(end, e);
          }
        });
      if (end == null) end = ctx.sentEnd ? ctx.sentEnd(from) : ctx.dur;
      return Math.min(end, ctx.dur);
    };
    // How long an underline rests once he is done with its words: qDwellMs when his line ends there (the eye lands on it, and the line's own end
    // pause follows), qTrailMs when he goes on speaking of something else (qMoveOnMs or more of the line is left)
    P.qDwell = function (ctx, done) {
      return ctx.dur - done > this.cfg.qMoveOnMs ? this.cfg.qTrailMs : this.cfg.qDwellMs;
    };
    // The time span of the line in which he says the words of a mark: {s: his first word of it, e: the end of his last}. null: none of them said.
    P.qCovered = function (ctx, el, from) {
      var s = null,
        e = null,
        seen = {};
      String(el.textContent || '')
        .split(/\s+/)
        .forEach(function (w) {
          var n = norm(w);
          if (n.length < 4 || !LC.weight(n) || seen[n]) return;
          seen[n] = 1;
          var t = ctx.at([n.slice(0, 5)]),
            u = t;
          if (t == null) return;
          for (var k = 2; k <= 24; k++) {
            var x = ctx.at({ w: [n.slice(0, 5)], n: k });
            if (x == null) break;
            u = x;
          }
          if (u < from) return;
          s = s == null ? Math.max(t, from) : Math.min(s, Math.max(t, from));
          var we = ctx.wordEnd ? ctx.wordEnd(u) : u;
          e = e == null ? we : Math.max(e, we);
        });
      return s == null ? null : { s: s, e: Math.min(e, ctx.dur) };
    };
    // ---------- a list the question gives (A. … E., (i) … (iii), 1. … 3.) outside any mark, read in a point's line ----------
    // Owner 2026-11-23, Q126: the point on "Consider the following alkenes :" reads the list A to E as well, and the list is no mark's, so nothing
    // was lit while he read it (and the underline stayed on the stem: P.qReadEnd). The player finds such a list by itself, from the question's own
    // text: the run of lines right beside the mark (after it, else before it) that each begin with a label and count on (A B C, 1 2 3, i ii iii), in
    // no mark. When his line says the labels of it, in order, on that side of the mark's words (two or more: "A, one butene, B, one pentene"), ONE
    // soft highlight lies over those lines from his first label to the end of his sentence, and goes. One thing is lit at a time: the underline has
    // faded at his last word of the mark by then (qReadEnd), the highlight takes the eye to the list. No lesson data asks for it, and a list he does
    // not name label by label gets none (nothing is lit that he does not say).
    var LIST_LEAD = /^\s*\(?([A-Za-z]|[ivxIVX]{1,4}|\d{1,2})\s*[.)]\s*(?=\S|$)/,
      NUM_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
    function romanVal(r) {
      var m = { i: 1, v: 5, x: 10 },
        t = 0,
        a = String(r).toLowerCase();
      for (var i = 0; i < a.length; i++) {
        var v = m[a[i]],
          nx = m[a[i + 1]];
        t += nx > v ? -v : v;
      }
      return t;
    }
    // The labels of a run of lines as one counting sequence → [{say: [the forms a voice says]}] one per line, or null when they do not count on
    function listLabels(labels) {
      var kinds = [
        [
          function (l) {
            return /^\d{1,2}$/.test(l);
          },
          function (l) {
            return +l;
          },
          function (l, n) {
            return [String(n), NUM_WORDS[n]];
          },
        ],
        [
          function (l) {
            return /^[ivx]+$/i.test(l);
          },
          romanVal,
          function (l, n) {
            return [l.toLowerCase(), NUM_WORDS[n]];
          },
        ],
        [
          function (l) {
            return /^[A-Za-z]$/.test(l);
          },
          function (l) {
            return l.toLowerCase().charCodeAt(0) - 96;
          },
          function (l) {
            return [l];
          },
        ],
      ];
      for (var k = 0; k < kinds.length; k++) {
        var K = kinds[k];
        if (!labels.every(K[0])) continue;
        var ns = labels.map(K[1]);
        if (
          !ns.every(function (n, i) {
            return i === 0 || n === ns[i - 1] + 1;
          })
        )
          continue;
        return labels.map(function (l, i) {
          return { say: K[2](l, ns[i]).filter(Boolean), upper: K === kinds[2] && l === l.toUpperCase() };
        });
      }
      return null;
    }
    // The run of lines beside `el` (a mark's element in the question's text; a <br> ends a line): after it when `after`, else before it. Only lines
    // of plain text (and maths), each starting with a label; a mark or an empty line ends the run, and the run starts on the line after the mark's own.
    // → {lines: [[node]], labels: [...], rects: [client rects of the lines]} or null
    function qListNear(el, after) {
      var isBr = function (x) {
          return x.nodeType === 1 && x.tagName === 'BR';
        },
        blank = function (x) {
          return x.nodeType === 3 && !/\S/.test(x.nodeValue);
        };
      var lines = [],
        cur = [],
        seenBr = false,
        natural = true;
      for (var n = after ? el.nextSibling : el.previousSibling; n; n = after ? n.nextSibling : n.previousSibling) {
        if (seenBr && n.nodeType === 1 && n.hasAttribute && n.hasAttribute('data-mark')) {
          natural = false;
          break;
        }
        if (isBr(n)) {
          if (!seenBr) {
            cur = [];
            seenBr = true;
            continue;
          } // the rest of the mark's own line (its colon, a second mark: "Arrange [[the elements]] in [[order]] :") is the stem's
          if (cur.every(blank)) {
            natural = false;
            break;
          }
          lines.push(after ? cur : cur.reverse());
          cur = [];
          continue;
        }
        cur.push(n);
      }
      if (natural && seenBr && cur.length && !cur.every(blank)) lines.push(after ? cur : cur.reverse());
      if (!after) lines.reverse(); // document order
      var keep = [],
        labels = [];
      var take = function (ln) {
        var f = ln.filter(function (x) {
            return !blank(x);
          })[0],
          m = f && f.nodeType === 3 ? LIST_LEAD.exec(f.nodeValue) : null;
        return m ? m[1] : null;
      };
      if (after) {
        for (var i = 0; i < lines.length; i++) {
          var l = take(lines[i]);
          if (l == null) break;
          keep.push(lines[i]);
          labels.push(l);
        }
      } else {
        for (var j = lines.length - 1; j >= 0; j--) {
          var l2 = take(lines[j]);
          if (l2 == null) break;
          keep.unshift(lines[j]);
          labels.unshift(l2);
        }
      }
      var seq = keep.length >= 2 ? listLabels(labels) : null;
      return seq ? { lines: keep, seq: seq } : null;
    }
    P.qList = function (ctx, el, from, svg, run) {
      if (!this.cfg.qList || !ctx || !ctx.words || !ctx.words.length || !el || !el.parentNode || !svg) return;
      var cov = this.qCovered(ctx, el, from),
        W = ctx.words,
        self = this,
        ck = this.ck(),
        cfg = this.cfg,
        hit = null;
      if (!cov) return;
      [true, false].forEach(function (after) {
        if (hit) return;
        var L = qListNear(el, after);
        if (!L) return;
        var i0 = 0,
          i1 = W.length; // the words he says on that side of the mark's own
        if (after) while (i0 < W.length && W[i0].s < cov.e - 30) i0++;
        else while (i1 > 0 && W[i1 - 1].e > cov.s + 30) i1--;
        var at = [],
          pos = i0;
        L.seq.forEach(function (lab) {
          // each label said, in order: "A" (an uppercase letter, so the article "a" is not one), "1" / "one", "ii" / "two"
          for (var i = pos; i < i1; i++) {
            var w = String(W[i].w).replace(/[^\p{L}\p{N}\p{M}]/gu, '');
            if (lab.say.indexOf(lab.upper ? w : w.toLowerCase()) >= 0) {
              at.push(i);
              pos = i + 1;
              return;
            }
          }
        });
        if (at.length >= 2) hit = { L: L, first: at[0], last: at[at.length - 1], i1: i1, after: after };
      });
      if (!hit) return;
      var j = hit.last;
      while (j < hit.i1 - 1 && !LC.sentEnd(W[j].w)) j++; // to the end of the sentence that names his last label
      var ws = hit.after
          ? Math.max(W[hit.first].s, cov.e + cfg.qTrailMs + cfg.qListGapMs)
          : Math.max(0, W[hit.first].s - cfg.qListLeadMs),
        we = Math.min(W[j].e + cfg.qListHoldMs, ctx.dur);
      if (!(we > ws)) return;
      var rect = null;
      var gone = function () {
        if (rect && rect.parentNode) rect.parentNode.removeChild(rect);
        rect = null;
      };
      ctx
        .waitFor(ws)
        .then(function () {
          if (run !== self.run) return;
          var box = svg.parentNode,
            qr = box.getBoundingClientRect(),
            x0 = Infinity,
            y0 = Infinity,
            x1 = -Infinity,
            y1 = -Infinity;
          hit.L.lines.forEach(function (ln) {
            var rg = document.createRange();
            rg.setStartBefore(ln[0]);
            rg.setEndAfter(ln[ln.length - 1]);
            [].forEach.call(rg.getClientRects(), function (c) {
              if (c.width < 2) return;
              x0 = Math.min(x0, c.left - qr.left);
              y0 = Math.min(y0, c.top - qr.top);
              x1 = Math.max(x1, c.right - qr.left);
              y1 = Math.max(y1, c.bottom - qr.top);
            });
          });
          if (!isFinite(x0)) return;
          rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          [
            ['x', x0 - 8],
            ['y', y0 - 4],
            ['width', x1 - x0 + 16],
            ['height', y1 - y0 + 8],
            ['rx', 8],
            ['opacity', 0],
            ['pointer-events', 'none'],
            ['data-qlist', '1'],
          ].forEach(function (a) {
            rect.setAttribute(a[0], a[1]);
          });
          rect.style.fill = 'var(--wb-laser, #e0102a)';
          rect.style.fillOpacity = '0.13';
          rect.style.stroke = 'var(--wb-laser, #e0102a)';
          rect.style.strokeOpacity = '0.55';
          rect.style.strokeWidth = '1.5';
          svg.appendChild(rect);
          var r = rect;
          return ck
            .animate(220, function (p) {
              r.setAttribute('opacity', p.toFixed(3));
            })
            .then(function () {
              return ctx.waitFor(we);
            })
            .then(function () {
              if (run !== self.run || !r.parentNode) return gone();
              return ck
                .animate(400, function (p) {
                  r.setAttribute('opacity', (1 - p).toFixed(3));
                })
                .then(gone);
            });
        })
        .then(null, gone);
    };
    // The laser on the question as he reads it (Q77 rehearsal, 2026-11-10: a four-line passage underlined at once on his first word and
    // gone two seconds later, while he was still reading it; "a student needs a bit of time to see things and read"). From his pointing
    // word to the end of the sentence that finishes reading it, each line is drawn in its share of that time (by its length), never
    // quicker than a reader (qReadCharMs) and never past his line; every line rests until he has read it all, plus qDwellMs, then they
    // fade together. A circle loops at its own speed and rests the same way. ctx.qRest is when the rest ends: the point line waits for
    // it, so the laser is never left over the next line.
    // ?givens=trail: when the underline has passed the part he is reading at time t. `sch`: the underline's strokes in order, each {ts: when
    // its part is begun, end: when its stroke is drawn}; the part read at t is the last begun by then (the first, before any). Never before t.
    function qPassAt(sch) {
      return function (t) {
        if (!sch.length) return t;
        var k = 0;
        sch.forEach(function (x, i) {
          if (x.ts <= t) k = i;
        });
        return Math.max(t, sch[k].end);
      };
    }
    P.qRead = function (ctx, el, text, from, rows, o, svg, restRes, run) {
      var self = this,
        ck = this.ck(),
        cfg = this.cfg,
        start = Math.max(from, ctx.now()),
        readEnd = this.qReadEnd(ctx, el, from),
        span = 0;
      var W =
        rows.reduce(function (a, r) {
          return a + r.w;
        }, 0) || 1;
      var fs = parseFloat(getComputedStyle(el).fontSize) || 14,
        floor = text ? (W / (fs * 0.5)) * cfg.qReadCharMs : 0; // about two characters an em (text: words, not a spot on a picture)
      if (o.underline) {
        span = Math.max(readEnd - start, floor, o.ms);
        span = Math.min(span, Math.max(o.ms, ctx.dur - start));
      }
      var done = Math.min(ctx.dur, Math.max(readEnd, this.qReadEnd(ctx, el, from, true), start + span)); // he has read it and is done with it, and the stroke is under all of it
      // and never before a student can read it: a short point line that paraphrases the passage ended the underline with its one sentence,
      // 2.9 s for 57 characters (Q31, 2026-11-11); the point line waits for the rest (ctx.qRest), as for a rough note (handMove)
      done = Math.max(done, start + floor);
      var rest = ctx.waitFor(done).then(function () {
        return run === self.run ? ck.wait(self.qDwell(ctx, done)) : null;
      });
      rest.then(restRes);
      if (ctx._passRes) {
        var acc = start;
        ctx._passRes(
          qPassAt(
            !o.underline
              ? []
              : rows.map(function (r) {
                  var x = { ts: acc, end: acc + (span * r.w) / W };
                  acc = x.end;
                  return x;
                }),
          ),
        );
      }
      var live = function () {
        return run === self.run;
      };
      if (!o.underline) {
        qSee(svg, rows[0], 0, ck, live);
        return rt.WB.laserIn(
          qTop(svg),
          svg,
          rows[0],
          ck,
          Object.assign({}, o, { hold: 0, until: rest }),
          Math.random() * 9,
        );
      }
      var at = start;
      return Promise.all(
        rows.map(function (r) {
          var s = at,
            ms = (span * r.w) / W;
          at += ms;
          return ctx.waitFor(s).then(function () {
            // on his voice's time: a pause in his voice pauses the stroke too
            if (run !== self.run) return;
            qSee(svg, r, Math.max(120, ms), ck, live);
            return rt.WB.laserIn(
              qTop(svg),
              svg,
              r,
              ck,
              Object.assign({}, o, { ms: Math.max(120, ms), hold: 0, until: rest }, rowUy(o, r)),
              Math.random() * 9,
            );
          });
        }),
      );
    };
    // The marked passage as it stands on screen, unit by unit for LC.readAlong: each word of its text (its box from a Range) and each
    // piece of typeset maths whole (its TeX from MathJax's own record, or MathText's while MathJax is away), with the punctuation after it.
    function passageOnScreen(el, qr) {
      var out = [],
        items = [];
      try {
        items = window.MathJax.startup.document.getMathItemsWithin(el) || [];
      } catch (e) {}
      var box = function (r) {
        return { x: r.left - qr.left, y: r.top - qr.top, w: r.width, h: r.height };
      };
      (function walk(n) {
        if (n.nodeType === 3) {
          LC.passageWords(n.nodeValue).forEach(function (t) {
            // the same words as LC.passageUnits (a hyphen compound is one)
            if (t.punct) {
              if (out.length)
                out[out.length - 1].brk = Math.max(out[out.length - 1].brk, /[,;:]/.test(t.punct) ? 1 : 2);
              return;
            }
            var rg = document.createRange();
            rg.setStart(n, t.at);
            rg.setEnd(n, t.at + t.len);
            out.push({ text: t.word, math: false, w: LC.wordSaid(t.word), brk: 0, r: box(rg.getBoundingClientRect()) });
          });
          return;
        }
        if (n.nodeType !== 1 || /^(svg|script|style|button)$/i.test(n.tagName)) return;
        if (/^mjx-container$/i.test(n.tagName) || n.classList.contains('gs-tex')) {
          var it = items.filter(function (x) {
              return x.typesetRoot === n;
            })[0],
            tex = String(n.dataset.tex || (it && it.math) || '').replace(/^\$+|\$+$/g, '');
          out.push({
            text: tex,
            math: true,
            w: tex ? LC.speakTex(tex).map(LC.canon).filter(Boolean) : [],
            brk: 0,
            r: box(n.getBoundingClientRect()),
          });
          return;
        }
        [].forEach.call(n.childNodes, walk);
        if (/^(td|th)$/i.test(n.tagName) && out.length) out[out.length - 1].cell = 1; // a table cell ends a clause (LC.passageClauses): a row's cells are not one stretch of reading
      })(el);
      return out.filter(function (u) {
        return u.r.w > 0;
      });
    }
    // The table cell a question element is (or sits in): MathJax's array cell or an HTML one. null for anything else.
    function qCellOf(el) {
      if (!el || !el.closest) return null;
      var c = el.closest('mjx-mtd, td, th');
      return c && c.closest('.l5-q') ? c : null;
    }
    // How a cell is marked inside its own box (cell: its box in the panel's coordinates). The laser's dot (radius 7k) and its stroke must stay
    // inside the grid lines, so the scale is smaller than the panel's usual 0.55 and the ring is inscribed with the dot's room left (CELL_IN)
    // and the hand's wobble (4 %) taken off. A wide cell (a row's label, the same 3.2 ratio as anywhere) is underlined inside its own bottom.
    var CELL_K = 0.4,
      CELL_IN = 1 + 7 * CELL_K;
    function cellMark(cell, how) {
      var k = CELL_K,
        m = CELL_IN,
        o = { scale: k, ring: null, uy: null, turns: 1 };
      if (underlines(cell, how)) {
        o.underline = true;
        o.uy = cell.y + cell.h - m - 1.6 * k;
        return { box: { x: cell.x + m + 8 * k, y: cell.y, w: Math.max(4, cell.w - 2 * m - 16 * k), h: cell.h }, o: o };
      }
      o.underline = false;
      o.ring = {
        cx: cell.x + cell.w / 2,
        cy: cell.y + cell.h / 2,
        rx: Math.max(3, (cell.w / 2 - m) / 1.04),
        ry: Math.max(3, (cell.h / 2 - m) / 1.04),
      };
      return { box: cell, o: o };
    }
    // One quick pointer at a time in the question panel: earlier ones fade out now (180 ms, as Board.laser retires its own)
    function retireQPoints(svg, ck) {
      [].forEach.call(svg.querySelectorAll('[data-qpoint]'), function (old) {
        if (old.__retired) return;
        old.__retired = 1;
        var o0 = +(old.getAttribute('opacity') || 1);
        ck.animate(180, function (p) {
          old.setAttribute('opacity', (o0 * (1 - p)).toFixed(3));
        }).then(function () {
          old.remove();
        });
      });
    }
    function rowUy(o, r) {
      var uy = o.uyOf ? o.uyOf(r) : null;
      return uy == null ? {} : { uy: uy };
    } // the options of one row's stroke: its y, when the next row is close
    // Where an underline of one row of the question goes (S28: "every stroke sits under its own row's text, clear of the next
    // row"): the laser's usual place, a little under the row, unless the next row of the panel's text starts there: the panel's rows are only
    // about 5 px taller than their text, so the stroke sat ON the next row's first letters and read as an overline of it. Clamped to leave 2 px
    // before the next row's top, never above the row's own text. null: the laser's own place (nothing below, or no room to give).
    function qUnderY(all, r, k) {
      var mid = r.y + r.h / 2,
        next = Infinity;
      all.forEach(function (u) {
        var m = u.r.y + u.r.h / 2;
        if (!(m > r.y && m < r.y + r.h) && u.r.y > mid + 3 && u.r.y < next) next = u.r.y;
      });
      if (!isFinite(next)) return null;
      var want = r.y + r.h + 9 * k,
        uy = Math.min(want, next - 2.5 - 1.5 * k);
      return uy < want ? Math.max(uy, r.y + r.h) : null;
    }
    // Which parts of a marked passage he says, and when (owner, 2026-11-12, Q79: "From a uniform square plate of mass M and side a, a
    // concentric circular disc of radius a/2 is removed" underlined line by line, by its length, while he said it his own way a piece a
    // sentence: "There is a square plate. Its mass is M and its side is a. It is uniform…"). LC.readAlong hears the passage's words in his
    // line (the player's own matching: stems, a formula said most of the way, ए for a) and groups them: a group is what is underlined at
    // once, a sentence's pieces ("square plate" → "mass M and side a" → "uniform" → "disc" → "radius a/2"). null when he reads it all in
    // one go (whole: the reading sweep, P.qRead, as before) or only talks about it ("the answer is written as a fraction": the whole
    // passage, pointed at, as before). Each piece: the rows its words take on screen and when he says them.
    P.qAlong = function (ctx, el, qr, say, from, only) {
      if (!say || !LC.readAlong) return null;
      var units = passageOnScreen(el, qr),
        A = units.length ? LC.readAlong(units, say) : null,
        cfg = this.cfg,
        n = LC.tokens(say).length;
      if (!A || !A.read || (A.whole && only == null) || !A.groups.length) return null;
      if (only == null && LC.readClauses) return this.qClauses(ctx, el, units, say, from); // piece by piece: clause by clause, forward only (a laser from a working line, `only`, keeps its pieces)
      var groups = A.groups
        .map(function (g) {
          return g.pieces
            .filter(function (p) {
              return only == null || p.s === only;
            })
            .map(function (p) {
              var ts = ctx.at({ i: p.i0 }),
                te = p.i1 + 1 < n ? ctx.at({ i: p.i1 + 1 }) : ctx.dur; // ctx.at past his last word would ask the twin line
              if (ts == null) return null;
              if (te == null || te <= ts) te = Math.min(ctx.sentEnd ? ctx.sentEnd(ts) : ctx.dur, ts + 900);
              return {
                ts: ts,
                te: te,
                rows: lineRows(
                  units.slice(p.a, p.b + 1).map(function (u) {
                    return u.r;
                  }),
                ),
              };
            })
            .filter(function (p) {
              return p && p.te >= from - cfg.qEarlyMs;
            }); // said well before he points: not underlined late
        })
        .filter(function (g) {
          return g.length;
        });
      return groups.length ? groups : null;
    };
    // What the underline draws when he reads the passage piece by piece (S28; LC.readClauses, docs/research/2026-11-16-question-underline-sync.md):
    // the passage's clauses, forward only. One group per visit (a clause): a clause he names in the question's order is a group of growing
    // pieces (each ends on the word he says; steps due within qGrowJoinMs of the one before are one stroke), one he names in another order
    // (Hinglish grammar) is one piece drawn whole as he enters it. Each piece: the rows its words take on screen and when he says them.
    // groups.lastSaid: the end of his last word of the passage (the reading is not over before it, maths too). null when nothing is read.
    P.qClauses = function (ctx, el, units, say, from) {
      var cfg = this.cfg,
        n = LC.tokens(say).length,
        fs = parseFloat(getComputedStyle(el).fontSize) || 14;
      var R = LC.readClauses(units, say, { minUnits: cfg.qClauseMinUnits });
      var rowsOf = function (a, b) {
        return lineRows(
          units.slice(a, b + 1).map(function (u) {
            return u.r;
          }),
        );
      };
      var chars = function (rows) {
        return (
          rows.reduce(function (t, r) {
            return t + r.w;
          }, 0) /
          (fs * 0.5)
        );
      };
      var tAt = function (i) {
        return i < n ? ctx.at({ i: i }) : ctx.dur;
      };
      var groups = [];
      R.visits.forEach(function (v) {
        var te = tAt(v.i1 + 1),
          ts = ctx.at({ i: v.i0 });
        if (ts == null || (te != null && te < from - cfg.qEarlyMs)) return; // said well before he points: not underlined late
        if (te == null || te <= ts) te = Math.min(ctx.sentEnd ? ctx.sentEnd(ts) : ctx.dur, ts + 900);
        if (!v.grow) {
          groups.push([{ ts: ts, te: te, rows: rowsOf(v.a, v.b), whole: true }]);
          return;
        }
        var out = [],
          end = -1e9;
        v.grow.forEach(function (st) {
          var t0 = ctx.at({ i: st.i0 }),
            t1 = tAt(st.i1 + 1);
          if (t0 == null) return;
          if (t1 == null || t1 <= t0) t1 = t0 + 300;
          var rows = rowsOf(st.a, st.b),
            s0 = Math.max(t0, end),
            ms = Math.max(cfg.qGrowMinMs, cfg.qClauseCharMs * chars(rows)),
            last = out[out.length - 1];
          if (last && s0 <= end + cfg.qGrowJoinMs) {
            last.b = st.b;
            last.te = Math.max(last.te, t1);
            last.rows = rowsOf(last.a, st.b);
            end = Math.max(end, s0) + ms;
          } // due already: one stroke
          else {
            out.push({ a: st.a, b: st.b, ts: out.length ? t0 : Math.min(ts, t0), te: t1, rows: rows, grow: true });
            end = Math.max(out[out.length - 1].ts, end) + ms;
          }
        });
        if (out.length) groups.push(out);
      });
      if (!groups.length) return null;
      groups.lastSaid = R.last >= 0 ? tAt(R.last + 1) : 0;
      return groups;
    };
    // Underline each group as he says it: each piece from his first word of it, for as long as he takes to say it and never quicker than
    // a reader (qReadCharMs), one stroke at a time. A group stays until the next one begins (and at least qGroupMs after it is drawn: no
    // flicker), so there is one underline at a time; the last stays until he is done with the passage (qReadEnd, last), plus qDwellMs,
    // as the reading sweep does (ctx.qRest: the point line waits for it).
    P.qFollow = function (ctx, el, groups, from, o, svg, restRes, run) {
      var self = this,
        ck = this.ck(),
        cfg = this.cfg,
        fs = parseFloat(getComputedStyle(el).fontSize) || 14,
        free = Math.max(from, ctx.now()),
        drawn = [];
      var ends = groups.map(function () {
        var r,
          p = new Promise(function (res) {
            r = res;
          });
        return { p: p, r: r };
      });
      var over = function () {
        ends.forEach(function (e) {
          e.r();
        });
      };
      var lastEnd = 0;
      // how long a piece takes to draw: an old piece (readAlong's) as long as he takes to say it and never quicker than a reader; a clause
      // reading's piece (S28, qAlong): a growing step promptly (qClauseCharMs a character, at least qGrowMinMs), a clause entered whole at least
      // qClauseMinMs, neither slower than a reader
      var msOf = function (p, W) {
        var reader = (W / (fs * 0.5)) * cfg.qReadCharMs,
          quick = (W / (fs * 0.5)) * cfg.qClauseCharMs;
        return p.grow
          ? Math.max(cfg.qGrowMinMs, Math.min(reader, quick))
          : p.whole
            ? Math.max(cfg.qClauseMinMs, Math.min(reader, quick))
            : Math.max(p.te - p.ts, reader, 300);
      };
      if (ctx._passRes) {
        // the same schedule the chain below keeps (?givens=trail)
        var f2 = free,
          sch = [];
        groups.forEach(function (g) {
          g.forEach(function (p) {
            var W =
                p.rows.reduce(function (a, r) {
                  return a + r.w;
                }, 0) || 1,
              ms = msOf(p, W),
              s = Math.max(p.ts, f2);
            f2 = s + ms;
            sch.push({ ts: p.ts, end: s + ms });
          });
        });
        ctx._passRes(qPassAt(sch));
      }
      var chain = groups.reduce(function (prev, g, k) {
        return g.reduce(function (pp, p, j) {
          return pp.then(function () {
            if (run !== self.run) return;
            var W =
                p.rows.reduce(function (a, r) {
                  return a + r.w;
                }, 0) || 1,
              ms = msOf(p, W),
              s = Math.max(p.ts, free);
            free = s + ms;
            return ctx.waitFor(s).then(function () {
              // on his voice's time, as the reading sweep
              if (run !== self.run) return;
              if (k && !j) {
                var before = ends[k - 1],
                  left = Math.max(0, lastEnd + cfg.qGroupMs - ck.t);
                ck.wait(left).then(function () {
                  before.r();
                });
              } // the group before goes as this one comes
              var at = 0;
              return Promise.all(
                p.rows.map(function (r) {
                  var t = at,
                    rm = (ms * r.w) / W;
                  at += rm;
                  return ck.wait(t).then(function () {
                    if (run !== self.run) return;
                    qSee(svg, r, Math.max(120, rm), ck, function () {
                      return run === self.run;
                    });
                    drawn.push(
                      rt.WB.laserIn(
                        qTop(svg),
                        svg,
                        r,
                        ck,
                        Object.assign({}, o, { ms: Math.max(120, rm), hold: 0, until: ends[k].p }, rowUy(o, r)),
                        Math.random() * 9,
                      ),
                    );
                    return ck.wait(rm);
                  });
                }),
              ).then(function () {
                lastEnd = ck.t;
              });
            });
          });
        }, prev);
      }, Promise.resolve());
      var done = restRes
        ? Math.min(
            ctx.dur,
            Math.max(this.qReadEnd(ctx, el, from), this.qReadEnd(ctx, el, from, true), groups.lastSaid || 0),
          )
        : 0; // a quick point (no rest): when its words are said; and his last word of the passage, maths too (S28)
      var rest = Promise.all([chain, ctx.waitFor(done)]).then(function () {
        return run === self.run
          ? ck.wait(Math.max(restRes ? self.qDwell(ctx, done) : cfg.laserHoldMs, lastEnd + cfg.qGroupMs - ck.t))
          : null;
      });
      var fin = function () {
        over();
        if (restRes) restRes();
      };
      rest.then(fin, fin);
      return chain.then(
        function () {
          return Promise.all(drawn);
        },
        function (e) {
          over();
          throw e;
        },
      );
    };
    // o.ctx: the spoken line's ctx (P.beat), for a point line: the laser follows his reading (P.qRead). Without it (a quick point on a
    // name he says) it circles or underlines at the laser's own speed.
    P.qLaser = function (target, o) {
      var self = this,
        box = this.$('.l5-q'),
        t = this.qTarget(target);
      if (!t) {
        if (o && o.ctx && o.ctx._passRes)
          o.ctx._passRes(function (x) {
            return x;
          });
        return Promise.resolve();
      }
      // A pointer into the question from a line of working (a line's `lasers` on a question mark or an option, his hand's mark on one) gets
      // what a point line gets (owner, 2026-11-13: "when you highlight something in the question … don't dim the board — confusing"): the
      // board softened and the question lit while it points (a phone: the question unfolded, P.focus), then back. Only point and "look"
      // lines did this; a pointer from a working line underlined the question with the eyes left on the board. Owned only when nobody
      // else has the eyes on the question already (a point line keeps its own focus and gives it back itself).
      var ownF = this.cfg.focusQuestion && this._focusWant !== 'question' && !(o && o.noFocus),
        fN = 0;
      if (ownF) {
        fN = this._qfN = (this._qfN || 0) + 1;
        this.focus('question');
      }
      var giveBack = function () {
        if (ownF && self._qfN === fN && self._focusWant === 'question') {
          self.focus(null, 300);
          self.refold();
        }
      };
      if (o && o.noFocus) {
        o = Object.assign({}, o);
        delete o.noFocus;
      }
      return this.qLaserIn(t, target, o).then(
        function (x) {
          giveBack();
          return x;
        },
        function (e) {
          giveBack();
          throw e;
        },
      );
    };
    // A table or formula in the question wider than the panel keeps its readable size (never shrunk: `.l5-q-text` scrolls sideways) and is visited
    // in parts, as a wide picture is: the part he points at is brought into the panel, centred, at once (a smooth scroll was still moving when
    // the laser's box was measured), the one before it left behind (ADR 0064 item 4).
    P.qVisit = function (el) {
      var sc = el && el.closest ? el.closest('.l5-q-text') : null;
      if (!sc || sc.scrollWidth <= sc.clientWidth + 1) return;
      var s = sc.getBoundingClientRect(),
        r = el.getBoundingClientRect(),
        pad = 10;
      if (r.left >= s.left + pad && r.right <= s.right - pad) return; // already in the panel
      var want =
        r.width > s.width - 2 * pad
          ? sc.scrollLeft + r.left - s.left - pad
          : sc.scrollLeft + (r.left + r.width / 2) - (s.left + s.width / 2);
      sc.scrollLeft = Math.max(0, Math.min(sc.scrollWidth - sc.clientWidth, want));
    };
    function qShift(sc) {
      var box = sc.closest('.l5-q');
      if (box)
        [].forEach.call(box.querySelectorAll('svg[data-qscroll]'), function (v) {
          if (v.__sc === sc)
            v.firstChild.setAttribute('transform', 'translate(' + (v.__s0 - sc.scrollLeft).toFixed(1) + ' 0)');
        });
    }
    function qLayer(svg, el, qr) {
      var sc = el && el.closest ? el.closest('.l5-q-text') : null;
      if (!sc || sc.scrollWidth <= sc.clientWidth + 1) return svg;
      var last = svg.lastElementChild;
      if (last && last.__sc === sc && last.__s0 === sc.scrollLeft) return last.firstChild;
      if (!sc.__qShift) {
        sc.__qShift = 1;
        sc.addEventListener(
          'scroll',
          function () {
            qShift(sc);
          },
          { passive: true },
        );
      }
      var NS = 'http://www.w3.org/2000/svg',
        s = sc.getBoundingClientRect(),
        x = s.left - qr.left - 10,
        w = s.width + 20,
        v = document.createElementNS(NS, 'svg');
      [
        ['x', x],
        ['y', -5000],
        ['width', w],
        ['height', 10000],
        ['viewBox', x + ' -5000 ' + w + ' 10000'],
        ['data-qscroll', '1'],
      ].forEach(function (a) {
        v.setAttribute(a[0], a[1]);
      });
      v.style.overflow = 'hidden';
      v.__sc = sc;
      v.__s0 = sc.scrollLeft;
      v.__x0 = s.left - qr.left;
      svg.appendChild(v);
      return v.appendChild(document.createElementNS(NS, 'g'));
    }
    function qTop(lay) {
      return (lay.closest && lay.closest('svg.l5-qlaser')) || lay;
    }
    function qEase(p) {
      return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    }
    function qSee(lay, r, ms, ck, live) {
      var v = lay.parentNode,
        sc = v && v.__sc;
      if (!sc || !sc.isConnected || !r) return;
      var pad = 16,
        cw = sc.clientWidth,
        max = Math.max(0, sc.scrollWidth - cw),
        cx = r.x - v.__x0 + v.__s0,
        sl = sc.scrollLeft,
        set = function (t) {
          sc.scrollLeft = Math.max(0, Math.min(max, t));
          qShift(sc);
        };
      if (!ms || r.w <= cw - 2 * pad) {
        if (cx >= sl + pad && cx + r.w <= sl + cw - pad) return;
        var to = Math.max(0, Math.min(max, r.w <= cw - 2 * pad ? cx + r.w / 2 - cw / 2 : cx - pad));
        ck.animate(200, function (p) {
          if (live()) set(sl + (to - sl) * qEase(p));
        });
        return;
      }
      var a = cx - pad,
        b = cx + r.w + pad - cw;
      set(a);
      ck.animate(ms, function (p) {
        if (live()) set(a + (b - a) * qEase(p));
      });
    }
    P.qLaserIn = function (t, target, o) {
      var self = this,
        box = this.$('.l5-q');
      if (t.node && box.classList.contains('fold') && !t.wrap) this.qFold(false);
      var el = t.node || t.wrap;
      this.qVisit(el);
      // bring it into view in the panel (the laptop's side column scrolls); in the column layout the question is right above the board and the
      // whole lesson scrolls: scrolling it there would take the student off the board
      if (this.ui.dataset.layout !== 'phone') el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      o = Object.assign({}, o || {});
      var ctx = o.ctx,
        run = this.run,
        from = ctx ? ctx.now() : 0,
        restRes = null,
        say = o.say,
        only = o.only;
      delete o.ctx;
      delete o.say;
      delete o.only;
      if (ctx && !isFinite(from)) {
        if (ctx._passRes)
          ctx._passRes(function (x) {
            return x;
          });
        ctx = null;
      } // his line has already ended
      if (ctx && only == null)
        ctx.qRest = new Promise(function (r) {
          restRes = r;
        });
      if (!(ctx && only == null) && ctx && ctx._passRes)
        ctx._passRes(function (t) {
          return t;
        });
      return this.ck()
        .wait(260)
        .then(function () {
          var qr = box.getBoundingClientRect(),
            r = el.getBoundingClientRect(),
            b;
          if (t.pct)
            b = {
              x: r.left - qr.left + (r.width * t.pct[0]) / 100,
              y: r.top - qr.top + (r.height * t.pct[1]) / 100,
              w: (r.width * t.pct[2]) / 100,
              h: (r.height * t.pct[3]) / 100,
            };
          else b = { x: r.left - qr.left, y: r.top - qr.top, w: r.width, h: r.height };
          o.underline = underlines(b, o.how);
          // A cell of the question's own table (a `qcell:` ref, or a piece of text inside a cell): marked INSIDE its own box (playerfix
          // 2026-11-18, owner on Q80 gms2/gmo1: rings sized like a board ring, 42 x 34 px round a 23 x 21 px cell, crossed the grid lines and the
          // cells round it). A compact cell gets a ring inscribed in it; a wide one (a row's label) a stroke along its own bottom, inside the cell.
          var cellEl = !t.pct && qCellOf(el),
            cellFit = null;
          if (cellEl) {
            var cr = cellEl.getBoundingClientRect();
            cellFit = cellMark({ x: cr.left - qr.left, y: cr.top - qr.top, w: cr.width, h: cr.height }, o.how);
            b = cellFit.box;
            o = Object.assign(o, cellFit.o);
          }
          if (o.underline && !t.pct && !cellFit) {
            // each row's stroke clear of the next row of the question's text (qUnderY)
            var allU = null;
            o.uyOf = function (r) {
              allU = allU || passageOnScreen(box.querySelector('.l5-q-text') || el, qr);
              return qUnderY(allU, r, o.scale != null ? o.scale : 0.55);
            };
          }
          var svg = box.querySelector('svg.l5-qlaser');
          if (!svg) {
            svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('class', 'l5-qlaser');
            box.appendChild(svg);
          }
          var lay = qLayer(svg, el, qr),
            live = function () {
              return run === self.run;
            };
          // a marked phrase that wraps onto two lines has one bounding box covering both lines' full width: underlined
          // as one, the stroke ran under words that are not part of it. Underline each line's piece in turn instead.
          // one pointer at a time in the panel: an earlier quick pointer (a cell, an option, a mark pointed at from a working line) still resting
          // or fading goes now, as on the board (Board.laser). A reading's own underlines (P.qRead / P.qFollow, with his line) are not pointers
          // of this kind and are left to their reading.
          var qp = (self._qPointN = (self._qPointN || 0) + 1);
          if (!(ctx && only == null)) retireQPoints(svg, self.ck());
          var mark = function (pr) {
            var gs = lay.querySelectorAll('[data-laser]'),
              g = gs[gs.length - 1];
            if (g && !g.__qp) {
              g.__qp = qp;
              g.setAttribute('data-qpoint', '1');
            }
            return pr;
          };
          if (cellFit) {
            qSee(lay, b, 0, self.ck(), live);
            return mark(
              rt.WB.laserIn(svg, lay, b, self.ck(), Object.assign({ ms: 1200, blur: 2 }, o), Math.random() * 9),
            );
          }
          var frags =
            !t.pct && o.underline
              ? lineRows(
                  [].filter
                    .call(el.getClientRects(), function (c) {
                      return c.width > 2;
                    })
                    .map(function (c) {
                      return { x: c.left - qr.left, y: c.top - qr.top, w: c.width, h: c.height };
                    }),
                )
              : [];
          var along = ctx && frags.length ? self.qAlong(ctx, el, qr, say, from, only) : null; // he says it his own way, a piece at a time: underline those pieces
          if (ctx && only == null && frags.length && !t.pct) self.qList(ctx, el, from, svg, run); // a list beside the mark that he reads in this line: lit while he does (qList)
          if (along)
            return self.qFollow(
              ctx,
              el,
              along,
              from,
              Object.assign({ scale: 0.55, ms: 1200, blur: 3 }, o),
              lay,
              restRes,
              run,
            );
          if (ctx && only == null)
            return self.qRead(
              ctx,
              el,
              !t.pct,
              from,
              frags.length ? frags : [b],
              Object.assign({ scale: 0.55, ms: 1200, blur: 3 }, o),
              lay,
              restRes,
              run,
            );
          if (frags.length > 1) {
            // one after the other, like one stroke per line; each stays until the last is done, then they fade together
            var each = Object.assign({ scale: 0.55, ms: 1200, blur: 3 }, o),
              ms = each.ms / frags.length,
              n = frags.length;
            var hold = each.hold == null ? 1100 : each.hold;
            return Promise.all(
              frags.map(function (f, k) {
                return self
                  .ck()
                  .wait(k * ms)
                  .then(function () {
                    qSee(lay, f, ms, self.ck(), live);
                    return mark(
                      rt.WB.laserIn(
                        svg,
                        lay,
                        f,
                        self.ck(),
                        Object.assign({}, each, { ms: ms, hold: hold + (n - 1 - k) * ms }, rowUy(each, f)),
                        Math.random() * 9,
                      ),
                    );
                  });
              }),
            );
          }
          qSee(lay, b, o.underline ? o.ms || 1200 : 0, self.ck(), live);
          return mark(
            rt.WB.laserIn(
              svg,
              lay,
              b,
              self.ck(),
              Object.assign({ scale: 0.55, ms: 1200, blur: 3 }, o || {}, rowUy(o, b)),
              Math.random() * 9,
            ),
          );
        })
        .then(null, function (e) {
          if (restRes) restRes();
          throw e;
        }); // a point line waiting for the rest never waits for good
    };
    P.pointAt = function (target, ctx, say) {
      return this.qLaser(target, ctx ? { ctx: ctx, say: say } : null);
    }; // ctx, say: a point line's (see qRead, qAlong)
    // The first word of a marked passage he reads (LC.readFirst on the lesson's own mark), in his own way or in one go, or null: when he reads part of it
    // before his pointing word ("the block leaves the track and then follows a parabola", pointing on "parabola"), the underline starts
    // there, as he says it, not after it (17 of 86 such points in the rehearsal lessons).
    P.qFirst = function (target, say) {
      var m = new RegExp('\\[\\[' + String(target).replace(/\W/g, '') + '\\|([\\s\\S]+?)\\]\\](?!\\])').exec(
        String((this.lesson.question || {}).text || ''),
      );
      return m && say && LC.readFirst ? LC.readFirst(LC.passageUnits(m[1]), say) : null; // whole or in pieces (LC.readFirst says why)
    };
    // A laser of a line on a question mark (`lasers`, ref "mug"), on a word of a sentence that says the mark's words: Q76 rh4m "The glass's
    // index, mu g, is root two, from the question" swept "Its refractive index is √2" on "question", after he had said them. It underlines
    // the words of the mark that sentence says, as he says them ({q, t: his first of them, s: the sentence}); null: as before.
    P.qSaid = function (ctx, ref, t) {
      var r = ctx && ctx.say && typeof ref === 'string' ? this.resolveRef(ref) : null;
      if (!r || !r.q || !LC.readAlong) return null;
      var m = new RegExp('\\[\\[' + String(r.q).replace(/\W/g, '') + '\\|([\\s\\S]+?)\\]\\](?!\\])').exec(
        String((this.lesson.question || {}).text || ''),
      );
      var A = m ? LC.readAlong(LC.passageUnits(m[1]), ctx.say) : null,
        W = LC.heardWords(ctx.say),
        k = 0;
      if (!A || !A.read) return null;
      for (var i = 0; i < W.length; i++) {
        var wt = ctx.at({ i: i });
        if (wt != null && wt <= t + 1) k = i;
      }
      var ps = [];
      A.groups.forEach(function (g) {
        g.pieces.forEach(function (p) {
          if (p.s === W[k].s) ps.push(p);
        });
      });
      return ps.length ? { q: r.q, t: ctx.at({ i: ps[0].i0 }), s: W[k].s } : null;
    };
    P.refold = function () {
      // on phones the question goes back to a strip once he has finished pointing
      var box = this.$('.l5-q');
      if (!this.strip() || box.classList.contains('fold')) return;
      var self = this,
        tries = 0;
      (function later() {
        // after he has finished marking it (a reading's underline still drawing: wait, up to ~12 s)
        setTimeout(
          function () {
            if (box.classList.contains('fold') || box._student || self.inReading()) return;
            if (self.qMarksLive() && ++tries < 15) return later();
            self.qMarksGone();
            self.qFold(true);
          },
          tries ? 800 : 1500,
        );
      })();
    };

    // ---------- say it, point at it ----------
    // Everything the student can see that has a name is registered: formulas and marked words on the board,
    // the molecule's groups, diagram labels, the question's marked words and named spots in its picture
    // (sidecar `spots`). When the voice names one of them, the laser circles it on that word, unless it is
    // being written right now (the pen already shows it), it is off screen, or the line already had two.
    P.thing = function (name, where) {
      var S = this.S,
        keys = LC.thingKeys(name);
      if (!S || !keys) return;
      var k = keys[0],
        t = Object.assign({ keys: k, idx: S.idx, beat: this._beatN }, where),
        kk = k.join(' ');
      if (
        t.box &&
        S.things.some(function (o) {
          return (
            o.box &&
            o.keys.join(' ') === kk &&
            rt.WB.union(o.box, t.box).w < o.box.w + t.box.w &&
            rt.WB.union(o.box, t.box).h < o.box.h + t.box.h
          );
        })
      )
        return;
      keys.forEach(function (ks) {
        S.things.push(Object.assign({}, t, { keys: ks }));
      });
    };
    // Every diagram label, for explicit refs (`diagram:<label>` in lasers and board answers). P.thing skips names too
    // short to point at safely when said aloud (a lone "u" or "h": auto-pointing would fire on every mention), but a
    // ref in the data is deliberate, so it must always find its label (ADR 0021/0022; Q31's "u", Q48's "h" and "g").
    P.dlabel = function (name, box) {
      var S = this.S,
        k = termKey(String(name));
      if (S && k && box) (S.dlabels = S.dlabels || []).push({ k: k, box: box, idx: S.idx });
    };
    P.questionThings = function () {
      var self = this,
        box = this.$('.l5-q');
      box.querySelectorAll('[data-mark]').forEach(function (n) {
        self.thing(n.textContent, { q: n.dataset.mark });
      });
      Object.keys(this.spotList()).forEach(function (name) {
        self.thing(name, { q: 'spot:' + name });
      });
    };
    // The spoken words of a line as names (capGroups: "C H three" is one), each with its key; an ordinary one-letter word (the article "a", the
    // pronoun "I": LC.plainLetter, guides/language.json matching.word_letters) gets no key, so it names no label (playerfix 2026-11-18)
    function spokenGroups(T) {
      var ws = T.words.map(function (w) {
        return w.w;
      });
      return capGroups(ws).map(function (g) {
        return { k: g.a === g.b && LC.plainLetter && LC.plainLetter(ws, g.a) ? '' : termKey(g.t), a: g.a };
      });
    }
    // A pointing reference from the data: line:<id> | line:<id>/<text on that line> | ring:<group> | atom:<molecule id>/<atom name> |
    // ring:<position> | diagram:<label> | spot:<picture part> | option:<a letter the question has> | <question mark id>
    // `avoid`: boxes this same move already took (a strike's refs, one after another), so two refs never land on one copy
    P.resolveRef = function (ref, avoid) {
      var S = this.S,
        m,
        k;
      if (rt.HandMoves && (k = rt.HandMoves.ref(this, ref)) !== undefined) return k; // cell:, qcell:, note: (js/hand-moves.js, ADR 0051 amendment)
      if ((m = /^line:([^/]+)(?:\/(.+))?$/.exec(ref))) {
        var L = S.lines[m[1]];
        if (!L) return null;
        if (!m[2]) return { box: L.box };
        var many = L.findAll ? L.findAll(m[2]) : [];
        if (many.length > 1) return { box: this.whichCopy(many, avoid, ref), copies: many.length };
        var f = L.find(m[2]);
        return f ? { box: f.box } : null;
      }
      if ((m = /^ring:(.+)$/.exec(ref))) {
        if (!S.mol) return null;
        if (/^\d$/.test(m[1])) {
          var a = S.mol.atom(+m[1]);
          return { box: { x: a.x - 18, y: a.y - 18, w: 36, h: 36 } };
        }
        k = termKey(m[1]);
        var n = (S.mol.named || []).filter(function (x) {
          return termKey(x.text) === k;
        })[0];
        return n ? { box: n.box } : null;
      }
      if ((m = /^atom:([^/]+)\/(.+)$/.exec(ref))) {
        var at0 = this.atomSpot(m[1], m[2]);
        return at0 ? { box: at0.box } : null;
      } // an atom of a drawn molecule (ADR 0044)
      if ((m = /^path:(.+)$/.exec(ref))) {
        // a drawn path of motion: the laser follows it
        var pts = S.diag && S.diag.paths && S.diag.paths[m[1]];
        if (!pts) return null;
        var xs = pts.map(function (p) {
            return p[0];
          }),
          ys = pts.map(function (p) {
            return p[1];
          });
        var x0 = Math.min.apply(null, xs),
          y0 = Math.min.apply(null, ys);
        return {
          trace: pts,
          box: { x: x0, y: y0, w: Math.max.apply(null, xs) - x0, h: Math.max.apply(null, ys) - y0 },
        };
      }
      if ((m = /^part:(.+)$/.exec(ref))) return this.partShape(m[1]); // a scene part by its name, as the diagram engine laid it out (ADR 0046)
      if ((m = /^diagram:(.+)$/.exec(ref))) {
        k = termKey(m[1]);
        var t =
          S.things
            .filter(function (th) {
              return th.diagram && th.keys.join('') === k;
            })
            .pop() ||
          (S.dlabels || [])
            .filter(function (dl) {
              return dl.k === k;
            })
            .pop(); // short labels ("u", "h") are only here
        return t ? { box: t.box } : null;
      }
      return this.qTarget(ref.replace(/^mark:/, '')) ? { q: ref.replace(/^mark:/, '') } : null;
    };
    // A ref without #n on a text its line holds more than once ("[A]" in "−d[A]/dt = k[A]", "O₂" in "2H₂O₂ → 2H₂O + O₂"): the copy he means
    // (move hunt 2026-11-13: the first copy always won, so the ring went round the reactant's O₂ and the d[A] he had just pointed at). Not a
    // copy this step already pointed at or marked (P.markedHere: he goes on to the next one), nor one this move took; of the rest a copy that
    // stands as a term of its own (the product's O₂, not the O₂ inside H₂O₂); else the first. The data should say #n (tools/hand_moves.py
    // warns); S.ambiguous lists what was decided here for the verifier.
    P.whichCopy = function (many, avoid, ref) {
      var S = this.S,
        again = ((S && S.marked) || []).filter(function (x) {
          return x.idx === S.idx && x.ref === ref;
        })[0];
      if (again && !(avoid || []).length) return again.box; // the same ref again in this step: the same copy as before
      var taken = (avoid || []).concat(this.markedHere());
      var inside = function (c) {
        var x = c.box.x + c.box.w / 2,
          y = c.box.y + c.box.h / 2;
        return taken.some(function (b) {
          return b && x >= b.x - 1 && x <= b.x + b.w + 1 && y >= b.y - 1 && y <= b.y + b.h + 1;
        });
      };
      var left = many.filter(function (c) {
          return !inside(c);
        }),
        pick =
          left.filter(function (c) {
            return c.whole;
          })[0] ||
          left[0] ||
          many[0];
      if (S && ref) {
        S.ambiguous = S.ambiguous || [];
        if (
          !S.ambiguous.some(function (a) {
            return a.ref === ref && a.idx === S.idx;
          })
        )
          S.ambiguous.push({ ref: ref, idx: S.idx, n: many.length });
      }
      return pick.box;
    };
    // what this step has pointed at or marked so far (boxes), and a box to add to it
    P.markedHere = function (box, ref) {
      var S = this.S;
      if (!S) return [];
      if (box) (S.marked = S.marked || []).push({ idx: S.idx, box: box, ref: ref });
      return (S.marked || [])
        .filter(function (x) {
          return x.idx === S.idx;
        })
        .map(function (x) {
          return x.box;
        });
    };
    // a box this step already pointed at or marked (most of the one covers the other)
    P.markedAgain = function (box) {
      var area = function (b) {
        return Math.max(1, b.w * b.h);
      };
      return this.markedHere().some(function (m) {
        var w = Math.min(m.x + m.w, box.x + box.w) - Math.max(m.x, box.x),
          h = Math.min(m.y + m.h, box.y + box.h) - Math.max(m.y, box.y);
        return (
          w > 0 && h > 0 && w * h > 0.7 * Math.min(area(m), area(box)) && w * h > 0.5 * Math.max(area(m), area(box))
        );
      });
    };
    P.lasersFor = function (ctx, list, token) {
      var self = this;
      var item = self.route && self.route.items && self.S && self.route.items[self.S.idx],
        parts = (item && self.extra.draws && self.extra.draws[item.id]) || [];
      return Promise.all(
        (list || []).map(function (l) {
          var t = ctx.at(l.at, null);
          if (t == null) return null;
          // a laser on a part of the picture this line draws later waits for that part (its turn on the pen after it), as his hand's marks do
          // (P.handsFor); fired on its own word, it circled the empty place where the part was about to be drawn
          var pm = typeof l.ref === 'string' && /^(?:part|path):(.+)$/.exec(l.ref);
          if (pm)
            parts.forEach(function (pt) {
              if ((pt.show || []).indexOf(pm[1]) >= 0 && pt.at != null) {
                var pt0 = ctx.at(pt.at, null);
                if (pt0 != null && pt0 > t) t = pt0 + 1;
              }
            });
          var qa = self.qSaid(ctx, l.ref, t); // on the question, in a sentence that says its words: as he says them (P.qSaid)
          if (qa && qa.t != null) t = Math.min(t, qa.t);
          return ctx.pen(
            t,
            function () {
              if (token !== self.run || l.ref === 'none') return; // "none": the data says don't point at anything here
              // into the question: the board softens while it points (P.qLaser), so nothing is written meanwhile: the pen waits for its sweep
              // and rest (at most laserMs + laserHoldMs). Free at once, the pen wrote on and kept the board lit through the pointing (owner, 2026-11-13)
              if (qa)
                return Promise.race([
                  self.qLaser(qa.q, { ctx: ctx, say: ctx.say, only: qa.s }),
                  self.ck().wait(self.cfg.laserMs + self.cfg.laserHoldMs),
                ]);
              var r = self.resolveRef(l.ref);
              if (!r) {
                console.warn('laser: nothing to point at for', l.ref);
                return;
              }
              // Never at empty board (owner's screenshot, 2026-11-13, Q79 rh6 line md: "over" ringed the place right of "M_d =" where
              // M/a² was written two seconds later). Its turn on the pen comes in word order, so whatever the earlier words wrote is on the board
              // by now, and a part of the picture this line draws has been waited for (above). A box still without ink is a part of a line not yet
              // written: of the line being written, its pen writes it on its own words (the pen is the pointer there: a ring right after it would
              // be a second pointer on the thing just written), so the laser is left out (logged in S.unpointed); or something taken away. A laser
              // at ink ALREADY written stays, whether this line's or an earlier one's: pointing back at what is there is teaching (owner,
              // 2026-11-13: the rings on the three 4s of the line above).
              if (r.box && !r.q && self.inkUnder(r.box) < self.cfg.pointInk) {
                console.warn('laser: nothing written yet at', l.ref, '- left out');
                (self.S.unpointed = self.S.unpointed || []).push({ ref: l.ref, idx: self.S.idx, why: 'unwritten' });
                return;
              }
              if (self.pullsCamera(ctx, r.box)) {
                console.warn('laser: off the view of the line being written, left out', l.ref);
                (self.S.unpointed = self.S.unpointed || []).push({ ref: l.ref, idx: self.S.idx, why: 'off view' });
                return;
              }
              // once a thing per step (move hunt 2026-11-13: twenty rings on five labels in one lesson, the same ring three times running): a
              // thing this step already pointed at or marked is not pointed at again (data: tools/hand_moves.py warns of the repeat)
              if (r.box && self.markedAgain(r.box)) {
                (self.S.unpointed = self.S.unpointed || []).push({ ref: l.ref, idx: self.S.idx, why: 'again' });
                return;
              }
              if (r.box) r = Object.assign({ ref: l.ref }, r); // (P.firePoint records it as pointed at, with its ref: P.whichCopy)
              return self.pointOnPen(ctx, r, l.how, function (nat) {
                self._handBack = 0;
                return self.handFit(ctx, { do: 'trace' }, nat);
              }); // yields to his hand (P.handFit)
            },
            { maxLate: 1200, kind: 'laser', nat: self.cfg.laserMs + 300 },
          );
        }),
      );
    };
    // A pointer at written ink out of the view while a line is being written would take the camera away from the line and back (owner,
    // 2026-11-13, Q79 rh6 line sub2: a laser on "first" at a row six rows up, and the board slid away from the writing and back): it is left
    // out instead. The picture is not this: a pointer on it is shown by the picture's own rules (beside the working, P.pinPic; the band on a
    // phone), so P.showing still handles it. Detector: POINTER PULLS CAMERA (tools/visual_faults.js).
    P.pullsCamera = function (ctx, box) {
      var v = this.teacherView,
        m = 4,
        z = this.S && this.S.zone && this.S.zone.box;
      if (!ctx || !ctx.line || !box || !v) return false;
      if (box.x >= v.x - m && box.y >= v.y - m && box.x + box.w <= v.x + v.w + m && box.y + box.h <= v.y + v.h + m)
        return false;
      if (z && box.x >= z.x - 8 && box.y >= z.y - 8 && box.x + box.w <= z.x + z.w + 8 && box.y + box.h <= z.y + z.h + 8)
        return false;
      return !this.narrow(); // a phone never moves for it (P.showing draws it where it is): nothing to leave out
    };
    // How much of a box on the board has ink under it now (0..1): the share of a 5 x 5 grid's cells over it that hold writing or drawing a
    // student can see. A stroke not yet written has no shape (an empty path) or is hidden (an outline letter before its turn); his own marks
    // and the laser are in the tool layer and do not count. By cells, not by area: a square drawn as four thin strokes is 16 of 25 cells.
    // The detector POINT AT NOTHING (tools/visual_faults.js) measures the same way, from outside.
    P.inkUnder = function (box) {
      var b = this.board,
        N = 5;
      if (!b || !box || !(box.w > 0 || box.h > 0)) return 1;
      var X = { x: box.x - 2, y: box.y - 2, w: box.w + 4, h: box.h + 4 },
        cw = X.w / N,
        ch = X.h / N,
        on = {},
        n = 0,
        W;
      try {
        W = b.world.getCTM();
      } catch (e) {
        W = null;
      }
      if (!W) return 1; // not on screen yet (no layout to measure): never a reason to leave a pointer out
      var Wi = W.inverse();
      var layers = [b.under, b.notes, b.ink, b.over];
      for (var k = 0; k < layers.length; k++) {
        if (!layers[k]) continue;
        var els = layers[k].querySelectorAll('path,line,polyline,polygon,circle,ellipse,rect,text,image,use');
        for (var i = 0; i < els.length; i++) {
          var e = els[i],
            r,
            M;
          if (e.closest('mask,clipPath,defs')) continue;
          try {
            r = e.getBBox();
            M = e.getCTM();
          } catch (x) {
            continue;
          }
          if (!(r.width || r.height) || !M) continue;
          var m = Wi.multiply(M),
            xs = [r.x, r.x + r.width],
            ys = [r.y, r.y + r.height],
            qx = [],
            qy = [];
          xs.forEach(function (x) {
            ys.forEach(function (y) {
              qx.push(m.a * x + m.c * y + m.e);
              qy.push(m.b * x + m.d * y + m.f);
            });
          });
          var x0 = Math.min.apply(null, qx),
            x1 = Math.max.apply(null, qx),
            y0 = Math.min.apply(null, qy),
            y1 = Math.max.apply(null, qy);
          if (x0 > X.x + X.w || y0 > X.y + X.h || x1 < X.x || y1 < X.y) continue;
          if (!inkVisible(e)) continue;
          for (var a = Math.max(0, Math.floor((x0 - X.x) / cw)); a <= Math.min(N - 1, Math.floor((x1 - X.x) / cw)); a++)
            for (
              var c = Math.max(0, Math.floor((y0 - X.y) / ch));
              c <= Math.min(N - 1, Math.floor((y1 - X.y) / ch));
              c++
            )
              if (!on[a * N + c]) {
                on[a * N + c] = 1;
                n++;
              }
          if (n === N * N) return 1;
        }
      }
      return n / (N * N);
    };
    function inkVisible(e) {
      for (var p = e; p && p.tagName !== 'svg'; p = p.parentNode) {
        var o = p.getAttribute && p.getAttribute('opacity');
        if ((o != null && +o < 0.05) || (p.style && p.style.display === 'none')) return false;
      }
      var cs = getComputedStyle(e);
      return cs.visibility !== 'hidden' && !/inset\(0(px)? 100%/.test(cs.clipPath || '');
    }
    // The laser's shape follows the thing: a wide one (a line, a phrase) is underlined, a compact one (a
    // label, a group, a spot) is circled. Data can choose (`how: "underline" | "circle"`).
    function underlines(box, how) {
      return how ? how === 'underline' : box.w > 3.2 * box.h;
    }
    // Is a point of the board on writing (a written row of a line, a kept row, a label of the picture)? By the rows' and labels' own boxes,
    // with ink under the point (a row's box takes in the space between its words). The picture's strokes are not writing: a trace ends on its line.
    P.onWriting = function (pt) {
      // (10 units round each box: a label's ink reaches past the box it was laid out in, and the ring's dot came to rest on the top of "A/2")
      var S = this.S,
        hit = function (b) {
          return b && pt[0] >= b.x - 10 && pt[0] <= b.x + b.w + 10 && pt[1] >= b.y - 10 && pt[1] <= b.y + b.h + 10;
        },
        boxes = [];
      if (!S) return false;
      Object.keys(S.lines || {}).forEach(function (k) {
        var L = S.lines[k];
        ((L && L.segs) || []).forEach(function (sg) {
          if (sg.box) boxes.push(sg.box);
        });
      });
      (S.dlabels || []).forEach(function (dl) {
        boxes.push(dl.box);
      });
      boxes = boxes.concat(this.keptRows());
      return boxes.some(hit) && this.inkUnder({ x: pt[0] - 7, y: pt[1] - 7, w: 14, h: 14 }) >= 0.12;
    };
    P.laserBox = function (box, how, o) {
      // where its dot ends: on ink (writing, a stroke of the picture) it does not rest there (js/board.js laserIn `free`; detector LASER ON TEXT)
      var self = this,
        free = function (pt) {
          return !self.onWriting(pt);
        };
      return this.board.laser(
        box,
        Object.assign(
          { ms: this.cfg.laserMs, hold: this.cfg.laserHoldMs, underline: underlines(box, how), free: free },
          o || {},
        ),
      );
    };
    // A laser point as a turn of the pen: the eye is on it while the dot moves and rests a moment; its soft fade
    // happens on its own, so the next thing doesn't wait for it
    // `fit` (his hand's trace, P.handFit): given the natural time, the time it may take; the sweep is that much quicker
    P.pointOnPen = function (ctx, th, how, fit) {
      var self = this,
        nat = (th.trace ? 1800 : this.cfg.laserMs) + 300,
        busyMs = fit ? fit(nat) : nat; // the loop and a beat; its rest and fade may overlap what comes next (harmless)
      var sweep = busyMs < nat ? Math.max(400, (this.cfg.laserMs * busyMs) / nat) : null;
      // never while the camera moves (P.settle): a ring started in a glide was drawn on a moving board and half off its edge
      return this.showing(
        th.box,
        function () {
          return self.settle().then(function () {
            self.firePoint(th, how, sweep);
            return self.ck().wait(ctx.will(busyMs));
          });
        },
        this.run,
      ); // a thing that scrolled off: shown for that moment
    };
    // A mark (a ring, a trace, a tick) starts only once the camera has settled (move hunt 2026-11-13: rings and traces begun in a glide
    // landed while the board scrolled, or with their target half off the view's edge). At most cfg.settleMaxMs on the lesson's clock.
    P.settle = function () {
      var b = this.board,
        ck = this.ck(),
        until = ck.t + (this.cfg.settleMaxMs || 700);
      var poll = function () {
        return !b.moving || !b.moving() || ck.t >= until ? null : ck.wait(40).then(poll);
      };
      return Promise.resolve(poll());
    };
    P.firePoint = function (th, how, sweep) {
      // once a thing per step, whoever points (the sidecar's lasers, his traces, the automatic pointing): the hunt saw the same ring twice in
      // one beat and a circle's path traced three times in one line (P.markedAgain)
      if (th.box && !th.q) {
        if (this.markedAgain(th.box)) return Promise.resolve();
        this.markedHere(th.box, th.ref);
      }
      if (th.trace) return this.laserBox(th.box, how, sweep ? { trace: th.trace, ms: sweep } : { trace: th.trace }); // a drawn path: the laser follows it
      return th.box
        ? this.laserBox(th.box, how, sweep ? { ms: sweep } : undefined)
        : this.qLaser(th.q, { ms: this.cfg.laserMs, hold: this.cfg.laserHoldMs, how: how });
    };

    // ---------- his hand (ADR 0046): what he does on the board while he talks ----------
    // The sidecar's `hands`, per line (also on mistakes and points): [{do, at, ...}], each on its spoken word. Nothing here has
    // coordinates: each names a thing (a ref, as `lasers` do, plus `part:<scene part>`), and whoever drew the thing knows where
    // it is: the board's layout for a line, the diagram engine for a scene part, molecule-core for an atom. His own ink (notes,
    // arrows, marks, helper lines) is red like the laser, sits above the board, is never on a notes page, and fades when its
    // sentence is over (`till`: "sentence", "line", or a word). `keep: true` makes a mark ink that stays (a strike on what
    // cancels, a box on a result), drawn in the board's own marks.
    //   note   {text, near: ref, side?: right|above|below}   rough work in small writing beside a thing ("x → −t, 0 to 1")
    //   arrow  {from: ref, to: ref}                          where a value comes from, where it goes
    //   trace  {ref: ref | [refs]}                           the laser follows a drawn thing's own shape (a ray, a path, a vector)
    //   sketch {show: [scene parts]}                         a helper the diagram engine lays out (a normal, an angle), drawn and rubbed out
    //   spot   {refs: [refs]}                                 everything else softens: "look only here"
    //   underline | double | circle | box | strike | tick | cross  {ref}   a mark on a thing (a question ref: the question's laser)
    var HAND_DRAWS = { note: 1, sketch: 1, arrow: 1, rough: 1, link: 1, fill: 1 }; // rough, link, fill (a tally's cell): js/hand-moves.js (drawn, so never dropped as late)
    // the characters a student reads in a note of his: a TeX command reads as one symbol, markup not at all
    function readChars(t) {
      return String(t)
        .replace(/\\[a-zA-Z]+/g, '#')
        .replace(/[$\\{}^_]/g, '').length;
    }
    P.handsFor = function (ctx, list, token) {
      var self = this;
      // how many kept rows this line will still write: a rough note keeps clear of the rows they take (P.notePlace)
      if (this.S)
        this.S.keptLeft = (list || []).filter(function (h) {
          return h.do === 'note' && h.keep && h.text;
        }).length;
      // this line's rough notes, in the order he writes them: one block of rough work (P.noteBlock)
      if (this.S) {
        var rn = (list || []).filter(function (h) {
          return h.do === 'note' && !h.keep && h.text;
        });
        this.S.lineNotes = {
          idx: this.S.idx,
          list: list,
          texts: rn.map(function (h) {
            return h.text;
          }),
          named: rn.map(function (h) {
            return !!h.id;
          }),
        };
      }
      return Promise.all(
        (list || []).map(function (h) {
          var t = ctx.at(h.at, h.frac != null ? h.frac : null);
          if (t == null) {
            console.warn('hand: word not said', h.at);
            return null;
          }
          // never before what it marks is written: a line is written in steps, so its later parts arrive later (an underline once landed under
          // nothing, a ring on "g(−x) =" before its f(x) was there). Anything on this line waits for the part that writes it, as cues do.
          var L = ctx.line;
          // A rough note is the one move that goes BESIDE its thing, never on it: it is placed from the line's laid-out box (P.notePlace keeps it
          // off that row), so it needs nothing written yet and comes on its own word. Held for the line's ink, "x = −t, dx = −dt" came 8 s after
          // he said it, once the whole line was written (Q84, Q85, Q79 rehearsals, round 3; detector LATE).
          var beside = h.do === 'note' && !h.keep;
          if (L && L.timeAt && !beside)
            [h.ref, h.near, h.to, h.from].concat(h.refs || []).forEach(function (r) {
              if (!r || typeof r !== 'string') return;
              // a ref that can't be read is the move's own problem (P.hand logs and skips it): thrown here, it took every later move of the line
              // with it, never queued (Q77 rehearsal: the fourth strike of "cancels" never played; detector DROPPED)
              var box = null;
              try {
                box = r === 'here' ? L.box : (self.resolveRef(r) || {}).box;
              } catch (e) {
                console.warn('hand: nothing readable at', r, e);
              }
              if (box && box.y < L.box.y + L.box.h && box.y + box.h > L.box.y && box.x < L.box.x + L.box.w + 4)
                t = Math.max(t, (r === 'here' ? (L.parts ? L.parts[L.parts.length - 1].t : 0) : L.timeAt(box)) + 250);
            });
          // drawing is worth the voice waiting a moment for; pointing never is. A strike is ink that stays (the demo fix, P.handMove), so it is
          // drawing: as a pointing move the fourth strike of one "cancels" started past the 1.5 s limit and was dropped (Q77 rehearsal, DROPPED)
          var drawn = HAND_DRAWS[h.do] || h.keep || h.do === 'strike';
          // ...except a mark on a part of the picture this line draws: it waits for that part (after it in word order) instead of being dropped
          // as late. A ring on "two" and "three" set on the same words as their own drawing came after 1.6 s of drawing, past the pointing's
          // 1.5 s limit, and never played (Q81 seeing rehearsal, 2026-11-11).
          var item = self.route && self.route.items && self.S && self.route.items[self.S.idx],
            parts = (item && self.extra.draws && self.extra.draws[item.id]) || [];
          var mine = [h.ref, h.near, h.to, h.from]
            .concat(h.refs || [])
            .map(function (r) {
              return typeof r === 'string' && /^part:(.+)$/.exec(r);
            })
            .filter(Boolean)
            .map(function (m) {
              return m[1];
            });
          var waitsFor = parts.filter(function (pt) {
            return (pt.show || []).some(function (n) {
              return mine.indexOf(n) >= 0;
            });
          });
          waitsFor.forEach(function (pt) {
            var pt0 = pt.at != null ? ctx.at(pt.at, null) : null;
            if (pt0 != null) t = Math.max(t, pt0);
          });
          if (waitsFor.length) drawn = true;
          // one move that goes wrong (a ref it can't use) is logged and skipped: thrown, it rejected the whole line and stopped the lesson
          var move = function () {
            if (token !== self.run || self._dc) return;
            var said = function (e) {
              console.warn('hand: ' + h.do + ' skipped', e);
            };
            try {
              return Promise.resolve(self.hand(ctx, h, t, token)).catch(said);
            } catch (e) {
              said(e);
            }
          };
          // Every move has a limit after its word (cfg.handLateMs): what is ahead of it on the pen is shortened to keep it (ctx.room, P.handFit),
          // and a pointing move is `soft`: never a reason for the voice to wait, never skipped (it had maxLate, and was dropped). `floor`: its
          // quickest (cfg.handFloorMs), what ctx.room counts it at; a drawn move keeps its natural time.
          var lim = self.cfg.handLateMs,
            pic =
              h.do !== 'sketch' &&
              [h.ref, h.from, h.to, h.near].concat(h.refs || []).some(function (r) {
                return typeof r === 'string' && /^(part|diagram|path|atom|ring):/.test(r);
              }); // as P.hand (a sketch frames its own reach)
          return ctx.pen(
            t,
            move,
            drawn
              ? {
                  kind: 'hand',
                  lead: h.do === 'note' ? 300 : 0,
                  nat: h.do === 'note' ? 1500 : 1000,
                  limit: lim,
                  pic: pic,
                }
              : { kind: 'hand', soft: true, limit: lim, nat: 1000, floor: self.handFloor(h), pic: pic },
          );
        }),
      );
    };
    // A pointing move's quickest (cfg.handFloorMs by its kind), and the time it takes now: its natural time, unless a move of his waiting
    // behind it would then start past its limit (ctx.room): then just short enough, never below its quickest. Nothing waiting: natural, so a
    // moment where nothing was late plays exactly as before.
    P.handFloor = function (h) {
      var F = this.cfg.handFloorMs || {};
      return F[h.do] != null ? F[h.do] : F.mark != null ? F.mark : 260;
    };
    P.handFit = function (ctx, h, natural) {
      var room = (ctx && ctx.room ? ctx.room() : Infinity) - (this._handBack || 0); // the camera's way back to the line comes after it (P.hand)
      return room >= natural ? natural : Math.max(Math.min(this.handFloor(h), natural), room);
    };
    P.handEnd = function (ctx, h, t) {
      // A rough note is working for the step it sits beside ("12 × 16 = 192" while he builds the line), so it stays until that step is
      // done: the end of the line he is saying, unless the lesson says otherwise. Faded at its own sentence's end, it was gone while the
      // step it served was still being worked (owner, 2026-11-11). A ring, an arrow or an underline points while he says it: its sentence.
      if (h.till === 'line' || (h.do === 'note' && !h.keep && !h.till)) return ctx.dur;
      if (h.till && h.till !== 'sentence') {
        var w = ctx.at(h.till, null);
        if (w != null && w > t) return w;
      }
      return ctx.sentEnd(t + 1);
    };
    P.handRefs = function (ref) {
      // one ref or a list, each resolved; nulls dropped
      var self = this;
      var took = []; // each ref after the first never lands on a copy an earlier one took (P.resolveRef avoid)
      return []
        .concat(ref || [])
        .map(function (r) {
          var x = r === 'here' ? null : self.resolveRef(r, took);
          if (!x && r !== 'here') console.warn('hand: nothing at', r);
          if (x && x.box) {
            took.push(x.box);
            if (typeof r === 'string' && !x.ref) x = Object.assign({ ref: r }, x);
          }
          return x;
        })
        .filter(Boolean);
    };
    P.hand = function (ctx, h, t, token) {
      // a move on the picture shows the picture (the molecule left the screen as he counted on it, Q81 review): when it is out of the
      // frame, the camera goes to it for this move and comes back to the line after (P.showing). Zooming out to hold the picture and
      // the line together shrank the writing to 5-8 px subscripts (Q76-Q78 rehearsals, 2026-11-10).
      var self = this,
        S = this.S,
        zone = S.zone && S.zone.box;
      var onPic =
        [h.ref, h.from, h.to, h.near].concat(h.refs || []).some(function (r) {
          return typeof r === 'string' && /^(part|diagram|path|atom|ring):/.test(r);
        }) || h.do === 'sketch';
      this._handBack = 0;
      if (!onPic || !zone) return this.handMove(ctx, h, t, token);
      // when the camera went to the picture for it, it comes back after: that glide is pen time too, so the move is fitted to leave room for
      // it (P.handFit, _handBack). A run of traces each visiting the picture ran 0.9 s late per trace (Q77 rehearsal, hands audit 2026-11-12)
      var at0 = ctx.now(),
        go = function () {
          self._handBack = ctx.now() - at0 > 100 && !(stay && stay()) ? 450 : 0;
          return self.handMove(ctx, h, t, token);
        },
        reach = h.do === 'sketch' ? this.sketchBox(h) : null;
      if (!reach) {
        // a run of moves on the picture: the camera stays on it between them and goes back to the line it left after the last (P.showing)
        var stay = function () {
          return !!(ctx.nextOnPic && ctx.nextOnPic(self.cfg.handLateMs));
        };
        return Promise.resolve(this.showing(zone, go, token, stay)).then(function (x) {
          var back = self._picBack;
          if (!back || stay()) return x;
          self._picBack = null;
          return token === self.run && !self._dc
            ? self.look(back, 450, 0).then(function () {
                return x;
              })
            : x;
        });
      }
      // A helper is laid out in the picture's frame and may reach past its box (a case sketched at the side): the frame takes in the
      // picture and the helper while it is drawn, as for any move of his hand. A phone's camera visits it as it visits a rough sketch
      // (js/hand-moves.js), since P.showing keeps a phone on its column.
      var all = rt.WB.union(zone, reach),
        v = this.teacherView;
      this.board.extend(reach); // the camera may go where it is drawn
      if (!this.narrow()) return this.showing(all, go, token);
      if (this.bandReach(reach)) return go(); // a phone: the band above the working takes the helper in, and it is drawn there (P.bandShow)
      // else its frame planned like any move of his hand (P.handShow): the picture and the helper in view, with the line when they fit
      return this.handShow(all, ctx.here, go, token, { what: 'sketch on the picture' }) || go();
    };
    // Where a sketch's helper parts will be drawn on the board (their items in the picture's frame), or null when they sit inside the
    // picture's box (nothing to add to the frame) or can't be drawn
    P.sketchBox = function (h) {
      var S = this.S,
        D = S.diag,
        laid = D && this.sceneLayout(S.zone && S.zone.def, true),
        want = {},
        bx = null,
        DE = rt.DiagramEngine;
      if (!laid || !DE) return null;
      (h.show || []).forEach(function (n) {
        want[n] = 1;
      });
      laid.items.forEach(function (it) {
        if (!want[it.el]) return;
        var b = it.type === 'text' ? DE.textBox(it) : DE.itemBox(it);
        if (b) bx = rt.WB.union(bx, { x: D.box.x + b.x, y: D.box.y + b.y, w: b.w, h: b.h });
      });
      var z = S.zone.box; // the frame (it grows), not the origin
      return bx && (bx.x < z.x || bx.y < z.y || bx.x + bx.w > z.x + z.w || bx.y + bx.h > z.y + z.h) ? bx : null;
    };
    P.handMove = function (ctx, h, t, token) {
      var self = this,
        b = this.board,
        S = this.S,
        end = this.handEnd(ctx, h, t),
        g = null;
      var hb = ctx.hereNear ? ctx.hereNear() : ctx.here,
        here = hb ? { box: hb } : null;
      // After its sentence (and a moment to look) it fades, but never before it can be read: from the moment it is drawn, handHoldMs to find
      // it and its words at the reading pace (qReadCharMs). Timed from the sentence alone, a note drawn late (the pen behind, the last
      // sentence's marks after the voice had stopped) faded while it was being written (audit 2026-11-10, finding 7). A rewind or a new run
      // removes it at once. `drawn`: the drawing's promise, passed back.
      var gone = function (drawn, text) {
        if (!g) return drawn;
        (S.hands = S.hands || []).push(g);
        var read = self.cfg.handHoldMs + (text ? readChars(text) * self.cfg.qReadCharMs : 0),
          fade = function () {
            if (g.parentNode) b.fadeOut(g, 500);
          };
        Promise.resolve(drawn)
          .then(
            function () {
              return ctx.waitFor(Math.max(end + self.cfg.handHoldMs, ctx.now() + read));
            },
            function () {},
          )
          .then(fade);
        return drawn;
      };
      var one = function (ref) {
        return self.handRefs(ref)[0] || (!ref || ref === 'here' ? here : null);
      };
      var more = rt.HandMoves && rt.HandMoves.claim(this, h);
      if (more) return more(ctx, h, t, token); // rough, link, a named note and marks in it, moves on a table cell (js/hand-moves.js)
      switch (h.do) {
        case 'trace': {
          // only what has a shape on the board: a question ref (an option, a spot on the picture) resolves to the question's laser, no box
          var all = this.handRefs(h.ref),
            rs = all.filter(function (r) {
              return r.trace || r.box;
            }),
            pts = [];
          if (rs.length < all.length)
            console.warn('hand: a trace on something with no shape on the board is left out', h.ref); // the lesson goes on; the validator should have refused it
          // the trace is the laser pen (red), so the laser's rules hold (P.lasersFor): never along empty board (a piece with no ink under it yet,
          // a part drawn later, a thing taken away), never off the view of the line being written. His amber ink (rings, ticks, notes) is not
          // pointing in this sense and keeps its own rules (owner, 2026-11-13)
          var inked = rs.filter(function (r) {
            return self.inkUnder(r.box || r) >= self.cfg.pointInk;
          });
          if (inked.length < rs.length) {
            console.warn('hand: a trace on something not written yet is left out', h.ref);
            (S.unpointed = S.unpointed || []).push({ ref: h.ref, idx: S.idx, why: 'unwritten' });
          }
          rs = inked.filter(function (r) {
            return !self.pullsCamera(ctx, r.box);
          });
          if (rs.length < inked.length) {
            console.warn('hand: a trace off the view of the line being written is left out', h.ref);
            (S.unpointed = S.unpointed || []).push({ ref: h.ref, idx: S.idx, why: 'off view' });
          }
          // its pieces (each ref, and each piece of a ref's part apart from the last) kept apart: the pen is lifted between them, never a
          // line across a gap (Q79 rh6: red chords through the picture); `back` runs each piece and their order backwards
          var pieces = [],
            words = [];
          // a thing with no stroke to follow (a label, a part of a line, a box) is not traced: a line through its middle reads as crossing
          // it out (owner 2026-11-13, Q77 "A/2"). Each is ringed or underlined by the laser instead, one mark per thing, the pen lifted between
          rs.forEach(function (r) {
            if (!r.trace) {
              (r.boxes || [r.box]).forEach(function (b0) {
                words.push(b0);
              });
              return;
            }
            r.trace.forEach(function (q, i) {
              if (!i || q[2] || !pieces.length) pieces.push([]);
              pieces[pieces.length - 1].push([q[0], q[1]]);
            });
          });
          if (h.back) {
            pieces.reverse();
            pieces.forEach(function (pc) {
              pc.reverse();
            });
            words.reverse();
          }
          pieces.forEach(function (pc, i) {
            pc.forEach(function (q, j) {
              pts.push(i && !j ? [q[0], q[1], 1] : q);
            });
          });
          var fitN = function (nat) {
            return self.handFit(ctx, h, nat / Math.max(1, words.length + (pts.length > 1 ? 1 : 0)));
          };
          var go =
            pts.length > 1
              ? this.pointOnPen(
                  ctx,
                  {
                    trace: pts,
                    box: pts.reduce(function (a, p) {
                      return rt.WB.union(a, { x: p[0], y: p[1], w: 1, h: 1 });
                    }, null),
                  },
                  null,
                  fitN,
                )
              : Promise.resolve();
          return words.reduce(function (pr, b0) {
            return pr.then(function () {
              if (token !== self.run) return;
              return self.pointOnPen(ctx, { box: b0 }, null, fitN);
            });
          }, go);
        }
        case 'spot': {
          var boxes = this.handRefs(h.refs || h.ref)
            .map(function (r) {
              return r.box;
            })
            .filter(Boolean);
          if (!boxes.length) return;
          b.spot(boxes, { dim: 0.6, owner: 'hand' }); // the iris closes onto them (Board.spot)
          // the spot remembers whose it is: this timer lifts this spot only, never one shown after it (a later hand spot, a replayed step)
          var mine = (S.handSpot = {});
          ctx.waitFor(end + this.cfg.handHoldMs).then(function () {
            if (S.handSpot === mine) {
              S.handSpot = null;
              b.spot(null);
            }
          });
          return this.ck().wait(ctx.will(this.handFit(ctx, h, 500)));
        }
        case 'note': {
          if (h.keep && h.text) return this.noteRow(ctx, h); // a reason, a given, a step the line skips: a row of its own that stays
          var near = one(h.near);
          if (!near || !near.box || !h.text) return;
          g = b.handGroup();
          var l = this.notePhone(this.notePlace(h.text, near.box, h.side, g), h.text, ctx.here, h.side, g); // (a phone: beside the line when that is seen with less moving)
          g._box = l.box;
          // a phone: its frame planned before it is written (P.handShow: in view, one view with the line, a visit, or not at all)
          var writeN = function () {
            var w = gone(b.draw(l.paths, ctx.pace(b.paceFor(l.paths) * self.pen.write)), h.text);
            self.placeChip();
            return w;
          };
          var shown = this.handShow(l.box, ctx.here || near.box, writeN, token, {
            what: 'note "' + h.text + '"',
            text: h.text,
            g: g,
            skip: function () {
              l.remove();
              if (g.parentNode) g.parentNode.removeChild(g);
            },
          });
          if (shown) return shown;
          // no free place in view (a phone's full column, TRIALS-B 2026-11-12): the camera shows it while it is written, as for a rough sketch
          if (l.away) return this.noteShow(l.box, near.box, writeN, token);
          var wrote = gone(b.draw(l.paths, ctx.pace(b.paceFor(l.paths) * this.pen.write)), h.text);
          // the help chip moves off the new note: once the note is among his marks (gone() lists it in S.hands). Called before, the chip
          // never saw it and sat on "air: K = 1" (Q77 rehearsal, hands audit 2026-11-12)
          this.placeChip();
          return wrote;
        }
        case 'arrow': {
          var A = one(h.from),
            B = one(h.to);
          if (!A || !B || !A.box || !B.box) return;
          g = b.handGroup();
          var items = this.handArrow(A.box, B.box, g),
            drawA = function () {
              return gone(b.draw(items, ctx.pace(700)));
            };
          return (
            this.handShow(rt.WB.union(A.box, B.box), ctx.here, drawA, token, {
              what: 'arrow',
              g: g,
              to: B.box,
              skip: function () {
                if (g.parentNode) g.parentNode.removeChild(g);
              },
            }) || drawA()
          );
        }
        case 'sketch': {
          var D = S.diag,
            laid = this.sceneLayout(S.zone && S.zone.def, true),
            want = {};
          if (!D || !laid) return;
          (h.show || []).forEach(function (n) {
            want[n] = 1;
          });
          g = b.handGroup();
          var ink = [];
          laid.items.forEach(function (it) {
            if (want[it.el]) ink = ink.concat(self.laserItem(it, D.box, g));
          });
          var sk = b.draw(ink, ctx.pace(Math.max(500, b.paceFor(ink) * 0.8)));
          // A helper is part of what this step explains (the strip, the fold arrow), so the notes page shows the picture WITH it beside
          // this step (owner 2026-11-13, ADR 0046 amendment): his hand's layer fades it and takes it off the board, so a copy as it stands
          // once drawn is kept with the step it was drawn in (S.helpers; P.notePics). A rewind to before this step drops it (P.rewindTo), a
          // new run starts a new S. Nothing on the board changes: the copy is never in the page's DOM.
          var at = S.idx,
            zf = S.zone && S.zone.from;
          sk.then(
            function () {
              if (token !== self.run || !g.parentNode || zf == null || !g.getBBox) return;
              var bb = g.getBBox();
              if (!(bb.width > 0 || bb.height > 0)) return;
              var c = g.cloneNode(true);
              c.removeAttribute('filter');
              c.removeAttribute('opacity'); // the glow is the board's, not the paper's
              (S.helpers = S.helpers || []).push({
                node: c,
                idx: at,
                from: zf,
                bb: { x: bb.x, y: bb.y, w: bb.width, h: bb.height },
              });
            },
            function () {},
          );
          return gone(sk);
        }
        case 'together': {
          // "these belong together" (owner 2026-11-23): ONE soft box round everything it names, and nothing else dimmed. It is not `spot` ("look only here":
          // that softens the rest of the board) and not `box` (a mark on one thing): it says several lines are one set (the givens read out, the
          // steps being put together, the two sides of an equation) while the whole board stays readable. Like his other marks it fades after its sentence.
          var gb = this.handRefs(h.refs || h.ref)
            .filter(function (x) {
              return x.box && !x.q;
            })
            .map(function (x) {
              return x.box;
            });
          if (gb.length < 2) {
            console.warn('hand: `together` needs two things on the board', h.refs || h.ref);
            return;
          }
          var ub = gb.reduce(function (a, c) {
              return rt.WB.union(a, c);
            }, null),
            GP = 12;
          g = b.handGroup();
          var rc = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          rc.setAttribute('x', ub.x - GP);
          rc.setAttribute('y', ub.y - GP);
          rc.setAttribute('width', ub.w + 2 * GP);
          rc.setAttribute('height', ub.h + 2 * GP);
          rc.setAttribute('rx', 14);
          rc.setAttribute('opacity', 0);
          rc.setAttribute('data-together', '1');
          rc.style.fill = rt.WB.LASER;
          rc.style.fillOpacity = 0.08;
          rc.style.stroke = rt.WB.LASER;
          rc.style.strokeOpacity = 0.55;
          rc.setAttribute('stroke-width', 2);
          g.appendChild(rc);
          var drawG = function () {
            return self.settle().then(function () {
              return gone(
                b.clock.animate(ctx.pace(self.handFit(ctx, h, 300)), function (p) {
                  rc.setAttribute('opacity', p.toFixed(3));
                }),
              );
            });
          };
          return (
            this.handShow(ub, ctx.here, drawG, token, {
              what: 'together',
              g: g,
              skip: function () {
                if (g.parentNode) g.parentNode.removeChild(g);
              },
            }) || drawG()
          );
        }
        default: {
          // a mark on a thing
          var r = one(h.ref);
          if (!r) return;
          if (r.q)
            return this.qLaser(r.q, {
              ms: this.cfg.laserMs,
              hold: this.cfg.laserHoldMs,
              how: h.do === 'underline' ? 'underline' : 'circle',
            });
          if (!r.box) return;
          // ink that stays: on the notes page too. A strike always stays: cutting what cancels is a step of the working, and a strike that
          // faded left the line with nothing cut (Q79, owner 2026-11-11). Every part it names is struck (top and bottom), at once.
          if (h.keep || h.do === 'strike') {
            var kept = [];
            this.handRefs(h.refs || h.ref)
              .filter(function (x) {
                return x.box && !x.q;
              })
              .forEach(function (x) {
                self.markedHere(x.box, x.ref);
                kept = kept.concat(b.mark(h.do, x.box, { tone: h.tone || 'accent' }));
              });
            return kept.length ? b.draw(kept, 450) : undefined;
          }
          if (/^(circle|underline|double|box)$/.test(h.do) && this.markedAgain(r.box)) {
            (S.unpointed = S.unpointed || []).push({ ref: h.ref, idx: S.idx, why: 'again' });
            return;
          } // once a thing per step (P.markedAgain)
          this.markedHere(r.box, h.ref);
          g = b.handGroup();
          var mk = [];
          this.ringsFor(r, h.do).forEach(function (m) {
            mk = mk.concat(
              h.do === 'circle'
                ? self.ring(m.box, { pad: m.pad, enclose: m.enclose }, g)
                : b.mark(h.do, h.do === 'tick' ? self.tickSide(m.box) : m.box, {
                    color: rt.WB.LASER,
                    layer: g,
                    pad: m.pad,
                    enclose: m.enclose,
                  }),
            );
          });
          var drawK = function () {
            return self.settle().then(function () {
              return gone(b.draw(mk, ctx.pace(self.handFit(ctx, h, h.do === 'circle' || h.do === 'box' ? 600 : 420))));
            });
          }; // never in a glide (P.settle)
          // a phone: the thing it marks in view first (P.handShow; a tick on a row the camera had left was drawn unseen, Q79 rh5 phone)
          return (
            this.handShow(r.box, ctx.here, drawK, token, {
              what: h.do,
              g: g,
              skip: function () {
                if (g.parentNode) g.parentNode.removeChild(g);
              },
            }) || drawK()
          );
        }
      }
    };
    // A note he keeps (`keep: true`, ADR 0046): what he says as the reason for a step ("∵ each half has the full V"), the givens as
    // he reads the question, or a step the line skips. It is written as he says it, as a short row of its own under the writing, in a
    // second colour, so it reads as his aside and not as the solution's next line. It stays: on the notes page, erased by a rewind like
    // any line (it is in the board's own ink, and the row it takes is part of the step's checkpoint).
    P.noteRow = function (ctx, h) {
      var S = this.S,
        b = this.board,
        size = Math.round(SIZE * 0.92),
        x = X0 + 34; // nearly board size: integral limits in a row were hard to read at laptop size (review)
      if (S.under > 0) {
        S.y += S.under;
        S.under = 0;
      }
      this.stepGap(LC.noteRole(h, 'lines')); // a kept row that opens a new step stands apart too; one under its own step's line never does
      var y = S.y - LH * 0.12,
        col = this.col(),
        role = LC.noteRole(h, 'lines'),
        o = { size: size, color: rt.WB.roleColour(role) },
        step = Math.round(LH * 0.8);
      // One heading over a list (owner 2026-11-16: six rows each began "Given:"): a given (or find) row written right under another of the
      // same role, with nothing between, leaves its role word out and stands under the text after the first row's word (a hanging indent).
      // Display only: the role was read from the word before it is hidden, the lesson's text is as written, and the notes page, which copies
      // the board's ink, shows the same. The block is read from the board's own row order (S.rows), so a rewind (rows cut back) and a row
      // written later stay right. `hang`: the first row's role word and its space, measured once and passed down the block.
      // "Right under another" skips a picture-drawing line's row (`drawn`: a spoken line that only grows the picture, P.sayDrawing; no writing, no
      // room on the working's column). A lesson that reads each given at its own point puts such lines between the rows ("Given: C" ... the
      // plates are drawn ... "Given: V constant"), which the old test (the very last row) took for working and so began every row with
      // "Given:" again (owner 2026-11-17: "it is writing Given multiple times").
      var prevRows = (S.rows || []).filter(function (r) {
          return !r.drawn;
        }),
        prev = prevRows[prevRows.length - 1],
        text = String(h.text),
        hang = 0,
        cont = false;
      if (this.cfg.headOnce !== false && (role === 'given' || role === 'find')) {
        var word = LC.roleWord(text, role),
          start = function (t) {
            return t.replace(/^\s+/, '');
          };
        var under = prev && prev.kept && prev.role === role && prev.hang > 0,
          head = this.cfg.headWrite !== false && role === 'given';
        if (under && word) {
          cont = true;
          hang = prev.hang;
          text = start(text)
            .slice(word.length)
            .replace(/^\s*[:\-\u2013\u2014]?\s*/, '');
          if (!text) {
            text = String(h.text);
            cont = false;
            hang = 0;
          }
        } else if (under && !word && head) {
          cont = true;
          hang = prev.hang; // QIS fix #15c (owner 2026-11-21): "Given:" is written once; a later given row with no word hangs under it too
        } else {
          // QIS fix #15c: the first given row of a block with no role word gets the heading from the player (a way that reads only some of
          // the question's points has no row that begins with it, Q157); display only, the lesson's text is as written
          if (!word && head && LC.roleHead && LC.roleHead('given')) {
            word = LC.roleHead('given');
            text = word + ': ' + start(text);
          }
        }
        if (!cont && word) {
          var sd0 = b.seed,
            m1 = b.line(start(text).slice(0, word.length + 1) + ' I', x, y, o),
            m2 = b.line('I', x, y, o);
          hang = Math.max(0, m1.end - m2.end);
          m1.remove();
          m2.remove();
          b.seed = sd0;
        }
      }
      var ix = function (i) {
        return x + (hang && (cont || i > 0) ? hang : 0);
      }; // the first row's wrapped lines stand under its text too
      // A row longer than the column is broken between words (never inside $maths$), as P.lay breaks a line: on a phone's narrower
      // column a long reason ran off the board's right edge.
      var words = text.split(/ (?=(?:[^$]*\$[^$]*\$)*[^$]*$)/),
        rows = [],
        cur = '';
      // one formula wider than the column breaks where P.lay breaks it, before a relation at its top level (mathBreaks): a kept row of one
      // formula ("cos(A−B) = cos A cos B + sin A sin B") ran past a phone's column, unbreakable (Q146 rehearsal, SIDE CUT, playerwave 2026-11-14)
      words = words.reduce(function (acc, w) {
        // (measured with the board's seed put back after: a measuring line drew from the handwriting's random sequence, and every later letter
        // of the lesson wobbled differently, playerwave 2026-11-14)
        if (/^\$[^$]+\$[.,;:]?$/.test(w)) {
          var sd = b.seed,
            lw = b.line(w, x, y, o),
            wide = lw.end > col;
          lw.remove();
          b.seed = sd;
          if (wide) return acc.concat(mathBreaks(w));
        }
        acc.push(w);
        return acc;
      }, []);
      words = LC.glueUnits(LC.keepTogether(words)); // a lone sign, letter or number never ends or starts a row by itself ("1 L" split on a phone)
      words.forEach(function (w) {
        var t = cur ? cur + ' ' + w : w,
          l = b.line(t, ix(rows.length), y, o),
          over = l.end > col;
        l.remove();
        if (over && cur) {
          rows.push(cur);
          cur = w;
        } else cur = t;
      });
      if (cur) rows.push(cur);
      // Each wrapped row under the one before by its real height: rows a fixed step apart ran a fraction into the row above (Q76 rehearsal,
      // round 3). `adv`: from the first row's baseline to the next row's.
      var adv = 0;
      var inkOf1 = function (l) {
        var e = l.box;
        try {
          var g = l.g && l.g.getBBox();
          if (g && g.height > 0) e = rt.WB.union(e, { x: g.x, y: g.y, w: g.width, h: g.height });
        } catch (er) {}
        return e;
      };
      var write = function (y0) {
        var out = [],
          yy = y0;
        rows.forEach(function (t, i) {
          var l = b.line(t, ix(i), yy, o),
            pb = i ? out[i - 1].box : null,
            need = pb ? pb.y + pb.h + 4 - l.box.y : 0;
          // a wrapped row that is tall (a fraction) or sits under one keeps the TALL_AIR of the rows elsewhere, measured by the real ink (as boxOf
          // below), never the layout box: the Given row's second line, `I = (x-3pi)/192 Ma^2`, had its numerator 5 units under the first line (Q79)
          if (pb) {
            var ei = inkOf1(l),
              pi = inkOf1(out[i - 1]);
            if (ei.h > TALL_ROW || pi.h > TALL_ROW) need = Math.max(need, pi.y + pi.h + TALL_AIR - ei.y);
          }
          if (need > 0) {
            l.remove();
            yy += need;
            l = b.line(t, ix(i), yy, o);
          }
          out.push(l);
          yy += step;
        });
        adv = yy - y0;
        return out;
      };
      // its real ink, as P.lay measures a line (a fraction's bar or a big bracket reaches past the layout box): touching ink made two steps
      // one strip on the notes page (Q84 rehearsal, round 3)
      var boxOf = function (ls) {
        return ls.reduce(function (a, l) {
          var e = l.box;
          try {
            var g = l.g && l.g.getBBox();
            if (g && g.height > 0) e = rt.WB.union(e, { x: g.x, y: g.y, w: g.width, h: g.height });
          } catch (er) {}
          return rt.WB.union(a, e);
        }, null);
      };
      var ls = write(y),
        box = boxOf(ls);
      if (S.prevBottom != null && box.y < S.prevBottom + (box.h > TALL_ROW || S.prevTall ? TALL_AIR : 4)) {
        var push = S.prevBottom + (box.h > TALL_ROW || S.prevTall ? TALL_AIR : 4) - box.y;
        ls.forEach(function (l) {
          l.remove();
        });
        y += push;
        S.y += push;
        ls = write(y);
        box = boxOf(ls);
      }
      // ...and never over a rough note of his still on the board: a kept row written on "x: −1 → 0, t: 1 → 0" (Q84 rehearsal, round 3). The row
      // goes under it; P.notePlace keeps the rows this line's kept notes will take free, so this is the rare case.
      var marks = this.handBoxes(null).filter(function (m) {
        return m.x < box.x + box.w && m.x + m.w > box.x && m.y < box.y + box.h && m.y + m.h > box.y;
      });
      if (marks.length) {
        var down =
          marks.reduce(function (m, w) {
            return Math.max(m, w.y + w.h);
          }, 0) +
          6 -
          box.y;
        ls.forEach(function (l) {
          l.remove();
        });
        y += down;
        S.y += down;
        ls = write(y);
        box = boxOf(ls);
      }
      if (S.keptLeft > 0) S.keptLeft--;
      b.extend(box);
      S.prevBottom = box.y + box.h;
      S.prevTall = box.h / rows.length > TALL_ROW; // a row of fractions keeps air under it too
      S.y += adv;
      // A row like any other (audit 2026-11-10, finding 12): kept only for the camera's edges before, so a tap on it did nothing, a later rough
      // note or arrow could sit on it, and a frame's other edges cut it. It belongs to the step he is on (its id: the menu says that step again,
      // or goes back to it); `kept` tells it from the step's own line where that matters (the line before an ask, the ask's own row).
      var item = ((this.route && this.route.items) || [])[S.idx];
      S.rows.push({ box: box, idx: S.idx, id: item && item.id, kept: true, role: role, hang: hang });
      // QIS fix #21 (owner 2026-11-21): a kept row with an `id` can be pointed at, struck or linked like a rough note (`note:<id>[/<text>#n]`,
      // js/hand-moves.js noteRef): its first line answers a ref to the whole row, its text is searched across its lines. A row with no `id`
      // (every lesson before this) is untouched.
      if (h.id && ls.length) {
        S.roughNotes = S.roughNotes || {};
        S.roughNotes[h.id] = { l: ls[0], ls: ls, g: ls[0].g, kept: true, box: box };
      }
      var tv = this.teacherView; // the frame scrolls down to the row at its own scale (a union with the row zoomed out a little each time)
      if (this.narrow()) {
        // a phone frames its column, readable (finding 10), whenever the row is not wholly in a readable frame: with no frame yet (the opening
        // lines frame nothing) or one wider than readable (the note's), the row was written at whatever scale the board had (round 3, 4.7 px)
        var cur = tv || this.board.view,
          inside =
            cur &&
            box.x >= cur.x &&
            box.x + box.w <= cur.x + cur.w &&
            box.y >= cur.y &&
            box.y + box.h <= cur.y + cur.h - 20;
        if (!inside || cur.w > this.readableW() + 1)
          this.look(
            this.fair(this.board.fit({ x: 20, y: box.y - 220, w: this.col() - 20, h: box.h + 260 }, 16), { keep: box }),
            450,
            0,
          );
      } else if (tv && box.y + box.h > tv.y + tv.h - 20)
        this.look(
          this.wholeLines(
            this.board.clampView({ x: tv.x, y: box.y + box.h + 40 - tv.h, w: tv.w, h: tv.h }),
            box.y + box.h,
          ),
          450,
          0,
        );
      var paths = ls.reduce(function (a, l) {
        return a.concat(l.paths);
      }, []);
      this._inkR = null;
      this.placeChip(); // new ink: the help chip moves off it (it was placed before the row existed, Q79 rehearsal)
      return b.draw(paths, ctx.pace(b.paceFor(paths) * this.pen.write));
    };
    // What a mark of his hand draws round a thing: [{box, pad, enclose}]. A label (or the same label in several places) gets a snug ring.
    // A group of strokes and labels gets a ring that encloses it all, unless that ring would take in another label of the picture (a
    // diagonal bond's box is large: the ring for "C four has one H" swallowed the CH₃ beside it, Q81 review): then he rings what names
    // the thing, its own label. A ring encloses its own thing and nothing else.
    // A tick beside its thing on the side with room: Board.mark draws it right of the box it gets (from its end + 20, about 26 wide). When
    // ink lies there (the next label, the ring of a molecule) and the left is clear, the box handed over is moved so the tick ends just
    // left of the thing instead. Nearer its own thing than any other, never between two (detector TICK ASTRAY, tools/move_audit.js).
    P.tickSide = function (bx) {
      var right = { x: bx.x + bx.w + 6, y: bx.y, w: 44, h: bx.h },
        left = { x: bx.x - 50, y: bx.y, w: 44, h: bx.h };
      if (this.inkUnder(right) < 0.12 || this.inkUnder(left) >= this.inkUnder(right)) return bx;
      return { x: bx.x - 45, y: bx.y, w: 1, h: bx.h }; // Board.mark's tick (size 16) then spans x − 35 … x − 8: it ends just short of the thing
    };
    P.ringsFor = function (r, kind) {
      if (!r.part) return [{ box: r.box, pad: 8, enclose: false }];
      if (r.label)
        return (r.boxes || [r.box]).map(function (bx) {
          return { box: bx, pad: 0, enclose: false };
        });
      // a tick or a cross on a part with a label (a bond and its "CH₃") marks the label it names, beside that label: on the part's whole box it
      // landed by the bond, between two CH₃, or past the next one (owner 2026-11-13, Q81 rh6; P.tickSide puts it on the side with room)
      if ((kind === 'tick' || kind === 'cross') && r.labels && r.labels.length)
        return r.labels.map(function (bx) {
          return { box: bx, pad: 0, enclose: false, side: true };
        });
      if (kind !== 'circle' && kind !== 'box') return [{ box: r.box, pad: 4, enclose: false }];
      var b = r.box,
        cx = b.x + b.w / 2,
        cy = b.y + b.h / 2,
        rx = b.w * 0.707 + 4,
        ry = b.h * 0.707 + 4,
        own = r.labels || [];
      var inside = function (q) {
        var x = q.x + q.w / 2,
          y = q.y + q.h / 2;
        return ((x - cx) * (x - cx)) / (rx * rx) + ((y - cy) * (y - cy)) / (ry * ry) < 1;
      };
      var mine = function (q) {
        return own.some(function (o) {
          return Math.abs(o.x - q.x) < 2 && Math.abs(o.y - q.y) < 2;
        });
      };
      var foreign = (this.S.dlabels || []).some(function (dl) {
        return !mine(dl.box) && inside(dl.box);
      });
      if (foreign && own.length)
        return own.map(function (bx) {
          return { box: bx, pad: 2, enclose: false };
        });
      if (foreign) return [{ box: b, pad: 4, enclose: false }]; // only strokes (a link between two things): round its strokes, the things it joins at its ends
      return [{ box: b, pad: 4, enclose: true }];
    };
    // What his rough work must never cover (hands audit 2026-11-12), one list for a note (P.notePlace) and a rough sketch (HandMoves.freeSpot):
    // every line laid out, by its layout box AND its real ink (brackets and fraction bars reach past the box: a note "above" a line sat on its
    // "(K₁ + K₂)", Q77), the answer written into an ask's blank (it is its own line, and moves up to the end of the stem: a note was written on
    // "in parallel", Q77), his kept rows, every picture on the board (S.pics, not only the current one), the molecule and the sticky note.
    P.taken = function () {
      var S = this.S,
        out = [];
      var ink = function (l) {
        if (!l) return null;
        var e = l.box || null;
        try {
          var r = l.g && l.g.getBBox();
          if (r && r.width * r.height > 0) e = rt.WB.union(e, { x: r.x, y: r.y, w: r.width, h: r.height });
        } catch (er) {}
        return e;
      };
      Object.keys(S.lines).forEach(function (k) {
        var L = S.lines[k];
        if (!L) return;
        out.push(L.box);
        (L.segs || []).forEach(function (sg) {
          out.push(ink(sg.l));
        });
        if (L.answer) out.push(ink(L.answer));
      });
      return out
        .concat(this.keptRows(), S.pics || [], [
          S.zone && S.zone.box,
          S.molBox,
          S.note && S.note.box,
          this.pinBox && this.pinBox(),
        ])
        .filter(function (b) {
          return b && b.w * b.h > 0;
        });
    };
    // What a rough note must keep off (P.notePlace and P.noteBlock): P.taken, the next line's row, the rows this line's kept notes take, every
    // "?" place, his other marks, and GLUE after every row's end. `tight`: 1 = one letter apart, 2 = none (the last resorts).
    P.noteWalls = function (g, noLinks, tight) {
      var S = this.S;
      var walls = this.taken(); // everything written or laid out (P.taken), the picture's copy beside the working among it (camera 2)
      walls.push({ x: 0, y: S.y - LH * 0.75, w: this.col(), h: LH * 1.2 }); // the row the next line will be written on: a note never takes it
      // While a line is still being written S.y is that line's own row, so the next line's row is under everything laid out so far: a note
      // put "below" its line there was written over by the next line ("−3 + 1 = −2" under "At x=0: …", Q83, 2026-11-11).
      var low = walls.reduce(
        function (m, w) {
          return w.x < this.col() ? Math.max(m, w.y + w.h) : m;
        }.bind(this),
        S.y,
      );
      // and the rows his kept notes still to come in this line will take (S.keptLeft, from P.handsFor): a note that took the next row had a
      // kept row written over it later in the same line (Q84 rehearsal, round 3)
      walls.push({ x: 0, y: low, w: this.col(), h: LH * 1.3 + (S.keptLeft || 0) * LH * 0.9 });
      // and the place of each "?" a line with help has or will have (P.sideDot puts it just after the line's end): a note there was covered
      // by the "?" and its chip (Q84 rehearsal, round 3)
      var self = this;
      Object.keys(S.lines).forEach(function (id) {
        var L = S.lines[id],
          end = L && (L.tail || (L.segs && L.segs.length && L.segs[L.segs.length - 1].box));
        if (end && self.sidesFor(id).length) walls.push({ x: end.x + end.w, y: end.y - 8, w: 60, h: end.h + 16 });
        if (L && L.dotBox)
          walls.push({ x: L.dotBox.x - 6, y: L.dotBox.y - 6, w: L.dotBox.w + 12, h: L.dotBox.h + 12 }); // the "?" itself, in the margin (P.dotSpot)
        else if (L && L.box && self.sidesFor(id).length)
          walls.push({ x: 0, y: L.box.y, w: Math.max(0, L.box.x - 2), h: Math.min(L.box.h, LH) }); // the margin it will take
      });
      // and his hand's other marks still on the board (fading ones too: they are still being read). Without them a second rough note on the
      // same line took the first one's spot and was written over it ("12 × 16 = 192" under "64 × 3 = 192", Q79, owner 2026-11-11).
      walls = walls.concat(this.handBoxes(g, noLinks));
      // and the end of every row of writing, GLUE more along its row (TRIALS-B, coordinator 2026-11-12): a note 20 units after "= 21/4" read as
      // the line going on ("… = 21/4  −1 + 3 + 21/4 = 29/4", Q83 marked D). On a line's own row a note stands at least two letters apart, and
      // with a divider (glued, below); the place under the line comes first. Detector NOTE GLUED (tools/visual_faults.js).
      // `tight`: when no place in view keeps two letters apart, one letter and a bit (24), still with the divider: a note pushed off the view
      // was cut at its edge (SIDE CUT, Q79/Q81 laptop)
      var GLUE = tight === 2 ? 0 : tight ? 24 : 2 * SIZE * 0.55,
        rowEnds = this.rowEnds(); // tight 2: the last resort, beside it as before, the divider between
      if (GLUE > 0)
        rowEnds.forEach(function (e) {
          walls.push({ x: e.x + e.w, y: e.y + e.h * 0.25, w: GLUE, h: e.h * 0.5 });
        });
      // and the place kept for this line's block of rough work (P.noteBlock): its later notes are written there
      if (S.nblock && S.nblock.idx === S.idx)
        walls.push({ x: S.nblock.x, y: S.nblock.y, w: S.nblock.w, h: S.nblock.h, blk: 1 });
      return { walls: walls, rowEnds: rowEnds, GLUE: GLUE };
    };
    // ONE block of rough work per line (owner, 2026-11-13, Q79 rh6 line mdv: "(a/2)² = a²/4" beside the line's own row and "M/a²·πa²/4" beside
    // the row above, two notes of one calculation on two unrelated rows). When a line has two or more rough notes, the first one places
    // the whole block, every note of the line measured and stacked in the order he writes them (left-aligned, a small gap), as one box; each
    // note is then written in its own slot. The block's place is a scored choice over every free place in view: the score is how far the
    // eye travels from the end of the line (its laid-out end, so its future writing is never covered) to the block, plus a penalty for a
    // block left of that end (over the column, between rows of working) and one for a path across the picture; a phone keeps it inside the
    // column. Nothing it covers: P.noteWalls. The choice and its score are logged (Lesson5.blockPlans). null: one note, or no free place in
    // view (the single-note rule then, as before).
    P.noteBlock = function (text, nb, g, size, walls, tight) {
      var S = this.S,
        b = this.board,
        ln = S.lineNotes;
      if (!ln || ln.idx !== S.idx || ln.texts.length < 2 || tight) return null;
      var k = ln.texts.indexOf(text);
      if (k < 0) return null;
      var B = S.nblock && S.nblock.idx === S.idx && S.nblock.list === ln.list ? S.nblock : null,
        GAP = 8,
        narrow = this.narrow();
      if (!B) {
        var named = (rt.HandMoves && rt.HandMoves.NAMED) || 1.2,
          self = this,
          y = 0,
          W = 0;
        var slots = ln.texts.map(function (t, j) {
          var sz = ln.named[j] ? Math.round(self.cfg.noteSize * named) : self.cfg.noteSize;
          if (narrow && /\\[tdc]?frac/.test(String(t))) sz = Math.max(sz, Math.ceil(NOTE_FLOOR / NOTE_FRAC));
          var l = b.line(t, 0, 0, { size: sz, color: rt.WB.LASER, layer: g }),
            bx = l.box;
          l.remove();
          var sl = { ox: bx.x, oy: bx.y, w: bx.w, h: bx.h, dy: y };
          y += bx.h + GAP;
          W = Math.max(W, bx.w);
          return sl;
        });
        var H = y - GAP,
          v = this.teacherView || b.view,
          sv = narrow ? this.seen(v) : v,
          E = { x: nb.x + nb.w, y: nb.y + nb.h / 2 },
          z = S.zone && S.zone.box;
        var free = walls.filter(function (w) {
            return !w.blk;
          }),
          M = 6,
          colR = narrow ? this.col() : Infinity;
        var hits = function (x, y0) {
          for (var i = 0; i < free.length; i++) {
            var w = free[i];
            if (x - M < w.x + w.w && x + W + M > w.x && y0 - M < w.y + w.h && y0 + H + M > w.y) return true;
          }
          return false;
        };
        var across = function (x, y0) {
          // does the eye's path from the line's end to the block's middle cross the picture?
          if (!z) return false;
          var cx = x + W / 2,
            cy = y0 + H / 2;
          for (var q = 0.1; q < 0.95; q += 0.1) {
            var px = E.x + (cx - E.x) * q,
              py = E.y + (cy - E.y) * q;
            if (px > z.x && px < z.x + z.w && py > z.y && py < z.y + z.h) return true;
          }
          return false;
        };
        var best = null,
          n = 0,
          R = this.cfg.roughBlock || {};
        // a phone also looks down its column past the view (the camera then shows it while it is written, `away`)
        var yEnd = narrow ? sv.y + sv.h + LH * 8 : sv.y + sv.h - H;
        for (var cy = sv.y + 4; cy <= yEnd; cy += 12)
          for (
            var cx = narrow ? Math.max(sv.x, 0) : sv.x + 4;
            cx + W <= Math.min(sv.x + sv.w - 4, colR + 4);
            cx += 16
          ) {
            if (hits(cx, cy)) continue;
            n++;
            var dx = Math.max(cx - E.x, 0, E.x - (cx + W)),
              dy = Math.max(cy - E.y, 0, E.y - (cy + H)),
              d = Math.hypot(dx, dy);
            var score =
              d +
              (!narrow && cx < E.x ? R.leftPenalty || 250 : 0) +
              (across(cx, cy) ? R.picturePenalty || 400 : 0) +
              (cy + H > sv.y + sv.h ? 1e5 : 0) +
              Math.abs(cx - nb.x) * 0.05; // among equals: in line with the line's own start
            if (!best || score < best.score) best = { x: cx, y: cy, score: Math.round(score), d: Math.round(d) };
          }
        if (!best) return null;
        B = S.nblock = {
          idx: S.idx,
          list: ln.list,
          x: best.x,
          y: best.y,
          w: W,
          h: H,
          slots: slots,
          away: best.y + H > sv.y + sv.h,
          score: best.score,
          d: best.d,
          cands: n,
        };
        if (rt.Lesson5)
          (rt.Lesson5.blockPlans = rt.Lesson5.blockPlans || []).push({
            idx: S.idx,
            notes: ln.texts.length,
            x: Math.round(best.x),
            y: Math.round(best.y),
            w: Math.round(W),
            h: Math.round(H),
            line: { x: Math.round(nb.x), y: Math.round(nb.y), w: Math.round(nb.w), h: Math.round(nb.h) },
            d: best.d,
            score: best.score,
            cands: n,
          });
      }
      var sl = B.slots[k],
        l = b.line(text, B.x - sl.ox, B.y + sl.dy - sl.oy, { size: size, color: rt.WB.LASER, layer: g });
      l.away = B.away;
      l.block = { k: k, of: B.slots.length, d: B.d, score: B.score };
      return l;
    };
    // Where a rough note goes: beside the thing it is about, in the first place that covers nothing already on the board (every
    // line's laid-out box, the diagram, the molecule, the sticky note), preferring what stays in view. Measured, never given.
    P.notePlace = function (text, nb, side, g, big, noLinks, tight) {
      var b = this.board,
        S = this.S,
        size = big || this.cfg.noteSize,
        v = this.teacherView || b.view,
        gap = 22;
      // A phone shows the board at about READABLE, so a note's fraction (its parts at Board's FRAC, 0.72 of the size) came out at 11-12 px
      // (Q83 marked D, Q79 rh5 phone: TINY NOTE): there a note with a fraction is written large enough that its parts keep the rough work's
      // floor (NOTE_FLOOR board units: 14 px at READABLE)
      if (this.narrow() && /\\[tdc]?frac/.test(String(text))) size = Math.max(size, Math.ceil(NOTE_FLOOR / NOTE_FRAC));
      var W0 = this.noteWalls(g, noLinks, tight),
        walls = W0.walls,
        rowEnds = W0.rowEnds,
        GLUE = W0.GLUE,
        self = this;
      // rough notes of one line are ONE block of rough work (owner, 2026-11-13): placed together beside the line they work from, each under
      // the one before it, in the order he writes them (P.noteBlock)
      var blk = this.noteBlock(text, nb, g, size, walls, tight);
      if (blk) return blk;
      var spots = {
        right: { x: nb.x + nb.w + gap, y: nb.y + nb.h * 0.72 },
        above: { x: nb.x + nb.w * 0.35, y: nb.y - 10 },
        below: { x: nb.x + nb.w * 0.2, y: nb.y + nb.h + size * 0.95 },
      };
      // after them: right of the last mark of his on this thing's row, when the places beside it are taken (a third place, never on top)
      var past = this.handBoxes(g)
        .filter(function (w) {
          return w.y < nb.y + nb.h && w.y + w.h > nb.y;
        })
        .reduce(function (m, w) {
          return Math.max(m, w.x + w.w);
        }, 0);
      if (past) spots.after = { x: Math.max(nb.x + nb.w, past) + gap, y: spots.right.y };
      spots.apart = { x: nb.x + nb.w + GLUE + (tight ? 2 : 14), y: spots.right.y }; // tight: the divider stands inside the gap   // beside it on its row, two letters apart, a divider between (glued)
      var order = [side === 'right' ? 'below' : side, 'below', 'right', 'apart', 'above', 'after'].filter(
        function (s, i, a) {
          return s && spots[s] && a.indexOf(s) === i;
        },
      );
      var hits = function (bx) {
        return walls.some(function (w) {
          return bx.x < w.x + w.w && bx.x + bx.w > w.x && bx.y < w.y + w.h && bx.y + bx.h > w.y;
        });
      };
      // in view = on the board the student sees (a phone: under the picture band; P.seen), not the view the camera is given: a note "in view"
      // under the band was placed there and the camera then went up to it (Q83 rh5 phone)
      var sv = this.narrow() ? this.seen(v) : v;
      var inView = function (bx) {
        return bx.x >= sv.x && bx.y >= sv.y && bx.x + bx.w <= sv.x + sv.w && bx.y + bx.h <= sv.y + sv.h;
      };
      // On a phone the board shows one column: a note beside a line that fills it fell to the right of the column, off the screen (Q76 phone: 7 notes
      // caught by SIDE CUT). Its marks stay within the column there: below or above the thing first, to its right only where the column has room.
      var colRight = this.narrow() ? this.col() : Infinity,
        fits = function (bx) {
          return bx.x + bx.w <= colRight + 4 && bx.x >= -4;
        };
      if (this.narrow())
        order = [side === 'right' ? 'below' : side, 'below', 'above', 'right', 'apart', 'after'].filter(
          function (s, i, a) {
            return s && spots[s] && a.indexOf(s) === i;
          },
        );
      var first = null;
      for (var pass = 0; pass < 2; pass++)
        for (var i = 0; i < order.length; i++) {
          var p = spots[order[i]],
            l = b.line(text, p.x, p.y, { size: size, color: rt.WB.LASER, layer: g });
          if (!hits(l.box) && fits(l.box) && (pass || inView(l.box))) {
            if (first) first.remove();
            return glued(l);
          }
          if (!first) first = l;
          else l.remove();
        }
      // every place beside it is taken: the nearest free place along its row and the rows round it, rather than on top of something (the first
      // place was used whatever it covered: a note under its line on the row a kept row then took, Q84 rehearsal, round 3)
      var bw = first.box.w,
        bh = first.box.h,
        oy = first.box.y - spots[order[0]].y,
        ox = first.box.x - spots[order[0]].x,
        best = null; // the ink's box from its pen point
      // a free place inside the phone's column first (a place beyond it is off the screen); only when the column has none, the nearest free place
      // wherever it is, as before (never on top of something: that was a worse fault than a note off the side, which the camera can still show)
      // A phone never places it off its column (the "= 29/4" of a slip was cut at the screen's edge, Q83 marked D phone, SIDE CUT): it looks
      // further down the column instead, and the camera goes to it while it is written (`away`, the callers)
      var narrow = this.narrow();
      for (var strict = narrow ? 1 : 0; strict >= (narrow ? 1 : 0) && !best; strict--)
        for (var r = -3; r <= (narrow ? 16 : 3); r++) {
          var dy = r * Math.max(bh + 10, LH * 0.6);
          for (
            var px = strict ? Math.max(0, nb.x) : nb.x + nb.w + gap;
            px < Math.max(this.col(), nb.x + nb.w) + (strict ? 0 : 700);
            px += 40
          ) {
            var c = { x: px + ox, y: spots.right.y + dy + oy, w: bw, h: bh };
            if (hits(c) || (strict && !fits(c))) continue;
            var cost =
              (inView(c) ? 0 : 1e6) + (strict ? Math.abs(px - nb.x) * 0.2 : px - nb.x - nb.w) + 2 * Math.abs(dy); // in view first, then the nearest
            if (!best || cost < best.cost) best = { cost: cost, x: px, y: spots.right.y + dy };
          }
        }
      if (best) {
        first.remove();
        return glued(b.line(text, best.x, best.y, { size: size, color: rt.WB.LASER, layer: g }));
      }
      return glued(first);
      // On the row where a line of writing ends (a note beside it), a short upright stroke between them: the note is an aside, not the line
      // going on (NOTE GLUED). `away`: placed out of the view; the caller has the camera show it while it is written.
      function glued(l) {
        l.away = !inView(l.box);
        // One gesture at a time: a link of his (a pointing gesture already made) gives way to the note when it holds the only free place in
        // view (Q77: the question link's leg ran along the row where "C_new = 4C" then went, which was pushed off the view: SIDE CUT)
        var links = (S.hands || []).filter(function (o) {
          return (
            o.parentNode && /^(link|qlink|link-rings)$/.test((o.getAttribute && o.getAttribute('data-hand-move')) || '')
          );
        });
        if (l.away && !noLinks && links.length) {
          var l2 = self.notePlace(text, nb, side, g, big, true);
          if (!l2.away) {
            l.remove();
            links.forEach(function (o) {
              o.parentNode.removeChild(o);
            });
            return l2;
          }
          l2.remove();
        }
        if (l.away && (tight || 0) < 2) {
          // nearer, one step at a time, before off the view (a long note beside its row, Q81)
          var l3 = self.notePlace(text, nb, side, g, big, noLinks, tight ? 2 : 1);
          if (!l3.away) {
            l.remove();
            return l3;
          }
          l3.remove();
        }
        var bx = l.box,
          end = rowEnds.filter(function (e) {
            var oy = Math.min(e.y + e.h, bx.y + bx.h) - Math.max(e.y, bx.y);
            return oy > 0.4 * Math.min(e.h, bx.h) && e.x + e.w <= bx.x + 2 && bx.x - e.x - e.w < 6 * GLUE;
          });
        if (!end.length) return l;
        // the divider is a faint tint behind the note (an aside's slip of paper), never a stroke: a "|" before it read as a modulus or a
        // "divides" bar in the maths beside it (owner 2026-11-13, bug hunt item 2: "|−9/4 + 9/2 + 3 = 21/4"). Nothing in it can be read as a symbol.
        var dg = document.createElementNS('http://www.w3.org/2000/svg', 'g'),
          x = bx.x - 9,
          NS = 'http://www.w3.org/2000/svg',
          tint = document.createElementNS(NS, 'rect');
        dg.setAttribute('data-note-divider', '1');
        g.insertBefore(dg, g.firstChild);
        // the tint's pad above, below and to the right is kept only where it covers nothing: the place was chosen for the note's own box, so
        // a full pad reached 4 units onto a kept row just under it (Q80 "volaw", 2026-11-13). The left pad (the old
        // divider's room, in the gap kept after the row's end) always stays.
        var padOf = function (t, r) {
          return { x: x, y: bx.y - t, w: bx.x - x + bx.w + r, h: bx.h + 2 * t };
        };
        var pad =
          [
            [4, 9],
            [0, 9],
            [4, 0],
            [0, 0],
          ]
            .map(function (q) {
              return padOf(q[0], q[1]);
            })
            .filter(function (q) {
              return !hits({ x: bx.x, y: q.y, w: q.x + q.w - bx.x, h: q.h });
            })[0] || padOf(0, 0);
        [
          ['x', pad.x],
          ['y', pad.y],
          ['width', pad.w],
          ['height', pad.h],
          ['rx', 8],
        ].forEach(function (a) {
          tint.setAttribute(a[0], a[1]);
        });
        tint.style.fill = rt.WB.LASER;
        tint.style.fillOpacity = 0.1;
        tint.setAttribute('pointer-events', 'none');
        dg.appendChild(tint);
        l.box = rt.WB.union(bx, pad);
        var rm = l.remove; // a note placed and then not used takes its divider with it
        l.remove = function () {
          if (dg.parentNode) dg.parentNode.removeChild(dg);
          return rm.apply(this, arguments);
        };
        return l;
      }
    };
    // ---------- his hand's moves on a phone: the frame is planned before the move is drawn (phone frame, 2026-11-13) ----------
    // What of the board the student sees with the teacher's view v (default: the one the camera is going to). A stage whose shape is outside
    // the camera's range shows the view letterboxed (Board.viewMap: more board above and below than v says), and a phone's picture band over
    // the top hides what is above its foot. One rule for every planner (js/hand-moves.js `visible` asks it).
    P.seen = function (v) {
      var b = this.board;
      v = v || this.teacherView || b.view;
      var m = b.viewMap && b.viewMap(null, null, v);
      if (!m) return v;
      if (b.inset > 0) {
        var vh = Math.min(v.h, (m.H - this.bandPx()) / m.k);
        return { x: v.x, y: v.y + v.h - vh, w: v.w, h: vh };
      }
      return { x: v.x - m.ox / m.k, y: v.y - m.oy / m.k, w: m.W / m.k, h: m.H / m.k };
    };
    // The view (the scale of v) whose seen part starts at r.x, r.y
    P.seenAt = function (r, v) {
      v = v || this.teacherView || this.board.view;
      var s = this.seen(v);
      return { x: r.x - (s.x - v.x), y: r.y - (s.y - v.y), w: v.w, h: v.h };
    };
    // Before any move of his hand is drawn on a phone (a rough note, a sketch or a panel of it, a tally or one of its cells, a link, a helper
    // drawn on the picture), its frame is planned from where it will be (`box`, board units) and the line he is on (`line`), on the part of
    // the board the student sees (P.seen: under the picture band, letterbox included):
    //   in     it is on screen already (95% of it): drawn, no camera move
    //   share  one view at the same scale holds it and the top of his line: one glide there, and the view is held while the move is up in
    //          this line (P.frame keeps it while the line being written stays in it, bandWatch leaves it): no follow back and forth
    //   visit  it fits on screen but not with the line: one glide to it on its word, drawn, read (its words at the reading pace, at most
    //          cfg.visitMs), one glide back
    //   skip   wider than the column or taller than what the stage shows: no frame shows it, so it is not drawn (o.skip() takes its group
    //          away) and the plan says so (Lesson5.framePlans, counted by tools/visual_faults.js as SKIPPED)
    // A question the player unfolded folds first (it took the stage's height: Q77's slip note at 9-10 px). Before (rh5 phone judge): each
    // kind of move had its own camera rule, measured on the view he was going to (not on what is under the band), and a phone's notes,
    // sketches and tally cells landed below the working with the camera elsewhere, or the camera followed each one up and down (Q83: 23 moves).
    // Returns the draw's promise (null on a laptop: the caller keeps the laptop's own way).
    // The plan alone (nothing moves): {plan: in | share | visit | skip, view, why, move}. P.handShow carries it out; a caller with a choice of
    // places (a rough note) asks it for each and keeps the best (P.handBetter).
    P.handPlan = function (box, line, to) {
      var b = this.board,
        m = 14,
        v = this.teacherView || b.view,
        s = this.seen(v),
        z = this.S && this.S.zone && this.S.zone.box;
      // a stroke (an arrow) taller than the stage shows: the part of it at the thing it points to (`to`), as much as the stage holds; it is
      // a pointer from above or below, its head and its way in seen (skipped, it was worse than before: drawn 84-91% seen, Q77 rh5 phone)
      if (to && box.h + 2 * m > s.h) {
        var hh = s.h - 2 * m - 2,
          top0 = to.y + to.h / 2 > box.y + box.h / 2 ? box.y + box.h - hh : box.y;
        box = { x: box.x, y: top0, w: box.w, h: hh };
      }
      if (this.shownShare(box, s) >= 0.95) return { plan: 'in', view: v, move: 0 };
      // on the picture while the band above the working shows it: seen there (P.bandShow draws the board's layers in it)
      if (
        z &&
        this.bandUp() &&
        box.x >= z.x - 8 &&
        box.y >= z.y - 8 &&
        box.x + box.w <= z.x + z.w + 8 &&
        box.y + box.h <= z.y + z.h + 8
      )
        return { plan: 'in', view: v, move: 0, band: true };
      if (box.w > s.w + 2 || box.h + 2 * m > s.h)
        return {
          plan: 'skip',
          why:
            box.w > s.w + 2
              ? 'wider than the column the phone shows (' + Math.round(box.w) + ' > ' + Math.round(s.w) + ' units)'
              : 'taller than the board the stage shows (' +
                Math.round(box.h) +
                ' > ' +
                Math.round(s.h - 2 * m) +
                ' units)',
        };
      var x = box.x < s.x + 2 ? box.x - m : box.x + box.w > s.x + s.w - 2 ? box.x + box.w + m - s.w : s.x;
      var lo = box.y + box.h + m - s.h,
        hi = box.y - m,
        ln = line && line.w ? { y: line.y, h: Math.min(line.h, 60) } : null,
        both = false;
      if (ln) {
        var lo2 = Math.max(lo, ln.y + ln.h + m - s.h),
          hi2 = Math.min(hi, ln.y - m);
        if (lo2 <= hi2) {
          lo = lo2;
          hi = hi2;
          both = true;
        }
      }
      var top = Math.min(hi, Math.max(lo, s.y)),
        nv = this.seenAt({ x: x, y: top }, v);
      // no edge through a row of writing, the move kept whole (the player's rule for every frame)
      if (this.clearEdges) {
        var ce = this.clearEdges(nv, box),
          cs = this.seen(ce);
        if (this.shownShare(box, cs) >= 0.95 && (!both || (ln.y >= cs.y && ln.y + ln.h <= cs.y + cs.h))) nv = ce;
      }
      if (both || !ln) return { plan: 'share', view: nv, move: nv.y - v.y };
      return {
        plan: 'visit',
        view: nv,
        move: nv.y - v.y,
        why:
          'it and the line ' +
          Math.round(Math.abs(box.y - ln.y)) +
          ' units apart do not fit the ' +
          Math.round(s.h) +
          ' the stage shows',
      };
    };
    // Is plan a better than plan b for the student: seen with no camera move, then one move with the line (the shorter), then a visit
    P.handBetter = function (a, c) {
      var R = { skip: 0, visit: 1, share: 2, in: 3 },
        h = (this.teacherView || this.board.view).h;
      if (R[a.plan] !== R[c.plan]) return R[a.plan] > R[c.plan];
      return a.plan === 'share' && Math.abs(a.move) + 0.25 * h < Math.abs(c.move);
    };
    P.handShow = function (box, line, draw, token, o) {
      o = o || {};
      if (!this.narrow() || !box) return null;
      var self = this,
        b = this.board,
        S = this.S;
      if (!o.keepQ) this.foldQ();
      var v = this.teacherView || b.view,
        pl = this.handPlan(box, line, o.to),
        held = this.handHeld();
      var log = function (plan, why, more) {
        FRAMES.push(
          Object.assign(
            {
              t: Math.round(self.clock.t),
              b: ACTS.length - 1,
              idx: S && S.idx,
              plan: plan,
              what: o.what || 'move',
              box: [box.x, box.y, box.w, box.h].map(Math.round),
              why: why || null,
            },
            more || {},
          ),
        );
        if (FRAMES.length > 600) FRAMES.splice(0, 200);
      };
      var hold = function (nv) {
        self._handHold = { idx: S.idx, box: box, g: o.g || null, view: nv, run: self.run };
      };
      if (pl.plan === 'in') {
        log('in');
        hold(v);
        return Promise.resolve(draw());
      }
      if (pl.plan === 'skip') {
        log('skip', pl.why);
        if (o.skip) o.skip();
        return Promise.resolve();
      }
      // the camera may go where it is: the board's bounds grow to it, never wider than it needs (a wider board let a later frame zoom out)
      var B = b.bounds,
        nv = pl.view;
      if (B) {
        B.y0 = Math.min(B.y0, box.y - 70);
        B.y1 = Math.max(B.y1, box.y + box.h + 70);
        if (box.x < B.x0 || box.x + box.w > B.x1) {
          B.x0 = Math.min(B.x0, box.x - 12);
          B.x1 = Math.max(B.x1, box.x + box.w + 12);
        }
      }
      log(pl.plan, pl.why, { move: Math.round(pl.move) });
      hold(nv);
      // the way back from a visit is to the line's frame: a later part of a move visited from an earlier part's visit goes back to the line
      var back = (held && held.back) || v;
      if (pl.plan === 'visit') this._handHold.back = back;
      // (a pad: framed as a visit; P.bandView keeps its box in as it is, with none it brought the working's rows down over it)
      var there = this.look(nv, 450, 1).then(function () {
        if (token != null && token !== self.run) return;
        return draw();
      });
      if (pl.plan === 'share') return there;
      var read = Math.min(
        this.cfg.visitMs,
        this.cfg.handHoldMs + (o.text ? readChars(o.text) * this.cfg.qReadCharMs : 0),
      );
      // a move drawn in parts (a two-case sketch: each later panel on its own word, a pen job of its own) keeps the camera there until its
      // last part (o.until), and the way back does not hold the pen (the later parts are behind it); back only if nothing has moved it since
      if (o.until) {
        Promise.all([there, o.until])
          .then(function () {
            return self.clock.wait(read);
          })
          .then(function () {
            if ((token != null && token !== self.run) || self._dc || self.differs(self.teacherView || nv, nv)) return;
            self._handHold = null;
            self.look(back, 450, 0);
          });
        return there;
      }
      return there.then(function (x) {
        if (token != null && token !== self.run) return x;
        return self.clock.wait(read).then(function () {
          if ((token != null && token !== self.run) || self._dc) return x;
          self._handHold = null;
          return self.look(back, 450, 0).then(function () {
            return x;
          });
        });
      });
    };
    // A frame of his hand's move still held (P.handShow): this line, his run, the move still up and the camera on that view
    P.handHeld = function () {
      var H = this._handHold;
      if (!H || !this.S || H.idx !== this.S.idx || H.run !== this.run || (H.g && !H.g.parentNode)) return null;
      return H;
    };
    // A rough note on a phone: placed by P.notePlace beside what it is about; when that place needs the camera to leave the line he is on (a
    // note beside the picture's home while the band shows the picture: two glides of 1500 units for an arrow, Q83 rh5 phone), it goes beside
    // the line instead if the student sees it there with less moving (P.handBetter). l: the placed note; returns the one to write.
    P.notePhone = function (l, text, line, side, g, big) {
      if (!this.narrow() || !line) return l;
      var a = this.handPlan(l.box, line);
      if (a.plan === 'in') return l;
      var l2 = this.notePlace(text, line, 'below', g, big),
        c = this.handPlan(l2.box, line);
      if (this.handBetter(c, a)) {
        l.remove();
        return l2;
      }
      l2.remove();
      return l;
    };
    // A plan of the player's own for a move of his hand on this screen, for the record (Lesson5.framePlans): `defer` (a tally shown once, later)
    P.handLog = function (plan, what, why) {
      FRAMES.push({
        t: Math.round(this.clock.t),
        b: ACTS.length - 1,
        idx: this.S && this.S.idx,
        plan: plan,
        what: what,
        why: why || null,
      });
    };
    // A rough note placed out of the view (no free place in it): a laptop's camera visits it while it is written (P.showing); a phone frames
    // its column from the thing it is about down to the note, at the column's own scale, and stays (a strike on the note comes later in the
    // same line: going back at once struck it off screen, and a frame of the note alone zoomed it to 3x; Q83 marked D phone)
    P.noteShow = function (box, about, fn, token) {
      this.board.extend({ x: box.x, y: box.y, w: box.w, h: box.h + 60 }); // the camera may go where it is, with room under it (the board's bounds held the view above a note placed under the writing)
      if (!this.narrow()) {
        // a laptop: the frame widened to hold the line and the note when that stays readable, and kept (a visit went back and left the note
        // cut at the view's edge while he went on about it, Q79 SIDE CUT); else a visit
        var cur = this.teacherView || this.board.view,
          w = rt.WB.union(cur, rt.WB.union(about || box, box)),
          fw = this.board.fit({ x: w.x - 10, y: cur.y, w: w.w + 20, h: cur.h }, 0);
        if (fw && fw.w <= this.readableW() + 1)
          return this.look(this.fair(fw, { keep: box }), 450, 0).then(function () {
            return fn();
          });
        return this.showing(box, fn, token);
      }
      // at the scale it is at now (a phone's column is already readable), moved down only as far as puts the note's foot in view: the line
      // stays in view when both fit, else the note wins (fair() kept the line and left the note 20 units under the view, Q83 marked D phone)
      var cur = this.teacherView || this.board.view,
        u = rt.WB.union(about || box, box);
      var v = { x: cur.x, y: Math.max(u.y - 30, box.y + box.h + 30 - cur.h), w: cur.w, h: cur.h };
      return this.look(v, 450, 0).then(function () {
        return fn();
      });
    };
    // The right end of every row of writing on the board (each line's pieces by their ink, his kept rows, a filled answer): where a note
    // must not be glued on (P.notePlace)
    P.rowEnds = function () {
      var S = this.S,
        out = [];
      var ink = function (e) {
        try {
          var r = e && e.getBBox();
          return r && r.width * r.height > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
        } catch (er) {
          return null;
        }
      };
      Object.keys(S.lines).forEach(function (k) {
        var L = S.lines[k];
        if (!L) return;
        (L.segs && L.segs.length ? L.segs : [{ box: L.box }]).forEach(function (sg) {
          var e = (sg.l && ink(sg.l.g)) || sg.box;
          if (e) out.push(e);
        });
        if (L.answer) {
          var a = ink(L.answer.g) || L.answer.box;
          if (a) out.push(a);
        }
      });
      return out.concat(this.keptRows()).filter(function (e) {
        return e && e.w * e.h > 0;
      });
    };
    // Where his hand's marks are on the board now (S.hands still attached, `but` left out: the mark being placed). A mark keeps the box it
    // was placed in (`_box`); any other is measured (the tool layer is in board coordinates).
    // His rings (hands audit 2026-11-12). A thing is ringed once: ringed again while his first ring is still there (a circle on what an arrow
    // already ringed, two arrows into one target) the old ring goes as the new one is drawn, so he rings it again and one ring stays; two rings
    // on one "x" ran together (Q82, Q77, Q84, Q85). A ring that would run along another ring of his (things on two rows, both ringed: Q77
    // "ε₀(A/2)" twice) is drawn closer to its own thing, down to no padding; it is never moved off it nor left out. "Runs along": more than
    // RING_SHARE of its ink within RING_NEAR board units of the other's: the OVERLAP detector's measure (tools/rules/visual.json
    // overlap.ink_share) with a margin (it counts ink on ink, ink_near 5). Rings that only cross, or don't touch, are drawn exactly as before.
    // 12, not the detector's 5: these are ideal ellipses, and his are drawn by hand (Rough.js, roughness 1.2) a few units off them with a 4-unit
    // stroke; two "E²" rings 66 units apart were 15% within 8 as ellipses and 33% ink on ink as drawn (Q77)
    var RING_NEAR = 12,
      RING_SHARE = 0.15;
    function ellipsePts(e) {
      var out = [];
      for (var i = 0; i < 48; i++) {
        var a = (i / 48) * 2 * Math.PI;
        out.push([e.cx + e.rx * Math.cos(a), e.cy + e.ry * Math.sin(a)]);
      }
      return out;
    }
    function runsAlong(P, Q, near) {
      var n = 0,
        d = near || RING_NEAR;
      P.forEach(function (u) {
        if (
          Q.some(function (v) {
            return Math.abs(u[0] - v[0]) < d && Math.abs(u[1] - v[1]) < d && Math.hypot(u[0] - v[0], u[1] - v[1]) < d;
          })
        )
          n++;
      });
      return n / P.length;
    }
    // the ellipse Board.mark('circle') draws round a box
    P.ringShape = function (bx, pad, enclose) {
      var w = enclose ? bx.w * 1.414 + 2 * pad : bx.w + 2 * pad + 18,
        h = enclose ? bx.h * 1.414 + 2 * pad : bx.h + 2 * pad + 12;
      return { cx: bx.x + bx.w / 2, cy: bx.y + bx.h / 2, rx: w / 2, ry: h / 2 };
    };
    P.ring = function (bx, o, g) {
      var S = this.S,
        pad = o.pad == null ? 8 : o.pad,
        live = [];
      (S.hands || []).concat([g]).forEach(function (hg) {
        if (hg && hg.parentNode)
          (hg._rings || []).forEach(function (r) {
            if (
              r.els.some(function (el) {
                return el.parentNode;
              })
            )
              live.push(r);
          });
      });
      var e = this.ringShape(bx, pad, o.enclose),
        pts = ellipsePts(e);
      live = live.filter(function (r) {
        var along = Math.max(runsAlong(pts, r.pts), runsAlong(r.pts, pts));
        if (along < 0.5) return true;
        r.els.forEach(function (el) {
          if (el.parentNode) el.parentNode.removeChild(el);
        }); // the same thing: his old ring goes, this one is drawn
        return false;
      });
      var hit = function (near) {
        return live.some(function (r) {
          return Math.max(runsAlong(pts, r.pts, near), runsAlong(r.pts, pts, near)) >= RING_SHARE;
        });
      };
      while (pad > 0 && hit()) {
        pad = Math.max(0, pad - 2);
        e = this.ringShape(bx, pad, o.enclose);
        pts = ellipsePts(e);
      }
      // still running along one: that ring is drawn snug round its own thing too (both rings fitted to each other, as one hand would draw
      // them), redrawn in place at once
      var self = this,
        b = this.board;
      if (hit())
        live.forEach(function (r) {
          if (r.pad <= 0 || Math.max(runsAlong(pts, r.pts), runsAlong(r.pts, pts)) < RING_SHARE || !r.g.parentNode)
            return;
          r.els.forEach(function (el) {
            if (el.parentNode) el.parentNode.removeChild(el);
          });
          var again = b.mark('circle', r.bx, { color: rt.WB.LASER, layer: r.g, pad: 0, enclose: r.enclose });
          r.pad = 0;
          r.e = self.ringShape(r.bx, 0, r.enclose);
          r.pts = ellipsePts(r.e);
          r.els = again
            .map(function (k) {
              return k.el;
            })
            .filter(Boolean);
          again.forEach(function (k) {
            if (k.render) k.render(1);
          }); // ink already there, not drawn again by the pen
        });
      // and when even two snug rings run into each other (two "E²" one row apart, Q77), this one is underlined: the smaller mark that still
      // points at it, never one on the other
      // (tested with the margin, RING_NEAR: a hand-drawn ellipse wobbles a few units off the ideal one, and tested at 5 the rings still met)
      if (hit()) return b.mark('underline', bx, { color: rt.WB.LASER, layer: g });
      var items = b.mark('circle', bx, { color: rt.WB.LASER, layer: g, pad: pad, enclose: o.enclose });
      (g._rings = g._rings || []).push({
        bx: bx,
        pad: pad,
        enclose: o.enclose,
        g: g,
        e: e,
        pts: pts,
        els: items
          .map(function (k) {
            return k.el;
          })
          .filter(Boolean),
      });
      return items;
    };
    P.handBoxes = function (but, noLinks) {
      // a link's route is one box per straight piece (`_boxes`, js/hand-moves.js): its bounding box would wall off half the board, and the
      // question link's layer is not in board units at all, so a note was written on its line (TRIALS-B, Q77)
      return [].concat
        .apply(
          [],
          (this.S.hands || [])
            .filter(function (g) {
              return (
                g !== but &&
                g.parentNode &&
                !(
                  noLinks &&
                  /^(link|qlink|link-rings)$/.test((g.getAttribute && g.getAttribute('data-hand-move')) || '')
                )
              );
            })
            .map(function (g) {
              if (g._boxes) return g._boxes;
              if (g._box) return [g._box];
              try {
                var r = g.getBBox();
                return r.width || r.height ? [{ x: r.x, y: r.y, w: r.width, h: r.height }] : [];
              } catch (e) {
                return [];
              }
            }),
        )
        .filter(Boolean);
    };
    // A scene part drawn by his hand: the same geometry the diagram engine laid out, in laser ink, in its own group
    P.laserItem = function (it, box, g) {
      var b = this.board,
        X = function (v) {
          return box.x + v;
        },
        Y = function (v) {
          return box.y + v;
        },
        P2 = function (p) {
          return { x: X(p[0]), y: Y(p[1]) };
        };
      var o = { color: rt.WB.LASER, layer: g, size: 3.6 },
        R = function (r) {
          return b.ropts({ roughness: r });
        };
      switch (it.type) {
        case 'line':
          return it.dashed
            ? b.dashed(P2(it.from), P2(it.to), o)
            : b.segment(P2(it.from), P2(it.to), Object.assign({ roughness: 0.3 }, o));
        case 'arrow':
          return b.arrow(P2(it.from), P2(it.to), Object.assign({ dashed: !!it.dashed }, o));
        case 'curve':
          return b.rough(
            b.gen.curve(
              it.pts.map(function (p) {
                return [X(p[0]), Y(p[1])];
              }),
              R(0.3),
            ),
            o,
          );
        case 'circle':
          return b.rough(b.gen.ellipse(X(it.c[0]), Y(it.c[1]), 2 * (it.rx || it.r), 2 * (it.ry || it.r), R(0.5)), o);
        case 'path':
          return b.rough(b.gen.path(movePath(it.d, X, Y), R(0.4)), o);
        case 'rect':
          return b.rough(b.gen.rectangle(X(it.x), Y(it.y), it.w, it.h, R(0.5)), o);
        case 'text':
          return b.line(it.t, X(it.at[0]), Y(it.at[1]), { size: it.size || 30, color: rt.WB.LASER, layer: g }).paths;
      }
      return []; // a kind his hand doesn't draw (a molecule, a plot): left out, the rest of the sketch still drawn
    };
    // The points along a scene part, in board coordinates, as the engine laid it out (what `trace` follows)
    P.partShape = function (name) {
      var self = this,
        S = this.S,
        D = S.diag,
        def = S.zone && S.zone.def,
        base = D && this.sceneLayout(def),
        pts = [],
        boxes = [],
        labelBoxes = [];
      var laid =
        base &&
        base.items.some(function (it) {
          return it.el === name;
        })
          ? base
          : D && this.sceneLayout(def, true); // a helper only his hand draws: from the helpers' layout
      if (!laid) return null;
      laid.items.forEach(function (it) {
        if (it.el !== name) return;
        var X = function (p) {
            return [D.box.x + p[0], D.box.y + p[1]];
          },
          DE = rt.DiagramEngine,
          n0 = pts.length;
        if (it.from && it.to) pts.push(X(it.from), X(it.to));
        else if (it.pts)
          it.pts.forEach(function (p) {
            pts.push(X(p));
          });
        else if (it.c)
          for (var a = 0; a <= 24; a++)
            pts.push(
              X([
                it.c[0] + (it.rx || it.r) * Math.cos((a / 24) * 2 * Math.PI),
                it.c[1] + (it.ry || it.r) * Math.sin((a / 24) * 2 * Math.PI),
              ]),
            );
        // a part drawn as a path (a ring, a lens) or a rect (a block) is followed round its own outline; without these it had no shape
        else if (it.type === 'path' && it.d && DE && DE.flattenPath)
          DE.flattenPath(it.d).forEach(function (poly) {
            poly.forEach(function (p) {
              pts.push(X(p));
            });
          });
        else if (it.type === 'rect' && it.w != null)
          [
            [it.x, it.y],
            [it.x + it.w, it.y],
            [it.x + it.w, it.y + it.h],
            [it.x, it.y + it.h],
            [it.x, it.y],
          ].forEach(function (p) {
            pts.push(X(p));
          });
        else if (it.at && it.type !== 'text') pts.push(X(it.at)); // a label is not a stroke to follow: its box is marked, not traced
        // a piece apart from the last one starts with the pen lifted (a third value, 1): the laser jumps there and leaves no line across the
        // gap. Joined into one line, a dimension's arrow, its heads and its label drew red chords through the picture (Q79 rh6, the owner)
        if (n0 && pts.length > n0) {
          var lp = pts[n0 - 1],
            fp = pts[n0];
          if (Math.hypot(fp[0] - lp[0], fp[1] - lp[1]) > 3) pts[n0] = [fp[0], fp[1], 1];
        }
        // each piece's own box: a group can be pieces far apart (the two "b" labels on either side of a ring), and one ring
        // round all of them cut through the picture; a label's box from its text's real width in the board font
        var own;
        if (it.type === 'text') {
          // the label's own box as the board wrote it (P.dlabel), not an estimate: a ring sized by guess cut into the CH₃ beside "e" (Q81 review)
          var sz = it.size || 30,
            xy = X(it.at),
            key = termKey(String(it.t)),
            best = null,
            bd = 60;
          (S.dlabels || []).forEach(function (dl) {
            if (dl.k !== key) return;
            var d = Math.hypot(dl.box.x - xy[0], dl.box.y + dl.box.h * 0.75 - xy[1]);
            if (d < bd) {
              bd = d;
              best = dl.box;
            }
          });
          if (best) own = { x: best.x, y: best.y, w: best.w, h: best.h };
          else {
            var w = LC.textWidth
              ? LC.textWidth(String(it.t).replace(/\$/g, ''), sz, self.board.metrics())
              : sz * 0.55 * String(it.t).length;
            own = { x: xy[0] - 2, y: xy[1] - sz * 0.72, w: w + 4, h: sz * 0.9 };
          }
        } else {
          // the engine's own box for any shape it draws (paths and rects too), else the box round its points
          var eb = DE && DE.itemBox ? DE.itemBox(it) : null;
          if (eb) own = { x: D.box.x + eb.x, y: D.box.y + eb.y, w: Math.max(1, eb.w), h: Math.max(1, eb.h) };
          else {
            var ps =
              it.from && it.to
                ? [X(it.from), X(it.to)]
                : it.pts
                  ? it.pts.map(X)
                  : it.c
                    ? [
                        X([it.c[0] - (it.rx || it.r), it.c[1] - (it.ry || it.r)]),
                        X([it.c[0] + (it.rx || it.r), it.c[1] + (it.ry || it.r)]),
                      ]
                    : [];
            own = ps.reduce(function (a, p) {
              return rt.WB.union(a, { x: p[0], y: p[1], w: 1, h: 1 });
            }, null);
          }
        }
        if (own) {
          boxes.push(own);
          if (it.type === 'text') labelBoxes.push(own);
        }
      });
      // a part that is only words (a label: "A/2", "K₁") has no stroke to follow but has its box: it is pointed at by a ring or an underline
      // round its glyphs, never traced through (a line through its middle read as the label crossed out, owner 2026-11-13, Q77 "A/2"), and
      // never lost (null made every ring and trace on a label name nothing: detector MOVE LOST, tools/move_audit.js)
      if (!pts.length && !boxes.length) return null;
      var bx = boxes.reduce(function (a, q) {
        return rt.WB.union(a, q);
      }, null);
      // pieces that touch are one thing to mark; pieces apart are marked each
      var groups = [];
      boxes.forEach(function (q) {
        var hit = groups.filter(function (gb) {
          return q.x < gb.x + gb.w + 10 && q.x + q.w > gb.x - 10 && q.y < gb.y + gb.h + 10 && q.y + q.h > gb.y - 10;
        })[0];
        if (hit) {
          var u = rt.WB.union(hit, q);
          hit.x = u.x;
          hit.y = u.y;
          hit.w = u.w;
          hit.h = u.h;
        } else groups.push({ x: q.x, y: q.y, w: q.w, h: q.h });
      });
      // marked piece by piece only when the part is the same label in several places; strokes and labels together are one thing (bonds
      // and their CH3 labels got a third ring round the bond junction, Q81 review 2026-11-10)
      var labelsOnly = laid.items
        .filter(function (it) {
          return it.el === name;
        })
        .every(function (it) {
          return it.type === 'text';
        });
      var pad = labelsOnly ? 0 : 6; // a label's own box is already its ink: no extra room (the rings were three letters wide)
      return {
        trace: pts.length > 1 ? pts : null,
        box: { x: bx.x - pad, y: bx.y - pad, w: bx.w + 2 * pad, h: bx.h + 2 * pad },
        boxes: labelsOnly && groups.length > 1 ? groups : null,
        part: true,
        label: labelsOnly,
        labels: labelBoxes,
      };
    };
    P.keptRows = function () {
      return ((this.S && this.S.rows) || [])
        .filter(function (r) {
          return r.kept && r.box;
        })
        .map(function (r) {
          return r.box;
        });
    }; // his kept rows' boxes
    P.clearHands = function () {
      // a rewind or a new run: his marks go at once
      var S = this.S;
      if (!S) return;
      (S.hands || []).splice(0).forEach(function (g) {
        if (g.parentNode) g.parentNode.removeChild(g);
      });
      // every spot goes at once (not only a hand's): a rewind in the middle of a mistake line left its spot up, as nothing after the beat ran
      S.handSpot = null;
      this.board.spot(null, { ms: 0 });
      this._picBack = null; // a run of moves on the picture cut short: nothing to go back to
      S.marked = []; // what this step pointed at (P.whichCopy): a replayed step chooses afresh
    };
    // An arrow of his hand from one thing to another: straight when nothing written lies between them. When a straight one would
    // cut through writing (an earlier line pointing down past three others), he rings the source, then the target: a line through
    // the working hid it (seen on Q84 and Q76, 2026-11-10), and bent through the margin it still crossed the lines in between.
    P.handArrow = function (a, c, g) {
      var b = this.board,
        S = this.S,
        o = { color: rt.WB.LASER, layer: g, size: 3.6, head: 15 };
      var ends = edgeToEdge(a, c),
        p = ends[0],
        q = ends[1];
      // Two arrows of his into one thing at once ("K one is two, K two is six" into 2/6, Q77) met at one point and ran together over their last
      // stretch: this one ends at its own point of the target's edge, a third of the way along from the other's, on its own side (hands audit
      // 2026-11-12). One arrow into a thing is drawn exactly as before.
      var near = function (u, w) {
        return (
          Math.abs(u.x - w.x) < 6 && Math.abs(u.y - w.y) < 6 && Math.abs(u.w - w.w) < 12 && Math.abs(u.h - w.h) < 12
        );
      };
      var other = (S.hands || []).filter(function (gg) {
        return gg !== g && gg.parentNode && gg._arrowTo && near(gg._arrowTo.box, c);
      })[0];
      if (other) {
        var oq = other._arrowTo.q,
          flat = Math.abs(q.y - (c.y + c.h / 2)) > (Math.abs(q.x - (c.x + c.w / 2)) * c.h) / Math.max(1, c.w); // on the top or bottom edge
        var step = flat ? Math.max(14, c.w / 3) : Math.max(10, c.h / 3),
          side = flat ? (a.x + a.w / 2 >= oq.x ? 1 : -1) : a.y + a.h / 2 >= oq.y ? 1 : -1;
        if (flat) q = { x: Math.max(c.x, Math.min(c.x + c.w, oq.x + side * step)), y: q.y };
        else q = { x: q.x, y: Math.max(c.y, Math.min(c.y + c.h, oq.y + side * step)) };
      }
      g._arrowTo = { box: c, q: q };
      var inside = function (bx, w) {
        return bx.x < w.x + w.w && bx.x + bx.w > w.x && bx.y < w.y + w.h && bx.y + bx.h > w.y;
      };
      var walls = Object.keys(S.lines)
        .map(function (k) {
          return S.lines[k].box;
        })
        .concat(this.keptRows())
        .filter(function (w) {
          return !inside(w, a) && !inside(w, c);
        });
      var crosses = walls.some(function (w) {
        // does the straight segment pass through a line's box? (sampled)
        for (var t = 0.05; t < 0.96; t += 0.05) {
          var x = p.x + (q.x - p.x) * t,
            y = p.y + (q.y - p.y) * t;
          if (x > w.x && x < w.x + w.w && y > w.y + 4 && y < w.y + w.h - 4) return true;
        }
        return false;
      });
      if (!crosses) return b.arrow(p, q, o);
      // across lines of working a line through them only hides the working: he rings where it comes from, then where it goes
      return this.ring(a, { pad: 4 }, g).concat(this.ring(c, { pad: 4 }, g)); // each ring fitted to his other rings (P.ring)
    };
    // from the edge of one box towards another, to the edge of that one: an arrow that never runs through what it joins
    function edgeToEdge(a, b) {
      var ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 },
        cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      var cut = function (bx, c, d) {
        // where the ray from c towards d leaves bx
        var dx = d.x - c.x,
          dy = d.y - c.y,
          tx = dx ? (bx.w / 2 + 6) / Math.abs(dx) : Infinity,
          ty = dy ? (bx.h / 2 + 6) / Math.abs(dy) : Infinity,
          k = Math.min(tx, ty, 1);
        return { x: c.x + dx * k, y: c.y + dy * k };
      };
      return [cut(a, ca, cb), cut(b, cb, ca)];
    }

    // ---------- ownership: who moves the board ----------
    // React: the Play button's face and whether it can be pressed (ui/PlayButton.jsx). face null: as it is; disabled omitted: as it is.
    var PLAY_FACES = {
      pause: ['pause', 'pause'],
      resume: ['play', 'resume'],
      replay: ['restart', 'replay'],
      yourTurn: ['tap', 'yourTurn'],
      play: ['play', 'play'],
    };
    P.playFace = function (face, disabled) {
      var patch = {};
      if (face) patch.face = { icon: iconSpec(PLAY_FACES[face][0]), label: T('player', PLAY_FACES[face][1]) };
      if (disabled != null) patch.disabled = !!disabled;
      this.win.play.set(patch);
    };
    P.setMode = function (m) {
      var was = this.mode;
      this.mode = m;
      this.flagOn(); // the flag is offered only while a solution plays (ADR 0077)
      if (m !== 'done') this.handDone(); // the board's hand-over to the notes belongs to the end: leaving it ends the motion where it lands
      // "at the end" for the side column's look (ADR 0056): the end, and a help card opened from it (paused or not), so its rows don't change
      // shape under the student's pointer while the card explains
      this.ui.dataset.ended = m === 'done' || (this._dc && this.ui.dataset.ended === '1') ? '1' : '';
      this.ui.dataset.mode = m;
      this.launchSet({ mode: m }); // React: the card's data-mode
      this.syncAnswer();
      if (m === 'done') {
        // nothing is being said now, so no line stays lit as if it were
        if (this._cap && this._capClock) {
          var capAt = this._capClock.tickers.indexOf(this._cap);
          if (capAt >= 0) this._capClock.tickers.splice(capAt, 1);
        }
        this.sayText('');
      }
      this.playFace(
        m === 'talking'
          ? 'pause'
          : m === 'paused'
            ? 'resume'
            : m === 'done'
              ? 'replay'
              : m === 'waiting'
                ? 'yourTurn'
                : 'play',
        m === 'waiting',
      );
      this.$('.l5-raise').disabled = m === 'idle';
      this.syncRaise();
      this.headState(null); // no status line: the play button says it (detours and the intro write their own)
      this.fitNotes(); // the bar's room changes with the mode (Start over steps out at the end)
      if (m === 'talking' && was !== 'talking' && this.teacherView && this.differs(this.board.view, this.teacherView)) {
        this._studentView = false;
        this.board.glide(this.teacherView, 600);
      }
      this.pill();
    };
    P.locked = function () {
      return this.mode === 'talking' || this.mode === 'idle';
    };
    P.differs = function (a, b) {
      return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) > 12;
    };
    // "Follow the teacher" is for a student who MOVED the board (P.move: a drag, a pinch, the wheel). A view that differs from his only because the camera
    // itself moved on (a frame set while he waits at an ask, a glide not yet there) is no student's doing, and the pill came up by itself over a kept
    // row on a phone (Q76, owner finding). `_studentView` is set by P.move and cleared whenever the camera takes the view back.
    P.pill = function () {
      this.$('.l5-follow').hidden = !(
        this._studentView &&
        !this._autoGlide &&
        this.teacherView &&
        this.mode !== 'talking' &&
        this.mode !== 'idle' &&
        this.differs(this.board.view, this.teacherView)
      );
    };
    P.look = function (rect, ms, pad, keep) {
      // keep: what a planned frame is for (P.helpFrame): a phone's band keeps it in instead of re-planning the frame for the last row
      this._last = { rect: rect, pad: pad };
      this.teacherView = this.bandView(this.phoneFloor(this.board.fit(rect, pad)), keep || (pad > 0 ? rect : null)); // (a box framed with a pad is a visit: kept in, as it is)
      if (this.mode === 'talking' || this.mode === 'idle') {
        this._studentView = false;
        var b = this.board,
          nv = this.teacherView,
          own = !!b._glide && b._glide === this._lookTok,
          at = own ? this._lookTo : b._glide ? null : b.view;
        if (!(pad > 0) && at && this.noGain(at, nv, keep)) {
          CAM.skips++;
          this.teacherView = { x: at.x, y: at.y, w: at.w, h: at.h };
          return own ? this._lookP : Promise.resolve();
        }
        if (this.differs(nv, b.view)) this._camT = this.clock ? this.clock.t : 0;
        camLog(b.view, nv, ms, pad);
        this._lookTo = nv;
        this._lookP = b.glide(nv, ms);
        this._lookTok = b._glide;
        return this._lookP;
      }
      this.pill();
      return Promise.resolve();
    };
    P.noGain = function (at, nv, keep) {
      if (!at || !nv || !(at.w > 0) || !(at.h > 0)) return false;
      if (Math.abs(nv.w - at.w) > at.w * CAM_SCALE) return false;
      if (Math.abs(nv.x - at.x) > at.w * CAM_SHIFT || Math.abs(nv.y - at.y) > at.h * CAM_SHIFT) return false;
      var a = this.seen(at),
        n = this.seen(nv),
        S = this.S;
      var whole = function (r, v, m) {
        return r.x >= v.x + m && r.y >= v.y + m && r.x + r.w <= v.x + v.w - m && r.y + r.h <= v.y + v.h - m;
      };
      if (keep && !whole(keep, a, 0)) return false;
      var rows = this.inkRows(),
        all = S && S.zone && S.zone.box ? rows.concat([S.zone.box]) : rows;
      for (var i = 0; i < all.length; i++) if (whole(all[i], n, 0) && !whole(all[i], a, 0)) return false;
      var through = function (y) {
        return rows.some(function (r) {
          return r.h < at.h && r.y < y && r.y + r.h > y;
        });
      };
      return !((through(at.y) && !through(nv.y)) || (through(at.y + at.h) && !through(nv.y + nv.h)));
    };
    // A phone's frame is never shown below the readable scale, measured on the stage as it is now: when the question unfolds above the board
    // the stage gets shorter, and a frame fitted to the board's old shape was shown letterboxed at 0.47-0.53x, its writing 7.9 px (Q84 at
    // phone size, round 3). The frame keeps its centre and shrinks to what the stage shows at READABLE. A laptop is unchanged.
    P.phoneFloor = function (v) {
      if (!v || !this.narrow()) return v;
      var st = this.$('.l5-stage'),
        W = st && st.clientWidth,
        H = st && st.clientHeight - this.bandPx(); // the part under the picture band
      if (!(W > 0 && H > 0)) return v;
      var k = Math.min(W / v.w, H / v.h);
      if (k >= READABLE) return v;
      // its top-left kept, where a line of the column starts: the right and bottom leave, never the start of the writing
      var nw = Math.min(v.w, W / READABLE),
        nh = Math.min(v.h, H / READABLE),
        a = this.board.aspect;
      // in the camera's shape (Board.aspect, 0.5 to 2.4): a stage outside that range stays letterboxed (finding 15); a view of the stage's own
      // shape there broke it (narrow and tall, 0.29). On an ordinary phone the stage's shape is the camera's, and nothing changes.
      if (a > 0 && nw / nh < a * 0.99) nh = nw / a;
      else if (a > 0 && nw / nh > a * 1.01) nw = nh * a;
      // ...and when the view it narrows began left of the column (a view wider than the board is centred on it, Board.clampView: the stage cut
      // to a strip by the unfolded question gave x = -303), the narrower one starts at the column, x 0 (P.startView), not at that empty left:
      // the column's right half was cut off for whole lines (Q111 rehearsal on a phone, 6 of 9 SIDE CUT/CUT, playerwave 2026-11-14). It stays
      // inside the view it came from, and a view already at or right of the column is kept as it was.
      var x = nw < v.w && v.x < 0 ? Math.min(0, v.x + v.w - nw) : v.x;
      return { x: x, y: v.y, w: nw, h: nh };
    };
    P.toast = function (msg) {
      var self = this; // React: ui/Status.jsx
      this.win.toast.set({ msg: msg, open: true });
      clearTimeout(this._toast);
      this._toast = setTimeout(function () {
        self.win.toast.set({ open: false });
      }, 1700);
    };
    P.rowAt = function (cx, cy) {
      if (!this.S) return null;
      var p = this.bandAt(cx, cy) || this.pinBack(this.board.screenToWorld(cx, cy)); // a tap on the picture beside the working (or in a phone's band above it) is a tap on the picture
      var hits = this.S.rows.filter(function (r) {
        return (
          r.box &&
          p.x > r.box.x - 14 &&
          p.x < r.box.x + r.box.w + 14 &&
          p.y > r.box.y - 12 &&
          p.y < r.box.y + r.box.h + 12
        );
      });
      var written = hits.filter(function (r) {
        return !r.drawn;
      });
      // a line of writing, as always; the one the finger is on before one it is only near (his kept row sits just under its line, inside the
      // line's margin)
      var on = written.filter(function (r) {
        return p.x >= r.box.x && p.x <= r.box.x + r.box.w && p.y >= r.box.y && p.y <= r.box.y + r.box.h;
      });
      if (on.length) return on[on.length - 1];
      if (written.length) return written[0];
      // what a drawing line drew: the parts of a picture lie inside one another (a label inside the prism's outline), so the smallest under the finger is the one meant
      var area = function (r) {
        return r.box.w * r.box.h;
      };
      return (
        hits.sort(function (a, c) {
          return area(a) - area(c);
        })[0] || null
      );
    };
    P.bindPointer = function () {
      var self = this,
        svg = this.svg,
        ptrs = {},
        last = null,
        down = null;
      svg.addEventListener('pointerdown', function (e) {
        if (self.closeMenu()) {
          down = null;
          return;
        } // a tap beside an open menu just closes it (and he carries on)
        down = { x: e.clientX, y: e.clientY };
        if (self.locked()) return; // a tap still works (pointerup); dragging waits for a free board
        svg.setPointerCapture(e.pointerId);
        ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
        self.board.stopGlide();
      });
      svg.addEventListener('pointermove', function (e) {
        if (!ptrs[e.pointerId]) {
          svg.style.cursor = self.rowAt(e.clientX, e.clientY) ? 'pointer' : '';
          return;
        }
        if (self.locked()) return;
        var ids = Object.keys(ptrs),
          v = self.board.view,
          r = svg.getBoundingClientRect();
        if (ids.length === 1) {
          var p = ptrs[e.pointerId],
            k = v.w / r.width;
          self.move({ x: v.x - (e.clientX - p.x) * k, y: v.y - (e.clientY - p.y) * k, w: v.w, h: v.h });
        }
        ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
        if (ids.length === 2) {
          var a = ptrs[ids[0]],
            b = ptrs[ids[1]],
            d = Math.hypot(a.x - b.x, a.y - b.y);
          if (last) self.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, last / d);
          last = d;
        }
      });
      function up(e) {
        var moved = down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) : 99;
        down = null;
        delete ptrs[e.pointerId];
        if (Object.keys(ptrs).length < 2) last = null;
        if (moved > 6 || e.type === 'pointercancel') return;
        if (self._dc) {
          self.toast(T('player', 'busyDetour'));
          return;
        }
        if (self._ci && self._ci.state === 'choose') {
          self.ciPickRow(self.rowAt(e.clientX, e.clientY));
          return;
        } // picking the line that wasn't clear: a tap selects it
        if (Date.now() - (self._coachShut || 0) < 450) return; // that press only closed the first-time hint
        if (self.dotTap(e)) return; // the "?" after a step: its help
        var row = self.rowAt(e.clientX, e.clientY);
        if (!row && self.mode === 'waiting' && self._tap && self._tap.on && !self._tap.busy) {
          self.nudgeSpots();
          return;
        } // missed the spots: show them again
        if (!row) {
          if (self.mode === 'talking') self.toast(T('player', 'locked'));
          return;
        }
        var paused = self.mode === 'talking';
        if (paused) self.pause(); // tapping a line while he talks: stop and offer the menu
        self.openMenu(row, e.clientX, e.clientY, paused);
      }
      svg.addEventListener('pointerup', up);
      svg.addEventListener('pointercancel', up);
      svg.addEventListener(
        'wheel',
        function (e) {
          if (self.locked()) return; // let the page scroll while he talks
          e.preventDefault();
          self.board.stopGlide();
          self.zoomAt(e.clientX, e.clientY, Math.exp(e.deltaY * 0.0015));
        },
        { passive: false },
      );
    };
    // Match the camera to the board's on-screen shape (and re-frame when the window changes)
    P.fitShape = function (refit) {
      var st0 = this.$('.l5-stage');
      // the stage got shorter or taller (the question unfolded above it, a turned phone): a phone's picture band is sized again for it, or goes
      // home when it can no longer be readable there (a 275 px band over a 121 px stage, Q81 first try)
      if (this.bandUp() && this._bandStage !== st0.clientHeight + 'x' + st0.clientWidth) {
        this._bandStage = st0.clientHeight + 'x' + st0.clientWidth;
        this.board._band.zs = '';
        this.bandSize(true);
      }
      var st = st0,
        w = st.clientWidth,
        hh = st.clientHeight - this.bandPx(); // (a phone's picture band takes the top: P.bandInset)
      if (!w || !hh || !this.board) return;
      // One board shape on every screen (owner 2026-11-22: "the same exact aspect ratio as in laptop … handle all screens"): the QIS laptop
      // frame's stage (1280x800: 874 x 644). A stage of another shape shows the board centred in it (Board.viewMap letterboxes, as the svg's
      // own meet does), so a lesson's every frame is the one the laptop shows. ?aspect=free: the board takes the stage's shape, as before.
      var a = ASPECT_FREE ? Math.max(0.5, Math.min(2.4, w / hh)) : BOARD_ASPECT;
      if (Math.abs(a - this.board.aspect) < 0.01) return;
      this.board.aspect = a;
      if (!refit) return;
      var v = this.board.view;
      // (a phone's frame never below READABLE on the stage as it now is: refitted without the floor, a stage shortened by the unfolded question
      // showed the last frame at 0.34x, his notes 9 px: Q77 rh5 phone, TINY NOTE)
      if (this._last) {
        this.teacherView = this.phoneFloor(this.board.fit(this._last.rect, this._last.pad));
        this.board.setView(this.teacherView);
      } else this.board.setView(this.phoneFloor(this.board.clampView({ x: v.x, y: v.y, w: v.w, h: v.w / a })));
    };
    P.zoomAt = function (cx, cy, f) {
      var v = this.board.view,
        p = this.board.screenToWorld(cx, cy),
        B = this.board.bounds,
        w = Math.max(320, Math.min(Math.max(B.x1 - B.x0, 1600), v.w * f)),
        hh = w / this.board.aspect;
      this.move({ x: p.x - (p.x - v.x) * (w / v.w), y: p.y - (p.y - v.y) * (hh / v.h), w: w, h: hh });
    };
    P.move = function (v) {
      this._studentView = true;
      this.board.setView(this.board.clampView(v));
      this.pill();
    };

    // ---------- voice ----------
    // A play() the browser refuses (not one cut short by our own pause, an AbortError) is told to the beat that owns the clip ("gs-refused"),
    // which then keeps time on the board clock: before, now() stood still at the clip's first word and the line never ended.
    function refusedBy(a) {
      return function (e) {
        if (e && e.name === 'AbortError') return;
        a.__refused = true;
        try {
          a.dispatchEvent(new Event('gs-refused'));
        } catch (x) {}
      };
    }
    // One voice at a time (owner 2026-11-23: "two solutions at once" when "Yes" was tapped on the check-in card while he was still asking it).
    // The lesson's one clip still sounding is cut before another begins: every spoken line (P.beat, his check-in lines, the question again) starts
    // its clip in P.clip, so this is the one place that guarantees it. The cut is the way a line is ended from outside (as P.skipDetour does it):
    // paused, then `ended`, so the beat that owns it goes on to its end. Only a clip that is SOUNDING is cut: one paused by the student, a help
    // card or the pen belongs to its beat and is let alone (Resume brings it back).
    P.hush = function (but) {
      var a = this.audio;
      if (!a || a === but || a.paused || a.ended) return false;
      a.__held = false;
      a.pause();
      try {
        a.dispatchEvent(new Event('ended'));
      } catch (e) {
        /* a clip already gone */
      }
      if (this.audio === a) this.audio = null;
      return true;
    };
    P.clip = function (src, ck, quiet) {
      if (!src) return null;
      this.warmTo(src);
      if (!quiet) this.hush();
      var a = new Audio(heldUrl(src) || curl(src)),
        self = this;
      a.playbackRate = voiceRate(this.clock.speed);
      this.audio = a;
      if (quiet) {
        a.__held = true;
        a.preload = 'auto';
      } // P.beat starts it at the right word (a jump, P.seekTo); Resume must not play it from 0
      ck = ck || this.ck();
      var dur = new Promise(function (r) {
        a.addEventListener(
          'loadedmetadata',
          function () {
            r(a.duration * 1000);
          },
          { once: true },
        );
        a.addEventListener(
          'error',
          function () {
            r(0);
          },
          { once: true },
        );
        a.addEventListener(
          'gs-refused',
          function () {
            r(0);
          },
          { once: true },
        );
      });
      var done = new Promise(function (r) {
        a.addEventListener('ended', r, { once: true });
        a.addEventListener('error', r, { once: true });
      });
      if (quiet) {
      } else if (!ck.paused && !this.modal.hidden)
        a.play().catch(refusedBy(a)); // never a voice behind a closed lesson
      else if (this.modal.hidden) this.pause();
      return { a: a, dur: dur, done: done };
    };
    // A clip given up on before its line began (the network never answered): silenced and let go, so a play() still pending can't start it
    // over the line's timed captions later, and Pause/Resume can't bring it back
    P.dropClip = function (c) {
      if (!c) return;
      c.a.__held = false;
      c.a.pause();
      if (this.audio === c.a) this.audio = null;
      try {
        c.a.removeAttribute('src');
        c.a.load();
      } catch (e) {}
    };
    P.live = function (token) {
      if (rt.dead || token !== this.run || (this._dc && this._dc.skip)) throw ABORT;
    }; // a skipped help path ends at its next step
    P.ck = function () {
      return this._dc || this.clock;
    };
    P.src = function (say) {
      return (
        this.clips[say] ||
        (this._introClips && this._introClips[say]) ||
        ((REACT_CLIPS[this.sharedSet] || {})[this.lang] || {})[say] ||
        null
      );
    };
    // The caption strip (owner, 2026-11-13: "when a lesson doesn't have voice show the subtitles for now"): hidden on a voiced lesson, shown
    // for the WHOLE lesson when any of its spoken lines has no clip (decided once, so the bar does not jump from line to line in a lesson
    // that is partly voiced). The lesson's own lines decide (each scene item's `say`): a reply to a pick is recorded cut ("Yes," off, see
    // splitVerdict), so its full text is no key in the manifest even on a voiced lesson. ?captions=1 shows it always. `beat` also turns it
    // on at any line it finds with no clip (a reply, a help card's line, a clip lost on the way).
    P.capsFor = function () {
      this.ui.dataset.cc = 'off';
    };
    P.caption = function (say, en, T, now, ck) {
      var self = this,
        clock = ck || this.ck();
      // Captions follow the voice (user, 2026-11-05; ADR 0039 amended): what he says, word by word, in the language selected. `en`, the English caption, is only for a caller with
      // no spoken words to follow.
      var mapped = !(T.words && T.words.length),
        groups;
      if (mapped) {
        // the words differ from the voice's, so the honest unit is the sentence: each takes its share of the line
        var sents = String(en || '').match(/[^.?!]+[.?!]*[\s"')]*/g) || [],
          total = String(en || '').length || 1,
          seen = 0,
          words0 = T.words.length || 1;
        groups = sents.map(function (t) {
          var a = Math.floor((seen / total) * words0);
          seen += t.length;
          return { t: t.trim(), a: a, b: Math.ceil((seen / total) * words0) - 1 };
        });
      } else
        groups = capGroups(
          T.words.map(function (w) {
            return w.w;
          }),
        );
      // React: ui/Captions.jsx shows the groups and colours them by the word he is on (i); a number and its unit never wrap apart (Q82)
      this.win.say.set({
        seq: (this._saySeq = (this._saySeq || 0) + 1),
        sent: mapped,
        plain: null,
        plainTag: null,
        i: -2,
        groups: groups.map(function (g) {
          return { t: LC.glueText(g.t) + ' ', a: g.a, b: g.b };
        }),
      });
      if (this._cap && this._capClock) {
        var ix = this._capClock.tickers.indexOf(this._cap);
        if (ix >= 0) this._capClock.tickers.splice(ix, 1);
      }
      this._capClock = clock;
      var lastI = -2;
      this._cap = function () {
        var i = T.index(now());
        if (i === lastI) return;
        lastI = i;
        self.win.say.set({ i: i });
      };
      clock.tickers.push(this._cap);
    };
    P.beat = async function (token, o) {
      this.live(token);
      // The line's clock comes from whoever says it: a help card's own lines pass the card's clock (o.clock), every other line is the
      // lesson's. Taken from this.ck() as it began, a lesson line that started while a card was open (help opened during the camera's
      // glide between a line's layout and its voice) ran on the card's clock beside the card, its voice and caption over the card's
      // (player-robustness, 2026-11-11). Such a line waits for the card to end; the card's end decides what plays next (it goes back to
      // the line he was on, a new run, so this one ends here).
      if (!o.clock)
        while (this._dc) {
          await this._dc.over;
          this.live(token);
        }
      // A jump's fast-play (P.seekTo) plays a line with no voice, on its estimated time; the line holding the target sentence (`ffAt`, ms into it)
      // takes the clip's real timing, plays to that word fast and silent, then the voice starts there (below, after the pen is wound up)
      var ff = !o.clock && this.ffing(token),
        ffIt = ff && this.S && this.route.items[this.S.idx],
        ffAt = ff && ffIt && this._ff.to === this.S.idx && this._ff.at > 0 && o.say === ffIt.say ? this._ff.at : 0;
      // The quiet the last line asked for (`_quiet`, set where it ended): this line's voice starts when it is over, not before. The camera's move and
      // the next row's set-up (P.item) went on meanwhile, so the quiet is counted from where his voice stopped whatever else happened.
      if (!o.clock && !ff && this._quiet) {
        var qt = this._quiet;
        this._quiet = null;
        var qrem = qt.run === token ? qt.until - this.clock.t : 0;
        if (qrem > 40) {
          if (o.src) decode(o.src, true);
          await this.clock.wait(qrem);
          this.live(token);
        } // its clip is fetched and decoded while he waits
      }
      if (o.cancel && o.cancel()) return; // the line was asked for and is no longer wanted (a check-in's question the student has already answered): never begun
      var ink0 = this._ink | 0; // ink still moving as this line's voice starts (it should never be: the last line waited for its pen)
      var self = this,
        ck = o.clock || this.clock,
        c = ff ? null : this.clip(o.src, ck),
        T = null,
        tPlay = null;
      if (c)
        c.a.addEventListener(
          'playing',
          function () {
            if (tPlay == null) tPlay = ck.t;
          },
          { once: true },
        ); // when his voice really began (act.tp)
      var est = Math.max(1900, (o.say || o.caption || '').length * 62),
        dur = est;
      if (ffAt && o.src) {
        var ffShape = await within(decode(o.src, true), metaWait(est), null);
        this.live(token);
        if (ffShape) {
          dur = ffShape.dur;
          T = exactTimingFor(this, o.src, o.say, dur) || analyse(ffShape, o.say);
        }
      }
      if (c) {
        dur = await within(c.dur, metaWait(est), -1);
        if (dur === -1) {
          console.warn('voice: no answer from the network, timed captions for this line', o.src);
          this.dropClip(c);
          c = null;
          dur = est;
        }
      }
      if (!ff) this.$('.l5-cap').classList.toggle('nov', !c); // no recorded clip (yet): timed captions
      if (!(dur > 0) || !isFinite(dur)) dur = est; // a clip that failed (0) or can't say its length: the estimate, or every word was at 0 and the line flashed past
      this.live(token);
      if (c) {
        T = exactTimingFor(this, o.src, o.say, dur);
        if (T) decode(o.src, false);
        else {
          var shape = await within(decode(o.src, true), shapeWait(est), null);
          if (shape) T = analyse(shape, o.say);
        }
      }
      var shaped = !!T; // word times read from the clip itself (its real pauses are known), not spread evenly
      if (!T) T = fallbackTiming(o.say || o.caption || '', dur);
      this.live(token);
      var t0 = ck.t,
        beatN = (this._beatN = (this._beatN || 0) + 1);
      // The voice's own time. It stands still while the voice is held (below), so captions, anchors and everything
      // keyed to "the word being said" wait with it.
      // `lost`: no voice to follow (no clip, or one that failed on the way, below): the board clock keeps the line's time, as timed captions.
      // After the clip's end the time goes on with the board clock. It used to jump to Infinity there, so everything timed after the last
      // word (his marks' "a moment to look" after their sentence, a spot) ended the instant the voice stopped: on most lines that is the
      // last sentence, and a note still being written faded as it was written (audit 2026-11-10, finding 7).
      var held = 0,
        holdAt = null,
        lost = !c,
        endedAt = null;
      var pauseSpec = LC.pauseSpec(this.cfg.pauses),
        pausing = !PAUSES_OFF && !ff && pauseSpec.on !== false; // the pauses that give a student room to take a line in (guides/language.json `pauses`)
      if (c)
        c.a.addEventListener('ended', function () {
          if (endedAt == null) endedAt = ck.t;
        });
      var now = function () {
        if (lost) return (holdAt != null ? holdAt : ck.t) - t0 - held;
        if (!c.a.ended) return c.a.currentTime * 1000;
        if (endedAt == null) endedAt = ck.t;
        return Math.max(dur, c.a.currentTime * 1000) + ck.t - endedAt;
      };
      // the steps bar's time (P.tNow): this item's lines said so far, then this one's own time
      var tb = null;
      if (!o.clock && this.S) {
        tb = this._tb;
        if (tb && tb.S === this.S && tb.idx === this.S.idx) {
          if (tb.cur) tb.before += Math.max(0, Math.min(tb.cur.dur, tb.cur.now()));
          tb.cur = { now: now, dur: dur };
        }
      }
      this.caption(o.say || o.caption, this.lang === 'en' ? '' : o.caption, T, now, ck);
      var act = {
        say: o.say || '',
        idx: this.S ? this.S.idx : -1,
        dur: dur,
        sents: [],
        jobs: [],
        ink0: ink0,
        ts: ck.t,
        after: o.after || null,
        breaks: [],
      }; // ts: when his voice began (the lesson's clock); te/t1/tail/breath below: when it ended, when the line was done, the quiet already at its end, the pause added
      var S0 = this.S;
      (function () {
        var a = 0;
        T.words.forEach(function (w, i) {
          if (LC.sentEnd(w.w) || i === T.words.length - 1) {
            act.sents.push({ s: T.words[a].s, e: w.e, n: i - a + 1 });
            a = i + 1;
          }
        });
      })();
      if (ACTS.length > 4000) ACTS.splice(0, 1000);
      ACTS.push(act);
      var twin = null; // the other language's words for this line, read once, only when an anchor is missing here
      var ctx = {
        dur: dur,
        now: now,
        say: o.say, // say: the line's words (P.qSaid: a laser on the question follows them)
        // An anchor word only the other language says (a hand's `at` written in English alone, played in Hinglish) is timed at the same place
        // in the line as it has there: skipped, the board row it carried was lost in that language (Q83 "b = −1, a = 1", Q85 "123 ≠ 321" in
        // the Hinglish rehearsals, round 3). The validator warns on such anchors; old lessons have them.
        at: function (spec, frac) {
          var t = T.at(spec);
          if (t == null && spec) {
            if (twin === null) twin = self.twinSay(o.say) || '';
            var k = twin ? LC.atIndex(spec, twin) : null,
              n = twin ? twin.split(/\s+/).filter(Boolean).length : 0;
            if (k != null && n) t = Math.min(dur, ((k + 0.5) / n) * dur);
          }
          return t == null ? (frac == null ? null : frac * dur) : t;
        },
        waitFor: function (ms) {
          return ms == null || ms <= 0
            ? Promise.resolve()
            : ck.until(function () {
                return now() >= ms || token !== self.run;
              });
        },
      };
      // ---- one pen: a teacher has one hand ----
      // Everything that appears while this line is said (its board pieces, marks, diagram parts, laser points) goes
      // through ctx.pen(t, fn): one at a time, in the order of the words they belong to, each at its natural speed.
      // When the next thing's word comes while the pen is still busy, the voice holds just before that word and goes on
      // when the pen is free, as a teacher pauses to finish writing. So nothing overlaps, nothing is rushed, and each
      // word is heard as its thing appears. (Measured before: 4-18% of drawing time had two things moving at once.)
      var queue = [],
        busy = null,
        lastT = 0,
        idleRes,
        idleP = new Promise(function (r) {
          idleRes = r;
        });
      // held belongs to this line's own voice (a help path opened meanwhile has its own), so nothing else can undo it
      // Two things may hold it at once (the pen at a sentence end, a slower speed's pause at the same break: `why` 'pen' / 'rest'): it goes
      // on when the last of them lets go. release() with no reason lets go of all (the line's end, a newer run).
      var isHeld = false,
        holdT0 = 0,
        holders = {},
        penHeld = false;
      var hold = function (why) {
        holders[why || 'pen'] = true;
        if (why !== 'rest') penHeld = true;
        if (isHeld) return;
        isHeld = true;
        holdT0 = ck.t;
        if (!lost) {
          c.a.__held = true;
          c.a.pause();
        } else holdAt = ck.t;
      };
      var release = function (why) {
        if (why) delete holders[why];
        else holders = {};
        if (!isHeld || Object.keys(holders).length) return;
        isHeld = false;
        if (!lost) c.a.__held = false;
        if (penHeld && token === self.run && ck.t >= holdT0)
          HOLDS.push(
            Object.assign({ ms: ck.t - holdT0, why: self._holdWhy, t: Math.round(holdT0) }, self._holdInfo || {}),
          ); // how long the voice waited for the pen, and for what (Lesson5.holds)
        penHeld = false;
        if (!lost) {
          if (!ck.paused && token === self.run && !c.a.ended) c.a.play().catch(refusedBy(c.a));
        } else {
          held += ck.t - holdAt;
          holdAt = null;
        }
      };
      // A clip that fails on the way (a network error mid-stream, a stall that doesn't recover, a play() refused): the rest of the line
      // goes on the board clock from the word it had reached, with its estimated length. Its voice is stopped, so it can't come back out of step.
      var lostRes,
        lostP = new Promise(function (r) {
          lostRes = r;
        });
      if (c) {
        var fail = function () {
          if (lost || c.a.ended) return;
          var v = Math.max(0, Math.min(c.a.currentTime * 1000 || 0, dur));
          lost = true;
          t0 = ck.t - v;
          held = 0;
          if (isHeld) holdAt = ck.t;
          c.a.__held = false;
          c.a.pause();
          if (self.audio === c.a) self.audio = null;
          console.warn('voice lost, timed captions from here', o.src);
          lostRes();
        };
        c.a.addEventListener('error', fail);
        c.a.addEventListener('gs-refused', fail);
        c.a.addEventListener('stalled', function () {
          // only a stall that doesn't move on: the browser reports short ones that recover
          var at = c.a.currentTime;
          setTimeout(function () {
            if (!c.a.paused && !c.a.ended && c.a.currentTime === at) fail();
          }, 3000);
        });
        if (c.a.error || c.a.__refused) fail();
      }
      // ---- where the voice may pause: only at the end of a sentence ----
      // A teacher never stops in the middle of a sentence to write; he speeds up a little, or finishes the sentence and
      // then writes. So the board fits each sentence's drawing into that sentence (one steady speed for all of it, up to
      // pen.faster), and the voice pauses only at a sentence end (। . ? !), only if that sentence's drawing still has
      // real work left (more than pen.slack), and only until it's done. Nothing here knows about any one lesson.
      var pen = this.pen,
        vp = LC.voicePace(o.say || o.caption, dur, pen);
      var ends = T.words
        .filter(function (w) {
          return LC.sentEnd(w.w);
        })
        .map(function (w) {
          return w.e;
        });
      if (!ends.length || ends[ends.length - 1] < dur - 400) ends.push(dur);
      var endOf = function (t) {
        for (var k = 0; k < ends.length; k++) if (ends[k] >= t) return ends[k];
        return dur;
      };
      // When a job may start: `lead` early, but never before the first word of the sentence its own word is in. A step planned for the
      // first word of a sentence (the one that gives its reason) was pulled back by the lead into the sentence before, so a result appeared
      // while he was still saying something else (Q79 pilot review, 2026-11-10). Never later than its own word.
      var starts = act.sents.map(function (x) {
        return x.s;
      });
      var startOf = function (j) {
        var from = j.t - (j.lead || 0);
        for (var k = starts.length - 1; k >= 0; k--)
          if (starts[k] <= j.t + 1) {
            from = Math.max(from, starts[k]);
            break;
          } // + 1: a word time read back as a float
        return Math.min(from, j.t);
      };
      // pointing (a laser, an auto-point) is never worth stopping the voice for: it may overlap a little or be skipped
      // when late (maxLate), so only real drawing counts (a wrong answer's line was held 1.5 s for two laser points)
      var points = function (j) {
        return j.kind === 'point' || j.maxLate != null || j.soft;
      }; // soft: his hand's pointing moves (P.handsFor)
      var workTill = function (b) {
        // pen time still owed to drawing tied to words before b
        // only work that could already have started: a job due after this moment waits for the voice to reach its word, so counting it
        // as owed made the voice wait for the job and the job for the voice, and the lesson stopped (a mark held back until its ink was
        // written could fall in a sentence's last instant, 2026-11-10). The voice never waits for what it hasn't reached. That holds for
        // the job in hand too: `busy` is taken off the queue before its word comes (pump waits for it), so it counts only once it has
        // started (`rec`) or its word is here; counted earlier, a hold froze now() and its word never came (audit, 2026-11-10).
        // "Could have started" is exactly pump's own test (startOf, reached by now()), with no slack: a hold freezes now(), so a job counted
        // 1 ms before pump would start it was owed but never begun, and the voice waited for it for good (a step planned on the first word
        // of the next sentence starts at that sentence's start, which is the moment a hold before it freezes; lesson-steps, 2026-11-10).
        // And while the job in hand still waits for its word, nothing queued behind it can begin either: the pen is waiting for the voice.
        // A step that itself waits for later words (`waits`: a point's, a mistake's or a ring's whole plan is one job that waits for its
        // word inside) is the same: its word comes only if the voice goes on. Counted, it held the voice at a sentence end before that word,
        // with a kept "Given:" row queued behind it on the question's line, and the lesson stopped there (2026-11-10).
        var at = now();
        var started = busy && (busy.rec || startOf(busy) <= at);
        if (busy && (!started || busy.waits)) return 0;
        var w =
          started && !points(busy) && busy.t <= b
            ? Math.max(0, busy.until == null ? busy.nat || 600 : busy.until - ck.t)
            : 0;
        queue.forEach(function (j) {
          if (j.t <= b && startOf(j) <= at && !points(j)) w += ((j.nat || 600) * vp) / pen.faster;
        });
        return w;
      };
      // Where the voice stopped and what it waited for, for Lesson5.holds (tools/visual_faults.js VOICE HELD, docs/reference/sentence-cuts.md): the word it
      // said last (`after`), the word it waited before (`before`), the clip time of the cut, and the job the pen was at.
      var holdInfo = function (b) {
        var k = -1;
        T.words.forEach(function (w, i) {
          if (w.e <= b + 1) k = i;
        });
        var j = busy || queue[0];
        return {
          beat: ACTS.indexOf(act),
          at: Math.round(b),
          after: k >= 0 ? T.words[k].w : '',
          before: T.words[k + 1] ? T.words[k + 1].w : '',
          job: j ? j.kind || (j.waits ? 'plan' : 'mark') : '',
          jobs: queue.length + (busy ? 1 : 0),
          say: String(o.say || '').slice(0, 60),
        };
      };
      ends.slice(0, -1).forEach(function (b) {
        // the last end is the line's end: the line already waits for the pen there
        ck.until(function () {
          return token !== self.run || now() >= b - 40;
        }).then(function () {
          if (token !== self.run || workTill(b) <= pen.slack) return;
          hold('pen');
          self._holdWhy = 'sentence end: ' + String(o.say || '').slice(0, 50);
          self._holdInfo = holdInfo(b);
          // and if the pen makes no progress for HOLD_STALL ms (something the hold should never have waited for), the voice goes on: a
          // hold is a pause to finish writing, never a stop
          var owed = workTill(b),
            since = ck.t;
          ck.until(function () {
            if (token !== self.run) return true;
            var w = workTill(b);
            if (w <= pen.slack) return true;
            if (Math.abs(w - owed) > 1) {
              owed = w;
              since = ck.t;
              return false;
            } // any change is the pen at work
            if (ck.t - since < HOLD_STALL) return false;
            console.warn(
              'pen: no progress for ' + HOLD_STALL + ' ms at a sentence end, the voice goes on',
              self._holdWhy,
              busy && busy.kind,
            );
            return true;
          }).then(function () {
            release('pen');
          });
        });
      });
      // ---- a slower speed: longer pauses, never a stretched voice ----
      // Below 1x the clip plays at its own rate (voiceRate) and the line's added time is spent as pauses at its breaks, where a teacher
      // breathes anyway (P.restPlan). The board's clock runs at the chosen speed meanwhile, so the pen writes slower and the words wait for
      // it at those same breaks. A pause that falls on a pen hold is added to it (counted only while the pen is not holding). The speed is
      // read as each break comes, so a change mid-line counts from the next break; no voice (lost) needs none: its time is the clock's.
      // The same break points carry the quiet between two sentences of one clip (`br`: what the clip's own pause there lacks of
      // pauseSpec.sentence, so a voice that already pauses is not stretched) at any speed, a slower speed's share (`w`) on top.
      var rests = c
          ? restPlan(T, dur, this.cfg.slowRest, pausing && shaped ? LC.pauseWant(pauseSpec, 'sentence', 0) : 0)
          : null,
        restMs = function (r) {
          var sp = ck.speed,
            R = self.cfg.slowRest || {};
          return (sp > 0 && sp < 1 ? Math.min(R.maxMs || Infinity, (dur * (1 - sp) * r.w) / rests.W) : 0) + (r.br || 0);
        };
      if (rests)
        rests.mid.forEach(function (r) {
          ck.until(function () {
            return token !== self.run || lost || now() >= r.at;
          }).then(function () {
            var ms = restMs(r);
            if (token !== self.run || lost || c.a.ended || !(ms > 40)) return;
            hold('rest');
            RESTS.push({
              say: String(o.say || '').slice(0, 60),
              word: r.word,
              kind: r.kind,
              at: Math.round(r.at),
              ms: Math.round(ms),
              speed: ck.speed,
            });
            act.breaks.push({
              at: Math.round(r.at),
              ms: Math.round(ms),
              br: Math.round(r.br || 0),
              gap: Math.round(r.gap || 0),
            });
            // counted only while the pen is not holding the voice too: the pause is added to a wait for the pen, never hidden in it (the
            // pen's wait is the same share of the lesson at any speed, so only the two added make the lesson 1/speed as long)
            var spent = 0,
              last = ck.t;
            ck.until(function () {
              if (!holders.pen) spent += ck.t - last;
              last = ck.t;
              return token !== self.run || spent >= ms;
            }).then(function () {
              release('rest');
            });
          });
        });
      var penStarted = false;
      var pump = function () {
        if (busy) return;
        if (token !== self.run) {
          queue.forEach(function (j) {
            j.res();
          });
          queue = [];
          release();
          return idleRes();
        }
        if (!queue.length) return idleRes();
        var job = (busy = queue.shift());
        // a teacher starts writing as the phrase begins, a little before its key word, when the hand is free: text and
        // diagram parts may start `lead` early, so the pen uses the moments he is only talking and rarely falls behind
        // a start already reached begins now, not on the next frame: a sentence start is never 0, so every job waited a frame for a time
        // long past, and at test speed the pen fell a frame behind per piece (a replaced part's eraser still fading at the next line)
        var from = startOf(job);
        (from <= now() ? Promise.resolve() : ctx.waitFor(from))
          .then(function () {
            if (token !== self.run) return;
            if (job.maxLate != null && now() > job.t + job.maxLate) return; // pointing well after the word misleads: skip it
            // A move of his hand the lesson asks for (`soft`, P.handsFor) has no maxLate: skipped for being late, the student never saw it (12
            // dropped in seven lessons, hands audit 2026-11-12). It is kept on time instead (ctx.room shortens what is ahead of it) and, when
            // late all the same, drawn at its quickest (P.handFit), so it is late (detector LATE) but never lost.
            LATE.push(now() - job.t); // how far behind (+) or ahead (-) of its word each thing appears (Lesson5.late)
            job.rec = { k: job.kind || (job.waits ? 'plan' : 'mark'), s: now() };
            act.jobs.push(job.rec);
            return job.fn(); // it says how long it will take (ctx.will / ctx.pace)
            // A job's end never ends a hold: only the sentence-end loop does (its own test: the sentence's work done, or HOLD_STALL). Released
            // here, the voice went into the next sentence as soon as the first of two or three owed parts was written, and the rest of the
            // sentence's line was written under the next sentence (audit 2026-11-10, finding 2).
          })
          .then(
            function (v) {
              if (job.rec) job.rec.e = now();
              busy = null;
              job.res(v);
              pump();
            },
            function (e) {
              busy = null;
              job.rej(e);
              pump();
            },
          );
      };
      // How long a step on the pen may take: its natural time, or up to pen.faster times quicker when the next thing's
      // word is close (a teacher writes a little faster while talking); never squeezed beyond that, the voice holds
      // instead. Declares the time, so a hold can end as the pen is about to finish.
      ctx.pace = function (natural) {
        natural *= vp; // this line's own voice pace: calmer writing under a slow voice, brisker under a quick one
        // one steady speed for the rest of this sentence's drawing: all of it should fit before the sentence ends
        var t = busy ? busy.t : now(),
          b = endOf(t),
          work = natural;
        queue.forEach(function (j) {
          if (j.t <= b) work += (j.nat || 600) * vp;
        });
        var room = b - now(),
          f = room > 0 ? Math.min(pen.faster, Math.max(1, work / room)) : pen.faster;
        return ctx.will(natural / f);
      };
      ctx.will = function (ms) {
        if (busy) busy.until = ck.t + ms;
        return ms;
      };
      // How long the job in hand may take so that no move of his hand waiting behind it starts later than its limit (`limit`, P.handsFor). The jobs between are counted at their least (a hand move's `floor`, any other its natural time). Two traces on one
      // word ("plates") were 2.1 s each, so the second began past its limit and was dropped (hands audit 2026-11-12). Infinity: nothing is
      // waiting on it, so the job keeps its natural time and the moment plays exactly as before.
      ctx.room = function () {
        if (!busy) return Infinity;
        var at = now(),
          cur = 0,
          room = Infinity;
        for (var i = 0; i < queue.length; i++) {
          var j = queue[i],
            lim = j.limit; // his hand's moves only: an automatic laser may still be skipped as before
          if (startOf(j) > at + cur + (room === Infinity ? 4000 : room)) break; // its word is still to come after this one ends: not held by it
          if (lim != null) room = Math.min(room, j.t + lim - at - cur);
          cur += j.floor != null ? j.floor : j.nat || 600;
        }
        return Math.max(0, room);
      };
      // o: {maxLate} skips it if it can only start that long after its word; {waits} for a step that itself waits for
      // later words (the voice is never held while it does, or the two would wait for each other)
      // One job that goes wrong (a malformed diagram item, a ref with nothing at it, a part with no ink) is logged and skipped, whatever kind it
      // is: thrown, it rejected the whole line and the run stopped there, silently, with the mode still "talking" (audit 2026-11-10, finding 4).
      // Only his hand's moves had this guard; it belongs to the pen, so every job has it. ABORT (a newer run) still ends the line.
      var guarded = function (fn, kind) {
        var skip = function (e) {
          if (e === ABORT) throw e;
          console.error('pen: a ' + (kind || 'drawing') + ' that failed is skipped, the line goes on', e);
        };
        return function () {
          try {
            return Promise.resolve(fn()).catch(skip);
          } catch (e) {
            skip(e);
          }
        };
      };
      ctx.pen = function (t, fn, opt) {
        t = t == null ? lastT : Math.max(0, t);
        lastT = t;
        fn = guarded(fn, opt && opt.kind);
        return new Promise(function (res, rej) {
          var job = Object.assign({ t: t, fn: fn, res: res, rej: rej }, opt || {}),
            k = 0;
          while (k < queue.length && queue[k].t <= t) k++; // in word order; equal times keep the order they came in
          queue.splice(k, 0, job);
          // a job queued after the pen has gone idle (his hand's moves of a point line, queued once the reading is over) starts it again:
          // the pump stopped at an empty queue and nothing else wakes it, so the line waited for ever (2026-11-13)
          if (penStarted && !busy) Promise.resolve().then(pump);
        });
      };
      ctx.sentEnd = endOf;
      ctx.here = o.writing ? o.writing.box : null;
      ctx.line = o.writing || null; // his hand's marks fade when their sentence ends (ADR 0046)
      // the line's words as said (raw word, its start and end in the line's time) and where the word that starts at t ends: what an underline on the
      // question needs to end at its last word, not at the end of the sentence it stands in (P.qReadEnd, P.qList)
      ctx.words = T.words;
      ctx.wordEnd = function (t) {
        var W = T.words;
        for (var i = 0; i < W.length; i++) if (W[i].s >= t - 1) return W[i].e;
        return dur;
      };
      // Where `near: "here"` (or no `near`) puts a note of his hand on a line that writes nothing (playerfix 2026-11-18, catalogue §5 item 1:
      // a tap reply's or a mistake line's rough note was never drawn, because "here" was only ever the line being written, so its strike found
      // nothing): the line the beat is about (`o.here`: the asked line, the line a mistake is about), else the last line written on the board.
      // Only where a note is placed: ctx.here keeps its meaning (the line being written) for the camera and everything else.
      ctx.hereNear = function () {
        return ctx.here || (typeof o.here === 'function' ? o.here() : o.here) || self.lastRowBox();
      };
      // is the next thing on the pen a move of his hand on the picture, due within ms? (P.hand keeps the camera there for it)
      ctx.nextOnPic = function (ms) {
        var j = queue[0];
        return !!(j && j.pic && startOf(j) - now() < ms);
      };
      // and the line's own parts (a tracked plan, its lasers, its hands) the same way when they throw outside a pen job
      var part = function (f, kind) {
        return guarded(f, kind)();
      };
      var work = Promise.all([
        !o.plan
          ? null
          : o.track
            ? part(function () {
                return o.plan(ctx);
              }, 'plan')
            : ctx.pen(
                0,
                function () {
                  return o.plan(ctx);
                },
                { waits: true },
              ),
        o.lasers
          ? part(function () {
              return self.lasersFor(ctx, o.lasers, token);
            }, 'laser')
          : null,
        o.hands && !o.asking
          ? part(function () {
              return self.handsFor(ctx, o.hands, token);
            }, 'hand')
          : null,
      ]);
      this.picVisits(ctx, T, o, act.sents, token, act.points); // a sentence that uses the picture shows it (round 3)
      Promise.resolve().then(function () {
        penStarted = true;
        pump();
      }); // once every part of this line has queued its things
      // A jump's target sentence (ffAt): the fast-play ends at its first word, and the clip takes over from the word he has reached, so the board
      // and the voice go on together from there. A clip that can't load leaves the line on its timed captions, as a lost clip does.
      if (ffAt)
        ck.until(function () {
          return token !== self.run || (now() >= ffAt && !isHeld);
        }).then(function () {
          if (token !== self.run) return;
          self.ffStop();
          self._seekT = null;
          if (!o.src || !lost) return;
          var nc = self.clip(o.src, ck, true);
          var go = function () {
            if (token !== self.run || !lost || c) return;
            var v = now();
            if (!(v < dur - 250)) {
              self.dropClip(nc);
              return;
            } // at its last word: the line ends on its captions
            try {
              nc.a.currentTime = v / 1000;
            } catch (e) {
              self.dropClip(nc);
              return;
            }
            c = nc;
            lost = false;
            held = 0;
            c.a.addEventListener('ended', function () {
              if (endedAt == null) endedAt = ck.t;
            });
            var off = function () {
              // lost after all: back to the board clock from the word it had reached
              if (lost || c.a.ended) return;
              var w = Math.max(0, Math.min(c.a.currentTime * 1000 || 0, dur));
              lost = true;
              t0 = ck.t - w;
              held = 0;
              if (isHeld) holdAt = ck.t;
              c.a.__held = false;
              c.a.pause();
              if (self.audio === c.a) self.audio = null;
            };
            c.a.addEventListener('error', off);
            c.a.addEventListener('gs-refused', off);
            if (isHeld) {
              c.a.__held = true;
              holdAt = null;
            } else {
              c.a.__held = false;
              if (!ck.paused && !self.modal.hidden) c.a.play().catch(refusedBy(c.a));
            }
          };
          if (nc.a.readyState >= 1) go();
          else {
            nc.a.addEventListener('loadedmetadata', go, { once: true });
            nc.a.addEventListener(
              'error',
              function () {
                self.dropClip(nc);
              },
              { once: true },
            );
          }
        });
      var byClock = function () {
        return ck.until(function () {
          return now() >= dur || token !== self.run;
        });
      };
      await Promise.all([
        c
          ? Promise.race([c.done, lostP]).then(function () {
              if (!lost && c.a.error) fail();
              if (lost) return byClock();
            })
          : byClock(),
        work,
        idleP,
      ]);
      release();
      this.live(token);
      // the line's end pause at a slower speed, after the pen is done (added to its wait, as a mid-line pause is)
      if (rests && !lost && endedAt != null) {
        var endMs = restMs({ w: rests.end, br: 0 });
        if (endMs > 40) {
          RESTS.push({
            say: String(o.say || '').slice(0, 60),
            word: T.words.length ? T.words[T.words.length - 1].w : '',
            kind: 'end',
            at: Math.round(dur),
            ms: Math.round(endMs),
            speed: ck.speed,
          });
          await ck.wait(endMs);
          this.live(token);
        }
      }
      await ck.wait(160);
      // The line is done: the quiet its place asks for (LC.pauseKind, guides/language.json `pauses`) is counted from where his voice stopped (what
      // is already quiet, the clip's own tail and the 160 ms above, is part of it). It is waited out at the start of the next line's beat (above),
      // so the camera and the next row's set-up happen inside it; his hand's marks and anything keyed to the lesson's clock go on meanwhile.
      // Like a pen hold it stands outside the steps bar's time (the bar counts the clips).
      var tail = shaped && T.words.length ? Math.max(0, Math.min(1500, dur - T.words[T.words.length - 1].e)) : 0;
      // The ink first: whatever this line drew, wrote or pointed at is finished (the pen's own queue already ran dry; a stroke still on its way,
      // a laser's trace, an eraser, is waited for here, at most INK_WAIT), and `afterInk` of quiet follows its last stroke: the next line never
      // starts over moving ink, and a student gets a breath to look at what was just written.
      var drew = act.jobs.some(function (j) {
          return j.k !== 'point';
        }),
        inkEnd = null;
      if (pausing && !lost && !o.clock && (this._ink | 0) > 0) {
        await Promise.race([
          ck.until(function () {
            return token !== self.run || !(self._ink > 0);
          }),
          ck.wait(INK_WAIT),
        ]);
        this.live(token);
      }
      if (pausing && !o.clock && (drew || (this._ink | 0) > 0))
        inkEnd = (this._ink | 0) > 0 ? ck.t : Math.min(ck.t, this._inkClk || ck.t);
      var want = pausing && !lost && !o.clock ? LC.pauseWant(pauseSpec, o.after || 'reply', dur) : 0,
        said = (endedAt != null ? endedAt : ck.t) - tail;
      if (inkEnd != null && +pauseSpec.afterInk > 0 && inkEnd + pauseSpec.afterInk > said + want) {
        want = inkEnd + pauseSpec.afterInk - said;
        act.inkWait = Math.round(inkEnd - said);
      }
      act.te = endedAt;
      act.tp = tPlay;
      act.tail = Math.round(tail);
      act.want = Math.round(want);
      if (want > 0 && said + want > ck.t + 40 && token === this.run) this._quiet = { run: token, until: said + want };
      act.t1 = ck.t;
    };
    // Where a slower speed's pauses go in a spoken line, and their shares (cfg.slowRest; used by beat): after each word that ends a sentence
    // (. ? ! ।) or a phrase (, ; :), 40 ms before its word's end as a pen hold is (the analysed word ends where the clip's silence begins),
    // and the line's end. Words from the line's own timing (analyse puts each break on a real pause in the clip). {mid: [{at, w, kind, word}],
    // end: weight, W: all weights}. Pure, so a test can read it (Lesson5.restPlan).
    P.restPlan = function (T, dur) {
      return restPlan(T, dur, this.cfg.slowRest);
    };
    // B (optional): the silence wanted after a sentence of the clip (pauseSpec.sentence); each sentence break then also carries `br`, what the
    // clip's own pause there (`gap`, from the word times read off the clip) lacks of it, and is a break even when no slower speed asks for one.
    function restPlan(T, dur, R, B) {
      R = R || {};
      var mid = [],
        W = 0,
        ws = (T && T.words) || [];
      ws.forEach(function (w, i) {
        if (i === ws.length - 1) return;
        var kind = LC.sentEnd(w.w) ? 'sent' : /[,;:]["')]*$/.test(w.w) ? 'comma' : null,
          wt = kind ? +R[kind] || 0 : 0;
        var gap = Math.max(0, ws[i + 1].s - w.e),
          br = kind === 'sent' && B > 0 ? LC.pauseExtra(B, gap) : 0;
        if (!(wt > 0 || br > 0) || w.e >= dur - 300) return;
        mid.push({ at: Math.max(0, w.e - 40), w: wt, br: br, gap: gap, kind: kind, word: w.w });
        W += wt;
      });
      var end = +R.end || 0;
      W += end;
      if (!(W > 0)) {
        end = 1;
        W = 1;
      } // no weights at all: the whole added time at the line's end
      return { mid: mid, end: end, W: W };
    }
    // The other language's words for a line of this lesson (the two share one skeleton, ADR 0015): read by walking both together, as
    // noteWhys finds its English twin. Only the English twin is loaded with a Hinglish lesson; an English lesson has none (null).
    P.twinSay = function (say) {
      var other = this.lesson && this.lesson.englishTwin;
      if (!say || !other || other === this.lesson) return null;
      if (!this._twinSays || this._twinSays.lesson !== this.lesson) {
        var map = {};
        (function pair(a, b) {
          if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return;
          if (typeof a.say === 'string' && typeof b.say === 'string' && map[a.say] == null) map[a.say] = b.say;
          Object.keys(a).forEach(function (k) {
            pair(a[k], b[k]);
          });
        })(this.lesson, other);
        this._twinSays = { lesson: this.lesson, map: map };
      }
      return this._twinSays.map[say] || null;
    };
    P.mark = function (kind, box, o) {
      return this.board.draw(this.board.mark(kind, box, o), kind === 'highlight' ? 650 : 420);
    };

    // ---------- the lesson ----------
    P.start = async function () {
      // the full solution, from the top, on its own board
      this.leaveRoute();
      this.showRoute(this.routeList()[0]);
      this.an.viewed(false);
      var token = this.reset();
      this.setMode('talking');
      try {
        await this.playOut(token, 0);
      } catch (e) {
        this.failed(e, token);
      }
    };
    // Whichever solution is on the board, to its end: a way ends on its answer, the full solution on its takeaway
    P.playOut = async function (token, from) {
      if (this._ffWant) {
        var want = this._ffWant;
        this._ffWant = null;
        this._seekRun = token;
        this.ffStart(token, want, from);
      } // a jump forward (P.seekTo)
      await this.runFrom(token, from);
      if (this.route.way) return this.wayEnd(token);
      await this.ending(token);
      if (token === this.run) this.finished();
    };
    // Back to a clean board and a fresh lesson state; returns the new run token
    P.reset = function () {
      this.rvEnd(false);
      this.ffStop(!!this._ffWant); // a jump's fast-play and a going-back belong to the run they started (P.seekTo)
      this.stopSayStep();
      this.clearStopped();
      this._fbT0 = Date.now(); // a play from the top: js/feedback.js keys its record and time spent on it (ADR 0058)
      this._fbSession = Date.now().toString(36) + Math.random().toString(36).slice(2, 7); // the play's id: its rating and every flag of it carry it (ADR 0077)
      var token = ++this.run;
      if (this.route) this.route.state = 'live';
      if (this.audio) this.audio.pause();
      this.trayShow(null);
      this.endTap(true);
      if (this.S)
        this.S.annos.forEach(function (a) {
          a.remove();
        });
      this._inkGen = (this._inkGen || 0) + 1;
      this._ink = 0; // drawings from the last run no longer count
      this._readingRows = null; // no point line is reading now (the item sets it again)
      this.focus(null);
      this._asking = null;
      this.hideChip();
      this._listed = {};
      this.ciClose('gone', true);
      this.ciEngaged(); // a check-in up goes with the run; a new play starts its stretch afresh
      this.clearHands();
      this.board.clear();
      this.teacherView = null;
      this._last = null;
      this.bandHide(true); // a phone's picture band (P.bandShow) goes with the run
      this.fitShape();
      this.board.setView(this.startView());
      this.clock.paused = false;
      if (this.ctx && this.ctx.onReset) this.ctx.onReset();
      this.S = {
        y: Y0,
        lines: {},
        mol: null,
        molBox: null,
        zone: null,
        diag: null,
        note: null,
        cps: [],
        annos: [],
        rows: [],
        idx: 0,
        things: [],
        dlabels: [],
        tries: {},
      };
      this.notesShown(true); // the notes card from the first second, holding what is written so far (owner 2026-11-22, ADR 0077)
      this.questionThings();
      this.listPaths();
      this.warm();
      return token;
    };
    // ---------- the voice ahead of him (audit 2026-11-11, A1) ----------
    // The clips this student will hear, fetched one after another in the order he says them, so the voice never waits on the network
    // when their lines come. It used to fetch every clip in the lesson's manifest (Q52: 53 clips, 5 MB, in four seconds), including
    // the openings for attempts that aren't theirs, the mistake lines for options they didn't mark and the replies to taps they may never
    // make. Now: their own route (P.pathSays) in order, then the first line of each other solution (a tab or the end card can start one
    // at any moment). The rest is warmed when it becomes possible, before it can play: an ask's hint and the reactions a tap draws when
    // he starts asking it (P.warmAsk), the reply to a wrong pick at that tap, while his "No" is said (P.warmMissed), a help card's first
    // line when its "?" appears on the board and its other lines when it opens (P.warmSide). A clip that is not warm still plays: from the network, as before.
    // clips are fetched WARM_AHEAD lines ahead of the one being said (1 on a slow or data-saving connection)
    var WARM_AHEAD = 3;
    var FAR_EXTRA = 5;
    function warmAhead() {
      var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      return c && (c.saveData || /^(slow-)?2g$/.test(c.effectiveType || '')) ? 1 : WARM_AHEAD;
    }
    P.warm = function () {
      var self = this,
        r = this.route || this.routeList()[0],
        list = this.srcsOf(this.pathSays(r)),
        firsts = [],
        at = {};
      this.routeList().forEach(function (w) {
        if (w !== r) firsts = firsts.concat(self.srcsOf(self.pathSays(w).slice(0, 1)));
      });
      list.forEach(function (s, i) {
        if (!(s in at)) at[s] = i;
      });
      this._warm = { lang: this.lang, route: r, list: list, at: at, pos: 0, next: 0, firsts: firsts };
      this.warmOn();
    };
    P.warmOn = function () {
      var w = this._warm,
        n = warmAhead();
      if (!w || w.lang !== this.lang) return;
      while (w.next < w.list.length && w.next <= w.pos + n) decode(w.list[w.next++]);
      if (w.firsts && n > 1) {
        w.firsts.forEach(function (s) {
          decode(s);
        });
        w.firsts = null;
      }
      this.warmFar();
    };
    P.warmFar = function () {
      var w = this._warm,
        n = warmAhead();
      if (!w || w.lang !== this.lang || w.far || n < 2 || this.mode !== 'talking' || this._intro) return;
      var self = this,
        near = Math.min(w.list.length - 1, w.pos + n),
        last = Math.min(w.list.length - 1, near + FAR_EXTRA),
        i;
      for (i = w.pos; i <= near; i++) if (!held[w.list[i]]) return;
      w.bad = w.bad || {};
      for (i = near + 1; i <= last; i++) {
        var s = w.list[i];
        if (held[s] || fetching[s] || w.bad[s]) continue;
        w.far = true;
        clipBlob(s).then(
          function () {
            w.far = false;
            self.warmFar();
          },
          function () {
            w.bad[s] = true;
            w.far = false;
          },
        );
        return;
      }
    };
    P.warmItem = function (r, idx) {
      var say = r && this.itemSays(r.items[idx])[0],
        src = say ? this.src(say) : null;
      if (!src) return;
      this.warmTo(src);
      decode(src, true);
    };
    P.warmTo = function (src) {
      var w = this._warm,
        r = this.route || this.routeList()[0];
      if (!w || w.lang !== this.lang || w.route !== r) {
        this.warm();
        w = this._warm;
      }
      if (!(src in w.at)) return;
      w.pos = w.next = w.at[src];
      this.warmOn();
    };
    // What a route says, in order, for THIS student: their own opening (P.caseFor) and mistake lines (P.mistakeFor), every line and ask,
    // each ask's right-answer reply (whole, and without its opening "Yes," that a reaction replaces: P.ask plays whichever is recorded),
    // and for the full solution its key points (P.ending)
    P.pathSays = function (r) {
      var self = this,
        out = [],
        L = this.lesson;
      var add = function (x) {
        if (x && x.say) out.push(x.say);
      };
      (function walk(items) {
        (items || []).forEach(function (it) {
          if (it.type === 'branch') return walk(self.caseFor(it));
          if (it.type === 'mistake' && !self.mistakeFor(it.when)) return;
          add(it);
          if (it.type === 'ask' && it.right) {
            add(it.right);
            var cut = LC.splitVerdict(it.right.say, it.right.caption);
            if (cut.cut && cut.say) out.push(cut.say);
          }
        });
      })(r.items);
      if (!r.way)
        ['remember', 'advice'].forEach(function (k) {
          add(L[k]);
        });
      return out;
    };
    P.srcsOf = function (says) {
      // the recorded clips of these lines, each once (a line not recorded yet has none)
      var self = this,
        seen = {};
      return says
        .map(function (s) {
          return self.src(s);
        })
        .filter(function (s) {
          return s && !seen[s] && (seen[s] = 1);
        });
    };
    P.warmSays = function (says) {
      this.srcsOf(says).forEach(function (s) {
        decode(s);
      });
    };
    // An ask, as he starts asking it: what a tap plays at once. The reactions this tap can draw (P.react picks them with this ask's own
    // random number, so the ones warmed are the ones he says) and the hint (its button plays it straight away).
    P.warmAsk = function (it) {
      this._reactR = Math.random();
      this.warmSays(
        (it.hint && it.hint.say ? [it.hint.say] : []).concat(
          this.reactSays(true, ['streak', 'quick', 'thought', 'first']),
          this.reactSays(false, [this.lastMissed(it.id) ? 'gentle' : 'first']),
        ),
      );
    };
    // A wrong tap: the reply to THIS pick (whole, and without its closing "so think again" that a retry line replaces), the lesson's own
    // try-again and reveal lines, the help card this pick opens by itself, and what the next tap or his reveal can draw. They play after
    // his "No, that's not it" (already warm), so they are fetched while he says it.
    P.warmMissed = function (it, pick) {
      var self = this,
        G = this.lesson.generic || {},
        says = [],
        w = it.wrong && it.wrong[String(pick)];
      if (w) {
        says.push(w.say);
        var c = LC.splitClosing(w.say, w.caption);
        if (c.cut) says.push(c.say);
      }
      [G.tryAgain, G.reveal].forEach(function (x) {
        if (x && x.say) says.push(x.say);
      });
      var concept = this.extra.concepts && this.extra.concepts[it.id] && this.extra.concepts[it.id][String(pick)],
        sd = concept && this.sideById(concept);
      if (sd) says = says.concat(this.sideSays(sd).slice(0, 1));
      this.warmSays(
        says.concat(
          this.reactSays(true, ['recovered', 'last', 'first']),
          this.reactSays(false, ['again', 'gentle', 'retry']),
        ),
      );
    };
    P.reactSays = function (right, kinds) {
      // the phrase P.react would pick for each kind, as things stand
      var self = this;
      return kinds
        .map(function (k) {
          var r = self.react(right, { kinds: [k] }, true, true);
          return r && r.say;
        })
        .filter(Boolean);
    };
    P.sideSays = function (sd) {
      var lang = this.lang;
      return (sd.steps || [])
        .map(function (st) {
          return (st.say && (st.say[lang] || st.say.en)) || '';
        })
        .filter(Boolean);
    };
    // A help card: its first line as soon as it can be opened (its "?" on the board), the rest when it is opened
    P.warmSide = function (sd, all) {
      var says = this.sideSays(sd);
      this.warmSays(
        all ? says.concat(LC.PHRASES.back ? [LC.PHRASES.back[this.lang] || LC.PHRASES.back.en] : []) : says.slice(0, 1),
      );
    };
    P.everything = function () {
      var B = this.board.bounds;
      return { x: B.x0 + 40, y: B.y0 + 40, w: B.x1 - B.x0 - 80, h: B.y1 - B.y0 - 80 };
    };
    P.counts = function () {
      var b = this.board;
      return [b.under, b.notes, b.ink, b.over].map(function (g) {
        return g.childNodes.length;
      });
    };
    P.runFrom = async function (token, from) {
      var list = this.route.items,
        S = this.S;
      for (var i = from; i < list.length; i++) {
        this.live(token);
        this._tb = { S: S, idx: i, before: 0, cur: null }; // how far this item has been said (P.beat; the steps bar's time, P.tNow)
        this.readingFold(i); // the question open through his reading of it, folded after (the column)
        if (i === from) {
          this.flagOn();
          if (!this.anyDone() || (GD && GD.mode() === 'qis')) this.stdData();
        } // the play has begun: the flag may be offered (js/feedback.js fetched once, P.flagsReady), and the standard notes fetched (P.stdData)
        this.ffAt(token, i);
        S.cps[i] = {
          y: S.y,
          pb: S.prevBottom,
          pt: S.prevTall,
          lines: Object.assign({}, S.lines),
          mol: S.mol,
          molBox: S.molBox,
          zone: S.zone && Object.assign({}, S.zone),
          diag: S.diag,
          note: S.note,
          noteN: S.note ? S.note.n.layer.childNodes.length : 0,
          annos: S.annos.length,
          n: this.counts(),
          bounds: Object.assign({}, this.board.bounds),
          drawn: (S.drawn || []).length,
          pics: (S.pics || []).length,
          under: S.under,
          view: this.teacherView ? Object.assign({}, this.teacherView) : null,
          last: this._last,
        };
        S.idx = i;
        this.paintRoutes();
        this.syncRaise();
        await this.item(token, list[i], i);
        await this.checkinAfter(token, i); // at a step boundary only: "understood so far?" when it is due (P.checkin)
      }
    };
    // ---------- a small gap between steps (owner 2026-11-20) ----------
    // Steps written one under the other read as one block of maths. Before the first row of a new step the board leaves cfg.stepGap units
    // (about half a row): air, never a drawn line (a stroke on a maths board reads as a fraction bar or a minus). A step is a route item the
    // steps bar counts (P.isStepSeg: a written line, an ask, a drawing line, a reading point); everything one item writes stays together (its
    // line, its kept rows, an ask's filled answer and the reason under it), and a kept row of a spoken line that is not a step (a reason said
    // after a line) stays with the step above it. The Given/Find rows of the reading are one block (P.noteRow hangs them under one heading),
    // so no gap between two of them; the first row of working after them gets one. Decided from the board's own rows (S.rows), so a rewind
    // (rows cut back, S.y from the checkpoint taken before the item) lays out exactly as a straight play. role: the kept row's role (null for
    // a line). Returns the units added.
    P.stepGap = function (role) {
      var S = this.S,
        g = +this.cfg.stepGap || 0;
      if (!S || !(g > 0)) return 0;
      var rows = (S.rows || []).filter(function (r) {
          return r.box && !r.drawn;
        }),
        prev = rows[rows.length - 1];
      if (!prev || prev.idx === S.idx) return 0; // the board's first row, or another row of the same step
      var it = this.route && this.route.items[S.idx];
      if (!this.isStepSeg(it)) return 0;
      var reading = function (r) {
        return r === 'given' || r === 'find';
      };
      if (reading(role) && prev.kept && reading(prev.role)) return 0; // the reading's Given/Find block stays one block
      S.y += g;
      return g;
    };

    // ---------- the check-in: "understood so far?" (owner 2026-11-20) ----------
    // After a stretch of working with no tap, at the boundary after a written line (never mid-line), a small card in the tray's place asks
    // whether the student has followed so far. "Yes, go on" (or nothing: it goes on by itself after cfg.checkinAutoMs, a calm countdown on the
    // lesson clock, so Pause and a hidden tab stop it) carries on. "Something isn't clear": the steps written since the last check-in become
    // tappable on the board; a tap SELECTS one (another tap moves it), and only "Explain from here" (beside it, with the step's "Stuck on a
    // step?" card when it has one, and Cancel) takes the lesson back there by the player's own move to a point (P.seekTo: the board rebuilt
    // as a straight play, S26) and plays on. "Never mind, go on" is always there. It must never irritate: at most cfg.checkinMax a lesson,
    // cfg.checkinGapMs apart, never at a place already asked in this play (a replay through it does not ask again), never near an ask, a
    // mistake line, the reading, the answer line or the end, never straight after the student rewound, opened help or heard a step again
    // (P.ciEngaged starts the stretch again), and a lesson that asks every few steps never needs one. Its words on screen are English
    // (ADR 0039, guides/language.json `checkin`); what he says is a voiced line from `checkin.lines`, never the one heard last.
    P.ciOn = function () {
      if (CHECKIN === '0') return false;
      if (CHECKIN === '1') return true;
      return this.cfg.checkin !== false && !navigator.webdriver; // automation (the reviews, the evals) never sees it unless asked
    };
    P.ciEngaged = function () {
      this._ciRun = { n: 0, t0: this.clock ? this.clock.t : 0 };
    }; // the stretch with no tap starts again
    P.ciBook = function () {
      return this._ciBook || (this._ciBook = { n: 0, asked: {}, lastT: -Infinity });
    }; // per lesson (this player): how many, where, when
    P.ciWhere = function (i) {
      return Math.max(0, this.routeList().indexOf(this.route)) + ':' + i;
    };
    // After item i: count the stretch, then ask when it is due
    P.checkinAfter = async function (token, i) {
      var it = this.route.items[i],
        S = this.S;
      if (!it || token !== this.run || this.ffing(token)) return; // a jump's fast build plays steps nobody sees: they are no stretch
      if (!this._ciRun) this.ciEngaged();
      // a tap they got right on the first try: that part landed, the stretch begins again. One they missed first is no sign it landed, so
      // (cfg.checkinSkipRight) the stretch goes on through it; switched off, every tap starts it again
      if (it.type === 'ask') {
        if (this.cfg.checkinSkipRight === false || (S.tries && S.tries[it.id] === 0)) this.ciEngaged();
        return;
      }
      if (it.type === 'point' && !S.ciWorked) {
        this.ciEngaged();
        return;
      } // the reading is not the working (ask-rhythm's clock starts after it)
      if (it.type === 'write' || LC.sayDraws(it, this.extra)) {
        S.ciWorked = true;
        this._ciRun.n++;
      }
      if (it.type !== 'write') return;
      var why = this.ciDue(i),
        lv = this._ciLevel || 0; // lv: the rung of the guarantee this check-in needed (0: the ordinary rules)
      CHECKINS.push({
        qid: this.q.id,
        route: this.ciWhere(i),
        idx: i,
        id: it.id,
        asked: !why,
        why: why || (lv ? 'asked (relaxed ' + lv + ')' : 'asked'),
        relaxed: why ? 0 : lv,
        n: this._ciRun.n,
        ms: Math.round(this.clock.t - this._ciRun.t0),
      });
      if (why) return;
      var got = await this.checkin(token, i);
      if (token !== this.run || !got) return;
      if (got.asking) {
        await got.asking;
        if (token !== this.run) return;
      } // his question has ended (cut by the click, or said): its beat is over before any reply or step begins
      if (got.act === 'yes') await this.ciSay('yes', token);
      else if (got.act === 'explain' && got.row) {
        await this.ciSay('explain', token);
        if (token === this.run) this.seekTo(got.row.idx, 0); // a new run from that step: this one ends at its next live()
      } else if (got.act === 'side' && got.side) {
        this.ciEngaged();
        this.an.stuck(got.side, 'Check-in');
        // the card for that step, then on from here: `auto` comes back to where the lesson stands, never replaying the line just finished
        try {
          await this.detour(token, got.side, { auto: true, was: 'talking' });
        } catch (e) {
          if (e !== ABORT) throw e;
        }
      }
    };
    // Why there is no check-in after written line i (null: there is one). The ordinary rules first (ciJudge 0). A lesson with no check-in yet then
    // gets the guarantee (cfg.checkinFrom): the lowest rung R at which any line from here on could take one (ciLowest, the structure with the taps
    // assumed right), and this line when it passes at a rung up to R, and it is at or past the share of written steps checkinFrom (before that
    // only when no later line can). this._ciLevel = the rung used (0: the ordinary rules), logged in CHECKINS.
    P.ciDue = function (i) {
      this._ciLevel = 0;
      var why = this.ciJudge(i, 0),
        cfg = this.cfg;
      if (!why || why === 'off' || !(cfg.checkinFrom > 0) || this.ciBook().n > 0) return why;
      var list = this.route.items,
        ws = 0,
        k = 0;
      list.forEach(function (x, j) {
        if (x && x.type === 'write' && !x.reveal && !x.takeaway) {
          ws++;
          if (j <= i) k++;
        }
      });
      var R = this.ciLowest(i);
      if (!R) return why;
      for (var lv = 1; lv <= R; lv++) {
        var w = this.ciJudge(i, lv);
        if (w) {
          why = w;
          continue;
        }
        if (ws && k / ws >= cfg.checkinFrom) {
          this._ciLevel = lv;
          return null;
        }
        var later = this.ciLowest(i + 1); // an early line: only when no later one can at this rung or a lower one
        if (!later || later > lv) {
          this._ciLevel = lv;
          return null;
        }
        why = 'early: a later line can';
      }
      return why;
    };
    // The lowest rung (1-5) at which some written line j >= i could take a check-in, judged by the lesson's structure alone with every tap
    // answered right (the live guards in ciJudge then decide); 0: none can
    P.ciLowest = function (i) {
      var self = this,
        list = this.route.items,
        pn = [],
        n = 0,
        worked = false;
      list.forEach(function (x, j) {
        if (!x) {
          pn[j] = n;
          return;
        }
        if (x.type === 'ask') n = 0;
        else if (x.type === 'point' && !worked) n = 0;
        else if (x.type === 'write' || LC.sayDraws(x, self.extra)) {
          worked = true;
          n++;
        }
        pn[j] = n;
      });
      for (var lv = 1; lv <= 5; lv++)
        for (var j = Math.max(0, i); j < list.length; j++) {
          if (list[j] && list[j].type === 'write' && !this.ciJudge(j, lv, { n: pn[j] })) return lv;
        }
      return 0;
    };
    // lv: the rung of the guarantee (0: the ordinary rules); pred ({n}): the structure alone, for ciLowest (no live state, taps assumed right)
    P.ciJudge = function (i, lv, pred) {
      var self = this,
        S = this.S,
        list = this.route.items,
        it = list[i],
        cfg = this.cfg,
        run = this._ciRun || { n: 0, t0: 0 },
        book = this.ciBook(),
        ck = this.clock;
      if (!pred && !this.ciOn()) return 'off';
      if (!it || it.type !== 'write') return 'not a written line';
      if (it.reveal || it.takeaway) return 'the answer line or after';
      if (!pred) {
        if (
          this.mode !== 'talking' ||
          this._dc ||
          this._intro ||
          this._rv ||
          this._frozen ||
          this._sayingStep ||
          this.modal.hidden ||
          this.covered()
        )
          return 'busy';
        if (book.n >= cfg.checkinMax) return 'enough in this lesson';
        if (ck.t - book.lastT < cfg.checkinGapMs) return 'too soon after the last';
        if (book.asked[this.ciWhere(i)]) return 'asked here already';
      }
      if (
        !(
          (pred ? pred.n : run.n) >= (lv >= 5 ? 1 : lv >= 1 ? cfg.checkinMinSteps : cfg.checkinSteps) ||
          (!pred && ck.t - run.t0 >= cfg.checkinStretchMs)
        )
      )
        return 'no long stretch';
      var near = function (x) {
        return !!x && (x.type === 'ask' || x.type === 'mistake' || x.type === 'branch');
      };
      var hard = function (x) {
        return !!x && (x.type === 'mistake' || x.type === 'branch');
      }; // never relaxed: a mistake line or a branch beside it
      if (lv >= 3 ? hard(list[i - 1]) : near(list[i - 1])) return 'right after an ask or a mistake line';
      // The step before this line was a tap they got right on the first try (S.tries[id] === 0): that part landed, so no "clear so far?"
      // straight after it (the "Samajh aaya?" trial's skipIfRight, owner 2026-11-20). Looks back over the spoken lines since that step.
      // cfg.checkinSkipRight false: off.
      if (cfg.checkinSkipRight !== false && lv < 2) {
        for (var b = i - 1; b >= 0 && !this.isStepSeg(list[b]); b--) {}
        if (b >= 0 && list[b].type === 'ask' && (pred || (S.tries && S.tries[list[b].id] === 0)))
          return 'the tap before it landed (right first try)';
      }
      if (!list[i + 1]) return 'the end';
      if (lv >= 3 ? hard(list[i + 1]) : near(list[i + 1]) || list[i + 1].type === 'point')
        return 'right before an ask, a mistake line or the reading';
      var next = -1,
        rev = -1,
        later = 0;
      for (var j = i + 1; j < list.length; j++) {
        if (this.isStepSeg(list[j])) {
          later++;
          if (next < 0) next = j;
        }
        if (rev < 0 && list[j].reveal) rev = j;
      }
      if (next < 0) return 'the end';
      if (lv < 3 && (list[next].type === 'ask' || list[next].type === 'point'))
        return 'right before an ask or the reading';
      if (rev >= 0 && next === rev) return 'the last step before the answer';
      if (
        rev < 0 &&
        (list.slice(0, i).some(function (x) {
          return x.reveal;
        }) ||
          later < (lv >= 4 ? 1 : 2))
      )
        return 'near the end';
      if (!pred && !this.ciRows(S.ciLast == null ? -1 : S.ciLast, i).length) return 'nothing written to pick';
      return null;
    };
    // The steps written since the last check-in (items from+1..to), one entry a step: its rows' boxes and the ids that may have help. Written
    // rows only: a line that only drew on the picture is not a line to point at (on a phone its home is cut out while the band shows it).
    P.ciRows = function (from, to) {
      var S = this.S,
        list = this.route.items,
        by = {},
        out = [];
      (S.rows || []).forEach(function (r) {
        if (!r.box || r.drawn || !(r.box.w > 0) || r.idx <= from || r.idx > to || !S.cps[r.idx]) return;
        var it = list[r.idx];
        if (!it || it.type === 'branch') return;
        var e = by[r.idx];
        if (!e) {
          e = by[r.idx] = { idx: r.idx, box: null, ids: [], item: it };
          out.push(e);
        }
        e.box = rt.WB.union(e.box, r.box);
        if (r.id && e.ids.indexOf(r.id) < 0) e.ids.push(r.id);
      });
      return out.sort(function (a, b) {
        return a.idx - b.idx;
      });
    };
    // One check-in. Resolves {act}: yes | auto | never | explain (+row) | side (+side, row) | gone (closed under it)
    P.checkin = function (token, i) {
      var self = this,
        S = this.S,
        book = this.ciBook(),
        ck = this.clock,
        cfg = this.cfg;
      book.n++;
      book.asked[this.ciWhere(i)] = 1;
      book.lastT = ck.t;
      var from = S.ciLast == null ? -1 : S.ciLast;
      S.ciLast = i;
      this.ciEngaged();
      return new Promise(function (resolve) {
        var ci = (self._ci = {
          token: token,
          i: i,
          from: from,
          state: 'card',
          left: cfg.checkinAutoMs,
          idle: 0,
          sel: -1,
          rows: [],
          t: ck.t,
          said: false,
          resolve: resolve,
        });
        self.ciPaint(ci);
        // he asks it: the countdown starts once he has (a press before that counts at once)
        // (cancelled once the card is closed: a "Yes" before he has begun asking means he is not asked at all; one while he asks cuts it, P.ciClose)
        ci.asking = self.ciSay('ask', token, function () {
          return self._ci !== ci;
        });
        ci.asking.then(function () {
          ci.said = true;
          if (self._ci === ci) {
            self.ciCount(ci);
            self.ciClear(ci);
          }
        }); // (its words in the card: measured again)
        ci.tick = function (t) {
          if (self._ci !== ci) {
            ck.off(ci.tick);
            return;
          }
          if (token !== self.run) {
            self.ciClose('gone', true);
            return;
          } // a newer run (a jump, a switch) owns the screen
          var dt = Math.max(0, t - ci.t);
          ci.t = t;
          // a help card, going back (P.revisit), the notes page over the lesson or the lesson closed: the card waits, out of sight
          var away = !!(self._dc || self._rv || self.modal.hidden || self.covered());
          self.ui.dataset.ciAway = away ? '1' : '';
          if (away) return;
          // the card's size can change under it (its words come, the window turns): the last row is kept above it, a few times a second (as
          // P.clearTray), never against a student who moved the board
          if (
            ci.state === 'card' &&
            !self._studentView &&
            !self.board._glide &&
            performance.now() - (ci.cl || 0) > 300
          ) {
            ci.cl = performance.now();
            self.ciClear(ci);
          }
          if (ci.state === 'card' && ci.said && self.mode === 'talking' && cfg.checkinAutoMs > 0) {
            // no timer (0): it waits for a tap
            ci.left -= dt;
            self.ciCount(ci);
            if (ci.left <= 0) self.ciClose('auto');
          } else if (ci.state === 'choose' && ci.sel < 0) {
            ci.idle += dt;
            if (ci.idle >= cfg.checkinChooseMs) self.ciCard(ci); // nothing picked for a while: back to the card and its going on
          }
          if (ci.state === 'choose') self.ciPlace(ci);
        };
        ck.tickers.push(ci.tick);
      });
    };
    // Say one of his check-in lines (P.ciSay('ask'|'choose'|'explain'|'yes')): a voiced shared clip (REACT_CLIPS, like the reactions), else
    // caption-only until it is voiced. Never the line heard last (LC.pickCheckin).
    P.ciSay = function (kind, token, cancel) {
      var lang = this.lang,
        recent = [];
      try {
        recent = JSON.parse(store(CI_HEARD) || '[]');
      } catch (e) {
        recent = [];
      }
      var e = LC.pickCheckin(kind, lang, recent);
      if (!e || token !== this.run) return Promise.resolve();
      store(
        CI_HEARD,
        JSON.stringify(
          recent
            .filter(function (x) {
              return x !== e.en;
            })
            .concat([e.en])
            .slice(-8),
        ),
      );
      var say = LC.genderedLine(e, lang, this.teacherGender); // her own words for a female teacher (the `_female` twin), recorded so in her set
      return this.beat(token, {
        say: say,
        caption: lang === 'hi' ? e.en : '',
        src: this.src(say),
        noPoint: true,
        cancel: cancel,
      }).catch(function (er) {
        if (er !== ABORT) console.warn('check-in line', er);
      });
    };
    // The card in the tray's place: its state's words and buttons
    // React: the card, the tappable steps and the choice beside the one picked are ui/CheckIn.jsx (store this.win.ci); the engine keeps the
    // check-in itself, places the steps and the choice every frame (P.ciPlace), and marks the one picked (`on`, aria-pressed)
    P.ciPaint = function (ci) {
      var self = this;
      this._ciSeq = (this._ciSeq || 0) + 1;
      this.win.ci.set({
        card: {
          seq: this._ciSeq,
          state: ci.state,
          timed: this.cfg.checkinAutoMs > 0,
          yes: function () {
            self.ciClose('yes');
          },
          unclear: function () {
            self.ciChoose(ci);
          },
          never: function () {
            self.ciClose('never');
          },
        },
      });
      if (ci.state === 'card') this.ciCount(ci);
      this.ui.dataset.ci = ci.state;
      this.ciClear(ci);
    };
    // The countdown: a thin bar running down and the seconds left (reduced motion: the words alone, css)
    P.ciCount = function (ci) {
      var bar = this.$('.l5-ci .l5-ci-bar b');
      if (!(this.cfg.checkinAutoMs > 0)) return; // no timer: neither the bar nor "Going on in N s" (ui/CheckIn.jsx leaves the row out)
      var share = Math.max(0, Math.min(1, ci.left / this.cfg.checkinAutoMs)),
        s = Math.max(1, Math.ceil(ci.left / 1000));
      if (bar) bar.style.transform = 'scaleX(' + share.toFixed(3) + ')'; // every frame: the engine's, never a prop
      this.win.ci.set({ left: T('checkin', 'auto', { s: s }) }); // from the first moment, so the card never grows
    };
    // The last row written stays in sight above the card (the tray's rule, P.clearTray): the view moves down by the least that does it
    P.ciClear = function (ci) {
      var self = this,
        el = this.$('.l5-ci');
      requestAnimationFrame(function () {
        if (self._ci !== ci || ci.state !== 'card' || !el.offsetHeight || !self.board) return;
        var rows = self.S.rows.filter(function (r) {
            return r.box && !r.drawn;
          }),
          last = rows[rows.length - 1];
        var v = self.teacherView || self.board.view,
          m = self.toStage(v),
          b = last && self.stageBox(last.box, m);
        if (!b || !m) return;
        var over = b.y + b.h - (el.offsetTop - 12);
        if (over <= 0 || b.y - over / 1 < self.bandPx()) return; // clear already, or it would go under a phone's picture band
        var nv = { x: v.x, y: v.y + over / m.k, w: v.w, h: v.h };
        self.board.extend({ x: nv.x, y: nv.y, w: nv.w, h: nv.h });
        self.teacherView = nv;
        if (self.board._band && self.board._band.on) self.board._band.planned = nv; // a phone's band watch leaves this frame be (P.bandWatch re-plans only its own)
        self.board.glide(nv, 450);
      });
    };
    // "Something isn't clear": the steps since the last check-in become tappable, the board framed on them for the student (the lesson's
    // own frame is kept: going on glides back to it, P.setMode)
    P.ciChoose = function (ci) {
      if (this._ci !== ci) return;
      ci.rows = this.ciRows(ci.from, ci.i);
      if (!ci.rows.length) return this.ciClose('never');
      ci.state = 'choose';
      ci.idle = 0;
      ci.sel = -1;
      this.setMode('waiting'); // nothing plays; the student may move the board to find the line
      this.ciPaint(ci);
      var self = this;
      this.win.ci.set({
        lines: {
          seq: this._ciSeq,
          onPick: function (k) {
            self.ciSelect(ci, k === ci.sel ? -1 : k);
          },
          aria: ci.rows.map(function (r, k) {
            return T('checkin', 'lineAria', { title: LC.stepTitle(self.twinItem(r.item)) || String(k + 1) });
          }),
        },
      });
      ci.els = [].slice.call(this.$('.l5-ci-lines').children);
      // the lesson's own frame (its scale and its column), moved up or down only as far as brings the steps offered into view above the card;
      // more steps than it holds: the latest ones, and the student can move the board for the rest
      var u = ci.rows.reduce(function (a, r) {
        return rt.WB.union(a, r.box);
      }, null);
      this.ciShow(ci, u);
      this.ciPlace(ci);
      this.ciSay('choose', ci.token);
    };
    // The view at the lesson's scale, moved vertically by the least that shows `box` between the stage's top (or a phone's picture band) and
    // the card; a box taller than that shows its foot. The lesson's own frame (teacherView) is not changed: going on glides back to it.
    P.ciShow = function (ci, box) {
      var v = this.board.view,
        m = this.toStage(v),
        card = this.$('.l5-ci'),
        st = this.$('.l5-stage');
      if (!m || !box) return;
      var top = this.bandPx() + 12,
        foot = (card.offsetHeight ? card.offsetTop : st.clientHeight) - 14,
        b = this.stageBox(box, m),
        dy = 0;
      if (b.y < top) dy = (b.y - top) / m.k;
      if (b.y + b.h - dy * m.k > foot) dy = (b.y + b.h - foot) / m.k;
      if (Math.abs(dy) < 2) return;
      var nv = { x: v.x, y: v.y + dy, w: v.w, h: v.h };
      this.board.extend({ x: nv.x, y: nv.y, w: nv.w, h: nv.h });
      this.board.glide(nv, 420);
    };
    // Back to the card from picking (Esc with nothing picked, or nothing picked for cfg.checkinChooseMs): its countdown afresh
    P.ciCard = function (ci) {
      if (this._ci !== ci) return;
      this.ciLines(false);
      ci.state = 'card';
      ci.sel = -1;
      ci.left = this.cfg.checkinAutoMs;
      ci.said = true;
      if (this.mode === 'waiting') this.setMode('talking'); // the lesson's own frame again
      this.ciPaint(ci);
    };
    P.ciLines = function (on) {
      if (!on) this.win.ci.set({ lines: null, act: null });
    };
    // A tap on the board while picking: the step of the row under the finger, if it is one of the steps offered
    P.ciPickRow = function (row) {
      var ci = this._ci;
      if (!ci || ci.state !== 'choose') return;
      var k = row
        ? ci.rows
            .map(function (r) {
              return r.idx;
            })
            .indexOf(row.idx)
        : -1;
      if (k >= 0) this.ciSelect(ci, k);
    };
    // Select step k (-1: none). The choice is shown beside it: "Explain from here", its help card if it has one, "Cancel"
    P.ciSelect = function (ci, k) {
      var self = this,
        act = this.$('.l5-ci-act');
      if (this._ci !== ci || ci.state !== 'choose') return;
      ci.sel = k;
      ci.idle = 0;
      (ci.els || []).forEach(function (b, j) {
        b.classList.toggle('on', j === k);
        b.setAttribute('aria-pressed', String(j === k));
      });
      if (k < 0) {
        this.win.ci.set({ act: null });
        return;
      }
      var r = ci.rows[k],
        sd = null;
      r.ids.some(function (id) {
        sd = self.sidesFor(id)[0] || null;
        return !!sd;
      });
      this._ciActSeq = (this._ciActSeq || 0) + 1;
      this.win.ci.set({
        act: {
          seq: this._ciActSeq,
          side: sd ? plainMath(this.sideLabel(sd)) : null,
          go: function () {
            self.ciClose('explain', false, { row: r });
          },
          toSide: function () {
            self.ciClose('side', false, { row: r, side: sd });
          },
          cancel: function () {
            self.ciSelect(ci, -1);
            if (ci.els && ci.els[k]) ci.els[k].focus({ preventScroll: true });
          },
        },
      });
      this.ciShow(ci, r.box); // picked with the keys, or half off the stage: brought into view with its choice
      this.ciPlace(ci);
    };
    // The tappable steps over their rows, and the choice beside the one selected, for the view as it is now (every frame while picking)
    P.ciPlace = function (ci) {
      if (!ci.els || !this.board) return;
      var self = this,
        m = this.toStage(this.board.view),
        st = this.$('.l5-stage'),
        W = st.clientWidth,
        card = this.$('.l5-ci'),
        foot = card.offsetHeight ? card.offsetTop - 8 : st.clientHeight,
        top = this.bandPx();
      if (!m) return;
      ci.rows.forEach(function (r, k) {
        var b = self.stageBox({ x: r.box.x - 10, y: r.box.y - 6, w: r.box.w + 20, h: r.box.h + 12 }, m),
          el = ci.els[k];
        el.style.left = b.x.toFixed(1) + 'px';
        el.style.top = b.y.toFixed(1) + 'px';
        el.style.width = Math.max(44, b.w).toFixed(1) + 'px';
        el.style.height = Math.max(44, b.h).toFixed(1) + 'px';
        el.classList.toggle('away', b.y + b.h < top + 6 || b.y > foot - 6 || b.x > W || b.x + b.w < 0); // off the stage, under the card or a phone's picture band
        if (k === ci.sel) ci.selBox = b;
      });
      var act = this.$('.l5-ci-act');
      if (ci.sel < 0 || act.hidden || !ci.selBox) return;
      var b = ci.selBox,
        aw = act.offsetWidth,
        ah = act.offsetHeight;
      act.style.visibility = ci.els[ci.sel] && ci.els[ci.sel].classList.contains('away') ? 'hidden' : ''; // its line off the stage: the choice waits for it
      var x = Math.max(8, Math.min(W - aw - 8, b.x)),
        y = b.y + b.h + 6;
      if (y + ah > foot) y = Math.max(top + 4, b.y - ah - 6); // no room under it: above it
      act.style.left = x.toFixed(1) + 'px';
      act.style.top = y.toFixed(1) + 'px';
    };
    // The check-in's keys: on the card Enter = yes, Esc = go on; while picking the arrows move the selection, Enter = Explain from here,
    // Esc = cancel the selection, then back to the card. Keys another control uses (a menu, the speed menu, a field) stay theirs.
    P.ciKeys = function (e) {
      var ci = this._ci,
        k = e.key;
      if (!ci || this._dc || this._intro || e.altKey || e.ctrlKey || e.metaKey) return false;
      if (!this.$('.l5-menu').hidden || !this.$('.l5-coach').hidden) return false;
      if (this.settingsOpen()) return false;
      var tg = e.target && e.target.closest ? e.target : null,
        ours = tg && tg.closest('.l5-ci, .l5-ci-lines, .l5-ci-act');
      var other = tg && !ours && /^(BUTTON|INPUT|SELECT|TEXTAREA|A)$/.test(tg.tagName);
      if (tg && /INPUT|SELECT|TEXTAREA/.test(tg.tagName)) return false;
      if (ci.state === 'card') {
        if (k === 'Enter' && !other && !ours) {
          e.preventDefault();
          this.ciClose('yes');
          return true;
        }
        if (k === 'Escape') {
          e.preventDefault();
          this.ciClose('never');
          return true;
        }
        return false;
      }
      if (/^Arrow(Up|Down|Left|Right)$/.test(k) && !other) {
        e.preventDefault();
        var n = ci.rows.length,
          d = k === 'ArrowDown' || k === 'ArrowRight' ? 1 : -1,
          j = ci.sel < 0 ? (d > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, ci.sel + d));
        this.ciSelect(ci, j);
        if (ci.els[j]) ci.els[j].focus({ preventScroll: true });
        return true;
      }
      if (
        k === 'Enter' &&
        ci.sel >= 0 &&
        (!ours || (tg && tg.classList.contains('l5-ci-line') && tg.classList.contains('on'))) &&
        !other
      ) {
        e.preventDefault();
        this.ciClose('explain', false, { row: ci.rows[ci.sel] });
        return true;
      }
      if (k === 'Escape') {
        e.preventDefault();
        if (ci.sel >= 0) this.ciSelect(ci, -1);
        else this.ciCard(ci);
        return true;
      }
      return false;
    };
    // Close the check-in. quiet: closed under it by a new run (reset, rewind, jump, route or language switch, Start over, stop): no mode
    // change, the run that closed it sets its own. The waiting run gets {act} and goes on (or ends, its token old).
    P.ciClose = function (act, quiet, more) {
      var ci = this._ci;
      if (!ci) return false;
      this._ci = null;
      if (this.clock) this.clock.off(ci.tick);
      var el = this.$('.l5-ci'),
        had =
          el.contains(document.activeElement) ||
          this.$('.l5-ci-lines').contains(document.activeElement) ||
          this.$('.l5-ci-act').contains(document.activeElement);
      this.win.ci.set({ card: null, lines: null, act: null, left: null });
      delete this.ui.dataset.ci;
      delete this.ui.dataset.ciAway;
      if (had) this.ui.focus({ preventScroll: true }); // the keyboard stays in the lesson, never on a button that is gone
      if (!quiet && this.mode === 'waiting' && ci.token === this.run) this.setMode('talking'); // the lesson's own frame again (setMode glides back)
      if (ci.token === this.run) this.hush(); // his question is cut the moment it is answered, so the reply (or the next line) is the only voice (a card closed by a newer run leaves that run's voice alone)
      ci.resolve(Object.assign({ act: act, asking: ci.asking }, more || {}));
      return true;
    };
    // While the lesson talks about the ring (from the ring item until it points at the question's text
    // again), the camera keeps the ring in view next to the line being written.
    P.ringZone = function (i) {
      var S = this.S,
        list = this.route.items;
      if (!S.zone) return false;
      var D = S.zone.def; // the diagram this zone belongs to (none for a molecule)
      if (S.zone.until < 0) {
        S.zone.until = list.length;
        if (D && D.until) {
          for (var u = 0; u < list.length; u++) if (list[u].id === D.until) S.zone.until = u;
        } else
          for (var k = S.zone.from + 1; k < list.length; k++)
            if (list[k].type === 'point' && !/^(img|picture)/.test(list[k].target || '')) {
              S.zone.until = k - 1;
              break;
            }
        // A ring stays in view for as long as he works on it: pointing at the question between two ring marks used to end the zone, and the next mark was drawn off screen (Q52, 2026-11-09)
        if (!D)
          for (var m = list.length - 1; m > S.zone.until; m--)
            if (list[m].type === 'ring' || list[m].type === 'ringmark') {
              S.zone.until = m;
              break;
            }
      }
      return i >= S.zone.from && i <= S.zone.until;
    };
    // A question the player unfolded folds again (a phone): the stage is measured as it is at once (fitShape). One the student opened stays.
    // Folding moves the question's words (most go under the fold): an underline or laser drawn on them would stay where they were and lie
    // across the options (owner 2026-11-22). They go with the fold.
    // Is he still marking the question's words (an underline or a reading still drawing)? Then it does not fold yet: folding under a live mark
    // left the mark across the options (owner 2026-11-22, twice).
    // Is he still reading the question out (the standard solution, before the end of its reading: LC.readingSpan, as Skip reading)? Then the
    // question stays open above the board (owner 2026-11-22: "don't fold the question until it reads it, then fold").
    P.inReading = function () {
      var sp = this.readingOf(),
        m = this.routeList()[0];
      return !!sp && this.route === m && m.state === 'live' && !!this.S && this.S.idx < sp.to;
    };
    // The question open while he reads it, folded once the reading is over (the column, a phone's strip). One the student opened stays as they left it.
    P.readingFold = function (i) {
      var sp = this.readingOf(),
        box = this.$('.l5-q');
      if (!sp || !box || !this.strip() || box._student || this.route !== this.routeList()[0]) return;
      if (i < sp.to && box.classList.contains('fold')) {
        this.qFold(false);
        this.fitShape(false);
      } else if (i === sp.to && !box.classList.contains('fold')) {
        // the reading is over (its last item just ended): folded now, its marks with it
        this.qMarksGone();
        this.qFold(true);
        this.fitShape(false);
      }
    };
    P.qMarksLive = function () {
      var sv = this.$ && this.$('.l5-q svg.l5-qlaser'),
        r = this.route,
        it = r && this.S && r.items[this.S.idx];
      return !!(sv && sv.querySelector('[data-laser]')) && !!it && it.type === 'point'; // marks drawn, and he is still on a pointing line
    };
    P.qMarksGone = function () {
      var sv = this.$ && this.$('.l5-q svg.l5-qlaser');
      if (sv) while (sv.firstChild) sv.removeChild(sv.firstChild);
    };
    P.foldQ = function () {
      var qb = this.$('.l5-q');
      if (!qb || qb.classList.contains('fold') || qb._student || this.qMarksLive() || this.inReading()) return false;
      this.qMarksGone();
      this.qFold(true);
      this.fitShape(false);
      return true;
    };
    // A phone-sized board in the old phone layout (?phone=1): its own camera (readable text, the picture band, a column). In the column layout
    // (data-layout "phone") the board frames exactly as on a laptop, only smaller (owner 2026-11-22: "how the board looks in its size and
    // aspect on a laptop, the same on a phone"): never narrow there. What belongs to the column itself (the question folding to a strip above
    // the board) asks P.strip.
    P.narrow = function () {
      return this.svg.clientWidth > 0 && this.svg.clientWidth < 640 && !(this.ui && this.ui.dataset.layout === 'phone');
    };
    // A small board on screen, in pixels, whatever the layout: for page text that must fit it (the help card's banner), never the camera
    P.smallStage = function () {
      return this.svg.clientWidth > 0 && this.svg.clientWidth < 640;
    };
    P.strip = function () {
      return this.narrow() || !!(this.ui && this.ui.dataset.layout === 'phone');
    }; // the question above the board folds
    P.frame = function (top, bottom, i, box, onDiagram) {
      var S = this.S,
        col = this.col(),
        r = { x: 20, y: top - 230, w: col - 20, h: bottom - top + 330 };
      if (box) {
        box = { x: box.x, y: box.y, w: box.w + 56, h: box.h };
        r = rt.WB.union(r, box);
      } // + room for the "?" help mark
      if (!this.narrow() && this.strip() && this._focusWant !== 'question') this.foldQ(); // the column: the question back to its strip once he writes (the board as a laptop frames it)
      if (this.narrow()) {
        // small screens: keep text readable; show the diagram only while something is drawn on it
        // A question the player unfolded (a line that ends "eyes to the question", a laser on its words) folds again when the next line is
        // written: only a pointing line folded it, so on a phone the board stayed a 39 px strip under the open question for minutes and every
        // line was written there (Q78 rehearsal at phone size: 26 CUT, writing at 0.05x). One the student opened stays open.
        if (this._focusWant !== 'question') this.foldQ(); // at once: the frame below is measured on the stage as it is
        // the same rules as a laptop's frames (P.fair): readable, no edge through a line
        // (the picture in the band above the working: drawn on there, the frame stays on the working; P.bandShow)
        if (onDiagram && S.zone && this.bandUp()) return Promise.resolve();
        if (onDiagram && S.zone)
          return this.look(this.fair(this.board.fit(S.zone.box, 20), { keep: S.zone.box }), 650, 0);
        // the band goes home on a written line when neither this line nor one soon after uses the picture (P.pinKeep's rule)
        // (only once its last use is cfg.picStayLines lines back: picSoon reads the words, picUse the timed words and pointers, and where they
        // disagree it went home and straight out again, 1.5 s apart, Q82 first try)
        if (
          this.bandUp() &&
          S.idx - this.board._band.last >= this.cfg.picStayLines &&
          !(this._picNow && this._picNow.idx === S.idx && this._picNow.uses) &&
          !this.picSoon(this.cfg.picStayLines + 1, S.idx)
        )
          this.bandSoon();
        var rr = { x: 20, y: top - 160, w: col - 20, h: bottom - top + 220 },
          pv = this.board.fit(box ? rt.WB.union(rr, box) : rr, 16);
        if (pv.w > this.readableW()) pv = this.board.fit(rr, 16); // what the line has beside it only while that stays readable
        var nf = this.clearEdges(this.board.clampView(pv), { x: 20, y: top, w: 1, h: Math.max(1, bottom - top) });
        // The working's frame stays while what is being written is in view with room under it (on the part under the band) and either a
        // move of his hand holds this view (P.handShow) or the camera moved less than cfg.reframeMs ago: each piece re-framed the column,
        // and straight after a rough note's frame it went back up (Q83 rh5 phone: 23 moves, 1-3 s apart). A piece that would be cut moves it.
        var sn = this.seen(),
          cur = this.teacherView || this.board.view;
        if (
          top >= sn.y + 2 &&
          bottom + 12 <= sn.y + sn.h &&
          Math.abs(cur.w - nf.w) / cur.w < 0.05 &&
          (this.handHeld() || (this._camT != null && this.clock.t - this._camT < this.cfg.reframeMs))
        )
          return Promise.resolve();
        return this.look(nf, 650, 0);
      }
      var line = this.readable(this.board.fit(r, 24), bottom); // the line's own frame
      // a step that draws on the picture (a drawing line, a ring, a ring mark) is about the picture: framed on the working alone, the
      // camera went to the picture for each part it drew and back, a dozen glides in one line (Q78 rehearsal, 2026-11-11)
      var pic = onDiagram && S.zone && S.zone.box;
      if (this.ringZone(i) || pic)
        r = rt.WB.union(rt.WB.union({ x: 20, y: top - 80, w: col - 40, h: bottom - top + 140 }, box), S.zone.box);
      if (S.note && top < 330) r = rt.WB.union(r, S.note.box);
      else if (!this.ringZone(i) && !pic) {
        var kept = this.pinKeep(i, top, bottom, box); // ?pin=move: it stays beside a line that uses it, or comes before one that does
        if (kept) return kept;
        this.pinLeave();
        return this.look(this.wholeLines(line, bottom), 650, 0); // its copy goes with its zone (P.pinShow), or (picHome 'end') stays where it is
      }
      // the picture (or the note) stays in the frame only while it fits with this line at a readable scale. Growing the frame to hold
      // both zoomed out row by row as the working ran down below the picture, until subscripts were 5-8 px (Q76 rehearsal: 0.71 to 0.52
      // px a unit, 2026-11-10). Otherwise the frame follows the writing as on any line and the picture scrolls off with the older rows;
      // whatever is done on it later brings it back for that moment (P.showing).
      // (its edges never through a line either; and the frame moves up no further than keeps the picture's foot in view)
      if (this.board.fit(r, 24).w <= this.readableW())
        return this.look(this.wholeLines(this.board.fit(r, 24), Math.max(bottom, r.y + r.h + 24 - 130)), 650, 0);
      // The picture where it stands doesn't fit with this line. Once a sentence has needed it beside the working (its copy is up, P.pinPic), the
      // copy stays beside each line of its zone, moved down only when the line's frame no longer holds it: going back to the line alone and
      // fetching the copy again a sentence later zoomed the board in and out on every line (Q81 rehearsal).
      // A step that draws on the picture while it stands beside the working draws on it there (the copy is the board's own layers, so every
      // part drawn shows in it): going up to its home and back took two camera trips and two glides 4 s apart (Q81 line 24, camera 3).
      var pin = this.board._pin;
      if (pin && pin.on && pin.zone === S.zone && (pic || this.ringZone(i))) {
        var pp = this.pinPlace({ x: 20, y: top, w: col - 20, h: Math.max(1, bottom - top) }, box);
        if (pp) {
          this.pinShow(pp.dy);
          return this.look(pp.view, 650, 0);
        }
        this.pinHide(); // no readable frame holds this line and the copy: left where it was, its edge stood at the frame's edge (Q81, labels "b" "c" alone)
      }
      if (pin && pin.on && !this.ringZone(i) && !pic) {
        var kept2 = this.pinKeep(i, top, bottom, box);
        if (kept2) return kept2;
        this.pinLeave();
      } // its zone is over: the next sentence that names it brings it again
      if (pic) return this.look(this.viewOn(pic, this.teacherView || line), 650, 0); // the picture, at the scale the working is read at
      return this.look(this.wholeLines(line, bottom), 650, 0);
    };
    // The most board a laptop frame may hold across (board units): this board's width on screen at the READABLE scale, at most READ_W. A phone's
    // is the same scale, but never less than its own column (colPhone, the width its lines are laid out in, with a little room): it had no
    // limit at all, so a line framed with a picture far to its right shrank to nothing (audit 2026-11-10, finding 10). A board not on screen
    // yet has no limit.
    // The view a lesson starts in: the whole board's width on a laptop (887 px for 1600 units: readable). On a phone that same view was 0.23x,
    // and his "Given:" rows, written on the opening lines before any line of working framed the column, were 4.7 px for a minute (Q79 on a
    // phone, round 3): a phone starts on its text column at a readable width.
    P.startView = function () {
      var w = this.narrow() ? Math.min(1600, this.readableW()) : 1600;
      return { x: 0, y: 0, w: w, h: w / this.board.aspect };
    };
    // The board's width in screen pixels as the camera reasons with it (how much fits readably). In the column layout it is the laptop frame's
    // own (the QIS 1280x800 frame's board, 874 px wide, the ratio of BOARD_ASPECT): the camera makes the laptop's very choices and the phone
    // shows that picture smaller (owner 2026-11-22). Drawing and taps always use the real size (Board.viewMap).
    P.camPx = function () {
      return this.ui && this.ui.dataset.layout === 'phone' ? CAM_REF_W : this.svg.clientWidth;
    };
    P.readableW = function () {
      var px = this.camPx();
      if (!(px > 0)) return Infinity;
      return this.narrow() ? Math.max(px / READABLE, this.col() + 60) : Math.min(READ_W, px / READABLE);
    };
    // A view no wider than that: the same middle across, its bottom kept just under the line being written (`bottom`), so older rows
    // leave at the top instead of everything shrinking
    P.readable = function (v, bottom) {
      var W = this.readableW();
      if (v.w <= W) return v;
      var hh = W / this.board.aspect;
      return this.board.clampView({ x: v.x + (v.w - W) / 2, y: bottom + 130 - hh, w: W, h: hh });
    };
    // Something done on a thing out of the frame (a part of the picture that scrolled off, a laser on an old row): the camera pans to it
    // at the same scale for that moment, and back to the line after. fn's promise is returned.
    // stay(): true when the next thing on the pen is on the picture too (P.hand): the camera stays there instead of going back and coming
    // again (two traces on "plates" went there, back, and there again: the second began 2.1 s after its word, hands audit 2026-11-12);
    // the last of the run takes it back (P.hand, _picBack)
    P.showing = function (box, fn, token, stay) {
      var self = this,
        v = this.teacherView,
        m = 4;
      // a phone: a move on the picture brings it into the band above the working, and is drawn on it there (P.bandShow)
      var zb = this.narrow() && this.S && this.S.zone && this.S.zone.box;
      if (
        box &&
        zb &&
        box.x >= zb.x - 8 &&
        box.y >= zb.y - 8 &&
        box.x + box.w <= zb.x + zb.w + 8 &&
        box.y + box.h <= zb.y + zb.h + 8 &&
        this.bandShow()
      )
        return fn();
      if (
        !box ||
        !v ||
        this.narrow() ||
        (box.x >= v.x - m && box.y >= v.y - m && box.x + box.w <= v.x + v.w + m && box.y + box.h <= v.y + v.h + m)
      )
        return fn();
      // a move on the picture while the picture (or its copy beside the working) can be in view with the line: drawn on the picture, seen
      // there, and the frame stays on the working (a pan to the picture and back cut the column at the view's edge, Q81 rehearsal)
      var z = this.S && this.S.zone && this.S.zone.box,
        onPic =
          z && box.x >= z.x - 8 && box.y >= z.y - 8 && box.x + box.w <= z.x + z.w + 8 && box.y + box.h <= z.y + z.h + 8;
      var pinned = onPic && this.pinPic();
      if (pinned)
        return Promise.resolve(pinned).then(function () {
          return fn();
        });
      var back = v,
        there = this.viewOn(box, v);
      var landed = 0;
      return this.look(there, 450, 0, box)
        .then(function () {
          landed = self.clock.t;
          return fn();
        })
        .then(function (x) {
          if (stay && stay()) {
            self._picBack = self._picBack || back;
            return x;
          }
          if (token === self.run && !self._dc) {
            var spent = self.clock.t - landed,
              rest = spent >= 100 ? SHOW_DWELL_MS - spent : 0;
            var out = function () {
              if (token !== self.run || self._dc) return x;
              return self.look(back, 450, 0).then(function () {
                return x;
              });
            };
            return rest > 40 ? self.clock.wait(rest).then(out) : out();
          }
          return x;
        });
    };
    // ---------- the picture in view while he talks about it (round 3, 2026-11-11) ----------
    // The frame follows the writing; a picture that no longer fits beside the line at a readable scale scrolled off with the older rows
    // and came back only for a move on it (P.showing). So in 8 of 10 rehearsals the picture was off screen exactly while the voice used it:
    // "same V, same d, top plate to bottom plate" (Q77), x, y and z at the theorem's tap (Q79), the parabola's arms (Q83). The rule: a
    // sentence that uses the picture shows it. It uses the picture when it names a label of it a student can tell from a variable (a
    // P.thing of the picture: "V", "K one", "C H three"), or two of its labels at once ("x and y in the plane, z at right angles": one lone
    // letter is as likely the unknown), or a laser or a hand of the line acts on it. A sentence that also writes on the line (a piece, a
    // kept row) keeps the eye on the writing, as before; its moves on the picture still show it for their moment (P.showing).
    // Returns one {uses, writes} per sentence, or null when there is no picture to show.
    P.picUse = function (T, o, sents) {
      var S = this.S,
        zone = S && S.zone && S.zone.box;
      if (!zone || !T || !T.words.length || !sents.length || (!(S.drawn || []).length && !S.mol)) return null;
      var inZone = function (b) {
        return b && b.x + b.w > zone.x && b.x < zone.x + zone.w && b.y + b.h > zone.y && b.y < zone.y + zone.h;
      };
      var groups = spokenGroups(T);
      var named = S.things
        .filter(function (th) {
          return th.zone && !th.q && inZone(th.box);
        })
        .map(function (th) {
          return th.keys;
        });
      var labels = {};
      (S.dlabels || []).forEach(function (dl) {
        if (inZone(dl.box)) labels[dl.k] = 1;
      });
      var first = [],
        a = 0;
      sents.forEach(function (s) {
        first.push(a);
        a += s.n;
      });
      var of = function (wi) {
        for (var k = first.length - 1; k >= 0; k--) if (wi >= first[k]) return k;
        return 0;
      };
      var at = function (t) {
        if (t == null) return -1;
        for (var k = sents.length - 1; k >= 0; k--) if (t >= sents[k].s - 60) return k;
        return 0;
      };
      var out = sents.map(function () {
        return { uses: false, writes: false, weak: {} };
      });
      groups.forEach(function (g, gi) {
        var f = out[of(g.a)];
        var lk = labels[g.k] ? g.k : LC.labelKey(g.k); // "theta" said, "θ" drawn
        if (labels[lk]) f.weak[lk] = 1;
        named.forEach(function (ks) {
          for (var m = 0; m < ks.length; m++) if (!groups[gi + m] || groups[gi + m].k !== ks[m]) return;
          f.uses = true;
        });
      });
      out.forEach(function (f) {
        if (Object.keys(f.weak).length >= 2) f.uses = true;
      });
      var onPic = function (r) {
        return typeof r === 'string' && /^(part|diagram|path|atom|ring):/.test(r);
      };
      (o.lasers || []).forEach(function (l) {
        if (onPic(l.ref)) {
          var k = at(T.at(l.at));
          if (k >= 0) out[k].uses = true;
        }
      });
      (o.asking ? [] : o.hands || []).forEach(function (h) {
        var k = at(T.at(h.at));
        if (k < 0) return;
        if (h.do === 'sketch' || [h.ref, h.from, h.to, h.near].concat(h.refs || []).some(onPic)) out[k].uses = true;
        if (h.do === 'note' && h.keep) out[k].writes = true;
      });
      ((o.writing && (o.writing.parts || o.writing.segs)) || []).forEach(function (sg) {
        var k = at(sg.t);
        if (k >= 0) out[k].writes = true;
      });
      return out.some(function (f) {
        return f.uses;
      })
        ? out
        : null;
    };
    // How much of a box the frame shows (0-1)
    P.shownShare = function (box, v) {
      v = v || this.teacherView || this.board.view;
      if (!box || !v || !(box.w * box.h > 0)) return 1;
      var ix = Math.min(box.x + box.w, v.x + v.w) - Math.max(box.x, v.x),
        iy = Math.min(box.y + box.h, v.y + v.h) - Math.max(box.y, v.y);
      return ix > 0 && iy > 0 ? (ix * iy) / (box.w * box.h) : 0;
    };
    // The frame for a sentence about the picture: the picture with the last row of writing when both are readable together, else the picture
    // at the scale the working is read at (P.viewOn). Never wider than readable: zooming out to hold both is what shrank the writing to 5-8 px.
    P.picView = function () {
      // a phone: the picture in its own frame, readable, as the frame of a line that draws on it (P.frame); never zoomed out to hold both
      if (this.narrow()) return this.fair(this.board.fit(this.S.zone.box, 20), { keep: this.S.zone.box });
      var S = this.S,
        pic = S.zone.box,
        rows = (S.rows || []).filter(function (r) {
          return r.box && !r.drawn;
        }),
        last = rows.length ? rows[rows.length - 1].box : null;
      var both = last ? this.board.fit(rt.WB.union(pic, last), 24) : null;
      if (both && both.w <= this.readableW()) return this.fair(both, { keep: pic });
      return this.viewOn(pic, this.teacherView || this.board.view);
    };
    // Each run of sentences that use the picture and write nothing: the camera goes to the picture as the run begins (if less than most of
    // it is in the frame) and back to the working when a later sentence of the line writes. At the line's end it stays: the next written
    // line frames itself (P.frame), and an ask keeps the picture in view while the student decides (its askView is taken after the line).
    P.picVisits = function (ctx, T, o, sents, token, points) {
      if (o.clock || this._dc) return; // a phone too, with the picture in its own frame (P.picView; coordinator, 2026-11-12)
      var self = this,
        flags = this.picUse(T, o, sents);
      // this line's own answer to "does it use the picture" (its sentences, or a pointer at a part of it), for P.pinKeep: the same signs that
      // bring the picture out, so the rule that keeps it beside the working can never disagree with the rule that fetches it (camera 4)
      var zn = this.S && this.S.zone && this.S.zone.box,
        ptOn = (points || []).some(function (pt) {
          var q = pt.box;
          return q && zn && q.x < zn.x + zn.w && q.x + q.w > zn.x && q.y < zn.y + zn.h && q.y + q.h > zn.y;
        });
      this._picNow = {
        idx: this.S && this.S.idx,
        uses:
          ptOn ||
          !!(
            flags &&
            flags.some(function (f) {
              return f.uses;
            })
          ),
      };
      // ?pin=move: a trip home asked for at the end of the line before (below) is decided now, by this line: home only when it does not use the
      // picture either (its sentences, or an automatic pointer at a part of it: `points`) and no line soon after does (P.picSoon). Deciding at
      // the line's own end missed a later beat of the same step (an ask's reply) and pointers picUse does not see: home and out again a second
      // later (Q81 item 32, camera 3).
      var pw = this.board && this.board._pin,
        zb = this.S && this.S.zone && this.S.zone.box;
      if (pw && pw.homeWant && pw.on) {
        pw.homeWant = false;
        var onPic = (points || []).some(function (pt) {
          var q = pt.box;
          return q && zb && q.x < zb.x + zb.w && q.x + q.w > zb.x && q.y < zb.y + zb.h && q.y + q.h > zb.y;
        });
        if (
          !onPic &&
          !(
            flags &&
            flags.some(function (f) {
              return f.uses;
            })
          ) &&
          !this.picSoon(this.cfg.picStayLines - (this.S.idx > pw.wantIdx ? 1 : 0))
        )
          this.pinLeave();
      }
      // a phone's band (P.bandShow): the same decision, by the same signs
      var bw = this.board && this.board._band;
      if (bw && bw.homeWant && bw.on) {
        bw.homeWant = false;
        if (!this._picNow.uses && !this.picSoon(this.cfg.picStayLines - (this.S.idx > bw.wantIdx ? 1 : 0)))
          this.bandSoon();
      }
      // an ask's own moves of his hand on the picture (picUse leaves them out: they wait for the pick on a laptop): on a phone the band comes
      // for them at their sentence, so the student decides with the picture in view (Q77 rh5: the tick on K1 and K2 at the series/parallel ask)
      // (an ask's beat carries no hands: its line's own, played with the reply, are read from the lesson; one whose word the ask does not say
      // brings it as the ask is put)
      // (so is any beat that is not handed its line's hands, as a check line: Q81 rh5's spot on the molecule)
      var askIt = (o.asking || !o.hands) && this.route && this.route.items[this.S.idx],
        askHands = o.hands || (askIt && ((this.extra.lines || {})[askIt.id] || {}).hands) || [];
      if (this.narrow() && (o.asking || !o.hands))
        askHands.forEach(function (h) {
          var onPicH =
            h.do === 'sketch' ||
            [h.ref, h.from, h.to, h.near].concat(h.refs || []).some(function (r) {
              return typeof r === 'string' && /^(part|diagram|path|atom|ring):/.test(r);
            });
          if (!onPicH) return;
          var t = T.at(h.at);
          ctx.waitFor(t != null ? Math.max(0, t - 150) : sents[sents.length - 1].s - 150).then(function () {
            if (token === self.run && !self._dc) self.bandShow();
          });
        });
      if (!flags) return;
      var runs = [],
        end = flags.length - 1;
      flags.forEach(function (f, k) {
        if (!f.uses || f.writes) return;
        var r = runs[runs.length - 1];
        if (r && r[1] === k - 1) r[1] = k;
        else runs.push({ 0: k, 1: k, from: sents[k].s - 150 });
      });
      // an ask's own line is written as he asks it: when the sentence that uses the picture is that one, the picture comes once it is asked,
      // and stays while the student decides (never pulling the eye off its blank while it is written)
      if (
        o.asking &&
        flags.some(function (f) {
          return f.uses;
        }) &&
        !(runs.length && runs[runs.length - 1][1] === end)
      )
        runs.push({ 0: end, 1: end, from: ctx.dur - 60 });
      // A laptop has room beside the column: every sentence that uses the picture, writing or not, has it there (P.pinPic: the picture itself
      // when it fits with the working, else its copy beside the line), and the frame stays on the working. Only when neither can be had does a
      // sentence that writes nothing go to the picture as before.
      // A phone: the same sentences bring the picture into the band above the working (P.bandShow).
      flags.forEach(function (f, k) {
        // (a phone's band moves no camera, so it comes at every such sentence, an ask's too, not only once the ask is put)
        if (
          f.uses &&
          (self.narrow() ||
            f.writes ||
            !runs.some(function (r) {
              return k >= r[0] && k <= r[1];
            }))
        )
          ctx.waitFor(sents[k].s - 150).then(function () {
            if (token === self.run && !self._dc) {
              if (self.narrow()) self.bandShow();
              else self.pinPic();
            }
          });
      });
      // ?pin=move: home again once he has finished with it, unless he uses it again soon (P.picSoon). Finished = the end of the LINE that
      // used it, not of its last sentence picUse saw: a pointer or a mark of his hand later in the same line (P.showing) brought it straight
      // back, home and out again 5 s apart (Q81 line 32, camera 3); a line is one step of the explanation.
      var lastUse = -1;
      flags.forEach(function (f, k) {
        if (f.uses) lastUse = k;
      });
      // (an ask's line: never at its end; the student decides with it in view and the reply, the same line, talks about it: Q81 line 32
      // went home as the choices came up and out again for the reply)
      if (PIN === 'move' && !this.narrow() && lastUse >= 0 && !o.asking)
        ctx.waitFor(sents[sents.length - 1].e + 200).then(function () {
          var pp = self.board && self.board._pin;
          if (token === self.run && !self._dc && pp && pp.on) {
            pp.homeWant = true;
            pp.wantIdx = self.S.idx;
          } // the next line decides (above)
        });
      if (this.narrow() && lastUse >= 0 && !o.asking)
        ctx.waitFor(sents[sents.length - 1].e + 200).then(function () {
          var bb = self.board && self.board._band;
          if (token === self.run && !self._dc && bb && bb.on) {
            bb.homeWant = true;
            bb.wantIdx = self.S.idx;
          }
        });
      runs.forEach(function (r) {
        var later = flags.slice(r[1] + 1).some(function (f) {
          return f.writes;
        });
        ctx.waitFor(r.from).then(function () {
          var S = self.S,
            pic = S && S.zone && S.zone.box;
          if (token !== self.run || self._dc || !pic || self.shownShare(pic) > 0.85) return;
          if (self.narrow() ? self.bandShow() : self.pinPic()) return;
          var back = self.teacherView,
            landed = null;
          self.look(self.picView(), 550, 0).then(function () {
            landed = self.clock.t;
          });
          var mine = self.teacherView;
          if (later && back)
            ctx
              .waitFor(sents[r[1]].e + 80)
              .then(function () {
                var rest = landed == null ? SHOW_DWELL_MS : SHOW_DWELL_MS - (self.clock.t - landed);
                return rest > 40 && self.teacherView === mine ? self.clock.wait(rest) : null;
              })
              .then(function () {
                if (token === self.run && !self._dc && self.teacherView === mine) self.look(back, 450, 0);
              });
        });
      });
    };
    // ---------- the picture beside the working (camera 2, 2026-11-12) ----------
    // A laptop frame holds the column and, right of it, room for a picture. The picture is drawn once, beside the line that drew it, and the
    // working runs on down the column: ten rows later the two no longer fit one readable frame, and each sentence that used the picture while
    // writing left it off screen (18 PICTURE OFF in 7 rehearsals, docs/research/2026-11-12-picture-frame-root-causes.md). Zooming out to hold
    // both shrank the writing to 5-8 px; going to the picture lost the line being written. A teacher's figure stays beside his working
    // because his board is one screen; ours scrolls. So while it is in use the picture comes along: a live copy (an svg <use> of the board's
    // own layers, clipped to the picture's box, so every part drawn and every ring, laser or spot on the picture later shows in it too) in the
    // free room beside the line, at the same scale. The picture itself never moves: its coordinates, the notes page, a rewind and every
    // mark on it stay as they are. The copy is not ink (outside the board's layers, data-nb="skip"): never on the notes page, never tapped.
    // How the picture comes beside the working, chosen by ?pin= (camera 2, compared in the research note):
    //   copy    a live copy beside the line while it is in use; the picture stays where it was drawn
    //   move    the picture itself goes beside the line while it is in use and back home after the last sentence that uses it, unless the
    //           next use is near (cfg.picStayLines); its home is empty while it is away (the owner's idea, 2026-11-12)
    //   follow  the picture itself goes beside the first line that uses it and travels down with the working until its zone ends
    //   0       none (and the picture where the lesson's box put it)
    // move and follow are drawn the same way as copy (the copy is the picture on screen; its home is hidden), so every coordinate, mark,
    // laser, the notes page and rewind stay those of the picture where it was drawn.
    var PIN = (/[?&]pin=(\w+)/.exec(qsearch()) || [])[1] || 'move',
      CAM2 = PIN !== '0',
      MOVES = PIN === 'move' || PIN === 'follow';
    var STILL = rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches;
    P.pinG = function () {
      var b = this.board;
      if (b._pin && b._pin.g.parentNode) return b._pin;
      var NS = 'http://www.w3.org/2000/svg',
        XL = 'http://www.w3.org/1999/xlink';
      var mk = function (n, a, p) {
        var e = document.createElementNS(NS, n);
        Object.keys(a).forEach(function (k) {
          e.setAttribute(k, a[k]);
        });
        if (p) p.appendChild(e);
        return e;
      };
      var use = function (id, p) {
        var u = mk('use', { href: '#' + id }, p);
        u.setAttributeNS(XL, 'xlink:href', '#' + id);
        return u;
      };
      if (!b.world.id) b.world.id = b.uid + 'world';
      if (!b.toolLayer.id) b.toolLayer.id = b.uid + 'tools';
      var cp = mk('clipPath', { id: b.uid + 'pinclip', clipPathUnits: 'userSpaceOnUse' }, b.defs);
      var g = mk(
        'g',
        { class: 'l5-pin', 'data-nb': 'skip', 'pointer-events': 'none', opacity: 0, display: 'none' },
        b.svg,
      );
      var inner = mk('g', { 'clip-path': 'url(#' + cp.id + ')' }, g);
      // the board's layers one by one (not the world group, which carries the home's clip while the picture is away), then his hand's layer
      [b.under, b.notes, b.ink, b.over].forEach(function (L, i) {
        if (!L.id) L.id = b.uid + 'layer' + i;
        use(L.id, inner);
      });
      if (b.spotMirror) b.spotMirror(inner); // the spotlight's dim too: a spot dims the picture here as at home, and lights a part of it here (Board.spotMirror)
      use(b.toolLayer.id, inner);
      // move/follow: the picture's home, cut out of the board while it is away (an even-odd path: everything but the home)
      var hc = mk('clipPath', { id: b.uid + 'pinhome', clipPathUnits: 'userSpaceOnUse' }, b.defs);
      b._pin = {
        g: g,
        clip: mk('rect', {}, cp),
        home: mk('path', { 'clip-rule': 'evenodd' }, hc),
        homeId: hc.id,
        on: false,
        dy: 0,
        box: null,
        zone: null,
        idx: -1,
        k: 0,
      };
      return b._pin;
    };
    // The lowest row of writing on the board now (the line being written, or his kept row under it)
    P.lastRow = function () {
      return ((this.S && this.S.rows) || []).reduce(function (m, r) {
        return r.box && !r.drawn && (!m || r.box.y + r.box.h > m.y + m.h) ? r.box : m;
      }, null);
    };
    // Where the copy goes beside a line (`line`: its box): at the picture's own x (right of the column), low beside the line so it stays in view
    // while the next lines are written, in room no writing, kept row, "?" place, other picture or mark of his takes; and only where the line's
    // own frame (P.frame) holds it at a readable scale. A copy already up stays where it is while that still holds: a picture that moves on
    // every line won't keep still. Null when there is no such place (a phone has no room beside its column).
    // Returns { dy, box: where the copy shows, view: the frame holding the line and the copy }. The frame is as wide as the column and the copy
    // (readable, or null), its foot just under the line (P.wholeLines), and never with part of the picture itself at its top: half the
    // picture there and its copy below it read as two pictures, and the frame's edge cut its labels (Q81, first try). `extra`: more the line's
    // frame holds (its "?" room).
    P.pinPlace = function (line, extra) {
      var S = this.S,
        b = this.board,
        z = S && S.zone && S.zone.box,
        W = this.readableW();
      if (!z || !line || this.narrow() || !(W < Infinity)) return null;
      var pad = 16,
        r = { x: 20, y: line.y - 230, w: this.col() - 20, h: line.h + 330 },
        p = b._pin;
      if (extra) r = rt.WB.union(r, extra);
      var cw = z.w + 2 * pad,
        ch = z.h + 2 * pad,
        cx = z.x - pad,
        x0 = Math.min(r.x, cx) - 24,
        x1 = Math.max(r.x + r.w, cx + cw) + 24;
      var fw = x1 - x0,
        fh = fw / b.aspect;
      if (fh < Math.max(r.h + 48, ch + 20)) {
        fh = Math.max(r.h + 48, ch + 20);
        fw = fh * b.aspect;
      } // a tall picture: a taller frame, as wide as that takes
      if (fw > W || fw > this.sizeCap({ x: x0, y: line.y + line.h + 130 - fh, w: fw, h: fh })) return null;
      var foot = line.y + line.h + 130,
        top = foot - fh;
      if (z.y < top + fh && z.y + z.h > top) top = z.y + z.h + 12; // the picture itself wholly above the frame
      if (line.y + line.h + 24 > top + fh || ch > fh - 20) return null;
      var walls = this.inkRows()
        .concat(
          Object.keys(S.lines).map(function (k) {
            var x = S.lines[k].box;
            return x && { x: x.x, y: x.y, w: x.w + 70, h: x.h };
          }),
          S.pics || [],
          S.molBox ? [S.molBox] : [],
          this.handBoxes ? this.handBoxes() : [],
        )
        .filter(Boolean);
      var hits = function (q) {
        return walls.some(function (w) {
          return q.x < w.x + w.w && q.x + q.w > w.x && q.y < w.y + w.h && q.y + q.h > w.y;
        });
      };
      var lo = top + 10,
        hi = top + fh - 10 - ch,
        at = null; // the copy's top may go from lo to hi
      if (p && p.on && p.zone === S.zone && p.box && p.box.y >= lo && p.box.y <= hi && !hits(p.box)) at = p.box.y;
      // else as low as the line's foot allows (it stays in view longest while the working runs on down), the nearest free place to that
      var want = Math.min(foot - 10, top + fh - 10) - ch;
      for (var k = 0; at == null && k < 200; k++) {
        var y = want + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 16;
        if (y < lo || y > hi) {
          if (want - Math.ceil(k / 2) * 16 < lo && want + Math.ceil(k / 2) * 16 > hi) break;
          continue;
        }
        if (!hits({ x: cx, y: y, w: cw, h: ch })) at = y;
      }
      if (at == null) return null;
      var box = { x: cx, y: at, w: cw, h: ch };
      b.extend(box);
      var keep = rt.WB.union({ x: 20, y: line.y, w: 1, h: line.h }, box),
        view = this.clearEdges(b.clampView({ x: x0, y: top, w: fw, h: fh }), keep);
      // clearEdges moves a frame off rows of writing, and may move it back onto the picture's foot: then down instead, in steps, to the first
      // place where neither edge cuts a row or the picture and the line and the copy are still in it
      if (view.y < z.y + z.h && view.y + view.h > z.y) {
        var rows = this.inkRows().concat([z]),
          cut = function (y) {
            return rows.some(function (q) {
              return q.y < y && q.y + q.h > y;
            });
          };
        for (var t = z.y + z.h + 12; t <= keep.y; t += 8) {
          if (cut(t) || cut(t + fh) || keep.y + keep.h > t + fh) continue;
          view = { x: view.x, y: t, w: fw, h: fh };
          b.extend(view);
          break;
        }
      }
      return { dy: at + pad - z.y, box: box, view: view };
    };
    // Every piece of writing smaller than a line's own (scripts, labels), with its place: READABLE is the scale at which the smallest writing a
    // lesson should have (a label's subscript, SMALL_UNITS) is readable, and a frame widened to bring the picture beside the working must not
    // shrink a smaller one below that (a script inside a script, 12 units, went from 13 px to 7.7 px in Q82's first try).
    var SMALL_UNITS = 26 * 0.62;
    P.sizeWatch = function (b) {
      var text = b.text,
        list = (b._small = []);
      b.text = function (str, x, y, o) {
        var r = text.apply(this, arguments);
        if (r && r.box && r.g && o && o.size && o.size < SMALL_UNITS) list.push({ g: r.g, box: r.box, size: o.size });
        if (r && r.box && r.g)
          (this._sizes = this._sizes || []).push({ g: r.g, box: r.box, size: (o && o.size) || 40 }); // every piece's size: what a phone's picture band must keep readable (P.bandFit)
        return r;
      };
    };
    // The widest frame (board units) that keeps the smallest writing inside `v` as readable as READABLE keeps a label's subscript
    P.sizeCap = function (v) {
      var px = this.camPx(),
        small = (this.board._small || []).filter(function (q) {
          var x = q.box;
          return q.g.isConnected && x.x < v.x + v.w && x.x + x.w > v.x && x.y < v.y + v.h && x.y + x.h > v.y;
        });
      var s = small.reduce(function (m, q) {
        return Math.min(m, q.size);
      }, SMALL_UNITS);
      return px > 0 ? px / ((READABLE * SMALL_UNITS) / s) : Infinity;
    };
    // Where a thing on the picture is shown now: dy when the picture is beside the working (P.pinShow), else 0; and a board point on the
    // picture beside the working, as the picture's own point (taps)
    P.pinShift = function (box) {
      var p = this.board && this.board._pin,
        z = this.S && this.S.zone && this.S.zone.box;
      if (!p || !p.on || !box || !z || p.zone !== this.S.zone) return 0;
      return box.x >= z.x - 20 &&
        box.y >= z.y - 20 &&
        box.x + box.w <= z.x + z.w + 20 &&
        box.y + box.h <= z.y + z.h + 20
        ? p.dy
        : 0;
    };
    P.pinBack = function (pt) {
      var p = this.board && this.board._pin,
        q = p && p.on && p.box;
      return q && pt && pt.x >= q.x && pt.x <= q.x + q.w && pt.y >= q.y && pt.y <= q.y + q.h
        ? { x: pt.x, y: pt.y - p.dy }
        : pt;
    };
    P.pinBox = function () {
      var p = this.board && this.board._pin;
      return p && p.on ? p.box : null;
    }; // for P.notePlace: his notes keep off it
    // Shows the copy moved down by dy from the picture: it slides in from a little above, or from where it was
    P.pinShow = function (dy) {
      var p = this.pinG(),
        S = this.S,
        z = S.zone.box,
        pad = 16,
        g = p.g,
        same = p.on && p.zone === S.zone;
      this.pinFit(p, z);
      if (same && Math.abs(p.dy - dy) < 1) return;
      // copy: it fades in sliding from a little above; move/follow: the picture slides from where it is (home, or its last place) and its home
      // is cut out of the board at once, so there is one picture on screen all the way
      // (from where it is NOW: a glide still running has p.at between its ends; its target, p.dy, was a jump back to where it was going)
      var away = MOVES && (same || p.leaving) ? (p.at != null ? p.at : p.dy) : 0;
      var from = MOVES ? away : same ? p.dy : dy - 50,
        op0 = MOVES ? 1 : same ? +g.getAttribute('opacity') || 0 : 0,
        k = ++p.k;
      if (MOVES) {
        p.home.setAttribute(
          'd',
          'M-100000,-100000H100000V100000H-100000Z M' +
            (z.x - pad) +
            ',' +
            (z.y - pad) +
            'h' +
            (z.w + 2 * pad) +
            'v' +
            (z.h + 2 * pad) +
            'h' +
            (-z.w - 2 * pad) +
            'Z',
        );
        this.board.world.setAttribute('clip-path', 'url(#' + p.homeId + ')');
        p.leaving = false;
      }
      p.on = true;
      p.end = false;
      p.zone = S.zone;
      p.zb = z;
      p.idx = S.idx;
      p.dy = dy; // zb: its own box, for its glide home after the zone has changed
      p.box = { x: z.x - pad, y: z.y + dy - pad, w: z.w + 2 * pad, h: z.h + 2 * pad };
      g.setAttribute('data-box', [p.box.x, p.box.y, p.box.w, p.box.h].map(Math.round).join(',')); // where it shows, for the detectors (tools/visual_faults.js)
      g.setAttribute('transform', 'translate(0,' + from.toFixed(1) + ')');
      g.setAttribute('opacity', op0);
      g.setAttribute('display', 'inline'); // no frame with neither
      p.at = from;
      p.s = 1; // where it is drawn now (a turn-round and the pinlog read it; a stale p.at logged a glide out as one home)
      this.board.extend(p.box);
      this.pinWatch();
      var self = this,
        ck = this.clock,
        go = function () {
          if (p.k !== k) return;
          // move/follow: a home wholly off the screen (the working ran far below it) is left at once, the picture starting just outside the
          // screen's edge on its home's side (P.pinEdge): the glide is then all on screen instead of a snap at the end of a long flight. The
          // screen as it is NOW, not where the camera is going: a camera rising to the new frame kept a start above that frame hidden for half
          // the glide (Q81, 1300 units: seen 380 of 650 ms), and nothing can pop up, as the start is off screen and both then move smoothly.
          if (MOVES && !STILL) from = self.pinEdge(from, dy, [self.board.view], z);
          self.pinGlide(p, k, from, dy, STILL ? 0 : MOVES ? self.cfg.picMoveMs : 450, op0);
        };
      // the picture travels between strokes, never while the pen is writing (at most a little later: the camera is already on its way)
      if (MOVES && this._ink > 0)
        Promise.race([
          ck.until(function () {
            return !(self._ink > 0);
          }),
          ck.wait(1200),
        ]).then(go);
      else go();
    };
    P.pinHide = function (now) {
      // now: no glide back (a step back, the lesson's end)
      var p = this.board && this.board._pin;
      if (!p || (!p.on && !(now && p.leaving))) return; // (a step back or the end also finishes a glide home that waits for the pen)
      var g = p.g,
        k = ++p.k,
        op0 = +g.getAttribute('opacity') || 0,
        b = this.board;
      p.on = false;
      p.end = false;
      p.homeWant = false;
      g.removeAttribute('data-box');
      if (!MOVES) {
        this.clock.animate(300, function (t) {
          if (p.k !== k) return;
          g.setAttribute('opacity', (op0 * (1 - t)).toFixed(3));
          if (t >= 1) g.setAttribute('display', 'none');
        });
        return;
      }
      // move/follow: back home the way it came, then its home is uncut and the copy put away (a step back or the end: at once)
      var fade = now === 'fade',
        from = p.at != null ? p.at : p.dy,
        ms = STILL || (now && !fade) ? 0 : this.cfg.picMoveMs;
      p.leaving = true;
      var self = this,
        ck = this.clock,
        home = function () {
          if (p.k !== k) return;
          b.world.removeAttribute('clip-path');
          g.setAttribute('display', 'none');
          g.setAttribute('opacity', 0);
          g.setAttribute('transform', '');
          p.leaving = false;
          p.at = 0;
          p.dy = 0;
          p.s = 1;
        },
        go = function () {
          if (p.k !== k) return; // shown again, or put away at once, while it waited
          // a home wholly off the frame: the picture glides out past the frame's edge on its home's side and is home from there unseen (the
          // camera may have come up meanwhile: then on home from where it stopped, never a jump on screen)
          var to = ms ? self.pinEdge(0, from, [b.view, self.teacherView], S0) : 0;
          self.pinGlide(p, k, from, to, ms, 1).then(function () {
            if (p.k !== k) return;
            if (to && self.shownShare({ x: S0.x - 16, y: S0.y - 16 + to, w: S0.w + 32, h: S0.h + 32 }, b.view) > 0)
              self.pinGlide(p, k, to, 0, ms / 2, 1).then(home);
            else home();
          });
        },
        S0 = p.zb || { x: 0, y: 0, w: 0, h: 0 };
      // 'fade' (picHome 'end', P.pinWatch): the frame moved on and would cut it where it stands; it fades there instead of flying up past the
      // working mid-explanation, and is home unseen (its home is off the frame, or P.pinWatch would have sent it home the visible way)
      if (fade) {
        this.clock.animate(STILL ? 0 : 350, function (t) {
          if (p.k !== k) return;
          g.setAttribute('opacity', (1 - t).toFixed(3));
          if (t >= 1) home();
        });
        return;
      }
      // going home, like coming, waits for the pen to lift (at most 1.2 s): a picture flying off while a line is being written pulls the eye from the ink
      // A glide home starts after the caller has framed what comes next (a microtask: P.frame calls pinHide, THEN this.look): timed and
      // edged on the frame the camera is going to (pinGlide/pinEdge read this.teacherView), not the old one. Started at once it was timed on the
      // old, wider frame, and a camera zooming in meanwhile carried it over the board at 2097-2203 px/s (b78e line 33, picture-move SNAP; parity audit 2026-11-17)
      if (ms && this._ink > 0)
        Promise.race([
          ck.until(function () {
            return !(self._ink > 0);
          }),
          ck.wait(1200),
        ]).then(go);
      else if (ms) Promise.resolve().then(go);
      else go();
    };
    // The copy's clip, its home's cut-out and where it shows, for the picture's box z as it is now (P.pinShow; P.pinWatch when the picture
    // grows while it stands beside the working: the box grows in place, growZone)
    P.pinFit = function (p, z) {
      var pad = 16,
        c = p.clip;
      c.setAttribute('x', z.x - pad);
      c.setAttribute('y', z.y - pad);
      c.setAttribute('width', z.w + 2 * pad);
      c.setAttribute('height', z.h + 2 * pad);
      if (MOVES)
        p.home.setAttribute(
          'd',
          'M-100000,-100000H100000V100000H-100000Z M' +
            (z.x - pad) +
            ',' +
            (z.y - pad) +
            'h' +
            (z.w + 2 * pad) +
            'v' +
            (z.h + 2 * pad) +
            'h' +
            (-z.w - 2 * pad) +
            'Z',
        );
      p.zs = [z.x, z.y, z.w, z.h].join(',');
      if (p.on) {
        p.box = { x: z.x - pad, y: z.y + p.dy - pad, w: z.w + 2 * pad, h: z.h + 2 * pad };
        p.g.setAttribute('data-box', [p.box.x, p.box.y, p.box.w, p.box.h].map(Math.round).join(','));
        this.board.extend(p.box);
      }
    };
    // Where a glide of the picture should start (or end) to be seen whole: the picture at shift d, going toward shift `toward`, when it lies
    // wholly outside every frame in `views` on the side it comes from, is put just outside their edge on that side (cfg.picEdge); else d.
    // Why: the working runs on far below the picture (Q81: 2400 board units), and 650 ms eased over the whole way showed the student only
    // its last fifth, a snap at 2-3x the speed of the rest of the lesson's motion. The frames: the screen now for a start (it is off screen
    // when it jumps there, so nothing pops up in view); the screen now and where the camera is going for an end (gone from both).
    P.pinEdge = function (d, toward, views, z) {
      var pad = 16,
        m = this.cfg.picEdge,
        vs = (views || []).filter(Boolean);
      if (!z || !vs.length) return d;
      var top = Math.min.apply(
          null,
          vs.map(function (v) {
            return v.y;
          }),
        ),
        bot = Math.max.apply(
          null,
          vs.map(function (v) {
            return v.y + v.h;
          }),
        );
      if (z.y + z.h + pad + d < top - m && toward > d) return Math.min(toward, top - m - (z.y + z.h + pad)); // above: in from the top edge
      if (z.y - pad + d > bot + m && toward < d) return Math.max(toward, bot + m - (z.y - pad)); // below: in from the bottom edge
      return d;
    };
    // One glide of the picture beside the working, on the lesson clock (pause holds it, speed scales it), from shift a to b in ms: eased in
    // and out, and lifted a little (its size dips by up to cfg.picLift at mid-way, about its centre, less for a short step) so it reads as
    // the same picture picked up and set down, not a new one sliding in. Opacity goes from op0 to 1 (the copy's fade-in; 1 for a move).
    // A newer glide or a hide (p.k) stops it where it is. Resolves when done.
    P.pinGlide = function (p, k, a, b, ms, op0) {
      var g = p.g,
        z = p.zb,
        cx = z ? z.x + z.w / 2 : 0,
        cy = z ? z.y + z.h / 2 : 0;
      var lift = MOVES ? this.cfg.picLift * Math.min(1, Math.abs(b - a) / 300) : 0;
      // its time from how far it goes on screen (a long way a little longer, a short step quicker: picMoveMs at cfg.picRefPx, 0.8-1.25x of it,
      // so 520-810 ms): at one fixed time a trip across most of the screen peaked at 2200 px/s, twice a short one (Q81, camera 3)
      // (on the narrower of the frame now and the one the camera is going to: a glide home while the camera zoomed in crossed the screen at
      // 2055 px/s, camera 4); and never shorter than keeps its eased peak (twice its mean speed) under cfg.picMaxPx: the 1.25x cap alone let a
      // long trip outrun the check's max_px_s
      var v = this.board.view,
        tv = this.teacherView,
        vw = Math.min(v && v.w > 0 ? v.w : Infinity, tv && tv.w > 0 ? tv.w : Infinity);
      var px = vw < Infinity ? (Math.abs(b - a) * this.camPx()) / vw : 0;
      if (MOVES && ms > 0 && px > 0)
        ms = Math.max(
          ms * Math.max(0.8, Math.min(1.25, Math.sqrt(px / this.cfg.picRefPx))),
          (2000 * px) / this.cfg.picMaxPx,
        );
      return this.clock.animate(ms, function (t) {
        if (p.k !== k) return;
        var e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,
          s = t >= 1 ? 1 : 1 - lift * Math.sin(Math.PI * t);
        p.at = a + (b - a) * e;
        p.s = s;
        g.setAttribute(
          'transform',
          s === 1
            ? 'translate(0,' + p.at.toFixed(1) + ')'
            : 'translate(' +
                cx.toFixed(1) +
                ',' +
                (cy + p.at).toFixed(1) +
                ') scale(' +
                s.toFixed(4) +
                ') translate(' +
                (-cx).toFixed(1) +
                ',' +
                (-cy).toFixed(1) +
                ')',
        );
        g.setAttribute('opacity', (op0 + (1 - op0) * e).toFixed(3));
      });
    };
    // The lesson's last frame (P.finished) shows the board's end at a readable scale, so on a long board the picture drawn near its top was cut
    // at the frame's top edge (Q83: the graph sliced, product critique 2026-11-12), or left wholly outside a frame of the column alone. The
    // student closes the lesson on that frame: it shows the picture whole with the final lines, readable, whenever that can be had. The frame
    // `view` widens (its foot, the end card's edge, kept) to the picture's own x when that stays readable (READABLE, P.sizeCap); then the
    // picture is in it where it is drawn, or glides beside the final lines in free room above the card (`foot`: board units; P.pinPlace's
    // walls) and stays while the end card is up. Else the old frame, but its edge never through the picture (moved below it while the final
    // lines `keep` stay in, else the picture is left out whole). Sets teacherView (and glides there) when the frame changes. Returns true when
    // the picture came beside the final lines. The notes page is untouched (it clones the layers: pictures where drawn).
    P.pinEnd = function (view, foot, keep) {
      var S = this.S,
        z = S && S.zone && S.zone.box,
        b = this.board,
        self = this,
        m = 12,
        pad = 16;
      var go = function (v) {
        if (v === view) return;
        self.teacherView = b.clampView(v);
        b.glide(self.teacherView, 900);
      };
      this._endWhy = 'none'; // what it did, for the detectors (tools/visual_faults.js END CUT): whole, beside, below, unreadable, full
      if (!CAM2 || this.narrow() || !z || !view) return false;
      // ...and no OTHER picture cut at the frame's top edge either. Pictures are never erased (P.prepDiagram), so an earlier one past its
      // `until` (a graph, then the energy picture under it) still stands above; the frame that showed the last one whole sliced the first
      // through its middle (Q142 rehearsal: END CUT 47%, Q146 37%, playerwave 2026-11-14). The frame's top moves just below it, while the
      // last picture stays whole and the final lines (`keep`) stay above the card's edge; else the frame is left as it was.
      var ff0 = foot ? (foot - view.y) / view.h : 1,
        below0 = function (v) {
          var cut = (S.pics || []).filter(function (q) {
            var k = q !== z && self.shownShare(q, v);
            return k > 0.02 && k < 0.98 && q.y < v.y;
          });
          if (!cut.length) return v;
          // the first top below it that cuts no row of writing either (the edge just under a row, as P.clearEdges places it)
          var low =
              cut.reduce(function (a, q) {
                return Math.max(a, q.y + q.h);
              }, v.y) + m,
            rows = self.inkRows();
          var tops = [low]
            .concat(
              rows
                .map(function (r) {
                  return r.y + r.h + 6;
                })
                .filter(function (y) {
                  return y > low;
                }),
            )
            .sort(function (p, q) {
              return p - q;
            });
          for (var i = 0; i < tops.length; i++) {
            var nv = { x: v.x, y: tops[i], w: v.w, h: v.h };
            if (keep && (keep.y < nv.y || keep.y + keep.h > nv.y + nv.h * ff0)) return v; // the final lines must stay in: lower tops only lose more
            if (
              rows.some(function (r) {
                return r.h < nv.h && r.y < nv.y && r.y + r.h > nv.y;
              })
            )
              continue;
            if (
              self.shownShare(z, nv) < 0.98 ||
              (S.pics || []).some(function (q) {
                var k = q !== z && self.shownShare(q, nv);
                return k > 0.02 && k < 0.98;
              })
            )
              continue;
            if (nv.y + nv.h > b.bounds.y1) b.bounds.y1 = nv.y + nv.h; // the card's room under the writing, as P.finished grows the board
            return nv;
          }
          return v;
        };
      if (this.shownShare(z, view) >= 0.98) {
        var v0 = below0(view);
        if (v0 !== view) go(v0);
        this._endWhy = 'whole';
        return false;
      }
      var cw = z.w + 2 * pad,
        ch = z.h + 2 * pad,
        cx = z.x - pad,
        ff = foot ? (foot - view.y) / view.h : 1;
      var x0 = Math.min(view.x, cx - m),
        x1 = Math.max(view.x + view.w, cx + cw + m),
        nv = view;
      if (x1 - x0 > view.w + 1) {
        var w = x1 - x0,
          h = w / b.aspect;
        nv = { x: x0, y: view.y + view.h - h, w: w, h: h };
      }
      // (and its edges through no other picture on the board: Q79's widened frame first took its top through nothing, but a lesson with two
      // pictures may have the other one there)
      var cuts = function (v) {
        return (S.pics || []).some(function (q) {
          var k = q !== z && self.shownShare(q, v);
          return k > 0.02 && k < 0.98;
        });
      };
      var ok = nv.w <= this.readableW() && nv.w <= this.sizeCap(nv) && (nv === view || !cuts(nv));
      if (ok) {
        nv = this.clearEdges(b.clampView(nv), keep);
        if (this.shownShare(z, nv) >= 0.98) {
          go(nv);
          this._endWhy = 'whole';
          return false;
        } // there whole where it is drawn
        var ft = nv.y + nv.h * ff,
          lo = nv.y + m,
          hi = ft - m - ch;
        var walls = this.inkRows()
          .concat(
            Object.keys(S.lines).map(function (k) {
              var x = S.lines[k].box;
              return x && { x: x.x, y: x.y, w: x.w + 70, h: x.h };
            }),
            S.pics || [],
            S.molBox ? [S.molBox] : [],
            [z],
          )
          .filter(Boolean);
        var hits = function (y) {
          return walls.some(function (q) {
            return cx < q.x + q.w && cx + cw > q.x && y < q.y + q.h && y + ch > q.y;
          });
        };
        var mid = (lo + hi) / 2,
          at = null; // the free place nearest the middle of the room it has
        for (var k = 0; MOVES && at == null && hi >= lo && k <= (hi - lo) / 8 + 1; k++) {
          var y = Math.max(lo, Math.min(hi, mid + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 16));
          if (!hits(y)) at = y;
        }
        if (at != null && this.shownShare(z, nv) < 0.02) {
          // (a home partly in the frame stays where it is: one picture, never half of it twice)
          go(nv);
          this.pinShow(at + pad - z.y);
          b._pin.end = true;
          this._endWhy = 'beside';
          return true;
        }
      }
      // no room for it: the frame as it was, its top edge never through the picture
      this._endWhy = ok ? 'full' : 'unreadable';
      var sh = this.shownShare(z, view);
      if (sh > 0.02 && keep) {
        var below = { x: view.x, y: z.y + z.h + 12, w: view.w, h: view.h };
        if (below.y + below.h >= keep.y + keep.h && below.y <= keep.y) {
          go(below);
          this._endWhy = 'below';
        }
      }
      return false;
    };
    // The copy goes with what it was for: another picture now, a step back to before it came, the lesson's end; and while the picture itself
    // is in view (a step back up, help on an early line), one is enough. Watched on the clock, so no path that moves the camera has to know.
    P.pinWatch = function () {
      var self = this,
        b = this.board,
        p = b._pin,
        last = -1e9;
      if (p.watch) return;
      p.watch = function (t) {
        if (!p.on) return;
        self.pinPeek(p); // every frame: the student's own scroll (P.pinPeek)
        if (t - last < 200) return;
        last = t;
        var S = self.S;
        // a picture drawn on while beside the working grows (growZone): its copy's clip, its place and its home's cut-out grow with it, or
        // the new parts were cut off at the old edge (P.pinShow sets them; same place, a new size)
        var zz = S && S.zone === p.zone && S.zone.box;
        if (zz && !p.leaving && p.zs !== [zz.x, zz.y, zz.w, zz.h].join(',')) self.pinFit(p, zz);
        var tv = self.teacherView,
          part = tv ? self.shownShare(p.box, tv) : 1; // a frame that cuts the copy at its edge: stray labels at the side (Q81)
        // a step back or another solution's board: at once (the board under it changes); its zone over or the lesson's end: home the way it
        // came, as the camera turns to the new picture or pulls back over the whole board (it vanished on screen there before)
        if (self.board !== b || !S || S.idx < p.idx) self.pinHide(true);
        else if (S.zone !== p.zone || (self.mode === 'done' && !p.end)) self.pinHide();
        // the LESSON's camera shows its home (a visit up): home, seen going there. The teacher's view, not the board's: the board's view is also
        // the student's own drag or wheel (P.move), and a picture that glided home when they scrolled up and back out when they scrolled down
        // moved with THEIR movement (owner, 2026-11-13). Their view is P.pinPeek's, at once and with no glide.
        else if (!p.end && self.shownShare(S.zone.box, tv || b.view) >= 0.5) self.pinHide();
        else if (!p.end && part > 0 && part < 0.9) self.pinHide(self.cfg.picHome === 'end' ? 'fade' : false); // (beside the final lines: it stays)
      };
      this.clock.tickers.push(p.watch);
    };
    // The student's own scroll past the picture (owner, 2026-11-13: "the diagram was moved a little below to show something; then when I scroll
    // up the diagram moved up again. Why? It should only move when needed, not with my movement across the board."). The picture's moves (a
    // glide out, a glide home, a fade) are the LESSON's, for its own reasons (P.pinWatch: a new picture, a step back, the end, his camera going
    // up to it). When the student's own view (P.move: drag, wheel, pinch; `_studentView` and a view other than the teacher's) shows its home
    // more than it shows the copy, the picture is shown at home AT ONCE (the copy hidden, the home uncut: still one picture on screen, never a
    // hole), and when their view shows the copy more again, or the camera takes the view back, the copy is back beside the working at once, in
    // the place it had (nothing about it was changed, p.dy is kept). Nothing glides while they scroll. A margin (`PEEK`, of the screen shares)
    // between the two ways keeps a view on the boundary from flickering. Called every frame from the pin's watcher; ?pin=move/follow only (a
    // copy that leaves the picture at home needs nothing). A phone's band is pinned to the stage and is not touched by a scroll.
    var PEEK = 0.15;
    P.pinPeek = function (p) {
      var b = this.board,
        S = this.S,
        tv = this.teacherView;
      if (!MOVES || !p || !p.on || p.leaving || p.end || !S || p.zone !== S.zone || !p.zb || !p.box || b._pin !== p)
        return;
      var peeked = p.g.getAttribute('display') === 'none',
        stu = !!(this._studentView && tv && this.differs(b.view, tv));
      var home = this.shownShare(p.zb, b.view),
        copy = this.shownShare(p.box, b.view);
      var want = stu && (peeked ? home >= 0.05 && copy - home < PEEK : home > 0.2 && home - copy > PEEK);
      if (want === peeked) return;
      if (want) {
        b.world.removeAttribute('clip-path');
        p.g.setAttribute('display', 'none');
      } else {
        b.world.setAttribute('clip-path', 'url(#' + p.homeId + ')');
        p.g.setAttribute('display', 'inline');
      }
      if (window.__pinlog)
        window.__pinlog.push({
          t: Math.round(this.clock.t),
          call: 'peek',
          arg: want ? 'home (their own view shows it)' : 'beside the working again',
          idx: S.idx,
        });
    };
    // ?pin=move: a row written past the picture's zone (P.ringZone, a guess from the lesson's shape) while the picture stands beside the
    // working. The zone's end sent it home at once, and a sentence of the same line that names it brought it straight back: home and out
    // again 0.7-1.2 s apart, the second turned round mid-way at 2300 px/s (Q81 rh4 lines 20, camera 4). Going home is one rule, the
    // measured one (P.picSoon over this line and the next cfg.picStayLines, the line's end deciding: P.picVisits): while it holds, the
    // picture stays beside this row (P.pinPlace) and the frame is the row's with it. Returns the camera's move, or null (home as before).
    // Owner, 2026-11-13 (Q81 rh6): "when you bring it down, don't move it up instantly while explaining something ... move the diagram to its
    // original position only after the complete explanation, when the lesson ends, smoothly". The words' rule above still sent it home
    // mid-explanation: Q81's Key points line "kinds of H, when one C l replaces one H" names two of the molecule's labels, so the picture
    // came down beside the Key points (a glide to stay beside the working, as designed), and the next line ("draw the molecule first",
    // a trace on it) found no named label: home as that line began, while his hand traced it (PICTURE OFF). Guessing "used soon" from the
    // words will always miss some use. So with cfg.picHome 'end' (the default) the picture, once beside the working, follows it down for
    // the rest of its zone: it moves only to stay beside the line (P.pinPlace keeps it still while the line's frame holds it), and goes home
    // only (a) when the camera shows its home (a step back up, a line drawn on it there: P.pinWatch), (b) at a new picture, or (c) once,
    // smoothly, at the lesson's end (P.finished / P.pinEnd). With no room beside a line it stays where it was and scrolls off with the rows
    // above (P.pinWatch fades it there if the frame would cut it), never a flight up. 'used' = the old rule (picSoon), for comparison.
    P.pinKeep = function (i, top, bottom, box) {
      var p = this.board._pin,
        S = this.S;
      if (!MOVES || this.narrow() || !p || !p.on || p.zone !== S.zone) return null;
      var now = this._picNow && this._picNow.idx === S.idx && this._picNow.uses,
        soon = now || this.cfg.picHome === 'end' || this.picSoon(this.cfg.picStayLines),
        pp = soon && this.pinPlace({ x: 20, y: top, w: this.col() - 20, h: Math.max(1, bottom - top) }, box);
      if (window.__pinlog)
        window.__pinlog.push({
          t: Math.round(this.clock.t),
          call: 'keep',
          arg: soon
            ? (pp ? 'stays' : 'no place') +
              (now
                ? ', this line uses it'
                : this.cfg.picHome === 'end'
                  ? ', it follows the working until the end'
                  : ', a line soon after uses it')
            : 'not used soon',
          idx: S.idx,
        }); // why (board_timeline.js --pinlog)
      if (!pp) return null;
      this.pinShow(pp.dy);
      return this.look(pp.view, 650, 0);
    };
    // No line needs the picture beside it now (its zone is over, no room beside this line, or the words' rule says it is not used soon).
    // picHome 'used': home now, the old rule. 'end' (owner, 2026-11-13): it stays where it was put, beside the working of a moment ago, and
    // scrolls off with those rows; home only when the camera shows its home, at a new picture or at the lesson's end (P.pinWatch).
    P.pinLeave = function () {
      if (this.cfg.picHome !== 'end') return this.pinHide();
      var p = this.board && this.board._pin;
      if (window.__pinlog && p && p.on)
        window.__pinlog.push({
          t: Math.round(this.clock.t),
          call: 'leave',
          arg: 'stays where it is',
          idx: this.S && this.S.idx,
        });
    };
    // Is the picture used again within the next n lines (?pin=move's rule for staying)? The same signs as P.picUse, read from the lines' own
    // words: a thing of the picture a student can tell from a variable, two of its labels at once, or a laser or a hand of the line on it.
    P.picSoon = function (n, from) {
      // (from: the first line looked at, else the next one; the phone's band looks from a line stepped back to)
      var S = this.S,
        zone = S && S.zone && S.zone.box,
        list = this.route && this.route.items,
        self = this;
      if (!zone || !list) return false;
      var inZ = function (b) {
        return b && b.x + b.w > zone.x && b.x < zone.x + zone.w && b.y + b.h > zone.y && b.y < zone.y + zone.h;
      };
      var named = S.things
        .filter(function (th) {
          return th.zone && !th.q && inZ(th.box);
        })
        .map(function (th) {
          return th.keys;
        });
      var labels = {};
      (S.dlabels || []).forEach(function (dl) {
        if (inZ(dl.box)) labels[dl.k] = 1;
      });
      var onPic = function (r) {
        return typeof r === 'string' && /^(part|diagram|path|atom|ring):/.test(r);
      };
      var i0 = from != null ? from : S.idx + 1;
      for (var i = i0; i < list.length && i <= i0 + n - 1; i++) {
        var it = list[i],
          xl = (this.extra.lines && this.extra.lines[it.id]) || {},
          say = String(it.say || '');
        if (
          (xl.lasers || []).some(function (l) {
            return onPic(l.ref);
          }) ||
          (xl.hands || []).some(function (h) {
            return h.do === 'sketch' || [h.ref, h.from, h.to, h.near].concat(h.refs || []).some(onPic);
          })
        )
          return true;
        var g = spokenGroups({
            words: say
              .split(/\s+/)
              .filter(Boolean)
              .map(function (w) {
                return { w: w };
              }),
          }).map(function (x) {
            return x.k;
          }),
          weak = {};
        for (var j = 0; j < g.length; j++) {
          var lk = labels[g[j]] ? g[j] : LC.labelKey(g[j]);
          if (labels[lk]) weak[lk] = 1;
          if (
            named.some(function (ks) {
              for (var m = 0; m < ks.length; m++) if (g[j + m] !== ks[m]) return false;
              return true;
            })
          )
            return true;
        }
        if (Object.keys(weak).length >= 2) return true;
      }
      return false;
    };
    // The picture is in use now (a sentence names it, a mark goes on it), on a laptop: in view where it is, or with the working when both fit a
    // readable frame (P.picView's first choice), else its copy beside the working. Returns false when none of these can be had, true when it
    // shows already, or the camera's move.
    P.pinPic = function () {
      var S = this.S,
        z = S && S.zone && S.zone.box,
        v = this.teacherView || this.board.view,
        p = this.board._pin,
        W = this.readableW();
      if (!z || this.narrow() || !CAM2) return false;
      if (this.shownShare(z, v) >= 0.5 || (p && p.on && p.zone === S.zone && this.shownShare(p.box, v) > 0.9))
        return true;
      var line = this.lastRow();
      if (!line) return false;
      var zp = { x: z.x - 30, y: z.y - 30, w: z.w + 60, h: z.h + 60 },
        both = this.board.fit(rt.WB.union(zp, line), 24); // its labels may stand a little outside its box
      if (both.w <= W && both.w <= this.sizeCap(both)) return this.look(this.fair(both, { keep: zp }), 550, 0);
      var pp = this.pinPlace(line);
      if (!pp) return false;
      this.pinShow(pp.dy);
      return this.look(pp.view, 550, 0);
    };
    // ---------- the picture pinned above the working on a phone (owner, 2026-11-12: "pin the picture above the working on the phone") ----------
    // A phone has no room beside its column: its readable frame IS the column, so the picture and the working never shared the screen (PICTURE
    // OFF 5-15 times in every rh5 lesson, the decisive taps with no picture, his marks on the picture drawn off screen: rh5 review F2). While
    // the lesson uses the picture, the REAL picture stands in a band across the top of the board and the working is framed below it:
    //  - the same picture, not a copy: the board's own layers (as ?pin=move), with its home cut out of the board while it is up, so there is
    //    one picture; parts drawn and his rings, traces and the laser on it show in the band as they happen (the tool layer is in it too);
    //  - the band is the board's `inset` (Board.setView): every frame (fit, readable, clearEdges, the tray, the end) is the part under it, so
    //    no frame puts ink under the band; the board's own height never changes;
    //  - shown by the laptop's rule (P.picUse for this line's sentences, his moves and pointers on it; P.picSoon: kept while a line within
    //    cfg.picStayLines uses it), from P.picVisits, P.showing and drawing on it; home when no line soon uses it, at a new picture, the end,
    //    or when the camera shows its home (one picture);
    //  - sized by P.bandFit: never below the scale that keeps its smallest writing as readable as READABLE keeps a label's subscript, never
    //    above the working's own scale, never taller than cfg.bandMax of the stage (tools/rules/picture-frame.json `phone_band`); a picture that
    //    can't be both keeps the old rule (the camera visits it);
    //  - it glides from where it is on screen (its home, or just past the edge on its home's side) into the band, and back the same way.
    // Laptop: never (narrow() only; inset 0 = the board exactly as before).
    P.bandG = function () {
      var b = this.board;
      if (b._band && b._band.el.parentNode) return b._band;
      var NS = 'http://www.w3.org/2000/svg',
        XL = 'http://www.w3.org/1999/xlink';
      var mk = function (n, a, p) {
        var e = document.createElementNS(NS, n);
        Object.keys(a).forEach(function (k) {
          e.setAttribute(k, a[k]);
        });
        if (p) p.appendChild(e);
        return e;
      };
      var use = function (id, p) {
        var u = mk('use', { href: '#' + id }, p);
        u.setAttributeNS(XL, 'xlink:href', '#' + id);
        return u;
      };
      if (!b.toolLayer.id) b.toolLayer.id = b.uid + 'tools';
      var el = document.createElement('div');
      el.className = 'l5-band';
      el.setAttribute('aria-hidden', 'true');
      el.setAttribute('data-nb', 'skip');
      var bg = document.createElement('i');
      bg.className = 'l5-band-bg';
      el.appendChild(bg);
      var svg = mk('svg', { class: 'l5-band-pic', preserveAspectRatio: 'xMidYMid meet' }, el),
        defs = mk('defs', {}, svg);
      var cp = mk('clipPath', { id: b.uid + 'bandclip', clipPathUnits: 'userSpaceOnUse' }, defs),
        inner = mk('g', { 'clip-path': 'url(#' + cp.id + ')' }, svg);
      [b.under, b.notes, b.ink, b.over].forEach(function (L, i) {
        if (!L.id) L.id = b.uid + 'layer' + i;
        use(L.id, inner);
      });
      if (b.spotMirror) b.spotMirror(inner); // the spotlight's dim, as in P.pinG
      use(b.toolLayer.id, inner);
      var hc = mk('clipPath', { id: b.uid + 'bandhome', clipPathUnits: 'userSpaceOnUse' }, b.defs); // its home, cut out of the board while it is up
      b.svg.parentNode.insertBefore(el, b.svg.nextSibling);
      b._band = {
        el: el,
        bg: bg,
        svg: svg,
        clip: mk('rect', {}, cp),
        home: mk('path', { 'clip-rule': 'evenodd' }, hc),
        homeId: hc.id,
        on: false,
        k: 0,
        h: 0,
        cur: null,
      };
      return b._band;
    };
    // A screen point in the band: the point of the picture it shows (taps, the answer spots), else null
    P.bandAt = function (cx, cy) {
      var B = this.board && this.board._band;
      if (!B || !B.on || !B.f) return null;
      var r = B.svg.getBoundingClientRect(),
        vb = B.svg.viewBox.baseVal;
      if (!(r.width > 0) || cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
      return { x: vb.x + ((cx - r.left) * vb.width) / r.width, y: vb.y + ((cy - r.top) * vb.height) / r.height };
    };
    // Stage px of board point (cx, cy) of a thing (box) on the picture in the band, or null
    P.bandSpot = function (box, cx, cy) {
      var B = this.board && this.board._band,
        z = B && B.on && B.zb,
        f = B && B.f,
        pad = 16;
      if (
        !z ||
        !f ||
        !box ||
        box.x < z.x - 20 ||
        box.y < z.y - 20 ||
        box.x + box.w > z.x + z.w + 20 ||
        box.y + box.h > z.y + z.h + 20
      )
        return null;
      return { x: f.x + (cx - z.x + pad) * f.k, y: f.y + (cy - z.y + pad) * f.k, k: f.k };
    };
    // A frame for the part under the band: the board's shape there, its foot kept (the line being written is at the foot), and no edge
    // through a line. P.phoneFloor keeps a frame's corner and can leave it taller than that part: its top then lay under the band, ink hidden
    // there and the band's edge through a row (Q76, first try: CUT at the band twice).
    // Every frame while the band is up is planned for the part under it (coordinator, 2026-11-13): a frame of the working shows as many of the
    // recent rows as it can with the line being written in view, so a row the band would cover comes down under it while the frame has room
    // below its line (more than cfg.bandRoom units, the room a frame keeps there for what he writes next); the frame may start above the
    // board's first row (blank board under the band is fine, ink is not: the board's bounds reach up for it, P.bandInset). With the band
    // over the top of a frame planned for the whole stage, his "Given" rows went under it while two thirds of the board below were empty
    // (Q77 rh5, phonepin first pictures). `keep`: what a visit frames (a box of his hand's, P.look with a pad): only kept in, edges clear.
    P.bandView = function (v, keep) {
      if (!v || !this.bandUp()) return v;
      var st = this.$('.l5-stage'),
        W = st.clientWidth,
        Hw = st.clientHeight - this.bandPx();
      if (!(W > 0 && Hw > 0)) return v;
      var h = (v.w * Hw) / W,
        row = this.lastRow();
      if (Math.abs(h - v.h) >= 1) v = { x: v.x, y: v.y + v.h - h, w: v.w, h: h };
      // (not while a question is open: the room under its line is the answer tray's, P.clearTray; bringing rows down put the asked line
      // under the tray, TRAY COVER on 8 of 11 lessons in the first try)
      if (!keep && row && !this._asking) {
        var bu = (this.bandPx() * v.w) / W,
          top = v.y;
        var hid = this.inkRows().filter(function (r) {
          return r.y < top && r.y + r.h > top - bu && r.x < v.x + v.w && r.x + r.w > v.x;
        });
        var room = v.y + v.h - (row.y + row.h) - this.cfg.bandRoom;
        if (hid.length && room > 0) {
          // the highest of those rows whose top the room can reach, and the frame's edges kept off rows with it and the line both in (a keep
          // of the line alone let P.clearEdges put the frame straight back, its nearest clean place being where it was: Q84 first try)
          // (a box taller than the room, as the sticky note, comes down as far as the room allows: its lower lines are ink too)
          var ny = Math.max(
            Math.min.apply(
              null,
              hid.map(function (r) {
                return r.y;
              }),
            ) - 12,
            top - room,
          );
          v = { x: v.x, y: ny, w: v.w, h: v.h };
          return this.clearEdges(this.board.clampView(v), rt.WB.union({ x: row.x, y: ny + 14, w: 1, h: 1 }, row));
        }
      }
      return this.clearEdges(this.board.clampView(v), keep || row || undefined);
    };
    P.bandUp = function () {
      var B = this.board && this.board._band;
      return !!(B && B.on && this.S && B.zone === this.S.zone);
    };
    P.bandPx = function () {
      var B = this.board && this.board._band;
      return B && B.on && B.f ? B.f.h : 0;
    }; // the height the band takes (P.fitShape, P.phoneFloor)
    // Its size for picture box z: { k: px a board unit, w, h: the picture's px, x, y: its place in the stage, h: the band's height }, or null
    // when no band can show it readable. Floor: the smallest writing in it (P.sizeCap's list) as readable as READABLE keeps a label's
    // subscript. Ceiling: the working's own scale (the picture is never bigger than the board it was drawn on), the stage's width less
    // cfg.bandSide a side, and cfg.bandMax of the stage's height.
    P.bandFit = function (zone) {
      var st = this.$('.l5-stage'),
        W = st && st.clientWidth,
        H = st && st.clientHeight,
        c = this.cfg,
        pad = 16,
        b = this.board;
      if (!zone || !(W > 0 && H > 0)) return null;
      var z = this.bandInk(zone),
        zw = z.w + 2 * pad,
        zh = z.h + 2 * pad;
      // the smallest writing inside it (a label's subscript, 16 units, is the usual floor; a picture of 26-unit labels alone may be smaller)
      var inZ = (b._sizes || []).filter(function (q) {
        var x = q.box;
        return (
          q.g.isConnected &&
          x.x >= z.x - pad &&
          x.x + x.w <= z.x + z.w + pad &&
          x.y >= z.y - pad &&
          x.y + x.h <= z.y + z.h + pad
        );
      });
      var s = inZ.reduce(function (m, q) {
          return Math.min(m, q.size);
        }, Infinity),
        need = s < Infinity ? c.bandTextPx / s : READABLE;
      // (the working's scale as a phone frames its column, P.readableW: steady, so the band does not change size with every frame's width;
      // read from the frame of the moment it grew and shrank by a few px each line and its edge cut a row, Q78 first tries)
      var rw = this.readableW(),
        work = rw > 0 && rw < Infinity ? W / rw : READABLE;
      var k = Math.min((W - 2 * c.bandSide) / zw, (c.bandMax * H - 2 * c.bandGap) / zh, Math.max(work, need));
      if (k < need - 1e-6) return null;
      var w = zw * k,
        h = zh * k;
      return {
        k: k,
        w: w,
        h: Math.min(Math.ceil(h + 2 * c.bandGap), Math.floor(c.bandMax * H)),
        pw: w,
        ph: h,
        x: (W - w) / 2,
        y: c.bandGap,
        need: need,
        ib: z,
        zs: this.bandKey(zone),
      };
    };
    // What the band shows: the picture's own ink (every piece of the board's layers that lies inside its zone), not the zone, which is the
    // lesson's whole box (470 x 520 units in nine of ten lessons) with empty board round a smaller drawing: shown at a readable scale the box
    // took 55% of a phone's board, the drawing about 30-45% (measured, 2026-11-12). The zone when nothing is drawn yet.
    P.bandInk = function (z) {
      var b = this.board,
        m = 24,
        u = null;
      [b.under, b.notes, b.ink, b.over].forEach(function (L) {
        for (var e = L.firstChild; e; e = e.nextSibling) {
          var q;
          try {
            q = b.boxOf(e);
          } catch (er) {
            continue;
          }
          if (
            !(q.w > 0 || q.h > 0) ||
            q.x < z.x - m ||
            q.y < z.y - m ||
            q.x + q.w > z.x + z.w + m ||
            q.y + q.h > z.y + z.h + m
          )
            continue;
          u = u ? rt.WB.union(u, q) : q;
        }
      });
      var B = b._band,
        x = B && B.zone === (this.S && this.S.zone) && B.extra; // a helper of his hand that reaches past the picture (P.bandReach)
      if (x) u = rt.WB.union(u || z, x);
      return u || z;
    };
    // His hand's helper (a sketch) that reaches past the picture: the band takes it in while it is up. True when the band shows both.
    P.bandReach = function (r) {
      if (!r || !this.narrow() || !this.bandShow() || !this.bandUp()) return false;
      var B = this.board._band;
      B.extra = B.extra ? rt.WB.union(B.extra, r) : r;
      B.zs = '';
      this.bandSize();
      return this.bandUp();
    };
    P.bandKey = function (z) {
      return [z.x, z.y, z.w, z.h].join(',') + '|' + this.counts().join(',');
    }; // changes when the picture grows or more is drawn
    // The board keeps `px` at its top for the band: the camera's shape is the part under it, and the view (and the frame he is going to) are
    // said again for that shape with their foot and width kept, so nothing on the board moves (Board.setView anchors the view's foot).
    P.bandInset = function (px) {
      var b = this.board,
        st = this.$('.l5-stage'),
        W = st.clientWidth,
        H = st.clientHeight;
      if (!(W > 0 && H > 0)) return;
      var re = function (v) {
        if (!v || !(v.w > 0)) return v;
        var k = W / v.w,
          h = (H - px) / k;
        return { x: v.x, y: v.y + v.h - h, w: v.w, h: h };
      };
      var gliding = !!b._glide;
      b.inset = px;
      // the frame may start above the board's first row while the band is up (P.bandView): the band then lies over blank board, not ink
      if (px > 0) {
        if (b._y0band == null) b._y0band = b.bounds.y0;
        b.bounds.y0 = b._y0band - (px * this.readableW()) / W;
      } else if (b._y0band != null) {
        b.bounds.y0 = b._y0band;
        b._y0band = null;
      }
      this.fitShape();
      b.aspect = W / Math.max(1, H - px); // (fitShape keeps an aspect within 0.01: exactly this one)
      if (this.teacherView) this.teacherView = re(this.teacherView);
      if (this._last && this._last.rect && this._last.pad === 0) this._last = { rect: re(this._last.rect), pad: 0 };
      if (gliding && this.teacherView) b.glide(this.teacherView, 450);
      else b.setView(re(b.view));
    };
    // A rect in stage px where the picture box z is drawn now (its home, at the camera's scale)
    P.bandHome = function (z, v) {
      var st = this.$('.l5-stage'),
        m = this.board.viewMap(st.clientWidth, st.clientHeight, v || this.board.view),
        pad = 16;
      if (!m) return null;
      return {
        x: m.ox + (z.x - pad - m.v.x) * m.k,
        y: m.oy + (z.y - pad - m.v.y) * m.k,
        w: (z.w + 2 * pad) * m.k,
        h: (z.h + 2 * pad) * m.k,
      };
    };
    // Where a glide in starts (or a glide home ends): its home on screen, else just past the stage's edge on its home's side, so the whole
    // glide is seen and nothing pops up out of nothing (as P.pinEdge on a laptop)
    P.bandEdge = function (r) {
      var st = this.$('.l5-stage'),
        W = st.clientWidth,
        H = st.clientHeight,
        e = this.cfg.picEdge;
      if (!r) return null;
      var out = { x: r.x, y: r.y, w: r.w, h: r.h };
      if (r.x + r.w > 0 && r.x < W && r.y + r.h > 0 && r.y < H) return out; // on screen
      if (r.x >= W) out.x = W + e;
      else if (r.x + r.w <= 0) out.x = -r.w - e;
      if (r.y >= H) out.y = H + e;
      else if (r.y + r.h <= 0) out.y = -r.h - e;
      return out;
    };
    // One glide of the band (the lesson clock: pause holds it): its background from height h0 to h1, the picture from rect a to its place f
    // (or, going home, from its place to rect a), eased in-out with the laptop's lift. Each frame says where it is (B.cur, data-box: the
    // detectors read it).
    P.bandGlide = function (B, k, a, f, h0, h1, ms, home) {
      var self = this,
        lift = this.cfg.picLift,
        ck = this.board.clock || this.clock;
      var to = { x: f.x, y: f.y, w: f.pw, h: f.ph };
      var from = home ? to : a,
        end = home ? a : to;
      var px = from && end ? Math.hypot(end.x - from.x, end.y - from.y) : 0;
      if (ms > 0 && px > 0)
        ms = Math.max(
          ms * Math.max(0.8, Math.min(1.25, Math.sqrt(px / this.cfg.picRefPx))),
          (2000 * px) / this.cfg.picMaxPx,
        );
      var put = function (t) {
        var e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,
          s = t >= 1 || !px ? 1 : 1 - lift * Math.min(1, px / 300) * Math.sin(Math.PI * t);
        var r =
          from && end
            ? {
                x: from.x + (end.x - from.x) * e,
                y: from.y + (end.y - from.y) * e,
                w: from.w + (end.w - from.w) * e,
                h: from.h + (end.h - from.h) * e,
              }
            : to;
        r = { x: r.x + (r.w * (1 - s)) / 2, y: r.y + (r.h * (1 - s)) / 2, w: r.w * s, h: r.h * s };
        B.cur = r;
        B.svg.style.transform =
          'translate(' +
          (r.x - to.x).toFixed(1) +
          'px,' +
          (r.y - to.y).toFixed(1) +
          'px) scale(' +
          (r.w / to.w).toFixed(4) +
          ')';
        B.bg.style.height = (h0 + (h1 - h0) * e).toFixed(1) + 'px';
        B.el.setAttribute('data-px', [r.x, r.y, r.w, r.h].map(Math.round).join(','));
      };
      if (!(ms > 0)) {
        put(1);
        return Promise.resolve();
      }
      put(0);
      return ck.animate(ms, function (t) {
        if (B.k === k) put(t);
      });
    };
    // The picture into the band (true), or true when it is in view where it is, or false when no band can show it readable (the old rule then)
    P.bandShow = function () {
      var S = this.S,
        z = S && S.zone && S.zone.box,
        b = this.board,
        c = this.cfg;
      if (
        !CAM2 ||
        !z ||
        !b ||
        !this.narrow() ||
        this.ui.dataset.layout === 'phone' ||
        (!(S.drawn || []).length && !S.mol)
      )
        return false; // the phone's own layout keeps the question in sight above the board and the board's shape fixed (ADR 0077): no band
      var B = b._band;
      if (B && B.on && B.zone === S.zone) {
        B.last = S.idx;
        B.hideAt = null;
        B.armed = false;
        this.bandSize();
        return true;
      }
      // its home is in the frame (where the camera is and where it is going: a frame set while the student decides does not move the board)
      if (this.shownShare(z, this.teacherView || b.view) >= 0.5 && this.shownShare(z, b.view) >= 0.5) return true;
      var f = this.bandFit(z);
      if (!f) {
        if (window.__pinlog)
          window.__pinlog.push({
            t: Math.round(this.clock.t),
            call: 'band',
            arg: 'no room (too big to be readable in the band)',
            idx: S.idx,
          });
        return false;
      }
      B = this.bandG();
      var from = B.leaving && B.cur ? B.cur : this.bandEdge(this.bandHome(f.ib)),
        h0 = parseFloat(B.bg.style.height) || 0,
        k = ++B.k,
        pad = 16;
      B.on = true;
      B.leaving = false;
      B.homeWant = false;
      B.hideAt = null;
      B.extra = null;
      B.zone = S.zone;
      B.zb = z;
      B.idx = B.last = S.idx;
      B.f = f;
      B.zs = f.zs;
      this.bandPlace(B, f.ib, f);
      B.home.setAttribute(
        'd',
        'M-100000,-100000H100000V100000H-100000Z M' +
          (z.x - pad) +
          ',' +
          (z.y - pad) +
          'h' +
          (z.w + 2 * pad) +
          'v' +
          (z.h + 2 * pad) +
          'h' +
          (-z.w - 2 * pad) +
          'Z',
      );
      b.world.setAttribute('clip-path', 'url(#' + B.homeId + ')');
      B.el.setAttribute('data-home', [z.x - pad, z.y - pad, z.w + 2 * pad, z.h + 2 * pad].map(Math.round).join(',')); // its home, cut out (the detectors: nothing there is seen)
      B.el.classList.add('on');
      var st1 = this.$('.l5-stage');
      this._bandStage = st1.clientHeight + 'x' + st1.clientWidth;
      this.bandInset(f.h);
      // the working's frame planned for the part under the band (P.bandView), glided on the lesson clock as the band comes: one motion
      if (this.teacherView) this.look(this.teacherView, STILL ? 0 : c.picMoveMs, 0);
      this.bandWatch();
      if (window.__pinlog)
        window.__pinlog.push({
          t: Math.round(this.clock.t),
          call: 'band',
          arg: 'show ' + Math.round(f.h) + ' px at ' + f.k.toFixed(3),
          idx: S.idx,
        });
      var self = this;
      this.bandGlide(B, k, from, f, h0, f.h, STILL ? 0 : c.picMoveMs, false).then(function () {
        if (B.k === k) self.bandReframe();
      });
      return true;
    };
    // the band's picture: its viewBox, clip, place and size for the picture box z at fit f
    P.bandPlace = function (B, z, f) {
      var pad = 16,
        vb = [z.x - pad, z.y - pad, z.w + 2 * pad, z.h + 2 * pad];
      B.svg.setAttribute(
        'viewBox',
        vb
          .map(function (n) {
            return n.toFixed(1);
          })
          .join(' '),
      );
      B.clip.setAttribute('x', vb[0]);
      B.clip.setAttribute('y', vb[1]);
      B.clip.setAttribute('width', vb[2]);
      B.clip.setAttribute('height', vb[3]);
      var s = B.svg.style;
      s.left = f.x.toFixed(1) + 'px';
      s.top = f.y.toFixed(1) + 'px';
      s.width = f.pw.toFixed(1) + 'px';
      s.height = f.ph.toFixed(1) + 'px';
      B.el.setAttribute('data-box', vb.map(Math.round).join(',')); // the picture it shows, board units (tools/visual_faults.js)
      B.el.setAttribute('data-k', f.k.toFixed(4));
    };
    // A picture that grows while it is up (drawn on, growZone): its band again (a new height glides; too big to stay readable: home)
    P.bandSize = function (now) {
      // now: the stage itself changed (P.fitShape): a band that no longer fits goes at once, never over a shorter stage
      var B = this.board._band,
        S = this.S,
        z = S.zone.box;
      if (!B || !B.on || B.zs === this.bandKey(z)) return;
      var f = this.bandFit(z);
      if (!f) {
        this.bandHide(now);
        if (now) this.bandReframe();
        return;
      } // (gone at once: the stage's top edge is the frame's again, kept off a row)
      var h0 = B.f.h,
        same =
          B.f.ib &&
          Math.abs(B.f.h - f.h) < 1 &&
          Math.abs(B.f.k - f.k) < 1e-3 &&
          Math.abs(B.f.x - f.x) < 0.5 &&
          ['x', 'y', 'w', 'h'].every(function (q) {
            return Math.abs(B.f.ib[q] - f.ib[q]) < 0.5;
          });
      if (same) {
        B.zs = f.zs;
        return;
      }
      B.f = f;
      B.zs = f.zs;
      B.zb = z;
      this.bandPlace(B, f.ib, f);
      var pad = 16;
      B.home.setAttribute(
        'd',
        'M-100000,-100000H100000V100000H-100000Z M' +
          (z.x - pad) +
          ',' +
          (z.y - pad) +
          'h' +
          (z.w + 2 * pad) +
          'v' +
          (z.h + 2 * pad) +
          'h' +
          (-z.w - 2 * pad) +
          'Z',
      );
      if (Math.abs(f.h - h0) < 1) {
        B.svg.style.transform = '';
        return;
      }
      this.bandInset(f.h);
      var k = ++B.k,
        self = this;
      this.bandGlide(B, k, null, f, h0, f.h, STILL ? 0 : 300, false).then(function () {
        if (B.k === k) self.bandReframe();
      });
    };
    // After the band has come (or changed size): the line being written is under it, or the band's edge runs through a row: the frame moves
    // by the least that shows the line below the band with no edge through a line (P.clearEdges), at the same scale
    P.bandReframe = function () {
      var tv = this.teacherView,
        row = this.lastRow(),
        b = this.board;
      if (!tv || this._dc || this.mode === 'done' || !this.narrow()) return; // (also after it has gone: the top edge is the stage's again)
      // a frame planned for a move of his hand stays while that move is up (P.handShow): the band going home only grows what is seen above
      // it, and re-framing the line here took the camera off the sketch he was drawing (Q79, Q77 rh5 phone: CAMERA CHURN)
      if (this.handHeld()) return;
      var v = { x: tv.x, y: tv.y, w: tv.w, h: tv.h };
      if (row && row.y < v.y + 8) v.y = row.y - 24;
      if (row && row.y + row.h > v.y + v.h - 8) v.y = row.y + row.h + 24 - v.h;
      v = this.clearEdges(b.clampView(v), row || undefined);
      if (this.differs(v, tv) || Math.abs(v.y - tv.y) > 2) this.look(v, 450, 0);
    };
    // Home when no line soon uses it, after cfg.bandHoldMs of the lesson clock in which nothing uses it: the words' rule (P.picSoon) and the
    // pointers' (an automatic pointer at a part a single label names) do not always agree, and a band sent home at a line's start came
    // straight back for that line's pointer 0.8-1.5 s later (Q82, Q76 first tries: a bounce). So it goes once the hold is over and a whole
    // line after the one that decided has passed with no use (P.bandWatch); any use meanwhile keeps it (P.bandShow).
    P.bandSoon = function () {
      var B = this.board && this.board._band;
      if (B && B.on && B.hideAt == null) {
        B.hideAt = this.clock.t + this.cfg.bandHoldMs;
        B.hideIdx = this.S ? this.S.idx : -1;
        B.armed = false;
      }
    };
    // Home (now: at once, a step back or another board)
    P.bandHide = function (now, bd) {
      var b = bd || this.board,
        B = b && b._band;
      if (!B || !B.on) return;
      var k = ++B.k,
        f = B.f,
        z = B.zb,
        mine = b === this.board,
        h0 = parseFloat(B.bg.style.height) || 0;
      B.on = false;
      B.homeWant = false;
      B.leaving = true;
      if (window.__pinlog)
        window.__pinlog.push({
          t: Math.round(this.clock.t),
          call: 'band',
          arg: 'hide' + (now ? ' at once' : ''),
          idx: this.S && this.S.idx,
          from: String((new Error().stack || '').split('\n')[2] || '').replace(
            /^.*lesson5\.js[^:]*:(\d+).*$/,
            'line $1',
          ),
        });
      if (mine) {
        this.bandInset(0);
        if (!now) this.bandReframe();
      } else b.inset = 0;
      var self = this,
        to = mine && f && f.ib ? this.bandEdge(this.bandHome(f.ib, this.teacherView || b.view)) : null;
      var done = function () {
        if (B.k !== k) return;
        b.world.removeAttribute('clip-path');
        B.el.classList.remove('on');
        B.el.removeAttribute('data-px');
        B.bg.style.height = '0px';
        B.svg.style.transform = '';
        B.leaving = false;
        B.cur = null;
      };
      this.bandGlide(B, k, to, f, h0, 0, STILL || now || !mine || !to ? 0 : this.cfg.picMoveMs, true).then(done);
    };
    // The band goes with what it was for: another board, a step back past where it came (unless that line or one soon after uses it), its
    // picture replaced, the lesson's end, the camera on its home. Watched on the clock, so no path that moves the camera has to know.
    P.bandWatch = function () {
      var self = this,
        b = this.board,
        B = b._band,
        last = -1e9;
      if (B.watch) return;
      B.watch = function (t) {
        if (!B.on || t - last < 200) return;
        last = t;
        var S = self.S;
        if (self.board !== b || !self.narrow()) return self.bandHide(true, b);
        if (!S || S.zone !== B.zone) return self.bandHide(!S);
        if (S.idx < B.idx) {
          if (self.picSoon(self.cfg.picStayLines + 1, S.idx)) B.idx = S.idx;
          else return self.bandHide(true);
        }
        if (self.mode === 'done') return self.bandHide();
        if (B.hideAt != null && self.clock.t >= B.hideAt && S.idx > B.hideIdx) {
          // a whole line with no use first: hidden at a line's start, that line's own sentence or pointer fetched it 0.5-1.9 s later (Q83, Q85).
          // So the line now begun is watched through (any use: P.bandShow keeps it), and it goes at the start of the one after.
          var usesNow = self.picSoon(1, S.idx) || (self._picNow && self._picNow.idx === S.idx && self._picNow.uses);
          if (usesNow) {
            B.hideAt = null;
            B.armed = false;
          } // (this line uses it: it stays)
          else if (!B.armed) {
            B.armed = true;
            B.hideIdx = S.idx;
          } else {
            B.hideAt = null;
            B.armed = false;
            return self.bandHide();
          }
        } // (and at a line's start: a use later in the deciding line brought it straight back, Q76)
        self.bandSize();
        if (
          self.shownShare(S.zone.box, self.teacherView || b.view) >= 0.5 &&
          self.shownShare(S.zone.box, b.view) >= 0.5
        )
          return self.bandHide(); // (the same test as P.bandShow's)
        // a frame left from before the band, or kept by a line that frames nothing (a drawing line), is planned again for the part under it
        // (P.bandView): his rows above the line stayed under the band with the board below empty (Q77 rh5, 86 s)
        var tv = self.teacherView;
        // Never a frame planned for a move of his hand (P.handShow: it went away from the sketch he had just drawn, Q79 rh5 phone), and never a
        // frame this watch planned itself: bandView is not idempotent, and planning its own result again moved the board up and down 3% every
        // half second for a whole line (Q79 rh5 phone line 10: 17 glides in 8 s)
        if (
          tv &&
          self.mode === 'talking' &&
          !self._dc &&
          !self.differs(b.view, tv) &&
          tv.w >= 0.88 * self.readableW() &&
          !self.handHeld() &&
          !(B.planned && !self.differs(tv, B.planned))
        ) {
          // (a frame of the working at the column's scale, not a zoomed visit)
          var pv = self.bandView(tv);
          if (pv && Math.abs(pv.y - tv.y) > 8) {
            self.teacherView = B.planned = pv;
            self._camT = self.clock.t;
            b.glide(pv, 450);
          }
        }
      };
      this.clock.tickers.push(B.watch);
    };
    // A view on `box` at the scale of view v (centred on it), or, when it doesn't fit in that, the box itself at no less than a readable scale
    P.viewOn = function (box, v) {
      if (box.w + 48 > v.w || box.h + 48 > v.h)
        return this.clearEdges(this.readable(this.board.fit(box, 24), box.y + box.h), box);
      return this.clearEdges(
        this.board.clampView({ x: box.x + box.w / 2 - v.w / 2, y: box.y + box.h / 2 - v.h / 2, w: v.w, h: v.h }),
        box,
      );
    };
    // The view a line is framed in, settled the way a student reads a board (pilot review, 2026-11-10): fitting the frame to the
    // board's shape spread the extra height above and below, so empty board piled up under the last line while the top edge
    // cut an earlier line in half (Q80: "k = 1/t ln a/(a−x)" sliced, 40% of the board empty below). The view moves up until
    // only a little room is left under the line being written, and its top edge never runs through a line: the line is shown
    // whole when that still keeps the current line in view, else the view starts just below it.
    P.wholeLines = function (v, bottom) {
      var below = 130,
        spare = v.y + v.h - (bottom + below);
      if (spare > 0) v = { x: v.x, y: v.y - spare, w: v.w, h: v.h };
      v = this.board.clampView(v);
      // his kept rows ("Given: ...") and the sticky note are writing too: once the camera scrolled with the working at a readable scale
      // instead of zooming out, its top edge ran through them (Q76 rehearsal, 2026-11-11)
      var S = this.S,
        note = S.note && S.note.box ? [{ box: S.note.box }] : [];
      (S.rows || [])
        .concat(note)
        .filter(function (row) {
          return row.box;
        })
        .sort(function (a, c) {
          return a.box.y - c.box.y;
        })
        .forEach(function (row) {
          var b = row.box;
          if (!b || row.drawn || !(b.y < v.y && b.y + b.h > v.y)) return;
          var up = v.y - (b.y - 10);
          v =
            v.y + v.h - up >= bottom + 30
              ? { x: v.x, y: v.y - up, w: v.w, h: v.h }
              : { x: v.x, y: b.y + b.h + 6, w: v.w, h: v.h };
        });
      // a view moved down below a row may reach past the board's written area: the board grows to it (empty board under the line),
      // or look's clampView pulled the view back up over the row it had just cleared (Q76 rehearsal, 2026-11-11)
      var B = this.board.bounds;
      if (v.y + v.h > B.y1) B.y1 = v.y + v.h;
      // and its bottom edge never through a line either (a line framed again below which others are written: a rewind, a replayed step)
      return this.clearEdges(v, { x: v.x, y: bottom - 40, w: 1, h: 40 });
    };
    // The writing a frame's edge must never run through (what the CUT detector measures, tools/visual_faults.js): every row of writing,
    // his kept rows among them, and the sticky note. Pictures are left out: the edge of a picture may lie off the view.
    P.inkRows = function () {
      var S = this.S;
      if (!S) return [];
      return (S.rows || [])
        .filter(function (r) {
          return r.box && !r.drawn;
        })
        .map(function (r) {
          return r.box;
        })
        .concat(S.note && S.note.box ? [S.note.box] : []);
    };
    // A view whose top or bottom edge runs through a row moves, at the same scale, to the nearest place where neither edge runs through any
    // row and `keep` (what the frame is for) is still in view; when there is none, its top edge alone is cleared; else it stays. Only P.frame's
    // own path had a rule like this (wholeLines, top edge only), and every other frame (the end of a lesson, help for an earlier line, a mistake,
    // a way's end, a pan to the picture) cut lines at its edges (audit 2026-11-10, finding 10). Moving one edge at a time off one row at a time
    // put the other edge, or the same edge, through the row next to it: rows touch (a tall fraction under another), so it is a search.
    P.clearEdges = function (v, keep) {
      var rows = this.inkRows().filter(function (b) {
          return b.h < v.h;
        }),
        B = this.board.bounds; // a row taller than the view: no edge can miss it
      var through = function (y) {
        return rows.some(function (b) {
          return b.y < y && b.y + b.h > y;
        });
      };
      var fits = function (y) {
        return !keep || (keep.y >= y - 1 && keep.y + keep.h <= y + v.h + 1);
      };
      if (!through(v.y) && !through(v.y + v.h)) return v;
      var tops = [];
      rows.forEach(function (b) {
        [b.y - 10, b.y - 2, b.y + b.h + 2, b.y + b.h + 6].forEach(function (y) {
          tops.push(y);
        }); // the top edge just off it
        [b.y - 6, b.y - 2, b.y + b.h + 2, b.y + b.h + 10].forEach(function (y) {
          tops.push(y - v.h);
        }); // the bottom edge just off it
      });
      var best = function (both) {
        var pick = null;
        tops.forEach(function (y) {
          if (y < B.y0 && v.h < B.y1 - B.y0) return; // above the board: clampView would bring it back down
          if (through(y) || (both && through(y + v.h)) || !fits(y)) return;
          if (pick == null || Math.abs(y - v.y) < Math.abs(pick - v.y)) pick = y;
        });
        return pick;
      };
      var y = best(true);
      if (y == null && through(v.y)) y = best(false);
      if (y == null) return v;
      v = { x: v.x, y: y, w: v.w, h: v.h };
      if (v.y + v.h > B.y1) B.y1 = v.y + v.h; // as in wholeLines: the board grows to a view moved down past its writing, or clampView undid the move
      return v;
    };
    // Every frame goes through the same rules as a line's own (P.frame): never wider than a student can read (older rows leave at the top
    // instead of everything shrinking), and no edge through a line. `bottom`: the line being written, kept just above the view's foot
    // (wholeLines); `keep`: what the frame is for, kept in view.
    P.fair = function (v, o) {
      o = o || {};
      var keep = o.keep || null,
        foot = o.bottom != null ? o.bottom : keep ? keep.y + keep.h : null;
      if (foot != null) v = this.readable(v, foot);
      return o.bottom != null ? this.wholeLines(v, o.bottom) : this.clearEdges(this.board.clampView(v), keep);
    };
    // A frame for `a` with `b` in it too (a help card and the line it explains, a mistake's line and the sticky note) only while both fit at a
    // readable scale: help for line 2 opened from the list on line 9 framed everything between them, far too small to read. Otherwise `a`
    // alone (`b` is lit by its spot or laser).
    // A view moved or widened so that `a` ends above the bottom `px` of the stage, where something lies over the board (the help banner, owner
    // 2026-11-11: it covered the help card's foot). Moved down when `a` still fits under the view's top that way, else widened from its top
    // (a little smaller), as finished() leaves room for the end card. The board grows to hold the view.
    P.roomUnder = function (v, a, px) {
      var H = this.$('.l5-stage').clientHeight;
      if (!(px > 0) || !v || H <= px * 2) return v;
      var k = (H - px) / H,
        bottom = a.y + a.h + 10;
      if (bottom <= v.y + v.h * k) return v;
      var down = bottom - v.h * k;
      if (down <= a.y - 10) v = { x: v.x, y: down, w: v.w, h: v.h };
      else {
        var h = (bottom - v.y) / k,
          w = (v.w * h) / v.h;
        v = { x: v.x - (w - v.w) / 2, y: v.y, w: w, h: h };
      }
      this.board.extend(v);
      return v;
    };
    P.lookBoth = function (a, b, ms, pad, under) {
      // under: stage px at the foot that something covers (P.roomUnder)
      var v = b ? this.board.fit(rt.WB.union(a, b), pad) : null;
      if (!v || v.w > this.readableW()) v = this.board.fit(a, pad);
      return this.look(this.roomUnder(this.fair(v, { keep: a }), a, under), ms, 0);
    };
    // The help card's frame (owner 2026-11-13, Q81 "Why is this line a plane?": "the line on which the spotlight is, is not in the view").
    // It used lookBoth: the line and the card fitted together, then roomUnder moved that frame DOWN until the card's foot cleared the help
    // banner, keeping only the card, so the line it explains went off the top (1366x768: its top 49 px above the view, the spotlight on
    // it lit off screen), and a phone never framed the line at all. Here the frame is made once from both boxes AND the banner: the line
    // at the top with HELP_TOP of board above it, the card's whole height under it ending above the banner, one view in the camera's shape
    // no wider than a student can read, the slack (if any) split above and below. When the two can't share a readable view the line still
    // comes first: the view starts above it at the readable scale, and each of the card's steps that would be written under the view's
    // foot is brought into view just before it is written (P.helpKeep). The card's box is its final size from the start (its rows are laid
    // out before it is shown), so the frame never moves while it fills: one glide.
    var HELP_TOP = 30,
      HELP_PAD = 16;
    // The line a help card explains, brought INTO the card (owner 2026-11-16, Q76 "Why do the two angles inside add up to A?": the card is written
    // under the last line of the working, the line it explains is several lines up, and a card plus that line is taller than a student can read
    // at once, so the camera showed the card and the line was out of view). When the two cannot share one readable view, a COPY of the line sits in
    // the card, under its tag and above its title; the original never moves and stays where it was; the copy is in the card's own group, so it
    // fades in with it and is wiped with it. One rule, no state: the copy exists exactly while the card does, and only when the line is too far to
    // be seen with it. Returns {lead, put(card)} or null (the line is near enough, or has no ink to copy).
    P.helpPin = function (host, hostBox, cardY, nSteps, under) {
      var L = host,
        segs = L && L.segs,
        b = this.board;
      if (
        !hostBox ||
        !segs ||
        !segs.length ||
        !segs.every(function (sg) {
          return sg.l && sg.l.g;
        })
      )
        return null;
      var H = this.$('.l5-stage').clientHeight,
        band = this.bandUp() ? this.bandPx() : 0;
      if (!(under > 0 && H > under * 2)) under = 0;
      var k = (H - under - band) / H;
      if (!(k > 0.2)) k = 1;
      var seen = Math.min(this.readableW() / b.aspect, b.view.h * 3) * k; // the height of board a student can read at once, above the banner
      var est = 92 + LH + nSteps * LH * 2.2 + 34; // a card's height before its rows are laid out
      if (cardY + est - (hostBox.y - HELP_TOP) <= seen) return null; // the line and the card fit one readable view: as before
      var lw = Math.max(1, hostBox.w - 56),
        lh = hostBox.h;
      var self = this;
      return {
        lead: Math.min(lh, 150) + 30,
        put: function (card, x, w) {
          var room = w - 44,
            sc = Math.min(1, room / lw, 150 / Math.max(1, lh));
          var g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          g.setAttribute('class', 'l5-help-pin');
          g.setAttribute(
            'transform',
            'translate(' + (x + 22 - hostBox.x * sc) + ',' + (card.box.y + 58 - hostBox.y * sc) + ') scale(' + sc + ')',
          );
          segs.forEach(function (sg) {
            g.appendChild(sg.l.g.cloneNode(true));
          });
          card.g.appendChild(g);
          return { x: x + 22, y: card.box.y + 58, w: lw * sc, h: lh * sc };
        },
      };
    };
    P.helpFrame = function (host, card, under, ms) {
      // a phone's picture band over the board's top (P.bandView keeps a frame's foot and drops the band's share from its top): the band and
      // the banner both take their share, or the line planned HELP_TOP under the top went under the band (phone: its top 1 px from the edge)
      var b = this.board,
        H = this.$('.l5-stage').clientHeight,
        band = this.bandUp() ? this.bandPx() : 0;
      if (!(under > 0 && H > under * 2)) under = 0;
      var k = (H - under - band) / H; // the share of the view the banner and the band leave
      if (!(k > 0.2)) {
        k = 1;
        under = 0;
        band = 0;
      }
      var top = (host ? Math.min(host.y, card.y) : card.y) - HELP_TOP,
        foot = card.y + card.h + HELP_PAD;
      var x0 = Math.min(card.x, host ? host.x : card.x) - HELP_PAD,
        x1 = Math.max(card.x + card.w, host ? host.x + host.w : 0) + HELP_PAD;
      var ar = b.aspect,
        w = Math.max(x1 - x0, ((foot - top) / k) * ar),
        R = this.readableW(),
        fits = w <= R;
      if (!fits) w = Math.max(x1 - x0, R); // the readable scale (wider only for a card wider than that)
      var h = w / ar,
        slack = fits ? h * k - (foot - top) : 0;
      var v = { x: (x0 + x1) / 2 - w / 2, y: top - Math.min(slack / 2, 60), w: w, h: h };
      b.extend(v);
      // no edge through a row, but only by moves that keep what it is for: line and card above the banner, or (no room) the line
      v = this.clearEdges(v, {
        x: v.x,
        y: top,
        w: 1,
        h: fits ? (foot - top) / k : (host ? host.y + host.h - top : 0) + HELP_TOP,
      });
      if (band) v = { x: v.x, y: v.y - (v.h * band) / H, w: v.w, h: v.h }; // bandView then brings its top down to where it was planned
      b.extend(v);
      this._helpK = band ? (H - under - band) / (H - band) : k;
      this._helpFits = fits; // helpKeep reads the view as shown (under the band)
      return this.look(v, ms, 0, {
        x: x0,
        y: top,
        w: 1,
        h: fits ? foot - top : (host ? host.y + host.h - top : 0) + HELP_TOP,
      });
    };
    // A step of a card that P.helpFrame could not show whole: before it is written, the view moves down by the least that shows its last
    // row above the banner (one glide, the pen waits for it), so nothing is ever written out of sight. A frame that shows it: nothing.
    P.helpKeep = function (foot, under) {
      var v = this.teacherView || this.board.view,
        k = this._helpK || 1;
      if (foot == null || foot + HELP_PAD <= v.y + v.h * k) return Promise.resolve();
      var nv = { x: v.x, y: foot + HELP_PAD - v.h * k, w: v.w, h: v.h };
      this.board.extend(nv);
      return this.look(nv, 450, 0, { x: v.x + 1, y: foot - LH, w: 1, h: LH + HELP_PAD });
    };
    // Lay out a board line's pieces (hidden until written). A piece that would run past the column starts
    // a new row; a piece longer than the whole column is broken between words (never inside $maths$),
    // so nothing is ever written off the visible board. Phones get a narrower column (bigger letters).
    // A phone's column is never wider than its board can show at the readable scale (with room for the "?"): on a 346 px board the column's
    // 600 units, framed whole, put the writing at 0.52x, 7.7 px (Q84 at phone size, round 3). Narrower phones wrap a little more instead.
    P.col = function () {
      if (!this.narrow()) return this.cfg.col;
      var px = this.svg.clientWidth;
      return px > 0 ? Math.max(360, Math.min(this.cfg.colPhone, Math.floor(px / READABLE) - 60)) : this.cfg.colPhone;
    };
    // A formula's places to break: before each relation (=, ⇒, ≈, <, ≤ …) at its top level (no brace, bracket or \left open), never its
    // first; a word of text with maths in it, or a formula with no such place, stays whole ([t]).
    var MATH_REL =
      /^(=|<|>|\\(?:Rightarrow|implies|Longrightarrow|approx|le|ge|leq|geq|neq|equiv|propto|to)(?![a-zA-Z]))/;
    function mathBreaks(t) {
      var m = /^\$([^$]+)\$([.,;:]?)$/.exec(String(t));
      if (!m) return [t];
      var tex = m[1],
        out = [],
        from = 0,
        depth = 0;
      for (var i = 0; i < tex.length; i++) {
        var c = tex[i];
        if (c === '\\' && /^\\(left|right)(?![a-zA-Z])/.test(tex.slice(i))) {
          depth += tex.slice(i, i + 5) === '\\left' ? 1 : -1;
          i += 4;
          continue;
        }
        if (c === '{' || c === '(' || c === '[') depth++;
        else if (c === '}' || c === ')' || c === ']') depth--;
        else if (depth === 0 && i > 0 && tex.slice(from, i).trim() && MATH_REL.test(tex.slice(i))) {
          out.push(tex.slice(from, i).trim());
          from = i;
        }
        if (c === '\\' && tex[i + 1] && !/[a-zA-Z]/.test(tex[i + 1])) i++; // an escaped character (\{, \,) is not a bracket
      }
      out.push(tex.slice(from).trim());
      return out.length < 2
        ? [t]
        : out.map(function (p, k) {
            return '$' + p + '$' + (k === out.length - 1 ? m[2] : '');
          });
    }
    P.lay = function (segs) {
      var S = this.S,
        b = this.board,
        x = X0,
        out = [],
        col = this.col();
      if (S.under > 0) S.y += S.under; // the row before hung lower than a row's share
      S.under = 0;
      this.stepGap(null); // a new step stands a little apart from the one before (owner 2026-11-20)
      var top = S.y;
      function put(t, at, orig) {
        var l = b.line(t, x, S.y, { size: SIZE });
        if (x > X0 + 34 && l.end > col) {
          l.remove();
          S.y += LH;
          x = X0 + 34;
          l = b.line(t, x, S.y, { size: SIZE });
        }
        // tall maths (a limit, a matrix) takes the room it needs: rows are LH apart only while they fit
        var over = S.y - l.box.y - LH * 0.8;
        if (over > 0 && x <= X0 + 34) {
          l.remove();
          S.y += over;
          l = b.line(t, x, S.y, { size: SIZE });
        }
        // A row never sits over the one above it. The two allowances above ("rows are LH apart only while they fit", the share a tall row hangs below) each assume the
        // other row is ordinary: two tall rows in a row (a fraction with a fraction inside, then another) overlapped by up to a third of a line (Q76, 2026-11-08).
        // Only a real overlap moves a row (more than 6 units), so ordinary rows, whose boxes just touch, stay where they were.
        // ...measured on the ink, not the layout box: a big bracket (\left[ … \right] round a fraction) reaches past the box, so two rows' ink
        // touched and the notes page could not cut between their steps (Q84 rehearsal, notes p.3, round 3)
        var inkOf = function (ln) {
          var e = ln.box;
          try {
            var g = ln.g && ln.g.getBBox();
            if (g && g.height > 0) e = rt.WB.union(e, { x: g.x, y: g.y, w: g.width, h: g.height });
          } catch (er) {}
          return e;
        };
        var eb = inkOf(l),
          air = eb.h > TALL_ROW || S.prevTall ? TALL_AIR : 0; // plain rows, whose boxes just touch, stay where they were
        if (x <= X0 + 34 && S.prevBottom != null && eb.y < S.prevBottom + (air || -6)) {
          var push = S.prevBottom + air - eb.y;
          l.remove();
          S.y += push;
          l = b.line(t, x, S.y, { size: SIZE });
          eb = inkOf(l);
        }
        S.under = Math.max(S.under || 0, eb.y + eb.h - S.y - LH * 0.55);
        out.push({ l: l, items: l.paths, at: at, box: l.box, orig: orig, ink: eb });
        x = l.end + 12;
        return l;
      }
      segs.forEach(function (sg, i) {
        if (sg.nl && i > 0) {
          S.y += LH;
          x = X0 + 34;
        }
        var x0 = x,
          l = b.line(sg.t, x, S.y, { size: SIZE }),
          words = String(sg.t).split(/ (?=(?:[^$]*\$[^$]*\$)*[^$]*$)/);
        var tooLong = l.end - x0 > col - X0 - 34;
        l.remove();
        // one formula wider than the column (Q77 on a phone: "(K₁ + K₂) + (K₂ − K₁) = 8 + 4 ⇒ 2K₂ = 12" ran 100 units past it) breaks where a
        // teacher breaks it, before a relation at its top level, each part its own formula: words to the wrap below
        if (tooLong && words.length < 2) words = mathBreaks(sg.t);
        words = LC.glueUnits(words); // never break between a number and its unit ("1 L", Q82)
        // a word wider than the column (a compound's name, "1-(chloromethyl)-1,4-dimethylcyclohexane" on a phone) breaks after a hyphen or
        // a comma, as a chemist writes it on two lines, its pieces joined with no space: it ran off the board's edge and read as another name
        // (bug hunt 2026-11-13 item 1; detector SIDE CUT). Maths is never broken here.
        var tight = {},
          wide = col - X0 - 34;
        if (tooLong)
          words = words.reduce(function (acc, w) {
            if (/\$/.test(w) || !/[-,]./.test(w)) {
              acc.push(w);
              return acc;
            }
            var m = b.line(w, x0, S.y, { size: SIZE }),
              ww = m.end - x0;
            m.remove();
            if (ww <= wide) {
              acc.push(w);
              return acc;
            }
            w.split(/(?<=[-,])(?=.)/).forEach(function (pc, k, all) {
              if (k < all.length - 1) tight[acc.length] = 1;
              acc.push(pc);
            });
            return acc;
          }, []);
        if (!tooLong || words.length < 2) {
          put(sg.t, sg.at, i);
          return;
        }
        var perChar = (l.end - x0) / Math.max(1, sg.t.length),
          room = function () {
            return (col - x) / perChar;
          },
          cur = '',
          first = true;
        // The count of characters is only a first guess: the TeX of a formula is many characters and little ink, so a row of words after one
        // (Q76's first Key point: a fraction of sines, then "prism optically denser (higher refractive index…") was let run far past the column,
        // off a phone's board (phone leftovers, 2026-11-12). A row the count lets through is measured too, as P.noteRow and P.wrapAt do; a row
        // that fits is written exactly as before.
        var past = function (t) {
          var m = b.line(t, x, S.y, { size: SIZE }),
            e = m.end;
          m.remove();
          return e > col;
        };
        if (room() < 8) {
          S.y += LH;
          x = X0 + 34;
        }
        words.forEach(function (w, k) {
          var sep = tight[k - 1] ? '' : ' ';
          if (cur && (cur.length + 1 + w.length > room() || past(cur + sep + w))) {
            put(cur, first ? sg.at : null, i);
            first = false;
            S.y += LH;
            x = X0 + 34;
            cur = w;
          } else cur = cur ? cur + sep + w : w;
        });
        if (cur) put(cur, first ? sg.at : null, i);
      });
      var box = out.reduce(function (bb, s) {
        return rt.WB.union(bb, s.box);
      }, null);
      b.extend(box);
      S.prevBottom = out.length
        ? Math.max.apply(
            null,
            out.map(function (sg) {
              return sg.ink.y + sg.ink.h;
            }),
          )
        : S.prevBottom;
      if (out.length)
        S.prevTall = out.some(function (sg) {
          return sg.ink.h > TALL_ROW;
        });
      var self = this,
        beatNext = (this._beatN || 0) + 1; // written in the coming beat: not pointed at while being written
      out.forEach(function (sg) {
        (sg.l.parts || []).forEach(function (p) {
          if (/^\$/.test(p.str)) self.thing(termKey(p.str), { box: p.box, beat: beatNext });
        });
      });
      var L = {
        segs: out,
        box: box,
        top: top,
        bottom: S.y,
        endX: x,
        // a mark's words may now sit on two rows: find them in one piece, else across two neighbours
        findEnd: function (sub) {
          return out.length ? out[out.length - 1].l.findEnd(sub) : null;
        },
        // every copy of sub on the line's rows, in reading order ([{box, whole}], Board.line findAll): P.resolveRef picks the one he means
        findAll: function (sub) {
          return out.reduce(function (a, sg) {
            return sg.l.findAll ? a.concat(sg.l.findAll(sub)) : a;
          }, []);
        },
        find: function (sub, k) {
          var i, bb;
          for (i = 0; i < out.length; i++) {
            if (k != null && out[i].orig !== k) continue;
            bb = out[i].l.find(sub);
            if (bb) return { box: bb, i: i };
          }
          var ws = String(sub).split(' ');
          for (i = 0; i + 1 < out.length; i++) {
            if (k != null && out[i].orig !== k) continue;
            for (var c = 1; c < ws.length; c++) {
              var a1 = out[i].l.find(ws.slice(0, c).join(' ')),
                a2 = a1 && out[i + 1].l.find(ws.slice(c).join(' '));
              if (a2) return { box: rt.WB.union(a1, a2), i: i + 1, boxes: [a1, a2] };
            }
          }
          return null;
        },
      };
      S.y += LH;
      return L;
    };
    // ---------- the picture's colour on its symbols (ADR 0046) ----------
    // When i is teal on the picture, the i in "μo sin i = μg sin r" is teal too, so the eye joins the equation to the picture. Only
    // when it can't mislead (the owner, 2026-11-10: "only when needed, it should not confuse the student"):
    //   1. the symbol is a label on the picture, in a colour the lesson chose for it: blue, purple, teal or pink (never green or red,
    //      which mean right and wrong on this board, nor orange, the board's marks, nor ink);
    //   2. the picture is on the board for this line (its from..until), and that label has already been drawn;
    //   3. it is a symbol (a letter or Greek letter with an optional subscript, a few characters), not a phrase;
    //   4. the picture doesn't give the same symbol two colours.
    var LINK_TONES = { blue: 1, purple: 1, teal: 1, pink: 1 };
    // 5. never a unit: the board itself matches a symbol only where the line writes it in the same shape (italic variable m, never
    // the upright \mathrm{m} of metres; `mathHits` in board.js), so the variable keeps its colour beside its unit.
    P.linkTints = function (i) {
      var S = this.S;
      if (!this.cfg.linkColours || !S.zone || !S.zone.def || !this.ringZone(i)) return null;
      var laid = this.sceneLayout(S.zone.def),
        shown = {},
        by = {};
      if (!laid) return null;
      (S.drawn || []).forEach(function (d) {
        (d.show || []).forEach(function (n) {
          shown[n] = 1;
        });
      });
      laid.items.forEach(function (it) {
        if (it.type !== 'text' || !it.el) return;
        var t = String(it.t)
          .replace(/^\$|\$$/g, '')
          .trim();
        if (!/^(\\[a-zA-Z]+|[A-Za-z\u0370-\u03ff]{1,2})(_\{?[A-Za-z0-9]{1,3}\}?)?'?$/.test(t)) return; // one letter (or two: mg), Greek or \\mu, a subscript
        var k = termKey(t);
        (by[k] = by[k] || []).push({ t: t, tone: it.tone || 'ink', el: it.el });
      });
      var out = [];
      Object.keys(by).forEach(function (k) {
        var L = by[k],
          tones = L.map(function (x) {
            return x.tone;
          }).filter(function (v, j, a) {
            return a.indexOf(v) === j;
          });
        if (
          tones.length !== 1 ||
          !LINK_TONES[tones[0]] ||
          !L.some(function (x) {
            return shown[x.el];
          })
        )
          return;
        out.push({ tex: L[0].t, color: rt.WB.TONE[tones[0]] });
      });
      return out.length ? out : null;
    };

    // ---------- a line written step by step, as a teacher writes it (ADR 0046) ----------
    // A line often holds several steps ("f(−x) = … = … = f(x)"). Written in one go, the whole chain was on the board before he
    // explained the first step. Now each step is written on the words that say it. The steps come from the notation
    // (LessonCore.boardSteps) and the times from the spoken line (LessonCore.alignParts); the ink is the line already laid
    // out, so nothing on the board moves: only when each part of it is written changes. Used only when the sidecar doesn't
    // split the line itself, and only when the ink and the text agree on where the steps are (else written in one go).
    P.stepParts = function (L, it) {
      if (!this.cfg.steps || !L || !L.segs.length || it.type !== 'write') return;
      var plan = LC.boardSteps(it.board);
      if (plan.parts.length < 2) return;
      var found = [];
      for (var r = 0; r < L.segs.length; r++) {
        var st = L.segs[r].l.steps ? L.segs[r].l.steps() : null;
        if (!st) return;
        st.forEach(function (s) {
          found.push({ row: r, kind: s.kind, x: s.x, after: s.after });
        });
      }
      if (
        found.length !== plan.steps.length ||
        found.some(function (f, k) {
          return f.kind !== plan.steps[k].kind;
        })
      )
        return;
      var cuts = found
        .filter(function (f, k) {
          return plan.steps[k].keep;
        })
        .map(function (f) {
          return f;
        });
      plan.steps
        .filter(function (st) {
          return st.keep;
        })
        .forEach(function (st, k) {
          if (st.after && cuts[k].after != null) cuts[k] = { row: cuts[k].row, kind: cuts[k].kind, x: cuts[k].after };
        }); // a subject keeps its "="
      if (cuts.length !== plan.parts.length - 1) return;
      var at = LC.alignParts(plan.parts, it.say);
      var parts = plan.parts.map(function (p, k) {
        return { items: [], at: { i: at[k].i }, word: at[k].i, text: p.t, rows: {}, box: null };
      });
      var which = function (row, x) {
        var k = 0;
        while (k < cuts.length && (cuts[k].row < row || (cuts[k].row === row && cuts[k].x <= x))) k++;
        return k;
      };
      L.segs.forEach(function (sg, row) {
        sg.items.forEach(function (item) {
          var a = item.first && item.first(),
            b = (item.lastPt && item.lastPt()) || a;
          var k = a ? which(row, (a[0] + b[0]) / 2) : 0,
            x0 = a ? Math.min(a[0], b[0]) : sg.box.x,
            x1 = a ? Math.max(a[0], b[0]) : sg.box.x;
          parts[k].items.push(item);
          parts[k].rows[row] = 1;
          parts[k].box = rt.WB.union(parts[k].box, { x: x0, y: sg.box.y, w: Math.max(1, x1 - x0), h: sg.box.h });
        });
      });
      if (
        parts.some(function (p) {
          return !p.items.length;
        })
      )
        return;
      L.parts = parts;
      // when the ink under a box is written: the part holding the box's right end (a mark waits for what it marks)
      L.timeAt = function (box) {
        var row = 0;
        L.segs.forEach(function (sg, r) {
          if (box.y + box.h / 2 >= sg.box.y - 4) row = r;
        });
        var p = parts[which(row, box.x + box.w - 2)];
        return p ? p.t || 0 : 0;
      };
    };
    P.writePieces = function (ctx, L, token) {
      var self = this,
        prev = 0,
        list = L.parts || L.segs;
      var all = Promise.all(
        list.map(function (sg, i) {
          var t = !L.parts && i === 0 && !sg.at ? 0 : ctx.at(sg.at, null);
          sg.t = prev = t == null ? prev : Math.max(prev, t); // a piece never comes before the one written ahead of it
          // natural writing speed (never squeezed to beat the next word: the voice waits instead, see beat())
          return (sg.p = ctx.pen(
            sg.t,
            function () {
              if (token === self.run)
                return self.board.draw(sg.items, ctx.pace(self.board.paceFor(sg.items) * self.pen.write));
            },
            { kind: 'text', lead: self.pen.lead, nat: self.board.paceFor(sg.items) * self.pen.write },
          ));
        }),
      );
      if (L.parts) {
        // what reads a row's time or first piece (marks, the help dot) sees the steps' times
        L.segs.forEach(function (sg, r) {
          var p = L.parts.filter(function (x) {
            return x.rows[r];
          })[0];
          sg.t = p ? p.t : 0;
        });
        L.segs[0].p = L.parts[0].p;
      }
      return all;
    };
    // The box round the answer is the answer's (ADR 0053): a sidecar cue that boxes the reveal line (or a way's last line) is drawn in the
    // answer's colour, as answerMarks' own box is, whatever tone its writer left out (an old cue box took his hand's colour: Q80's answer was
    // boxed in orange beside a green tick).
    P.answerCues = function (it, cues) {
      var ws = ((this.route && this.route.items) || []).filter(function (x) {
        return x.type === 'write';
      });
      if (!it.reveal && !(this.route && this.route.way && ws.length && ws[ws.length - 1] === it)) return;
      (cues || []).forEach(function (q) {
        if (q.do === 'box' && !q.tone) q.tone = 'answer';
      });
    };
    P.cues = function (ctx, L, cues, token) {
      var self = this;
      // `find: "<text>#<n>"`: the nth time that text is written in the line, across its rows (a cancellation is often the second copy; refs have
      // the same through js/hand-moves.js)
      var nthFind = function (sub) {
        var m = /^(.*)#(\d+)$/.exec(sub || '');
        if (!m) return undefined;
        for (var i = 0, seen = 0; i < L.segs.length; i++)
          for (var k = 1; k < 50; k++) {
            var f = L.segs[i].l.find(m[1], k);
            if (!f) break;
            if (++seen === +m[2]) return { box: f, i: i };
          }
        return null;
      };
      return Promise.all(
        (cues || []).map(function (q) {
          var nth = nthFind(q.find),
            tgt = nth !== undefined ? nth : q.find ? L.find(q.find, q.seg) : { box: L.box, i: L.segs.length - 1 };
          if (!tgt) return null;
          // after the piece it marks (never before it is written), then on its own word
          var written =
            L.timeAt && q.find ? L.timeAt(tgt.box) : L.parts ? L.parts[L.parts.length - 1].t : L.segs[tgt.i].t;
          return ctx.pen(Math.max(ctx.at(q.at, 0.8) || 0, written || 0), function () {
            if (token !== self.run) return;
            ctx.will(650);
            var fw = String(q.find || '').replace(/#\d+$/, '');
            if (
              q.find &&
              !(L.segs[tgt.i].l.parts || []).some(function (p) {
                return /^\$/.test(p.str) && p.str.indexOf(fw) >= 0;
              })
            )
              self.thing(fw, { box: tgt.box });
            if (tgt.boxes)
              return Promise.all(
                tgt.boxes.map(function (bx) {
                  return self.mark(q.do, bx, { tone: q.tone });
                }),
              );
            return self.mark(q.do, tgt.box, { tone: q.tone });
          });
        }),
      );
    };
    P.lz = function (id) {
      var x = id && this.extra.lines && this.extra.lines[id];
      return (x && x.lasers) || null;
    }; // a line's `lasers`
    P.hz = function (id) {
      var x = id && this.extra.lines && this.extra.lines[id];
      return (x && x.hands) || null;
    }; // a line's `hands` (ADR 0046)
    P.pieces = function (it) {
      var x = this.extra.lines && this.extra.lines[it.id];
      if (x && x.board) return x.board;
      return [{ t: it.type === 'ask' ? String(it.board || '').replace(/\s*…\s*$/, '') : it.board }];
    };

    // nx: the item that follows this one, when it is not the next of the route (a case of an opening, a key point): null = nothing follows.
    // `after` is the pause the line leaves behind it (LC.pauseKind; guides/language.json `pauses`): its beat holds the lesson that long.
    P.item = async function (token, it, i, nx) {
      var self = this,
        S = this.S,
        b = this.board,
        TONE = rt.WB.TONE;
      var pauseAfter = PAUSES_OFF ? null : LC.pauseKind(it, arguments.length > 3 ? nx : this.route.items[i + 1]);
      this.liftSpot('answer'); // the answer's iris stays until the next line begins (P.solved)
      if (it.type === 'branch') {
        var cs = this.caseFor(it);
        // never opened: nothing at all at the opening, no line and no note on the board (owner, 2026-11-17): straight into the lesson
        for (var j = 0; j < cs.length; j++) {
          if (cs[j].shared) this.heardOpening(cs[j].shared); // R30: a shared lead-in, remembered across lessons
          if (cs[j].type === 'say' && !S.note) await this.note(token, cs[j]);
          else await this.item(token, cs[j], i, j + 1 < cs.length ? cs[j + 1] : this.route.items[i + 1]);
        }
      } else if (it.type === 'say') {
        if (LC.sayDraws(it, this.extra)) await this.sayDrawing(token, it, i, pauseAfter);
        else
          await this.beat(token, {
            after: pauseAfter,
            say: it.say,
            caption: it.caption,
            src: this.src(it.say),
            lasers: this.lz(it.id),
            hands: this.hz(it.id),
          });
      } else if (it.type === 'write') {
        var L = this.lay(this.pieces(it));
        if (!(this.extra.lines && this.extra.lines[it.id] && this.extra.lines[it.id].board)) this.stepParts(L, it); // the sidecar's own pieces win
        var tints = this.linkTints(i);
        if (tints)
          L.segs.forEach(function (sg) {
            if (sg.l.tint) sg.l.tint(tints);
          }); // the picture's colour on its symbols, only when it helps
        L.say = it.say;
        L.src = this.src(it.say); // "Say this step again" replays from these (ADR 0046)
        S.lines[it.id] = L;
        S.rows.push({ box: L.box, idx: S.idx, id: it.id });
        S.stepOn = it.id; // being said and written: "Didn't get it?" waits for its end (P.syncRaise)
        this.syncRaise();
        this.prepDiagram(it.id, i);
        await this.frame(L.top, L.bottom, i, L.box);
        var xl = (this.extra.lines && this.extra.lines[it.id]) || {},
          xc = xl.cues;
        this.answerCues(it, xc);
        // a Key point (remember / advice) is advice about any such question, not this board: no automatic pointing on it (a "N H two" in the
        // takeaway rang the molecule's atom and took the camera off the line being written, Q121 rehearsal, playerwave 2026-11-14). The data's
        // own `lasers` still point.
        await this.beat(token, {
          after: pauseAfter,
          say: it.say,
          caption: it.caption,
          src: this.src(it.say),
          writing: L,
          lasers: this.lz(it.id),
          hands: this.hz(it.id),
          track: true,
          noPoint: !!it.takeaway,
          plan: function (ctx) {
            return Promise.all([
              self.writePieces(ctx, L, token),
              self.cues(ctx, L, xc, token),
              self.drawFor(ctx, it.id, token),
              self.offerOnWord(ctx, it.id, L, token),
            ]).then(function () {
              if (xl.look === 'question' && token === self.run) self.focus('question');
            }); // he writes it first, then eyes to the question
          },
        });
        if (xl.look === 'question') this.focus(null, 400);
        this.stepDone(it.id);
        this.sideDot(it.id, L);
        if (it.reveal) {
          await this.solved(L, xc, token);
          await this.settleNote();
          if (this.ctx && this.ctx.onReveal) this.ctx.onReveal();
        }
      } else if (it.type === 'ask') {
        await this.ask(token, it, i);
      } else if (it.type === 'mistake') {
        if (!this.mistakeFor(it.when)) return;
        var m = this.mistakeSpec(it.when);
        // `track`: the ring and the laser each take their turn on the pen at their own word. As one job that waited for its words inside, the
        // plan held the pen from the line's start until its highlight was done, so every move of his hand on a mistake line (the slip written in
        // rough, rh5 trial T2, 2026-11-12) waited behind it: a trace on "check this line" came 4.7 s late (Q77 marked C).
        await this.beat(token, {
          after: pauseAfter,
          say: it.say,
          caption: it.caption,
          src: this.src(it.say),
          lasers: m && m.lasers,
          hands: m && m.hands,
          track: true,
          here: function () {
            var L0 = m && S.lines[m.line];
            return L0 ? L0.box : (S.note && S.note.mineBox) || null;
          },
          plan: function (ctx) {
            var LL = m && S.lines[m.line],
              tgt = LL && LL.find(m.find);
            var onNote =
              S.note && S.note.mine
                ? ctx.pen(
                    ctx.at(m && m.noteAt, 0.1),
                    function () {
                      if (token !== self.run) return;
                      var ring = b.mark('circle', S.note.mineBox, { tone: 'bad' }); // their answer, circled. It goes with the note: not on a notes page, where the note isn't
                      self.notNotes(ring);
                      return b.draw(ring, 420);
                    },
                    { kind: 'point', nat: 600 },
                  )
                : null;
            return Promise.all([
              onNote,
              tgt
                ? ctx.pen(
                    ctx.at(m.at, 0.6),
                    function () {
                      if (token !== self.run) return;
                      // the line with their card when both are readable at once; else the line at the scale he is writing at. lookBoth's fallback fits the
                      // line ALONE, and a one-line frame filled the stage at 3x (Q83 marked D: "f(3/2) = … = 21/4" in letters 90 px tall), leaving no room
                      // beside it for the rough work his hand does on this line (the slip written out, rh5 trial T2, 2026-11-12)
                      var both = LL && S.note && S.note.box ? b.fit(rt.WB.union(LL.box, S.note.box), 30) : null,
                        cur = self.teacherView || b.view;
                      if (LL && both && both.w <= self.readableW()) self.lookBoth(LL.box, S.note.box, 500, 30);
                      else if (
                        LL &&
                        cur &&
                        !(
                          LL.box.x >= cur.x &&
                          LL.box.y >= cur.y &&
                          LL.box.x + LL.box.w <= cur.x + cur.w &&
                          LL.box.y + LL.box.h <= cur.y + cur.h
                        )
                      )
                        self.look(
                          self.fair(
                            { x: cur.x, y: LL.box.y + LL.box.h / 2 - cur.h / 2, w: cur.w, h: cur.h },
                            { keep: LL.box },
                          ),
                          500,
                          0,
                        );
                      if (LL) {
                        S.handSpot = null;
                        b.spot([LL.box, S.note && S.note.box], { dim: 0.75, owner: 'mistake' });
                      } // this spot is the mistake's now: no hand spot's timer lifts it
                      // the laser yields to his hand as a line's lasers do (P.handFit: quicker when a move of his waits behind it): at its natural length
                      // it held the slip's rough note 3.3 s past its word (Q81 marked B)
                      return self
                        .pointOnPen(ctx, { box: tgt.box }, null, function (nat) {
                          self._handBack = 0;
                          return self.handFit(ctx, { do: 'trace' }, nat);
                        })
                        .then(function () {
                          if (token === self.run) return self.mark('highlight', tgt.box);
                        });
                    },
                    { kind: 'point', nat: self.cfg.laserMs + 700 },
                  )
                : null,
            ]);
          },
        });
        b.spot(null);
      } else if (it.type === 'point') {
        var toQ = !/^line:/.test(it.target || ''),
          pctx = null;
        // While he reads the question the board is softened. What the question gives and asks (a kept "Given:"/"Find:" row in this point's
        // `hands`) comes right AFTER the reading (cfg.givensAfterReading, W3, 2026-11-13): eyes back to the board, then he writes. With
        // ?givens=read it is written AT ITS WORD while he reads (ADR 0057): the board shows lit while that ink moves (P.showFocus,
        // 'question-soft'), then softens again. See cfg.givensAfterReading for the gate that kept the default.
        var pHands =
          this.hz(it.id) || (self.extra.points && self.extra.points[it.target] && self.extra.points[it.target].hands);
        var after =
          toQ && this.cfg.focusQuestion && this.cfg.givensAfterReading && pHands && pHands.length ? pHands : null;
        var trail =
          !after && toQ && this.cfg.focusQuestion && this.cfg.givensTrail && pHands && pHands.length ? pHands : null; // ?givens=trail
        // the probe's QUESTION UNLIT (tools/visual_faults.js) lets a lit board pass only while this line's own rows are being written
        this._readingRows = toQ && !after && pHands && pHands.length ? it.target : null;
        await this.beat(token, {
          after: pauseAfter,
          say: it.say,
          caption: it.caption,
          src: this.src(it.say),
          pointed: it.target,
          lasers:
            this.lz(it.id) ||
            (self.extra.points && self.extra.points[it.target] && self.extra.points[it.target].lasers),
          hands: after || trail ? null : pHands,
          track: true,
          plan: function (ctx) {
            var pa = self.extra.points && self.extra.points[it.target];
            pctx = ctx;
            var passP = trail
              ? new Promise(function (r) {
                  ctx._passRes = r;
                })
              : null;
            if (toQ && self.cfg.focusQuestion) self.focus('question'); // from his first word: eyes to the question, the board waits
            // the pointing takes its turn on the pen at its word, so his hand is free before it: a kept "Given:" row on an earlier word was
            // held behind a plan that waited for this word, and written only after it (2026-11-10)
            var qi = toQ ? self.qFirst(it.target, it.say) : null,
              tq = ctx.at(pa && pa.at, 0.12),
              t1 = qi != null ? ctx.at({ i: qi }) : null;
            var job = ctx.pen(
              t1 != null && t1 < tq ? t1 : tq,
              function () {
                if (token !== self.run) return;
                var ln = /^line:/.test(it.target || '') && S.lines[it.target.slice(5)];
                if (ln) return self.laserBox(ln.box); // a line on the board: point at it with the laser
                self.pointAt(it.target, ctx, it.say); // it follows his reading (P.qRead, P.qAlong); the pen is free at once
              },
              { kind: 'point', nat: self.cfg.laserMs + 300 },
            );
            if (trail) {
              // each row on its own word moved to when the underline has passed that part (P.qPassAt); a pointing with no underline: at its word
              // (the pointing job ends at once: the pen is free while the underline follows him; P.qLaserIn hands over its schedule, or `t => t`
              // when it draws none. Never left waiting: at the line's end, rows not yet scheduled come at their own words)
              ctx.waitFor(ctx.dur).then(function () {
                if (ctx._passRes)
                  ctx._passRes(function (t) {
                    return t;
                  });
              });
              var rows = passP.then(function (pass) {
                ctx._passRes = null;
                if (token !== self.run) return;
                var ct = Object.create(ctx);
                ct.at = function (spec, frac) {
                  var t = ctx.at(spec, frac);
                  return t == null ? t : pass(t);
                };
                return self.handsFor(ct, trail, token);
              });
              return Promise.all([job, rows]);
            }
            if (!after) return job;
            return Promise.resolve(job)
              .then(function () {
                return ctx.qRest;
              })
              .then(function () {
                if (token !== self.run) return;
                self.focus(null); // the reading is over: the board is lit again, then his hand writes
                return self.handsFor(ctx, after, token);
              });
          },
        });
        // what he read stays lit a moment after he has read it (qDwellMs), with the eyes still on the question: when he reads to his
        // line's last word, that moment comes after it, before the next line
        if (pctx && pctx.qRest) {
          await pctx.qRest;
          this.live(token);
        }
        this._readingRows = null;
        if (toQ) this.focus(null, 500);
        this.refold();
      } else if (it.type === 'ring') {
        if (!S.mol) {
          S.mol = await b.molecule(ringSpec(it), this.cfg.molX, Math.max(520, S.y + 100));
          S.molBox = rt.WB.union(S.mol.box, { x: S.mol.center.x - 190, y: S.mol.center.y - 190, w: 380, h: 380 });
          S.zone = { from: i, until: -1, box: S.molBox };
          b.extend(S.molBox);
          S.mol.named.forEach(function (n) {
            self.thing(n.text, { box: n.box, zone: true, beat: (self._beatN || 0) + 1 });
          });
        }
        await this.frame(S.y - LH, S.y - LH, i, null, true);
        await this.beat(token, {
          say: it.say,
          caption: it.caption,
          src: this.src(it.say),
          lasers: this.lz(it.id),
          hands: this.hz(it.id),
          plan: function (ctx) {
            var ra = (self.extra.ring && self.extra.ring.labelsAt) || []; // when each group's label is spoken
            var labs = S.mol.labels,
              half = Math.ceil(labs.length / 2),
              tLab = ctx.at(ra[0], 0.45);
            return b
              .draw(S.mol.bonds, Math.max(900, tLab - ctx.now() - 150))
              .then(function () {
                return ctx.waitFor(tLab);
              })
              .then(function () {
                return b.draw(labs.slice(0, half), 700);
              })
              .then(function () {
                return ctx.waitFor(ctx.at(LC.numWords(1), 0.6));
              })
              .then(function () {
                return b.draw(self.ringNumber(1), 350);
              })
              .then(function () {
                return ctx.waitFor(ctx.at(ra[1], 0.7));
              })
              .then(function () {
                return b.draw(labs.slice(half), 700);
              })
              .then(function () {
                return ctx.waitFor(ctx.at(LC.numWords(2), 0.9));
              })
              .then(function () {
                return b.draw(self.ringNumber(2), 350);
              });
          },
        });
      } else if (it.type === 'ringmark') {
        if (!S.mol) return;
        await this.frame(S.y - LH, S.y - LH, i, null, true);
        var pos =
          it.mark === 'label' && !it.label
            ? it.pos.filter(function (p) {
                return p > 2;
              })
            : it.pos; // 1 and 2 came with the ring
        if (it.label && (it.mark === 'label' || it.mark === 'cross'))
          pos.forEach(function (p) {
            // a label written on the ring is a thing too (and is being written in this beat)
            var a = S.mol.atom(p),
              o = a.out;
            self.thing(it.label, {
              box: { x: a.x + o.x * 70 - 30, y: a.y + o.y * 70 - 22, w: 60, h: 44 },
              zone: true,
              beat: (self._beatN || 0) + 1,
            });
          });
        await this.beat(token, {
          say: it.say,
          caption: it.caption,
          src: this.src(it.say),
          lasers: this.lz(it.id),
          hands: this.hz(it.id),
          plan: function (ctx) {
            var chain = Promise.resolve();
            pos.forEach(function (p, k) {
              var t = ctx.at(
                it.label && it.mark === 'label' ? self.extra.ringLabels && self.extra.ringLabels.at : LC.numWords(p),
                0.2 + (0.6 * k) / Math.max(1, pos.length),
              );
              chain = chain
                .then(function () {
                  return ctx.waitFor(t);
                })
                .then(function () {
                  if (token === self.run)
                    return b.draw(self.ringMark(it, p), it.mark === 'label' && !it.label ? 320 : 650);
                });
            });
            return chain;
          },
        });
      }
    };
    // A spoken line that draws: no writing, only the picture growing on his words. It goes through the same beat and one pen as a written line (drawFor), and it is a step like one: it has
    // a row, so a tap on what it drew, "go back one step" and the step count all reach it. The row's box is what it has really drawn so far (drawPart grows it).
    P.sayDrawing = async function (token, it, i, pauseAfter) {
      var self = this,
        S = this.S,
        row = { box: null, idx: S.idx, id: it.id, drawn: true };
      S.rows.push(row);
      S.stepOn = it.id;
      this.syncRaise();
      this.prepDiagram(it.id, i);
      await this.frame(S.y - LH, S.y - LH, i, null, true);
      await this.beat(token, {
        after: pauseAfter,
        say: it.say,
        caption: it.caption,
        src: this.src(it.say),
        lasers: this.lz(it.id),
        hands: this.hz(it.id),
        track: true,
        plan: function (ctx) {
          return self.drawFor(ctx, it.id, token);
        },
      });
      this.stepDone(it.id);
      if (row.box) this.sideDot(it.id, { box: row.box, tail: { x: row.box.x - 60, y: row.box.y, w: 0, h: row.box.h } }); // a diagram sits at the board's right edge: its "?" goes to the left of what was drawn
    };
    // Where an atom's number is written: 42 degrees round from the atom's outward direction, 36 units out, unless a bond drawn at the atom runs
    // closer than RING_CLEAR units to that spot (a ring atom with a substituent: the number sat on the substituent's bond, Q81 in the critic's
    // review); then the nearest angle round the atom (42, then 60, 78, ... either side, and the other way round) that is clear of every bond.
    // One rule for what is written (ringNumber) and what a tap on it means (answerBox).
    var RING_CLEAR = 26;
    P.ringSpot = function (p) {
      var mol = this.S.mol,
        a = mol.atom(p),
        d = 36,
        m = LC.atomMarkDir(a.out, mol.bondDirs ? mol.bondDirs(p) : [], d, RING_CLEAR);
      return { x: a.x + m.dir.x * d, y: a.y + m.dir.y * d };
    };
    P.ringNumber = function (p) {
      var n = this.ringSpot(p);
      return this.board.text(String(p), n.x - 8, n.y + 11, {
        size: 30,
        color: rt.WB.TONE.accent,
        layer: this.board.over,
      }).paths;
    };
    P.ringMark = function (it, p) {
      var b = this.board,
        a = this.S.mol.atom(p),
        o = a.out,
        TONE = rt.WB.TONE,
        tone = TONE[it.tone] || TONE.ink;
      function side(deg, d) {
        var r = (deg * Math.PI) / 180;
        return { x: (o.x * Math.cos(r) - o.y * Math.sin(r)) * d, y: (o.x * Math.sin(r) + o.y * Math.cos(r)) * d };
      }
      if (it.mark === 'label' && !it.label) return this.ringNumber(p);
      if (it.mark === 'label')
        return b
          .segment({ x: a.x, y: a.y }, { x: a.x + o.x * 44, y: a.y + o.y * 44 }, { color: tone })
          .concat(
            b.text(it.label, a.x + o.x * 70 - 22, a.y + o.y * 70 + 13, { size: 36, color: tone, layer: b.over }).paths,
          );
      if (it.mark === 'arrow') {
        var s0 = side(-40, 112),
          s1 = side(-40, 24),
          names = (this.extra.ringLabels && this.extra.ringLabels.arrow) || {},
          lab = names[p] || it.label;
        return b.arrow({ x: a.x + s0.x, y: a.y + s0.y }, { x: a.x + s1.x, y: a.y + s1.y }, { color: tone }).concat(
          lab
            ? b.text(lab, a.x + s0.x - (s0.x < 0 ? 64 : 4), a.y + s0.y + (s0.y > 0 ? 32 : -10), {
                size: 28,
                color: tone,
                layer: b.over,
              }).paths
            : [],
        );
      }
      if (it.mark === 'circle')
        return b.mark('circle', { x: a.x - 14, y: a.y - 14, w: 28, h: 28 }, { tone: it.tone || 'good', pad: 6 });
      if (it.mark === 'cross') {
        var bx = a.x + o.x * 64,
          by = a.y + o.y * 64;
        return (
          it.label ? b.text(it.label, bx - 22, by + 13, { size: 36, color: tone, layer: b.over }).paths : []
        ).concat(b.mark('cross', { x: bx - 2, y: by - 6, w: 4, h: 4 }, { tone: 'bad', size2: 28 }));
      }
      return [];
    };
    // An ask: "?" on the blank while waiting. Wrong → the pick is written in red with a ✗ beside it, he
    // says why (laser on the line it comes from), a concept slip opens that concept's side path, the
    // pick is wiped and he asks again; 2nd miss → hint; 3rd → he shows the answer.
    // A blank in the middle of the question ("Going up, N₂ is … mg"): the words after "…" are written after the blank,
    // so the answer lands where it belongs ("N₂ is more than mg"), not after them (user, 2026-10-25, Q38). Returns the
    // pieces up to the blank and the text after it ('' when the blank ends the line, the usual case).
    P.blankSplit = function (pieces) {
      for (var k = 0; k < pieces.length; k++) {
        var m = /^(.*?)\s*…\s*(\S[\s\S]*)$/.exec(String(pieces[k].t || ''));
        if (!m) continue;
        var rest = [m[2]]
          .concat(
            pieces.slice(k + 1).map(function (p) {
              return p.t;
            }),
          )
          .join(' ')
          .trim();
        return {
          stem: pieces.slice(0, k).concat(m[1] ? [Object.assign({}, pieces[k], { t: m[1] })] : []),
          after: rest,
        };
      }
      return { stem: pieces, after: '' };
    };
    P.ask = async function (token, it, i) {
      var self = this,
        S = this.S,
        b = this.board,
        TONE = rt.WB.TONE;
      var split = this.blankSplit(this.pieces(it)),
        L = this.lay(split.stem);
      // The blank is as wide as the longest choice in the board's own handwriting, so whatever gets written on it (the
      // answer, a wrong pick and its ✗) never runs over the "?", the help mark or the chip after it. It goes after the
      // text if all that fits in the text column, else on the next row: never out into the diagram beside it. A choice
      // too long even for its own row is written a little smaller (at most 30%) rather than spilling (user, 2026-10-24:
      // Q52's "a carbocation (arenium ion)" covered the "?" and the "Didn't get this?" chip).
      var ansUp = 0,
        ansDown = 0; // how far the tallest choice reaches above and below its row
      var widest = Math.max.apply(
        null,
        it.choices.map(function (c) {
          var l = b.line(c, 0, -9999, { size: SIZE }),
            w = l.box.w;
          ansUp = Math.max(ansUp, -9999 - l.box.y);
          ansDown = Math.max(ansDown, l.box.y + l.box.h + 9999);
          l.remove();
          return w;
        }),
      );
      var AFTER = 70; // after the blank: the "?" (a wrong pick's ✗ in its place), then the help mark
      var afterW = 0;
      if (split.after) {
        var tl = b.line(split.after, 0, -9999, { size: SIZE });
        afterW = tl.box.w + 6;
        tl.remove();
      }
      var long = L.endX + 4 + Math.max(210, widest + 16) + AFTER + afterW > this.col();
      var bx = long ? X0 + 70 : L.endX + 4,
        by = long ? S.y : L.bottom;
      var was = { y: S.y, prevBottom: S.prevBottom, prevTall: S.prevTall }; // the row as it was before the blank took one of its own (closeUp gives it back)
      if (long && S.prevBottom != null && by - ansUp < S.prevBottom - 6) {
        by = S.prevBottom + ansUp;
        S.y = by;
      } // a tall answer on its own row must clear the words above it
      if (long) S.y += LH;
      was.next = S.y;
      // The answer is written on this row later, so the next line must clear it now: lay() only knew the stem, and a tall formula after a tap touched the answer (Q76, 2026-11-09).
      S.prevBottom = Math.max(S.prevBottom == null ? by : S.prevBottom, by + Math.max(ansDown, 12));
      if (ansUp + ansDown > TALL_ROW) S.prevTall = true;
      var blankW = Math.max(210, Math.min(widest + 16, this.col() - bx - AFTER - afterW));
      var aSize = SIZE * Math.max(0.7, Math.min(1, (blankW - 16) / Math.max(1, widest))); // what fits on the blank
      var qx = bx + blankW + 12; // the "?"
      var blank = this.notNotes(
        b.dashed({ x: bx, y: by + 9 }, { x: bx + blankW, y: by + 9 }, { color: TONE.accent, size: 3.4 }),
      ); // for answering: the notes page keeps the answer, not the dashes
      // the words after a middle blank, after the "?" (its ✗ for a wrong pick): "N₂ is ____ ? mg" → "N₂ is more than mg"
      var afterL = split.after ? b.line(split.after, bx + blankW + AFTER - 12, by, { size: SIZE }) : null,
        stemBox = L.box;
      if (afterL) {
        L.box = rt.WB.union(L.box, afterL.box);
        (afterL.parts || []).forEach(function (p) {
          if (/^\$/.test(p.str)) self.thing(termKey(p.str), { box: p.box, beat: (self._beatN || 0) + 1 });
        });
      }
      var row = rt.WB.union(L.box, { x: bx, y: by - 30, w: blankW + AFTER + afterW, h: 40 });
      L.tail = { x: bx, y: by - 30, w: blankW + AFTER + afterW, h: 40 }; // the blank, its "?" and any words after it: the help mark and chip go after them, never on them
      b.extend(row);
      S.lines[it.id] = L;
      S.rows.push({ box: row, idx: S.idx, id: it.id });
      S.stepOn = it.id; // until he has asked it (then it is their turn), and again from their pick until the answer is written
      this.syncRaise();
      var prev = this.prevLine(it.id),
        lookQ = ((this.extra.lines && this.extra.lines[it.id]) || {}).look === 'question';
      this._asking = it;
      this._askMissed = null;
      this.warmAsk(it); // what a tap can bring, fetched while he asks
      await this.frame(L.top, Math.max(L.bottom, by), i, row);
      var qmark = b.text('?', qx, by + 4, { size: 40, color: TONE.accent, layer: b.over });
      await this.beat(token, {
        say: it.say,
        caption: it.caption,
        src: this.src(it.say),
        writing: L,
        asking: true,
        lasers: this.lz(it.id),
        track: true,
        plan: function (ctx) {
          return Promise.all([
            self.writePieces(ctx, L, token),
            ctx.pen(null, function () {
              return b
                .draw(blank, 380)
                .then(function () {
                  return b.draw(qmark.paths, 300);
                })
                .then(function () {
                  return afterL ? b.draw(afterL.paths, 450) : null;
                });
            }),
          ]).then(function () {
            if (lookQ && token === self.run) self.focus('question');
          }); // the line and its blank first, then eyes to the question
        },
      });
      this.sideDot(it.id, L);
      var tries = 0,
        tried = {},
        hinted = false,
        thinkMs = null,
        awayMs = 0,
        seen = this.S.tries[it.id] != null,
        passed = false;
      var tap = this.tapFor(it); // null unless every check for answering on the board passes (ADR 0021)
      // Every time he asks again (after a wrong pick, a hint or a help card), the board looks as it did when he first
      // asked: whatever happened in between (a help card, a laser, the student moving the board) never leaves the camera
      // somewhere else. Any question, with or without board answers (user, 2026-10-24).
      var askView = { view: this.teacherView, last: this._last },
        self2 = this;
      this._askView = askView; // the tray's own mending of the frame (P.clearTray) is kept in it too
      var backToAsk = function () {
        if (!askView.view || token !== self2.run) return Promise.resolve();
        self2.teacherView = askView.view;
        self2._last = askView.last;
        return self2.differs(self2.board.view, askView.view) ? self2.board.glide(askView.view, 550) : Promise.resolve();
      };
      for (;;) {
        // a jump forward passing over this tap (P.seekTo): the answer is written as he would write it, nothing is asked, nothing recorded
        if (this.ffing(token)) {
          passed = true;
          this._asking = null;
          break;
        }
        this.an.askStart(it);
        await backToAsk();
        // answering: the question only keeps a soft outline (never a dimmed board: the blank is here)
        if (lookQ) this.focus('question-soft');
        if (S.stepOn === it.id) S.stepOn = null; // asked: the step's words are said and its line written
        this.setMode('waiting');
        if (!lookQ) this.askSpot(row, tap, it); // the iris onto what is asked (and the picture it is about), while they decide
        var t0 = this.clock.t,
          w0 = performance.now(),
          pick = await this.choose(it.choices, token, tried, it.hint ? (hinted ? 'again' : true) : false, tap); // after the first hint the control stays, as "Hear the hint again": hints are voice only, so a student cannot re-read one
        this.liftSpot('ask');
        if (thinkMs == null && pick !== HINT) {
          // Thinking time is time on the page: the board clock stops while the tab is hidden, the lesson is paused or a help card is open.
          // The rest of the wall time the ask was open is time away, kept apart: with only the first, a student back from ten minutes in
          // another tab who tapped two seconds later was praised as quick (audit 2026-11-10, finding 13).
          thinkMs = (this.clock.t - t0) / (this.clock.speed || 1);
          awayMs = Math.max(0, performance.now() - w0 - thinkMs);
        }
        this.live(token);
        S.stepOn = it.id; // he answers it now: writing again
        this.setMode('talking');
        this.focus(null); // he's about to write/explain on the board
        if (pick === HINT) this.an.hint(it);
        else this.an.pick(it, pick, tap);
        if (pick === HINT) {
          // asked for a hint before guessing: he gives it, then waits again
          var again = hinted; // heard already: said once more, his voice only (no laser, no camera: the board is as the student left it)
          hinted = true;
          await this.beat(token, {
            say: it.hint.say,
            caption: it.hint.caption,
            src: this.src(it.hint.say),
            plan: again
              ? null
              : function (ctx) {
                  return ctx.waitFor(ctx.dur * 0.2).then(function () {
                    return prev ? self.laserBox(prev.box) : null;
                  });
                },
          });
          continue;
        }
        if (pick === it.answer) {
          this._asking = null;
          break;
        }
        tries++;
        tried[pick] = 1;
        this.warmMissed(it, pick); // his reply to this pick, fetched while he says it's not right
        // their pick on the blank in red, with a ✗ beside it (not struck through: a line through the word
        // reads like a correction of the answer). The "?" steps aside while it's there.
        if (qmark) {
          await this.wipe([qmark.g], 250);
          qmark = null;
        }
        var wrongT = b.line(it.choices[pick], bx + 6, by, { size: aSize, color: TONE.bad }); // line: a choice can be $maths$
        var nOver = b.over.childNodes.length;
        var xMark = b.mark(
          'cross',
          { x: wrongT.box.x + wrongT.box.w + 28, y: by - 15, w: 4, h: 4 },
          { tone: 'bad', size2: 14 },
        );
        var xEls = [].slice.call(b.over.childNodes, nOver); // exactly the ✗'s strokes, to wipe with the pick
        // He says it's wrong while he writes it (a recorded "No, that's not it", two in turn); then the reason. A lesson
        // whose phrase isn't recorded yet writes the pick under the start of the reason instead: never a silent gap.
        var picked = null,
          drawPick = function () {
            return (
              picked ||
              (picked = b.draw(wrongT.paths, b.paceFor(wrongT.paths, 700)).then(function () {
                return b.draw(xMark, 320);
              }))
            );
          };
        // One untried choice left: nothing more to ask, so he says why this one was wrong (never a nudge to try again) and writes the answer himself
        var onlyOne = tries >= it.choices.length - 1;
        var wr =
          tries > 1 && it.hint && !hinted && !onlyOne
            ? it.hint
            : (it.wrong && it.wrong[String(pick)]) || this.lesson.generic.tryAgain;
        // the reply may already open with its own "no" (a lesson's generic try-again line): then no second verdict
        var noW = (LC.language().opening || {}).no || [],
          first = (
            String((wr && wr.say) || '')
              .trim()
              .split(/[\s,।.!?]+/)[0] || ''
          ).toLowerCase();
        var saysNo = noW.some(function (w) {
          return String(w).toLowerCase() === first;
        });
        // The third miss goes straight to his reveal ("That's okay, here it is"): a verdict before it would say the same thing twice
        // A reason's own "So think again" gives way to a varied retry line, just before he asks again, unless only the whole line is recorded
        var endCut = wr === it.hint ? { cut: false } : LC.splitClosing(wr.say, wr.caption),
          wholeWr = this.src(wr.say),
          shortWr = endCut.cut ? this.src(endCut.say) : null;
        var useShort = endCut.cut && (shortWr || !wholeWr),
          reason = useShort
            ? { say: endCut.say, caption: endCut.caption, src: shortWr }
            : { say: wr.say, caption: wr.caption, src: wholeWr };
        var said =
          saysNo || tries >= 3
            ? null
            : this.react(false, { tries: tries, lastMissed: this.lastMissed(it.id) }, !!reason.src);
        if (said)
          await this.beat(token, {
            say: said.say,
            caption: said.caption,
            src: said.src,
            noPoint: true,
            plan: function () {
              return drawPick();
            },
          });
        if (tries >= 3) {
          // third miss: show it, no more guessing
          this.showLeft(it.choices, tried, it.answer);
          var given =
            tries >= it.choices.length - 1
              ? this.react(true, { kinds: ['last'] }, !!this.src(this.lesson.generic.reveal.say))
              : null; // nothing else is left: he says so, not "here it is"
          await this.beat(
            token,
            Object.assign(
              {
                noPoint: true,
                plan: function () {
                  return drawPick();
                },
              },
              given
                ? { say: given.say, caption: given.caption, src: given.src }
                : {
                    say: this.lesson.generic.reveal.say,
                    caption: this.lesson.generic.reveal.caption,
                    src: this.src(this.lesson.generic.reveal.say),
                  },
            ),
          );
          await drawPick();
          this.dropHeld();
          await this.wipe([wrongT.g].concat(xEls), 500);
          this._asking = null;
          break;
        }
        if (wr === it.hint) hinted = true;
        await this.beat(token, {
          say: reason.say,
          caption: reason.caption,
          src: reason.src,
          plan: function (ctx) {
            return drawPick()
              .then(function () {
                return ctx.waitFor(ctx.dur * 0.2);
              })
              .then(function () {
                return self.laserBox(prev ? prev.box : L.box);
              });
          },
        });
        await drawPick();
        var concept = this.extra.concepts && this.extra.concepts[it.id] && this.extra.concepts[it.id][String(pick)];
        var side = concept && this.sideById(concept);
        if (side && !tried['c:' + concept]) {
          tried['c:' + concept] = 1;
          await this.detour(token, side, { auto: true });
          this.live(token);
        }
        this.dropHeld(); // the red ring on the board goes with the red pick on the blank
        await this.wipe([wrongT.g].concat(xEls), 500); // the pick and its ✗
        if (onlyOne) {
          // no tap on the only button left: as if they had reached it, he writes the right answer below (the "?" went with the pick)
          await backToAsk();
          this._asking = null;
          break;
        }
        // this student just got it wrong: the "why" this question was holding back is handed to them now (the chip and the list, as for any line), before he asks again
        this._askMissed = it.id;
        this.sideDot(it.id, L);
        this.syncRaise();
        qmark = b.text('?', qx, by + 4, { size: 40, color: TONE.accent, layer: b.over }); // asked again: the "?" is back
        await b.draw(qmark.paths, 300);
        await backToAsk(); // back to the question's view before he asks it again
        var retry = useShort ? this.react(false, { kinds: ['retry'] }, !!reason.src) : null;
        if (retry) await this.beat(token, { say: retry.say, caption: retry.caption, src: retry.src, noPoint: true });
        await this.reask(token, it);
      }
      if (qmark) await this.wipe([qmark.g], 250);
      var lastMissed = this.lastMissed(it.id);
      if (!passed) {
        delete this.S.tries[it.id];
        this.S.tries[it.id] = tries;
      } // kept in answering order: the streak reads it (a tap passed over is no answer)
      var ans = b.line(it.choices[it.answer], bx + 6, by, { size: aSize, color: TONE.good });
      var revealGiven = tries >= Math.min(3, it.choices.length - 1); // no choice was left to make: he shows which one it is, on the options and round the answer as he writes it (user, 2026-11-09)
      if (revealGiven && tries) this.showLeft(it.choices, tried, it.answer);
      var wrote = null,
        drawAns = function () {
          return wrote || (wrote = b.draw(ans.paths, b.paceFor(ans.paths, 1200)));
        };
      // He reacts, then says why. A line's own "Yes," gives way to the reaction, unless only the whole line is recorded (ADR 0031).
      var cut = LC.splitVerdict(it.right.say, it.right.caption),
        full = this.src(it.right.say),
        shortOne = cut.cut && cut.say ? this.src(cut.say) : null;
      var unvoiced = !full && !shortOne,
        canCut = cut.cut && (shortOne || !full),
        revealed = tries >= Math.min(3, it.choices.length - 1); // he gave it: nobody is told "Yes!" for it
      var said2 =
        passed || (revealed && tries >= 3) || (cut.open && !canCut)
          ? null
          : revealed && tries
            ? this.react(true, { kinds: ['last'] }, !unvoiced)
            : this.react(
                true,
                {
                  tries: tries,
                  onlyLeft: tries >= it.choices.length - 1,
                  hinted: hinted,
                  seen: seen,
                  ms: thinkMs,
                  away: awayMs,
                  streak: this.streak(),
                  lastMissed: lastMissed,
                },
                !unvoiced,
              );
      if (said2)
        await this.beat(token, {
          say: said2.say,
          caption: said2.caption,
          src: said2.src,
          noPoint: true,
          plan: drawAns,
        });
      var useCut = canCut && (said2 || revealed || !full) && (cut.say || said2);
      var line = useCut
        ? { say: cut.say, caption: cut.caption, src: shortOne }
        : { say: it.right.say, caption: it.right.caption, src: full };
      // an ask's own `hands` play here, as he explains the right answer and after it is written (never while he asks): the one-line
      // reason under the filled blank stays on the board (ADR 0046; the review found every answer's "why" said over a still board)
      // QIS fix #22 (owner 2026-11-21): a part of the picture keyed on the ask in `draws` is drawn on the words of its right reply (where he
      // names it: "so A is the foot of the perpendicular", Q144), as the ask's `hands` already play there; a lesson with none plays as before
      if (line.say)
        await this.beat(token, {
          say: line.say,
          caption: line.caption,
          src: line.src,
          plan: function (ctx) {
            return Promise.all([drawAns(), self.drawFor(ctx, it.id, token)]);
          },
          hands: this.hz(it.id),
          here: function () {
            return L.box;
          },
        });
      await drawAns();
      if (revealGiven && tries) this.trayShow(null);
      if (token === this.run)
        await this.closeUp({
          L: L,
          ans: ans,
          after: afterL,
          row: row,
          stem: stemBox,
          bx: bx,
          by: by,
          long: long,
          was: was,
          dot: this.sidesFor(it.id).length > 0,
          blank: blank,
        });
      this.dropHeld(); // the green ring stayed while he confirmed it
      if (S.stepOn === it.id) S.stepOn = null;
      if (token === this.run) {
        this.sideDot(it.id, L);
        this.syncRaise();
      } // answered: its help is theirs now (held back until here, P.sidesFor)
    };
    // An answered blank closes up. The blank was made for answering: as wide as the widest choice (at least 210), then room for the "?", a
    // wrong pick's ✗ and the help mark, and on a row of its own when the words left no such room. The answer needs only its own width, so
    // once it is written it moves up to the end of its line when it fits there, and the words after a middle blank follow it at a word's
    // space. The notes page is this board: it printed "Velocity at P makes" / "θ" alone on a row / "with the horizontal" far to its right,
    // and "60 − 45" with a wide gap before "mL" (notes review, 2026-11-11). Nothing moves up if the board has gone on below the row (S.y
    // moved) or the answer is taller than a plain row; the row the blank took is given back to the next line.
    P.closeUp = function (o) {
      var S = this.S,
        L = o.L,
        ans = o.ans,
        aft = o.after,
        b = this.board,
        self = this;
      var gap = 14,
        aftW = aft ? aft.box.w : 0;
      var up =
        o.long &&
        S.y === o.was.next &&
        ans.box.h <= TALL_ROW &&
        L.endX + 10 + ans.box.w + (aft ? gap + aftW : 0) + (o.dot ? 44 : 12) <= this.col(); // room for its help mark, if it has one
      var mx = up ? L.endX + 4 - o.bx : 0,
        my = up ? L.bottom - o.by : 0;
      var ax = ans.box.x + mx + ans.box.w + gap,
        adx = aft ? ax - aft.box.x : 0;
      var tailEnd = L.tail.x + L.tail.w;
      ans.box = { x: ans.box.x + mx, y: ans.box.y + my, w: ans.box.w, h: ans.box.h };
      if (aft) {
        (aft.parts || []).forEach(function (p) {
          p.box.x += adx;
          p.box.y += my;
        }); // the laser finds them where they now are
        aft.box = { x: aft.box.x + adx, y: aft.box.y + my, w: aft.box.w, h: aft.box.h };
      }
      L.box = aft ? rt.WB.union(o.stem, aft.box) : o.stem;
      L.answer = ans;
      // the help mark and chip go after what is there now (L.tail is the chip's own box, so it is changed in place)
      var t = {
        x: o.bx + mx,
        y: o.by + my - 30,
        w: (aft ? aft.box.x + aft.box.w : ans.box.x + ans.box.w) - (o.bx + mx) + 12,
        h: 40,
      };
      var dotDx = t.x + t.w - tailEnd;
      Object.assign(L.tail, t);
      Object.assign(o.row, rt.WB.union(L.box, t));
      if (up) {
        S.y = o.was.y;
        S.prevBottom = Math.max(
          o.was.prevBottom == null ? -Infinity : o.was.prevBottom,
          ans.box.y + ans.box.h,
          aft ? aft.box.y + aft.box.h : -Infinity,
        );
        S.prevTall = o.was.prevTall;
      }
      var dots = []; // a step's "?" stands in the margin beside the line's first row (P.dotSpot), which never moves here: it stays
      // The blank's dashes go once its answer is written. They were left where they were drawn: an answer that moved up left them on the row it
      // gave back, and the next line was written through them ("sin r" with dashes across it, owner, 2026-11-11); one that stayed had them
      // trailing past its end, wider than the answer. They fade as the answer settles (no eraser: his hand is not needed for it) and are taken
      // off the board, as the notes page never had them.
      var dash = (o.blank || [])
        .map(function (k) {
          return k.el;
        })
        .filter(function (e) {
          return e && e.parentNode;
        });
      var fade = !dash.length
        ? Promise.resolve()
        : this.ck()
            .animate(300, function (p) {
              dash.forEach(function (e) {
                e.style.opacity = (1 - p).toFixed(3);
              });
            })
            .then(function () {
              dash.forEach(function (e) {
                if (e.parentNode) e.parentNode.removeChild(e);
              });
            });
      if (!mx && !my && !adx && !(dots.length && dotDx)) return fade; // nothing else on the board moves
      // Moved inside the line's own group, never by the group's own transform: a group's getBBox leaves out its own transform, so the notes
      // page (noteStrips, noteWhys) measured the words where they were before, though it drew them where they are
      var inner = function (g) {
        if (g.__inner) return g.__inner;
        var w = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        while (g.firstChild) w.appendChild(g.firstChild);
        g.appendChild(w);
        return (g.__inner = w);
      };
      var ga = inner(ans.g),
        gb = aft ? inner(aft.g) : null;
      return Promise.all([
        fade,
        this.ck().animate(350, function (p) {
          ga.setAttribute('transform', 'translate(' + (mx * p).toFixed(1) + ',' + (my * p).toFixed(1) + ')');
          if (gb) gb.setAttribute('transform', 'translate(' + (adx * p).toFixed(1) + ',' + (my * p).toFixed(1) + ')');
          dots.forEach(function (e) {
            e.setAttribute('transform', 'translate(' + (dotDx * p).toFixed(1) + ',' + (my * p).toFixed(1) + ')');
          });
        }),
      ]).then(function () {
        if (self.board === b) self.placeChip();
      });
    };
    // ---- his reaction to an answer (ADR 0031): which one is LessonCore.pickReaction's choice, from what this student just did ----
    // voiced: the line after it is recorded, so only a recorded reaction will do (else a silent or mismatched gap). An unrecorded
    // lesson plays them as captions like its other lines. What was heard is kept on the device, so it doesn't repeat across lessons.
    // `peek`: only which phrase it would be (P.reactSays, to warm its clip), nothing remembered. An ask draws its random number once
    // (P.warmAsk), so the phrase warmed while he asks is the phrase he says.
    P.react = function (right, ctx, voiced, peek) {
      var self = this,
        lang = this.lang,
        recent = [],
        cfg = this.cfg,
        R = this._reactR;
      try {
        recent = JSON.parse(store('gs-heard') || '[]');
      } catch (e) {
        recent = [];
      }
      ctx = Object.assign(
        { quickMs: cfg.reactQuickMs, slowMs: cfg.reactSlowMs, awayMs: cfg.reactAwayMs, lastKind: this._reactKind },
        ctx,
      );
      var got = LC.pickReaction(
        right,
        ctx,
        function (e) {
          return LC.reactionOn(e, lang) && (!voiced || self.src(e[lang]));
        },
        recent,
        R == null
          ? null
          : function () {
              return R;
            },
      );
      if (!got) return null;
      if (peek) return { say: got.entry[lang] };
      if (!ctx.kinds) this._reactKind = got.kind;
      store(
        'gs-heard',
        JSON.stringify(
          recent
            .filter(function (id) {
              return id !== got.entry.en;
            })
            .concat([got.entry.en])
            .slice(-24),
        ),
      );
      return { say: got.entry[lang], caption: lang === 'hi' ? got.entry.en : '', src: this.src(got.entry[lang]) };
    };
    P.lastMissed = function (id) {
      // was the ask before this one missed?
      var T = this.S.tries,
        ks = Object.keys(T).filter(function (k) {
          return k !== id;
        });
      return ks.length ? T[ks[ks.length - 1]] > 0 : false;
    };
    P.streak = function () {
      // right first time, this many asks in a row, this one included
      var T = this.S.tries,
        ks = Object.keys(T),
        n = 0;
      for (var i = ks.length - 1; i >= 0 && T[ks[i]] === 0; i--) n++;
      return n;
    };
    // The last line of writing on the board now (not a drawing's row, not his kept row): what "here" means on a line that writes nothing
    P.lastRowBox = function () {
      var rows = (this.S && this.S.rows) || [];
      for (var k = rows.length - 1; k >= 0; k--) {
        var r = rows[k];
        if (r && r.box && !r.drawn && !r.kept && isFinite(r.box.y)) return r.box;
      }
      return null;
    };
    P.prevLine = function (id) {
      // the board line just before this one (what a wrong answer should look at again)
      var rows = this.S.rows,
        k = rows.length - 1;
      for (var j = rows.length - 1; j >= 0; j--)
        if (rows[j].id === id) {
          k = j;
          break;
        }
      do {
        var r = rows[--k];
      } while (r && (r.drawn || r.kept)); // a line of writing: what a drawing line drew has no text to read again, his kept row is not a step's line
      return r && r.id ? this.S.lines[r.id] : null;
    };
    P.wipe = function (els, ms) {
      return this.board.erase([els.filter(Boolean)], ms || 500);
    };
    // Ask again: replay the last sentence of his own question clip (no new recording needed)
    P.reask = async function (token, it) {
      var src = this.src(it.say);
      var parts = String(it.say).split(/(?<=[।.?!])\s+/),
        lastQ = parts[parts.length - 1];
      var capParts = String(it.caption || '').split(/(?<=[.?!])\s+/),
        lastCap = capParts[capParts.length - 1];
      if (!src) {
        await this.beat(token, { say: lastQ, caption: lastCap });
        return;
      }
      // Every wait here has a way out (audit 2026-11-10, finding 5): the clip's shape, its copy in memory and its length each wait at most as long
      // as the question's own estimate allows (metaWait, shapeWait), and the question then ends by the board clock when its voice can't say it:
      // a play() refused (it was swallowed, so `ended` never came), no answer from the network, or a stream that stops without an end. Each of
      // these froze the lesson after a wrong pick. Likelier late in a long lesson, once the clip has left the memory (hold).
      var self = this,
        ck = this.clock,
        est = Math.max(1900, String(lastQ).length * 62);
      var T = exactTimingFor(this, src, it.say, DURS[src]);
      if (!T) {
        var shape = await within(decode(src, true), shapeWait(est), null);
        T = shape ? analyse(shape, it.say) : null;
      }
      this.live(token);
      var toks = tokens(it.say),
        startIdx = toks.length - tokens(lastQ).length;
      var from = T && T.words[startIdx] ? Math.max(0, T.words[startIdx].s - 120) : 0;
      // starting mid-clip needs a seekable source: a server without range requests (tools/serve.py, some hosts) makes
      // the browser ignore currentTime and play from 0, so the question came after the end of the sentence before it.
      // A copy in memory can always be seeked.
      var a = new Audio(await within(local(src), metaWait(est), curl(src)));
      this.live(token);
      this.hush(); // one voice at a time (P.hush)
      a.playbackRate = voiceRate(this.clock.speed);
      this.audio = a;
      var meta = await within(
        new Promise(function (r) {
          a.addEventListener(
            'loadedmetadata',
            function () {
              r(true);
            },
            { once: true },
          );
          a.addEventListener(
            'error',
            function () {
              r(false);
            },
            { once: true },
          );
        }),
        metaWait(est),
        false,
      );
      this.live(token);
      var rest = T ? Math.max(500, T.dur - from) : meta && a.duration > 0 ? a.duration * 1000 : est; // how long the question takes to say
      // the voice lost (refused, never loaded): the rest of the question on the board clock, from where the voice had got to
      var lostAt = null,
        lostFrom = from,
        lose = function () {
          if (lostAt != null) return;
          lostFrom = Math.max(from, (a.currentTime || 0) * 1000);
          lostAt = ck.t;
          a.pause();
          if (self.audio === a) self.audio = null;
        };
      var vnow = function () {
        return lostAt != null ? lostFrom + ck.t - lostAt : a.ended ? Infinity : a.currentTime * 1000;
      };
      var done = new Promise(function (r) {
        a.addEventListener('ended', r, { once: true });
        a.addEventListener('error', r, { once: true });
      });
      a.addEventListener('gs-refused', lose);
      if (!meta) {
        console.warn('voice: the question again on timed captions', src);
        lose();
      } else {
        a.currentTime = from / 1000;
        if (!ck.paused && !this.modal.hidden) a.play().catch(refusedBy(a));
      }
      if (T) this.caption(lastQ, lastCap, new Timing(T.words.slice(startIdx), T.dur), vnow, ck);
      var t0 = ck.t;
      await Promise.race([
        done,
        ck.until(function () {
          return token !== self.run || (lostAt != null && vnow() >= from + rest);
        }),
        // a stream that stops without ending: past its length and a margin on the board clock (which stands still while paused), it goes on
        ck.until(function () {
          return token !== self.run || ck.t - t0 >= rest + 3000;
        }),
      ]);
      if (!a.ended) {
        a.pause();
        if (self.audio === a) self.audio = null;
      } // given up on: never voiced again by a Resume
      this.live(token);
    };

    // The answer buttons. `tap` (from tapFor) adds the same choices as circled spots on the board: one control in two
    // places, so a pick on either shows on both for a moment before he answers. Without `tap` this is the button ask.
    // Every other option has been tried: all of them stay in view, the wrong ones struck through and the one left marked right, while he says so.
    P.showLeft = function (choices, tried, answer) {
      var box = this.trayShow({ kind: 'left', choices: choices, tried: tried, answer: answer });
      this.trayMath(box);
    };
    // The answer tray's shape is decided from what is in it, never left to where the words happen to wrap (owner, 2026-11-10: two
    // choices on one row, the third beside "Hint" on the next, uneven widths). The cause: the tray is centred with left: 50%, so the
    // browser let it grow to only half the board before wrapping. Now every choice is one cell of the same width (its longest choice's
    // natural width); one row when that many cells fit the board, else an even grid (two a row; three for five or more if a cell stays
    // readable), the words wrapping inside their cell, an odd last one centred, each row's cells one height (flex lines stretch).
    // The tray's own width holds exactly that many cells a row. The Hint is never a choice: it has its own row under them (`l5-tray-foot`), a cell's
    // width and a one-line choice's height (--l5-row-h), so the tray reads as one grid (owner, 2026-11-11: the small pill looked unfinished).
    // Phones use the same rule on their own width (narrow()), so the laptop layout never depends on it. Run again when the board
    // changes size, the maths is typeset, or the bar's font changes (a board ask): any of those changes a cell's natural width.
    var TRAY_GRID_MAX = 760,
      TRAY_MIN_CELL = 150; // px: a grid wider than this reads as two far-apart columns; a narrower cell wraps every word
    // React: what the tray holds (ui/Tray.jsx): an ask's choices, the ones left, the end card, the intro's demo choices; null empties it.
    // Rendered at once and new for each call (its buttons are fresh elements, as the HTML's were): the engine then measures, typesets and marks
    // them (trayLayout, trayMath, startTap, markPick), none of which React holds as a prop. Returns the tray.
    P.viewSet = function (store, patch) {
      var v = store.get().view;
      if (v) store.set({ view: Object.assign({}, v, patch) });
    }; // a change to what is shown
    P.trayShow = function (view) {
      this._traySeq = (this._traySeq || 0) + 1;
      this.win.tray.set({ view: view ? Object.assign({ seq: this._traySeq, keys: KEYS }, view) : null });
      return this.$('.l5-choices');
    };
    P.trayLayout = function () {
      var self = this,
        box = this.$('.l5-choices'),
        st = this.$('.l5-stage');
      var cells = [].slice.call(box.querySelectorAll('button.l5-c'));
      if (!cells.length || !st.clientWidth) {
        delete box.dataset.tray;
        delete box.dataset.wrap;
        box.style.width = '';
        return;
      }
      if (!this._trayRO && window.ResizeObserver) {
        // one observer: the board's size, and each choice's words (maths typeset late, a font change)
        this._trayRO = new ResizeObserver(function () {
          cancelAnimationFrame(self._trayRAF);
          self._trayRAF = requestAnimationFrame(function () {
            self.trayLayout();
          });
        });
      }
      box.style.width = '';
      box.dataset.tray = 'measure';
      var cs = getComputedStyle(box),
        gap = parseFloat(cs.columnGap) || 8;
      var frame =
        parseFloat(cs.paddingLeft) +
        parseFloat(cs.paddingRight) +
        parseFloat(cs.borderLeftWidth) +
        parseFloat(cs.borderRightWidth);
      var natural = Math.ceil(
        Math.max.apply(
          null,
          cells.map(function (b) {
            return b.getBoundingClientRect().width;
          }),
        ),
      );
      var oneLine = Math.ceil(
        Math.max.apply(
          null,
          cells.map(function (b) {
            return b.getBoundingClientRect().height;
          }),
        ),
      ); // a choice on one line: the Hint's height
      // the room is the tray's own max-width from the CSS (one source: a second number here once left phones a few px short of two cells a row)
      var cap = /px$/.test(cs.maxWidth) ? parseFloat(cs.maxWidth) : st.clientWidth - 24;
      var room = Math.min(cap, st.clientWidth - 24) - frame,
        n = cells.length,
        cols = n,
        cell = natural;
      if (n * natural + (n - 1) * gap > room) {
        var grid = Math.min(room, TRAY_GRID_MAX);
        cols = n >= 5 && (grid - 2 * gap) / 3 >= Math.min(natural, TRAY_MIN_CELL + 40) ? 3 : 2;
        if ((grid - gap) / 2 < TRAY_MIN_CELL) cols = 1; // a very narrow board: one under the other, full width
        cols = Math.min(cols, n);
        cell = Math.floor(Math.min(natural, (grid - (cols - 1) * gap) / cols));
      }
      box.style.setProperty('--l5-cell', cell + 'px');
      box.style.setProperty('--l5-row-h', oneLine + 'px');
      box.style.width = Math.ceil(cols * cell + (cols - 1) * gap + frame) + 'px';
      box.dataset.tray = cols < n ? 'grid' : 'row';
      if (cell < natural) box.dataset.wrap = '1';
      else delete box.dataset.wrap; // narrower than its words: they wrap (css: card corners, not a pill)
      if (this._trayRO) {
        this._trayRO.disconnect();
        this._trayRO.observe(st);
        box.querySelectorAll('.l5-ct').forEach(function (t) {
          self._trayRO.observe(t);
        });
      }
      // the tray's size is now known (and again whenever its maths is typeset or the board changes size): the question it belongs to must stay in sight
      // above it. Later than this call, so an ask's own framing for answering on the board (startTap) has run first.
      // (not a debounce: the observer above reports again each time it is re-attached, so this call comes every frame while the tray is up, and a
      // timer reset each time would never fire)
      if (!this._clearT)
        this._clearT = setTimeout(function () {
          self._clearT = null;
          self.clearTray();
        }, 60);
    };
    // The question's own line stays in sight above its answer tray (critic, 2026-11-12, finding 1). The tray stands over the foot of the board and
    // the frame of an ask never knew it: the line was written about 130 board units above the view's foot (P.wholeLines), which is a hand's breadth
    // on a laptop and nothing on a phone, so the blank and the sentence he was asking sat under the choices (Q76 phone 95 % hidden, Q78 laptop 23 %,
    // Q78 phone off the stage). The tray's size is only known once it is up (its choices wrap, its maths is typeset), so the frame is mended then,
    // once: when less than TRAY_SHOWN of the asked row (the sentence, its blank and the "?") is on the stage and clear of the tray, the view moves
    // down the board by the least that puts the row's foot just above the tray's top edge. Same scale (never zoomed out: the writing stays readable),
    // no edge through a line (clearEdges, with the room under the row kept), the picture stays where it is unless that is the very thing that
    // would hide the row. A row that is clear is left alone, so no ask that was fine moves. The ask's saved view (askView) takes the new one, so
    // asking again after a wrong pick returns here and does not bounce through the old frame. Moves like startTap's (tapFrame): set, then glide.
    var TRAY_SHOWN = 0.9,
      TRAY_GAP = 12; // the same share as tools/rules/visual.json "tray" (TRAY COVER)
    P.clearTray = function () {
      var self = this,
        it = this._asking,
        S = this.S,
        box = this.$('.l5-choices'),
        st = this.$('.l5-stage');
      if (
        !it ||
        !S ||
        this.mode !== 'waiting' ||
        !box ||
        !box.querySelector('button.l5-c') ||
        !box.offsetHeight ||
        !st ||
        !st.clientHeight
      )
        return;
      if (this.ui.dataset.tap === 'on') return; // answering on the board: tapFrame framed the picture and the bar together (the line may be left out on purpose, the spots are the question)
      var v = this.teacherView || this.board.view;
      if (!v || (!this._autoGlide && this.differs(this.board.view, v))) return; // the student moved the board: it stays where they put it
      var row = (S.rows || [])
        .filter(function (r) {
          return r.id === it.id && r.box && !r.kept;
        })
        .pop();
      var m = row && this.toStage(v);
      if (!m) return;
      var A = this.stageBox(row.box, m),
        sr = st.getBoundingClientRect(),
        tr = box.getBoundingClientRect(),
        H = st.clientHeight;
      var T = { x: tr.left - sr.left, y: tr.top - sr.top, w: tr.width, h: tr.height };
      var inter = function (a, c) {
        return (
          Math.max(0, Math.min(a.x + a.w, c.x + c.w) - Math.max(a.x, c.x)) *
          Math.max(0, Math.min(a.y + a.h, c.y + c.h) - Math.max(a.y, c.y))
        );
      };
      var top0 = this.bandPx(),
        on = { x: Math.max(A.x, 0), y: Math.max(A.y, top0), w: 0, h: 0 }; // (under a phone's picture band is not on screen)
      on.w = Math.max(0, Math.min(A.x + A.w, st.clientWidth) - on.x);
      on.h = Math.max(0, Math.min(A.y + A.h, H) - on.y);
      if ((on.w * on.h - inter(on, T)) / Math.max(1, A.w * A.h) >= TRAY_SHOWN) return;
      var wall = T.y - TRAY_GAP,
        newTop = Math.max(8 + top0, Math.min(A.y, wall - A.h)); // the row's top: where it is, or as high as lets its foot clear the tray
      var dy = (A.y - newTop) / m.k;
      // and across, when the row is off the side of the stage (a phone's frame left on the picture at the far right, Q78: the whole line off screen)
      var W = st.clientWidth,
        dx = 0;
      if ((Math.min(A.x + A.w, W) - Math.max(A.x, 0)) / Math.max(1, A.w) < TRAY_SHOWN)
        dx = (A.x - Math.max(8, Math.min(A.x, W - 8 - A.w))) / m.k;
      if (Math.max(Math.abs(dy), Math.abs(dx)) * m.k < 3) return;
      var B = this.board.bounds,
        v2 = { x: v.x + dx, y: v.y + dy, w: v.w, h: v.h };
      if (v2.y + v2.h > B.y1) B.y1 = v2.y + v2.h; // the board grows to a view moved down past its writing (as in wholeLines), or clampView undoes the move
      v2 = this.clearEdges(this.board.clampView(v2), {
        x: row.box.x,
        y: row.box.y,
        w: row.box.w,
        h: row.box.h + (H - wall) / m.k,
      });
      if (!this.differs(v2, v)) return;
      this._autoGlide = true; // no "Follow" pill while the camera moves by itself
      this.look(v2, 0, 0); // waiting: only sets his view; the glide below moves there
      if (this._askView) {
        this._askView.view = this.teacherView;
        this._askView.last = this._last;
      }
      this.board.glide(this.teacherView, 500).then(function () {
        self._autoGlide = false;
        self.pill();
        self.placeSpots();
        self.placeChip();
      });
    };
    // Typeset the tray's maths (as the question card is), then shape it again: typeset maths is wider or narrower than its text
    P.trayMath = function (box) {
      var self = this,
        p = rt.MathText && /[$\\]/.test(box.textContent) ? rt.MathText.typeset(box) : null;
      this.trayLayout();
      if (p && p.then)
        p.then(function () {
          self.trayLayout();
        });
    };
    P.choose = function (choices, token, tried, hint, tap) {
      var self = this,
        box = this.$('.l5-choices');
      return new Promise(function (resolve) {
        var done = false,
          btns = [],
          stop;
        function finish(v) {
          if (done) return;
          done = true;
          clearInterval(stop);
          self.trayShow(null);
          self.endTap();
          resolve(v);
        }
        function pick(i) {
          if (done || (tap && tap.busy)) return;
          if (!tap || !tap.on) return finish(i);
          tap.busy = true; // one pick at a time: a second tap while this one shows is ignored
          self.closeCoach(true);
          var ok = i === tap.answer;
          self.markPick(i, ok);
          tap.hold = i; // this ring stays (green or red) while he answers it; endTap lets the others go
          setTimeout(
            function () {
              finish(token === self.run ? i : -1);
            },
            ok ? 420 : 480,
          );
        }
        // the choices, and a nudge before guessing (the ask's own hint line): its own row under the choices, never a choice's slot
        self.trayShow({
          kind: 'ask',
          choices: choices,
          tried: tried || [],
          hint: hint ? T('player', hint === 'again' ? 'hintAgain' : 'hint') : null,
          again: hint === 'again',
          icon: iconSpec('bulb'),
          onPick: pick,
          onHint: function () {
            if (!(tap && tap.busy)) finish(HINT);
          },
        });
        box.__choices = choices; // for tools/render_lesson.js (the lesson review), which taps the right answer
        btns = [].slice.call(box.querySelectorAll('button.l5-c'));
        // a choice can be maths ("$\sqrt{gh}/2$ up"): typeset it the way the question card is, then shape the tray
        self.trayMath(box);
        stop = setInterval(function () {
          if (token !== self.run) finish(-1);
        }, 200);
        if (tap) {
          try {
            self.startTap(tap, choices, btns, tried, pick);
          } catch (e) {
            console.warn('board answers: falling back to buttons', e);
            self.endTap(true);
          } // never worse than buttons
        }
        self.clearTray(); // the question in sight above the tray, from the moment the tray is up (and again once its maths is typeset: trayLayout)
      });
    };

    // ---------- answer on the board (ADR 0021) ----------
    // An ask is answered on the board only when the sidecar says what each choice is on the board
    // (`answers.<id>`, one ref per choice) and every one of them is a different thing that is drawn right now.
    // Anything else (no data, a ref that doesn't resolve, two choices at one place, a help card open, switched off)
    // returns null, and the ask is the plain button ask.
    P.tapFor = function (it) {
      var refs = this.extra.answers && this.extra.answers[it.id];
      if (!refs) return null;
      function off(why) {
        console.warn('board answers off for "' + it.id + '": ' + why);
        return null;
      }
      try {
        if (TAP_OFF || this.cfg.boardAnswers === false) return null;
        if (this._dc || it.kind !== 'choice' || !Array.isArray(it.choices)) return off('not a main-path choice ask');
        if (!Array.isArray(refs) || refs.length !== it.choices.length || refs.length < 2)
          return off('needs one ref per choice');
        var S = this.S,
          seen = {},
          targets = [],
          context = null;
        for (var i = 0; i < refs.length; i++) {
          var ref = String(refs[i] || '');
          if (!/^(ring|diagram):./.test(ref)) return off('"' + ref + '" is not a ring:/diagram: place');
          if (seen[ref]) return off('"' + ref + '" is given for two choices');
          seen[ref] = 1;
          var bx = this.answerBox(ref);
          if (!bx || !(bx.w > 0 && bx.h > 0) || ![bx.x, bx.y, bx.w, bx.h].every(isFinite))
            return off('"' + ref + '" is not on the board');
          targets.push({ ref: ref, box: bx, cx: bx.x + bx.w / 2, cy: bx.y + bx.h / 2 });
          // what the student needs to see around it: the whole molecule (to count positions), or the whole diagram
          var area = /^ring:/.test(ref) ? S.mol && S.mol.box : S.zone && S.zone.box;
          context = rt.WB.union(rt.WB.union(context, bx), area || null);
        }
        var gap = Infinity;
        for (var a = 0; a < targets.length; a++)
          for (var b2 = a + 1; b2 < targets.length; b2++)
            gap = Math.min(gap, Math.hypot(targets[a].cx - targets[b2].cx, targets[a].cy - targets[b2].cy));
        if (!(gap >= 8)) return off('two choices are at the same place');
        return { it: it, answer: it.answer, targets: targets, context: context, gap: gap };
      } catch (e) {
        return off(String((e && e.message) || e));
      }
    };
    // Where a choice is on the board. A ring position includes its written number (that's what the student counts).
    P.answerBox = function (ref) {
      var S = this.S,
        m = /^ring:([1-6])$/.exec(ref);
      if (m) {
        if (!S.mol) return null;
        var a = S.mol.atom(+m[1]);
        if (!a || !isFinite(a.x)) return null;
        var sp = this.ringSpot(+m[1]),
          nx = sp.x,
          ny = sp.y; // where ringNumber writes it
        return rt.WB.union({ x: a.x - 18, y: a.y - 18, w: 36, h: 36 }, { x: nx - 12, y: ny - 16, w: 24, h: 30 });
      }
      var res = this.resolveRef(ref);
      return res && res.box && !res.trace && !res.q ? res.box : null;
    };
    // Stage pixels for the board's current view (the svg letterboxes when the stage's shape is outside the camera's)
    // The board's own mapping (Board.viewMap, the one screenToWorld uses), so a tap, the chip, the answer spots and the intro's spotlight
    // all agree with what is drawn. `box` (optional): a board box → its stage pixels.
    P.toStage = function (v) {
      var st = this.$('.l5-stage');
      return this.board && v ? this.board.viewMap(st.clientWidth, st.clientHeight, v) : null;
    };
    P.stageBox = function (bx, m) {
      m = m || this.toStage(this.board.view);
      return bx && m
        ? { x: m.ox + (bx.x - m.v.x) * m.k, y: m.oy + (bx.y - m.v.y) * m.k, w: bx.w * m.k, h: bx.h * m.k }
        : null;
    };
    // Frame the ask's line and the candidates (with what's around them), clear of the answer bar. Prefer both; if
    // that makes the spots too close for a finger (phones), frame just the candidates' area; if even that is too
    // small, the ask stays a button ask. Returns false in that last case.
    P.tapFrame = function (tap) {
      var S = this.S,
        st = this.$('.l5-stage'),
        W = st.clientWidth,
        H = st.clientHeight,
        bar = this.$('.l5-choices');
      if (!W || !H) return false;
      var row = S.rows
        .filter(function (r) {
          return r.id === tap.it.id && !r.kept;
        })
        .pop();
      var cands = [row ? rt.WB.union(row.box, tap.context) : null, tap.context],
        pad = 30,
        barH = (bar.offsetHeight || 60) + 24;
      for (var c = 0; c < cands.length; c++) {
        if (!cands[c]) continue;
        var r = cands[c],
          v = this.board.fit(r, pad),
          k = Math.min(W / v.w, H / v.h);
        r = { x: r.x, y: r.y, w: r.w, h: r.h + barH / k }; // room below for the answer bar
        // That room is under the picture, and a picture near the board's foot has no board there: fit and clampView took the room back, so the
        // bar stood over the lowest candidate and placeSpots hid its spot (Q78 tap 2, "a" under the tray). The board grows to the frame, as for
        // every frame that moves down past the writing (clearTray, clearEdges).
        var B = this.board.bounds;
        if (r.y + r.h + pad > B.y1) B.y1 = r.y + r.h + pad;
        v = this.board.fit(r, pad);
        k = Math.min(W / v.w, H / v.h);
        if (tap.gap * k < TAP_GAP) continue;
        // the line with the candidates only while its writing stays readable (a picture placed far from the line framed both at any
        // scale, finding 10); else the candidates alone, as when the spots would be too close
        if (c === 0 && cands.length > 1 && v.w > this.readableW()) continue;
        var nv = this.clearEdges(this.board.clampView(v), r);
        // what the frame ends as is judged, not what it meant to be: a view that still leaves a candidate off the stage or under the
        // bar is no frame for answering on the board, whatever took the room (the next candidate area, or the plain buttons: never a tray
        // with some of its choices on the board and the others nowhere)
        if (!this.tapReach(tap, nv)) continue;
        tap.keep = c === 0; // the line is in view too: stay here for the answer (else go back to the line after)
        var self = this;
        this._autoGlide = true; // no "Follow" pill flashing while the camera moves by itself
        this.look(nv, 0, 0); // waiting: this only sets sir's view; the glide below moves there. No edge through a line, all of `r` kept
        this.board.glide(this.teacherView, 550).then(function () {
          self._autoGlide = false;
          self.pill();
          self.placeSpots();
        });
        return true;
      }
      return false;
    };
    // A hand-drawn loop (a little more than once round, slightly uneven), like a marker circling something
    function loopPath(seed) {
      var pts = [],
        a0 = -1.9 + seed * 0.7,
        turns = 1.09,
        n = 30;
      for (var i = 0; i <= n; i++) {
        var t = i / n,
          a = a0 + t * turns * 2 * Math.PI,
          r = 40 + 2.2 * Math.sin(3 * a + seed) - 3 * t;
        pts.push((Math.cos(a) * r * 1.03).toFixed(1) + ' ' + (Math.sin(a) * r * 0.97).toFixed(1));
      }
      return 'M' + pts.join(' L');
    }
    P.startTap = function (tap, choices, btns, tried, pick) {
      var self = this,
        wrap = this.$('.l5-spots'),
        box = this.$('.l5-choices');
      clearTimeout(this._tapOut);
      clearTimeout(tap.coachT);
      this._held = null;
      delete this.ui.dataset.held;
      wrap.classList.remove('out', 'nudge', 'hello');
      this.win.spots.set({ view: null });
      // every attempt starts fresh: after a wrong pick (and its help card) he asks again, and the camera and spots must
      // come back exactly as the first time. A size remembered from the last attempt would skip the framing entirely.
      tap.busy = false;
      tap.on = false;
      tap.btns = btns;
      tap.els = [];
      tap.size = null;
      tap.keep = false;
      tap.noBoard = null;
      tap.saved = { view: this.teacherView, last: this._last };
      this._tap = tap;
      // (shown only while data-tap="on", so it's in place for a retry without ever showing on a button ask)
      var tv = this.win.tray.get().view; // React: the hint is the tray's first row (ui/Tray.jsx)
      if (tv)
        this.win.tray.set({
          view: Object.assign({}, tv, { tapHint: { icon: iconSpec('tap', 16), text: T('player', 'tapHint') } }),
        });
      tap.make = function () {
        self.makeSpots(tap, choices, btns, tried, pick);
      };
      tap.waiting = true;
      this.retryTap(tap);
    };
    // Try to frame the ask for answering on the board; if the board is too small right now (on a phone the question
    // panel is often still unfolded from "look at the question" when the ask starts), it's a button ask until the
    // board changes size (the panel folds, the phone turns), and then it tries again (placeSpots → here).
    P.retryTap = function (tap) {
      var st = this.$('.l5-stage'),
        size = st.clientWidth + 'x' + st.clientHeight;
      if (!tap.waiting || tap.busy || size === tap.size) return;
      tap.size = size;
      this.ui.dataset.tap = 'on'; // the compact bar (its real height is what the frame leaves room for)
      if (!this.tapFrame(tap)) {
        delete this.ui.dataset.tap;
        return;
      }
      tap.waiting = false;
      tap.make();
    };
    P.makeSpots = function (tap, choices, btns, tried, pick) {
      var self = this,
        wrap = this.$('.l5-spots');
      // React: the spots (ui/Spots.jsx); one control in two places: pointing at either lights both (P.spotHot)
      var hot = function (i, on) {
        [self.win.spots, self.win.tray].forEach(function (st) {
          var v = st.get().view;
          if (v && (on || v.hot === i)) self.viewSet(st, { hot: on ? i : null });
        });
      };
      this._spotsSeq = (this._spotsSeq || 0) + 1;
      this.win.spots.set({
        view: {
          kind: 'ask',
          seq: this._spotsSeq,
          keep: null,
          pick: pick,
          onHot: hot,
          hot: null,
          marks: {},
          items: tap.targets.map(function (t, i) {
            return {
              key: KEYS[i],
              path: loopPath(i),
              tried: !!(tried && tried[i]),
              delay: 120 + i * 80,
              aria: T('player', 'spotLabel', { key: KEYS[i], label: String(choices[i]).replace(/\$|\\/g, '') }),
            };
          }),
        },
      });
      tap.els = [].slice.call(wrap.children);
      this.viewSet(this.win.tray, { onHot: hot }); // the buttons light their spot too
      tap.on = true;
      this.placeSpots();
      // the first board ask on this device: one short hint (never in the automated review, whose pictures it would cover)
      if (!store(TAP_SEEN_KEY) && !navigator.webdriver)
        tap.coachT = setTimeout(function () {
          if (self._tap === tap && tap.on && !tap.busy && self.mode === 'waiting') self.showCoach();
        }, 900);
    };
    // Where a choice's spot stands on the stage for the stage mapping `p` (P.toStage of a view): on the picture where it stands now, or on a
    // phone in the band above the working; and whether that is a place a finger can use: on the stage, clear of the answer bar (its top edge,
    // `barTop`) and of a phone's band. One rule for placeSpots (which hides the spot) and tapFrame / tapReach (which refuse a frame that would).
    P.spotSeat = function (t, p) {
      var x = p.ox + (t.cx - p.v.x) * p.k,
        y = p.oy + (t.cy + this.pinShift(t.box) - p.v.y) * p.k,
        bs = this.bandSpot(t.box, t.cx, t.cy);
      return bs ? { x: bs.x, y: bs.y, bs: true } : { x: x, y: y, bs: false };
    };
    P.spotHidden = function (s, p, barTop) {
      return s.x < 4 || s.x > p.W - 4 || s.y < 4 || s.y > barTop - 6 || (!s.bs && s.y < this.bandPx());
    };
    // Would every choice of this ask stand in sight, above the tray, if the camera were on `view`? (tapFrame asks it of the frame it ends with)
    P.tapReach = function (tap, view) {
      var p = this.toStage(view),
        bar = this.$('.l5-choices'),
        self = this;
      if (!p) return false;
      var barTop = bar.offsetHeight ? bar.offsetTop : p.H;
      return tap.targets.every(function (t) {
        return !self.spotHidden(self.spotSeat(t, p), p, barTop);
      });
    };
    // Put the spots over their places for the current view. Also re-checks the size rule against sir's view
    // (rotation, window resize): below it the ask quietly becomes the button ask, and back when there's room again.
    P.placeSpots = function () {
      var tap = this._tap || this._held;
      if (!tap) return;
      if (tap.waiting) {
        if (this.mode === 'waiting') this.retryTap(tap);
        return;
      }
      if (!tap.els || !tap.els.length) return;
      var p = this.toStage(this.board.view),
        tv = this.toStage(this.teacherView);
      if (!p) return;
      var size = this.$('.l5-stage').clientWidth + 'x' + this.$('.l5-stage').clientHeight;
      var fits = (!tv || tap.gap * tv.k >= TAP_GAP * 0.9) && tap.noBoard !== size; // noBoard: a spot of his own view was hidden at this size (below)
      if (fits !== tap.on && !tap.busy) {
        tap.on = fits;
        if (fits) this.ui.dataset.tap = 'on';
        else {
          delete this.ui.dataset.tap;
          this.closeCoach(false);
        }
      }
      if (!tap.on) return;
      var bar = this.$('.l5-choices'),
        barTop = bar.offsetHeight ? bar.offsetTop : p.H;
      var gapPx = tap.gap * p.k,
        tooClose = gapPx * 0.92 < 30; // zoomed far out by the student: spots would overlap
      var C = tap.context,
        ccx = C.x + C.w / 2,
        ccy = C.y + C.h / 2;
      var self = this,
        seat = tap.targets.map(function (t) {
          return self.spotSeat(t, p);
        }),
        hide = seat.map(function (s) {
          return tooClose || self.spotHidden(s, p, barTop);
        });
      // On sir's own view, at rest, every choice must be on the board where its button says: one hidden under the tray (or off the stage) is
      // an ask half on the board and half nowhere. It can't be answered as a board ask, so it is the plain button ask, never worse (the
      // student's own panning or zooming away is theirs: spots leaving the stage then is right, and they come back with the view).
      if (
        this._tap === tap &&
        !tap.busy &&
        !tooClose &&
        !this._autoGlide &&
        hide.some(Boolean) &&
        !this.differs(this.board.view, this.teacherView)
      ) {
        console.warn('board answers off for "' + tap.it.id + '": a choice is out of sight on sir\'s own view');
        tap.on = false;
        tap.noBoard = size;
        delete this.ui.dataset.tap;
        this.closeCoach(false);
        this.clearTray();
        return;
      }
      tap.els.forEach(function (sp, i) {
        var t = tap.targets[i],
          x = seat[i].x,
          y = seat[i].y; // on the picture where it stands now (on a phone: in the band above the working)
        var d = Math.min(Math.max(44, Math.max(t.box.w, t.box.h) * p.k + 18), gapPx * 0.92, 80);
        sp.style.left = (x - d / 2).toFixed(1) + 'px';
        sp.style.top = (y - d / 2).toFixed(1) + 'px';
        sp.style.width = sp.style.height = d.toFixed(1) + 'px';
        // the key letter sits on the side facing away from the middle of the molecule/diagram, where there's room
        var ang = Math.atan2(t.cy - ccy, t.cx - ccx),
          key = sp.querySelector('.l5-spot-key');
        if (Math.abs(t.cy - ccy) + Math.abs(t.cx - ccx) < 1) ang = -Math.PI / 4;
        key.style.left = (d / 2 + Math.cos(ang) * d * 0.5 - 10.5).toFixed(1) + 'px';
        key.style.top = (d / 2 + Math.sin(ang) * d * 0.5 - 10.5).toFixed(1) + 'px';
      });
      // off screen, under the answer bar or under a phone's picture band (by the spot's own place in the ask: a held one is the pick's)
      var away = {};
      hide.forEach(function (hd, k) {
        away[tap.heldAt != null ? tap.heldAt : k] = hd;
      });
      var sv = this.win.spots.get().view;
      if (sv && JSON.stringify(sv.away || {}) !== JSON.stringify(away)) this.viewSet(this.win.spots, { away: away });
      if (!this.$('.l5-coach').hidden) this.placeCoach();
    };
    // A pick: the spot (and its button) say right or wrong for a moment; the others step back
    P.markPick = function (i, ok) {
      var tap = this._tap;
      if (!tap) return;
      this.viewSet(this.win.spots, {
        marks: Object.assign({}, this.win.spots.get().view && this.win.spots.get().view.marks, {
          [i]: { ok: ok, dim: true },
        }),
        hot: null,
      }); // React: the spot's ✓/✗, the others dimmed (ui/Spots.jsx)
      this.viewSet(this.win.tray, {
        marks: Object.assign({}, this.win.tray.get().view && this.win.tray.get().view.marks, { [i]: { ok: ok } }),
      });
      try {
        if (navigator.vibrate && rt.matchMedia('(pointer: coarse)').matches) navigator.vibrate(ok ? 12 : [10, 50, 10]);
      } catch (e) {
        /* no haptics */
      }
    };
    // A tap on the board that missed every spot: show where they are (not a wrong answer)
    P.nudgeSpots = function () {
      if (Date.now() - (this._nudged || 0) < 900) return;
      this._nudged = Date.now();
      var wrap = this.$('.l5-spots');
      wrap.classList.remove('nudge');
      void wrap.offsetWidth;
      wrap.classList.add('nudge');
      this.toast(T('player', 'tapSpots'));
    };
    // The ask is over (answered, hint asked, rewound, restarted): spots out, sir's view back to the line if it moved away
    P.endTap = function (now) {
      var self = this,
        tap = this._tap,
        wrap = this.$('.l5-spots');
      if (!tap) {
        if (now) this.win.spots.set({ view: null });
        return;
      }
      this._tap = null;
      clearTimeout(tap.coachT);
      this.closeCoach(false);
      delete this.ui.dataset.tap;
      if (tap.saved && !tap.keep) {
        this.teacherView = tap.saved.view;
        this._last = tap.saved.last;
      }
      this._autoGlide = false;
      clearTimeout(this._tapOut);
      if (now) {
        this._held = null;
        delete this.ui.dataset.held;
        wrap.classList.remove('out');
        this.win.spots.set({ view: null });
        return;
      }
      var keep = tap.hold != null && tap.els && tap.els[tap.hold];
      tap.hold = null;
      if (keep) {
        // A tap answer: the picked ring stays, green ✓ or red ✗, while he writes it on the blank and says why (user,
        // 2026-10-25: the circles were removed "instantly"). The others step out. It follows the camera (placeSpots) and
        // goes with the red pick (dropHeld), or after he confirms a right one.
        var i = tap.els.indexOf(keep),
          sv = this.win.spots.get().view;
        if (sv) this.win.spots.set({ view: Object.assign({}, sv, { keep: i }) }); // the others leave (React keeps this one's element)
        this._held = Object.assign({}, tap, {
          els: [keep],
          targets: [tap.targets[i]],
          heldAt: i,
          on: true,
          waiting: false,
          busy: true,
        });
        this.ui.dataset.held = '1';
        this.placeSpots();
        return;
      }
      wrap.classList.add('out');
      this._tapOut = setTimeout(function () {
        wrap.classList.remove('out', 'nudge', 'hello');
        self.win.spots.set({ view: null });
      }, 260);
    };
    P.dropHeld = function () {
      // the answered ring leaves (fades), when its moment is over
      var held = this._held,
        wrap = this.$('.l5-spots'),
        self = this;
      if (!held) return;
      this._held = null;
      wrap.classList.add('out');
      this._tapOut = setTimeout(function () {
        if (!self._tap && !self._held) {
          wrap.classList.remove('out', 'nudge', 'hello');
          self.win.spots.set({ view: null });
          delete self.ui.dataset.held;
        }
      }, 260);
    };
    // The first-time hint: a small card beside the spots, the board softened around them. Short, once per device.
    P.showCoach = function () {
      this.win.coach.set({ open: true }); // React: its words and "Got it" (ui/Coach.jsx); the engine places it (P.placeCoach)
      this.ui.dataset.coach = '1';
      var wrap = this.$('.l5-spots');
      wrap.classList.remove('hello');
      void wrap.offsetWidth;
      wrap.classList.add('hello'); // every spot pings at once: none is singled out
      this.placeCoach();
    };
    // Beside the spots, on whichever side has room, never over a spot or the answer bar; the caret points at them
    P.placeCoach = function () {
      var c = this.$('.l5-coach'),
        tap = this._tap,
        st = this.$('.l5-stage');
      if (c.hidden || !tap) return;
      var W = st.clientWidth,
        H = st.clientHeight,
        bar = this.$('.l5-choices'),
        floor = (bar.offsetHeight ? bar.offsetTop : H) - 10;
      var sb = null;
      (tap.els || []).forEach(function (sp) {
        if (!sp.classList.contains('away'))
          sb = rt.WB.union(sb, { x: sp.offsetLeft, y: sp.offsetTop, w: sp.offsetWidth, h: sp.offsetHeight });
      });
      var cw = c.offsetWidth,
        ch = c.offsetHeight,
        gap = 16,
        x,
        y,
        side = '';
      if (sb) {
        var cy = Math.max(10, Math.min(floor - ch, sb.y + sb.h / 2 - ch / 2)),
          cx = Math.max(10, Math.min(W - cw - 10, sb.x + sb.w / 2 - cw / 2));
        var opts = [
          ['left', sb.x - gap - cw, cy],
          ['right', sb.x + sb.w + gap, cy],
          ['top', cx, sb.y - gap - ch],
          ['bottom', cx, sb.y + sb.h + gap],
        ];
        for (var i = 0; i < opts.length; i++) {
          var o = opts[i];
          if (o[1] >= 10 && o[1] + cw <= W - 10 && o[2] >= 10 && o[2] + ch <= floor) {
            side = o[0];
            x = o[1];
            y = o[2];
            break;
          }
        }
      }
      if (!side) {
        x = Math.max(10, (W - cw) / 2);
        y = 10;
      } // no room beside them: top of the board, no caret
      c.style.left = x + 'px';
      c.style.top = y + 'px';
      c.dataset.side = side;
      if (side && sb) {
        // the caret sits on the edge facing the spots, as close to their middle as the card allows
        var along = side === 'left' || side === 'right' ? sb.y + sb.h / 2 - y : sb.x + sb.w / 2 - x;
        var max = side === 'left' || side === 'right' ? ch - 18 : cw - 18;
        c.style.setProperty('--co', Math.max(18, Math.min(max, along)) + 'px');
      }
    };
    // seen: they read it or acted (Got it, a pick, a press elsewhere, Esc), so it never shows again on this device
    P.closeCoach = function (seen) {
      if (!this.win || !this.win.coach.get().open) return false;
      this.win.coach.set({ open: false });
      delete this.ui.dataset.coach;
      if (seen) {
        store(TAP_SEEN_KEY, '1');
        this._coachShut = Date.now();
      }
      return true;
    };

    // The student's own answer on a sticky note, written while he says "you marked B": their option,
    // their time and the real share of students who made the same choice (only real data).
    P.note = async function (token, it) {
      var self = this,
        S = this.S,
        b = this.board,
        q = this.q,
        mine = this.mine(),
        k = mine ? mine.k : -1;
      var NX = this.cfg.noteX,
        n = b.note(NX, 30, 440, 100); // its height is set once its rows are laid out (lay, below)
      var lay = this.noteLayout(mine, n.layer),
        nh = lay.h;
      n.size(440, nh); // the note is as tall as what it holds
      // A student who never opened it (or left it) has one line on the note, and the verdict comes only at the reveal, at the lesson's end: the
      // card kept the verdict's room from the start, a large empty card for the whole lesson (Q76, Q77, Q80, Q84, Q85 rehearsals, 2026-11-11).
      // It is as big as its one line now and grows to the verdict at the reveal (settleNote); its full room stays kept on the board (`box`), so
      // nothing else is placed where the verdict will go.
      var small = !mine && lay.firstW > 0 && lay.firstH > 0 && lay.firstH < nh;
      if (small) n.size(Math.min(440, lay.firstW), lay.firstH);
      var texts = lay.first;
      S.note = {
        n: n,
        k: k,
        mine: mine,
        h: nh,
        box: { x: NX - 10, y: 16, w: 460, h: nh + 24 },
        mineBox: lay.mineBox,
        layout: lay.info,
        verdict: lay.verdict,
        small: small,
        smallSize: small ? { w: Math.min(440, lay.firstW), h: lay.firstH } : null,
      };
      b.extend(S.note.box);
      if (this.narrow()) this.look(this.fair(this.board.fit(S.note.box, 16), { keep: S.note.box }), 450, 0); // a phone starts on its column: the note is framed while he reads it out
      if (!it.say) {
        // never opened (P.caseFor): no line to write it on, so it is written at once, in silence, and the lesson goes on
        await n.show();
        await b.draw(
          texts.reduce(function (a, tt) {
            return a.concat(tt.paths);
          }, []),
          900,
        );
        this.live(token);
        return;
      }
      await this.beat(token, {
        say: it.say,
        caption: it.caption,
        src: this.src(it.say),
        plan: function (ctx) {
          // the opening line is the format's fixed sentence ("You marked X… / You left this one", clear-style rule 7);
          // cfg.noteAt names the word to start writing on
          return n
            .show()
            .then(function () {
              return ctx.waitFor(ctx.at(self.cfg.noteAt || (LC.language().opening || {}).noteAt, 0.15));
            })
            .then(function () {
              return b.draw(
                texts.reduce(function (a, tt) {
                  return a.concat(tt.paths);
                }, []),
                1400,
              );
            });
        },
      });
    };
    // The sticky note's rows. It read as crude (owner, 2026-11-11): "You marked: (A)" with the ring and the ✗ over its words, the option's
    // value alone on the line under it, then "Correct: (D)" at another place. Now it is laid out as a small card: a label in the first column
    // ("You marked", "Correct"), the answer in the second, at one x for both rows, so (A) and (D) are compared straight down; the option's
    // value shares its letter's line when it fits there, and a long one goes under the row across the note's width (a picture: the letter
    // alone). The ✗ and the ring round their answer go beside the answer's real ink, in room kept for them. Everything is measured with the
    // board's own handwriting (a fraction is taller than a word). The verdict row is measured now, so the note is tall enough from the
    // start, and written only at the reveal (settleNote): created then, so going back before the reveal takes it away with the rest.
    var NOTE_PAD = 20,
      NOTE_LBL = 27,
      NOTE_VAL = 34,
      NOTE_MORE = 28,
      NOTE_MARK = 52; // board units: margins, label/answer/long-text sizes, room for the ✗
    var NOTE_IN = 32; // the writing's left inset: clear of the card's edge rule (Board.note, x 11 to 16), which says the verdict at the reveal
    P.noteLayout = function (mine, layer) {
      var self = this,
        b = this.board,
        W = 440,
        NX = this.cfg.noteX,
        NY = 30,
        k = mine ? mine.k : -1,
        ok = !!(mine && mine.right);
      var INK = 'var(--wb-note-ink)',
        LABEL = 'var(--wb-note-label)'; // the card's ink: tokens (css/lesson5.css), so it reads on the card in either theme
      var size = function (s, sz) {
        var l = b.line(s, 0, 0, { size: sz }),
          bx = l.box;
        l.remove();
        return bx;
      }; // relative to its baseline
      var rightK = this.q.options
        ? this.q.options.reduce(function (a, o, i) {
            return o.isCorrect ? a.concat([i]) : a;
          }, [])
        : [];
      var verdict = ok
        ? { single: T('board', 'spotOn') }
        : {
            label: T('board', 'correctLabel'),
            value: this.numeric() ? '$' + this.rightText() + '$' : this.rightText(),
            more: !this.numeric() && rightK.length === 1 ? (this.lesson.question.options || [])[rightK[0]] : '',
          };
      var row1 = !mine
        ? { single: T('board', this.kind() === 'unseen' ? 'unseen' : 'skipped') }
        : {
            label: T('board', k >= 0 || mine.letters ? 'markedLabel' : mine.text ? 'enteredLabel' : 'answerLabel'),
            value:
              k >= 0 || mine.letters ? '(' + (mine.letters || LETTER[k]) + ')' : mine.text ? '$' + mine.text + '$' : '',
            more: k >= 0 ? mine.text : '',
          };
      var labels = [row1, verdict]
        .filter(function (r) {
          return r.label;
        })
        .map(function (r) {
          return size(r.label, NOTE_LBL).w;
        });
      var vx = NOTE_IN + (labels.length ? Math.max.apply(null, labels) : 0) + 30; // a ring round their answer (17 past its ink) never touches its label
      // an option's value beside its letter when it fits the row (one line, room left for the ✗ on their row), else under the row
      var join = function (r, mark) {
        var room = W - vx - NOTE_PAD - (mark ? NOTE_MARK : 0),
          one = r.more ? self.noteLines(r.more, NOTE_VAL, room) : [];
        if (one.length === 1 && size(r.value + ' ' + one[0], NOTE_VAL).w <= room) {
          r.value += ' ' + one[0];
          r.inline = true;
          r.more = '';
        }
      };
      if (row1.label && row1.more) join(row1, !ok);
      if (verdict.label && verdict.more) {
        join(verdict, false);
        verdict.more = '';
      } // the right one's letter is enough when its value doesn't fit
      var y = 30,
        out = { first: [], info: { valueX: NX + vx, rows: [] } }; // room above for a ring round their answer (14 over its ink)
      var put = function (r, draw) {
        // one row on the note: its baseline below the row above, by its own tallest piece
        var pieces = r.single
          ? [[r.single, NOTE_IN, 36, INK]]
          : [
              [r.label, NOTE_IN, NOTE_LBL, LABEL],
              [r.value, vx, NOTE_VAL, INK],
            ];
        var boxes = pieces
          .map(function (p) {
            return p[0] ? size(p[0], p[2]) : null;
          })
          .filter(Boolean);
        var up = Math.max.apply(
            null,
            boxes
              .map(function (bx) {
                return -bx.y;
              })
              .concat([24]),
          ),
          down = Math.max.apply(
            null,
            boxes
              .map(function (bx) {
                return bx.y + bx.h;
              })
              .concat([8]),
          );
        var base = y + up;
        if (draw)
          pieces.forEach(function (p) {
            if (p[0]) out.first.push(b.line(p[0], p[1], base, { size: p[2], color: p[3], layer: layer }));
          });
        r.y = base;
        y = base + down + 16;
        out.info.rows.push({
          label: r.label || r.single,
          value: r.single ? null : r.value,
          inline: !!r.inline,
          valueX: r.single ? null : NX + vx,
          y: NY + base,
        });
        if (!r.single && r.value) {
          var vb = size(r.value, NOTE_VAL);
          r.box = { x: NX + vx + vb.x - 4, y: NY + base + vb.y - 4, w: vb.w + 8, h: vb.h + 8 };
        }
        if (r.more)
          self.noteLines(r.more, NOTE_MORE, W - NOTE_IN - NOTE_PAD).forEach(function (t) {
            // a long option, under its row, the note's width
            var bx = size(t, NOTE_MORE),
              at = y - 6 + Math.max(20, -bx.y);
            if (draw) out.first.push(b.line(t, NOTE_IN, at, { size: NOTE_MORE, color: LABEL, layer: layer }));
            y = at + Math.max(8, bx.y + bx.h) + 12;
          });
      };
      put(row1, true);
      // the card's first row alone, for a note with nothing of theirs on it (P.note: compact until the reveal)
      out.firstH = Math.ceil(y - 4);
      out.firstW = Math.ceil(
        out.first.reduce(function (m, l) {
          return Math.max(m, l.box.x + l.box.w);
        }, 0) + NOTE_PAD,
      );
      y += 10; // clear of the ring a mistake line may draw round their answer
      put(verdict, false);
      out.h = Math.ceil(y + 6);
      out.mineBox = row1.box || { x: NX + NOTE_IN - 4, y: NY + 22, w: 300, h: 44 };
      out.verdict = { single: verdict.single, label: verdict.label, value: verdict.value, x: vx, y: verdict.y };
      return out;
    };
    P.notNotes = function (ink) {
      ink.forEach(function (k) {
        (k.el || k.path || k.g).setAttribute('data-nb', 'skip');
      });
      return ink;
    };
    P.settleNote = async function () {
      // the verdict on the note: a ✗ beside their answer, the right one in the row kept for it
      var S = this.S,
        n = S.note;
      if (!n) return;
      var b = this.board,
        items = [],
        ok = n.mine && n.mine.right,
        v = n.verdict,
        GOOD = 'var(--wb-note-good)';
      if (n.small) {
        // the compact card (P.note) grows to hold the verdict, in the room kept for it
        var rc = n.n.card,
          w0 = +rc.getAttribute('width'),
          h0 = +rc.getAttribute('height');
        n.small = false;
        await b.clock.animate(320, function (p) {
          n.n.size(+(w0 + (440 - w0) * p).toFixed(1), +(h0 + (n.h - h0) * p).toFixed(1));
        });
      }
      // the card's edge comes in the verdict's role (a skipped one has none: nothing of theirs to judge), never alone (colour is not the only cue):
      // a ✗ beside a wrong answer (the same sign as a wrong pick on the board), clear of the ring a mistake line may draw round it (+17 each side);
      // a right one says "Spot on ✓" (board.spotOn)
      if (n.mine) n.n.verdict(ok ? 'right' : 'wrong');
      if (n.mine && !ok)
        items = items.concat(
          this.notNotes(
            b.mark(
              'cross',
              { x: n.mineBox.x + n.mineBox.w + 36, y: n.mineBox.y + n.mineBox.h / 2 - 2, w: 4, h: 4 },
              { tone: 'bad', size2: 12 },
            ),
          ),
        );
      var t = v.single
        ? [b.line(v.single, NOTE_IN, v.y, { size: 36, color: GOOD, layer: n.n.layer })]
        : [
            b.line(v.label, NOTE_IN, v.y, { size: NOTE_LBL, color: 'var(--wb-note-label)', layer: n.n.layer }),
            b.line(v.value, v.x, v.y, { size: NOTE_VAL, color: GOOD, layer: n.n.layer }),
          ];
      await b.draw(
        items.concat(
          t.reduce(function (a, l) {
            return a.concat(l.paths);
          }, []),
        ),
        1100,
      );
    };

    // "Explain again from here": erase back to step k (newest first), then replay from k
    P.rewindTo = async function (k, o) {
      o = o || {};
      this.closeMenu(false);
      var S = this.S,
        cp = S && S.cps[k];
      if (!cp) return;
      this.rvEnd(false);
      this.ffStop(!!o.seek); // a jump's own cut keeps the frozen picture (P.seekTo)
      this.stopSayStep();
      this.clearStopped();
      this.ciClose('gone', true);
      this.ciEngaged(); // a check-in up closes; the student moved: they are with it, the stretch starts again
      if (S.answered && k <= S.answered.at) S.answered = null; // back before the answer: it isn't reached yet
      S.stepOn = null; // the step in hand is rubbed out: the one replayed says when it is in progress again
      var token = ++this.run,
        b = this.board;
      if (!o.seek) this.warmItem(this.route, k);
      this.route.state = 'live';
      if (this.audio) this.audio.pause();
      this.audio = null; // that line is being rubbed out: pausing and resuming during the wipe must not voice its tail again
      this.trayShow(null);
      this.endTap(true);
      this.notesShown(true); // the notes card from the first second, holding what is written so far (owner 2026-11-22, ADR 0077)
      this.clock.paused = false;
      this.setMode('talking');
      this.focus(null);
      this._asking = null;
      this._readingRows = null;
      this.clearHands();
      // A part a later line replaced is hidden, not gone (drawPart): going back past that line brings it back, whether it then stays or is wiped below with the rest
      (S.replaced || [])
        .splice(0)
        .filter(function (rp) {
          if (rp.idx < k) {
            S.replaced.push(rp);
            return false;
          }
          return true;
        })
        .forEach(function (rp) {
          rp.nodes.forEach(function (e) {
            e.style.display = '';
          });
          if (S.diag && S.diag.groups) S.diag.groups[rp.id] = rp.nodes;
        });
      if (S.helpers)
        S.helpers = S.helpers.filter(function (hp) {
          return hp.idx < k;
        }); // his helper sketches kept for the notes (handMove): a step replayed draws its own again
      var now = this.counts(),
        layers = [b.under, b.notes, b.ink, b.over],
        groups = [];
      for (var j = S.cps.length - 1; j >= k; j--) {
        var from = S.cps[j].n,
          to = j + 1 < S.cps.length ? S.cps[j + 1].n : now,
          g = [];
        layers.forEach(function (Lr, n) {
          g = g.concat([].slice.call(Lr.childNodes, from[n], to[n]));
        });
        if (g.length) groups.push(g);
      }
      var self = this,
        all = groups.reduce(function (bb, g) {
          return g.reduce(function (x, e) {
            return rt.WB.union(x, b.boxOf(e));
          }, bb);
        }, null);
      var wiping = null,
        cv = this.teacherView || b.view,
        near = all && cv && all.w + 80 <= cv.w && all.h + 80 <= cv.h,
        wipe = function () {
          // look at what goes, then the eraser (once, whoever asks first)
          // a jump forward (o.seek) cuts behind the frozen picture (P.freeze): nothing to see, so no eraser and no camera
          if (o.seek)
            return (
              wiping ||
              (wiping = Promise.resolve().then(function () {
                groups.forEach(function (g) {
                  g.forEach(function (e) {
                    e.remove();
                  });
                });
              }))
            );
          return (
            wiping ||
            (wiping = (
              all ? (near ? self.look(self.viewOn(all, cv), 600, 0) : self.look(all, 600, 40)) : Promise.resolve()
            ).then(function () {
              return b.erase(groups, o.quiet ? 700 : Math.min(3600, 900 + groups.length * 300));
            }))
          );
        };
      var again = !o.quiet && LC.PHRASES.again,
        asay = again && (again[this.lang] || again.en);
      try {
        // he says it while he erases: a phrase like any other, voiced by tools/gen_voice.py (it used to be a silent caption)
        if (asay)
          await this.beat(token, {
            say: asay,
            caption: this.lang === 'hi' ? again.en : '',
            src: this.src(asay),
            plan: wipe,
          });
        await wipe();
      } catch (e) {
        this.failed(e, token);
        return;
      }
      S.annos.splice(cp.annos).forEach(function (a) {
        a.remove();
      });
      // What was written inside the sticky note after this step (the verdict on it, "Correct: (D)"): the note lives in its own group, outside the layers the eraser walks
      var noteGone = cp.note ? [].slice.call(cp.note.n.layer.childNodes, cp.noteN) : [];
      noteGone.forEach(function (e) {
        e.remove();
      });
      // back before the reveal: the verdict's ink is gone, so its edge and the card's growth go too (a compact card was a large empty one again)
      if (noteGone.length) {
        cp.note.n.verdict(null);
        if (cp.note.smallSize) {
          cp.note.n.size(cp.note.smallSize.w, cp.note.smallSize.h);
          cp.note.small = true;
        }
      }
      S.y = cp.y;
      S.prevBottom = cp.pb;
      S.prevTall = cp.pt;
      S.lines = Object.assign({}, cp.lines);
      S.mol = cp.mol;
      S.molBox = cp.molBox;
      S.zone = cp.zone;
      S.diag = cp.diag;
      S.note = cp.note;
      if (S.pics) S.pics.length = cp.pics || 0; // a picture drawn after this step is gone again: its place is free (prepDiagram)
      b.bounds = Object.assign({}, cp.bounds);
      S.under = cp.under;
      this.teacherView = cp.view ? Object.assign({}, cp.view) : null;
      this._last = cp.last || null;
      if (o.seek) b.setView(cp.view || this.startView());
      else b.glide(cp.view || this.startView(), 600);
      S.rows = S.rows.filter(function (r) {
        return r.idx < k;
      });
      if (S.ciLast != null && S.ciLast >= k) S.ciLast = null; // back before the last check-in: the steps since "the last one" count from the top again
      S.things = S.things.filter(function (t) {
        return t.q || t.idx < k;
      });
      S.dlabels = (S.dlabels || []).filter(function (dl) {
        return dl.idx < k;
      });
      // what was drawn after this step is gone again: a label still counted as drawn gave the maths its colour before the picture had it
      if (S.drawn && cp.drawn != null) S.drawn.length = cp.drawn;
      S.cps.length = k;
      this.hideChip();
      this.listPaths();
      if (this.ctx && this.ctx.onReset) this.ctx.onReset();
      if (o.seek) this._ffWant = o.seek; // a jump (P.seekTo): from here on to its target
      try {
        await this.playOut(token, k);
      } catch (e) {
        this.failed(e, token);
      }
    };

    // ---------- the line menu ----------
    // A small menu on the board: entries [{icon, html, cls, fn}], placed near (cx, cy) or above the controls
    // `paused`: the menu itself stopped him (tap while talking, "Didn't get it?"), so closing it without a
    // choice (✕, tap elsewhere, Esc, the same button again, "Carry on") lets him carry on.
    P.menu = function (entries, cx, cy, paused) {
      var self = this;
      this.closeCoach(false); // the menu hides the spots; the hint comes back with them at the next ask
      this._menuPaused = !!paused;
      if (paused)
        entries = entries.concat([
          {
            icon: 'play',
            cls: 'go',
            label: T('menu', 'carryOn'),
            fn: function () {
              self.resume();
            },
          },
        ]);
      // React: the menu's buttons and where it goes (ui/LineMenu.jsx); entries [{ icon (a name), cls, hint, label, fn }]
      this._menuEntries = entries;
      this._menuSeq = (this._menuSeq || 0) + 1;
      this.win.menu.set({
        open: true,
        seq: this._menuSeq,
        cx: cx,
        cy: cy,
        entries: entries.map(function (en) {
          return { icon: iconSpec(en.icon, 13), cls: en.cls, hint: en.hint, label: en.label };
        }),
      });
    };
    P.menuPick = function (j) {
      // a button of the menu (ui/LineMenu.jsx)
      var en = (this._menuEntries || [])[j];
      if (!en) return;
      this._menuPaused = false;
      this.win.menu.set({ open: false });
      en.fn();
    };
    P.closeMenu = function (resume) {
      if (!this.win.menu.get().open) return false;
      this.win.menu.set({ open: false });
      var was = this._menuPaused;
      this._menuPaused = false;
      if (resume !== false && was && this.mode === 'paused') this.resume();
      return true;
    };
    P.helpEntry = function (sd, source) {
      var self = this;
      return {
        icon: 'help',
        cls: 'sd',
        hint: T('menu', 'simpler'),
        label: plainMath(this.sideLabel(sd)),
        fn: function () {
          self.openSide(sd, null, source || 'Line Menu');
        },
      };
    };
    P.openMenu = function (row, cx, cy, paused) {
      var self = this,
        sides = row.id ? this.sidesFor(row.id) : [];
      if (this._sayingStep) return;
      var L = row.id && this.S.lines[row.id],
        k = L ? this.stepAt(L, cx, cy) : -1;
      // "What was that?": hear the step (or the line) again from his own recording, without erasing anything (ADR 0046)
      var again =
        L && L.say
          ? [
              {
                icon: 'play',
                cls: 'st',
                label: T('menu', k >= 0 ? 'stepAgain' : 'lineAgain'),
                fn: function () {
                  self.an.sayAgain(row);
                  self.sayStep(row.id, L, k, paused);
                  self.nudgeFlag('again', 1500);
                },
              },
            ]
          : [];
      var flag =
        this._flagsOk && row.idx != null
          ? [
              {
                icon: 'momentFlag',
                cls: 'fb',
                label: T('feedback', 'momentEntry'),
                fn: function () {
                  self.flagAt(row.idx, paused);
                },
              },
            ]
          : []; // ADR 0077
      this.menu(
        again
          .concat([
            {
              icon: 'restart',
              cls: 'rw',
              label: T('menu', 'fromHere'),
              fn: function () {
                self.an.explainFromHere(row);
                self.rewindTo(row.idx);
                self.nudgeFlag('again', 1500);
              },
            },
          ])
          .concat(
            sides.map(function (sd) {
              return self.helpEntry(sd);
            }),
          )
          .concat(flag),
        cx,
        cy,
        paused,
      );
    };
    // ---------- "Say this step again" (ADR 0046) ----------
    // A tap on a step of a written line: he says again the sentence that wrote it, from his own recording, while everything else on
    // the board softens; then the lesson carries on where it was. Nothing on the board changes. Which sentence wrote which step is
    // what the line's steps already know (LessonCore.alignParts); a line not in steps, or a tap beside its steps, replays the line.
    P.stepAt = function (L, cx, cy) {
      // the step of a written line under a point on screen, or -1
      if (!L.parts || L.parts.length < 2 || cx == null) return -1;
      var p = this.board.screenToWorld(cx, cy);
      for (var k = 0; k < L.parts.length; k++) {
        var b = L.parts[k].box;
        if (b && p.x >= b.x - 10 && p.x <= b.x + b.w + 10 && p.y >= b.y - 12 && p.y <= b.y + b.h + 12) return k;
      }
      return -1;
    };
    // at: each step's first spoken word, when the words are not the ones the line was written with (L.parts[k].word)
    P.stepSpan = function (L, k, T, at) {
      // [start, end] in ms of the sentence(s) that wrote step k (k < 0: the whole line)
      var W = T.words,
        n = W.length;
      if (!n) return null;
      if (k < 0 || !L.parts) return [W[0].s, W[n - 1].e];
      var wd = function (j) {
        return at ? at[j] : L.parts[j].word;
      };
      var a = Math.min(wd(k) || 0, n - 1),
        next = k + 1 < L.parts.length ? Math.min(wd(k + 1), n - 1) : n;
      while (a > 0 && !LC.sentEnd(W[a - 1].w)) a--; // from the start of its sentence
      var e = Math.max(a, next - 1);
      while (e < n - 1 && !LC.sentEnd(W[e].w)) e++; // to the end of the sentence the next step starts in, or the line's end
      return [W[a].s, W[e].e];
    };
    // The line as the language on screen says it. A line keeps what it was written with, and a language switch since then rewinds only
    // from the step he is on: the lines above it are still the old language's, and replaying their words (and clip) spoke the wrong language.
    P.itemById = function (id) {
      var hit = null;
      (function walk(items) {
        (items || []).forEach(function (it) {
          if (hit) return;
          if (it.id === id) hit = it;
          (it.cases || []).forEach(function (c) {
            walk(c.items);
          });
        });
      })((this.route && this.route.items) || []);
      return hit;
    };
    P.sayStep = async function (id, L, k, resumeAfter) {
      this.ciEngaged(); // "say this step again": they are engaged, the stretch starts again
      var self = this,
        b = this.board,
        S = this.S,
        run = this.run,
        a = null;
      var it = id ? this.itemById(id) : null,
        say = (it && it.say) || L.say,
        src = it ? this.src(it.say) : L.src,
        at = null;
      if (say !== L.say && k >= 0) {
        // its steps' first words, in these words; steps that can't be found again: the whole line
        var plan = it && it.board ? LC.boardSteps(it.board) : null;
        if (plan && L.parts && plan.parts.length === L.parts.length)
          at = LC.alignParts(plan.parts, say).map(function (x) {
            return x.i;
          });
        else k = -1;
      }
      if (this.mode === 'talking') {
        this.pause();
        resumeAfter = true;
      }
      this._sayingStep = true;
      // Whatever moves the lesson on (closing it, Resume, a rewind, another solution, another language) ends the replay (stopSayStep): after
      // that nothing here may restore or resume anything, or a closed lesson spoke on and a rewound one was set going twice.
      var mine = (this._say = { b: b, a: null, el: null, spot: false });
      var gone = function () {
        return self._say !== mine || run !== self.run || self.modal.hidden;
      };
      try {
        var c = src ? await decode(src, true) : null,
          tm =
            exactTimingFor(self, src, say, c ? c.dur : null) ||
            (c && analyse(c, say)) ||
            fallbackTiming(say, Math.max(1900, say.length * 62));
        if (gone()) return;
        var span = this.stepSpan(L, k, tm, at);
        if (!span) return;
        var words = tm.words
          .filter(function (w) {
            return w.s >= span[0] - 1 && w.e <= span[1] + 1;
          })
          .map(function (w) {
            return w.w;
          });
        mine.el = this.sayAgainShow(pretty(words.join(' ')));
        if (S) S.handSpot = null; // this spot is the replay's: a hand spot's timer must not lift it
        b.spot([k >= 0 ? L.parts[k].box : L.box], { dim: 0.6, owner: 'replay' });
        mine.spot = true; // (the lesson is paused here: on its held clock the spot is instant, Board.spot)
        if (src) {
          a = mine.a = new Audio(heldUrl(src) || curl(src));
          await new Promise(function (r) {
            a.addEventListener('loadedmetadata', r, { once: true });
            a.addEventListener('error', r, { once: true });
            setTimeout(r, 4000);
          });
          if (gone()) return;
          a.currentTime = span[0] / 1000;
          await a.play().catch(function () {});
          await new Promise(function (r) {
            // until the end of that sentence (or the clip), checked every frame
            (function f() {
              if (gone() || a.ended || a.paused || a.currentTime * 1000 >= span[1]) return r();
              requestAnimationFrame(f);
            })();
            setTimeout(r, span[1] - span[0] + 3000);
          });
        } else
          await new Promise(function (r) {
            // no recording yet: the words, for as long as they take
            var iv = setInterval(function () {
              if (gone()) {
                clearInterval(iv);
                r();
              }
            }, 100);
            setTimeout(function () {
              clearInterval(iv);
              r();
            }, span[1] - span[0]);
          });
      } catch (e) {
        console.warn('say step again', e);
      } finally {
        if (this._say === mine) {
          // it ran to its end: the lesson carries on where it was
          this.stopSayStep();
          if (resumeAfter && run === this.run && !this.modal.hidden && this.mode === 'paused') this.resume();
        }
      }
    };
    // The replayed sentence takes the caption's place, and the live caption's own spans are put aside and brought back. Copying the old
    // HTML back made new spans: the ticker went on colouring the old ones, off the page, and the caption froze for the rest of that line.
    // They come back only if nothing else wrote a caption meanwhile (a new line's caption is the right one then).
    P.sayAgainShow = function (text) {
      var tag = {};
      this.win.say.set({ plain: text, plainTag: tag });
      return { tag: tag };
    };
    // The caption as plain words (or nothing); a snapshot of it to put back later (sayGet / saySet)
    P.sayText = function (text) {
      this.win.say.set({
        seq: (this._saySeq = (this._saySeq || 0) + 1),
        groups: [],
        plain: text || null,
        plainTag: null,
        i: -2,
      });
    };
    P.sayGet = function () {
      return this.win.say.get();
    };
    P.saySet = function (snap) {
      this.win.say.set(Object.assign({}, snap, { seq: (this._saySeq = (this._saySeq || 0) + 1) }));
    };
    P.stopSayStep = function () {
      var s = this._say;
      this._say = null;
      this._sayingStep = false;
      if (!s) return;
      if (s.a) s.a.pause();
      if (s.spot) s.b.spot(null);
      var c = s.el;
      if (c && this.win.say.get().plainTag === c.tag) this.win.say.set({ plain: null, plainTag: null });
    };
    // "Didn't get it?" (always in the controls, like raising a hand): pause, then offer this step again,
    // the simpler explanations of the last few lines, or one step back.
    // "Didn't get it?" is there when this solution has something deeper to open; tapping a line still replays it either way
    // "Didn't get it?" shows only when it has something deeper to open for what is on the board now: the lines its menu looks at (raiseHand). A lesson with help for a later line
    // doesn't show it until that line is reached (user, 2026-11-05). The first-time intro points at the button, so it is there during the intro.
    P.helpHere = function () {
      var self = this;
      if (this._intro) return this.helpAnywhere();
      return ((this.S && this.S.rows) || []).slice(-3).some(function (r) {
        return r.id && self.sidesFor(r.id).length;
      });
    };
    P.helpAnywhere = function () {
      var self = this,
        has = false;
      (function walk(items) {
        (items || []).forEach(function (it) {
          if (has) return;
          if (it.id && self.sidesFor(it.id).length) has = true;
          (it.cases || []).forEach(function (c) {
            walk(c.items);
          });
        });
      })((this.route && this.route.items) || []);
      return has;
    };
    // ...and only for a step that is finished (owner + coordinator, 2026-11-11): the button offers help for a step once THAT step's words are said and
    // its writing done, and it stays while later lines are written, for as long as that step is still near (helpHere's last three rows). It is
    // hidden only when the one thing near to open is the step in progress (`S.stepOn`: a line, a drawing line, an ask until it is asked and from
    // the pick until its answer is written): offering help for words not yet said was the fault. (Before this, ANY step in progress hid it,
    // and the next line began the moment a step ended, so it was almost never seen.) While it is hidden for that reason it keeps its place in the
    // footer, unseen (`l5-wait`), so nothing beside it moves. Lost mid-step: tap the line.
    P.helpDone = function () {
      var self = this,
        on = this.S && this.S.stepOn;
      return ((this.S && this.S.rows) || []).slice(-3).some(function (r) {
        return r.id && r.id !== on && self.sidesFor(r.id).length;
      });
    };
    P.syncRaise = function () {
      // the intro points at it ("Didn't get it?"): shown while the intro runs (its demo board has no step with help). It has to be the attribute:
      // Quizrr's stylesheet hides [hidden] with !important in a cascade layer, which beats any rule of ours (product critique 2026-11-12)
      var on = this.helpHere() || !!this._intro,
        bt = this.$('.l5-raise'),
        wait = on && !this._intro && !this.helpDone();
      // Slice 1 dock (2026-12-11): the ? stuck button is a permanent dock
      // control, so it is never hidden — dimmed by css while no help is
      // ready (l5-wait / disabled), and its menu still offers this step
      // again or one step back. `on` still drives the menu closing below.
      bt.hidden = false;
      bt.classList.toggle('l5-wait', wait);
      bt.setAttribute('aria-hidden', wait ? 'true' : 'false');
      if (!on) this.closeMenu && this.$('.l5-menu') && !this.$('.l5-menu').hidden && this.closeMenu();
    };
    P.stepDone = function (id) {
      if (this.S && this.S.stepOn === id) {
        this.S.stepOn = null;
        this.syncRaise();
      }
    };
    P.raiseHand = function () {
      var self = this,
        S = this.S;
      if (!S || this._dc) return;
      if (this.closeMenu()) return; // pressed again: never mind
      var paused = this.mode === 'talking';
      if (paused) this.pause();
      var rows = S.rows,
        last = rows[rows.length - 1],
        entries = [],
        seen = {};
      var cur = this.mode === 'done' || this.mode === 'waiting' ? (last ? last.idx : S.idx) : S.idx;
      if (S.cps[cur])
        entries.push({
          icon: 'restart',
          cls: 'rw',
          hint: T('menu', 'sameStepHint'),
          label: T('menu', 'sameStep'),
          fn: function () {
            self.rewindTo(cur);
          },
        });
      for (var j = rows.length - 1, k = 0; j >= 0 && k < 3; j--, k++) {
        if (!rows[j].id || seen[rows[j].id] || rows[j].id === S.stepOn) continue;
        seen[rows[j].id] = 1; // a step not yet finished has no help to open
        this.sidesFor(rows[j].id).forEach(function (sd) {
          entries.push(self.helpEntry(sd));
        });
      }
      var prev = rows
        .filter(function (r) {
          return r.idx < cur;
        })
        .pop();
      if (prev && S.cps[prev.idx])
        entries.push({
          icon: 'stepBack',
          hint: T('menu', 'prevHint'),
          label: T('menu', 'prev'),
          fn: function () {
            self.rewindTo(prev.idx);
          },
        });
      if (!entries.length) {
        if (paused) this.resume();
        this.toast(T('player', 'early'));
        return;
      }
      this.menu(entries, null, null, paused);
    };
    // The help chip right beside a line that has a simpler explanation (follows the camera, fades after a
    // couple of lines). It's where the student gets stuck, so that's where the offer goes.
    P.showChip = function (id, box) {
      if (this.narrow()) return; // no room beside the text on a phone: the "?" mark and the button do this job
      this._chip = { id: id, box: box, born: this.S.rows.length };
      this.win.chip.set({ open: true }); // React: ui/LessonWindow.jsx's chip; the engine keeps its entrance (`in`) and its place
      var c = this.$('.l5-help');
      c.classList.remove('in');
      void c.offsetWidth;
      c.classList.add('in');
      this.placeChip();
      // and again a few times a second while it is up: placed on a camera move or new ink only, it stayed where it was when the board under it
      // changed some other way, and sat on a kept row with the camera still (Q77, Q79 rehearsals, round 3; detector OVERLAP)
      var self = this,
        ck = this.clock,
        last = 0;
      if (ck && this._chipClock !== ck) {
        this._chipClock = ck;
        ck.tickers.push(function () {
          var n = Date.now();
          if (self._chip && self.clock === ck && n - last > 250) {
            last = n;
            self._inkR = null;
            self.placeChip();
          }
        });
      }
    };
    P.hideChip = function () {
      this._chip = null;
      this.win.chip.set({ open: false });
    };
    // The chip goes where it covers nothing: beside the line's "?" mark, else under it, else under the line's end. It
    // never sits on the sticky note, the molecule, the diagram or any other written line (user, 2026-10-25: it covered
    // ring position 6 and the ortho circle in Q52). Nowhere free → it stays hidden; the "?" mark on the line and the
    // "Didn't get it?" button still open the same help. Re-checked on every camera move, so later lines push it away.
    P.placeChip = function () {
      var ch = this._chip,
        c = this.$('.l5-help'),
        S = this.S;
      if (!ch || !S) return;
      if (S.rows.length - ch.born >= this.cfg.chipRows) return this.hideChip();
      var m = this.toStage(this.board.view);
      if (!m) return;
      var self = this,
        W = m.W,
        H = m.H;
      var cw = c.offsetWidth || 170,
        chh = c.offsetHeight || 40;
      var scr = function (bx) {
        return self.stageBox(bx, m);
      }; // letterboxed or not (finding 15: it took the width's scale and no offset)
      // the line itself and its "?" mark are the chip's own: everything else drawn on the board is to be kept clear
      var lb = S.lines[ch.id] && S.lines[ch.id].box,
        ob = lb ? rt.WB.union(lb, ch.box) : ch.box; // all its rows, and the blank of an ask
      var own = scr({ x: ob.x - 10, y: ob.y - 12, w: ob.w + 80, h: ob.h + 24 });
      // and his hand's marks (the tool layer, which inkRects does not read): the chip covered a rough note beside the line (Q84 rehearsal, round 3)
      // and every row laid out (a kept row's ink is drawn after it is placed, so the board's own rects missed it: Q79, Q77 rehearsals, round 3)
      var rowsLaid = (S.rows || [])
        .filter(function (r) {
          return r.box && !r.drawn && !(r.id === ch.id && !r.kept);
        })
        .map(function (r) {
          return r.box;
        });
      var keep = this.inkRects(own).concat(
        [S.note && S.note.box, S.mol && S.mol.box, S.zone && S.zone.box]
          .concat(this.handBoxes(null), rowsLaid)
          .map(function (bx) {
            return bx && scr(bx);
          })
          .filter(Boolean),
      );
      // and the answer tray, an HTML box over the board's foot that none of the above is (critic, 2026-11-12, finding 11: after a miss the chip stood on
      // the tray's last choice): its box is a wall, the same as ink
      var tray = this.$('.l5-choices'),
        tq = tray && tray.offsetHeight ? tray.getBoundingClientRect() : null,
        ssr = this.$('.l5-stage').getBoundingClientRect();
      if (tq) keep.push({ x: tq.left - ssr.left, y: tq.top - ssr.top, w: tq.width, h: tq.height });
      var hits = function (x, y) {
        return keep.some(function (o) {
          return x < o.x + o.w + 6 && x + cw > o.x - 6 && y < o.y + o.h + 4 && y + chh > o.y - 4;
        });
      };
      var cb = scr(ch.box),
        right = cb.x + cb.w + 58 * m.k,
        mid = cb.y + cb.h / 2,
        below = cb.y + cb.h + 10;
      var at = [
        [right + 8, mid - 20],
        [right - cw * 0.6, below],
        [right - cw - 30, below],
      ].filter(function (p) {
        return p[0] >= 8 && p[0] + cw <= W - 8 && p[1] >= 4 && p[1] + chh <= H - 8 && !hits(p[0], p[1]);
      })[0];
      if (!at) {
        c.style.visibility = 'hidden';
        return;
      }
      // stage pixels → the chip's own containing block: it is not the stage (the header above the board sits inside it), so the chip landed
      // about 48 px lower than the place it had checked, on the kept row under its line (Q77, Q79 rehearsals, round 3; detector OVERLAP)
      var op = c.offsetParent,
        sr = this.$('.l5-stage').getBoundingClientRect(),
        orr = op ? op.getBoundingClientRect() : sr;
      var dx = op ? sr.left - orr.left - op.clientLeft : 0,
        dy = op ? sr.top - orr.top - op.clientTop : 0;
      c.style.left = at[0] + dx + 'px';
      c.style.top = at[1] + dy + 'px';
      c.style.visibility = '';
    };
    // Where ink is on the board right now, in stage pixels: every written line, molecule, diagram, label and mark, in
    // any lesson (read from the board itself, so a second diagram or a new kind of drawing is covered without a rule for
    // it). Things inside `own` (the chip's line) don't count. Cached for a moment: the camera moves call this often.
    P.inkRects = function (own) {
      var now = Date.now(),
        st = this.$('.l5-stage'),
        sr = st.getBoundingClientRect(),
        b = this.board,
        out = [];
      if (!this._inkR || now - this._inkR.t > 120) {
        var all = [];
        [b.under, b.notes, b.ink, b.over].forEach(function (Lr) {
          [].forEach.call(Lr.childNodes, function (e) {
            if (!e.getBoundingClientRect || e.getAttribute('data-nb') === 'skip') return; // help marks are controls, not ink
            var q = e.getBoundingClientRect();
            if ((q.width || q.height) && q.width * q.height < sr.width * sr.height * 0.6)
              // never a full-board overlay
              all.push({ x: q.left - sr.left, y: q.top - sr.top, w: q.width, h: q.height });
          });
        });
        this._inkR = { t: now, r: all };
      }
      this._inkR.r.forEach(function (q) {
        var inside =
          own &&
          q.x >= own.x - 2 &&
          q.y >= own.y - 2 &&
          q.x + q.w <= own.x + own.w + 2 &&
          q.y + q.h <= own.y + own.h + 2;
        if (!inside) out.push(q);
      });
      return out;
    };
    P.chipClick = function () {
      var ch = this._chip;
      if (!ch || this._dc) return;
      var sides = this.sidesFor(ch.id);
      var paused = this.mode === 'talking';
      if (paused) this.pause();
      this.hideChip();
      if (sides.length === 1) return this.openSide(sides[0], null, 'Chip');
      var self = this;
      this.menu(
        sides.map(function (sd) {
          return self.helpEntry(sd, 'Chip');
        }),
        null,
        null,
        paused,
      );
    };

    // ---------- side paths: a detour on a panel below the board, then back to the main board ----------
    // Help that sits on a tap question often says its answer ("Why u plus v?"), so while the question is open it is neither listed nor offered: the panel, the chip, the "?" mark and
    // "Didn't get it?" all ask here. A wrong tap hands it over (P.ask), and so does answering.
    P.sidesFor = function (id) {
      var open = this._asking && this._asking.id === id && this._askMissed !== id;
      return open ? [] : this.placeSides()[id] || [];
    };
    // Where each simpler explanation is offered is checked against what he actually says. Its question
    // ("What is an electrophile?") is matched with every spoken line (rare words count most). If the line
    // the data names says those words, it stays there; if it doesn't but another line does, it moves to the
    // best such line (the earliest on a tie). Either way it is offered on its rarest word as that is spoken.
    P.placeSides = function () {
      // the rule lives in js/lesson-core.js (the validator runs the same one)
      if (this._placed && this._placedLang === this.lang) return this._placed;
      var self = this;
      this._placed = LC.placeSides(
        this.lesson.scenes[0].items,
        this.extra.sides || {},
        function (sd) {
          return (sd.label && (sd.label[self.lang] || sd.label.en)) || sd.id;
        },
        this.extra,
        LC.ways(this.lesson).map(function (w) {
          return w.items;
        }),
      ); // each way's help is placed among that way's own lines (ADR 0060)   // matched against what he says, so in the language he says it
      this._placedLang = this.lang;
      return this._placed;
    };
    P.sideById = function (sid) {
      var all = this.placeSides();
      for (var k in all) for (var j = 0; j < all[k].length; j++) if (all[k][j].id === sid) return all[k][j];
      return null;
    };
    P.sideHost = function (side) {
      // the board line a help path belongs to (after placement)
      var all = this.placeSides();
      for (var k in all) for (var j = 0; j < all[k].length; j++) if (all[k][j].id === side.id) return k;
      return null;
    };
    P.sideLabel = function (sd) {
      return pretty(
        (sd.label && (sd.label.en || (LC.otherScript(sd.label[this.lang]) ? '' : sd.label[this.lang]))) || sd.id,
      );
    }; // on screen: English (ADR 0039)
    // A small "?" at the end of a line that has a simpler explanation: tap the line to open it
    // Help that names its word (`at`) is offered the moment that word is spoken, once the piece it sits on
    // is written; the rest is offered when the line ends.
    P.offerOnWord = function (ctx, id, L, token) {
      var self = this,
        sd = this.sidesFor(id).filter(function (x) {
          return x.at;
        })[0];
      if (!sd) return Promise.resolve();
      var t = ctx.at(sd.at, null);
      if (t == null) return Promise.resolve();
      return ctx
        .waitFor(t)
        .then(function () {
          return L.segs[0].p;
        })
        .then(function () {
          if (token === self.run) self.sideDot(id, L);
        });
    };
    P.sideDot = function (id, L) {
      if (!this.sidesFor(id).length || !L || !L.box || L.dotted) return;
      L.dotted = true;
      var self = this;
      this.sidesFor(id).forEach(function (sd) {
        self.warmSide(sd);
      }); // it can be opened from now on: its first line, ready
      var end = L.tail || L.segs[L.segs.length - 1].box; // after the line's last row, or after an ask's blank
      this.listPaths();
      this.showChip(id, end);
      // The "?" stands in the margin beside the line's first row, a small UI button (css .l5-dot), never ink after the line's end: drawn in
      // the marker's colour right after the maths it read as part of it, a doubt mark ("-1<x<3 (?)", Q83, rh5 review F11, owner 2026-11-13).
      // A control: a tap on it opens this step's help, the pointer says so, hovering names it (owner, 2026-11-11). Board units, so it moves
      // with the camera, goes with a rewind (board.clear) and stays off the notes page (data-nb="skip"). The tap target is P.dotAt's.
      var b = this.board,
        at = this.dotSpot(id, L),
        R = DOT_R;
      var svgEl = function (tag, a, parent) {
        var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
        Object.keys(a).forEach(function (k) {
          n.setAttribute(k, a[k]);
        });
        parent.appendChild(n);
        return n;
      };
      var g = svgEl('g', { class: 'l5-dot', 'data-nb': 'skip', 'data-dot-mark': id, opacity: 0 }, b.over);
      svgEl('circle', { cx: at.x, cy: at.y, r: R, class: 'l5-dot-disc' }, g);
      svgEl(
        'text',
        {
          x: at.x,
          y: at.y,
          class: 'l5-dot-q',
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          'font-size': R * 1.25,
        },
        g,
      ).textContent = '?';
      var pad = svgEl(
        'rect',
        {
          x: at.x - R - 6,
          y: at.y - R - 6,
          width: 2 * R + 12,
          height: 2 * R + 12,
          fill: 'transparent',
          'pointer-events': 'all',
          'data-dot': id,
        },
        g,
      );
      pad.style.cursor = 'pointer';
      svgEl('title', {}, pad).textContent = T('player', 'chipAsk');
      L.dotEls = [g];
      L.dotBox = { x: at.x - R, y: at.y - R, w: 2 * R, h: 2 * R };
      this.ck().animate(300, function (p) {
        g.setAttribute('opacity', p.toFixed(3));
      });
    };
    // Where a step's "?" goes: in the margin left of the line (the column's X0 margin for a written line, the gutter left of a drawing), beside
    // its first row; a row further down the line, then the margin of the first row anyway, if something already stands there. Measured from the
    // laid-out boxes (P.taken, his marks, the other "?"s), never given.
    var DOT_R = 15,
      DOT_GAP = 14;
    P.dotSpot = function (id, L) {
      var first = (L.segs && L.segs.length && L.segs[0].box) || L.box,
        lx = Math.min(L.box.x, first.x);
      var x = lx < X0 + 1 ? X0 - DOT_GAP - DOT_R - 7 : lx - DOT_GAP - DOT_R,
        y0 = first.y + Math.min(first.h, LH) / 2; // a written line: 28, the margin's middle
      var self = this,
        walls = this.taken().concat(this.handBoxes());
      Object.keys(this.S.lines).forEach(function (k) {
        var o = self.S.lines[k];
        if (o && o !== L && o.dotBox) walls.push(o.dotBox);
      });
      var free = function (cy) {
        var bx = { x: x - DOT_R - 4, y: cy - DOT_R - 4, w: 2 * DOT_R + 8, h: 2 * DOT_R + 8 };
        return !walls.some(function (w) {
          return bx.x < w.x + w.w && bx.x + bx.w > w.x && bx.y < w.y + w.h && bx.y + bx.h > w.y;
        });
      };
      for (var cy = y0; cy <= L.box.y + L.box.h - DOT_R; cy += LH / 2) if (free(cy)) return { x: x, y: cy };
      return { x: x, y: y0 };
    };
    // The step "?" under a tap: a 44 px square on its centre (a finger's size on a phone; the disc is smaller), cut at the column's left edge
    // so a tap on the line's own writing still goes to the line. Screen px.
    P.dotAt = function (cx, cy) {
      var S = this.S,
        m = this.board.world && this.board.world.getScreenCTM();
      if (!S || !m) return null;
      var hit = null,
        best = Infinity;
      Object.keys(S.lines).forEach(function (id) {
        var L = S.lines[id],
          d = L && L.dotBox,
          g = L && L.dotEls && L.dotEls[0];
        if (!d || !g || !g.isConnected) return;
        var x = m.a * (d.x + d.w / 2) + m.e,
          y = m.d * (d.y + d.h / 2) + m.f,
          edge = m.a * (L.box.x - 2) + m.e;
        var dx = Math.abs(cx - x),
          dy = Math.abs(cy - y);
        if (dx <= 22 && dy <= 22 && cx < edge && dx + dy < best) {
          best = dx + dy;
          hit = id;
        }
      });
      return hit;
    };
    // A tap on a step's "?" (sideDot): its help at once, one card straight away, several as a short menu. Paused first, as the menu does.
    P.dotTap = function (e) {
      // what is under the finger, not e.target: the board captures the pointer on press, so the release's target is the board itself
      var u = rt.elementFromPoint(e.clientX, e.clientY),
        t = u && u.closest && u.closest('[data-dot]'),
        id = (t && t.getAttribute('data-dot')) || this.dotAt(e.clientX, e.clientY);
      var sides = id ? this.sidesFor(id) : [];
      if (!sides.length) return false;
      var self = this,
        paused = this.mode === 'talking';
      if (paused) this.pause();
      if (sides.length === 1) this.openSide(sides[0], null, 'Chip');
      else
        this.menu(
          sides.map(function (sd) {
            return self.helpEntry(sd, 'Chip');
          }),
          e.clientX,
          e.clientY,
          paused,
        );
      return true;
    };
    // Where the eyes should be: 'question' softens the board and lights up the question beside it
    P.focus = function (what, after) {
      var self = this;
      clearTimeout(this._focusT);
      if (after) {
        this._focusT = setTimeout(function () {
          self.focus(what);
        }, after);
        return;
      }
      this._focusWant = what || null;
      var box = this.$('.l5-q');
      if (what === 'question' && this.strip() && box.classList.contains('fold')) this.qFold(false);
      this.showFocus();
    };
    // One rule for every lesson: the board is never dimmed while ink moves on it. Telling the eyes "look at the
    // question" while the pen writes here sends them two ways (user, 2026-10-24). While ink moves (writing, marks,
    // erasing, the laser on the board), a wanted 'question' focus shows as 'question-soft' (the question outlined,
    // the board bright); it goes back to the full focus only after the pen has rested a moment, so it never flickers
    // between the words of a line.
    // The rest is on the lesson clock, as the writing is (2026-11-14): on the wall clock a recording at 8x held the board lit for 5.6 s of
    // lesson after a "Given:" row written during the reading (ADR 0057), so the next point line's pointing read as QUESTION UNLIT. At 1x
    // the two are the same; a rest across a rewind (the clock went back) counts as over.
    var INK_REST = 700;
    // (only with ?givens=read for now: the default keeps the wall clock, as before the gate of 2026-11-14)
    P.inkNow = function () {
      return this.clock && !this.cfg.givensAfterReading ? this.clock.t : Date.now();
    };
    P.showFocus = function () {
      var self = this,
        w = this._focusWant,
        rest = this.inkNow() - (this._inkEnd || 0),
        sp = this.cfg.givensAfterReading ? 1 : (this.clock && this.clock.speed) || 1;
      if (rest < 0) rest = INK_REST;
      clearTimeout(this._inkT);
      if (w === 'question' && (this._ink > 0 || (this.ui.dataset.focus === 'question-soft' && rest < INK_REST))) {
        w = 'question-soft';
        if (!(this._ink > 0))
          this._inkT = setTimeout(
            function () {
              self.showFocus();
            },
            Math.max(16, (INK_REST - rest) / Math.max(0.1, sp)),
          );
      }
      if (w) this.ui.dataset.focus = w;
      else delete this.ui.dataset.focus;
    };
    // Every board method that moves ink reports here (wrapped once in build, see inkWatch)
    P.ink = function (n, gen) {
      if (gen !== this._inkGen) return; // a drawing from before a restart
      this._ink = Math.max(0, (this._ink || 0) + n);
      if (!this._ink) {
        this._inkEnd = this.inkNow();
        this._inkClk = this.clock ? this.clock.t : 0;
      } // _inkClk: the lesson clock when the last stroke finished (P.beat's afterInk)
      if (this._focusWant === 'question') this.showFocus();
    };
    P.inkWatch = function (b) {
      var self = this;
      this._ink = this._ink || 0;
      this._inkGen = this._inkGen || 0; // one count across the boards: only one writes at a time
      ['draw', 'erase', 'laser'].forEach(function (m) {
        var f = b[m];
        if (typeof f !== 'function') return;
        b[m] = function () {
          var gen = self._inkGen;
          self.ink(1, gen);
          var r = f.apply(this, arguments),
            done = function () {
              self.ink(-1, gen);
            };
          Promise.resolve(r).then(done, done);
          return r;
        };
      });
    };
    P.openSide = async function (side, from, source) {
      // from the menu or the list (main lesson paused, waiting or done); `from`: the row it grows out of
      var token = this.run,
        was = this.mode;
      this.an.stuck(side, source || 'Line Menu');
      this.handDone();
      this.ciEngaged(); // they opened help themselves: no check-in straight after it
      try {
        await this.detour(token, side, { auto: false, was: was, from: from || null });
      } catch (e) {
        this.failed(e, token);
      }
      // opened from the end's list: back on the same end, the row it came out of takes it back and the keyboard is on it again
      if (from && was === 'done' && this.mode === 'done' && from.isConnected && !this._dc) {
        from.classList.remove('l5-got');
        void from.offsetWidth;
        from.classList.add('l5-got');
        if (this.modal.contains(document.activeElement) || document.activeElement === document.body)
          from.focus({ preventScroll: true });
      }
    };
    // The help card grows out of the row it was pressed on (ADR 0056), along the notes' own arc (Notebook.fly), into the place on the board
    // where its card will be drawn, timed with the camera's glide there; it lands as the card's frame fades in and fades itself (no second card).
    // Its look is the board's card (paper, the hand's strip, the tag), no title: the title is written by the pen. Reduced motion: none.
    P.growHelp = function (from, box, ms) {
      var NB = rt.Notebook,
        st = this.$('.l5-stage');
      if (!NB || !NB.fly || !from || !from.isConnected || !this.teacherView) return;
      var m = this.toStage(this.teacherView),
        r = this.stageBox(box, m),
        sr = st.getBoundingClientRect();
      if (!r) return;
      // what is on screen of it once the camera is there (a card taller than the stage: its top part)
      var top = Math.max(0, r.y),
        bot = Math.min(st.clientHeight, r.y + r.h),
        left = Math.max(0, r.x),
        right = Math.min(st.clientWidth, r.x + r.w);
      if (bot - top < 24 || right - left < 24) return;
      var card = h('div', 'l5-fly-card', '<span class="l5-fly-strip"><b>' + esc(T('board', 'simpler')) + '</b></span>');
      card.style.setProperty('--k', String(m.k));
      var cs = getComputedStyle(st); // it flies in a layer outside the player: the board's colours go with it
      ['--wb-card', '--wb-accent'].forEach(function (v) {
        var c = cs.getPropertyValue(v);
        if (c) card.style.setProperty(v, c.trim());
      });
      NB.fly(
        card,
        from.getBoundingClientRect(),
        {
          left: sr.left + st.clientLeft + left,
          top: sr.top + st.clientTop + top,
          width: right - left,
          height: bot - top,
        },
        { ms: ms, hold: 120, out: 320, kind: 'help', easing: 'cubic-bezier(.3,0,.2,1)' },
      );
    };
    // Write `text` from (x, y), breaking between words (never inside $maths$) before maxX.
    // Returns the (hidden, not yet drawn) strokes and the y of the next free row.
    P.wrapAt = function (text, x, y, maxX, even) {
      // even: neat lines for a printed page, every line from the same edge and none of the board's wander
      // a missing text writes nothing: String(undefined) would write the word "undefined" on the board
      var b = this.board,
        words = String(text == null ? '' : text).split(/ (?=(?:[^$]*\$[^$]*\$)*[^$]*$)/),
        cur = '',
        paths = [],
        cx = x,
        l,
        SIZED = even ? { size: SIZE, still: true } : { size: SIZE };
      words = LC.glueUnits(words); // never break between a number and its unit
      for (var i = 0; i < words.length; i++) {
        var tryT = cur ? cur + ' ' + words[i] : words[i];
        l = b.line(tryT, cx, y, SIZED);
        var over = l.end > maxX;
        l.remove();
        if (over && cur) {
          l = b.line(cur, cx, y, SIZED);
          paths = paths.concat(l.paths);
          y += LH;
          cx = even ? x : x + 24;
          cur = words[i];
        } else cur = tryT;
      }
      if (cur) {
        l = b.line(cur, cx, y, SIZED);
        paths = paths.concat(l.paths);
        y += LH;
      }
      return { paths: paths, y: y };
    };
    P.skipDetour = function (byStudent) {
      var d = this._dc;
      if (!d || d.skip) return;
      if (byStudent) this.an.helpSkipped();
      d.skip = true;
      d.paused = false;
      d.speed = 30; // finish the stroke in hand quickly, then wrap up
      if (this.audio) {
        this.audio.pause();
        this.audio.dispatchEvent(new Event('ended'));
      }
    };
    // End an open card for something that starts a new run (a language switch): wrapped up and wiped as with "Back", but it doesn't take
    // the lesson back itself; the caller does. Resolves once it has unwound, or after a few seconds whatever happens (its clean-up then
    // finds a newer run and leaves it alone).
    P.leaveDetour = function () {
      var d = this._dc;
      if (!d) return Promise.resolve();
      d.leaving = true;
      this.skipDetour();
      return Promise.race([
        d.over,
        new Promise(function (r) {
          setTimeout(r, 4000);
        }),
      ]);
    };
    // "Stuck on this step?": the lesson pauses, everything but the step in question softens, and an index
    // card is pinned under the board where he explains it more simply. Then the card is wiped and he goes
    // back to the start of the line he was on (or asks his question again). Nothing on the board is covered.
    P.detour = async function (token, side, opts) {
      if (this._rv) this.rvEnd(true, true); // going back (P.revisit) ends where it was, so the card pauses the lesson itself
      var self = this,
        S = this.S,
        b = this.board,
        lang = this.lang;
      var was = opts.was || this.mode,
        mainClock = this.clock,
        mainPaused = mainClock.paused,
        mainAudio = this.audio,
        idx = S.idx;
      var savedSay = this.sayGet(),
        savedView = this.teacherView,
        savedLast = this._last;
      if (this.audio && !this.audio.paused) this.audio.pause();
      mainClock.paused = true;
      this.closeCoach(false);
      // its own clock, stopped when the card is done (each one used to run its frames for good); `over` resolves once it has unwound
      var dc = (this._dc = new rt.WB.Clock()),
        overRes;
      dc.paused = false;
      dc.speed = mainClock.speed;
      dc.over = new Promise(function (r) {
        overRes = r;
      });
      b.clock = dc;
      // the pen's dot belongs to a drawing under way: one the paused lesson left mid-stroke had set it shown, and nothing hid it until the
      // card's first stroke, so it sat at the end of the stopped line for the card's first second
      b.toolTo(b.toolState.tx, b.toolState.ty, false);
      this.mode = 'talking';
      this.ui.dataset.mode = 'talking';
      this.ui.dataset.detour = '1';
      this.stepsLock(true);
      this.markPath(side.id); // the open one is current in "Stuck on a step?"; the rest wait (a tap on them does nothing while a card is open)
      this.playFace('pause', false);
      this.closeMenu(false);
      this.hideChip();
      this.focus(null);
      this.headState('stateDetour');
      this.warmSide(side, true); // its other lines and the way back, while its first is said
      var steps = side.steps || [],
        label = this.sideLabel(side),
        host = S.lines[this.sideHost(side)],
        hostBox = host ? { x: host.box.x, y: host.box.y, w: host.box.w + 56, h: host.box.h } : null;
      var ban = this.$('.l5-detour');
      this.win.detour.set({ open: true, label: plainMath(label) });
      this.fitBanner(); // React: ui/Detour.jsx
      this.$('.l5-cap').classList.add('side');
      this.$('.l5-cap').dataset.tag = T('player', 'capTag'); // the caption's tag (css: attr(data-tag))
      var startN = this.counts(); // everything from here on belongs to the card and is wiped with it
      var x = X0 - 24,
        y = S.y + 14,
        w = this.col() - X0 + 24,
        rows = [],
        feet = [];
      // the banner lies over the board's foot: the card is framed above it, never under it (owner, 2026-11-11)
      var under = ban.offsetHeight ? this.$('.l5-stage').clientHeight - ban.offsetTop + 10 : 0;
      var pin = this.helpPin(host, hostBox, y, steps.length, under),
        lead = pin ? pin.lead : 0,
        yy = y + 92 + lead + LH; // the line it explains, copied into the card when it is too far to share a view
      var rowEnd = x + w - 24;
      steps.forEach(function (st) {
        // A side step writes its board text; a step carrying only speech
        // writes its spoken words (the same resolution the voice uses),
        // and a step with neither writes nothing — never "undefined".
        var text =
          st.board != null ? st.board : st.say != null ? st.say[lang] || st.say.en : st.caption;
        if (text == null || !String(text).trim()) {
          rows.push([]);
          feet.push(yy - LH + 18);
          return;
        }
        var r = self.wrapAt(text, x + 40, yy, rowEnd);
        rows.push(r.paths);
        yy = r.y;
        feet.push(yy - LH + 18);
      }); // feet: each step's last row's foot (P.helpKeep)
      var hgt = yy - LH - y + 34;
      var card = b.card(x, y, w, hgt, T('board', 'simpler'), boardText(this.sideLabel(side)), lead); // the board is English
      var pinBox = pin ? pin.put(card, x, w) : null; // where the copy sits (board units), else null
      b.extend(card.box);
      try {
        try {
          S.handSpot = null;
          b.spot(pinBox ? [card.box] : [hostBox, card.box], { dim: 0.8, owner: 'card' }); // the card's spot: no hand spot's timer lifts it
          var going = this.helpFrame(pinBox ? null : hostBox, card.box, under, 650); // the line it explains at the top, the card under it (P.helpFrame); a pinned line is inside the card
          if (opts.from) this.growHelp(opts.from, card.box, 650); // (ADR 0056) out of the row it was pressed on, as the camera goes there
          await going;
          if (pinBox || hostBox) this.laserBox(pinBox || hostBox, null, { ms: 1000 });
          await this.helpKeep(y + 92 + lead + 18, under); // its title too (a phone with no room for both: it was written under the banner)
          await card.show();
          for (var k = 0; k < steps.length; k++) {
            var st = steps[k],
              l = { paths: rows[k] };
            var say = (st.say && (st.say[lang] || st.say.en)) || '',
              cap = st.caption || (lang !== 'en' && st.say ? st.say.en : '');
            await this.helpKeep(feet[k], under); // a card too tall to show with its line: its next rows come into view before they are written
            // the card is written by the same pen as any line: its natural pace, at most pen.faster quicker, and the voice holds for it.
            // A budget taken from the voice (ctx.dur) wrote a long step under a short sentence several times too fast.
            await this.beat(token, {
              say: say,
              caption: cap,
              src: this.src(say),
              clock: dc,
              track: true,
              plan: (function (l2, k2) {
                return function (ctx) {
                  var nat = b.paceFor(l2.paths) * self.pen.write;
                  return ctx.pen(
                    0,
                    function () {
                      if (token === self.run) return b.draw(l2.paths, ctx.pace(nat));
                    },
                    { kind: 'text', lead: self.pen.lead, nat: nat },
                  );
                };
              })(l, k),
            });
          }
          (this._dived = this._dived || {})[side.id] = 1; // watched to its end: it goes in the notes
          // "Back to our line" only when there is a line to go back to. Opened after the end there is none (owner + coordinator, 2026-11-11: it
          // said so though the lesson was over): the card is wiped and the end is as it was, quietly (below).
          if (was !== 'done') {
            var back = LC.PHRASES.back[lang] || LC.PHRASES.back.en; // recorded like any line (tools/gen_voice.py)
            await this.beat(token, {
              say: back,
              caption: lang === 'hi' ? LC.PHRASES.back.en : '',
              src: this.src(back),
              clock: dc,
            });
          }
        } catch (e) {
          if (e !== ABORT || !dc.skip) throw e;
        }
        dc.skip = false;
        dc.speed = mainClock.speed;
        // wipe the card, as a teacher would, and lift the spotlight
        var layers = [b.under, b.notes, b.ink, b.over],
          now = this.counts(),
          g = [];
        layers.forEach(function (Lr, n) {
          g = g.concat([].slice.call(Lr.childNodes, startN[n], now[n]));
        });
        b.spot(null);
        await b.erase([g], 1100);
      } finally {
        b.clock = mainClock;
        var mine = this._dc === dc || !this._dc; // a newer card (or none) is what the screen shows now
        if (this._dc === dc) {
          this._dc = null;
          this.nudgeFlag('simpler', 1200);
        } // back from a simpler explanation: the flag may ask (ADR 0077)
        if (mine) {
          b.spot(null);
          this.win.detour.set({ open: false });
          delete this.ui.dataset.detour;
          this.stepsLock(false);
          this.markPath(null);
          this.$('.l5-cap').classList.remove('side', 'nov');
        }
        // What was there before the card goes back only while that run is still the one playing. A run that began meanwhile (a language
        // switch, a rewind, a close) owns the clock, the voice and the caption now: putting back the old ones re-paused the new run and
        // left it frozen with Pause showing, with the old line's clip and caption (audit 2026-11-10, finding 6).
        if (token === this.run) {
          this.saySet(savedSay);
          this.audio = mainAudio;
          mainClock.paused = mainPaused;
          if (savedView) {
            this.teacherView = savedView;
            this._last = savedLast;
          }
        }
        dc.stop();
        overRes();
      }
      // ended for a language switch (leaveDetour): the new language's run takes it from here
      if (dc.leaving) {
        this.setMode(was);
        throw ABORT;
      }
      this.live(token);
      if (opts.auto) {
        await this.board.glide(savedView || this.board.view, 600);
        return;
      }
      // Back on the main path: he was mid-line → that line again from its first word (voice and pen
      // together); he was waiting for an answer → he asks the question again; otherwise just come back.
      if ((was === 'talking' || was === 'paused') && S.cps[idx]) {
        this.rewindTo(idx, { quiet: true });
        return;
      }
      this.setMode(was);
      if (savedView) await this.board.glide(savedView, 600);
      if (was === 'waiting' && this._asking) {
        var it = this._asking;
        try {
          await this.reask(token, it);
        } catch (e) {
          this.failed(e, token);
        }
      }
    };

    // ---------- diagrams from the sidecar (the lesson describes, code draws; ADR 0008) ----------
    // A lesson can have any number of diagrams (`diagrams: [...]`, or one `diagram`): each starts on its
    // `from` line, stays beside the text until its `until` line, and sits in its `box` on the board.
    P.diagramDefs = function () {
      var x = this.extra;
      return x.diagrams || (x.diagram ? [x.diagram] : []);
    };
    P.prepDiagram = function (id, i) {
      var d = this.diagramDefs().filter(function (dd) {
        return dd.from === id;
      })[0];
      if (!d) return;
      var bx = d.box || [880, 220, 480, 520],
        box = { x: bx[0], y: bx[1], w: bx[2], h: bx[3] };
      // Where it sits is the player's, from the board as it is when it is drawn (camera 2, 2026-11-12): the lesson's box gives its size (the
      // scene is laid out in it), but its place was one number every lesson copied ([900, 170, …]), so a picture drawn after five lines of
      // working appeared at the top of the board, far above the line that drew it, and each later sentence that used it while writing had the
      // two too far apart for one readable frame (PICTURE OFF, Q80/Q82 rehearsals). It goes right of the laptop's column (never on the
      // writing) and no higher than the last row written; never moved up, so a picture drawn as the lesson starts stays where it was.
      var colR = this.cfg.col + 40,
        rowsNow = (this.S.rows || []).filter(function (r) {
          return r.box && !r.drawn;
        });
      if (CAM2 && box.x < colR && colR + box.w <= READ_W - 20) box.x = colR;
      if (CAM2 && rowsNow.length) box.y = Math.max(box.y, rowsNow[rowsNow.length - 1].box.y - 20);
      // The sticky note grows with what the student marked (a fraction takes more room): the diagram starts clear of it, however tall it is (Q78, 2026-11-09)
      var nt = this.S.note && this.S.note.box;
      if (nt && box.x < nt.x + nt.w && box.x + box.w > nt.x && box.y < nt.y + nt.h + 34) box.y = nt.y + nt.h + 34;
      // A second picture never goes on the first. Lessons give each picture a box, and two pictures of one lesson were given the same one
      // (Q83: the number line and the graph, both [900, 170, 470, 520]); nothing on the board is ever erased by a diagram, so the graph was
      // drawn over the number line (round 3, 2026-11-11). It moves down, below every picture already drawn, and no higher than the frame
      // he is writing in now, so it appears beside the working it belongs to, the earlier one stays whole (and on the notes page), and the
      // camera finds it where the eye already is. (Erasing the first at its `until` would lose it from the notes page and from a rewind.)
      var olds = (this.S.pics || []).filter(function (p) {
        return p.x < box.x + box.w && p.x + p.w > box.x;
      });
      if (
        olds.length &&
        olds.some(function (p) {
          return p.y < box.y + box.h && p.y + p.h > box.y;
        })
      ) {
        var tv = this.teacherView,
          low =
            olds.reduce(function (m, p) {
              return Math.max(m, p.y + p.h);
            }, 0) + 40;
        box.y = Math.max(box.y, low, tv ? tv.y + 30 : 0);
      }
      (this.S.pics = this.S.pics || []).push(box); // the same object as the zone's box: the picture's frame, which grows with what is drawn (growZone)
      this.S.zone = { from: i, until: -1, box: box, def: d };
      // The ORIGIN every part's coordinates are measured from is a copy that never moves. It used to be the zone's own box, which growZone widens
      // to the left/up when a label sticks out: parts drawn after that label were then placed from the new corner, so the picture's parts ended up
      // misplaced against each other (engine 2, 2026-11-12). Frame (S.zone.box) and origin (S.diag.box) are two things.
      this.S.diag = { box: { x: box.x, y: box.y, w: box.w, h: box.h }, groups: {} };
      this.board.extend(box);
    };
    // A diagram can be a `scene` (what is in it and how things relate; js/diagram-engine.js works out where
    // everything goes, ADR 0016). It is laid out once per lesson, with the board font's real letter widths, so
    // labels are placed for the writing they will actually be. Parts then come in with `show: [part names]`;
    // whatever no part shows is drawn as the diagram appears (the setup), except in a lesson marked `slots`, where every part has its own spoken moment.
    P.sceneLayout = function (d, hands) {
      // hands: the layout his hand's helpers are drawn from (ADR 0046), or null
      if (!d || !d.scene || !rt.DiagramEngine || !this.board) return null;
      if (!d._laid) {
        var bx = d.box || [880, 220, 480, 520],
          opts = {
            box: [0, 0, bx[2], bx[3]],
            presets: PRESETS,
            icons: d.scene.icons || {},
            metrics: this.board.metrics(),
          };
        var drop = this.handOnly(d),
          helpers = Object.keys(drop).length;
        // the picture is laid out without the parts only his hand draws, so they never move it; they are laid out in the picture's own
        // frame (same scale and offset: a scene point is the same board pixel), wherever they reach (DiagramEngine.layoutHands, as the validator)
        var both = rt.DiagramEngine.layoutHands(
          rt.DiagramEngine.withReplaces ? rt.DiagramEngine.withReplaces(d.scene, this.extra.draws) : d.scene,
          drop,
          opts,
        ); // R25: a draws `replaces` is told to the engine too
        d._laid = both.picture;
        if (d._laid.problems.length) console.warn('diagram: ' + d._laid.problems.join('; '));
        if (helpers) {
          d._laidHands = both.hands;
          if (!d._laidHands)
            console.warn("diagram: his helper parts can't be laid out in the picture's frame, so they are not drawn");
        }
      }
      return hands ? d._laidHands || null : d._laid;
    };
    // The helpers only his hand draws, for one diagram: those its own scene names. One set for the whole lesson left a part of the first
    // picture out of it (and out of its setup) when a sketch on a later picture named a helper with the same name.
    P.handOnly = function (d) {
      if (!d) return {};
      if (d._handOnly) return d._handOnly;
      var all = LC.handSketchParts ? LC.handSketchParts(this.extra) : {};
      if (this.diagramDefs().length < 2 || !d.scene) return (d._handOnly = all);
      var own = sceneIds(d.scene),
        out = {};
      Object.keys(all).forEach(function (n) {
        if (own[n]) out[n] = 1;
      });
      return (d._handOnly = out);
    };
    // every name a scene gives its things: each listed entry's id (what LC.withoutParts leaves out by) and the engine's part names
    function sceneIds(scene) {
      var out = {};
      (function walk(x) {
        if (Array.isArray(x)) x.forEach(walk);
        else if (x && typeof x === 'object') {
          if (x.id != null) out[x.id] = 1;
          Object.keys(x).forEach(function (k) {
            walk(x[k]);
          });
        }
      })(scene);
      if (rt.DiagramEngine && rt.DiagramEngine.sceneTags)
        rt.DiagramEngine.sceneTags(scene).forEach(function (n) {
          out[n] = 1;
        });
      return out;
    }
    P.setupParts = function (d) {
      // the scene's parts no `show` brings in later
      var laid = this.sceneLayout(d),
        later = {};
      if (!laid || laid.failed || !laid.els || !laid.els.length) return []; // a scene that can't be drawn: the box stays blank (ADR 0033)
      Object.keys(this.extra.draws || {}).forEach(function (lid) {
        (this.extra.draws[lid] || []).forEach(function (p) {
          (p.show || []).forEach(function (n) {
            later[n] = 1;
          });
        });
      }, this);
      // a helper only his hand draws (a normal, an angle: `hands` sketch) is never part of the picture itself (ADR 0046)
      var handOnly = this.handOnly(d);
      return laid.els.filter(function (n) {
        return !later[n] && !handOnly[n];
      });
    };
    P.drawFor = function (ctx, id, token) {
      var self = this,
        parts = (this.extra.draws && this.extra.draws[id]) || [],
        d = this.S.zone && this.S.zone.def;
      if (d && d.scene && d.from === id && !this.extra.slots)
        parts = [{ show: this.setupParts(d), frac: 0 }].concat(parts); // a lesson with `slots`: every part has its own line, so nothing is drawn unannounced
      if (!parts.length || !this.S.diag) return Promise.resolve();
      var chain = Promise.resolve(),
        back = null;
      parts.forEach(function (part, k) {
        var t = ctx.at(part.at, part.frac != null ? part.frac : 0.1 + (0.6 * k) / parts.length);
        chain = Promise.all([
          chain,
          ctx.pen(
            t,
            function () {
              if (token !== self.run) return;
              if (!self.narrow())
                return self.showing(
                  self.S.zone && self.S.zone.box,
                  function () {
                    return self.drawPart(part, ctx, id);
                  },
                  token,
                ); // the picture, if it scrolled off
              if (self.bandUp()) return self.drawPart(part, ctx, id); // a phone with the picture in the band above the working: drawn there (P.bandShow)
              // the camera goes to the picture once for the line's run of parts and back to the column after the last (one there and back per
              // part moved the board up and down 4 times in 5 s as a picture was drawn, Q76 and Q77 rh5 phone: CAMERA CHURN); a part while it is
              // already in view is drawn there
              var z = self.S.zone.box,
                there = self.shownShare(z, self.seen()) >= 0.9;
              if (!there && !back) back = self.teacherView;
              // the camera goes back to the column as the pen moves on: awaited, the return glide held the pen, and the kept row he says next
              // came 2 s after its word on a phone (Q83 at phone size, round 3; detector LATE)
              return (there ? Promise.resolve() : self.look(z, 500, 20))
                .then(function () {
                  return self.drawPart(part, ctx, id);
                })
                .then(function () {
                  if (k === parts.length - 1 && back && token === self.run) {
                    self.look(back, 500, 0);
                    back = null;
                  }
                });
            },
            { kind: 'diagram', lead: self.pen.lead, nat: part.ms || 1600 },
          ),
        ]);
      });
      return chain;
    };
    // A diagram is data, never code per question (ADR 0014). `diagram.box` places it on the board;
    // `diagram.scene` describes it for the diagram engine (P.sceneLayout); `draws[lineId]` lists parts, each
    // written on its spoken word ({at | frac, ms, id, replaces, show: [scene parts] | items}).
    // Item coordinates are inside the box (0,0 = its top-left); tone = ink | good | bad | accent | muted.
    //   line {from, to, dashed}   arrow {from, to}   rect {x, y, w, h}   circle {c, r | rx, ry}
    //   curve {pts}   plot {f: "0.0075*(x-210)^2", x: [x0, x1], origin: [ox, oy], sx, sy, dashed}
    //   axes {origin, x: [x0, x1], y: [y0, y1], xlabel, ylabel}   text {t, at: [x, y], size}
    //   figure {at: [x, y] (feet), h}   mark {kind: circle|box|cross|tick|underline, box: [x, y, w, h], pad} (or {mol, atom} instead of box: an atom, js/molecule-core.js names it)
    //   molecule {smiles, at: [x, y], bond, id}   curly {mol, from, to} (an electron arrow; from/to: an atom, or "a|b" a bond)   path {d} (absolute M/L/C/Q/Z commands, box coordinates)
    //   group {at, scale, rotate, items}   (the same items moved/scaled/turned)
    //   use {name, at, scale, rotate, args}   (a ready part from guides/diagram-presets.json: incline, pulley,
    //                                  spring, resistor, battery, lens…; "{label}" texts filled from args)
    // Every text label becomes something he can laser later when he says it. The diagram's box grows to
    // fit what is drawn, so the camera never cuts a label off.
    P.drawPart = async function (part, ctx, lineId) {
      if (rt.HandMoves) part = rt.HandMoves.cells(this, part); // a table filled cell by cell: `cell:<row>.<col>` in a show (js/hand-moves.js)
      var self = this,
        b = this.board,
        D = this.S.diag,
        o = D.box,
        T = rt.WB.TONE;
      var X = function (v) {
          return o.x + v;
        },
        Y = function (v) {
          return o.y + v;
        },
        P2 = function (p) {
          return { x: X(p[0]), y: Y(p[1]) };
        };
      var tone = function (it, def) {
        return T[it.tone || def || 'ink'] || T.ink;
      };
      // `replaces` names a draws `id` OR a part of the scene already drawn (its `data-part`): the spec lets a writer say either, and a name the
      // player did not know used to erase nothing, so the bare "r" and "r = 45°" both stayed on one arc (Q76 depth2b, 2026-11-17).
      if (part.replaces && !(D.groups && D.groups[part.replaces])) {
        var seen = [],
          sel = '[data-part="' + String(part.replaces).replace(/["\\]/g, '') + '"]';
        [b.under, b.notes, b.ink, b.over].forEach(function (Lr) {
          [].slice.call(Lr.querySelectorAll(sel)).forEach(function (e) {
            if (e.style.display !== 'none' && seen.indexOf(e) < 0) seen.push(e);
          });
        });
        if (seen.length) {
          D.groups = D.groups || {};
          D.groups[part.replaces] = seen;
        }
      }
      if (part.replaces && D.groups && D.groups[part.replaces]) {
        // The eraser removes what it wipes, but every checkpoint counts the board's nodes, and going back must bring this part back. So it wipes a copy and the part itself is only hidden.
        // The copy being wiped is no longer a part of the picture: it loses its `data-part`, so whoever reads the board for its parts (the
        // tests, the timeline) never counts a fading ghost as the part still drawn. With it, lesson-steps saw the replaced rays "on the board"
        // whenever the next line began inside the wipe and its 0.7 s fade (2026-11-13: a timing-dependent failure under load).
        var old = D.groups[part.replaces],
          ghost = old.map(function (e) {
            var c = e.cloneNode(true);
            e.parentNode.insertBefore(c, e);
            [c]
              .concat([].slice.call(c.querySelectorAll ? c.querySelectorAll('[data-part]') : []))
              .forEach(function (n) {
                if (n.removeAttribute) n.removeAttribute('data-part');
              });
            return c;
          });
        old.forEach(function (e) {
          e.style.display = 'none';
        });
        (this.S.replaced = this.S.replaced || []).push({ id: part.replaces, nodes: old, idx: this.S.idx });
        b.erase([ghost], 500);
        D.groups[part.replaces] = null;
      }
      var start = this.counts(),
        items = [],
        src = part.items || [];
      if (part.show) {
        // parts of the scene, as the engine placed them (box coordinates, like hand-placed items)
        var laid = this.sceneLayout(this.S.zone && this.S.zone.def),
          want = {};
        part.show.forEach(function (n) {
          want[n] = 1;
        });
        src = (
          laid
            ? laid.items.filter(function (it) {
                return want[it.el];
              })
            : []
        ).concat(src);
        // a path of motion, once drawn, is something the laser can follow ("path:<name>")
        src.forEach(function (it) {
          if (it.role === 'path' && it.pts) {
            D.paths = D.paths || {};
            D.paths[it.el] = it.pts.map(function (p) {
              return [X(p[0]), Y(p[1])];
            });
          }
        });
      }
      for (var i = 0; i < src.length; i++) {
        var made = await this.diagramItem(src[i], X, Y, P2, tone);
        if (src[i].el)
          made.forEach(function (k) {
            if (k.el) k.el.setAttribute('data-part', src[i].el);
          }); // which part of the scene this ink is (tests read the board itself)
        items = items.concat(made);
      }
      var row = this.S.rows
          .filter(function (r) {
            return r.drawn && r.id === lineId;
          })
          .pop(),
        nodes = []; // a drawing line's row grows by what was really drawn
      if (part.id || row) {
        var now = this.counts();
        [b.under, b.notes, b.ink, b.over].forEach(function (Lr, n) {
          nodes = nodes.concat([].slice.call(Lr.childNodes, start[n], now[n]));
        });
        if (part.id) {
          D.groups = D.groups || {};
          D.groups[part.id] = nodes;
        } // remember what this part drew, so a later part can replace it (an arrow that flips)
        // One thing shown in turn in three or more places is a walk through cases (the Cl put on each kind of H in turn, Q81): no one of
        // them is the picture's truth, so the notes page leaves the last one out too, and shows the picture with its places labelled.
        // A single change (an arrow that flips) keeps its outcome on the page. Before, the page kept whichever case came last, as if
        // it were the answer (owner, 2026-11-11). `chain`: how many parts this one stands at the end of.
        if (part.id) {
          D.chain = D.chain || {};
          D.chain[part.id] = part.replaces ? (D.chain[part.replaces] || 1) + 1 : 1;
        }
        if (part.id && D.chain[part.id] >= 3)
          nodes.forEach(function (e) {
            e.setAttribute('data-nb-case', '1');
          });
      }
      // what was actually drawn, per line: tools/render_lesson.js checks it against what the sidecar asks for (a
      // diagram pinned to a line the player never draws on, or a part that lays out to nothing, used to vanish silently)
      (this.S.drawn = this.S.drawn || []).push({
        line: lineId,
        show: part.show || null,
        items: (part.items || []).length,
        strokes: items.length,
      });
      var natural = b.paceFor(items, part.ms || 1600);
      return b.draw(items, ctx && ctx.pace ? ctx.pace(natural) : natural).then(function () {
        if (row)
          nodes.forEach(function (e) {
            var bx = b.boxOf(e);
            if (bx.w > 0 || bx.h > 0) row.box = rt.WB.union(row.box, bx);
          });
      });
    };
    P.growZone = function (bx) {
      // the picture's frame (and so the camera's) takes in what was drawn; the origin (S.diag.box) stays where it was
      var Z = this.S.zone && this.S.zone.box;
      if (!Z || !bx) return;
      var u = rt.WB.union(Z, { x: bx.x - 10, y: bx.y - 10, w: bx.w + 20, h: bx.h + 20 });
      Z.x = u.x;
      Z.y = u.y;
      Z.w = u.w;
      Z.h = u.h; // the frame only: coordinates of the parts drawn later are read from S.diag.box, never from this
      this.board.extend(u);
    };
    P.diagramItem = async function (it, X, Y, P2, tone) {
      var self = this,
        b = this.board,
        c = tone(it),
        R = function (o) {
          return b.ropts(Object.assign({ roughness: 0.5 }, o || {}));
        };
      var label = function (t, x, y, tn, size) {
        var l = b.line(t, X(x), Y(y), { size: size || 32, color: tn });
        self.thing(t, { box: l.box, zone: true, diagram: true });
        self.dlabel(t, l.box);
        self.growZone(l.box);
        return l.paths;
      };
      switch (it.type) {
        case 'line':
          return it.dashed
            ? b.dashed(P2(it.from), P2(it.to), { color: c })
            : b.segment(P2(it.from), P2(it.to), { color: c, roughness: 0.3 });
        case 'arrow':
          return b.arrow(P2(it.from), P2(it.to), { color: c, dashed: !!it.dashed }); // dashed: a vector's component
        case 'rect':
          return b.rough(b.gen.rectangle(X(it.x), Y(it.y), it.w, it.h, R()), { color: c });
        case 'circle': {
          // an open point must read as a ring at any scale: at the full pen and wobble it fills in, and open against closed is often the whole point (y = [x])
          // a graph's marked point (`dot`, js/diagram-engine.js compileGraph) is a solid dot, wider than the curve's stroke it sits on (it was one
          // ring of r 5, lost inside the line, Q142). The pen has no fill; rings round one centre left dark gaps (pairwise, Q102: "garbled discs")
          if (it.dot) {
            // one stroke spiralling out from the centre, its turns closer than the pen is wide (4.6), then once round the edge: a filled disc
            var dc = [X(it.c[0]), Y(it.c[1])],
              sp = [],
              DR = 5;
            for (var u = 0; u <= (DR / 3) * 2 * Math.PI + 2 * Math.PI; u += 0.25) {
              var rr0 = Math.min(DR, (3 * u) / (2 * Math.PI));
              sp.push([dc[0] + rr0 * Math.cos(u), dc[1] + rr0 * Math.sin(u)]);
            }
            return b.inkFromPolylines([sp], { color: c }, b.over);
          }
          var rr = it.open ? Math.max(it.r, 7) : it.rx || it.r;
          return b.rough(
            b.gen.ellipse(
              X(it.c[0]),
              Y(it.c[1]),
              2 * rr,
              2 * (it.open ? rr : it.ry || it.r),
              R({ roughness: it.open ? 0.12 : 0.6 }),
            ),
            it.open ? { color: c, size: 2.8 } : { color: c },
          );
        }
        case 'curve':
          return b.rough(
            b.gen.curve(
              it.pts.map(function (p) {
                return [X(p[0]), Y(p[1])];
              }),
              R({ roughness: 0.3 }),
            ),
            { color: c, size: it.dashed ? 3.4 : 5 },
          );
        case 'plot': {
          var f = compileExpr(it.f),
            O = it.origin || [0, 0],
            sx = it.sx || 1,
            sy = it.sy || 1,
            x0 = it.x[0],
            x1 = it.x[1],
            n = it.n || 40,
            pts = [];
          for (var k = 0; k <= n; k++) {
            var xv = x0 + ((x1 - x0) * k) / n,
              yv = f(xv);
            if (isFinite(yv)) pts.push([X(O[0] + xv * sx), Y(O[1] - yv * sy)]);
          }
          return pts.length > 1
            ? b.rough(b.gen.curve(pts, R({ roughness: 0.3 })), { color: tone(it, 'good'), size: it.dashed ? 3.4 : 5 })
            : [];
        }
        case 'axes': {
          var A = it.origin,
            mt = tone(it, 'muted');
          return b
            .arrow(P2([A[0] + it.x[0], A[1]]), P2([A[0] + it.x[1], A[1]]), { color: mt })
            .concat(
              b.arrow(P2([A[0], A[1] - it.y[0]]), P2([A[0], A[1] - it.y[1]]), { color: mt }),
              it.xlabel ? label(it.xlabel, A[0] + it.x[1] + 6, A[1] + 12, mt, 28) : [],
              it.ylabel ? label(it.ylabel, A[0] - 26, A[1] - it.y[1] + 10, mt, 28) : [],
            );
        }
        case 'text':
          return label(it.t, it.at[0], it.at[1], c, it.size);
        case 'figure': {
          // a stick person standing with feet at `at`
          var fx = it.at[0],
            fy = it.at[1],
            hh = it.h || 200,
            r = hh * 0.11,
            top = fy - hh,
            neck = top + 2 * r,
            hip = fy - hh * 0.33,
            arm = neck + hh * 0.15;
          return b
            .rough(b.gen.ellipse(X(fx), Y(top + r), 2 * r, 2.2 * r, R({ roughness: 0.6 })), { color: c })
            .concat(
              b.segment(P2([fx, neck]), P2([fx, hip]), { color: c }),
              b.segment(P2([fx - hh * 0.19, arm]), P2([fx + hh * 0.19, arm]), { color: c }),
              b.segment(P2([fx, hip]), P2([fx - hh * 0.11, fy]), { color: c }),
              b.segment(P2([fx, hip]), P2([fx + hh * 0.11, fy]), { color: c }),
            );
        }
        case 'mark':
          if (it.atom != null) return this.atomMark(it); // an atom of a drawn molecule, named by what it is, rather than a place in the box
          return b.mark(
            it.kind,
            { x: X(it.box[0]), y: Y(it.box[1]), w: it.box[2], h: it.box[3] },
            { tone: it.tone || 'accent', pad: it.pad },
          );
        case 'curly':
          return this.curlyItem(it, tone(it, 'accent'));
        case 'path':
          return b.rough(b.gen.path(movePath(it.d, X, Y), R({ roughness: 0.4 })), { color: c, size: it.size || 4.4 });
        case 'group':
        case 'use': {
          var src = it.type === 'group' ? it.items : (PRESETS[it.name] || {}).items;
          if (!src) {
            console.warn('diagram: no preset named', it.name);
            return [];
          }
          var out = [],
            args = Object.assign({}, it.type === 'use' && (PRESETS[it.name] || {}).defaults, it.args);
          for (var gi = 0; gi < src.length; gi++) {
            var child = placeItem(src[gi], it.at || [0, 0], it.scale || 1, it.rotate || 0);
            if (child.t)
              child.t = String(child.t).replace(/\{(\w+)\}/g, function (m, k) {
                return args[k] != null ? args[k] : m;
              });
            if (it.tone && !child.tone) child.tone = it.tone;
            out = out.concat(await this.diagramItem(child, X, Y, P2, tone));
          }
          return out;
        }
        case 'molecule':
          return this.moleculeItem(it, X, Y, label, c);
      }
      console.warn('diagram: unknown item type', it.type);
      return [];
    };

    // A molecule is the one item that can fail by data no one chose (a shape the drawing code can't lay out): the lesson goes on with its name in words,
    // where it would have stood, the same fallback as a molecule nothing confirmed (ADR 0038). An atom named on it then marks nothing.
    P.moleculeItem = async function (it, X, Y, label, c) {
      var self = this,
        b = this.board,
        Dz = this.S.diag && this.S.diag.box,
        mol;
      // `at` is the molecule's centre. However it was placed, it stays inside its diagram: drawn smaller if it is
      // bigger than the box, and moved in if it spills over the box's left or top edge (into the board text)
      try {
        mol = await b.molecule(
          { smiles: it.smiles, bond: it.bond || 70, fit: Dz ? { w: Dz.w - 20, h: Dz.h - 20 } : null },
          X(it.at[0]),
          Y(it.at[1]),
        );
      } catch (e) {
        console.warn('diagram: molecule not drawn', it.smiles, e);
        var name = it.label || it.name || (it.check && it.check.name) || it.describe;
        return name ? label(name, it.at[0], it.at[1], c, 30) : [];
      }
      var mdx = Dz ? Math.max(0, Dz.x + 10 - mol.box.x) : 0,
        mdy = Dz ? Math.max(0, Dz.y + 10 - mol.box.y) : 0;
      if (mdx || mdy) {
        mol.paths.forEach(function (pp) {
          if (pp.move) pp.move(mdx, mdy);
        });
        [mol.box]
          .concat(
            mol.named.map(function (nm) {
              return nm.box;
            }),
          )
          .forEach(function (bx) {
            bx.x += mdx;
            bx.y += mdy;
          });
        mol.atoms.concat(mol.center).forEach(function (p) {
          p.x += mdx;
          p.y += mdy;
        }); // named atoms stay where the ink went
      }
      mol.named.forEach(function (nm) {
        self.thing(nm.text, { box: nm.box, zone: true });
      });
      self.growZone(mol.box);
      if (it.id) {
        var S = this.S;
        (S.mols = S.mols || {})[it.id] = mol;
      } // what a mark, a laser or an arrow on an atom looks up
      return mol.paths;
    };
    // ---------- atoms of a drawn molecule (js/molecule-core.js; ADR 0044): named the way the chemistry names them ----------
    P.atomSpot = function (mol, name) {
      // a name → where that atom is now, or null (a molecule that wasn't drawn)
      var m = this.S && this.S.mols && this.S.mols[mol],
        r = m && rt.MoleculeCore.resolve(m.atomList, name);
      return r && r.i != null ? m.anchor(r.i) : null;
    };
    P.atomEnd = function (mol, end) {
      // an arrow's end: an atom, or "a|b", the bond between two (its midpoint, so the arrow leaves the bond itself)
      var parts = String(end).split('|'),
        a = this.atomSpot(mol, parts[0]);
      if (!a || parts.length < 2) return a;
      var b = this.atomSpot(mol, parts[1]);
      return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, box: null } : null;
    };
    P.atomMark = function (it) {
      var a = this.atomSpot(it.mol, it.atom),
        pad = it.pad == null ? (a && a.label ? 8 : 4) : it.pad;
      if (!a) {
        console.warn('diagram: no atom to mark', it.mol, it.atom);
        return [];
      }
      var items = this.board.mark(it.kind, a.box, { tone: it.tone || 'accent', pad: pad });
      this.growZone({
        x: a.box.x - pad - 12,
        y: a.box.y - pad - 12,
        w: a.box.w + 2 * pad + 24,
        h: a.box.h + 2 * pad + 24,
      });
      return items;
    };
    P.curlyItem = function (it, color) {
      var m = this.S && this.S.mols && this.S.mols[it.mol],
        a = this.atomEnd(it.mol, it.from),
        b = this.atomEnd(it.mol, it.to);
      if (!m || !a || !b) {
        console.warn('diagram: no atoms for the electron arrow', it.mol, it.from, it.to);
        return [];
      }
      var r = this.board.curly(a, b, {
        color: color,
        away: m.center,
        avoid: m.atoms.filter(function (p) {
          return Math.hypot(p.x - a.x, p.y - a.y) > 1 && Math.hypot(p.x - b.x, p.y - b.y) > 1;
        }),
      });
      this.growZone(r.box);
      return r.ink;
    };

    // ---------- the answer moment ----------
    P.answerMarks = function (L, cues) {
      // the box (unless a cue already boxes it) and the tick round the answer
      var b = this.board,
        cue = (cues || []).filter(function (c) {
          return c.do === 'box';
        })[0];
      var hit = cue && (cue.find ? L.find(cue.find, cue.seg) : { box: L.box });
      var tgt = hit ? hit.box : this.answerIn(L) || this.answerRow(L),
        items = [];
      if (!hit) items = b.mark('box', tgt, { tone: 'good', pad: tgt.w < L.box.w * 0.5 ? 9 : 7 });
      this._tickRight = tgt.x + tgt.w + 18 + 20 + 18 + 8; // where the tick ends (Board.mark 'tick': box end + 18, + 20, + its own size), for wayEnd()
      return items.concat(b.mark('tick', { x: tgt.x, y: tgt.y, w: tgt.w + 18, h: tgt.h }, { tone: 'good', size2: 18 }));
    };
    // The answer's row of a line written in pieces: the last piece and every piece beside it on the same row (playerfix 2026-11-18, catalogue §5
    // item 12, Q127 gold: an answer row split into board pieces was boxed round its last piece alone, "> (B)"). A line of several rows still
    // gets its last row, never the whole line.
    P.answerRow = function (L) {
      var segs = (L.segs || []).filter(function (sg) {
        return sg && sg.box && sg.box.w > 0;
      });
      if (segs.length < 2) return L.box;
      var last = segs[segs.length - 1].box,
        out = null;
      segs.forEach(function (sg) {
        var b0 = sg.box,
          ov = Math.min(b0.y + b0.h, last.y + last.h) - Math.max(b0.y, last.y);
        if (ov > 0.5 * Math.min(b0.h, last.h)) out = rt.WB.union(out, b0);
      });
      return out || last;
    };
    // Where this line names the answer itself ("… so D", "… option C", "… = 8.2"): the box goes round that and not the whole sentence
    P.answerIn = function (L) {
      var q = this.q,
        opt = T('board', 'optionWord'),
        words;
      if (!L.findEnd) return null;
      if (this.numeric()) words = [fmtNum(q.correctValue)];
      else {
        var right = q.options.reduce(function (a, o, i) {
          if (o.isCorrect) a.push(LETTER[i]);
          return a;
        }, []);
        words = right.length === 1 ? [opt + ' ' + right[0], '(' + right[0] + ')', right[0]] : [this.rightText()];
      }
      for (var i = 0; i < words.length; i++) {
        var bb = L.findEnd(words[i]);
        if (bb) return bb;
      }
      return null;
    };
    // The answer reached: the options beside the board say so, as Quizrr's own solution page does (right one green, a wrong pick red).
    // It belongs to this solution's board: the full solution stays unmarked while a student is still answering in it, and going back
    // before the answer takes it off again.
    P.syncAnswer = function () {
      var box = this.$('.l5-q'),
        on = !!(this.S && this.S.answered),
        q = this.q,
        lis = box.querySelectorAll('.l5-q-opts li');
      if (box.dataset.answered === String(on)) return;
      box.dataset.answered = String(on);
      this.win.q.set({ answered: on }); // React: right green, a wrong pick red (ui/QuestionCard.jsx)
      if (this.numeric()) return;
      var first = on && box.querySelector('.l5-q-opts li.right');
      if (first && first.scrollIntoView && !this.narrow())
        first.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    // What a teacher does on reaching the answer: boxes it (green, unless the sidecar's cues already box it), ticks it,
    // and the board glows once. Every lesson's `reveal` line gets it with no lesson data (behaviour.answerBox: false
    // turns it off). The box goes round the last piece ("so n = 2", "option C"); a one-piece line is boxed whole.
    // ---------- the iris where a student must look at one thing (owner, 2026-11-13; Board.spot) ----------
    // Lifts the spot only when it is this owner's (a hand's spot or a mistake's shown since stays theirs to lift)
    P.liftSpot = function (owner) {
      var sp = this.board && this.board._spot;
      if (sp && sp.dim.getAttribute('data-owner') === owner && sp.dim.getAttribute('data-state') !== 'off')
        this.board.spot(null);
    };
    // While a question waits for the student: the iris onto the asked line, its blank and "?", and what the answer is about, the picture
    // (its tap candidates when they answer on it, or the whole picture when it is in view, at home or beside the working). The rest of the
    // working stays readable under a lighter dim (cfg.irisAsk): a student may need an earlier value to decide. Not with the question
    // focused (look: question, the eyes belong there), not on a help card's clock, and never when this line has a spot of his own.
    P.askSpot = function (row, tap, it) {
      var S = this.S,
        b = this.board,
        dim = this.cfg.irisAsk,
        xl = (this.extra.lines && this.extra.lines[it.id]) || {};
      if (
        !dim ||
        !row ||
        this._dc ||
        (xl.hands || []).some(function (h) {
          return h.do === 'spot';
        })
      )
        return;
      var lit = [row],
        tv = this.teacherView || b.view,
        pin = b._pin,
        pic = S.zone && S.zone.box,
        mol = S.mol && S.mol.box;
      if (tap && tap.context) lit.push(tap.context);
      [pic, mol].forEach(function (z) {
        if (!z || lit.indexOf(z) >= 0) return;
        var shown =
          this.shownShare(z, tv) >= 0.5 ||
          (pin && pin.on && pin.zone === S.zone && z === pic && this.shownShare(pin.box, tv) >= 0.5) ||
          (this.bandUp && this.bandUp());
        // the picture's own ink (P.bandInk), not the lesson's box for it: that box is often much larger than what is drawn, and lit whole it
        // was a big pool of empty board beside the picture (spotlight 2, 2026-11-13); Board.spot pads it and maps it to where it is seen
        if (shown) lit.push(z === pic && this.bandInk ? this.bandInk(z) : z);
      }, this);
      S.handSpot = null;
      b.spot(lit, { dim: dim, owner: 'ask' }); // (this spot is the ask's: no hand spot's timer lifts it)
    };
    P.solved = async function (L, cues, token) {
      if (!this.cfg.answerBox || !L || !L.segs.length || token !== this.run) return;
      var b = this.board;
      // the iris closes onto the answer as he boxes it, and holds a moment: the one place to look when the lesson arrives at its answer
      // (with the student's own card when it is on the board, to compare). Not when the line already has a spot of his hand: one a line.
      var aid = this.route && this.route.items[this.S.idx] && this.route.items[this.S.idx].id,
        xl = aid && this.extra.lines && this.extra.lines[aid];
      var own =
          xl &&
          (xl.hands || []).some(function (h) {
            return h.do === 'spot';
          }),
        lit = this.cfg.irisAnswer && !own;
      // The student's own card is lit with the answer only while it is in the frame (as the ask's spot lights only what is shown, P.askSpot): a
      // card written at the top of a long board, with the camera down at the answer, made the iris sweep a thousand units up the board and its
      // light cross the picture's empty home on the way (SPOT GHOST, ADR 0064 item 5; Q102 line 30).
      var card = this.S.note && this.S.note.box,
        tvw = this.teacherView || b.view;
      if (card && this.shownShare(card, tvw) < 0.5) card = null;
      if (lit) {
        this.S.handSpot = null;
        b.spot([L.box, card], { dim: this.cfg.irisAnswer, owner: 'answer' });
      }
      await b.draw(this.answerMarks(L, cues), 750);
      if (lit && token === this.run) await this.clock.wait(this.cfg.irisAnswerHoldMs);
      if (this.S && token === this.run) {
        this.S.answered = { at: this.S.idx };
        this.syncAnswer();
      }
      var ui = this.ui;
      ui.classList.remove('l5-solved');
      void ui.offsetWidth;
      ui.classList.add('l5-solved');
      setTimeout(function () {
        ui.classList.remove('l5-solved');
      }, 1800);
    };

    // ---------- the end: remember + advice (the takeaway), then the optional faster way ----------
    // The takeaway stands apart from the working: a gap, the two lines, then he boxes them and writes a small heading
    // over the box, the way a teacher marks "this is what you keep" at the end of a board.
    // The key points: the heading first, so the student knows what is coming, then he writes and says them (user, 2026-11-05: naming them
    // only afterwards came too late). No frame after them: the heading has said it already.
    P.ending = async function (token) {
      var L = this.lesson,
        n = this.lesson.scenes[0].items.length,
        S = this.S,
        b = this.board,
        keys = ['remember', 'advice'].filter(function (k) {
          return L[k];
        });
      if (!keys.length) return;
      S.y += 58; // room for the heading under the answer's box
      var headY = S.y - 34,
        head = b.text(this.cfg.takeaway || T('board', 'keyPoints'), X0, headY, {
          size: 28,
          color: rt.WB.TONE.accent,
          layer: b.over,
        });
      S.keyY = headY - 30; // for the notes page: these lines go on its first page
      b.extend({ x: X0 - 10, y: headY - 34, w: head.box.w + 20, h: 60 });
      await this.look(
        this.fair(this.board.fit({ x: 20, y: headY - 200, w: this.col() - 20, h: 330 }, 24), { bottom: headY + 30 }),
        500,
        0,
      ); // its top edge cut the answer's line above (16 of 16 CUT flags, 2026-11-11)
      this.live(token);
      await b.draw(head.paths.concat(b.mark('underline', head.box, { tone: 'accent', size: 3 })), 650);
      S.y += 26; // clear of the heading's underline
      for (var i = 0; i < keys.length; i++) {
        this.live(token);
        await this.item(
          token,
          Object.assign({ type: 'write', id: keys[i] }, L[keys[i]], { takeaway: true }),
          n + 1,
          i + 1 < keys.length ? { type: 'write' } : null,
        ); // the last key point: nothing follows, the end card comes
      }
    };
    // The end of the lesson: a card over the bottom of the board (replay is in the controls). It offers
    // the faster way when the lesson has one (only lessons where a genuinely shorter route exists).
    P.endCard = function (actions, title, sub) {
      var self = this,
        box = this.$('.l5-choices');
      delete box.dataset.tray;
      delete box.dataset.wrap;
      box.style.width = ''; // the card has its own shape, not the answer grid's (trayLayout)
      this.trayShow({
        kind: 'end',
        title: title,
        sub: sub,
        next: this.nextRow(),
        actions: actions.map(function (a) {
          return {
            cls: a.cls,
            icon: a.icon ? iconSpec(a.icon) : null,
            label: a.label,
            fn: function () {
              self.trayShow(null);
              a.fn();
            },
          };
        }),
      });
      var card = box.querySelector('.l5-end');
      // On a laptop the card is one row (css: .l5-end), so the board's last lines stay readable: the longer line under the title is
      // the hover text, and so is the title itself when the room cut it short
      var b = card.firstChild,
        cut = b.scrollWidth > b.clientWidth + 1;
      if (sub || cut) card.title = (cut ? title + '\n' : '') + (sub || '');
    };
    // ---------- "Next" on the end card (2026-11-12, product critique idea 13, owner-approved) ----------
    // The next question of this test worth a look, from the student's own attempt: the rule is LC.nextOrder (guides/language.json
    // `next.offer`), the words `next.why` by LC.nextReason. The host gives the test (`ctx.test`, its questions in the page's order) and
    // the way there (`ctx.onNext(qid)`); the player never navigates. A question without a lesson is passed over (langsFor: the same answer
    // the Guided tab will give), so the button always opens something real. Found when the lesson opens, so the end's frame (P.finished)
    // measures the card with it; found later, it joins the card on screen. One quiet row under the card's own row, in every end card, never
    // a second banner: the self-check, "Still unsure" and the notes page stay as they were.
    P.findNext = function () {
      var self = this,
        ctx = this.ctx || {},
        qs = ctx.test,
        at = -1;
      if (!qs || !qs.length || !ctx.onNext) {
        this._nextKey = null;
        this._nextFound = null;
        return Promise.resolve(null);
      }
      qs.forEach(function (x, i) {
        if (x && x.id === self.q.id) at = i;
      });
      var order = LC.nextOrder(qs, at),
        key = order
          .map(function (i) {
            return qs[i].id;
          })
          .join(',');
      if (this._nextKey === key && this._nextP) return this._nextP;
      this._nextKey = key;
      this._nextFound = null;
      var tryAt = function (k) {
        if (k >= order.length) return null;
        var q = qs[order[k]];
        return langsFor(q.id).then(
          function (l) {
            return l && l.length ? q : tryAt(k + 1);
          },
          function () {
            return tryAt(k + 1);
          },
        );
      };
      this._nextP = Promise.resolve(tryAt(0)).then(function (q) {
        if (self._nextKey !== key) return self._nextFound;
        self._nextFound = q ? self.nextWords(q, qs.indexOf(q) + 1) : null;
        self.addNext();
        return self._nextFound;
      });
      return this._nextP;
    };
    // Its words: "Next", "Question 4", "you marked B" (English in both languages, ADR 0039); null when the data has no words for the reason
    P.nextWords = function (q, n) {
      var N = (LC.language() || {}).next || {},
        r = LC.nextReason(q),
        vals = Object.assign({ n: n }, r.vals),
        and = T('card', 'and') || ' ';
      if (r.vals.letters)
        vals.letter =
          r.vals.letters.length > 1
            ? r.vals.letters.slice(0, -1).join(', ') + and + r.vals.letters[r.vals.letters.length - 1]
            : r.vals.letters.join('');
      var why = N.why && N.why[r.key] ? LC.fill(N.why[r.key], vals) : '';
      if (!why) return null;
      return {
        id: q.id,
        n: n,
        key: r.key,
        title: T('next', 'question', vals),
        why: why,
        aria: T('next', 'aria', Object.assign({ why: why }, vals)),
      };
    };
    // The row itself (ui/Tray.jsx): one button (the whole row is the target), its parts for the eye, its name for a screen reader
    P.nextRow = function () {
      var self = this,
        n = this._nextFound;
      if (!n || !this.ctx || !this.ctx.onNext) return null;
      return {
        id: n.id,
        title: n.title,
        why: n.why,
        aria: n.aria,
        label: T('next', 'label'),
        open: T('next', 'open'),
        icon: iconSpec('arrow', 15),
        go: function () {
          var to = n.id;
          self.close();
          self.ctx.onNext(to);
        },
      };
    };
    P.addNext = function () {
      // found after the card is up: it joins the card on screen
      var v = this.win.tray.get().view,
        next = this.nextRow();
      if (v && v.kind === 'end' && !v.next && next) this.win.tray.set({ view: Object.assign({}, v, { next: next }) });
    };
    // The lesson reached its end (from the start, or after going back to a line)
    P.finished = function () {
      track('qis_lesson_end', { route: this.route && this.route.way ? 'alternate' : 'standard', lang: this.lang });
      this.route.state = 'done';
      this.an.closed('End');
      // QIS fix #17 (2026-11-21): the answer's iris is lifted when the next line begins (P.item); a way's answer line is its last line, so it
      // stayed up through the end (SPOT STALE on every way: Q105, Q110, Q157). The end lifts it; the main run's Key points already have.
      this.liftSpot('answer');
      this.bandHide(); // a phone's picture band goes home first: the end frame is measured on the whole stage (P.bandShow)
      this.paintRoutes(); // the switch's tick and the header's steps say so now, not at the next repaint
      this.afterLesson();
      this.offerNotes();
      // The whole board, above the card that lies over its foot. Not through look(), which moves the board only while he is talking: the last view stayed on the Key points, cutting the line above them.
      var ink = null,
        bd = this.board; // what is written, not the board's bounds: those keep spare room above the first line
      [bd.under, bd.notes, bd.ink, bd.over].forEach(function (g) {
        var bb;
        try {
          bb = g.getBBox();
        } catch (e) {
          return;
        }
        if (bb.width || bb.height) ink = rt.WB.union(ink, { x: bb.x, y: bb.y, w: bb.width, h: bb.height });
      });
      var r = ink || this.everything(),
        card = this.$('.l5-choices'),
        stage = this.$('.l5-stage').clientHeight,
        covered = card.offsetHeight ? card.offsetHeight + 28 : 0;
      var foot = r.y + r.h,
        open = covered && stage > covered ? (stage - covered) / stage : 1; // the writing's own foot; the share of the stage the card leaves
      if (covered && stage > covered) r.h = (r.h * stage) / (stage - covered);
      bd.extend(r); // the room under the writing for the card must exist, or the view can't reach it
      var end = this.board.fit(r, 30);
      end.y = Math.max(end.y, r.y - 30); // when the width sets the zoom, spare height goes below the writing, where the card is, not half above it
      // All of it while that is readable. A long board (25 rows) framed whole ended too small to read (audit 2026-11-10, finding 10): it shows
      // its end instead, the answer and the key points over the card's room, at a readable scale, the rest a scroll away; no edge through a line.
      var rows = this.inkRows().filter(function (bx) {
          return bx !== (this.S && this.S.note && this.S.note.box);
        }, this),
        last = rows.reduce(function (m, bx) {
          return !m || bx.y > m.y ? bx : m;
        }, null);
      // The readable end: the last row's foot just above the card, and on a phone the column (x 0, P.startView), not the middle of all the ink.
      // It was P.readable(end) with r stretched for the card's room: right for a board framed whole, but here the stretch is a share of the
      // WHOLE board's height, so a long board's frame fell that far below the writing, and was centred between the column and the picture:
      // a bare board at the end of every phone lesson (Q76, Q79, Q81; BAR agent, camera 4; detector END EMPTY in tools/visual_faults.js).
      if (end.w > this.readableW()) {
        var W = this.readableW(),
          hh = W / bd.aspect;
        end = { x: this.narrow() ? 0 : end.x + (end.w - W) / 2, y: foot + 24 - hh * open, w: W, h: hh };
        if (end.y + end.h > bd.bounds.y1) bd.bounds.y1 = end.y + end.h; // the card's room under the writing, as wholeLines grows the board
      }
      end = this.clearEdges(
        this.board.clampView(end),
        last && { x: last.x, y: last.y, w: last.w, h: Math.max(last.h, foot - last.y) },
      );
      this.teacherView = this.board.clampView(end);
      this._last = { rect: this.teacherView, pad: 0 };
      var self0 = this;
      this.board.glide(this.teacherView, 900).then(function () {
        if (self0.narrow()) self0.pill();
      }); // (a phone: the pill is judged again once there; set while the glide began, it stayed over the end frame after the band went home. A laptop unchanged)
      // the picture in that frame whole: beside the final lines when its home is not (P.pinEnd), never cut at the frame's edge (Q83)
      this.pinEnd(
        this.teacherView,
        covered && stage > covered ? this.teacherView.y + (this.teacherView.h * (stage - covered)) / stage : null,
        last && { x: last.x, y: last.y, w: last.w, h: Math.max(last.h, foot - last.y) },
      );
      this.setMode('done');
      // "Rate this lesson" on the end card (ADR 0058): js/feedback.js, fetched now, adds it to every end card (guides/feedback.json) and opens its modal
      if (rt.GSLoad && rt.GSLoad.feedback)
        rt.GSLoad.feedback().then(
          function (F) {
            if (F) F.atEnd(self0);
          },
          function () {},
        );
    };

    // ---------- QIS Notes (js/notebook.js): the finished board as a notes page ----------
    // Nothing is saved on its own (user, 2026-10-24: "the user will save if needed"). When the lesson is finished a
    // "Notes page" button appears; it shows the page, and the student saves, shares or downloads it from there. The page
    // shows only the solution: no sticky note with their answer, no help marks (data-nb="skip"), so it can be shared.
    P.offerNotes = function () {
      return; // Lesson notes removed (owner's order, 2026-12-09): the walk makes no notes artefact for the student.
      if (!rt.Notebook) return;
      // (owner, 2026-11-13: "the section should appear ONLY AFTER the screenshot-like animation … goes to that area") while the board is
      // handed over to the notes, the notes card and the help rows are not seen, their room kept (css `data-handing`); the page's landing
      // shows them (P.paintShelf), and anything that ends the hand-over early shows them at once (P.handHold)
      var handing =
        this.anyDone() &&
        !!rt.Notebook.handOver &&
        !(rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches);
      var done0 = (this._nbDone || 0) + 1,
        self0 = this;
      this.handHold(handing ? 'hold' : false);
      if (handing)
        setTimeout(function () {
          if (self0._nbDone === done0) self0.handHold(false);
        }, 9000); // never left hidden, whatever happened to the hand-over
      var p = this.$('.l5-saved');
      p.hidden = false;
      p.classList.remove('in');
      void p.offsetWidth;
      p.classList.add('in');
      this._nbDone = (this._nbDone || 0) + 1; // a solution was finished (again): its notes are drawn afresh and handed over (P.fillShelf)
      this.fillShelf(true); // (before notesShown, whose own fill finds this one under way)
      this.notesShown(true);
    };
    // ---------- the notes shelf (ADR 0056) ----------
    // The owner (2026-11-13): "the user won't be able to see when the notes are appearing". So the end shows it happen: once the end's frame
    // has settled, the notes' real pages are drawn (Notebook.prepare: the same pictures the notes view shows, nothing faked), the board hands
    // itself over to them (Notebook.handOver: the board condenses into its first page, which flies into the shelf under the question), and
    // the shelf holds up to three of those pages as paper; pressing one opens the notes at that page, growing out of it. What makes a record
    // stale: another language, or a solution finished again (`_nbDone`); the key says which record the shelf shows.
    P.notesKey = function () {
      var self = this;
      return (
        this.lang +
        (this._std ? '|s' : '') + // the standard notes are in: a shelf drawn from the student's own pages before they came is drawn again
        '|' +
        (this._nbDone || 0) +
        '|' +
        this.routeList()
          .map(function (r) {
            return r.state === 'done' ? 1 : r === self.route && r.state === 'live' && self.S ? 'l' + self.S.idx : 0;
          })
          .join('')
      );
    };
    P.fillShelf = function (handOver) {
      return; // Lesson notes removed (owner's order, 2026-12-09): the walk makes no notes artefact for the student.
      var NB = rt.Notebook,
        self = this,
        key = this.notesKey(),
        token = this.run;
      if (!NB || !NB.prepare || (!this.anyDone() && !this._std && !(this.route && this.route.state === 'live')))
        return this.handHold(false);
      if (this._nb && this._nb.key === key) {
        if (this._nb.rec && !this._nb.shown) this.paintShelf(this._nb, false);
        return;
      }
      var nb = (this._nb = { key: key, rec: null, shown: false });
      // after the end's own glide (P.finished, 900 ms), when the page is idle: building the record writes on a spare board (~0.5 s of work)
      var idle =
        window.requestIdleCallback ||
        function (f) {
          return setTimeout(f, 1);
        };
      // QIS: the shelf and what it opens must be the same notes. The standard ones are asked for at the first step, so they are nearly always in
      // by now; if not, they get up to STD_WAIT ms, alongside the glide, before the shelf is drawn from the student's own pages instead
      var stdSoon =
        !this._std && this.stdWanted()
          ? Promise.race([
              this.stdData().then(null, function () {}),
              new Promise(function (ok) {
                setTimeout(ok, STD_WAIT);
              }),
            ])
          : null;
      Promise.all([
        new Promise(function (ok) {
          setTimeout(ok, handOver ? 950 : 0);
        }),
        stdSoon,
      ]).then(function () {
        idle(
          function () {
            if (self._nb !== nb) return;
            var rec = self.notesRec();
            if (!rec) {
              self._nb = null;
              self.handHold(false);
              return;
            }
            NB.prepare(rec)
              .then(function () {
                if (self._nb !== nb) return;
                if (!rec.standard && self._std) {
                  self._nb = null; // the standard notes came while these pages were drawn: the shelf is drawn from them instead
                  return self.fillShelf(handOver);
                }
                nb.rec = rec;
                // the hand-over only at the end it belongs to: still the end, no help card open, nothing begun since, the lesson on screen
                var now =
                  handOver &&
                  self.mode === 'done' &&
                  !self._dc &&
                  token === self.run &&
                  !self.modal.hidden &&
                  !rt.body.querySelector('.nb-modal');
                self.paintShelf(nb, now);
              })
              .catch(function (e) {
                console.warn('notebook:', e);
                if (self._nb === nb) {
                  self._nb = null;
                  self.handHold(false);
                }
              });
          },
          { timeout: 400 },
        );
      });
    };
    // The pile (owner, 2026-11-13 15:33: a small stack of about three sheets, "not a page"): its top sheet shows the notes' first page (the
    // real picture, Notebook.sheetsOf; until it is drawn, and under it, the css draws a generic written sheet), the count is the notes' own.
    // Then the hand-over onto that top sheet (a phone: into the bar's Notes button), after which the sheets under it fan out; or, with no
    // motion, the pile is simply there.
    P.paintShelf = function (nb, handOver) {
      var NB = rt.Notebook,
        self = this,
        all = NB.sheetsOf(nb.rec),
        n = all.length,
        stack = this.$('.l5-nb-stack'),
        top = this.$('.l5-nb-top'),
        img = top.querySelector('img');
      (this._nbUrls || []).forEach(function (u) {
        URL.revokeObjectURL(u);
      });
      this._nbUrls = [];
      nb.shown = true;
      // React: the count, the label and the top sheet's picture (ui/NotesShelf.jsx); rendered at once, so `img` has it below
      var words = {
        count: T('player', n === 1 ? 'notesPages1' : 'notesPagesN', { n: n }),
        label: T('player', 'notesOpenAria', { n: n }),
      };
      if (!all[0]) {
        this.win.shelf.set(words);
        return this.handHold(false);
      }
      var u = URL.createObjectURL(all[0].png);
      this._nbUrls.push(u);
      this.win.shelf.set(Object.assign(words, { src: u }));
      var decoded = img.decode ? img.decode().catch(function () {}) : Promise.resolve();
      var stage = this.$('.l5-stage'),
        calm = rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches;
      // where it lands: the pile's top sheet (a laptop) or the bar's Notes button (a phone, where the side column is the question's strip)
      var bar = this.$('.l5-saved-bar'),
        onBar = (this.narrow() && this.ui.dataset.layout !== 'phone') || !this.$('.l5-saved').offsetWidth,
        to = onBar ? (bar.offsetWidth ? bar : null) : top;
      var laid = function (reveal) {
        stack.classList.remove('wait');
        stack.classList.add('laid');
        self.handHold(false, reveal);
      };
      if (!handOver || calm || !NB.handOver || !to) return laid();
      stack.classList.add('wait');
      stack.classList.remove('laid'); // the pile waits, unseen but laid out, for the page to land on its top sheet
      if (!onBar) this.$('.l5-saved').scrollIntoView({ block: 'nearest' }); // the shelf on screen before anything flies to it
      decoded.then(function () {
        if (self._nb !== nb || self.mode !== 'done' || self._dc) return laid();
        var ctl = (self._handing = NB.handOver({
          stage: stage,
          board: self.svg,
          src: u,
          aspect: img.naturalWidth ? img.naturalHeight / img.naturalWidth : 1.414,
          to: to,
          fade: onBar,
          land: function () {
            laid(!!ctl && self._handing === ctl); // the page's own arrival shows the card and the help rows with it; an early end shows them at once
            if (!onBar) {
              stack.classList.add('fan');
              setTimeout(function () {
                stack.classList.remove('fan');
              }, 900);
            } else {
              bar.classList.remove('l5-got');
              void bar.offsetWidth;
              bar.classList.add('l5-got');
            }
          },
        }));
        ctl.done.then(function () {
          if (self._handing === ctl) self._handing = null;
        });
      });
    };
    // Anything that leaves the end (Replay, a step back, another solution, a language, a help card, closing) ends a hand-over where it lands
    P.handDone = function () {
      var c = this._handing;
      this._handing = null;
      if (c) c.finish();
      this.handHold(false);
    };
    // The notes card and the help rows wait unseen, their room kept (css `data-handing`), while the board is handed over to the notes: they
    // appear only as the page arrives (`reveal`: the card's words rise in, the rows follow, css). Anything else that ends the wait shows them
    // at once, as they always were ('off' keeps the rows' entrance from playing again).
    P.handHold = function (on, reveal) {
      var u = this.ui,
        saved = this.$ && this.$('.l5-saved'),
        was = u && u.dataset.handing === '1';
      if (!u) return;
      if (on) {
        u.dataset.handing = '1';
        return;
      }
      if (!was) return;
      u.dataset.handing = reveal ? '' : 'off';
      if (reveal && saved) {
        saved.classList.remove('l5-rev');
        void saved.offsetWidth;
        saved.classList.add('l5-rev');
        setTimeout(function () {
          saved.classList.remove('l5-rev');
        }, 900);
      }
    };
    // The Notes page button is in two places, one shown by the css per screen: the side column's card on a laptop (.l5-saved), the bar on a
    // phone (.l5-saved-bar). On a phone it was a pill hanging from the question strip over the board's top-left corner and covered the top row
    // of the lesson's last frame (Q79 "…a²/4; 4×4×4 = 64", 65% of Q76's answer row). No frame can keep it clear: the rows of a worked solution
    // stand closer than the pill is tall, so the frame's top would have to fall in a blank band 80 board units high (measured on Q76: none).
    // A control is never over ink, and the board keeps its height (memory: board height is sacred), so it went to the room the bar already has.
    P.notesShown = function (on) {
      return; // Lesson notes removed (owner's order, 2026-12-09): the walk makes no notes artefact for the student.
      this.$('.l5-saved').hidden = !on;
      if (on) this.fillShelf(false);
      else this.handDone();
      var bar = this.$('.l5-saved-bar');
      if (bar.hidden === on) {
        bar.hidden = !on;
        if (on) {
          bar.classList.remove('in');
          void bar.offsetWidth;
          bar.classList.add('in');
        }
      }
      this.fitNotes();
    };
    // Its words in the bar: "Notes page" where they fit, else "Notes" (`player.notesPageShort`), else the icon alone (its name kept for a
    // screen reader and the tooltip), else not in the bar for now (a narrow phone while a line plays: Start over and "Didn't get it?" need the
    // room; at the end Replay does what Start over does, so the bar has room again). Never a second row: the board keeps its height.
    P.fitNotes = function () {
      var bar = this.$ && this.$('.l5-saved-bar'),
        f = bar && this.$('.l5-foot');
      if (!bar || bar.hidden) return;
      var full = T('player', 'notesPage'),
        forms = [
          ['full', full],
          ['short', T('player', 'notesPageShort')],
          ['icon', full],
          ['none', full],
        ];
      var play = this.$('.l5-play'),
        room = function () {
          var fr = f.getBoundingClientRect(),
            pr = play.getBoundingClientRect();
          return f.scrollWidth <= f.clientWidth + 1 && pr.right <= fr.right - 2;
        };
      for (var i = 0; i < forms.length; i++) {
        this.win.notesBar.set({ fit: forms[i][0], text: forms[i][1] }); // React: ui/Bits.jsx NotesBarButton, rendered at once and measured
        if (!bar.offsetParent || forms[i][0] === 'none' || room()) break; // not shown by the css (a laptop, a help card): nothing to fit
      }
    };
    // One page per solution, never mixed (ADR 0032): every solution finished on its board, and any other way as it would be
    // written (it is short and needs no answers from the student). A full solution not yet finished has no page.
    // `at` (ADR 0056): {sheet, image, from}: the page to open at and the element the notes grow out of (and go back into). The record the shelf
    // shows is the one opened, already drawn, when it is still this lesson's (P.notesKey); else it is built now, as it always was.
    P.showNotes = function (at) {
      return; // Lesson notes removed (owner's order, 2026-12-09): the walk makes no notes artefact for the student.
      track('qis_notes_open', { standard: this.anyDone() ? 'no' : 'yes' });
      var NB = rt.Notebook,
        nb = this._nb,
        old = nb && nb.rec;
      if (!NB || !this.board) return;
      this.handDone();
      // Always the record of the board as it is NOW (a help card watched since the end, a step back, another language all change it), as
      // before; only the pictures the shelf already drew are taken over, page by page, when that page's drawing is exactly the same, so
      // opening from the pile draws nothing twice (paint redraws only what differs, or a page of another notes mode)
      var rec = this.notesRec();
      if (!rec) return;
      if (old) {
        // (the card at a glance and the question are written afresh on a spare board each time, each letter with its own small random turn:
        // their words count, not their strokes)
        var words = function (k, v) {
          return /^(svg|w|h|x0|y0)$/.test(k) ? undefined : v;
        }; // (and their sizes, a pixel either way)
        var sig = function (r, pg) {
          var o = {};
          for (var k in pg) if (!/^(png|pngs|link|style|glance)$/.test(k)) o[k] = pg[k];
          return JSON.stringify([r.glance, pg.glance, r.question, r.lang], words) + JSON.stringify(o);
        };
        rec.pages.forEach(function (pg) {
          var s = sig(rec, pg),
            was = (old.pages || []).filter(function (x) {
              return x.route === pg.route && x.png && sig(old, x) === s;
            })[0];
          if (was) {
            pg.png = was.png;
            pg.pngs = was.pngs;
            pg.link = was.link;
            pg.style = was.style;
          }
        });
      }
      return NB.preview(rec, at || null).catch(function (e) {
        console.warn('notebook:', e);
      });
    };
    // The notes' record: one page per solution finished (null: none)
    // ---------- the standard notes (owner 2026-11-22, ADR 0077) ----------
    // Made when the lesson is published (tools/notes_build.js: the lesson played to its end in this player, every question answered right,
    // every solution), the same for every student, in guides/<qid>.<lang>.notes.json (in QIS: the one file at the lesson's notesUrl).
    // Shown from the first second. Outside QIS, once the student has finished a solution their own notes, as they watched them, take over
    // (P.notesRec). In QIS (owner 2026-11-25) they never do: whenever the standard notes are in, they are what opens, before and after the
    // lesson is finished; the student's own pages are only the fallback while the file has not come or cannot be used. Used only while the
    // lesson still gives the stamp they were made with (LC.notesSig): any other file is ignored and the notes grow as he writes.
    // _std: {lang, shared, rec} or null (QIS: shared, no lang: one record for both languages).
    // Two steps (owner 2026-11-22: a signed file on demand, never in the lesson's bundle): the pointer (guides/<qid>.<lang>.notes.json, small,
    // in the lesson) at open; the notes it points to (`src`, ~0.3 MB compressed, a signed URL in QIS like a voice clip) only when wanted
    // (P.stdData: the first step played, or the card pressed). State: _stdPtr[lang] (a Promise of the pointer or null), _std {lang, shared, rec}.
    P.stdNotes = function () {
      var self = this,
        lang = this.lang;
      this._stdPtr = this._stdPtr || {};
      if (this._stdPtr[lang]) return this._stdPtr[lang];
      // QIS (backend contract of 2026-11-25): no pointer file; the lesson's notesUrl (GSData.notesUrl) is the notes, one file for both
      // languages, public and immutable, and its stamp is this language's (tools/notes_build.js refuses hi and en with different stamps)
      if (GD && GD.mode() === 'qis') {
        var url = GD.notesUrl && GD.notesUrl();
        if (!url || !self._sig) return Promise.resolve(null); // not kept: the stamp comes once the lesson's files are read (P.load)
        return (this._stdPtr[lang] = Promise.resolve({ qis: true, src: url, sig: self._sig }));
      }
      var base = 'guides/' + this.q.id + '.' + lang; // a draft played (?draft=): its own notes first, else the published lesson's (the stamp decides)
      return (this._stdPtr[lang] = (
        DRAFT
          ? getJSON(base + DRAFT + '.notes.json').then(function (f) {
              return f || getJSON(base + '.notes.json');
            })
          : getJSON(base + '.notes.json')
      ).then(
        function (f) {
          return f &&
            f.v === 1 &&
            f.qid === self.q.id &&
            f.lang === lang &&
            !!self._sig &&
            f.sig === self._sig &&
            typeof f.src === 'string' &&
            /^assets\/notes\//.test(f.src)
            ? f
            : null;
        },
        function () {
          return null;
        },
      ));
    };
    P.stdData = function () {
      var self = this,
        lang = this.lang;
      this._stdGet = this._stdGet || {};
      if (this._std && this._std.shared) return Promise.resolve(this._std.rec); // QIS: one file for both languages, already in: a switch changes nothing
      if (this._stdGet[lang]) return this._stdGet[lang];
      var get = function (src, qis) {
        return fetch(qis ? src : curl(src), qis ? {} : { cache: 'no-cache' }).then(function (r) {
          return r.ok ? r.json() : null;
        });
      };
      return (this._stdGet[lang] = this.stdNotes().then(function (ptr) {
        if (!ptr) {
          self._stdGet[lang] = null;
          return null;
        } // asked again later (QIS: before the stamp is known nothing is kept)
        // a signed URL that expired meanwhile: fresh ones once (js/gs-data.js), then one more try; a failure leaves the notes growing
        return get(ptr.src, ptr.qis)
          .catch(function () {
            return null;
          })
          .then(function (d) {
            if (d || ptr.qis || !GD || !GD.fresh) return d;
            return Promise.resolve(GD.fresh())
              .then(function () {
                return get(ptr.src);
              })
              .catch(function () {
                return null;
              });
          })
          .then(function (d) {
            // QIS: the file's qid is the question the lesson was built from (a copy of a question shares it) and it has no lang: the stamp decides
            var own = ptr.qis || (d && d.qid === self.q.id && d.lang === lang);
            var ok =
              d && d.v === 1 && own && d.sig === ptr.sig && d.rec && Array.isArray(d.rec.pages) && d.rec.pages.length;
            // QIS: the one file serves both languages (same record, same stamp), so it is kept whichever language is on now, and a switch made
            // while it was coming (or back to a language already fetched) cannot leave it tagged for the wrong one and ignored
            if (ok && self._sig === ptr.sig && (ptr.qis || self.lang === lang)) {
              self._std = { lang: ptr.qis ? null : lang, shared: !!ptr.qis, rec: d.rec };
              setTimeout(function () {
                self.shelfUpgrade(); // its pages drawn ahead, so pressing the card has nothing left to draw (after the lesson's first moments)
              }, 1500);
            }
            if (!ok) self._stdGet[lang] = null; // asked again next time (a network that came back)
            return ok ? d.rec : null;
          });
      }));
    };
    // The card pressed before anything is finished: the standard notes if they come within STD_WAIT ms, else what is written so far. Nothing to
    // show at all (the first step not yet written, no standard notes): the hold is let go, so the lesson is never left paused for nothing.
    var STD_WAIT = 3000;
    // QIS, standard notes not in yet but the lesson has them (its notesUrl and the stamp they must carry)
    P.stdWanted = function () {
      return !!(GD && GD.mode() === 'qis' && !this._std && this._sig && GD.notesUrl && GD.notesUrl());
    };
    // The standard notes are in and the shelf is not drawn from them yet (nothing drawn, or drawn from the student's own pages): draw it
    // from them, with no hand-over, and only when nothing is in flight (a hand-over lands on the pile it was started for)
    P.shelfUpgrade = function () {
      var saved = this.$ && this.$('.l5-saved'),
        nb = this._nb;
      if (!saved || saved.hidden || (nb && (!nb.rec || nb.rec.standard))) return; // not on screen; being drawn (P.fillShelf checks again after); already these
      if (this._handing || (this.ui && this.ui.dataset.handing === '1')) return;
      this.fillShelf(false);
    };
    P.notesSoon = function (show) {
      var self = this;
      // QIS: the lesson's shared notes are what opens, so a press with them not yet in waits for them (STD_WAIT) even after a solution is
      // finished; without a notesUrl there is nothing to wait for
      if (this._std || (this.anyDone() && !this.stdWanted())) {
        show();
        if (!this.notesRec()) this.unhold('notes');
        return;
      }
      Promise.race([
        this.stdData(),
        new Promise(function (ok) {
          setTimeout(ok, STD_WAIT);
        }),
      ]).then(function () {
        if (self.modal.hidden) return;
        show();
        if (!self.notesRec()) self.unhold('notes');
      });
    };
    P.stdRec = function () {
      var st = this._std;
      if (!st || (!st.shared && st.lang !== this.lang)) return null; // (QIS's is one record for both languages)
      var rec = JSON.parse(JSON.stringify(st.rec)); // the notebook paints and keeps what it is given: a copy each time
      if (this.ctx && this.ctx.noteExtra) Object.assign(rec, this.ctx.noteExtra);
      rec.qid = this.q.id; // the question open now: a copy of a question shares the master's lesson and notes file, whose record names the master
      rec.standard = true; // made before this student watched; outside QIS their own notes replace it once a solution is finished (P.notesRec)
      return rec;
    };
    P.notesRec = function () {
      var self = this,
        pages = [];
      if (!this.board) return null;
      // nothing finished yet: the standard notes, whole. In QIS always them when they are in (owner 2026-11-25: QIS Notes are the lesson's
      // shared notes, never pages of the student's own); without them (none published, or a stale stamp) the notes grow as he writes
      if (!this.anyDone() || (GD && GD.mode() === 'qis')) {
        var std = this.stdRec();
        if (std) return std;
      } // nothing finished yet: the standard notes, whole
      this.routeList().forEach(function (r) {
        // what they watched to its end, and the solution on the board now as far as it is written (ADR 0077: the notes are there from the start)
        var page =
          r.state === 'done' || (r === self.route && r.state === 'live')
            ? self.notePage(r.board, r === self.route ? self.S : r.S, r)
            : null;
        if (!page) return;
        Object.assign(page, {
          route: r.id,
          label: self.routeName(r),
          kind: r.way ? r.way.kind || 'shortcut' : 'main',
          about: r.way ? plainMath(self.waySub(r.way)) : '',
        });
        if (!r.way)
          Object.assign(page, self.notesDeep(r, page)); // the deeper explanations belong to the full solution's lines
        else {
          var wg = self.notesGlance(r.way);
          if (wg) page.glance = wg;
        } // a way's sheet has its own method line, formula and key point (ADR 0060); none written = the sheet as it always was
        page.whys = self.noteWhys(r, page);
        pages.push(page);
      });
      if (!pages.length) return null;
      var rec = {
        qid: this.q.id,
        subject: this.q.subject,
        chapter: this.q.chapter || '',
        topic: this.q.topic || '',
        title: this.lesson.title || '',
        lang: this.lang,
        question: this.notesQuestion(),
        glance: this.notesGlance(),
        pages: pages,
      };
      // what the host says a kept page must carry by itself (js/qis-host.js: packId, testId, its number n and exam, so a page from another
      // test can still name and link its question); app.js passes nothing, so the record is as it always was
      if (this.ctx && this.ctx.noteExtra) Object.assign(rec, this.ctx.noteExtra);
      return rec;
    };
    // Write on a spare hidden board, all in one go, so the lesson in play never sees the swap. fn(board, wrap) → the notes page's picture.
    P.onSpare = function (write) {
      var keep = { board: this.board, S: this.S, beat: this._beatN },
        page = null;
      if (!this._spare) this._spare = this.addBoard();
      var b = this._spare.board;
      b.clear();
      this.board = b;
      this.S = {
        y: Y0,
        lines: {},
        mol: null,
        cps: [],
        annos: [],
        rows: [],
        idx: 0,
        things: [],
        dlabels: [],
        tries: {},
      };
      try {
        write(b);
        page = this.notePage(b);
      } catch (e) {
        console.warn('notes page:', e);
      } finally {
        this.board = keep.board;
        this.S = keep.S;
        this._beatN = keep.beat;
      }
      return page;
    };
    P.spareLines = function (texts, even) {
      var self = this,
        shown = function (items) {
          items.filter(Boolean).forEach(function (it) {
            it.render(1);
          });
        };
      return this.onSpare(function () {
        var y = Y0;
        texts.forEach(function (t) {
          var w = self.wrapAt(boardText(t), X0, y, 1320, even);
          shown(w.paths);
          y = w.y;
        });
      });
    };
    // The question as the notes page shows it, so a page shared alone still makes sense: its words and pictures in order, then the options.
    P.notesQuestion = function () {
      var self = this,
        qd = this.lesson.question;
      if (!qd) return null;
      var blocks = LC.questionParts(qd.text);
      var markedAt = function (i) {
        var o = self.q.options[i];
        return !self.view && !!o && (self.q.markedOptions || []).indexOf(o.id) >= 0;
      };
      var opts = this.numeric()
        ? [Object.assign(this.spareLines([this.rightText()], true) || {}, { right: true, text: this.rightText() })]
        : (qd.options || []).map(function (o, i) {
            var part = LC.optionParts(o),
              clean = part.text;
            return Object.assign(self.spareLines(['(' + LETTER[i] + ')' + (clean ? ' ' + clean : '')], true) || {}, {
              right: !!(self.q.options[i] && self.q.options[i].isCorrect),
              mine: markedAt(i),
              text: '(' + LETTER[i] + ') ' + clean,
              imgs: part.imgs,
            });
          });
      return {
        blocks: blocks,
        opts: opts,
        attempt: this.notesAttempt(),
        answer: this.numeric() ? String(this.q.correctValue == null ? '' : this.q.correctValue) : undefined,
      };
    };
    // The card "at a glance" under the question (ADR 0047; owner-approved look 2026-11-11): what LC.glance derives from the lesson and the
    // question's data, nothing invented, plus the two pictures the page can't make itself: the key formula and the general result in the
    // board's own hand (a spare board, as the question is), so they read as the working does. The English lesson gives the words: the two
    // lessons share one skeleton, and the page is English in both languages (ADR 0039). The student's own line only for their own attempt,
    // never in the prototype's "view as" mode, and nothing when they never opened the question (LC.glance: mine null).
    P.notesGlance = function (way) {
      // `way`: this lesson's way whose sheet it is (its own glance/remember, from the English twin's way); none: the full solution's
      var en = this.lesson.englishTwin || this.lesson,
        g;
      if (way) {
        var at = LC.ways(this.lesson).indexOf(way),
          tw = LC.ways(en)[at] || way;
        if (at < 0 || !(tw.glance || tw.remember || tw.advice)) return null; // nothing written for this way: its sheet stays as it was
        en = { glance: tw.glance, remember: tw.remember, advice: tw.advice };
      }
      try {
        g = LC.glance(en, this.q);
      } catch (e) {
        console.warn('notes glance:', e);
        return null;
      }
      if (way) {
        g.mine = null;
        g.traps = [];
      } // the student's own slip is told once, on the full solution's sheet
      if (this.view) g.mine = null;
      var pic = function (pg) {
        return pg ? { svg: pg.svg, w: pg.w, h: pg.h } : null;
      };
      if (g.formula) g.formulaPic = pic(this.spareLines([g.formula]));
      if (g.general && g.general.board) g.generalPic = pic(this.spareLines([g.general.board]));
      g.answerText = this.rightText();
      return g;
    };
    // What this student answered and what is right, as the notes page says it: from their own attempt, nothing assumed
    P.notesAttempt = function () {
      var m = this.mine(),
        letters = m ? m.letters || (m.k >= 0 ? LETTER[m.k] : '') : '';
      return {
        numeric: this.numeric(),
        right: !!(m && m.right),
        answer: this.rightText(),
        mine: !m ? '' : this.numeric() ? m.text : '(' + letters + ')',
      };
    };
    // The page's words with the working, in two versions the student switches between (the owner, 2026-11-11): `full`, his whole
    // explanation of the step as notes (the default, "Full explanation"; `before`: the words of steps with nothing on the board, before
    // this one), and `text`, its one short reason ("Short notes"; LC.stepNote: the writer's `note`, else a reason cut out of his caption).
    // English in both languages (ADR 0039): read off the English twin of the step. `alt`: the line itself in plain words, for a screen
    // reader, a search and the PDF's text layer (the board is a picture there).
    P.noteWhys = function (r, page) {
      var S = r === this.route ? this.S : r.S,
        byId = {},
        rowsOf = {},
        keptIds = {},
        out = [];
      // the English twin of an item: the two lessons share one skeleton (ADR 0015), so the twin is found by walking them together
      var twins = new Map();
      (function pair(a, b) {
        if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return;
        twins.set(a, b);
        Object.keys(a).forEach(function (k) {
          pair(a[k], b[k]);
        });
      })(this.lesson, this.lesson.englishTwin || this.lesson);
      var saidIn = function (x) {
        var t = x && twins.get(x);
        return t && typeof t.say === 'string' && !LC.otherScript(t.say) ? t.say : '';
      };
      // A step's place on the page is its whole laid-out box (top to bottom), never one point in it: a line whose blank was filled is two
      // rows of ink, and words put at the box's middle landed between the line and its answer (Q76 rehearsal, 2026-11-10). drawPage keeps
      // every strip a box touches together, and every step is listed, with a reason or not, so a line with nothing to say still holds together.
      ((S && S.rows) || []).forEach(function (row) {
        if (row.id && row.box) {
          byId[row.id] = rt.WB.union(byId[row.id] || null, row.box);
          (rowsOf[row.id] = rowsOf[row.id] || []).push(row.box);
        }
        if (row.id && row.kept) keptIds[row.id] = 1; // a row of his hand under the step: its reason may already be there, in his writing
      });
      // the pictures beside the working: each state of each (page.pics), else the one the old page cut out (page.float)
      var b = r.board,
        picBoxes = (page.pics || [])
          .map(function (q) {
            return { x: q.x, y: q.y, w: q.w, h: q.h };
          })
          .concat(!page.pics && page.float ? [page.float] : []);
      var keyY = S && S.keyY,
        cps = (S && S.cps) || [],
        layers = b
          ? [
              [b.under, 0],
              [b.ink, 2],
              [b.over, 3],
            ]
          : []; // P.counts: under, notes, ink, over
      var atPic = function (cx, cy) {
        return picBoxes.some(function (z) {
          return cx >= z.x - 34 && cx <= z.x + z.w + 34 && cy >= z.y - 34 && cy <= z.y + z.h + 34;
        });
      };
      var inkOf = function (i) {
        // the boxes of what step i drew, in the order it drew them (the page's own copy of each element)
        var cp = cps[i],
          nx = cps[i + 1],
          box = [];
        if (!cp || !cp.n) return box;
        layers.forEach(function (lg) {
          var kids = lg[0].childNodes,
            to = Math.min(kids.length, nx && nx.n ? nx.n[lg[1]] : kids.length);
          for (var j = cp.n[lg[1]]; j < to; j++) {
            var e = kids[j],
              bb;
            if (!e || !e.getBBox || e.getAttribute('data-nb') === 'skip' || e.hasAttribute('data-nb-case')) continue;
            bb = e.getBBox();
            if (!(bb.width > 0 || bb.height > 0) || (keyY != null && bb.y >= keyY)) continue;
            var cx = bb.x + bb.width / 2 - page.x0,
              cy = bb.y + bb.height / 2 - page.y0;
            if (atPic(cx, cy)) continue;
            box.push({ x: bb.x, y: bb.y, w: bb.width, h: bb.height });
          }
        });
        return box;
      };
      // WHERE a step is on the page: its own line, not everything it touched. One step can draw in places far apart (a new line at the foot
      // of the board and a mark beside an older line 1,400 units up), and the union of those was one box a thousand units tall that took in
      // every strip between: the page glued 26 strips into a single group and printed twelve steps' words after it (Q83, round 3). The
      // pieces are gathered into vertical clusters (a line with its answer and the notes kept under it are one cluster); the step sits in the
      // one its own row is in, else the first thing it drew. The other clusters are marks on other lines, and stay where those lines are.
      var anchor = function (rects, rows) {
        var list = rects
            .map(function (b2, k) {
              return { b: b2, own: rows.indexOf(b2) >= 0, k: k };
            })
            .sort(function (a, c) {
              return a.b.y - c.b.y;
            }),
          cl = [];
        list.forEach(function (it) {
          var c0 = cl[cl.length - 1];
          if (c0 && it.b.y <= c0.y1 + 40) {
            c0.y1 = Math.max(c0.y1, it.b.y + it.b.h);
            c0.items.push(it);
          } else cl.push({ y1: it.b.y + it.b.h, items: [it] });
        });
        var pick =
          cl.filter(function (c0) {
            return c0.items.some(function (it) {
              return it.own;
            });
          })[0] ||
          cl.reduce(function (m, c0) {
            var k = Math.min.apply(
              null,
              c0.items.map(function (it) {
                return it.k;
              }),
            );
            return !m || k < m.k ? { c: c0, k: k } : m;
          }, null);
        var cu = pick && pick.items ? pick : pick && pick.c;
        return cu
          ? cu.items.reduce(function (u, it) {
              return rt.WB.union(u, it.b);
            }, null)
          : null;
      };
      var inPic = function (bx) {
        return !!bx && atPic(bx.x + bx.w / 2 - page.x0, bx.y + bx.h / 2 - page.y0);
      };
      // His full explanation of a step, for the page's default "Full explanation" (the owner, 2026-11-11: keep the narration, written as
      // notes): LC.explainNote (the lesson's own `explain`, else his words rewritten as notes by guides/language.json notes.explain), for
      // every kind of step; LC.fullNote (his caption without the spoken filler) only if that is missing. An ask's words are his right-answer line without its "Yes," and without the answer said again.
      var seen = {},
        names = LC.mathsNames(this.lesson),
        waiting = [],
        spoken = LC.spokenNames ? LC.spokenNames(this.lesson) : []; // spoken: "mu g" in a written note is the board's \mu_g
      var explain = function (it, tw) {
        var t = '';
        try {
          if (LC.explainNote)
            t = LC.explainNote(tw, { said: saidIn(it), saidRight: saidIn(it.right), names: spoken }); // every kind of step: write, ask, say, point
          else if (it.type === 'ask' && it.right) {
            var cut = LC.splitVerdict(saidIn(it.right) || it.right.say, (tw.right || it.right).caption);
            t = LC.fullNote(
              LC.noteAnswer(
                LC.noteText(cut.caption || (tw.right || it.right).caption, saidIn(it.right) ? cut.say : ''),
                (tw.choices || it.choices || [])[it.answer],
                names,
              ),
              String(tw.board || '').replace('…', (tw.choices || it.choices || [])[it.answer] || ''),
            );
          } else if (it.type === 'write' || it.type === 'say' || it.type === 'point')
            t = LC.fullNote(LC.noteText(tw.caption || it.caption, saidIn(it)), tw.board || '');
        } catch (e) {
          t = '';
        }
        t = String(t || '').trim();
        if (!t || LC.otherScript(t) || seen[t]) return '';
        seen[t] = 1;
        return t;
      };
      (r.items || []).forEach(function (it, i) {
        var rows = (it.id && rowsOf[it.id]) || [],
          row = it.id && byId[it.id],
          ink = inkOf(i),
          own = rows.filter(function (b2) {
            return !inPic(b2);
          });
        var box = ink.length || own.length ? anchor(ink.concat(own), own) : row; // a step with nothing outside the picture keeps its box in it
        // the pictures that BEGIN with this step (page.pics[].step): a step that only draws one is placed where the picture is, so its
        // words and the picture come in at the step's place in the lesson
        var begins = (page.pics || [])
          .map(function (q, k) {
            return q.step === i ? k : -1;
          })
          .filter(function (k) {
            return k >= 0;
          });
        if (!box && begins.length) {
          var q0 = page.pics[begins[0]];
          box = { x: q0.x + page.x0, y: q0.y + page.y0, w: q0.w, h: q0.h };
        }
        var tw = twins.get(it) || it,
          full = explain(it, tw),
          text = '',
          alt = '';
        // a spoken line, a pointer: nothing of it is on the board, so its words go before the next step's (in the lesson's order)
        if (!box) {
          if (full) waiting.push(full);
          return;
        }
        if (it.type === 'write' || it.type === 'ask') {
          try {
            text = LC.stepNote(tw, {
              said: saidIn(it),
              saidRight: saidIn(it.right),
              kept: !!keptIds[it.id],
              names: spoken,
            });
          } catch (e) {
            text = '';
          }
          if (LC.otherScript(text)) text = '';
          alt = String(tw.board || '').replace('…', (tw.choices || it.choices || [])[it.answer] || '');
        }
        out.push({
          id: it.id || '',
          top: box.y - page.y0,
          bottom: box.y + box.h - page.y0,
          x0: box.x - page.x0,
          x1: box.x + box.w - page.x0,
          y: box.y + box.h / 2 - page.y0,
          text: text,
          full: full,
          before: waiting.join(' '),
          alt: alt,
          pic: begins.length ? begins : undefined,
          step: i,
        });
        waiting = [];
      });
      if (waiting.length) out.push({ text: '', full: '', before: waiting.join(' '), alt: '' }); // words after the last step: after it
      return out;
    };
    P.notesDeep = function (r, page) {
      var self = this,
        S = r === this.route ? this.S : r.S,
        out = [],
        anchors = [];
      Object.keys(this._dived || {}).forEach(function (id) {
        var side = self.sideById(id);
        if (!side) return;
        var pg = self.spareLines(
          (side.steps || [])
            .map(function (st) {
              return st.board;
            })
            .filter(Boolean),
        );
        if (!pg) return;
        var host = S && S.lines && S.lines[self.sideHost(side)],
          n = out.length + 1;
        out.push({ n: n, label: self.sideLabel(side), svg: pg.svg, w: pg.w, h: pg.h });
        if (host && host.box)
          anchors.push({ n: n, x: host.box.x + host.box.w + 26 - page.x0, y: host.box.y + host.box.h / 2 - page.y0 });
      });
      return { deep: out, anchors: anchors };
    };
    // The board as a stand-alone SVG in paper colours: the working, the diagram and the takeaway (the under, ink and
    // over layers), cropped to what is written. Colours are the light board's (css/lesson5.css), whatever the theme.
    var PAPER =
      'svg{--wb-ink:#1f3a7a;--wb-good:#15803d;--wb-bad:#c62839;--wb-accent:#e2570c;--wb-muted:#6a7796;--wb-hl:rgba(255,210,0,.5)}.wb-under{mix-blend-mode:multiply}';
    // Where the board can be cut into pages: the bands of ink with clear space between them, measured, never by line count. A picture beside
    // the working (a molecule, a diagram) is kept whole and whole lines beside it stay lines. The key points are told apart, for the first page.
    P.noteStrips = function (b, S, vb, picOf) {
      // picOf(element): true for a piece of a picture the page draws separately (P.notePics). Without it, the board's last picture zone.
      var zones = picOf
        ? []
        : S
          ? [S.molBox, S.diag && S.diag.box, S.zone && S.zone.box].filter(function (z) {
              return z && z.w && z.x - vb[0] > vb[2] * 0.42;
            })
          : [];
      var inZone = function (cx, cy, e) {
        return picOf
          ? picOf(e)
          : zones.some(function (z) {
              return cx >= z.x - 34 && cx <= z.x + z.w + 34 && cy >= z.y - 34 && cy <= z.y + z.h + 34;
            });
      };
      var bands = [],
        float = null;
      [b.under, b.ink, b.over].forEach(function (g) {
        [].forEach.call(g.childNodes, function (e) {
          if (!e.getBBox || e.getAttribute('data-nb') === 'skip' || e.hasAttribute('data-nb-case')) return;
          var bb = e.getBBox();
          if (!(bb.width > 0 || bb.height > 0)) return;
          if (inZone(bb.x + bb.width / 2, bb.y + bb.height / 2, e))
            float = rt.WB.union(float, { x: bb.x, y: bb.y, w: bb.width, h: bb.height });
          else bands.push({ y0: bb.y, y1: bb.y + bb.height, x: bb.x, x1: bb.x + bb.width });
        });
      });
      bands.sort(function (a, c) {
        return a.y0 - c.y0;
      });
      var out = [];
      bands.forEach(function (d) {
        var last = out[out.length - 1];
        if (last && d.y0 <= last.y1 + 1) {
          last.y1 = Math.max(last.y1, d.y1);
          last.x = Math.min(last.x, d.x);
          last.x1 = Math.max(last.x1, d.x1);
        } else out.push({ y0: d.y0, y1: d.y1, x: d.x, x1: d.x1 });
      });
      var left = out.reduce(function (m, t) {
          return Math.min(m, t.x);
        }, Infinity),
        keyY = S && S.keyY;
      // The key points' own heading is what is above their first line: the page names them in print instead (drawPage), so it is marked
      var keyTop =
        keyY == null
          ? null
          : ((S && S.rows) || []).reduce(function (m, row) {
              return row.box && row.box.y >= keyY ? Math.min(m, row.box.y) : m;
            }, Infinity);
      return {
        // x1: how far right a strip's ink reaches, so the page knows whether it fits beside a picture
        strips: out.map(function (t) {
          var key = keyY != null && t.y0 >= keyY;
          return {
            y0: t.y0 - vb[1],
            y1: t.y1 - vb[1],
            x1: t.x1 - vb[0],
            indent: t.x > left + 12,
            key: key,
            head: key && keyTop < Infinity && t.y1 < keyTop,
          };
        }),
        float: !picOf && float ? { x: float.x - vb[0], y: float.y - vb[1], w: float.w, h: float.h } : null,
      };
    };
    // THE PICTURES (round 3, 2026-11-11): the page used to cut one picture out of the board as it ENDED and put it where he first talks
    // about it: Q77's E arrows two pages before they are drawn, two diagrams in one box printed as one jumble (Q83), a bracket for a step not
    // yet made (Q85). The rule now: a picture is shown AS IT STANDS where it is used. Every diagram or molecule he drew on this board (the
    // zones in `S.cps`, the board remembers each as it begins), and every time he came back to add to one after working on other lines
    // (a new STATE), is its own picture, with only what was drawn on it by then, placed beside the first line that uses it. A diagram's
    // elements are told from the working by where they sit and when they were drawn (the checkpoint's counts), so two diagrams in one box,
    // or one diagram that grows, never mix. Returns [{ x, y, w, h, svg, step, zone, n }] (x, y: page units, as `strips`), and `owns(el)`.
    // HIS HELPERS (owner 2026-11-13: "whatever state of the diagram is used anywhere in the lesson to explain anything should be in the
    // notes too"): a part a later part REPLACES (Q79's strip and its u arrow, made a ring) is hidden, not removed (drawPart), and a hidden
    // element has no box, so the page never saw it; his hand's helper sketch (`do: sketch`, the fold arrow) lives in his fading layer and
    // is gone by the end (handMove keeps a copy in S.helpers). Each element now has a life [at, gone): a replaced part until the step that
    // replaced it, a helper until its own step ends, the last of a walk through cases (data-nb-case) only in its own step (the final
    // picture still leaves it out, drawPart). A state ends where something it shows goes, so the state that uses a helper is its own
    // picture, beside the first line of it, and the picture after it is drawn without it. Lessons with none of these draw as before.
    P.notePics = function (b, S, r, vb) {
      var cps = (S && S.cps) || [],
        layers = [
          [b.under, 0],
          [b.ink, 2],
          [b.over, 3],
        ],
        zones = [],
        seen = {},
        NSV = 'http://www.w3.org/2000/svg';
      cps.forEach(function (cp) {
        var z = cp && cp.zone;
        if (z && z.box && z.box.w && z.from != null && !seen[z.from]) {
          seen[z.from] = 1;
          zones.push({ from: z.from, box: z.box });
        }
      });
      var zf = S && S.zone;
      if (zf && zf.box && zf.box.w && zf.from != null && !seen[zf.from]) zones.push({ from: zf.from, box: zf.box });
      zones = zones
        .filter(function (z) {
          return z.box.x - vb[0] > vb[2] * 0.42;
        })
        .sort(function (a, c) {
          return a.from - c.from;
        });
      if (!zones.length || !cps.length) return null;
      zones.forEach(function (z, k) {
        z.end = k + 1 < zones.length ? zones[k + 1].from : Infinity;
      });
      // the step an element was drawn in: the last checkpoint that began before it
      var birth = function (li, j) {
        var at = -1;
        for (var i = 0; i < cps.length; i++) {
          if (cps[i] && cps[i].n && cps[i].n[li] <= j) at = i;
          else if (cps[i] && cps[i].n) break;
        }
        return at;
      };
      var replacedAt = new Map(); // a hidden part -> the step that replaced it
      ((S && S.replaced) || []).forEach(function (rp) {
        (rp.nodes || []).forEach(function (e) {
          if (e && e.style && e.style.display === 'none') replacedAt.set(e, rp.idx);
        });
      });
      var owner = new Map(),
        recOf = new Map(),
        working = {},
        all = [];
      layers.forEach(function (lg) {
        [].forEach.call(lg[0].childNodes, function (e, j) {
          if (!e.getBBox || e.getAttribute('data-nb') === 'skip') return;
          var hid = replacedAt.has(e),
            bb;
          if (hid) {
            e.style.display = '';
            bb = e.getBBox();
            e.style.display = 'none';
          } // measured as it stood (no frame is painted in between)
          else bb = e.getBBox();
          if (!(bb.width > 0 || bb.height > 0)) return;
          var at = birth(lg[1], j),
            cx = bb.x + bb.width / 2,
            cy = bb.y + bb.height / 2,
            own = null,
            cas = e.hasAttribute('data-nb-case');
          zones.forEach(function (z) {
            if (
              at >= z.from &&
              at < z.end &&
              cx >= z.box.x - 34 &&
              cx <= z.box.x + z.box.w + 34 &&
              cy >= z.box.y - 34 &&
              cy <= z.box.y + z.box.h + 34
            )
              own = z;
          });
          if ((hid || cas) && !own) return; // not a piece of a picture: the working's page never showed it
          var rec = {
            e: e,
            at: at,
            gone: hid ? replacedAt.get(e) : cas ? at + 1 : Infinity,
            hid: hid,
            bb: { x: bb.x, y: bb.y, w: bb.width, h: bb.height },
            z: own,
          };
          all.push(rec);
          recOf.set(e, rec);
          if (own) owner.set(e, own);
          else working[at] = 1;
        });
      });
      // A part that went is a state of its own only if a line of working was done while it stood (the strip, used by four lines). One
      // replaced at once by the next with nothing between is a walk through cases (Q81: the Cl on each kind of H, five spoken lines in a
      // row): those lines read as one on the page, so five pictures would stack before one group and only the last would show, as if
      // it were the answer (the owner's 2026-11-11 rule): left out as before.
      all = all.filter(function (x) {
        if (x.gone === Infinity || !x.z) return true;
        for (var w = x.at; w < x.gone; w++) if (working[w]) return true;
        return false;
      });
      // his helper sketches, each on the picture that was on the board when he drew it
      ((S && S.helpers) || []).forEach(function (hp) {
        var z = zones.filter(function (z0) {
          return z0.from === hp.from;
        })[0];
        if (z && hp.idx >= 0) all.push({ node: hp.node, hand: true, at: hp.idx, gone: hp.idx + 1, bb: hp.bb, z: z });
      });
      var pics = [];
      zones.forEach(function (z, zi) {
        var mine = all.filter(function (x) {
          return x.z === z;
        });
        if (!mine.length) return;
        var draws = mine
          .map(function (x) {
            return x.at;
          })
          .filter(function (v, i, a) {
            return a.indexOf(v) === i;
          })
          .sort(function (a, c) {
            return a - c;
          });
        // What a state shows: what stands at its last step, and every helper sketch drawn within it at its fullest. Helpers of steps the
        // page reads as one (a spoken line, then the line it leads to, no working between: Q79's right angle at "square to p" and the
        // triangle of the next line) are one picture with both; two separate pictures before the same lines would keep only the later.
        var alive = function (stt) {
          return mine.filter(function (x) {
            return x.hand ? x.at >= stt.step && x.at <= stt.upto : x.at <= stt.upto && stt.upto < x.gone;
          });
        };
        // a new state: he did other work between two draws on this picture, or a part the last state shows was replaced by the next draw
        // (shown together, a strip and the ring that replaced it would be a picture never on the board)
        var states = [];
        draws.forEach(function (d) {
          var last = states[states.length - 1],
            gap = false;
          for (var w = last ? last.upto + 1 : d; w < d; w++) if (working[w]) gap = true;
          var goes =
            last &&
            mine.some(function (x) {
              return !x.hand && x.at <= last.upto && last.upto < x.gone && x.gone <= d;
            });
          if (last && !gap && !goes) last.upto = d;
          else states.push({ step: d, upto: d });
        });
        // the kept parts' box, as before; a state that shows a helper reaching past it is drawn large enough for it
        var base = mine.reduce(function (u, x) {
            return x.gone === Infinity ? rt.WB.union(u, x.bb) : u;
          }, null),
          pad = 8,
          prev = null,
          n = 0;
        states.forEach(function (stt) {
          stt.live = alive(stt);
        });
        // A state cut short only because a part went, that shows nothing the picture before it or after it doesn't (Q79: the z axis
        // drawn while the strip was still up, then the strip made a ring), would be a third near-copy: left out, the page stays compact.
        states = states.filter(function (stt, k) {
          var nx = states[k + 1],
            pv = states[k - 1];
          if (
            !nx ||
            !mine.some(function (x) {
              return !x.hand && x.at <= stt.upto && stt.upto < x.gone && x.gone <= nx.step;
            })
          )
            return true;
          return !stt.live.every(function (x) {
            return (pv && pv.live.indexOf(x) >= 0) || nx.live.indexOf(x) >= 0;
          });
        });
        states.forEach(function (stt) {
          var live = stt.live,
            key = live
              .map(function (x) {
                return all.indexOf(x);
              })
              .join(',');
          if (!live.length || key === prev) return; // nothing differs from the picture just before: no second copy
          prev = key;
          var box =
            live.reduce(function (u, x) {
              return x.gone === Infinity ? u : rt.WB.union(u, x.bb);
            }, base) ||
            live.reduce(function (u, x) {
              return rt.WB.union(u, x.bb);
            }, null);
          var X = box.x - pad,
            Y = box.y - pad,
            Wd = box.w + 2 * pad,
            Ht = box.h + 2 * pad;
          var svg = document.createElementNS(NSV, 'svg'),
            stl = document.createElementNS(NSV, 'style');
          svg.setAttribute('xmlns', NSV);
          svg.setAttribute(
            'viewBox',
            [X, Y, Wd, Ht]
              .map(function (v) {
                return Math.round(v);
              })
              .join(' '),
          );
          svg.setAttribute('width', Math.round(Wd));
          svg.setAttribute('height', Math.round(Ht));
          stl.textContent = PAPER;
          svg.appendChild(stl);
          layers.forEach(function (lg) {
            var c = lg[0].cloneNode(false);
            [].forEach.call(lg[0].childNodes, function (e) {
              var o = owner.get(e),
                x = recOf.get(e);
              if (o === z && x && live.indexOf(x) >= 0) {
                var k = e.cloneNode(true);
                if (x.hid) k.style.display = '';
                c.appendChild(k);
              } else if (
                !x &&
                e.nodeType === 1 &&
                !/^(?:g|path|text|rect|circle|ellipse|line|polyline|polygon|image|use)$/i.test(e.tagName)
              )
                c.appendChild(e.cloneNode(true)); // a mask or a definition they refer to
            });
            svg.appendChild(c);
          });
          var hands = live.filter(function (x) {
            return x.hand;
          });
          if (hands.length) {
            var hg = document.createElementNS(NSV, 'g');
            hands.forEach(function (x) {
              hg.appendChild(x.node.cloneNode(true));
            });
            svg.appendChild(hg);
          } // his hand's ink, over the picture as on the board
          pics.push({
            x: X + pad - vb[0],
            y: Y + pad - vb[1],
            w: box.w,
            h: box.h,
            svg: new XMLSerializer().serializeToString(svg),
            step: stt.step,
            upto: stt.upto,
            zone: zi,
            n: n++,
            helper:
              live.some(function (x) {
                return x.gone !== Infinity;
              }) || undefined,
          });
        });
      });
      return pics.length
        ? {
            pics: pics,
            owns: function (e) {
              return owner.has(e);
            },
          }
        : null;
    };
    // His asides: the boxes of his kept rows (S.rows, kept) under a line of working (the sidecar's `lines`, never a pointer's givens), in the
    // board's default blue (a row he gave a tone of its own keeps it)
    // board's default blue (a row he gave a tone of its own keeps it); and the givens, his kept rows on a pointer at the question
    P.reasonRows = function (state) {
      var self = this,
        out = { asides: [], givens: [] };
      ((state && state.rows) || []).forEach(function (row) {
        if (!row.kept || !row.box) return;
        var keep = ((row.id && self.hz(row.id)) || []).filter(function (h) {
          return h.keep && h.text;
        });
        if (!keep.length) out.givens.push(row.box);
        else if (
          keep.every(function (h) {
            return !h.tone || h.tone === 'blue';
          })
        )
          out.asides.push(row.box);
      });
      return out;
    };
    // a piece of the page's copy of the board in another colour than the board's blue (every attribute that names the colour)
    function recolour(e, to) {
      if (!e || e.nodeType !== 1) return;
      [e].concat([].slice.call(e.querySelectorAll('*'))).forEach(function (x) {
        [].slice.call(x.attributes).forEach(function (a) {
          if (a.value.indexOf('--wb-blue') >= 0) x.setAttribute(a.name, a.value.replace(/--wb-blue/g, to));
        });
      });
    }
    P.notePage = function (board, state, route) {
      // route: the solution this board is of (its items), for the pictures as they stood step by step (P.notePics)
      var b = board || this.board,
        box = null,
        NSV = 'http://www.w3.org/2000/svg';
      [b.under, b.ink, b.over].forEach(function (g) {
        [].forEach.call(g.childNodes, function (e) {
          if (!e.getBBox || e.getAttribute('data-nb') === 'skip' || e.hasAttribute('data-nb-case')) return;
          var bb = e.getBBox();
          if (bb.width > 0 || bb.height > 0) box = rt.WB.union(box, { x: bb.x, y: bb.y, w: bb.width, h: bb.height });
        });
      });
      if (!box) return null;
      var pad = 24,
        vb = [box.x - pad, box.y - pad, box.w + 2 * pad, box.h + 2 * pad].map(function (v) {
          return Math.round(v);
        });
      var svg = document.createElementNS(NSV, 'svg'),
        st = document.createElementNS(NSV, 'style');
      svg.setAttribute('xmlns', NSV);
      svg.setAttribute('viewBox', vb.join(' '));
      svg.setAttribute('width', vb[2]);
      svg.setAttribute('height', vb[3]);
      st.textContent = PAPER;
      svg.appendChild(st);
      // Colour with one meaning on the page (owner-approved look, 2026-11-11): blue is what the question gives. His kept rows are all blue on
      // the board, the givens he reads off the question ("Given: μg = √2", kept on a pointer at the question) and his asides under a line of
      // working (a reason, "∵ ray ∥ base", or a step the line skips). On the page an aside takes the reasons' grey, as the typed reasons have;
      // a given stays blue.
      // The givens get the page's own "from the question" colour (--wb-given), so a diagram's blue part (K₁ beside K₂) never reads as given.
      var picked = state && state.cps && state.cps.length ? this.notePics(b, state, route, vb) : null; // the working's own copy of the board leaves the pictures out
      var rows = this.reasonRows(state),
        inBox = function (e, list) {
          if (!list.length || !e.getBBox) return false;
          var bb = e.getBBox(),
            cx = bb.x + bb.width / 2,
            cy = bb.y + bb.height / 2;
          return list.some(function (r) {
            return cx >= r.x - 2 && cx <= r.x + r.w + 2 && cy >= r.y - 2 && cy <= r.y + r.h + 2;
          });
        };
      [b.under, b.ink, b.over].forEach(function (g) {
        var c = g.cloneNode(true);
        [].forEach.call(g.childNodes, function (e, i) {
          if (inBox(e, rows.asides)) recolour(c.childNodes[i], '--wb-muted');
          else if (inBox(e, rows.givens)) recolour(c.childNodes[i], '--wb-given');
        });
        if (picked)
          [].slice.call(g.childNodes).forEach(function (e, i) {
            if (picked.owns(e)) c.childNodes[i].setAttribute('data-nb-pic', '1');
          });
        [].forEach.call(c.querySelectorAll('[data-nb-pic]'), function (e) {
          e.remove();
        });
        c.querySelectorAll('[data-nb="skip"],[data-nb-case]').forEach(function (e) {
          e.remove();
        }); // controls, and the last of a walk through cases (drawPart)
        svg.appendChild(c);
      });
      var pg = Object.assign(
        { svg: new XMLSerializer().serializeToString(svg), w: vb[2], h: vb[3], x0: vb[0], y0: vb[1] },
        state ? this.noteStrips(b, state, vb, picked && picked.owns) : {},
      );
      if (picked) pg.pics = picked.pics; // each state of each picture, its own drawing (none: the old page, its picture cut out of `svg`)
      return pg;
    };

    // After the lesson: a 2-second self-check ("how sure are you now?"), remembered per question (what
    // personalisation and revision can use later), and what to offer next depends on it.
    var CONF_KEY = 'gs-conf:';
    P.afterLesson = function () {
      var self = this;
      this.endCard(
        [
          {
            cls: 'conf',
            icon: 'check',
            label: T('player', 'confGot'),
            fn: function () {
              self.confidence('got');
            },
          },
          {
            cls: 'conf',
            label: T('player', 'confMostly'),
            fn: function () {
              self.confidence('mostly');
            },
          },
          {
            cls: 'conf low',
            icon: 'help',
            label: T('player', 'confUnsure'),
            fn: function () {
              self.confidence('unsure');
            },
          },
        ],
        T('player', 'confTitle'),
        T('player', 'confSub'),
      );
    };
    P.confidence = function (level) {
      var self = this,
        f = this.nextWay(),
        acts = [];
      store(CONF_KEY + this.q.id, level + '|' + Date.now());
      if (this.ctx && this.ctx.onConfidence) this.ctx.onConfidence(level);
      if (level === 'unsure') {
        // straight to the step that's still unclear, with everything that helps
        acts.push({
          cls: 'go',
          icon: 'hand',
          label: T('player', 'stepsAgain'),
          fn: function () {
            self.raiseHand();
          },
        });
        acts.push({
          icon: 'restart',
          label: T('player', 'onceMore'),
          fn: function () {
            self.start();
          },
        });
        return this.endCard(acts, T('player', 'unsureTitle'), T('player', 'unsureSub'));
      }
      if (f)
        acts.push({
          cls: 'fast',
          icon: wayLook(f.way).icon,
          label: T('ways', 'show', { label: this.routeName(f) }),
          fn: function () {
            self.switchRoute(f);
          },
        });
      if (this.ctx && this.ctx.onSimilar && (!this.ctx.canSimilar || this.ctx.canSimilar()))
        acts.push({
          cls: acts.length ? '' : 'go',
          icon: 'similar',
          label: T('player', 'similar'),
          fn: function () {
            self.close();
            self.ctx.onSimilar();
          },
        });
      if (!acts.length) return this.endCard([], T('player', level === 'got' ? 'gotEnd' : 'mostlyEnd'), '');
      this.endCard(
        acts,
        T('player', level === 'got' ? 'gotNext' : 'mostlyNext'),
        f ? plainMath(this.waySub(f.way)) : '',
      );
    };
    // ---------- the solutions (ADR 0024, 0032): the full one and each other way, every one on its own clean board ----------
    // A route is one solution: what it says (`items`), its own board and everything written on it (`S`), and how far it
    // got (`state`: new, live, done). this.board, this.S and this.svg always mean the route on screen, so all the lesson
    // code (lines, marks, "explain again", help) works the same on any of them. Leaving a route stops it at its line; coming
    // back finds its board as it was and he picks up from that line's first word, as after a help detour (ADR 0013).
    P.ways = function () {
      var list = LC.ways(this.lesson);
      list.forEach(function (w) {
        if (!w.label || w.autoLabel) {
          w.label = T('board', wayLook(w).board);
          w.autoLabel = true;
        }
      }); // a way with no English name yet says what kind it is (P.waySub shows no second line for it)
      return LC.orderWays(list, this.branchKind() === 'correct');
    };
    // A mistake line's sidecar entry (QIS fix #8, owner 2026-11-21): on an other way its own entry first, keyed "<way>:<option>" as the
    // validator names the way ("faster:<id>", "faster.also[0]:<id>"), so a way's slip has its own line, note and strike; else the option's
    // entry as before (a lesson without way keys plays exactly as it did).
    P.mistakeSpec = function (when) {
      var M = this.extra.mistakes || {},
        r = this.route,
        k = r && r.way && /^way\d+$/.test(r.id || '') ? +r.id.slice(3) : null;
      var path = k == null ? null : k === 0 ? 'faster' : 'faster.also[' + (k - 1) + ']';
      return (path && M[path + ':' + when]) || M[when] || null;
    };
    P.routeList = function () {
      if (this._routesOf === this.lesson) return this._routes;
      var old = this._routes || [],
        list = [old[0] || { id: 'main', way: null, svg: this.svg, board: this.board, state: 'new', dir: 0 }];
      list[0].items = this.lesson.scenes[0].items;
      this.ways().forEach(function (w, i) {
        // a language change keeps the boards: the same way, the other language's words
        var r = old[i + 1] || { id: 'way' + i, svg: null, board: null, state: 'new', dir: i + 1 };
        r.way = w;
        r.items = w.items;
        list.push(r);
      });
      this._routes = list;
      this._routesOf = this.lesson;
      this.route = this.route || list[0];
      return list;
    };
    P.nextWay = function () {
      // the next way not yet watched, in this student's order
      return (
        this.routeList().filter(function (r) {
          return r.way && r.state !== 'done';
        })[0] || null
      );
    };
    P.anyDone = function () {
      return this.routeList().some(function (r) {
        return r.state === 'done';
      });
    };
    var WAY_LOOK = {
      eliminate: { icon: 'eliminate', sub: 'subEliminate', board: 'wayEliminate' },
      different: { icon: 'bulb', sub: 'subDifferent', board: 'wayDifferent' },
      shortcut: { icon: 'zap', sub: 'subShortcut', board: 'wayShortcut' },
    };
    function wayLook(w) {
      return WAY_LOOK[w && w.kind] || WAY_LOOK.shortcut;
    }
    // A way's second line. It said what a way is like ("Same answer, fewer steps"), which no lesson can promise: an alternate is not always
    // shorter (owner 2026-11-22, ADR 0077). Now its own label from the lesson ("The half-life way"), the name being "Alternate Solution".
    P.waySub = function (w) {
      return w && !w.autoLabel ? String(w.label || '') : '';
    };
    // What a solution is called on every control: "Standard Solution", or "Alternate Solution" (numbered when a lesson has several) (ADR 0077)
    P.routeName = function (r) {
      if (!r || !r.way) return T('ways', 'full');
      var list = this.routeList(),
        i = list.indexOf(r);
      return list.length > 2 && i > 0 ? T('ways', 'altN', { n: i }) : T('ways', 'alt');
    };
    P.routeSteps = function (r) {
      // a "step" is what the student sees as one: a board line, a question, or a spoken line that draws
      var extra = this.extra,
        isStep = function (it) {
          return it.type === 'write' || it.type === 'ask' || LC.sayDraws(it, extra);
        },
        n = r.items.filter(isStep).length;
      var live = r === this.route ? this.S : r.S,
        k = live && r.state === 'live' ? r.items.slice(0, live.idx + 1).filter(isStep).length : 0;
      return { n: n, k: Math.max(r.state === 'live' ? 1 : 0, Math.min(n, k)) };
    };
    P.makeBoard = function (svg) {
      var self = this,
        b = new rt.WB.Board(svg, { font: this._font, clock: this.clock, tools: false }),
        keep = this.svg;
      this.inkWatch(b); // the board is never dimmed while ink moves (P.showFocus)
      this.sizeWatch(b); // the smallest writing in a frame, for frames the camera widens (P.pinPlace)
      b.onView = function () {
        if (self.board === b) {
          self.pill();
          self.placeChip();
          self.placeSpots();
        }
      };
      this.svg = svg;
      this.bindPointer();
      this.svg = keep;
      return b;
    };
    P.addBoard = function () {
      // another board, the same size, hidden until shown
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'l5-board');
      svg.setAttribute('data-off', '1');
      this.svg.parentNode.insertBefore(svg, this.svg.nextSibling);
      return { svg: svg, board: this.makeBoard(svg) };
    };
    // Stop what is on screen; its board stays as it is, ready to come back to
    P.leaveRoute = function () {
      var cur = this.route;
      if (!cur || !cur.board) return;
      this.rvEnd(false);
      this.ffStop(!!this._ffWant);
      this.stopSayStep();
      ++this.run;
      if (this.audio) this.audio.pause();
      this.clock.paused = false; // the stopped run lets go at its next step
      this.trayShow(null);
      this.endTap(true);
      this.closeMenu(false);
      this.closeCoach(false);
      this.focus(null);
      this.hideChip();
      this.ciClose('gone', true);
      this._asking = null;
      this.sayText('');
    };
    // Put a route's board on screen: like turning to another page, the old one leaves as the new one comes in
    P.showRoute = function (r) {
      var cur = this.route;
      if (!r.board) {
        var nb = this.addBoard();
        r.svg = nb.svg;
        r.board = nb.board;
        r.board.aspect = this.board.aspect;
      }
      if (cur && cur !== r) {
        cur.S = this.S;
        cur.view = this.teacherView;
        cur.last = this._last;
      }
      if (cur === r && this.board === r.board) return;
      var from = cur && cur.svg,
        dir = cur && r.dir < cur.dir ? -1 : 1,
        self = this;
      this.route = r;
      this.svg = r.svg;
      this.board = r.board;
      this.S = r.S || null;
      this.teacherView = r.view || null;
      this._last = r.last || null;
      this.syncAnswer();
      this.syncRaise();
      r.svg.removeAttribute('data-off');
      this.fitShape(true);
      var calm = rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (from && from !== r.svg && !calm && r.svg.animate) {
        var how = { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' };
        r.svg.animate(
          [
            { opacity: 0, transform: 'translateX(' + 36 * dir + 'px)' },
            { opacity: 1, transform: 'none' },
          ],
          how,
        );
        from.animate(
          [
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: 'translateX(' + -28 * dir + 'px)' },
          ],
          how,
        ).onfinish = function () {
          if (self.svg !== from) from.setAttribute('data-off', '1');
        };
      } else if (from && from !== r.svg) from.setAttribute('data-off', '1');
      this._listed = {};
      if (this.S) this.listPaths();
      this.paintRoutes();
    };
    // The student asked for another solution (a tab, the launch card, the card after a solution)
    P.switchRoute = function (r) {
      if (!r || (r === this.route && r.state !== 'new')) return;
      if (this._dc || this._intro) return this.toast(T('ways', 'busy'));
      this.leaveRoute();
      this.showRoute(r);
      if (r.state === 'new') return r.way ? this.startWay(r) : this.start();
      if (r.state === 'done') {
        this.setMode('done');
        if (this.teacherView) this.board.setView(this.teacherView);
        this.notesShown(true); // the notes card from the first second, holding what is written so far (owner 2026-11-22, ADR 0077)
        return;
      }
      var at = (this.S && this.S.idx) || 0,
        st = this.routeSteps(r);
      if (!this.S || !this.S.cps[at]) return r.way ? this.startWay(r) : this.start();
      if (st.n > 1) this.toast(T('ways', 'backAt', { k: st.k, n: st.n }));
      this.an.viewed(true);
      this.rewindTo(at, { quiet: true });
    };
    P.replay = function () {
      if (!this.board) return;
      try {
        var key = this._walkPosKey();
        if (key) localStorage.removeItem(key);
      } catch (e) {
        /* nothing to forget */
      }
      return this.route && this.route.way ? this.startWay(this.route) : this.start();
    };
    // A way, from its top, on its own clean board: its name first, so the board says which solution this is
    P.startWay = async function (r) {
      this.leaveRoute();
      this.showRoute(r);
      this.an.viewed(false);
      var token = this.reset(),
        b = this.board;
      this.setMode('talking');
      try {
        var head = this.wayHead(r);
        if (this.narrow()) await this.look({ x: 20, y: 0, w: this.col() - 20, h: 330 }, 1, 24);
        else this.look(this.startView(), 1, 0);
        await b.draw(head, 650);
        this.live(token);
        await this.playOut(token, 0);
      } catch (e) {
        this.failed(e, token);
      }
    };
    // The name on the board and the line under it. The board is English: a way named in another script gets a plain heading.
    P.wayHead = function (r) {
      var b = this.board,
        S = this.S,
        w = r.way,
        name = String(w.label || '');
      if (!name || /[^\x00-ɏ‐-‧]/.test(name)) name = T('board', wayLook(w).board);
      var l = b.line(boardText(name.charAt(0).toUpperCase() + name.slice(1)), X0, S.y, {
        size: SIZE,
        color: rt.WB.TONE.accent,
      });
      b.extend(l.box);
      S.wayHead = l.box; // wayEnd frames it with the lines: a long name ran off the edge of a way written large (Q84, 2026-11-09)
      S.y += LH * 1.4;
      return l.paths.concat(b.mark('underline', l.box, { tone: 'accent' }));
    };
    // A way reached its answer: boxed and ticked like the full solution's, then what's next
    P.wayEnd = async function (token) {
      var r = this.route,
        S = this.S,
        self = this,
        ids = r.items.filter(function (it) {
          return it.type === 'write';
        }),
        lastId = ids.length && ids[ids.length - 1].id;
      if (lastId) {
        this.live(token);
        await this.solved(S.lines[lastId], ((this.extra.lines && this.extra.lines[lastId]) || {}).cues, token);
      }
      this.liftSpot('answer'); // QIS fix #17 (2026-11-21): no line follows a way's answer, so nothing else lifts its iris (SPOT STALE: Q105, Q110, Q157)
      this.live(token);
      if (this.ctx && this.ctx.onReveal) this.ctx.onReveal();
      r.state = 'done';
      var framed = S.rows.reduce(
        function (bb, row) {
          return rt.WB.union(bb, row.box);
        },
        { x: X0, y: Y0 - (this.narrow() ? 130 : 40), w: 300, h: 60 },
      );
      // the answer's tick sits right of the written lines (answerMarks): framed on the lines alone, a way board written large cut it at the edge (Q78, Q84, Q85, 2026-11-08)
      if (this._tickRight) framed = rt.WB.union(framed, { x: this._tickRight - 2, y: framed.y, w: 2, h: framed.h });
      if (S.wayHead) framed = rt.WB.union(framed, S.wayHead);
      // he frames it, and it stays his view: all of it while that is readable, else the answer and as much above it as is (finding 10)
      await this.look(
        this.fair(this.board.fit(framed, 60), { keep: lastId && S.lines[lastId] ? S.lines[lastId].box : null }),
        500,
        0,
      );
      this.live(token);
      this.setMode('done');
      this.offerNotes();
      this.paintRoutes();
      var main = this.routeList()[0],
        more = this.nextWay(),
        acts = [];
      if (main.state !== 'done')
        acts.push({
          cls: 'go',
          icon: 'play',
          label: T('ways', main.state === 'new' ? 'watchFull' : 'backFull'),
          fn: function () {
            self.switchRoute(main);
          },
        });
      if (more)
        acts.push({
          cls: main.state === 'done' ? 'fast' : '',
          icon: wayLook(more.way).icon,
          label: T('ways', 'more', { label: this.routeName(more) }),
          fn: function () {
            self.switchRoute(more);
          },
        });
      if (main.state === 'done')
        acts.push({
          icon: 'back',
          label: T('ways', 'backFull'),
          fn: function () {
            self.switchRoute(main);
          },
        });
      this.endCard(
        acts,
        T('ways', 'that', { label: plainMath(r.way.label) }),
        more ? plainMath(this.waySub(more.way)) : '',
      );
      this.wayEndClear(lastId && S.lines[lastId] ? S.lines[lastId].box : null);
    };
    // QIS fix #17 (2026-11-21): the way's end frame was chosen before its end card came up, so the card lay over the way's last rows (END EMPTY:
    // Q105, Q110, Q157 ways showed 0% of their last row). Once the card is up, the view moves down just enough that the last row's foot stands
    // above it, as P.finished frames the main run's end (same scale, the board's bounds grown under it); a last row already clear never moves.
    P.wayEndClear = function (last) {
      var card = this.$('.l5-choices'),
        st = this.$('.l5-stage'),
        bd = this.board;
      if (!last || !card || !st || !card.offsetHeight) return;
      var stage = st.clientHeight,
        covered = card.offsetHeight + 28;
      if (!(stage > covered)) return;
      var v = this.teacherView || bd.view,
        open = (stage - covered) / stage,
        foot = last.y + last.h;
      if (foot + 12 <= v.y + v.h * open) return;
      var nv = { x: v.x, y: foot + 24 - v.h * open, w: v.w, h: v.h };
      if (nv.y + nv.h > bd.bounds.y1) bd.bounds.y1 = nv.y + nv.h;
      this.teacherView = bd.clampView(nv);
      this._last = { rect: this.teacherView, pad: 0 };
      bd.glide(this.teacherView, 600);
    };
    // The switch between solutions sits in the header, in the space that is empty anyway, so the board keeps every pixel of
    // its height (user, 2026-11-04). Same pill as the language switch. A phone's header has no room for all of them: only the
    // one on screen shows, and tapping it lists the rest. Nothing at all when a lesson has one solution.
    var FOLD = '(max-width: 760px), (max-aspect-ratio: 4/5)';
    var COLUMN = FOLD + ', (max-height: 520px)'; // css/lesson5.css's column (P.layoutNow): FOLD's screens and a short one (a phone held sideways)   // css/lesson5.css's phone layout
    P.routeMeta = function (r) {
      var st = this.routeSteps(r);
      return r.state === 'done'
        ? T('ways', 'done')
        : r.state === 'live'
          ? T('ways', 'stepOf', { k: st.k, n: st.n })
          : T('ways', st.n === 1 ? 'step1' : 'steps', { n: st.n });
    };
    P.routeIcon = function (r, size) {
      return icon(r.way ? wayLook(r.way).icon : 'list', size);
    };
    P.routeIconSpec = function (r, size) {
      return iconSpec(r.way ? wayLook(r.way).icon : 'list', size);
    };
    P.routeSheet = function (open) {
      // the phone's list; returns whether it was open (React: ui/RouteTabs.jsx)
      var self = this,
        bar = this.$('.l5-routes'),
        had = !!this.win.routes.get().sheet;
      bar.classList.toggle('open', !!open);
      if (!open) {
        if (had) this.win.routes.set({ sheet: null });
        return had;
      }
      this.win.routes.set({
        sheet: this.routeList().map(function (r) {
          return {
            on: r === self.route,
            state: r.state,
            icon: self.routeIconSpec(r, 14),
            name: self.routeName(r),
            meta: [self.routeMeta(r), r.way ? plainMath(self.waySub(r.way)) : ''].filter(Boolean).join(' · '),
            pick: function () {
              self.routeSheet(false);
              if (r !== self.route) self.switchRoute(r);
            },
          };
        }),
      });
      return had;
    };
    // The header's right slot: where the solution on screen has got to, "Step 6 of 39" and a meter of the steps finished, "Watched" and a full
    // meter at its end. A plain bar, never a ring: a ring that filled a little at a time beside the count read as a loading spinner (owner,
    // 2026-11-12). It stands left of Close, so a count that grows a digit moves nothing else. When it shows is `cfg.headerSteps` ('ways': a
    // lesson with another way, where the count always was; 'all'; 'off': a config value, no longer a link switch).
    // The header's state line ("Explaining a step more simply · then back to the same line", the intro's) lives in the room the left slot has
    // beside the title, so it can never push the switch. Where the whole line doesn't fit there, its short form (`<key>Short` in
    // guides/language.json) is shown, the whole line in its tooltip; where not even that fits (a 1024 px window), none.
    P.headState = function (key) {
      this._headState = key || null;
      this.fitHeadState();
    };
    P.fitHeadState = function () {
      // React: ui/Header.jsx; each try is rendered at once and measured
      var el = this.$('.l5-state'),
        key = this._headState,
        full = key ? T('player', key) : '',
        short = key ? T('player', key + 'Short') : '',
        set = this.win.head.set;
      var over = function () {
        return el.scrollWidth > el.clientWidth + 1;
      };
      set({ state: full, stateTitle: '' });
      if (short && over()) set({ state: short, stateTitle: full });
      if (this.win.head.get().state && over()) set({ state: '', stateTitle: '' }); // not even that: nothing, rather than a cut word (the help card's banner says it on the board)
    };
    // The help card's banner (phone leftovers, 2026-11-12): on a phone its label, the card's title and "Back to the solution" shared one
    // 348 px row and both words were cut ("EXPLAINING THIS STEP M…", "Why do the two turns a…"). Same rule as the state line, on a phone: the
    // whole words where they fit, else short forms from guides/language.json, the way back first (`detourBackShort`: its icon
    // says the rest; the whole name stays its aria-label and tooltip), then the label (`detourShort`). The card's title wraps to two lines on
    // a phone (css); still longer, its tooltip has it whole.
    P.fitBanner = function () {
      var ban = this.$('.l5-detour');
      if (!ban || ban.hidden) return;
      // React: the banner's words (ui/Detour.jsx); here, which of them fit. Each choice is rendered at once (the store's set) and measured.
      var set = this.win.detour.set,
        sm = ban.querySelector('.l5-detour-txt small'),
        ti = ban.querySelector('.l5-detour-txt b');
      var cut = function (e) {
        return !!e && e.offsetWidth > 0 && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);
      };
      set({ backShort: false, sayShort: false, tiTitle: false }); // the whole words first
      if (!this.smallStage()) {
        if (cut(ti)) set({ tiTitle: true });
        return;
      } // a laptop's banner as it was: a long title ends in "…" (whole in its tooltip), the way back keeps its whole name
      if (cut(sm) || cut(ti)) set({ backShort: true });
      if (cut(sm)) set({ sayShort: true });
      if (cut(ti)) set({ tiTitle: true });
    };
    // While a help card plays the steps bar cannot be used (P.canSeek says "busy"): it fades and stops answering the pointer (css, data-detour), and
    // here it also leaves the Tab order and tells a screen reader (owner 2026-11-23: "make click and hover disabled on it").
    P.stepsLock = function (on) {
      if (this.win) this.win.steps.set({ locked: !!on }); // React: aria-disabled and the Tab order (ui/StepsBar.jsx)
    };
    P.paintProgress = function () {
      var r = this.route,
        when = this.cfg.headerSteps,
        prev = this.win.head.get().prog;
      var show = !!r && !this._intro && (when === 'all' || (when === 'ways' && this.routeList().length > 1));
      if (!show) {
        if (prev) this.win.head.set({ prog: Object.assign({}, prev, { show: false }) });
        return;
      }
      var st = this.routeSteps(r),
        done = r.state === 'done',
        fin = done ? st.n : Math.max(0, st.k - 1);
      this.win.head.set({
        prog: {
          show: true,
          text: this.routeMeta(r),
          width: (st.n ? (100 * fin) / st.n : 0).toFixed(1) + '%',
          state: r.state,
          label: T('ways', 'progress'),
          max: st.n,
          now: fin,
        },
      }); // React: ui/Header.jsx
    };
    // ---------- the steps bar (S23, owner 2026-11-16: "a steps bar like YouTube's progress bar, with timestamps") ----------
    // A rail in the 10 px between the board and the control strip (8 px on a phone): the board keeps every pixel (memory board-height-is-sacred;
    // the rail is absolutely placed over the gap, nothing in the grid changes). One segment per step of the solution on screen (P.timeline: a
    // write, an ask, a spoken line that draws, a point that reads the question; the student's own opening and mistake lines are time inside the
    // step they belong to, never a segment), each as wide as its spoken time (min 6 px). The part played is filled in the accent, a tap question
    // is a bead on the rail. Hover or focus: the rail grows from 4 to 8 px, a dot shows where you are, and a small label above the pointer says
    // what that step does (LC.stepTitle) and when it starts. Click, drag or Enter jumps there (P.seekTo); ArrowLeft/Right skip 10 s to the start
    // of a sentence, Shift+Arrow a step, Home/End the first/last step (P.seekKey). The time "m:ss / m:ss" sits left of the speed and Play.
    // Each solution has its own bar (each route its own timeline). Seeking is refused, like switching a route, during a help card and the intro.
    // A jump is one continuous solution (owner, 2026-11-16, on the first version: "it fast-forwards all steps … it erases a step and then redraws
    // it"): FORWARD, the steps between are built where the student can't see them (P.freeze shows the board as it was, P.ffDrive runs the
    // lesson's own code on a clock driven as fast as the page can go, no voice, taps shown answered), then the new ink fades in (SEEK.fadeMs);
    // BACK, nothing on the board changes: the lesson stops where it is, his voice goes back over the ink that is there (P.revisit: the line
    // lit and in view), and when it reaches where he had stopped the lesson carries on from that very word. Arrow presses in a row are one jump.
    var SEEK = { stepMs: 1000, nearMs: 40, driveMs: 12000, fadeMs: 140, keyMs: 260, skipMs: 10000, settleMs: 1000 }; // the driven clock's step (40 ms near the target sentence), its limit, the new ink's fade, the arrows' pause before they jump, their skip; settleMs: "Skip reading" waits this long (real time, whatever the speed) on the board it has built before the first line's voice begins
    function mmss(ms) {
      var s = Math.max(0, Math.round((ms || 0) / 1000));
      return T('player', 'stepsClock', { m: Math.floor(s / 60), s: (s % 60 < 10 ? '0' : '') + (s % 60) });
    }
    P.sayMs = function (say) {
      // how long a spoken line lasts: its clip's length once known, else the beat's own estimate (P.beat `est`)
      var src = this.src(say);
      return src && DURS[src] ? DURS[src] : Math.max(1900, String(say || '').length * 62);
    };
    P.itemSays = function (it) {
      // what this student hears for one item of a route, in order (as P.pathSays, without the ending)
      if (!it) return [];
      if (it.type === 'branch')
        return this.caseFor(it)
          .map(function (c) {
            return c.say;
          })
          .filter(Boolean);
      if (it.type === 'mistake') return this.mistakeFor(it.when) && it.say ? [it.say] : [];
      var out = it.say ? [it.say] : [];
      if (it.type === 'ask' && it.right && it.right.say) {
        var cut = LC.splitVerdict(it.right.say, it.right.caption);
        out.push(cut.cut && cut.say && this.src(cut.say) ? cut.say : it.right.say);
      }
      return out;
    };
    // The same item in the lesson's English twin (a Hinglish lesson carries it, P.twinSay): a step's title is English in both languages (ADR 0039),
    // and a Hinglish file's caption is not always word for word its English one, so the title is read from the English item itself
    P.twinItem = function (it) {
      var other = this.lesson && this.lesson.englishTwin;
      if (!it || !other || other === this.lesson) return it;
      if (!this._twinItems || this._twinItems.lesson !== this.lesson) {
        var m = new Map();
        (function pair(a, b) {
          if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return;
          if (typeof a.type === 'string' && a.type === b.type && a.id === b.id) m.set(a, b);
          Object.keys(a).forEach(function (k) {
            if (k !== 'englishTwin') pair(a[k], b[k]);
          });
        })(this.lesson, other);
        this._twinItems = { lesson: this.lesson, m: m };
      }
      return this._twinItems.m.get(it) || it;
    };
    P.isStepSeg = function (it) {
      // a segment of the bar: a step the student sees as one (S23 brief, item 4)
      return (
        !!it &&
        (it.type === 'write' ||
          it.type === 'ask' ||
          LC.sayDraws(it, this.extra) ||
          (it.type === 'point' && !/^line:/.test(it.target || '')))
      );
    };
    // The solution on screen as a timeline: every item's start and length in voice time (ms), and the bar's segments. Cached per route,
    // language, attempt and known clip lengths.
    P.timeline = function (r) {
      r = r || this.route || this.routeList()[0];
      var key = [this.lang, this.view || '', DUR_VER, r.items && r.items.length].join('|');
      if (r._tl && r._tl.key === key && r._tl.items === r.items) return r._tl.tl;
      var self = this,
        t = 0,
        list = [],
        segs = [];
      r.items.forEach(function (it, i) {
        var says = self.itemSays(it),
          d = says.reduce(function (a, s) {
            return a + self.sayMs(s);
          }, 0);
        list.push({ idx: i, t0: t, dur: d, say: says[0] || '', first: says[0] === it.say && it.type !== 'branch' });
        t += d;
      });
      if (!r.way && list.length)
        ['remember', 'advice'].forEach(function (k) {
          var x = self.lesson[k];
          if (x && x.say) {
            var d = self.sayMs(x.say);
            list[list.length - 1].dur += d;
            t += d;
          }
        });
      // Concept marks (jeeguru walk rule K1): when the lesson carries
      // concepts — the item index where each concept begins — the
      // bar's segments ARE the concepts, so every seek the bar offers
      // lands on a concept start, never mid-concept. The adapter
      // always supplies them (a walk without marks gets step starts
      // as its snap points until regenerated).
      var conceptSegs = null;
      var cl = self.lesson && self.lesson.concepts;
      if (cl && cl.length) {
        conceptSegs = [];
        cl.forEach(function (c) {
          var i = c.idx | 0;
          if (i < 0 || i >= r.items.length) return;
          if (conceptSegs.length && i <= conceptSegs[conceptSegs.length - 1].idx) return;
          conceptSegs.push({
            k: conceptSegs.length,
            idx: i,
            at: i,
            t0: list[i].t0,
            ask: r.items[i].type === 'ask',
            title: c.title || LC.stepTitle(self.twinItem(r.items[i])),
          });
        });
        if (conceptSegs.length) {
          conceptSegs[0].at = 0;
          conceptSegs[0].t0 = 0;
          segs = conceptSegs;
        }
      }
      if (!conceptSegs || !conceptSegs.length)
        r.items.forEach(function (it, i) {
          if (!self.isStepSeg(it)) return;
          segs.push({
            k: segs.length,
            idx: i,
            at: segs.length ? i : 0,
            t0: segs.length ? list[i].t0 : 0,
            ask: it.type === 'ask',
            title: LC.stepTitle(self.twinItem(it)),
          });
        });
      if (!segs.length && list.length)
        segs.push({ k: 0, idx: 0, at: 0, t0: 0, ask: false, title: LC.stepTitle(self.twinItem(r.items[0])) });
      segs.forEach(function (s, k) {
        s.end = k + 1 < segs.length ? segs[k + 1].t0 : t;
      });
      var tl = { items: list, segs: segs, total: t };
      r._tl = { key: key, items: r.items, tl: tl };
      return tl;
    };
    // Where a sentence starts inside an item's first line, in that line's own time: the word timing the beat itself uses (the clip's shape
    // when decoded, else the even estimate), so a skip lands on a word the board writes on
    P.sentStarts = function (e) {
      if (!e || !e.first || !e.dur) return [];
      var src = this.src(e.say),
        d = this.sayMs(e.say),
        Tm = (src && SHAPES[src] && analyse(SHAPES[src], e.say)) || fallbackTiming(e.say, d),
        out = [];
      Tm.words.forEach(function (w, i) {
        if (i + 1 < Tm.words.length && LC.sentEnd(w.w) && Tm.words[i + 1].s > 300) out.push(Tm.words[i + 1].s);
      });
      return out;
    };
    // Where the solution on screen is, in voice time: the item's start plus how far its lines have been said (the beats of this item, P.beat
    // records them in this._tb), never past the item's own length. Before it starts 0; at its end the whole length.
    P.tNow = function () {
      var r = this.route,
        S = this.S;
      if (!r || !this.board) return 0;
      var tl = this.timeline(r);
      if (this._seekT != null && this._seekRun === this.run) return this._seekT;
      var rv = this._rv;
      if (rv && rv.pos)
        return Math.max(
          0,
          Math.min(tl.total, rv.pos.t + (rv.pos.a ? rv.pos.a.currentTime * 1000 : rv.clock.t - rv.pos.c0)),
        ); // going back (P.revisit)
      if (r.state === 'done') return tl.total;
      if (!S || r.state === 'new' || !tl.items[S.idx]) return 0;
      var e = tl.items[S.idx],
        tb = this._tb,
        prog = 0;
      if (tb && tb.S === S && tb.idx === S.idx)
        prog = tb.before + (tb.cur ? Math.max(0, Math.min(tb.cur.dur, tb.cur.now())) : 0);
      return e.t0 + Math.min(e.dur, prog);
    };
    P.segAt = function (t, tl) {
      // the segment whose time holds t
      tl = tl || this.timeline();
      for (var k = tl.segs.length - 1; k > 0; k--) if (t >= tl.segs[k].t0 - 1) return k;
      return 0;
    };
    // Resume (jeeguru walk rule): the playhead position is kept on
    // this device per walk (keyed by a hash of the question text, the
    // one identity every language twin of a walk shares). A resumed
    // walk starts at a concept start — the saved time is snapped
    // down to the segment (concept) holding it, never mid-concept.
    P._walkPosKey = function () {
      try {
        var q = (this.lesson && this.lesson.question && this.lesson.question.text) || (this.lesson && this.lesson.title) || '';
        if (!q) return null;
        var h = 5381;
        for (var i = 0; i < q.length; i++) h = ((h << 5) + h + q.charCodeAt(i)) | 0;
        return 'jeeguru.walkpos.' + (h >>> 0).toString(36);
      } catch (e) {
        return null;
      }
    };
    P._resumeWalk = function () {
      try {
        var key = this._walkPosKey();
        if (!key) return;
        var raw = localStorage.getItem(key);
        if (!raw) return;
        var saved = JSON.parse(raw);
        if (!saved || !(saved.t > 0)) return;
        var tl = this.timeline();
        if (saved.t >= tl.total - 500) return; // finished last time: start clean
        // The saved segment index is the robust half of the save: clip
        // durations are estimates until each clip's audio loads, so
        // the same saved time can sit in a different segment on the
        // next mount — the index cannot drift. Older saves carry only
        // a time; those still snap through segAt.
        if (typeof saved.seg === 'number' && saved.seg > 0 && saved.seg < tl.segs.length) {
          this.seekStep(saved.seg);
          return;
        }
        var k = this.segAt(saved.t, tl);
        if (k > 0) this.seekStep(k);
      } catch (e) {
        /* a device without storage just starts from the top */
      }
    };
    P.canSeek = function (quiet) {
      if (!this.board || this.modal.hidden) return false;
      if (this._dc || this._intro) {
        if (!quiet) this.toast(T('ways', 'busy'));
        return false;
      } // as switching a route (P.switchRoute)
      return true;
    };
    // Jump to item `idx` of the solution on screen, `at` ms into its first line (0: its start); `t` is that place's time on the bar.
    // BEFORE where the lesson stands (or stood, while he is already going back): P.revisit, the board as it is. AFTER it: the board is frozen
    // as the student sees it (P.freeze), the item in hand is cut back to its start behind it (P.rewindTo with `seek`: no eraser), the lesson
    // plays on to the target on a driven clock (P.ffDrive: no voice, taps answered as he would answer them, never the student's), and the
    // frozen picture fades off the finished one. A jump from the very start (nothing played yet) is built the same way.
    P.seekTo = function (idx, at, t, o) {
      if (!this.canSeek()) return false;
      var r = this.route || this.routeList()[0],
        S = this.S,
        n = r.items.length,
        tl = this.timeline(r);
      idx = Math.max(0, Math.min(n - 1, idx | 0));
      at = at > 0 ? at : 0;
      if (t == null) t = (tl.items[idx] ? tl.items[idx].t0 : 0) + at;
      if (o && o.by) this.an.seeked(this.tNow(), t);
      this.closeMenu(false);
      this.closeCoach(true);
      this.routeSheet(false);
      clearTimeout(this._keyT);
      this._keyQ = null;
      this.seeks = (this.seeks || 0) + 1; // how many jumps were made (three quick arrow presses are one)
      var want = { idx: idx, at: at };
      this.warmItem(r, idx);
      if (o && o.settle > 0) want.settle = o.settle; // a jump that lands on a line's very start waits before the voice begins (P.ffAt)
      if (S && r.state !== 'new' && this.mode !== 'idle' && idx < S.idx) this.nudgeFlag('back', 2500); // went back over a step (ADR 0077)
      if (!S || r.state === 'new' || this.mode === 'idle') {
        this.rvEnd(false);
        this.freeze();
        this._seekT = t;
        this._ffWant = want;
        var p = r.way ? this.startWay(r) : this.start();
        this._seekRun = this.run;
        return p;
      }
      // a jump during an earlier one's build (a scrub): measured from where the build has got to, not the earlier target
      var ff = this.ffing() ? this._ff : null,
        building = this._seekRun === this.run && !!(ff || this._ffWant);
      if (building) {
        var from = ff ? S.idx : S.cps.length;
        if (idx > from || (!ff && idx === from)) {
          if (ff) {
            ff.to = idx;
            ff.at = at;
          } else this._ffWant = want;
          this._seekT = t;
          this.seekNote(tl.segs[this.segAt(t, tl)]);
          return Promise.resolve();
        }
      }
      var stood = this._rv ? this._rv.main.t : this.tNow();
      if (!building && Math.abs(t - stood) <= 250) {
        this._seekT = null;
        if (this._rv) this.rvEnd(true);
        return Promise.resolve();
      } // where it stands: carry on
      // Back or forward, the board is shown AT the point, as a straight play has it (owner 2026-11-16: "going to any point should not affect the
      // solution"; the old way back left the later ink on the board and replayed lines under a spotlight). It is built out of sight behind the
      // picture as it was and a "Going to …" note (P.freeze), then the picture fades off. Back: from the target's own step; forward: from the step in hand.
      var back = building || t < stood - 250;
      if (!back && (r.state === 'done' || !S.cps[S.idx])) {
        this._seekT = null;
        return Promise.resolve();
      }
      if (back && !S.cps[idx]) {
        this._seekT = null;
        return this.revisit(idx, at);
      } // no checkpoint to rebuild from: the old way, still no spotlight
      this.rvEnd(false);
      this.freeze(tl.segs[this.segAt(t, tl)]);
      this.seekNote(tl.segs[this.segAt(t, tl)]);
      this._seekT = t;
      var go = this.rewindTo(back ? idx : S.idx, { quiet: true, seek: want });
      this._seekRun = this.run; // the bar shows where it is going while the board is built
      return go;
    };
    P.seekNote = function (seg) {
      var n = this._frozen && this._frozen.length && this._frozen[0].cl.querySelector('.l5-seeking-msg');
      if (n && seg && seg.title) n.textContent = T('player', 'goingTo', { title: seg.title });
    };
    P.seekStep = function (k) {
      var tl = this.timeline(),
        s = tl.segs[Math.max(0, Math.min(tl.segs.length - 1, k))];
      return s ? this.seekTo(s.at, 0, s.t0, { by: true }) : false;
    };
    // The arrow keys' skip (owner: 10 seconds): to the start of the sentence that holds the time 10 s on (or back). A board that writes on
    // spoken words can only start a line at a sentence, so the skip lands on the nearest sentence start before that time; forward, never on
    // or before where it is now (the next sentence at least), back, always before it. Presses in a row add up (three = 30 s) and jump once,
    // SEEK.keyMs after the last: the bar's dot shows where it will land meanwhile, the board never shows the places in between.
    P.seekBy = function (ms) {
      if (!this.canSeek(true)) return false;
      var self = this,
        tl = this.timeline(),
        q = this._keyQ,
        from = q ? q.from : this.tNow(),
        base = q ? q.t : from;
      var want = Math.max(0, Math.min(tl.total, base + ms));
      this._keyQ = { from: from, t: want };
      this._seekT = want;
      this._seekRun = this.run;
      this.paintSteps(true);
      clearTimeout(this._keyT);
      this._keyT = setTimeout(function () {
        var k = self._keyQ;
        self._keyQ = null;
        if (k) self.seekAt(k.from, k.t);
      }, SEEK.keyMs);
      return true;
    };
    P.seekAt = function (now, want) {
      // the sentence start for a skip from `now` to `want` (P.seekBy), and the jump there
      var tl = this.timeline(),
        self = this,
        cands = [],
        ms = want - now;
      tl.items.forEach(function (e) {
        if (!(e.dur > 0)) return;
        cands.push({ idx: e.idx, at: 0, t: e.t0 });
        self.sentStarts(e).forEach(function (s) {
          cands.push({ idx: e.idx, at: s, t: e.t0 + s });
        });
      });
      var pick = null;
      cands.forEach(function (c) {
        if (c.t <= want + 1) pick = c;
      });
      if (ms < 0 && !pick && cands.length) pick = cands[0]; // 10 s back lands before the first sentence: the first sentence (else ArrowLeft did nothing in a lesson's first seconds)
      if (ms > 0 && (!pick || pick.t <= now + 250))
        pick =
          cands.filter(function (c) {
            return c.t > now + 250;
          })[0] || null;
      if (ms < 0 && pick && pick.t >= now - 250)
        pick =
          cands
            .filter(function (c) {
              return c.t < now - 250;
            })
            .pop() || cands[0];
      if (ms < 0 && pick && now <= 250) pick = null; // already at the very start
      // Concept snap (jeeguru walk rule): a skip never lands
      // mid-concept — the pick drops to the start of the segment
      // (concept) holding it; a forward skip whose concept start is
      // at or before the current position takes the next concept
      // start instead, so the key still moves the way it points.
      if (pick) {
        var cs = tl.segs,
          ck = 0;
        for (var ci = 0; ci < cs.length; ci++) if (cs[ci].t0 <= pick.t + 1) ck = ci;
        var cg = cs[ck];
        if (cg && cg.t0 < pick.t - 1) {
          if (ms > 0 && cg.t0 <= now + 250 && cs[ck + 1]) cg = cs[ck + 1];
          pick = { idx: cg.at, at: 0, t: cg.t0 };
        }
      }
      if (!pick || !ms) {
        this._seekT = null;
        return false;
      }
      // The bar's dot showed `want` meanwhile (P.seekBy sets _seekT, and tNow() answers with it). The jump must see where the lesson REALLY stands:
      // left set, it read "already there" for any landing within a sentence of `want`, so ArrowLeft (want = 0) never moved a lesson at all.
      this._seekT = null;
      return this.seekTo(pick.idx, pick.at, pick.t, { by: true });
    };
    // The keyboard (owner: "skip 10 sec next or prev using arrow keys"), when the lesson window has the keys and no field, menu, tab list or
    // radio group has them (they use the arrows themselves): ArrowLeft/Right 10 s, with Shift a step, Home/End the first/last step. On the
    // focused bar ArrowUp/Down move the label to another step and Enter goes there. Nothing during a help card or the intro.
    P.seekKey = function (e) {
      var k = e.key,
        bar = this.$('.l5-steps'),
        onBar = e.target === bar;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return false;
      if (!/^(ArrowLeft|ArrowRight|Home|End)$/.test(k) && !(onBar && /^(ArrowUp|ArrowDown|Enter)$/.test(k)))
        return false;
      var tgt = e.target && e.target.closest ? e.target : null;
      // The keys belong to what uses them: a field, a list (the prototype's pickers), a dialog over the lesson. The speed menu does NOT: its
      // radios have no arrow keys of their own, and with it open (it stays open after a speed is picked) every arrow, Home and End went
      // nowhere at all (S27: the owner's "the arrows are not working").
      if (
        tgt &&
        (/INPUT|SELECT|TEXTAREA/.test(tgt.tagName) ||
          tgt.isContentEditable ||
          tgt.closest('[role="menu"]:not(.l5-set-menu), [role="listbox"], [role="dialog"]:not(.l5), .l5-dd'))
      )
        return false;
      // A tab list's arrows (the ways' tabs walk with them, P.paintRoutes) are the tabs' only when the focus came there from the keyboard. A tab
      // the student CLICKED keeps the focus too, and then the arrows are the lesson's. The browser's :focus-visible cannot tell: it turns true on
      // the very arrow key that is pressed. So the player keeps how the focus last moved itself (`_viaKey`: Tab, until the next press).
      if (tgt && this._viaKey && tgt.closest('[role="tablist"], [role="radiogroup"]:not(.l5-seg)')) return false;
      if (!this.board || bar.hidden || this._dc || this._intro) return false;
      e.preventDefault();
      var tl = this.timeline(),
        cur = this.segAt(this.tNow(), tl);
      if (onBar && (k === 'ArrowUp' || k === 'ArrowDown')) {
        this._stepsPeek = Math.max(
          0,
          Math.min(tl.segs.length - 1, (this._stepsPeek != null ? this._stepsPeek : cur) + (k === 'ArrowUp' ? 1 : -1)),
        );
        this.paintSteps(true);
        return true;
      }
      if (k === 'Enter') {
        var pk = this._stepsPeek;
        this._stepsPeek = null;
        if (pk != null) this.seekStep(pk);
        return true;
      }
      this._stepsPeek = null;
      if (k === 'Home') this.seekStep(0);
      else if (k === 'End') this.seekStep(tl.segs.length - 1);
      else if (e.shiftKey) {
        var at = this.tNow(),
          s = tl.segs[cur];
        // Shift+Left: the start of this step, or the one before when this one has only just begun (as a player's "previous")
        this.seekStep(k === 'ArrowRight' ? cur + 1 : at - s.t0 > 1500 || cur === 0 ? cur : cur - 1);
      } else this.seekBy(k === 'ArrowRight' ? SEEK.skipMs : -SEEK.skipMs);
      return true;
    };
    // ---- forward: built out of sight ----
    // The fast-play of a jump forward: on while this run plays the steps before the target. Every new run ends it (reset, rewindTo,
    // leaveRoute, failed), the clock goes back to the student's speed, and the frozen picture goes (P.unfreeze).
    P.ffing = function (token) {
      return !!this._ff && this._ff.run === (token == null ? this.run : token);
    };
    P.ffStop = function (keep) {
      if (this._ff) {
        this.clock.speed = this._ff.speed;
        if (this._ff.board) delete this._ff.board.glide;
        this.ffStats = { ms: Math.round(performance.now() - this._ff.t0), ticks: this._ff.ticks, to: this._ff.to };
        this._ff = null;
      }
      this.ui.dataset.seeking = '';
      if (!keep) this.unfreeze();
    };
    P.ffStart = function (token, want, from) {
      if (!want || (want.idx <= from && !(want.at > 0))) {
        this._seekT = null;
        this.unfreeze();
        return;
      }
      this._ff = {
        run: token,
        to: want.idx,
        at: want.at,
        settle: want.settle,
        speed: this.clock.speed,
        t0: performance.now(),
        ticks: 0,
        board: this.board,
      };
      this.clock.speed = 0; // its own frames add nothing: P.ffDrive moves it
      // the camera's glides run on the page's frames (Board.glide), 16 ms each at the least: out of sight they land at once (this board only,
      // while it is built; P.ffStop gives it back its own)
      this.board.glide = function (to) {
        this._glide = null;
        this.setView(to);
        return Promise.resolve();
      };
      this.ui.dataset.seeking = '1';
      this.ffDrive(token);
    };
    // runFrom asks this before each item: the target reached, the fast-play ends there (a target inside the item's first line ends in P.beat)
    P.ffAt = function (token, i) {
      if (!this.ffing(token)) return;
      if (i > this._ff.to || (i === this._ff.to && !(this._ff.at > 0))) {
        var settle = i === this._ff.to ? this._ff.settle : 0;
        this.ffStop();
        this._seekT = null;
        // The quiet before the first line's voice (as the pause a line asks for, P.beat: `_quiet`): a board built in a blink and a voice
        // starting 0.2 s after the click was heard as "in the middle of something". The clock runs at the student's speed again here, so the
        // real-time wait is counted in its units.
        if (settle > 0) this._quiet = { run: token, until: this.clock.t + settle * (this.clock.speed || 1) };
      }
    };
    // The lesson's own code, run as fast as the page can: the board clock is moved by SEEK.stepMs a task (SEEK.nearMs in the target's line, so
    // the voice takes over on its word), every ticker run as the clock's frame runs them, and the promises waiting on it go on between tasks
    // (a MessageChannel, not a frame: no 16 ms per step). Nothing of it is seen (P.freeze). Past SEEK.driveMs it lets go: the rest at the
    // student's speed, shown (a lesson that needs that long has a fault to find, not a spinner to show).
    P.ffDrive = function (token) {
      var self = this,
        ck = this.clock,
        ch = new MessageChannel(),
        ff = this._ff;
      var step = function () {
        if (!self.ffing(token) || self._ff !== ff) {
          ch.port1.onmessage = null;
          ch.port1.close();
          return;
        }
        if (performance.now() - ff.t0 > SEEK.driveMs) {
          console.warn('jump: the build took too long, played on at speed');
          ck.speed = ff.speed;
          self.unfreeze();
          ch.port1.onmessage = null;
          ch.port1.close();
          return;
        }
        var near = self.S && self.S.idx === ff.to;
        ck.t += near ? SEEK.nearMs : SEEK.stepMs;
        ff.ticks++;
        var ts = ck.tickers.slice(),
          now = performance.now();
        for (var i = 0; i < ts.length; i++) {
          try {
            ts[i](ck.t, now);
          } catch (e) {
            ck.drop(ts[i], e);
          }
        }
        ch.port2.postMessage(0);
      };
      ch.port1.onmessage = step;
      ch.port2.postMessage(0);
    };
    // What the student sees while a jump is built: the board (and the question beside it, whose reading marks the build would flash) as it is,
    // a copy over the real one, which is hidden but laid out (getBBox works). Ids in the copy are its own, so a mask or a gradient the build
    // changes never reaches it. P.unfreeze fades the copy off the finished board: ink in both stays still, only the new ink comes in.
    P.freeze = function (seg) {
      if (this._frozen) return;
      var self = this,
        out = [];
      ['.l5-stage', '.l5-side'].forEach(function (sel) {
        var el = self.$(sel);
        if (!el || !el.offsetWidth) return;
        var cl = el.cloneNode(true),
          ids = {};
        cl.querySelectorAll('[id]').forEach(function (n) {
          ids[n.id] = n.id + '-fz';
          n.id = ids[n.id];
        });
        if (Object.keys(ids).length)
          cl.querySelectorAll('*').forEach(function (n) {
            for (var i = 0; i < n.attributes.length; i++) {
              var at = n.attributes[i],
                v = at.value;
              if (v.indexOf('#') < 0) continue;
              var nv = v
                .replace(/url\(\s*["']?#([^"')\s]+)["']?\s*\)/g, function (m, id) {
                  return ids[id] ? 'url(#' + ids[id] + ')' : m;
                })
                .replace(/^#(\S+)$/, function (m, id) {
                  return ids[id] ? '#' + ids[id] : m;
                });
              if (nv !== v) n.setAttribute(at.name, nv);
            }
          });
        cl.classList.add('l5-freeze');
        cl.setAttribute('aria-hidden', 'true');
        cl.inert = true;
        cl.style.position = 'absolute';
        cl.style.gridArea = 'auto';
        cl.style.margin = '0';
        cl.style.left = el.offsetLeft + 'px';
        cl.style.top = el.offsetTop + 'px';
        cl.style.width = el.offsetWidth + 'px';
        cl.style.height = el.offsetHeight + 'px';
        el.parentNode.insertBefore(cl, el.nextSibling);
        cl.scrollTop = el.scrollTop;
        if (!out.length && seg && seg.title) {
          // what is happening while the board is built: a quiet note over the picture, fading with it
          var note = document.createElement('div');
          note.className = 'l5-seeking-msg';
          note.textContent = T('player', 'goingTo', { title: seg.title });
          cl.appendChild(note);
        }
        out.push({ el: el, cl: cl, vis: el.style.visibility });
        el.style.visibility = 'hidden';
      });
      this._frozen = out;
      this.ui.dataset.building = '1';
    };
    P.unfreeze = function () {
      var fz = this._frozen;
      if (!fz) return;
      this._frozen = null;
      delete this.ui.dataset.building;
      if (this.teacherView && this.board) this.board.setView(this.teacherView); // the camera where the lesson now is, before it is seen
      var calm = rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches;
      fz.forEach(function (f) {
        f.el.style.visibility = f.vis || '';
        f.cl.style.pointerEvents = 'none';
        if (calm || !f.cl.animate) {
          f.cl.remove();
          return;
        }
        f.cl.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: SEEK.fadeMs,
          easing: 'ease-out',
          fill: 'forwards',
        }).onfinish = function () {
          f.cl.remove();
        };
      });
    };

    // ---- back: the board as it is, his voice again ----
    // The lesson stops where it is (its clock, its voice, its pen, a tap waiting), as a help card stops it; nothing on the board is rubbed
    // out or written again. From the target sentence he says each line again, in view and with no spotlight (owner 2026-11-16: a jump is not an explanation);
    // when his voice reaches the word where the lesson had stopped, the lesson goes on from that very word. A tap that was waiting waits again
    // (its tray is put aside meanwhile); at the end the end is as it was. Another jump back while he is going back starts it again from there;
    // a jump forward past where the lesson stood ends it and is built (P.seekTo).
    P.inkOf = function (i) {
      // the boxes an item made on the board: its line, the rows it kept or drew, a mistake's line, the opening's note
      var S = this.S,
        it = this.route.items[i],
        out = [],
        L = it && S && S.lines[it.id];
      if (!it || !S) return out;
      if (L && L.box) out.push(L.box);
      S.rows.forEach(function (r) {
        if (r.idx === i && r.box && r.id !== it.id) out.push(r.box);
      });
      if (it.type === 'mistake') {
        var m = this.mistakeSpec(it.when),
          ML = m && S.lines[m.line];
        if (ML) out.push(ML.box);
      }
      if (it.type === 'branch' && S.note && S.note.box) out.push(S.note.box);
      return out.filter(function (bx) {
        return bx && bx.w > 0 && bx.h > 0;
      });
    };
    P.revisit = async function (from, at) {
      var self = this,
        b = this.board,
        S = this.S,
        r = this.route,
        rv = this._rv;
      if (!rv) {
        var mc = this.clock;
        rv = this._rv = {
          main: {
            audio: this.audio,
            paused: mc.paused,
            mode: this.mode,
            view: this.teacherView,
            say: this.sayGet(),
            t: this.tNow(),
          },
          gen: 0,
          board: b,
        };
        if (this.audio && !this.audio.paused) this.audio.pause();
        mc.paused = true;
        rv.clock = new rt.WB.Clock();
        rv.clock.paused = false;
        rv.clock.speed = mc.speed;
        b.clock = rv.clock; // its spots and camera on its own clock, as a help card's (P.detour)
        this.ui.dataset.revisit = '1';
      }
      var gen = ++rv.gen,
        gone = function () {
          return self._rv !== rv || rv.gen !== gen;
        };
      if (rv.a) rv.a.pause();
      rv.paused = false;
      rv.clock.paused = false;
      rv.pos = null;
      this.mode = 'talking';
      this.ui.dataset.mode = 'talking';
      this.playFace('pause', false);
      this.closeCoach(false);
      var items = r.items,
        tl = this.timeline(r),
        stop = rv.main.t,
        L = this.lesson;
      var lines = []; // what he says again: [item, its say, where it starts on the bar]
      for (var i = from; i < items.length; i++) {
        var e = tl.items[i],
          t = e ? e.t0 : 0;
        this.itemSays(items[i]).forEach(function (sy) {
          lines.push({ i: i, say: sy, t: t, boxes: null });
          t += self.sayMs(sy);
        });
      }
      if (!r.way && rv.main.mode === 'done')
        ['remember', 'advice'].forEach(function (k) {
          if (L[k] && L[k].say)
            lines.push({
              i: -1,
              k: k,
              say: L[k].say,
              t: lines.length ? lines[lines.length - 1].t + self.sayMs(lines[lines.length - 1].say) : 0,
            });
        });
      var lit = null;
      try {
        for (var j = 0; j < lines.length && !gone(); j++) {
          var ln = lines[j],
            off = j === 0 ? at : 0,
            dur = this.sayMs(ln.say),
            until = Math.min(dur, stop - ln.t);
          if (until <= off + 1) break; // he has reached the word where the lesson stood
          if (lit !== (ln.i < 0 ? ln.k : ln.i)) {
            lit = ln.i < 0 ? ln.k : ln.i;
            var boxes = ln.i < 0 ? (S.lines[ln.k] ? [S.lines[ln.k].box] : []) : this.inkOf(ln.i);
            var it = ln.i >= 0 ? items[ln.i] : null,
              toQ = it && it.type === 'point' && !/^line:/.test(it.target || '');
            this.focus(toQ ? 'question' : null);
            if (boxes.length) {
              var bx = boxes.reduce(function (u, x) {
                  return rt.WB.union(u, x);
                }, null),
                v = b.view;
              // No spotlight when he goes back to a point (owner 2026-11-16: "on coming back to a point it spotlights a line; that should not happen"):
              // the lines are already on the board, so he only brings the one he re-says into view. A dim is for a line being explained, not for a jump.
              b.spot(null);
              if (!(bx.y >= v.y && bx.y + bx.h <= v.y + v.h && bx.x >= v.x && bx.x + bx.w <= v.x + v.w))
                b.glide(b.clampView({ x: v.x, y: bx.y + bx.h / 2 - v.h / 2, w: v.w, h: v.h }), 500); // in view, at the scale he reads it
            } else b.spot(null);
          }
          await this.rvSay(rv, gen, ln, off, until);
        }
      } catch (e) {
        console.warn('going back', e);
      }
      if (gone()) return;
      this.rvEnd(true);
    };
    // One line said again, from `off` to `until` ms of it: its clip (held, else the network) from that word, else the line's own time on the
    // going-back clock (no recording, or a clip that can't play), as P.beat does
    P.rvSay = async function (rv, gen, ln, off, until) {
      var self = this,
        src = this.src(ln.say),
        a = null,
        gone = function () {
          return self._rv !== rv || rv.gen !== gen;
        };
      this.sayText(ln.say);
      if (src) {
        a = new Audio(heldUrl(src) || curl(src));
        a.playbackRate = voiceRate(rv.clock.speed);
        var ok = await new Promise(function (res) {
          a.addEventListener(
            'loadedmetadata',
            function () {
              res(true);
            },
            { once: true },
          );
          a.addEventListener(
            'error',
            function () {
              res(false);
            },
            { once: true },
          );
          setTimeout(function () {
            res(false);
          }, metaWait(until));
        });
        if (gone()) {
          a.pause();
          return;
        }
        if (ok) {
          try {
            a.currentTime = off / 1000;
          } catch (e) {
            ok = false;
          }
        }
        if (!ok) a = null;
      }
      rv.a = a;
      this.audio = a || rv.main.audio;
      if (a) {
        rv.pos = { t: ln.t, a: a };
        if (!rv.paused && !this.modal.hidden) a.play().catch(function () {});
        await rv.clock.until(function () {
          return gone() || a.error || a.ended || a.currentTime * 1000 >= until - 20;
        });
        a.pause();
        if (a.error && !gone()) {
          var lost = a.currentTime * 1000;
          rv.a = null;
          rv.pos = { t: ln.t, c0: rv.clock.t - lost };
          await rv.clock.until(function () {
            return gone() || rv.clock.t - rv.pos.c0 >= until;
          });
        }
      } else {
        rv.pos = { t: ln.t, c0: rv.clock.t - off };
        await rv.clock.until(function () {
          return gone() || rv.clock.t - rv.pos.c0 >= until;
        });
      }
    };
    P.rvPause = function (on) {
      // Pause/Resume, leaving the tab, closing the lesson, while he goes back: his going-back voice and clock
      var rv = this._rv;
      if (!rv || rv.paused === on) return;
      rv.paused = on;
      rv.clock.paused = on;
      if (rv.a) {
        if (on) rv.a.pause();
        else if (!rv.a.ended && !this.modal.hidden) rv.a.play().catch(function () {});
      }
      this.mode = on ? 'paused' : 'talking';
      this.ui.dataset.mode = this.mode;
      this.playFace(on ? 'resume' : 'pause');
    };
    // The going-back ends: the lesson's own voice, clock and caption back, the light off. `resume`: it reached where the lesson stood (or the
    // student jumped to there), so the lesson goes on from that word, a tap waits again, the end is the end again. Without: a new run takes over.
    // `still`: put back as it was but not set going (a help card opened: P.detour pauses and resumes the lesson itself).
    P.rvEnd = function (resume, still) {
      var rv = this._rv;
      if (!rv) return;
      this._rv = null;
      rv.gen++;
      if (rv.a) rv.a.pause();
      rv.clock.stop();
      var b = rv.board;
      b.clock = this.clock;
      b.spot(null);
      delete this.ui.dataset.revisit;
      this.audio = rv.main.audio;
      this.saySet(rv.main.say);
      this.focus(null);
      if (!resume) return;
      var m = rv.main.mode;
      this.clock.paused = rv.main.paused;
      if (still) {
        this.mode = m;
        this.ui.dataset.mode = m;
        return;
      }
      if (m === 'talking' || m === 'paused') {
        // he goes on from the word where the lesson stood (a student who had paused asked to hear it)
        this.mode = 'paused';
        this._resume = 'talking';
        this.resume();
      } else this.setMode(m); // a tap waits again; the end is the end again
      if (rv.main.view && b === this.board) b.glide(rv.main.view, 500);
    };
    // React: the steps bar is ui/StepsBar.jsx (its rail, dot, label, time and pointer). The engine keeps the model: which timeline, where the
    // student is (k, f), the peek and the hover, and paints by telling React what changed (this.win.steps), at most every 50 ms of lesson time.
    P.buildSteps = function () {
      if (!this.board) return;
      var tl = this.timeline();
      if (this._stepsTl === tl) return;
      this._stepsTl = tl;
      this.win.steps.set({
        segs: tl.segs.map(function (s) {
          return { ask: !!s.ask, grow: Math.max(1, s.end - s.t0) };
        }),
      });
      this._stepsPaint = null;
      this.paintSteps(true);
    };
    P.paintSteps = function (force) {
      this.paintSkip(); // "Skip reading" runs on the same clock (ADR 0077)
      if (this._stepsDemo) return; // the tour's demo bar: the lesson's own position must not repaint over it
      var bar = this.$ && this.$('.l5-steps');
      if (!bar || !this.board || this.modal.hidden) return;
      var tl = this.timeline();
      if (this._stepsTl !== tl) return this.buildSteps();
      var t = this.tNow(),
        k = this.segAt(t, tl),
        last = this._stepsPaint || {};
      if (
        !force &&
        last.t === Math.round(t / 50) &&
        last.k === k &&
        last.peek === this._stepsPeek &&
        last.w === bar.clientWidth
      )
        return;
      this._stepsPaint = { t: Math.round(t / 50), k: k, peek: this._stepsPeek, w: bar.clientWidth };
      var s = tl.segs[k],
        f = s ? Math.max(0, Math.min(1, (t - s.t0) / Math.max(1, s.end - s.t0))) : 0;
      var txt = mmss(t),
        tot = mmss(tl.total);
      // Keep the resume position (throttled: on a segment change or
      // every few seconds of play). Reaching the end clears it, so a
      // finished walk opens fresh next time.
      try {
        var wp = this._walkPosSave;
        if (!wp || wp.k !== k || t - wp.t > 4000) {
          this._walkPosSave = { k: k, t: t };
          var wkey = this._walkPosKey();
          if (wkey) {
            if (t >= tl.total - 500) localStorage.removeItem(wkey);
            else if (t > 0) localStorage.setItem(wkey, JSON.stringify({ t: Math.round(t), seg: k }));
          }
        }
      } catch (e) {
        /* storage is a convenience, never a requirement */
      }
      this.win.steps.set({
        k: k,
        f: f,
        w: bar.clientWidth,
        time: txt,
        of: T('player', 'stepsOf', { total: tot }),
        valuetext: s ? T('player', 'stepsValue', { title: s.title, time: txt, total: tot }) : '',
      });
      if (this.stepsKeys() && this._stepsHover == null)
        this.stepsTip(this._stepsPeek != null ? this._stepsPeek : k, null);
    };
    // The label above the rail: the step's title and when it starts, over segment k (at the pointer's x when there is one). Its words are the
    // lesson's (LC.stepTitle); the label never covers the board for long: it goes when the pointer leaves or the bar loses focus.
    P.stepsKeys = function () {
      var bar = this.$('.l5-steps');
      return document.activeElement === bar && bar.matches(':focus-visible');
    }; // focused from the keyboard (a click leaves no label behind)
    P.stepsTip = function (k, x) {
      var s = k == null ? null : this.timeline().segs[k];
      this.win.steps.set({
        peek: k == null ? null : k,
        tipTitle: s ? s.title : null,
        tipAt: s ? mmss(s.t0) : null,
        tipX: x == null ? null : x,
      });
    };
    // The pointer, from ui/StepsBar.jsx: hover shows the label; press and drag move it; release jumps (P.seekStep).
    P.stepsHover = function (k, x) {
      this._stepsHover = k;
      this.stepsTip(k, x);
    };
    P.stepsLeave = function () {
      this._stepsHover = null;
      this.stepsTip(this.stepsKeys() ? this.segAt(this.tNow()) : null, null);
    };
    P.stepsDrop = function (k) {
      this._stepsHover = null;
      this.stepsTip(null);
      if (k != null) this.seekStep(k);
    };
    P.stepsFocus = function (on) {
      this._stepsPeek = null;
      if (on) this.paintSteps(true);
      else if (this._stepsHover == null) this.stepsTip(null);
    };
    P.stepsWire = function () {
      var self = this;
      this.clock.tickers.push(function () {
        self.paintSteps();
      });
    };
    // React: the tabs, "+N more" and the phone's sheet are ui/RouteTabs.jsx; the bar's `hidden` and `open` stay the engine's (the intro shows it)
    P.paintRoutes = function () {
      var self = this,
        list = this.routeList(),
        bar = this.$('.l5-routes');
      this.paintProgress();
      if (list.length < 2) {
        bar.hidden = true;
        delete this.ui.dataset.routes;
        return;
      }
      bar.hidden = false;
      this.ui.dataset.routes = '1';
      if (this._routesOf !== this.lesson) {
        this._routesOf = this.lesson;
        this._routesSeq = (this._routesSeq || 0) + 1;
      }
      this.win.routes.set({
        of: this._routesSeq,
        label: T('ways', 'tabsLabel'),
        // A tab's width never changes as the lesson goes on, so the switch stays put: no step count inside it (P.paintProgress) and a
        // watched solution's tick takes its icon's place.
        tabs: list.map(function (r, i) {
          return {
            name: self.routeName(r),
            title: (r.way && plainMath(self.waySub(r.way))) || null,
            state: r.state,
            on: r === self.route,
            icon: r.state === 'done' ? iconSpec('check', 14) : self.routeIconSpec(r, 14),
            pick: function () {
              if (rt.matchMedia && rt.matchMedia(FOLD).matches)
                return void self.routeSheet(!bar.classList.contains('open'));
              self.switchRoute(r);
            },
          };
        }),
        // arrow keys walk the tabs when the focus came to them from the keyboard (a clicked tab leaves the arrows to the lesson: P.seekKey)
        onKey: function (e) {
          var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0,
            tabs = [].slice.call(bar.querySelectorAll('.l5-route')).filter(function (t) {
              return t.offsetParent;
            }),
            i = tabs.indexOf(document.activeElement);
          if (!d || i < 0 || !self._viaKey) return;
          e.preventDefault();
          tabs[(i + d + tabs.length) % tabs.length].focus();
        },
      });
      var cur = bar.children[list.indexOf(this.route)];
      if (cur && cur.scrollIntoView && bar.scrollWidth > bar.clientWidth)
        cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    P.launchWays = function () {
      // the launch card: every other way, one tap from here (Start is the standard solution). One row of small chips under
      // "Or go straight to", whatever the count: past what fits, the row scrolls sideways with a fade and an arrow at the edge that has
      // more (2026-11-27: the old list stacked them and, past three, scrolled them under a fade that also hid the second of two).
      // Each chip: its icon and name ("Alternate Solution 2"; ADR 0077); the way's own label in its tooltip and accessible name.
      // React: ui/LaunchCard.jsx.
      var self = this,
        list = this.routeList().slice(1);
      if (!list.length) {
        this._waysKey = '';
        return this.launchSet({ ways: null });
      }
      var rows = list.map(function (r, i) {
        var name = self.routeName(r),
          own = plainMath(self.waySub(r.way)),
          Own = own.charAt(0).toUpperCase() + own.slice(1);
        return {
          id: r.id,
          name: name,
          icon: wayLook(r.way).icon,
          title: name + (Own ? ' · ' + Own : ''),
          aria: name + (Own ? ': ' + Own : ''),
          open: function () {
            self.open(i + 1);
          },
        };
      });
      // the same chips are not set again (a new object would draw the card again)
      var key = JSON.stringify(rows);
      if (key === this._waysKey) return;
      this._waysKey = key;
      this.launchSet({ ways: { jump: T('ways', 'jump'), rows: rows } });
    };
    // A way's name that is longer than its row has room for ends at a whole word with "…" (owner, 2026-11-12: "Another way: perpendicular
    // axis the…" was cut mid-word by the css ellipsis), measured in place, again whenever the row's width changes (a phone turned, the tab
    // shown). A name holding maths is left whole to the css: cutting it between words could cut a formula.

    // ---------- controls ----------
    P.pause = function () {
      if (this._rv) return this.rvPause(true); // going back (P.revisit): its own voice and clock
      if (this.mode !== 'talking') return;
      this.clock.paused = true;
      if (this.audio) this.audio.pause();
      this._resume = this.mode;
      this.setMode('paused');
      var self = this,
        np = this._nudgePol;
      clearTimeout(this._pauseNudge);
      if (np && +np.pauseMs > 0)
        this._pauseNudge = setTimeout(function () {
          if (self.mode === 'paused') self.nudgeFlag('pause');
        }, +np.pauseMs); // sat paused on a step
    };
    P.resume = function () {
      if (this._rv) return this.rvPause(false);
      if (this.mode !== 'paused') return;
      this.an.pauseEnd('Resume');
      if (this._stopped) return this.retryRun(); // stopped on an error: Resume plays the step again (P.failed)
      this.stopSayStep(); // Resume during "say this step again": the lesson, not both voices at once
      // A clip paused before it had started (the hand raised in the first instant of a line) sits at 0:00, so "has it played yet"
      // can't gate this: that left the voice silent for the whole line after "Carry on" while the board went on. Only a clip the
      // pen is holding (it plays itself when released) or one that has finished stays quiet.
      clearTimeout(this._pauseNudge);
      this.clock.paused = false;
      if (this.audio && !this.audio.__held && !this.audio.ended && !this.modal.hidden)
        this.audio.play().catch(refusedBy(this.audio));
      this.setMode(this._resume || 'talking');
    };
    P.toggle = function () {
      if (this._choose) return; // the choice of solution is up: Space or Play must not start one behind it (P.chooseThen)
      this.closeMenu(false);
      if (this._rv) {
        if (this._rv.paused) this.an.pauseEnd('Resume');
        else this.an.pauseStart();
        return this.rvPause(!this._rv.paused);
      }
      if (this._dc) {
        var d = this._dc;
        d.paused = !d.paused;
        if (this.audio) {
          if (d.paused) this.audio.pause();
          else if (!this.audio.ended && !this.audio.__held) this.audio.play().catch(function () {});
        } // a held clip (the pen, a slower speed's pause) plays itself when let go
        this.playFace(d.paused ? 'resume' : 'pause');
        return;
      }
      if (this.mode === 'idle' || this.mode === 'done') return this.replay();
      if (this.mode === 'talking') {
        this.an.pauseStart();
        this.pause();
      } else if (this.mode === 'paused') this.resume();
    };
    // keep: this choice becomes the student's default for every lesson (the chooser's "Use for all lessons", ADR 0077); without it the switch
    // (the bar's, the card's) changes this lesson only (owner 2026-11-22). Resolves once the switch is done (or refused).
    P.switchLang = function (lang, keep) {
      if (lang === this.lang || lang === this._langWant) {
        if (keep && lang === this.lang) store(LANG_KEY, lang);
        return Promise.resolve();
      } // a double tap loads and restarts once
      var self = this;
      this._langWant = lang;
      return load(this.q.id, lang)
        .then(function (r) {
          // this language's lesson may be the first here to need these; the voice shouldn't start before them
          return Promise.all([
            r[0] ? self.molecules(r[0]).catch(function () {}) : null,
            r[0] && self._font
              ? self.moreFor([r[0], self.extra, self.q.options]).then(function () {
                  return self.outlinesFor(r[0]);
                })
              : null,
          ]).then(function () {
            return r;
          });
        })
        .then(function (r) {
          // "Stuck on a step?" open: that card ends first (wrapped up, its clock stopped), then the lesson carries on in the new language.
          // Switched under it, the card's clean-up re-paused the new run and put back the old clip and caption (audit 2026-11-10, finding 6).
          return self._dc && self._langWant === lang && r[0]
            ? self.leaveDetour().then(function () {
                return r;
              })
            : r;
        })
        .then(function (r) {
          if (self._langWant !== lang) return; // they picked another one meanwhile
          self._langWant = null;
          if (!r[0]) return;
          var lens = self.routeList().map(function (rt) {
            return rt.items.length;
          }); // each solution's length in the old language, before the new one's items replace them (below): kept as they are only when the two match
          // kept only once it has loaded: a choice saved before its file came could name a file that isn't there, and every lesson after
          // that opened on a failed load
          if (keep) store(LANG_KEY, lang); // the default only when the student asked for it (ADR 0077)
          track('qis_language', { lang: lang, all: keep ? 'yes' : 'no' });
          self.stopSayStep(); // a replay in the old language stops with it
          var onWay = self.route && self.route.way ? self.routeList().indexOf(self.route) : 0;
          var previousLang = self.lang;
          self.lang = lang;
          self.lesson = r[0];
          self.clips = r[1] || {};
          self.ui.dataset.lang = lang;
          self._placed = null;
          self._sig = (r[0] && r[0].notesSig) || null;
          self.stdNotes(); // this language's standard notes (ADR 0077)
          self.sharedSet = sharedSetOf(r[0]);
          self.teacherGender = (r[0].teacher && r[0].teacher.gender) || ''; // this file's teacher (both files carry the same)
          self.sharedReady = reactClips(self.sharedSet); // usually loaded already; a line said before it is in plays caption-only, never in another voice
          self.capsFor(); // this language's lesson may be voiced when the other was not (or the other way round)
          self.an.language(previousLang);
          self.warm(); // a lesson carrying on mid-way has no reset to do this
          // The board is the same in both languages (only what he says and the caption differ: guides/<qid>.<lang>.json), so a switch keeps the other
          // solutions as they stand, their progress and their finished boards; one whose steps do not match the new language's is begun again.
          self
            .routeList()
            .slice(1)
            .forEach(function (w, i) {
              if (w !== self.route && !(w.state !== 'new' && lens[i + 1] === w.items.length)) {
                w.state = 'new';
                w.S = null;
                w.view = w.last = null;
                if (w.board) w.board.clear();
              }
            });
          self.card();
          self.paintRoutes();
          if (self._loadFailed && !self.modal.hidden) self.showStatus('failed'); // its words to read, in the new language
          try {
            window.dispatchEvent(new CustomEvent('gs-lang', { detail: lang }));
          } catch (e) {} // the host's "… audio" label
          [self.el, self.modal].forEach(function (root) {
            root.querySelectorAll('.l5-langs button').forEach(function (b) {
              b.classList.toggle('on', b.dataset.lang === lang);
              b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
            });
          });
          var intro = self._intro;
          if (intro) {
            intro.drop();
            if (!self.modal.hidden) return self.playIntro(intro.I, intro.due, intro.then);
          } // the intro again, in this language
          if (self.modal.hidden)
            self.stop(); // changed from the launch card: nothing plays until the lesson is opened
          else {
            // Moving never changes the lesson (S26): a switch is the voice and the caption in the other language, from where the student is. At the
            // end card it stays the end card (it used to start the whole solution again, and the answers with it); on a way, that way from its
            // step, not from its top; mid-lesson, the step in hand again from its first word (its clip is the other language's).
            var cur = self.route || self.routeList()[0],
              same = lens[Math.max(0, self.routeList().indexOf(cur))] === cur.items.length,
              at = self.S && self.S.cps.length ? Math.min(self.S.idx, self.S.cps.length - 1) : -1;
            if (self.mode === 'idle') return;
            if (same && self.mode === 'done' && cur.state === 'done') return;
            if (same && at >= 0 && self.S.cps[at] && self.mode !== 'done') {
              var held = self.mode === 'paused'; // a student who paused stays paused: the line is ready from its first word, and Resume plays it
              self.rewindTo(at, { quiet: true });
              if (held) self.pause();
            } else if (onWay) self.startWay(self.routeList()[onWay] || self.routeList()[0]);
            else self.start();
          }
        });
    };
    P.setCtx = function (ctx) {
      this.ctx = ctx;
    };
    // Everything on the card and the header that the lesson file says (its thumbnail title, length, faster way) is
    // filled from the lesson in play, so switching language shows that language's lesson, not the first one loaded.
    P.card = function () {
      var L = this.lesson;
      this.launchSet({ thumbTitle: (L.poster && L.poster.title) || L.title || T('player', 'product') }); // React: ui/LaunchCard.jsx
      this.thumb();
      this.launchWays();
    };
    // The thumbnail's still (card 3, 2026-11-12): the lesson's own board just before his first question to the student, made from the lesson
    // by tools/make_thumbs.js when it is published (guides/thumbs/<qid>.webp; a draft's as <qid>.draft-<tag>.webp, tried first). Asked for
    // only now, after the page's first paint and with the card, at low priority; shown when it has decoded, so the branded board
    // under it never flashes away to nothing. No still (a new lesson before its first publish, a ?guide= fixture, a failed fetch): the branded
    // board stays. Board lines are English in both languages, so one still serves both.
    P.thumb = function () {
      // React: ui/LaunchCard.jsx tries these in order and shows the first that decodes
      var names = GUIDE ? [] : (DRAFT ? [this.q.id + DRAFT] : []).concat([this.q.id]),
        had = this._thumbFor;
      if (had === names.join()) return;
      this._thumbFor = names.join();
      // stillExpected: the bundle names a thumbnail for this lesson (in the platform, a path in its clips; elsewhere, any candidate), so
      // the card waits on a neutral block for it rather than showing the branded board first (2026-11-27). The board is for no still.
      var urls = names.map(function (n) {
        return curl('guides/thumbs/' + n + '.webp');
      });
      this.launchSet({
        stills: urls,
        stillExpected:
          urls.length > 0 &&
          (!QIS ||
            names.some(function (n, i) {
              return urls[i] !== rt.abs('guides/thumbs/' + n + '.webp');
            })),
      });
    };
    // Stop everything and go back to the start (the next open plays from the beginning)
    // The launch card after the lesson was opened: "Resume · step 5 of 14" with a progress bar, or "Watch again"
    P.launchState = function () {
      // the card speaks for the full solution, unless they left in the middle of another way (then it resumes that)
      var main = this.routeList()[0],
        onWay = this.route && this.route.way && (this.mode === 'talking' || this.mode === 'paused');
      var st = this.routeSteps(main),
        n = st.n,
        k = main === this.route ? st.k : st.k,
        mode =
          main === this.route ? this.mode : main.state === 'done' ? 'done' : main.state === 'new' ? 'idle' : 'paused';
      k = Math.max(1, Math.min(n, k));
      // React: ui/LaunchCard.jsx
      this.launchSet({
        startLabel: onWay
          ? T('ways', 'resume', { label: this.routeName(this.route) })
          : T('player', mode === 'idle' ? 'start' : mode === 'done' ? 'watchAgain' : 'resumeAt', { k: k, n: n }),
        progress: { shown: mode !== 'idle', width: mode === 'done' ? 100 : Math.round((100 * k) / n) },
        started: mode !== 'idle' && mode !== 'done',
      });
    };
    P.stop = function () {
      this.stopSayStep();
      this.run++;
      if (this._dc) {
        var dc = this._dc;
        this._dc = null;
        this.board.clock = this.clock;
        dc.stop();
      } // its waits let go: it unwinds, and finds a newer run
      if (this.audio) this.audio.pause();
      this.clock.paused = true;
      this.closeMenu(false);
      this.focus(null);
      this.hideChip();
      this.ciClose('gone', true);
      if (this.board) {
        // every solution back to not started, the full one on screen
        this.showRoute(this.routeList()[0]);
        this.routeList().forEach(function (r) {
          r.state = 'new';
          r.S = null;
          r.view = r.last = null;
          if (r.board) r.board.clear();
        });
        this.S = null;
      }
      this.trayShow(null);
      this.sayText('');
      this.setMode('idle');
      this.paintRoutes();
      this.launchState();
    };

    var players = {};
    // ---------- the first-time intro (ADR 0025; guides/intro.json) ----------
    // Before a device's first lesson, Mishra sir shows every control once, on the real player: a spotlight glides to the
    // real button, a hand taps it, demo lines are written on the real board in his handwriting, and the board is wiped
    // before the lesson starts. Everything it says and does is data (scenes → lines → steps on spoken words), so a new
    // feature is a new scene; a device that saw the intro before gets only the new scenes ("whatsNew", then the end).
    var INTRO_FORCE = (function () {
      try {
        return new URLSearchParams(qsearch()).get('intro');
      } catch (e) {
        return null;
      }
    })(); // ?intro=1 always, ?intro=0 never
    var INTRO_SEL = {
      board: '.l5-stage',
      question: '.l5-q',
      paths: '.l5-paths',
      raise: '.l5-raise',
      play: '.l5-play',
      restart: '.l5-restart',
      speed: '.l5-set-btn',
      cc: '.l5-cap',
      langs: '.l5-foot .l5-langs',
      captions: '.l5-cap',
      choices: '.l5-choices',
      notes: '.l5-saved',
      teacher: '.l5-av',
      close: '.l5-x',
      routes: '.l5-routes',
      flag: '.l5-flag',
      steps: '.l5-steps',
      ci: '.l5-ci',
    };
    var introP = null;
    function introData() {
      if (!introP) {
        var c = GD ? GD.shared('intro') : null;
        if (!c || !c.data || !Array.isArray(c.data.scenes)) return Promise.resolve(null);
        introP = Promise.resolve({ data: c.data, clips: { en: GD.audio('intro', 'en') } });
      }
      return introP;
    }
    // Which scenes this device should see now: all of them the first time; later, only scenes it hasn't seen (with the
    // "something new" line first and the closing scene last); none under automation (the lesson review's pictures).
    P.introDue = function (I, all) {
      // a scene whose lines are not all recorded in this language yet waits (it would play silent): it comes once voiced, as a new scene
      // (ADR 0077: the flag's scene was written before its voice). ?intro=1 (all) shows every scene, for a preview.
      var clips = (I.clips && I.clips.en) || {},
        lang = 'en';
      var voiced = function (s) {
        return (s.lines || []).every(function (l) {
          var say = l.say && l.say[lang],
            was = l.was && l.was[lang];
          return !say || !!clips[say] || (!!was && !!clips[was]);
        });
      };
      if (!all && this.ctx && this.ctx.tourDone) return { scenes: [], fresh: false };
      return { scenes: all ? I.data.scenes : I.data.scenes.filter(voiced), fresh: true };
    };
    // A lesson was opened: the intro first when it's due, then the lesson (or its faster way)
    P.begin = function (how) {
      var self = this,
        go = function () {
          self.go(how);
        };
      if (INTRO_FORCE === '0' || (navigator.webdriver && INTRO_FORCE !== '1')) return go();
      introData().then(function (I) {
        if (!I || self.modal.hidden) return go();
        var due = self.introDue(I, INTRO_FORCE === '1');
        if (!due.scenes.length) return go();
        self
          .moreFor(I.data)
          .then(function () {
            return self.outlinesFor(I.data);
          })
          .then(function () {
            if (self.modal.hidden) go();
            else self.playIntro(I, due, how);
          });
      }, go);
    };
    P.go = function (how) {
      if (typeof how === 'number' && this.routeList()[how]) this.switchRoute(this.routeList()[how]);
      else {
        this.start();
        if (!this._resumeDone) {
          this._resumeDone = true;
          this._resumeWalk();
        }
      }
    }; // a way asked for by number, else the full solution
    P.playIntro = async function (I, due, then) {
      var self = this,
        lang = 'en',
        scenes = due.scenes,
        token = this.reset(),
        skipped = false,
        done = false;
      this._introClips = I.clips[lang] || {};
      Object.keys(this._introClips)
        .slice(0, 40)
        .forEach(function (k) {
          decode(self._introClips[k]);
        }); // warm the first clips
      // the demo lines at the size a lesson's lines are read at (a lesson's camera frames its text column)
      var vw = this.narrow() ? 760 : 1150;
      this.board.setView({ x: 0, y: 0, w: vw, h: vw / this.board.aspect });
      var ov = this.introLayer(scenes.length),
        demo = { lines: {}, rows: {}, y: Y0 + 40, shown: [] },
        ended = false,
        modal = this.modal,
        scrollLock = modal.style.overflowY,
        scrollWas = modal.scrollTop;
      this._introSide = 'top';
      modal.style.overflowY = 'hidden'; // the lesson does not scroll under the student's finger while the tour points at things
      // Cleanup runs once: when the last line ends, or straight from Skip. (Skip used to wait for the line's await to
      // unwind, but a recorded line waits for its clip to end, and a paused clip never ends: the dim and the card stayed
      // over the lesson.)
      var finish = function () {
        if (ended) return;
        ended = true;
        modal.style.overflowY = scrollLock;
        if (modal.scrollTop !== scrollWas) modal.scrollTo({ top: scrollWas, behavior: 'auto' });
        ov.close();
        demo.shown.forEach(function (el) {
          el.hidden = true;
        });
        if (demo.routesDemo) {
          self.win.routes.set({ demo: null });
          delete self.ui.dataset.routes;
        }
        self._stepsDemo = false;
        self._stepsPaint = null;
        if (demo.stepsDemo) self.win.steps.set(demo.stepsDemo);
        if (demo.ciDemo) self.win.ci.set(demo.ciDemo);
        self.paintRoutes(); // a lesson that has other ways shows its real switch again
        self.trayShow(null);
        self.win.spots.set({ view: null });
        delete self.ui.dataset.tap;
        delete self.ui.dataset.intro;
        self._intro = null;
        self._introClips = null;
        self.syncRaise(); // "Didn't get it?" back to the lesson's own rule
        if (done || skipped) {
          if (self.ctx && self.ctx.onTourDone) self.ctx.onTourDone();
          if (!self.modal.hidden) self.go(then);
        }
      };
      this._intro = {
        I: I,
        due: due,
        then: then,
        skip: function () {
          if (skipped) return;
          skipped = true;
          self.run++;
          if (self.audio) self.audio.pause();
          finish();
        },
        drop: function () {
          self.run++;
          if (self.audio) self.audio.pause();
          finish();
        }, // gone without counting as seen (a language switch, a replay)
      };
      ov.skipBtn.onclick = function () {
        self._intro.skip();
      };
      this.ui.dataset.intro = '1';
      this.setMode('talking');
      this.headState('stateIntro');
      this.paintProgress(); // the lesson's steps step aside while the intro talks
      // the card's progress follows the voice itself: lines done in this scene, plus how far into this line's clip
      var pos = { j: 0, L: 1 },
        mine = {};
      Object.keys(this._introClips).forEach(function (k) {
        mine[self._introClips[k]] = 1;
      });
      (function tick() {
        if (ended) return;
        var a = self.audio,
          f =
            a && !a.ended && mine[a.getAttribute('src')] && a.duration > 0
              ? Math.min(1, a.currentTime / a.duration)
              : 0; // an ended clip (the last line's, still loaded while the next one's src is set) says nothing
        ov.progress((pos.j + f) / pos.L);
        requestAnimationFrame(tick);
      })();
      var line = function (ln) {
        var say = (ln.say && (ln.say[lang] || ln.say.en)) || '';
        // a line whose words changed (the UI moved on) keeps its recorded words in `was` until it is voiced again: that clip plays meanwhile,
        // never a silent line (there is no caption strip to read it from); the new clip wins as soon as it exists
        var was = ln.was && (ln.was[lang] || ln.was.en);
        return self.beat(token, {
          say: say,
          caption: lang === 'en' ? '' : ln.caption || '',
          src: self.src(say) || (was && self.src(was)) || null,
          noPoint: true,
          plan: function (ctx) {
            return self.introSteps(ctx, ln.steps || [], demo, ov, token);
          },
        });
      };
      try {
        if (!due.fresh && I.data.whatsNew) await line(I.data.whatsNew);
        for (var i = 0; i < scenes.length; i++) {
          ov.title(scenes[i], i);
          pos.L = Math.max(1, (scenes[i].lines || []).length);
          for (var j = 0; j < (scenes[i].lines || []).length; j++) {
            pos.j = j;
            await line(scenes[i].lines[j]);
          }
        }
        done = true;
      } catch (e) {
        if (e !== ABORT) console.error('intro', e);
      } finally {
        finish();
      }
    };
    // The steps of one spoken line, each on its word (`at`, words of either language; missing here → skipped), in order
    P.introSteps = function (ctx, steps, demo, ov, token) {
      var self = this,
        chain = Promise.resolve();
      var DRAWS = { write: 1, letters: 1, mark: 1, helpmark: 1, answer: 1, pick: 1 },
        SHOWS = { spot: 1, show: 1, tap: 1, menu: 1, drag: 1, buttons: 1, spots: 1 },
        firstSpot = steps.filter(function (x) {
          return x.do === 'spot';
        })[0],
        draws = steps.some(function (x) {
          return DRAWS[x.do];
        }),
        shows = steps.some(function (x) {
          return SHOWS[x.do] || DRAWS[x.do];
        }),
        onBoard = /^(board|choices)$|^line:/.test(demo.spotAt || '');
      if (demo.spotAt) {
        var later = firstSpot && firstSpot.at ? ctx.at(firstSpot.at, null) : 0;
        if (!firstSpot && draws && !onBoard) {
          demo.spotAt = 'board';
          ov.spot(this.introRect('board', demo), 5, function () {
            return self.introRect('board', demo);
          });
        } else if ((!firstSpot && !shows) || (firstSpot && firstSpot.target !== demo.spotAt && later > 600)) {
          demo.spotAt = null;
          ov.spot(null);
        }
      }
      steps
        .map(function (st, k) {
          return { st: st, k: k, t: st.at ? ctx.at(st.at, null) : 0 };
        })
        .filter(function (x) {
          return x.t != null;
        })
        .sort(function (a, b) {
          return a.t - b.t || a.k - b.k;
        })
        .forEach(function (x) {
          chain = chain
            .then(function () {
              return ctx.waitFor(x.t - 120);
            })
            .then(function () {
              if (token === self.run) return self.introStep(x.st, demo, ov);
            });
        });
      return chain;
    };
    // Where a target is, in the lesson's own pixels (the overlay's): a real control, or a demo line on the board.
    // `rad` is the control's own corner radius, so the spotlight takes its shape (a fixed rounded box around a pill or a
    // small button read as a loose square: user, 2026-10-25).
    P.introRect = function (target, demo) {
      var ui = this.ui.getBoundingClientRect(),
        m = /^line:(.+)$/.exec(target || '');
      if (m) {
        var bx = demo.lines[m[1]];
        if (!bx) return null;
        var st = this.$('.l5-stage'),
          r = st.getBoundingClientRect(),
          sb = this.stageBox(bx); // the stage's padding box is where the board is drawn
        if (!sb) return null;
        return {
          x: r.left + st.clientLeft - ui.left + sb.x,
          y: r.top + st.clientTop - ui.top + sb.y,
          w: sb.w,
          h: sb.h,
          rad: 10,
        };
      }
      var el = INTRO_SEL[target] && this.ui.querySelector(INTRO_SEL[target]);
      var r = el && el.getBoundingClientRect(),
        rad = el ? parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 : 0;
      if (r && r.width && r.height)
        return { x: r.left - ui.left, y: r.top - ui.top, w: r.width, h: r.height, rad: Math.min(rad, r.height / 2) };
      this._introWarned = this._introWarned || {};
      if (target !== 'none' && !this._introWarned[target]) {
        this._introWarned[target] = 1;
        if (window.console)
          console.warn('QIS intro: nothing to point at for "' + target + '" (' + (el ? 'hidden' : 'not found') + ')');
      }
      return null;
    };
    // The part of the lesson the student can see, in the intro layers' own coordinates: the whole of it on a laptop, a window onto the column
    // on a phone, whose lesson is taller than the screen and scrolls inside its modal.
    P.introVisible = function () {
      var m = this.modal,
        ui = this.ui,
        top = Math.max(0, m.getBoundingClientRect().top - ui.getBoundingClientRect().top);
      return { top: top, bottom: Math.min(ui.clientHeight, top + m.clientHeight) };
    };
    // What is being shown comes into view, the whole of it and no more (the nearest edge, not the middle); a thing taller than the screen
    // lines up its top. The student cannot scroll during the intro (playIntro), so this is the only scrolling there is.
    P.introReveal = function (target) {
      var self = this,
        ui = this.ui,
        sel = /^line:/.test(target || '') ? INTRO_SEL.board : INTRO_SEL[target];
      var still = rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var frames = function (n) {
        return new Promise(function (done) {
          (function tick() {
            if (n-- <= 0) return done();
            requestAnimationFrame(tick);
          })();
        });
      };
      var settle = function (sc, to) {
        return new Promise(function (done) {
          var n = 0;
          (function poll() {
            if (Math.abs(sc.scrollTop - to) < 1 || ++n > 45) return done();
            requestAnimationFrame(poll);
          })();
        });
      };
      // Every ancestor that scrolls (the phone's modal, the laptop's side column) brings the thing into view, the nearest edge.
      // It waits two frames first: a control that was just shown (the notes, the steps) has not laid out yet, and measured too soon
      // it looked already in view (the notes card sat half cut off at the foot of the side column).
      var reveal = function () {
        var el = sel && ui.querySelector(sel);
        if (!el || el.hidden) return Promise.resolve(false);
        var cd = self.introMobile() && ui.querySelector('.l5-intro-card'),
          under = cd ? cd.offsetHeight + 16 : 0, // a phone: the card sits over the foot of the screen, so what is shown stops above it
          jobs = [];
        for (var sc = el.parentElement; sc && sc !== ui.parentElement; sc = sc.parentElement) {
          if (!/(auto|scroll)/.test(getComputedStyle(sc).overflowY) || sc.scrollHeight <= sc.clientHeight + 1) continue;
          var mr = sc.getBoundingClientRect(),
            r = el.getBoundingClientRect(),
            pad = 12,
            d = 0;
          if (r.top < mr.top + pad) d = r.top - mr.top - pad;
          else if (r.bottom > mr.bottom - pad - under)
            d = Math.min(r.bottom - mr.bottom + pad + under, r.top - mr.top - pad);
          var to = Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, sc.scrollTop + d));
          if (Math.abs(to - sc.scrollTop) < 2) continue;
          sc.scrollTo({ top: to, behavior: still ? 'auto' : 'smooth' });
          jobs.push(settle(sc, to));
        }
        return Promise.all(jobs).then(function () {
          return jobs.length > 0;
        });
      };
      return frames(2)
        .then(reveal)
        .then(function (moved) {
          return moved ? frames(1).then(reveal) : null; // once more: the scroll can change what lies below it
        });
    };
    // The card never moves on its own. A laptop: pinned to the top (CSS). A phone, either way up: pinned to the bottom of what can be seen (a
    // column layout scrolls inside its modal and the card lives in the lesson's own coordinates, so it is re-set every frame), with room left
    // under the lesson so the last thing can scroll clear of it; whatever is spotlit is scrolled to sit above it (P.introReveal). Only when
    // nothing can scroll it clear (the scaled laptop layout, whose foot is the screen's foot) does it go to the top for that one spotlight, so
    // it never hides what is shown. (owner 2026-11-27)
    P.introMobile = function () {
      return PHONE_DEVICE || this.smallStage() || this.strip();
    };
    P.introCard = function () {
      var cd = this.ui.querySelector('.l5-intro-card');
      if (!cd || !this.introMobile()) return;
      var vis = this.introVisible(),
        h = cd.offsetHeight,
        w = cd.offsetWidth,
        mid = this.ui.clientWidth / 2,
        box = this._introTrack ? this._introTrack() : null,
        topY = vis.top + 8,
        botY = Math.max(topY, vis.bottom - 8 - h);
      if (this.ui.dataset.layout === 'phone' && this._introRoom !== h) {
        this._introRoom = h;
        this.ui.style.paddingBottom = 'calc(10px + ' + (h + 20) + 'px)';
      }
      var under = function (y) {
        if (!box || box.x >= mid + w / 2 + 8 || box.x + box.w <= mid - w / 2 - 8) return 0;
        return Math.max(0, Math.min(y + h + 8, box.y + box.h) - Math.max(y - 8, box.y));
      };
      cd.style.top = (under(botY) > 0 && under(topY) === 0 ? topY : botY) + 'px';
    };
    P.introRoomOff = function () {
      this._introRoom = null;
      this._introTrack = null;
      this.ui.style.paddingBottom = '';
    };
    P.introStep = function (st, demo, ov) {
      var self = this,
        b = this.board,
        TONE = rt.WB.TONE,
        lang = 'en';
      var tone = function (t) {
        return t === 'good' ? TONE.good : t === 'bad' ? TONE.bad : t === 'accent' ? TONE.accent : undefined;
      };
      var write = function (text, x, y, color) {
        var l = b.line(text, x, y, { size: SIZE, color: color });
        return b.draw(l.paths, b.paceFor(l.paths, 900)).then(function () {
          return l.box;
        });
      };
      switch (st.do) {
        case 'spot': {
          if (demo.ciDemo && st.target !== 'ci' && !/^line:/.test(String(st.target))) {
            this.win.ci.set(demo.ciDemo);
            demo.ciDemo = null;
          }
          if (demo.stepsDemo && st.target !== 'steps') {
            this._stepsDemo = false;
            this._stepsPaint = null;
            this.win.steps.set(demo.stepsDemo);
            demo.stepsDemo = null;
          }
          var aim = st.target,
            me = this;
          demo.spotAt = aim === 'none' ? null : aim;
          return this.introReveal(aim).then(function () {
            me._introTrack =
              aim === 'none'
                ? null
                : function () {
                    return me.introRect(aim, demo);
                  };
            me.introCard();
            return ov.spot(
              aim === 'none' ? null : me.introRect(aim, demo),
              st.pad,
              aim === 'none'
                ? null
                : function () {
                    return me.introRect(aim, demo);
                  },
            );
          });
        }
        case 'tap':
          return ov.tap(this.introRect(st.target, demo));
        case 'drag': {
          // the hand drags the real board a little, and it springs back
          var r = this.introRect(st.target, demo),
            v0 = Object.assign({}, b.view);
          return ov
            .drag(r, function () {
              return b.glide({ x: v0.x - v0.w * 0.06, y: v0.y - v0.h * 0.04, w: v0.w, h: v0.h }, 700);
            })
            .then(function () {
              return b.glide(v0, 600);
            });
        }
        case 'write': {
          var y = demo.y;
          demo.y += LH * 1.25;
          return write(st.board, X0, y).then(function (box) {
            demo.lines[st.id] = box;
            demo.ys = demo.ys || {};
            demo.ys[st.id] = y;
          });
        }
        case 'answer': {
          var on = demo.lines[st.after];
          if (!on) return;
          return write(st.board, on.x + on.w + 22, (demo.ys || {})[st.after], tone(st.tone)).then(function (box) {
            demo.lines[st.after] = rt.WB.union(on, box);
          });
        }
        case 'letters': {
          // a row of option letters, each its own thing ("opts:A"), so marks can cross them out one by one;
          // `plain`: the items as written (answer candidates), spaced by their own width. The row as a whole is "<id>".
          // (candidates sit a little lower and further apart: each gets a circle round it, clear of the line above)
          var yy = demo.y + (st.plain ? LH * 0.45 : 0),
            xx = X0 + 30,
            row = (demo.rows[st.id] = []);
          demo.y += LH * (st.plain ? 1.9 : 1.25);
          return (st.items || []).reduce(function (p, it) {
            return p.then(function () {
              var x = xx;
              return write(st.plain ? it : '(' + it + ')', x, yy).then(function (box) {
                demo.lines[st.id + ':' + it] = box;
                row.push(box);
                demo.lines[st.id] = rt.WB.union(demo.lines[st.id] || null, box);
                xx = st.plain ? box.x + box.w + 150 : x + 96;
              });
            });
          }, Promise.resolve());
        }
        case 'spots': {
          // answer on the board: the real circled spots (same markup as makeSpots) over a row's items
          var wrap = this.$('.l5-spots'),
            ps = this.toStage(b.view),
            its = demo.rows[st.on] || [];
          this.win.spots.set({ view: null });
          wrap.classList.remove('out', 'nudge', 'hello');
          demo.spots = [];
          if (st.close || !its.length || !ps) {
            delete this.ui.dataset.tap;
            return;
          }
          this.ui.dataset.tap = 'on'; // the compact answer bar with accent keys, as in a board ask
          this._spotsSeq = (this._spotsSeq || 0) + 1; // React: the same spots as an ask's (ui/Spots.jsx), placed here
          this.win.spots.set({
            view: {
              kind: 'intro',
              seq: this._spotsSeq,
              keep: null,
              items: its.map(function (bx, i) {
                return { key: KEYS[i], path: loopPath(i), tried: false, delay: 120 + i * 80 };
              }),
            },
          });
          var made = [].slice.call(wrap.children);
          demo.spots = its.map(function (bx, i) {
            var sp = made[i];
            var d = Math.min(Math.max(56, (Math.max(bx.w, bx.h) * ps.k + 22) / 0.8), 160); // the loop is 80% of the spot: round the whole candidate, with air
            var x = ps.ox + (bx.x + bx.w / 2 - ps.v.x) * ps.k,
              y = ps.oy + (bx.y + bx.h / 2 - ps.v.y) * ps.k,
              key = sp.querySelector('.l5-spot-key');
            sp.style.left = x - d / 2 + 'px';
            sp.style.top = y - d / 2 + 'px';
            sp.style.width = sp.style.height = d + 'px';
            key.style.left = d * 0.85 - 10.5 + 'px';
            key.style.top = d * 0.15 - 10.5 + 'px'; // top right, as a spot with room around it
            return sp;
          });
          void wrap.offsetWidth;
          wrap.classList.add('hello'); // they ping once, as on a first board ask
          return new Promise(function (r) {
            setTimeout(r, 450);
          });
        }
        case 'mark': {
          var bx = demo.lines[st.on];
          if (!bx) return;
          return b.draw(b.mark(st.kind || 'underline', bx, { tone: st.tone || 'accent', pad: 6 }), 420);
        }
        case 'helpmark': {
          // the small "?" after a line that has a simpler explanation (as in a lesson)
          var hb = demo.lines[st.on];
          if (!hb) return;
          var x = hb.x + hb.w + 26,
            y2 = hb.y + hb.h * 0.55;
          var ring = b.mark('circle', { x: x - 9, y: y2 - 13, w: 18, h: 24 }, { tone: 'accent', pad: 2, size: 3 }),
            qm = b.text('?', x - 8, y2 + 10, { size: 26, color: TONE.accent, layer: b.over });
          demo.lines[st.on] = rt.WB.union(hb, { x: x - 14, y: y2 - 18, w: 30, h: 34 });
          return b.draw(ring.concat(qm.paths), 450);
        }
        case 'menu':
          if (st.close) return ov.menu(null);
          return ov.menu(
            this.introRect(st.target, demo),
            (st.items || []).map(function (it) {
              return {
                icon: iconSpec(it.icon || 'arrow', 13),
                small: it.small || '',
                text: (it.text && (it.text[lang] || it.text.en)) || '',
              };
            }),
          );
        case 'buttons': {
          // the real answer bar, with demo choices (nothing behind them)
          var box = this.trayShow(st.close ? null : { kind: 'intro', choices: st.choices || [] });
          if (!st.close) this.trayMath(box);
          else this.trayLayout();
          return;
        }
        case 'pick': {
          // the hand picks a button, or (`board`) its spot on the board; both show it, one control in two places
          var bt = this.$('.l5-choices').querySelectorAll('button')[st.i],
            sp = st.board && demo.spots && demo.spots[st.i],
            at = sp || bt;
          if (!at) return;
          var ui = this.ui.getBoundingClientRect(),
            q = at.getBoundingClientRect();
          return ov.tap({ x: q.left - ui.left, y: q.top - ui.top, w: q.width, h: q.height }).then(function () {
            if (bt)
              self.viewSet(self.win.tray, {
                marks: Object.assign({}, (self.win.tray.get().view || {}).marks, {
                  [st.i]: { ok: st.ok, icon: iconSpec(st.ok ? 'check' : 'x', 11) },
                }),
              }); // the marks add up (the intro: A red, then B green)
            if (sp)
              self.viewSet(self.win.spots, {
                marks: Object.assign({}, (self.win.spots.get().view || {}).marks, {
                  [st.i]: { ok: st.ok, dim: false },
                }),
              });
          });
        }
        case 'show': {
          // a control that only appears later in a lesson (the notes page), shown while it's talked about
          var el = INTRO_SEL[st.target] && this.ui.querySelector(INTRO_SEL[st.target]);
          if (st.target === 'routes' && el && !el.children.length) {
            // a lesson with one solution: a look at the switch, gone with the intro
            this.win.routes.set({
              demo: [
                { icon: iconSpec('list', 14), name: T('ways', 'full'), on: true },
                { icon: iconSpec('zap', 14), name: T('board', 'wayShortcut'), on: false },
              ],
            });
            this.ui.dataset.routes = '1';
            demo.routesDemo = el;
          }
          if (st.target === 'ci' && !demo.ciDemo) {
            demo.ciDemo = Object.assign({}, this.win.ci.get());
            this.win.ci.set({
              card: { state: 'card', timed: false, yes: function () {}, unclear: function () {} },
            });
            var cardEl = this.$('.l5-ci'),
              entering = cardEl && cardEl.getAnimations ? cardEl.getAnimations() : [];
            return Promise.all(
              entering.map(function (a) {
                return a.finished.catch(function () {});
              }),
            );
          }
          if (st.target === 'steps' && !demo.stepsDemo) {
            this._stepsDemo = true;
            demo.stepsDemo = Object.assign({}, this.win.steps.get());
            this.win.steps.set({
              segs: [{ grow: 2 }, { grow: 3 }, { grow: 2, ask: true }, { grow: 3 }, { grow: 2 }, { grow: 3 }],
            });
            this.win.steps.set({
              k: 2,
              f: 0.45,
              w: el ? el.clientWidth : 0,
              time: '0:42',
              of: T('player', 'stepsOf', { total: '2:10' }),
              valuetext: '',
              peek: null,
              tipTitle: null,
            });
          }
          if (el && el.hidden) {
            el.hidden = false;
            demo.shown.push(el);
          }
          return;
        }
        case 'clear': {
          // the eraser takes the demo off the board
          ov.menu(null);
          var g = [];
          [b.under, b.notes, b.ink, b.over].forEach(function (Lr) {
            g = g.concat([].slice.call(Lr.childNodes));
          });
          return g.length ? b.erase([g], 900) : null;
        }
      }
    };
    // The overlay, in two layers around the captions (which stay lit, so it reads as him talking): below them the dim
    // with one bright hole (the spotlight) that glides between targets; above them the spotlight's glowing ring, the hand
    // that taps, the demo menu and the card with the scene's name, its progress and "Skip". (One layer put the ring of a
    // spot near the bottom, the answer bar or "Didn't get it?", behind the captions: user, 2026-10-25.)
    P.introLayer = function (n) {
      // React: the two layers' markup, the card's words and the demo menu (ui/IntroLayer.jsx); the engine keeps all the motion
      var self = this,
        ui = this.ui,
        layer = rt.ui.intro({ n: n, hand: fillSpec('hand-pointing', ''), skip: T('player', 'skipIntro') });
      ui.appendChild(layer.host);
      var root = layer.host.querySelector('.l5-intro'),
        top = layer.host.querySelector('.l5-intro-top'),
        menuSeq = 0;
      var spot = root.querySelector('.l5-intro-spot'),
        ring = top.querySelector('.l5-intro-ring'),
        hand = top.querySelector('.l5-intro-hand'),
        menu = top.querySelector('.l5-intro-menu');
      var card = top.querySelector('.l5-intro-card'),
        dots = top.querySelector('.l5-intro-bar');
      var reduce = rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var wait = function (ms) {
        return new Promise(function (r) {
          setTimeout(r, reduce ? 0 : ms);
        });
      };
      var handAt = null,
        lit = null,
        nowSeg = null,
        nowMax = 0,
        follow = null,
        padNow = 5,
        closed = false;
      var moveHand = function (x, y) {
        // the fingertip of the icon sits at (x, y)
        var first = !handAt;
        handAt = { x: x, y: y };
        if (first) {
          hand.style.transition = 'none';
          hand.style.transform = 'translate(' + ui.clientWidth * 0.7 + 'px,' + (ui.clientHeight + 40) + 'px)';
          void hand.offsetWidth;
          hand.style.transition = '';
        }
        top.classList.add('hand-on');
        hand.style.transform = 'translate(' + (x - 13) + 'px,' + (y - 4) + 'px)';
        return wait(first ? 750 : 620);
      };
      var place = function (r, pad) {
        var fresh = spot.classList.contains('off');
        lit = { x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad };
        [spot, ring].forEach(function (el) {
          if (fresh) el.style.transition = 'none';
          el.style.left = lit.x + 'px';
          el.style.top = lit.y + 'px';
          el.style.width = lit.w + 'px';
          el.style.height = lit.h + 'px';
          el.style.borderRadius = (r.rad || 0) + pad + 'px';
        });
        if (fresh) {
          void spot.offsetWidth;
          [spot, ring].forEach(function (el) {
            el.style.transition = '';
          });
        }
        [spot, ring].forEach(function (el) {
          el.classList.remove('off');
        });
      };
      (function trackTarget() {
        if (closed) return;
        self.introCard();
        var r = follow && lit ? follow() : null;
        if (
          r &&
          (Math.abs(r.x - padNow - lit.x) > 1 ||
            Math.abs(r.y - padNow - lit.y) > 1 ||
            Math.abs(r.w + 2 * padNow - lit.w) > 1 ||
            Math.abs(r.h + 2 * padNow - lit.h) > 1)
        )
          place(r, padNow);
        requestAnimationFrame(trackTarget);
      })();
      return {
        skipBtn: top.querySelector('.l5-intro-skip'),
        // A new scene: the card stays where it is and only its icon and words change (it used to replay its whole
        // entrance on every scene, which read as the card being rebuilt each step: user, 2026-10-25)
        title: function (sc, i) {
          if (!card.classList.contains('in'))
            card.classList.add('in'); // the entrance, once
          else {
            card.classList.remove('swap');
            void card.offsetWidth;
            card.classList.add('swap');
          }
          // the scene's own icon (filled, it reads better small) in the colour of the control it teaches
          layer.set({
            scene: {
              i: i,
              icon: fillSpec(String(ICONS[sc.icon] || sc.icon || 'arrow-right').replace(/^fill:/, ''), 'l5-i'),
              tone: sc.color || 'accent',
              title: (sc.title && sc.title.en) || '',
              of: i + 1 + ' of ' + n,
            },
          }); // English on screen (ADR 0039)
          [].forEach.call(dots.children, function (d, k) {
            d.firstChild.style.width = k < i ? '100%' : '0';
          });
          nowSeg = dots.children[i];
          nowMax = 0;
          top.classList.remove('hand-on');
        },
        // how far into this scene the voice is (0..1); the current segment follows it, so it never runs ahead or lags
        // never backwards within a scene: a clip that restarts or reloads between lines used to empty the segment and fill it again
        progress: function (f) {
          if (!nowSeg) return;
          nowMax = Math.max(nowMax, Math.max(0, Math.min(1, f)));
          nowSeg.firstChild.style.width = (nowMax * 100).toFixed(1) + '%';
        },
        spot: function (r, pad, track) {
          if (!r) {
            follow = null;
            spot.classList.add('off');
            ring.classList.add('off');
            lit = null;
            return wait(300);
          }
          padNow = pad == null ? 5 : pad;
          follow = track || null;
          place(r, padNow);
          return wait(450);
        },
        tap: function (r) {
          if (!r) return Promise.resolve();
          return moveHand(r.x + r.w / 2, r.y + r.h / 2).then(function () {
            hand.classList.remove('press');
            void hand.offsetWidth;
            hand.classList.add('press');
            return wait(520);
          });
        },
        drag: function (r, during) {
          if (!r) return Promise.resolve();
          var x = r.x + r.w * 0.55,
            y = r.y + r.h * 0.55;
          return moveHand(x, y)
            .then(function () {
              hand.classList.add('hold');
              hand.style.transform = 'translate(' + (x - 13 - r.w * 0.08) + 'px,' + (y - 4 - r.h * 0.05) + 'px)';
              return Promise.all([during(), wait(700)]);
            })
            .then(function () {
              hand.classList.remove('hold');
            });
        },
        menu: function (r, items) {
          // items: [{ icon, small, text }]
          if (!r || items == null) {
            layer.set({ menu: null });
            return;
          }
          top.classList.remove('hand-on'); // the tap is done: the hand steps aside so it doesn't cover the menu
          if (lit)
            r = { x: Math.min(r.x, lit.x), y: Math.min(r.y, lit.y), w: Math.max(r.w, lit.w), h: Math.max(r.h, lit.h) }; // clear of the ring, not on it
          layer.set({ menu: { seq: ++menuSeq, items: items } });
          mathIn(menu);
          var half = menu.offsetWidth / 2 + 8,
            below = r.y + r.h + 10,
            vis = self.introVisible(),
            cdh = self.introMobile() ? card.offsetHeight + 8 : 0; // a phone's card sits over the foot: the menu stays above it
          vis.bottom -= cdh;
          menu.style.left = Math.max(half, Math.min(ui.clientWidth - half, r.x + r.w / 2)) + 'px';
          menu.style.top =
            (below + menu.offsetHeight > vis.bottom - 8 ? Math.max(vis.top + 8, r.y - menu.offsetHeight - 10) : below) +
            'px';
          menu.classList.remove('pop');
          void menu.offsetWidth;
          menu.classList.add('pop');
          return wait(300);
        },
        close: function () {
          closed = true;
          follow = null;
          self.introRoomOff();
          [root, top].forEach(function (el) {
            el.classList.add('bye');
          });
          setTimeout(
            function () {
              layer.destroy();
            },
            reduce ? 0 : 320,
          );
        },
      };
    };

    var mounting = {};
    var SKELETON =
      '<div class="gs-skel" aria-busy="true"><i class="gs-skel-thumb"></i><div class="gs-skel-body"><div class="gs-skel-text"><i class="gs-skel-title"></i><i class="gs-skel-line"></i><i class="gs-skel-line short"></i></div><div class="gs-skel-actions"><i class="gs-skel-start"></i><i class="gs-skel-way"></i></div></div></div>';
    // A question with no lesson, said plainly and truly from data (guides/language.json card.none, card.noneSub). It used to load the old
    // player (js/guided.js) only for it to type "Guided lesson coming soon. This prototype has one for Q1 only." into the tab: an old name,
    // untrue, and out of tools/check_code.py's reach (product critique 2026-11-12, finding 15). Nothing else is loaded for it.
    // React: the "no lesson" and "could not load" cards (ui/MountCards.jsx), in the tab's place; their words once the language data is in
    function noLesson(container) {
      var card = rt.ui.noLesson({ iconSpec: iconSpec });
      container.innerHTML = '';
      container.appendChild(card.host);
      var put = function () {
        card.set({ title: T('card', 'none'), sub: T('card', 'noneSub') });
      };
      (LC.language() ? Promise.resolve() : loadLanguage()).then(put, put);
    }
    function mountFailed(container, again) {
      var card = rt.ui.loadFailed({ retryPath: RETRY_PATH }, again);
      container.innerHTML = '';
      container.appendChild(card.host);
      rt.GSLoad.language().then(function (d) {
        // its words are data; with no data the arrow alone still says it
        var st = (d && d.status) || {};
        card.set({ text: st.noPlayer || '', retry: st.retry || '' });
      });
    }
    rt.Lesson5 = {
      holds: HOLDS,
      camera: CAM,
      rests: RESTS,
      restPlan: restPlan,
      checkins: CHECKINS,
      late: LATE,
      activity: ACTS,
      framePlans: FRAMES,
      player: function (qid) {
        return players[qid];
      },
      // does this question have a lesson the Guided tab would play? (the host's "similar question" asks before it goes there)
      has: function (qid) {
        return langsFor(qid).then(
          function (l) {
            return !!(l && l.length);
          },
          function () {
            return false;
          },
        );
      },
      _held: function () {
        return { clips: Object.keys(held).length, bytes: heldBytes, shapes: Object.keys(decoded).length };
      }, // tests: what the voice keeps in memory
      timing: function (src, say) {
        return decode(src).then(function (shape) {
          return shape && analyse(shape, say);
        });
      }, // tests: the estimated word times of a clip   // tools/render_lesson.js speeds up its clock to take review pictures
      mount: function (container, q, ctx) {
        if (players[q.id]) {
          players[q.id].setCtx(ctx);
          players[q.id].into(container);
          return;
        } // the lesson view itself lives on <body>
        container.innerHTML = SKELETON;
        // One load per question. A second tap on the tab while this one runs used to load and build a second player (and a third…):
        // it only says where the card should go now that the page has redrawn.
        if (mounting[q.id]) {
          mounting[q.id].container = container;
          mounting[q.id].ctx = ctx;
          return;
        }
        var job = (mounting[q.id] = { container: container, ctx: ctx });
        langsFor(q.id)
          .then(function (langs) {
            if (!langs.length) {
              delete mounting[q.id];
              return noLesson(job.container);
            }
            var want = store(LANG_KEY),
              lang = langs.indexOf(want) >= 0 ? want : langs.indexOf('hi') >= 0 ? 'hi' : langs[0];
            // the saved language first; if its file isn't there, another this lesson lists, rather than no lesson at all
            var order = [lang].concat(
              langs.filter(function (l) {
                return l !== lang;
              }),
            );
            var first = function (i) {
              return load(q.id, order[i]).then(function (r) {
                return r[0] || i + 1 >= order.length ? ((lang = order[i]), r) : first(i + 1);
              });
            };
            // the player's own words are data (guides/language.json): its controls are built with them, so they come first
            return Promise.all([first(0), LC.language() ? null : loadLanguage().catch(function () {})]).then(
              function (x) {
                var r = x[0];
                // a lesson the index lists but that didn't arrive is a bad network, not an old lesson
                if (!r[0]) throw new Error('lesson did not load');
                delete mounting[q.id];
                if (r[0].format !== 5) return noLesson(job.container); // older formats: their player was retired 2026-11-20
                players[q.id] = new Player(q, r[0], r[1], r[2], job.ctx, langs, lang);
                if (job.container.isConnected) players[q.id].into(job.container);
              },
            );
          })
          .catch(function (e) {
            console.warn(e);
            delete mounting[q.id];
            mountFailed(job.container, function () {
              job.container.innerHTML = SKELETON;
              var G = rt.GSData,
                fresh = G && G.retry ? G.retry() : G && G.refresh ? G.refresh() : null;
              Promise.resolve(fresh).then(function () {
                rt.Lesson5.mount(job.container, q, job.ctx);
              });
            });
          });
      },
      stopAll: function () {
        Object.keys(players).forEach(function (k) {
          var p = players[k];
          if (p) {
            if (!p.modal.hidden) p.close();
            else p.pause();
          }
        });
      },
      _players: players,
    };
  })();
}
