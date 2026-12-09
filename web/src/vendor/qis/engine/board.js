// Ported from the old iframe player (js/board.js): the player code reads its globals from `rt` (../runtime.js).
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
  /* The board engine (ADR 0008, 0012): "one pen, many calculators".
   * Used by the format-5 player in the Quizrr page (js/lesson5.js).
   *
   * Everything on the board is ink in world coordinates (a 1600 × 1100 board), drawn by one hand:
   *   - Ink strokes are rendered with perfect-freehand (MIT): a variable-width outline with tapered
   *     ends, so lines look like a real marker, not an SVG hairline.
   *   - Stroke timing follows how hands move: slower on tight curves, eased in and out of each
   *     stroke (minimum-jerk), short lifts between strokes. The pen/highlighter/eraser follow the
   *     nib with a little lag and tilt.
   *   - Text: EMS Readability, a single-stroke (centreline) font derived from Source Sans Pro Light (OFL; was EMS Tech, too cursive to read),
   *     smoothed and resampled. Simple TeX (FeBr_3, Br^+, \to, \theta) is written in the same hand;
   *     anything richer falls back to MathJax outlines ("write, then fill").
   *   - Molecules: SmilesDrawer computes the 2D layout; we redraw it in ink.
   *   - Marks and diagrams: Rough.js computes a sketchy path; we redraw it in ink.
   *   - Erasing: a felt eraser scrubs back and forth; an SVG mask follows its path, so ink disappears
   *     exactly where the eraser has passed, leaving a faint ghost that fades, like a real board.
   * The camera is the SVG viewBox. Who owns it (tutor vs student) is decided by the page (app.js).
   */
  (function () {
    'use strict';
    var NS = 'http://www.w3.org/2000/svg';
    var WORLD = { w: 1600, h: 1100 };
    // Real whiteboard-marker colours
    // Colours are CSS variables so the board follows the page theme (light board + blue ink, or dark
    // board + light ink). The host page defines --wb-ink, --wb-good, --wb-bad, --wb-accent, --wb-muted, --wb-hl.
    var INK = 'var(--wb-ink, #1f3a7a)',
      GOOD = 'var(--wb-good, #15803d)',
      BAD = 'var(--wb-bad, #c62839)',
      ACCENT = 'var(--wb-accent, #e2570c)',
      MUTED = 'var(--wb-muted, #6a7796)',
      HL = 'var(--wb-hl, rgba(255,210,0,0.55))';
    // Colours for diagrams only: they tell a picture's parts apart and carry no meaning, unlike good and bad. The notes page is an SVG on
    // its own, without the page's variables, so the value after the comma is what it falls back to: the light board's shade.
    var BLUE = 'var(--wb-blue, #1565d8)',
      PURPLE = 'var(--wb-purple, #8636dc)',
      TEAL = 'var(--wb-teal, #0a7c92)',
      PINK = 'var(--wb-pink, #c31c95)';
    // Roles (ADR 0053): what a thing IS, coloured from guides/board-colors.json (the player writes those colours into the page's --wb-*
    // variables, lesson5.js applyColours). The old tone names are the same variables: ink = working, good = answer, bad = mistake,
    // accent = his hand, muted = his reason. given, find and reason have variables of their own, so a diagram's blue part is never a given.
    var GIVEN = 'var(--wb-given, #1565d8)',
      FIND = 'var(--wb-find, #0e7490)',
      REASON = 'var(--wb-reason, #4b5563)',
      HAND = 'var(--wb-hand, #a85d00)';
    // the laser pointer (laserIn): red, a light, never ink a lesson keeps; a glow and its hot core (ADR 0053 amendment, owner 2026-11-12)
    var LASER_RED = 'var(--wb-laser, #e0102a)',
      LASER_CORE = 'var(--wb-laser-core, #ff9aa3)';
    var TONE = {
      good: GOOD,
      bad: BAD,
      accent: ACCENT,
      ink: INK,
      muted: MUTED,
      blue: BLUE,
      purple: PURPLE,
      teal: TEAL,
      pink: PINK,
      working: INK,
      given: GIVEN,
      find: FIND,
      reason: REASON,
      answer: GOOD,
      mistake: BAD,
      hand: HAND,
      laser: LASER_RED,
    };
    function roleColour(role) {
      return TONE[role] || INK;
    }
    var reduceMotion = rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function el(tag, attrs, parent) {
      var e = document.createElementNS(NS, tag);
      for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
      if (parent) parent.appendChild(e);
      return e;
    }
    function clamp(v, a, b) {
      return Math.max(a, Math.min(b, v));
    }
    function ease(p) {
      return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    }
    function mj(t) {
      return t * t * t * (10 - 15 * t + 6 * t * t);
    } // minimum-jerk profile
    function rng(seed) {
      var s = seed % 2147483647 || 1;
      return function () {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
    }
    function union(a, b) {
      if (!a) return b;
      if (!b) return a;
      var x = Math.min(a.x, b.x),
        y = Math.min(a.y, b.y);
      return { x: x, y: y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
    }

    // ---------- clock: pausable time for every animation and wait ----------
    // Every wait and drawing of a lesson runs on one of these, so one ticker that throws must never stop it: the next frame is asked for
    // before any ticker runs, and a ticker that throws is taken off and logged and whatever waited on it is let go. Before, one throw (a
    // render on a strange item, a NaN path, a test in an `until`) ended the frames for good: every wait stood still while the voice played
    // on alone (audit 2026-11-10, finding 3). That holds however the bug got in.
    function Clock() {
      this.t = 0;
      this.paused = true;
      this.speed = 1;
      this.tickers = [];
      this.stopped = false;
      var self = this,
        last = performance.now(),
        rafOut = false;
      function step(now) {
        // at most a quarter second per frame: after a stall (a background tab stops animation frames) the clock goes on
        // from where it was instead of jumping ahead and finishing every drawing at once
        if (!self.paused) self.t += Math.min(now - last, 250) * self.speed;
        last = now;
        var ts = self.tickers.slice();
        for (var i = 0; i < ts.length && !self.stopped; i++) {
          try {
            ts[i](self.t, now);
          } catch (e) {
            self.drop(ts[i], e);
          }
        }
      }
      function frame(now) {
        rafOut = false;
        if (self.stopped) return; // a clock nobody uses any more (a help card's) asks for no more frames
        rafOut = true;
        requestAnimationFrame(frame);
        step(now);
      }
      rafOut = true;
      requestAnimationFrame(frame);
      // The stall watchdog: while animation frames are stopped (the tab in the background), a timer steps
      // the clock through the same quarter-second increments, so the lesson's waits and pen keep real time
      // with the voice — a media element, which plays on — instead of standing still until the student
      // returns (Suyash's rule, 2026-12-09: leaving the tab must not stop the walk). It steps only when
      // frames have actually stalled, and the outstanding-frame flag above means it never piles up
      // animation frames behind the browser's back.
      var dog = setInterval(function () {
        if (self.stopped) return clearInterval(dog);
        var now = performance.now();
        while (now - last > 400 && !self.stopped) step(Math.min(last + 250, now));
      }, 250);
    }
    // off the clock; one already off is left alone (splice(-1) took the last ticker off instead, someone else's wait)
    Clock.prototype.off = function (tick) {
      var k = this.tickers.indexOf(tick);
      if (k >= 0) this.tickers.splice(k, 1);
    };
    Clock.prototype.drop = function (tick, e) {
      // a ticker that threw: off the clock, logged, and its wait (if it is one) resolved
      this.off(tick);
      console.error('board clock: a ticker threw and was taken off; the lesson goes on', e);
      if (tick.settle) tick.settle();
    };
    // Ends the clock for good: no more frames, and every wait on it is let go, so code waiting on it carries on to its own checks (a
    // stopped run ends there) instead of waiting for ever.
    Clock.prototype.stop = function () {
      this.stopped = true;
      this.paused = true;
      this.tickers.splice(0).forEach(function (tk) {
        if (tk.settle) tk.settle();
      });
    };
    Clock.prototype.animate = function (ms, fn) {
      var self = this,
        start = this.t;
      return new Promise(function (resolve) {
        function tick(t) {
          var p = ms <= 0 ? 1 : clamp((t - start) / ms, 0, 1);
          fn(p);
          if (p >= 1) {
            self.off(tick);
            resolve();
          }
        }
        tick.settle = resolve;
        if (self.stopped) return resolve();
        self.tickers.push(tick);
      });
    };
    Clock.prototype.wait = function (ms) {
      return this.animate(ms, function () {});
    };
    Clock.prototype.until = function (test) {
      // resolves on the first frame where test() is true
      var self = this;
      return new Promise(function (resolve) {
        function tick() {
          if (test()) {
            self.off(tick);
            resolve();
          }
        }
        tick.settle = resolve;
        if (self.stopped) return resolve();
        self.tickers.push(tick);
      });
    };

    // ---------- geometry helpers ----------
    // Absolute SVG path (M, L, C, Q, Z) → list of polylines.
    function parseD(d) {
      var subs = [],
        cur = null,
        tok = d.match(/[MLCQZmlcqz]|-?\d*\.?\d+(?:e-?\d+)?/g) || [],
        i = 0,
        cmd = 'M',
        x = 0,
        y = 0,
        k,
        t,
        mt;
      while (i < tok.length) {
        if (/[A-Za-z]/.test(tok[i])) {
          cmd = tok[i++].toUpperCase();
          if (cmd === 'Z' && cur && cur.length) cur.push(cur[0].slice());
          continue;
        }
        if (cmd === 'M') {
          x = +tok[i];
          y = +tok[i + 1];
          i += 2;
          cur = [[x, y]];
          subs.push(cur);
          cmd = 'L';
        } else if (cmd === 'L') {
          x = +tok[i];
          y = +tok[i + 1];
          i += 2;
          cur.push([x, y]);
        } else if (cmd === 'C') {
          var x1 = +tok[i],
            y1 = +tok[i + 1],
            x2 = +tok[i + 2],
            y2 = +tok[i + 3],
            x3 = +tok[i + 4],
            y3 = +tok[i + 5];
          i += 6;
          for (k = 1; k <= 8; k++) {
            t = k / 8;
            mt = 1 - t;
            cur.push([
              mt * mt * mt * x + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3,
              mt * mt * mt * y + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3,
            ]);
          }
          x = x3;
          y = y3;
        } else if (cmd === 'Q') {
          var qx = +tok[i],
            qy = +tok[i + 1],
            ex = +tok[i + 2],
            ey = +tok[i + 3];
          i += 4;
          for (k = 1; k <= 6; k++) {
            t = k / 6;
            mt = 1 - t;
            cur.push([mt * mt * x + 2 * mt * t * qx + t * t * ex, mt * mt * y + 2 * mt * t * qy + t * t * ey]);
          }
          x = ex;
          y = ey;
        } else i++;
      }
      return subs.filter(function (s) {
        return s.length > 1 || s.length === 1;
      });
    }
    function chaikin(p) {
      // one round of corner cutting; keeps the ends
      if (p.length < 3) return p;
      var out = [p[0]];
      for (var i = 0; i < p.length - 1; i++) {
        var a = p[i],
          b = p[i + 1];
        out.push(
          [0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]],
          [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]],
        );
      }
      out.push(p[p.length - 1]);
      return out;
    }
    function resample(p, step) {
      if (p.length < 2) return [p[0], [p[0][0] + 0.01, p[0][1] + 0.01]]; // a dot
      var out = [p[0]],
        acc = 0;
      for (var i = 1; i < p.length; i++) {
        var a = p[i - 1],
          b = p[i],
          d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        while (acc + d >= step) {
          var t = (step - acc) / d;
          a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          out.push(a);
          d = Math.hypot(b[0] - a[0], b[1] - a[1]);
          acc = 0;
        }
        acc += d;
      }
      out.push(p[p.length - 1]);
      return out;
    }
    // perfect-freehand outline → smooth closed path
    function outlinePath(pts) {
      if (!pts.length) return '';
      var d = ['M', pts[0][0].toFixed(1), pts[0][1].toFixed(1), 'Q'];
      for (var i = 0; i < pts.length; i++) {
        var p = pts[i],
          q = pts[(i + 1) % pts.length];
        d.push(p[0].toFixed(1), p[1].toFixed(1), ((p[0] + q[0]) / 2).toFixed(1), ((p[1] + q[1]) / 2).toFixed(1));
      }
      d.push('Z');
      return d.join(' ');
    }

    // ---------- Ink: one stroke of marker ----------
    // style: {color, size, thinning, taper: [start, end], opacity, flat (highlighter)}
    function Ink(layer, pts, style) {
      this.pts = pts;
      this.st = style;
      var E = [0],
        tot = 0;
      for (var i = 1; i < pts.length; i++) {
        var a = pts[i - 1],
          b = pts[i],
          d = Math.hypot(b[0] - a[0], b[1] - a[1]),
          turn = 0;
        if (i > 1) {
          var c = pts[i - 2],
            a1 = Math.atan2(a[1] - c[1], a[0] - c[0]),
            a2 = Math.atan2(b[1] - a[1], b[0] - a[0]);
          turn = Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1)));
        }
        tot += d * (1 + 2.2 * turn); // hands slow down on tight curves
        E.push(tot);
      }
      var geo = 0;
      for (i = 1; i < pts.length; i++) geo += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      this.geo = geo;
      this.E = E;
      this.len = Math.max(4, tot);
      this._q = -1;
      this.el = el('path', { d: '' }, layer);
      this.el.style.fill = style.color; // style, not attribute: attributes can't read CSS variables
      if (style.opacity != null) this.el.style.fillOpacity = style.opacity;
    }
    Ink.prototype.move = function (dx, dy) {
      // before it is drawn (a reaction lays out each molecule after drawing it)
      this.pts = this.pts.map(function (p) {
        return [p[0] + dx, p[1] + dy];
      });
      this._q = -1;
    };
    Ink.prototype.prefix = function (q) {
      var target = q * this.len,
        E = this.E,
        P = this.pts,
        i = 1;
      while (i < E.length && E[i] < target) i++;
      if (i >= E.length) return P;
      var t = (target - E[i - 1]) / Math.max(1e-6, E[i] - E[i - 1]),
        a = P[i - 1],
        b = P[i];
      return P.slice(0, i).concat([[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]]);
    };
    Ink.prototype.render = function (q) {
      if (q === this._q) return;
      this._q = q;
      if (q <= 0) {
        this.el.setAttribute('d', '');
        return;
      }
      var st = this.st,
        pts = q >= 1 ? this.pts : this.prefix(q),
        done = q >= 1,
        g = this.geo;
      var t0 = st.taper ? st.taper[0] : st.size * 1.4,
        t1 = st.taper ? st.taper[1] : st.size * 2.2;
      t0 = Math.min(t0, g * 0.22);
      t1 = Math.min(t1, g * 0.3);
      if (g < st.size * 2.5) {
        t0 = 0;
        t1 = 0;
      }
      var outline = window.getStroke(pts, {
        size: st.size,
        thinning: st.flat ? 0 : st.thinning == null ? 0.35 : st.thinning,
        smoothing: 0.6,
        streamline: 0.3,
        simulatePressure: !st.flat,
        last: done,
        start: { taper: st.flat ? 0 : t0, cap: true },
        end: { taper: st.flat || !done ? 0 : t1, cap: true },
      });
      this.el.setAttribute('d', outlinePath(outline));
    };
    Ink.prototype.point = function (q) {
      var p = this.prefix(clamp(q, 0, 1));
      return p[p.length - 1];
    };
    Ink.prototype.first = function () {
      return this.pts[0];
    };
    Ink.prototype.lastPt = function () {
      return this.pts[this.pts.length - 1];
    };

    // ---------- Glyph: one letter of an outline (filled) font, uncovered by the pen along the letter's own strokes ----------
    // An outline font has no centreline, so the strokes are found from the letter's own picture: thinned to lines one pixel wide
    // (Zhang-Suen), and followed. No list of letters: any font, any character, once each (memo on the glyph). The filled shape
    // stays what the student reads; while a letter is being written a mask made of those strokes uncovers it, and the mask is gone the
    // moment the letter is done, so finished writing is plain paths for rewind, the eraser and the notes page. `move` shifts the path with
    // a transform and the mask is in the path's own coordinates, so it moves too. Same interface as Ink (len, render, point, first, lastPt,
    // el, st), so draw(), the pen, rewind and the eraser treat it like any other stroke. A letter with no strokes found (no canvas, a
    // blank shape) keeps the left-to-right wipe. ?wipe=1 turns all of this off (WIPE below), to compare or to roll back.
    var WIPE = (function () {
      try {
        return new URLSearchParams(rt.GSData ? rt.GSData.search() : location.search).get('wipe') === '1';
      } catch (e) {
        return false;
      }
    })(); // (js/gs-data.js: no switches in qis mode)
    var THIN_EM = 110,
      THIN_W = 240,
      THIN_H = 220,
      THIN_X = 40,
      THIN_BASE = 150;
    function thinned(px, w, h) {
      // Zhang-Suen thinning, in place
      function at(x, y) {
        return x >= 0 && y >= 0 && x < w && y < h ? px[y * w + x] : 0;
      }
      var changed = true;
      while (changed) {
        changed = false;
        for (var pass = 0; pass < 2; pass++) {
          var off = [];
          for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++) {
              if (!px[y * w + x]) continue;
              var n = [
                at(x, y - 1),
                at(x + 1, y - 1),
                at(x + 1, y),
                at(x + 1, y + 1),
                at(x, y + 1),
                at(x - 1, y + 1),
                at(x - 1, y),
                at(x - 1, y - 1),
              ];
              var b = n[0] + n[1] + n[2] + n[3] + n[4] + n[5] + n[6] + n[7];
              if (b < 2 || b > 6) continue;
              var a = 0;
              for (var i = 0; i < 8; i++) if (!n[i] && n[(i + 1) % 8]) a++;
              if (a !== 1) continue;
              if (pass === 0 ? n[0] * n[2] * n[4] || n[2] * n[4] * n[6] : n[0] * n[2] * n[6] || n[0] * n[4] * n[6])
                continue;
              off.push(y * w + x);
            }
          for (var k = 0; k < off.length; k++) px[off[k]] = 0;
          if (off.length) changed = true;
        }
      }
      return px;
    }
    // The strokes of one glyph, in units of its size: [[x, y], …] per stroke, y down, origin on the baseline, in writing order.
    function glyphStrokes(og) {
      if (og._strokes !== undefined) return og._strokes;
      og._strokes = null;
      if (typeof document === 'undefined' || !og.getPath) return null;
      var c = document.createElement('canvas'),
        w = THIN_W,
        h = THIN_H;
      c.width = w;
      c.height = h;
      var x = c.getContext && c.getContext('2d', { willReadFrequently: true });
      if (!x) return null;
      var path = og.getPath(THIN_X, THIN_BASE, THIN_EM);
      path.fill = '#fff';
      path.draw(x);
      var data = x.getImageData(0, 0, w, h).data,
        px = new Uint8Array(w * h),
        i;
      for (i = 0; i < px.length; i++) px[i] = data[i * 4 + 3] > 110 ? 1 : 0;
      thinned(px, w, h);
      function on(X, Y) {
        return X >= 0 && X < w && Y >= 0 && Y < h && px[Y * w + X];
      }
      // a diagonal step counts only when no straight step reaches it, so a staircase is a line, not a row of junctions
      function nb(c0) {
        var o = [],
          X = c0 % w,
          Y = (c0 / w) | 0;
        for (var dy = -1; dy <= 1; dy++)
          for (var dx = -1; dx <= 1; dx++) {
            if ((!dx && !dy) || !on(X + dx, Y + dy) || (dx && dy && (on(X + dx, Y) || on(X, Y + dy)))) continue;
            o.push((Y + dy) * w + X + dx);
          }
        return o;
      }
      var cells = [],
        seen = {},
        lines = [];
      for (i = 0; i < px.length; i++) if (px[i]) cells.push(i);
      function key(a, b) {
        return a < b ? a + ':' + b : b + ':' + a;
      }
      function walk(from, to) {
        var line = [from, to],
          prev = from,
          cur = to;
        seen[key(from, to)] = 1;
        while (true) {
          var ns = nb(cur);
          if (ns.length !== 2) break;
          var nx = ns[0] === prev ? ns[1] : ns[0];
          if (seen[key(cur, nx)]) break;
          seen[key(cur, nx)] = 1;
          line.push(nx);
          prev = cur;
          cur = nx;
        }
        return line;
      }
      cells
        .filter(function (c0) {
          return nb(c0).length !== 2;
        })
        .sort(function (a, b) {
          return (a % w) - (b % w) || a - b;
        })
        .forEach(function (e) {
          nb(e).forEach(function (n) {
            if (!seen[key(e, n)]) lines.push(walk(e, n));
          });
        });
      cells.forEach(function (c0) {
        nb(c0).forEach(function (n) {
          if (!seen[key(c0, n)]) lines.push(walk(c0, n));
        });
      }); // closed loops: o, 0
      var ends = {};
      lines.forEach(function (l) {
        [l[0], l[l.length - 1]].forEach(function (e) {
          ends[e] = (ends[e] || 0) + 1;
        });
      });
      // a short bit hanging off another stroke is a thinning artefact; a short stroke on its own is a dot or a dash, and stays
      lines = lines.filter(function (l) {
        return l.length > 7 || (ends[l[0]] === 1 && ends[l[l.length - 1]] === 1);
      });
      cells.forEach(function (c0) {
        if (!nb(c0).length) lines.push([c0, c0]);
      }); // a full stop thinned to one point
      var out = lines.map(function (l) {
        var pts = l.map(function (i2) {
          return [((i2 % w) - THIN_X) / THIN_EM, (((i2 / w) | 0) - THIN_BASE) / THIN_EM];
        });
        if (l[0] === l[1])
          return [
            [pts[0][0] - 0.02, pts[0][1]],
            [pts[0][0] + 0.02, pts[0][1]],
          ];
        for (var r = 0; r < 2; r++)
          pts = pts.map(function (q, k) {
            if (!k || k === pts.length - 1) return q;
            var a = pts[k - 1],
              b = pts[k + 1];
            return [(a[0] + q[0] + b[0]) / 3, (a[1] + q[1] + b[1]) / 3];
          });
        return pts.filter(function (q, k) {
          return k % 2 === 0 || k === pts.length - 1;
        });
      });
      // a hand carries on from where it is: the nearest next piece, turned round if its far end is the nearer one
      var joined = [];
      while (out.length) {
        var from = joined.length ? joined[joined.length - 1][joined[joined.length - 1].length - 1] : null,
          best = 0,
          flip = false,
          d = 1e9;
        for (i = 0; i < out.length; i++)
          for (var f = 0; f < 2; f++) {
            var q = f ? out[i][out[i].length - 1] : out[i][0],
              dist = from ? Math.hypot(q[0] - from[0], q[1] - from[1]) : q[0] + q[1] * 0.3;
            if (dist < d) {
              d = dist;
              best = i;
              flip = !!f;
            }
          }
        var s = out.splice(best, 1)[0];
        joined.push(flip ? s.slice().reverse() : s);
      }
      return (og._strokes = joined.length ? joined : null);
    }
    var maskN = 0;
    // strokes: placed in the same coordinates as `d` ([[x, y], …] per stroke), or null for the wipe
    function Glyph(layer, d, x, y, adv, size, style, strokes, penW) {
      this.st = style;
      this.x = x;
      this.y = y;
      this.w = adv;
      this.size = size;
      this._q = -1;
      this.layer = layer;
      this.penW = penW;
      this.len = Math.max(14, adv * 2.2); // the same as before: how long a letter takes is part of the timing the voice is matched to
      this.el = el('path', { d: d }, layer);
      this.el.style.fill = style.color; // style, not attribute: attributes can't read CSS variables
      if (style.opacity != null) this.el.style.fillOpacity = style.opacity;
      if (strokes && strokes.length) {
        var total = 0;
        this.parts = strokes.map(function (pts) {
          var L = 0;
          for (var i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          total += L;
          return { pts: pts, L: L };
        });
        this.total = total || 1;
      }
      this.render(0);
    }
    Glyph.prototype._maskOn = function () {
      if (this.mask) return;
      var id = 'gm' + ++maskN,
        r = this.size * 1.6;
      var m = (this.mask = el(
          'mask',
          {
            id: id,
            maskUnits: 'userSpaceOnUse',
            x: this.x - r,
            y: this.y - r * 1.4,
            width: this.w + 2 * r,
            height: r * 2.4,
          },
          this.layer,
        )),
        penW = this.penW;
      this.parts.forEach(function (p) {
        p.line = el(
          'polyline',
          {
            points: p.pts
              .map(function (q) {
                return q[0].toFixed(1) + ',' + q[1].toFixed(1);
              })
              .join(' '),
            fill: 'none',
            stroke: '#fff',
            'stroke-width': penW,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'stroke-dasharray': p.L + ' ' + (p.L + penW * 2),
          },
          m,
        );
      });
      this.el.setAttribute('mask', 'url(#' + id + ')');
    };
    Glyph.prototype._maskOff = function () {
      if (!this.mask) return;
      this.el.removeAttribute('mask');
      if (this.mask.parentNode) this.mask.parentNode.removeChild(this.mask);
      this.mask = null;
    };
    Glyph.prototype.render = function (q) {
      if (q === this._q) return;
      this._q = q;
      if (!this.parts) {
        this.el.style.clipPath = q >= 1 ? 'none' : 'inset(0 ' + ((1 - clamp(q, 0, 1)) * 100).toFixed(1) + '% 0 0)';
        return;
      }
      if (q >= 1) {
        this._maskOff();
        this.el.style.visibility = '';
        return;
      }
      if (q <= 0) {
        this._maskOff();
        this.el.style.visibility = 'hidden';
        return;
      }
      this.el.style.visibility = '';
      this._maskOn();
      var left = q * this.total;
      this.parts.forEach(function (p) {
        var show = Math.min(p.L, left);
        left -= show;
        p.line.setAttribute('stroke-dashoffset', (p.L - show).toFixed(2));
        p.line.style.visibility = show > 0 ? 'visible' : 'hidden';
      });
    };
    Glyph.prototype.point = function (q) {
      // where the pen is: on the stroke being written
      if (!this.parts) return [this.x + clamp(q, 0, 1) * this.w, this.y - this.size * 0.28];
      var left = clamp(q, 0, 1) * this.total,
        dx = this.dx || 0,
        dy = this.dy || 0;
      for (var i = 0; i < this.parts.length; i++) {
        var p = this.parts[i];
        if (left <= p.L || i === this.parts.length - 1) {
          for (var k = 1; k < p.pts.length; k++) {
            var a = p.pts[k - 1],
              b = p.pts[k],
              d = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (left <= d || k === p.pts.length - 1) {
              var t = d ? Math.min(1, left / d) : 0;
              return [a[0] + (b[0] - a[0]) * t + dx, a[1] + (b[1] - a[1]) * t + dy];
            }
            left -= d;
          }
          return [p.pts[0][0] + dx, p.pts[0][1] + dy];
        }
        left -= p.L;
      }
      return [this.x, this.y];
    };
    Glyph.prototype.first = function () {
      return this.point(0);
    };
    Glyph.prototype.lastPt = function () {
      return this.point(1);
    };
    Glyph.prototype.move = function (dx, dy) {
      this.x += dx;
      this.y += dy;
      this.dx = (this.dx || 0) + dx;
      this.dy = (this.dy || 0) + dy; // the path keeps its own numbers; a later move replaces the transform
      this.el.setAttribute('transform', 'translate(' + this.dx + ' ' + this.dy + ')');
    };

    // A letter's outline, with a small difference of its own: turned and sized about its origin, then placed. (Numbers in the path itself,
    // so the mask above can use the same coordinates.)
    function placedOutline(og, scale, place) {
      var d = '',
        cmds = og.getPath(0, 0, scale).commands;
      function n(p) {
        return p[0].toFixed(2) + ' ' + p[1].toFixed(2);
      }
      cmds.forEach(function (c) {
        if (c.type === 'Z') d += 'Z';
        else if (c.type === 'C')
          d += 'C' + n(place([c.x1, c.y1])) + ' ' + n(place([c.x2, c.y2])) + ' ' + n(place([c.x, c.y]));
        else if (c.type === 'Q') d += 'Q' + n(place([c.x1, c.y1])) + ' ' + n(place([c.x, c.y]));
        else d += c.type + n(place([c.x, c.y]));
      });
      return d;
    }

    // ---------- Outline: MathJax glyph, written then filled ----------
    function Outline(path, weight, toWorld) {
      this.el = path;
      this.len = weight;
      this._q = -1;
      this.toWorld = toWorld;
      this.L = Math.max(1, path.getTotalLength ? path.getTotalLength() : 1000);
      path.style.strokeDasharray = this.L + ' ' + this.L;
      path.style.fillOpacity = 0;
      this.render(0);
    }
    Outline.prototype.render = function (q) {
      if (q === this._q) return;
      this._q = q;
      this.el.style.strokeDashoffset = this.L * (1 - clamp(q / 0.7, 0, 1));
      this.el.style.fillOpacity = clamp((q - 0.6) / 0.4, 0, 1);
    };
    Outline.prototype.point = function (q) {
      var pt;
      if (this.el.getPointAtLength) {
        pt = this.el.getPointAtLength(this.L * clamp(q / 0.7, 0, 1));
      } else {
        // Engines without SVG geometry APIs (the same fallback spirit as the
        // guarded getTotalLength above): walk the glyph's box instead.
        var b = this.el.getBBox();
        pt = { x: b.x + b.width * clamp(q / 0.7, 0, 1), y: b.y + b.height / 2 };
      }
      // DOMPoint: in the page the screen matrices can be 3D (an ancestor's transform), which SVGPoint.matrixTransform refuses
      pt = new DOMPoint(pt.x, pt.y).matrixTransform(this.toWorld());
      return [pt.x, pt.y];
    };
    Outline.prototype.first = function () {
      return this.point(0);
    };
    Outline.prototype.lastPt = function () {
      return this.point(1);
    };

    // ---------- single-stroke font + a few hand-made glyphs ----------
    // loadFont(strokeUrl [, {url, fit}]): the single-stroke font always loads (it holds the symbols and the layout charset); an
    // outline font (a .woff/.ttf, read with opentype.js) then replaces the letters it has, scaled so its digits are as tall as the
    // stroke font's (627 of 1000 units), times `fit`. Characters the outline font lacks (→ θ π ✓ …) keep their stroke glyph.
    // Our own copies (assets/vendor/), found from where this file is
    var VENDOR = (function () {
      var me = rt.base + 'js/board.js';
      return me ? me.replace(/js\/board\.js.*$/, 'assets/vendor/') : 'assets/vendor/';
    })();
    function addScript(src, ok, no) {
      // a failed attempt is forgotten by its caller, so the next call really tries again
      var s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        no(new Error('could not load ' + src));
      };
      document.head.appendChild(s);
    }
    var otPromise = null;
    function ensureOpentype() {
      if (window.opentype) return Promise.resolve(window.opentype);
      if (!otPromise)
        otPromise = new Promise(function (res, rej) {
          addScript(
            VENDOR + 'opentype/opentype.min.js',
            function () {
              res(window.opentype);
            },
            function (e) {
              otPromise = null;
              rej(e);
            },
          );
        });
      return otPromise;
    }
    // SmilesDrawer is only for lessons with molecules. lesson5.js asks for it before such a lesson starts (ensureSmiles), so the
    // voice never waits for it; Board.molecule asks too, so a molecule nobody announced still gets drawn.
    // molecule-core.js is what the board and the validator share about a molecule (its layout, its named atoms): it loads with SmilesDrawer.
    var smilesP = null;
    function ensureSmiles() {
      if (!rt.SmilesDrawer && rt.shared.SmilesDrawer) rt.SmilesDrawer = rt.shared.SmilesDrawer;
      if (rt.SmilesDrawer) {
        rt.loadMoleculeCore();
        return Promise.resolve(rt.SmilesDrawer);
      }
      if (!smilesP)
        smilesP = new Promise(function (res, rej) {
          var names = ['SmilesDrawer', 'SmiDrawer'],
            held = names.map(function (n) {
              return [Object.prototype.hasOwnProperty.call(window, n), window[n]];
            });
          addScript(
            VENDOR + 'smiles-drawer/smiles-drawer.min.js',
            function () {
              try {
                var built = window.SmilesDrawer;
                names.forEach(function (n, i) {
                  if (held[i][0]) window[n] = held[i][1];
                  else delete window[n];
                });
                if (!built) throw new Error('SmilesDrawer did not start');
                rt.shared.SmilesDrawer = rt.SmilesDrawer = built;
                rt.loadMoleculeCore();
                res(built);
              } catch (e) {
                smilesP = null;
                rej(e);
              }
            },
            function (e) {
              smilesP = null;
              rej(e);
            },
          );
        });
      return smilesP;
    }
    function fetchOk(url) {
      return fetch(url).then(function (r) {
        if (!r.ok) throw new Error(url + ': ' + r.status);
        return r;
      });
    }
    function loadOutline(f, o) {
      return Promise.all([
        ensureOpentype(),
        fetchOk(o.url).then(function (r) {
          return r.arrayBuffer();
        }),
      ]).then(function (r) {
        var font = r[0].parse(r[1]),
          upm = font.unitsPerEm,
          bb = font.charToGlyph('0').getBoundingBox();
        var k = (627 / Math.max(1, ((bb.y2 - bb.y1) * 1000) / upm)) * (o.fit || 1);
        Object.keys(f.glyphs).forEach(function (ch) {
          if (ch.length !== 1) return;
          var gi = font.charToGlyph(ch);
          if (!gi || !gi.index) return;
          f.glyphs[ch] = { subs: f.glyphs[ch].subs, adv: ((gi.advanceWidth * 1000) / upm) * k, og: gi };
        });
        f.og = { k: k, font: font };
        return f;
      });
    }
    // More fonts for the characters the board font doesn't have (Greek, maths symbols), so nobody keeps a list of them: [{url, k}]
    // with k the size against the board font. A font that fails to load is skipped; those characters then come from MathJax.
    // They can also come later, into a font already in use (addFonts): a player loads one only for a lesson that writes a character it
    // brings (lesson5.js MORE_FONTS). Added to the end of the chain; a measured choice (applyChoice) is never replaced.
    function loadMore(f, more) {
      if (!more || !more.length) return f;
      return ensureOpentype()
        .catch(function () {
          return null;
        })
        .then(function (ot) {
          if (!ot) return [];
          return Promise.all(
            more.map(function (m) {
              return fetch(m.url)
                .then(function (r) {
                  if (!r.ok) throw new Error(r.status);
                  return r.arrayBuffer();
                })
                .then(function (buf) {
                  return { font: ot.parse(buf), k: m.k || 1, url: m.url };
                })
                .catch(function () {
                  return null;
                });
            }),
          );
        })
        .then(function (list) {
          var added = list.filter(Boolean);
          f.more = (f.more || []).concat(added);
          // next to an outline font, a handwriting font's θ or ≤ looks right; the built-in stroke drawings are for the stroke fonts
          if (f.og)
            Object.keys(f.glyphs).forEach(function (ch) {
              if (ch.length !== 1 || f.glyphs[ch].og || f.glyphs[ch].chosen) return;
              for (var i = 0; i < added.length; i++) {
                var gi = added[i].font.charToGlyph(ch);
                if (gi && gi.index) {
                  f.glyphs[ch] = {
                    subs: [],
                    adv: ((gi.advanceWidth * 1000) / added[i].font.unitsPerEm) * added[i].k,
                    og: gi,
                    k: added[i].k,
                  };
                  return;
                }
              }
            });
          return f;
        });
    }
    // More fonts into a font already loaded, each file once per page (a failed one is forgotten, so a later lesson tries again). One after
    // another in the order given, so a character two of them have comes from the first, as when they all loaded at once.
    function addFonts(f, more) {
      var got = f.adding || (f.adding = {});
      return more
        .reduce(function (p, m) {
          return p.then(function () {
            if (!got[m.url])
              got[m.url] = loadMore(f, [m]).then(function () {
                if (
                  !f.more.some(function (x) {
                    return x.url === m.url;
                  })
                )
                  delete got[m.url];
              });
            return got[m.url];
          });
        }, Promise.resolve())
        .then(function () {
          return f;
        });
    }
    // The glyph for any character: the board's own, then the board font's outline, then the extra fonts. Null: no font has it.
    function glyphOf(f, ch) {
      if (f.glyphs[ch]) return f.glyphs[ch];
      if (ch.length !== 1) return null;
      var list = (f.og ? [f.og] : []).concat(f.more || []);
      for (var i = 0; i < list.length; i++) {
        var gi = list[i].font.charToGlyph(ch);
        if (gi && gi.index)
          return (f.glyphs[ch] = {
            subs: [],
            adv: ((gi.advanceWidth * 1000) / list[i].font.unitsPerEm) * list[i].k,
            og: gi,
            k: list[i].k,
          });
      }
      return null;
    }
    // Which shape each character uses is measured, not decided here: every font and candidate is scored for every
    // character at the size a student sees, and the few that beat the font chain are written into guides/glyph-choice.json, for this outline font.
    function applyChoice(f, outline) {
      return fetch(VENDOR.replace('assets/vendor/', 'guides/glyph-choice.json'))
        .then(function (r) {
          return r.ok ? r.json() : null;
        })
        .catch(function () {
          return null;
        })
        .then(function (c) {
          if (!c || outline.url.indexOf(c.outline) < 0) return f;
          f.pen = c.pen;
          Object.keys(c.chars).forEach(function (ch) {
            f.glyphs[ch] = { subs: c.chars[ch].subs, adv: c.chars[ch].adv, chosen: true };
          });
          return f;
        });
    }
    // Symbols whose meaning is their angle are drawn upright, whatever the hand's slant (owner 2026-11-13, bug hunt: the handwriting font's
    // slanted "|" made |x² − 2x − 3| read as /x² − 2x − 3/, a division). A modulus or determinant bar, "divides", parallel and
    // perpendicular are straight strokes here, kept over any font's or measured choice (`chosen`). Font units, y up (cap height ≈ 560).
    var BAR = [
        [150, -150],
        [150, 720],
      ],
      BARS = [
        [
          [110, -150],
          [110, 720],
        ],
        [
          [230, -150],
          [230, 720],
        ],
      ];
    var UPRIGHT = {
      '|': { subs: [BAR], adv: 300 },
      '∣': { subs: [BAR], adv: 300 },
      '‖': { subs: BARS, adv: 340 },
      '∥': { subs: BARS, adv: 340 },
      // ⊥ as broad as print draws it (about 1.2 wide for its height): 360 x 620 was half that; now 620 x 580 and failed TOO NARROW (2026-11-13)
      '⊥': {
        subs: [
          [
            [350, 580],
            [350, 0],
          ],
          [
            [40, 0],
            [660, 0],
          ],
        ],
        adv: 720,
      },
    };
    function upright(f) {
      Object.keys(UPRIGHT).forEach(function (ch) {
        f.glyphs[ch] = { subs: UPRIGHT[ch].subs, adv: UPRIGHT[ch].adv, chosen: true };
      });
      return f;
    }
    function loadFont(url, outline, more) {
      return fetchOk(url)
        .then(function (r) {
          return r.text();
        })
        .then(function (txt) {
          var doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
          var font = doc.querySelector('font'),
            face = doc.querySelector('font-face');
          var f = { em: +face.getAttribute('units-per-em'), adv: +font.getAttribute('horiz-adv-x'), glyphs: {} };
          doc.querySelectorAll('glyph').forEach(function (g) {
            var u = g.getAttribute('unicode');
            if (u)
              f.glyphs[u] = { subs: parseD(g.getAttribute('d') || ''), adv: +(g.getAttribute('horiz-adv-x') || f.adv) };
          });
          // Glyphs the font lacks, drawn in its proportions (font units, y up; cap height ≈ 500)
          function ellipse(cx, cy, rx, ry, n) {
            var p = [];
            for (var i = 0; i <= n; i++) {
              var a = -Math.PI / 2 + (i / n) * Math.PI * 2;
              p.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
            }
            return p;
          }
          f.glyphs['→'] = {
            subs: [
              [
                [50, 200],
                [700, 200],
              ],
              [
                [570, 320],
                [700, 200],
                [570, 85],
              ],
            ],
            adv: 780,
          };
          f.glyphs['↑'] = {
            subs: [
              [
                [170, 0],
                [170, 560],
              ],
              [
                [60, 420],
                [170, 560],
                [280, 420],
              ],
            ],
            adv: 340,
          };
          f.glyphs['↓'] = {
            subs: [
              [
                [170, 560],
                [170, 0],
              ],
              [
                [60, 140],
                [170, 0],
                [280, 140],
              ],
            ],
            adv: 340,
          };
          f.glyphs['‡'] = {
            subs: [
              [
                [130, -60],
                [130, 600],
              ],
              [
                [40, 440],
                [220, 440],
              ],
              [
                [40, 160],
                [220, 160],
              ],
            ],
            adv: 260,
          };
          f.glyphs['θ'] = {
            subs: [
              ellipse(165, 250, 120, 255, 28),
              [
                [55, 255],
                [275, 245],
              ],
            ],
            adv: 360,
          };
          f.glyphs['π'] = {
            subs: [
              [
                [30, 300],
                [120, 318],
                [380, 312],
              ],
              [
                [140, 312],
                [128, 140],
                [110, 0],
              ],
              [
                [290, 312],
                [292, 90],
                [330, 0],
                [370, 20],
              ],
            ],
            adv: 420,
          };
          f.glyphs['°'] = { subs: [ellipse(90, 500, 55, 60, 16)], adv: 200 };
          f.glyphs['✓'] = {
            subs: [
              [
                [30, 230],
                [150, 60],
                [430, 520],
              ],
            ],
            adv: 470,
          };
          f.glyphs['≤'] = {
            subs: [
              [
                [420, 420],
                [60, 260],
                [420, 100],
              ],
              [
                [60, 20],
                [420, 20],
              ],
            ],
            adv: 480,
          };
          f.glyphs['≥'] = {
            subs: [
              [
                [60, 420],
                [420, 260],
                [60, 100],
              ],
              [
                [60, 20],
                [420, 20],
              ],
            ],
            adv: 480,
          };
          f.glyphs['±'] = {
            subs: [
              [
                [240, 440],
                [240, 140],
              ],
              [
                [90, 290],
                [390, 290],
              ],
              [
                [90, 40],
                [390, 40],
              ],
            ],
            adv: 480,
          };
          f.glyphs['1'] = {
            subs: [
              [
                [150, 520],
                [215, 590],
                [290, 640],
                [290, 31],
              ],
            ],
            adv: 504,
          }; // the font's own 1 has a foot and read as "l" or "ʟ" in numbers like 0.001
          f.glyphs['√'] = {
            subs: [
              [
                [30, 240],
                [110, 280],
                [220, 0],
                [330, 560],
                [620, 560],
              ],
            ],
            adv: 640,
          };
          // No handwriting font (or opentype.js)? The single-stroke font is a complete hand of its own: the lesson goes on in it
          return Promise.resolve(
            outline
              ? loadOutline(f, outline).catch(function (e) {
                  console.warn('board font: using the stroke font', e);
                  return f;
                })
              : f,
          )
            .then(function (ff) {
              return loadMore(ff, more);
            })
            .then(function (ff) {
              return outline ? applyChoice(ff, outline) : ff;
            })
            .then(upright);
        });
    }

    // ---------- the board ----------
    // Several boards can be on one page (a player per question opened). SVG ids are page-wide, so every id a board
    // defines gets its own prefix: with a shared "noteShadow", the browser used the first board's filter, and when that
    // player was hidden the filter drew nothing, so a sticky note lost its paper.
    function nextUid() {
      rt.shared.boardUid = (rt.shared.boardUid || 0) + 1;
      return rt.shared.boardUid;
    }
    function Board(svg, opts) {
      this.svg = svg;
      this.uid = 'wb' + nextUid() + '-';
      this.font = opts.font;
      this.clock = opts.clock;
      this.gen = rough.generator();
      this.seed = 1;
      svg.setAttribute('viewBox', '0 0 ' + WORLD.w + ' ' + WORLD.h);
      var defs = el('defs', {}, svg);
      this.defs = defs;
      var sh = el('filter', { id: this.uid + 'toolShadow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
      el('feDropShadow', { dx: 6, dy: 10, stdDeviation: 5, 'flood-color': '#1b2440', 'flood-opacity': 0.28 }, sh);
      var nsh = el(
        'filter',
        { id: this.uid + 'noteShadow', x: '-20%', y: '-20%', width: '140%', height: '160%' },
        defs,
      );
      el('feDropShadow', { dx: 2, dy: 6, stdDeviation: 6, 'flood-color': '#5a4a00', 'flood-opacity': 0.22 }, nsh);
      this.world = el('g', {}, svg);
      this.under = el('g', { class: 'wb-under' }, this.world); // highlighter goes under the ink (blend set in CSS)
      this.notes = el('g', {}, this.world);
      this.ink = el('g', {}, this.world);
      this.over = el('g', {}, this.world);
      this.toolLayer = el('g', { 'pointer-events': 'none' }, svg); // above everything, not erased
      this.showTools = opts.tools !== false;
      this.tools = this.showTools
        ? { pen: this._makePen(INK), highlighter: this._makeHighlighter(), eraser: this._makeEraser() }
        : null;
      if (!this.showTools) {
        // no pen drawn, but the eye still needs to know where the ink is going
        var nf = el(
          'filter',
          { id: this.uid + 'nibGlow', x: '-200%', y: '-200%', width: '500%', height: '500%' },
          defs,
        );
        el('feGaussianBlur', { stdDeviation: 4, result: 'b' }, nf);
        var nm = el('feMerge', {}, nf);
        el('feMergeNode', { in: 'b' }, nm);
        el('feMergeNode', { in: 'SourceGraphic' }, nm);
        this.nib = el('g', { opacity: 0, filter: 'url(#' + this.uid + 'nibGlow)' }, this.toolLayer);
        var c1 = el('circle', { r: 9 }, this.nib);
        c1.style.fill = ACCENT;
        c1.style.fillOpacity = 0.35;
        var c2 = el('circle', { r: 4.5 }, this.nib);
        c2.style.fill = ACCENT;
      }
      // what the camera may show: grows as content is added (so long lessons never get stuck at an edge)
      this.bounds = { x0: 0, y0: 0, x1: WORLD.w, y1: WORLD.h };
      this.view = { x: 0, y: 0, w: WORLD.w, h: WORLD.h };
      this.aspect = 16 / 10; // width/height of the board on screen; the host updates it as the window changes
      this.onView = null;
      this.onTool = null;
      this.toolState = {
        kind: 'pen',
        x: WORLD.w * 0.8,
        y: WORLD.h * 0.9,
        tx: WORLD.w * 0.8,
        ty: WORLD.h * 0.9,
        vis: 0,
        tvis: 0,
        ang: 0,
        color: INK,
      };
      var self = this;
      this.clock.tickers.push(function () {
        self._toolFrame();
      });
      this._toolClock = this.clock; // the clock whose frames move the pen (draw() moves it itself on any other: a help card's own clock)
    }
    Board.WORLD = WORLD;
    Board.TONE = TONE;

    Board.prototype.clear = function () {
      [this.under, this.notes, this.ink, this.over].forEach(function (g) {
        while (g.firstChild) g.removeChild(g.firstChild);
      });
      this.spot(null, { ms: 0 }); // a cleared board has nothing to open the iris onto
      this.bounds = { x0: 0, y0: 0, x1: WORLD.w, y1: WORLD.h };
    };
    // Content was added here: let the camera reach it (with a margin)
    Board.prototype.extend = function (b) {
      if (!b) return;
      var B = this.bounds,
        m = 70;
      B.x0 = Math.min(B.x0, b.x - m);
      B.y0 = Math.min(B.y0, b.y - m);
      B.x1 = Math.max(B.x1, b.x + b.w + m);
      B.y1 = Math.max(B.y1, b.y + b.h + m);
    };
    // Keep a view inside what the board holds; a view wider than the content is centred on it
    Board.prototype.clampView = function (v) {
      var B = this.bounds,
        bw = B.x1 - B.x0,
        bh = B.y1 - B.y0;
      var x = v.w >= bw ? B.x0 - (v.w - bw) / 2 : clamp(v.x, B.x0, B.x1 - v.w);
      var y = v.h >= bh ? B.y0 - (v.h - bh) / 2 : clamp(v.y, B.y0, B.y1 - v.h);
      return { x: x, y: y, w: v.w, h: v.h };
    };

    // ---- tools: marker, highlighter, felt eraser ----
    // Drawn pointing "+x", rotated so they lean like a right-handed teacher's (tip at the origin).
    Board.prototype._makePen = function (color) {
      var g = el('g', { opacity: 0, filter: 'url(#' + this.uid + 'toolShadow)' }, this.toolLayer),
        b = el('g', { transform: 'rotate(38)' }, g);
      el('path', { d: 'M0 0 L16 -5.5 L16 5.5 Z', fill: '#2b2b2b' }, b); // felt tip
      el('rect', { x: 16, y: -9, width: 22, height: 18, rx: 3, fill: '#d9dde6' }, b); // collar
      el(
        'rect',
        { x: 38, y: -12, width: 112, height: 24, rx: 10, fill: '#f6f7fb', stroke: '#c9cfdc', 'stroke-width': 1.2 },
        b,
      ); // barrel
      this._penBand = el('rect', { x: 38, y: -12, width: 34, height: 24, rx: 9, style: 'fill:' + color }, b); // ink-coloured grip band
      el('rect', { x: 150, y: -13, width: 24, height: 26, rx: 7, opacity: 0.92, style: 'fill:' + color }, b); // end cap
      el('rect', { x: 44, y: -8, width: 100, height: 4, rx: 2, fill: '#ffffff', opacity: 0.7 }, b); // highlight
      this._penCap = b.lastChild.previousSibling;
      return g;
    };
    Board.prototype._makeHighlighter = function () {
      var g = el('g', { opacity: 0, filter: 'url(#' + this.uid + 'toolShadow)' }, this.toolLayer),
        b = el('g', { transform: 'rotate(34)' }, g);
      el('path', { d: 'M0 -8 L14 -11 L14 11 L0 8 Z', fill: '#f5c400' }, b); // chisel tip
      el('rect', { x: 14, y: -14, width: 24, height: 28, rx: 4, fill: '#ffe24a' }, b);
      el(
        'rect',
        { x: 38, y: -15, width: 110, height: 30, rx: 12, fill: '#fff07a', stroke: '#e3c400', 'stroke-width': 1.2 },
        b,
      );
      el('rect', { x: 46, y: -10, width: 92, height: 5, rx: 2.5, fill: '#ffffff', opacity: 0.6 }, b);
      return g;
    };
    Board.prototype._makeEraser = function () {
      var g = el('g', { opacity: 0, filter: 'url(#' + this.uid + 'toolShadow)' }, this.toolLayer),
        b = el('g', {}, g);
      el('rect', { x: -48, y: 4, width: 96, height: 16, rx: 4, fill: '#7d8597' }, b); // felt pad
      el('rect', { x: -48, y: -30, width: 96, height: 38, rx: 10, fill: '#24427f' }, b); // body
      el('rect', { x: -40, y: -24, width: 80, height: 7, rx: 3.5, fill: '#ffffff', opacity: 0.25 }, b);
      el(
        'text',
        {
          x: 0,
          y: -4,
          'text-anchor': 'middle',
          'font-size': 13,
          'font-family': 'Baloo 2, sans-serif',
          'font-weight': 700,
          fill: '#e8eefc',
          'letter-spacing': '1',
        },
        b,
      ).textContent = 'QUIZRR';
      return g;
    };
    Board.prototype.useTool = function (kind, color) {
      var ts = this.toolState;
      if (!this.showTools) {
        ts.kind = kind;
        return;
      }
      if (kind === 'pen' && color && color !== ts.color) {
        ts.color = color;
        this._penBand.style.fill = color;
        this._penCap.style.fill = color;
      }
      if (ts.kind !== kind) {
        ts.kind = kind;
        if (this.onTool) this.onTool(kind);
      }
    };
    // `jump` (the nib only): it is put at the new place at once, faded out, and fades in there: a hand LIFTS the marker and puts it down at
    // the next stroke; the dot never slides across empty board between two pieces of ink (ADR 0064 item 1, Q79 line 6 "four corners": 184 px
    // in plain sight while the ink was already appearing at the next corner).
    Board.prototype.toolTo = function (x, y, visible, jump) {
      var ts = this.toolState;
      ts.tx = x;
      ts.ty = y;
      ts.tvis = visible ? 1 : 0;
      if (jump && !this.showTools) {
        ts.x = x;
        ts.y = y;
        ts.vis = 0;
      }
    };
    Board.prototype._toolFrame = function () {
      var ts = this.toolState,
        k = reduceMotion ? 1 : 0.38;
      if (!this.showTools) {
        // On the ink while writing: a smoothed pointer sat a whole letter behind the writing. It only glides on a long move (to the next line).
        // ...but never while it is on a stroke: a long fast stroke (a square's side) moves more than that in a frame, and the dot trailed the
        // ink by up to 170 px (move atlas 2026-11-13, Q79's square; detector PEN OFF INK). `snap` is set by draw() for a frame that goes on along the stroke of the frame before (a jump to a new line still glides).
        var far = !ts.snap && Math.hypot(ts.tx - ts.x, ts.ty - ts.y) > 90,
          gl = far ? 0.55 : 1;
        ts.x += (ts.tx - ts.x) * gl;
        ts.y += (ts.ty - ts.y) * gl;
        ts.vis += (ts.tvis - ts.vis) * 0.2;
        if (this.nib) {
          this.nib.setAttribute('opacity', (ts.kind === 'eraser' ? 0 : ts.vis).toFixed(3));
          this.nib.setAttribute('transform', 'translate(' + ts.x.toFixed(1) + ',' + ts.y.toFixed(1) + ')');
        }
        return;
      }
      var dx = ts.tx - ts.x,
        dy = ts.ty - ts.y;
      ts.x += dx * k;
      ts.y += dy * k;
      ts.vis += (ts.tvis - ts.vis) * 0.14;
      ts.ang += (clamp(dx * 0.25, -9, 9) - ts.ang) * 0.2; // leans into the motion
      var self = this;
      ['pen', 'highlighter', 'eraser'].forEach(function (n) {
        var g = self.tools[n],
          on = n === ts.kind;
        g.setAttribute('opacity', on ? ts.vis.toFixed(3) : 0);
        if (on)
          g.setAttribute(
            'transform',
            'translate(' +
              ts.x.toFixed(1) +
              ',' +
              ts.y.toFixed(1) +
              ') rotate(' +
              (n === 'eraser' ? -8 + ts.ang : ts.ang * 0.5).toFixed(1) +
              ')',
          );
      });
    };

    // ---- camera ----
    // `inset` (px, 0 = none): the top of the drawing area is kept for something laid over the board (a phone's picture band, lesson5.js
    // P.bandShow). The view is then what shows BELOW it: its width fills the board and its foot stays at the board's foot, so the band can
    // grow or shrink over the top while nothing under it moves (2026-11-12, owner: the picture pinned above the working on a phone).
    // With no inset everything is exactly as before.
    Board.prototype.insetBox = function (v) {
      var W = this.svg.clientWidth,
        H = this.svg.clientHeight;
      if (!(this.inset > 0) || !W || !H || !v || !v.w) return null;
      var k = W / v.w;
      return { x: v.x, y: v.y + v.h - H / k, w: v.w, h: H / k, k: k, W: W, H: H };
    };
    Board.prototype.setView = function (v) {
      this.view = v;
      var ib = this.insetBox(v),
        vb = ib || v;
      this.svg.setAttribute(
        'viewBox',
        [vb.x, vb.y, vb.w, vb.h]
          .map(function (n) {
            return n.toFixed(1);
          })
          .join(' '),
      );
      // tools live outside the world group; keep them glued to world coordinates
      this.toolLayer.setAttribute('transform', '');
      if (this.onView) this.onView(v);
    };
    Board.prototype.fit = function (r, pad) {
      pad = pad == null ? 40 : pad;
      var x = r.x - pad,
        y = r.y - pad,
        w = r.w + 2 * pad,
        h = r.h + 2 * pad,
        ar = this.aspect;
      if (w / h > ar) {
        var nh = w / ar;
        y -= (nh - h) / 2;
        h = nh;
      } else {
        var nw = h * ar;
        x -= (nw - w) / 2;
        w = nw;
      }
      var B = this.bounds;
      if (w > B.x1 - B.x0 && h > B.y1 - B.y0) {
        w = Math.max(B.x1 - B.x0, (B.y1 - B.y0) * ar);
        h = w / ar;
      }
      return this.clampView({ x: x, y: y, w: w, h: h });
    };
    Board.prototype.glide = function (to, ms) {
      // Its time runs at the board clock's speed while that clock runs (at a student's 1x, exactly the wall clock): a glide was the one board
      // animation on wall time alone, so a lesson played fast (the factory's checks, 8x) saw every camera visit inside a pen job last eight
      // times longer, holding his hand's marks behind it until they were dropped as late (hands audit, 2026-11-12). Paused, wall time.
      var self = this,
        from = this.view,
        last = performance.now(),
        el = 0,
        token = {};
      this._glide = token;
      ms = reduceMotion ? 0 : ms == null ? 700 : ms;
      return new Promise(function (resolve) {
        var timer = 0;
        function step(now) {
          clearTimeout(timer);
          if (self._glide !== token) return resolve();
          var ck = self.clock;
          el += Math.max(0, now - last) * (ck && !ck.paused && ck.speed > 0 ? ck.speed : 1);
          last = now;
          var p = ms ? ease(clamp(el / ms, 0, 1)) : 1;
          self.setView({
            x: from.x + (to.x - from.x) * p,
            y: from.y + (to.y - from.y) * p,
            w: from.w + (to.w - from.w) * p,
            h: from.h + (to.h - from.h) * p,
          });
          if (p < 1) {
            requestAnimationFrame(step);
            // Frames stop while the tab is in the background, but the lesson goes on (its voice is a
            // media element): if no frame comes, a timer steps the glide by the wall clock instead, so
            // whatever waits for the camera (P.settle, Board.moving) is never left waiting on a hidden
            // tab. While frames flow, each step clears the timer before it can fire — nothing changes.
            timer = setTimeout(function () {
              step(performance.now());
            }, 120);
          } else {
            if (self._glide === token) self._glide = null;
            resolve();
          } // settled: Board.moving() false
        }
        requestAnimationFrame(step);
        timer = setTimeout(function () {
          step(performance.now());
        }, 120);
      });
    };
    Board.prototype.stopGlide = function () {
      this._glide = null;
    };
    Board.prototype.moving = function () {
      return !!this._glide;
    }; // a glide under way (a mark waits for it: P.settle)
    // Pixels ↔ board units, the way the svg itself fits its view (the default "xMidYMid meet": one scale, centred). When the stage's shape
    // is outside the camera's range (its aspect is clamped), the view is letterboxed: scaling x and y apart, with no offset, put a tap on
    // the wrong line and chips and spotlights beside their place (audit 2026-11-10, finding 15). Every mapping goes through this one.
    // W, H: the drawing area's size in pixels (the svg's own box when left out); v: a view (the current one when left out).
    Board.prototype.viewMap = function (W, H, v) {
      v = v || this.view;
      if (W == null) {
        var r = this.svg.getBoundingClientRect();
        W = r.width;
        H = r.height;
      }
      if (!W || !H || !v || !v.w || !v.h) return null;
      if (this.inset > 0) {
        var kw = W / v.w;
        return { W: W, H: H, k: kw, ox: 0, oy: H - v.h * kw, v: v };
      } // a band over the top (setView)
      var k = Math.min(W / v.w, H / v.h);
      return { W: W, H: H, k: k, ox: (W - v.w * k) / 2, oy: (H - v.h * k) / 2, v: v };
    };
    Board.prototype.screenToWorld = function (cx, cy) {
      var r = this.svg.getBoundingClientRect(),
        m = this.viewMap(r.width, r.height);
      if (!m) return { x: this.view.x, y: this.view.y };
      return { x: m.v.x + (cx - r.left - m.ox) / m.k, y: m.v.y + (cy - r.top - m.oy) / m.k };
    };

    // ---- the hand: one animation for every kind of item (Ink or Outline) ----
    var HOP = 90; // board units: a gap between strokes longer than this is crossed with the nib lifted (see toolTo)
    Board.prototype.draw = function (items, ms, opts) {
      opts = opts || {};
      var self = this;
      items = items.filter(Boolean);
      if (!items.length) return Promise.resolve();
      this.useTool(opts.tool || 'pen', opts.color || (items[0].st && items[0].st.color));
      var lift = 26,
        total = 0;
      items.forEach(function (it) {
        it._s = total;
        total += it.len + lift;
        it._e = total - lift;
      });
      var ts = this.toolState,
        layers = [this.under, this.notes, this.ink, this.over],
        wInv = null;
      // ink written inside a moved/rotated group (the sticky note) has local coordinates: map them to the
      // board's, or the writing dot would hover somewhere else than the letters
      items.forEach(function (it) {
        var par = it.el && it.el.parentNode;
        if (it.toWorld || !par || layers.indexOf(par) >= 0 || !par.getCTM) return;
        wInv = wInv || self.world.getCTM().inverse();
        var m = wInv.multiply(par.getCTM());
        it._map = function (pt) {
          return [m.a * pt[0] + m.c * pt[1] + m.e, m.b * pt[0] + m.d * pt[1] + m.f];
        };
      });
      function W(it, pt) {
        return it._map ? it._map(pt) : pt;
      }
      // The pen is one: only a drawing on the clock the board runs on NOW moves it. A clock's tickers run every frame even while it is
      // paused (Clock: `t` stands still, the tickers don't), so a line stopped mid-stroke when a help card opened (the lesson's clock paused,
      // the card on its own) set the pen back to its frozen point on every frame: the dot sat at the end of the half-written line above
      // while the card was written below, glided half-way between the two in the air, and came back to the line whenever the card's pen
      // lifted (owner 2026-11-13, Q81 "Why is this line a plane?"; max 85-118 px before).
      var ck = this.clock;
      return ck.animate(ms, function (p) {
        var at = p * total,
          pen = null,
          onStroke = false,
          hopping = false,
          mine = self.clock === ck;
        for (var i = 0; i < items.length; i++) {
          var it = items[i],
            q = clamp((at - it._s) / it.len, 0, 1);
          q = 0.4 * q + 0.6 * mj(q); // each stroke eases in and out
          it.render(q);
          if (at >= it._s && at <= it._e) {
            pen = W(it, it.point(q));
            onStroke = true;
          } else if (!pen && at > it._e && i + 1 < items.length && at < items[i + 1]._s) {
            // in the air between strokes
            var a = W(it, it.lastPt()),
              b = W(items[i + 1], items[i + 1].first()),
              t = ease((at - it._e) / lift);
            if (!self.showTools && Math.hypot(b[0] - a[0], b[1] - a[1]) > HOP) {
              pen = a;
              hopping = true;
            } // a long way to the next stroke: the nib lifts here, it does not slide
            else pen = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - Math.sin(t * Math.PI) * 6];
          }
        }
        // this frame, not the next: the board's own ticker runs before this one. Drawn on another clock than the board's own (a help card
        // runs on its own clock while the lesson's is paused), the board's ticker never runs: the pen stood frozen where the lesson left it,
        // on the "=" of the line above, while the card's line was written below (owner 2026-11-13, Q77 rh6; detector PEN OFF INK)
        if (pen && mine) {
          // the first frame of a stroke (after a hop, or the first of a draw) more than HOP from where the nib is: put down there, no slide
          var jump = !self.showTools && onStroke && !ts.wasOn && Math.hypot(pen[0] - ts.x, pen[1] - ts.y) > HOP;
          ts.snap = onStroke && ts.wasOn;
          ts.wasOn = onStroke;
          self.toolTo(pen[0], pen[1], !hopping, jump);
          if (!self.showTools || self.clock !== self._toolClock) self._toolFrame();
        }
        if (p >= 1) {
          items.forEach(function (it) {
            it.render(1);
          });
          if (mine) {
            ts.wasOn = false;
            self.toolTo(ts.tx + 40, ts.ty + 60, false);
          }
        }
      });
    };
    Board.prototype.paceFor = function (items, budget) {
      var L = 0;
      items.forEach(function (it) {
        L += it.len + 26;
      });
      var natural = 200 + L * 1.9; // ≈ a confident teacher's writing speed
      return budget ? clamp(natural, 350, Math.max(450, budget)) : clamp(natural, 300, 6000);
    };

    // ---- ink factories ----
    Board.prototype.inkStyle = function (o) {
      o = o || {};
      return {
        color: o.color || INK,
        size: o.size || 4.6,
        thinning: o.thinning,
        taper: o.taper,
        opacity: o.opacity,
        flat: o.flat,
      };
    };
    Board.prototype.inkFromPolylines = function (polys, o, layer) {
      var st = this.inkStyle(o),
        L = layer || this.ink;
      return polys
        .filter(function (p) {
          return p.length;
        })
        .map(function (p) {
          return new Ink(L, resample(chaikin(p), 2.2), st);
        });
    };
    Board.prototype.rough = function (drawable, o) {
      o = o || {};
      var polys = [];
      this.gen.toPaths(drawable).forEach(function (p) {
        if (p.stroke !== 'none') polys = polys.concat(parseD(p.d));
      });
      return this.inkFromPolylines(polys, o, o.layer || this.over);
    };
    Board.prototype.ropts = function (o) {
      o = o || {};
      return {
        roughness: o.roughness == null ? 0.9 : o.roughness,
        bowing: o.bowing == null ? 0.8 : o.bowing,
        disableMultiStroke: true,
        seed: o.seed || (this.seed += 13),
        curveStepCount: 12,
      };
    };
    Board.prototype.segment = function (a, b, o) {
      o = o || {};
      return this.rough(this.gen.line(a.x, a.y, b.x, b.y, this.ropts(o)), o);
    };
    Board.prototype.dashed = function (a, b, o) {
      o = o || {};
      var out = [],
        L = Math.hypot(b.x - a.x, b.y - a.y),
        dash = o.dash || 14,
        gap = o.gap || 10;
      for (var s = 0; s < L; s += dash + gap) {
        var e = Math.min(L, s + dash),
          p = { x: a.x + ((b.x - a.x) * s) / L, y: a.y + ((b.y - a.y) * s) / L },
          q = { x: a.x + ((b.x - a.x) * e) / L, y: a.y + ((b.y - a.y) * e) / L };
        out.push(
          new Ink(
            o.layer || this.over,
            resample(
              [
                [p.x, p.y],
                [q.x, q.y],
              ],
              2.2,
            ),
            this.inkStyle(o),
          ),
        );
      }
      return out;
    };
    Board.prototype.arrow = function (a, b, o) {
      o = o || {};
      var dx = b.x - a.x,
        dy = b.y - a.y,
        L = Math.hypot(dx, dy) || 1,
        ux = dx / L,
        uy = dy / L,
        hs = o.head || 18;
      var p1 = { x: b.x - ux * hs - uy * hs * 0.55, y: b.y - uy * hs + ux * hs * 0.55 },
        p2 = { x: b.x - ux * hs + uy * hs * 0.55, y: b.y - uy * hs - ux * hs * 0.55 };
      var shaft = o.dashed ? this.dashed(a, b, o) : this.segment(a, b, o);
      // the head in one stroke, as a hand draws it
      return shaft.concat(
        this.inkFromPolylines(
          [
            [
              [p1.x, p1.y],
              [b.x, b.y],
              [p2.x, p2.y],
            ],
          ],
          o,
          o.layer || this.over,
        ),
      );
    };

    // The font's letter widths, for laying out diagram labels before they are written (LessonCore.textWidth uses
    // Board.text's arithmetic on these); computed once
    Board.prototype.metrics = function () {
      if (!this._metrics) {
        var f = this.font,
          g = {};
        // everything the fonts can write, not only what has been written so far (glyphOf finds a letter when it is first needed)
        if (f.og) for (var cp = 0x20; cp < 0x3000; cp++) glyphOf(f, String.fromCodePoint(cp));
        Object.keys(f.glyphs).forEach(function (k) {
          g[k] = f.glyphs[k].adv;
        });
        this._metrics = { em: f.em, adv: f.adv, glyphs: g };
      }
      return this._metrics;
    };

    // ---- handwriting ----
    // "_3" / "_{12}" subscript, "^+" / "^{2-}" superscript (CH_3, FeBr_4^-, Br^+); a superscript
    // right after a subscript stacks above it, as a teacher writes FeBr₄⁻.
    Board.prototype.text = function (str, x, y, o) {
      o = o || {};
      var size = o.size || 40,
        color = o.color || INK,
        f = this.font,
        self = this;
      var g = el('g', {}, o.layer || this.ink);
      var cx = x,
        items = [],
        chars = [],
        r = rng(o.seed || (this.seed += 7)),
        subStart = null,
        wob = 0;
      var tilt = (r() - 0.55) * 0.012,
        wave = r() * 6; // this line's slope and the slow wander of its baseline
      var st = this.inkStyle({ color: color, size: Math.max(2.6, size * 0.14) });
      var thin = this.inkStyle({ color: color, size: Math.max(2, size * (f.pen || 0.095)), thinning: 0 }); // a chosen stroke shape, as heavy as the outline letters around it (measured with the choice)
      str = String(str)
        .replace(/…/g, '...')
        .replace(/[’‘]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/—/g, '-')
        .replace(/->/g, '→');
      if (rt.LessonCore)
        str = rt.LessonCore.scriptChars(str, function (c) {
          return !!glyphOf(f, c);
        });
      for (var i = 0; i < str.length; i++) {
        var ch = str[i],
          s = size / f.em;
        if ((ch === '_' || ch === '^') && i + 1 < str.length) {
          // _{..}/^{..}, a digit run (H_2O, x^2, Fe^{3+}), a charge (Br^+), or one letter or symbol as in TeX (u_y, 60^°)
          var m = str
            .slice(i + 1)
            .match(ch === '_' ? /^\{([^}]*)\}|^(\d+|[^\s\d{}_^])/ : /^\{([^}]*)\}|^(\d*[+\-]|\d+|[^\s\d{}_^+\-])/);
          if (m) {
            var sx = ch === '^' && subStart != null ? subStart : cx;
            var sub = self.text(m[1] || m[2], sx, y + (ch === '_' ? size * 0.2 : -size * 0.4), {
              size: size * 0.62,
              color: color,
              layer: g,
              seed: o.seed,
            });
            items = items.concat(sub.paths);
            chars.push({ ch: m[1] || m[2], x0: sx, x1: sub.box.x + sub.box.w });
            cx = Math.max(cx, sub.box.x + sub.box.w + size * 0.04);
            subStart = ch === '_' ? sx : null;
            i += m[0].length;
            continue;
          }
        }
        subStart = null;
        if (ch === ' ') wob = (r() - 0.5) * size * 0.03; // each word sits a hair differently, like real writing
        if (!glyphOf(f, ch) && ch.trim() && texSvg()) {
          // no font has it: that one character from MathJax (ADR 0030), never a "?"
          var one = self.math(ch, cx, y, { em: size * 0.9, color: color, layer: g });
          items = items.concat(one.paths);
          chars.push({ ch: ch, x0: cx, x1: cx + one.box.w });
          cx += one.box.w + size * 0.035;
          continue;
        }
        if (!glyphOf(f, ch)) {
          var miss = (rt.WB && rt.WB.missing) || {};
          miss[ch] = (miss[ch] || 0) + 1;
        } // a "?" is drawn: kept, so a check can say which character
        var gl = glyphOf(f, ch) || f.glyphs['?'],
          ox = cx,
          sc = 1 + (r() - 0.5) * 0.03;
        if (gl.og) {
          // a letter of an outline font: its filled shape, uncovered along its strokes
          var fontSize = size * (gl.k || f.og.k);
          if (WIPE) {
            var pd = gl.og.getPath(ox, y + wob, fontSize).toPathData(2);
            if (/[LQCZ]/.test(pd)) items.push(new Glyph(g, pd, ox, y + wob, gl.adv * s, size, { color: color }));
          } else {
            // No two letters quite alike, and the line isn't ruled. `still`: the letter's shape alone, for judging shapes. Within the letter's own place: widths and positions of later letters
            // don't change, so every box, anchor and laser stays where the layout (and the validator's copy of it) expects.
            var still = o.still,
              ang = still ? 0 : (r() - 0.5) * 0.06,
              grow = still ? 1 : 0.97 + r() * 0.06,
              gx = still ? ox : ox + (r() - 0.5) * size * 0.012,
              cosA = Math.cos(ang),
              sinA = Math.sin(ang);
            var gy = still
              ? y
              : y +
                wob +
                tilt * (cx - x) +
                Math.sin((cx - x) / (size * 1.7) + wave) * size * 0.012 +
                (r() - 0.5) * size * 0.022;
            var penAt = (function (gx0, gy0, cA, sA, k0) {
              return function (p) {
                var X = p[0] * k0,
                  Y = p[1] * k0;
                return [gx0 + X * cA - Y * sA, gy0 + X * sA + Y * cA];
              };
            })(gx, gy, cosA, sinA, grow);
            var pd2 = placedOutline(gl.og, fontSize, penAt);
            if (/[LQCZ]/.test(pd2)) {
              var units = glyphStrokes(gl.og),
                placed =
                  units &&
                  units.map(function (st0) {
                    return st0.map(function (u) {
                      return penAt([u[0] * fontSize, u[1] * fontSize]);
                    });
                  });
              items.push(
                new Glyph(g, pd2, ox, gy, gl.adv * s, size, { color: color }, placed, Math.max(2.5, fontSize * 0.17)),
              );
            }
          }
        } else {
          // on the same wandering line as the letters beside it
          var lineY =
            o.still || WIPE
              ? y + wob
              : y + wob + tilt * (cx - x) + Math.sin((cx - x) / (size * 1.7) + wave) * size * 0.012;
          var polys = gl.subs.map(function (sp) {
            return sp.map(function (pt) {
              return [ox + pt[0] * s * sc, lineY - pt[1] * s * sc];
            });
          });
          items = items.concat(
            self.inkFromPolylines(polys, gl.chosen ? thin : st, g).map(function (ink) {
              return ink;
            }),
          );
        }
        chars.push({ ch: ch, x0: cx, x1: cx + gl.adv * s });
        cx += gl.adv * s + size * 0.035; // a little air between letters, so 'In' never reads as 'h'
      }
      return { g: g, paths: items, chars: chars, box: { x: x, y: y - size * 0.62, w: cx - x, h: size * 0.86 } };
    };

    // TeX → an SVG of MathJax glyph outlines (the board writes their paths). A page loaded with MathJax's SVG build
    // has MathJax.tex2svg. A page whose own maths is HTML (the Quizrr host uses the CHTML build, so its question
    // text keeps its look) gets the SVG output module and its font loaded by the player (lesson5.js mathReady); then the board makes
    // its own small SVG MathJax document, so fractions, ⇒ and ≡ on the board are drawn, never spelt out as "frac".
    var svgDoc = null;
    function texSvg() {
      var M = window.MathJax;
      if (M && M.tex2svg)
        return function (tex) {
          return M.tex2svg(tex, { display: false });
        };
      var mods = M && M._,
        SVG = mods && mods.output && mods.output.svg_ts && mods.output.svg_ts.SVG;
      if (!SVG || !mods.input || !mods.input.tex_ts || !mods.mathjax) return null;
      var Font =
        mods.output.svg &&
        mods.output.svg.fonts &&
        mods.output.svg.fonts.tex_ts &&
        mods.output.svg.fonts.tex_ts.TeXFont;
      if (!Font) return null; // without the SVG font data, glyphs would come out as plain <text>, which the ink can't follow
      if (!svgDoc) {
        var TeX = mods.input.tex_ts.TeX,
          pk = (M.config && M.config.tex && M.config.tex.packages) || ['base', 'ams'];
        // fontCache none: every glyph is its own path in place, which is what the board's ink follows
        svgDoc = mods.mathjax.mathjax.document(document, {
          InputJax: new TeX({ packages: pk }),
          OutputJax: new SVG({ fontCache: 'none', font: new Font() }),
        });
      }
      return function (tex) {
        return svgDoc.convert(tex, { display: false });
      };
    }

    // ---- maths (MathJax outlines): one symbol no font has, or a whole expression handMath can't lay out ----
    Board.prototype.math = function (tex, x, y, o) {
      o = o || {};
      var em = o.em || 34,
        color = o.color || INK,
        self = this;
      var svgOf = texSvg();
      if (!svgOf) {
        // no MathJax outlines (a bad network): the same maths as readable text, never its code
        return this.text(
          rt.MathText
            ? rt.MathText.flat(tex)
            : tex
                .replace(/\\[a-zA-Z]+/g, function (m) {
                  return m.slice(1) + ' ';
                })
                .replace(/[{}]/g, ''),
          x,
          y,
          { size: em * 1.2, color: color, layer: o.layer },
        );
      }
      var node = svgOf(tex).querySelector('svg');
      var vb = node.getAttribute('viewBox').split(/\s+/).map(Number);
      var s = em / 1000,
        w = vb[2] * s,
        h = vb[3] * s,
        top = -vb[1] * s;
      var box = el(
        'svg',
        {
          x: x,
          y: (y - top).toFixed(1),
          width: w.toFixed(1),
          height: h.toFixed(1),
          viewBox: vb.join(' '),
          overflow: 'visible',
        },
        o.layer || this.ink,
      );
      while (node.firstChild) box.appendChild(node.firstChild);
      var toWorld = function () {
        return self.world.getScreenCTM().inverse().multiply(box.getScreenCTM());
      };
      var items = [];
      box.querySelectorAll('path, rect').forEach(function (p) {
        if (p.tagName === 'path' && !/\d/.test(p.getAttribute('d') || '')) return; // MathJax draws a space as an empty path: nothing to ink
        if (p.tagName === 'rect') {
          var rx = +p.getAttribute('x'),
            ry = +p.getAttribute('y'),
            rw = +p.getAttribute('width'),
            rh = +p.getAttribute('height');
          var np = el('path', { d: 'M' + rx + ' ' + ry + 'h' + rw + 'v' + rh + 'h' + -rw + 'Z' });
          p.parentNode.replaceChild(np, p);
          p = np;
        }
        p.style.fill = color;
        p.style.stroke = color;
        p.setAttribute('stroke-width', (1.2 / s).toFixed(0));
        items.push(
          new Outline(
            p,
            (p.getTotalLength ? p.getTotalLength() : 1000) * s * 0.4,
            (function (bx) {
              return function () {
                return self.world.getScreenCTM().inverse().multiply(p.getScreenCTM());
              };
            })(),
          ),
        );
      });
      return { g: box, paths: items, box: { x: x, y: y - top, w: w, h: h } };
    };

    // Does this maths need MathJax's outlines (a symbol no font has, a shape the hand can't lay out)? They weigh over a megabyte,
    // so a lesson waits for them only when it does. Answered by trying: without outlines handMath gives up on exactly those.
    // The characters a piece of maths writes (its MathML's leaves, as handMath reads them), so a player can tell which fonts a lesson
    // needs before it starts. Null while MathJax isn't there.
    function texChars(tex) {
      var t = mathTree(tex);
      return t ? t.textContent : null;
    }
    Board.prototype.needsOutlines = function (tex) {
      if (texSvg() || !window.MathJax || !window.MathJax.tex2mml) return false;
      var tree = mathTree(tex);
      if (!tree) return /\\/.test(tex);
      return !this.handMath(tree, 0, 0, { size: 36, layer: el('g', {}) });
    };

    // ---- maths in the same hand (ADR 0030) ----
    // MathJax's own parser reads the TeX (tex2mml), so there is no list of commands to keep up: any TeX it can read arrives as the same
    // few MathML shapes (fraction, root, script, row of symbols), and those are laid out here and written by hand. A symbol no font
    // has comes from MathJax alone, that one character. Only a shape this doesn't know sends the whole expression to Board.math.
    var FALLBACK = { symbols: {}, whole: {} }; // what MathJax had to draw
    var MML = {},
      NOT_HAND = {},
      VARIANT = { 'double-struck': 'mathbb', fraktur: 'mathfrak', script: 'mathscr', calligraphic: 'mathcal' };
    function mathTree(tex) {
      if (Object.prototype.hasOwnProperty.call(MML, tex)) return MML[tex];
      var M = window.MathJax,
        t = null;
      if (!(M && M.tex2mml)) return null; // "not yet", not "unreadable": not remembered, so maths after a late MathJax is still handwritten
      if (M && M.tex2mml) {
        try {
          var d = new DOMParser().parseFromString(M.tex2mml(tex), 'application/xml');
          // an undefined command comes back red: nothing here could write it faithfully
          if (!d.querySelector('parsererror, merror, [mathcolor="red"]')) t = d.documentElement;
        } catch (e) {
          t = null;
        } // e.g. a package MathJax would have to fetch
      }
      return (MML[tex] = t);
    }
    Board.prototype.handMath = function (root, x, y, o) {
      var self = this,
        f = this.font,
        base = o.size || 40,
        color = o.color,
        g = el('g', {}, o.layer || this.ink);
      var UP = 0.62,
        DOWN = 0.24,
        SCRIPT = 0.62,
        FRAC = 0.72; // the first two are Board.text's own box
      var svgOf = texSvg();
      function clean(s) {
        return s
          .replace(/[⁡-⁤​]/g, '')
          .replace(/⋅/g, '·')
          .replace(/∗/g, '*')
          .replace(/ /g, ' ')
          .replace(/\s+/g, ' ');
      }
      function leaf(str, size, tex) {
        // a symbol or word: runs the fonts can write, and any character only MathJax has
        var runs = [],
          w = 0;
        Array.from(str).forEach(function (ch) {
          if (!tex && glyphOf(f, ch)) {
            var last = runs[runs.length - 1],
              adv = (glyphOf(f, ch).adv * size) / f.em + size * 0.035;
            if (last && last.text != null) last.text += ch;
            else runs.push({ text: ch });
            w += adv;
          } else {
            if (!svgOf) throw NOT_HAND;
            var t = tex || ch,
              em = size * 0.9,
              vb = svgOf(t).querySelector('svg').getAttribute('viewBox').split(/\s+/).map(Number);
            runs.push({ tex: t, em: em, w: (vb[2] * em) / 1000 });
            w += (vb[2] * em) / 1000;
            FALLBACK.symbols[t] = (FALLBACK.symbols[t] || 0) + 1;
          }
        });
        return {
          w: w,
          up: size * UP,
          down: size * DOWN,
          paint: function (px, py, out) {
            var cx = px;
            runs.forEach(function (run) {
              if (run.tex) {
                var m = self.math(run.tex, cx, py, { em: run.em, color: color, layer: g });
                out.items = out.items.concat(m.paths);
                cx += run.w;
                return;
              }
              var r = self.text(run.text, cx, py, { size: size, color: color, layer: g });
              out.items = out.items.concat(r.paths);
              out.chars = out.chars.concat(
                r.chars.map(function (c) {
                  return c.ch === '−' ? { ch: '-', x0: c.x0, x1: c.x1 } : c;
                }),
              );
              cx = r.box.x + r.box.w;
            });
          },
        };
      }
      function gap(w) {
        // a space between symbols; it stays a space in `chars`, so Line.find still finds "= 25"
        return {
          w: w,
          up: 0,
          down: 0,
          paint: function (px, py, out) {
            out.chars.push({ ch: ' ', x0: px, x1: px + w });
          },
        };
      }
      function hbox(list) {
        return {
          w: list.reduce(function (a, b) {
            return a + b.w;
          }, 0),
          up: Math.max.apply(
            null,
            [0].concat(
              list.map(function (b) {
                return b.up;
              }),
            ),
          ),
          down: Math.max.apply(
            null,
            [0].concat(
              list.map(function (b) {
                return b.down;
              }),
            ),
          ),
          paint: function (px, py, out) {
            var cx = px;
            list.forEach(function (b) {
              b.paint(cx, py, out);
              cx += b.w;
            });
          },
        };
      }
      function textOf(n) {
        return clean(n.textContent).trim();
      }
      function isOp(n) {
        return n.localName === 'mo';
      }
      function row(kids, size, tight) {
        kids = kids.filter(function (n) {
          return !((n.localName === 'mo' || n.localName === 'mi') && !textOf(n));
        });
        var S = size * 0.24,
          list = [],
          boxes = kids.map(function (n) {
            return box(n, size, tight);
          });
        var tall = boxes.reduce(function (a, b) {
          return Math.max(a, b.up + b.down);
        }, 0);
        kids.forEach(function (n, i) {
          var txt = isOp(n) ? textOf(n) : '',
            b = boxes[i],
            prev = kids[i - 1],
            next = kids[i + 1];
          if (
            isOp(n) &&
            n.getAttribute('stretchy') !== 'false' &&
            /^[\p{Ps}\p{Pe}|‖]$/u.test(txt) &&
            tall > size * 1.25
          )
            b = stretched(txt, tall, size); // \left( around something tall
          var prevOp = prev && isOp(prev) && /\p{Sm}|\p{Ps}/u.test(textOf(prev));
          if (!tight && /\p{Sm}|·/u.test(txt)) {
            // what kind of symbol it is comes from Unicode, not a list: a maths symbol between two things gets space
            var signOnly = /^[-+−±∓]$/.test(txt) && (!prev || prevOp);
            if (prev && !prevOp) list.push(gap(S));
            list.push(b);
            if (next && (!signOnly || (o.leadSpace && !prev && size === base))) list.push(gap(S)); // a piece that starts "- 78.4" continues a sum; "-5" is a number
            return;
          }
          var word = n.localName === 'mi' && /^\p{L}{2,}$/u.test(textOf(n)); // sin, log: set apart from what's around them
          if (!tight && word && prev && !prevOp && !/\p{Ps}/u.test(isOp(prev) ? textOf(prev) : '')) list.push(gap(S));
          list.push(b);
          if (!tight && next && (word || /^[,;:]$/.test(txt))) list.push(gap(S * 0.9));
        });
        return hbox(list);
      }
      function stretched(txt, tall, size) {
        var big = tall / (UP + DOWN),
          b = leaf(txt, big),
          drop = (big * (UP - DOWN) - size * (UP - DOWN)) / 2;
        var air = size * 0.1;
        return {
          w: b.w + air,
          up: b.up - drop,
          down: b.down + drop,
          paint: function (px, py, out) {
            b.paint(px + (/\p{Pe}/u.test(txt) ? air : 0), py + drop, out);
          },
        };
      }
      function kidsOf(n) {
        return Array.prototype.slice.call(n.children);
      }
      // An arrow that stretches with what it carries: the node itself, or one wrapped alone in a row or padding (MathJax wraps
      // \xrightarrow's arrow in mpadded). Its kind: r → , l ←, lr ↔, eq ⇌ (an equilibrium), or null when it is not one.
      var ARROWS = { '→': 'r', '⟶': 'r', '⇀': 'r', '←': 'l', '⟵': 'l', '↔': 'lr', '⟷': 'lr', '⇌': 'eq', '⇄': 'eq' };
      function stretchArrow(n) {
        while (n && /^(mrow|mpadded|mstyle)$/.test(n.localName) && kidsOf(n).length === 1) n = kidsOf(n)[0];
        return n && n.localName === 'mo' ? ARROWS[textOf(n)] || null : null;
      }
      function arrowPolys(kind, x1, x2, y, s) {
        // the shaft, then the head the pen draws last
        var hd = s * 0.2,
          eq = s * 0.12; // big enough to read as a head at the laptop's 0.55x
        if (kind === 'eq')
          return [
            [
              [x1, y - eq],
              [x2, y - eq],
              [x2 - hd, y - eq - hd * 0.8],
            ],
            [
              [x2, y + eq],
              [x1, y + eq],
              [x1 + hd, y + eq + hd * 0.8],
            ],
          ];
        var p = [
          [
            [x1, y],
            [x2, y],
          ],
        ];
        if (kind !== 'l')
          p.push([
            [x2 - hd, y - hd * 0.75],
            [x2, y],
            [x2 - hd, y + hd * 0.75],
          ]);
        if (kind !== 'r')
          p.push([
            [x1 + hd, y - hd * 0.75],
            [x1, y],
            [x1 + hd, y + hd * 0.75],
          ]);
        return p;
      }
      function bracePoly(x1, x2, y, h) {
        // a curly brace from x1 to x2; its tip points away from what it covers (h > 0: down)
        var m = (x1 + x2) / 2,
          q = h / 2,
          r = Math.min(Math.abs(h), (x2 - x1) / 6);
        return [
          [x1, y],
          [x1 + r * 0.3, y + q * 0.8],
          [x1 + r, y + q],
          [m - r, y + q],
          [m - r * 0.3, y + q * 1.2],
          [m, y + h],
          [m + r * 0.3, y + q * 1.2],
          [m + r, y + q],
          [x2 - r, y + q],
          [x2 - r * 0.3, y + q * 0.8],
          [x2, y],
        ];
      }
      function box(n, size, tight) {
        // every node remembers where it was painted, so a part of a formula can be found afterwards (Line.find)
        var b = box0(n, size, tight),
          paint = b.paint;
        return {
          w: b.w,
          up: b.up,
          down: b.down,
          paint: function (px, py, out) {
            placed.push({ n: n, x: px, y: py - b.up, w: b.w, h: b.up + b.down });
            paint(px, py, out);
          },
        };
      }
      function box0(n, size, tight) {
        var k = kidsOf(n),
          S = size;
        switch (n.localName) {
          case 'math':
          case 'mrow':
          case 'mstyle':
          case 'semantics':
            return row(k, size, tight);
          case 'mpadded': {
            // mhchem holds each subscript's place with a zero-width phantom: it takes no room here either
            var pr = row(k, size, tight);
            return n.getAttribute('width') === '0' ? { w: 0, up: pr.up, down: pr.down, paint: pr.paint } : pr;
          }
          case 'mi':
          case 'mn':
          case 'mo':
          case 'mtext': {
            // ⇌ and the long arrows are in no handwriting font: the hand draws them, so a reaction keeps one hand
            var hk = n.localName === 'mo' && /^[⇌⇄⟶⟵⟷]$/.test(textOf(n)) && ARROWS[textOf(n)];
            if (hk)
              return {
                w: size * 1.5,
                up: size * 0.4,
                down: 0,
                paint: function (px, py, out) {
                  out.items = out.items.concat(
                    self.inkFromPolylines(
                      arrowPolys(hk, px + size * 0.12, px + size * 1.38, py - size * 0.26, size),
                      { color: color, size: Math.max(2.2, size * 0.075) },
                      g,
                    ),
                  );
                },
              };
            var v = VARIANT[n.getAttribute('mathvariant')],
              str = n.localName === 'mtext' ? clean(n.textContent) : textOf(n);
            return leaf(str, size, v ? '\\' + v + '{' + str + '}' : null);
          }
          case 'mspace': {
            var em = parseFloat(n.getAttribute('width')) || 0;
            return gap(Math.max(0, em) * size);
          }
          case 'mphantom': {
            var ph = row(k, size, tight);
            return { w: ph.w, up: ph.up, down: ph.down, paint: function () {} };
          }
          case 'msup':
          case 'msub':
          case 'msubsup': {
            var hasSub = n.localName !== 'msup',
              hasSup = n.localName !== 'msub';
            var supN = hasSup ? k[hasSub ? 2 : 1] : null,
              subN = hasSub ? k[1] : null;
            // a degree or prime already sits high: 60^\circ is written 60°, not raised again
            if (supN && !subN) {
              var mark = textOf(supN);
              if (mark === '∘' || mark === '°') return hbox([box(k[0], size, tight), leaf('°', size)]);
              if (/^[′']+$/.test(mark)) return hbox([box(k[0], size, tight), leaf("'", size)]);
            }
            var b0 = box(k[0], size, tight),
              ss = size * SCRIPT,
              sup = supN && box(supN, ss, true),
              sub = subN && box(subN, ss, true);
            var w = Math.max(sup ? sup.w : 0, sub ? sub.w : 0) + size * 0.04,
              rise = Math.max(size * 0.4, b0.up - ss * UP * 0.6),
              fall = Math.max(size * 0.2, b0.down - ss * DOWN);
            return {
              w: b0.w + w,
              up: Math.max(b0.up, sup ? rise + sup.up : 0),
              down: Math.max(b0.down, sub ? fall + sub.down : 0),
              paint: function (px, py, out) {
                b0.paint(px, py, out);
                if (sub) sub.paint(px + b0.w, py + fall, out);
                if (sup) sup.paint(px + b0.w, py - rise, out);
              },
            };
          }
          case 'menclose': {
            // \boxed, \cancel: what's inside, then the pen goes round it or through it
            var notes = (n.getAttribute('notation') || '').split(/\s+/),
              inner = row(k, size, tight),
              pd = size * 0.14;
            var known = { box: 1, updiagonalstrike: 1, downdiagonalstrike: 1, horizontalstrike: 1 };
            if (
              !notes.every(function (w) {
                return known[w];
              })
            )
              throw NOT_HAND;
            return {
              w: inner.w + pd * 2,
              up: inner.up + pd,
              down: inner.down + pd,
              paint: function (px, py, out) {
                var ix = px + pd,
                  x1 = px,
                  x2 = px + inner.w + pd * 2,
                  y1 = py - inner.up - pd,
                  y2 = py + inner.down + pd,
                  st = { color: color, size: Math.max(2.2, size * 0.08) };
                inner.paint(ix, py, out);
                notes.forEach(function (w) {
                  var poly =
                    w === 'box'
                      ? [
                          [x1, y1],
                          [x2, y1],
                          [x2, y2],
                          [x1, y2],
                          [x1, y1],
                        ]
                      : w === 'updiagonalstrike'
                        ? [
                            [x1, y2],
                            [x2, y1],
                          ]
                        : w === 'downdiagonalstrike'
                          ? [
                              [x1, y1],
                              [x2, y2],
                            ]
                          : [
                              [x1, py - size * 0.2],
                              [x2, py - size * 0.2],
                            ];
                  out.items = out.items.concat(self.inkFromPolylines([poly], st, g));
                });
              },
            };
          }
          case 'mfrac': {
            // a hand writes the top, draws the bar, then writes the bottom
            var fs = size * FRAC,
              top = box(k[0], fs),
              bot = box(k[1], fs),
              W = Math.max(top.w, bot.w) + size * 0.2,
              axis = size * 0.2,
              hair = size * 0.1,
              noBar = n.getAttribute('linethickness') === '0';
            return {
              w: W + size * 0.06,
              up: axis + hair + top.down + top.up,
              down: Math.max(0, hair + bot.up + bot.down - axis),
              paint: function (px, py, out) {
                var bar = py - axis;
                top.paint(px + (W - top.w) / 2, bar - hair - top.down, out);
                if (!noBar)
                  out.items = out.items.concat(
                    self.inkFromPolylines(
                      [
                        [
                          [px + size * 0.03, bar + 0.4],
                          [px + W - size * 0.03, bar - 0.4],
                        ],
                      ],
                      { color: color, size: Math.max(2.2, size * 0.09) },
                      g,
                    ),
                  );
                bot.paint(px + (W - bot.w) / 2, bar + hair + bot.up, out);
              },
            };
          }
          case 'msqrt':
          case 'mroot': {
            // the root first, then what's under it
            var body = n.localName === 'msqrt' ? row(k, size, tight) : box(k[0], size, tight),
              idx = n.localName === 'mroot' ? box(k[1], size * 0.5, true) : null;
            var left = size * 0.42 + (idx ? Math.max(0, idx.w - size * 0.2) : 0),
              end = size * 0.08,
              roof = size * 0.12;
            return {
              w: left + body.w + end,
              up: body.up + roof,
              down: body.down,
              paint: function (px, py, out) {
                var rx = px + left,
                  t = py - body.up - roof,
                  foot = py + body.down,
                  mid = foot - (foot - t) * 0.36;
                out.items = out.items.concat(
                  self.inkFromPolylines(
                    [
                      [
                        [rx - size * 0.42, mid],
                        [rx - size * 0.32, mid - size * 0.05],
                        [rx - size * 0.2, foot],
                        [rx - size * 0.04, t],
                        [rx + body.w + end, t],
                      ],
                    ],
                    { color: color, size: Math.max(2.2, size * 0.09) },
                    g,
                  ),
                );
                if (idx) idx.paint(rx - size * 0.3 - idx.w, mid - size * 0.12, out);
                body.paint(rx, py, out);
              },
            };
          }
          case 'mover':
          case 'munder':
          case 'munderover': {
            // limits on ∑, \vec, \hat: stacked and centred
            var isOver = n.localName !== 'munder',
              isUnder = n.localName !== 'mover',
              ls = size * SCRIPT;
            var ov = isOver ? k[n.localName === 'mover' ? 1 : 2] : null,
              un = isUnder ? k[1] : null;
            // A reagent arrow (\xrightarrow[\Delta]{H_2SO_4}, mhchem's ->[..][..]): the arrow is the base and is drawn by hand
            // as long as what is written over and under it. Its font glyph stayed one letter wide under a long reagent.
            var arrowBase = stretchArrow(k[0]);
            // mhchem's <=> is a ↽ with a ⇀ stacked over it: one equilibrium arrow
            if (!arrowBase && ov && /↽/.test(textOf(k[0])) && /⇀/.test(textOf(ov))) {
              arrowBase = 'eq';
              ov = null;
            }
            if (arrowBase) {
              var aO = ov ? box(ov, ls, true) : null,
                aU = un ? box(un, ls, true) : null;
              var AW = Math.max(size * 1.4, (aO ? aO.w : 0) + size * 0.5, (aU ? aU.w : 0) + size * 0.5),
                ax = size * 0.26,
                ag = size * 0.12;
              return {
                w: AW + size * 0.2,
                up: ax + ag + (aO ? aO.down + aO.up : size * 0.2),
                down: Math.max(size * DOWN, aU ? ag + aU.up + aU.down - ax : 0),
                paint: function (px, py, out) {
                  var x1 = px + size * 0.1,
                    y0 = py - ax;
                  out.items = out.items.concat(
                    self.inkFromPolylines(
                      arrowPolys(arrowBase, x1, x1 + AW, y0, size),
                      { color: color, size: Math.max(2.2, size * 0.075) },
                      g,
                    ),
                  );
                  if (aO) aO.paint(x1 + (AW - aO.w) / 2, y0 - ag - aO.down, out);
                  if (aU) aU.paint(x1 + (AW - aU.w) / 2, y0 + ag + aU.up, out);
                },
              };
            }
            var b1 = box(k[0], size, tight);
            // An arrow over (\vec, \overrightarrow) and a brace over or under (\underbrace): drawn as wide as what they cover. The
            // glyphs came out as a short bar, so a vector read as a mean or a conjugate, and a brace as a speck.
            var acc = ov && stretchArrow(ov),
              brO = ov && /^[⏞︷]$/.test(textOf(ov)),
              brU = un && /^[⏟︸]$/.test(textOf(un));
            if (acc || brO || brU) {
              var cw = Math.max(b1.w, size * 0.45),
                hgt = size * 0.2,
                gp = size * (acc ? 0.2 : 0.1); // a capital's top stands above the box's up
              return {
                w: cw,
                up: b1.up + (acc || brO ? gp + hgt : 0),
                down: b1.down + (brU ? gp + hgt : 0),
                paint: function (px, py, out) {
                  var st = { color: color, size: Math.max(2, size * 0.06) };
                  b1.paint(px + (cw - b1.w) / 2, py, out);
                  if (acc)
                    out.items = out.items.concat(
                      self.inkFromPolylines(
                        arrowPolys(acc, px, px + cw, py - b1.up - gp - hgt * 0.4, size * 0.9),
                        st,
                        g,
                      ),
                    );
                  if (brO)
                    out.items = out.items.concat(
                      self.inkFromPolylines([bracePoly(px, px + cw, py - b1.up - gp, -hgt)], st, g),
                    );
                  if (brU)
                    out.items = out.items.concat(
                      self.inkFromPolylines([bracePoly(px, px + cw, py + b1.down + gp, hgt)], st, g),
                    );
                },
              };
            }
            var line = ov && /^[¯‾―−_]$/.test(textOf(ov)) && ov.localName === 'mo'; // \overline: as wide as what it covers
            var oB = ov && !line ? box(ov, ls, true) : null,
              uB = un ? box(un, ls, true) : null;
            var WW = Math.max(b1.w, oB ? oB.w : 0, uB ? uB.w : 0),
              pad = size * 0.06,
              lift = line ? size * 0.14 : oB ? pad + oB.down : 0;
            return {
              w: WW,
              up: b1.up + lift + (oB ? oB.up : 0),
              down: b1.down + (uB ? pad + uB.up + uB.down : 0),
              paint: function (px, py, out) {
                if (line)
                  out.items = out.items.concat(
                    self.inkFromPolylines(
                      [
                        [
                          [px + (WW - b1.w) / 2, py - b1.up - lift],
                          [px + (WW + b1.w) / 2, py - b1.up - lift],
                        ],
                      ],
                      { color: color, size: Math.max(2.2, size * 0.08) },
                      g,
                    ),
                  );
                b1.paint(px + (WW - b1.w) / 2, py, out);
                if (oB) oB.paint(px + (WW - oB.w) / 2, py - b1.up - lift, out);
                if (uB) uB.paint(px + (WW - uB.w) / 2, py + b1.down + pad + uB.up, out);
              },
            };
          }
          case 'mtable': {
            // a grid, centred on the line
            var rows = k.map(function (tr) {
              return kidsOf(tr).map(function (td) {
                return row(kidsOf(td), size, false);
              });
            });
            var cols = [];
            rows.forEach(function (r) {
              r.forEach(function (c, i) {
                cols[i] = Math.max(cols[i] || 0, c.w);
              });
            });
            var cg = size * 0.7,
              rg = size * 0.22,
              hs = rows.map(function (r) {
                return {
                  up: Math.max.apply(
                    null,
                    [size * UP].concat(
                      r.map(function (c) {
                        return c.up;
                      }),
                    ),
                  ),
                  down: Math.max.apply(
                    null,
                    [size * DOWN].concat(
                      r.map(function (c) {
                        return c.down;
                      }),
                    ),
                  ),
                };
              });
            var H =
                hs.reduce(function (a, h) {
                  return a + h.up + h.down;
                }, 0) +
                rg * (rows.length - 1),
              TW =
                cols.reduce(function (a, c) {
                  return a + c;
                }, 0) +
                cg * (cols.length - 1),
              mid2 = size * 0.2;
            return {
              w: TW,
              up: H / 2 + mid2,
              down: H / 2 - mid2,
              paint: function (px, py, out) {
                var yy = py - mid2 - H / 2;
                rows.forEach(function (r, ri) {
                  var bl = yy + hs[ri].up,
                    cx = px;
                  r.forEach(function (c, ci) {
                    c.paint(cx + (cols[ci] - c.w) / 2, bl, out);
                    cx += cols[ci] + cg;
                  });
                  yy = bl + hs[ri].down + rg;
                });
              },
            };
          }
        }
        throw NOT_HAND;
      }
      var laid,
        placed = [];
      try {
        laid = box(root, base, false);
      } catch (e) {
        if (e === NOT_HAND) {
          if (g.parentNode) g.parentNode.removeChild(g);
          return null;
        }
        throw e;
      }
      var out = { items: [], chars: [] };
      laid.paint(x, y, out);
      return {
        g: g,
        paths: out.items,
        chars: out.chars,
        placed: placed,
        box: {
          x: x,
          y: y - Math.max(laid.up, base * UP),
          w: laid.w,
          h: Math.max(laid.up, base * UP) + Math.max(laid.down, base * DOWN),
        },
      };
    };

    // ---- a part of a written formula, named by its TeX ----
    // A cue or a mistake can name a piece of a formula ("\sqrt{\tfrac32}"). What a formula paints is ink, and its letters alone ("32") say nothing of the root or the bar, so searching
    // the letters could never find it (a cue on \tfrac14 drew nothing, 2026-11-08; a mark on Q76's √(3/2), 2026-11-09). So it is matched by shape: the two trees compared, ignoring how
    // it was typed (\tfrac, \dfrac and \frac are one fraction), and the box is where those very nodes were painted, so the root sign is inside it.
    var MATH_WRAPPER = { math: 1, mrow: 1, mstyle: 1, mpadded: 1, semantics: 1 };
    function mathText(n) {
      return (n.textContent || '').replace(/[⁡-⁤​]/g, '').trim();
    }
    function mathVisible(n) {
      return n.children.length || mathText(n);
    }
    function mathAtoms(n) {
      // a row's members, through the wrappers that only group them
      var out = [];
      Array.prototype.forEach.call(n.children, function (k) {
        if (MATH_WRAPPER[k.localName]) out = out.concat(mathAtoms(k));
        else if (mathVisible(k)) out.push(k);
      });
      return out;
    }
    function mathShape(n) {
      if (!n.children.length) return n.localName + ':' + mathText(n);
      if (n.localName === 'msqrt' || MATH_WRAPPER[n.localName])
        return n.localName + '(' + mathAtoms(n).map(mathShape).join(' ') + ')'; // an inferred row: its children aren't positions
      return (
        n.localName +
        '(' +
        Array.prototype.map
          .call(n.children, function (k) {
            return '[' + (MATH_WRAPPER[k.localName] ? mathAtoms(k).map(mathShape).join(' ') : mathShape(k)) + ']';
          })
          .join('') +
        ')'
      );
    }
    // all (2026-11-11, js/hand-moves.js `#n`): every place it is, in reading order (a numerator before its denominator), each counted once,
    // as boxes; else the first, as before. `all === 'meta'`: [{box, whole}], whole = the copy stands as a term of its own (an operator or
    // the row's end on each side), not inside a longer symbol run ("O₂" of the product, not the O₂ inside H₂O₂).
    // Reading order is the document's (move hunt 2026-11-13): the walk matched a row's own atoms before it went into the fraction ahead of
    // them, so in "−d[A]/dt = k[A]" the first [A] was k[A] and "#1" named the wrong copy (the validator, tools/hand_moves.py, counts as written).
    // A copy that is a node of its own under a node that is not a row (the √2 under a fraction's bar: an mfrac's child) is a place too:
    // it was never matched, so the second √2 of "√2 · 1/√2" struck the first again (408b9d84 rh4m "root two and root two cancel").
    function findInMath(root, tex, placed, all) {
      var t = mathTree(tex),
        want = t ? mathAtoms(t).map(mathShape) : [],
        hits = [],
        used = [];
      if (!want.length) return all ? [] : null;
      var free = function (ns) {
        return !ns.some(function (a) {
          return used.indexOf(a) >= 0;
        });
      };
      (function walk(n, inRow) {
        if (used.indexOf(n) >= 0) return;
        if (!inRow && want.length === 1 && n !== root && mathShape(n) === want[0]) {
          hits.push({ ns: [n], whole: true });
          used.push(n);
          return;
        } // a fraction's part on its own: a term
        if (MATH_WRAPPER[n.localName] || n.localName === 'msqrt') {
          var row = mathAtoms(n),
            shapes = row.map(mathShape);
          // a run already counted is never counted again: a row's atoms are read through its wrappers, so the same symbol under a wrapper
          // (\tfrac12 is an mfrac inside an mstyle) was matched in the row and again in the wrapper's own row, and "the second ½" was the
          // first one twice (Q77 rh6: the strike on u₂'s ½ struck u₁'s again, owner 2026-11-13; detector MOVE LOST, tools/move_audit.js)
          for (var i = 0; i + want.length <= row.length; i++)
            if (
              want.every(function (w, j) {
                return shapes[i + j] === w;
              }) &&
              free(row.slice(i, i + want.length))
            ) {
              var op = function (a) {
                return !a || a.localName === 'mo';
              };
              hits.push({ ns: row.slice(i, i + want.length), whole: op(row[i - 1]) && op(row[i + want.length]) });
              used = used.concat(row.slice(i, i + want.length));
              i += want.length - 1;
            }
          Array.prototype.forEach.call(n.children, function (k) {
            walk(k, MATH_WRAPPER[k.localName] ? false : true);
          });
          return;
        }
        Array.prototype.forEach.call(n.children, function (k) {
          walk(k, false);
        });
      })(root, false);
      // in the order they are written (document order of their first node)
      hits.sort(function (a, b) {
        return a.ns[0] === b.ns[0] ? 0 : a.ns[0].compareDocumentPosition(b.ns[0]) & 4 ? -1 : 1;
      });
      var boxOf = function (h) {
        var bb = null;
        placed.forEach(function (p) {
          if (
            h.some(function (a) {
              return p.n === a || (a.contains && a.contains(p.n));
            })
          )
            bb = union(bb, { x: p.x, y: p.y, w: p.w, h: p.h });
        });
        return bb;
      };
      var out = hits
        .map(function (h) {
          return { box: boxOf(h.ns), whole: h.whole };
        })
        .filter(function (h) {
          return h.box;
        });
      if (all === 'meta') return out;
      if (all)
        return out.map(function (h) {
          return h.box;
        });
      return out.length ? out[0].box : null;
    }

    // A top-level operator of a line's maths that starts a step of it, and its kind: LessonCore's one table (ADR 0046), the same one
    // LessonCore.boardSteps reads the TeX with, so the two sides can't disagree on what a relation is. Without LessonCore (the
    // board on its own) no line is split: steps() says so with null and the line is written in one go.
    function stepKindOf(ch) {
      return rt.LessonCore && rt.LessonCore.stepKind ? rt.LessonCore.stepKind(ch) : null;
    }

    // A letter written upright is a different thing from the same letter slanted: \mathrm{m} (metres) or \text{m} is not the mass m,
    // though MathML gives both the shape mi:m. So a symbol's shape for colouring also says, for each letter, whether it is upright:
    // its own mathvariant, else the nearest one above it (\mathrm{m/s} puts it on a row), anything inside mtext, else MathML's own
    // default (one letter slanted, a word like "sin" upright). The wanted symbol is read the same way, so \Delta (upright in MathJax
    // too) still finds \Delta, and the variable m is never tinted on the m of a unit.
    function uprightAbove(n, root) {
      // what the nodes above n (up to root) say: true, false, or null for nothing
      for (var p = n.parentNode; p && p.nodeType === 1; p = p === root ? null : p.parentNode) {
        if (p.localName === 'mtext') return true;
        var v = p.getAttribute('mathvariant');
        if (v) return v === 'normal';
        if (p === root) break;
      }
      return null;
    }
    function mathShapeUp(n, up) {
      var v = n.getAttribute('mathvariant');
      if (v) up = v === 'normal';
      if (!n.children.length) {
        var s = n.localName + ':' + mathText(n);
        return n.localName === 'mi' && (up != null ? up : Array.from(mathText(n)).length > 1) ? s + '|upright' : s;
      }
      var kid = function (k) {
        return MATH_WRAPPER[k.localName]
          ? mathAtoms(k)
              .map(function (a) {
                return mathShapeUp(a, uprightAbove(a, n) != null ? uprightAbove(a, n) : up);
              })
              .join(' ')
          : mathShapeUp(k, up);
      };
      if (n.localName === 'msqrt' || MATH_WRAPPER[n.localName])
        return (
          n.localName +
          '(' +
          mathAtoms(n)
            .map(function (a) {
              return mathShapeUp(a, uprightAbove(a, n) != null ? uprightAbove(a, n) : up);
            })
            .join(' ') +
          ')'
        );
      return (
        n.localName +
        '(' +
        Array.prototype.map
          .call(n.children, function (k) {
            return '[' + kid(k) + ']';
          })
          .join('') +
        ')'
      );
    }
    function shapeIn(root) {
      return function (a) {
        return mathShapeUp(a, uprightAbove(a, root));
      };
    }

    // Every place a symbol (TeX) stands in a line's maths, by the maths' own structure: the "i" of "sin i", never the i inside "sin";
    // and never a slanted letter where the line writes it upright (a unit), nor the other way round
    function mathHits(root, tex, placed) {
      var t = mathTree(tex),
        want = t ? mathAtoms(t).map(shapeIn(t)) : [],
        hits = [],
        at = shapeIn(root);
      if (!want.length) return hits;
      (function walk(n) {
        var row = MATH_WRAPPER[n.localName] || n.localName === 'msqrt' ? mathAtoms(n) : null;
        if (row) {
          var shapes = row.map(at);
          for (var i = 0; i + want.length <= row.length; i++)
            if (
              want.every(function (w, j) {
                return shapes[i + j] === w;
              })
            )
              hits.push(row.slice(i, i + want.length));
        } else if (want.length === 1 && at(n) === want[0]) {
          hits.push([n]);
          return;
        }
        Array.prototype.forEach.call(n.children, walk);
      })(root);
      return hits
        .map(function (h) {
          var bb = null;
          placed.forEach(function (p) {
            if (
              h.some(function (a) {
                return p.n === a || (a.contains && a.contains(p.n));
              })
            )
              bb = union(bb, { x: p.x, y: p.y, w: p.w, h: p.h });
          });
          return bb;
        })
        .filter(Boolean);
    }

    // ---- a board line: text with $maths$ inside ----
    Board.prototype.line = function (str, x, y, o) {
      o = o || {};
      // one group per line, so a written line (or a chosen answer) can be wiped or removed as a whole, like text()'s
      var g = el('g', {}, o.layer || this.ink);
      o = Object.assign({}, o, { layer: g });
      var parts = String(str).split(/(\$[^$]+\$)/),
        cx = x,
        items = [],
        box = null,
        segs = [],
        self = this;
      parts.forEach(function (part) {
        if (!part) return;
        var isTex = /^\$/.test(part),
          body = isTex ? part.slice(1, -1) : '',
          tree = isTex ? mathTree(body) : null;
        var r = tree
          ? self.handMath(tree, cx, y, {
              size: o.size,
              color: o.color,
              layer: o.layer,
              leadSpace: /^\s*[-+]\s/.test(body),
            })
          : null;
        // MathJax hasn't loaded (a bad network): plain notation is still Board.text's own; only real commands need the fallback
        if (!r && (!isTex || (!tree && !/\\/.test(body))))
          r = self.text(isTex ? body : part, cx, y, { size: o.size, color: o.color, layer: o.layer });
        if (!r) {
          FALLBACK.whole[body] = (FALLBACK.whole[body] || 0) + 1;
          r = self.math(body, cx, y, { em: (o.size || 40) * 0.82, color: o.color, layer: o.layer });
        }
        segs.push({ str: part, r: r, tree: tree });
        items = items.concat(r.paths);
        box = union(box, r.box);
        cx = r.box.x + r.box.w + (isTex ? (o.size || 40) * 0.1 : 0);
      });
      return {
        g: g,
        paths: items,
        box: box || { x: x, y: y - 20, w: 1, h: 30 },
        end: cx,
        parts: segs.map(function (sg) {
          return { str: sg.str, box: sg.r.box };
        }), // each text / $maths$ part and where it sits
        remove: function () {
          if (g.parentNode) g.parentNode.removeChild(g);
        },
        // Where a new step of this line could start, in reading order: [{kind, x}], x where that step's ink begins (ADR 0046).
        // The same places LessonCore.boardSteps reads in the text: a relation at the top level of the maths (outside every
        // bracket), a top-level comma, a comma/colon/semicolon ending a phrase, an arrow. The player uses them only when both
        // agree; null when some maths here could not be read (the line is then written in one go, as before).
        steps: function () {
          if (!(rt.LessonCore && rt.LessonCore.stepKind)) return null;
          var out = [];
          for (var i = 0; i < segs.length && out; i++) {
            var sg = segs[i];
            if (/^\$/.test(sg.str)) {
              if (!sg.tree || !sg.r.placed) {
                out = null;
                break;
              }
              var depth = 0;
              mathAtoms(sg.tree).forEach(function (a) {
                if (!out) return;
                var t = a.localName === 'mo' ? mathText(a) : '';
                if (/^[(\[{]$/.test(t)) depth++;
                else if (/^[)\]}]$/.test(t)) depth--;
                else if (!depth && stepKindOf(t)) {
                  var bx = null;
                  sg.r.placed.forEach(function (p) {
                    if (p.n === a || (a.contains && a.contains(p.n)))
                      bx = union(bx, { x: p.x, y: p.y, w: p.w, h: p.h });
                  });
                  if (!bx) {
                    out = null;
                    return;
                  }
                  var kind = stepKindOf(t);
                  out.push({ kind: kind, x: kind === 'sep' ? bx.x + bx.w : bx.x - 1, after: bx.x + bx.w + 1 }); // after: where a cut behind it goes ("I =" | …)
                }
              });
            } else
              (sg.r.chars || []).forEach(function (c, k, cs) {
                if (/^[,:;]$/.test(c.ch) && (k === cs.length - 1 || /^\s$/.test(cs[k + 1].ch)))
                  out.push({ kind: 'sep', x: c.x1 });
                else if (stepKindOf(c.ch) === 'arrow') out.push({ kind: 'arrow', x: c.x0 - 1 });
              });
          }
          return out;
        },
        // Colour each place a symbol stands in this line's maths ([{tex, color}]), before it is written: only its colour changes
        tint: function (list) {
          var n = 0;
          segs.forEach(function (sg) {
            if (!sg.tree || !sg.r.placed) return;
            (list || []).forEach(function (t) {
              mathHits(sg.tree, t.tex, sg.r.placed).forEach(function (bb) {
                sg.r.paths.forEach(function (it) {
                  var a = it.first && it.first(),
                    b = (it.lastPt && it.lastPt()) || a;
                  if (!a || !it.el) return;
                  var mx = (a[0] + b[0]) / 2,
                    my = (a[1] + b[1]) / 2;
                  if (mx >= bb.x - 1 && mx <= bb.x + bb.w + 1 && my >= bb.y - 2 && my <= bb.y + bb.h + 2) {
                    it.el.style.fill = t.color;
                    if (it.st) it.st.color = t.color;
                    n++;
                  }
                });
              });
            });
          });
          return n;
        },
        // nth (js/hand-moves.js, 2026-11-11): the nth place `sub` is written in the line: in maths by whole symbols, as findInMath reads
        // them (the 2 in 20 is not a 2; the c on top of a fraction has its own height, not the fraction's: a strike through it crossed the
        // denominator too), in words by characters. Without nth, the first time and the segment's height, as before.
        find: function (sub, nth) {
          if (nth) {
            var seen = 0;
            for (var q = 0; q < segs.length; q++) {
              var sq = segs[q],
                got = [];
              if (sq.tree && sq.r.placed) got = findInMath(sq.tree, sub, sq.r.placed, true);
              else if (sq.r.chars) {
                var str = sq.r.chars
                    .map(function (c) {
                      return c.ch;
                    })
                    .join(''),
                  at = str.indexOf(sub);
                while (at >= 0) {
                  var c0 = sq.r.chars[at],
                    c1 = sq.r.chars[at + sub.length - 1];
                  got.push({ x: c0.x0, y: sq.r.box.y, w: Math.max(c0.x1, c1.x1) - c0.x0, h: sq.r.box.h });
                  at = str.indexOf(sub, at + sub.length);
                }
              }
              if (seen + got.length >= nth) return got[nth - seen - 1];
              seen += got.length;
            }
            return null;
          }
          for (var i = 0; i < segs.length; i++) {
            var sg = segs[i];
            if (!sg.r.chars) continue;
            var s = sg.r.chars
                .map(function (c) {
                  return c.ch;
                })
                .join(''),
              k = s.indexOf(sub);
            if (k < 0) continue;
            // in maths, the copy's own box from the maths' layout (move hunt 2026-11-13): by its characters it took the whole segment's
            // height, so a ring on the [A] over a fraction's bar ringed the whole fraction, and the ring on [A]₀ and on [A] were one ring
            if (sg.tree && sg.r.placed) {
              var own = findInMath(sg.tree, sub, sg.r.placed);
              if (own) return own;
            }
            var a = sg.r.chars[k],
              b = sg.r.chars[k + sub.length - 1];
            return { x: a.x0, y: sg.r.box.y, w: Math.max(a.x1, b.x1) - a.x0, h: sg.r.box.h };
          }
          // not as typed: a part of a formula, by its TeX. Also a plain-looking piece with a sign: the board writes a minus as "−" (U+2212), so
          // "2x-1" was never found by its characters, while the validator (tools/hand_moves.py count_in, whole symbols) passed it (rh5 trial T4,
          // Q83: two links from line:slope/2x-1 drew nothing)
          if (/[\\_^{\-+=()\/]/.test(sub))
            for (var j = 0; j < segs.length; j++) {
              var part = segs[j].tree && segs[j].r.placed && findInMath(segs[j].tree, sub, segs[j].r.placed);
              if (part) return part;
            }
          return null;
        },
        // Every copy of `sub` in the line, in reading order: [{box, whole}] (whole: a term on its own, js/board.js findInMath). In maths by
        // whole symbols with their own boxes, in words by characters. The player chooses among them (P.resolveRef: a ref without #n on a
        // text the line holds twice), so the copy he means is marked, not always the first (move hunt 2026-11-13).
        findAll: function (sub) {
          var out = [];
          segs.forEach(function (sg) {
            var got = sg.tree && sg.r.placed ? findInMath(sg.tree, sub, sg.r.placed, 'meta') : [];
            if (!got.length && sg.r.chars) {
              var str = sg.r.chars
                  .map(function (c) {
                    return c.ch;
                  })
                  .join(''),
                at = str.indexOf(sub);
              while (at >= 0) {
                var c0 = sg.r.chars[at],
                  c1 = sg.r.chars[at + sub.length - 1];
                got.push({
                  box: { x: c0.x0, y: sg.r.box.y, w: Math.max(c0.x1, c1.x1) - c0.x0, h: sg.r.box.h },
                  whole: true,
                });
                at = str.indexOf(sub, at + sub.length);
              }
            }
            out = out.concat(got);
          });
          return out;
        },
        // `sub` as whole words at the very end of this line ("… so D", "… option C."), or null
        findEnd: function (sub) {
          for (var i = segs.length - 1; i >= 0; i--) {
            var sg = segs[i];
            if (!sg.r.chars) {
              if (sg.r.box && sg.r.box.w) return null;
              continue;
            }
            var s = sg.r.chars
                .map(function (c) {
                  return c.ch;
                })
                .join(''),
              end = s.replace(/[\s.,;:!?]+$/, ''),
              k = end.length - sub.length;
            if (!end) continue;
            if (k < 0 || end.slice(k) !== sub || (k > 0 && /[A-Za-z0-9]/.test(end.charAt(k - 1)))) return null;
            var a = sg.r.chars[k],
              b = sg.r.chars[end.length - 1],
              x1 = Math.max(a.x1, b.x1),
              ink = null;
            // the letters' real ink, not their spacing: handwriting pokes out of its spacing, and a box drawn on that cuts through the letter
            if (sg.r.g)
              [].forEach.call(sg.r.g.querySelectorAll('path, polyline'), function (e) {
                var bb;
                try {
                  bb = e.getBBox();
                } catch (err) {
                  return;
                }
                var mid = bb.x + bb.width / 2;
                if (bb.width > 0 && mid >= a.x0 - 1 && mid <= x1 + 1)
                  ink = union(ink, { x: bb.x, y: bb.y, w: bb.width, h: bb.height });
              });
            return ink
              ? { x: ink.x - 2, y: ink.y - 2, w: ink.w + 4, h: ink.h + 4 }
              : { x: a.x0, y: sg.r.box.y, w: x1 - a.x0, h: sg.r.box.h };
          }
          return null;
        },
      };
    };

    // ---- teacher marks ----
    // How far a box may reach to each side of b before it meets the ink next to it, on the same line
    Board.prototype.clearance = function (b, pad) {
      var left = pad,
        right = pad,
        inks = this.ink.querySelectorAll ? this.ink.querySelectorAll('path') : [],
        GAP = 3,
        MIN = 2;
      for (var i = 0; i < inks.length; i++) {
        var e;
        try {
          e = inks[i].getBBox();
        } catch (x) {
          continue;
        }
        if (!e.width || e.y + e.height < b.y + b.h * 0.15 || e.y > b.y + b.h * 0.95) continue;
        var r = e.x + e.width;
        if (r <= b.x + 1 && b.x - r < pad + GAP) left = Math.min(left, Math.max(MIN, b.x - r - GAP));
        if (e.x >= b.x + b.w - 1 && e.x - (b.x + b.w) < pad + GAP)
          right = Math.min(right, Math.max(MIN, e.x - (b.x + b.w) - GAP));
      }
      return { left: left, right: right };
    };
    // ---- fitting a mark to the ink around it (move hunt 2026-11-13) ----
    // One routine for every mark that sits round, under, through or beside a thing (his ring, the laser's ring and underline, a strike, a
    // tick): the vision hunt over every move found rings through the "+" or ")" beside their thing and through their own digits, rings that
    // took in a neighbour, underlines lying on a table's rule, strikes reaching into the next factor and over the π before them, ticks on a
    // digit or on the picture's ray. All had one cause: the mark was laid out from its thing's box and a fixed pad, never tested against the
    // ink around it. Here every candidate shape is tested against the strokes on the board (the writing and the picture: the board's own
    // layers, not his marks), and the one that touches least is taken. Detectors: RING CUTS / RING FOREIGN / STRIKE OVER / TICK ON INK /
    // UNDERLINE ON RULE (tools/move_audit.js).
    // The strokes near a region, in board units: [{x, y, w, h, own}], own = centre inside `own` (the thing marked). A long slanted stroke (a
    // ray of the picture) is cut into short pieces along its length, so its box does not wall off the space around it.
    Board.prototype.inkNear = function (region, own) {
      var out = [],
        W;
      try {
        W = this.world.getCTM();
      } catch (e) {
        W = null;
      }
      if (!W) return out;
      var Wi = W.inverse(),
        R = { x: region.x - 40, y: region.y - 40, w: region.w + 80, h: region.h + 80 };
      var mapPt = function (m, x, y) {
        return [x * m.a + y * m.c + m.e, x * m.b + y * m.d + m.f];
      };
      var push = function (b) {
        if (b.x > R.x + R.w || b.x + b.w < R.x || b.y > R.y + R.h || b.y + b.h < R.y) return;
        var cx = b.x + b.w / 2,
          cy = b.y + b.h / 2;
        b.own = !!own && cx >= own.x - 1 && cx <= own.x + own.w + 1 && cy >= own.y - 1 && cy <= own.y + own.h + 1;
        out.push(b);
      };
      [this.under, this.notes, this.ink].forEach(function (layer) {
        if (!layer) return;
        var els = layer.querySelectorAll('path,line,polyline,polygon,ellipse,rect,circle');
        for (var i = 0; i < els.length; i++) {
          var e = els[i],
            r,
            m;
          if (e.closest('mask,clipPath,defs')) continue;
          try {
            r = e.getBBox();
            m = Wi.multiply(e.getCTM());
          } catch (x) {
            continue;
          }
          if (!(r.width || r.height)) continue;
          var cs = [
            mapPt(m, r.x, r.y),
            mapPt(m, r.x + r.width, r.y),
            mapPt(m, r.x, r.y + r.height),
            mapPt(m, r.x + r.width, r.y + r.height),
          ];
          var x0 = Math.min.apply(
              null,
              cs.map(function (q) {
                return q[0];
              }),
            ),
            y0 = Math.min.apply(
              null,
              cs.map(function (q) {
                return q[1];
              }),
            );
          var bw =
              Math.max.apply(
                null,
                cs.map(function (q) {
                  return q[0];
                }),
              ) - x0,
            bh =
              Math.max.apply(
                null,
                cs.map(function (q) {
                  return q[1];
                }),
              ) - y0;
          if (x0 > R.x + R.w || x0 + bw < R.x || y0 > R.y + R.h || y0 + bh < R.y) continue;
          if (Math.min(bw, bh) > 10 && Math.max(bw, bh) > 90 && e.getTotalLength) {
            // a long stroke that is not straight along an axis
            var L = 0;
            try {
              L = e.getTotalLength();
            } catch (x) {
              L = 0;
            }
            var n = Math.max(2, Math.min(40, Math.ceil(L / 12))),
              prev = null;
            for (var k = 0; k <= n; k++) {
              var q = e.getPointAtLength((L * k) / n),
                w = mapPt(m, q.x, q.y);
              if (prev)
                push({
                  x: Math.min(prev[0], w[0]) - 1.5,
                  y: Math.min(prev[1], w[1]) - 1.5,
                  w: Math.abs(w[0] - prev[0]) + 3,
                  h: Math.abs(w[1] - prev[1]) + 3,
                  stroke: true,
                });
              prev = w;
            }
            continue;
          }
          push({ x: x0, y: y0, w: bw, h: bh });
        }
      });
      return out;
    };
    function ptIn(x, y, g, m) {
      m = m || 0;
      return x >= g.x - m && x <= g.x + g.w + m && y >= g.y - m && y <= g.y + g.h + m;
    }
    // How badly an ellipse sits: strokes of other things its line crosses or it takes in, strokes of its own thing its line cuts
    function ringCost(e, ink) {
      var cost = 0;
      ink.forEach(function (g) {
        var hit = false,
          k;
        for (k = 0; k < 40 && !hit; k++) {
          var a = (k / 40) * 2 * Math.PI;
          if (ptIn(e.cx + e.rx * Math.cos(a), e.cy + e.ry * Math.sin(a), g, 2.5)) hit = true;
        }
        if (g.own) {
          if (hit) cost += 3;
          return;
        } // its line through its own thing: it is not enclosed
        var cx = g.x + g.w / 2,
          cy = g.y + g.h / 2,
          inside = ((cx - e.cx) * (cx - e.cx)) / (e.rx * e.rx) + ((cy - e.cy) * (cy - e.cy)) / (e.ry * e.ry) < 1;
        if (hit) cost += 2;
        else if (inside && !g.stroke) cost += 1; // through a neighbour; a neighbour taken in
      });
      return cost;
    }
    // The ring round box b: {cx, cy, rx, ry, cost}. Starting from the usual ring (rx0, ry0), the sizes and small shifts that touch least,
    // nearest the usual one on a tie. The snuggest is still clear of its own thing's ink by `min` units.
    Board.prototype.fitRing = function (b, rx0, ry0, o) {
      o = o || {};
      var ink = o.ink || this.inkNear({ x: b.x - rx0, y: b.y - ry0, w: b.w + 2 * rx0, h: b.h + 2 * ry0 }, b),
        cx = b.x + b.w / 2,
        cy = b.y + b.h / 2;
      var own =
        ink
          .filter(function (g) {
            return g.own;
          })
          .reduce(function (a, g) {
            return union(a, g);
          }, null) || b;
      var min = o.min == null ? 3 : o.min,
        rxMin = (own.w / 2) * 1.2 + min,
        ryMin = (own.h / 2) * 1.25 + min,
        best = null;
      [1, 0.85, 0.72, 0.6, 1.15].forEach(function (fx) {
        [1, 0.85, 0.72, 1.15].forEach(function (fy) {
          [
            [0, 0],
            [-3, 0],
            [3, 0],
            [0, -3],
            [0, 3],
          ].forEach(function (d) {
            var e = {
              cx: own.x + own.w / 2 + d[0],
              cy: own.y + own.h / 2 + d[1],
              rx: Math.max(rxMin, rx0 * fx),
              ry: Math.max(ryMin, ry0 * fy),
            };
            e.cost = ringCost(e, ink);
            e.d = Math.abs(1 - fx) + Math.abs(1 - fy) + (d[0] || d[1] ? 0.1 : 0);
            if (!best || e.cost < best.cost || (e.cost === best.cost && e.d < best.d)) best = e;
          });
        });
      });
      return best || { cx: cx, cy: cy, rx: rx0, ry: ry0, cost: 0 };
    };
    // The y of an underline under box b from x0 to x1: below the writing, never on a stroke lying along it (a table's rule, the next row's
    // top) and at least 4 units clear of one; null when there is no such room near (the caller rings instead)
    Board.prototype.fitUnder = function (b, y0, x0, x1, o) {
      var ink = (o && o.ink) || this.inkNear({ x: x0, y: b.y, w: x1 - x0, h: b.h + 40 }, b);
      var lineAt = function (y) {
        return ink.some(function (g) {
          return !g.own && g.x < x1 && g.x + g.w > x0 && y >= g.y - 4 && y <= g.y + g.h + 4;
        });
      };
      var ownBottom = ink
        .filter(function (g) {
          return g.own;
        })
        .reduce(function (m, g) {
          return Math.max(m, g.y + g.h);
        }, b.y + b.h);
      var tries = [0, -2, 2, -4, 4, 6, -6, 9, 12];
      for (var i = 0; i < tries.length; i++) {
        var y = y0 + tries[i];
        if (y > ownBottom + 2 && !lineAt(y)) return y;
      }
      return null;
    };

    Board.prototype.mark = function (kind, b, o) {
      o = o || {};
      var c = TONE[o.tone] || o.color || ACCENT,
        gen = this.gen,
        R = this.ropts({ seed: o.seed }),
        st = { color: c, size: o.size || 4.4 };
      var pad = o.pad == null ? 8 : o.pad,
        self = this,
        top = o.layer || this.over; // o.layer: a mark of his hand that fades (ADR 0046), never in the notes
      function rough(d) {
        return self.rough(d, Object.assign({ layer: top }, st));
      }
      switch (kind) {
        case 'underline': {
          // never on a rule or the row below (fitUnder); the same slight rise as before
          var uy = o.fit === false ? b.y + b.h + 5.5 : this.fitUnder(b, b.y + b.h + 5.5, b.x - 4, b.x + b.w + 6);
          if (uy == null) uy = b.y + b.h + 5.5;
          return rough(gen.line(b.x - 4, uy + 1.5, b.x + b.w + 6, uy - 1.5, R));
        }
        case 'double':
          return rough(gen.line(b.x - 4, b.y + b.h + 5, b.x + b.w + 4, b.y + b.h + 3, R)).concat(
            rough(gen.line(b.x, b.y + b.h + 13, b.x + b.w, b.y + b.h + 12, R)),
          );
        case 'strike': {
          // through its own strokes only: from just before its first stroke to just past its last, and short of a neighbour's stroke on the
          // line's way (a strike on a² began left of the π before it, and three strikes on ½ K ε₀ E² ran into one)
          var x0 = b.x - 6,
            x1 = b.x + b.w + 6,
            ya = b.y + b.h * 0.58,
            yb = b.y + b.h * 0.48;
          if (o.fit !== false) {
            var near = this.inkNear(b, b),
              mine = near
                .filter(function (g) {
                  return g.own;
                })
                .reduce(function (a, g) {
                  return union(a, g);
                }, null);
            if (mine) {
              x0 = Math.min(mine.x - 4, b.x);
              x1 = Math.max(mine.x + mine.w + 4, b.x + b.w);
            }
            near.forEach(function (g) {
              if (g.own || g.stroke || g.y > Math.max(ya, yb) + 2 || g.y + g.h < Math.min(ya, yb) - 2) return;
              if (g.x + g.w <= b.x + 1 && g.x + g.w > x0) x0 = g.x + g.w + 1.5;
              if (g.x >= b.x + b.w - 1 && g.x < x1) x1 = g.x - 1.5;
            });
          }
          return rough(gen.line(x0, ya, x1, yb, R));
        }
        case 'box': {
          // round the words, never through the writing beside them ("m: option A": the box's edge sat on the colon)
          var side = this.clearance(b, pad);
          return rough(gen.rectangle(b.x - side.left, b.y - pad, b.w + side.left + side.right, b.h + 2 * pad, R));
        }
        case 'circle':
          R.roughness = 1.2;
          // o.enclose: round a whole box, corners and all (an ellipse through a box's corners is √2 wider than the box), so a ring
          // round a group of strokes and labels never cuts through a label at its corner (Q81 review); otherwise the usual snug ring
          if (o.enclose)
            return rough(gen.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w * 1.414 + 2 * pad, b.h * 1.414 + 2 * pad, R));
          if (o.fit === false)
            return rough(gen.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w + 2 * pad + 18, b.h + 2 * pad + 12, R));
          // fitted to the ink round it (fitRing): never through its neighbour or its own thing, never taking a neighbour in
          var fe = this.fitRing(b, (b.w + 2 * pad + 18) / 2, (b.h + 2 * pad + 12) / 2);
          return rough(gen.ellipse(fe.cx, fe.cy, 2 * fe.rx, 2 * fe.ry, R));
        case 'highlight': {
          // one or two broad, flat passes of a highlighter, under the ink
          var hs = { color: HL, size: b.h * 0.78, flat: true },
            y0 = b.y + b.h * 0.55,
            r = rng((this.seed += 5));
          var pts = [
            [b.x - 6, y0 + 1],
            [b.x + b.w * 0.5, y0 + (r() - 0.5) * 3],
            [b.x + b.w + 6, y0 - 1],
          ];
          return this.inkFromPolylines([pts], hs, o.layer || this.under);
        }
        case 'cross': {
          var s = o.size2 || 18,
            cx = b.x + b.w / 2,
            cy = b.y + b.h / 2;
          return rough(gen.line(cx - s, cy - s, cx + s, cy + s, R)).concat(
            rough(gen.line(cx + s, cy - s, cx - s, cy + s, R)),
          );
        }
        case 'tick': {
          var t = o.size2 || 16,
            tx = b.x + b.w + 20,
            ty = b.y + b.h / 2;
          if (o.fit !== false) {
            // beside its thing where nothing is written or drawn (the hunt: ticks on a digit's minus, on the picture's ray, on a reaction
            // arrow): right, then left, above-right, below-right; the one that touches least
            var tk = this.inkNear(
              { x: b.x - 2 * t - 30, y: b.y - 2 * t, w: b.w + 4 * t + 60, h: b.h + 4 * t },
              b,
            ).filter(function (g) {
              return !g.own;
            });
            var tickBox = function (x, y) {
              return { x: x - t * 0.7 - 2, y: y - t * 0.9 - 2, w: t * 1.7 + 4, h: t * 1.55 + 4 };
            };
            var touch = function (bx) {
              return tk.filter(function (g) {
                return g.x < bx.x + bx.w && g.x + g.w > bx.x && g.y < bx.y + bx.h && g.y + g.h > bx.y;
              }).length;
            };
            var spots = [
                [tx, ty],
                [b.x - 20 - t, ty],
                [tx - 4, b.y - t * 0.4],
                [tx - 4, b.y + b.h + t * 0.6],
              ],
              bestT = null;
            spots.forEach(function (sp, i) {
              var n = touch(tickBox(sp[0], sp[1]));
              if (!bestT || n < bestT.n) bestT = { n: n, sp: sp };
            });
            tx = bestT.sp[0];
            ty = bestT.sp[1];
          }
          return this.inkFromPolylines(
            [
              [
                [tx - t * 0.7, ty],
                [tx - t * 0.15, ty + t * 0.65],
                [tx + t, ty - t * 0.9],
              ],
            ],
            st,
            top,
          );
        }
      }
      return [];
    };

    // ---- laser pointer: a glowing dot that draws a line under a thing, or a ring round it, and then fades ----
    // For pointing while explaining ("look here"): nothing stays on the board. laserIn() works in any
    // <svg> (the question panel uses it too), so the pointer looks the same everywhere.
    // The dot draws its own line (owner, 2026-11-12: "it should look like the laser is making the line"): at every frame the line is
    // the path from its start to exactly where the dot is, never ahead of it and never a line that fades in behind a trail afterwards.
    // Red, the owner's laser (ADR 0053 amendment): drawn as a light, a red glow round a hot core, so it reads on the dark board (a red
    // flat enough to reach 7:1 is the mistake's salmon) and never looks like the mistake's ink.
    function laserIn(svg, parent, b, clock, o, seed) {
      o = o || {};
      var ms = o.ms || 1300,
        defs = svg.querySelector('defs') || el('defs', {}, svg);
      if (!svg.__laserGlow) {
        // one glow per <svg>, with a page-unique id (see Board: UID)
        svg.__laserGlow = 'laserGlow' + nextUid();
        var f = el('filter', { id: svg.__laserGlow, x: '-100%', y: '-100%', width: '300%', height: '300%' }, defs);
        el('feGaussianBlur', { stdDeviation: o.blur || 5, result: 'b' }, f);
        var m = el('feMerge', {}, f);
        el('feMergeNode', { in: 'b' }, m);
        el('feMergeNode', { in: 'SourceGraphic' }, m);
      }
      var k = o.scale || 1,
        g = el('g', { filter: 'url(#' + svg.__laserGlow + ')', 'pointer-events': 'none', 'data-laser': '1' }, parent);
      // colours are set as style: an attribute can't read the page's CSS variable
      var paint = function (e, how, c) {
        e.style[how] = c;
        return e;
      };
      var cx = b.x + b.w / 2,
        cy = b.y + b.h / 2,
        rx = b.w / 2 + 16 * k,
        ry = Math.max(b.h / 2 + 12 * k, 18 * k),
        turns = o.turns || 1.15;
      if (o.ring) {
        cx = o.ring.cx;
        cy = o.ring.cy;
        rx = o.ring.rx;
        ry = o.ring.ry;
      } // fitted to the ink round it (Board.laser, fitRing)
      var path = function (q) {
        // a loose, hand-held loop that starts at the left and goes round once
        var a = Math.PI + q * turns * Math.PI * 2,
          wob = 1 + Math.sin(q * 17 + seed) * 0.04;
        return [cx + Math.cos(a) * rx * wob, cy + Math.sin(a) * ry * wob];
      };
      var steps = 120,
        width = 3.5,
        dash = null,
        upTo = null; // steps: points a whole path is drawn with
      if (o.underline) {
        // a hand-held stroke along the bottom of the thing, left to right
        var uy = o.uy != null ? o.uy : b.y + b.h + 9 * k; // o.uy: clear of a rule under it (Board.laser, fitUnder)
        path = function (q) {
          return [b.x - 8 * k + q * (b.w + 16 * k), uy + Math.sin(q * Math.PI * 3 + seed) * 1.6 * k];
        };
        steps = 48;
        width = 4;
      }
      if (o.trace && o.trace.length > 1) {
        // along a drawn path (a projectile's flight), start to end, as a finger follows it
        var tr = o.trace,
          cum = [0];
        // a point with a third value (1) starts a new piece with the pen lifted: the dot jumps there (no time, no line across the gap)
        for (var ti = 1; ti < tr.length; ti++)
          cum.push(cum[ti - 1] + (tr[ti][2] ? 0 : Math.hypot(tr[ti][0] - tr[ti - 1][0], tr[ti][1] - tr[ti - 1][1])));
        var total = cum[cum.length - 1] || 1;
        path = function (q) {
          var d = q * total,
            j = 1;
          while (j < cum.length - 1 && cum[j] < d) j++;
          var f = (d - cum[j - 1]) / (cum[j] - cum[j - 1] || 1);
          return [tr[j - 1][0] + (tr[j][0] - tr[j - 1][0]) * f, tr[j - 1][1] + (tr[j][1] - tr[j - 1][1]) * f];
        };
        upTo = function (q) {
          // the path's own corners up to the dot, then the dot: never a chord across a bend
          var d = q * total,
            out = [tr[0]];
          for (var u = 1; u < tr.length && cum[u] < d; u++) out.push(tr[u]);
          out.push(path(q));
          return out;
        };
        dash = 3 * k + ' ' + 9 * k;
        width = 3; // what it leaves: a dotted copy of the path, drawn as the dot goes
        ms = Math.max(ms, Math.min(4000, total * 4)); // about 250 px a second: slow enough to follow with the eye
      }
      upTo =
        upTo ||
        function (q) {
          var n = Math.max(1, Math.ceil(q * steps)),
            out = [];
          for (var i = 0; i <= n; i++) out.push(path((q * i) / n));
          return out;
        };
      var stroke = function (c, w, op) {
        return paint(
          el(
            'path',
            {
              d: '',
              fill: 'none',
              'stroke-width': w * k,
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
              'stroke-dasharray': dash,
              opacity: op,
            },
            g,
          ),
          'stroke',
          c,
        );
      };
      var rim = stroke(LASER_RED, width, 0.9),
        core = stroke(LASER_CORE, width * 0.42, 0.95); // the line the dot draws: red glow, hot core
      // a short glowing tail at the head (perfect-freehand, like the marker ink): only the dot's last few frames
      var shaped = typeof window.getStroke === 'function',
        tail = [];
      var trail = shaped ? paint(el('path', { d: '', stroke: 'none', opacity: 0.75 }, g), 'fill', LASER_RED) : null;
      var dot = paint(el('circle', { r: 7 * k }, g), 'fill', LASER_RED),
        hot = paint(el('circle', { r: 3 * k }, g), 'fill', LASER_CORE);
      var fmt = function (pts) {
        return pts
          .map(function (v, i) {
            return (i && !v[2] ? 'L' : 'M') + v[0].toFixed(1) + ' ' + v[1].toFixed(1);
          })
          .join(' ');
      }; // M at a lifted pen
      return clock
        .animate(ms, function (p) {
          var q = ease(p),
            pts = upTo(q),
            pt = pts[pts.length - 1],
            d = fmt(pts.length > 1 ? pts : [pt, pt]);
          rim.setAttribute('d', d);
          core.setAttribute('d', d);
          if (tail.length && Math.hypot(pt[0] - tail[tail.length - 1][0], pt[1] - tail[tail.length - 1][1]) > 40 * k)
            tail = []; // a jump: no glowing streak across it
          tail.push(pt);
          if (tail.length > 9) tail.shift();
          if (trail)
            trail.setAttribute(
              'd',
              tail.length > 1
                ? outlinePath(
                    window.getStroke(tail, {
                      size: 9 * k,
                      thinning: 0.7,
                      smoothing: 0.6,
                      streamline: 0.35,
                      simulatePressure: false,
                      start: { taper: true, cap: true },
                      end: { taper: 0, cap: true },
                    }),
                  )
                : '',
            );
          dot.setAttribute('cx', pt[0].toFixed(1));
          dot.setAttribute('cy', pt[1].toFixed(1));
          hot.setAttribute('cx', pt[0].toFixed(1));
          hot.setAttribute('cy', pt[1].toFixed(1));
        })
        .then(function () {
          if (trail) trail.setAttribute('d', ''); // resting: the dot on the end of its line, no tail
          // never resting on writing (owner 2026-11-13, Q77: the dot sat on "K₂" with no job, hiding it): where the caller says the end of
          // the line is on ink (o.free, js/lesson5.js P.laserBox), the dot goes off at once and the line it drew stays for the hold
          var end = upTo(1),
            ep = end[end.length - 1];
          if (o.free && !o.free(ep))
            clock.animate(200, function (p) {
              var a = (1 - p).toFixed(3);
              dot.setAttribute('opacity', a);
              hot.setAttribute('opacity', a);
            });
          return clock.wait(o.hold == null ? 1100 : o.hold); // hold: dot resting on the line
        })
        .then(function () {
          if (!o.until) return;
          // and for as long as the caller says (a promise): on the question, until he has read what it points at. The line stays; the dot
          // goes off it, so a passage underlined piece by piece has one laser dot, the one drawing, not a dot left at each piece's end
          clock.animate(220, function (p) {
            var a = (1 - p).toFixed(3);
            dot.setAttribute('opacity', a);
            hot.setAttribute('opacity', a);
          });
          return o.until;
        })
        .then(function () {
          return clock.animate(o.fade || 700, function (p) {
            g.setAttribute('opacity', (1 - p).toFixed(3));
          });
        })
        .then(function () {
          g.remove();
        });
    }
    Board.prototype.laser = function (b, o) {
      o = Object.assign({}, o || {});
      // the laser's ring and underline are fitted to the ink round them as his marks are (Board.fitRing / fitUnder, move hunt 2026-11-13)
      var k = o.scale || 1;
      if (b && !o.trace && o.fit !== false) {
        if (o.underline) {
          var uy = this.fitUnder(b, b.y + b.h + 9 * k, b.x - 8 * k, b.x + b.w + 8 * k);
          if (uy != null) o.uy = uy;
        } else o.ring = this.fitRing(b, b.w / 2 + 16 * k, Math.max(b.h / 2 + 12 * k, 18 * k));
      }
      // one laser at a time: an older one still resting or fading goes now (the hunt: a ring of the last move still lit, or its dot, under
      // the next move's dot: two pointers)
      var ck = this.clock;
      [].forEach.call(this.toolLayer.querySelectorAll('[data-laser]'), function (old) {
        if (old.__retired) return;
        old.__retired = 1;
        var o0 = +(old.getAttribute('opacity') || 1);
        ck.animate(180, function (p) {
          old.setAttribute('opacity', (o0 * (1 - p)).toFixed(3));
        }).then(function () {
          old.remove();
        });
      });
      // a trace's dotted copy of its path is gone soon after the dot arrives: left for the whole hold it read as a drawn dashed line on the
      // picture (an extra normal, an axis); the hunt's rule: nothing of a laser trace a second after it ends
      if (o.trace) {
        o.hold = Math.min(o.hold == null ? 1100 : o.hold, 300);
        o.fade = Math.min(o.fade || 700, 450);
      }
      return laserIn(this.svg, this.toolLayer, b, this.clock, o, (this.seed += 9));
    };

    // ---- his hand's own ink (ADR 0046): rough work, arrows, marks and helper lines that fade once their moment is over ----
    // In the tool layer, like the laser: above the board, never wiped with it, never on a notes page, gone by itself.
    // His hand's colour is a role (ADR 0053): it was laser red, the colour of a mistake, so a ring round a right line read as a correction.
    // WB.LASER is the old name of this ink (rings, rough work, arrows, helper lines: lesson5.js, hand-moves.js), kept so they need no edit;
    // the laser pointer itself (laserIn) is red again and has its own role, LASER_RED (ADR 0053 amendment, owner 2026-11-12).
    var LASER = HAND;
    Board.prototype.handGroup = function () {
      if (!this._handGlow) {
        var f = el(
          'filter',
          { id: this.uid + 'handGlow', x: '-30%', y: '-30%', width: '160%', height: '160%' },
          this.defs,
        );
        el('feGaussianBlur', { stdDeviation: 2.4, result: 'b' }, f);
        var m = el('feMerge', {}, f);
        el('feMergeNode', { in: 'b' }, m);
        el('feMergeNode', { in: 'SourceGraphic' }, m);
        this._handGlow = true;
      }
      return el(
        'g',
        { filter: 'url(#' + this.uid + 'handGlow)', 'pointer-events': 'none', 'data-hand': '1' },
        this.toolLayer,
      );
    };
    Board.prototype.fadeOut = function (g, ms) {
      return this.clock
        .animate(ms || 600, function (p) {
          g.setAttribute('opacity', (1 - p).toFixed(3));
        })
        .then(function () {
          if (g.parentNode) g.parentNode.removeChild(g);
        });
    };

    // ---- a help card: an index card pinned under the lesson for "stuck on this step?" explanations ----
    // Paper, not ink, with a printed strip on top, so it reads as an aside rather than part of the solution.
    // `lead`: room between the tag strip and the title for something the caller puts there (the line the card explains, P.detour's helpPin)
    Board.prototype.card = function (x, y, w, h, tag, title, lead) {
      lead = lead > 0 ? lead : 0;
      var g = el('g', { opacity: 0 }, this.notes);
      var r = el('rect', { x: x, y: y, width: w, height: h, rx: 16 }, g);
      r.style.fill = 'var(--wb-card, #fff)';
      r.style.stroke = 'var(--wb-accent, #e2570c)';
      r.style.strokeOpacity = 0.5;
      r.setAttribute('stroke-width', 2);
      var s = el(
        'path',
        {
          d:
            'M' +
            x +
            ' ' +
            (y + 44) +
            'V' +
            (y + 16) +
            'Q' +
            x +
            ' ' +
            y +
            ' ' +
            (x + 16) +
            ' ' +
            y +
            'H' +
            (x + w - 16) +
            'Q' +
            (x + w) +
            ' ' +
            y +
            ' ' +
            (x + w) +
            ' ' +
            (y + 16) +
            'V' +
            (y + 44) +
            'Z',
        },
        g,
      );
      s.style.fill = 'var(--wb-accent, #e2570c)';
      s.style.fillOpacity = 0.14;
      var tg = el('text', { x: x + 22, y: y + 29 }, g);
      tg.textContent = tag;
      tg.style.cssText =
        'font: 700 17px "QIS Inter", system-ui, sans-serif; letter-spacing: 1.6px; text-transform: uppercase; fill: var(--wb-accent, #e2570c)';
      var t = this.line(title, x + 22, y + 92 + lead, { size: 32, color: ACCENT, layer: g }); // line, not text: titles can hold $CH_3$
      var self = this;
      return {
        g: g,
        title: t,
        box: { x: x, y: y, w: w, h: h },
        show: function () {
          return self.clock
            .animate(380, function (p) {
              var e = ease(p);
              g.setAttribute('opacity', e.toFixed(3));
              g.setAttribute('transform', 'translate(0,' + (16 * (1 - e)).toFixed(1) + ')');
            })
            .then(function () {
              return self.draw(t.paths, 800);
            });
        },
      };
    };

    // ---- spotlight: soften everything on the board except a few boxes ("look here, the rest can wait") ----
    // spot([box, box], {dim, pad, ms, owner}) shows it, spot(null) lifts it.
    // The IRIS (owner, 2026-11-13, Q81 rh6: "from the whole board make the spotlight smaller and smaller little by little as a transition, the
    // outer part dimming as it shrinks, and finally spotlight the intended part"): the lit region starts as the whole view and closes onto
    // its boxes in Board.IRIS_MS; lifting it is the same motion opened back out. A spot already up moves from where it is lit to the new
    // boxes. Why an iris: a dim that fades in everywhere at once says "something changed" but not where; a closing light leads the eye from
    // wherever it was to the one place, the way a hand sweeps a pointer in.
    //
    // How it LOOKS (owner, 2026-11-13: "when the spotlight shrinks and opens it is not visible", then of a pool with a rim: "does not look that
    // good ... make it look good with NO BORDERS"). A stage light, not a card: nothing in it has an edge or a stroke.
    //  - the DIM outside: a veil of --wb-spot-dim, a colour of its own. The old dim was the dark board's own colour (rgba(21,24,31,.8) on
    //    #15181f), so it could only fade ink: over empty board nothing changed (Q79: ink dipped 24% for one frame, the rest never moved). On a
    //    dark board the veil is a cooler near-black (the surface drops a few L*), on a light one a slate veil (the paper greys, ink softens);
    //  - the LIGHT inside: --wb-spot-glow on the board's surface UNDER the ink (a group before the board's layers, so ink keeps its colour and
    //    only the board beneath it brightens), brightest at the middle of each lit box and falling off toward its edge: a pool of light, which a
    //    near-black board can show where a darker dim cannot (it is only 21-31 levels above black). It concentrates as the iris closes: the
    //    same light on a smaller area gets brighter (sqrt of the area's ratio), so the student sees light gather onto the thing;
    //  - the EDGE: no line. Each lit box is a rounded shape (a stadium for a line, a soft square for a picture) whose dim fades in over a
    //    feather FEATHER_N steps wide, outward from the padded box (never over its ink), the steps' greys on a smoothstep: no visible banding;
    //  - its TIME: geometry on an ease-in-out cubic; the veil comes early (ease-out over the first 55%), so the dark is seen closing in from
    //    the edges while the light is still travelling; opening is the same played backwards (the veil goes last).
    // Cheap: two masks of nested rounded rects (a white field and per box FEATHER_N + 1 rects whose greys make the soft edge) and one rect per
    // box of a radial gradient, their attributes set on the board's own clock (pause holds it, speed scales it, a help card's clock runs a
    // card's spot); no blur filter is recomputed per frame. Instant (no iris) with reduced motion, `ms: 0`, or on a paused clock.
    //
    // WHERE it lights (owner, 2026-11-13: "it points to the old diagram position"): a box is in board coordinates where the thing is DRAWN, but
    // a picture may be SEEN elsewhere: a live copy beside the working (js/lesson5.js P.pinG: `g.l5-pin`, with its own transform, the home cut
    // out of the board) or a phone's band above the working (P.bandG, an svg of its own). The old iris closed onto the home (off screen above,
    // or an empty hole) and only a dim inside the copy's clip followed the picture, so whatever was drawn for the light outside the copy (the
    // feather, a pool, a rim) went to the old place. Now every lit box goes through `spotSeen`: a box on a picture that a shown copy carries is
    // mapped by that copy's own transform (read from its attributes every frame), and the home is dropped while the board's world has it cut
    // out. The light and veil are drawn ABOVE the copy in the board's coordinates, so one light covers the board and the copy alike, and they
    // FOLLOW: while a spot is up a ticker maps its boxes again each frame (a copy gliding in, a picture brought home, the student's own
    // scroll swapping copy and home, a box that grows: the boxes are read live, not copied). A copy in ANOTHER svg (the band) gets a mirror
    // in its own coordinates (the home's), which is where its picture is drawn.
    // What a detector reads (tools/visual_faults.js SPOT): the dim rect's data-spot = the boxes asked for, data-owner, data-state
    // (closing | on | opening | off); the mask's black rects (`#000`) are the lit cores where they are SEEN (`_spot.seen`, `_spot.v` = 2).
    var FEATHER_N = 9;
    Board.IRIS_MS = 700;
    function irisEase(t) {
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    }
    function smooth(x) {
      x = clamp(x, 0, 1);
      return x * x * (3 - 2 * x);
    }
    // A lit box's shape: its corner radius (a line is a stadium, a big box a soft square) and its feather (wider for a bigger box, so a
    // picture's edge is as soft to the eye as a line's)
    function irisShape(b) {
      var m = Math.max(1, Math.min(b.w, b.h));
      return { r: Math.min(m / 2, 16 + m * 0.34), f: clamp(22 + m * 0.3, 30, 90) };
    }
    var SVGNS = 'http://www.w3.org/2000/svg';
    // A mask whose field is `field` and whose holes are painted by paintHoles
    function irisMask(defs, id, light) {
      var m = el(
        'mask',
        { id: id, maskUnits: 'userSpaceOnUse', x: -20000, y: -20000, width: 60000, height: 60000 },
        defs,
      );
      return {
        m: m,
        field: el('rect', { x: -20000, y: -20000, width: 60000, height: 60000, fill: light ? '#000' : '#fff' }, m),
        holes: el('g', {}, m),
        n: -1,
      };
    }
    // The holes of mask M for boxes bs: per box FEATHER_N + 1 nested rounded rects, outermost first. Painted band by band across all boxes
    // (every box's outer step, then every box's next…), so where two lit boxes meet the inner (more lit) steps of one are never painted over by
    // the outer steps of the other: the union of the lights, not a seam. light: the inverse (the glow's mask: lit inside, dark outside).
    function paintHoles(M, bs, light) {
      var N = FEATHER_N + 1,
        want = bs.length * N,
        kids = M.holes.childNodes;
      if (M.n !== bs.length) {
        while (kids.length > want) M.holes.removeChild(M.holes.lastChild);
        while (kids.length < want) el('rect', {}, M.holes);
        for (var i = 0; i < want; i++) {
          var k = Math.floor(i / Math.max(1, bs.length)),
            v = k >= FEATHER_N ? 0 : smooth(1 - (k + 0.5) / FEATHER_N),
            g = Math.round(255 * (light ? 1 - v : v));
          var hh = ('0' + g.toString(16)).slice(-2),
            hex = g === 0 ? '#000' : '#' + hh + hh + hh;
          kids[i].setAttribute('fill', hex);
          if (k >= FEATHER_N && !light) kids[i].setAttribute('data-lit', '1');
          else kids[i].removeAttribute('data-lit');
        }
        M.n = bs.length;
      }
      bs.forEach(function (b, n) {
        var s = irisShape(b);
        for (var k = 0; k < N; k++) {
          var e = kids[k * bs.length + n],
            d = s.f * (1 - k / FEATHER_N);
          e.setAttribute('x', (b.x - d).toFixed(1));
          e.setAttribute('y', (b.y - d).toFixed(1));
          e.setAttribute('width', Math.max(0, b.w + 2 * d).toFixed(1));
          e.setAttribute('height', Math.max(0, b.h + 2 * d).toFixed(1));
          e.setAttribute('rx', (s.r + d).toFixed(1));
        }
      });
    }
    // The pools of light, one rect a box over its feathered extent, filled with the radial gradient (masked by the light mask, so it ends soft)
    // The rect is 1.3x the feathered box about its centre and the gradient (an ellipse inscribed in it) is nothing at its rim and beyond, so a
    // pool never ends on a straight edge, even where two pools overlap (a pool that ended at its rect showed a hard seam inside its neighbour)
    function paintGlow(g, bs, grad) {
      while (g.childNodes.length > bs.length) g.removeChild(g.lastChild);
      while (g.childNodes.length < bs.length) el('rect', { fill: 'url(#' + grad + ')' }, g);
      bs.forEach(function (b, n) {
        var e = g.childNodes[n],
          f = irisShape(b).f,
          hw = (b.w / 2 + f) * 1.3,
          hh = (b.h / 2 + f) * 1.3,
          cx = b.x + b.w / 2,
          cy = b.y + b.h / 2;
        e.setAttribute('x', (cx - hw).toFixed(1));
        e.setAttribute('y', (cy - hh).toFixed(1));
        e.setAttribute('width', Math.max(0, 2 * hw).toFixed(1));
        e.setAttribute('height', Math.max(0, 2 * hh).toFixed(1));
      });
    }
    // The spotlight's parts, made once: the veil (above the board and any copy of it, below his hand's layer), the light (below the board's
    // layers), their masks, and the gradient. Returns the veil's id (old callers used it).
    Board.prototype.spotId = function () {
      if (!this._spot) {
        var u = this.uid,
          grad = el('radialGradient', { id: u + 'wbSpotGrad', cx: 0.5, cy: 0.5, r: 0.5 }, this.defs);
        // the pool's fall-off: even over most of it (a lit area, not a hot spot), then down to nothing at the rim of its ellipse
        [
          [0, 1],
          [0.5, 0.9],
          [0.78, 0.55],
          [1, 0],
        ].forEach(function (s) {
          var st = el('stop', { offset: s[0] }, grad);
          st.style.stopColor = 'var(--wb-spot-glow, transparent)';
          st.style.stopOpacity = s[1];
        });
        var dimM = irisMask(this.defs, u + 'wbSpot'),
          lightM = irisMask(this.defs, u + 'wbSpotLight', true);
        var top = el('g', {
          'pointer-events': 'none',
          'data-nb': 'skip',
          'aria-hidden': 'true',
          class: 'wb-spot-layer',
        });
        var dim = el(
          'rect',
          {
            id: u + 'wbSpotDim',
            x: -20000,
            y: -20000,
            width: 60000,
            height: 60000,
            mask: 'url(#' + dimM.m.id + ')',
            'data-state': 'off',
            class: 'wb-spot',
          },
          top,
        );
        dim.style.fill = 'var(--wb-spot-dim, var(--wb-dim, rgba(18,22,30,.72)))';
        dim.style.opacity = 0;
        var glow = el('g', {
          'pointer-events': 'none',
          'data-nb': 'skip',
          'aria-hidden': 'true',
          mask: 'url(#' + lightM.m.id + ')',
          class: 'wb-spot-glow',
        });
        glow.style.opacity = 0;
        this.svg.insertBefore(glow, this.world);
        this.svg.insertBefore(top, this.toolLayer);
        this._spot = {
          v: 2,
          dim: dim,
          holes: dimM.holes,
          top: top,
          glow: glow,
          grad: grad.id,
          dimM: dimM,
          lightM: lightM,
          home: null,
          k: 0,
          want: [],
          pad: 16,
          seen: [],
          lit: [],
          litHome: [],
          op: 0,
          peak: 1,
          glowK: 0,
          mirrors: [],
          wins: [],
          tick: null,
          key: '',
        };
      }
      return this._spot.dim.id;
    };
    // A live copy of the board's layers somewhere else (js/lesson5.js P.pinG: the picture beside the working; P.bandG: a phone's band). The
    // copy is registered as a WINDOW: a box on the picture it carries is lit where the copy shows it (spotSeen). A copy inside this board's
    // own svg needs nothing more (the veil and light are drawn above it, in board coordinates); one in another svg (the band) gets a mirror:
    // its own veil and light, in that svg's coordinates (the picture's home), painted with the board's. Returns the mirror's veil (or a
    // detached rect for a copy here: the caller keeps the old contract).
    Board.prototype.spotMirror = function (parent) {
      this.spotId();
      var S = this._spot,
        svg = parent.ownerSVGElement || parent,
        same = svg === this.svg;
      S.wins.push({ el: parent, svg: svg, same: same });
      if (same) return document.createElementNS(SVGNS, 'rect');
      if (!S.home) {
        S.home = {
          dimM: irisMask(this.defs, this.uid + 'wbSpotH'),
          lightM: irisMask(this.defs, this.uid + 'wbSpotHL', true),
        };
      }
      var glow = document.createElementNS(SVGNS, 'g');
      glow.setAttribute('mask', 'url(#' + S.home.lightM.m.id + ')');
      glow.setAttribute('pointer-events', 'none');
      glow.style.opacity = S.glowK;
      parent.insertBefore(glow, parent.firstChild); // under the copy's layers, as the board's light is under its own
      var m = el(
        'rect',
        {
          x: -20000,
          y: -20000,
          width: 60000,
          height: 60000,
          mask: 'url(#' + S.home.dimM.m.id + ')',
          'pointer-events': 'none',
        },
        parent,
      );
      m.style.fill = 'var(--wb-spot-dim, var(--wb-dim, rgba(18,22,30,.72)))';
      m.style.opacity = S.op;
      S.mirrors.push({ dim: m, glow: glow, win: S.wins[S.wins.length - 1] });
      return m;
    };
    // Is a window on screen now, and what does it carry (its clip, in board coordinates of the home)?
    Board.prototype._winOn = function (w) {
      if (!w.el.isConnected) return false;
      if (!w.same) return getComputedStyle(w.svg).visibility === 'visible';
      for (var n = w.el; n && n !== this.svg; n = n.parentNode)
        if (
          n.getAttribute &&
          (n.getAttribute('display') === 'none' ||
            +(n.getAttribute('opacity') == null ? 1 : n.getAttribute('opacity')) < 0.02)
        )
          return false;
      return true;
    };
    Board.prototype._winSrc = function (w) {
      var c = /url\(#([^)]+)\)/.exec(w.el.getAttribute('clip-path') || ''),
        cp = c && document.getElementById(c[1]),
        r = cp && cp.querySelector('rect');
      return r
        ? {
            x: +r.getAttribute('x'),
            y: +r.getAttribute('y'),
            w: +r.getAttribute('width'),
            h: +r.getAttribute('height'),
          }
        : null;
    };
    // A window's map from its copy's coordinates to this board's (a copy here: its transforms, read from attributes, so no layout; another
    // svg: through the screen)
    Board.prototype._winMat = function (w) {
      if (w.same) {
        var m = this.svg.createSVGMatrix();
        for (var n = w.el; n && n !== this.svg; n = n.parentNode)
          if (n.transform && n.transform.baseVal && n.transform.baseVal.numberOfItems)
            m = n.transform.baseVal.consolidate().matrix.multiply(m);
        return m;
      }
      var a = w.svg.getScreenCTM(),
        b = this.svg.getScreenCTM();
      return a && b ? b.inverse().multiply(a) : null;
    };
    // Where the student SEES box b (board coordinates of where it is drawn): on every shown copy that carries it, mapped there; and at home
    // unless the board's world has its home cut out while a copy shows it (P.pinShow, P.bandShow: one picture on screen)
    Board.prototype.spotSeen = function (b) {
      var S = this._spot,
        out = [],
        cut = !!this.world.getAttribute('clip-path'),
        self = this,
        gone = false;
      (S ? S.wins : []).forEach(function (w) {
        if (!self._winOn(w)) return;
        var src = self._winSrc(w);
        if (!src) return;
        var ix =
          Math.max(0, Math.min(b.x + b.w, src.x + src.w) - Math.max(b.x, src.x)) *
          Math.max(0, Math.min(b.y + b.h, src.y + src.h) - Math.max(b.y, src.y));
        if (ix < 0.6 * Math.max(1, b.w * b.h)) return; // (a box mostly outside what the copy carries: the asked line, their card)
        var m = self._winMat(w);
        if (!m) return;
        var xs = [],
          ys = [];
        [
          [b.x, b.y],
          [b.x + b.w, b.y],
          [b.x, b.y + b.h],
          [b.x + b.w, b.y + b.h],
        ].forEach(function (q) {
          xs.push(m.a * q[0] + m.c * q[1] + m.e);
          ys.push(m.b * q[0] + m.d * q[1] + m.f);
        });
        var x0 = Math.min.apply(null, xs),
          y0 = Math.min.apply(null, ys);
        out.push({ x: x0, y: y0, w: Math.max.apply(null, xs) - x0, h: Math.max.apply(null, ys) - y0 });
        if (cut) gone = true;
      });
      if (!gone) out.unshift(b);
      return out;
    };
    Board.prototype.spot = function (boxes, o) {
      o = o || {};
      this.spotId();
      var S = this._spot,
        self = this,
        k = ++S.k,
        list = (boxes || []).filter(Boolean),
        pad = o.pad == null ? 16 : o.pad;
      var V = this.view,
        wide = { x: V.x - V.w * 0.12, y: V.y - V.h * 0.12, w: V.w * 1.24, h: V.h * 1.24 }; // the whole view, its feather off screen
      var lerp = function (a, b, e) {
        return {
          x: a.x + (b.x - a.x) * e,
          y: a.y + (b.y - a.y) * e,
          w: a.w + (b.w - a.w) * e,
          h: a.h + (b.h - a.h) * e,
        };
      };
      var area = function (bs) {
        return bs.reduce(function (s, b) {
          return s + Math.max(1, b.w) * Math.max(1, b.h);
        }, 0);
      };
      // the boxes asked for, read LIVE (the objects themselves: a card that grows, a picture that grows), padded; and where each is seen
      var padded = function () {
        return S.want.map(function (b) {
          return { x: b.x - S.pad, y: b.y - S.pad, w: b.w + 2 * S.pad, h: b.h + 2 * S.pad };
        });
      };
      var seenOf = function (bs) {
        var out = [];
        bs.forEach(function (b) {
          out.push.apply(out, self.spotSeen(b));
        });
        return out;
      };
      var homeWide = function () {
        // the whole of what the band shows (its copy's clip), as `wide` is for the board
        var u = null;
        S.wins.forEach(function (w) {
          var s = !w.same && self._winSrc(w);
          if (s) u = u ? union(u, s) : s;
        });
        return u ? { x: u.x - u.w * 0.12, y: u.y - u.h * 0.12, w: u.w * 1.24, h: u.h * 1.24 } : wide;
      };
      var nearest = function (from, b) {
        // where a new box's light comes from: the lit box nearest it, else the whole view
        return from.reduce(function (m, q) {
          var d = Math.abs(q.x + q.w / 2 - b.x - b.w / 2) + Math.abs(q.y + q.h / 2 - b.y - b.h / 2);
          return !m || d < m.d ? { d: d, q: q } : m;
        }, null);
      };
      // paint: the veil at op, the light at op's share of its peak times how concentrated it is (the target's area over the lit area now)
      var paint = function (seen, home, op, conc) {
        paintHoles(S.dimM, seen, false);
        paintHoles(S.lightM, seen, true);
        paintGlow(S.glow, seen, S.grad);
        S.seen = seen;
        S.lit = seen;
        S.litHome = home;
        S.op = op;
        S.glowK = S.peak > 0 ? clamp(op / S.peak, 0, 1) * clamp(conc == null ? 1 : conc, 0.5, 1) : 0;
        S.dim.style.opacity = op.toFixed(3);
        S.glow.style.opacity = S.glowK.toFixed(3);
        S.mirrors = S.mirrors.filter(function (q) {
          return q.dim.isConnected;
        });
        if (S.home && S.mirrors.length) {
          paintHoles(S.home.dimM, home, false);
          paintHoles(S.home.lightM, home, true);
          S.mirrors.forEach(function (q) {
            paintGlow(q.glow, home, S.grad);
            q.dim.style.opacity = op.toFixed(3);
            q.glow.style.opacity = S.glowK.toFixed(3);
          });
        }
      };
      // keeps the veil above any copy of the board in this svg and below his hand's layer, the light under the board's layers
      var order = function () {
        var sv = self.svg;
        S.wins.forEach(function (w) {
          if (!w.same) return;
          var r = w.el;
          while (r.parentNode && r.parentNode !== sv) r = r.parentNode;
          if (r.parentNode === sv && r.compareDocumentPosition(S.top) & 2) sv.insertBefore(r, S.top);
        });
        if (S.top.nextSibling !== self.toolLayer) sv.insertBefore(S.top, self.toolLayer);
        if (S.glow.nextSibling !== self.world) sv.insertBefore(S.glow, self.world);
      };
      // while a spot is up, its boxes are mapped again every frame: the light follows a copy that glides, a picture sent home, a box that grows
      var follow = function () {
        if (S.tick) return;
        S.tick = function () {
          if (S.dim.getAttribute('data-state') !== 'on' || !S.want.length) return;
          var pd = padded(),
            seen = seenOf(pd),
            key = seen
              .concat(pd)
              .map(function (b) {
                return [b.x, b.y, b.w, b.h].map(Math.round).join(',');
              })
              .join(';');
          if (key === S.key) return;
          S.key = key;
          order();
          paint(seen, pd, S.op, 1);
        };
        self.clock.tickers.push(S.tick);
      };
      var unfollow = function () {
        if (S.tick) {
          self.clock.off(S.tick);
          S.tick = null;
        }
      };
      var ms = o.ms != null ? o.ms : Board.IRIS_MS;
      if (reduceMotion || !this.clock || this.clock.stopped || this.clock.paused) ms = 0; // a held clock (paused, a step replayed while paused) would hold the iris half-closed
      if (!list.length) {
        // lift: the iris opens back out to the whole view, the veil going last
        if (S.dim.getAttribute('data-state') === 'off') return Promise.resolve();
        unfollow();
        var from = S.lit.length ? S.lit : [wide],
          fromH = S.litHome.length ? S.litHome : [homeWide()],
          op0 = S.op,
          hw = homeWide(),
          a0 = area(from);
        S.want = [];
        S.dim.setAttribute('data-state', ms ? 'opening' : 'off');
        S.dim.removeAttribute('data-spot');
        S.dim.removeAttribute('data-owner');
        var off = function () {
          if (S.k !== k) return;
          paint([], [], 0, 0);
          S.key = '';
          S.dim.setAttribute('data-state', 'off');
        };
        if (!ms) {
          off();
          return Promise.resolve();
        }
        return this.clock.animate(ms, function (t) {
          if (S.k !== k) return;
          var e = irisEase(t),
            now = from.map(function (b) {
              return lerp(b, wide, e);
            });
          paint(
            now,
            fromH.map(function (b) {
              return lerp(b, hw, e);
            }),
            op0 * (1 - smooth(Math.max(0, (t - 0.45) / 0.55))),
            Math.sqrt(a0 / area(now)),
          );
          if (t >= 1) off();
        });
      }
      this.spotId();
      order();
      S.want = list;
      S.pad = pad;
      var dimTo = o.dim == null ? 1 : o.dim,
        opFrom = S.op,
        up = S.lit.length && S.op >= 0.02;
      S.peak = dimTo || 1;
      var startOf = function (targets, lit, w) {
        return targets.map(function (b) {
          return up && lit.length ? nearest(lit, b).q : w;
        });
      };
      var pd0 = padded(),
        seen0 = seenOf(pd0),
        start = startOf(seen0, S.lit, wide),
        startH = startOf(pd0, S.litHome, homeWide());
      S.dim.setAttribute(
        'data-spot',
        list
          .map(function (b) {
            return [b.x, b.y, b.w, b.h].map(Math.round).join(',');
          })
          .join(';'),
      );
      S.dim.setAttribute('data-owner', o.owner || '');
      S.dim.setAttribute('data-state', ms ? 'closing' : 'on');
      S.key = '';
      if (!ms) {
        paint(seen0, pd0, dimTo, 1);
        follow();
        return Promise.resolve();
      }
      unfollow();
      return this.clock.animate(ms, function (t) {
        if (S.k !== k) return;
        // the targets now (they may move while it closes: a copy gliding in); a target that appeared or went away re-picks its start
        var pd = padded(),
          seen = seenOf(pd);
        if (seen.length !== start.length)
          start = seen.map(function (b) {
            return S.lit.length ? nearest(S.lit, b).q : wide;
          });
        var e = irisEase(t),
          now = seen.map(function (b, n) {
            return lerp(start[n], b, e);
          });
        var opE = up ? opFrom + (dimTo - opFrom) * e : dimTo * (1 - Math.pow(1 - Math.min(1, t / 0.55), 3));
        paint(
          now,
          pd.map(function (b, n) {
            return lerp(startH[n] || homeWide(), b, e);
          }),
          opE,
          Math.sqrt(area(seen) / area(now)),
        );
        if (t >= 1) {
          S.dim.setAttribute('data-state', 'on');
          follow();
        }
      });
    };

    // ---- a sticky note stuck on the board (not drawn: it's paper) ----
    Board.prototype.note = function (x, y, w, h, angle) {
      var g = el(
        'g',
        { transform: 'translate(' + x + ',' + y + ') rotate(' + (angle || 0) + ')', opacity: 0 },
        this.notes,
      );
      // The student's card (owner, 2026-11-12: the yellow sticker pulled the eye and looked cheap on the dark board). Every part's colour is a
      // token (css/lesson5.css --wb-note-*, made from the board's roles), so a palette reaches it and a token of `transparent` leaves a part out:
      // a soft shadow under it, the card in the board's own tone with a hairline, an edge rule down its left that takes the verdict's role at the
      // reveal (`verdict`), and a strip of tape. No tilt: the ✗ and the ring beside their answer are placed in board units, square to the card.
      // the card is the group's first child (the player reads its size there); its shadow is a filter token
      var card = el('rect', { x: 0, y: 0, width: w, height: h, rx: 12 }, g);
      var rule = el('rect', { x: 11, y: 14, width: 5, height: Math.max(0, h - 28), rx: 2.5 }, g);
      var tape = el(
        'rect',
        { x: w / 2 - 38, y: -9, width: 76, height: 20, rx: 2, transform: 'rotate(-3 ' + w / 2 + ' 1)' },
        g,
      );
      card.style.fill = 'var(--wb-note, #fbf1c7)';
      card.style.stroke = 'var(--wb-note-edge, none)';
      card.style.strokeWidth = '1.5px';
      card.style.filter = 'var(--wb-note-lift, none)';
      rule.style.fill = 'var(--wb-note-rule, transparent)';
      rule.style.transition = 'fill .5s ease';
      tape.style.fill = 'var(--wb-note-tape, transparent)';
      var self = this;
      return {
        g: g,
        layer: g,
        card: card,
        size: function (cw, ch) {
          // the card grows to what it holds (P.note, settleNote): its rule and tape follow
          card.setAttribute('width', cw);
          card.setAttribute('height', ch);
          rule.setAttribute('height', Math.max(0, ch - 28));
          tape.setAttribute('x', cw / 2 - 38);
          tape.setAttribute('transform', 'rotate(-3 ' + cw / 2 + ' 1)');
        },
        // 'right' | 'wrong': the edge says how it went; null (a step back before the reveal) puts the quiet edge back
        verdict: function (role) {
          rule.style.fill = role
            ? 'var(--wb-note-' + role + ', var(--wb-note-rule, transparent))'
            : 'var(--wb-note-rule, transparent)';
        },
        show: function () {
          return self.clock.animate(450, function (p) {
            var e = ease(p);
            g.setAttribute('opacity', e.toFixed(3));
            g.setAttribute(
              'transform',
              'translate(' + x + ',' + (y - 24 * (1 - e)).toFixed(1) + ') rotate(' + (angle || 0) + ')',
            );
          });
        },
      };
    };

    // ---- the eraser ----
    Board.prototype.boxOf = function (e) {
      if (e.tagName === 'svg')
        return {
          x: +e.getAttribute('x'),
          y: +e.getAttribute('y'),
          w: +e.getAttribute('width'),
          h: +e.getAttribute('height'),
        };
      var b = e.getBBox();
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    };
    // groups: arrays of board elements to wipe, in order. The eraser scrubs each group's area in
    // overlapping back-and-forth passes; a mask follows its trail, so ink vanishes exactly where it
    // has been, leaving a faint ghost that fades out, as on a real whiteboard.
    Board.prototype.erase = function (groups, ms) {
      var self = this;
      groups = groups.filter(function (g) {
        return g.length;
      });
      if (!groups.length) return Promise.resolve();
      var id = this.uid + 'erase' + (this.seed += 1),
        E = 46;
      var mask = el(
        'mask',
        { id: id, maskUnits: 'userSpaceOnUse', x: -2000, y: -2000, width: 6000, height: 6000 },
        this.defs,
      );
      el('rect', { x: -2000, y: -2000, width: 6000, height: 6000, fill: '#fff' }, mask);
      var trail = el(
        'path',
        {
          d: '',
          fill: 'none',
          stroke: '#141414',
          'stroke-width': E,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        },
        mask,
      );
      var wrap = el('g', { mask: 'url(#' + id + ')' }, this.world);
      this.world.insertBefore(wrap, this.over.nextSibling);
      var all = [],
        path = [],
        r = rng(this.seed);
      groups.forEach(function (g) {
        var box = g.reduce(function (b, e) {
          return union(b, self.boxOf(e));
        }, null);
        g.forEach(function (e) {
          wrap.appendChild(e);
          all.push(e);
        });
        var rows = Math.max(1, Math.ceil((box.h + 10) / (E * 0.62)));
        for (var i = 0; i < rows; i++) {
          var y = box.y - 4 + ((i + 0.5) * (box.h + 8)) / rows,
            l = box.x - 18 + r() * 10,
            rr = box.x + box.w + 18 - r() * 10;
          var a = i % 2 ? [rr, l] : [l, rr];
          path.push({ x0: a[0], y0: y + (r() - 0.5) * 8, x1: a[1], y1: y + (r() - 0.5) * 8 });
        }
      });
      // timing: each pass gets time by its length, eased like a quick wrist stroke
      var L = path.map(function (s) {
          return Math.abs(s.x1 - s.x0) + 30;
        }),
        T = L.reduce(function (a, b) {
          return a + b;
        }, 0),
        acc = 0;
      path.forEach(function (s, i) {
        s.t0 = acc / T;
        acc += L[i];
        s.t1 = acc / T;
      });
      this.useTool('eraser');
      var pts = [],
        last = null;
      return this.clock
        .animate(ms, function (p) {
          for (var i = 0; i < path.length; i++) {
            var s = path[i];
            if (p < s.t0) break;
            var q = mj(clamp((p - s.t0) / (s.t1 - s.t0), 0, 1));
            var x = s.x0 + (s.x1 - s.x0) * q,
              y = s.y0 + (s.y1 - s.y0) * q + Math.sin(q * Math.PI * 3) * 3;
            if (p <= s.t1 || i === path.length - 1) last = [x, y];
          }
          if (last) {
            pts.push(last);
            trail.setAttribute(
              'd',
              'M' +
                pts
                  .map(function (pt) {
                    return pt[0].toFixed(1) + ' ' + pt[1].toFixed(1);
                  })
                  .join(' L'),
            );
            self.toolTo(last[0], last[1] - 4, true); // no-op when tools are hidden
          }
        })
        .then(function () {
          self.toolTo(self.toolState.tx + 60, self.toolState.ty + 80, false);
          // the faint ghost left by a dry eraser fades away
          return self.clock.animate(700, function (p) {
            wrap.setAttribute('opacity', (1 - p).toFixed(3));
          });
        })
        .then(function () {
          wrap.remove();
          mask.remove();
        });
    };

    // ---------- molecules: SmilesDrawer decides the chemistry, our ink draws it ----------
    // SmilesDrawer's own drawer runs in full (which side a double bond goes, wedge/hash stereo bonds, aromatic
    // rings, atom labels with hydrogen counts, charges, isotopes and condensed groups, highlighted atoms); its
    // final drawing calls are caught and redrawn in marker ink. So every chemistry decision is SmilesDrawer's,
    // and we only change the look. (2026-10-23: the hand-written labelling it replaces dropped H counts, NH₂ →
    // "NH", and charges.)
    // Run SmilesDrawer on a parsed tree (js/molecule-core.js, shared with the validator); returns its layout and what it would draw.
    function recordMolecule(tree, highlight, carbons) {
      return rt.MoleculeCore.record(tree, highlight, carbons);
    }
    // Keep a reaction's molecules facing the same way (RDKit's "aligned depiction" method, without its 7 MB):
    // find the reactant's skeleton inside the product (atoms matched by element, bonds by connection; rings first,
    // since reactions rarely change them), then the rotation (and mirror) that best fits the matched atoms.
    function matchSkeleton(Q, G) {
      // Q, G: SmilesDrawer graphs; returns [[qVertex, gVertex], …] or []
      var qv = Q.vertices.filter(function (v) {
        return v.value.rings && v.value.rings.length;
      });
      if (qv.length < 3) qv = Q.vertices; // no ring: the whole reactant
      var ids = qv.map(function (v) {
          return v.id;
        }),
        inQ = {};
      ids.forEach(function (i) {
        inQ[i] = 1;
      });
      var order = [ids[0]],
        seen = {};
      seen[ids[0]] = 1; // connected order, so each step extends a match
      for (var k = 0; k < order.length; k++)
        Q.vertices[order[k]].neighbours.forEach(function (n) {
          if (inQ[n] && !seen[n]) {
            seen[n] = 1;
            order.push(n);
          }
        });
      var map = {},
        used = {},
        best = [];
      function ok(q, g) {
        if (Q.vertices[q].value.element !== G.vertices[g].value.element || used[g]) return false;
        return Q.vertices[q].neighbours.every(function (n) {
          return map[n] == null || G.vertices[g].neighbours.indexOf(map[n]) >= 0;
        });
      }
      (function go(k) {
        if (best.length === order.length) return;
        if (k === order.length) {
          best = order.map(function (q) {
            return [q, map[q]];
          });
          return;
        }
        var q = order[k];
        for (var g = 0; g < G.vertices.length; g++)
          if (ok(q, g)) {
            map[q] = g;
            used[g] = 1;
            go(k + 1);
            delete map[q];
            delete used[g];
            if (best.length === order.length) return;
          }
      })(0);
      return best;
    }
    function bestTurn(P, Qp) {
      // rotation angle (and mirror) taking points P onto Qp, both lists of {x, y}
      var c = function (L) {
        var x = 0,
          y = 0;
        L.forEach(function (p) {
          x += p.x / L.length;
          y += p.y / L.length;
        });
        return { x: x, y: y };
      };
      var fit = function (flip) {
        var cp = c(P),
          cq = c(Qp),
          sxy = 0,
          sxx = 0;
        P.forEach(function (p, i) {
          var px = (flip ? -1 : 1) * (p.x - cp.x),
            py = p.y - cp.y,
            qx = Qp[i].x - cq.x,
            qy = Qp[i].y - cq.y;
          sxy += px * qy - py * qx;
          sxx += px * qx + py * qy;
        });
        var a = Math.atan2(sxy, sxx),
          err = 0;
        P.forEach(function (p, i) {
          var px = (flip ? -1 : 1) * (p.x - cp.x),
            py = p.y - cp.y;
          err += Math.hypot(
            px * Math.cos(a) - py * Math.sin(a) - (Qp[i].x - cq.x),
            px * Math.sin(a) + py * Math.cos(a) - (Qp[i].y - cq.y),
          );
        });
        return { a: a, flip: flip, err: err };
      };
      var f0 = fit(false),
        f1 = fit(true);
      return f1.err < f0.err ? f1 : f0;
    }

    // The parts of segment ab that lie outside every box (each box cuts out the stretch inside it)
    function outside(a, b, boxes) {
      var cuts = [];
      boxes.forEach(function (B) {
        var t0 = 0,
          t1 = 1,
          dx = b.x - a.x,
          dy = b.y - a.y,
          p = [-dx, dx, -dy, dy],
          q = [a.x - B.x, B.x + B.w - a.x, a.y - B.y, B.y + B.h - a.y],
          ok = true;
        for (var i = 0; i < 4 && ok; i++) {
          if (p[i] === 0) {
            if (q[i] < 0) ok = false;
            continue;
          }
          var r = q[i] / p[i];
          if (p[i] < 0) {
            if (r > t1) ok = false;
            else if (r > t0) t0 = r;
          } else {
            if (r < t0) ok = false;
            else if (r < t1) t1 = r;
          }
        }
        if (ok && t1 > t0) cuts.push([t0, t1]);
      });
      cuts.sort(function (u, v) {
        return u[0] - v[0];
      });
      var out = [],
        t = 0,
        P = function (s) {
          return { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s };
        },
        L = Math.hypot(b.x - a.x, b.y - a.y);
      cuts.forEach(function (c) {
        if (c[0] > t) out.push([t, c[0]]);
        t = Math.max(t, c[1]);
      });
      if (t < 1) out.push([t, 1]);
      return out
        .filter(function (r) {
          return (r[1] - r[0]) * L > 3;
        })
        .map(function (r) {
          return [P(r[0]), P(r[1])];
        });
    }
    var USUB = '₀₁₂₃₄₅₆₇₈₉',
      USUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
    function chemLabel(parts, dir, net) {
      // SmilesDrawer's label parts ("N⁺", "H₃") → our hand's notation: N^+H_3
      // a label stands for a group, so it shows the group's net charge (net: the atom's own charge plus those of
      // the atoms folded into the label): nitro N⁺/O⁻ → NO₂, CH₂⁻, NH₄⁺. Written last; on the left, by its atom.
      var ps = parts.map(function (q) {
          return q[0].replace(/[⁰-⁹]*[⁺⁻]/g, '');
        }),
        q = net || 0;
      var chg = q
        ? (Math.abs(q) > 1
            ? String(Math.abs(q))
                .split('')
                .map(function (d) {
                  return USUP[+d];
                })
                .join('')
            : '') + (q > 0 ? '⁺' : '⁻')
        : '';
      if (dir === 'left') {
        ps = ps.reverse();
        ps[ps.length - 1] += chg;
      } else ps.push(chg); // H₂N–, as SmilesDrawer writes it on the left
      return ps
        .join('')
        .replace(/[₀-₉]+/g, function (d) {
          return (
            '_{' +
            d
              .split('')
              .map(function (c) {
                return USUB.indexOf(c);
              })
              .join('') +
            '}'
          );
        })
        .replace(/[⁰-⁹]*[⁺⁻]/g, function (d) {
          return (
            '^{' +
            d
              .split('')
              .map(function (c) {
                return c === '⁺' ? '+' : c === '⁻' ? '-' : USUP.indexOf(c);
              })
              .join('') +
            '}'
          );
        });
    }
    Board.prototype.molecule = function (spec, cx, cy) {
      var self = this;
      return ensureSmiles().then(function () {
        return new Promise(function (resolve, reject) {
          rt.SmilesDrawer.parse(
            spec.smiles,
            function (tree) {
              try {
                resolve(self._molecule(spec, recordMolecule(tree, spec.highlight, spec.carbons), cx, cy));
              } catch (e) {
                reject(e);
              }
            },
            reject,
          );
        });
      });
    };
    Board.prototype._molecule = function (spec, rec, cx, cy) {
      var self = this,
        pre = rec.pre,
        V = pre.graph.vertices,
        k = (spec.bond || 70) / pre.opts.bondLength;
      var hide = {};
      (spec.hide || []).forEach(function (i) {
        hide[i] = 1;
      });
      // where SmilesDrawer put things, scaled to our bond length; a ring can be turned so a named position is on top
      var raw = V.map(function (v) {
        return { x: v.position.x * k, y: v.position.y * k };
      });
      var ring = pre.rings[0],
        rc = null,
        rot = 0,
        flip = false;
      if (ring) {
        rc = { x: 0, y: 0 };
        ring.members.forEach(function (m) {
          rc.x += raw[m].x / ring.members.length;
          rc.y += raw[m].y / ring.members.length;
        });
      }
      if (rc && spec.orient && spec.positions) {
        var a1 = raw[spec.positions[spec.orient.top]];
        rot = -Math.PI / 2 - Math.atan2(a1.y - rc.y, a1.x - rc.x);
        var c2 = turn(raw[spec.positions[spec.orient.clockwise]]);
        flip = c2.x < rc.x;
      }
      function turn(p) {
        if (!rc) return p;
        var dx = p.x - rc.x,
          dy = p.y - rc.y;
        return { x: rc.x + dx * Math.cos(rot) - dy * Math.sin(rot), y: rc.y + dx * Math.sin(rot) + dy * Math.cos(rot) };
      }
      var c0 =
        rc ||
        (function () {
          var b = null;
          raw.forEach(function (p) {
            b = union(b, { x: p.x, y: p.y, w: 0, h: 0 });
          });
          return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        })();
      function T(p) {
        // SmilesDrawer coordinates → board
        var q = turn({ x: p.x * k, y: p.y * k });
        if (flip) q = { x: 2 * c0.x - q.x, y: q.y };
        if (spec.turn) {
          // match another molecule's orientation (a reaction's product follows its reactant)
          var dx = (spec.turn.flip ? -1 : 1) * (q.x - c0.x),
            dy = q.y - c0.y,
            ca = Math.cos(spec.turn.a),
            sa = Math.sin(spec.turn.a);
          q = { x: c0.x + dx * ca - dy * sa, y: c0.y + dx * sa + dy * ca };
        }
        return { x: q.x - c0.x + cx, y: q.y - c0.y + cy };
      }
      var pos = V.map(function (v) {
        return T(v.position);
      });
      var size = 38,
        st = { color: INK, size: 4.8 };
      // labels: SmilesDrawer's (heteroatoms, charged or isotopic atoms, condensed groups); a lesson's own label for
      // a vertex (spec.labels, e.g. a ring substituent "CH_3") wins
      var at = {}; // vertex index → label text
      rec.texts.forEach(function (t) {
        var p = T({ x: t.x, y: t.y }),
          best = -1,
          bd = 1e9;
        pos.forEach(function (q, i) {
          var d = Math.hypot(q.x - p.x, q.y - p.y);
          if (d < bd) {
            bd = d;
            best = i;
          }
        });
        if (best >= 0 && !hide[best]) at[best] = { parts: t.parts };
      });
      Object.keys(spec.labels || {}).forEach(function (i) {
        if (!hide[i]) at[i] = { text: spec.labels[i] };
      });
      // which way each label runs is decided in the final drawing (after any turn): away from its atom's bonds
      Object.keys(at).forEach(function (i) {
        // only atoms drawn in the skeleton count (atoms folded into this label, the O's of COOH, are part of it)
        var vx = 0,
          vy = 0,
          nb = V[i].neighbours.filter(function (j) {
            return !hide[j] && V[j].value.isDrawn !== false;
          });
        nb.forEach(function (j) {
          var dx = pos[j].x - pos[i].x,
            dy = pos[j].y - pos[i].y,
            L = Math.hypot(dx, dy) || 1;
          vx += dx / L;
          vy += dy / L;
        });
        var d = nb.length ? (vx > 0.35 ? 'left' : vx < -0.35 ? 'right' : 'mid') : 'right';
        at[i].dir = d;
        if (at[i].parts) {
          // H₂N– on the left, –NH₂ on the right
          var net = (V[i].value.bracket && V[i].value.bracket.charge) || 0;
          V[i].neighbours.forEach(function (j) {
            if (V[j].value.isDrawn === false) net += (V[j].value.bracket && V[j].value.bracket.charge) || 0;
          });
          at[i].text = chemLabel(at[i].parts, d, net);
        }
      });
      var bonds = [],
        labels = [],
        named = [],
        box = null,
        textBoxes = [],
        lost = 0;
      Object.keys(at).forEach(function (i) {
        var p = pos[i],
          lab = at[i].text,
          nb = V[i].neighbours.filter(function (j) {
            return !hide[j];
          })[0];
        var dir = at[i].dir;
        var probe = self.text(lab, 0, 0, { size: size, seed: 300 + +i });
        var w = probe.box.w;
        probe.g.remove();
        var first = self.text(lab.replace(/[_^](\{[^}]*\}|.)/g, '').charAt(0) || lab, 0, 0, { size: size });
        var fw = first.box.w;
        first.g.remove();
        // the atom's own symbol sits on the atom; extra H/charge run away from the bonds (SmilesDrawer's direction)
        var x = dir === 'left' ? p.x - w + fw / 2 : dir === 'right' ? p.x - fw / 2 : p.x - w / 2;
        var t = self.text(lab, x, p.y + size * 0.3, { size: size, seed: 300 + +i });
        labels = labels.concat(t.paths);
        named.push({ text: lab.replace(/[_^{}]/g, ''), box: t.box, atom: +i });
        textBoxes.push({ x: t.box.x - 5, y: t.box.y - 5, w: t.box.w + 10, h: t.box.h + 10 }); // so the teacher can point at "CH3" when he says it
        box = union(box, t.box);
      });
      var hidden = function (p) {
        for (var i in hide) if (Math.hypot(pos[i].x - p.x, pos[i].y - p.y) < 3) return true;
        return false;
      };
      rec.lines.forEach(function (l, n) {
        var a = T({ x: l.a.x, y: l.a.y }),
          b = T({ x: l.b.x, y: l.b.y });
        if (hidden(a) || hidden(b)) return;
        var o = Object.assign({ layer: self.ink, roughness: 0.5, bowing: 0.3, seed: 100 + n }, st),
          kept = outside(a, b, textBoxes);
        if (!kept.length && Math.hypot(b.x - a.x, b.y - a.y) > 20) lost++;
        kept.forEach(function (q) {
          bonds = bonds.concat(l.dashed ? self.dashed(q[0], q[1], o) : self.segment(q[0], q[1], o));
        });
      });
      rec.wedges.forEach(function (pg, n) {
        // a solid wedge: strokes fanning from the narrow end, as drawn by hand
        var q = pg.map(T),
          tip = { x: (q[0].x + q[3].x) / 2, y: (q[0].y + q[3].y) / 2 },
          polys = [];
        for (var f = 0; f <= 1.0001; f += 0.25)
          outside(tip, { x: q[1].x + (q[2].x - q[1].x) * f, y: q[1].y + (q[2].y - q[1].y) * f }, textBoxes).forEach(
            function (s2) {
              polys.push([
                [s2[0].x, s2[0].y],
                [s2[1].x, s2[1].y],
              ]);
            },
          );
        bonds = bonds.concat(self.inkFromPolylines(polys, st, self.ink));
      });
      if (spec.aromatic !== 'kekule')
        rec.rings.forEach(function (r, n) {
          // the aromatic circle, cut where a label sits
          var c = T({ x: r.x, y: r.y }),
            rr = r.r * k,
            N = 40,
            polys = [],
            cur = [];
          for (var q = 0; q < N; q++) {
            var a0 = (q / N) * 2 * Math.PI,
              a1 = ((q + 1) / N) * 2 * Math.PI;
            var parts = outside(
              { x: c.x + rr * Math.cos(a0), y: c.y + rr * Math.sin(a0) },
              { x: c.x + rr * Math.cos(a1), y: c.y + rr * Math.sin(a1) },
              textBoxes,
            );
            if (parts.length === 1 && parts[0][0].x === c.x + rr * Math.cos(a0)) {
              if (!cur.length) cur.push([parts[0][0].x, parts[0][0].y]);
              cur.push([parts[0][1].x, parts[0][1].y]);
            } else {
              if (cur.length > 1) polys.push(cur);
              cur = [];
              parts.forEach(function (pp) {
                polys.push([
                  [pp[0].x, pp[0].y],
                  [pp[1].x, pp[1].y],
                ]);
              });
            }
          }
          if (cur.length > 1) polys.push(cur);
          if (polys.length === 1 && polys[0].length > N) {
            var lead = polys[0].slice(1, 4);
            polys[0] = polys[0].concat(lead);
          } // uncut: run past the start
          bonds = bonds.concat(self.inkFromPolylines(polys, st, self.ink));
        });
      rec.dots.forEach(function (d) {
        // a carbon the layout forced straight: a small dot where a corner would have shown it
        var c = T(d);
        bonds = bonds.concat(
          self.inkFromPolylines(
            [
              [
                [c.x - 1.2, c.y],
                [c.x + 1.2, c.y],
              ],
            ],
            { color: INK, size: 9 },
            self.ink,
          ),
        );
      });
      if (lost && (spec._grow || 0) < 2) {
        // no room left for a bond between two labels: undo, draw it bigger
        bonds.concat(labels).forEach(function (ink) {
          if (ink.el && ink.el.parentNode) ink.el.parentNode.removeChild(ink.el);
        });
        return self._molecule(
          Object.assign({}, spec, { bond: (spec.bond || 70) * 1.4, _grow: (spec._grow || 0) + 1 }),
          rec,
          cx,
          cy,
        );
      }
      var marks = rec.marks.map(function (m) {
        var c = T({ x: m.x, y: m.y });
        return { x: c.x - 26, y: c.y - 26, w: 52, h: 52 };
      });
      marks.forEach(function (b) {
        bonds = self.mark('highlight', b).concat(bonds);
      });
      pos.forEach(function (p, i) {
        if (!hide[i]) box = union(box, { x: p.x - 10, y: p.y - 10, w: 20, h: 20 });
      });
      if (spec.fit && !spec._fitted && (box.w > spec.fit.w || box.h > spec.fit.h)) {
        // too big for its place: redraw smaller
        bonds.concat(labels).forEach(function (ink) {
          if (ink.el && ink.el.parentNode) ink.el.parentNode.removeChild(ink.el);
        });
        var sc = 0.96 * Math.min(spec.fit.w / box.w, spec.fit.h / box.h);
        return self._molecule(Object.assign({}, spec, { bond: (spec.bond || 70) * sc, _fitted: true }), rec, cx, cy);
      }
      var center = rc ? { x: cx, y: cy } : { x: cx, y: cy };
      return {
        paths: bonds.concat(labels),
        bonds: bonds,
        labels: labels,
        named: named,
        box: box,
        center: center,
        atoms: pos,
        formula: pre.getMolecularFormula ? pre.getMolecularFormula() : null,
        atom: function (n) {
          var p = pos[spec.positions ? spec.positions[n] : n],
            dx = p.x - center.x,
            dy = p.y - center.y,
            L = Math.hypot(dx, dy) || 1;
          return { x: p.x, y: p.y, out: { x: dx / L, y: dy / L } };
        },
        // The unit directions of the bonds drawn at atom n (to its drawn neighbours), so a mark written beside the atom can keep off them
        // (P.ringSpot: a ring number written at a fixed angle sat on the bond of a substituent, Q81 in the critic's review)
        bondDirs: function (n) {
          var i = spec.positions ? spec.positions[n] : n;
          return (V[i].neighbours || [])
            .filter(function (j) {
              return !hide[j] && V[j].value.isDrawn !== false;
            })
            .map(function (j) {
              var dx = pos[j].x - pos[i].x,
                dy = pos[j].y - pos[i].y,
                L = Math.hypot(dx, dy) || 1;
              return { x: dx / L, y: dy / L };
            });
        },
        // the atoms as named data (MoleculeCore.resolve), and where one sits now
        atomList: rt.MoleculeCore.atomsOf(pre.graph),
        anchor: function (i) {
          return atomAnchor(i, pos, named, V);
        },
      };
    };
    // Where atom i of a drawn molecule is, for a mark, a laser or an arrow (ADR 0044): a labelled atom's label (a mark goes round the letters); an atom folded
    // into its neighbour's label (the O of COOH) that neighbour's label, as it has no place of its own; else the bare vertex.
    function atomAnchor(i, pos, named, V) {
      var box = function (j) {
        var n = named.filter(function (x) {
          return x.atom === j;
        })[0];
        return n && n.box;
      };
      var b = box(i),
        j = 0;
      if (!b && V[i].value.isDrawn === false) for (; j < V[i].neighbours.length && !b; j++) b = box(V[i].neighbours[j]);
      var p = pos[i],
        r = 14;
      return { x: p.x, y: p.y, box: b || { x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r }, label: !!b };
    }
    // A curved electron-pushing arrow between two places on a molecule (a, b: {x, y, box?}): it leaves and arrives just outside a label, bows
    // away from the molecule's centre (o.away) so it doesn't lie along the bonds, and turns to the side with fewer atoms near it (o.avoid).
    // Returns ink, and `box` for the camera. A bond's end is its midpoint, with no box.
    Board.prototype.curly = function (a, b, o) {
      o = o || {};
      var dx = b.x - a.x,
        dy = b.y - a.y,
        L = Math.hypot(dx, dy) || 1,
        nx = -dy / L,
        ny = dx / L,
        bow = Math.max(58, L * 0.9);
      function curve(side) {
        var c = { x: (a.x + b.x) / 2 + nx * side * bow, y: (a.y + b.y) / 2 + ny * side * bow };
        function clip(p, box) {
          // the place where the line from p towards c leaves p's label box
          if (!box) return p;
          for (var t = 0; t <= 1.0001; t += 0.02) {
            var q = { x: p.x + (c.x - p.x) * t, y: p.y + (c.y - p.y) * t };
            if (q.x < box.x - 6 || q.x > box.x + box.w + 6 || q.y < box.y - 6 || q.y > box.y + box.h + 6) return q;
          }
          return p;
        }
        var p0 = clip(a, a.box),
          p1 = clip(b, b.box),
          pts = [];
        for (var i = 0; i <= 24; i++) {
          var t = i / 24,
            u = 1 - t;
          pts.push([u * u * p0.x + 2 * u * t * c.x + t * t * p1.x, u * u * p0.y + 2 * u * t * c.y + t * t * p1.y]);
        }
        var score = 0; // near an atom that isn't an end: bad. Farther from the molecule's centre: good.
        (o.avoid || []).forEach(function (q) {
          var d = pts.reduce(function (m, s) {
            return Math.min(m, Math.hypot(s[0] - q.x, s[1] - q.y));
          }, 1e9);
          if (d < 22) score -= 22 - d;
        });
        if (o.away) score += 0.02 * Math.hypot(c.x - o.away.x, c.y - o.away.y);
        return { pts: pts, score: score };
      }
      var one = curve(1),
        two = curve(-1),
        pick = two.score > one.score ? two : one,
        pts = pick.pts;
      // the head along the curve's end, as Board.arrow draws one
      var end = pts[pts.length - 1],
        back = pts[pts.length - 3],
        ux = end[0] - back[0],
        uy = end[1] - back[1],
        len = Math.hypot(ux, uy) || 1,
        hs = o.head || 14;
      ux /= len;
      uy /= len;
      var p1 = [end[0] - ux * hs - uy * hs * 0.55, end[1] - uy * hs + ux * hs * 0.55],
        p2 = [end[0] - ux * hs + uy * hs * 0.55, end[1] - uy * hs - ux * hs * 0.55];
      var st = Object.assign({ color: ACCENT, size: 4 }, o.color ? { color: o.color } : {}),
        L0 = o.layer || this.over;
      var ink = this.inkFromPolylines([pts], st, L0).concat(this.inkFromPolylines([[p1, end, p2]], st, L0));
      var xs = pts
          .map(function (q) {
            return q[0];
          })
          .concat(p1[0], p2[0]),
        ys = pts
          .map(function (q) {
            return q[1];
          })
          .concat(p1[1], p2[1]);
      return {
        ink: ink,
        box: {
          x: Math.min.apply(null, xs),
          y: Math.min.apply(null, ys),
          w: Math.max.apply(null, xs) - Math.min.apply(null, xs),
          h: Math.max.apply(null, ys) - Math.min.apply(null, ys),
        },
      };
    };

    // A reaction from reaction SMILES "A.B>reagents>C": reactants + products drawn by SmilesDrawer as above,
    // in a row with "+" and an arrow; reagents/conditions written over the arrow (spec.above overrides,
    // spec.below adds a line under it).
    Board.prototype.reaction = function (spec, x, cy) {
      var self = this,
        r = rt.SmilesDrawer.ReactionParser.parse(spec.smiles),
        out = [],
        named = [],
        box = null,
        cur = x,
        gap = 30;
      var drawnReactants = [];
      function place(trees, isProduct) {
        trees.forEach(function (tree, i) {
          if (i > 0) {
            var plus = self.text('+', cur, cy + 14, { size: 44 });
            out = out.concat(plus.paths);
            cur = plus.box.x + plus.box.w + gap;
            box = union(box, plus.box);
          }
          var rec = recordMolecule(tree, spec.highlight, spec.carbons),
            mspec = { bond: spec.bond || 56 };
          if (isProduct) {
            // face the same way as the reactant it shares the most skeleton with
            var best = null;
            drawnReactants.forEach(function (R) {
              var pairs = matchSkeleton(R.rec.pre.graph, rec.pre.graph);
              if (pairs.length >= 3 && (!best || pairs.length > best.pairs.length)) best = { pairs: pairs, R: R };
            });
            if (best)
              mspec.turn = bestTurn(
                best.pairs.map(function (pq) {
                  var v = rec.pre.graph.vertices[pq[1]].position;
                  return { x: v.x, y: v.y };
                }),
                best.pairs.map(function (pq) {
                  return best.R.m.atoms[pq[0]];
                }),
              );
          }
          var m = self._molecule(mspec, rec, 0, cy);
          if (!isProduct) drawnReactants.push({ rec: rec, m: m });
          var dx = cur - m.box.x; // shift right so this molecule starts at `cur`
          m.paths.forEach(function (pp) {
            if (pp.move) pp.move(dx, 0);
          });
          m.named.forEach(function (nm) {
            nm.box = { x: nm.box.x + dx, y: nm.box.y, w: nm.box.w, h: nm.box.h };
          });
          out = out.concat(m.paths);
          named = named.concat(m.named);
          box = union(box, { x: m.box.x + dx, y: m.box.y, w: m.box.w, h: m.box.h });
          cur = m.box.x + dx + m.box.w + gap;
        });
      }
      place(r.reactants, false);
      var cond = spec.above != null ? spec.above : (r.reagentsSmiles || []).join(', ');
      var tw = cond ? self.text(cond, 0, 0, { size: 28 }) : null,
        W = Math.max(110, (tw ? tw.box.w : 0) + 40);
      if (tw) tw.g.remove();
      out = out.concat(self.arrow({ x: cur, y: cy }, { x: cur + W, y: cy }, { layer: self.ink }));
      if (cond) {
        var t1 = self.text(cond, cur + (W - tw.box.w) / 2, cy - 16, { size: 28 });
        out = out.concat(t1.paths);
        named.push({ text: cond, box: t1.box });
        box = union(box, t1.box);
      }
      if (spec.below) {
        var t2 = self.text(spec.below, cur + 10, cy + 40, { size: 26 });
        out = out.concat(t2.paths);
        box = union(box, t2.box);
      }
      box = union(box, { x: cur, y: cy - 4, w: W, h: 8 });
      cur += W + gap;
      place(r.products, true);
      return { paths: out, named: named, box: box };
    };

    rt.WB = {
      missing: {},
      roleColour: roleColour,
      glyphStrokes: glyphStrokes,
      glyphOf: glyphOf,
      Board: Board,
      Clock: Clock,
      loadFont: loadFont,
      addFonts: addFonts,
      texChars: texChars,
      ensureSmiles: ensureSmiles,
      union: union,
      TONE: TONE,
      INK: INK,
      reduceMotion: reduceMotion,
      laserIn: laserIn,
      mathFallbacks: FALLBACK,
      LASER: LASER,
      HAND: HAND,
      LASER_RED: LASER_RED,
    };
  })();
}
