// Ported from the old iframe player (js/hand-moves.js);
/* eslint-disable */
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
  /* His hand's further moves (ADR 0051 amendment, 2026-11-11): what a teacher's hand does that the first vocabulary (ADR 0046) could not.
   *
   * The owner's goal: "the student must SEE what the voice says". Round 3's thirty reports named, sentence by sentence, what a good
   * teacher's hand would do (docs/research/2026-11-11-teacher-hand-moves.md). Most of it the old moves already do; four things they can't:
   *   1. a table's cell as a target ("the same fifteen as in the table", "sixty is the O2 from all of it"): refs `cell:<row>.<col>`
   *      for lasers and every hand move, and `cell:` names in a `draws` show, so a row is filled cell by cell on the words that say each;
   *   2. a cell of the QUESTION's own table, as he reads it ("at twenty minutes, forty five"): `qcell:<row>.<col>` (or `qcell:<t>/<row>.<col>`
   *      for the question's t-th table), for lasers and marks (the question's laser);
   *   3. a free rough sketch for any lesson, with or without a picture of its own: `{"do": "rough", "scene": <any engine scene>}` (a quick
   *      graph, a number line or sign chart, two cases side by side, a free-body sketch) or `{"do": "rough", "bar": {...}}` (a part and its
   *      whole), laid out by the diagram engine, placed in measured free space beside what it is about, and gone after its line;
   *   4. a strike (or any mark) inside a rough note: a rough note gets an `id`, and `note:<id>/<text>` names a part of it.
   * And one more the reviewers asked for in five lessons: `{"do": "link", "from": ref, "to": ref}`, a curved arrow between two things that
   * bends round the writing instead of crossing it, double-headed with `both`, ringing both ends with `ring`. "The same fifteen as in
   * the table", the mirror swapping C2 and C6, "the power comes in front". Plus `line:<id>/<text>#<n>`: the nth time a text is on a line.
   *
   * Everything here is his hand: red, in the tool layer (Board.handGroup), never on the notes page, gone on a rewind (P.clearHands: each
   * group is in S.hands). A per-cell reveal is the board's own ink: the table is the notes. No coordinates in the data, no words in this
   * code (labels come from the lesson's data), no question ids.
   *
   * The hooks in js/lesson5.js are one line each: P.handMove asks HandMoves.claim (a move of this file runs instead of the switch),
   * P.resolveRef asks HandMoves.ref (new ref kinds), P.drawPart asks HandMoves.cells (a show naming cells). Without this file the player
   * plays as before: the hooks are guarded. The validator's side is tools/hand_moves.py (the same grammar, rules in tools/rules/hand-moves.json).
   * Trials only for now (owner, 2026-11-11: "we will try them and keep them if they are actually and genuinely good"): `?trial=<name>`
   * lays the moves over a lesson.
   */
  (function () {
    'use strict';
    // The board's writing row (LH in js/lesson5.js): the row the next line takes is kept free, as P.notePlace keeps it. Read from the player's
    // own constant would need it exported.
    var ROW = 56;
    // Rough sketches: the room the engine lays one out in, by `size`; on a phone it may be set smaller to find a free place in view
    var ROOM = { small: [300, 190], medium: [400, 250], large: [520, 320] },
      SCALES = [1, 0.93, 0.85, 0.7],
      GAP = 26;
    // The least a rough sketch is drawn at, so it is noticed and read (rh5 review §6b: Q81's fold sketch was "small, I never noticed it"):
    // its smallest writing in board units (the camera never shows the board below READABLE, 0.554 px a unit, so 26 is at least 14 px on any
    // screen), its width, and a panel's width in a two-case sketch. A phone's smaller try never goes under it. rules/hand-moves.json
    // rough.floor (tools/hand_moves.py --test fails if the two differ).
    var FLOOR = { text: 26, w: 260, panel: 190 };
    var NAMED = 1.2; // a named rough note (one he marks inside: TRIALS-B) at this times his notes' size: 28 → 34, about the board's own 36
    var BAR = { size: 26, h: 50, minW: 300, pad: 14 }; // a part-and-whole bar: its text size, height, least width, room round each value
    var LOG = []; // what each move did, for the tests (as Lesson5.activity is for the pen)

    function union(a, b) {
      return rt.WB.union(a, b);
    }
    function hits(a, b) {
      return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    }
    function inside(a, v) {
      return a.x >= v.x && a.y >= v.y && a.x + a.w <= v.x + v.w && a.y + a.h <= v.y + v.h;
    }
    // What of the board the student sees with the teacher's view `v` (default the one the camera is going to): a stage whose shape is outside
    // the camera's range shows the view letterboxed (Board.viewMap), so a phone sees more board above and below the view than v says (Q77 at
    // 390 px: a 612 x 688 view showed 916 units down), and a band over the top (inset) hides what is above it. The board's own mapping, one
    // rule. `toView(p, r)`: the view the camera must take to show r so (same scale).
    function visible(p, v) {
      if (p.seen) return p.seen(v); // the player's own rule (js/lesson5.js P.seen); below, the same for an older player
      v = v || p.teacherView || p.board.view;
      var m = p.board.viewMap && p.board.viewMap(null, null, v);
      if (!m) return v;
      if (p.board.inset > 0) {
        // the band covers the stage's top bandPx: the board shows from under it to the view's foot
        var hb = p.bandPx ? p.bandPx() : 0,
          vh = Math.min(v.h, (m.H - hb) / m.k);
        return { x: v.x, y: v.y + v.h - vh, w: v.w, h: vh };
      }
      return { x: v.x - m.ox / m.k, y: v.y - m.oy / m.k, w: m.W / m.k, h: m.H / m.k };
    }
    function toView(p, r) {
      if (p.seenAt) return p.seenAt(r);
      var v = p.teacherView || p.board.view,
        m = p.board.viewMap && p.board.viewMap(null, null, v);
      if (m && p.board.inset > 0) {
        var s0 = visible(p, v);
        return { x: r.x, y: r.y - (s0.y - v.y), w: v.w, h: v.h };
      }
      if (!m) return { x: r.x, y: r.y, w: v.w, h: v.h };
      return { x: r.x + m.ox / m.k, y: r.y + m.oy / m.k, w: v.w, h: v.h };
    }
    function first(list) {
      return (
        (list || []).filter(function (r) {
          return r && r.box;
        })[0] || null
      );
    }
    function readChars(t) {
      return String(t || '')
        .replace(/\\[a-zA-Z]+/g, '#')
        .replace(/[$\\{}^_]/g, '').length;
    } // as lesson5.js counts a note
    function log(p, h, what, box, more) {
      if (LOG.length > 400) LOG.splice(0, 100);
      LOG.push(
        Object.assign(
          {
            do: h.do,
            what: what,
            box: box || null,
            beat: rt.Lesson5 && rt.Lesson5.activity ? rt.Lesson5.activity.length - 1 : -1,
            idx: p.S ? p.S.idx : -1,
          },
          more || {},
        ),
      );
    }

    // ---------- refs ----------
    // A new ref kind → what P.resolveRef returns ({box} or {q}); null when it is one of these but names nothing (yet); undefined when it
    // is not one of these, so the player's own kinds are untouched.
    function ref(p, r) {
      var m;
      if (typeof r !== 'string' || !p.S) return undefined;
      if ((m = /^cell:([^.\/]+)\.(\d+)$/.exec(r))) {
        var c = cellOf(p, m[1], +m[2]);
        return c ? { box: c.box, cell: true } : null;
      }
      // a cell of a tally of his (a rough table with an id), while it is on the board
      if ((m = TCELL.exec(r))) {
        var st = tallyOf(p, m[1]),
          tk = st && st.g && st.g.parentNode ? tallyCell(st, m[2], +m[3]) : -1;
        return tk >= 0 ? { box: tallyBox(p, st, tk), cell: true } : null;
      }
      if ((m = /^qcell:(?:(\d+)\/)?(\d+)\.(\d+)$/.exec(r))) {
        var n = qcellNode(p, +(m[1] || 1), +m[2], +m[3]);
        return n ? { q: n } : null;
      }
      if ((m = /^note:([^\/]+)(?:\/(.+))?$/.exec(r))) return noteRef(p, m[1], m[2]);
      if ((m = /^qtext:(?:(\w+)\/)?(.+?)(?:#(\d+))?$/.exec(r))) return qtextRef(p, m[1], m[2], +(m[3] || 1));
      // the nth time a text is written on a line ("both c's": `line:volaw/c#1`, `line:volaw/c#2`): the player's `line:<id>/<text>` finds the
      // first only, so a writer named a longer piece to tell them apart, and the strike cut more than what cancels (Q77, round 3)
      if ((m = /^line:([^\/]+)\/(.+)#(\d+)$/.exec(r))) {
        var L = p.S.lines[m[1]];
        var f =
          L &&
          nthIn(
            (L.segs || []).map(function (s) {
              return s.l;
            }),
            m[2],
            +m[3],
          );
        return f ? { box: f } : null;
      }
      return undefined;
    }
    // The table on the board now (the current picture's scene, or one of its panels), with what the engine named its parts
    function tableNow(p) {
      var d = p.S.zone && p.S.zone.def,
        sc = d && d.scene;
      return sc && sc.table ? { d: d, tb: sc.table } : null;
    }
    // A cell of the table on the board: its row (`head`, a row's id, or row1, row2 … counting the rows after the head) and its column
    // (1 = the first). Which ink is that cell comes from the engine's own layout: the part (a row, or a column with `by: "col"`) holds its
    // non-empty cells in order, so the k-th non-empty cell of the row is the k-th of the part's texts from the left (from the top for a
    // column). Its box is the label the board wrote (P.dlabel), else the engine's measure.
    function cellOf(p, rowName, col) {
      var T = tableNow(p);
      if (!T || !p.S.diag) return null;
      var tb = T.tb,
        head = tb.head || null,
        rows = tb.rows || [],
        byCol = tb.by === 'col';
      var all = (head ? [head] : []).concat(
        rows.map(function (r) {
          return r.cells || [];
        }),
      );
      var k = rowName === 'head' ? (head ? 0 : -1) : -1;
      rows.forEach(function (r, i) {
        if (r.id === rowName) k = i + (head ? 1 : 0);
      });
      var mm = /^row(\d+)$/.exec(rowName);
      if (k < 0 && mm) k = +mm[1] - 1 + (head ? 1 : 0);
      var cells = all[k],
        c = col - 1;
      if (!cells || c < 0 || cells[c] == null || !String(cells[c]).trim()) return null;
      var filled = function (list) {
        return list
          .map(function (t, i) {
            return { t: t, i: i };
          })
          .filter(function (x) {
            return x.t != null && String(x.t).trim();
          });
      };
      var part, order;
      if (!byCol) {
        part = rowName === 'head' ? 'head' : (rows[k - (head ? 1 : 0)] || {}).id || 'row' + (k + (head ? 0 : 1));
        order = filled(cells)
          .map(function (x) {
            return x.i;
          })
          .indexOf(c);
      } else {
        part = String((tb.cols || [])[c] || 'col' + (c + 1));
        order = filled(
          all.map(function (r) {
            return r[c];
          }),
        )
          .map(function (x) {
            return x.i;
          })
          .indexOf(k);
      }
      var laid = p.sceneLayout(T.d);
      if (!laid || order < 0) return null;
      var texts = laid.items.filter(function (it) {
        return it.el === part && it.type === 'text';
      });
      texts.sort(function (a, b) {
        return byCol ? a.at[1] - b.at[1] : a.at[0] - b.at[0];
      });
      var it = texts[order];
      if (!it) return null;
      var D = p.S.diag,
        DE = rt.DiagramEngine,
        xy = [D.box.x + it.at[0], D.box.y + it.at[1]],
        best = null,
        bd = 40;
      (p.S.dlabels || []).forEach(function (dl) {
        var dd = Math.hypot(dl.box.x - xy[0], dl.box.y + dl.box.h * 0.75 - xy[1]);
        if (dd < bd) {
          bd = dd;
          best = dl.box;
        }
      });
      var eb =
        DE && DE.textBox
          ? DE.textBox(it)
          : {
              x: it.at[0],
              y: it.at[1] - (it.size || 30) * 0.8,
              w: (it.size || 30) * 0.55 * String(it.t).length,
              h: it.size || 30,
            };
      return {
        item: it,
        part: part,
        box: best
          ? { x: best.x, y: best.y, w: best.w, h: best.h }
          : { x: D.box.x + eb.x, y: D.box.y + eb.y, w: eb.w, h: eb.h },
      };
    }
    // A cell of a table in the question: MathJax's array (CHTML: mjx-mtable > mjx-mtr > mjx-mtd) or an HTML table. Before MathJax has
    // typeset it there is no cell to find: null, so the laser says so and the lesson goes on.
    function qcellNode(p, t, r, c) {
      var box = p.$ && p.$('.l5-q');
      if (!box) return null;
      var tables = box.querySelectorAll('.l5-q-text mjx-mtable, .l5-q-text table'),
        tb = tables[t - 1];
      if (!tb) return null;
      var rows = [].filter.call(tb.querySelectorAll('mjx-mtr, mjx-mlabeledtr, tr'), function (x) {
        return x.closest('mjx-mtable, table') === tb;
      });
      var row = rows[r - 1];
      if (!row) return null;
      var cells = [].filter.call(row.querySelectorAll('mjx-mtd, td, th'), function (x) {
        return x.parentNode === row || x.closest('mjx-mtr, mjx-mlabeledtr, tr') === row;
      });
      return cells[c - 1] || null;
    }
    // A rough note of his by its id (or a part of it: `note:<id>/<text>`, `#2` for the second time that text is in it), while it is on the board
    function noteRef(p, id, sub) {
      var n = (p.S.roughNotes || {})[id];
      if (!n || !n.g || !n.g.parentNode) return null;
      if (!sub) return { box: n.box || n.l.box, note: id }; // a kept row (QIS fix #21): its whole box, every wrapped line of it
      var mm = /^(.*)#(\d+)$/.exec(sub),
        want = mm ? mm[1] : sub,
        nth = mm ? +mm[2] : 1;
      var bx = nthIn(n.ls || [n.l], want, nth);
      return bx ? { box: bx, note: id } : null;
    }
    // A piece of the question's own text, as the question panel shows it (T4, 2026-11-12: "where did that 4C come from?"): `qtext:<text>`,
    // or `qtext:<mark>/<text>` inside one [[mark|…]] passage, `#n` for the nth time. <text> is a formula as the question writes it (`4C`,
    // `a/2`: a typeset formula is matched by its TeX, spaces ignored, whole first, else the first formula holding it) or a run of words
    // ("half the plate area"). A question ref: {q: the element, for the question's laser and marks; qrects(): where it is on screen now, for
    // a link from it to the board}. Read from the page each time (MathJax may typeset it later, the panel scrolls and folds); null when the
    // text is not there.
    function qUnits(scope) {
      var out = [],
        items = [];
      try {
        items = window.MathJax.startup.document.getMathItemsWithin(scope) || [];
      } catch (e) {}
      (function walk(n) {
        if (n.nodeType === 3) {
          var re = /[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu,
            m;
          while ((m = re.exec(n.nodeValue))) {
            var rg = document.createRange();
            rg.setStart(n, m.index);
            rg.setEnd(n, m.index + m[0].length);
            out.push({ w: m[0].toLowerCase(), range: rg, node: n.parentNode });
          }
          return;
        }
        if (n.nodeType !== 1 || /^(svg|script|style|button)$/i.test(n.tagName)) return;
        if (/^mjx-container$/i.test(n.tagName) || n.classList.contains('gs-tex')) {
          var it = items.filter(function (x) {
            return x.typesetRoot === n;
          })[0];
          out.push({
            tex: String(n.dataset.tex || (it && it.math) || n.textContent || '')
              .replace(/^\$+|\$+$/g, '')
              .replace(/\s+/g, ''),
            node: n,
          });
          return;
        }
        [].forEach.call(n.childNodes, walk);
      })(scope);
      return out;
    }
    function qtextRef(p, mark, want, nth) {
      var box = p.$ && p.$('.l5-q'),
        text = box && box.querySelector('.l5-q-text');
      var scope = text && mark ? text.querySelector('[data-mark="' + mark + '"]') : null;
      if (mark && !scope) want = mark + '/' + want; // no passage of that name: the slash is the text's own ("a/2")
      scope = scope || text;
      if (!scope) return null;
      var units = qUnits(scope),
        w = String(want).replace(/^\$+|\$+$/g, ''),
        hit = null,
        seen = 0;
      var words = /\$/.test(want) ? [] : w.toLowerCase().split(/\s+/).filter(Boolean);
      var tex = w.replace(/\s+/g, '');
      // a formula: whole first ("4C" is the formula 4C, not the C in "C"), else the first formula that holds it
      [
        function (u) {
          return u.tex != null && u.tex === tex;
        },
        function (u) {
          return u.tex != null && tex && u.tex.indexOf(tex) >= 0;
        },
      ].some(function (ok) {
        seen = 0;
        units.some(function (u) {
          if (ok(u) && ++seen === nth) {
            hit = {
              node: u.node,
              rects: function () {
                return u.node.getClientRects();
              },
            };
            return true;
          }
          return false;
        });
        return !!hit;
      });
      // a run of words, said in the question's order
      if (!hit && words.length) {
        seen = 0;
        for (var i = 0; i + words.length <= units.length && !hit; i++) {
          var ok = words.every(function (x, k) {
            return units[i + k].w === x;
          });
          if (ok && ++seen === nth) {
            var a = units[i],
              z = units[i + words.length - 1],
              rg = document.createRange();
            rg.setStart(a.range.startContainer, a.range.startOffset);
            rg.setEnd(z.range.endContainer, z.range.endOffset);
            var el =
              rg.commonAncestorContainer.nodeType === 1
                ? rg.commonAncestorContainer
                : rg.commonAncestorContainer.parentNode;
            hit = {
              node: el,
              rects: function () {
                return rg.getClientRects();
              },
            };
          }
        }
      }
      return hit ? { q: hit.node, qrects: hit.rects, qtext: true } : null;
    }
    // `sub` the nth time it is written across these board lines (in order), with its own characters' height (Board.line find with nth)
    function nthIn(lines, sub, nth) {
      var seen = 0;
      for (var i = 0; i < lines.length; i++)
        for (var j = 1; lines[i] && j < 50; j++) {
          var f = lines[i].find(sub, j);
          if (!f) break;
          if (++seen === nth) return f;
        }
      return null;
    }

    // ---------- which moves are this file's ----------
    var MARKS = { underline: 1, double: 1, circle: 1, box: 1, strike: 1, tick: 1, cross: 1 };
    function refsOf(h) {
      return [h.ref, h.near, h.from, h.to].concat(h.refs || []).filter(function (r) {
        return typeof r === 'string';
      });
    }
    // claim(p, h): the function that plays this move, or null (the player's own switch plays it)
    function claim(p, h) {
      if (!h || h._hm) return null;
      if (h.do === 'rough')
        return function (ctx, hh, t, token) {
          return rough(p, ctx, hh, t, token);
        };
      if (h.do === 'link')
        return function (ctx, hh, t, token) {
          return link(p, ctx, hh, t, token);
        };
      if (h.do === 'note' && h.id && !h.keep)
        return function (ctx, hh, t, token) {
          return roughNote(p, ctx, hh, t, token);
        };
      var rs = refsOf(h);
      if (
        MARKS[h.do] &&
        rs.some(function (r) {
          return /^note:/.test(r);
        })
      )
        return function (ctx, hh, t, token) {
          return markInNote(p, ctx, hh);
        };
      // a tally's cell (below): written on its word, or marked once the tally is in view again
      if (h.do === 'fill')
        return function (ctx, hh, t, token) {
          return fillCell(p, ctx, hh, t, token);
        };
      var tc = rs
        .map(function (r) {
          var m = TCELL.exec(r);
          return m && m[1];
        })
        .filter(Boolean)[0];
      if (tc)
        return function (ctx, hh, t, token) {
          var st = tallyOf(p, tc),
            again = Object.assign({}, hh, { _hm: 1 });
          return st
            ? tallyShow(p, ctx, st, token, false).then(function () {
                return p.handMove(ctx, again, t, token);
              })
            : p.handMove(ctx, again, t, token);
        };
      // a move on a cell of the board's table: the table is the picture, so the move shows it if it scrolled off, as P.hand does for a
      // part of the picture (P.hand knows its own ref kinds only)
      if (
        rs.some(function (r) {
          return /^cell:/.test(r);
        })
      )
        return function (ctx, hh, t, token) {
          var zone = p.S.zone && p.S.zone.box,
            again = Object.assign({}, hh, { _hm: 1 });
          if (!zone) return p.handMove(ctx, again, t, token);
          return p.showing(
            zone,
            function () {
              return p.handMove(ctx, again, t, token);
            },
            token,
          );
        };
      return null;
    }

    // ---------- how long his ink stays ----------
    // As the player's own marks (P.handMove `gone`): kept until `end` and handHoldMs more, and never before it can be read from the moment it
    // is drawn; then it fades. It is in S.hands, so a rewind or a new run removes it at once (P.clearHands).
    function stays(p, ctx, g, drawn, end, text) {
      var b = p.board,
        S = p.S;
      (S.hands = S.hands || []).push(g);
      var read = p.cfg.handHoldMs + (text ? readChars(text) * p.cfg.qReadCharMs : 0);
      Promise.resolve(drawn)
        .then(
          function () {
            return ctx.waitFor(Math.max(end + p.cfg.handHoldMs, ctx.now() + read));
          },
          function () {},
        )
        .then(function () {
          if (g.parentNode) b.fadeOut(g, 500);
        });
      return drawn;
    }
    // a rough sketch serves the step he is explaining with it: it stays until his line ends, unless the data says (`till`), as a rough note
    function untilLine(p, ctx, h, t) {
      return p.handEnd(ctx, h.till ? h : Object.assign({}, h, { till: 'line' }), t);
    }

    // ---------- where his own drawing goes: a free place, measured ----------
    // What it must never cover: every line laid out, his kept rows, the picture, the molecule, the sticky note, the row the next line is
    // written on and the rows this line's kept notes will take, each "?" of a line with help, and his other marks still on the board. The
    // same walls as P.notePlace (which places one line of text); this places a box of any size.
    function walls(p, g) {
      var S = p.S,
        col = p.col();
      // the player's one list of what is written or laid out (P.taken: lines by their real ink, filled answers, every picture); an older player
      // without it, the boxes as before
      var w = p.taken
        ? p.taken()
        : Object.keys(S.lines)
            .map(function (k) {
              return S.lines[k].box;
            })
            .concat(p.keptRows(), [S.zone && S.zone.box, S.molBox, S.note && S.note.box])
            .filter(Boolean);
      w.push({ x: 0, y: S.y - ROW * 0.75, w: col, h: ROW * 1.2 });
      var low = w.reduce(function (m, b) {
        return b.x < col ? Math.max(m, b.y + b.h) : m;
      }, S.y);
      w.push({ x: 0, y: low, w: col, h: ROW * 1.3 + (S.keptLeft || 0) * ROW * 0.9 });
      Object.keys(S.lines).forEach(function (id) {
        var L = S.lines[id],
          e = L && (L.tail || (L.segs && L.segs.length && L.segs[L.segs.length - 1].box));
        if (e && p.sidesFor && p.sidesFor(id).length) w.push({ x: e.x + e.w, y: e.y - 8, w: 60, h: e.h + 16 });
      });
      return w.concat(p.handBoxes(g));
    }
    // The nearest free place for a w × h drawing beside `nb` (the thing it is about), in view first. Tried in order: the side asked for,
    // beside it on the right, the empty side of the board right of the column, under the picture; then every place in view, nearest
    // first; then near it outside the view (the camera shows it while it is drawn).
    function freeSpot(p, w, h, nb, side, g, minX) {
      var b = p.board,
        v = visible(p),
        col = p.col(),
        zone = p.S.zone && p.S.zone.box,
        W = walls(p, g);
      // minX: only right of it (a tally that stays over several lines keeps out of the column the next rows are written in)
      var free = function (c) {
        return (
          !(minX != null && c.x < minX) &&
          !W.some(function (x) {
            return hits(c, { x: x.x - 6, y: x.y - 6, w: x.w + 12, h: x.h + 12 });
          })
        );
      };
      var cand = [],
        cy = nb.y + nb.h / 2 - h / 2;
      var put = function (x, y, pref) {
        cand.push({ x: x, y: y, w: w, h: h, pref: pref });
      };
      if (side === 'above') put(nb.x, nb.y - h - GAP, 0);
      if (side === 'below') put(nb.x, nb.y + nb.h + GAP, 0);
      put(nb.x + nb.w + GAP, cy, 1);
      put(Math.max(col + 40, nb.x + nb.w + GAP), cy, 2);
      if (zone) put(zone.x, zone.y + zone.h + GAP, 3);
      var sx = Math.max(16, Math.round(w / 6)),
        sy = Math.max(16, Math.round(h / 4));
      for (var y = v.y + 10; y + h <= v.y + v.h - 10; y += sy)
        for (var x = v.x + 10; x + w <= v.x + v.w - 10; x += sx) put(x, y, 10);
      var best = null;
      cand.forEach(function (c) {
        if (!free(c)) return;
        var dx = Math.max(0, nb.x - (c.x + c.w), c.x - (nb.x + nb.w)),
          dy = Math.max(0, nb.y - (c.y + c.h), c.y - (nb.y + nb.h));
        var cost = (inside(c, v) ? 0 : 1e6) + c.pref * 40 + dx + 1.5 * dy;
        if (!best || cost < best.cost) best = { x: c.x, y: c.y, w: w, h: h, cost: cost };
      });
      if (best && best.cost < 1e6) return { box: best, inView: true };
      // nothing free in view at this size: near it, wherever the board is empty (the caller may try a smaller size first)
      for (var r = 1; r <= 6 && !best; r++)
        for (var a = 0; a < 16; a++) {
          var c2 = {
            x: nb.x + nb.w / 2 + Math.cos((a / 16) * 2 * Math.PI) * r * 180 - w / 2,
            y: nb.y + nb.h / 2 + Math.sin((a / 16) * 2 * Math.PI) * r * 140 - h / 2,
            w: w,
            h: h,
          };
          if (c2.x >= 0 && free(c2)) {
            best = c2;
            break;
          }
        }
      return best ? { box: { x: best.x, y: best.y, w: w, h: h }, inView: inside(best, v) } : null;
    }

    // ---------- a rough sketch: any scene the engine draws, or a part-and-whole bar ----------
    // The engine lays a scene out as it lays out the lesson's own picture (readable labels, refusal of what it can't draw), in a room
    // of `size`; his hand draws it in red (P.laserItem: lines, arrows, curves, circles, rects, paths, text; a molecule or a plot it leaves
    // out). Measured, then placed in a free place (freeSpot), never on writing.
    function roughItems(p, h) {
      if (h.bar) return barItems(p, h.bar);
      if (!h.scene || !rt.DiagramEngine) return null;
      var room = ROOM[h.size] || ROOM.medium;
      h._roughD = h._roughD || { box: [0, 0, room[0], room[1]], scene: h.scene };
      var laid = p.sceneLayout(h._roughD);
      if (!laid || laid.failed || !laid.items || !laid.items.length) {
        console.warn('hand: a rough sketch the engine could not draw', laid && laid.problems);
        return null;
      }
      return laid.items;
    }
    // A part and its whole (gas out and gas still to come, a mixture's share, a sum split): one bar, each part's value inside its piece,
    // its word under it, the whole above. Pieces are as wide as their share, never narrower than their writing: a rough sketch, not a chart.
    function barItems(p, bar) {
      var parts = (bar.parts || []).filter(function (x) {
        return x && +x.v > 0;
      });
      if (parts.length < 2) return null;
      var LC = rt.LessonCore,
        M = p.board.metrics(),
        s = BAR.size;
      var tw = function (t) {
        return LC && LC.textWidth ? LC.textWidth(String(t).replace(/\$/g, ''), s, M) : s * 0.55 * String(t).length;
      };
      var need = parts.map(function (x) {
        return Math.max(tw(x.t != null ? x.t : x.v), tw(x.label || '')) + 2 * BAR.pad;
      });
      var total = parts.reduce(function (a, x) {
        return a + +x.v;
      }, 0);
      var W = Math.max(BAR.minW, tw(bar.whole || '') + 40);
      parts.forEach(function (x, i) {
        W = Math.max(W, (need[i] * total) / x.v);
      }); // every piece at least as wide as its writing, kept to scale while that fits
      W = Math.min(W, 560);
      var ws = parts.map(function (x) {
        return (W * x.v) / total;
      });
      ws = ws.map(function (wi, i) {
        return Math.max(wi, need[i]);
      });
      W = ws.reduce(function (a, b) {
        return a + b;
      }, 0);
      var top = bar.whole ? s * 1.9 : 0,
        items = [],
        x0 = 0;
      if (bar.whole) {
        items.push({ type: 'text', t: String(bar.whole), at: [W / 2 - tw(bar.whole) / 2, s * 0.95], size: s });
        items.push(
          { type: 'line', from: [0, top - 8], to: [W, top - 8] },
          { type: 'line', from: [0, top - 8], to: [0, top - 1] },
          { type: 'line', from: [W, top - 8], to: [W, top - 1] },
        );
      }
      items.push({ type: 'rect', x: 0, y: top, w: W, h: BAR.h });
      parts.forEach(function (x, i) {
        var t = String(x.t != null ? x.t : x.v);
        if (i) items.push({ type: 'line', from: [x0, top], to: [x0, top + BAR.h] });
        items.push({ type: 'text', t: t, at: [x0 + ws[i] / 2 - tw(t) / 2, top + BAR.h / 2 + s * 0.35], size: s });
        if (x.label)
          items.push({
            type: 'text',
            t: String(x.label),
            at: [x0 + ws[i] / 2 - tw(x.label) / 2, top + BAR.h + s * 1.15],
            size: s,
          });
        x0 += ws[i];
      });
      return items;
    }
    // an item at scale s (round the origin): for a smaller sketch where the board has less room (a phone)
    function scaled(it, s) {
      if (s === 1) return it;
      var P = function (q) {
          return [q[0] * s, q[1] * s];
        },
        o = Object.assign({}, it);
      if (it.from) o.from = P(it.from);
      if (it.to) o.to = P(it.to);
      if (it.pts) o.pts = it.pts.map(P);
      if (it.c) o.c = P(it.c);
      ['r', 'rx', 'ry', 'x', 'y', 'w', 'h'].forEach(function (k) {
        if (it[k] != null) o[k] = it[k] * s;
      });
      if (it.at) o.at = P(it.at);
      if (it.type === 'text') o.size = (it.size || 30) * s;
      if (it.d)
        o.d = String(it.d).replace(/-?\d*\.?\d+(?:e-?\d+)?/g, function (n) {
          return String(+n * s);
        });
      return o;
    }
    function boxOfItems(items) {
      var DE = rt.DiagramEngine,
        bx = null;
      items.forEach(function (it) {
        var q = DE && DE.itemBox ? DE.itemBox(it) : null;
        if (q) bx = union(bx, { x: q.x, y: q.y, w: Math.max(1, q.w), h: Math.max(1, q.h) });
      });
      return bx;
    }
    // Readable first: the engine sets a table's or a graph's words as small as its room needs (a two-case table came out at 12 px on a laptop,
    // Q85 rehearsal). His rough work is read at a glance, so the sketch is enlarged until its smallest writing is the size of his rough notes
    // (cfg.noteSize), and one the engine drew smaller than its room grows to fill it while its words stay within TEXT_MAX.
    var TEXT_MAX = 34,
      WRITE = 44; // WRITE: the board's own line of writing, about (js/lesson5.js LH 56 a row)
    function readable(p, items, room, minW) {
      var sizes = items
          .filter(function (it) {
            return it.type === 'text';
          })
          .map(function (it) {
            return it.size || 30;
          }),
        bb = boxOfItems(items);
      if (!bb) return items;
      var lo = sizes.length ? Math.min.apply(null, sizes) : 0,
        hi = sizes.length ? Math.max.apply(null, sizes) : 0;
      var fill = room ? Math.min(room[0] / bb.w, room[1] / bb.h) : 1;
      var k = Math.max(lo ? p.cfg.noteSize / lo : 1, Math.min(fill, hi ? TEXT_MAX / hi : fill));
      // and never narrower than the floor (a sketch with little writing, a graph with two ticks, came out a thumbnail), its words then at
      // most the board's own writing size (WRITE: a quick graph whose tick labels were already 40 stopped at 256 wide)
      k = Math.max(k, Math.min((minW || FLOOR.w) / bb.w, hi ? WRITE / hi : Infinity));
      return Math.abs(k - 1) < 0.04
        ? items
        : items.map(function (it) {
            return scaled(it, k);
          });
    }
    function rough(p, ctx, h, t, token) {
      if (h._panel) return h._panel(); // a later panel of a two-case sketch, on its own word (panels)
      if (h.panels) return panels(p, ctx, h, t, token);
      if (h.id && (h.until || h.fill)) return tally(p, ctx, h, t, token);
      var b = p.board,
        items = roughItems(p, h);
      if (!items) return;
      items = readable(p, items, h.bar ? null : ROOM[h.size] || ROOM.medium);
      var near = nearOf(p, ctx, h),
        g = b.handGroup(),
        pl = place(p, items, near.box, h.side, g, null, curLine(p, ctx));
      if (!pl) {
        g.parentNode.removeChild(g);
        console.warn('hand: no free place for a rough sketch');
        return;
      }
      // the items' own frame starts at bb.x, bb.y: shifted so the drawing's box is the free place found (6 px in, for its stroke)
      var ink = inkOf(p, pl.use, orgOf(pl), g);
      g._box = pl.spot.box;
      g.setAttribute('data-hand-move', 'rough');
      log(
        p,
        h,
        h.bar
          ? 'bar'
          : Object.keys(h.scene || {}).filter(function (x) {
              return x !== 'v';
            })[0],
        pl.spot.box,
        info(pl),
      );
      // the help chip moves off it once it is among his marks (stays lists it in S.hands; before, the chip never saw it: hands audit 2026-11-12)
      var draw = function () {
        var r = stays(p, ctx, g, b.draw(ink, ctx.pace(Math.max(700, b.paceFor(ink) * 0.8))), untilLine(p, ctx, h, t));
        if (p.placeChip) p.placeChip();
        return r;
      };
      return showAt(p, pl.spot, draw, token, curLine(p, ctx), {
        what: 'rough ' + (h.bar ? 'bar' : 'sketch'),
        g: g,
        text: '',
        skip: function () {
          if (g.parentNode) g.parentNode.removeChild(g);
        },
      });
    }
    // The line he is on, to keep in view with a sketch: the one being written, else the current item's own line (an ask's reply writes
    // nothing: without it a phone kept only the empty next row in view, Q77 rehearsal)
    function curLine(p, ctx) {
      if (ctx && ctx.here) return ctx.here;
      var it = p.route && p.S && p.route.items[p.S.idx],
        L = it && it.id && p.S.lines[it.id];
      return (L && L.box) || null;
    }
    // "here" (or no `near`): the line being written, else the line the beat is about (ctx.hereNear, js/lesson5.js P.beat: a tap reply, a mistake line)
    function hereOf(ctx) {
      var b = ctx.hereNear ? ctx.hereNear() : ctx.here;
      return b ? { box: b } : null;
    }
    function nearOf(p, ctx, h) {
      return (
        first(p.handRefs(h.near && h.near !== 'here' ? h.near : null)) ||
        hereOf(ctx) || { box: { x: 64, y: p.S.y - ROW, w: 10, h: ROW } }
      );
    }
    function minText(items) {
      var s = items
        .filter(function (it) {
          return it.type === 'text';
        })
        .map(function (it) {
          return it.size || 30;
        });
      return s.length ? Math.min.apply(null, s) : 99;
    }
    function orgOf(pl) {
      return { x: pl.spot.box.x + 6 - pl.bb.x, y: pl.spot.box.y + 6 - pl.bb.y };
    }
    function inkOf(p, items, org, g) {
      var ink = [];
      items.forEach(function (it) {
        ink = ink.concat(p.laserItem(it, org, g));
      });
      return ink;
    }
    function info(pl, more) {
      return Object.assign(
        {
          inView: pl.spot.inView,
          visit: !pl.spot.inView && !pl.spot.view,
          scroll: !!pl.spot.view,
          alone: !!pl.spot.alone,
          scale: pl.k,
          minText: minText(pl.use),
          w: Math.round(pl.bb.w),
          h: Math.round(pl.bb.h),
        },
        more || {},
      );
    }

    // Where a sketch goes. `items` (or, for a sketch drawn in pieces, `box0` and its smallest writing `lo0`) at the full size first; a phone
    // also tries smaller sizes, never under FLOOR. A phone's place comes from phoneSpot (in view, or just under the working with the camera
    // moved down to hold both), else freeSpot as on a laptop. {use: the items at the scale chosen, bb: their box, spot, k: the scale}
    function place(p, items, nb, side, g, minX, line, box0, lo0, spotFn, shrink) {
      var lo = lo0 != null ? lo0 : minText(items),
        b0 = box0 || boxOfItems(items),
        best = null,
        phone = p.narrow();
      if (!b0) return null;
      for (var k = 0; k < SCALES.length && !(best && best.spot.inView); k++) {
        var s = SCALES[k];
        if (k && !phone && !spotFn && !shrink) break; // a laptop has the room; a phone, a tally (it stays) and a set of cases may be set smaller to keep it in view
        if (k && (lo * s < FLOOR.text - 0.5 || b0.w * s < Math.min(FLOOR.w, b0.w) - 0.5)) break; // never under the floor: it must be noticed and read
        var q = { x: b0.x * s, y: b0.y * s, w: b0.w * s, h: b0.h * s };
        var sp = spotFn
          ? spotFn(q.w + 12, q.h + 12)
          : (phone && phoneSpot(p, q.w + 12, q.h + 12, nb, g, line)) ||
            freeSpot(p, q.w + 12, q.h + 12, nb, side, g, minX);
        // a laptop with no room in view: a place the camera reaches by scrolling up or down with the line kept, before a visit to the side
        // (a visit cut the column at the view's left edge for as long as it lasted, Q79 rehearsal: SIDE CUT)
        if (!phone && !spotFn && sp && !sp.inView) sp = stripSpot(p, q.w + 12, q.h + 12, nb, g, minX, line) || sp;
        // (a phone, no place in view at any size: the largest that fits the column it shows, never one wider, which P.handPlan can only skip)
        var fitsCol = function (bx) {
          var vv = visible(p);
          return !phone || !vv || bx.w <= vv.w + 2;
        };
        if (
          sp &&
          (!best ||
            sp.inView ||
            (sp.view && !best.spot.view && !best.spot.inView) ||
            (!best.spot.inView && !best.spot.view && !fitsCol(best.spot.box) && fitsCol(sp.box)))
        )
          best = {
            use: items.map(function (it) {
              return scaled(it, s);
            }),
            bb: q,
            spot: sp,
            k: s,
          };
      }
      return best;
    }
    // A phone (rh5 review §6b): its view is the text column, about as wide as its board shows at READABLE, so the place beside the working that a
    // laptop uses is off screen, and the camera left the working to show the sketch (a visit, then back). Here it goes above or below the
    // working, inside the view's width: in view where a place is free, nearest the line; else just under what is written (the rows the next
    // line takes kept free, walls), with the camera moved down only as far as holds the line he is on and the sketch, at the same scale. null
    // when even that can't hold both (freeSpot and a visit then, as before).
    function phoneSpot(p, w, h, nb, g, line) {
      var v = visible(p),
        W = walls(p, g),
        ln = line || nb,
        best = null;
      // its margin to the view's edges no more than it has room for: w already holds the sketch's own 12 of padding, and a full 12 more each
      // side refused a sketch that fits the column (Q80 phone: 589 in 612 refused at 0.93, so drawn wider and then skipped by P.handPlan)
      var m = v ? Math.max(0, Math.min(12, (v.w - w) / 2)) : 12;
      if (!v || w > v.w - 2 * m) return null;
      var free = function (c) {
        return !W.some(function (x) {
          return hits(c, { x: x.x - 6, y: x.y - 6, w: x.w + 12, h: x.h + 12 });
        });
      };
      var xs = [];
      for (var x = v.x + m; x + w <= v.x + v.w - m + 0.5; x += 24) xs.push(x);
      for (var y = v.y + m; y + h <= v.y + v.h - m; y += 16)
        xs.forEach(function (x) {
          var c = { x: x, y: y, w: w, h: h };
          if (!free(c)) return;
          var dx = Math.max(0, ln.x - (c.x + c.w), c.x - (ln.x + ln.w)),
            dy = Math.max(0, ln.y - (c.y + c.h), c.y - (ln.y + ln.h));
          var cost = dx + 1.5 * dy + (x - v.x) * 0.1;
          if (!best || cost < best.cost) best = { x: x, y: y, cost: cost };
        });
      if (best) return { box: { x: best.x, y: best.y, w: w, h: h }, inView: true };
      // under what is written, the next line's first rows kept free; the view keeps its scale and moves down no further than the line's top
      var top = ln.y - m,
        low = W.reduce(function (a, b) {
          return b.x < v.x + v.w && b.x + b.w > v.x && b.y < top + v.h ? Math.max(a, b.y + b.h) : a;
        }, ln.y + ln.h);
      for (var y2 = Math.max(ln.y + ln.h + GAP, low - ROW * 2); y2 + h <= top + v.h - m; y2 += 16)
        for (var i = 0; i < xs.length; i++) {
          var c2 = { x: xs[i], y: y2, w: w, h: h };
          if (!free(c2)) continue;
          return { box: c2, inView: false, view: toView(p, { x: v.x, y: Math.max(v.y, c2.y + c2.h + m - v.h) }) };
        }
      // a line too tall to hold with it: the first free place under the working all the same, the camera staying on it while it is up (a
      // visit came straight back once it was drawn, so it was seen for a moment), as much of the working above it as the view holds
      if (h + 2 * m > v.h) return null;
      for (var y3 = Math.max(ln.y + ln.h + GAP, low - ROW * 2); y3 < ln.y + ln.h + 3 * v.h; y3 += 16)
        for (var j = 0; j < xs.length; j++) {
          var c3 = { x: xs[j], y: y3, w: w, h: h };
          if (free(c3))
            return {
              box: c3,
              inView: false,
              view: toView(p, { x: v.x, y: Math.max(v.y, c3.y + c3.h + m - v.h) }),
              alone: true,
            };
        }
      return null;
    }
    // Shown where the student sees it: in view, drawn there; a phone's place under the working: the camera moves down (holding the line) and
    // stays; otherwise the camera visits it for its drawing (a laptop by P.showing; a phone by a look there and back, P.showing keeping a
    // phone on its column: before, the sketch was drawn where nobody saw it, phone check 2026-11-11).
    function showAt(p, spot, draw, token, line, o) {
      // a phone: the frame is planned by the player before it is drawn (P.handShow: in view, one view with the line, a visit, or not drawn)
      var planned = p.handShow && p.handShow(spot.box, line, draw, token, o);
      if (planned) return planned;
      if (spot.inView) return draw();
      // a phone, or a laptop for a box the camera can hold with the line without cutting the column's start: scroll and stay, never a visit
      var hv = spot.view || holdView(p, spot.box, line);
      if (hv && !p.narrow() && visible(p, hv).x > visible(p).x + 1) hv = null;
      reach(p, spot.box);
      // (a pad: the player frames it as a visit and keeps it in; with none, a phone's picture band brought its rows back down over it, P.bandView)
      if (hv)
        return p.look(hv, 450, 1).then(function () {
          return draw();
        });
      if (!p.narrow()) return p.showing(spot.box, draw, token);
      var back = p.teacherView;
      return p
        .look(spot.box, 450, 20)
        .then(function () {
          return draw();
        })
        .then(function (x) {
          if (back && token === p.run)
            return p.look(back, 450, 0).then(function () {
              return x;
            });
          return x;
        });
    }

    // The camera may go where it is drawn: the board's bounds end at the last row, so they grow down (or up) to the sketch, with Board.extend's
    // 70 units of room. Never wider than the sketch needs: Board.extend adds 70 at the sides too, and a phone's wider bounds let a later frame
    // (the question unfolded) zoom out to 0.3x (Q79 rehearsal: SMALL); a sketch inside the bounds' width never widens them.
    function reach(p, box) {
      var B = p.board.bounds;
      if (!B || !box) return;
      B.y0 = Math.min(B.y0, box.y - 70);
      B.y1 = Math.max(B.y1, box.y + box.h + 70); // down and up as Board.extend does: a view may hold it with room
      if (box.x < B.x0 || box.x + box.w > B.x1) {
        B.x0 = Math.min(B.x0, box.x - 12);
        B.x1 = Math.max(B.x1, box.x + box.w + 12);
      }
    }
    // The picture as the student sees it: its frame and every label written for it (a label can stand outside the frame, Q81's "a")
    function picBox(p) {
      var S = p.S,
        z = S && S.zone && S.zone.box;
      if (!z) return null;
      (S.dlabels || []).forEach(function (d) {
        if (d.box && hits(d.box, { x: z.x - 60, y: z.y - 60, w: z.w + 120, h: z.h + 120 })) z = union(z, d.box);
      });
      return z;
    }
    // A phone's view at the same scale that holds `box` whole and, when it can, the top of the line he is on (`line`): the camera moved since
    // the sketch was placed (a visit to the picture and back), so a later panel or a tally's next cell brings both back into view, never the
    // sketch alone. null when the box is taller than the view.
    function holdView(p, box, line) {
      var v = visible(p),
        m = 12;
      if (!v || !box || box.h + 2 * m > v.h) return null;
      var lo = box.y + box.h + m - v.h,
        hi = box.y - m,
        y;
      if (line) {
        var lo2 = Math.max(lo, line.y + Math.min(line.h, 60) + m - v.h),
          hi2 = Math.min(hi, line.y - m);
        if (lo2 <= hi2) {
          lo = lo2;
          hi = hi2;
        }
      }
      y = Math.min(hi, Math.max(lo, v.y));
      var x = box.x < v.x + m ? box.x - m : box.x + box.w > v.x + v.w - m ? box.x + box.w + m - v.w : v.x;
      // never a top or bottom edge through a row of writing (the player's own rule for every frame, P.clearEdges), the sketch kept whole
      // nor through the picture: its top edge above the picture when the sketch still fits, else below it (a tally under the molecule had the
      // camera's top edge through the ring's labels, Q81 rehearsal: CUT)
      var z = picBox(p);
      if (z && y > z.y && y < z.y + z.h) {
        if (z.y - m >= lo && z.y - m <= hi) y = z.y - m;
        else if (z.y + z.h + m >= lo && z.y + z.h + m <= hi) y = z.y + z.h + m;
      }
      var hv = toView(p, { x: x, y: Math.max(v.y < 0 ? v.y : 0, y) });
      return p.clearEdges ? p.clearEdges(hv, box) : hv;
    }

    // A place in a strip of the board the camera can show without cutting the working's rows at a side: x from `minX` (a laptop: right of the
    // column, where no row is written) to the visible right edge, any height. In view first (nearest the line); else the nearest one that a
    // view at the same scale holds with the top of the line (holdView), the camera scrolling only up or down. For what stays over several
    // lines (a tally): a laptop's visit to a place off screen came straight back, so the next cell was off screen again.
    function stripSpot(p, w, h, nb, g, minX, line) {
      var v = visible(p),
        W = walls(p, g),
        m = 12,
        ln = line || nb,
        best = null,
        x0 = Math.max(minX == null ? -Infinity : minX, v.x + m);
      var free = function (c) {
        return !W.some(function (x) {
          return hits(c, { x: x.x - 6, y: x.y - 6, w: x.w + 12, h: x.h + 12 });
        });
      };
      var xs = [];
      for (var x = x0; x + w <= v.x + v.w - m + 0.5; x += 24) xs.push(x);
      if (!xs.length || h + 2 * m > v.h) return null;
      for (var y = v.y + m; y + h <= v.y + v.h - m; y += 16)
        xs.forEach(function (x) {
          var c = { x: x, y: y, w: w, h: h };
          if (!free(c)) return;
          var cost = Math.abs(c.y + c.h / 2 - (ln.y + ln.h / 2)) + (x - x0) * 0.2;
          if (!best || cost < best.cost) best = { c: c, cost: cost };
        });
      if (best) return { box: best.c, inView: true };
      for (var d = 16; d < 3 * v.h; d += 16)
        for (var sg = 0; sg < 2; sg++) {
          var yy = sg ? ln.y + ln.h / 2 - h / 2 - d : ln.y + ln.h / 2 - h / 2 + d;
          for (var i = 0; i < xs.length; i++) {
            var c2 = { x: xs[i], y: yy, w: w, h: h };
            if (yy < 0 || !free(c2)) continue;
            var hv = holdView(p, c2, ln),
              seen = hv && visible(p, hv);
            if (hv && seen && ln.y >= seen.y && ln.y + Math.min(ln.h, 60) <= seen.y + seen.h)
              return { box: c2, inView: false, view: hv };
          }
        }
      return null;
    }

    // ---------- two cases side by side (rh5 review §6b, T1): the case that holds and the one that doesn't, each a sketch of its own ----------
    // {"do": "rough", "panels": [{"scene" | "bar", "title"?, "verdict"?: "right" | "wrong", "at"?}, ...], "join"?: text | [text per gap], "dir"?: "row" | "column"}
    // The idea a student must carry to the next question is often a comparison: parallel against series, the corner against a smooth bottom,
    // the two products that are the same. Each panel is laid out by the engine alone (a scene of any family, or a part-and-whole bar) and made
    // readable on its own (at least FLOOR.panel wide), its title written above it and a tick or a cross of his hand beside the title (the
    // verdict). Side by side when the row fits the view's width (a laptop), one under the other on a phone. `join` is written between them
    // ("=": the same; "vs": a contrast); without it a dashed divider. The first panel comes on the move's word; each later one on its own `at`,
    // a pen job of its own (other moves on the words between keep their turn), so the case he names is drawn as he names it. One group,
    // placed once for the whole set (place: the same free space, phone placement and floor), rubbed out after its line.
    function panels(p, ctx, h, t, token) {
      var b = p.board,
        s = p.cfg.noteSize,
        room = ROOM[h.size] || ROOM.small,
        LC = rt.LessonCore,
        M = b.metrics();
      var tw = function (x) {
        x = String(x == null ? '' : x);
        return !x ? 0 : LC && LC.textWidth ? LC.textWidth(x.replace(/\$/g, ''), s, M) : s * 0.55 * x.length;
      };
      var ps = [];
      for (var i = 0; i < (h.panels || []).length; i++) {
        var pn = h.panels[i],
          its = null;
        if (pn && pn.bar) its = barItems(p, pn.bar);
        else if (pn && pn.scene && rt.DiagramEngine) {
          pn._roughD = pn._roughD || { box: [0, 0, room[0], room[1]], scene: pn.scene };
          var laid = p.sceneLayout(pn._roughD);
          its = laid && !laid.failed && laid.items && laid.items.length ? laid.items : null;
        }
        if (!its) {
          console.warn('hand: a panel the engine could not draw', i);
          return;
        }
        its = readable(p, its, pn.bar ? null : room, FLOOR.panel);
        var bb = boxOfItems(its),
          mk = pn.verdict === 'right' || pn.verdict === 'wrong' ? s * 1.4 : 0,
          head = pn.title || mk ? s * 1.5 : 0;
        ps.push({
          pn: pn,
          items: its,
          bb: bb,
          w: Math.max(bb.w, tw(pn.title) + mk),
          head: head,
          mk: mk,
          tw: tw(pn.title),
        });
      }
      if (ps.length < 2) return;
      // cases side by side are drawn at one height: a panel with little writing came out smaller than its neighbour (the disc beside the
      // disc it equals, Q79 rehearsal), as if it were the smaller thing. Each grows to the tallest, its writing at most WRITE.
      var Hm = Math.max.apply(
        null,
        ps.map(function (q) {
          return q.bb.h;
        }),
      );
      ps.forEach(function (q) {
        var hi = Math.max.apply(
          null,
          q.items
            .filter(function (it) {
              return it.type === 'text';
            })
            .map(function (it) {
              return it.size || 30;
            })
            .concat([0]),
        );
        var k = Math.min(Hm / q.bb.h, hi ? WRITE / hi : Infinity);
        if (k > 1.04) {
          q.items = q.items.map(function (it) {
            return scaled(it, k);
          });
          q.bb = boxOfItems(q.items);
          q.w = Math.max(q.bb.w, q.tw + q.mk);
        }
      });
      // what is written between panel k-1 and k ("=", "+", "vs"; a list gives one per gap), its room across (a row) and down (a column)
      var J = function (k) {
        var j = Array.isArray(h.join) ? h.join[k - 1] : h.join;
        return j == null || j === '' ? null : String(j);
      };
      // a sign between two cases is written a size up from the titles, so "=" and "+" read as signs, not specks (Q79 rehearsal)
      var JS = 1.4,
        jw = function (k) {
          return J(k) ? tw(J(k)) * JS + 2 * GAP : 2 * GAP;
        },
        jh = function (k) {
          return J(k) ? s * JS * 1.3 + GAP : 2 * GAP;
        };
      // (the room each layout takes is measured by place, below)
      var maxW = Math.max.apply(
          null,
          ps.map(function (q) {
            return q.w;
          }),
        ),
        maxH = Math.max.apply(
          null,
          ps.map(function (q) {
            return q.head + q.bb.h;
          }),
        );
      // each panel's pieces as chunks: items in their own frame and the offset that puts them in the set's frame (no item is moved: a
      // path's own numbers stay as the engine wrote them); a chunk is drawn at org + scale * (offset + item)
      var layout = function (col) {
        var chunks = [],
          x = 0,
          y = 0,
          lo = 99,
          box0 = null;
        ps.forEach(function (q, k) {
          if (k) {
            if (col) y += jh(k);
            else x += jw(k);
          }
          var ox = col ? (maxW - q.w) / 2 : x,
            oy = col ? y : 0,
            mine = [];
          if (k) {
            var jt = J(k),
              sep = jt
                ? [
                    {
                      type: 'text',
                      t: jt,
                      size: s * JS,
                      at: col
                        ? [maxW / 2 - (tw(jt) * JS) / 2, oy - jh(k) / 2 + s * JS * 0.35]
                        : [ox - jw(k) / 2 - (tw(jt) * JS) / 2, maxH / 2 + s * JS * 0.35],
                    },
                  ]
                : [
                    {
                      type: 'line',
                      dashed: true,
                      from: col ? [maxW * 0.15, oy - jh(k) / 2] : [ox - jw(k) / 2, s * 0.4],
                      to: col ? [maxW * 0.85, oy - jh(k) / 2] : [ox - jw(k) / 2, maxH - s * 0.4],
                    },
                  ];
            mine.push({ items: sep, off: [0, 0] });
          }
          // the shape first, then its title, then the verdict ON the shape (its upper right corner): rh5 trials ruling 2026-11-13, T1 (the
          // titles came first, so "series: one behind other" stood over an empty gap and the verdict was read before the shape was seen)
          var tx = ox + (q.w - q.tw) / 2,
            so = [ox + (q.w - q.bb.w) / 2 - q.bb.x, oy + q.head - q.bb.y],
            mx = q.bb.x + q.bb.w,
            my = q.bb.y - s * 0.55;
          mine.push({ items: q.items, off: so });
          if (q.pn.title)
            mine.push({ items: [{ type: 'text', t: String(q.pn.title), at: [0, s * 1.05], size: s }], off: [tx, oy] });
          if (q.mk)
            mine.push({
              mark:
                q.pn.verdict === 'right'
                  ? { kind: 'tick', x: mx - s * 1.2, y: my, w: 0, h: s }
                  : { kind: 'cross', x: mx - s * 0.5, y: my, w: 2, h: s },
              off: so,
            });
          lo = Math.min(lo, minText(q.items), q.pn.title ? s : 99);
          chunks.push(mine);
          if (col) y += q.head + q.bb.h;
          else x += q.w;
        });
        var each = []; // each panel's own box (its sign before it, title, verdict and drawing), in the set's frame
        chunks.forEach(function (cs, k) {
          cs.forEach(function (c) {
            var q = c.mark
              ? {
                  x: c.mark.x - (c.mark.kind === 'tick' ? 0 : s * 0.4),
                  y: c.mark.y,
                  w: c.mark.kind === 'tick' ? s * 1.4 : s * 0.8,
                  h: c.mark.h,
                }
              : boxOfItems(c.items);
            if (q) {
              var qq = { x: q.x + c.off[0], y: q.y + c.off[1], w: q.w, h: q.h };
              box0 = union(box0, qq);
              each[k] = union(each[k] || null, qq);
            }
          });
        });
        return { col: col, chunks: chunks, box0: box0, lo: lo, each: each };
      };
      // side by side or one under the other (unless `dir` says): both are tried, each at its full size and then smaller down to the floor, and
      // the one seen where the line is wins (in view first, then one the camera can scroll to, larger before smaller), never a visit while the
      // other can be seen (Q81 rehearsal: the side-by-side set had no room in a laptop's view, the camera went sideways and cut the column)
      var near = nearOf(p, ctx, h),
        g = b.handGroup(),
        dirs = h.dir ? [h.dir === 'column'] : [false, true],
        pl = null,
        lay = null;
      var rank = function (q) {
        return !q ? -1 : q.spot.inView ? 3 + q.k : q.spot.view ? 2 + q.k : q.k;
      };
      dirs.forEach(function (col) {
        var L = layout(col),
          q = place(p, [], near.box, h.side, g, null, curLine(p, ctx), L.box0, L.lo, null, true);
        if (q && rank(q) > rank(pl)) {
          pl = q;
          lay = L;
        }
      });
      if (!pl) {
        g.parentNode.removeChild(g);
        console.warn('hand: no free place for a two-case sketch');
        return;
      }
      var col = lay.col,
        chunks = lay.chunks,
        lo = lay.lo;
      var org = orgOf(pl),
        k0 = pl.k;
      g._box = pl.spot.box;
      g.setAttribute('data-hand-move', 'rough');
      g.setAttribute('data-panels', String(ps.length));
      var inkFor = function (k) {
        var ink = [];
        chunks[k].forEach(function (c) {
          var o = { x: org.x + k0 * c.off[0], y: org.y + k0 * c.off[1] };
          if (c.mark) {
            var mb = { x: o.x + k0 * c.mark.x, y: o.y + k0 * c.mark.y, w: k0 * c.mark.w, h: k0 * c.mark.h };
            ink = ink.concat(
              b.mark(c.mark.kind, mb, {
                color: rt.WB.LASER,
                layer: g,
                size: 3.6,
                size2: mb.h * (c.mark.kind === 'tick' ? 0.5 : 0.36),
              }),
            );
          } else
            ink = ink.concat(
              inkOf(
                p,
                c.items.map(function (it) {
                  return scaled(it, k0);
                }),
                o,
                g,
              ),
            );
        });
        return ink;
      };
      var drawK = function (k) {
        var ink = inkFor(k);
        log(p, h, 'panel', g._box, { k: k, of: ps.length, verdict: ps[k].pn.verdict || null });
        return b.draw(ink, ctx.pace(Math.max(600, b.paceFor(ink) * 0.8)));
      };
      log(
        p,
        h,
        'panels',
        pl.spot.box,
        Object.assign(
          info(pl, {
            panels: ps.length,
            dir: col ? 'column' : 'row',
            verdicts: ps.filter(function (q) {
              return q.mk;
            }).length,
          }),
          { minText: Math.round(lo * k0 * 10) / 10 },
        ),
      );
      var skipG = function () {
        if (g.parentNode) g.parentNode.removeChild(g);
      };
      // a panel's own place on the board (a later panel is framed by itself: the whole set can be taller than a phone shows, Q79 rh5)
      var boxK = function (k) {
        var q = lay.each[k];
        return q ? { x: org.x + k0 * q.x - 4, y: org.y + k0 * q.y - 4, w: k0 * q.w + 8, h: k0 * q.h + 8 } : g._box;
      };
      var allDrawn = { done: null },
        untilAll = new Promise(function (r) {
          allDrawn.done = r;
        });
      var firstDrawn = showAt(
          p,
          pl.spot,
          function () {
            var r = drawK(0);
            if (p.placeChip) p.placeChip();
            return r;
          },
          token,
          curLine(p, ctx),
          {
            what: 'rough panels',
            g: g,
            text: ps
              .map(function (q) {
                return q.pn.title || '';
              })
              .join(' '),
            skip: skipG,
            until: untilAll,
          },
        ),
        later = [];
      for (var k = 1; k < ps.length; k++)
        (function (k) {
          var tk = ps[k].pn.at ? ctx.at(ps[k].pn.at, null) : null;
          if (tk == null || tk <= t + 50) {
            firstDrawn = Promise.resolve(firstDrawn).then(function () {
              if (token === p.run && g.parentNode) return drawK(k);
            });
            return;
          }
          // through P.hand, as a move of his own: its word is its own, so the timeline and the detectors (LATE) see it as one
          var draw = function () {
            var bk = boxK(k);
            return showAt(
              p,
              { box: bk, inView: inside(bk, visible(p)) },
              function () {
                return drawK(k);
              },
              token,
              curLine(p, ctx),
              { what: 'rough panel', g: g, text: ps[k].pn.title || '', skip: function () {}, until: untilAll },
            );
          };
          later.push(
            ctx.pen(
              tk,
              function () {
                if (token !== p.run || !g.parentNode) return;
                return p.hand(
                  ctx,
                  { do: 'rough', at: ps[k].pn.at, text: ps[k].pn.title || null, _panel: draw },
                  tk,
                  token,
                );
              },
              { kind: 'hand', nat: 1000, limit: p.cfg.handLateMs },
            ),
          );
        })(k);
      // kept to its line's end, and never before its titles can be read after the last panel is drawn
      var all = Promise.all([firstDrawn].concat(later));
      all.then(allDrawn.done, allDrawn.done);
      stays(
        p,
        ctx,
        g,
        all,
        untilLine(p, ctx, h, t),
        ps
          .map(function (q) {
            return q.pn.title || '';
          })
          .join(' '),
      );
      return firstDrawn;
    }

    // ---------- a tally: a rough table that stays over several lines, filled cell by cell on the words that judge each row (§6b, T3) ----------
    // {"do": "rough", "id": <name>, "until": <line id>, "fill": "cells", "scene": {"table": {...}}}: drawn as its frame (the grid and the head
    // row; with `fill` every other cell is left empty); {"do": "fill", "ref": "cell:<name>/<row>.<col>"} writes one cell on its word; any mark
    // of his on `cell:<name>/<row>.<col>` (a tick on the row he judged, a ring on the column he reads the answer off). It stays until the line
    // `until` ends: on a laptop right of the column, where no row of working is written. At each use, when it is not wholly in view or
    // something now stands under it, it is written again in view near the line (its filled cells with it), so a counted thing is never
    // judged where the student can't see the count. On a phone, whose view is the column, it is shown for the line that uses it and written
    // again at its next use: kept up between, it would be under the rows written in between. Its ink is his hand's: never on the notes page.
    var TCELL = /^cell:([A-Za-z][A-Za-z0-9_-]*)\/([^.\/]+)\.(\d+)$/;
    function tallyOf(p, id) {
      return ((p.S && p.S.tallies) || {})[id] || null;
    }
    function isBody(it) {
      return it.type === 'text' && it.el !== 'head';
    } // a body cell: each row is its own part, the head row is `head`
    function lineIdx(p, id) {
      var its = (p.route && p.route.items) || [],
        k = -1;
      its.forEach(function (it, i) {
        if (it && it.id === id) k = i;
      });
      return k;
    }
    function tally(p, ctx, h, t, token) {
      var S = p.S,
        items = roughItems(p, h);
      if (!items) return;
      items = readable(p, items, ROOM[h.size] || ROOM.medium);
      var st = ((S.tallies = S.tallies || {})[h.id] = {
        h: h,
        items: items,
        fills: [],
        g: null,
        untilIdx: lineIdx(p, h.until),
        lastIdx: lastUse(p, h.id, h.until),
      });
      // A phone (phone frame, 2026-11-13): its view is the column, and the lines written between two uses of the tally take the board under
      // the working, where its place would be; kept up, its cells were written off screen (Q81 6 of 12, Q83 10 of 12) or the camera followed
      // each one down and back. So a tally used over more than one line is shown ONCE on a phone, filled, at its last use (`defer`); one used
      // within its own line stays in view while it is filled (P.handShow).
      if (p.narrow() && st.lastIdx > S.idx) {
        st.defer = true;
        p.handLog &&
          p.handLog(
            'defer',
            'tally',
            'used over ' +
              (st.lastIdx - S.idx + 1) +
              ' lines: shown once, filled, at its last use (line ' +
              st.lastIdx +
              ')',
          );
        log(p, h, 'tally deferred', null, { tally: h.id, last: st.lastIdx });
        return Promise.resolve();
      }
      return tallyShow(p, ctx, st, token, true);
    }
    // the last line (route index) whose moves use the tally `id` (a cell filled or marked), else its `until`
    function lastUse(p, id, until) {
      var its = (p.route && p.route.items) || [],
        lines = (p.extra && p.extra.lines) || {},
        k = until ? lineIdx(p, until) : -1,
        want = 'cell:' + id + '/';
      its.forEach(function (it, i) {
        if (it && it.id && lines[it.id] && JSON.stringify(lines[it.id].hands || []).indexOf(want) >= 0)
          k = Math.max(k, i);
      });
      return k;
    }
    // why it can't stay where it is (null: it can): gone, out of view, or something now under it
    function tallyWhy(p, st) {
      var g = st.g,
        v = visible(p);
      if (!(g && g.parentNode && +(g.getAttribute('opacity') || 1) > 0.5)) return 'gone';
      if (!inside(g._box, { x: v.x - 4, y: v.y - 4, w: v.w + 8, h: v.h + 8 })) return 'out of view';
      var w = walls(p, g).filter(function (x) {
        return hits(g._box, x);
      })[0];
      return w ? 'under ' + [w.x, w.y, w.w, w.h].map(Math.round).join(',') : null;
    }
    function tallyShow(p, ctx, st, token, fresh) {
      var b = p.board,
        S = p.S;
      endsHere(p, ctx, st);
      // a phone's tally used over several lines: nothing until its last use, then written once, every cell filled, where it is seen
      if (st.defer) {
        if (S.idx < st.lastIdx) return Promise.resolve('defer');
        if (st.g && st.g.parentNode && st.full) {
          // shown already in this line: in view again for a mark on it
          var pr =
            p.handShow && p.handShow(st.g._box, curLine(p, ctx), function () {}, token, { what: 'tally', g: st.g });
          return Promise.resolve(pr);
        }
        st.full = true;
        fresh = true;
      }
      var why = tallyWhy(p, st);
      if (!why) return Promise.resolve();
      // only out of view: the camera brings it back with the line where it stands (written again elsewhere, it went back and forth between
      // two places as the camera followed the working, Q81 rehearsal); written again only when that view can't hold both
      if (why === 'out of view' && p.narrow() && p.handShow)
        return Promise.resolve(
          p.handShow(st.g._box, curLine(p, ctx), function () {}, token, { what: 'tally', g: st.g }),
        ); // a phone: its frame planned (P.handShow)
      if (why === 'out of view') {
        var ln = curLine(p, ctx),
          hv = holdView(p, st.g._box, ln),
          sv = hv && visible(p, hv);
        // a phone whose view can't hold the line with it (the picture band takes the stage's top): the camera shows the tally alone, as it
        // was placed (alone, under the working); written again there each time, it went back and forth and its cells landed off screen
        if (p.narrow() && !(hv && (!ln || (ln.y >= sv.y && ln.y + Math.min(ln.h, 60) <= sv.y + sv.h)))) {
          hv = holdView(p, st.g._box, null);
          sv = hv && visible(p, hv);
          ln = null;
        }
        if (
          hv &&
          !(sv.x > visible(p).x + 1 && !p.narrow()) &&
          (!ln || (ln.y >= sv.y && ln.y + Math.min(ln.h, 60) <= sv.y + sv.h))
        ) {
          log(p, st.h, 'tally shown', st.g._box, { tally: st.h.id });
          return p.look(hv, 450, 1);
        }
        // a laptop's camera close in on the column (an ask's reply): it widens to take the tally in beside it, never below READABLE
        var cur = visible(p),
          wide = union(cur, { x: st.g._box.x - 12, y: st.g._box.y - 12, w: st.g._box.w + 24, h: st.g._box.h + 24 }),
          pz = picBox(p);
        if (pz && wide.y > pz.y && wide.y < pz.y + pz.h) wide = union(wide, pz); // its top edge never through the picture
        if (
          !p.narrow() &&
          p.readableW &&
          wide.w <= p.readableW() &&
          wide.h <= (cur.h * wide.w) / cur.w + 1 &&
          (!ln || ln.y >= wide.y)
        ) {
          log(p, st.h, 'tally shown', st.g._box, { tally: st.h.id, wider: true });
          return p.look(wide, 450, 1);
        }
      }
      if (st.g && st.g.parentNode) b.fadeOut(st.g, 250); // it goes, and is written again where it is seen
      st.fills = st.fills.filter(function (f) {
        return f.idx < S.idx || (f.idx === S.idx && f.run === p.run);
      }); // a rewind took the later ones back
      var g = b.handGroup(),
        near = { box: curLine(p, ctx) || { x: 64, y: S.y - ROW, w: 10, h: ROW } },
        minX = p.narrow() ? null : p.col() + 30;
      var strip = function (w, h) {
        return stripSpot(p, w, h, near.box, g, minX, curLine(p, ctx));
      };
      var pl =
        place(p, st.items, near.box, 'right', g, minX, curLine(p, ctx), null, null, strip) ||
        place(p, st.items, near.box, 'right', g, null, curLine(p, ctx));
      if (!pl) {
        g.parentNode.removeChild(g);
        console.warn('hand: no free place for a tally');
        return Promise.resolve();
      }
      st.g = g;
      st.k = pl.k;
      st.org = orgOf(pl);
      g._box = pl.spot.box;
      g.setAttribute('data-hand-move', 'rough');
      g.setAttribute('data-tally', st.h.id);
      (S.hands = S.hands || []).push(g);
      var filled = {};
      st.fills.forEach(function (f) {
        filled[f.k] = 1;
      });
      var shown = pl.use.filter(function (it, i) {
        return st.full || !(st.h.fill && isBody(st.items[i])) || filled[i];
      });
      log(
        p,
        st.h,
        fresh ? 'tally' : 'tally again',
        pl.spot.box,
        info(pl, {
          tally: st.h.id,
          cells: Object.keys(filled).length,
          why: fresh ? null : why,
          seen: [visible(p)].map(function (v) {
            return [v.x, v.y, v.w, v.h].map(Math.round);
          })[0],
        }),
      );
      watch(p, st, g);
      return showAt(
        p,
        pl.spot,
        function () {
          var ink = inkOf(p, shown, st.org, g),
            r = b.draw(ink, fresh ? ctx.pace(Math.max(700, b.paceFor(ink) * 0.8)) : 250);
          if (p.placeChip) p.placeChip();
          return r;
        },
        token,
        curLine(p, ctx),
        {
          what: st.full ? 'tally (filled, at its last use)' : 'tally',
          g: g,
          text: st.full
            ? (st.h.scene.table.rows || [])
                .map(function (r) {
                  return (r.cells || []).join(' ');
                })
                .join(' ')
            : '',
          skip: function () {
            if (g.parentNode) g.parentNode.removeChild(g);
            st.g = null;
          },
        },
      );
    }
    // Used on the line `until` itself: it goes when that line's voice ends, a moment after (the lesson's end, its Key points and recap,
    // are not lines of the route, so waiting for the next line kept it up through the whole recap, under the picture's copy: Q83 rehearsal)
    function endsHere(p, ctx, st) {
      if (st.untilIdx < 0 || p.S.idx < st.untilIdx || st.endSet === p.run) return;
      st.endSet = p.run;
      ctx.waitFor(ctx.dur + p.cfg.handHoldMs).then(function () {
        var g = st.g;
        if (g && g.parentNode) p.board.fadeOut(g, 500);
      });
    }
    // it goes when the line `until` is over (a phone: when the line that showed it is), a moment after, as his other marks do
    function watch(p, st, g) {
      var S = p.S,
        b = p.board,
        endIdx = p.narrow() || st.untilIdx < 0 ? S.idx : Math.max(st.untilIdx, S.idx);
      p.clock
        .until(function () {
          return !g.parentNode || st.g !== g || p.S !== S || p.mode === 'done' || S.idx > endIdx;
        })
        .then(function () {
          if (!g.parentNode || st.g !== g) return;
          return p.clock.wait(p.cfg.handHoldMs).then(function () {
            if (g.parentNode && st.g === g) b.fadeOut(g, 500);
          });
        });
    }
    // the item index of a cell of the tally's table (rows: `head`, a row's id, row1 …; columns from 1), as cellOf reads the picture's table
    function tallyCell(st, rowName, col) {
      var tb = (st.h.scene || {}).table || {},
        head = tb.head || null,
        rows = tb.rows || [];
      var all = (head ? [head] : []).concat(
          rows.map(function (r) {
            return r.cells || [];
          }),
        ),
        k = rowName === 'head' ? (head ? 0 : -1) : -1;
      rows.forEach(function (r, i) {
        if (r.id === rowName) k = i + (head ? 1 : 0);
      });
      var mm = /^row(\d+)$/.exec(rowName);
      if (k < 0 && mm) k = +mm[1] - 1 + (head ? 1 : 0);
      var cells = all[k],
        c = col - 1;
      if (!cells || c < 0 || cells[c] == null || !String(cells[c]).trim()) return -1;
      var part = rowName === 'head' ? 'head' : (rows[k - (head ? 1 : 0)] || {}).id || 'row' + (k + (head ? 0 : 1));
      var order = cells
        .map(function (x, i) {
          return { x: x, i: i };
        })
        .filter(function (o) {
          return o.x != null && String(o.x).trim();
        })
        .map(function (o) {
          return o.i;
        })
        .indexOf(c);
      var texts = st.items
        .map(function (it, i) {
          return { it: it, i: i };
        })
        .filter(function (o) {
          return o.it.el === part && o.it.type === 'text';
        })
        .sort(function (a, b) {
          return a.it.at[0] - b.it.at[0];
        });
      return texts[order] ? texts[order].i : -1;
    }
    function tallyBox(p, st, k) {
      var it = scaled(st.items[k], st.k),
        DE = rt.DiagramEngine,
        q =
          DE && DE.textBox
            ? DE.textBox(it)
            : {
                x: it.at[0],
                y: it.at[1] - (it.size || 30) * 0.8,
                w: (it.size || 30) * 0.55 * String(it.t).length,
                h: it.size || 30,
              };
      return { x: st.org.x + q.x, y: st.org.y + q.y, w: q.w, h: q.h };
    }
    function fillCell(p, ctx, h, t, token) {
      var m = TCELL.exec(h.ref || ''),
        st = m && tallyOf(p, m[1]),
        k = st ? tallyCell(st, m[2], +m[3]) : -1;
      if (k < 0) {
        console.warn('hand: no tally cell at', h.ref);
        return;
      }
      return tallyShow(p, ctx, st, token, false).then(function () {
        if (
          !st.fills.some(function (f) {
            return f.k === k;
          })
        )
          st.fills.push({ k: k, idx: p.S.idx, run: p.run }); // (a deferred tally writes it at its last use)
        if (token !== p.run || !st.g || !st.g.parentNode || st.full) return;
        var ink = p.laserItem(scaled(st.items[k], st.k), st.org, st.g);
        log(p, h, 'fill', tallyBox(p, st, k), { tally: st.h.id, inView: inside(tallyBox(p, st, k), visible(p)) });
        return p.board.draw(ink, ctx.pace(Math.max(450, p.board.paceFor(ink) * p.pen.write)));
      });
    }

    // ---------- a rough note with a name, and marks inside it ----------
    // The player's own rough note (P.handMove 'note'), remembered by its id so a later move can mark a part of it: he writes
    // "c V∞ / c (V∞ − Vt)" small at the side and strikes both c's. The strike is his rough work too: it is drawn in the note's own group,
    // so it fades with the note and never reaches the notes page (a strike on the board's own lines stays: that is a step of the working).
    function roughNote(p, ctx, h, t, token) {
      var b = p.board,
        near = first(p.handRefs(h.near && h.near !== 'here' ? h.near : null)) || hereOf(ctx);
      if (!near || !h.text) return;
      // A named note is one he will mark inside (a strike on the slip, a ring on a value): written near the board's own size, so what he
      // strikes stays readable (coordinator, 2026-11-12: the struck 21/4 of a note was too small to read under its cross)
      var g = b.handGroup(),
        l = p.notePlace(h.text, near.box, h.side, g, Math.round(p.cfg.noteSize * NAMED));
      if (p.notePhone) l = p.notePhone(l, h.text, ctx.here, h.side, g, Math.round(p.cfg.noteSize * NAMED)); // (a phone: beside the line when seen with less moving)
      g._box = l.box;
      g.setAttribute('data-hand-move', 'note');
      (p.S.roughNotes = p.S.roughNotes || {})[h.id] = { l: l, g: g };
      log(p, h, 'note:' + h.id, l.box, { away: !!l.away });
      var write = function () {
        var w = stays(
          p,
          ctx,
          g,
          b.draw(l.paths, ctx.pace(b.paceFor(l.paths) * p.pen.write)),
          p.handEnd(ctx, h, t),
          h.text,
        );
        if (p.placeChip) p.placeChip();
        return w;
      };
      // a phone: its frame planned before it is written (P.handShow); a note not drawn is not there to mark (markInNote finds nothing)
      var shown =
        p.handShow &&
        p.handShow(l.box, ctx.here || near.box, write, token, {
          what: 'note "' + h.text + '"',
          text: h.text,
          g: g,
          skip: function () {
            l.remove();
            if (g.parentNode) g.parentNode.removeChild(g);
            delete p.S.roughNotes[h.id];
          },
        });
      if (shown) return shown;
      if (!l.away) return write();
      // no free place in view (a phone's full column): the camera shows it with what it is about while it is written (P.noteShow)
      return p.noteShow ? p.noteShow(l.box, near.box, write, token) : write();
    }
    function markInNote(p, ctx, h) {
      var b = p.board,
        ink = [];
      // only parts of his notes: a mark that also named a line of the board would be his rough work on the solution (the validator refuses the mix)
      [].concat(h.refs || h.ref || []).forEach(function (r) {
        var m = /^note:([^\/]+)/.exec(String(r)),
          x = m ? noteRef(p, m[1], String(r).slice(m[0].length + 1) || null) : null,
          n = m && (p.S.roughNotes || {})[m[1]];
        if (!x || !x.box || !n) {
          console.warn('hand: nothing at', r);
          return;
        }
        // in a group of its own inside the note's (it fades with the note), marked so a recording knows a mark was made (board_timeline's shots)
        var mg = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        mg.setAttribute('data-hand-mark', h.do);
        n.g.appendChild(mg);
        // in the hand's ink, or in the role the move says it is (ADR 0053): a slip crossed out is `role: "mistake"` (rh5 T2: the amber strike on
        // an amber "C" of his note was hard to see; the board's mistake colour says "this is the wrong part")
        var col = h.role && rt.WB.roleColour ? rt.WB.roleColour(h.role) : rt.WB.LASER,
          xb = x.box;
        // A strike or cross on a value of his note leaves it readable: one diagonal stroke, corner to corner and a little past (an X, or a
        // level strike through a fraction's bar, hid the 21/4 it crossed out, Q83 marked D). Other marks as on the board.
        if (h.do === 'cross' || (h.do === 'strike' && xb.h > p.cfg.noteSize * 1.25))
          ink = ink.concat(
            b.inkFromPolylines(
              [
                [
                  [xb.x - 3, xb.y + xb.h + 2],
                  [xb.x + xb.w + 3, xb.y - 2],
                ],
              ],
              { color: col, layer: mg, size: 3.2 },
              mg,
            ),
          );
        else ink = ink.concat(b.mark(h.do, xb, { color: col, layer: mg, pad: 2, enclose: false }));
      });
      if (!ink.length) return;
      log(p, h, 'in note', null, { mark: h.do });
      return b.draw(ink, ctx.pace(h.do === 'circle' || h.do === 'box' ? 600 : 420));
    }

    // ---------- a link: a curved arrow between two things, round the writing ----------
    // From the edge of one to the edge of the other, bowed to the side where it crosses the least writing (a quadratic curve, tried at four
    // bows each way), so it never runs through the lines between them as a straight arrow would (P.handArrow then gives up and rings both).
    function link(p, ctx, h, t, token) {
      var src = p.handRefs(h.from)[0];
      if (src && !src.box && src.q != null) return qlink(p, ctx, h, t, token, src); // from the question panel to the board (below)
      var b = p.board,
        A = first(p.handRefs(h.from)),
        B = first(p.handRefs(h.to));
      if (!A || !B) return;
      var a = A.box,
        c = B.box,
        g = b.handGroup(),
        o = { color: rt.WB.LASER, layer: g, size: 3.6 };
      // what it must not run through: the writing, his kept rows, his other marks, and the picture's own labels (a table's other cells: the
      // first rehearsal's arrow from "45" left through the "15" under it)
      // Its ends sit on the things it joins, so only its middle is counted: the lines that hold its ends still count where it would cross
      // their other writing ("the power comes in front" bowed through the "ln" of its own line, Q80 rehearsal).
      var S = p.S,
        block = Object.keys(S.lines)
          .map(function (k) {
            return S.lines[k].box;
          })
          .concat(
            p.keptRows(),
            p.handBoxes(g),
            (S.dlabels || []).map(function (d) {
              return d.box;
            }),
          )
          .filter(function (w) {
            return !(
              inside(w, { x: a.x - 2, y: a.y - 2, w: a.w + 4, h: a.h + 4 }) ||
              inside(w, { x: c.x - 2, y: c.y - 2, w: c.w + 4, h: c.h + 4 })
            );
          });
      // one pointing gesture at a time: an earlier link still fading goes now (two long curves side by side read as a tangle, Q80 rehearsal)
      dropLinks(S, g);
      var ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 },
        cc = { x: c.x + c.w / 2, y: c.y + c.h / 2 },
        L = Math.hypot(cc.x - ca.x, cc.y - ca.y) || 1;
      var nx = -(cc.y - ca.y) / L,
        ny = (cc.x - ca.x) / L,
        best = null;
      var leave = function (from, box, ctl) {
        // where the curve from a box's centre towards the control point leaves the box
        for (var s = 0; s <= 1.0001; s += 0.02) {
          var q = { x: from.x + (ctl.x - from.x) * s, y: from.y + (ctl.y - from.y) * s };
          if (q.x < box.x - 6 || q.x > box.x + box.w + 6 || q.y < box.y - 6 || q.y > box.y + box.h + 6) return q;
        }
        return from;
      };
      var tryCtl = function (ctl, bow, sd) {
        var p0 = leave(ca, a, ctl),
          p1 = leave(cc, c, ctl),
          pts = [],
          cost = 0;
        for (var i = 0; i <= 28; i++) {
          var s = i / 28,
            u = 1 - s;
          pts.push([u * u * p0.x + 2 * u * s * ctl.x + s * s * p1.x, u * u * p0.y + 2 * u * s * ctl.y + s * s * p1.y]);
        }
        pts.slice(4, 25).forEach(function (q) {
          block.forEach(function (w) {
            if (q[0] > w.x && q[0] < w.x + w.w && q[1] > w.y + 3 && q[1] < w.y + w.h - 3) cost += 1;
          });
        });
        cost += Math.abs(bow) / 400; // the gentlest bow that is clear
        if (!best || cost < best.cost) best = { pts: pts, cost: cost, ctl: ctl, sd: sd };
      };
      [0.22, 0.38, 0.55, 0.75].forEach(function (k) {
        [1, -1].forEach(function (sd) {
          var bow = Math.max(34, L * k) * sd;
          tryCtl({ x: (ca.x + cc.x) / 2 + nx * bow, y: (ca.y + cc.y) / 2 + ny * bow }, bow, sd);
        });
      });
      // Two places in one column with rows between them (a slope found three lines up, used here): any bow of that size crossed the rows
      // between (rh5 trial T4, Q83: "crosses 15"). Out past the column's edge instead, right or left of every row between: a quadratic's
      // middle is halfway to its control point, so the control sits twice as far out as the edge.
      var y0 = Math.min(a.y, c.y),
        y1 = Math.max(a.y + a.h, c.y + c.h),
        between = block
          .filter(function (w) {
            return w.y < y1 && w.y + w.h > y0;
          })
          .concat([a, c]);
      var right =
          between.reduce(function (m, w) {
            return Math.max(m, w.x + w.w);
          }, -1e9) + 30,
        left =
          between.reduce(function (m, w) {
            return Math.min(m, w.x);
          }, 1e9) - 30;
      [
        [right, 1],
        [left, -1],
      ].forEach(function (e) {
        if (e[0] > 0)
          tryCtl({ x: 2 * e[0] - (ca.x + cc.x) / 2, y: (ca.y + cc.y) / 2 }, Math.abs(2 * e[0] - ca.x - cc.x) / 2, e[1]);
      });
      // Through free board, round the writing (coordinator 2026-11-12): the bows above were the old way and still crossed rows of working
      // when the two places were rows apart (Q83: "crosses 15"); none of them is drawn now unless no grid can be laid. No free way: both
      // ringed with the same small tag, no line over the working.
      // `pair` (rh5 trials ruling, 2026-11-13, T4): two places far apart on the board are ringed with one tag, never joined by a curve round
      // the working (Q83's 5-8 row loops: three of four judges lost the sentence); the writer asks for it, the same drawing as no free way
      var rt = h.pair ? false : boardRoute(p, g, a, c, routeArea(p, [a, c]));
      if (rt === false) {
        var rk = ringPair(p, g, [a, c], o),
          rb = union(a, c);
        // still a link (the checks leave a link's rings on their things, as for any ring of his), with no stroke (`_pts`); its walls are its two rings
        g._box = rb;
        g._boxes = [a, c].map(function (x) {
          return { x: x.x - 10, y: x.y - 14, w: x.w + 30, h: x.h + 24 };
        });
        g.setAttribute('data-hand-move', 'link');
        log(p, h, 'rings (no free way)', rb);
        var vr = p.teacherView || b.view,
          drawR = function () {
            return stays(p, ctx, g, b.draw(rk, ctx.pace(700)), p.handEnd(ctx, h, t));
          };
        var plR =
          p.handShow &&
          p.handShow(rb, curLine(p, ctx), drawR, token, {
            what: 'link rings',
            g: g,
            skip: function () {
              if (g.parentNode) g.parentNode.removeChild(g);
            },
          });
        if (plR) return plR;
        return inside(rb, vr) ? drawR() : p.showing(rb, drawR, token);
      }
      if (rt) {
        best = { pts: rt, cost: 0, free: true };
        g._boxes = segBoxes(rt);
      }
      var pts = best.pts,
        head = function (end, back) {
          var ux = end[0] - back[0],
            uy = end[1] - back[1],
            len = Math.hypot(ux, uy) || 1,
            hs = 14;
          ux /= len;
          uy /= len;
          return [
            [end[0] - ux * hs - uy * hs * 0.55, end[1] - uy * hs + ux * hs * 0.55],
            end,
            [end[0] - ux * hs + uy * hs * 0.55, end[1] - uy * hs - ux * hs * 0.55],
          ];
        };
      var ink = [];
      if (h.ring) ink = ink.concat(b.mark('circle', a, { color: o.color, layer: g, pad: 4 }));
      ink = ink.concat(
        b.inkFromPolylines([pts], o, g),
        b.inkFromPolylines([head(pts[pts.length - 1], pts[pts.length - 4])], o, g),
      );
      if (h.both) ink = ink.concat(b.inkFromPolylines([head(pts[0], pts[3])], o, g));
      if (h.ring) ink = ink.concat(b.mark('circle', c, { color: o.color, layer: g, pad: 4 }));
      var bx = pts.reduce(function (m, q) {
        return union(m, { x: q[0], y: q[1], w: 1, h: 1 });
      }, null);
      // No words on the curve: a word he writes is a rough `note` of its own (placed in free space and checked like every note); a label
      // riding the curve sat on the lines it bowed past (first rehearsal, Q80 "same").
      g._box = bx;
      g._pts = pts; // the stroke itself, for the overlap detector (tools/visual_faults.js): its box is not where its ink is
      g.setAttribute('data-hand-move', 'link');
      log(p, h, best.free ? 'free way' : best.cost >= 1 ? 'crosses ' + Math.floor(best.cost) : 'clear', bx);
      var v = p.teacherView || b.view,
        all = union(union(a, c), bx);
      var draw = function () {
        return stays(p, ctx, g, b.draw(ink, ctx.pace(900)), p.handEnd(ctx, h, t));
      };
      var plL =
        p.handShow &&
        p.handShow(all, curLine(p, ctx), draw, token, {
          what: 'link',
          g: g,
          skip: function () {
            if (g.parentNode) g.parentNode.removeChild(g);
          },
        });
      if (plL) return plL;
      return inside(all, v) ? draw() : p.showing(all, draw, token);
    }

    function dropLinks(S, keep) {
      (S.hands || []).forEach(function (o) {
        var k = o.getAttribute && o.getAttribute('data-hand-move');
        if (o !== keep && o.parentNode && (k === 'link' || k === 'qlink')) o.parentNode.removeChild(o);
      });
    }

    // ---------- a link from the question to the board ----------
    // T4 (rh5 review §6b, 2026-11-12): "The question says the new capacitance is four C": his hand goes from the 4C in the question to the 4C
    // on the board line that uses it. Any question ref can be the source (`qtext:` a piece of its text, a [[mark]], `option:B`, `qcell:`, a
    // spot on its picture); the target is on the board. The question is HTML beside the board (a phone: above it) and the board an svg with
    // its own camera, so the stroke is drawn on a layer over both (an svg in the player's window, `data-hand-move="qlink"`) and placed again
    // on every frame while it is up: the camera may glide, the panel scroll. It is his hand: the hand's ink, never on the notes page, in S.hands
    // (a rewind takes it at once), held until its `till` word or its sentence's end, then faded. The source is underlined first, then the curve
    // drawn to the target, bowed to the side that crosses less of the board's writing. A folded question (a phone) is opened and the source
    // scrolled into the panel's view, as the question's laser does. While the target is off the board's view the stroke is hidden.
    var NS = 'http://www.w3.org/2000/svg';
    function qOpen(p, el) {
      var box = p.$('.l5-q');
      if (box && box.classList.contains('fold')) p.qFold(false); // React renders the toggle's words (ui/QuestionCard.jsx)
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    // the source on screen now: its rects (a formula, a run of words over two lines, a part of the question's picture), only what shows in the panel
    function qRects(p, src) {
      var rs = [],
        panel = p.$('.l5-q'),
        pr = panel && panel.getBoundingClientRect();
      if (src.qrects) rs = [].slice.call(src.qrects());
      else {
        var t = p.qTarget(src.q),
          el = t && (t.node || t.wrap);
        if (!el) return [];
        var r = el.getBoundingClientRect();
        rs = t.pct
          ? [
              {
                left: r.left + (r.width * t.pct[0]) / 100,
                top: r.top + (r.height * t.pct[1]) / 100,
                width: (r.width * t.pct[2]) / 100,
                height: (r.height * t.pct[3]) / 100,
              },
            ]
          : [].slice.call(el.getClientRects());
      }
      return rs
        .map(function (r) {
          return { x: r.left, y: r.top, w: r.width, h: r.height };
        })
        .filter(function (r) {
          return (
            r.w > 1 &&
            r.h > 1 &&
            (!pr || (r.y + r.h > pr.top && r.y < pr.bottom && r.x + r.w > pr.left && r.x < pr.right))
          );
        });
    }
    function qEl(p, src) {
      if (src.q && src.q.nodeType === 1) return src.q;
      var t = p.qTarget(src.q);
      return t && (t.node || t.wrap);
    }
    // a board box on screen (the svg's own fit: Board.viewMap), with the board's rect to tell whether it is in view
    function onScreen(p, box) {
      var r = p.board.svg.getBoundingClientRect(),
        m = p.board.viewMap(r.width, r.height);
      if (!m) return null;
      return {
        x: r.left + m.ox + (box.x - m.v.x) * m.k,
        y: r.top + m.oy + (box.y - m.v.y) * m.k,
        w: box.w * m.k,
        h: box.h * m.k,
        k: m.k,
        stage: { x: r.left, y: r.top, w: r.width, h: r.height },
      };
    }
    // ---------- a way through free board, for a link ----------
    // A link must never run over the working (coordinator, 2026-11-12, on the first trial pictures: the curve from the question's 4C cut
    // through six written rows; Q83's slope links through the rows between). So it goes where nothing is written: a shortest way on a grid
    // over the board, round every row's ink, kept row, picture, label, sticky note and mark of his, keeping its distance from writing where it
    // can (cells next to ink cost more, so it takes the gutter beside the working, the picture's side or the margin before it squeezes between
    // two rows), then a short last hop onto the thing from its free side. Measured, never given: no coordinates in the data.
    var RT = { cell: 5, pad: 2, near: 16, nearCost: 5, reach: 30, detour: 2.6, extra: 500 };
    function routeWalls(p, g, ends) {
      var S = p.S,
        out = [];
      var bb = function (e) {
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
        var segs = L.segs || [];
        if (!segs.length) out.push(L.box);
        segs.forEach(function (sg) {
          var e = sg.box || (sg.l && sg.l.box) || null,
            r = sg.l && bb(sg.l.g);
          out.push(r ? union(e, r) : e);
        });
        if (L.answer) out.push(L.answer.box || bb(L.answer.g));
      });
      out = out.concat(
        p.keptRows(),
        (S.dlabels || []).map(function (d) {
          return d.box;
        }),
        [S.note && S.note.box],
        p.handBoxes(g),
      );
      // and the row the next line will be written on, under everything laid out so far (as P.notePlace keeps it): a link left there while it
      // faded had the next line written under it (Q83: LINK ON INK on "At x = −1, f has")
      var col = p.col(),
        low = out.reduce(function (m, w) {
          return w && w.x < col ? Math.max(m, w.y + w.h) : m;
        }, S.y);
      out.push({ x: 0, y: S.y - ROW * 0.75, w: col, h: ROW * 1.2 }, { x: 0, y: low, w: col, h: ROW * 1.3 });
      // a picture that holds one of the ends (a part of it) is where the link starts or ends: left out; any other picture is a wall. The rows
      // stay walls even where an end is on them: the link leaves its piece above, below or past the row's end, never along the row's writing
      var pics = (S.pics || []).concat([S.zone && S.zone.box, S.molBox]).filter(function (w) {
        return (
          w &&
          !ends.some(function (e) {
            return e.x >= w.x - 1 && e.y >= w.y - 1 && e.x + e.w <= w.x + w.w + 1 && e.y + e.h <= w.y + w.h + 1;
          })
        );
      });
      return out.concat(pics).filter(function (w) {
        return w && w.w * w.h > 0;
      });
    }
    // Board points from `starts` (cells near a box, or a band on the view's edge) to `goal` (a box), through `area`; null = no way that is not
    // a long detour round everything.
    function freeRoute(walls, area, starts, goal) {
      var C = RT.cell,
        cols = Math.ceil(area.w / C),
        rows = Math.ceil(area.h / C);
      RT.last = { cols: cols, rows: rows, walls: walls.length }; // what the last search saw (the log carries it: why a link fell back to rings)
      if (cols * rows > 400000 || cols < 2 || rows < 2) return null;
      var block = new Uint8Array(cols * rows),
        near = new Uint8Array(cols * rows);
      var mark = function (w, grow, arr) {
        var x0 = Math.max(0, Math.floor((w.x - grow - area.x) / C)),
          x1 = Math.min(cols - 1, Math.floor((w.x + w.w + grow - area.x) / C));
        var y0 = Math.max(0, Math.floor((w.y - grow - area.y) / C)),
          y1 = Math.min(rows - 1, Math.floor((w.y + w.h + grow - area.y) / C));
        for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) arr[y * cols + x] = 1;
      };
      walls.forEach(function (w) {
        mark(w, RT.near, near);
        mark(w, RT.pad, block);
      });
      var cx = function (i) {
          return area.x + ((i % cols) + 0.5) * C;
        },
        cy = function (i) {
          return area.y + (Math.floor(i / cols) + 0.5) * C;
        };
      var dist = function (x, y, b) {
        var dx = Math.max(b.x - x, 0, x - b.x - b.w),
          dy = Math.max(b.y - y, 0, y - b.y - b.h);
        return Math.hypot(dx, dy);
      };
      var gx = goal.x + goal.w / 2,
        gy = goal.y + goal.h / 2;
      var cost = new Float64Array(cols * rows).fill(Infinity),
        done = new Uint8Array(cols * rows),
        from = new Int32Array(cols * rows).fill(-1),
        heap = [];
      var push = function (i, f) {
        heap.push([f, i]);
        var k = heap.length - 1;
        while (k) {
          var q = (k - 1) >> 1;
          if (heap[q][0] <= heap[k][0]) break;
          var t = heap[q];
          heap[q] = heap[k];
          heap[k] = t;
          k = q;
        }
      };
      var pop = function () {
        var top = heap[0],
          last = heap.pop();
        if (heap.length) {
          heap[0] = last;
          var k = 0;
          for (;;) {
            var l = 2 * k + 1,
              r = l + 1,
              m = k;
            if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
            if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
            if (m === k) break;
            var t = heap[m];
            heap[m] = heap[k];
            heap[k] = t;
            k = m;
          }
        }
        return top;
      };
      var any = false;
      starts(cols, rows, cx, cy).forEach(function (i) {
        if (i >= 0 && i < cols * rows && !block[i]) {
          cost[i] = 0;
          push(i, Math.hypot(cx(i) - gx, cy(i) - gy));
          any = true;
        }
      });
      RT.last.starts = starts(cols, rows, cx, cy).length;
      RT.last.free = heap.length;
      if (!any) return null;
      var end = -1,
        D = [
          [1, 0, 1],
          [-1, 0, 1],
          [0, 1, 1],
          [0, -1, 1],
          [1, 1, 1.414],
          [1, -1, 1.414],
          [-1, 1, 1.414],
          [-1, -1, 1.414],
        ];
      while (heap.length) {
        var top = pop(),
          i = top[1];
        if (done[i]) continue; // a cell is settled once (re-pushed copies of it are stale): without it the search went round for millions of steps
        done[i] = 1;
        if (dist(cx(i), cy(i), goal) <= RT.reach) {
          end = i;
          break;
        }
        var x = i % cols,
          y = Math.floor(i / cols);
        for (var d = 0; d < 8; d++) {
          var nx = x + D[d][0],
            ny = y + D[d][1];
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          var j = ny * cols + nx;
          if (block[j] || done[j]) continue;
          var c2 = cost[i] + C * D[d][2] * (1 + (near[j] ? RT.nearCost : 0));
          if (c2 < cost[j]) {
            cost[j] = c2;
            from[j] = i;
            push(j, c2 + Math.hypot(cx(j) - gx, cy(j) - gy));
          }
        }
      }
      RT.last.found = end >= 0;
      if (end < 0) return null;
      var cells = [];
      for (var k = end; k >= 0; k = from[k]) cells.unshift(k);
      // the fewest straight runs that stay on free cells (a grid path is a staircase)
      var free = function (a, b) {
        var n = Math.ceil(Math.hypot(cx(b) - cx(a), cy(b) - cy(a)) / (C / 2));
        for (var s = 1; s < n; s++) {
          var xx = Math.floor((cx(a) + ((cx(b) - cx(a)) * s) / n - area.x) / C),
            yy = Math.floor((cy(a) + ((cy(b) - cy(a)) * s) / n - area.y) / C);
          if (block[yy * cols + xx]) return false;
        }
        return true;
      };
      var keep = [cells[0]],
        at = 0;
      // looking at most LOOK cells ahead: from every cell to every later one was quadratic in a long route's length times each check's, and a
      // route round a whole column (Q83) stopped the page
      var LOOK = 90;
      while (at < cells.length - 1) {
        var far = at + 1;
        for (var q = Math.min(cells.length - 1, at + LOOK); q > at + 1; q--)
          if (free(cells[at], cells[q])) {
            far = q;
            break;
          }
        keep.push(cells[far]);
        at = far;
      }
      return keep.map(function (i) {
        return [cx(i), cy(i)];
      });
    }
    // corners rounded (a hand does not turn at right angles), a little in from each corner, no more than half of either run
    function rounded(P) {
      if (P.length < 3) return P.slice();
      var out = [P[0]];
      for (var i = 1; i < P.length - 1; i++) {
        var a = P[i - 1],
          c = P[i],
          e = P[i + 1],
          l1 = Math.hypot(c[0] - a[0], c[1] - a[1]),
          l2 = Math.hypot(e[0] - c[0], e[1] - c[1]),
          r = Math.min(40, l1 * 0.45, l2 * 0.45);
        var p0 = [c[0] - ((c[0] - a[0]) / (l1 || 1)) * r, c[1] - ((c[1] - a[1]) / (l1 || 1)) * r],
          p1 = [c[0] + ((e[0] - c[0]) / (l2 || 1)) * r, c[1] + ((e[1] - c[1]) / (l2 || 1)) * r];
        for (var s = 0; s <= 6; s++) {
          var u = s / 6,
            v = 1 - u;
          out.push([
            v * v * p0[0] + 2 * v * u * c[0] + u * u * p1[0],
            v * v * p0[1] + 2 * v * u * c[1] + u * u * p1[1],
          ]);
        }
      }
      out.push(P[P.length - 1]);
      return out;
    }
    var nearestOn = function (b, q, pad) {
      return [
        Math.max(b.x - pad, Math.min(q[0], b.x + b.w + pad)),
        Math.max(b.y - pad, Math.min(q[1], b.y + b.h + pad)),
      ];
    };
    var lengthOf = function (P) {
      var n = 0;
      for (var i = 1; i < P.length; i++) n += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
      return n;
    };
    // the way from box a to box c on the board (both its ends a short hop onto the thing), or false when there is none worth drawing
    function boardRoute(p, g, a, c, area) {
      var walls = routeWalls(p, g, [a, c]);
      var near = function (b) {
        return function (cols, rows, cx, cy) {
          var out = [];
          for (var i = 0; i < cols * rows; i++) {
            var x = cx(i),
              y = cy(i);
            if (Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h)) <= RT.reach)
              out.push(i);
          }
          return out;
        };
      };
      var P = freeRoute(walls, area, near(a), c);
      if (!P) return false;
      P = rounded([nearestOn(a, P[0], 4)].concat(P, [nearestOn(c, P[P.length - 1], 4)]));
      var straight = Math.hypot(c.x + c.w / 2 - a.x - a.w / 2, c.y + c.h / 2 - a.y - a.h / 2);
      return lengthOf(P) > RT.detour * straight + RT.extra ? false : P;
    }
    // No way through free board: he rings both and gives each the same small tag (a filled dot at the ring's upper right), no line over the
    // working (coordinator, 2026-11-12)
    function ringPair(p, g, boxes, o) {
      var b = p.board,
        ink = [];
      boxes.forEach(function (bx) {
        ink = ink.concat(b.mark('circle', bx, { color: o.color, layer: g, pad: 4 }));
        var cx = bx.x + bx.w + 8,
          cy = bx.y - 6,
          dot = [];
        for (var k = 0; k <= 12; k++)
          dot.push([cx + 4 * Math.cos((k / 12) * 2 * Math.PI), cy + 4 * Math.sin((k / 12) * 2 * Math.PI)]);
        ink = ink.concat(
          b.inkFromPolylines(
            [
              dot,
              [
                [cx - 1.5, cy],
                [cx + 1.5, cy],
              ],
            ],
            Object.assign({}, o, { size: 5 }),
            g,
          ),
        );
      });
      return ink;
    }
    // a polyline as one box per piece, a stroke's width either side (what his other marks must keep off)
    function segBoxes(P) {
      var out = [];
      for (var i = 1; i < P.length; i++) {
        var a = P[i - 1],
          c = P[i];
        out.push({
          x: Math.min(a[0], c[0]) - 8,
          y: Math.min(a[1], c[1]) - 8,
          w: Math.abs(c[0] - a[0]) + 16,
          h: Math.abs(c[1] - a[1]) + 16,
        });
      }
      return out;
    }
    function routeArea(p, boxes) {
      var v = p.teacherView || p.board.view,
        u = boxes.reduce(
          function (m, x) {
            return union(m, x);
          },
          { x: v.x + 8, y: v.y + 8, w: v.w - 16, h: v.h - 16 },
        );
      return { x: u.x - 30, y: u.y - 30, w: u.w + 60, h: u.h + 60 };
    }
    function qlink(p, ctx, h, t, token, src) {
      var b = p.board,
        S = p.S,
        B = first(p.handRefs(h.to)),
        host = p.modal || rt.body,
        el0 = qEl(p, src);
      if (!B || !el0) return;
      // A phone never opens the folded question for it: the strip's unfolding shrank the board's stage under the readable scale for the
      // rest of the line (Q77 phone: 0.34x for 26 s, detector SMALL). There the link is drawn only from a source the folded strip shows.
      if (!p.narrow()) qOpen(p, el0);
      else if (!qRects(p, src).length) {
        log(p, h, 'question hidden', B.box, { from: h.from });
        return;
      }
      var colour = (getComputedStyle(b.svg).getPropertyValue('--wb-hand') || '').trim() || '#a85d00';
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('data-hand-move', 'qlink');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText =
        'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;overflow:visible;z-index:40';
      var mk = function (w) {
        var q = document.createElementNS(NS, 'path');
        q.setAttribute('fill', 'none');
        q.setAttribute('stroke', colour);
        q.setAttribute('stroke-linecap', 'round');
        q.setAttribute('stroke-linejoin', 'round');
        q.setAttribute('stroke-width', w);
        svg.appendChild(q);
        return q;
      };
      var under = mk(2.6),
        lead = mk(2.6),
        head = mk(2.6),
        tag = mk(2.6);
      head.style.opacity = 0;
      var g2 = null,
        prog = 0,
        gone = false,
        way = null,
        side = null;
      // The board part of the way, found once in board units (it moves with the camera: placed again every frame): from the view's edge that
      // faces the question panel (a laptop: the right edge; a phone: the top) through free board to the target. None: a ring and a tag at
      // each end instead of a line (coordinator, 2026-11-12).
      var findWay = function () {
        var panel = p.$('.l5-q').getBoundingClientRect(),
          st = b.svg.getBoundingClientRect(),
          v = p.teacherView || b.view;
        side =
          panel.left >= st.right - 4
            ? 'right'
            : panel.bottom <= st.top + 4
              ? 'top'
              : panel.right <= st.left + 4
                ? 'left'
                : 'top';
        var area = { x: v.x + 6, y: v.y + 6, w: v.w - 12, h: v.h - 12 },
          band = 30;
        var edge = function (cols, rows, cx, cy) {
          var out = [];
          for (var i = 0; i < cols * rows; i++) {
            var x = cx(i),
              y = cy(i);
            // a phone (the board under the panel): its left edge, where the leader comes down the panel's padding; from the top edge the
            // last leg crossed the picture pinned over the board's top (Q79 phone)
            var fromEdge = side === 'right' ? area.x + area.w - x : x - area.x; // how far in from the edge the leader comes to
            if (fromEdge <= band) out.push(i);
          }
          return out;
        };
        var P = freeRoute(routeWalls(p, svg, [B.box]), area, edge, B.box);
        if (!P) return false;
        P = rounded(P.concat([nearestOn(B.box, P[P.length - 1], 4)]));
        return P;
      };
      var place = function () {
        if (!svg.isConnected) {
          gone = true;
          return false;
        }
        var rs = qRects(p, src),
          T = onScreen(p, B.box);
        var stg = T && T.stage,
          inStage = T && T.x + T.w > stg.x && T.x < stg.x + stg.w && T.y + T.h > stg.y && T.y < stg.y + stg.h;
        if (!rs.length || !inStage) {
          svg.style.visibility = 'hidden';
          return true;
        }
        svg.style.visibility = '';
        var tc = { x: T.x + T.w / 2, y: T.y + T.h / 2 };
        var s = rs.slice().sort(function (a, c) {
          return (
            Math.hypot(a.x + a.w / 2 - tc.x, a.y + a.h / 2 - tc.y) -
            Math.hypot(c.x + c.w / 2 - tc.x, c.y + c.h / 2 - tc.y)
          );
        })[0];
        var sw = Math.max(2.2, Math.min(3.6 * T.k, 4)),
          panel = p.$('.l5-q'),
          pr = panel && panel.getBoundingClientRect();
        [under, lead, head, tag].forEach(function (q) {
          q.setAttribute('stroke-width', sw.toFixed(2));
        });
        // the source ringed (a piece of a sentence: a ring says exactly which)
        var ex = s.x + s.w / 2,
          ey = s.y + s.h / 2,
          rx = s.w / 2 + 5,
          ry = s.h / 2 + 3;
        under.setAttribute(
          'd',
          'M' +
            (ex - rx).toFixed(1) +
            ' ' +
            ey.toFixed(1) +
            'A' +
            rx.toFixed(1) +
            ' ' +
            ry.toFixed(1) +
            ' 0 1 0 ' +
            (ex + rx).toFixed(1) +
            ' ' +
            ey.toFixed(1) +
            'A' +
            rx.toFixed(1) +
            ' ' +
            ry.toFixed(1) +
            ' 0 1 0 ' +
            (ex - rx).toFixed(1) +
            ' ' +
            ey.toFixed(1),
        );
        var rl = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
        under.style.strokeDasharray = rl.toFixed(1);
        under.style.strokeDashoffset = (rl * (1 - Math.min(1, prog / 0.2))).toFixed(1);
        var map = function (q) {
          var m = onScreen(p, { x: q[0], y: q[1], w: 0, h: 0 });
          return [m.x, m.y];
        };
        if (way === false) {
          // no free way: the same small tag beside the source's ring as beside the target's (ringPair on the board)
          var dx = ex + rx + 6,
            dy = ey - ry - 4,
            d = 'M';
          for (var k = 0; k <= 12; k++)
            d +=
              (k ? 'L' : '') +
              (dx + 3 * Math.cos((k / 12) * 2 * Math.PI)).toFixed(1) +
              ' ' +
              (dy + 3 * Math.sin((k / 12) * 2 * Math.PI)).toFixed(1);
          tag.setAttribute('d', d);
          tag.style.opacity = prog >= 0.2 ? 1 : 0;
          lead.setAttribute('d', '');
          head.style.opacity = 0;
          svg._screen = { from: s, to: { x: T.x, y: T.y, w: T.w, h: T.h }, pts: [] };
          return true;
        }
        // out of the panel along the gap under the source's own row to the panel's edge on the board's side (on a phone down the panel's own
        // padding to its foot), then onto the board where its free way starts
        var left = side !== 'right',
          gy = Math.min(s.y + s.h + 5, ey + ry + 3),
          x0 = side === 'right' ? ex - rx : ex + rx;
        var ld = [[side === 'top' ? ex - rx : x0, gy]];
        if (pr) {
          if (side === 'top') {
            var mx = pr.left + 8;
            ld.push([mx, gy], [mx, pr.bottom + 6]);
          } else ld.push([side === 'right' ? pr.left - 6 : pr.right + 6, gy]);
        }
        var bw = way.map(map);
        if (side === 'top' && bw.length) ld.push([ld[ld.length - 1][0], bw[0][1]]); // straight down the stage's edge to where the free way starts
        var all = ld.concat(bw);
        var L = lengthOf(all),
          want = L * Math.max(0, Math.min(1, (prog - 0.2) / 0.8)),
          drawn = [all[0]],
          acc = 0;
        for (var i = 1; i < all.length && acc < want; i++) {
          var sl = Math.hypot(all[i][0] - all[i - 1][0], all[i][1] - all[i - 1][1]);
          if (acc + sl <= want) drawn.push(all[i]);
          else {
            var f = (want - acc) / (sl || 1);
            drawn.push([
              all[i - 1][0] + (all[i][0] - all[i - 1][0]) * f,
              all[i - 1][1] + (all[i][1] - all[i - 1][1]) * f,
            ]);
          }
          acc += sl;
        }
        lead.setAttribute(
          'd',
          prog <= 0.2
            ? ''
            : 'M' +
                drawn
                  .map(function (q) {
                    return q[0].toFixed(1) + ' ' + q[1].toFixed(1);
                  })
                  .join('L'),
        );
        var e = all[all.length - 1],
          bk = all[Math.max(0, all.length - 3)],
          ux = e[0] - bk[0],
          uy2 = e[1] - bk[1],
          ln = Math.hypot(ux, uy2) || 1,
          hs = 9 + sw;
        ux /= ln;
        uy2 /= ln;
        head.setAttribute(
          'd',
          'M' +
            (e[0] - ux * hs - uy2 * hs * 0.55).toFixed(1) +
            ' ' +
            (e[1] - uy2 * hs + ux * hs * 0.55).toFixed(1) +
            'L' +
            e[0].toFixed(1) +
            ' ' +
            e[1].toFixed(1) +
            'L' +
            (e[0] - ux * hs + uy2 * hs * 0.55).toFixed(1) +
            ' ' +
            (e[1] - uy2 * hs - ux * hs * 0.55).toFixed(1),
        );
        head.style.opacity = prog >= 0.97 ? 1 : 0;
        // never past what a student sees: the panel and the board's stage (the Q79 phone curve ran off the screen's left edge)
        if (pr) {
          var x1 = Math.min(pr.left, stg.x),
            y1 = Math.min(pr.top, stg.y),
            x2 = Math.max(pr.right, stg.x + stg.w),
            y2 = Math.max(pr.bottom, stg.y + stg.h);
          svg.style.clipPath =
            'inset(' +
            Math.max(0, y1 - 8) +
            'px ' +
            Math.max(0, rt.vw() - x2 - 8) +
            'px ' +
            Math.max(0, rt.vh() - y2 - 8) +
            'px ' +
            Math.max(0, x1 - 8) +
            'px)';
        }
        svg._screen = { from: s, to: { x: T.x, y: T.y, w: T.w, h: T.h }, pts: bw }; // the board part, where it is on screen now (LINK ON INK reads it)
        return true;
      };
      var frame = function () {
        if (!gone && place()) requestAnimationFrame(frame);
      };
      var draw = function () {
        dropLinks(S, svg);
        way = findWay();
        if (way) svg._boxes = segBoxes(way); // where its board part runs, in board units: his notes keep off it (P.handBoxes)
        host.appendChild(svg);
        if (h.ring || way === false) {
          g2 = b.handGroup();
          g2.setAttribute('data-hand-move', 'ring');
          g2._box = B.box;
        }
        log(p, h, way === false ? 'question, rings (no free way)' : 'question', B.box, {
          from: h.from,
          search: RT.last,
          side: side,
        });
        requestAnimationFrame(frame);
        // the source scrolls into the panel's view first (a smooth scroll), then his hand rings it and draws to the board
        var drawn = p
          .ck()
          .wait(240)
          .then(function () {
            return b.clock.animate(ctx.pace(way === false ? 600 : 1300), function (k) {
              prog = k;
              if (!gone) place();
            });
          })
          .then(function () {
            prog = 1;
            place();
            // where it stood once drawn, with the panel and the board's stage: the checks hold the ends to them
            var sc = svg._screen,
              pr = p.$('.l5-q').getBoundingClientRect(),
              st = b.svg.getBoundingClientRect();
            log(p, h, 'question drawn', B.box, {
              shown: svg.style.visibility !== 'hidden' && !!sc,
              free: way !== false,
              from: sc && sc.from,
              to: sc && sc.to,
              panel: { x: pr.left, y: pr.top, w: pr.width, h: pr.height },
              stage: { x: st.left, y: st.top, w: st.width, h: st.height },
            });
            if (g2)
              return b.draw(
                way === false
                  ? ringPair(p, g2, [B.box], { color: rt.WB.LASER, layer: g2, size: 3.6 })
                  : b.mark('circle', B.box, { color: rt.WB.LASER, layer: g2, pad: 4 }),
                ctx.pace(420),
              );
          });
        if (g2) stays(p, ctx, g2, drawn, p.handEnd(ctx, h, t));
        return stays(p, ctx, svg, drawn, p.handEnd(ctx, h, t));
      };
      var v = p.teacherView || b.view;
      return inside(B.box, v) ? draw() : p.showing(B.box, draw, token);
    }

    // ---------- a table filled cell by cell (`draws` show `cell:<row>.<col>`) ----------
    // A show that names cells draws just those cells, the engine's own items for them; a row (or a column, `by: "col"`) whose cells are
    // shown one by one anywhere in the lesson is never drawn whole, neither in a show nor with the picture's first parts. Board ink: the
    // table is the notes.
    function cells(p, part) {
      if (!part || !part.show || !p.S) return part;
      var draws = (p.extra && p.extra.draws) || {},
        byCell = {};
      Object.keys(draws).forEach(function (lid) {
        (draws[lid] || []).forEach(function (pt) {
          (pt.show || []).forEach(function (n) {
            var m = /^cell:([^.\/]+)\.(\d+)$/.exec(n);
            if (m) {
              var c = cellOf(p, m[1], +m[2]);
              if (c) byCell[c.part] = 1;
            }
          });
        });
      });
      var named = part.show.filter(function (n) {
        return /^cell:/.test(n);
      });
      if (
        !named.length &&
        !Object.keys(byCell).some(function (n) {
          return part.show.indexOf(n) >= 0;
        })
      )
        return part;
      var items = (part.items || []).slice();
      named.forEach(function (n) {
        var m = /^cell:([^.\/]+)\.(\d+)$/.exec(n),
          c = m && cellOf(p, m[1], +m[2]);
        if (c) items.push(Object.assign({}, c.item, { el: c.part }));
        else console.warn('draws: no cell', n);
      });
      var show = part.show.filter(function (n) {
        return !/^cell:/.test(n) && !byCell[n];
      });
      return Object.assign({}, part, { show: show, items: items });
    }

    rt.HandMoves = {
      claim: claim,
      ref: ref,
      cells: cells,
      log: LOG,
      ROW: ROW,
      barItems: barItems,
      freeSpot: freeSpot,
      FLOOR: FLOOR,
      NAMED: NAMED,
    }; // NAMED: P.noteBlock measures a named note at its size
  })();
}
