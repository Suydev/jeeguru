// Ported from the old iframe player (js/diagram-engine.js): the player code reads its globals from `rt` (../runtime.js).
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
  /* Diagram engine (ADR 0016, prototype): the lesson describes a diagram, this works out where everything goes.
   *
   * Models are bad at coordinates and good at relations (PhyDrawGen, DiagrammerGPT, Bluefish; research note
   * docs/research/2026-10-23-diagram-engines.md). So a lesson's `scene` says WHAT is in the picture and how
   * things relate; this file computes positions and returns the drawing items the player already draws
   * (line, arrow, rect, circle, curve, path, text: js/lesson5.js P.diagramItem). Pure functions, no DOM,
   * runs in the browser and in node (the validator and the coverage test call it).
   *
   * One scene, several families, each a general calculator (no per-question code):
   *   objects + place  mechanics and any sketch: things placed relative to each other (above, on, inside,
   *                    hang_from, right_of …), links (string, rod, spring), vectors on objects (and their
   *                    `components`: x/y, or along/normal to a surface, ADR 0022), dimensions, angle arcs
   *   graph            axes scaled to the data, curves from formulas, marked points, guide lines
   *   circuit          a pen walking a grid: "right: resistor R1, down: battery E", named nodes for branches
   *   optics           lens/mirror rays computed from the lens/mirror formula
   *   geometry         points by coordinates or constructions (midpoint, foot of perpendicular, on a circle,
   *                    polar), segments, circles, angles
   *   levels           energy levels and transitions
   *   sketch           points by construction and strokes between them, for a picture no family knows (ADR 0033)
   * Parts are data (guides/diagram-presets.json `parts`, or a scene's own `parts`); `panels` and `overlay` compose scenes.
   * A scene stamped `v: 2` that breaks a rule in SCHEMA draws nothing: never a wrong picture silently. layout() never throws.
   * Then, for every family alike: labels are placed where they touch nothing (a greedy pass then local
   * search over candidate spots, the d3-labeler idea), the drawing is scaled into its box (text keeps its
   * size), and checks report what still collides.
   */
  (function (factory) {
    rt.DiagramEngine = factory(rt.LessonCore);
  })(function (LC) {
    'use strict';
    var TEXT = 30,
      UNIT = 100; // label size; one "unit" of distance in a scene (gap 1 = 100 px before fitting)
    var UNKNOWN_KIND = 'unknown kind';

    // ---------- small geometry ----------
    function pt(x, y) {
      return [x, y];
    }
    function add(a, b) {
      return [a[0] + b[0], a[1] + b[1]];
    }
    function sub(a, b) {
      return [a[0] - b[0], a[1] - b[1]];
    }
    function mul(a, k) {
      return [a[0] * k, a[1] * k];
    }
    function len(a) {
      return Math.hypot(a[0], a[1]);
    }
    function unit(a) {
      var l = len(a) || 1;
      return [a[0] / l, a[1] / l];
    }
    function rot(a, deg) {
      var r = (deg * Math.PI) / 180,
        c = Math.cos(r),
        s = Math.sin(r);
      return [a[0] * c - a[1] * s, a[0] * s + a[1] * c];
    }
    function dirVec(d) {
      // screen coordinates: y grows downward; degrees are maths-style (counter-clockwise from +x)
      if (Array.isArray(d)) return unit(d);
      var named = {
        up: [0, -1],
        down: [0, 1],
        left: [-1, 0],
        right: [1, 0],
        'up-right': [1, -1],
        'up-left': [-1, -1],
        'down-right': [1, 1],
        'down-left': [-1, 1],
      };
      if (named[d]) return unit(named[d]);
      var deg = parseFloat(d);
      if (!isNaN(deg)) return [Math.cos((deg * Math.PI) / 180), -Math.sin((deg * Math.PI) / 180)];
      return [0, -1];
    }
    function box(x, y, w, h) {
      return { x: x, y: y, w: w, h: h };
    }
    // Every item and label remembers which part of the scene it draws (`el`), so a lesson can bring parts in on
    // the words that introduce them ("show": ["N", "mg"]). A part's name: its `id`, else its `label`, else kind + number.
    function tag(arr, i0, el) {
      for (var i = i0; i < arr.length; i++) if (arr[i].el == null) arr[i].el = el;
    }
    function elName(o, kind, k) {
      return String(o.id != null ? o.id : o.label != null ? o.label : kind + (k + 1));
    }
    function union(a, b) {
      if (!a) return b;
      if (!b) return a;
      var x = Math.min(a.x, b.x),
        y = Math.min(a.y, b.y);
      return box(x, y, Math.max(a.x + a.w, b.x + b.w) - x, Math.max(a.y + a.h, b.y + b.h) - y);
    }
    function overlap(a, b) {
      var w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x),
        h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      return w > 0 && h > 0 ? w * h : 0;
    }
    // The board font's letter widths: opts.metrics during one layout() (the player), else the default set once (node: js/font-metrics.js), else an estimate
    var METRICS = null,
      DEFAULT_METRICS = null;
    // A dimension's label is often a bare TeX command ("\\beta", "\\beta'"), because a measured distance is usually named by a letter: written
    // as plain text the board drew the backslash and the word. Other labels reach the board as "$...$" and are typeset there; a dim label
    // with a command in it and no "$" gets its command(s) wrapped the same way (with its sub/superscript and primes), the words around
    // them untouched. A label with no backslash, or one that already has "$", is returned as it came (2026-11-14, rehearsal Q89).
    function dimTex(label) {
      if (label == null) return label;
      var t = String(label);
      if (t.indexOf('\\') < 0 || t.indexOf('$') >= 0) return label;
      return t.replace(/\\[a-zA-Z]+(?:[_^](?:\{[^}]*\}|\w))*'*/g, function (m) {
        return '$' + m + '$';
      });
    }
    function textW(t, size) {
      if (METRICS) return Math.max(size * 0.3, LC.textWidth(t, size, METRICS));
      var vis = String(t).replace(/\$|\\[a-zA-Z]+|[{}_^]/g, ''); // the handwriting is ~0.55 em a character
      return Math.max(1, vis.length) * size * 0.55;
    }
    function textBox(it) {
      var s = it.size || TEXT;
      return box(it.at[0], it.at[1] - s * 0.8, textW(it.t, s), s);
    } // `at` = baseline start
    function pathPoints(d) {
      var out = [],
        re = /(-?\d*\.?\d+)[\s,]+(-?\d*\.?\d+)/g,
        m;
      while ((m = re.exec(d))) out.push([+m[1], +m[2]]);
      return out;
    }
    // The strokes of an item as straight segments (for bounds, collisions and checks)
    function segments(it) {
      switch (it.type) {
        case 'line':
        case 'arrow':
          return [[it.from, it.to]];
        case 'rect':
          var a = [it.x, it.y],
            b = [it.x + it.w, it.y],
            c = [it.x + it.w, it.y + it.h],
            d = [it.x, it.y + it.h];
          return [
            [a, b],
            [b, c],
            [c, d],
            [d, a],
          ];
        case 'circle':
          var r = it.r || it.rx,
            ry = it.r || it.ry,
            s = [];
          for (var k = 0; k < 48; k++) {
            var t0 = (k / 48) * 2 * Math.PI,
              t1 = ((k + 1) / 48) * 2 * Math.PI;
            s.push([
              [it.c[0] + r * Math.cos(t0), it.c[1] + ry * Math.sin(t0)],
              [it.c[0] + r * Math.cos(t1), it.c[1] + ry * Math.sin(t1)],
            ]);
          }
          return s;
        case 'curve':
          return it.pts.slice(1).map(function (p, i) {
            return [it.pts[i], p];
          });
        case 'path':
          var ps = pathPoints(it.d);
          return ps.slice(1).map(function (p, i) {
            return [ps[i], p];
          });
        case 'figure': {
          // the whole stick person, as the board draws it: head, body, arms, legs
          var f = it.at,
            hh = it.h || 200,
            r = hh * 0.11,
            top = f[1] - hh,
            neck = top + 2 * r,
            hip = f[1] - hh * 0.33,
            arm = neck + hh * 0.15,
            out = [];
          for (var q = 0; q < 16; q++) {
            var a0 = (q / 16) * 2 * Math.PI,
              a1 = ((q + 1) / 16) * 2 * Math.PI;
            out.push([
              [f[0] + r * Math.cos(a0), top + r + 1.1 * r * Math.sin(a0)],
              [f[0] + r * Math.cos(a1), top + r + 1.1 * r * Math.sin(a1)],
            ]);
          }
          return out.concat([
            [
              [f[0], neck],
              [f[0], hip],
            ],
            [
              [f[0] - hh * 0.19, arm],
              [f[0] + hh * 0.19, arm],
            ],
            [
              [f[0], hip],
              [f[0] - hh * 0.11, f[1]],
            ],
            [
              [f[0], hip],
              [f[0] + hh * 0.11, f[1]],
            ],
          ]);
        }
      }
      return [];
    }
    function itemBox(it) {
      if (it.type === 'text') return textBox(it);
      var b = null;
      segments(it).forEach(function (s) {
        b = union(
          b,
          box(
            Math.min(s[0][0], s[1][0]),
            Math.min(s[0][1], s[1][1]),
            Math.abs(s[1][0] - s[0][0]),
            Math.abs(s[1][1] - s[0][1]),
          ),
        );
      });
      if (it.type === 'figure') {
        var hh = it.h || 200;
        b = union(b, box(it.at[0] - hh * 0.19, it.at[1] - hh, hh * 0.38, hh));
      }
      return b;
    }
    function segHitsBox(s, b, pad) {
      // does a stroke pass through a (padded) box? sampled: strokes are short
      pad = pad || 0;
      var n = Math.max(2, Math.ceil(len(sub(s[1], s[0])) / 6));
      for (var i = 0; i <= n; i++) {
        var p = add(s[0], mul(sub(s[1], s[0]), i / n));
        if (p[0] > b.x - pad && p[0] < b.x + b.w + pad && p[1] > b.y - pad && p[1] < b.y + b.h + pad) return true;
      }
      return false;
    }
    function segDist(p, sg) {
      var d = sub(sg[1], sg[0]),
        L2 = d[0] * d[0] + d[1] * d[1],
        t = L2 ? Math.max(0, Math.min(1, ((p[0] - sg[0][0]) * d[0] + (p[1] - sg[0][1]) * d[1]) / L2)) : 0;
      return len(sub(p, add(sg[0], mul(d, t))));
    }
    function move(it, d) {
      return LC.placeItem(it, d, 1, 0);
    }

    // ---------- objects ----------
    // Every object knows its own shape in local coordinates, so its edges, centre and corners come from its
    // own bounds: no named points to maintain. A kind may add a few points of its own (an incline's slope).
    var KINDS = {
      dot: function (o) {
        var r = o.r || 9;
        return { items: [{ type: 'circle', c: [0, 0], r: r }] };
      },
      ball: function (o) {
        var r = (o.r || 0.3) * UNIT;
        return { items: [{ type: 'circle', c: [0, 0], r: r }] };
      },
      circle: function (o) {
        return KINDS.ball(o);
      },
      block: function (o) {
        var w = (o.w || 0.8) * UNIT,
          h = (o.h || 0.5) * UNIT;
        return { items: [{ type: 'rect', x: -w / 2, y: -h / 2, w: w, h: h }], inner: o.text };
      },
      box: function (o) {
        return KINDS.block(o);
      },
      ground: function (o) {
        var w = (o.w || 3) * UNIT,
          items = [{ type: 'line', from: [-w / 2, 0], to: [w / 2, 0] }],
          d = '';
        for (var x = -w / 2 + 12; x < w / 2; x += 26) d += 'M' + x + ' 0 L' + (x - 14) + ' 16 ';
        items.push({ type: 'path', d: d, tone: 'muted', size: 3.2 });
        return { items: items, surface: 'top' };
      },
      ceiling: function (o) {
        var w = (o.w || 2) * UNIT,
          items = [{ type: 'line', from: [-w / 2, 0], to: [w / 2, 0] }],
          d = '';
        for (var x = -w / 2 + 12; x < w / 2; x += 26) d += 'M' + x + ' 0 L' + (x - 14) + ' -16 ';
        items.push({ type: 'path', d: d, tone: 'muted', size: 3.2 });
        return { items: items };
      },
      wall: function (o) {
        var h = (o.h || 2) * UNIT,
          items = [{ type: 'line', from: [0, -h / 2], to: [0, h / 2] }],
          d = '';
        for (var y = -h / 2 + 12; y < h / 2; y += 26) d += 'M0 ' + y + ' L-16 ' + (y + 14) + ' ';
        items.push({ type: 'path', d: d, tone: 'muted', size: 3.2 });
        return { items: items };
      },
      incline: function (o) {
        // right-angled wedge rising to the right (or left with side: "left"), angle in degrees
        var a = o.angle || 30,
          w = (o.w || 3) * UNIT,
          h = w * Math.tan((a * Math.PI) / 180),
          L = o.side === 'left';
        var p0 = [L ? w / 2 : -w / 2, 0],
          p1 = [L ? -w / 2 : w / 2, 0],
          top = [L ? -w / 2 : w / 2, -h];
        var items = [{ type: 'path', d: 'M' + p0[0] + ' 0 L' + p1[0] + ' 0 L' + top[0] + ' ' + -h + ' Z' }];
        return { items: items, slope: { from: p0, to: top, angle: L ? 180 - a : a }, corner: p0, angle: a };
      },
      pulley: function (o) {
        var r = (o.r || 0.3) * UNIT;
        return {
          items: [
            { type: 'circle', c: [0, 0], r: r },
            { type: 'circle', c: [0, 0], r: 4 },
          ],
        };
      },
      person: function (o) {
        var hh = (o.h || 2) * UNIT;
        return { items: [{ type: 'figure', at: [0, hh / 2], h: hh }] };
      },
      point: function () {
        return { items: [{ type: 'circle', c: [0, 0], r: 5 }] };
      },
    };
    function shapeOf(o, presets, icons, inline) {
      if (inline && has(inline, o.kind)) return partShape(o, inline[o.kind], presets); // the scene's own drawing wins in its own scene
      var k = KINDS[o.kind];
      if (k) return k(o);
      if (icons && icons[o.kind] && !(presets && presets[o.kind])) return iconShape(o, icons[o.kind]);
      var pre = presets && presets[o.kind];
      if (pre) {
        // any ready part: its own drawing, centred on its own bounds
        var args = Object.assign({}, pre.defaults || {}, o.args || {});
        var items = expand(pre.items, args, presets),
          b = null;
        items.forEach(function (it) {
          b = union(b, itemBox(it));
        });
        var c = [b.x + b.w / 2, b.y + b.h / 2],
          moved = items.map(function (it) {
            return move(it, mul(c, -1));
          });
        return { items: moved, points: mapPoints(pre.points, c) };
      }
      // after icons and old presets, so an old scene that drew something this way can't change
      var cat = partOf(o.kind);
      if (cat) return partShape(o, cat, presets);
      return { items: [{ type: 'rect', x: -40, y: -25, w: 80, h: 50 }], unknown: true };
    }
    // ---------- everyday objects from an icon set (Tabler, MIT; tools/icons.py fetches, the sidecar stores) ----------
    // Which icon a part name means: the icon of that name, else the one whose name and search tags share the most
    // words with it (a whole-word match; the shortest name wins a tie). null if nothing shares a word.
    function resolveIcon(name, index) {
      var key = String(name)
        .toLowerCase()
        .trim()
        .replace(/[\s_]+/g, '-');
      if (index[key]) return key;
      var words = key.split('-').filter(Boolean),
        best = null,
        bs = 0;
      Object.keys(index).forEach(function (icon) {
        var bag = {};
        icon
          .split('-')
          .concat(index[icon] || [])
          .forEach(function (w) {
            String(w)
              .toLowerCase()
              .split(/[\s-]+/)
              .forEach(function (x) {
                bag[x] = 1;
              });
          });
        var sc =
          words.filter(function (w) {
            return bag[w];
          }).length + (icon.split('-').indexOf(words[0]) >= 0 ? 0.5 : 0);
        if (sc > bs || (sc === bs && sc > 0 && icon.length < best.length)) {
          bs = sc;
          best = icon;
        }
      });
      return bs >= 1 ? best : null;
    }
    // Any SVG path (absolute or relative M L H V C S Q T A Z, as icon sets write them) → polylines, so the
    // board's pen can redraw it. Arcs follow the SVG spec's endpoint-to-centre conversion (F.6.5).
    function flattenPath(d) {
      var toks = String(d).match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [],
        i = 0,
        cmd = null,
        x = 0,
        y = 0,
        sx = 0,
        sy = 0,
        cx0 = null,
        cy0 = null,
        polys = [],
        cur = null;
      var num = function () {
          return parseFloat(toks[i++]);
        },
        isCmd = function (t) {
          return /^[a-zA-Z]$/.test(t);
        };
      var to = function (nx, ny) {
        if (!cur) {
          cur = [[x, y]];
          polys.push(cur);
        }
        cur.push([nx, ny]);
        x = nx;
        y = ny;
      };
      var bez = function (pts, n) {
        var x0 = x,
          y0 = y;
        for (var k = 1; k <= n; k++) {
          var t = k / n,
            mt = 1 - t;
          if (pts.length === 4)
            to(
              mt * mt * x0 + 2 * mt * t * pts[0] + t * t * pts[2],
              mt * mt * y0 + 2 * mt * t * pts[1] + t * t * pts[3],
            );
          else
            to(
              mt * mt * mt * x0 + 3 * mt * mt * t * pts[0] + 3 * mt * t * t * pts[2] + t * t * t * pts[4],
              mt * mt * mt * y0 + 3 * mt * mt * t * pts[1] + 3 * mt * t * t * pts[3] + t * t * t * pts[5],
            );
        }
      };
      var arc = function (rx, ry, phi, fa, fs, x2, y2) {
        var x1 = x,
          y1 = y;
        if (!rx || !ry) {
          to(x2, y2);
          return;
        }
        rx = Math.abs(rx);
        ry = Math.abs(ry);
        var c = Math.cos((phi * Math.PI) / 180),
          sn = Math.sin((phi * Math.PI) / 180);
        var dx = (x1 - x2) / 2,
          dy = (y1 - y2) / 2,
          xp = c * dx + sn * dy,
          yp = -sn * dx + c * dy,
          lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
        if (lam > 1) {
          rx *= Math.sqrt(lam);
          ry *= Math.sqrt(lam);
        }
        var nu = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp,
          de = rx * rx * yp * yp + ry * ry * xp * xp;
        var co = Math.sqrt(Math.max(0, nu / de)) * (fa === fs ? -1 : 1),
          cxp = (co * rx * yp) / ry,
          cyp = (-co * ry * xp) / rx;
        var ccx = c * cxp - sn * cyp + (x1 + x2) / 2,
          ccy = sn * cxp + c * cyp + (y1 + y2) / 2;
        var ang = function (ux, uy, vx, vy) {
          return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        };
        var t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry),
          dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
        if (!fs && dt > 0) dt -= 2 * Math.PI;
        else if (fs && dt < 0) dt += 2 * Math.PI;
        var n = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 12)));
        for (var k = 1; k <= n; k++) {
          var t = t1 + (dt * k) / n;
          to(ccx + rx * Math.cos(t) * c - ry * Math.sin(t) * sn, ccy + rx * Math.cos(t) * sn + ry * Math.sin(t) * c);
        }
      };
      while (i < toks.length) {
        if (isCmd(toks[i])) cmd = toks[i++];
        else if (!cmd) break;
        var rel = cmd === cmd.toLowerCase(),
          C = cmd.toUpperCase(),
          ox = rel ? x : 0,
          oy = rel ? y : 0,
          a;
        if (C !== 'C' && C !== 'S') cx0 = null;
        switch (C) {
          case 'M':
            x = num() + ox;
            y = num() + oy;
            cur = [[x, y]];
            polys.push(cur);
            sx = x;
            sy = y;
            cmd = rel ? 'l' : 'L';
            break;
          case 'L':
            to(num() + ox, num() + oy);
            break;
          case 'H':
            to(num() + ox, y);
            break;
          case 'V':
            to(x, num() + oy);
            break;
          case 'C':
            a = [num() + ox, num() + oy, num() + ox, num() + oy, num() + ox, num() + oy];
            bez(a, 12);
            cx0 = a[2];
            cy0 = a[3];
            break;
          case 'S':
            a = [
              cx0 == null ? x : 2 * x - cx0,
              cy0 == null ? y : 2 * y - cy0,
              num() + ox,
              num() + oy,
              num() + ox,
              num() + oy,
            ];
            bez(a, 12);
            cx0 = a[2];
            cy0 = a[3];
            break;
          case 'Q':
            a = [num() + ox, num() + oy, num() + ox, num() + oy];
            bez(a, 10);
            break;
          case 'T':
            a = [x, y, num() + ox, num() + oy];
            bez(a, 10);
            break;
          case 'A':
            arc(num(), num(), num(), num(), num(), num() + ox, num() + oy);
            break;
          case 'Z':
            to(sx, sy);
            cur = null;
            break;
          default:
            i++;
        }
        if (C === 'Z') continue;
      }
      return polys.filter(function (p) {
        return p.length > 1;
      });
    }
    function iconShape(o, icon) {
      // an icon's strokes, scaled to the object's size (default 1.2 units wide)
      var vb = icon.viewBox || 24,
        w = (o.w || 1.2) * UNIT,
        k = w / vb,
        items = [];
      icon.paths.forEach(function (d) {
        flattenPath(d).forEach(function (pl) {
          items.push({
            type: 'path',
            d: pl
              .map(function (p, j) {
                return (j ? 'L' : 'M') + ((p[0] - vb / 2) * k).toFixed(1) + ' ' + ((p[1] - vb / 2) * k).toFixed(1);
              })
              .join(' '),
          });
        });
      });
      return { items: items, icon: icon.name };
    }

    function mapPoints(pts, c) {
      var out = {};
      Object.keys(pts || {}).forEach(function (k) {
        out[k] = sub(pts[k], c);
      });
      return out;
    }
    function expand(items, args, presets) {
      // presets and groups → plain items
      var out = [];
      (items || []).forEach(function (it) {
        if (it.type === 'use' || it.type === 'group') {
          var pre = it.type === 'use' ? presets[it.name] || {} : { items: it.items };
          var a2 = Object.assign({}, pre.defaults || {}, it.args || {});
          expand(pre.items, a2, presets).forEach(function (ch) {
            out.push(LC.placeItem(ch, it.at || [0, 0], it.scale || 1, it.rotate || 0));
          });
        } else {
          var c = JSON.parse(JSON.stringify(it));
          if (c.t)
            c.t = String(c.t).replace(/\{(\w+)\}/g, function (m, k) {
              return args && args[k] != null ? args[k] : m;
            });
          out.push(c);
        }
      });
      return out;
    }
    function transform(items, at, deg) {
      return items.map(function (it) {
        return LC.placeItem(it, at, 1, deg || 0);
      });
    }

    // ---------- the scene: place objects, then everything attached to them ----------
    function anchorsOf(O) {
      var b = O.box,
        cx = b.x + b.w / 2,
        cy = b.y + b.h / 2;
      var a = {
        center: [cx, cy],
        top: [cx, b.y],
        bottom: [cx, b.y + b.h],
        left: [b.x, cy],
        right: [b.x + b.w, cy],
        'top-left': [b.x, b.y],
        'top-right': [b.x + b.w, b.y],
        'bottom-left': [b.x, b.y + b.h],
        'bottom-right': [b.x + b.w, b.y + b.h],
      };
      if (O.rot) {
        // a turned object: its own edges, turned with it
        var c = O.pos,
          s = O.local;
        ['top', 'bottom', 'left', 'right', 'center', 'top-left', 'top-right', 'bottom-left', 'bottom-right'].forEach(
          function (k) {
            var lp = {
              center: [s.x + s.w / 2, s.y + s.h / 2],
              top: [s.x + s.w / 2, s.y],
              bottom: [s.x + s.w / 2, s.y + s.h],
              left: [s.x, s.y + s.h / 2],
              right: [s.x + s.w, s.y + s.h / 2],
              'top-left': [s.x, s.y],
              'top-right': [s.x + s.w, s.y],
              'bottom-left': [s.x, s.y + s.h],
              'bottom-right': [s.x + s.w, s.y + s.h],
            }[k];
            a[k] = add(c, rot(lp, O.rot));
          },
        );
      }
      Object.keys(O.points || {}).forEach(function (k) {
        a[k] = add(O.pos, rot(O.points[k], O.rot || 0));
      });
      return a;
    }
    function ref(objs, s) {
      // "stone" → its centre; "stone.top" → that anchor; "lift.person.top" → a part's anchor
      var str = String(s),
        id = str,
        pt = 'center';
      while (!objs[id] && id.indexOf('.') > 0) {
        pt = id.slice(id.lastIndexOf('.') + 1) + (pt === 'center' ? '' : '.' + pt);
        id = id.slice(0, id.lastIndexOf('.'));
      }
      var O = objs[id];
      if (!O) throw new Error('scene: no object "' + str.split('.')[0] + '"');
      var a = anchorsOf(O)[pt];
      if (!a) throw new Error('scene: object "' + id + '" has no point "' + pt + '"');
      return a;
    }
    function compileScene(sc, presets, icons) {
      var objs = {},
        items = [],
        labels = [],
        problems = [],
        order = [],
        groups = [],
        related = [],
        notes = [];
      var gapOf = function (g) {
        return g == null ? 0.5 * UNIT : typeof g === 'number' ? g * UNIT : 0.5 * UNIT;
      };
      (sc.objects || []).forEach(function (o) {
        var i0 = items.length,
          l0 = labels.length;
        var shape = shapeOf(o, presets, icons, sc.parts),
          local = null;
        if (shape.unknown) problems.push(UNKNOWN_KIND + ' "' + o.kind + '" for ' + o.id + ' (drawn as a box)');
        if (shape.icon)
          notes.push(o.id + ' is drawn from the icon "' + shape.icon + '" (Tabler, MIT): check it reads right');
        shape.items.forEach(function (it) {
          local = union(local, itemBox(it));
        });
        var pos = [0, 0],
          rotDeg = 0,
          p = o.place || {};
        var placeOn = function (tid, frac) {
          // sit on a surface: a slope turns the object with it
          var T = objs[tid];
          if (!T) throw new Error('scene: ' + o.id + ' is placed on unknown "' + tid + '"');
          if (T.shape.slope) {
            var sl = T.shape.slope,
              f = frac == null ? 0.55 : frac,
              base = add(T.pos, add(sl.from, mul(sub(sl.to, sl.from), f)));
            var n = unit(rot(sub(sl.to, sl.from), -90));
            if (n[1] > 0) n = mul(n, -1);
            rotDeg = -T.shape.angle * (T.shape.slope.angle > 90 ? -1 : 1);
            return add(base, mul(n, local.h / 2 + local.y + local.h / 2 > 0 ? -local.y : local.h / 2));
          }
          // `at` (0..1) places it along the surface on flat ground too (0.1 near the left end), as on a slope
          var ta = anchorsOf(T).top,
            x0 = typeof frac === 'number' ? T.box.x + frac * T.box.w : ta[0];
          return [x0 + (p.dx || 0) * UNIT, ta[1] - (local.y + local.h)];
        };
        if (p.on) pos = placeOn(p.on, p.at);
        else if (p.above || p.below || p.left_of || p.right_of || p.hang_from) {
          var tid = p.above || p.below || p.left_of || p.right_of || p.hang_from,
            T = objs[tid];
          if (!T) throw new Error('scene: ' + o.id + ' placed relative to unknown "' + tid + '"');
          var g = gapOf(p.gap),
            A = anchorsOf(T);
          if (p.above) pos = [A.top[0] + (p.dx || 0) * UNIT, A.top[1] - g - (local.y + local.h)];
          if (p.below || p.hang_from) pos = [A.bottom[0] + (p.dx || 0) * UNIT, A.bottom[1] + g - local.y];
          if (p.left_of) pos = [A.left[0] - g - (local.x + local.w), A.left[1] + (p.dy || 0) * UNIT];
          if (p.right_of) pos = [A.right[0] + g - local.x, A.right[1] + (p.dy || 0) * UNIT];
          if (p.hang_from) items.push({ type: 'line', from: A.bottom, to: [pos[0], pos[1] + local.y], role: 'link' });
        } else if (p.inside) {
          var I = objs[p.inside];
          if (!I) throw new Error('scene: ' + o.id + ' inside unknown "' + p.inside + '"');
          var ib = I.box;
          pos =
            p.at === 'bottom' || p.at === 'floor'
              ? [
                  ib.x + ib.w / 2 + (p.dx || 0) * UNIT,
                  (I.points && I.points.floor ? add(I.pos, I.points.floor)[1] : ib.y + ib.h) - (local.y + local.h),
                ]
              : [ib.x + ib.w / 2, ib.y + ib.h / 2];
        } else if (p.from) {
          // from a point, at an angle (degrees, counter-clockwise from +x), a distance away
          var F = ref(objs, p.from),
            dv = dirVec(p.deg == null ? -90 : p.deg);
          pos = add(F, mul(dv, (p.dist == null ? 1.5 : p.dist) * UNIT));
        } else if (p.at) pos = mul(p.at, UNIT);
        var placed = transform(shape.items, pos, rotDeg),
          b = null;
        placed.forEach(function (it) {
          b = union(b, itemBox(it));
        });
        var O = { id: o.id, o: o, shape: shape, pos: pos, rot: rotDeg, local: local, box: b, points: shape.points };
        ['on', 'inside', 'hang_from'].forEach(function (k) {
          if (p[k]) related.push([o.id, p[k]]);
        }); // touching it, not just near it
        objs[o.id] = O;
        order.push(O);
        placed.forEach(function (it) {
          it.obj = o.id;
          items.push(it);
        });
        // a ready part's named pieces ("part": "person" in the preset) are objects too: "lift.person"
        var parts = {};
        placed.forEach(function (it) {
          if (it.part) parts[it.part] = union(parts[it.part], itemBox(it));
        });
        Object.keys(parts).forEach(function (pn) {
          var pb = parts[pn],
            pc = [pb.x + pb.w / 2, pb.y + pb.h / 2];
          objs[o.id + '.' + pn] = {
            id: o.id + '.' + pn,
            o: { id: o.id + '.' + pn, kind: 'part' },
            shape: {},
            pos: pc,
            rot: 0,
            local: box(-pb.w / 2, -pb.h / 2, pb.w, pb.h),
            box: pb,
          };
        });
        if (o.label)
          labels.push({ t: o.label, anchor: null, near: box(b.x - 6, b.y - 6, b.w + 12, b.h + 12), obj: o.id }); // beside it, never on it
        if (shape.inner) {
          var ctr = anchorsOf(O).center;
          labels.push({
            t: shape.inner,
            anchor: [ctr[0], ctr[1] + TEXT * 0.3],
            fixed: true,
            center: true,
            inside: true,
            obj: o.id,
          });
        }
        tag(items, i0, o.id);
        tag(labels, l0, o.id);
      });
      (sc.links || []).forEach(function (l, ix) {
        // string, rod or spring between two points
        var i0 = items.length,
          l0 = labels.length,
          a = ref(objs, l.from),
          b = ref(objs, l.to);
        if (l.kind === 'spring') items.push({ type: 'path', d: zigzag(a, b), role: 'link' });
        else items.push({ type: 'line', from: a, to: b, role: 'link', dashed: l.kind === 'dashed' });
        if (l.label) labels.push({ t: l.label, seg: [a, b] });
        tag(items, i0, elName(l, 'link', ix));
        tag(labels, l0, elName(l, 'link', ix));
      });
      (sc.paths || []).forEach(function (pa, ix) {
        // the path of a moving body (a projectile, a thrown ball): a curve
        var i0 = items.length,
          l0 = labels.length,
          a = ref(objs, pa.from),
          b = ref(objs, pa.to),
          m = pa.through ? ref(objs, pa.through) : null;
        var pts = [],
          n = 40,
          apex = null;
        if (m && Math.abs(a[0] - b[0]) > 1 && Math.abs(m[0] - a[0]) > 1 && Math.abs(m[0] - b[0]) > 1) {
          // under gravity the path is a parabola with a vertical axis: the one through the three points
          var y = function (x) {
            return (
              (a[1] * (x - m[0]) * (x - b[0])) / ((a[0] - m[0]) * (a[0] - b[0])) +
              (m[1] * (x - a[0]) * (x - b[0])) / ((m[0] - a[0]) * (m[0] - b[0])) +
              (b[1] * (x - a[0]) * (x - m[0])) / ((b[0] - a[0]) * (b[0] - m[0]))
            );
          };
          for (var k = 0; k <= n; k++) {
            var x = a[0] + ((b[0] - a[0]) * k) / n;
            pts.push([x, y(x)]);
          }
        } else {
          // rising `height` units above the higher end: a quadratic curve, which is a parabola too
          var top = Math.min(a[1], b[1]) - (pa.height == null ? 1 : pa.height) * UNIT,
            c = [(a[0] + b[0]) / 2, 2 * top - (a[1] + b[1]) / 2];
          for (var j = 0; j <= n; j++) {
            var t = j / n;
            pts.push(add(add(mul(a, (1 - t) * (1 - t)), mul(c, 2 * t * (1 - t))), mul(b, t * t)));
          }
        }
        pts.forEach(function (p) {
          if (!apex || p[1] < apex[1]) apex = p;
        });
        items.push({ type: 'curve', pts: pts, dashed: pa.dashed !== false, tone: pa.tone || 'muted', role: 'path' });
        if (pa.label) labels.push({ t: pa.label, anchor: apex, tone: pa.tone || 'muted' });
        tag(items, i0, elName(pa, 'path', ix));
        tag(labels, l0, elName(pa, 'path', ix));
      });
      (sc.vectors || []).forEach(function (v, ix) {
        // a force or velocity drawn on an object
        var O = objs[v.on];
        if (!O) {
          problems.push('vector on unknown "' + v.on + '"');
          return;
        }
        var i0 = items.length,
          l0 = labels.length;
        var d = vectorDir(v, O, objs),
          L = ({ s: 0.6, m: 0.9, l: 1.25 }[v.len] || (typeof v.len === 'number' ? v.len : 0.9)) * UNIT;
        var A = anchorsOf(O),
          start = v.from && A[v.from] ? A[v.from] : v.from === 'contact' ? contact(O, d) : A.center;
        if (v.from === 'edge' || (!v.from && O.shape.inner)) start = edgePoint(O, d); // a body with its name inside: from its edge
        if (v.from && A[v.from] && v.from !== 'center' && O.box.w > 20)
          start = add(start, mul(unit(sub(start, A.center)), 14)); // just outside that side, not on its line
        var end = add(start, mul(d, L)),
          gid = 'v' + groups.length;
        // components: the vector resolved, as a teacher draws it when the solution writes u cos θ / u sin θ or
        // mg sin θ / mg cos θ. `components: {x: "$u_x$", y: "$u_y$"}` resolves along the page's axes; `{along: …, normal: …}`
        // along the surface the object sits on and across it (an incline; level ground when there is none). Each value is
        // a label or {label, id, tone}. Each part is its own scene part (shown on its own word, answerable on the board).
        // A resolved vector stays where it is drawn (no sliding), so its parts always meet its tip; `readable`
        // recomputes them if the arrow is lengthened.
        var comps = v.components && typeof v.components === 'object' ? v.components : null,
          vid = comps ? 'vc' + ix : null;
        if (!comps) {
          // how far the arrow may slide sideways and still sit on its body (a dot: a little; a block: up to its half-width)
          // attached = its start stays within ~16 px of the body (or anywhere across a wide body)
          var nrm = rot(d, 90),
            half = Math.max(16, (Math.abs(nrm[0]) * O.box.w + Math.abs(nrm[1]) * O.box.h) / 2);
          // asked to start outside one side (`from: right`), it stays outside: sliding across that side put one of two arrows inside the lift and the other outside (Q38)
          var sideOut = v.from && A[v.from] && v.from !== 'center' && O.box.w > 20 ? unit(sub(start, A.center)) : null,
            across = sideOut ? nrm[0] * sideOut[0] + nrm[1] * sideOut[1] : 0;
          groups.push({
            id: gid,
            dir: nrm,
            lo: across > 0.7 ? 0 : across < -0.7 ? -24 : -half,
            hi: across > 0.7 ? 24 : across < -0.7 ? 0 : half,
            w: 0.004,
          });
          groups.push({ id: gid + 'L', dir: d, lo: -0.4 * L, hi: 0, w: 0.002 }); // and may be drawn up to 40% shorter
        }
        items.push({
          type: 'arrow',
          from: start,
          to: end,
          tone: v.tone || 'good',
          role: 'vector',
          obj: v.on,
          pg: comps ? undefined : [[gid], [gid, gid + 'L']],
          vid: vid,
        });
        if (v.label)
          labels.push({
            t: v.label,
            seg: [start, end],
            tip: end,
            tone: v.tone || 'good',
            pg: comps
              ? undefined
              : [
                  [gid, gid + 'L'],
                  [gid, gid + 'L'],
                ],
            rel: [v.on],
          });
        tag(items, i0, elName(v, 'vector', ix));
        tag(labels, l0, elName(v, 'vector', ix));
        if (comps)
          Object.keys(comps).forEach(function (ax) {
            var c = comps[ax],
              adir = compAxis(ax, O, objs);
            if (!c) return;
            if (!adir) {
              problems.push(
                'vector "' + elName(v, 'vector', ix) + '": unknown component axis "' + ax + '" (x, y, along, normal)',
              );
              return;
            }
            var co = typeof c === 'string' ? { label: c } : c,
              to = compTip(start, end, adir);
            var cl = len(sub(to, start)),
              vl = len(sub(end, start));
            if (cl < 6) return; // the vector has (almost) no part along this axis: nothing to draw
            // the vector already lies along this axis: the part IS the vector (drawing it again would sit on top of it)
            if (cl > 0.97 * vl) {
              notes.push(
                'vector "' +
                  elName(v, 'vector', ix) +
                  '" lies along ' +
                  ax +
                  ': its ' +
                  ax +
                  ' part is the vector itself, so it is not drawn again',
              );
              return;
            }
            var j0 = items.length,
              k0 = labels.length,
              tn = co.tone || v.tone || 'good';
            items.push({
              type: 'arrow',
              from: start,
              to: to,
              dashed: true,
              tone: tn,
              role: 'component',
              vid: vid,
              axis: ax,
              adir: adir,
              obj: v.on,
            });
            items.push({
              type: 'line',
              from: end,
              to: to,
              dashed: true,
              tone: 'muted',
              role: 'component-guide',
              vid: vid,
              axis: ax,
              adir: adir,
            });
            // its label starts beside the part's middle, outside the box the parts make (the inside is taken by the vector,
            // its angle and their labels), as a teacher writes it; past its tip it would sit on the line the part runs along
            if (co.label)
              labels.push({
                t: co.label,
                seg: [start, to],
                side: unit(sub(to, end)),
                tone: tn,
                rel: [v.on],
                vid: vid,
                axis: ax,
              });
            var nm = String(co.id != null ? co.id : co.label != null ? co.label : elName(v, 'vector', ix) + '_' + ax);
            tag(items, j0, nm);
            tag(labels, k0, nm);
          });
      });
      (sc.dims || []).forEach(function (dm, ix) {
        // a measured distance: arrowheads both ends, offset beside
        var i0 = items.length,
          l0 = labels.length,
          a = ref(objs, dm.from),
          b = ref(objs, dm.to),
          side = dirVec(dm.side || 'right'),
          off = mul(side, (dm.offset || 0.6) * UNIT);
        var axis = Math.abs(a[0] - b[0]) < Math.abs(a[1] - b[1]) ? 'v' : 'h';
        var p = axis === 'v' ? [Math.max(a[0], b[0]) + off[0], a[1]] : [a[0], Math.max(a[1], b[1]) + off[1]];
        var q = axis === 'v' ? [p[0], b[1]] : [b[0], p[1]];
        if (axis === 'v') p[0] = q[0] = (dm.side === 'left' ? Math.min(a[0], b[0]) : Math.max(a[0], b[0])) + off[0];
        items.push(
          { type: 'arrow', from: add(p, mul(unit(sub(q, p)), 0)), to: q, tone: 'muted', role: 'dim' },
          { type: 'arrow', from: q, to: p, tone: 'muted', role: 'dim' },
        );
        items.push(
          { type: 'line', from: a, to: p, dashed: true, tone: 'muted', role: 'dim' },
          { type: 'line', from: b, to: q, dashed: true, tone: 'muted', role: 'dim' },
        );
        if (dm.label) labels.push({ t: dimTex(dm.label), seg: [p, q] });
        tag(items, i0, elName(dm, 'dim', ix));
        tag(labels, l0, elName(dm, 'dim', ix));
      });
      (sc.angles || []).forEach(function (an, ix) {
        // an arc at a point between two directions
        var i0 = items.length,
          l0 = labels.length,
          own = elName(an, 'angle', ix),
          c = an.at ? (/\./.test(an.at) || objs[an.at] ? ref(objs, an.at) : null) : null;
        var O = an.of ? objs[an.of] : null;
        if (O && O.shape.corner) {
          c = add(O.pos, O.shape.corner);
          an = Object.assign(
            { from: O.o.side === 'left' ? 180 : 0, to: O.o.side === 'left' ? 180 - O.shape.angle : O.shape.angle },
            an,
          );
        }
        if (!c) {
          problems.push('angle: no point');
          return;
        }
        var r = (an.r || 0.45) * UNIT,
          a0 = an.from || 0,
          a1 = an.to || 30,
          pts = [];
        for (var k = 0; k <= 12; k++) {
          var aa = ((a0 + ((a1 - a0) * k) / 12) * Math.PI) / 180;
          pts.push([c[0] + r * Math.cos(aa), c[1] - r * Math.sin(aa)]);
        }
        items.push({ type: 'curve', pts: pts, tone: 'muted', role: 'angle', c: c, r: r }); // c, r: so a fit can keep it readable
        if (an.label) {
          var mid = (((a0 + a1) / 2) * Math.PI) / 180;
          labels.push({
            t: an.label,
            anchor: [c[0] + (r + 22) * Math.cos(mid), c[1] - (r + 22) * Math.sin(mid)],
            prefer: true,
          });
        }
        tag(items, i0, own);
        tag(labels, l0, own);
      });
      return {
        items: items,
        labels: labels,
        problems: problems,
        objs: objs,
        groups: groups,
        related: related,
        notes: notes,
      };
    }
    // A vector's part along one axis (a unit direction) ends here: the projection of its tip
    function compTip(s, e, adir) {
      var d = sub(e, s),
        k = d[0] * adir[0] + d[1] * adir[1];
      return add(s, mul(adir, k));
    }
    function compAxis(ax, O, objs) {
      if (ax === 'x') return [1, 0];
      if (ax === 'y') return [0, 1];
      if (ax === 'along' || ax === 'normal') return vectorDir({ dir: ax }, O, objs);
      return null;
    }
    function vectorDir(v, O, objs) {
      var d = v.dir || 'up';
      if (d === 'along' || d === 'against' || d === 'normal' || d === 'into') {
        // relative to the surface it sits on
        var S = O.o.place && O.o.place.on && objs[O.o.place.on];
        if (S && S.shape.slope) {
          var along = unit(sub(S.shape.slope.to, S.shape.slope.from)),
            n = unit(rot(along, -90));
          if (n[1] > 0) n = mul(n, -1);
          return d === 'along' ? along : d === 'against' ? mul(along, -1) : d === 'normal' ? n : mul(n, -1);
        }
        return d === 'normal' ? [0, -1] : d === 'into' ? [0, 1] : d === 'along' ? [1, 0] : [-1, 0];
      }
      var m = /^towards:(.+)$/.exec(d);
      if (m) return unit(sub(ref(objs, m[1]), anchorsOf(O).center));
      return dirVec(d);
    }
    function edgePoint(O, d) {
      // where a ray from the centre in direction d leaves the object, in its own (turned) frame
      var b = O.local,
        lc = [b.x + b.w / 2, b.y + b.h / 2],
        dl = rot(d, -(O.rot || 0));
      var tx = dl[0] ? b.w / 2 / Math.abs(dl[0]) : Infinity,
        ty = dl[1] ? b.h / 2 / Math.abs(dl[1]) : Infinity;
      return add(O.pos, rot(add(lc, mul(dl, Math.min(tx, ty))), O.rot || 0));
    }
    function contact(O, d) {
      return edgePoint(O, mul(d, -1));
    }
    function zigzag(a, b, nTurns) {
      var L = len(sub(b, a)),
        u = unit(sub(b, a)),
        n = rot(u, 90),
        turns = nTurns || Math.max(4, Math.round(L / 22)),
        lead = Math.min(18, L * 0.1),
        d = 'M' + a[0] + ' ' + a[1];
      var p = add(a, mul(u, lead));
      d += ' L' + p[0].toFixed(1) + ' ' + p[1].toFixed(1);
      for (var i = 1; i < turns; i++) {
        var q = add(add(a, mul(u, lead + ((L - 2 * lead) * i) / turns)), mul(n, i % 2 ? 12 : -12));
        d += ' L' + q[0].toFixed(1) + ' ' + q[1].toFixed(1);
      }
      var e = add(b, mul(u, -lead));
      d += ' L' + e[0].toFixed(1) + ' ' + e[1].toFixed(1) + ' L' + b[0] + ' ' + b[1];
      return d;
    }

    // ---------- graph ----------
    function compileGraph(g) {
      var W = (g.w || 4.4) * UNIT,
        H = (g.h || 3.4) * UNIT,
        x0 = g.x[0],
        x1 = g.x[1],
        y0 = g.y[0],
        y1 = g.y[1],
        fns = {};
      var X = function (x) {
          return ((x - x0) / (x1 - x0)) * W;
        },
        Y = function (y) {
          return H - ((y - y0) / (y1 - y0)) * H;
        };
      var ox = X(Math.max(x0, Math.min(0, x1))),
        oy = Y(Math.max(y0, Math.min(0, y1)));
      var items = [
        { type: 'arrow', from: [0, oy], to: [W + 20, oy], tone: 'muted', role: 'axis' },
        { type: 'arrow', from: [ox, H], to: [ox, -20], tone: 'muted', role: 'axis' },
      ];
      var labels = [];
      if (g.xlabel) labels.push({ t: g.xlabel, anchor: [W + 20, oy], gap: 12, valign: 'middle', fixed: true });
      if (g.ylabel) labels.push({ t: g.ylabel, anchor: [ox, -20], align: 'center', valign: 'above', fixed: true });
      if (g.origin)
        labels.push({
          t: g.origin,
          anchor: [ox, oy],
          align: 'right',
          gap: 8,
          valign: 'below',
          fixed: true,
          tone: 'muted',
        }); // "O" at the corner, as the question's figure has it
      tag(items, 0, 'axes');
      tag(labels, 0, 'axes');
      var ylo = y0 - (y1 - y0) * 0.05,
        yhi = y1 + (y1 - y0) * 0.05,
        dotAt = function (P, open, tone) {
          // the pen has no fill: rings this small read as solid
          if (open) items.push({ type: 'circle', c: P, r: 8, tone: tone, role: 'point', open: true });
          else
            items.push(
              { type: 'circle', c: P, r: 4, tone: tone, role: 'point' },
              { type: 'circle', c: P, r: 1.5, tone: tone, role: 'point' },
            );
        };
      (g.curves || []).forEach(function (c, ix) {
        var i0 = items.length,
          l0 = labels.length,
          n = 60,
          pts = [],
          own = elName(c, 'curve', ix),
          tone = c.tone || 'good';
        var stroke = function (run) {
          // one continuous stroke; a curve with no break is one item, as it always was
          var ps = run.map(function (p) {
            return [X(p[0]), Y(p[1])];
          });
          pts = pts.concat(ps);
          if (ps.length > 1) items.push({ type: 'curve', pts: ps, tone: tone, role: 'curve', dashed: c.dashed });
        };
        if (c.pieces) {
          c.pieces.forEach(function (pc) {
            var f = LC.compileExpr(pc.f),
              e = (pc.x[1] - pc.x[0]) * 1e-6,
              a = pc.x[0] + e,
              b = pc.x[1] - e; // just inside: a floor(x) piece must not touch its next step
            curveRuns(f, a, b, n, ylo, yhi).forEach(stroke);
            (pc.ends || []).forEach(function (end, k) {
              if (end !== 'open' && end !== 'closed') return;
              var xe = k ? b : a,
                ye = f(xe);
              if (isFinite(ye) && ye >= ylo && ye <= yhi)
                dotAt([X(k ? pc.x[1] : pc.x[0]), Y(ye)], end === 'open', tone);
            });
          });
          fns[own] = function (x) {
            for (var i = 0; i < c.pieces.length; i++)
              if (x >= c.pieces[i].x[0] && x <= c.pieces[i].x[1]) return LC.compileExpr(c.pieces[i].f)(x);
            return NaN;
          };
        } else if (c.tx != null) {
          // a parametric curve: the parameter is written x, the formula language's one variable
          var fx = LC.compileExpr(c.tx),
            fy = LC.compileExpr(c.ty),
            t = c.t || [0, 1],
            run = null;
          for (var q = 0; q <= 120; q++) {
            var tv = t[0] + ((t[1] - t[0]) * q) / 120,
              xv = fx(tv),
              yv = fy(tv),
              inW =
                isFinite(xv) &&
                isFinite(yv) &&
                xv >= x0 - (x1 - x0) * 0.05 &&
                xv <= x1 + (x1 - x0) * 0.05 &&
                yv >= ylo &&
                yv <= yhi;
            if (!inW) {
              if (run) stroke(run);
              run = null;
              continue;
            }
            (run = run || []).push([xv, yv]);
          }
          if (run) stroke(run);
        } else {
          var f = LC.compileExpr(c.f),
            a = c.x ? c.x[0] : x0,
            b = c.x ? c.x[1] : x1;
          curveRuns(f, a, b, n, ylo, yhi).forEach(stroke);
          fns[own] = f;
        }
        // `labelAt: "left"` (2026-11-21, Q144: "x + 2y = 5" at the line's right end was cut by the box edge unless the window was widened past the data):
        // the label starts from the curve's left part instead (a fifth of the way along). None, or "right", is the right end as ever.
        if (c.label && pts.length)
          labels.push({
            t: c.label,
            anchor: pts[Math.floor(pts.length * (c.labelAt === 'left' ? 0.2 : 0.8))],
            tone: tone,
          });
        tag(items, i0, own);
        tag(labels, l0, own);
      });
      (g.asymptotes || []).forEach(function (as, ix) {
        var i0 = items.length,
          l0 = labels.length,
          vert = as.x != null,
          a = vert ? [X(as.x), 0] : [0, Y(as.y)],
          b = vert ? [X(as.x), H] : [W, Y(as.y)];
        items.push({ type: 'line', from: a, to: b, dashed: true, tone: as.tone || 'muted', role: 'asymptote' });
        if (as.label) labels.push({ t: as.label, anchor: vert ? a : b });
        var own = elName(as, 'asymptote', ix);
        tag(items, i0, own);
        tag(labels, l0, own);
      });
      (g.shade || []).forEach(function (sh, ix) {
        var f0,
          f1,
          xr = sh.x || [x0, x1],
          own = elName(sh, 'shade', ix);
        if (sh.under != null) {
          f0 = fns[sh.under];
          f1 = function () {
            return 0;
          };
          if (!f0) throw new Error('graph.shade: no curve "' + sh.under + '"');
        } else {
          f0 = fns[sh.between[0]];
          f1 = fns[sh.between[1]];
          if (!f0 || !f1) throw new Error('graph.shade: no curve "' + (f0 ? sh.between[1] : sh.between[0]) + '"');
        }
        var inside = function (m) {
          var xv = x0 + (m[0] / W) * (x1 - x0),
            yv = y1 - (m[1] / H) * (y1 - y0),
            a = f0(xv),
            b = f1(xv);
          return (
            xv >= xr[0] && xv <= xr[1] && isFinite(a) && isFinite(b) && yv >= Math.min(a, b) && yv <= Math.max(a, b)
          );
        };
        var hs = hatchLines(
          inside,
          box(X(xr[0]), 0, X(xr[1]) - X(xr[0]), H),
          sh.gap || HATCH_GAP,
          sh.deg == null ? HATCH_DEG : sh.deg,
          sh.tone,
          own,
        );
        if (!hs.length) throw new Error('graph.shade: the region "' + own + '" is empty');
        hs.forEach(function (h) {
          items.push(h);
        });
        if (sh.label) labels.push({ t: sh.label, anchor: hs[Math.floor(hs.length / 2)].from, el: own });
      });
      (g.points || []).forEach(function (p, ix) {
        var P = [X(p.x), Y(p.y)],
          i0 = items.length,
          l0 = labels.length,
          gd = p.guides === false ? 'none' : p.guides === 'x' || p.guides === 'y' ? p.guides : 'both';
        // the point's dot: `dot` asks the player to draw it solid and wider than the curve's stroke it sits on (js/lesson5.js diagramItem). It
        // was one plain ring of r 5, hidden inside the line it marks, so a lesson that said "the two dots" showed none (playerwave 2026-11-14,
        // Q142). Laid out as that same ring (r 5), so no label or scale moves (a wider dot here moved Q83's labels: pairwise BLOCK).
        items.push({ type: 'circle', c: P, r: 5, role: 'point', dot: true, tone: p.tone });
        if (p.ring) items.push({ type: 'circle', c: P, r: 15, tone: p.tone || 'good', role: 'mark' }); // the teacher's circle round it
        // guides: both (default) | x (down to the x axis only) | y (across to the y axis only) | false (none)
        if (gd === 'both' || gd === 'x')
          items.push({ type: 'line', from: P, to: [P[0], oy], dashed: true, tone: 'muted', role: 'guide' });
        if (gd === 'both' || gd === 'y')
          items.push({ type: 'line', from: P, to: [ox, P[1]], dashed: true, tone: 'muted', role: 'guide' });
        if (p.label) labels.push({ t: p.label, anchor: P });
        if (p.xtick)
          labels.push({ t: p.xtick, anchor: [P[0], oy], align: 'center', valign: 'below', fixed: true, tone: p.tone });
        if (p.ytick)
          labels.push({ t: p.ytick, anchor: [ox, P[1]], align: 'right', gap: 10, valign: 'middle', fixed: true });
        tag(items, i0, elName(p, 'point', ix));
        tag(labels, l0, elName(p, 'point', ix));
      });
      // A marked point has to lie on the curve it sits on: each point whose x falls inside a plotted curve's range must match one of those curves there.
      // Nothing else tied what the lesson labels to what the formula draws, so a curve read wrongly (-x^2 as (-x)^2) put the peak's dot off the arch and
      // reached a student's board (Q83, 2026-11-08). `free: 1` on a point says it is meant to stand off the curves.
      var offCurve = [],
        explicit = (g.curves || []).filter(function (c) {
          return typeof c.f === 'string' && !c.pieces;
        });
      (g.points || []).forEach(function (p, ix) {
        if (p.free || typeof p.x !== 'number' || typeof p.y !== 'number') return;
        var near = explicit.filter(function (c) {
          var r = c.x || [x0, x1];
          return p.x >= r[0] - 1e-9 && p.x <= r[1] + 1e-9;
        });
        if (!near.length) return;
        var got = near.map(function (c) {
            return LC.compileExpr(c.f)(p.x);
          }),
          tol = Math.max(1e-6, (y1 - y0) * 0.02);
        if (
          !got.some(function (v) {
            return isFinite(v) && Math.abs(v - p.y) <= tol;
          })
        )
          offCurve.push({
            at: 'graph.points[' + ix + ']',
            code: 'point-off-curve',
            msg:
              'graph.points[' +
              ix +
              ']: the point (' +
              p.x +
              ', ' +
              p.y +
              ') is not on any curve there (the curve gives y = ' +
              got
                .filter(isFinite)
                .map(function (v) {
                  return +v.toFixed(3);
                })
                .join(' or ') +
              '); fix the point, or the formula, or mark it free: 1',
          });
      });
      return {
        items: items,
        labels: labels,
        problems: [],
        errors: offCurve,
        frame: {
          T: function (p) {
            return [X(p[0]), Y(p[1])];
          },
          X: X,
          Y: Y,
          Sx: W / (x1 - x0),
          Sy: H / (y1 - y0),
          inv: function (m) {
            return [x0 + (m[0] / W) * (x1 - x0), y1 - (m[1] / H) * (y1 - y0)];
          },
        },
      };
    }
    // `overlay` draws on a graph's own axes, merged before the one `solve`, so labels avoid each other across the two.
    function applyOverlay(r, scene, opts) {
      r.errors = r.errors || [];
      (scene.overlay || []).forEach(function (ov, i) {
        var at = 'overlay[' + i + ']',
          got;
        if (ov.sketch != null) {
          got = compileSketch(ov.sketch, { inline: scene.parts, presets: opts.presets, frame: r.frame });
          got.errors.forEach(function (e) {
            r.errors.push({ at: at + '.' + e.at, code: e.code, msg: at + ': ' + e.msg });
          });
        } else {
          got = compileScene(
            {
              objects: ov.objects,
              links: ov.links,
              vectors: ov.vectors,
              dims: ov.dims,
              angles: ov.angles,
              paths: ov.paths,
              parts: scene.parts,
            },
            opts.presets || {},
            opts.icons,
          );
          var d = r.frame.T(ov.pin);
          got.items = got.items.map(function (it) {
            var c = move(it, d);
            ['g', 'pg', 'obj', 'el', 'role'].forEach(function (k) {
              if (it[k] !== undefined) c[k] = it[k];
            });
            return c;
          });
          got.labels.forEach(function (L) {
            if (L.anchor) L.anchor = add(L.anchor, d);
            if (L.tip) L.tip = add(L.tip, d);
            if (L.seg)
              L.seg = L.seg.map(function (p) {
                return add(p, d);
              });
            if (L.near) L.near = box(L.near.x + d[0], L.near.y + d[1], L.near.w, L.near.h);
          });
          (got.problems || []).forEach(function (p) {
            r.errors.push({ at: at, code: 'compile', msg: at + ': ' + p });
          });
          r.groups = (r.groups || []).concat(got.groups || []);
          r.related = (r.related || []).concat(got.related || []);
        }
        r.items = r.items.concat(got.items);
        r.labels = r.labels.concat(got.labels);
        r.notes = (r.notes || []).concat(got.notes || []);
      });
      return r;
    }

    // ---------- circuit: a pen walking a grid ----------
    // The symbols are data now (guides/diagram-presets.json `parts`, ADR 0033), drawn along +x from 0 to `span`, centred
    // on the wire. A plain wire stays here: it is the absence of a part. Node loads the file when this file loads; the
    // player calls setParts from the statement that loads the presets. Until then CATALOGUE is null, and a circuit
    // refuses rather than drawing plain wire where a resistor should be: a failed fetch must not draw a wrong circuit.
    var CATALOGUE = null,
      LOADED_PRESETS = null;
    function setParts(parts, presets) {
      CATALOGUE = parts || {};
      if (presets) LOADED_PRESETS = presets;
      return true;
    }
    function partOf(name, inline) {
      // a scene's own definition wins, then the catalogue
      if (inline && has(inline, name)) return inline[name];
      var d = CATALOGUE && has(CATALOGUE, name) ? CATALOGUE[name] : null;
      if (d && d.alias) return has(CATALOGUE, d.alias) ? CATALOGUE[d.alias] : null;
      return d;
    }
    // A part's fingerprint: everything but its approval, keys in a stable order. FNV-1a run twice with different starts:
    // it detects an edit after approval; it isn't a security hash. Python asks for it through tools/lesson_core_cli.js,
    // so there's one rule.
    function stableJSON(v) {
      if (Array.isArray(v)) return '[' + v.map(stableJSON).join(',') + ']';
      if (isObj(v))
        return (
          '{' +
          Object.keys(v)
            .sort()
            .map(function (k) {
              return JSON.stringify(k) + ':' + stableJSON(v[k]);
            })
            .join(',') +
          '}'
        );
      return JSON.stringify(v);
    }
    function partHash(def) {
      var c = {};
      Object.keys(def || {}).forEach(function (k) {
        if (k !== 'approved' && k !== 'uses') c[k] = def[k];
      });
      var str = stableJSON(c),
        h1 = 2166136261,
        h2 = 2166136261 ^ 0x9e3779b9;
      for (var i = 0; i < str.length; i++) {
        var ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 16777619);
        h2 = Math.imul(h2 ^ (ch + 31), 16777619);
      }
      return ('00000000' + (h1 >>> 0).toString(16)).slice(-8) + ('00000000' + (h2 >>> 0).toString(16)).slice(-8);
    }
    // May the catalogue's copy be drawn? Migrated symbols were already the engine's; anything else needs a person's
    // approval of exactly this drawing, so an edit after approval stops it until someone looks again.
    function partAllowed(def) {
      if (!def) return false;
      if (def.source === 'migrated') return true;
      return !!(def.approved && def.approved.by && def.approved.hash === partHash(def));
    }
    function partNames() {
      return ['wire'].concat(Object.keys(CATALOGUE || {}));
    }
    // A part's drawing in its own pixels, y down: {items, ports: {name: [x, y]}}
    function partLocal(def, args, presets) {
      if (def.sketch) {
        var r = compileSketch(def.sketch, {
          asPart: true,
          span: def.span,
          ports: def.ports,
          args: Object.assign({}, def.params || {}, args || {}),
          presets: presets,
        });
        if (r.errors.length) throw new Error(r.errors[0].msg);
        return { items: r.items, ports: r.ports };
      }
      var items = expand(def.items || [], Object.assign({}, def.params || {}, args || {}), presets || {}),
        ports = {};
      if (isObj(def.ports))
        Object.keys(def.ports).forEach(function (k) {
          ports[k] = def.ports[k];
        });
      return { items: items, ports: ports };
    }
    // As an object in a scene: centred on its own bounds like a preset, its ports usable as points (`d.a`), `w` units wide
    function partShape(o, def, presets) {
      var L = partLocal(def, o.args, presets),
        b = null;
      L.items.forEach(function (it) {
        b = union(b, itemBox(it));
      });
      if (!b) return { items: [{ type: 'rect', x: -40, y: -25, w: 80, h: 50 }], unknown: true };
      var k = o.w ? (o.w * UNIT) / Math.max(b.w, 1) : 1,
        c = [(b.x + b.w / 2) * k, (b.y + b.h / 2) * k];
      return {
        items: L.items.map(function (it) {
          return LC.placeItem(it, mul(c, -1), k, 0);
        }),
        points: mapPoints(
          Object.keys(L.ports).reduce(function (m, n) {
            m[n] = mul(L.ports[n], k);
            return m;
          }, {}),
          c,
        ),
      };
    }
    function compileCircuit(cz, inline) {
      var at = [0, 0],
        nodes = {},
        items = [],
        labels = [],
        problems = [],
        U = 1.6 * UNIT;
      (cz.path || []).forEach(function (st, ix) {
        var i0 = items.length,
          l0 = labels.length;
        step(st);
        var own = String(st.id || st.label || (st.el ? st.el + (ix + 1) : st.node || 'wire' + (ix + 1)));
        tag(items, i0, own);
        tag(labels, l0, own);
      });
      function step(st) {
        if (st.node) {
          nodes[st.node] = at.slice();
          if (st.show) {
            items.push({ type: 'circle', c: at.slice(), r: 5, role: 'node' });
            labels.push({ t: st.node, anchor: at.slice() });
          }
        }
        if (st.from) {
          if (!nodes[st.from]) {
            problems.push('circuit: no node ' + st.from);
            return;
          }
          at = nodes[st.from].slice();
        }
        if (!st.go) return;
        var d = dirVec(st.go),
          L = (st.len || 1) * U,
          to = add(at, mul(d, L));
        if (st.to) {
          if (!nodes[st.to]) problems.push('circuit: no node ' + st.to);
          else {
            to = nodes[st.to].slice();
            if (Math.abs(to[0] - at[0]) > 1 && Math.abs(to[1] - at[1]) > 1 && (d[0] === 0 || d[1] === 0)) {
              // a straight wire to a node not in line: along `go` first, then turn (a diagonal `go` stays diagonal)
              var corner = Math.abs(d[0]) > 0 ? [to[0], at[1]] : [at[0], to[1]];
              if (!st.el) {
                items.push({ type: 'line', from: at, to: corner, role: 'wire' });
                at = corner;
              } else {
                items.push({ type: 'line', from: corner, to: to, role: 'wire' });
                to = corner;
              }
            }
          }
        }
        var seg = sub(to, at),
          segL = len(seg),
          ang = (Math.atan2(-seg[1], seg[0]) * 180) / Math.PI;
        var name = st.el || 'wire',
          def = name === 'wire' ? null : partOf(name, inline),
          span = (def && def.span) || 100;
        if (name !== 'wire' && !CATALOGUE && !(inline && has(inline, name)))
          throw new Error('circuit: the parts catalogue is not loaded');
        if (name !== 'wire' && !def) problems.push('circuit: unknown part ' + st.el);
        else if (def && !def.span) {
          problems.push('circuit: part ' + name + ' has no span, so it cannot sit on a wire');
          def = null;
        }
        var drawn = def ? partLocal(def).items : [],
          k = Math.min(1, segL / span);
        if (!drawn.length) items.push({ type: 'line', from: at, to: to, role: 'wire' });
        else {
          var mid = add(at, mul(seg, 0.5)),
            start = add(mid, mul(unit(seg), -(span / 2) * k));
          items.push(
            { type: 'line', from: at, to: start, role: 'wire' },
            { type: 'line', from: add(mid, mul(unit(seg), (span / 2) * k)), to: to, role: 'wire' },
          );
          drawn.forEach(function (it) {
            var p = LC.placeItem(it, start, k, -ang);
            if (p.type === 'text') {
              p.at = add(start, rot(sub(it.at, [0, 0]), -ang));
              p.at = [p.at[0] - 4, p.at[1]];
            }
            items.push(p);
          });
          var letter = def && def.letter;
          if (st.label && st.label !== letter)
            labels.push({
              t: st.label,
              seg: [add(mid, mul(unit(seg), -40)), add(mid, mul(unit(seg), 40))],
              away: true,
            });
        }
        at = to;
      }
      return { items: items, labels: labels, problems: problems };
    }

    // ---------- optics: principal rays from the formula ----------
    function compileOptics(op) {
      var kind = op.element || 'convex-lens',
        f = op.f,
        u = op.u,
        h = op.h || 1,
        mirror = /mirror/.test(kind);
      var v = mirror ? 1 / (1 / f - 1 / u) : 1 / (1 / f + 1 / u),
        m = mirror ? -v / u : v / u,
        hi = m * h;
      var xs = [u, v, f, -f, 2 * f, -2 * f].filter(isFinite),
        lo = Math.min.apply(null, xs.concat([0])) * 1.15,
        hiX = Math.max.apply(null, xs.concat([0])) * 1.15;
      var span = Math.max(hiX - lo, 1),
        S = (5.2 * UNIT) / span,
        hs = Math.max(Math.abs(h), Math.abs(hi), 0.01),
        V = (1.2 * UNIT) / hs;
      var X = function (x) {
          return (x - lo) * S;
        },
        Y = function (y) {
          return -y * V;
        },
        P = function (x, y) {
          return [X(x), Y(y)];
        };
      var items = [{ type: 'line', from: P(lo, 0), to: P(hiX, 0), dashed: true, tone: 'muted', role: 'axis' }],
        labels = [],
        E = 1.6 * UNIT;
      if (/lens/.test(kind)) {
        var bulge = /convex/.test(kind) ? 26 : -18;
        items.push({
          type: 'path',
          d:
            'M' +
            X(0) +
            ' ' +
            -E +
            ' Q' +
            (X(0) + bulge) +
            ' 0 ' +
            X(0) +
            ' ' +
            E +
            ' Q' +
            (X(0) - bulge) +
            ' 0 ' +
            X(0) +
            ' ' +
            -E +
            ' Z',
          role: 'element',
        });
      } else
        items.push({
          type: 'path',
          d:
            'M' +
            (X(0) + (/concave/.test(kind) ? 14 : -14)) +
            ' ' +
            -E +
            ' Q' +
            (X(0) + (/concave/.test(kind) ? -14 : 14)) +
            ' 0 ' +
            (X(0) + (/concave/.test(kind) ? 14 : -14)) +
            ' ' +
            E,
          role: 'element',
        });
      items.push({ type: 'arrow', from: P(u, 0), to: P(u, h), role: 'object' });
      if (isFinite(v))
        items.push({
          type: 'arrow',
          from: P(v, 0),
          to: P(v, hi),
          role: 'image',
          dashed: mirror ? v > 0 : v < 0,
          tone: 'accent',
        });
      [
        [f, 'F'],
        [mirror ? f : -f, mirror ? null : 'F'],
        [2 * f, '2F'],
        [mirror ? 2 * f : -2 * f, mirror ? null : '2F'],
      ].forEach(function (q) {
        if (!q[1] || !isFinite(q[0])) return;
        items.push({ type: 'circle', c: P(q[0], 0), r: 4, role: 'mark' });
        labels.push({ t: q[1], anchor: P(q[0], 0), align: 'center', valign: 'below', vgap: 10, fixed: true });
      });
      if (op.labels !== false) {
        labels.push({ t: op.objectLabel || 'O', anchor: P(u, h) });
        if (isFinite(v)) labels.push({ t: op.imageLabel || 'I', anchor: P(v, hi), tone: 'accent' });
      }
      // rays: parallel → through focus; through the centre (lens) / centre of curvature (mirror) undeviated
      var top = P(u, h),
        ext = function (a, b, k) {
          return add(a, mul(sub(b, a), k));
        };
      if (isFinite(v)) {
        var img = P(v, hi),
          atLens = P(0, h);
        items.push({ type: 'line', from: top, to: atLens, tone: 'good', role: 'ray' });
        items.push({
          type: 'line',
          from: atLens,
          to: (mirror ? v < 0 : v > 0) ? img : ext(atLens, P(mirror ? f : f, 0), mirror ? 1.6 : -1.6),
          tone: 'good',
          role: 'ray',
        });
        if (!mirror)
          items.push({ type: 'line', from: top, to: v > 0 ? img : ext(top, P(0, 0), 1.6), tone: 'good', role: 'ray' });
        if (mirror ? v > 0 : v < 0)
          items.push({ type: 'line', from: atLens, to: img, dashed: true, tone: 'muted', role: 'ray' });
      }
      items.forEach(function (it) {
        if (it.el == null) it.el = it.role === 'mark' ? 'marks' : it.role === 'ray' ? 'rays' : it.role;
      });
      labels.forEach(function (L) {
        if (L.el == null)
          L.el = L.t === (op.objectLabel || 'O') ? 'object' : L.t === (op.imageLabel || 'I') ? 'image' : 'marks';
      });
      return { items: items, labels: labels, problems: [], facts: { v: v, m: m } };
    }

    // ---------- geometry: points from coordinates or constructions ----------
    function compileGeometry(g) {
      var P = {},
        problems = [],
        circles = {};
      var get = function (n) {
        if (!P[n]) throw new Error('geometry: no point ' + n);
        return P[n];
      };
      Object.keys(g.points || {}).forEach(function (n) {
        var s = g.points[n];
        try {
          if (Array.isArray(s)) P[n] = [s[0], s[1]];
          else if (s.mid) P[n] = mul(add(get(s.mid[0]), get(s.mid[1])), 0.5);
          else if (s.polar)
            P[n] = add(get(s.polar[0]), [
              s.polar[1] * Math.cos((s.polar[2] * Math.PI) / 180),
              s.polar[1] * Math.sin((s.polar[2] * Math.PI) / 180),
            ]);
          else if (s.foot) {
            var p = get(s.foot[0]),
              a = get(s.foot[1]),
              b = get(s.foot[2]),
              ab = sub(b, a),
              t = ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / (ab[0] * ab[0] + ab[1] * ab[1]);
            P[n] = add(a, mul(ab, t));
          } else if (s.on) {
            var c = (g.circles || []).filter(function (cc) {
              return cc.c === s.on || cc.name === s.on;
            })[0];
            var o = get(c.c),
              r = c.r != null ? c.r : len(sub(get(c.through), o));
            P[n] = add(o, [r * Math.cos((s.deg * Math.PI) / 180), r * Math.sin((s.deg * Math.PI) / 180)]);
          } else if (s.triangle) {
            // {triangle: [A, B], sides: [AC, BC]} → the third vertex above AB
            var A = get(s.triangle[0]),
              B = get(s.triangle[1]),
              c2 = len(sub(B, A)),
              b1 = s.sides[0],
              a1 = s.sides[1],
              x = (b1 * b1 - a1 * a1 + c2 * c2) / (2 * c2),
              y = Math.sqrt(Math.max(0, b1 * b1 - x * x)),
              ux = unit(sub(B, A));
            P[n] = add(A, add(mul(ux, x), mul([-ux[1], ux[0]], y)));
          } else problems.push('geometry: cannot place ' + n);
        } catch (e) {
          problems.push(String(e.message));
        }
      });
      var all = Object.keys(P).map(function (k) {
        return P[k];
      });
      (g.circles || []).forEach(function (c) {
        if (P[c.c]) {
          var r = c.r != null ? c.r : len(sub(get(c.through), P[c.c]));
          all.push(add(P[c.c], [r, r]), add(P[c.c], [-r, -r]));
        }
      });
      var xs = all.map(function (p) {
          return p[0];
        }),
        ys = all.map(function (p) {
          return p[1];
        });
      var minX = Math.min.apply(null, xs),
        maxX = Math.max.apply(null, xs),
        minY = Math.min.apply(null, ys),
        maxY = Math.max.apply(null, ys);
      var S = (4 * UNIT) / Math.max(maxX - minX, maxY - minY, 1e-6),
        T = function (p) {
          return [(p[0] - minX) * S, (maxY - p[1]) * S];
        }; // maths y-up → screen
      var items = [],
        labels = [];
      (g.circles || []).forEach(function (c) {
        if (!P[c.c]) return;
        var r = c.r != null ? c.r : len(sub(get(c.through), P[c.c]));
        items.push({ type: 'circle', c: T(P[c.c]), r: r * S, role: 'shape', el: String(c.name || 'circle ' + c.c) });
      });
      (g.segments || []).forEach(function (s) {
        try {
          items.push({
            type: 'line',
            from: T(get(s[0])),
            to: T(get(s[1])),
            dashed: s[2] === 'dashed',
            role: 'shape',
            el: s[0] + s[1],
          });
        } catch (e) {
          problems.push(String(e.message));
        }
      });
      (g.angles || []).forEach(function (an, ix) {
        var i0 = items.length,
          l0 = labels.length;
        try {
          var at = get(an.at),
            d0 = unit(sub(get(an.from), at)),
            d1 = unit(sub(get(an.to), at)),
            r = ((an.r || 0.12) * 4 * UNIT) / S;
          var a0 = Math.atan2(d0[1], d0[0]),
            a1 = Math.atan2(d1[1], d1[0]);
          if (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
          if (a0 - a1 > Math.PI) a1 += 2 * Math.PI;
          var pts = [];
          if (an.right) {
            var q1 = add(at, mul(d0, r)),
              q2 = add(add(at, mul(d0, r)), mul(d1, r)),
              q3 = add(at, mul(d1, r));
            pts = [T(q1), T(q2), T(q3)];
          } else
            for (var k = 0; k <= 10; k++) {
              var aa = a0 + ((a1 - a0) * k) / 10;
              pts.push(T(add(at, [r * Math.cos(aa), r * Math.sin(aa)])));
            }
          items.push({ type: 'curve', pts: pts, tone: 'muted', role: 'angle' });
          if (an.label) {
            var am = (a0 + a1) / 2;
            labels.push({
              t: an.label,
              anchor: T(add(at, [r * 1.9 * Math.cos(am), r * 1.9 * Math.sin(am)])),
              prefer: true,
            });
          }
        } catch (e) {
          problems.push(String(e.message));
        }
        tag(items, i0, elName(an, 'angle', ix));
        tag(labels, l0, elName(an, 'angle', ix));
      });
      Object.keys(P).forEach(function (n) {
        if ((g.hide || []).indexOf(n) < 0) {
          items.push({ type: 'circle', c: T(P[n]), r: 4, role: 'point', el: n });
          labels.push({ t: n, anchor: T(P[n]), point: true, el: n });
        }
      });
      (g.labels || []).forEach(function (l) {
        try {
          var a = get(l.on[0]),
            b = get(l.on[1]);
          labels.push({ t: l.t, seg: [T(a), T(b)], el: String(l.id || l.on[0] + l.on[1]) });
        } catch (e) {
          problems.push(String(e.message));
        }
      });
      return { items: items, labels: labels, problems: problems };
    }

    // ---------- sketch: a small construction language (ADR 0033) ----------
    // For a picture no family knows. The scene names points by how they are constructed (a midpoint, a foot, where two
    // lines meet, where a ray refracts) and strokes between them, so the geometry is exact and the optimiser only moves
    // labels. y points up, sizes are in the scene's own units, and the whole thing is scaled into its box. It is data:
    // nothing here runs what a scene says, and a scene's `assert`s can refuse a drawing that isn't what it claims.
    // A sketch that fails draws nothing at all, stamped or not: no old scene can be a sketch.
    var SIDES = ['left', 'right', 'above', 'below']; // the sides a label may be asked to sit on (`labelAt`; `center` and none are not sides)
    var SKETCH_TYPES = [
      'line',
      'arrow',
      'poly',
      'circle',
      'arc',
      'curve',
      'plot',
      'ticks',
      'shade',
      'text',
      'dim',
      'angle',
      'coil',
      'zig',
      'dot',
      'use',
      'mirror',
      'flight',
      'outof',
      'into',
      'wedge',
      'hashed',
    ];
    var SKETCH_COMMON = ['id', 'label', 'labelAt', 'group', 'tone', 'dashed', 'optional', 'replaces'];
    var SKETCH_KEYS = {
      line: [],
      arrow: [],
      poly: ['closed', 'ghost'],
      circle: ['ghost'],
      arc: ['head'],
      curve: ['head'],
      plot: ['x', 'y', 't', 'head', 'n'],
      ticks: ['n', 'len', 'side', 'labels'],
      shade: ['gap', 'deg'],
      text: ['size'],
      dim: ['axis', 'offset'],
      angle: ['r', 'right', 'reflex'],
      coil: ['n', 'r'],
      zig: ['n'],
      dot: ['open'],
      use: ['at', 'to', 'rot', 'scale', 'w', 'args'],
      mirror: ['axis'],
      flight: ['stop', 'end', 'name', 'head'],
      outof: ['field'],
      into: ['field'],
      wedge: [],
      hashed: [],
    };
    // A bond out of the page's plane (owner 2026-11-13, Q81: the published board drew a methyl and an H "behind" with a plain dashed
    // line, the dashed look of the mirror line in the same picture; later drafts dropped it, because the engine had no way to say it).
    // Chemistry's own convention: `{wedge: [A, B]}` a solid wedge, the bond from A coming towards you; `{hashed: [A, B]}` a hashed
    // wedge, going away. Narrow at A (the atom in the plane, a ring carbon), wide at B (the group). Its width is fixed on the board
    // (WEDGE_W px at the wide end, about 9 px at the laptop's 0.55x; `wedgeMarks` in `readable` sets it after the fit), so a big
    // scene can't shrink it to a line. The pen has no fill: a solid wedge is its outline and a fan of strokes from A close enough to
    // read as solid; a hashed one is strokes ACROSS the bond, growing from A to B, never dashes along it (a dashed line is a
    // construction, an axis, a mirror). A plain dashed bond from a ring atom to a group meant as stereo is `stereo-as-dash`.
    var WEDGE_W = 16,
      WEDGE_FAN = 4,
      HASH_GAP = 10,
      HASH_MIN = 4,
      WEDGE_N = 0;
    // A direction square to the page, AT a point (owner 2026-11-13, Q79 rh5/rh6): the axis through a disc's centre, a pivot's axle, a
    // current in a wire seen end-on, a field into the page. The engine had no way to say it, so writers built it by hand from a small
    // circle and a dot at a free point, and put it beside the picture, where it says nothing about the point it is about. Now:
    //   `{outof: P}` = ⊙ (a ring with a dot), `{into: P}` = ⊗ (a ring with a cross), drawn CENTRED on P at a fixed size on the board
    //   (PAGE_R px, about 8 px at the laptop's 0.55×; `readable` sets it after the fit, so a big scene can't shrink it to a speck).
    //   It is the point's own mark, so it may sit over the strokes through P; its label goes beside it, placed clear of strokes.
    //   It must sit on a point the picture uses (a centre, a line's end or a point on it, a corner, a pivot): PAGE_TOL of the
    //   picture's size. Off every such point it is refused ('direction-off-point'); `field: 1` marks a uniform field's spread marks,
    //   which are about a region, not a point.
    // The old hand-built form (a circle at most PAGE_LOOK of the picture's size with a dot, or a cross, at its centre) is held to the
    // same rule: off every point it is refused with the same message, on one it still draws and a note says to use the primitive.
    var PAGE_R = 15,
      PAGE_DOT = 4.5,
      PAGE_TOL = 0.012,
      PAGE_LOOK = 0.08;
    var PAGE_N = 0,
      SKETCH_LIMIT = 400,
      DASH_ON = 12,
      DASH_OFF = 9,
      HEAD_SIZE = 13,
      HATCH_GAP = 14,
      HATCH_DEG = 45,
      PART_SIZE = 200;
    function stop(code, msg) {
      var e = new Error(msg);
      e.code = code;
      throw e;
    }
    function isNum(v) {
      return typeof v === 'number' && isFinite(v);
    }
    // Smooth through the points (Catmull-Rom, sampled): the board's pen can't draw a spline itself, and a sampled curve
    // can be dashed, mirrored and given a head by the same code as any other polyline.
    function smooth(pts, per) {
      if (pts.length < 3) return pts.slice();
      var out = [pts[0]],
        q = function (i) {
          return pts[Math.max(0, Math.min(pts.length - 1, i))];
        };
      for (var i = 0; i + 1 < pts.length; i++)
        for (var k = 1; k <= per; k++) {
          var t = k / per,
            t2 = t * t,
            t3 = t2 * t,
            a = q(i - 1),
            b = q(i),
            c = q(i + 1),
            d = q(i + 2);
          out.push(
            [0, 1].map(function (j) {
              return (
                0.5 *
                (2 * b[j] +
                  (c[j] - a[j]) * t +
                  (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t2 +
                  (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t3)
              );
            }),
          );
        }
      return out;
    }
    function polyContains(pts, p) {
      var c = false;
      for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        var a = pts[i],
          b = pts[j];
        if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
      }
      return c;
    }
    // Hatching: separate short lines, because `segments()` ignores M breaks, so one path would read as one long zigzag to
    // the label solver. Each is `soft`: labels may sit on it (solve skips it), as a teacher writes over shading.
    function hatchLines(inside, b, gap, deg, tone, el) {
      var a = (deg * Math.PI) / 180,
        d = [Math.cos(a), -Math.sin(a)],
        n = [-d[1], d[0]],
        cs = [
          [b.x, b.y],
          [b.x + b.w, b.y],
          [b.x, b.y + b.h],
          [b.x + b.w, b.y + b.h],
        ];
      var dot = function (p, q) {
          return p[0] * q[0] + p[1] * q[1];
        },
        us = cs.map(function (c) {
          return dot(c, d);
        }),
        vs = cs.map(function (c) {
          return dot(c, n);
        });
      var u0 = Math.min.apply(null, us),
        u1 = Math.max.apply(null, us),
        v0 = Math.min.apply(null, vs),
        v1 = Math.max.apply(null, vs),
        out = [];
      for (var v = v0 + gap / 2; v < v1; v += gap) {
        var start = null,
          last = null;
        for (var u = u0; u <= u1 + 2; u += 2) {
          var p = add(mul(d, u), mul(n, v)),
            inn = u <= u1 && inside(p);
          if (inn) {
            if (!start) start = p;
            last = p;
          } else if (start) {
            if (len(sub(last, start)) > 3)
              out.push({
                type: 'line',
                from: start,
                to: last,
                tone: tone || 'muted',
                role: 'hatch',
                soft: true,
                el: el,
              });
            start = null;
          }
        }
      }
      return out;
    }
    // A formula's samples, cut wherever it isn't one continuous stroke: not a number, leaving the window, or jumping.
    // A jump is told from a steep stretch by halving the interval: a steep curve's change shrinks with it, a jump's doesn't.
    // `runs` keeps the original samples, so a curve with no break is point for point what it always was.
    function curveRuns(f, a, b, n, lo, hi, closeUp) {
      var runs = [],
        cur = null,
        prevX = null,
        prevY = null,
        h = hi - lo;
      function jump(x0, y0, x1, y1) {
        if (Math.abs(y1 - y0) < 0.02 * h) return null;
        var d0 = Math.abs(y1 - y0);
        for (var i = 0; i < 24; i++) {
          var xm = (x0 + x1) / 2,
            ym = f(xm);
          if (!isFinite(ym)) return { xl: x0, yl: y0, xr: x1, yr: y1 };
          if (Math.abs(ym - y0) >= Math.abs(y1 - ym)) {
            x1 = xm;
            y1 = ym;
          } else {
            x0 = xm;
            y0 = ym;
          }
        }
        return Math.abs(y1 - y0) > 0.5 * d0 ? { xl: x0, yl: y0, xr: x1, yr: y1 } : null;
      }
      for (var k = 0; k <= n; k++) {
        var x = a + ((b - a) * k) / n,
          y = f(x),
          ok = isFinite(y) && y >= lo && y <= hi;
        if (!ok) {
          cur = null;
          prevX = null;
          continue;
        }
        var J = prevX != null ? jump(prevX, prevY, x, y) : null;
        if (J) {
          if (cur) cur.push([J.xl, J.yl]);
          cur = [[J.xr, J.yr]];
          runs.push(cur);
        } else if (!cur) {
          cur = [];
          runs.push(cur);
        }
        cur.push([x, y]);
        prevX = x;
        prevY = y;
      }
      // when it broke, a sliver isn't a stroke: floor(x) at the window's last x is one point past its last jump
      return runs.length > 1
        ? runs.filter(function (r) {
            return Math.abs(r[r.length - 1][0] - r[0][0]) > Math.abs(b - a) * 1e-3;
          })
        : runs;
    }
    // Step one: a sketch's prims, in the scene's own y-up units. Used for a whole scene and for a part inside one.
    function sketchPrims(sk, env) {
      var points = sk.points || {},
        draw = sk.draw || [],
        P = {},
        busy = {},
        bad = {},
        uses = {},
        useMemo = {},
        prims = [],
        byId = {},
        errors = [],
        notes = [],
        args = env.args || {};
      function note(at, e) {
        errors.push({ at: at, code: e.code || 'compile', msg: at + ': ' + e.message });
      }
      function num(v, what) {
        if (!isNum(v)) stop('bad-number', what + ' needs a number, got ' + JSON.stringify(v));
        return v;
      }
      function fill(t) {
        return String(t).replace(/\{(\w+)\}/g, function (m, k) {
          return args[k] != null ? args[k] : m;
        });
      }
      if (!isObj(points)) stop('bad-sketch', 'points must be an object');
      if (!Array.isArray(draw)) stop('bad-sketch', 'draw must be a list');
      draw.forEach(function (e, i) {
        if (isObj(e) && has(e, 'use') && e.id != null) uses[e.id] = i;
      });
      function pt(r) {
        if (Array.isArray(r)) {
          if (r.length !== 2 || !isNum(r[0]) || !isNum(r[1]))
            stop('bad-point', 'a point must be [x, y], got ' + JSON.stringify(r));
          return [r[0], r[1]];
        }
        if (typeof r !== 'string') stop('bad-point', 'a point must be a name or [x, y], got ' + JSON.stringify(r));
        if (has(P, r)) return P[r];
        if (has(bad, r)) throw bad[r];
        if (!has(points, r)) {
          var d = r.lastIndexOf('.');
          if (d > 0 && has(uses, r.slice(0, d))) {
            var u = useOf(r.slice(0, d)),
              port = r.slice(d + 1);
            if (!has(u.ports, port))
              stop(
                'unknown-port',
                'part "' + r.slice(0, d) + '" has no port "' + port + '" (' + Object.keys(u.ports).join(', ') + ')',
              );
            return u.ports[port];
          }
          stop('unknown-point', 'no point "' + r + '"');
        }
        if (busy[r]) stop('cycle', 'point "' + r + '" depends on itself');
        busy[r] = 1;
        try {
          var v = pointOf(points[r]);
          if (!isNum(v[0]) || !isNum(v[1])) stop('non-finite', 'point "' + r + '" has no finite position');
          return (P[r] = v);
        } catch (e) {
          bad[r] = e;
          throw e;
        } finally {
          busy[r] = 0;
        }
      }
      function need(a, n, form) {
        if (!Array.isArray(a) || a.length < n)
          stop('bad-point', form + ' needs ' + n + ' values, got ' + JSON.stringify(a));
        return a;
      }
      function pointOf(s) {
        if (Array.isArray(s)) return pt(s);
        if (!isObj(s)) stop('bad-point', 'a point must be [x, y] or a construction, got ' + JSON.stringify(s));
        var forms = Object.keys(s);
        if (forms.length !== 1 || !has(SCHEMA.sketchPoint, forms[0]))
          stop('bad-point', 'one of ' + Object.keys(SCHEMA.sketchPoint).join(', ') + '; got ' + forms.join(', '));
        var f = forms[0],
          a = s[f],
          A,
          B,
          C,
          D;
        switch (f) {
          case 'mid':
            need(a, 2, f);
            return mul(add(pt(a[0]), pt(a[1])), 0.5);
          case 'along':
            need(a, 3, f);
            A = pt(a[0]);
            B = pt(a[1]);
            return add(A, mul(sub(B, A), num(a[2], 'along')));
          case 'polar':
            need(a, 3, f);
            return add(pt(a[0]), [
              num(a[1], 'polar') * Math.cos((num(a[2], 'polar') * Math.PI) / 180),
              a[1] * Math.sin((a[2] * Math.PI) / 180),
            ]);
          case 'offset':
            need(a, 3, f);
            return add(pt(a[0]), [num(a[1], 'offset'), num(a[2], 'offset')]);
          case 'perp':
            need(a, 3, f);
            A = pt(a[0]);
            B = pt(a[1]);
            if (len(sub(B, A)) < 1e-9) stop('degenerate', 'perp: the two points are the same');
            return add(A, mul(rot(unit(sub(B, A)), 90), num(a[2], 'perp')));
          case 'foot': {
            need(a, 3, f);
            var p = pt(a[0]);
            A = pt(a[1]);
            B = pt(a[2]);
            var ab = sub(B, A),
              L2 = ab[0] * ab[0] + ab[1] * ab[1];
            if (L2 < 1e-18) stop('degenerate', 'foot: the line has no length');
            return add(A, mul(ab, ((p[0] - A[0]) * ab[0] + (p[1] - A[1]) * ab[1]) / L2));
          }
          case 'meet': {
            need(a, 4, f);
            A = pt(a[0]);
            B = pt(a[1]);
            C = pt(a[2]);
            D = pt(a[3]);
            var r1 = sub(B, A),
              r2 = sub(D, C),
              den = r1[0] * r2[1] - r1[1] * r2[0];
            if (Math.abs(den) < 1e-9 * Math.max(len(r1) * len(r2), 1e-9))
              stop('no-intersection', 'meet: the two lines are parallel');
            return add(A, mul(r1, ((C[0] - A[0]) * r2[1] - (C[1] - A[1]) * r2[0]) / den));
          }
          case 'meetc': {
            need(a, 4, f);
            A = pt(a[0]);
            B = pt(a[1]);
            C = pt(a[2]);
            var rad = isNum(a[3]) ? a[3] : len(sub(pt(a[3]), C)),
              u = sub(B, A),
              w = sub(A, C),
              aa = u[0] * u[0] + u[1] * u[1],
              bb = 2 * (u[0] * w[0] + u[1] * w[1]),
              cc = w[0] * w[0] + w[1] * w[1] - rad * rad,
              disc = bb * bb - 4 * aa * cc;
            if (aa < 1e-18) stop('degenerate', 'meetc: the line has no length');
            if (disc < 0) stop('no-intersection', 'meetc: the line misses the circle');
            return add(A, mul(u, (-bb + (a[4] === 0 ? -1 : 1) * Math.sqrt(disc)) / (2 * aa)));
          }
          case 'reflect': {
            need(a, 3, f);
            var q = pt(a[0]);
            A = pt(a[1]);
            B = pt(a[2]);
            var e1 = unit(sub(B, A)),
              rel = sub(q, A),
              al = rel[0] * e1[0] + rel[1] * e1[1];
            return sub(mul(add(A, mul(e1, al)), 2), q);
          }
          case 'rotate': {
            need(a, 3, f);
            var o = pt(a[1]);
            return add(o, rot(sub(pt(a[0]), o), num(a[2], 'rotate')));
          }
          case 'refract': {
            need(a, 6, f);
            var from = pt(a[0]),
              at = pt(a[1]),
              np = pt(a[2]),
              n1 = num(a[3], 'refract'),
              n2 = num(a[4], 'refract'),
              d0 = unit(sub(at, from)),
              nn = unit(sub(np, at));
            if (len(sub(at, from)) < 1e-9 || len(sub(np, at)) < 1e-9)
              stop('degenerate', 'refract: two of the points are the same');
            if (n1 <= 0 || n2 <= 0) stop('bad-number', 'refract: a refractive index must be positive');
            if (d0[0] * nn[0] + d0[1] * nn[1] < 0) nn = mul(nn, -1); // the normal, pointing the way the ray travels
            var cosI = d0[0] * nn[0] + d0[1] * nn[1],
              tang = sub(d0, mul(nn, cosI)),
              sinI = len(tang),
              sinR = (n1 / n2) * sinI;
            if (sinR > 1)
              stop(
                'total-internal-reflection',
                'refract: at this angle the ray reflects totally (sin r = ' +
                  sinR.toFixed(3) +
                  '); there is no refracted ray',
              );
            var ray = add(mul(nn, Math.sqrt(1 - sinR * sinR)), sinI > 1e-12 ? mul(unit(tang), sinR) : [0, 0]);
            return add(at, mul(ray, num(a[5], 'refract')));
          }
        }
        stop('bad-point', 'unknown construction ' + f);
      }
      function pts(list, min, what) {
        if (!Array.isArray(list) || list.length < min) stop('bad-draw', what + ' needs at least ' + min + ' points');
        return list.map(pt);
      }
      function useOf(id) {
        if (useMemo[id]) return useMemo[id];
        if (busy['use:' + id]) stop('cycle', 'part "' + id + '" depends on itself');
        busy['use:' + id] = 1;
        try {
          return (useMemo[id] = placePart(draw[uses[id]], uses[id]));
        } finally {
          busy['use:' + id] = 0;
        }
      }
      function placePart(e, i) {
        var name = e.use,
          def = partOf(name, env.inline),
          el = e.group != null ? String(e.group) : elName(e, 'use', i);
        if (!def)
          stop(
            'unknown-part',
            'no part "' +
              name +
              '" (the scene\'s `parts`, or ' +
              partNames()
                .filter(function (n) {
                  return n !== 'wire';
                })
                .join(', ') +
              ')',
          );
        if (!(env.inline && has(env.inline, name)) && !partAllowed(def))
          stop('part-not-approved', 'part "' + name + '" changed after approval (or has none)');
        if ((env.depth || 0) > 6) stop('cycle', 'part "' + name + '" is nested too deep (does it use itself?)');
        var at = e.at != null ? pt(e.at) : [0, 0],
          deg = e.rot || 0,
          sc = e.scale == null ? 1 : num(e.scale, 'scale'),
          wid = e.w,
          to = e.to != null ? pt(e.to) : null;
        if (to) {
          deg = (Math.atan2(to[1] - at[1], to[0] - at[0]) * 180) / Math.PI;
          wid = len(sub(to, at));
        }
        if (def.sketch) {
          var sub1 = sketchPrims(def.sketch, {
            inline: env.inline,
            presets: env.presets,
            args: Object.assign({}, def.params || {}, e.args || {}),
            depth: (env.depth || 0) + 1,
          });
          if (sub1.errors.length) stop(sub1.errors[0].code, 'part "' + name + '": ' + sub1.errors[0].msg);
          var names = Array.isArray(def.ports) ? def.ports : Object.keys(def.ports || {}),
            ports0 = {};
          names.forEach(function (n) {
            ports0[n] = sub1.pt(n);
          });
          if (to && names.length >= 2) sc = wid / Math.max(len(sub(ports0[names[1]], ports0[names[0]])), 1e-9);
          else if (wid != null) {
            var bb = primsBox(sub1.prims);
            sc = wid / Math.max(bb ? bb.w : 1, 1e-9);
          }
          var f = function (p) {
              return add(at, rot(mul(p, sc), deg));
            },
            ports = {};
          names.forEach(function (n) {
            ports[n] = f(ports0[n]);
          });
          var moved = sub1.prims.map(function (pr) {
            var c = mapPrim(pr, f, sc);
            c.el = el;
            c.tone = pr.tone || e.tone;
            return c;
          });
          notes = notes.concat(sub1.notes);
          return { prims: moved, ports: ports };
        }
        var L = partLocal(def, Object.assign({}, def.params || {}, e.args || {}), env.presets || {}),
          base =
            def.span ||
            (function () {
              var b0 = null;
              L.items.forEach(function (it) {
                b0 = union(b0, itemBox(it));
              });
              return b0 ? b0.w : 100;
            })();
        var w = wid != null ? wid : 1,
          ports2 = {};
        Object.keys(L.ports).forEach(function (n) {
          var q = L.ports[n];
          ports2[n] = add(at, rot(mul([q[0], -q[1]], w / base), deg));
        });
        return {
          prims: [{ k: 'items', el: el, tone: e.tone, items: L.items, at: at, deg: deg, w: w, base: base }],
          ports: ports2,
        };
      }
      // A label placed by REFERENCE (step 3b.2): `{in: [points]}` inside that region, `{out: [points]}` outside it, `{beside: [A, B]}` next to that
      // segment (or the id of an earlier line / arc / curve / polygon), with an optional `side` (left, right, above, below) for `beside`. The
      // model says what and of what; `placeRegion` (in sketchItems) says where, clear of every stroke and label. A bare `[x, y]` text keeps working.
      function labelRegion(r) {
        var kinds = ['in', 'out', 'beside'].filter(function (k) {
          return has(r, k);
        });
        if (kinds.length !== 1)
          stop('bad-draw', 'a region label takes exactly one of in / out / beside, got ' + Object.keys(r).join(', '));
        var kind = kinds[0],
          x = r[kind],
          list;
        if (typeof x === 'string' && has(byId, x)) {
          var q = byId[x].filter(function (pr) {
            return pr.k !== 'text' && pr.k !== 'items';
          })[0];
          if (!q) stop('bad-draw', kind + ': "' + x + '" has no shape to be placed against');
          list = q.pts
            ? q.pts.slice()
            : q.k === 'circle'
              ? (function () {
                  var o = [];
                  for (var j = 0; j < 24; j++)
                    o.push([q.c[0] + q.r * Math.cos((j * Math.PI) / 12), q.c[1] + q.r * Math.sin((j * Math.PI) / 12)]);
                  return o;
                })()
              : [q.a, q.b];
        } else list = pts(x, kind === 'beside' ? 2 : 3, kind);
        if (r.side != null && ['left', 'right', 'above', 'below'].indexOf(r.side) < 0)
          stop('bad-draw', 'side is left, right, above or below, got ' + JSON.stringify(r.side));
        return { kind: kind, pts: list, side: r.side };
      }
      function compileEntry(e, i, type) {
        var el = e.group != null ? String(e.group) : elName(e, type, i),
          base = { el: el, tone: e.tone, dashed: !!e.dashed },
          v = e[type],
          out = [];
        function prim(o) {
          var c = Object.assign({}, base, o);
          out.push(c);
          return c;
        }
        switch (type) {
          case 'line':
          case 'arrow': {
            var ab = pts(v, 2, type);
            if (ab.length !== 2) stop('bad-draw', type + ' takes two points');
            prim({ k: type, a: ab[0], b: ab[1] });
            break;
          }
          case 'poly':
            prim({ k: 'poly', pts: pts(v, 2, 'poly'), closed: !!e.closed, ghost: !!e.ghost });
            break;
          case 'circle': {
            if (!Array.isArray(v) || v.length !== 2) stop('bad-draw', 'circle takes [centre, radius or a point on it]');
            var c0 = pt(v[0]),
              rd = isNum(v[1]) ? v[1] : len(sub(pt(v[1]), c0));
            if (!(rd > 0)) stop('bad-number', 'circle: the radius must be positive');
            prim({ k: 'circle', c: c0, r: rd, ghost: !!e.ghost });
            break;
          }
          case 'arc': {
            if (!Array.isArray(v) || v.length !== 4)
              stop('bad-draw', 'arc takes [centre, radius, from degrees, to degrees]');
            var c1 = pt(v[0]),
              ra = num(v[1], 'arc'),
              a0 = num(v[2], 'arc'),
              a1 = num(v[3], 'arc'),
              n = Math.max(4, Math.min(72, Math.ceil(Math.abs(a1 - a0) / 5))),
              ps = [];
            for (var k = 0; k <= n; k++) {
              var aa = ((a0 + ((a1 - a0) * k) / n) * Math.PI) / 180;
              ps.push(add(c1, [ra * Math.cos(aa), ra * Math.sin(aa)]));
            }
            prim({ k: 'curve', pts: ps, head: e.head, arcOf: { c: c1, r: ra } });
            break; // arcOf: a circular arc about a centre (readable() brings a small one at a corner up to a size that can be seen)
          }
          case 'curve':
            prim({ k: 'curve', pts: smooth(pts(v, 2, 'curve'), 10), head: e.head });
            break;
          case 'plot': {
            var runs;
            if (isObj(v)) {
              var tr = e.t;
              if (!Array.isArray(tr) || tr.length !== 2) stop('bad-draw', 'a parametric plot needs t: [from, to]');
              var fx = LC.compileExpr(v.tx),
                fy = LC.compileExpr(v.ty),
                m = e.n || 80,
                ps2 = [];
              for (var j = 0; j <= m; j++) {
                var tv = tr[0] + ((tr[1] - tr[0]) * j) / m,
                  xv = fx(tv),
                  yv = fy(tv);
                if (!isFinite(xv) || !isFinite(yv)) stop('non-finite', 'plot: not a number at t = ' + tv);
                ps2.push([xv, yv]);
              }
              runs = [ps2];
            } else {
              var xr = e.x;
              if (!Array.isArray(xr) || xr.length !== 2) stop('bad-draw', 'plot needs x: [from, to]');
              var g = LC.compileExpr(v),
                yr = e.y;
              if (!yr) {
                // no window given: the middle of the values, so one huge value near an asymptote can't set the scale
                var vals = [];
                for (var q = 0; q <= 80; q++) {
                  var yq = g(xr[0] + ((xr[1] - xr[0]) * q) / 80);
                  if (isFinite(yq)) vals.push(yq);
                }
                vals.sort(function (s, t) {
                  return s - t;
                });
                if (!vals.length) stop('non-finite', 'plot: "' + v + '" is never a number here');
                var l0 = vals[Math.floor(vals.length * 0.05)],
                  h0 = vals[Math.floor(vals.length * 0.95)],
                  sp = Math.max(h0 - l0, 1e-6);
                yr = [l0 - sp, h0 + sp];
              }
              runs = curveRuns(g, xr[0], xr[1], e.n || 80, yr[0], yr[1]);
            }
            runs
              .filter(function (r) {
                return r.length > 1;
              })
              .forEach(function (r) {
                prim({ k: 'curve', pts: r, head: e.head });
              });
            if (!out.length) stop('non-finite', 'plot: nothing to draw');
            break;
          }
          case 'ticks': {
            var tp = pts(v, 2, 'ticks'),
              A = tp[0],
              B = tp[1],
              nt = e.n;
            if (!(nt >= 1) || nt !== Math.floor(nt)) stop('bad-number', 'ticks: n must be a whole number');
            if (len(sub(B, A)) < 1e-9) stop('degenerate', 'ticks: the two points are the same');
            var lt = e.len != null ? num(e.len, 'ticks') : (len(sub(B, A)) / nt) * 0.6,
              nrm = mul(rot(unit(sub(B, A)), 90), e.side === -1 ? -lt : lt);
            for (var ti = 0; ti <= nt; ti++) {
              var base2 = add(A, mul(sub(B, A), ti / nt)),
                tip = add(base2, nrm);
              prim({ k: 'line', a: base2, b: tip, dashed: false, role: 'tick' });
              if (e.labels && e.labels[ti] != null)
                prim({ k: 'tlabel', a: tip, b: add(tip, nrm), t: fill(e.labels[ti]) });
            }
            break;
          }
          case 'text': {
            if (!Array.isArray(v) || v.length !== 2 || typeof v[1] !== 'string')
              stop('bad-draw', 'text takes [point, "words"] or [{in|out|beside: ...}, "words"]');
            if (isObj(v[0])) {
              prim({ k: 'text', region: labelRegion(v[0]), t: fill(v[1]), size: e.size });
              break;
            } // 3b.2: the engine places it
            prim({ k: 'text', at: pt(v[0]), t: fill(v[1]), size: e.size });
            break;
          }
          case 'dim': {
            var dp = pts(v, 2, 'dim'),
              da = dp[0],
              db = dp[1],
              ax = e.axis,
              off = e.offset != null ? num(e.offset, 'dim') : 0,
              dq,
              dr;
            if (ax != null && ax !== 'h' && ax !== 'v') stop('bad-draw', 'dim: axis is h or v');
            if (len(sub(da, db)) < 1e-9) stop('degenerate', 'dim: the two points are the same');
            if (ax === 'v') {
              var xm = (da[0] + db[0]) / 2 + off;
              dq = [xm, da[1]];
              dr = [xm, db[1]];
            } else if (ax === 'h') {
              var ym = (da[1] + db[1]) / 2 + off;
              dq = [da[0], ym];
              dr = [db[0], ym];
            } else {
              var nd = mul(rot(unit(sub(db, da)), 90), off);
              dq = add(da, nd);
              dr = add(db, nd);
            }
            if (len(sub(dq, dr)) < 1e-9) stop('degenerate', 'dim: nothing to measure along that axis');
            prim({ k: 'dim', a: da, b: db, p: dq, q: dr });
            break;
          }
          case 'angle': {
            var ap = pts(v, 3, 'angle');
            if (len(sub(ap[0], ap[1])) < 1e-9 || len(sub(ap[2], ap[1])) < 1e-9)
              stop('degenerate', 'angle: a side has no length');
            var ang = prim({ k: 'angle', a: ap[0], v: ap[1], b: ap[2], r: e.r, right: !!e.right });
            if (e.reflex) {
              if (e.right) stop('bad-draw', 'angle: a right angle has no reflex side');
              ang.reflex = true;
            }
            break;
          } // reflex (2026-11-21, Q112): the arc on the other side, over 180 degrees; absent = the smaller arc as ever
          case 'coil': {
            var cp = pts(v, 2, 'coil'),
              turns = e.n == null ? 8 : e.n,
              Lc = len(sub(cp[1], cp[0]));
            if (!(turns >= 1)) stop('bad-number', 'coil: n must be at least 1');
            if (Lc < 1e-9) stop('degenerate', 'coil: the two points are the same');
            var hc = e.r != null ? num(e.r, 'coil') : (Lc / turns) * 0.8,
              cc = (1.6 * Lc) / (2 * Math.PI * turns),
              uc = unit(sub(cp[1], cp[0])),
              nc = rot(uc, 90),
              cs = [],
              per = 10;
            for (var ci = 0; ci <= turns * per; ci++) {
              var tc = ci / (turns * per),
                wa = 2 * Math.PI * turns * tc;
              cs.push(
                add(
                  add(cp[0], mul(uc, Lc * tc + cc * (1 - Math.cos(wa)) * (tc < 1 ? 1 : 0))),
                  mul(nc, hc * Math.sin(wa)),
                ),
              );
            }
            prim({ k: 'curve', pts: cs });
            break;
          }
          case 'zig': {
            var zp = pts(v, 2, 'zig');
            if (len(sub(zp[1], zp[0])) < 1e-9) stop('degenerate', 'zig: the two points are the same');
            prim({ k: 'zig', a: zp[0], b: zp[1], n: e.n });
            break;
          }
          case 'dot':
            prim({ k: 'dot', c: pt(v), open: !!e.open });
            break;
          case 'wedge':
          case 'hashed': {
            if (e.dashed)
              stop(
                'stereo-dashed',
                type +
                  ': a wedge is never dashed: a bond going away from you is {"hashed": [A, B]}, one coming towards you {"wedge": [A, B]}',
              );
            var wp = pts(v, 2, type);
            if (wp.length !== 2)
              stop('bad-draw', type + ' takes two points: [the atom in the plane, the group out of it]');
            if (len(sub(wp[1], wp[0])) < 1e-9) stop('degenerate', type + ': the two points are the same');
            prim({ k: 'wedge', a: wp[0], b: wp[1], hash: type === 'hashed' });
            break;
          }
          case 'outof':
          case 'into':
            prim({ k: 'pagedir', c: pt(v), way: type === 'outof' ? 'out' : 'in', field: !!e.field });
            break;
          case 'flight':
            prim({ k: 'curve', pts: flightPts(v, e), head: e.head });
            break;
          case 'use': {
            var u = e.id != null ? useOf(e.id) : placePart(e, i);
            u.prims.forEach(function (pr) {
              out.push(pr);
            });
            break;
          }
          case 'mirror': {
            if (!has(byId, v)) stop('unknown-ref', 'mirror: no earlier entry with id "' + v + '"');
            var ma = pts(e.axis, 2, 'mirror axis'),
              e1 = sub(ma[1], ma[0]);
            if (len(e1) < 1e-9) stop('degenerate', 'mirror: the axis has no length');
            e1 = unit(e1);
            var fm = function (p) {
              var r0 = sub(p, ma[0]),
                al = r0[0] * e1[0] + r0[1] * e1[1];
              return sub(mul(add(ma[0], mul(e1, al)), 2), p);
            };
            byId[v].forEach(function (pr) {
              if (pr.k === 'items') stop('bad-draw', 'mirror: a part drawn from items cannot be mirrored');
              var c = mapPrim(pr, fm, 1);
              c.el = el;
              if (e.tone) c.tone = e.tone;
              out.push(c);
            });
            break;
          }
        }
        return out;
      }
      // A body in flight, computed from its physics (round-3 review 2026-11-11: a hand-placed flight was drawn outside the track
      // it leaves). Only g acts: p(s) = from + L·(u·s, u_y·s − s²/2), s = g·t/v, L = v²/g in the scene's units, so the scale is
      // the scene's own. `leaves: <circle id>` takes L from the moment the track stops pushing (N = 0: gravity's part along the
      // radius alone gives v²/R, so v²/g = the height of the point above the centre); it ends at its top (`end: "top"`) or where it
      // first meets a `stop` part (a track, the ground, a wall), whichever comes first; `name` makes its end a point.
      function flightPts(v, e) {
        if (!isObj(v) || v.from == null)
          stop('bad-draw', 'flight takes {from: P, toward: Q or deg: d, leaves: circle id or v2g: v²/g}');
        var f0 = pt(v.from),
          u =
            v.toward != null
              ? sub(pt(v.toward), f0)
              : isNum(v.deg)
                ? [Math.cos((v.deg * Math.PI) / 180), Math.sin((v.deg * Math.PI) / 180)]
                : null,
          L;
        if (!u || len(u) < 1e-9) stop('bad-draw', 'flight: give its direction, toward: a point or deg: degrees');
        u = unit(u);
        if (v.leaves != null) {
          var tc = (byId[v.leaves] || []).filter(function (p) {
            return p.k === 'circle';
          })[0];
          if (!tc) stop('unknown-ref', 'flight: leaves "' + v.leaves + '" is not an earlier circle');
          var rv = sub(f0, tc.c);
          if (Math.abs(len(rv) - tc.r) > 1e-3 * tc.r)
            stop('flight-physics', 'flight: it leaves "' + v.leaves + '" from a point that is not on it');
          if (Math.abs(rv[0] * u[0] + rv[1] * u[1]) / tc.r > 0.02)
            stop(
              'flight-physics',
              'flight: a body leaving a circular track moves along its tangent, at right angles to the radius',
            );
          L = rv[1];
          if (!(L > 1e-9))
            stop(
              'flight-physics',
              'flight: a body leaves a circle only above its centre, where gravity alone can turn it',
            );
        } else L = isNum(v.v2g) ? v.v2g : isNum(v.v) && isNum(v.g) && v.g > 0 ? (v.v * v.v) / v.g : NaN;
        if (!(L > 0))
          stop(
            'bad-number',
            "flight: give leaves (a circle id), v2g (speed squared over g, in the scene's units), or v and g",
          );
        var end = e.end || (e.stop ? 'stop' : 'top'),
          at = function (s) {
            return add(f0, [L * u[0] * s, L * (u[1] * s - (s * s) / 2)]);
          };
        if (end !== 'top' && end !== 'stop') stop('bad-draw', 'flight: end is top or stop');
        if (end === 'top' && !(u[1] > 1e-6))
          stop('flight-physics', 'flight: it never rises, so it has no top; end: "stop" with the parts it meets');
        var sMax = end === 'top' ? u[1] : Math.max(u[1], 0) + 4,
          walls = [];
        (e.stop || []).forEach(function (id) {
          if (!has(byId, id)) stop('unknown-ref', 'flight: stop "' + id + '" is not an earlier entry');
          byId[id].forEach(function (p) {
            if (p.k === 'circle')
              walls.push(function (q) {
                return len(sub(q, p.c)) - p.r;
              });
            var sg =
              p.k === 'line' || p.k === 'arrow'
                ? [[p.a, p.b]]
                : p.k === 'poly' || p.k === 'curve'
                  ? p.pts
                      .slice(1)
                      .map(function (q, i) {
                        return [p.pts[i], q];
                      })
                      .concat(p.closed ? [[p.pts[p.pts.length - 1], p.pts[0]]] : [])
                  : [];
            sg.forEach(function (ab) {
              // a side's signed distance, only where the body is level with the segment
              var d = sub(ab[1], ab[0]),
                l2 = d[0] * d[0] + d[1] * d[1];
              if (l2 > 1e-18)
                walls.push(function (q) {
                  var w = sub(q, ab[0]),
                    t = (w[0] * d[0] + w[1] * d[1]) / l2;
                  return t < 0 || t > 1 ? null : (w[0] * d[1] - w[1] * d[0]) / Math.sqrt(l2);
                });
            });
          });
        });
        var N = 240,
          eps = 1e-6 * L,
          sEnd = sMax,
          met = false;
        walls.forEach(function (g) {
          // the first crossing after it has clearly left the part it starts on
          var side = null,
            s0 = null;
          for (var k = 1; k <= N; k++) {
            var s = (sMax * k) / N,
              y = g(at(s));
            if (y == null || Math.abs(y) < eps) {
              if (y == null) side = null;
              continue;
            }
            if (side != null && y > 0 !== side) {
              var lo = s0,
                hi = s;
              for (var j = 0; j < 40; j++) {
                var m = (lo + hi) / 2,
                  ym = g(at(m));
                if (ym != null && ym > 0 === side) lo = m;
                else hi = m;
              }
              if (hi < sEnd) {
                sEnd = hi;
                met = true;
              }
              return;
            }
            side = y > 0;
            s0 = s;
          }
        });
        if (end === 'stop' && !met)
          stop(
            'flight-physics',
            'flight: it never meets ' + JSON.stringify(e.stop || []) + '; give the parts it lands on, or end: "top"',
          );
        var out = [];
        for (var k2 = 0; k2 <= 60; k2++) out.push(at((sEnd * k2) / 60));
        if (e.name != null) {
          if (has(points, e.name)) stop('bad-draw', 'flight: name "' + e.name + '" is already a point');
          P[e.name] = out[out.length - 1];
        }
        return out;
      }
      function regionOf(id) {
        if (!has(byId, id)) stop('unknown-ref', 'shade: no entry with id "' + id + '"');
        var r = byId[id].filter(function (p) {
          return p.k === 'circle' || (p.k === 'poly' && (p.closed || p.ghost));
        })[0];
        if (!r) stop('bad-region', 'shade: "' + id + '" is not a closed shape (a circle, or a poly with closed: 1)');
        return r.k === 'circle'
          ? {
              inside: function (p) {
                return len(sub(p, r.c)) < r.r;
              },
              prim: r,
            }
          : {
              inside: function (p) {
                return polyContains(r.pts, p);
              },
              prim: r,
            };
      }
      var later = [],
        entries = [];
      draw.forEach(function (e, i) {
        var at = 'sketch.draw[' + i + ']';
        if (!isObj(e)) {
          note(at, { code: 'bad-draw', message: 'must be an object' });
          return;
        }
        var types = SKETCH_TYPES.filter(function (t) {
          return has(e, t);
        });
        if (types.length !== 1) {
          note(at, {
            code: 'bad-draw',
            message: types.length
              ? 'one type per entry, this has ' + types.join(' + ')
              : 'no type (one of ' + SKETCH_TYPES.join(', ') + ')',
          });
          return;
        }
        var type = types[0],
          unk = Object.keys(e).filter(function (k) {
            return k !== type && SKETCH_COMMON.indexOf(k) < 0 && SKETCH_KEYS[type].indexOf(k) < 0;
          });
        if (unk.length) {
          note(at, {
            code: 'unknown-key',
            message:
              '"' +
              unk[0] +
              '" is not a key of ' +
              type +
              ' (keys: ' +
              SKETCH_COMMON.concat(SKETCH_KEYS[type]).join(', ') +
              ')',
          });
          return;
        }
        if (e.tone != null && TONES.indexOf(e.tone) < 0) {
          note(at, { code: 'unknown-tone', message: 'tone "' + e.tone + '"' });
          return;
        }
        if (type === 'shade') {
          later.push([e, i, at]);
          return;
        }
        try {
          var made = compileEntry(e, i, type);
          entries.push({ e: e, i: i, type: type, at: at, made: made });
          if (e.id != null) byId[e.id] = made;
          if (e.label != null && made[0]) {
            made[0].label = e.label;
            made[0].labelAt = e.labelAt;
          }
          prims = prims.concat(made);
        } catch (err) {
          if (e.optional) notes.push(at + ' was dropped: ' + err.message);
          else note(at, err);
        }
      });
      later.forEach(function (l) {
        var e = l[0],
          i = l[1],
          v = e.shade,
          el = e.group != null ? String(e.group) : elName(e, 'shade', i);
        try {
          if (!isObj(v) || !Array.isArray(v.in) || !v.in.length)
            stop('bad-draw', 'shade takes {in: [ids], out: [ids]}: at least one shape to fill');
          Object.keys(v).forEach(function (k) {
            if (['in', 'out', 'gap', 'deg'].indexOf(k) < 0)
              stop('unknown-key', '"' + k + '" is not a key of shade (in, out, gap, deg)');
          });
          var ins = v.in.map(regionOf),
            outs = (v.out || []).map(regionOf),
            gapv = v.gap != null ? v.gap : e.gap,
            degv = v.deg != null ? v.deg : e.deg;
          prims.push({
            k: 'shade',
            el: el,
            tone: e.tone,
            ins: ins,
            outs: outs,
            gap: gapv,
            deg: degv,
            label: e.label,
            labelAt: e.labelAt,
          });
        } catch (err) {
          if (e.optional) notes.push(l[2] + ' was dropped: ' + err.message);
          else note(l[2], err);
        }
      });
      (sk.assert || []).forEach(function (a, i) {
        var at = 'sketch.assert[' + i + ']';
        try {
          checkAssert(a);
        } catch (err) {
          note(at, err);
        }
      });
      function checkAssert(a) {
        if (!isObj(a)) stop('bad-assert', 'must be an object');
        var ks = Object.keys(a).filter(function (k) {
            return k !== 'tol';
          }),
          tol = a.tol != null ? a.tol : 1e-3;
        if (ks.length !== 1 || !has(SCHEMA.sketchAssert, ks[0]))
          stop('bad-assert', 'one of ' + Object.keys(SCHEMA.sketchAssert).join(', '));
        var f = ks[0],
          p = a[f].map(pt),
          d1 = sub(p[1], p[0]);
        if (f === 'perp' || f === 'parallel' || f === 'equal') {
          var d2 = sub(p[3], p[2]),
            l1 = len(d1),
            l2 = len(d2);
          if (l1 < 1e-9 || l2 < 1e-9) stop('assert-failed', f + ': a side has no length');
          if (f === 'perp' && Math.abs(d1[0] * d2[0] + d1[1] * d2[1]) / (l1 * l2) > tol)
            stop('assert-failed', 'perp: these lines are not perpendicular');
          if (f === 'parallel' && Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) / (l1 * l2) > tol)
            stop('assert-failed', 'parallel: these lines are not parallel');
          if (f === 'equal' && Math.abs(l1 - l2) / Math.max(l1, l2) > tol)
            stop('assert-failed', 'equal: lengths ' + l1.toFixed(3) + ' and ' + l2.toFixed(3) + ' differ');
        } else {
          // on / within: the point p[0], the line p[1]-p[2]
          var e0 = sub(p[2], p[1]),
            L = len(e0);
          if (L < 1e-9) stop('assert-failed', f + ': the line has no length');
          var rp = sub(p[0], p[1]),
            t = (rp[0] * e0[0] + rp[1] * e0[1]) / (L * L),
            dist = Math.abs(rp[0] * e0[1] - rp[1] * e0[0]) / L;
          if (dist > tol * L) stop('assert-failed', f + ': the point is not on the line');
          if (f === 'within' && (t < -tol || t > 1 + tol))
            stop(
              'assert-failed',
              'within: the point is on the line but outside the segment (the ray leaves by another face)',
            );
        }
      }
      var marks = errors.length ? [] : directionMarks(entries, prims);
      marks.forEach(function (m) {
        if (m.used) {
          if (m.hand)
            notes.push(
              m.at +
                ': a mark of a direction ' +
                (m.way === 'out' ? 'out of' : 'into') +
                ' the page drawn by hand; draw it with {"' +
                (m.way === 'out' ? 'outof' : 'into') +
                '": "<point>"} (a ring with a ' +
                (m.way === 'out' ? 'dot' : 'cross') +
                ', sized to read)',
            );
          return;
        }
        errors.push({
          at: m.at,
          code: 'direction-off-point',
          msg:
            m.at +
            ': a mark of a direction ' +
            (m.way === 'out' ? 'out of' : 'into') +
            ' the page sits at (' +
            m.c
              .map(function (x) {
                return +x.toFixed(2);
              })
              .join(', ') +
            '), where no centre, corner, line or pivot of the picture is: it says nothing about the axis or wire it stands for. A direction mark sits ON the point it is about (the centre of the disc the axis goes through, the pivot, the wire end-on): put it on that point' +
            (m.hand
              ? ', and draw it with {"' +
                (m.way === 'out' ? 'outof' : 'into') +
                '": "<that point>"} instead of a circle and a ' +
                (m.way === 'out' ? 'dot' : 'cross')
              : ' ({"' +
                (m.way === 'out' ? 'outof' : 'into') +
                '": "<that point>"}); `field: 1` only for a uniform field\'s marks spread over a region'),
        });
      });
      // every point, used or not: a broken construction is a mistake even if nothing draws it yet
      Object.keys(points).forEach(function (n) {
        if (has(P, n) || has(bad, n)) return;
        try {
          pt(n);
        } catch (err) {
          note('sketch.points.' + n, err);
        }
      });
      var lints = errors.length ? [] : stereoDashes(entries, prims);
      // R25 (2026-11-17): `replaces: "<id>"` says this entry takes that entry's place (the lesson hides the old one when it draws the new
      // one), so the two are never on the board together. The solver then treats them as one: neither reserves room against the other.
      var replaced = [];
      entries.forEach(function (en) {
        if (en.e.replaces != null)
          replaced.push([en.e.group != null ? String(en.e.group) : elName(en.e, en.type, en.i), String(en.e.replaces)]);
      });
      return { prims: prims, errors: errors, notes: notes, pt: pt, marks: marks, lints: lints, replaced: replaced };
    }
    // A plain dashed line used as a bond out of the page (`stereo-as-dash`): a dashed `line` from a skeleton atom (the end of two or more
    // other strokes: a ring corner, a chain carbon) to a free end with an atom or group written beside it (H, CH3, OH, Cl), in a picture
    // that is chemistry (some group with an H or a halogen is written in it). A mirror or axis line runs between two skeleton points
    // or through the figure, and a physics construction line has no group at its end, so neither is caught. The picture still draws
    // (a published board drew its methyl this way), but the finding is an error for the validator: the fix is `hashed` or `wedge`.
    var CHEM_SCENE = /H\d|^C\d*H|Cl|Br|OH|NH|COO|^(Me|Et|Ph)$/,
      CHEM_GROUP = /^(?:(?:Cl|Br|Si|Li|Na|Mg|H|C|N|O|F|P|S|I|B|K|D)\d*)+$|^(Me|Et|Ph|Pr|Bu|R)$/;
    function chemText(t) {
      return String(t == null ? '' : t)
        .replace(/\\(mathrm|text|rm)/g, '')
        .replace(/[$_{}^\s\\]/g, '');
    }
    function stereoDashes(entries, prims) {
      var bb = primsBox(prims);
      if (!bb) return [];
      var texts = entries
        .filter(function (en) {
          return en.type === 'text' && en.made[0];
        })
        .map(function (en) {
          return { at: en.made[0].at, t: chemText(en.made[0].t) };
        });
      if (
        !texts.some(function (x) {
          return CHEM_SCENE.test(x.t);
        })
      )
        return [];
      var tol = 0.02 * (Math.max(bb.w, bb.h) || 1),
        near = function (a, b) {
          return len(sub(a, b)) <= tol;
        },
        out = [];
      function ends(q, skip) {
        // how many other strokes end (or turn a corner) at q, and whether one passes through it
        var n = 0,
          through = false;
        entries.forEach(function (en) {
          if (en === skip) return;
          en.made.forEach(function (p) {
            if (p.k === 'line' || p.k === 'arrow' || p.k === 'wedge' || p.k === 'zig') {
              if (near(q, p.a) || near(q, p.b)) n++;
              else if (segDist(q, [p.a, p.b]) <= tol) through = true;
            } else if (p.k === 'poly' && !p.ghost)
              p.pts.forEach(function (v, i) {
                if (!near(q, v)) return;
                n += p.closed || (i > 0 && i < p.pts.length - 1) ? 2 : 1;
              });
            else if (p.k === 'curve' && p.pts.length) {
              if (near(q, p.pts[0]) || near(q, p.pts[p.pts.length - 1])) n++;
            }
          });
        });
        return { n: n, through: through };
      }
      entries.forEach(function (en) {
        if (en.type !== 'line' || !en.e.dashed || !en.made[0] || en.made[0].k !== 'line') return;
        var a = en.made[0].a,
          b = en.made[0].b,
          ea = ends(a, en),
          eb = ends(b, en),
          names = en.e.line;
        [
          [a, b, ea, eb, names[0], names[1]],
          [b, a, eb, ea, names[1], names[0]],
        ].forEach(function (c) {
          if (out.indexOf(en) >= 0) return;
          var S = c[0],
            T = c[1],
            L = len(sub(T, S));
          if (c[2].n < 2 || c[3].n || c[3].through || !(L > tol)) return;
          var lab = en.e.label != null && CHEM_GROUP.test(chemText(en.e.label)) ? chemText(en.e.label) : null;
          texts.forEach(function (x) {
            if (!lab && CHEM_GROUP.test(x.t) && len(sub(x.at, T)) <= 0.8 * L && len(sub(x.at, T)) < len(sub(x.at, S)))
              lab = x.t;
          });
          if (!lab) return;
          out.push(en);
          en.lint = {
            at: en.at,
            code: 'stereo-as-dash',
            msg:
              en.at +
              ': a dashed line from ' +
              JSON.stringify(c[4]) +
              ' to ' +
              JSON.stringify(c[5]) +
              ' (' +
              lab +
              ') is drawn as a bond out of the page, but a plain dashed line is a construction, axis or mirror line, and reads like one. ' +
              'A bond going away from you is {"hashed": [' +
              JSON.stringify(c[4]) +
              ', ' +
              JSON.stringify(c[5]) +
              ']}, one coming towards you {"wedge": [' +
              JSON.stringify(c[4]) +
              ', ' +
              JSON.stringify(c[5]) +
              ']} (narrow at the atom in the ring or chain, wide at the group); a bond in the plane is a plain line',
          };
        });
      });
      return out.map(function (en) {
        return en.lint;
      });
    }
    // The marks of a direction square to the page in a sketch (its `outof`/`into` entries and hand-built look-alikes), each with whether
    // it sits on a point another shape of the picture uses. In the scene's own units. See PAGE_R above.
    function directionMarks(entries, prims) {
      var bb = primsBox(prims);
      if (!bb) return [];
      var ext = Math.max(bb.w, bb.h) || 1,
        tol = PAGE_TOL * ext,
        out = [];
      var near = function (a, b) {
        return len(sub(a, b)) <= tol;
      };
      function onSeg(q, a, b) {
        var d = sub(b, a),
          L2 = d[0] * d[0] + d[1] * d[1];
        if (L2 < 1e-12) return near(q, a);
        var t = Math.max(0, Math.min(1, ((q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]) / L2));
        return near(q, add(a, mul(d, t)));
      }
      function onPts(q, ps, closed) {
        for (var i = 0; i < ps.length; i++) {
          if (near(q, ps[i])) return true;
          if (i + 1 < ps.length && onSeg(q, ps[i], ps[i + 1])) return true;
        }
        return !!closed && ps.length > 2 && onSeg(q, ps[ps.length - 1], ps[0]);
      }
      function uses(p, q) {
        // does this shape of the picture use the point q (a centre, an end, a corner, a point on it)?
        switch (p.k) {
          case 'line':
          case 'arrow':
          case 'zig':
          case 'wedge':
            return onSeg(q, p.a, p.b);
          case 'dim':
            return near(q, p.a) || near(q, p.b);
          case 'poly':
            return onPts(q, p.pts, p.closed || p.ghost);
          case 'curve':
            return onPts(q, p.pts, false);
          case 'circle':
            return near(q, p.c) || Math.abs(len(sub(q, p.c)) - p.r) <= tol;
          case 'angle':
            return near(q, p.v);
          case 'items':
            return near(q, p.at);
        }
        return false; // a dot, a text, a tick's number, shading, another direction mark: not what a direction is about
      }
      var taken = {};
      entries.forEach(function (en) {
        if (en.type === 'outof' || en.type === 'into') {
          out.push({
            at: en.at,
            c: en.made[0].c,
            way: en.type === 'outof' ? 'out' : 'in',
            mine: [en.i],
            el: en.made[0].el,
            field: !!en.e.field,
          });
          return;
        }
        if (en.type !== 'circle' || !en.made[0] || en.made[0].ghost) return;
        var C = en.made[0];
        if (!(C.r <= PAGE_LOOK * ext)) return;
        var dots = entries.filter(function (o) {
          return o !== en && o.type === 'dot' && near(o.made[0].c, C.c);
        });
        var bars = entries.filter(function (o) {
          return (
            o !== en &&
            o.type === 'line' &&
            near(mul(add(o.made[0].a, o.made[0].b), 0.5), C.c) &&
            len(sub(o.made[0].b, o.made[0].a)) <= 3 * C.r
          );
        });
        var way = dots.length ? 'out' : bars.length >= 2 ? 'in' : null;
        if (!way) return;
        var mine = [en.i].concat(
          (way === 'out' ? dots : bars).map(function (o) {
            return o.i;
          }),
        );
        mine.forEach(function (k) {
          taken[k] = true;
        });
        out.push({ at: en.at, c: C.c, way: way, mine: mine, hand: true, el: C.el });
      });
      out.forEach(function (m) {
        m.used =
          m.field ||
          entries.some(function (o) {
            return (
              m.mine.indexOf(o.i) < 0 &&
              !(taken[o.i] && o.type !== 'circle') &&
              o.made.some(function (p) {
                return uses(p, m.c);
              })
            );
          });
      });
      return out;
    }
    function mapPrim(pr, f, sc) {
      var c = Object.assign({}, pr);
      ['a', 'b', 'c', 'at', 'v', 'p', 'q'].forEach(function (k) {
        if (Array.isArray(c[k])) c[k] = f(c[k]);
      });
      if (c.pts) c.pts = c.pts.map(f);
      if (c.region) c.region = { kind: c.region.kind, side: c.region.side, pts: c.region.pts.map(f) };
      if (typeof c.r === 'number') c.r = c.r * sc;
      if (c.k === 'items') {
        // a part drawn from its own items: follows the same move and turn
        var o = f([0, 0]),
          e = f([1, 0]);
        c.deg = (c.deg || 0) + (Math.atan2(e[1] - o[1], e[0] - o[0]) * 180) / Math.PI;
        c.w = c.w * sc;
      }
      return c;
    }
    function primsBox(prims) {
      var b = null,
        addP = function (p) {
          b = union(b, box(p[0], p[1], 0, 0));
        };
      prims.forEach(function (p) {
        if (p.ghost || p.k === 'shade') return;
        if (p.k === 'circle') {
          addP([p.c[0] - p.r, p.c[1] - p.r]);
          addP([p.c[0] + p.r, p.c[1] + p.r]);
          return;
        }
        if (p.k === 'items') {
          addP(p.at);
          addP(add(p.at, rot([p.w, 0], p.deg || 0)));
          return;
        }
        ['a', 'b', 'c', 'at', 'v', 'p', 'q'].forEach(function (k) {
          if (Array.isArray(p[k])) addP(p[k]);
        });
        (p.pts || []).forEach(addP);
      });
      return b;
    }
    // Step two: prims to the items the player already draws, in pixels (y down). `mapping` is how the sketch's units
    // land: a whole scene is scaled so its longest side is 400 px; a part inside an object 200 px; on a graph, the
    // graph's own axes (x and y may then scale differently).
    function sketchItems(prims, mapping, asPart) {
      var items = [],
        labels = [],
        T = mapping.T,
        Sx = mapping.Sx,
        Sy = mapping.Sy,
        Sm = (Sx + Sy) / 2,
        bb = primsBox(prims);
      var cen = bb ? T([bb.x + bb.w / 2, bb.y + bb.h / 2]) : [0, 0],
        later = [];
      function push(p, it) {
        it.el = p.el;
        if (p.tone && !it.tone) it.tone = p.tone;
        items.push(it);
        return it;
      }
      function dashes(p, ps) {
        // the board's pen draws a dashed curve only thinner, so a dashed curve is short lines
        var on = true,
          left = DASH_ON,
          cur = ps[0];
        for (var i = 1; i < ps.length; i++) {
          var a = ps[i - 1],
            b = ps[i],
            L = len(sub(b, a)),
            done = 0;
          while (L - done > left) {
            var nx = add(a, mul(sub(b, a), (done + left) / L));
            if (on) push(p, { type: 'line', from: cur, to: nx, role: 'dash' });
            done += left;
            cur = nx;
            on = !on;
            left = on ? DASH_ON : DASH_OFF;
          }
          left -= L - done;
        }
        if (on) push(p, { type: 'line', from: cur, to: ps[ps.length - 1], role: 'dash' });
      }
      function head(p, ps, where) {
        if (ps.length < 2) return;
        var lens = [0];
        for (var i = 1; i < ps.length; i++) lens.push(lens[i - 1] + len(sub(ps[i], ps[i - 1])));
        var want = where === 'mid' ? lens[lens.length - 1] / 2 : lens[lens.length - 1],
          j = 1;
        while (j < ps.length - 1 && lens[j] < want) j++;
        var f = (want - lens[j - 1]) / Math.max(lens[j] - lens[j - 1], 1e-9),
          tip = add(ps[j - 1], mul(sub(ps[j], ps[j - 1]), f)),
          d = unit(sub(ps[j], ps[j - 1])),
          n = rot(d, 90);
        var back = sub(tip, mul(d, HEAD_SIZE));
        push(p, { type: 'line', from: add(back, mul(n, HEAD_SIZE * 0.55)), to: tip, role: 'head' });
        push(p, { type: 'line', from: add(back, mul(n, -HEAD_SIZE * 0.55)), to: tip, role: 'head' });
      }
      function text(p, t, c, size, center) {
        var s = size || TEXT;
        if (asPart) {
          items.push({
            type: 'text',
            t: t,
            at: [c[0] - textW(t, s) / 2, c[1] + s * 0.35],
            size: s,
            tone: p.tone,
            el: p.el,
            role: 'symbol',
          });
          return;
        }
        labels.push({
          t: t,
          anchor: c,
          fixed: true,
          center: true,
          valign: 'middle',
          inside: !!center,
          tone: p.tone,
          size: size,
          el: p.el,
          written: !!center,
          region: p.region ? p.region.kind : undefined,
        }); // written: free text at a spot the scene chose (`rows`)
      }
      // Where `labelAt` puts a label is the shape's own, not the default anchor (a poly's top corner, a circle's top, a curve's
      // far end): `center` wrote on the rim, and `left` of a circle started from its top. `ps` = the shape's points.
      function spot(where, ps, closed) {
        if (where === 'center') {
          if (closed) return centreOf(ps);
          var mid = (ps.length - 1) / 2,
            lo = Math.floor(mid),
            hi = Math.ceil(mid); // a line or curve: its own middle, on the stroke
          return mul(add(ps[lo], ps[hi]), 0.5);
        }
        var ax = where === 'left' || where === 'right' ? 0 : 1,
          sign = where === 'left' || where === 'above' ? 1 : -1,
          best = null;
        ps.forEach(function (q) {
          if (best == null || sign * (best - q[ax]) > 0) best = q[ax];
        });
        var tied = ps.filter(function (q) {
            return Math.abs(q[ax] - best) < 1;
          }),
          xs = tied.map(function (q) {
            return q[0];
          }),
          ys = tied.map(function (q) {
            return q[1];
          }); // a flat edge: its middle
        return [
          (Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2,
          (Math.min.apply(null, ys) + Math.max.apply(null, ys)) / 2,
        ];
      }
      function label(p, anchor, seg, ps, closed) {
        if (p.label == null) return;
        var t = String(p.label),
          where = p.labelAt,
          c = where && ps && !asPart ? spot(where, ps, closed) : anchor;
        if (asPart) {
          text(p, t, [c[0], c[1] - TEXT], null);
          return;
        }
        if (where === 'below')
          labels.push({
            t: t,
            anchor: c,
            fixed: true,
            align: 'center',
            valign: 'below',
            vgap: 10,
            away: [0, 1],
            tone: p.tone,
            el: p.el,
          });
        else if (where === 'above')
          labels.push({
            t: t,
            anchor: c,
            fixed: true,
            align: 'center',
            valign: 'above',
            vgap: 10,
            away: [0, -1],
            tone: p.tone,
            el: p.el,
          });
        else if (where === 'left')
          labels.push({
            t: t,
            anchor: c,
            fixed: true,
            align: 'right',
            gap: 10,
            valign: 'middle',
            away: [-1, 0],
            tone: p.tone,
            el: p.el,
          });
        else if (where === 'right')
          labels.push({
            t: t,
            anchor: c,
            fixed: true,
            gap: 10,
            valign: 'middle',
            away: [1, 0],
            tone: p.tone,
            el: p.el,
          });
        else if (where === 'center')
          labels.push({
            t: t,
            anchor: c,
            fixed: true,
            center: true,
            valign: 'middle',
            inside: true,
            asked: true,
            tone: p.tone,
            el: p.el,
          });
        else if (seg) labels.push({ t: t, seg: seg, tone: p.tone, el: p.el });
        else labels.push({ t: t, anchor: c, tone: p.tone, el: p.el });
      }
      prims.forEach(function (p) {
        switch (p.k) {
          case 'line':
          case 'arrow': {
            var a = T(p.a),
              b = T(p.b);
            push(p, { type: p.k, from: a, to: b, dashed: p.dashed || undefined, role: p.role || 'stroke' });
            label(p, mul(add(a, b), 0.5), [a, b], [a, b]);
            break;
          }
          case 'poly': {
            if (p.ghost) break;
            var ps = p.pts.map(T);
            if (p.dashed) {
              ps.concat(p.closed ? [ps[0]] : []).forEach(function (q, i, all) {
                if (i) push(p, { type: 'line', from: all[i - 1], to: q, dashed: true, role: 'stroke' });
              });
            } else
              push(p, {
                type: 'path',
                d:
                  ps
                    .map(function (q, i) {
                      return (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1);
                    })
                    .join(' ') + (p.closed ? ' Z' : ''),
                role: 'stroke',
              });
            var top = ps.reduce(function (m, q) {
              return q[1] < m[1] || (q[1] === m[1] && q[0] > m[0]) ? q : m;
            }, ps[0]);
            label(p, top, null, ps, !!p.closed);
            break;
          }
          case 'circle': {
            if (p.ghost) break;
            var c = T(p.c),
              rx = p.r * Sx,
              ry = p.r * Sy;
            if (p.dashed) {
              var ring = [];
              for (var k = 0; k <= 72; k++)
                ring.push([c[0] + rx * Math.cos((k * Math.PI) / 36), c[1] + ry * Math.sin((k * Math.PI) / 36)]);
              dashes(p, ring);
            } else
              push(
                p,
                rx === ry
                  ? { type: 'circle', c: c, r: rx, role: 'stroke' }
                  : { type: 'circle', c: c, rx: rx, ry: ry, role: 'stroke' },
              );
            // a circle's name sits outside it, on the side away from the middle of the picture (a Venn diagram's A and B)
            var dx = c[0] <= cen[0] ? -0.707 : 0.707;
            if (p.label != null && !p.labelAt) {
              if (asPart) text(p, String(p.label), [c[0], c[1] - ry - TEXT], null);
              else
                labels.push({
                  t: String(p.label),
                  anchor: [c[0] + dx * (rx + 20), c[1] - 0.707 * (ry + 20)],
                  fixed: true,
                  center: true,
                  valign: 'middle',
                  tone: p.tone,
                  el: p.el,
                });
            } else
              label(
                p,
                [c[0], c[1] - ry],
                null,
                [
                  [c[0], c[1] - ry],
                  [c[0], c[1] + ry],
                  [c[0] - rx, c[1]],
                  [c[0] + rx, c[1]],
                ],
                true,
              );
            break;
          }
          case 'curve': {
            var cs = p.pts.map(T);
            if (p.dashed) dashes(p, cs);
            else
              push(
                p,
                p.arcOf && !p.head
                  ? { type: 'curve', pts: cs, role: 'curve', c: T(p.arcOf.c), r: p.arcOf.r * Sm, bare: 1 }
                  : { type: 'curve', pts: cs, role: 'curve' },
              );
            if (p.head === 'mid' || p.head === 'end') head(p, cs, p.head);
            else if (p.head === 'both') {
              head(p, cs, 'end');
              head(p, cs.slice().reverse(), 'end');
            }
            label(p, cs[Math.floor((cs.length - 1) * 0.8)], null, cs);
            break;
          }
          case 'wedge': {
            // a stereo bond: strokes at WEDGE_W px wide, rebuilt at that width after the fit (wedgeMarks)
            var wa = T(p.a),
              wb = T(p.b),
              wn = ++WEDGE_N;
            wedgeStrokes(wa, wb, p.hash, wn).forEach(function (it) {
              push(p, it);
            });
            label(p, mul(add(wa, wb), 0.5), [wa, wb], [wa, wb]);
            break;
          }
          case 'zig': {
            var z0 = T(p.a),
              z1 = T(p.b);
            push(p, { type: 'path', d: zigzag(z0, z1, p.n), role: 'stroke' });
            label(p, mul(add(z0, z1), 0.5), [z0, z1], [z0, z1]);
            break;
          }
          case 'dot': {
            var dc = T(p.c);
            if (p.open) push(p, { type: 'circle', c: dc, r: 8, role: 'point', open: true });
            else {
              push(p, { type: 'circle', c: dc, r: 4, role: 'point' });
              push(p, { type: 'circle', c: dc, r: 1.5, role: 'point' });
            } // the pen has no fill; rings this small read as solid
            label(p, dc);
            break;
          }
          case 'pagedir': {
            // ⊙ / ⊗ centred on its point; `readable` brings it to PAGE_R px after the fit (pm = one mark's number)
            var pc = T(p.c),
              pm = ++PAGE_N;
            push(p, { type: 'circle', c: pc, r: PAGE_R, role: 'pagemark', pm: pm, pmr: 1 });
            if (p.way === 'out') {
              push(p, { type: 'circle', c: pc, r: PAGE_DOT, role: 'pagemark', pm: pm, pmr: PAGE_DOT / PAGE_R });
              push(p, { type: 'circle', c: pc, r: PAGE_DOT / 2, role: 'pagemark', pm: pm, pmr: PAGE_DOT / 2 / PAGE_R });
            } else
              [
                [1, 1],
                [1, -1],
              ].forEach(function (d) {
                var u = mul(unit(d), PAGE_R * 0.68);
                push(p, { type: 'line', from: sub(pc, u), to: add(pc, u), role: 'pagemark', pm: pm });
              });
            if (p.label != null) {
              if (asPart) text(p, String(p.label), [pc[0], pc[1] - PAGE_R - TEXT], null);
              else
                labels.push({
                  t: String(p.label),
                  near: box(pc[0] - PAGE_R, pc[1] - PAGE_R, 2 * PAGE_R, 2 * PAGE_R),
                  pm: pm,
                  tone: p.tone,
                  el: p.el,
                });
            }
            break;
          }
          case 'text':
            if (p.region) later.push(p);
            else text(p, p.t, T(p.at), p.size, true);
            break;
          case 'tlabel': {
            // a tick's number can sit on the shape's edge: it may move off it, where a written word holds its spot
            var ta = T(p.a),
              tb = T(p.b),
              tc = add(ta, mul(unit(sub(tb, ta)), 18));
            if (asPart) text(p, p.t, tc, null, false);
            else
              labels.push({
                t: p.t,
                anchor: tc,
                fixed: true,
                loose: true,
                center: true,
                valign: 'middle',
                inside: true,
                tone: p.tone,
                el: p.el,
              });
            break;
          }
          case 'dim': {
            var d0 = T(p.p),
              d1 = T(p.q),
              da = T(p.a),
              db = T(p.b);
            push(p, { type: 'arrow', from: d0, to: d1, tone: p.tone || 'muted', role: 'dim' });
            push(p, { type: 'arrow', from: d1, to: d0, tone: p.tone || 'muted', role: 'dim' });
            if (len(sub(da, d0)) > 2)
              push(p, { type: 'line', from: da, to: d0, dashed: true, tone: 'muted', role: 'dim' });
            if (len(sub(db, d1)) > 2)
              push(p, { type: 'line', from: db, to: d1, dashed: true, tone: 'muted', role: 'dim' });
            var nl = labels.length;
            label(
              p.label != null && dimTex(p.label) !== p.label ? Object.assign({}, p, { label: dimTex(p.label) }) : p,
              mul(add(d0, d1), 0.5),
              [d0, d1],
              [d0, d1],
            );
            // R37 (2026-11-17, Q77 r5: "d" between the plates' field arrow and its own dimension line, reading as "E d"): a dimension's number stands on the OUTER
            // side of its line, away from what it measures, as on an engineering drawing. Only the side it prefers: the solver still takes the other one when
            // the outer is blocked or outside the frame. A dimension on the thing itself (no offset) and one asked a side (`labelAt`) are left as they were.
            if (labels.length > nl && !p.labelAt && len(sub(da, d0)) > 2 && labels[nl].seg)
              labels[nl].side = unit(sub(d0, da));
            break;
          }
          case 'angle': {
            var vx = T(p.v),
              u0 = unit(sub(T(p.a), vx)),
              u1 = unit(sub(T(p.b), vx)),
              rr = p.r != null ? p.r * Sm : 30,
              mid;
            if (p.right) {
              var q1 = add(vx, mul(u0, rr * 0.6)),
                q3 = add(vx, mul(u1, rr * 0.6));
              push(p, {
                type: 'curve',
                pts: [q1, add(q1, mul(u1, rr * 0.6)), q3],
                tone: p.tone || 'muted',
                role: 'right-angle',
                c: vx,
              }); // c: its corner, so `spreadCorners` can lay it out with the other marks there
              mid = add(vx, mul(unit(add(u0, u1)), rr + 20));
            } else {
              var a0 = Math.atan2(u0[1], u0[0]),
                a1 = Math.atan2(u1[1], u1[0]),
                ar = [];
              if (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
              if (a0 - a1 > Math.PI) a1 += 2 * Math.PI;
              if (p.reflex) a1 += a1 > a0 ? -2 * Math.PI : 2 * Math.PI; // `reflex: 1`: the other side of the corner (a 240 degree angle is not its 120 degree arc)
              for (var an = p.reflex ? 24 : 12, ai = 0; ai <= an; ai++) {
                var av = a0 + ((a1 - a0) * ai) / an;
                ar.push(add(vx, [rr * Math.cos(av), rr * Math.sin(av)]));
              }
              push(p, { type: 'curve', pts: ar, tone: p.tone || 'muted', role: 'angle', c: vx, r: rr });
              var am = (a0 + a1) / 2;
              mid = add(vx, [(rr + 22) * Math.cos(am), (rr + 22) * Math.sin(am)]);
            }
            // `labelAt` (left | right | above | below) is the side of the arc the writer asked the label on (R35, 2026-11-17: an angle's label ignored it). It stays a
            // request carried on the label (`askSide`), not a place: `leaders` puts the label on that side of the arc when the place there is clear, and
            // otherwise leaves it where the search gave it room, or moves it to the nearest clear space with a leader line. `center` and none ask nothing.
            if (p.label != null) {
              if (asPart) text(p, String(p.label), mid, null);
              else
                labels.push({
                  t: String(p.label),
                  anchor: mid,
                  fixed: true,
                  center: true,
                  valign: 'middle',
                  tone: p.tone,
                  el: p.el,
                  askSide: SIDES.indexOf(p.labelAt) >= 0 ? p.labelAt : undefined,
                });
            }
            break;
          }
          case 'items': {
            var ka = (p.w * Sm) / Math.max(p.base, 1e-9),
              origin = T(p.at),
              n0 = items.length;
            p.items.forEach(function (it) {
              var o = LC.placeItem(it, origin, ka, -(p.deg || 0));
              o.el = p.el;
              if (p.tone && !o.tone) o.tone = p.tone;
              if (o.type === 'text') o.size = (it.size || TEXT) * ka;
              items.push(o);
            }); // a symbol's letter grows with it, or it drifts off centre
            label(p, origin, null, boxPoints(items.slice(n0)), true);
            break;
          }
          case 'shade': {
            var bx = null;
            p.ins.forEach(function (r) {
              var q = r.prim,
                pts =
                  q.k === 'circle'
                    ? [
                        [q.c[0] - q.r, q.c[1] - q.r],
                        [q.c[0] + q.r, q.c[1] + q.r],
                      ]
                    : q.pts,
                one = null;
              pts.map(T).forEach(function (m) {
                one = union(one, box(m[0], m[1], 0, 0));
              });
              if (!bx) bx = one;
              else {
                var x0 = Math.max(bx.x, one.x),
                  y0 = Math.max(bx.y, one.y);
                bx = box(
                  x0,
                  y0,
                  Math.max(0, Math.min(bx.x + bx.w, one.x + one.w) - x0),
                  Math.max(0, Math.min(bx.y + bx.h, one.y + one.h) - y0),
                );
              }
            });
            var inv = mapping.inv,
              inside = function (m) {
                var q = inv(m);
                return (
                  p.ins.every(function (r) {
                    return r.inside(q);
                  }) &&
                  !p.outs.some(function (r) {
                    return r.inside(q);
                  })
                );
              };
            var gap = p.gap || HATCH_GAP,
              hs = hatchLines(inside, bx, gap, p.deg == null ? HATCH_DEG : p.deg, p.tone, p.el);
            for (var tries = 0; tries < 5 && hs.length > 150; tries++) {
              gap *= 1.5;
              hs = hatchLines(inside, bx, gap, p.deg == null ? HATCH_DEG : p.deg, p.tone, p.el);
            }
            if (!hs.length && !p.allowEmpty)
              stop('empty-region', 'shade: the region is empty (those shapes do not overlap that way)');
            hs.forEach(function (h) {
              items.push(h);
            });
            if (p.label != null && hs.length) label(p, hs[Math.floor(hs.length / 2)].from, null, boxPoints(hs), true);
            break;
          }
        }
      });
      later.forEach(function (p) {
        var at = placeRegion(p, items, labels, T);
        text(p, p.t, at.c, at.size === (p.size || TEXT) ? p.size : at.size, true);
      }); // after every stroke is known
      return { items: items, labels: labels };
    }
    // Step 3b.2: where a region label goes. The candidates are spots on a 4 px grid (or beside a segment, at growing distances on either side);
    // the best is the one whose box stays furthest from every stroke and every label already placed (up to a cap), then nearest the region's
    // middle. `items` are the strokes in pixels, `labels` the labels so far (those with a fixed anchor count as boxes). Nothing is moved after.
    function rlSegDist(p, a, b) {
      var d = sub(b, a),
        l2 = d[0] * d[0] + d[1] * d[1],
        t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
      return len(sub(p, add(a, mul(d, t))));
    }
    function rlBoxSegDist(B, a, b) {
      // 0 when the segment touches the box, else the least distance between them
      if (clipLen(a, b, B) > 0 || (a[0] >= B.x && a[0] <= B.x + B.w && a[1] >= B.y && a[1] <= B.y + B.h)) return 0;
      var cs = [
          [B.x, B.y],
          [B.x + B.w, B.y],
          [B.x + B.w, B.y + B.h],
          [B.x, B.y + B.h],
        ],
        m = Math.min(
          rlSegDist(a, cs[0], cs[1]),
          rlSegDist(a, cs[1], cs[2]),
          rlSegDist(a, cs[2], cs[3]),
          rlSegDist(a, cs[3], cs[0]),
          rlSegDist(b, cs[0], cs[1]),
          rlSegDist(b, cs[1], cs[2]),
          rlSegDist(b, cs[2], cs[3]),
          rlSegDist(b, cs[3], cs[0]),
        );
      cs.forEach(function (c) {
        m = Math.min(m, rlSegDist(c, a, b));
      });
      return m;
    }
    function rlBoxGap(A, B) {
      var dx = Math.max(0, Math.max(A.x - (B.x + B.w), B.x - (A.x + A.w))),
        dy = Math.max(0, Math.max(A.y - (B.y + B.h), B.y - (A.y + A.h)));
      return Math.sqrt(dx * dx + dy * dy);
    }
    var OUT_AIR = 14; // px an outside text keeps from every stroke before it wants to be nearer the shape (laptop 0.55x: 8 px)
    var REGION_ROOM = 6,
      REGION_SHRINK = [1, 0.85, 0.72]; // a region label wants this much air; where there is none it is written smaller (a floor of 22 px) before it is written over ink
    function placeRegion(p, items, labels, T) {
      // -> { c: centre, size }
      var R = p.region,
        ps = R.pts.map(T),
        s0 = p.size || TEXT,
        CAP = 30,
        segs = [],
        boxes = [];
      items.forEach(function (it) {
        if (it.type === 'text') boxes.push(textBox(it));
        else if (!it.soft)
          segments(it).forEach(function (sg) {
            segs.push(sg);
          });
      });
      labels.forEach(function (L) {
        if (L.anchor && L.t != null && L.center) {
          var ls = L.size || TEXT,
            lw = textW(L.t, ls);
          boxes.push(box(L.anchor[0] - lw / 2, L.anchor[1] - ls / 2, lw, ls));
        }
      });
      var bb = null;
      ps.forEach(function (q) {
        bb = union(bb, box(q[0], q[1], 0, 0));
      });
      var mid = centreOf(ps),
        n = ps.length,
        total = 0,
        lens = [0];
      for (var i = 1; i < n; i++) {
        total += len(sub(ps[i], ps[i - 1]));
        lens.push(total);
      }
      function along(f) {
        var want = total * f,
          j = 1;
        while (j < n - 1 && lens[j] < want) j++;
        var t = (want - lens[j - 1]) / Math.max(lens[j] - lens[j - 1], 1e-9);
        return { at: add(ps[j - 1], mul(sub(ps[j], ps[j - 1]), t)), d: unit(sub(ps[j], ps[j - 1])) };
      }
      var hint = { left: [-1, 0], right: [1, 0], above: [0, -1], below: [0, 1] }[R.side];
      function at(size) {
        // the best spot for the label written at this size: { c, clear, score, size }
        var w = textW(p.t, size),
          h = size,
          best = null;
        function clear(c, those) {
          var B = box(c[0] - w / 2, c[1] - h / 2, w, h),
            m = CAP,
            sg = those || segs;
          for (var i = 0; i < sg.length && m > 0; i++) m = Math.min(m, rlBoxSegDist(B, sg[i][0], sg[i][1]));
          boxes.forEach(function (O) {
            m = Math.min(m, rlBoxGap(B, O));
          });
          return m;
        }
        function consider(c, score) {
          var k = clear(c);
          score = k * 3 + score;
          if (!best || score > best.score) best = { c: c, clear: k, score: score, size: size };
        }
        // R37 (2026-11-17, Q76 r5: "oil" 50 px under the prism's base, away from everything): a text OUTSIDE a shape sits just clear of the shape's own edge
        // (OUT_AIR px, as near as that allows) and as clear as it can be of everything else (the rest of the picture and the other labels). Judged apart:
        // clearance from the shape's own edges was what pushed it away, nearest the middle of the box, far from the shape it names.
        var own = function (sg) {
          return ps.some(function (a, i) {
            var b = ps[(i + 1) % ps.length],
              m = mul(add(sg[0], sg[1]), 0.5);
            return rlSegDist(m, a, b) < 1.5 && rlSegDist(sg[0], a, b) < 1.5 && rlSegDist(sg[1], a, b) < 1.5;
          });
        };
        var others = null;
        function edgeGap(c) {
          var B = box(c[0] - w / 2, c[1] - h / 2, w, h),
            g = 1e9;
          for (var i = 0; i < ps.length; i++) g = Math.min(g, rlBoxSegDist(B, ps[i], ps[(i + 1) % ps.length]));
          return g;
        }
        function considerOut(c) {
          others =
            others ||
            segs.filter(function (sg) {
              return !own(sg);
            });
          var k = clear(c, others),
            eg = edgeGap(c),
            score = 3 * k + 3 * Math.min(eg, OUT_AIR) - Math.max(0, eg - OUT_AIR) * 1.2 - len(sub(c, mid)) * 0.005;
          if (!best || score > best.score) best = { c: c, clear: Math.min(k, eg), score: score, size: size };
        }
        function fully(c, inside) {
          return [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ].every(function (d) {
            return polyContains(ps, [c[0] + (d[0] * w) / 2, c[1] + (d[1] * h) / 2]) === inside;
          });
        }
        if (R.kind === 'in' || R.kind === 'out') {
          var inside = R.kind === 'in',
            pad = inside ? 0 : 90;
          for (var pass = 0; pass < 2 && !best; pass++)
            // pass 1 insists the whole box is in (or out); pass 2 only its middle, for a region too small to hold it
            for (var y = bb.y - pad; y <= bb.y + bb.h + pad; y += 4)
              for (var x = bb.x - pad; x <= bb.x + bb.w + pad; x += 4) {
                var c = [x, y];
                if (pass ? polyContains(ps, c) !== inside : !fully(c, inside)) continue;
                // an outside text sits just clear of the shape (OUT_AIR from every stroke, and as near its edge as that allows), not at the best-cleared
                // spot nearest the middle, which for a shape in a big box is far away and reads as belonging to nothing
                if (inside) consider(c, -len(sub(c, mid)) * 0.02);
                else considerOut(c);
              }
          return best || { c: mid, clear: 0, score: -1e9, size: size };
        }
        [0.5, 0.35, 0.65].forEach(function (f, fi) {
          // beside: out from the middle, or a third along, on each normal (one if `side` says)
          var P0 = along(f),
            nm = rot(P0.d, 90);
          [nm, mul(nm, -1)].forEach(function (nv) {
            if (hint && nv[0] * hint[0] + nv[1] * hint[1] < 0.3) return;
            var half = (Math.abs(nv[0]) * w) / 2 + (Math.abs(nv[1]) * h) / 2;
            for (var dd = 8; dd <= 70; dd += 4) {
              var c = add(P0.at, mul(nv, half + dd));
              consider(c, -dd * 0.2 - fi * 2);
            }
          });
        });
        return best || { c: mid, clear: 0, score: -1e9, size: size };
      }
      var first = null,
        pick = null;
      REGION_SHRINK.forEach(function (k) {
        if (pick) return;
        var got = at(k === 1 ? s0 : Math.max(22, Math.round(s0 * k)));
        if (!first) first = got;
        if (got.clear >= REGION_ROOM) pick = got;
      });
      pick = pick || first;
      return { c: pick.c, size: pick.size };
    }
    // The middle of a closed shape: the centre of its area, so a triangle's is inside it (a box around it can be far off)
    function centreOf(ps) {
      var A = 0,
        cx = 0,
        cy = 0;
      ps.forEach(function (q, i) {
        var r = ps[(i + 1) % ps.length],
          c = q[0] * r[1] - r[0] * q[1];
        A += c;
        cx += (q[0] + r[0]) * c;
        cy += (q[1] + r[1]) * c;
      });
      if (Math.abs(A) < 1e-6) {
        var b = null;
        ps.forEach(function (q) {
          b = union(b, box(q[0], q[1], 0, 0));
        });
        return [b.x + b.w / 2, b.y + b.h / 2];
      }
      return [cx / (3 * A), cy / (3 * A)];
    }
    function boxPoints(items) {
      var b = null;
      items.forEach(function (it) {
        b = union(b, itemBox(it));
      });
      return b
        ? [
            [b.x, b.y],
            [b.x + b.w, b.y],
            [b.x + b.w, b.y + b.h],
            [b.x, b.y + b.h],
          ]
        : [[0, 0]];
    }
    function segmentCount(items) {
      return items.reduce(function (n, it) {
        return n + (it.type === 'curve' ? it.pts.length - 1 : it.type === 'path' ? pathPoints(it.d).length : 1);
      }, 0);
    }
    // A sketch's named points, worked out: for tests that check a construction by arithmetic.
    function sketchPoints(sk, ctx) {
      var S0 = sketchPrims(sk, ctx || {}),
        out = {};
      Object.keys(sk.points || {}).forEach(function (n) {
        try {
          out[n] = S0.pt(n);
        } catch (e) {
          out[n] = null;
        }
      });
      return out;
    }
    // ctx: {inline, presets, args, frame: {T, Sx, Sy, inv} (a graph's axes), asPart, span, ports}
    function compileSketch(sk, ctx) {
      ctx = ctx || {};
      if (!isObj(sk)) {
        var e0 = { at: 'sketch', code: 'bad-sketch', msg: 'sketch: must be an object' };
        return { items: [], labels: [], problems: [e0.msg], errors: [e0], notes: [] };
      }
      var bad = Object.keys(sk).filter(function (k) {
        return !has(SCHEMA.sketch, k);
      });
      if (bad.length) {
        var e1 = {
          at: 'sketch',
          code: 'unknown-key',
          msg: 'sketch: "' + bad[0] + '" is not a key here (points, draw, assert)',
        };
        return { items: [], labels: [], problems: [e1.msg], errors: [e1], notes: [] };
      }
      var S0,
        errors = [],
        notes = [],
        items = [],
        labels = [],
        ports = {},
        lints = [];
      try {
        S0 = sketchPrims(sk, { inline: ctx.inline, presets: ctx.presets, args: ctx.args });
        errors = S0.errors;
        notes = S0.notes;
        lints = S0.lints || [];
        if (!errors.length) {
          if (!S0.prims.length) stop('empty', 'nothing to draw');
          var bb = primsBox(S0.prims);
          if (!bb) stop('empty', 'nothing to draw: every entry is a ghost');
          var mapping = ctx.frame;
          if (!mapping) {
            var ext = Math.max(bb.w, bb.h) || 1,
              S = (ctx.asPart ? PART_SIZE : 4 * UNIT) / ext,
              ox = bb.x,
              oy = bb.y + bb.h,
              names = Array.isArray(ctx.ports) ? ctx.ports : [];
            if (ctx.asPart && ctx.span && names.length >= 2) {
              // a part on a wire: its first port at 0,0, its second at span
              var a = S0.pt(names[0]),
                b = S0.pt(names[1]);
              if (Math.abs(a[1] - b[1]) > 1e-6 || len(sub(b, a)) < 1e-9)
                stop('bad-part', 'a part with a span needs its first two ports level, left to right');
              S = ctx.span / len(sub(b, a));
              ox = a[0];
              oy = a[1];
            }
            mapping = {
              T: function (p) {
                return [(p[0] - ox) * S, (oy - p[1]) * S];
              },
              Sx: S,
              Sy: S,
              inv: function (m) {
                return [m[0] / S + ox, oy - m[1] / S];
              },
            };
          }
          var r = sketchItems(S0.prims, mapping, ctx.asPart);
          items = r.items;
          labels = r.labels;
          var cnt = segmentCount(items);
          if (cnt > SKETCH_LIMIT) stop('too-many-segments', cnt + ' strokes, the limit is ' + SKETCH_LIMIT);
          (Array.isArray(ctx.ports) ? ctx.ports : []).forEach(function (n) {
            ports[n] = mapping.T(S0.pt(n));
          });
        }
      } catch (e) {
        errors = errors.concat([{ at: 'sketch', code: e.code || 'compile', msg: 'sketch: ' + e.message }]);
      }
      if (errors.length) {
        items = [];
        labels = [];
        lints = [];
      }
      return {
        items: items,
        labels: labels,
        problems: errors.map(function (e) {
          return e.msg;
        }),
        errors: errors,
        notes: notes,
        ports: ports,
        lints: lints,
        replaced: errors.length ? [] : S0.replaced || [],
      };
    }

    // ---------- energy levels ----------
    function compileLevels(lv) {
      var Es = lv.levels.map(function (l) {
          return l.E;
        }),
        lo = Math.min.apply(null, Es),
        hi = Math.max.apply(null, Es),
        H = 3.6 * UNIT,
        W = 3 * UNIT;
      var Y = function (e) {
          return ((hi - e) / (hi - lo || 1)) * H;
        },
        items = [],
        labels = [],
        ys = {},
        groups = [],
        orders = [];
      // to scale; each level may move up or down (its energy order is kept), so crowded levels spread only as much
      // as their labels need, decided by the same objective as every other diagram
      lv.levels.forEach(function (l) {
        var y = Y(l.E),
          gid = 'lv' + l.n,
          i0 = items.length,
          l0 = labels.length;
        ys[l.n] = y;
        groups.push({ id: gid, dir: [0, 1], lo: -H, hi: H, w: 0.002, stage: 1 });
        items.push({ type: 'line', from: [0, y], to: [W, y], role: 'level', g: gid });
        if (l.label) labels.push({ t: l.label, anchor: [W, y], gap: 14, valign: 'middle', fixed: true, g: gid });
        if (l.value)
          labels.push({
            t: l.value,
            anchor: [0, y],
            align: 'right',
            gap: 14,
            valign: 'middle',
            fixed: true,
            size: 26,
            g: gid,
          });
        tag(items, i0, String(l.id || 'n=' + l.n));
        tag(labels, l0, String(l.id || 'n=' + l.n));
      });
      var byE = lv.levels.slice().sort(function (a, b) {
        return b.E - a.E;
      }); // higher energy is drawn higher (smaller y)
      for (var i = 0; i + 1 < byE.length; i++)
        orders.push({ above: 'lv' + byE[i].n, below: 'lv' + byE[i + 1].n, y: [ys[byE[i].n], ys[byE[i + 1].n]] });
      (lv.transitions || []).forEach(function (t, i) {
        var i0 = items.length,
          l0 = labels.length,
          x = W * (0.2 + (0.6 * (i + 1)) / ((lv.transitions.length || 1) + 1));
        items.push({
          type: 'arrow',
          from: [x, ys[t.from]],
          to: [x, ys[t.to]],
          tone: t.tone || 'accent',
          role: 'transition',
          pg: ['lv' + t.from, 'lv' + t.to],
        });
        if (t.label)
          labels.push({
            t: t.label,
            seg: [
              [x, ys[t.from]],
              [x, ys[t.to]],
            ],
            tone: t.tone || 'accent',
            pg: ['lv' + t.from, 'lv' + t.to],
          });
        tag(items, i0, elName(t, 'transition', i));
        tag(labels, l0, elName(t, 'transition', i));
      });
      return { items: items, labels: labels, problems: [], groups: groups, orders: orders };
    }

    // ---------- table: rows and columns of text or maths (ADR 0046) ----------
    // What has the shape of a table gets one: amounts at different moments (t = 0 / t / ∞), two cases side by side. Each row is a part
    // of its own (its `id`, else row1, row2 …; the column heads are "head", the rules "grid"), so a teacher fills it row by row on his
    // words; with `by: "col"` each column is the part instead (its name from `cols`, else col1, col2 …, its head cell with it), so two
    // cases side by side are filled one case at a time. Columns are as wide as their widest cell in the board's own font; cells keep
    // their place (they are never moved like labels).
    // The names the families make up for their own parts: a writer's id equal to one would make two things answer to one name, so
    // checkSchema refuses it (reservedName). The compilers below name their parts from here, so the two can't drift apart.
    var MADE = {
      table: { names: ['head', 'grid'], numbered: ['row', 'col'] },
      signline: { names: ['line'], numbered: ['p', 's'] },
      flow: { names: [], numbered: ['e'] },
    };
    function reservedName(fam, id) {
      var m = MADE[fam],
        s = String(id);
      return (
        !!m &&
        (m.names.indexOf(s) >= 0 ||
          m.numbered.some(function (p) {
            return new RegExp('^' + p + '\\d+$').test(s);
          }))
      );
    }
    var MIN_TEXT = 18; // the smallest size a cell is readable at on the board (shown at about 0.55× on a laptop)
    function tableAt(tb, size) {
      // the table set at one text size: its items and its size before fitting
      var head = tb.head || null,
        rows = tb.rows || [],
        byCol = tb.by === 'col',
        T = MADE.table;
      var n = Math.max(
        head ? head.length : 0,
        rows.reduce(function (m, r) {
          return Math.max(m, (r.cells || []).length);
        }, 0),
      );
      var padX = Math.max(10, Math.round((22 * size) / TEXT)),
        all = (head ? [head] : []).concat(
          rows.map(function (r) {
            return r.cells || [];
          }),
        );
      var tall = function (t) {
        return /\\[dt]?frac|\\sqrt|\^\{|_\{/.test(String(t));
      };
      var colW = [];
      for (var c = 0; c < n; c++)
        colW.push(
          all.reduce(function (m, r) {
            return Math.max(m, textW(String(r[c] == null ? '' : r[c]), size));
          }, 0) +
            2 * padX,
        );
      var rowH = all.map(function (r) {
        return (r.some(tall) ? 1.9 : 1.35) * size;
      });
      var W = colW.reduce(function (a, b) {
          return a + b;
        }, 0),
        cells = [],
        items = [],
        y = 0,
        xs = [0];
      colW.forEach(function (w) {
        xs.push(xs[xs.length - 1] + w);
      });
      var rowName = function (k) {
        return head && k === 0
          ? T.names[0]
          : String((rows[k - (head ? 1 : 0)] || {}).id || T.numbered[0] + (k + (head ? 0 : 1)));
      };
      var colName = function (c) {
        return String((tb.cols || [])[c] || T.numbered[1] + (c + 1));
      };
      all.forEach(function (r, k) {
        var h = rowH[k],
          base = y + h * 0.62 + (r.some(tall) ? size * 0.1 : 0);
        for (var c = 0; c < n; c++) {
          var t = String(r[c] == null ? '' : r[c]);
          if (!t.trim()) continue;
          cells.push({
            part: byCol ? colName(c) : rowName(k),
            order: byCol ? c : k,
            it: {
              type: 'text',
              t: t,
              at: [xs[c] + (colW[c] - textW(t, size)) / 2, base],
              size: size,
              role: 'cell',
              tone: head && k === 0 ? 'muted' : (rows[k - (head ? 1 : 0)] || {}).tone,
            },
          });
        }
        y += h;
      });
      // in part order (row by row, or column by column), so each part's cells are drawn together
      cells
        .sort(function (a, b) {
          return a.order - b.order;
        })
        .forEach(function (cl) {
          var i0 = items.length;
          items.push(cl.it);
          tag(items, i0, cl.part);
        });
      var g0 = items.length;
      if (head) items.push({ type: 'line', from: [0, rowH[0]], to: [W, rowH[0]], tone: 'muted', role: 'grid' });
      for (var c2 = 1; c2 < n; c2++)
        items.push({ type: 'line', from: [xs[c2], 0], to: [xs[c2], y], tone: 'muted', role: 'grid' });
      tag(items, g0, T.names[1]);
      return { items: items, w: W, h: y };
    }
    // room: {w, h}, the box the table may take (its margins kept). The fit after compiling shrinks positions but never text, so a table
    // larger than its box, either way, would have its rows or cells pushed into each other: it is set at the largest size (at most the
    // usual one) at which it fits both ways, and refused below the smallest readable size, never drawn cramped.
    function compileTable(tb, room) {
      var size = TEXT,
        t = tableAt(tb, size);
      var fits = function (r) {
        return !room || ((room.w == null || r.w <= room.w * 1.02) && (room.h == null || r.h <= room.h * 1.02));
      }; // the fit keeps 20 px of margin besides
      if (!fits(t)) {
        var k = Math.min(room.w != null ? room.w / t.w : 1, room.h != null ? room.h / t.h : 1);
        size = Math.max(MIN_TEXT, Math.floor(TEXT * k));
        t = tableAt(tb, size);
        while (!fits(t) && size > MIN_TEXT) t = tableAt(tb, --size); // padding has a floor, so the size alone is not the whole measure
      }
      var problems = [];
      if (!fits(t)) {
        var why = [];
        if (room.w != null && t.w > room.w) why.push(Math.round(t.w) + ' px wide, its box gives ' + Math.round(room.w));
        if (room.h != null && t.h > room.h) why.push(Math.round(t.h) + ' px tall, its box gives ' + Math.round(room.h));
        problems.push(
          'table: does not fit its box even at the smallest readable size (' +
            why.join('; ') +
            '): shorten the cells, use fewer rows, or give it a bigger box',
        );
      }
      return { items: t.items, labels: [], problems: problems, groups: [], orders: [] };
    }
    // ---------- sign line: where something is positive or negative, and what that means (ADR 0046) ----------
    // A number line with its marked points in order (not to scale: what matters is the order) and, over each interval, its sign and an
    // optional note over it ("$\\searrow$", "min"). Parts: "line" (the line and its label), each point (its `id`, else p1 …), each interval
    // (s1, s2 …: its sign and note), so the signs can be found one at a time as he says them.
    function compileSignline(sl, room) {
      room = room && room.w;
      var pts = sl.points || [],
        m = pts.length,
        x0 = sl.label ? textW(String(sl.label), TEXT) + 30 : 0,
        S = MADE.signline;
      var valueOf = function (p) {
        return String(p.at != null ? p.at : p.t);
      };
      // spaced to the width it has (order matters, not scale), and never closer than its widest sign, note or point value needs
      // (two neighbouring values, a surd fraction or a decimal, are a gap apart, centred on their ticks)
      var need = (sl.notes || []).concat(sl.signs || []).reduce(function (w, t) {
        return Math.max(w, textW(String(t || ''), TEXT) + 24);
      }, 60);
      need = pts.reduce(function (w, p) {
        return Math.max(w, textW(valueOf(p), TEXT) + 24);
      }, need);
      var above = !!(sl.label && room && x0 + need * (m + 1) + 50 > room); // no room beside the line: its label goes over its start
      if (above) x0 = 0;
      var problems = []; // what can't be made readable in this box is said, never drawn cramped
      if (room && need * (m + 1) + 50 > room)
        problems.push(
          'sign line: its ' +
            (m + 1) +
            ' intervals need about ' +
            Math.round(need * (m + 1) + 50) +
            ' px across, its box gives ' +
            Math.round(room) +
            ': widen the box or shorten the notes or point values',
        );
      if (sl.label && room && textW(String(sl.label), TEXT) > room)
        problems.push('sign line: its label "' + sl.label + '" is wider than its box: shorten it');
      var gap = Math.max(need, Math.min(2.2 * UNIT, room ? (room - x0 - 50) / (m + 1) : 2.2 * UNIT)),
        L = x0 + gap * (m + 1);
      var items = [],
        i0 = items.length,
        y = 1.2 * UNIT;
      items.push({ type: 'arrow', from: [x0, y], to: [L + 30, y], role: 'axis' });
      if (sl.label)
        items.push({
          type: 'text',
          t: String(sl.label),
          at: [0, above ? y - TEXT * 3.4 : y - TEXT * 0.9],
          size: TEXT,
          role: 'label',
        });
      tag(items, i0, S.names[0]);
      pts.forEach(function (p, k) {
        var j0 = items.length,
          x = x0 + gap * (k + 1),
          t = valueOf(p);
        items.push({ type: 'line', from: [x, y - 12], to: [x, y + 12], role: 'tick' });
        items.push({ type: 'text', t: t, at: [x - textW(t, TEXT) / 2, y + TEXT * 1.45], size: TEXT, role: 'cell' });
        tag(items, j0, String(p.id || S.numbered[0] + (k + 1)));
      });
      (sl.signs || []).forEach(function (sg, k) {
        var j0 = items.length,
          a = k === 0 ? x0 : x0 + gap * k,
          b = k === m ? L + 30 : x0 + gap * (k + 1),
          cx = (a + b) / 2,
          t = String(sg);
        items.push({
          type: 'text',
          t: t,
          at: [cx - textW(t, TEXT * 1.15) / 2, y - TEXT * 0.55],
          size: Math.round(TEXT * 1.15),
          role: 'cell',
          tone: /^[+＋]/.test(t) ? 'blue' : /^[-−–]/.test(t) ? 'pink' : null,
        });
        var note = (sl.notes || [])[k];
        if (note)
          items.push({
            type: 'text',
            t: String(note),
            at: [cx - textW(String(note), TEXT) / 2, y - TEXT * 2.15],
            size: TEXT,
            role: 'cell',
          }); // above its sign, clear of the points' values
        tag(items, j0, S.numbered[1] + (k + 1));
      });
      return { items: items, labels: [], problems: problems, groups: [], orders: [] };
    }

    // ---------- readability: one objective for every diagram (the Penrose method, ADR 0016) ----------
    // What may move: labels (anywhere near their thing), arrows (a little sideways, staying on their body),
    // energy levels (up/down, order kept): `groups` from the family compilers plus one free offset per label.
    // What it pays for, the same terms for every family, measured on the real shapes:
    //   text over a stroke (length of stroke inside the text), text over text (area), two strokes running along
    //   each other (shared length; crossing at an angle is fine), text sitting in someone else's shape (area),
    //   anything outside the frame, broken order, and a weak pull back to each thing's preferred spot.
    // No term names a kind of diagram, so a new kind of crowding needs no new code.
    var PAD = 3,
      ALONG = 9; // ink is ~5 px wide: strokes closer than this look like one
    // Two written labels on one row closer than this read as one (Q83: three formulas 8 px apart).
    var LABEL_GAP = { min: 0.35, share: 0.15, row: 0.4, step: 0.75, op: 0.65 };
    var TOUCH = 4; // px: a label box this close to a stroke has the ink touching it (the ink is ~5 px wide); AIR is what the solver aims for
    var AIR = 6; // px a label the scene placed keeps from any other stroke (about 3 at the laptop's 0.55×: more than the ink's own width)
    var CLEAR = 8; // the air a label wants around a stroke: the board is shown at about 0.55×, so a box 3 px off a wall reads as touching it (Q38's "a (down)")
    function clipLen(a, b, B) {
      // length of segment ab inside box B (Liang–Barsky)
      var t0 = 0,
        t1 = 1,
        dx = b[0] - a[0],
        dy = b[1] - a[1],
        p = [-dx, dx, -dy, dy],
        q = [a[0] - B.x, B.x + B.w - a[0], a[1] - B.y, B.y + B.h - a[1]];
      for (var i = 0; i < 4; i++) {
        if (p[i] === 0) {
          if (q[i] < 0) return 0;
          continue;
        }
        var r = q[i] / p[i];
        if (p[i] < 0) {
          if (r > t1) return 0;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return 0;
          if (r < t1) t1 = r;
        }
      }
      return Math.max(0, t1 - t0) * Math.hypot(dx, dy);
    }
    function alongLen(s1, s2) {
      // how much of two near-parallel strokes run on top of each other
      var u = sub(s1[1], s1[0]),
        L = len(u);
      if (L < 1) return 0;
      u = mul(u, 1 / L);
      var v = unit(sub(s2[1], s2[0]));
      if (Math.abs(u[0] * v[1] - u[1] * v[0]) > 0.26) return 0; // more than ~15°: a crossing
      var n = [-u[1], u[0]],
        d1 = (s2[0][0] - s1[0][0]) * n[0] + (s2[0][1] - s1[0][1]) * n[1],
        d2 = (s2[1][0] - s1[0][0]) * n[0] + (s2[1][1] - s1[0][1]) * n[1];
      if (Math.max(Math.abs(d1), Math.abs(d2)) > ALONG) return 0; // on top of each other, not just touching
      var t = function (p) {
        return (p[0] - s1[0][0]) * u[0] + (p[1] - s1[0][1]) * u[1];
      };
      var a = Math.max(0, Math.min(t(s2[0]), t(s2[1]))),
        b = Math.min(L, Math.max(t(s2[0]), t(s2[1])));
      return Math.max(0, b - a);
    }
    function within(p, b) {
      return p && p[0] > b.x && p[0] < b.x + b.w && p[1] > b.y && p[1] < b.y + b.h;
    }
    function inBox(a, b) {
      return a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
    }
    var NEAR = 0.01,
      DEBUG = null; // how strongly a label wants to stay by its thing
    var LINE = 1.1; // a wrapped label's line spacing, in text sizes
    // How far a label's box is from what it names
    function pointGap(p, b) {
      return Math.hypot(Math.max(b.x - p[0], 0, p[0] - b.x - b.w), Math.max(b.y - p[1], 0, p[1] - b.y - b.h));
    }
    function targetGap(L, b, shift) {
      if (L.seg) {
        var a = add(L.seg[0], shift),
          c = add(L.tip || L.seg[1], shift),
          g = Infinity;
        for (var i = 0; i <= 8; i++) g = Math.min(g, pointGap(add(a, mul(sub(c, a), i / 8)), b));
        return g;
      }
      if (L.near)
        return Math.hypot(
          Math.max(L.near.x - b.x - b.w, 0, b.x - L.near.x - L.near.w),
          Math.max(L.near.y - b.y - b.h, 0, b.y - L.near.y - L.near.h),
        );
      return pointGap(add(L.anchor, shift), b);
    }
    var DRIFT = 36; // px: a free label further than this from its thing has drifted, and looks for a clear place by it
    function grow(b, p) {
      return box(b.x - p, b.y - p, b.w + 2 * p, b.h + 2 * p);
    }
    // A soft line with the stretches inside these boxes taken out
    function cutAround(it, boxes) {
      var gaps = [],
        d = sub(it.to, it.from),
        L = len(d);
      if (L < 1 || it.type !== 'line') return [it];
      boxes.forEach(function (B) {
        var t0 = 0,
          t1 = 1,
          p = [-d[0], d[0], -d[1], d[1]],
          q = [it.from[0] - B.x, B.x + B.w - it.from[0], it.from[1] - B.y, B.y + B.h - it.from[1]];
        for (var i = 0; i < 4; i++) {
          if (p[i] === 0) {
            if (q[i] < 0) return;
            continue;
          }
          var r = q[i] / p[i];
          if (p[i] < 0) {
            if (r > t1) return;
            if (r > t0) t0 = r;
          } else {
            if (r < t0) return;
            if (r < t1) t1 = r;
          }
        }
        if (t1 > t0) gaps.push([t0, t1]);
      });
      if (!gaps.length) return [it];
      gaps.sort(function (a, b) {
        return a[0] - b[0];
      });
      var out = [],
        at = 0,
        piece = function (a, b) {
          if ((b - a) * L > 3)
            out.push(Object.assign({}, it, { from: add(it.from, mul(d, a)), to: add(it.from, mul(d, b)) }));
        };
      gaps.forEach(function (g) {
        if (g[0] > at) piece(at, g[0]);
        at = Math.max(at, g[1]);
      });
      if (at < 1) piece(at, 1);
      return out;
    }
    function closedArea(it) {
      var closed =
        it.type === 'rect' ||
        it.type === 'circle' ||
        it.type === 'figure' ||
        (it.type === 'path' && /Z\s*$/.test(it.d));
      var b = closed ? itemBox(it) : null;
      return b && b.w > 14 && b.h > 14 ? b : null;
    }
    // where a label would like to be (its centre) and how strongly it wants to stay there
    function preferred(L) {
      var size = L.size || TEXT,
        w = L.lines
          ? Math.max.apply(
              null,
              L.lines.map(function (l) {
                return textW(l, size);
              }),
            )
          : textW(L.t, size),
        h = L.lines ? size * (1 + (L.lines.length - 1) * LINE) : size;
      var home =
        L.tip ||
        (L.seg
          ? mul(add(L.seg[0], L.seg[1]), 0.5)
          : L.near
            ? [L.near.x + L.near.w / 2, L.near.y + L.near.h / 2]
            : L.anchor);
      var r0 = preferred0(L, size, w, h);
      r0.home = home;
      return r0;
    }
    function preferred0(L, size, w, h) {
      if (L.fixed) {
        // aligned to something (an axis, a tick, a level): its own spot, held firmly
        var cxF =
          L.center || L.align === 'center'
            ? L.anchor[0]
            : L.align === 'right'
              ? L.anchor[0] - (L.gap || 0) - w / 2
              : L.anchor[0] + (L.gap || 0) + w / 2;
        var cyF =
          L.valign === 'middle'
            ? L.anchor[1]
            : L.valign === 'below'
              ? L.anchor[1] + (L.vgap || 8) + h / 2
              : L.valign === 'above'
                ? L.anchor[1] - (L.vgap || 8) - h / 2
                : L.anchor[1] - h * 0.3;
        return { c: [cxF, cyF], w: w, h: h, k: L.loose ? NEAR : 0.25 };
      }
      if (L.seg) {
        // a vector: past its tip; anything else along a line: beside its middle
        var a = L.seg[0],
          b = L.seg[1],
          u = unit(sub(b, a)),
          n = rot(u, 90);
        if (L.tip) return { c: add(L.tip, [u[0] * (w / 2 + 12), u[1] * (h / 2 + 10)]), w: w, h: h, k: NEAR };
        if (L.side) n = L.side; // which side of the line (a vector component: the inside of its box)
        var m = mul(add(a, b), 0.5);
        return { c: add(m, [n[0] * (w / 2 + 10), n[1] * (h / 2 + 8)]), w: w, h: h, k: NEAR };
      }
      if (L.near) return { c: [L.near.x + L.near.w + w / 2 + 10, L.near.y + L.near.h / 2], w: w, h: h, k: NEAR };
      return { c: [L.anchor[0] + w / 2 + 8, L.anchor[1] - h / 2 - 4], w: w, h: h, k: NEAR }; // a point: up and to its right
    }
    function solve(items, labels, groups, orders, frame, related, replaced) {
      groups = groups || [];
      orders = orders || [];
      // `a` and `b` are an entry and the one it replaces (or a chain of them): never drawn together, so they owe each other no room
      var swapped = function (a, b) {
        if (a == null || b == null || !(replaced || []).length) return false;
        var A = String(a),
          B = String(b),
          up = function (from, to) {
            for (var n = 0; n < 8 && from != null; n++) {
              if (from === to) return true;
              var nx = null;
              replaced.forEach(function (r) {
                if (r[0] === from) nx = r[1];
              });
              from = nx;
            }
            return false;
          };
        return A !== B && (up(A, B) || up(B, A));
      };
      var rel = function (a, b) {
        // the same thing, a part of it, or placed on/in/from it (the scene says so)
        if (!a || !b) return false;
        var A = String(a),
          B = String(b),
          root = function (s) {
            return s.split('.')[0];
          };
        if (A === B || root(A) === root(B)) return true;
        return (related || []).some(function (r) {
          return (r[0] === root(A) && r[1] === root(B)) || (r[1] === root(A) && r[0] === root(B));
        });
      };
      var G = {};
      groups.forEach(function (g, i) {
        G[g.id] = i;
      });
      var nG = groups.length,
        x = new Array(nG + 2 * labels.length).fill(0);
      var P = labels.map(preferred);
      // A label written on purpose on a stroke stays there, so crossing that stroke costs it nothing: `labelAt: center` on its own
      // shape, and anything written at the exact middle of a straight line (an electron's arrow on its orbital level, which used to
      // be pushed off the level). Only the middle: a number that merely lies somewhere along a line still moves off it.
      var onStroke = labels.map(function (L) {
        var on = {};
        if (!L.fixed || !L.center || L.loose) return on;
        items.forEach(function (it, n) {
          if (it.type === 'text' || it.soft) return;
          if (L.asked && it.el === L.el) on[n] = true;
          else if (
            (it.type === 'line' || it.type === 'arrow') &&
            len(sub(L.anchor, mul(add(it.from, it.to), 0.5))) < 0.05 * len(sub(it.to, it.from))
          )
            on[n] = true;
        });
        return on;
      });
      // A label written centred on its own point, when that point lies on a stroke, was written there by the scene (an electron's arrows on its level, a number on its tick):
      // `clearFixed` and `readability` leave it on that stroke.
      var anchored = labels.map(function (L) {
        var on = {};
        if (!L.fixed || !L.center || !L.anchor) return on;
        items.forEach(function (it, n) {
          if (it.type === 'text' || it.soft) return;
          if (
            segments(it).some(function (sg) {
              return segDist(L.anchor, sg) < 3;
            })
          )
            on[n] = true;
        });
        return on;
      });
      // and it stays put: pushed along its line by a crowded neighbour, an electron's arrow lost its head into the level. The neighbour moves instead.
      onStroke.forEach(function (on, i) {
        if (Object.keys(on).length) P[i].k = 5;
      });
      var off = function (gs) {
        // a point follows one variable or several (an arrow tip: its sideways shift and its length)
        var o = [0, 0];
        (Array.isArray(gs) ? gs : [gs]).forEach(function (gid) {
          var i = G[gid];
          if (i != null) o = add(o, mul(groups[i].dir, x[i]));
        });
        return o;
      };
      function realize() {
        var strokes = [],
          texts = [];
        items.forEach(function (it, n) {
          if (it.soft) return; // hatching: a label may sit on it, and counting hundreds of lines per label is slow
          var r = it;
          if (it.pg) {
            r = Object.assign({}, it, { from: add(it.from, off(it.pg[0])), to: add(it.to, off(it.pg[1])) });
          } else if (it.g) r = move(it, off(it.g));
          if (r.type === 'text') texts.push({ b: textBox(r), it: r, fixed: true, rel: [r.obj] });
          else
            strokes.push({
              segs: segments(r),
              it: r,
              area: closedArea(r),
              mov: !!(it.g || it.pg),
              rel: [r.obj],
              piece: r.role === 'wire' || r.role === 'dim' ? r.role : n,
              n: n,
              straight: r.type !== 'circle' && r.type !== 'curve',
            }); // "running along" is about straight strokes; touching a curve is fine
        });
        labels.forEach(function (L, i) {
          var o = [x[nG + 2 * i], x[nG + 2 * i + 1]],
            gshift = L.g
              ? off(L.g)
              : L.pg
                ? L.tip
                  ? off(L.pg[1])
                  : mul(add(off(L.pg[0]), off(L.pg[1])), 0.5)
                : [0, 0];
          var c = add(add(P[i].c, gshift), o);
          var home = P[i].home ? add(P[i].home, L.pg ? off(L.pg[1]) : gshift) : c;
          texts.push({
            b: box(c[0] - P[i].w / 2, c[1] - P[i].h / 2, P[i].w, P[i].h),
            L: L,
            i: i,
            rel: L.rel || [],
            home: home,
            shift: gshift,
          });
        });
        return { strokes: strokes, texts: texts };
      }
      function cost(R, detail) {
        var c = 0,
          out = detail ? [] : null,
          add2 = function (v, msg) {
            c += v;
            if (out && v > 0) out.push([v, msg]);
          };
        R.texts.forEach(function (T, i) {
          var tb = grow(T.b, PAD),
            name = T.L ? '"' + T.L.t + '"' : '"' + T.it.t + '"';
          // Two labels need a gap a reader sees, not just a miss: PAD alone (3 units a side, ~3 px at the laptop's 0.55×) left "v" beside "P" reading as one word, "vP"
          // (Q78's leaving point, 2026-11-08). The gap grows with the writing: a fifth of the shorter label's height, a side.
          R.texts.forEach(function (U, j) {
            if (j > i && (T.L || U.L) && !swapped(T.L ? T.L.el : T.it.el, U.L ? U.L.el : U.it.el)) {
              var g = Math.max(PAD, 0.2 * Math.min(T.b.h, U.b.h));
              add2(
                overlap(grow(T.b, g), grow(U.b, g)) * 1.0,
                'labels ' + name + ' and "' + (U.L ? U.L.t : U.it.t) + '" overlap',
              );
            }
          });
          if (!T.L) return;
          R.strokes.forEach(function (S) {
            if (onStroke[T.i][S.n] || swapped(T.L.el, S.it.el)) return;
            var l = 0,
              nearby = 0,
              cb = grow(T.b, CLEAR);
            S.segs.forEach(function (sg) {
              l += clipLen(sg[0], sg[1], tb);
              nearby += clipLen(sg[0], sg[1], cb);
            });
            add2(l * 6, 'label ' + name + ' crosses a ' + (S.it.role || S.it.type));
            if (!T.L.fixed) add2(Math.min(12, (nearby - l) * 0.4), 'pull label ' + name + ' close to a stroke'); // only a preference: never reported as a problem
            // and the other way: what is named deep inside a box keeps its name inside (Q38's mg, written below the lift's floor). A body's own name may sit outside it; a point on a circle's edge is not inside.
            if (
              S.it.type === 'rect' &&
              !T.L.near &&
              within(T.home, grow(S.area, -4)) &&
              !rel(T.L.el, S.it.el) &&
              !inBox(T.b, S.area)
            )
              add2((T.b.w * T.b.h - overlap(T.b, S.area)) * 0.05, 'pull label ' + name + ' out of its box');
            // a label stays in the same region as what it names: inside a shape only if its thing is inside it too
            if (S.area && !T.L.inside && !within(T.home, S.area))
              add2(overlap(T.b, S.area) * 0.05, 'label ' + name + ' strays into a ' + (S.it.role || S.it.type));
          });
          // A name must read as belonging to its own thing (Imhof's rule for maps): nearer to it than to anyone else's arrow tip or point
          if (!T.L.fixed) {
            var own = targetGap(T.L, T.b, T.shift);
            R.texts.forEach(function (U) {
              if (U === T || !U.L || U.L.near || !(U.L.tip || U.L.anchor) || (U.L.el != null && U.L.el === T.L.el))
                return;
              var other = pointGap(U.home, T.b);
              if (other < own - 2) add2((own - other) * 1.5, 'pull label ' + name + ' nearer to "' + U.L.t + '"');
            });
            // a body's name goes beside it, not in it among the things inside, if there is any room
            if (T.L.near) {
              add2(
                overlap(T.b, box(T.L.near.x + T.shift[0], T.L.near.y + T.shift[1], T.L.near.w, T.L.near.h)) * 0.03,
                'pull label ' + name + ' inside its body',
              );
              // and beside an arrow it reads as that arrow's name
              var wide = grow(T.b, 24);
              R.strokes.forEach(function (S) {
                if (S.it.role !== 'vector') return;
                S.segs.forEach(function (sg) {
                  add2(clipLen(sg[0], sg[1], wide) * 1.5, 'pull label ' + name + ' beside an arrow');
                });
              });
            }
          }
          if (frame) {
            var b = T.b,
              ox = Math.max(0, frame.x - b.x) + Math.max(0, b.x + b.w - frame.x - frame.w),
              oy = Math.max(0, frame.y - b.y) + Math.max(0, b.y + b.h - frame.y - frame.h);
            add2((ox + oy) * 40, 'label ' + name + ' is outside the frame');
          }
        });
        R.strokes.forEach(function (S, i) {
          if (!S.mov) return;
          R.strokes.forEach(function (Q, j) {
            if (j === i || (Q.mov && j < i) || S.piece === Q.piece) return;
            var l = 0;
            S.segs.forEach(function (a) {
              Q.segs.forEach(function (b) {
                l += alongLen(a, b);
              });
            });
            add2(l * 3, 'a ' + (S.it.role || S.it.type) + ' runs along a ' + (Q.it.role || Q.it.type));
            // into a shape it has nothing to do with, from outside (an arrow starting inside a shape, or on a body
            // resting on it, belongs there)
            if (Q.area && S.it.obj && !rel(S.it.obj, Q.it.obj) && !within(S.segs[0][0], grow(Q.area, 3))) {
              var inside = 0,
                qa = grow(Q.area, -2);
              S.segs.forEach(function (a) {
                inside += clipLen(a[0], a[1], qa);
              });
              add2(inside * 2, 'a ' + (S.it.role || S.it.type) + ' runs into a ' + (Q.it.role || Q.it.type));
            }
            // over a closed part of its own object that it doesn't start in (a car's wheel): an arrow there reads as
            // belonging to that part. Starting inside the object's body and leaving it is fine (a force from the centre).
            // Found by fuzz.js 2026-10-24: a longer label slid a car's velocity arrow onto its wheel.
            if (
              Q.area &&
              S.it.role === 'vector' &&
              S.it.obj &&
              Q.it.obj === S.it.obj &&
              !within(S.segs[0][0], grow(Q.area, 3))
            ) {
              var over = 0,
                qo = grow(Q.area, -2);
              S.segs.forEach(function (a) {
                over += clipLen(a[0], a[1], qo);
              });
              add2(over * 6, 'a vector lies over a part of its own object'); // as costly as a label crossing a line
            }
          });
        });
        groups.forEach(function (g, i) {
          var v = x[i];
          add2(g.w * v * v, 'pull ' + g.id);
          add2(
            (v < g.lo ? 50 * (g.lo - v) * (g.lo - v) : 0) + (v > g.hi ? 50 * (v - g.hi) * (v - g.hi) : 0),
            'bound ' + g.id,
          );
        });
        orders.forEach(function (o) {
          var ya = o.y[0] + x[G[o.above]],
            yb = o.y[1] + x[G[o.below]];
          if (ya > yb - 1) add2(80 * (ya - yb + 1) * (ya - yb + 1), 'order broken');
        });
        labels.forEach(function (L, i) {
          var dx = x[nG + 2 * i],
            dy = x[nG + 2 * i + 1],
            d = Math.hypot(dx, dy);
          add2(P[i].k * (dx * dx + dy * dy), 'pull label "' + L.t + '"');
          // written at one exact place by the scene: far from it, it can name the wrong thing (π*2p beside the level above), which is worse than touching a line
          if (L.fixed && !L.away && d > 40) add2(4 * (d - 40) * (d - 40), 'pull label "' + L.t + '" off its place');
        });
        return detail ? out : c;
      }
      function f() {
        return cost(realize());
      }
      function search(vars, steps) {
        // pattern search: try each variable up and down, keep what helps, shrink the step
        var best = f();
        steps.forEach(function (st) {
          for (var pass = 0; pass < 25; pass++) {
            var moved = false;
            vars.forEach(function (v) {
              [st, -st].forEach(function (d) {
                x[v] += d;
                var c = f();
                if (c < best - 1e-6) {
                  best = c;
                  moved = true;
                } else x[v] -= d;
              });
            });
            if (!moved) break;
          }
        });
      }
      function jumps() {
        // a label may belong on the other side of its thing: try a ring of spots first (multi-start)
        labels.forEach(function (L, i) {
          var vx = nG + 2 * i,
            vy = vx + 1,
            best = f(),
            bx = x[vx],
            by = x[vy],
            r = Math.max(P[i].w, P[i].h) + 16;
          for (var k = 0; k < 12; k++)
            for (var s = 1; s <= 2; s++) {
              x[vx] = bx + Math.cos((k * Math.PI) / 6) * r * s * 0.6;
              x[vy] = by + Math.sin((k * Math.PI) / 6) * r * s * 0.6;
              var c = f();
              if (c < best - 1e-6) {
                best = c;
                bx = x[vx];
                by = x[vy];
              }
            }
          x[vx] = bx;
          x[vy] = by;
        });
      }
      // The search above pays by distance from the preferred spot, which is on one side of the thing, so a label pushed off that
      // side can settle far away while a clear place sits just across the thing (Ea = 50 ended past the curve, away from its arrow).
      // So, last: a free label that has drifted moves to the nearest place by its thing where it touches nothing. A label that didn't
      // drift never moves here, and if nothing is clear it stays where the search put it.
      function clean(T, R) {
        var tb = grow(T.b, T.L.fixed ? 0 : PAD),
          f0 = frame; // a label asked to be here moves only for a real clash; one finding a new place keeps its air
        if (f0 && (T.b.x < f0.x || T.b.y < f0.y || T.b.x + T.b.w > f0.x + f0.w || T.b.y + T.b.h > f0.y + f0.h))
          return false;
        var cb = grow(T.b, T.L.fixed ? PAD : CLEAR); // ink is about 5 wide, so a box that only just misses a stroke's middle is already on it (Argand's "−1" on the circle)
        return (
          !R.texts.some(function (U) {
            return U !== T && overlap(tb, grow(U.b, T.L.fixed ? 0 : PAD)) > 0;
          }) &&
          !R.strokes.some(function (S) {
            return (
              S.segs.some(function (sg) {
                return clipLen(sg[0], sg[1], cb) > 0;
              }) ||
              (S.area && !T.L.inside && !within(T.home, S.area) && overlap(T.b, S.area) > 0)
            );
          })
        );
      }
      function bringBack() {
        labels.forEach(function (L, i) {
          if (L.fixed && !L.away) return;
          var vx = nG + 2 * i,
            vy = vx + 1,
            find = function (R) {
              return R.texts.filter(function (T) {
                return T.i === i;
              })[0];
            };
          var R0 = realize(),
            T0 = find(R0),
            g0 = L.fixed ? Infinity : targetGap(L, T0.b, T0.shift),
            ox = x[vx],
            oy = x[vy];
          if (L.fixed) {
            // `labelAt: above` over something: further above, the side it asked for; else the nearest clear place by its point
            if (clean(T0, R0)) return;
            for (var st = 4; st <= DRIFT; st += 4) {
              x[vx] = ox + L.away[0] * st;
              x[vy] = oy + L.away[1] * st;
              var R1 = realize();
              if (clean(find(R1), R1)) return;
            }
          } else if (g0 <= DRIFT) return;
          // places by its thing, nearest wins: around each of nine points along a line (a body's middle row, or one point)
          var sh = T0.shift,
            n = L.near,
            w = P[i].w,
            h = P[i].h,
            cx = T0.b.x + w / 2,
            cy = T0.b.y + h / 2,
            best = null,
            bg = g0;
          var from = L.seg ? L.seg[0] : n ? [n.x, n.y + n.h / 2] : L.anchor,
            to = L.seg ? L.tip || L.seg[1] : n ? [n.x + n.w, n.y + n.h / 2] : L.anchor;
          for (var t = 0; t <= (L.seg || n ? 8 : 0); t++)
            for (var a = 0; a < 16; a++)
              for (var gp = 6; gp <= DRIFT; gp += 10) {
                var q = add(add(from, sh), mul(sub(to, from), t / 8)),
                  rr = (n ? n.h / 2 : 0) + gp;
                x[vx] = ox + q[0] + Math.cos((a * Math.PI) / 8) * (rr + w / 2) - cx;
                x[vy] = oy + q[1] + Math.sin((a * Math.PI) / 8) * (rr + h / 2) - cy;
                var R = realize(),
                  T = find(R),
                  g = targetGap(L, T.b, T.shift);
                if (g < bg - 1e-6 && clean(T, R)) {
                  bg = g;
                  best = [x[vx], x[vy]];
                }
              }
          x[vx] = best ? best[0] : ox;
          x[vy] = best ? best[1] : oy;
        });
      }
      // Pattern search stops at the first place no single step improves. When a real clash is left, a global search over the same
      // objective: simulated annealing, as in d3-labeler and d3fc-label-layout, seeded so a scene always gives the same picture.
      function realClashes() {
        // a stroke crossed counts most; a name that misleads (beside someone else's arrow, out of its box) counts too
        var n = 0;
        cost(realize(), true).forEach(function (p) {
          if (p[0] <= 12 || /^bound /.test(p[1])) return;
          if (!/^pull /.test(p[1])) n += 100;
          else if (/beside an arrow|out of its box|nearer to|inside its body/.test(p[1])) n += 1;
        });
        return n;
      }
      function anneal() {
        var free = [];
        labels.forEach(function (L, i) {
          if (!L.fixed) free.push(i);
        }); // a place the scene wrote can be false anywhere else (π*2p beside the next level up)
        if (!free.length || !realClashes()) return;
        var seed = 104729 + labels.length,
          rnd = function () {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
          };
        var keep = x.slice(),
          keepClash = realClashes(),
          bestX = x.slice(),
          bestF = f(),
          now = bestF,
          steps = Math.min(1800, 120 * free.length),
          T0 = Math.max(20, 0.15 * bestF);
        for (var it = 0; it < steps; it++) {
          var T = T0 * (1 - it / steps) + 0.01,
            i = free[Math.floor(rnd() * free.length)],
            vx = nG + 2 * i,
            vy = vx + 1,
            ox = x[vx],
            oy = x[vy],
            reach = 8 + 90 * (1 - it / steps);
          x[vx] += (rnd() * 2 - 1) * reach;
          x[vy] += (rnd() * 2 - 1) * reach;
          if (Math.hypot(x[vx], x[vy]) > DRIFT * 2) {
            x[vx] = ox;
            x[vy] = oy;
            continue;
          } // a label stays in reach of what it names
          var c = f();
          if (c <= now || rnd() < Math.exp((now - c) / T)) {
            now = c;
            if (c < bestF) {
              bestF = c;
              bestX = x.slice();
            }
          } else {
            x[vx] = ox;
            x[vy] = oy;
          }
        }
        x = bestX;
        search(lv, [8, 4, 2, 1]);
        if (realClashes() >= keepClash) x = keep; // only ever an improvement, so a scene that was fine can't change here
      }
      var gv = groups.map(function (g, i) {
          return i;
        }),
        lv = [];
      labels.forEach(function (L, i) {
        lv.push(nG + 2 * i, nG + 2 * i + 1);
      });
      search(gv, [48, 24, 12, 6, 3, 1]); // stage 1: the shapes (arrows, levels), labels where they'd like to be
      jumps();
      search(lv, [32, 16, 8, 4, 2, 1]); // stage 2: the labels
      search(gv.concat(lv), [16, 8, 4, 2, 1]); // and a final settle of everything together
      // A label can end a few px off a stroke it has nothing to do with, and then reads as part of it (Q76's "glass, μg = √2" 3 px above
      // the base: its g and μ tails touch the line at the size a student sees, and it read as μo; Q83's "(3/2, 21/4)" 3 px off a curve).
      // The search above only prefers air, and a label the scene wrote at an exact place holds its spot. So, last, such a label moves the
      // least it can, to a place with AIR px round it: a written place never further than 30 px, a free one 12 (it stays by its thing).
      // One written on a stroke on purpose (`onStroke`) stays; a dot is a name's own, and is never "too near".
      // Nothing moves if no clear place is in reach: the picture is crowded, and `readability` says so.
      function clearFixed() {
        labels.forEach(function (L, i) {
          if (L.loose || Object.keys(onStroke[i]).length || Object.keys(anchored[i]).length) return; // written on a stroke on purpose: it stays on it
          var reach0 = L.fixed ? 48 : 30,
            reach = reach0,
            vx = nG + 2 * i,
            vy = vx + 1,
            find = function (R) {
              return R.texts.filter(function (T) {
                return T.i === i;
              })[0];
            };
          var near = function (R, T, air, strokesOnly) {
            // the nearest stroke point the label is closer to than `air`, or null; for a move, text over text counts too
            var cb = grow(T.b, air),
              worst = null,
              c0 = [T.b.x + T.b.w / 2, T.b.y + T.b.h / 2];
            R.strokes.forEach(function (S) {
              if (onStroke[i][S.n] || anchored[i][S.n] || S.it.soft || S.it.role === 'point') return;
              S.segs.forEach(function (sg) {
                if (clipLen(sg[0], sg[1], cb) > 0) {
                  var m = mul(add(sg[0], sg[1]), 0.5);
                  if (!worst || len(sub(m, c0)) < len(sub(worst, c0))) worst = m;
                }
              });
            });
            if (worst || strokesOnly) return worst;
            return R.texts.some(function (U) {
              var g = Math.max(PAD, 0.2 * Math.min(T.b.h, U.b.h));
              return U !== T && overlap(grow(T.b, g), grow(U.b, g)) > 0;
            })
              ? [T.b.x, T.b.y]
              : null; // the gap `cost` asks of two labels
          };
          var R0 = realize(),
            T0 = find(R0),
            q0 = near(R0, T0, TOUCH + 1, true);
          if (!q0) return; // only a label that touches moves: one with a little room stays
          var ox = x[vx],
            oy = x[vy],
            c0 = [T0.b.x + T0.b.w / 2, T0.b.y + T0.b.h / 2],
            away = unit(sub(c0, q0)),
            base = Math.atan2(away[1], away[0]),
            dirs = [];
          for (var a = 0; a < 24; a++) dirs.push((a * Math.PI) / 12);
          dirs.sort(function (p, q) {
            var dp = Math.abs(Math.atan2(Math.sin(p - base), Math.cos(p - base))),
              dq = Math.abs(Math.atan2(Math.sin(q - base), Math.cos(q - base)));
            return dp - dq;
          });
          // the air it would like first; if no place has that (a name beside its own curve), the least that is not touching
          // R34 (2026-11-17): an angle's own label with no room beside its arc (Q76's "i = 60°": 91 px wide, the arc's own 26 px across, the picture's
          // left edge 60 px away) found no clear place in 48 px and kept crossing the arc. Only for such a label that found nothing there, the
          // reach grows to the other free sides of the arc (up to ANGLE_REACH, still inside the frame, nothing touching it): a place round the corner
          // that reads as this angle's by the arc and the label's own colour, not the label wedged on its arc. Labels that moved at 48 never get here.
          var wide =
            L.fixed &&
            L.center &&
            L.el != null &&
            items.some(function (it) {
              return it.role === 'angle' && it.type === 'curve' && it.el === L.el;
            })
              ? ANGLE_REACH
              : 0;
          [AIR, TOUCH + 1].concat(wide ? [-AIR, -(TOUCH + 1)] : []).forEach(function (air) {
            if (x[vx] !== ox || x[vy] !== oy) return; // already moved
            if (air < 0) {
              air = -air;
              reach = wide;
            }
            for (var st = 2; st <= reach; st += 2)
              for (var k = 0; k < dirs.length; k++) {
                x[vx] = ox + Math.cos(dirs[k]) * st;
                x[vy] = oy + Math.sin(dirs[k]) * st;
                var R1 = realize(),
                  T1 = find(R1),
                  b1 = T1.b;
                if (
                  frame &&
                  (b1.x < frame.x ||
                    b1.y < frame.y ||
                    b1.x + b1.w > frame.x + frame.w ||
                    b1.y + b1.h > frame.y + frame.h)
                )
                  continue;
                if (!L.fixed) {
                  // a free label stays by its thing: never so far that the fit counts it as drifted (it would shrink the whole picture)
                  var q1 = P[i],
                    wanted = box(q1.c[0] + T1.shift[0] - q1.w / 2, q1.c[1] + T1.shift[1] - q1.h / 2, q1.w, q1.h);
                  if (targetGap(L, b1, T1.shift) - targetGap(L, wanted, T1.shift) > DRIFT - 4) continue;
                }
                if (
                  !near(R1, T1, air) &&
                  !R1.strokes.some(function (S) {
                    return S.area && !T1.L.inside && !within(T1.home, S.area) && overlap(T1.b, S.area) > 0;
                  })
                )
                  return;
              }
            x[vx] = ox;
            x[vy] = oy;
          });
        });
      }
      // Written labels (a sketch's `text`: the writer picked their points by number, not knowing their widths) that stand closer than LABEL_GAP to one
      // before them on the row read as one expression. Once, after everything else is placed: left to right, each such label drops one row. Free for
      // a scene with fewer than two. The width is the board's, not the letters': the board spaces every binary + - = (about `op` of the size).
      function drawnW(t, size) {
        var w = textW(t, size);
        String(t).replace(/\$([^$]+)\$/g, function (m, b) {
          var ops = b
            .replace(/[\^_]\{[^}]*\}|[\^_]./g, '')
            .replace(/^\s*[-+]/, '')
            .match(/[-+=<>]/g);
          w += (ops ? ops.length : 0) * size * LABEL_GAP.op;
          return m;
        });
        return w;
      }
      function rows() {
        var ws = [];
        labels.forEach(function (L, i) {
          if (L.written) ws.push(i);
        });
        if (ws.length < 2) return;
        var R = realize(),
          B = ws
            .map(function (i) {
              var T = R.texts.filter(function (U) {
                return U.i === i;
              })[0];
              return { i: i, x: T.b.x, y: T.b.y, w: drawnW(T.L.t, T.L.size || TEXT), h: T.b.h };
            })
            .sort(function (a, b) {
              return a.x - b.x;
            });
        B.forEach(function (b, k) {
          for (var j = 0; j < k; j++) {
            var a = B[j],
              ov = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
            if (ov < LABEL_GAP.row * Math.min(a.h, b.h)) continue; // not on one row
            if (
              Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)) <
              Math.max(LABEL_GAP.min * a.h, LABEL_GAP.share * Math.min(a.w, b.w))
            ) {
              b.y += b.h * LABEL_GAP.step;
              x[nG + 2 * b.i + 1] += b.h * LABEL_GAP.step;
              return;
            }
          }
        });
      }
      // R35. A label the search could not give a clear place by its thing: to the nearest clear space (up to LEAD_MAX away), with a thin line to the thing.
      // Local by construction: only a label that clashes (or reads as another thing's) is looked at, each against the picture as it is then, in order,
      // so a label that was fine never moves, and moving one never reshuffles the others. Returns the lines: [{i, from, to}].
      var segX = function (a, b, c, d) {
        // do segments ab and cd cross?
        var r = sub(b, a),
          t = sub(d, c),
          den = r[0] * t[1] - r[1] * t[0];
        if (Math.abs(den) < 1e-9) return false;
        var q = sub(c, a),
          u = (q[0] * t[1] - q[1] * t[0]) / den,
          v = (q[0] * r[1] - q[1] * r[0]) / den;
        return u > 0.02 && u < 0.98 && v > 0.02 && v < 0.98;
      };
      function nearestOn(strokes, el, b) {
        // the point on the strokes of `el` nearest the box b (sampled every ~4 px), with its distance; null when el has none
        var best = null;
        strokes.forEach(function (S) {
          if (el == null || S.it.el !== el || S.it.soft || S.it.role === 'head') return;
          S.segs.forEach(function (sg) {
            var n = Math.max(1, Math.ceil(len(sub(sg[1], sg[0])) / 4));
            for (var k = 0; k <= n; k++) {
              var q = add(sg[0], mul(sub(sg[1], sg[0]), k / n)),
                g = pointGap(q, b);
              if (!best || g < best.d) best = { q: q, d: g, S: S };
            }
          });
        });
        return best;
      }
      function leaders() {
        var out = [],
          busy = {},
          SIDE = { left: [-1, 0], right: [1, 0], above: [0, -1], below: [0, 1] };
        labels.forEach(function (L, i) {
          if (
            L.written ||
            L.loose ||
            L.inside ||
            L.near ||
            Object.keys(onStroke[i]).length ||
            Object.keys(anchored[i]).length
          )
            return; // written on purpose, or a body's own name
          var vx = nG + 2 * i,
            vy = vx + 1,
            find = function (R) {
              return R.texts.filter(function (T) {
                return T.i === i;
              })[0];
            };
          var R0 = realize(),
            T0 = find(R0),
            c0 = [T0.b.x + T0.b.w / 2, T0.b.y + T0.b.h / 2];
          var ownP = nearestOn(R0.strokes, L.el, T0.b),
            tg = ownP ? ownP.q : T0.home;
          if (!tg) return;
          // an arrow's name sits at its tip, and a line from a name to an arrow reads as another arrow (Q78 at P, where five meet): it gets a clear place beside
          // its arrow (no further than LEAD_NEXT) and never a line
          var arrowName =
              !!L.tip ||
              R0.strokes.some(function (S) {
                return S.it.el === L.el && (S.it.type === 'arrow' || S.it.role === 'vector');
              }),
            reach = arrowName ? LEAD_NEXT : LEAD_MAX;
          // does the box clash with a stroke (its own thing's included: a label wedged on its arc) or another label? what a clean place must avoid
          var clashAt = function (b, air) {
            var cb = grow(b, air);
            if (
              R0.texts.some(function (U) {
                if (U.i === i && U.L === L) return false;
                var g = Math.max(PAD, 0.2 * Math.min(b.h, U.b.h));
                return overlap(grow(b, g), grow(U.b, g)) > 0;
              })
            )
              return true;
            return R0.strokes.some(function (S) {
              if (S.it.soft || S.it.role === 'point' || onStroke[i][S.n] || anchored[i][S.n]) return false;
              return (
                S.segs.some(function (sg) {
                  return clipLen(sg[0], sg[1], cb) > 0;
                }) ||
                (S.area && !L.inside && !within(T0.home, S.area) && overlap(b, S.area) > 0)
              );
            });
          };
          var inFrame = function (b) {
            return (
              !frame ||
              (b.x >= frame.x && b.y >= frame.y && b.x + b.w <= frame.x + frame.w && b.y + b.h <= frame.y + frame.h)
            );
          };
          // another angle's arc nearer than this label's own: it reads as that angle's
          var misreadAt = function (b) {
            var own = nearestOn(R0.strokes, L.el, b);
            if (!own || own.S.it.role !== 'angle') return false;
            // at another corner it reads as that angle's too when it is hardly nearer to its own (Q76: two "45°" between two arcs, each as near the other's);
            // at its own corner (marks nested there, laid out with room for their labels) only when plainly nearer
            return R0.strokes.some(function (S) {
              if (S.it.role !== 'angle' || S.it.el === L.el || swapped(L.el, S.it.el)) return false;
              var o = nearestOn([S], S.it.el, b),
                same = S.it.c && own.S.it.c && len(sub(S.it.c, own.S.it.c)) < CORNER_SAME;
              return o && o.d < own.d + (same ? -2 : LEAD_TIE);
            });
          };
          var w = T0.b.w,
            h = T0.b.h,
            boxAt = function (cen) {
              return box(cen[0] - w / 2, cen[1] - h / 2, w, h);
            };
          var put = function (cen) {
            x[vx] += cen[0] - c0[0];
            x[vy] += cen[1] - c0[1];
          };
          // `labelAt` on an angle: the side of its arc the writer asked for, taken when the place there is clear and still reads as this arc's
          if (L.askSide && SIDE[L.askSide]) {
            var dv = SIDE[L.askSide],
              far = null,
              pts = [];
            R0.strokes.forEach(function (S) {
              if (S.it.el === L.el && (S.it.role === 'angle' || S.it.role === 'right-angle'))
                pts = pts.concat(S.it.pts || []);
            });
            pts.forEach(function (q) {
              if (!far || q[0] * dv[0] + q[1] * dv[1] > far[0] * dv[0] + far[1] * dv[1]) far = q;
            });
            if (far)
              for (var gp = 6; gp <= 16; gp += 5) {
                var e0 = (Math.abs(dv[0]) * w) / 2 + (Math.abs(dv[1]) * h) / 2,
                  ce = add(far, mul(dv, e0 + gp)),
                  be = boxAt(ce);
                if (inFrame(be) && !clashAt(be, AIR) && !misreadAt(be)) {
                  put(ce);
                  return;
                }
              }
            // 2026-11-21 (Q76 qis2: `labelAt: above` on a right-angle mark at a prism's apex stayed inside the prism): a right-angle mark's far point on a side
            // is one of its own two ends, which sit ON the arms, so the place beyond it always clashed with the arm and the label kept its spot inside the
            // corner. Its corner is tried too: the side asked, beyond the vertex. Only for a right-angle mark whose label asked a side and found no place
            // by the mark (every other label, and every right angle with no `labelAt`, never reaches here).
            var corner = null;
            R0.strokes.forEach(function (S) {
              if (!corner && S.it.el === L.el && S.it.role === 'right-angle' && S.it.c) corner = S.it.c;
            });
            if (corner)
              for (var gq = 6; gq <= 26; gq += 5) {
                var e1 = (Math.abs(dv[0]) * w) / 2 + (Math.abs(dv[1]) * h) / 2,
                  cq = add(corner, mul(dv, e1 + gq)),
                  bq = boxAt(cq);
                if (inFrame(bq) && !clashAt(bq, AIR)) {
                  put(cq);
                  return;
                }
              }
          }
          var gapOwn = ownP ? ownP.d : 0;
          // R37: a label of a NARROW angle (a 15 degree turn: its arms are closer than the label is wide, so no place by the arc is plainly inside it) is
          // joined to its arc by a line once it is more than LEAD_NARROW px from it (a label 22 px past the arc always is), not LEAD_FAR: the wedge cannot say which arc it belongs to
          var narrow = R0.strokes.some(function (S) {
            return (
              S.it.el === L.el &&
              S.it.role === 'angle' &&
              S.it.c &&
              S.it.pts &&
              S.it.pts.length > 2 &&
              2 * markGeom(S.it).half < NARROW_SWEEP
            );
          });
          // an arrow's name moves only for a clash (where it sits is the solver's), and so does a label asked for a side (`labelAt`: under a curve's ends it sits far from the stroke on purpose, the gate's `labelAt-curve-below`)
          var byAsk = !!L.away && !L.center;
          if (
            !clashAt(T0.b, TOUCH + 1) &&
            (byAsk || !misreadAt(T0.b)) &&
            (arrowName || byAsk || gapOwn <= (narrow ? LEAD_NARROW : LEAD_FAR))
          )
            return;
          var best = null,
            wanted = L.askSide ? SIDE[L.askSide] : L.away || null;
          for (var d = arrowName ? 6 : LEAD_MIN; d <= reach; d += 4)
            for (var a = 0; a < 32; a++) {
              var ang = (a * Math.PI) / 16 + 0.05,
                dir = [Math.cos(ang), Math.sin(ang)],
                ext = (Math.abs(dir[0]) * w) / 2 + (Math.abs(dir[1]) * h) / 2;
              var cen = add(tg, mul(dir, d + ext)),
                b = boxAt(cen);
              if (!inFrame(b) || clashAt(b, AIR) || misreadAt(b)) continue;
              var from = add(cen, mul(dir, -(ext + LEAD_GAP))),
                line = [from, tg],
                bad = 0;
              if (
                R0.texts.some(function (U) {
                  return !(U.i === i && U.L === L) && segHitsBox(line, grow(U.b, 3), 0);
                })
              )
                continue;
              R0.strokes.forEach(function (S) {
                if (S.it.soft || S.it.role === 'point' || S.it.el === L.el) return;
                if (
                  S.segs.some(function (sg) {
                    return segX(line[0], line[1], sg[0], sg[1]);
                  })
                )
                  bad++;
                else
                  for (var q = 0; q <= 6; q++) {
                    // a line that runs along another stroke (almost touching it on the way) reads as part of it
                    var pq = add(line[0], mul(sub(line[1], line[0]), q / 8));
                    if (
                      S.segs.some(function (sg) {
                        return segDist(pq, sg) < 5;
                      })
                    ) {
                      bad += 0.4;
                      break;
                    }
                  }
              });
              var cost2 = d + 90 * bad + (wanted && dir[0] * wanted[0] + dir[1] * wanted[1] < -0.2 ? 0.35 * d : 0); // the side it asked for, when it can have it
              if (!best || cost2 < best.cost - 1e-6) best = { cost: cost2, cen: cen, from: from };
            }
          if (!best) {
            busy[i] = arrowName ? 'next' : 'line';
            return;
          }
          put(best.cen);
          if (!arrowName && len(sub(best.from, tg)) >= LEAD_MIN * 0.6) out.push({ i: i, from: best.from, to: tg });
        });
        return {
          lines: out,
          stuck: Object.keys(busy).map(function (k) {
            return { i: +k, way: busy[k] };
          }),
        };
      }
      // R37 (2026-11-17, Q77 r5: both E labels 6-8 px from the divider and the d line, 3-4 px at the laptop's 0.55x). A label asked for a side (`labelAt`) sits
      // 10 px off its arrow and is then held there, however little room lies beyond it, so a label in a narrow lane touched the next stroke while the lane's
      // middle was free. Once everything else is placed: a label whose nearest gap (the next stroke or label, or its own thing) is under TIGHT px goes along its side axis to where
      // that nearest gap is greatest, if that gains at least a pixel and it keeps AIR px from its own thing. Only a label that is tight moves, and only along
      // the line it was asked to stand on, so no other label's place changes.
      var TIGHT = 9;
      function airAsked() {
        labels.forEach(function (L, i) {
          if (!L.fixed || !L.away || L.center || L.written || L.tip) return;
          var vx = nG + 2 * i,
            vy = vx + 1,
            R0 = realize(),
            T0 = R0.texts.filter(function (T) {
              return T.i === i;
            })[0];
          var gaps = function (b) {
            // [nearest other stroke or label, nearest stroke of its own thing]
            var g = 1e9,
              o = 1e9;
            R0.strokes.forEach(function (S) {
              if (S.it.soft || S.it.role === 'leader') return;
              var own = S.it.el != null && S.it.el === L.el;
              S.segs.forEach(function (sg) {
                var d = rlBoxSegDist(b, sg[0], sg[1]);
                if (own) o = Math.min(o, d);
                else g = Math.min(g, d);
              });
            });
            R0.texts.forEach(function (U) {
              if (U !== T0 && !(U.L && U.L.el === L.el)) g = Math.min(g, rlBoxGap(b, U.b));
            });
            return [g, o];
          };
          var air = function (gg) {
            return Math.min(gg[0], gg[1], 10);
          }; // the lane's two sides: the next stroke or label, and its own thing (10 px is the gap it is given)
          var cur = gaps(T0.b),
            c0 = air(cur);
          if (c0 >= TIGHT) return;
          var best = { d: 0, g: c0 };
          for (var d = -12; d <= 12; d++) {
            if (!d) continue;
            var b = box(T0.b.x + L.away[0] * d, T0.b.y + L.away[1] * d, T0.b.w, T0.b.h),
              gg = gaps(b);
            if (
              gg[1] < AIR ||
              (frame &&
                (b.x < frame.x || b.y < frame.y || b.x + b.w > frame.x + frame.w || b.y + b.h > frame.y + frame.h))
            )
              continue;
            if (air(gg) > best.g + 1e-6 || (air(gg) === best.g && Math.abs(d) < Math.abs(best.d)))
              best = { d: d, g: air(gg) };
          }
          if (best.d && best.g >= c0 + 1) {
            x[vx] += L.away[0] * best.d;
            x[vy] += L.away[1] * best.d;
          }
        });
      }
      bringBack();
      anneal();
      clearFixed();
      rows();
      airAsked();
      var lead = leaders();
      if (DEBUG) {
        var dd = cost(realize(), true);
        dd.sort(function (p, q) {
          return q[0] - p[0];
        });
        DEBUG.push({ total: f(), x: x.slice(), top: dd.slice(0, 8) });
      }
      var R = realize(),
        problems = cost(R, true)
          .filter(function (p) {
            return !/^(pull|bound) /.test(p[1]);
          })
          .filter(function (p) {
            return p[0] > (/runs along/.test(p[1]) ? 60 : /runs into/.test(p[1]) ? 20 : 12);
          })
          .map(function (p) {
            return p[1];
          });
      // Hatching makes way for writing: a label may sit in a shaded region, and the hatch lines stop around it, as a careful teacher
      // leaves a gap. Done here, after every label has its place, so no diagram, family or label can end up written over hatching.
      var clearOf = R.texts.map(function (T) {
        return grow(T.b, 5);
      });
      var hatch = [];
      items
        .filter(function (it) {
          return it.soft;
        })
        .forEach(function (it) {
          hatch = hatch.concat(cutAround(it, clearOf));
        });
      // further from its thing than where it wanted to be (an angle's 60° always sits a little off its corner: that is not drifting)
      var far = R.texts.filter(function (T) {
        if (!T.L || T.L.fixed) return false;
        var q = P[T.i],
          wanted = box(q.c[0] + T.shift[0] - q.w / 2, q.c[1] + T.shift[1] - q.h / 2, q.w, q.h);
        return targetGap(T.L, T.b, T.shift) - targetGap(T.L, wanted, T.shift) > DRIFT;
      }).length;
      var outItems = hatch
        .concat(
          R.strokes.map(function (S) {
            return S.it;
          }),
        )
        .concat(
          R.texts
            .filter(function (T) {
              return !T.L;
            })
            .map(function (T) {
              return T.it;
            }),
        );
      R.texts.forEach(function (T) {
        if (!T.L) return;
        var sz = T.L.size || TEXT;
        var on = Object.keys(onStroke[T.i]).length || Object.keys(anchored[T.i]).length ? true : undefined; // written on a stroke on purpose: `readability` lets it be
        if (!T.L.lines) {
          var o1 = {
            type: 'text',
            t: T.L.t,
            at: [T.b.x, T.b.y + T.b.h * 0.8],
            size: sz,
            tone: T.L.tone,
            role: 'label',
            el: T.L.el,
          };
          if (on) o1.onStroke = true;
          outItems.push(o1);
          return;
        }
        T.L.lines.forEach(function (ln, q) {
          outItems.push({
            type: 'text',
            t: ln,
            at: [T.b.x + (T.b.w - textW(ln, sz)) / 2, T.b.y + sz * 0.8 + q * sz * LINE],
            size: sz,
            tone: T.L.tone,
            role: 'label',
            el: T.L.el,
          });
        });
      });
      // the leader lines: thin strokes in the label's own colour, part of the label's own `el` (shown with it)
      lead.lines.forEach(function (l) {
        var Lb = labels[l.i];
        outItems.push({ type: 'line', from: l.from, to: l.to, tone: Lb.tone, role: 'leader', el: Lb.el });
      });
      // a label with no clear place even with a line: the drawing carries more than its box can show at this size (the planner splits it into another drawing)
      lead.stuck.forEach(function (st) {
        problems.push(
          'crowded: label "' +
            labels[st.i].t +
            '" has no clear place ' +
            (st.way === 'next' ? 'beside its arrow' : 'within ' + LEAD_MAX + ' px, even with a line to it') +
            ': this drawing carries more labels than its box shows at the laptop size',
        );
      });
      return {
        far: far,
        items: outItems.map(function (it) {
          var c = Object.assign({}, it);
          delete c.g;
          delete c.pg;
          return c;
        }),
        problems: problems.filter(function (v, i, a) {
          return a.indexOf(v) === i;
        }),
      };
    }

    // ---------- flow: boxes joined by labelled arrows (a tree, a flow chart, a reaction route) ----------
    // What a teacher draws as "this, then that": a probability tree (each branch's chance on its arrow), the tests of a salt analysis
    // (reagent on the arrow, what it shows in the next box), a reaction route A -> B -> C (reagents over the arrows), the cases a step
    // splits into. Each node goes in a rank by the longest chain of arrows that reaches it, so arrows always run forward (right, or
    // down with dir "down"); nodes of a rank stand in the order they are listed. Every node is a part (its `id`) and every arrow is one
    // (its `id`, else e1, e2 … in list order), so he builds it one box and one arrow at a time on his words. Text is set as a table's
    // cells are: smaller to fit its box, never below readable (then it says so).
    function flowAt(fl, size) {
      var nodes = fl.nodes || [],
        edges = fl.edges || [],
        down = fl.dir === 'down',
        byId = {},
        rank = {},
        items = [],
        labels = [];
      var tall = function (t) {
        return /\\[dt]?frac|\\sqrt|\^\{|_\{/.test(String(t));
      };
      nodes.forEach(function (n) {
        byId[n.id] = n;
        rank[n.id] = 0;
      });
      for (var pass = 0; pass < nodes.length; pass++)
        edges.forEach(function (e) {
          if (byId[e.from] && byId[e.to]) rank[e.to] = Math.max(rank[e.to], rank[e.from] + 1);
        });
      var padX = Math.max(10, Math.round((18 * size) / TEXT)),
        ranks = [];
      var dims = {};
      nodes.forEach(function (n) {
        var t = String(n.t == null ? n.id : n.t),
          w = textW(t, size) + (n.box === false ? 8 : 2 * padX),
          h = (tall(t) ? 1.9 : 1.4) * size;
        dims[n.id] = { t: t, w: w, h: h };
        (ranks[rank[n.id]] = ranks[rank[n.id]] || []).push(n);
      });
      // the edge labels need room between ranks: as wide as the widest label, at least a short arrow
      var gapR = edges.reduce(function (m, e) {
        return Math.max(m, e.label ? textW(String(e.label), size) + 2 * padX : 0);
      }, 0);
      gapR = down
        ? Math.max(
            1.6 * size,
            edges.some(function (e) {
              return e.label;
            })
              ? 2.6 * size
              : 0,
          )
        : Math.max(2.2 * size, gapR + size * 0.6);
      // across the arrows: a tidy tree. Each end box (no arrow out) takes the next slot, in the order the boxes are reached from the
      // first ones listed; a box with arrows out stands centred on the boxes they reach, so a branch's two arms open evenly round it
      // and a chain stands on one line.
      var gapC = size * (down ? 1.4 : 0.9),
        pos = {},
        along = 0,
        kids = {},
        into = {},
        cross = {},
        slot = 0,
        alongAt = [];
      var crossOf = function (n) {
        return down ? dims[n.id].w : dims[n.id].h;
      };
      var pitch =
        nodes.reduce(function (m, n) {
          return Math.max(m, crossOf(n));
        }, 0) +
        gapC +
        (!down &&
        edges.some(function (e) {
          return e.label;
        })
          ? size * 0.8
          : 0); // room for a branch's label between two arms
      nodes.forEach(function (n) {
        kids[n.id] = [];
      });
      edges.forEach(function (e) {
        if (byId[e.from] && byId[e.to]) {
          kids[e.from].push(e.to);
          into[e.to] = 1;
        }
      });
      function place(id) {
        if (cross[id] != null) return cross[id];
        cross[id] = -1; // reached once: a box with two arrows in stands under the first that reaches it
        var mine = kids[id]
          .filter(function (k) {
            return cross[k] == null && rank[k] > rank[id];
          })
          .map(place)
          .filter(function (c) {
            return c >= 0;
          });
        cross[id] = mine.length ? (Math.min.apply(null, mine) + Math.max.apply(null, mine)) / 2 : slot++ * pitch;
        return cross[id];
      }
      nodes
        .filter(function (n) {
          return !into[n.id];
        })
        .concat(nodes)
        .forEach(function (n) {
          place(n.id);
        });
      ranks.forEach(function (rk) {
        var depth = rk.reduce(function (m, n) {
          return Math.max(m, down ? dims[n.id].h : dims[n.id].w);
        }, 0);
        rk._depth = depth;
        rk._along = along;
        along += depth + gapR;
      });
      var widest = Math.max(0, slot - 1) * pitch + pitch - gapC;
      ranks.forEach(function (rk) {
        rk.forEach(function (n) {
          var d = dims[n.id],
            x,
            y,
            c = cross[n.id] + (pitch - gapC) / 2; // the centre of its slot
          if (down) {
            x = c - d.w / 2;
            y = rk._along + (rk._depth - d.h) / 2;
          } else {
            x = rk._along + (rk._depth - d.w) / 2;
            y = c - d.h / 2;
          }
          pos[n.id] = { x: x, y: y, w: d.w, h: d.h };
          var i0 = items.length,
            base = y + d.h * 0.62 + (tall(d.t) ? size * 0.1 : 0);
          if (n.box !== false) items.push({ type: 'rect', x: x, y: y, w: d.w, h: d.h, role: 'node', tone: n.tone });
          items.push({
            type: 'text',
            t: d.t,
            at: [x + (d.w - textW(d.t, size)) / 2, base],
            size: size,
            role: 'cell',
            tone: n.tone,
          });
          tag(items, i0, String(n.id));
        });
      });
      edges.forEach(function (e, k) {
        var a = pos[e.from],
          b = pos[e.to];
        if (!a || !b) return;
        var air = 6,
          p = down ? [a.x + a.w / 2, a.y + a.h + air] : [a.x + a.w + air, a.y + a.h / 2],
          q = down ? [b.x + b.w / 2, b.y - air] : [b.x - air, b.y + b.h / 2];
        var i0 = items.length,
          l0 = labels.length;
        items.push({ type: 'arrow', from: p, to: q, role: 'edge', tone: e.tone });
        // its label on the outer side, as a teacher writes a branch's chance or a reagent: over an arrow that runs across (under one
        // that falls), beside one that runs down (on the side it leans to)
        var uu = unit(sub(q, p)),
          nn = [-uu[1], uu[0]],
          dd = sub(q, p),
          outer = down ? (dd[0] > 1 ? 1 : -1) * (nn[0] < 0 ? -1 : 1) : (dd[1] > 1 ? 1 : -1) * (nn[1] < 0 ? -1 : 1);
        if (e.label) labels.push({ t: String(e.label), seg: [p, q], side: mul(nn, outer), size: size, tone: e.tone });
        var nm = String(e.id != null ? e.id : MADE.flow.numbered[0] + (k + 1));
        tag(items, i0, nm);
        tag(labels, l0, nm);
      });
      var W = down ? widest : along - gapR,
        H = down ? along - gapR : widest;
      return { items: items, labels: labels, w: W, h: H };
    }
    function compileFlow(fl, room) {
      // no way given and too wide to read across its box: the arrows run down instead (a route of long formulas)
      // no way given: the one that reads larger in its box (a route of long formulas runs down), across when they read the same
      if (fl.dir == null && room) {
        var across = compileFlow(Object.assign({}, fl, { dir: 'right' }), room),
          downw = compileFlow(Object.assign({}, fl, { dir: 'down' }), room);
        return across.problems.length > downw.problems.length ||
          (across.problems.length === downw.problems.length && downw.size > across.size + 2)
          ? downw
          : across;
      }
      var size = TEXT,
        t = flowAt(fl, size);
      var fits = function (r) {
        return !room || ((room.w == null || r.w <= room.w * 1.02) && (room.h == null || r.h <= room.h * 1.02));
      };
      if (!fits(t)) {
        var k = Math.min(room.w != null ? room.w / t.w : 1, room.h != null ? room.h / t.h : 1);
        size = Math.max(MIN_TEXT, Math.floor(TEXT * k));
        t = flowAt(fl, size);
        while (!fits(t) && size > MIN_TEXT) t = flowAt(fl, --size);
      }
      var problems = [];
      if (!fits(t))
        problems.push(
          'flow: does not fit its box even at the smallest readable size (' +
            Math.round(t.w) +
            ' x ' +
            Math.round(t.h) +
            ' px, its box gives ' +
            Math.round(room.w) +
            ' x ' +
            Math.round(room.h) +
            '): shorten the boxes and labels, split it into two drawings, or turn it with dir "down"',
        );
      return { items: t.items, labels: t.labels, problems: problems, groups: [], orders: [], size: size };
    }

    // ---------- the vocabulary, as one table (ADR 0033) ----------
    // The one source for what a scene may say: E.check() refuses anything not here, and E.vocabulary() prints this table
    // for the writer, so the prompt, the gate and the engine can't drift apart. Each key's text is what the writer reads.
    var DIR_NAMES = ['up', 'down', 'left', 'right', 'up-right', 'up-left', 'down-right', 'down-left'];
    var SURFACE_DIRS = ['along', 'against', 'normal', 'into'];
    // The last four exist only so a picture's parts are easy to tell apart: they mean nothing and change nothing but colour.
    var TONES = ['good', 'bad', 'accent', 'muted', 'ink', 'blue', 'purple', 'teal', 'pink'];
    var PLACE_RELATIONS = ['on', 'above', 'below', 'left_of', 'right_of', 'hang_from', 'inside', 'from'];
    var OPTIC_ELEMENTS = { 'convex-lens': 1, 'concave-lens': -1, 'concave-mirror': -1, 'convex-mirror': 1 }; // the sign f must have
    var LINK_KINDS = ['string', 'rod', 'spring', 'dashed'];
    var ANCHORS = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
    var SCHEMA = {
      scene: {
        v: 'leave out: the compiler stamps 2',
        icons: 'leave out: the compiler adds them',
        abstained: 'leave out: set when a review could not pass it, and then nothing is drawn',
        parts: 'your own parts, used by name in this scene',
        objects: 'things in the picture',
        links: 'lines joining two points',
        vectors: 'forces and velocities on objects',
        paths: 'the path of a moving body',
        dims: 'measured distances',
        angles: 'angle arcs',
        graph: 'axes and curves',
        table: 'rows and columns of text or maths',
        signline: 'signs of a quantity over intervals of a line',
        flow: 'boxes joined by labelled arrows: a tree, a flow chart, a reaction route',
        circuit: 'a pen walking a circuit',
        optics: 'a lens or mirror, rays from the formula',
        geometry: 'points, segments, circles, angles',
        levels: 'energy levels',
        sketch: 'points by construction and strokes between them',
        overlay: 'on a graph: more drawn on its axes',
        panels: 'pictures side by side',
        dir: 'with panels: row (default) or column',
      },
      object: {
        id: 'its name (required, unique)',
        kind: 'what it is',
        label: 'written beside it',
        place: 'where it goes',
        w: 'width in units',
        h: 'height in units',
        r: 'radius in units',
        angle: 'incline: degrees',
        side: 'incline: left to rise to the left',
        text: 'block: written inside',
        args: 'a ready part: fills its {label} texts',
        optional: 'true: if this entry fails it is dropped, not the whole picture',
      },
      place: {
        on: '<id>: sits on its surface',
        above: '<id>',
        below: '<id>',
        left_of: '<id>',
        right_of: '<id>',
        hang_from: '<id>: draws the string',
        inside: '<id>',
        from: '"<point>": with deg and dist',
        at: 'with on: 0..1 along the surface (0 its left end); with inside: "bottom"; alone: [x, y] in units',
        gap: 'units between them',
        dx: 'units sideways',
        dy: 'units up or down',
        deg: 'with from: counter-clockwise from the right',
        dist: 'with from: units',
      },
      link: {
        from: 'a point',
        to: 'a point',
        kind: LINK_KINDS.join(' | '),
        label: 'text',
        id: 'its name',
        optional: 'true: droppable',
      },
      vector: {
        on: 'an object id',
        dir:
          DIR_NAMES.join(' ') +
          ', degrees (counter-clockwise from the right), ' +
          SURFACE_DIRS.join(' ') +
          ' (its surface), towards:<point>',
        label: 'text',
        tone: 'one of the tones, for easy viewing; good when none is set',
        len: 's | m | l',
        from: 'center (default), top, bottom, left, right, edge, contact',
        components:
          '{x, y} along the page, or {along, normal} along and across its surface: each a label or {label, id, tone}; drawn dashed, each its own part',
        id: 'its name',
        optional: 'true: droppable',
      },
      path: {
        from: 'a point',
        to: 'a point',
        through: 'a third point: the parabola through all three',
        height: 'units above the higher end',
        label: 'text',
        tone: 'colour',
        dashed: 'false for a solid line',
        id: 'its name',
        optional: 'true: droppable',
      },
      dim: {
        from: 'a point',
        to: 'a point',
        label: 'text',
        side: 'right | left | up | down',
        offset: 'units',
        id: 'its name',
        optional: 'true: droppable',
      },
      angle: {
        of: 'an incline id',
        at: 'a point',
        from: 'degrees',
        to: 'degrees',
        label: 'text',
        r: 'radius in units',
        id: 'its name',
        optional: 'true: droppable',
      },
      graph: {
        x: '[x0, x1] the window',
        y: '[y0, y1] the window',
        w: 'width in units',
        h: 'height in units',
        xlabel: 'text',
        ylabel: 'text',
        origin: 'text at the corner where the axes meet (e.g. O), when the figure has it',
        curves: 'list of curves',
        points: 'list of marked points (each drawn as a solid dot)',
        asymptotes: 'dashed guide lines',
        shade: 'hatched areas',
      },
      curve: {
        f: 'formula in x (it breaks by itself at jumps, and where it leaves the window)',
        x: '[a, b] only here',
        pieces: 'instead of f: a function in pieces',
        tx: 'instead of f, a parametric curve: x as a formula (the parameter is written x)',
        ty: 'its y',
        t: 'its parameter range [a, b]',
        label: 'text',
        labelAt:
          'left: the label by the left part of the curve (where the right end would run out of the box); none or right: by its right end',
        tone: 'colour',
        dashed: 'true for a dashed curve',
        id: 'its name',
        optional: 'true: droppable',
      },
      piece: { f: 'formula in x', x: '[a, b]', ends: '[left, right], each open | closed: a hollow or solid dot there' },
      asymptote: {
        x: 'a vertical line here',
        y: 'or a horizontal line here',
        label: 'text',
        tone: 'colour',
        id: 'its name',
      },
      gshade: {
        under: 'a curve id: between it and the x axis',
        between: '[curve id, curve id]',
        x: '[a, b]',
        gap: 'px between hatch lines',
        deg: 'their angle',
        label: 'text',
        tone: 'colour',
        id: 'its name',
      },
      overlay: {
        sketch: "a sketch in the graph's own coordinates",
        frame: 'graph',
        objects: 'or objects, pinned',
        pin: 'with objects: [x, y] on the graph',
        links: 'with objects',
        vectors: 'with objects',
        dims: 'with objects',
        angles: 'with objects',
        paths: 'with objects',
      },
      panel: { id: 'its name (required)', scene: 'a whole scene, in any family' },
      gpoint: {
        x: 'number',
        y: 'number',
        label: 'text',
        xtick: 'text under the point on the x axis',
        ytick: 'text at the point on the y axis',
        guides:
          'both (default): dashed lines to both axes | x: down to the x axis only | y: across to the y axis only | false: none',
        ring: 'true: the teacher circles it',
        tone: 'colour',
        id: 'its name',
        optional: 'true: droppable',
        free: 'true: meant to stand off the curves (the check that a point lies on its curve skips it)',
      },
      circuit: { path: 'the walk: a list of steps' },
      step: {
        go: DIR_NAMES.join(' ') + ', or degrees',
        el: 'the part on this step; none for a plain wire',
        label: 'text',
        len: 'length, 1 by default',
        node: 'names the point the pen is at',
        from: 'a node: jump back to it',
        to: 'a node: finish on it, closing a loop',
        show: 'true: mark the node with a dot and its name',
        id: 'its name',
      },
      optics: {
        element: Object.keys(OPTIC_ELEMENTS).join(' | '),
        f: 'focal length: positive for a convex lens and convex mirror, negative for a concave lens and concave mirror',
        u: 'object distance: negative, the object is on the left',
        h: 'object height',
        objectLabel: 'text',
        imageLabel: 'text',
        labels: 'false: no object and image labels',
      },
      geometry: {
        points:
          '{A: [x, y] | {mid: [A, B]} | {foot: [P, A, B]} | {polar: [A, r, deg]} | {on: <circle>, deg} | {triangle: [A, B], sides: [AC, BC]}}: define a point before using it',
        segments: '[[A, B, "dashed"?]]',
        circles: 'list of circles',
        angles: 'list of angles',
        labels: 'list of labels on segments',
        hide: 'points not to mark',
      },
      gcircle: { c: 'a point', r: 'number', through: 'a point', name: 'its name' },
      gangle: {
        at: 'a point',
        from: 'a point',
        to: 'a point',
        label: 'text',
        right: 'true: a square corner',
        r: 'size',
        id: 'its name',
      },
      glabel: { on: '[A, B]', t: 'text', id: 'its name' },
      levels: { levels: 'list of levels', transitions: 'list of transitions' },
      table: {
        head: 'list of column heads (optional)',
        rows: 'list of rows',
        by: '"row" (default): each row is a part, filled row by row; "col": each column is a part (its head with it), for cases side by side filled one case at a time',
        cols: 'with by "col": a name per column (each a part; else col1, col2 …)',
      },
      row: {
        id: 'its name (a part: shown on the words that fill it)',
        cells: 'list of cells: text or $maths$',
        tone: 'colour of the row',
      },
      signline: {
        label: 'what the signs are of ("$f\'(x)$")',
        points: 'list of points, in order',
        signs: 'one per interval (required, never empty): "+" or "−"',
        notes: 'optional, one per interval: "$\\\\searrow$", "min", "" for none',
      },
      flow: {
        nodes: 'list of boxes',
        edges: 'list of arrows between them',
        dir: '"right" (default) or "down": the way the arrows run',
      },
      fnode: {
        id: 'its name (required, unique; a part)',
        t: 'text or $maths$ written in it (else its id)',
        box: "false: the text alone, no box (a tree's outcomes)",
        tone: 'colour, for easy viewing only',
      },
      fedge: {
        from: 'a node id',
        to: 'a node id',
        label: 'text or $maths$ on the arrow (a reagent, a chance, a condition)',
        id: 'its name (a part; else e1, e2 …)',
        tone: 'colour, for easy viewing only',
      },
      spoint: {
        at: 'the value written under it (required: a number or text, "-1", "$\\\\frac12$")',
        id: 'its name (a part)',
      },
      level: {
        n: 'its number (unique)',
        E: 'its energy',
        label: 'text at the right',
        value: 'text at the left',
        id: 'its name',
      },
      transition: { from: 'a level n', to: 'a level n', label: 'text', tone: 'colour', id: 'its name' },
      sketch: { points: 'named points', draw: 'what to draw, in order', assert: 'what must be true' },
      sketchPoint: {
        mid: '`{mid: [A, B]}`',
        along: '`{along: [A, B, t]}` t of the way from A to B',
        polar: '`{polar: [A, r, deg]}`',
        offset: '`{offset: [A, dx, dy]}`',
        perp: '`{perp: [A, B, len]}` len from A, square to AB (a quarter turn counter-clockwise from A towards B)',
        foot: '`{foot: [P, A, B]}` the foot of the perpendicular from P on line AB',
        meet: '`{meet: [A, B, C, D]}` where line AB meets line CD (parallel lines are refused)',
        meetc:
          '`{meetc: [A, B, O, r, 0?]}` where line AB meets the circle at O with radius r (or through a point r), the far crossing along A to B, or the near one with 0',
        reflect: '`{reflect: [P, A, B]}` P mirrored in line AB',
        rotate: '`{rotate: [P, O, deg]}` P turned about O',
        refract:
          "`{refract: [from, at, normalPoint, n1, n2, len]}` the ray from `from` to `at`, bent by Snell's law at the surface whose normal goes through `normalPoint`, going len further (total internal reflection is refused)",
      },
      sketchCommon: {
        id: 'its name',
        label: 'text',
        labelAt: 'below | above | left | right | center',
        group: 'several entries as one part of the scene',
        tone: 'colour',
        dashed: '1 for dashed',
        optional: 'true: if it fails it is dropped, not the whole picture',
        replaces:
          'the id of an entry this one takes the place of (the lesson hides it when this is drawn): the two share room, so a label or an arc is not pushed away from where its replacement goes',
      },
      sketchDraw: {
        line: '`[A, B]`',
        arrow: '`[A, B]`, head at B',
        poly: '`[A, B, C, ...]`; `closed: 1`; `ghost: 1` defines a shape to shade without drawing it',
        circle: '`[centre, radius or a point on it]`; `ghost: 1` as for poly',
        arc: '`[centre, radius, from deg, to deg]`, counter-clockwise from the right; `head: mid | end | both`',
        curve: '`[A, B, C, ...]` smooth through them; `head: mid | end | both`',
        plot: '`"x^2"` with `x: [a, b]`, optional `y: [lo, hi]`; or `{tx: "3*cos(x)", ty: "2*sin(x)"}` with `t: [a, b]` (the parameter is written x); it breaks at jumps and where it leaves y',
        ticks:
          '`[A, B]` with `n` divisions, `len`, `side: -1` for the other side, `labels: {"0": "0", "5": "5"}` by tick number',
        shade: '`{in: [shape ids], out: [shape ids]}`, hatched; `gap` in px, `deg`',
        text: '`[P, "words"]`; `size`',
        dim: '`[A, B]`, a measured distance; `axis: h | v`, `offset` in units',
        angle:
          '`[A, V, B]`, the arc at V; `r`; `right: 1` for a square corner (its `labelAt` side puts the label on that side of the corner); `reflex: 1` draws the arc on the other side, over 180 degrees (without it the arc is always the smaller one, under 180: a 240 degree angle needs `reflex: 1`); `label` its measure or letter (a bare arc reads as a stray tick and is sent back); the lines it is measured from (a normal, a continued ray) are drawn at least ~60 px long in a visible tone',
        coil: '`[A, B]`, a coil along it; `n` turns, `r`',
        zig: '`[A, B]`, a spring or resistor zigzag; `n`',
        dot: '`P`, a point; `open: 1` for a hollow one',
        use: '`"<part>"`: `at: P`, `rot` degrees, `scale`, `w` units wide, or `at: P, to: Q` to lie between two points; `args`; with an `id`, its ports are points `<id>.<port>`',
        mirror: '`<id of an earlier entry>`, reflected: `axis: [A, B]`',
        flight:
          '`{from: P, toward: Q (or deg), leaves: <circle id> (or v2g: v²/g in units, or v and g)}`, a projectile\'s path computed from its physics (never a hand-drawn `curve`): `end: top | stop`, `stop: [ids it lands on: a track, the ground, a wall]`, `name: "T"` makes its end a point',
        outof:
          "`P`, a direction out of the page AT P (⊙: an axis square to the page, a current or field towards you), drawn on P at a size that reads; P is the point it is about (the centre of the disc the axis goes through, a pivot, a wire end-on), never a free spot beside the picture (refused); part of the figure, shown by `draws` and kept while the steps use it, never a `hands` sketch; `label` goes beside it; `field: 1` for a uniform field's marks spread over a region",
        into: '`P`, a direction into the page AT P (⊗), as `outof`',
        wedge:
          "`[A, B]`, a bond coming out of the page towards you (a solid wedge, chemistry's convention): narrow at A, the atom in the ring or chain, wide at B, the group; drawn at a width that reads",
        hashed:
          '`[A, B]`, a bond going into the page, away from you (a hashed wedge), as `wedge`. Draw them whenever the lesson talks about 3D, up and down, cis and trans, or chirality, or the question shows them; a bond in the plane is a plain `line`, and never a dashed line for a bond behind the page (a dashed line is a construction, axis or mirror line: refused)',
      },
      sketchAssert: {
        perp: '`{perp: [A, B, C, D]}`',
        parallel: '`{parallel: [A, B, C, D]}`',
        on: '`{on: [P, A, B]}` P is on line AB',
        within: '`{within: [P, A, B]}` P is on segment AB',
        equal: '`{equal: [A, B, C, D]}` the lengths are equal',
      },
      part: {
        sketch: 'its drawing, as a sketch',
        items: 'or its drawing as strokes in pixels, y down: line, arrow, rect, circle, curve, path, text',
        ports: 'the point names other things attach to: a list for a sketch, {name: [x, y]} for items',
        span: 'for a circuit: how long it is along the wire; its first two ports are the ends, level, left to right',
        params: 'defaults for its {label} texts',
        letter: "for a circuit: a label equal to this isn't written again",
        licence: 'own, or where it came from',
        source: 'where it came from',
        approved: 'written by tools/parts.py',
        alias: "another part's name",
      },
    };
    function has(o, k) {
      return o != null && Object.prototype.hasOwnProperty.call(o, k);
    }
    function isObj(o) {
      return !!o && typeof o === 'object' && !Array.isArray(o);
    }
    function iconKey(name) {
      return String(name)
        .toLowerCase()
        .trim()
        .replace(/[\s_]+/g, '-');
    } // resolveIcon's own reading of a name
    // An icon may draw a kind only when its name IS the kind. A match on search tags can draw the wrong object with only a
    // note attached (research note, 2026-11-04), so it needs a person's entry in guides/diagram-icons.json. Node reads
    // that file; the browser doesn't load it, and trusts `listed`, which the validator has already checked against it.
    var ICON_LIST = null,
      REJECTS = [];
    function setIconList(list) {
      ICON_LIST = list || {};
      return true;
    }
    // Drawings a person said are wrong (guides/diagram-rejects.json, tools/parts.py reject). A new scene reusing one is told.
    function setRejects(list) {
      REJECTS = list || [];
      return true;
    }
    function rejectedWhy(hash) {
      for (var i = 0; i < REJECTS.length; i++)
        if (REJECTS[i].hash === hash) return REJECTS[i].why + ' (' + REJECTS[i].by + ')';
      return null;
    }
    function iconAllowed(kind, icon) {
      if (!icon || !icon.name) return false;
      if (iconKey(kind) === icon.name) return true;
      if (ICON_LIST) {
        var e = ICON_LIST[iconKey(kind)];
        return !!e && e.icon === icon.name && !!e.by;
      }
      return !!icon.listed;
    }
    // A number that isn't finite, anywhere in the scene, is a coordinate that can't be drawn.
    function walkNumbers(o, at, out) {
      if (typeof o === 'number') {
        if (!isFinite(o)) out.push(at);
        return;
      }
      if (Array.isArray(o)) {
        o.forEach(function (v, i) {
          walkNumbers(v, at + '[' + i + ']', out);
        });
        return;
      }
      if (isObj(o))
        Object.keys(o).forEach(function (k) {
          if (k !== 'icons') walkNumbers(o[k], at + '.' + k, out);
        });
    }
    function validDir(d, refOk) {
      if (typeof d === 'number') return isFinite(d);
      if (Array.isArray(d))
        return (
          d.length === 2 &&
          d.every(function (v) {
            return typeof v === 'number' && isFinite(v);
          }) &&
          (d[0] || d[1])
        );
      if (typeof d !== 'string') return false;
      if (DIR_NAMES.indexOf(d) >= 0 || SURFACE_DIRS.indexOf(d) >= 0) return true;
      var m = /^towards:(.+)$/.exec(d);
      if (m) return refOk(m[1]);
      return /^-?\d+(\.\d+)?$/.test(d.trim());
    }
    // Everything wrong with a scene, all at once (one repair can fix them all), from the table above and the scene alone.
    // Only checks what the scene says; E.check adds what compiling finds.
    function checkSchema(scene, opts) {
      opts = opts || {};
      var errors = [],
        warnings = [],
        presets = opts.presets || {},
        icons = (isObj(scene) && scene.icons) || opts.icons || {};
      function err(at, code, msg) {
        errors.push({ at: at, code: code, msg: at + ': ' + msg });
      }
      function keys(o, sec, at) {
        if (!isObj(o)) {
          err(at, 'not-an-object', 'must be an object');
          return false;
        }
        Object.keys(o).forEach(function (k) {
          if (!has(SCHEMA[sec], k))
            err(at, 'unknown-key', '"' + k + '" is not a key here (keys: ' + Object.keys(SCHEMA[sec]).join(', ') + ')');
        });
        if (has(o, 'tone') && TONES.indexOf(o.tone) < 0)
          err(at, 'unknown-tone', 'tone "' + o.tone + '" (one of ' + TONES.join(', ') + ')');
        return true;
      }
      function list(o, k, at) {
        if (o[k] == null) return [];
        if (!Array.isArray(o[k])) {
          err(at + '.' + k, 'not-a-list', 'must be a list');
          return [];
        }
        return o[k];
      }
      function finite(v) {
        return typeof v === 'number' && isFinite(v);
      }
      if (!isObj(scene)) {
        err('scene', 'not-a-scene', 'must be an object');
        return { errors: errors, warnings: warnings };
      }
      keys(scene, 'scene', 'scene');
      if (has(scene, 'v') && scene.v !== 2) err('scene.v', 'unknown-version', 'only 2');
      var bad = [];
      walkNumbers(scene, 'scene', bad);
      bad.forEach(function (at) {
        err(at, 'non-finite', 'not a finite number');
      });
      var FAM = ['graph', 'circuit', 'optics', 'geometry', 'levels', 'table', 'signline', 'flow', 'sketch', 'panels'],
        fams = FAM.filter(function (f) {
          return scene[f] != null;
        });
      if (
        ['objects', 'links', 'vectors', 'paths', 'dims', 'angles'].some(function (k) {
          return scene[k] != null;
        })
      )
        fams.push('objects');
      if (fams.length > 1)
        err(
          'scene',
          'mixed-families',
          'one family per scene, this has ' + fams.join(' + ') + ' (only the first would be drawn)',
        );
      if (!fams.length) err('scene', 'empty', 'nothing to draw (one of ' + FAM.concat(['objects']).join(', ') + ')');
      if (scene.graph != null && keys(scene.graph, 'graph', 'graph')) checkGraph(scene.graph);
      if (scene.circuit != null && keys(scene.circuit, 'circuit', 'circuit')) checkCircuit(scene.circuit);
      if (scene.optics != null && keys(scene.optics, 'optics', 'optics')) checkOptics(scene.optics);
      if (scene.geometry != null && keys(scene.geometry, 'geometry', 'geometry')) checkGeometry(scene.geometry);
      if (scene.levels != null && keys(scene.levels, 'levels', 'levels')) checkLevels(scene.levels);
      // a part's own name may not be one its family makes up for another part ("head", "row2", "s1" …), nor be given twice
      function ownName(fam, id, at, seen) {
        if (id == null) return;
        if (reservedName(fam, id))
          err(
            at,
            'reserved-id',
            'id "' +
              id +
              '" is a name the ' +
              (fam === 'signline' ? 'sign line' : fam) +
              ' gives its own parts (' +
              MADE[fam].names
                .concat(
                  MADE[fam].numbered.map(function (p) {
                    return p + '1, ' + p + '2 …';
                  }),
                )
                .join(', ') +
              '): choose another',
          );
        else if (seen[id]) err(at, 'duplicate-id', 'id "' + id + '" is used twice');
        seen[id] = 1;
      }
      if (scene.table != null && keys(scene.table, 'table', 'table')) {
        var nh = scene.table.head ? list(scene.table, 'head', 'table').length : 0,
          tIds = {},
          byCol = scene.table.by === 'col';
        if (scene.table.by != null && scene.table.by !== 'row' && scene.table.by !== 'col')
          err('table.by', 'unknown-by', '"row" or "col"');
        if (scene.table.cols != null && !byCol)
          err('table.cols', 'needs-by-col', 'column names are parts only with by "col"');
        list(scene.table, 'cols', 'table').forEach(function (n, i) {
          ownName('table', n, 'table.cols[' + i + ']', tIds);
        });
        if (!list(scene.table, 'rows', 'table').length) err('table.rows', 'empty', 'needs rows');
        list(scene.table, 'rows', 'table').forEach(function (r, i) {
          var at = 'table.rows[' + i + ']';
          if (!keys(r, 'row', at)) return;
          var nc = list(r, 'cells', at).length;
          if (!nc) err(at, 'empty', 'needs cells');
          if (nh && nc > nh) err(at, 'too-many-cells', nc + ' cells but ' + nh + ' column heads');
          ownName('table', r.id, at + '.id', tIds);
        });
      }
      if (scene.signline != null && keys(scene.signline, 'signline', 'signline')) {
        var np = list(scene.signline, 'points', 'signline').length,
          sIds = {};
        if (!np) err('signline.points', 'empty', 'needs points');
        list(scene.signline, 'points', 'signline').forEach(function (p, i) {
          var at = 'signline.points[' + i + ']';
          if (!keys(p, 'spoint', at)) return;
          // a point with no value would write "undefined" under its tick
          if (!((typeof p.at === 'string' && p.at.trim()) || finite(p.at)))
            err(at + '.at', 'missing', 'needs `at`: the value written under it (a number or text)');
          ownName('signline', p.id, at + '.id', sIds);
        });
        list(scene.signline, 'signs', 'signline').forEach(function (sg, i) {
          // a null or empty sign would write "null", or nothing
          if (!((typeof sg === 'string' && sg.trim()) || finite(sg)))
            err('signline.signs[' + i + ']', 'empty', 'each sign is "+" or "−", never empty');
        });
        if (list(scene.signline, 'signs', 'signline').length !== np + 1)
          err('signline.signs', 'count', 'one sign per interval: ' + (np + 1) + ' for ' + np + ' points');
        if (scene.signline.notes != null && list(scene.signline, 'notes', 'signline').length !== np + 1)
          err('signline.notes', 'count', 'one note per interval (or "" for none): ' + (np + 1));
      }
      if (scene.flow != null && keys(scene.flow, 'flow', 'flow')) {
        var fIds = {},
          fN = {};
        if (scene.flow.dir != null && scene.flow.dir !== 'right' && scene.flow.dir !== 'down')
          err('flow.dir', 'unknown-dir', '"right" or "down"');
        if (!list(scene.flow, 'nodes', 'flow').length) err('flow.nodes', 'empty', 'needs nodes');
        list(scene.flow, 'nodes', 'flow').forEach(function (n, i) {
          var at = 'flow.nodes[' + i + ']';
          if (!keys(n, 'fnode', at)) return;
          if (n.id == null || !String(n.id).trim()) {
            err(at + '.id', 'missing', 'every box needs an `id`');
            return;
          }
          ownName('flow', n.id, at + '.id', fIds);
          fN[n.id] = [];
        });
        list(scene.flow, 'edges', 'flow').forEach(function (e, i) {
          var at = 'flow.edges[' + i + ']';
          if (!keys(e, 'fedge', at)) return;
          ['from', 'to'].forEach(function (k) {
            if (!has(fN, e[k])) err(at + '.' + k, 'unknown-node', '"' + e[k] + '" is no box of this flow');
          });
          if (e.from === e.to) err(at, 'loop', 'an arrow from a box to itself');
          if (has(fN, e.from) && has(fN, e.to)) fN[e.from].push(e.to);
          if (e.id != null) ownName('flow', e.id, at + '.id', fIds);
        });
        var seen = {},
          cyc = false; // arrows must run forward: a cycle has no order to draw in
        function walkF(n, path) {
          if (path[n]) {
            cyc = true;
            return;
          }
          if (seen[n]) return;
          seen[n] = 1;
          path[n] = 1;
          fN[n].forEach(function (m) {
            walkF(m, path);
          });
          path[n] = 0;
        }
        Object.keys(fN).forEach(function (n) {
          walkF(n, {});
        });
        if (cyc)
          err('flow.edges', 'cycle', 'the arrows go round in a circle: a flow runs one way (draw a cycle as a sketch)');
      }
      if (fams.indexOf('objects') >= 0) checkObjects(scene);
      if (scene.parts != null) checkParts(scene.parts);
      if (scene.abstained) err('scene', 'abstained', 'a review could not pass this picture, so it is not drawn');
      if (rejectedWhy(sceneHash(scene)))
        warnings.push('this exact scene was rejected: ' + rejectedWhy(sceneHash(scene)));
      if (isObj(scene.parts))
        Object.keys(scene.parts).forEach(function (n) {
          var why = rejectedWhy(partHash(scene.parts[n]));
          if (why) warnings.push('part "' + n + '" is a drawing that was rejected: ' + why);
        });
      if (scene.overlay != null) checkOverlay(scene);
      if (scene.panels != null) checkPanels(scene);
      return { errors: errors, warnings: warnings };

      function checkPanels(sc) {
        var seenP = {};
        if (!Array.isArray(sc.panels) || !sc.panels.length) {
          err('panels', 'empty', 'needs a list of panels');
          return;
        }
        if (sc.dir != null && sc.dir !== 'row' && sc.dir !== 'column') err('dir', 'unknown-direction', 'row or column');
        sc.panels.forEach(function (p, i) {
          var at = 'panels[' + i + ']';
          if (!keys(p, 'panel', at)) return;
          if (p.id == null) err(at, 'no-id', 'needs an id');
          else if (seenP[p.id]) err(at, 'duplicate-id', 'id "' + p.id + '" is already used');
          seenP[p.id] = 1;
          if (!isObj(p.scene)) err(at, 'not-a-scene', 'needs a scene');
          else if (p.scene.panels != null) err(at, 'nested-panels', 'a panel cannot hold panels');
        });
      }
      function checkOverlay(sc) {
        if (sc.graph == null) {
          err('overlay', 'overlay-needs-graph', 'an overlay draws on a graph');
          return;
        }
        if (!Array.isArray(sc.overlay)) {
          err('overlay', 'not-a-list', 'must be a list');
          return;
        }
        sc.overlay.forEach(function (ov, i) {
          var at = 'overlay[' + i + ']';
          if (!keys(ov, 'overlay', at)) return;
          if (ov.sketch != null && ov.objects != null) err(at, 'mixed-families', 'one of sketch or objects');
          else if (ov.sketch == null && ov.objects == null) err(at, 'empty', 'needs a sketch or objects');
          else if (ov.objects != null) {
            if (!Array.isArray(ov.pin) || ov.pin.length !== 2 || !ov.pin.every(finite))
              err(at + '.pin', 'bad-place', 'objects on a graph need pin: [x, y]');
            var inner = checkSchema(
              {
                objects: ov.objects,
                links: ov.links,
                vectors: ov.vectors,
                dims: ov.dims,
                angles: ov.angles,
                paths: ov.paths,
                parts: sc.parts,
              },
              opts,
            );
            inner.errors.forEach(function (e) {
              err(at + '.' + e.at, e.code, e.msg);
            });
          }
        });
      }

      // A part someone wrote into a scene: strokes only (a filled outline has no pen path), with ports that resolve
      function checkParts(parts) {
        if (!isObj(parts)) {
          err('parts', 'not-an-object', 'must be an object');
          return;
        }
        Object.keys(parts).forEach(function (name) {
          checkPart(name, parts[name], err);
        });
      }

      function checkObjects(sc) {
        var ids = {},
          seen = {};
        function refOk(s) {
          var str = String(s),
            id = str;
          while (id && !ids[id] && id.indexOf('.') > 0) id = id.slice(0, id.lastIndexOf('.'));
          return !!ids[id];
        }
        function point(at, s) {
          if (s == null || !refOk(s))
            err(at, 'unknown-ref', 'no object "' + s + '" (a point is an object id, or id.top, id.bottom …)');
        }
        list(sc, 'objects', 'objects').forEach(function (o, i) {
          var at = 'objects[' + i + ']';
          if (!keys(o, 'object', at)) return;
          if (o.id == null) err(at, 'no-id', 'needs an id');
          else if (ids[o.id]) err(at, 'duplicate-id', 'id "' + o.id + '" is already used');
          if (typeof o.kind !== 'string') err(at, 'no-kind', 'needs a kind');
          else if (!kindKnown(o.kind)) {
            if (icons[o.kind])
              err(
                at,
                'icon-tag-match',
                'kind "' +
                  o.kind +
                  '" matched the icon "' +
                  icons[o.kind].name +
                  '" only by its search tags, which can draw the wrong thing: draw it yourself (a sketch), or a person lists it in guides/diagram-icons.json',
              );
            else
              err(
                at,
                'unknown-kind',
                'no drawing for kind "' +
                  o.kind +
                  '": use a kind from the vocabulary, or draw it yourself with a sketch',
              );
          } else if (!has(KINDS, o.kind) && !presets[o.kind] && icons[o.kind] && !iconAllowed(o.kind, icons[o.kind])) {
            err(
              at,
              'icon-tag-match',
              'kind "' +
                o.kind +
                '" matched the icon "' +
                icons[o.kind].name +
                '" only by its search tags, which can draw the wrong thing: draw it yourself (a sketch), or a person lists it in guides/diagram-icons.json',
            );
          }
          if (typeof o.kind === 'string' && !has(KINDS, o.kind) && !presets[o.kind] && !icons[o.kind])
            usable(at, o.kind);
          var p = o.place;
          if (p != null) {
            if (keys(p, 'place', at + '.place')) {
              var rel = PLACE_RELATIONS.filter(function (k) {
                return p[k] != null;
              });
              if (rel.length > 1)
                err(
                  at + '.place',
                  'stacked-placement',
                  'says ' +
                    rel.join(' and ') +
                    ': only the first would be used. Give one, and gap or dx/dy to shift it',
                );
              rel.forEach(function (k) {
                if (k === 'from') point(at + '.place.from', p.from);
                else if (!ids[p[k]]) err(at + '.place.' + k, 'unknown-ref', 'no object "' + p[k] + '" before this one');
              });
              if (!rel.length && p.at != null && !(Array.isArray(p.at) && p.at.length === 2 && p.at.every(finite)))
                err(at + '.place.at', 'bad-place', 'alone it must be [x, y]');
              if (p.on != null && p.at != null && !(finite(p.at) && p.at >= 0 && p.at <= 1))
                err(at + '.place.at', 'bad-place', 'with on it must be between 0 and 1');
            }
          }
          // two things in the same spot: the second hides the first. A point or dot may mark where something is.
          if (o.kind !== 'point' && o.kind !== 'dot') {
            var sig = JSON.stringify(
              p && Object.keys(p).length
                ? Object.keys(p)
                    .sort()
                    .map(function (k) {
                      return [k, p[k]];
                    })
                : 'origin',
            );
            if (seen[sig])
              err(at, 'stacked-placement', '"' + o.id + '" is placed exactly where "' + seen[sig] + '" is');
            else seen[sig] = String(o.id);
          }
          if (o.id != null) ids[o.id] = 1;
          // a ready part's named pieces are objects too ("lift.person")
          var pre = presets[o.kind];
          if (pre)
            (pre.items || []).forEach(function (it) {
              if (it.part) ids[o.id + '.' + it.part] = 1;
            });
        });
        list(sc, 'links', 'links').forEach(function (l, i) {
          var at = 'links[' + i + ']';
          if (!keys(l, 'link', at)) return;
          point(at + '.from', l.from);
          point(at + '.to', l.to);
          if (l.kind != null && LINK_KINDS.indexOf(l.kind) < 0)
            err(at, 'unknown-link', 'kind "' + l.kind + '" (one of ' + LINK_KINDS.join(', ') + ')');
        });
        list(sc, 'vectors', 'vectors').forEach(function (v, i) {
          var at = 'vectors[' + i + ']';
          if (!keys(v, 'vector', at)) return;
          if (!ids[v.on]) err(at, 'unknown-ref', 'on: no object "' + v.on + '"');
          if (!validDir(v.dir == null ? 'up' : v.dir, refOk))
            err(at, 'unknown-direction', 'dir ' + JSON.stringify(v.dir) + ' (' + SCHEMA.vector.dir + ')');
          if (v.len != null && !finite(v.len) && ['s', 'm', 'l'].indexOf(v.len) < 0)
            err(at, 'bad-length', 'len ' + JSON.stringify(v.len) + ' (s, m, l)');
          if (v.components != null) {
            if (!isObj(v.components)) err(at + '.components', 'not-an-object', 'must be an object');
            else
              Object.keys(v.components).forEach(function (ax) {
                if (['x', 'y', 'along', 'normal'].indexOf(ax) < 0)
                  err(at + '.components', 'unknown-axis', 'axis "' + ax + '" (x, y, along, normal)');
              });
          }
        });
        list(sc, 'paths', 'paths').forEach(function (pa, i) {
          var at = 'paths[' + i + ']';
          if (!keys(pa, 'path', at)) return;
          point(at + '.from', pa.from);
          point(at + '.to', pa.to);
          if (pa.through != null) point(at + '.through', pa.through);
        });
        list(sc, 'dims', 'dims').forEach(function (dm, i) {
          var at = 'dims[' + i + ']';
          if (!keys(dm, 'dim', at)) return;
          point(at + '.from', dm.from);
          point(at + '.to', dm.to);
          if (dm.side != null && DIR_NAMES.indexOf(dm.side) < 0)
            err(at, 'unknown-direction', 'side ' + JSON.stringify(dm.side) + ' (right, left, up, down)');
        });
        list(sc, 'angles', 'angles').forEach(function (an, i) {
          var at = 'angles[' + i + ']';
          if (!keys(an, 'angle', at)) return;
          if (an.of != null) {
            if (!ids[an.of]) err(at, 'unknown-ref', 'of: no object "' + an.of + '"');
          } else if (an.at == null) err(at, 'no-point', 'needs at or of');
          else point(at + '.at', an.at);
        });
      }
      function kindKnown(kind) {
        return (
          has(KINDS, kind) ||
          !!presets[kind] ||
          !!partOf(kind, scene.parts) ||
          (!!icons[kind] && iconAllowed(kind, icons[kind]))
        );
      }
      function usable(at, name) {
        // a part in the catalogue that was edited after approval is refused until someone looks again
        if (scene.parts && has(scene.parts, name)) return;
        var d = partOf(name);
        if (d && !partAllowed(d))
          err(
            at,
            'part-not-approved',
            'part "' +
              name +
              '" changed after approval (or has none): a person must approve it (tools/parts.py approve)',
          );
      }
      function checkGraph(g) {
        var curveIds = {},
          okW = function (w) {
            return Array.isArray(w) && w.length === 2 && w.every(finite) && w[0] < w[1];
          };
        if (!okW(g.x)) err('graph.x', 'bad-window', 'must be [x0, x1] with x0 < x1');
        if (!okW(g.y)) err('graph.y', 'bad-window', 'must be [y0, y1] with y0 < y1');
        list(g, 'curves', 'graph').forEach(function (c, i) {
          var at = 'graph.curves[' + i + ']';
          if (!keys(c, 'curve', at)) return;
          var readable = function (src, where) {
            try {
              LC.compileExpr(src);
            } catch (e) {
              err(where, 'bad-formula', 'cannot read "' + src + '"');
            }
          };
          var forms = ['f', 'pieces', 'tx'].filter(function (k) {
            return c[k] != null;
          });
          if (forms.length !== 1) err(at, 'no-formula', 'needs exactly one of f, pieces, tx');
          if (c.labelAt != null && c.labelAt !== 'left' && c.labelAt !== 'right')
            err(at, 'bad-value', 'labelAt is left or right, got ' + JSON.stringify(c.labelAt));
          if (c.f != null) readable(c.f, at);
          if (c.tx != null) {
            readable(c.tx, at);
            if (c.ty == null) err(at, 'no-formula', 'tx needs ty');
            else readable(c.ty, at);
          }
          if (c.pieces != null) {
            if (!Array.isArray(c.pieces) || !c.pieces.length) err(at + '.pieces', 'not-a-list', 'needs pieces');
            else
              c.pieces.forEach(function (pc, j) {
                var pa = at + '.pieces[' + j + ']';
                if (!keys(pc, 'piece', pa)) return;
                if (pc.f == null) err(pa, 'no-formula', 'needs f');
                else readable(pc.f, pa);
                if (!okW(pc.x)) err(pa, 'bad-window', 'x must be [a, b] with a < b');
                (pc.ends || []).forEach(function (en) {
                  if (en != null && en !== 'open' && en !== 'closed') err(pa, 'bad-end', 'an end is open or closed');
                });
              });
          }
          if (c.id != null) {
            curveIds[c.id] = 1;
          } else if (c.label != null) curveIds[c.label] = 1;
        });
        list(g, 'asymptotes', 'graph').forEach(function (as, i) {
          var at = 'graph.asymptotes[' + i + ']';
          if (!keys(as, 'asymptote', at)) return;
          if ((as.x != null) === (as.y != null)) err(at, 'bad-asymptote', 'needs x or y');
          else if (!finite(as.x != null ? as.x : as.y)) err(at, 'non-finite', 'needs a number');
        });
        list(g, 'shade', 'graph').forEach(function (sh, i) {
          var at = 'graph.shade[' + i + ']';
          if (!keys(sh, 'gshade', at)) return;
          if ((sh.under != null) === (sh.between != null)) {
            err(at, 'bad-shade', 'needs under or between');
            return;
          }
          (sh.under != null ? [sh.under] : Array.isArray(sh.between) ? sh.between : [null, null]).forEach(
            function (id) {
              if (!curveIds[id]) err(at, 'unknown-ref', 'no curve "' + id + '" (a curve with a formula, by its id)');
            },
          );
          if (sh.x != null && !okW(sh.x)) err(at, 'bad-window', 'x must be [a, b] with a < b');
        });
        list(g, 'points', 'graph').forEach(function (p, i) {
          var at = 'graph.points[' + i + ']';
          if (!keys(p, 'gpoint', at)) return;
          if (!finite(p.x) || !finite(p.y)) err(at, 'non-finite', 'needs numbers x and y');
          if (p.guides != null && [false, true, 'both', 'x', 'y'].indexOf(p.guides) < 0)
            err(at + '.guides', 'bad-value', 'guides is both, x, y or false');
          else if (okW(g.x) && okW(g.y) && (p.x < g.x[0] || p.x > g.x[1] || p.y < g.y[0] || p.y > g.y[1]))
            err(at, 'outside-window', '(' + p.x + ', ' + p.y + ') is outside the window');
        });
      }
      function checkCircuit(cz) {
        var nodes = {};
        if (!list(cz, 'path', 'circuit').length) err('circuit.path', 'empty', 'needs steps');
        list(cz, 'path', 'circuit').forEach(function (st, i) {
          var at = 'circuit.path[' + i + ']';
          if (!keys(st, 'step', at)) return;
          if (st.node != null) nodes[st.node] = 1;
          if (st.from != null && !nodes[st.from]) err(at, 'unknown-ref', 'from: no node "' + st.from + '" yet');
          if (st.to != null && !nodes[st.to]) err(at, 'unknown-ref', 'to: no node "' + st.to + '" yet');
          if (
            st.go != null &&
            !validDir(st.go, function () {
              return false;
            })
          )
            err(at, 'unknown-direction', 'go ' + JSON.stringify(st.go));
          if (st.el != null && st.el !== 'wire') {
            var d = partOf(st.el, scene.parts);
            if (!d) err(at, 'unknown-part', 'no circuit part "' + st.el + '" (' + partNames().join(', ') + ')');
            else if (!d.span) err(at, 'unknown-part', 'part "' + st.el + '" has no span, so it cannot sit on a wire');
            else usable(at, st.el);
          }
        });
      }
      function checkOptics(op) {
        var sign = OPTIC_ELEMENTS[op.element];
        if (!sign)
          err(
            'optics.element',
            'unknown-element',
            '"' +
              op.element +
              '" (one of ' +
              Object.keys(OPTIC_ELEMENTS).join(', ') +
              '; anything else needs a sketch)',
          );
        if (!finite(op.f) || op.f === 0) err('optics.f', 'bad-number', 'needs a number, not zero');
        else if (sign && op.f > 0 !== sign > 0)
          err('optics.f', 'wrong-sign', op.element + ' has f ' + (sign > 0 ? 'positive' : 'negative') + ' here');
        if (!finite(op.u) || op.u >= 0) err('optics.u', 'wrong-sign', 'the object is on the left: u must be negative');
      }
      function checkGeometry(g) {
        var pts = g.points,
          names = isObj(pts) ? pts : {},
          forms = ['mid', 'foot', 'polar', 'on', 'triangle'];
        var need = function (at, n) {
          if (!has(names, n)) err(at, 'unknown-ref', 'no point "' + n + '"');
        };
        if (!isObj(pts) || !Object.keys(pts).length) err('geometry.points', 'empty', 'needs points');
        Object.keys(names).forEach(function (n) {
          var s = names[n],
            at = 'geometry.points.' + n;
          if (Array.isArray(s)) {
            if (s.length !== 2 || !s.every(finite)) err(at, 'bad-point', 'must be [x, y]');
            return;
          }
          var f = forms.filter(function (k) {
            return isObj(s) && s[k] != null;
          })[0];
          if (!f) {
            err(at, 'bad-point', 'must be [x, y] or one of ' + forms.join(', '));
            return;
          }
          if (f === 'mid')
            s.mid.forEach(function (q) {
              need(at, q);
            });
          if (f === 'foot')
            s.foot.forEach(function (q) {
              need(at, q);
            });
          if (f === 'polar') need(at, s.polar[0]);
          if (f === 'triangle')
            s.triangle.forEach(function (q) {
              need(at, q);
            });
          if (
            f === 'on' &&
            !list(g, 'circles', 'geometry').some(function (c) {
              return c.c === s.on || c.name === s.on;
            })
          )
            err(at, 'unknown-ref', 'no circle "' + s.on + '"');
        });
        list(g, 'segments', 'geometry').forEach(function (s, i) {
          var at = 'geometry.segments[' + i + ']';
          if (!Array.isArray(s)) {
            err(at, 'bad-segment', 'must be [A, B]');
            return;
          }
          need(at, s[0]);
          need(at, s[1]);
        });
        list(g, 'circles', 'geometry').forEach(function (c, i) {
          var at = 'geometry.circles[' + i + ']';
          if (!keys(c, 'gcircle', at)) return;
          need(at, c.c);
          if (c.r == null && c.through == null) err(at, 'bad-circle', 'needs r or through');
        });
        list(g, 'angles', 'geometry').forEach(function (a, i) {
          var at = 'geometry.angles[' + i + ']';
          if (!keys(a, 'gangle', at)) return;
          need(at, a.at);
          need(at, a.from);
          need(at, a.to);
        });
        list(g, 'labels', 'geometry').forEach(function (l, i) {
          var at = 'geometry.labels[' + i + ']';
          if (!keys(l, 'glabel', at)) return;
          if (Array.isArray(l.on))
            l.on.forEach(function (q) {
              need(at, q);
            });
          else err(at, 'bad-label', 'on must be [A, B]');
        });
      }
      function checkLevels(lv) {
        var ns = {};
        if (!list(lv, 'levels', 'levels').length) err('levels.levels', 'empty', 'needs levels');
        list(lv, 'levels', 'levels').forEach(function (l, i) {
          var at = 'levels.levels[' + i + ']';
          if (!keys(l, 'level', at)) return;
          if (!finite(l.E)) err(at, 'non-finite', 'E must be a number');
          if (l.n == null) err(at, 'no-id', 'needs n');
          else if (ns[l.n]) err(at, 'duplicate-id', 'n ' + l.n + ' is used twice');
          ns[l.n] = 1;
        });
        list(lv, 'transitions', 'levels').forEach(function (t, i) {
          var at = 'levels.transitions[' + i + ']';
          if (!keys(t, 'transition', at)) return;
          if (!ns[t.from]) err(at, 'unknown-ref', 'from: no level ' + t.from);
          if (!ns[t.to]) err(at, 'unknown-ref', 'to: no level ' + t.to);
        });
      }
    }
    var PART_ITEM_TYPES = ['line', 'arrow', 'rect', 'circle', 'curve', 'path', 'text'];
    function checkPart(name, def, err) {
      var at = 'parts.' + name;
      if (!isObj(def)) {
        err(at, 'not-an-object', 'must be an object');
        return;
      }
      Object.keys(def).forEach(function (k) {
        if (!has(SCHEMA.part, k))
          err(at, 'unknown-key', '"' + k + '" is not a key of a part (' + Object.keys(SCHEMA.part).join(', ') + ')');
      });
      if (def.alias) return;
      if (!!def.sketch === !!def.items) {
        err(at, 'bad-part', 'give either a sketch or items');
        return;
      }
      if (def.items) {
        if (!Array.isArray(def.items) || !def.items.length) {
          err(at + '.items', 'bad-part', 'needs strokes');
          return;
        }
        def.items.forEach(function (it, i) {
          var ia = at + '.items[' + i + ']';
          if (!isObj(it) || PART_ITEM_TYPES.indexOf(it.type) < 0) {
            err(ia, 'not-strokes', 'type must be one of ' + PART_ITEM_TYPES.join(', '));
            return;
          }
          if (has(it, 'fill')) err(ia, 'not-strokes', 'strokes only: a filled outline has no pen path');
          if (it.type === 'path' && /[AaHhVvSsTt]/.test(String(it.d)))
            err(ia, 'bad-path', 'only absolute M L C Q Z commands (each number pair is a point)');
        });
        if (def.ports != null && !isObj(def.ports))
          err(at + '.ports', 'bad-part', 'for items, ports is {name: [x, y]}');
      } else {
        var names = def.ports == null ? [] : def.ports;
        if (!Array.isArray(names)) {
          err(at + '.ports', 'bad-part', 'for a sketch, ports is a list of its point names');
          names = [];
        }
        var r = compileSketch(def.sketch, { asPart: true, span: def.span, ports: names, args: def.params });
        r.errors.forEach(function (e) {
          err(at + '.' + e.at, e.code, e.msg);
        });
        if (!r.errors.length)
          names.forEach(function (n) {
            if (!r.ports[n]) err(at + '.ports', 'unknown-port', 'no point "' + n + '"');
          });
      }
    }
    // E.check: the table's findings, then what compiling the scene finds. {errors: [{at, code, msg}], warnings: [text]}
    function check(scene, opts) {
      opts = opts || {};
      var ch = checkSchema(scene, opts);
      if (
        isObj(scene) &&
        Array.isArray(scene.panels) &&
        !ch.errors.some(function (e) {
          return e.code === 'unknown-key' && e.at === 'scene';
        })
      ) {
        scene.panels.forEach(function (p, i) {
          if (!isObj(p) || !isObj(p.scene)) return;
          var sub = check(panelScene(scene, p), opts);
          sub.errors.forEach(function (e) {
            ch.errors.push({ at: 'panels[' + i + '].' + e.at, code: e.code, msg: 'panel ' + p.id + ': ' + e.msg });
          });
          ch.warnings = ch.warnings.concat(sub.warnings);
        });
        return ch;
      }
      if (ch.errors.length) return ch;
      try {
        var r = compileFamily(scene, opts);
        ch.errors = ch.errors.concat(unwritable(r, opts));
        if ((r.errors || []).length) ch.errors = ch.errors.concat(r.errors);
        else
          (r.problems || []).forEach(function (p) {
            ch.errors.push({ at: 'scene', code: 'compile', msg: p });
          });
        ch.errors = ch.errors.concat(r.lints || []);
        (r.notes || []).forEach(function (n) {
          ch.warnings.push(n);
        });
        if (!(r.items || []).length) ch.errors.push({ at: 'scene', code: 'empty', msg: 'scene: nothing to draw' });
      } catch (e) {
        ch.errors.push({ at: 'scene', code: 'compile', msg: String((e && e.message) || e) });
      }
      return ch;
    }

    // ---------- what a picture says, from the scene (ADR 0033) ----------
    // E.facts: the facts a reader of the drawing should find: which way each arrow points, what is written where, how many
    // of what. tools/diagram_review.py compares them with a model's blind reading of the picture; code does the comparing.
    // Read from the laid-out items, so they are what was really drawn. A wrong scene gives wrong facts that agree with its
    // wrong picture: this finds a drawing that doesn't say what the scene says, never a scene that is wrong for the question.
    var GREEK = {
      alpha: 'α',
      beta: 'β',
      gamma: 'γ',
      delta: 'δ',
      theta: 'θ',
      lambda: 'λ',
      mu: 'μ',
      pi: 'π',
      rho: 'ρ',
      sigma: 'σ',
      phi: 'φ',
      omega: 'ω',
    };
    function factText(t) {
      // written the same way however a reader spells it: $u_x$, u_x and ux are one label
      return String(t)
        .replace(/\\([a-zA-Z]+)/g, function (m, n) {
          return GREEK[n] || n;
        })
        .replace(/[−–]/g, '-')
        .replace(/\$|[{}_^\s]|\\/g, '');
    }
    function compass(a, b) {
      // screen coordinates in, the eight directions out
      var deg = (Math.atan2(a[1] - b[1], b[0] - a[0]) * 180) / Math.PI,
        names = ['right', 'up-right', 'up', 'up-left', 'left', 'down-left', 'down', 'down-right'];
      return names[(Math.round(deg / 45) + 8) % 8];
    }
    function facts(scene, opts) {
      opts = Object.assign({ box: [0, 0, 480, 520] }, opts || {});
      var r = layout(scene, opts),
        W = opts.box[2],
        H = opts.box[3];
      if (r.failed) return { failed: true, errors: r.errors };
      var texts = r.items.filter(function (it) {
          return it.type === 'text';
        }),
        arrows = [],
        labelOf = {};
      texts.forEach(function (t) {
        if (t.el != null && labelOf[t.el] == null) labelOf[t.el] = factText(t.t);
      });
      var region = function (p) {
        return (
          ['top', 'middle', 'bottom'][Math.max(0, Math.min(2, Math.floor((p[1] / H) * 3)))] +
          '-' +
          ['left', 'center', 'right'][Math.max(0, Math.min(2, Math.floor((p[0] / W) * 3)))]
        );
      };
      r.items.forEach(function (it, i) {
        if (it.type === 'arrow' && it.role !== 'dim')
          arrows.push({ el: it.el, label: labelOf[it.el] || null, dir: compass(it.from, it.to), on: 'line' });
        if (
          it.role === 'head' &&
          r.items[i + 1] &&
          r.items[i + 1].role === 'head' &&
          r.items[i + 1].el === it.el &&
          it.to[0] === r.items[i + 1].to[0] &&
          it.to[1] === r.items[i + 1].to[1]
        ) {
          var nx = r.items[i + 1],
            back = [(it.from[0] + nx.from[0]) / 2, (it.from[1] + nx.from[1]) / 2]; // a head on a curve: two short strokes meeting at its tip
          arrows.push({ el: it.el, label: labelOf[it.el] || null, dir: compass(back, it.to), on: 'curve' });
        }
      });
      var curves = r.items
        .filter(function (it) {
          return it.type === 'curve' && it.role !== 'angle' && it.role !== 'right-angle' && it.pts.length > 2;
        })
        .map(function (it) {
          var ps = it.pts[0][0] <= it.pts[it.pts.length - 1][0] ? it.pts : it.pts.slice().reverse(),
            runs = [],
            ref = ps[0],
            tol = 0.02 * H; // read left to right; a wobble under 2% of the frame is not a turn
          ps.forEach(function (p) {
            var dy = ref[1] - p[1];
            if (Math.abs(dy) < tol) return;
            var d = dy > 0 ? 'up' : 'down';
            if (runs[runs.length - 1] !== d) runs.push(d);
            ref = p;
          });
          return { el: it.el, label: labelOf[it.el] || null, shape: runs.join(',') || 'flat' };
        });
      var points = r.items.filter(function (it) {
        return it.role === 'point' && it.type === 'circle' && it.r >= 3;
      });
      return {
        failed: false,
        arrows: arrows,
        curves: curves,
        labels: texts.map(function (t) {
          var b = textBox(t);
          return { t: factText(t.t), region: region([b.x + b.w / 2, b.y + b.h / 2]) };
        }),
        counts: {
          arrows: arrows.length,
          labels: texts.length,
          curves: curves.length,
          dots: points.length,
          dims:
            r.items.filter(function (it) {
              return it.type === 'arrow' && it.role === 'dim';
            }).length / 2,
        },
      };
    }
    // Names a scene is made of, for finding it again: only what the scene itself says, no list of topics in code
    function sceneParts(scene) {
      var out = [],
        addN = function (n) {
          if (n && out.indexOf(n) < 0) out.push(String(n));
        };
      (function walk(s) {
        if (!isObj(s)) return;
        Object.keys(s.parts || {}).forEach(addN);
        (s.objects || []).forEach(function (o) {
          addN(o.kind);
        });
        ((s.circuit && s.circuit.path) || []).forEach(function (st) {
          addN(st.el);
        });
        ((s.sketch && s.sketch.draw) || []).forEach(function (d) {
          if (isObj(d)) addN(d.use);
        });
        if (s.optics) addN(s.optics.element);
        (s.overlay || []).forEach(function (ov) {
          walk({ objects: ov.objects, sketch: ov.sketch });
        });
        (s.panels || []).forEach(function (p) {
          walk(p.scene);
        });
      })(scene);
      return out;
    }
    function sceneTags(scene) {
      var out = sceneParts(scene),
        addN = function (n) {
          if (n != null && typeof n !== 'number' && out.indexOf(String(n)) < 0) out.push(String(n));
        };
      (function walk(s) {
        if (!isObj(s)) return;
        ['graph', 'circuit', 'optics', 'geometry', 'levels', 'sketch'].forEach(function (f) {
          if (s[f] != null) addN(f);
        });
        ['objects', 'vectors', 'links', 'paths', 'dims', 'angles'].forEach(function (k) {
          (s[k] || []).forEach(function (o) {
            if (isObj(o)) addN(o.id);
          });
        });
        ((s.sketch && s.sketch.draw) || []).forEach(function (d) {
          if (isObj(d)) {
            addN(d.id);
            addN(d.group);
          }
        });
        ((s.graph && s.graph.curves) || []).forEach(function (c) {
          addN(c.id);
        });
        (s.overlay || []).forEach(function (ov) {
          walk({ objects: ov.objects, sketch: ov.sketch });
        });
        (s.panels || []).forEach(function (p) {
          addN(p.id);
          walk(p.scene);
        });
      })(scene);
      return out;
    }
    function sceneHash(scene) {
      var c = Object.assign({}, scene);
      delete c.v;
      delete c.abstained;
      return partHash(c);
    }

    // ---------- E.vocabulary(): the table above, as the writer reads it ----------
    // Fills {SCENE_VOCAB} in tools/prompts/board-sidecar.md, so a new key, kind or part reaches the writer the moment it
    // exists, and nothing is promised that the gate refuses. gates.js checks that every example here passes E.check.
    var EXAMPLES = [
      {
        what: 'a number line with a sign curve',
        scene: {
          sketch: {
            points: {
              L: [-3, 0],
              R: [7, 0],
              a: [-1, 0],
              b: [2, 0],
              A: [3.5, 1],
              B: [0.5, -1],
              C: [-2, 1],
              P: [3.5, 1.7],
            },
            draw: [
              { arrow: ['L', 'R'], id: 'axis' },
              { dot: 'a', open: 1, label: '-1', labelAt: 'below' },
              { dot: 'b', open: 1, label: '2', labelAt: 'below' },
              { curve: ['A', 'b', 'B', 'a', 'C'], id: 'wavy' },
              { text: ['P', '+'] },
            ],
          },
        },
      },
      {
        what: 'overlapping sets, the overlap shaded',
        scene: {
          sketch: {
            points: { A: [-1, 0], B: [1, 0] },
            draw: [
              { circle: ['A', 2], id: 'cA', label: 'A' },
              { circle: ['B', 2], id: 'cB', label: 'B' },
              { shade: { in: ['cA', 'cB'] }, id: 'both' },
            ],
          },
        },
      },
      {
        what: 'a ray refracting into glass, the construction refusing a wrong picture',
        scene: {
          sketch: {
            points: {
              P: [-2, 0],
              Q: [2, 0],
              S: [0, 0],
              I: [-1.5, 1.5],
              N: { perp: ['S', 'Q', 1] },
              T: { refract: ['I', 'S', 'N', 1, 1.5, 1.5] },
            },
            draw: [
              { line: ['P', 'Q'], id: 'surface' },
              { line: ['N', 'S'], dashed: 1, id: 'normal' },
              { arrow: ['I', 'S'], id: 'in' },
              { arrow: ['S', 'T'], id: 'bent' },
            ],
            assert: [{ perp: ['S', 'N', 'P', 'Q'] }],
          },
        },
      },
      {
        what: 'a disc and the axis through its centre, square to the page (the mark sits on the centre)',
        scene: {
          sketch: {
            points: { C: [0, 0], R: { polar: ['C', 2, 30] } },
            draw: [
              { circle: ['C', 2], id: 'disc' },
              { line: ['C', 'R'], id: 'rad', label: 'R' },
              { outof: 'C', id: 'axis', label: 'z' },
            ],
          },
        },
      },
      {
        what: 'a ring carbon with one methyl up (solid wedge, towards you) and one down (hashed wedge, away), and a mirror line',
        scene: {
          sketch: {
            points: {
              C1: [0, 1],
              C2: [0.87, 0.5],
              C3: [0.87, -0.5],
              C4: [0, -1],
              C5: [-0.87, -0.5],
              C6: [-0.87, 0.5],
              U: [-0.6, 1.8],
              D: [0.6, 1.8],
              tU: [-0.8, 2.2],
              tD: [0.8, 2.2],
            },
            draw: [
              { poly: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'], closed: 1, id: 'ring' },
              { wedge: ['C1', 'U'], group: 'up' },
              { text: ['tU', 'CH_3'], group: 'up' },
              { hashed: ['C1', 'D'], group: 'down' },
              { text: ['tD', 'CH_3'], group: 'down' },
              { line: ['C1', 'C4'], dashed: 1, id: 'mirror', tone: 'teal' },
            ],
          },
        },
      },
      {
        what: 'your own part, used by name; its ports are points',
        scene: {
          parts: {
            rod: {
              ports: ['L', 'R'],
              licence: 'own',
              sketch: {
                points: { L: [-1, 0], R: [1, 0], t: [-1, 0.2], u: [1, 0.2], v: [1, -0.2], w: [-1, -0.2] },
                draw: [{ poly: ['t', 'u', 'v', 'w'], closed: 1 }],
              },
            },
          },
          sketch: {
            points: { O: [0, 0], X: [3, 1] },
            draw: [
              { use: 'rod', at: 'O', id: 'r' },
              { arrow: ['r.R', 'X'], id: 'pull', label: 'F' },
            ],
          },
        },
      },
    ];
    function vocabulary(opts) {
      opts = opts || {};
      var presets = opts.presets || LOADED_PRESETS || {},
        L = [];
      var keys = function (sec, skip) {
        return Object.keys(SCHEMA[sec])
          .filter(function (k) {
            return !skip || skip.indexOf(k) < 0;
          })
          .map(function (k) {
            return '`' + k + '`: ' + SCHEMA[sec][k];
          })
          .join('; ');
      };
      var parts = Object.keys(CATALOGUE || {}),
        spans = parts.filter(function (n) {
          var d = partOf(n);
          return d && d.span;
        });
      L.push(
        'One family per scene: objects and forces, a graph, a circuit, optics, geometry, energy levels, a table, a sign line, a flow, or a sketch. Anything not listed here is refused, and a refused scene draws nothing.',
      );
      L.push(
        "A part's name is its `id`, else its `label`. Sizes are in units (1 unit is about a block's width). Tones: " +
          TONES.join(', ') +
          '.',
      );
      L.push('');
      L.push('**Objects and forces** `{objects, links, vectors, paths, dims, angles}`');
      L.push('- `objects: [{...}]`: ' + keys('object'));
      L.push(
        '- kinds: ' +
          Object.keys(KINDS).join(', ') +
          (Object.keys(presets).length ? '; ready parts: ' + Object.keys(presets).join(', ') : '') +
          (parts.length ? '; catalogue parts: ' + parts.join(', ') : '') +
          '; or an everyday thing whose exact name is an icon (`bicycle`, `rocket`). Anything else: draw it with a sketch, or in `parts`.',
      );
      L.push(
        '- `place`, one relation only (the first object needs none, and no two things go in the same spot): ' +
          keys('place'),
      );
      L.push(
        '- Points: `"<id>"` (its centre), or `"<id>.top"` and also ' +
          ANCHORS.filter(function (a) {
            return a !== 'center' && a !== 'top';
          }).join(', ') +
          '; a ready part\'s piece: `"lift.person"`; a part\'s port: `"d.a"`.',
      );
      L.push('- `links: [{...}]`: ' + keys('link'));
      L.push('- `vectors: [{...}]`: ' + keys('vector'));
      L.push('- `paths: [{...}]`: ' + keys('path'));
      L.push('- `dims: [{...}]`: ' + keys('dim'));
      L.push('- `angles: [{...}]`: ' + keys('angle'));
      L.push('');
      L.push('**Graph** `{graph: {...}}`: ' + keys('graph'));
      L.push('- each of `curves`: ' + keys('curve'));
      L.push('- each of `points`: ' + keys('gpoint'));
      L.push(
        '- a formula uses x, + - * / ^ ( ), ' +
          LC.exprNames()
            .filter(function (n) {
              return n !== 'x';
            })
            .join(' ') +
          '. Parts: `axes`, and each curve, point and shade by its `id`, else its label.',
      );
      if (SCHEMA.asymptote) {
        L.push('- each of `asymptotes`: ' + keys('asymptote'));
        L.push('- each of `pieces` on a curve: ' + keys('piece'));
        L.push('- each of `shade`: ' + keys('gshade'));
      }
      L.push('');
      L.push('**Circuit** `{circuit: {path: [{...}]}}`, a pen walking the circuit: ' + keys('step'));
      L.push('- `el`: ' + spans.join(', ') + ', wire.');
      L.push('');
      L.push(
        '**Optics** `{optics: {...}}`: ' +
          keys('optics') +
          '. The image and the rays come from the formula. Parts: `axis`, `element`, `object`, `image`, `marks` (F, 2F), `rays`.',
      );
      L.push('');
      L.push('**Geometry** `{geometry: {...}}`: ' + keys('geometry'));
      L.push(
        '- each of `circles`: ' +
          keys('gcircle') +
          '. Each of `angles`: ' +
          keys('gangle') +
          '. Each of `labels`: ' +
          keys('glabel') +
          '. Parts: the points, the segments (`"AB"`), the circles, the angles.',
      );
      L.push('');
      L.push(
        '**Table** `{table: {...}}`: ' +
          keys('table') +
          '. For what has the shape of a table: amounts at different moments (t = 0 / t / ∞), two cases side by side.',
      );
      L.push(
        '- each of `rows`: ' +
          keys('row') +
          '. Parts: each row (its `id`, else row1, row2 …), "head", "grid": show a row on the words that fill it. With `by: "col"` the parts are the columns instead (`cols`, else col1, col2 …, each with its head) and "grid". A part\'s own `id` can\'t be one of these made-up names. It is set smaller to fit its box, both ways, and refused if it would be smaller than readable: fewer, shorter cells.',
      );
      L.push(
        '**Sign line** `{signline: {...}}`: ' +
          keys('signline') +
          '. Where a quantity is positive or negative (a derivative, a factor, an inequality), in order, not to scale.',
      );
      L.push(
        '- each of `points`: ' +
          keys('spoint') +
          '. Parts: "line", each point (its `id`, else p1 …), each interval s1, s2 … (its sign and note): show them one at a time as he says them. A point\'s own `id` can\'t be one of these made-up names.',
      );
      L.push(
        '**Flow** `{flow: {...}}`: ' +
          keys('flow') +
          '. Boxes joined by labelled arrows, in order: a probability tree (chances on the arrows), the tests of a salt analysis (reagent on the arrow, what is seen in the next box), a reaction route A → B → C (reagents over the arrows), the cases a step splits into. Never a cycle.',
      );
      L.push(
        '- each of `nodes`: ' +
          keys('fnode') +
          '. Each of `edges`: ' +
          keys('fedge') +
          '. Parts: each box (its `id`) and each arrow (its `id`, else e1, e2 …): show them one at a time as he says them. Set smaller to fit its box, refused below readable: shorter boxes, or split it.',
      );
      L.push('**Energy levels** `{levels: {...}}`: ' + keys('levels'));
      L.push(
        '- each of `levels`: ' +
          keys('level') +
          '. Each of `transitions`: ' +
          keys('transition') +
          '. Parts: `"n=2"` …, the transitions.',
      );
      L.push('');
      L.push(
        '**Sketch** `{sketch: {points, draw, assert}}`: for a picture no family above knows. Name points by how they are built, then draw between them. y points up. The whole thing is scaled to fit.',
      );
      L.push(
        '- `points`, each `[x, y]` or one of: ' +
          keys('sketchPoint') +
          ". Order doesn't matter; a point that depends on itself is refused. Inside a construction (and anywhere a draw entry takes a point) each point is a NAME from `points` or `[x, y]`, never a construction written inline: `{offset: [{mid: [A, B]}, 0, 1]}` is refused; name the middle first (`M: {mid: [A, B]}`) and use `M`.",
      );
      L.push('- `draw`, a list; each entry has exactly one of these, plus optional ' + keys('sketchCommon') + ':');
      SKETCH_TYPES.forEach(function (t) {
        L.push('  - `' + t + '`: ' + SCHEMA.sketchDraw[t]);
      });
      L.push(
        '- `assert`, a list: what must be true of the construction; if one fails nothing is drawn. Use them for what the picture claims: ' +
          keys('sketchAssert') +
          '.',
      );
      L.push('- At most ' + SKETCH_LIMIT + ' strokes.');
      L.push('');
      L.push(
        '**Your own parts** `parts: {"<name>": {...}}` beside any family: ' +
          keys('part') +
          '. Use one by name: as an object `kind`, in a sketch with `use`, or in a circuit as `el` if it has a `span`. A part already in the catalogue or the ready parts is always used by name, never redrawn.',
      );
      if (SCHEMA.panel) {
        L.push('');
        L.push(
          '**Two pictures side by side** `{panels: [{id, scene}, ...], dir}`: ' +
            keys('panel') +
            '. A part inside is named `<panel id>.<part>`.',
        );
        L.push('**On top of a graph** `{graph: {...}, overlay: [...]}`: ' + keys('overlay') + '.');
      }
      L.push('');
      L.push('Examples:');
      EXAMPLES.forEach(function (x) {
        L.push('- ' + x.what + ': `' + JSON.stringify(x.scene) + '`');
      });
      return L.join('\n');
    }

    // ---------- the whole thing ----------
    // layout(scene, {box: [x, y, w, h], presets}) → {items (inside the box, 0,0 = its top-left), problems}
    // Never throws, and always returns `els`: the player reads `laid.els` while a lesson is running, and an exception
    // there used to leave `_laid` unset, so every later line retried the same crash. A scene that can't be drawn comes
    // back `failed: true` with no items (the player draws nothing), and `crash: true` when the engine itself broke rather
    // than the scene being wrong (the tests fail on that one).
    function failedResult(errors, extra) {
      return Object.assign(
        {
          items: [],
          els: [],
          problems: errors.map(function (e) {
            return e.msg;
          }),
          notes: [],
          warnings: [],
          broken: [],
          errors: errors,
          failed: true,
        },
        extra || {},
      );
    }
    // A layout is a pure function of its scene (R23, 2026-11-17): the numbers that tag a direction mark (PAGE_N) or a stereo bond
    // (WEDGE_N) count from 0 at each OUTERMOST layout, so the same scene gives the same items on a second run. They used to
    // be module counters that never went back, so a second run of Q79 or Q81 carried other tags. layout() is re-entered (layoutHands,
    // panels), and an inner call must keep counting, or two marks in one picture could share a number.
    var LAYOUT_DEPTH = 0;
    function layout(scene, opts) {
      opts = opts || {};
      METRICS = opts.metrics || DEFAULT_METRICS;
      if (LAYOUT_DEPTH === 0) {
        PAGE_N = 0;
        WEDGE_N = 0;
      }
      LAYOUT_DEPTH++;
      try {
        return layoutIn(scene, opts);
      } catch (e) {
        return failedResult([{ at: 'scene', code: 'crash', msg: 'engine crashed: ' + String((e && e.message) || e) }], {
          crash: true,
        });
      } finally {
        LAYOUT_DEPTH--;
        METRICS = DEFAULT_METRICS;
      }
    }
    function compileFamily(scene, opts) {
      var presets = opts.presets || {},
        room = opts.box ? { w: opts.box[2] - 60, h: opts.box[3] - 60 } : null; // the box a table or sign line may take (its margins kept)
      if (scene.sketch != null && scene.graph == null)
        return compileSketch(scene.sketch, { inline: scene.parts, presets: presets });
      if (scene.graph != null && scene.overlay != null) return applyOverlay(compileGraph(scene.graph), scene, opts);
      return scene.graph
        ? compileGraph(scene.graph)
        : scene.circuit
          ? compileCircuit(scene.circuit, scene.parts)
          : scene.optics
            ? compileOptics(scene.optics)
            : scene.geometry
              ? compileGeometry(scene.geometry)
              : scene.levels
                ? compileLevels(scene.levels)
                : scene.table
                  ? compileTable(scene.table, room)
                  : scene.signline
                    ? compileSignline(scene.signline, room)
                    : scene.flow
                      ? compileFlow(scene.flow, room)
                      : compileScene(scene, presets, opts.icons);
    }
    // `v: 2` is stamped by the compiler on every scene it writes from now on. A stamped scene that breaks a rule draws
    // nothing. Scenes without it (every published lesson, whose approvals hash their files) draw exactly as before, and
    // what the gate thinks of them is only a warning: hand case zxqwv still draws its box.
    // Two pictures side by side: each is laid out alone in its own part of the box, then moved there. A panel that can't be
    // drawn vanishes alone and says so in `errors` (`partial`); the validator still stops such a lesson before approval.
    function panelBoxes(scene, opts) {
      var ps = scene.panels,
        bx = opts.box || [0, 0, 470, 520],
        col = scene.dir === 'column',
        n = Math.max(ps.length, 1);
      return ps.map(function (p, i) {
        return {
          w: col ? bx[2] : bx[2] / n,
          h: col ? bx[3] / n : bx[3],
          dx: col ? 0 : (i * bx[2]) / n,
          dy: col ? (i * bx[3]) / n : 0,
        };
      });
    }
    function panelScene(scene, p) {
      var sub = Object.assign({}, p.scene);
      if (scene.v === 2) sub.v = 2;
      if (scene.parts) sub.parts = Object.assign({}, scene.parts, sub.parts || {});
      if (scene.icons) sub.icons = Object.assign({}, scene.icons, sub.icons || {});
      return sub;
    }
    function layoutPanels(scene, opts) {
      var sch = checkSchema(scene, opts);
      if (sch.errors.length) return failedResult(sch.errors, { warnings: sch.warnings });
      var items = [],
        els = [],
        problems = [],
        notes = [],
        errors = [],
        warnings = sch.warnings.slice(),
        broken = [],
        boxes = panelBoxes(scene, opts),
        drew = 0;
      var given = opts.frame && opts.frame.panels,
        frames = [],
        moved = false; // each panel has its own frame (layoutHands)
      scene.panels.forEach(function (p, i) {
        var b = boxes[i],
          r = layoutIn(
            panelScene(scene, p),
            Object.assign({}, opts, { box: [0, 0, b.w, b.h], frame: given ? given[i] || undefined : undefined }),
          );
        frames.push(r.frame || null);
        moved = moved || !!r.moved;
        if (r.crash) throw new Error(r.problems.join('; '));
        r.errors.forEach(function (e) {
          errors.push({ at: 'panels[' + i + '].' + e.at, code: e.code, msg: 'panel ' + p.id + ': ' + e.msg });
        });
        warnings = warnings.concat(r.warnings || []);
        notes = notes.concat(r.notes || []);
        broken = broken.concat(r.broken || []);
        if (r.failed) return;
        drew++;
        problems = problems.concat(r.problems);
        r.items.forEach(function (it) {
          var c = move(it, [b.dx, b.dy]);
          ['el', 'role', 'obj'].forEach(function (k) {
            if (it[k] !== undefined) c[k] = it[k];
          });
          c.el = p.id + '.' + it.el;
          items.push(c);
        });
        r.els.forEach(function (n) {
          els.push(p.id + '.' + n);
        });
      });
      if (!drew)
        return failedResult(
          errors.length ? errors : [{ at: 'panels', code: 'empty', msg: 'panels: nothing to draw' }],
          { warnings: warnings },
        );
      return {
        items: items,
        els: els,
        problems: problems.concat(
          errors.map(function (e) {
            return e.msg;
          }),
        ),
        notes: notes,
        warnings: warnings,
        broken: broken,
        errors: errors,
        failed: false,
        partial: errors.length > 0,
        frame: { panels: frames },
        moved: moved,
      };
    }
    // What no font can write would come out as "?" on the board: refuse it, whatever a plain renderer shows
    function unwritable(r, opts) {
      var M = opts.metrics || METRICS || DEFAULT_METRICS,
        out = [];
      if (!M || !M.glyphs) return out;
      (r.items || []).concat(r.labels || []).forEach(function (it) {
        if (!it || typeof it.t !== 'string') return;
        var gone = LC.missingGlyphs(it.t, M);
        if (gone.length)
          out.push({
            at: 'scene',
            code: 'no-glyph',
            msg: 'label "' + it.t + '": no board font has ' + gone.join(' ') + '; write it another way or as $maths$',
          });
      });
      return out;
    }
    function layoutIn(scene, opts) {
      if (isObj(scene) && scene.abstained)
        return failedResult([
          {
            at: 'scene',
            code: 'abstained',
            msg: 'scene: a review could not pass this picture, so it is not drawn: ' + (scene.abstained.why || ''),
          },
        ]);
      if (isObj(scene) && scene.panels != null) return layoutPanels(scene, opts);
      var r,
        stamped = isObj(scene) && scene.v === 2,
        sch = checkSchema(scene, opts);
      if (stamped && sch.errors.length) return failedResult(sch.errors, { warnings: sch.warnings });
      var warnings = sch.errors
        .map(function (e) {
          return e.msg;
        })
        .concat(sch.warnings);
      try {
        r = compileFamily(scene, opts);
      } catch (e) {
        return failedResult([{ at: 'scene', code: 'compile', msg: String(e.message) }], { warnings: warnings });
      }
      if ((r.errors || []).length) return failedResult(r.errors, { warnings: warnings.concat(r.notes || []) });
      var noPen = stamped ? unwritable(r, opts) : [];
      if (noPen.length) return failedResult(noPen, { warnings: warnings });
      if (stamped && (r.problems || []).length)
        return failedResult(
          r.problems.map(function (p) {
            return { at: 'scene', code: 'compile', msg: p };
          }),
          { warnings: warnings },
        );
      if (!r.items.length)
        return failedResult([{ at: 'scene', code: 'empty', msg: 'scene: nothing to draw' }], { warnings: warnings });
      // what compiling found in an old scene (a vector on nothing, a missing node): it still draws, the validator errors
      var broken = (r.problems || []).filter(function (p) {
        return p.indexOf(UNKNOWN_KIND) !== 0;
      });
      if (opts.frame && opts.frame.k) return framed(r, opts, warnings, broken); // his hand's helpers, in the picture's own frame (layoutHands)
      var bx = opts.box || [0, 0, 470, 520],
        W = bx[2],
        H = bx[3],
        M = 20;
      // fit: only the geometry shrinks (text keeps its size), leaving room for the labels' preferred spots;
      // solve in final pixels; if something still won't fit inside the frame, shrink a little and solve again
      var gb = null;
      r.items.forEach(function (it) {
        gb = union(gb, itemBox(it));
      });
      var lb = gb;
      r.labels.forEach(function (L) {
        var p = preferred(L);
        lb = union(lb, box(p.c[0] - p.w / 2, p.c[1] - p.h / 2, p.w, p.h));
      });
      var fitK = function (B) {
        return Math.max(
          0.2,
          Math.min(1.6, (W - 2 * M - (B.w - gb.w)) / Math.max(gb.w, 1), (H - 2 * M - (B.h - gb.h)) / Math.max(gb.h, 1)),
        );
      };
      var labelBox = function (skip) {
        var b = gb;
        r.labels.forEach(function (L) {
          var p = preferred(L);
          if (!skip || !skip(p)) b = union(b, box(p.c[0] - p.w / 2, p.c[1] - p.h / 2, p.w, p.h));
        });
        return b;
      };
      // Text keeps its size while geometry scales, so one long label beside the drawing used to take its room from the drawing, down
      // to a blob. Short labels keep the room they need, as ever; against a long one the drawing keeps a share of the size it
      // would have without it. First the long labels that cost it wrap onto two or three lines; whatever still sticks out is the
      // solver's job (the frame costs far more than anything else, so the label moves inside it).
      var room = W - 2 * M,
        isLong = function (p) {
          return p.w > room * LONG;
        },
        minK = fitK(labelBox(isLong)) * KEEP,
        k = fitK(lb),
        res = null;
      if (k < minK) {
        r.labels
          .slice()
          .sort(function (a, b) {
            return textW(b.t, b.size || TEXT) - textW(a.t, a.size || TEXT);
          })
          .forEach(function (L) {
            if (fitK(lb) >= minK || !isLong(preferred(L))) return;
            var ls = wrapLines(L.t, L.size || TEXT, room);
            if (ls) {
              L.lines = ls;
              lb = labelBox();
            }
          });
        k = Math.max(minK, fitK(lb));
      }
      var best = null,
        stale = 0;
      for (var attempt = 0; attempt < 6; attempt++) {
        var placed = placedAt(r, k),
          items = placed.items,
          labs = placed.labs,
          groups = placed.groups,
          orders = placed.orders;
        var b0 = null;
        items.forEach(function (it) {
          b0 = union(b0, itemBox(it));
        });
        labs.forEach(function (L) {
          var p = preferred(L);
          b0 = union(b0, box(p.c[0] - p.w / 2, p.c[1] - p.h / 2, p.w, p.h));
        });
        var shift = [M - b0.x + Math.max(0, (W - 2 * M - b0.w) / 2), M - b0.y + Math.max(0, (H - 2 * M - b0.h) / 2)];
        res = solve(
          items,
          labs,
          groups,
          orders,
          box(-shift[0] + 2, -shift[1] + 2, W - 4, H - 4),
          r.related,
          r.replaced,
        );
        res.items = res.items.map(function (it) {
          return move(it, shift);
        });
        // the centring above used the labels' preferred spots; after solving they may sit elsewhere. If the whole
        // picture fits the frame but hangs off one side, slide it in (nothing else moves relative to anything)
        var all = null,
          dx = 0,
          dy = 0;
        res.items.forEach(function (it) {
          var b = it.type === 'text' ? textBox(it) : itemBox(it);
          if (b) all = union(all, b);
        });
        if (all && all.w <= W - 4 && all.h <= H - 4) {
          dx = all.x < 2 ? 2 - all.x : all.x + all.w > W - 2 ? W - 2 - (all.x + all.w) : 0;
          dy = all.y < 2 ? 2 - all.y : all.y + all.h > H - 2 ? H - 2 - (all.y + all.h) : 0;
          if (dx || dy)
            res.items = res.items.map(function (it) {
              return move(it, [dx, dy]);
            });
        }
        res.frame = { k: k, t: [shift[0] + dx, shift[1] + dy] }; // scene units → the box's pixels: p·k + t (what layoutHands draws helpers in)
        // a line or arrow past the frame is cut off on the board just like a label: report it, so the fit shrinks and
        // tries again (found by fuzz.js 2026-10-24: an incline cut off at the edge, a weight arrow past the bottom)
        var spill = res.items.filter(function (it) {
          if (it.type === 'text') return false;
          var b = itemBox(it);
          return b && (b.x < -4 || b.y < -4 || b.x + b.w > W + 4 || b.y + b.h > H + 4);
        });
        if (spill.length) res.problems.push('a ' + (spill[0].role || spill[0].type) + ' is outside the frame');
        // A label with no room except across a stroke, or far from its thing (Q38's "a (down)": the lift filled the box, leaving no side
        // for it), needs the same answer as one outside the frame: a smaller drawing, because the text keeps its size. Keep the largest picture with the fewest such clashes.
        var outside = res.problems.some(function (p) {
            return /outside the frame/.test(p);
          }),
          clashes =
            res.far +
            res.problems.filter(function (p) {
              return /^label .* (crosses|strays)|^crowded:/.test(p);
            }).length +
            touchingLabels(res.items).length; // a label within TOUCH px of a stroke reads as part of it: a smaller drawing may give it room
        if (!outside && (!best || clashes < best.clashes)) {
          best = { res: res, clashes: clashes };
          stale = 0;
        } else if (best) stale++;
        if (!outside && !clashes) break;
        if (
          stale >= 2 &&
          clashes ===
            res.problems.filter(function (p) {
              return /^crowded:/.test(p);
            }).length
        )
          break; // R35: only `crowded:` left and two shrinks in a row gave no fewer: the drawing is too crowded for its box and stays so (each try is a full solve); any other clash keeps trying as before
        if (!spill.length && k * 0.88 < minK) break; // only a label is left: more shrinking costs the drawing and can't help a label wider than the frame
        k *= 0.88;
      }
      if (best) res = best.res;
      var els = []; // the scene's parts, in drawing order (what a lesson can `show`)
      res.items.forEach(function (it) {
        if (it.el != null && els.indexOf(it.el) < 0) els.push(it.el);
      });
      // errors with failed: false = findings the validator refuses while the picture still draws (stereo-as-dash: a published board drew its bonds that way)
      return {
        items: res.items,
        els: els,
        problems: (r.problems || []).concat(res.problems),
        notes: r.notes || [],
        facts: r.facts,
        warnings: warnings,
        broken: broken,
        errors: (r.lints || []).slice(),
        failed: false,
        frame: res.frame ? { k: res.frame.k, t: res.frame.t, geo: unitGeo(r.items) } : null,
      };
    }

    // ---------- his hand's helpers in the picture's frame (ADR 0046, 2026-11-12) ----------
    // A helper only his hand draws (a normal, an angle, a sketch of another case at the side) is laid out in the frame the picture was
    // laid out in: the same scale and the same offset, so a scene point lands on the same board pixel with or without it. Laid out
    // TOGETHER with the picture, a helper changed the fit (its labels and its clashes counted, its points widened the extent), so the
    // picture's frame moved and the validator had to refuse the helper: the writer could not find what to change, and the error survived
    // three repairs (Q78, Q79 rehearsals, 2026-11-12). Now nothing a helper is can change the picture; how far it reaches is a separate,
    // plain question (tools/rules/validator.json hand_helpers).
    // Each compiled item's type and points, in the compile's own units (before the fit). A family normalises a scene to its own extent
    // (a sketch maps its points' bounding box to a fixed size), so a helper that widens the extent compiles the picture's parts at another
    // scale and offset: the same shapes, by a similarity. `framed` finds that similarity from the picture's parts and checks it is one.
    function unitGeo(items) {
      return (items || []).map(function (it) {
        var p = [];
        ['from', 'to', 'c', 'at'].forEach(function (k) {
          if (Array.isArray(it[k])) p.push(it[k]);
        });
        (it.pts || []).forEach(function (q) {
          p.push(q);
        });
        if (it.type === 'rect') p.push([it.x, it.y], [it.x + it.w, it.y + it.h]);
        return { t: it.type, p: p, q: it.d ? pathPoints(it.d) : [] }; // q: a path's points, written to a tenth of a unit
      });
    }
    // The similarity u → a·u + b taking the whole scene's compiled units to the picture's: fitted on the picture's own items (the whole
    // scene's items that are not helpers, in order) on their exact points, and kept only if every point lands where the picture has it
    // (a path's points within the tenth of a unit they are written to).
    // null when the items do not correspond (compiling with the helpers changed what the picture is) or no similarity maps them.
    function unitMap(items, geo, drop) {
      var mine = items.filter(function (it) {
          return !drop[it.el];
        }),
        P = [],
        Q = [],
        P2 = [],
        Q2 = [];
      if (mine.length !== geo.length) return null;
      var now = unitGeo(mine);
      for (var i = 0; i < now.length; i++) {
        if (now[i].t !== geo[i].t || now[i].p.length !== geo[i].p.length || now[i].q.length !== (geo[i].q || []).length)
          return null;
        now[i].p.forEach(function (q, j) {
          P.push(q);
          Q.push(geo[i].p[j]);
        });
        now[i].q.forEach(function (q, j) {
          P2.push(q);
          Q2.push(geo[i].q[j]);
        });
      }
      if (P.length < 2) {
        P = P.concat(P2);
        Q = Q.concat(Q2);
      } // only paths: fitted on their rounded points
      if (!P.length) return { a: 1, b: [0, 0] };
      var mean = function (L) {
        var m = [0, 0];
        L.forEach(function (q) {
          m[0] += q[0] / L.length;
          m[1] += q[1] / L.length;
        });
        return m;
      };
      var pm = mean(P),
        qm = mean(Q),
        num = 0,
        den = 0,
        span = 0;
      P.forEach(function (q, j) {
        var d = sub(q, pm),
          e = sub(Q[j], qm);
        num += d[0] * e[0] + d[1] * e[1];
        den += d[0] * d[0] + d[1] * d[1];
        span = Math.max(span, len(e));
      });
      var a = den > 1e-12 ? num / den : 1,
        b = sub(qm, mul(pm, a)),
        tol = Math.max(1e-6, 1e-6 * span);
      var off = function (L, M, tl) {
        for (var j = 0; j < L.length; j++) {
          var w = add(mul(L[j], a), b);
          if (Math.abs(w[0] - M[j][0]) > tl || Math.abs(w[1] - M[j][1]) > tl) return true;
        }
        return false;
      };
      if (off(P, Q, tol) || off(P2, Q2, Math.max(0.15, tol))) return null; // a path's points within its rounding (0.05 a side, scaled)
      return a > 0 ? { a: a, b: b } : null;
    }
    // the compiled scene taken through that similarity: items, labels, groups and orders, as if compiled in the picture's units. A
    // point's dot and every text keep their own size, as they do at any scale.
    function remapUnits(r, m) {
      if (m.a === 1 && !m.b[0] && !m.b[1]) return r;
      var a = m.a,
        b = m.b,
        T = function (q) {
          return add(mul(q, a), b);
        };
      var items = r.items.map(function (it) {
        var o = LC.placeItem(it, b, a, 0);
        if (it.size != null) o.size = it.size;
        else delete o.size;
        if (it.role === 'point' && it.r != null) o.r = it.r;
        return o;
      });
      var labels = r.labels.map(function (L) {
        var o = Object.assign({}, L);
        if (o.anchor) o.anchor = T(o.anchor);
        if (o.seg) o.seg = o.seg.map(T);
        if (o.tip) o.tip = T(o.tip);
        if (o.near) o.near = box(o.near.x * a + b[0], o.near.y * a + b[1], o.near.w * a, o.near.h * a);
        return o;
      });
      return Object.assign({}, r, {
        items: items,
        labels: labels,
        groups: (r.groups || []).map(function (g) {
          return Object.assign({}, g, { lo: g.lo * a, hi: g.hi * a });
        }),
        orders: (r.orders || []).map(function (o) {
          return Object.assign({}, o, {
            y: o.y.map(function (v) {
              return v * a + b[1];
            }),
          });
        }),
      });
    }
    // the compiled scene placed at a scale k (from the origin): its items, labels, groups and orders, as the fit loop places them
    function placedAt(r, k) {
      var S = function (p) {
        return mul(p, k);
      };
      var items = r.items.map(function (it) {
        var o = LC.placeItem(it, [0, 0], k, 0);
        if (o.type === 'text') o.size = it.size || TEXT;
        o.g = it.g;
        o.pg = it.pg;
        return o;
      });
      var labs = r.labels.map(function (L) {
        var o = Object.assign({}, L);
        if (o.anchor) o.anchor = S(o.anchor);
        if (o.seg) o.seg = o.seg.map(S);
        if (o.tip) o.tip = S(o.tip);
        if (o.near) o.near = box(o.near.x * k, o.near.y * k, o.near.w * k, o.near.h * k);
        return o;
      });
      readable(items, labs);
      return {
        items: items,
        labs: labs,
        groups: (r.groups || []).map(function (g) {
          return Object.assign({}, g, { lo: g.lo * k, hi: g.hi * k });
        }),
        orders: (r.orders || []).map(function (o) {
          return Object.assign({}, o, {
            y: o.y.map(function (v) {
              return v * k;
            }),
          });
        }),
      };
    }
    // The whole scene (picture + helpers) in a frame given (opts.frame = the picture's own `frame`, with `drop`: the helpers' names):
    // its units brought to the picture's (unitMap), then no fit, no centring, no shrinking: the picture's scale k and offset t. Labels are
    // solved in the picture's box widened to take in everything drawn, so a helper's label stays beside a helper past the box.
    // `moved`: true when the picture's own parts can't be found in the whole scene by one similarity (the frame is then not theirs).
    function framed(r, opts, warnings, broken) {
      var F = opts.frame,
        k = F.k,
        t = F.t,
        bx = opts.box || [0, 0, 470, 520],
        W = bx[2],
        H = bx[3],
        M = 20;
      var m = F.geo ? unitMap(r.items, F.geo, F.drop || {}) : { a: 1, b: [0, 0] };
      if (!m)
        return Object.assign(
          failedResult(
            [
              {
                at: 'scene',
                code: 'helpers-move',
                msg: "scene: with the helpers, the picture's own parts compile to other shapes",
              },
            ],
            { warnings: warnings },
          ),
          { moved: true },
        );
      var p = placedAt(remapUnits(r, m), k),
        ext = null;
      p.items.forEach(function (it) {
        ext = union(ext, itemBox(it));
      });
      p.labs.forEach(function (L) {
        var q = preferred(L);
        ext = union(ext, box(q.c[0] - q.w / 2, q.c[1] - q.h / 2, q.w, q.h));
      });
      var pic = box(-t[0] + 2, -t[1] + 2, W - 4, H - 4),
        res = solve(p.items, p.labs, p.groups, p.orders, ext ? union(pic, grow(ext, M)) : pic, r.related, r.replaced);
      res.items = res.items.map(function (it) {
        return move(it, t);
      });
      var els = [];
      res.items.forEach(function (it) {
        if (it.el != null && els.indexOf(it.el) < 0) els.push(it.el);
      });
      return {
        items: res.items,
        els: els,
        problems: (r.problems || []).concat(res.problems),
        notes: r.notes || [],
        facts: r.facts,
        warnings: warnings,
        broken: broken,
        errors: (r.lints || []).slice(),
        failed: false,
        frame: { k: k, t: t },
        moved: false,
        units: m,
      };
    }
    // The picture and his hand's helpers, the one way the player and the validator lay them out (drop: the helper part names,
    // LC.handSketchParts). picture: the scene without the helpers, fitted to its box as ever (the helpers never touch it). hands: the
    // whole scene in the picture's frame, for the helpers' items (null when it can't be: the picture or the whole scene can't be drawn,
    // or compiling with the helpers moved a part of the picture). full: that layout whatever it came to (its errors are the helpers').
    // reach: the helpers' own ink and labels, in the box's pixels (0, 0 = its top-left), so a reader can say how far past the box they go.
    function withDrop(f, drop) {
      // a frame (or each panel's) told which parts are the helpers
      if (!f) return f;
      if (f.panels)
        return {
          panels: f.panels.map(function (x) {
            return withDrop(x, drop);
          }),
        };
      return Object.assign({}, f, { drop: drop });
    }
    // A sketch's direction marks (⊙ ⊗, `outof`/`into` or built by hand), by part name: [{el, way, at}]. Every sketch of the scene (panels, overlays).
    function directionParts(scene) {
      var out = [];
      (function walk(s) {
        if (!isObj(s)) return;
        if (isObj(s.sketch)) {
          try {
            (sketchPrims(s.sketch, { inline: s.parts, presets: LOADED_PRESETS || {} }).marks || []).forEach(
              function (m) {
                out.push({ el: m.el, way: m.way, at: m.at, hand: !!m.hand });
              },
            );
          } catch (e) {}
        }
        (s.overlay || []).forEach(walk);
        (s.panels || []).forEach(function (p) {
          if (isObj(p)) walk(p.scene);
        });
      })(scene);
      return out;
    }
    // R25 wiring (2026-11-17): the lesson's `draws[..].replaces` says a later part takes an earlier one's place; the sketch entry key `replaces`
    // (SKETCH_COMMON) tells the solver the same, so the new label owes no room to the old one. This copies the scene and sets that key on
    // each sketch entry a draws part shows (`show: [id]`), when its `replaces` names another entry's id, or a draws `id` that shows one part.
    // The player and the validator both call it before laying out, so they agree. No `replaces` anywhere: the scene itself comes back.
    function withReplaces(scene, draws) {
      var shows = {},
        map = {},
        any = false;
      Object.keys(draws || {}).forEach(function (k) {
        (draws[k] || []).forEach(function (p) {
          if (p && p.id != null && p.show && p.show.length === 1) shows[p.id] = p.show[0];
        });
      });
      Object.keys(draws || {}).forEach(function (k) {
        (draws[k] || []).forEach(function (p) {
          if (!p || p.replaces == null || !Array.isArray(p.show) || p.show.length !== 1) return;
          map[p.show[0]] = has(shows, p.replaces) ? shows[p.replaces] : String(p.replaces);
          any = true;
        });
      });
      if (!any || !isObj(scene)) return scene;
      var hit = false;
      function walk(x) {
        if (Array.isArray(x)) return x.map(walk);
        if (!isObj(x)) return x;
        var o = {};
        Object.keys(x).forEach(function (k) {
          o[k] = walk(x[k]);
        });
        if (x.id != null && has(map, String(x.id)) && o.replaces == null) {
          o.replaces = map[String(x.id)];
          hit = true;
        }
        return o;
      }
      var out = walk(scene);
      return hit ? out : scene;
    }
    // The other direction (2026-11-21, Q121 qis1: NH_2 stayed drawn under NH_3^+): a sketch ENTRY's `replaces` told only the solver, and the player hides
    // a part only for a `draws` part's own `replaces`, so a writer who put the key on the entry saw both drawn. This returns a copy of the draws in which
    // each draws part that shows an entry with `replaces` (and has no `replaces` of its own) gets it, naming the replaced entry's scene part (its `group`,
    // else its `id`), which the player resolves as a drawn part. Only when exactly one replaced part follows from what it shows (two would be two hides:
    // left as it is). No sketch entry with `replaces`: the draws themselves come back, unchanged. Not wired into the player by this change.
    function drawsReplaces(scene, draws) {
      var want = {},
        partOfId = {},
        any = false;
      (function walk(x) {
        if (Array.isArray(x)) {
          x.forEach(walk);
          return;
        }
        if (!isObj(x)) return;
        if (isObj(x.sketch) && Array.isArray(x.sketch.draw))
          x.sketch.draw.forEach(function (e) {
            if (!isObj(e) || e.id == null) return;
            var el = e.group != null ? String(e.group) : String(e.id);
            partOfId[String(e.id)] = el;
            if (e.replaces != null) {
              want[el] = String(e.replaces);
              any = true;
            }
          });
        Object.keys(x).forEach(function (k) {
          walk(x[k]);
        });
      })(scene);
      if (!any || !isObj(draws)) return draws;
      var out = {},
        hit = false;
      Object.keys(draws).forEach(function (k) {
        out[k] = !Array.isArray(draws[k])
          ? draws[k]
          : draws[k].map(function (p) {
              if (!isObj(p) || p.replaces != null || !Array.isArray(p.show)) return p;
              var olds = [];
              p.show.forEach(function (s) {
                var r = want[String(s)];
                if (r != null) {
                  r = has(partOfId, r) ? partOfId[r] : r;
                  if (olds.indexOf(r) < 0 && p.show.indexOf(r) < 0) olds.push(r);
                }
              });
              if (olds.length !== 1) return p;
              hit = true;
              return Object.assign({}, p, { replaces: olds[0] });
            });
      });
      return hit ? out : draws;
    }
    function layoutHands(scene, drop, opts) {
      var helpers = drop && Object.keys(drop).length;
      var pic = layout(helpers ? LC.withoutParts(scene, drop) : scene, opts);
      if (!helpers) return { picture: pic, hands: null, full: null, moved: 0, reach: null };
      // A direction square to the page is a fact OF the figure at its point (the axis through the disc's centre), kept as long as the steps
      // that use it: never a mark his hand draws beside the picture and rubs out (owner 2026-11-13, Q79 rh5/rh6 drew it so, off the disc).
      var dirHand = directionParts(scene).filter(function (m) {
        return drop[m.el];
      });
      var de = [];
      if (dirHand.length) {
        de = dirHand.map(function (m) {
          return {
            at: m.at,
            code: 'direction-hand-only',
            msg:
              m.at +
              ': the mark of a direction ' +
              (m.way === 'out' ? 'out of' : 'into') +
              ' the page ("' +
              m.el +
              '") is drawn only by his hand, so it fades: it is part of the figure, at its point, and stays while the steps use it. It belongs in the `show` of the `draws` of the line that says it, never in a `hands` sketch',
          };
        });
      }
      var full = layout(scene, pic.frame ? Object.assign({}, opts, { frame: withDrop(pic.frame, drop) }) : opts),
        reach = null;
      if (dirHand.length)
        return { picture: pic, hands: null, full: failedResult(de.concat(full.errors || [])), moved: 0, reach: null }; // and whatever else is wrong with it (off its point)
      (full.items || []).forEach(function (it) {
        if (drop[it.el]) reach = union(reach, it.type === 'text' ? textBox(it) : itemBox(it));
      });
      var moved = !!full.moved,
        ok = !pic.failed && !!pic.frame && !full.failed && !moved;
      return { picture: pic, hands: ok ? full : null, full: full, moved: moved, reach: reach };
    }

    // The lines to write a long label on: at the spaces, never inside $maths$, each at most about 40% of the room (or its longest
    // word), and as even as they can be, so no word is left alone on the last line. null when it has nothing to break at.
    // R35 (2026-11-17, owner on Q76's crowded prism): when a label cannot sit clear beside what it names (it touches a stroke or another label, it sits nearer
    // another angle's arc than its own, or it is far from its own thing) it goes to the nearest clear space and a thin leader line joins it to what it names,
    // as a hand-drawn figure does. LEAD_MAX: how far from its thing that space may be; LEAD_FAR: a label further than this from its thing needs the line even
    // when clear; LEAD_MIN: the shortest line worth drawing; LEAD_GAP: air between the line and the label's box.
    var LEAD_NARROW = 8,
      NARROW_SWEEP = 0.4; // R37: a narrow angle (under 23 degrees; at 0.7 an incline's 30 degree angle got a line too: m03, m09) joins its label to its arc by a line from 8 px, not 48
    var LEAD_NEXT = 30,
      LEAD_MAX = 80,
      LEAD_FAR = 48,
      LEAD_MIN = 12,
      LEAD_GAP = 3,
      LEAD_TIE = 6; // LEAD_TIE: a label no more than this much nearer its own arc than another corner's arc reads as either
    var ANGLE_REACH = 110; // px: how far an angle's own label may look for a clear place when none is within 48 (clearFixed, R34)
    var KEEP = 0.6,
      LONG = 0.35; // the share a long label can't take the drawing below; long = wider than this share of the room
    function wrapLines(t, size, room) {
      var words = String(t).match(/(?:\$[^$]*\$|\S)+/g) || [];
      if (words.length < 2) return null;
      var all = textW(t, size),
        n = Math.min(words.length, Math.max(2, Math.ceil(all / (room * 0.4))));
      for (var target = all / n; ; target *= 1.05) {
        var lines = [],
          cur = '';
        words.forEach(function (w) {
          var next = cur ? cur + ' ' + w : w;
          if (cur && textW(next, size) > target) {
            lines.push(cur);
            cur = w;
          } else cur = next;
        });
        lines.push(cur);
        if (lines.length <= n) return lines.length > 1 ? lines : null;
      }
    }
    // Readable at any scale: fitting a wide scene (a ball 50 m from the bat) shrinks the geometry, but an arrow must
    // stay long enough to show its direction and an angle arc big enough to read. On-screen minimums, applied after the
    // fit; each part's label (same `el`) moves with it, and the solver then places everything as usual.
    // A resolved vector needs more: its two parts and their labels must be readable (and tappable) side by side.
    var MIN_ARROW = 60,
      MIN_RESOLVED = 160,
      MIN_ARC = 26;
    // R37 (2026-11-17, Q76 r5: a 15 degree turn drawn at 26 px is an arc 7 px long, a tick at the laptop's 0.55x). An arc is brought to ARC_LEN px of arc
    // (so the turn can be seen, whatever its size; 18, not more: at 30 a 30 degree angle (an incline's) grew to 57 px and crowded its own label) but never past ARC_CAP px of radius, where it would no longer sit by its corner.
    var ARC_LEN = 18,
      ARC_CAP = 84;
    function arcMin(sweep) {
      return Math.min(ARC_CAP, Math.max(MIN_ARC, ARC_LEN / Math.max(sweep, 0.05)));
    }
    // A line an angle is measured from (a normal, a continued ray, a reference line) is a part the lesson points at: "this angle, from
    // here". Drawn as a short muted stub it was almost invisible at the laptop's 0.55× (Q76's normals: 0.8 and 0.45 units, dashed, grey),
    // so the arc seemed to hang from nothing. A dashed arm runs at least ARM_MIN px from the arc's corner, ARM_PAST
    // past the arc and ARM_FRAC of the picture; it is never in a faint tone (FAINT_TONES: measured on a dashed stroke).
    // A solid inked arm is a real side of the figure: never lengthened here, reported by `readability`.
    var ARM_MIN = 64,
      ARM_PAST = 28,
      ARM_FRAC = 0.15,
      FAINT_TONES = ['muted'];
    function armNeed(arc, ext) {
      return Math.max(ARM_MIN, arc.r + ARM_PAST, ARM_FRAC * ext);
    }
    // The lines through an arc's corner along one of its arms: [{ln, e (the far end that way), reach}]
    function armLines(items, c, u) {
      var out = [];
      items.forEach(function (ln) {
        if (ln.type !== 'line' || ln.soft) return;
        var d = sub(ln.to, ln.from),
          L = len(d);
        if (L < 1) return;
        var dd = [d[0] / L, d[1] / L],
          rc = sub(c, ln.from);
        if (Math.abs(rc[0] * dd[1] - rc[1] * dd[0]) > 1.5) return; // the corner is not on this line
        var ends = [ln.from, ln.to],
          far = null,
          back = null;
        if (Math.abs(dd[0] * u[1] - dd[1] * u[0]) > 0.03) return; // the line does not run the arm's way
        ends.forEach(function (e, i) {
          var t = (e[0] - c[0]) * u[0] + (e[1] - c[1]) * u[1];
          if (far == null || t > far.t) {
            back = far;
            far = { t: t, i: i };
          } else back = { t: t, i: i };
        });
        if (far.t <= 0 || (back && back.t > 1.5)) return; // it stops at the corner or runs the other way
        out.push({ ln: ln, i: far.i, reach: far.t });
      });
      return out;
    }
    function armExtent(items) {
      var gb = null;
      items.forEach(function (it) {
        if (it.type !== 'text' && !it.soft) gb = union(gb, itemBox(it));
      });
      return gb ? Math.max(gb.w, gb.h) : 0;
    }
    function arcArms(arc) {
      return [arc.pts[0], arc.pts[arc.pts.length - 1]].map(function (q) {
        return unit(sub(q, arc.c));
      });
    }
    // Angle marks that share a corner (the right angles at a point where a velocity, a weight and the radius all meet, Q78 rehearsal 4m, 2026-11-12) are
    // laid out TOGETHER, not each at its own size from the same corner. Two marks whose sectors overlap are drawn at different sizes, the smaller
    // one nested inside the larger with CORNER_GAP px between them, so they read as two marks and never as one tangle. Why nesting: of two arcs
    // or square corners at one vertex the strokes never cross if one lies wholly inside the other's reach, whatever the angle between them.
    // Marks whose sectors only touch (the four right angles of a cross) or that stand at other corners are left exactly as drawn, and a mark
    // is only ever made larger. This is also where an arc below MIN_ARC is brought up to it, so the nesting counts the size it will have.
    // The mark's label moves out with it (it sat RING px beyond the mark).
    var CORNER_GAP = 8,
      CORNER_LABEL = 44,
      CORNER_SAME = 2,
      SECTOR_SLACK = 0.035; // CORNER_LABEL: the room a mark's own label needs between it and the next mark out (the label sits 22 px beyond its mark)
    function markGeom(it) {
      // a mark's corner, its nearest and farthest stroke from it, and the sector it covers (centre direction, half-width)
      var c = it.c,
        ds = it.pts.map(function (q) {
          return len(sub(q, c));
        }),
        mid = it.pts[Math.floor(it.pts.length / 2)];
      var am = Math.atan2(mid[1] - c[1], mid[0] - c[0]),
        e = it.pts[0],
        half = Math.abs(
          Math.atan2(
            Math.sin(Math.atan2(e[1] - c[1], e[0] - c[0]) - am),
            Math.cos(Math.atan2(e[1] - c[1], e[0] - c[0]) - am),
          ),
        );
      return { lo: Math.min.apply(null, ds), hi: Math.max.apply(null, ds), am: am, half: half };
    }
    function growMark(it, f, labs) {
      // the mark scaled about its corner; its label keeps its distance beyond the mark
      var c = it.c,
        old = markGeom(it).hi;
      it.pts = it.pts.map(function (q) {
        return add(c, mul(sub(q, c), f));
      });
      if (it.r) it.r *= f;
      labs.forEach(function (Lb) {
        if (Lb.el === it.el && Lb.anchor) {
          var d = sub(Lb.anchor, c);
          Lb.anchor = add(c, mul(unit(d), len(d) + old * (f - 1)));
        }
      });
    }
    function spreadCorners(items, labs) {
      var labelled = function (it) {
        return labs.some(function (Lb) {
          return Lb.el === it.el && Lb.anchor;
        });
      };
      var marks = items.filter(function (it) {
        return (
          it.type === 'curve' &&
          (it.role === 'angle' || it.role === 'right-angle') &&
          it.c &&
          it.pts &&
          it.pts.length > 2
        );
      });
      marks.forEach(function (it) {
        var need = it.role === 'angle' && it.r ? arcMin(2 * markGeom(it).half) : 0;
        if (need && it.r < need) growMark(it, need / it.r, labs);
      });
      // a bare arc (a sketch's `arc`) at a corner, where a stroke leaves its centre, is a turn mark like an angle's: the same least size
      items.forEach(function (it) {
        if (!it.bare || !it.c || !it.r || !it.pts || it.pts.length < 3) return;
        var a0 = Math.atan2(it.pts[0][1] - it.c[1], it.pts[0][0] - it.c[0]),
          a1 = Math.atan2(it.pts[it.pts.length - 1][1] - it.c[1], it.pts[it.pts.length - 1][0] - it.c[0]),
          sw = Math.abs(Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)));
        var need = arcMin(sw);
        if (sw > 1.9 || it.r >= need || !raysAt(items, it.c, 6).length) return;
        growMark(it, need / it.r, labs);
      });
      var done = [];
      marks
        .map(function (it, i) {
          return { it: it, i: i, g: markGeom(it) };
        })
        .sort(function (a, b) {
          return a.g.hi - b.g.hi || a.i - b.i;
        })
        .forEach(function (m) {
          var need = 0;
          done.forEach(function (d) {
            if (len(sub(d.it.c, m.it.c)) > CORNER_SAME) return;
            var gap = Math.abs(Math.atan2(Math.sin(d.g.am - m.g.am), Math.cos(d.g.am - m.g.am)));
            if (gap < d.g.half + m.g.half - SECTOR_SLACK)
              need = Math.max(need, d.g.hi + (labelled(d.it) ? CORNER_LABEL : CORNER_GAP));
          });
          if (need > m.g.lo + 0.01) {
            growMark(m.it, need / m.g.lo, labs);
            m.g = markGeom(m.it);
          }
          done.push(m);
        });
    }
    // An angle's own label sits on the bisector, centred, 22 px past its mark. In a narrow angle the two arms are closer than the label is wide
    // there, so the label touches both (Q76's "e" 3.6 px from an arm, "i" on the incident ray): the search that gives labels air can only
    // shuffle it within 30 px. The right place is a fact of the geometry: out along the bisector until the label's box clears both arms by AIR.
    // Worked out here for every angle, so no scene has to know it. A wide angle (a right angle, 60 degrees) keeps the place it had.
    function raysAt(items, c, min) {
      // the directions (radians) of the strokes that leave a corner: a line or arrow ending there, or running through it
      var out = [];
      items.forEach(function (ln) {
        if ((ln.type !== 'line' && ln.type !== 'arrow') || ln.soft || !ln.from || !ln.to || ln.role === 'head') return;
        var d = sub(ln.to, ln.from),
          L = len(d);
        if (L < 1) return;
        var rc = sub(c, ln.from),
          t = (rc[0] * d[0] + rc[1] * d[1]) / L;
        if (Math.abs(rc[0] * d[1] - rc[1] * d[0]) / L > 1.5 || t < -1.5 || t > L + 1.5) return; // the corner is not on this stroke
        [ln.from, ln.to].forEach(function (e) {
          var v = sub(e, c);
          if (len(v) > min) out.push(Math.atan2(v[1], v[0]));
        });
      });
      return out;
    }
    // R37 (2026-11-17, Q76 r5: "T" and "A" side by side above the apex, A not at the right-angle mark). A corner with an angle mark on it can carry a NAME
    // (T, a letter outside the figure) and a VALUE or the angle's own letter (90°, A: inside, on the arc). A scene that writes them as free texts near the corner
    // picks their points by hand and puts them anywhere (both above it, one beside the other, or on a side). Worked out here for every such corner, so no
    // scene has to know it: a short written text within NAME_NEAR of a marked corner is a name unless it holds a digit or a degree sign (a value). The first name
    // goes OUTSIDE (the middle of the widest gap between the strokes that leave the corner, away from the mark, NAME_GAP px off the corner); a value goes
    // INSIDE on the bisector of the mark, as an angle's own label does (past the mark); a second name goes inside too when the mark has no label of its own
    // (it names the angle), else outside beside the first. Region texts ({in}/{out}) and a mark's own label are not touched. Limit: which of two names is the
    // corner's and which the angle's is the order they were written in (a scene that wants the other says it with a dot label and an angle label).
    var NAME_NEAR = 90,
      NAME_GAP = 12,
      NAME_TEXT = /^(?:[A-Za-z]|\\[A-Za-z]+)(?:_\{?\w{1,2}\}?)?'?$/,
      VALUE_TEXT = /^[-+]?\d+(?:\.\d+)?(?:\^?\{?\\circ\}?|°|degrees?|deg)?$/;
    function cornerRays(items, c) {
      // directions (radians) of the strokes that END at a corner: a line or arrow end, or an edge of a drawn shape
      var out = [];
      items.forEach(function (it) {
        if (
          it.type === 'text' ||
          it.soft ||
          it.role === 'angle' ||
          it.role === 'right-angle' ||
          it.role === 'point' ||
          it.role === 'head' ||
          it.role === 'leader' ||
          it.role === 'curve'
        )
          return;
        var sgs = segments(it),
          pp = it.type === 'path' && /Z\s*$/.test(it.d) ? pathPoints(it.d) : null;
        if (pp && pp.length > 2) sgs = sgs.concat([[pp[pp.length - 1], pp[0]]]); // `segments` leaves a closed shape's last edge out
        sgs.forEach(function (sg) {
          [0, 1].forEach(function (k) {
            var e = sg[k],
              o = sg[1 - k];
            if (len(sub(e, c)) > 2 || len(sub(o, c)) < 6) return;
            var a = Math.atan2(o[1] - c[1], o[0] - c[0]);
            if (
              !out.some(function (q) {
                return Math.abs(Math.atan2(Math.sin(q - a), Math.cos(q - a))) < 0.06;
              })
            )
              out.push(a);
          });
        });
      });
      return out;
    }
    function vertexNames(items, labs) {
      var marks = items.filter(function (it) {
          return (
            it.type === 'curve' &&
            (it.role === 'angle' || it.role === 'right-angle') &&
            it.c &&
            it.pts &&
            it.pts.length > 2
          );
        }),
        done = [];
      marks.forEach(function (mk) {
        if (
          done.some(function (c) {
            return len(sub(c, mk.c)) < CORNER_SAME;
          })
        )
          return;
        done.push(mk.c);
        var here = marks.filter(function (m2) {
            return len(sub(m2.c, mk.c)) < CORNER_SAME;
          }),
          own = {};
        here.forEach(function (m2) {
          own[m2.el] = true;
        });
        var cand = labs.filter(function (L) {
          if (!L.written || !L.fixed || !L.anchor || L.region || own[L.el] || len(sub(L.anchor, mk.c)) > NAME_NEAR)
            return false;
          var bare = String(L.t).replace(/[$\s]/g, ''); // a name is one letter (a subscript, a prime), a Greek command or a prime; a value is a bare number (and a degree sign): no "=", no words
          return NAME_TEXT.test(bare) || VALUE_TEXT.test(bare);
        });
        if (!cand.length) return;
        var isValue = function (L) {
          return VALUE_TEXT.test(String(L.t).replace(/[$\s]/g, ''));
        };
        var rays = cornerRays(items, mk.c).sort(function (p, q) {
            return p - q;
          }),
          ams = here.map(function (m2) {
            return markGeom(m2).am;
          });
        var TAU = 2 * Math.PI,
          best = null;
        rays.forEach(function (a, i) {
          // the widest gap between two neighbouring strokes that holds none of the marks
          var b = i + 1 < rays.length ? rays[i + 1] : rays[0] + TAU,
            g = b - a,
            mid = a + g / 2;
          if (
            ams.some(function (am) {
              var d = Math.atan2(Math.sin(am - mid), Math.cos(am - mid));
              return Math.abs(d) < g / 2;
            })
          )
            return;
          if (!best || g > best.g) best = { g: g, mid: mid };
        });
        var inside =
            here.filter(function (m2) {
              return m2.role === 'angle';
            })[0] || here[0],
          gm = markGeom(inside);
        var labelled = labs.some(function (L) {
            return own[L.el] && L.anchor;
          }),
          names = 0,
          sideK = 0,
          first = null;
        var inPlace = function (L) {
          var d = [Math.cos(gm.am), Math.sin(gm.am)];
          L.anchor = add(mk.c, mul(d, gm.hi + (inside.role === 'angle' ? 22 : 20) + 4));
        };
        cand.forEach(function (L) {
          var size = L.size || TEXT,
            w = textW(L.t, size),
            h = size;
          if (isValue(L) || (names >= 1 && !labelled && !L.valueDone)) {
            if (!isValue(L)) names++;
            inPlace(L);
            return;
          }
          if (!best) return;
          names++;
          var n = [Math.cos(best.mid), Math.sin(best.mid)],
            ext = (Math.abs(n[0]) * w) / 2 + (Math.abs(n[1]) * h) / 2,
            tg = [-n[1], n[0]];
          var at = add(mk.c, mul(n, ext + NAME_GAP));
          if (first) {
            sideK++;
            at = add(first.at, mul(tg, (sideK % 2 ? 1 : -1) * Math.ceil(sideK / 2) * (first.w / 2 + w / 2 + 8)));
          } else first = { at: at, w: w };
          L.anchor = at;
        });
      });
    }
    // R37 (2026-11-17, Q76 r5: "oil" and mu_o written 0.6 units under the prism's base, 45 px from anything). A name written OUTSIDE a closed shape
    // (the medium round it, the field outside a loop) belongs by its edge: where a free written text lies ADRIFT_MIN to ADRIFT_MAX px from the nearest stroke,
    // and that stroke is a closed shape's own edge, it slides straight toward that edge until it is ADRIFT_TO px off it, stopping early where anything else
    // is closer than AIR (a stroke, another label). Inside a shape, near a stroke already, or far away on purpose (a caption), it stays where it was written.
    var ADRIFT_MIN = 32,
      ADRIFT_MAX = 120,
      ADRIFT_TO = 18;
    function snapAdrift(items, labs) {
      var strokes = [],
        shapes = [];
      items.forEach(function (it) {
        if (it.type === 'text' || it.soft || it.role === 'point' || it.role === 'leader') return;
        var sg = segments(it);
        strokes.push({ it: it, sg: sg });
        if (it.type === 'path' && /Z\s*$/.test(it.d)) {
          var pp = pathPoints(it.d);
          if (pp.length > 2) {
            shapes.push({ pts: pp, sg: sg.concat([[pp[pp.length - 1], pp[0]]]) });
          }
        } else if (it.type === 'circle' && !it.open && (it.r || it.rx) > 14) shapes.push({ circle: it, sg: sg });
      });
      if (!shapes.length) return;
      var gapTo = function (B, list) {
        var g = 1e9,
          at = null;
        list.forEach(function (sg) {
          for (var i = 0; i <= 12; i++) {
            var q = add(sg[0], mul(sub(sg[1], sg[0]), i / 12)),
              d = pointGap(q, B);
            if (d < g) {
              g = d;
              at = q;
            }
          }
        });
        return { g: g, at: at };
      };
      labs.forEach(function (L) {
        if (!L.written || !L.fixed || !L.anchor || L.region || L.lines || L.el == null) return;
        var size = L.size || TEXT,
          w = textW(L.t, size),
          h = size,
          B = box(L.anchor[0] - w / 2, L.anchor[1] - h / 2, w, h),
          c0 = [L.anchor[0], L.anchor[1]];
        if (
          shapes.some(function (S) {
            return S.circle ? len(sub(c0, S.circle.c)) < (S.circle.r || S.circle.rx) : polyContains(S.pts, c0);
          })
        )
          return;
        var all = [];
        strokes.forEach(function (S) {
          if (S.it.el !== L.el) all = all.concat(S.sg);
        });
        var shp = [];
        shapes.forEach(function (S) {
          shp = shp.concat(S.sg);
        });
        var near = gapTo(B, shp),
          any = gapTo(B, all);
        if (near.g < ADRIFT_MIN || near.g > ADRIFT_MAX || near.g - any.g > 3) return;
        var toward = unit(sub(near.at, [B.x + w / 2, B.y + h / 2])),
          others = labs
            .filter(function (U) {
              return U !== L && U.anchor && U.fixed;
            })
            .map(function (U) {
              var uw = textW(U.t, U.size || TEXT),
                uh = U.size || TEXT;
              return box(U.anchor[0] - uw / 2, U.anchor[1] - uh / 2, uw, uh);
            });
        var best = 0;
        for (var st = 2; st <= near.g - ADRIFT_TO; st += 2) {
          var Bm = box(B.x + toward[0] * st, B.y + toward[1] * st, w, h);
          if (
            (gapTo(Bm, all).g < AIR - 0.01 && gapTo(Bm, all).g < any.g) ||
            others.some(function (O) {
              return overlap(grow(Bm, AIR), O) > 0;
            })
          )
            break;
          best = st;
        }
        if (best > 0) L.anchor = add(L.anchor, mul(toward, best));
      });
    }
    function clearArms(items, labs) {
      var TAU = 2 * Math.PI,
        norm = function (a) {
          return Math.atan2(Math.sin(a), Math.cos(a));
        };
      items.forEach(function (it) {
        if (it.type !== 'curve' || it.role !== 'angle' || !it.c || !it.pts || it.pts.length < 3) return;
        var Lb = labs.filter(function (L) {
          return L.el === it.el && L.anchor && L.fixed && L.center && !L.lines;
        })[0];
        if (!Lb) return;
        var g = markGeom(it),
          size = Lb.size || TEXT,
          w = textW(Lb.t, size),
          h = size;
        if (g.half >= Math.PI / 2 - 0.05 || g.half < 0.05) return;
        // the sector is shared with any stroke that leaves the same corner inside it (Q76: a dashed line through the middle of "e"'s angle): the label lives
        // in the widest gap between strokes
        var lo = -g.half,
          hi = g.half,
          cuts = [lo, hi];
        raysAt(items, it.c, MIN_ARC / 2).forEach(function (a) {
          var t = norm(a - g.am);
          if (t > lo + 0.05 && t < hi - 0.05) cuts.push(t);
        });
        cuts.sort(function (p, q) {
          return p - q;
        });
        var best = [cuts[0], cuts[1]];
        for (var k = 1; k < cuts.length - 1; k++)
          if (cuts[k + 1] - cuts[k] > best[1] - best[0]) best = [cuts[k], cuts[k + 1]];
        var am = g.am + (best[0] + best[1]) / 2,
          half = (best[1] - best[0]) / 2,
          d0 = len(sub(Lb.anchor, it.c)),
          need = 0;
        [-1, 1].forEach(function (sg) {
          var nang = am + sg * half + Math.PI / 2,
            ext = (w / 2) * Math.abs(Math.cos(nang)) + (h / 2) * Math.abs(Math.sin(nang));
          need = Math.max(need, (ext + AIR) / Math.sin(half));
        });
        var moved = Math.abs(best[0] - lo) > 1e-6 || Math.abs(best[1] - hi) > 1e-6;
        // not past where a person still reads it as this angle's (60 px beyond the mark). A gap too narrow for the label even there (a 15 degree turn,
        // "i - r" 70 px wide) is not a place for it: it stays where the scene's anchor put it and the search below takes it out beside the arc
        var d = Math.max(moved ? g.hi + 22 : d0, need);
        if (d > g.hi + 60) {
          if (!moved) return;
          d = g.hi + 22;
        }
        if (moved || d > d0 + 0.5) Lb.anchor = add(it.c, mul([Math.cos(am), Math.sin(am)], d));
      });
    }
    // A direction mark (⊙ ⊗) at its fixed size on the board, centred where the fit put its point; its label beside it
    function pageMarks(items, labs) {
      var at = {};
      items.forEach(function (it) {
        if (it.pm && it.pmr === 1) at[it.pm] = { c: it.c.slice() };
      });
      items.forEach(function (it) {
        var m = it.pm && at[it.pm];
        if (!m) return;
        if (it.type === 'circle') {
          it.r = PAGE_R * it.pmr;
          it.c = m.c.slice();
        } else {
          var d = unit(sub(it.to, it.from)),
            u = mul(d, PAGE_R * 0.68);
          it.from = sub(m.c, u);
          it.to = add(m.c, u);
        }
      });
      labs.forEach(function (L) {
        var m = L.pm && at[L.pm];
        if (m) L.near = box(m.c[0] - PAGE_R, m.c[1] - PAGE_R, 2 * PAGE_R, 2 * PAGE_R);
      });
    }
    // A stereo bond's strokes, from A (narrow) to B (wide), at WEDGE_W px. Solid: the spine A→B first (wedgeMarks finds A and B from it),
    // then a fan from A across the wide end and the end itself. Hashed: strokes across the bond, `wt` = how far along each one sits.
    function wedgeStrokes(A, B, hash, wn) {
      var d = sub(B, A),
        L = len(d),
        u = L ? mul(d, 1 / L) : [1, 0],
        n = rot(u, 90),
        half = WEDGE_W / 2,
        out = [];
      var tag = function (it) {
        it.role = 'wedge';
        it.wd = wn;
        it.wk = hash ? 'hashed' : 'wedge';
        return it;
      };
      if (!hash) {
        out.push(tag({ type: 'line', from: A.slice(), to: B.slice() }));
        for (var s = -half; s <= half + 1e-9; s += WEDGE_W / WEDGE_FAN)
          if (Math.abs(s) > 1e-9) out.push(tag({ type: 'line', from: A.slice(), to: add(B, mul(n, s)) }));
        out.push(tag({ type: 'line', from: add(B, mul(n, -half)), to: add(B, mul(n, half)) }));
        return out;
      }
      var k = Math.max(4, Math.round((L * 0.9) / HASH_GAP));
      for (var i = 0; i < k; i++) {
        var t = 0.12 + (0.88 * i) / (k - 1),
          m = add(A, mul(d, t)),
          h = Math.max(HASH_MIN, WEDGE_W * t) / 2,
          it = tag({ type: 'line', from: add(m, mul(n, -h)), to: add(m, mul(n, h)) });
        it.wt = t;
        out.push(it);
      }
      return out;
    }
    // After the fit: each stereo bond rebuilt at its fixed width from where its ends landed (pageMarks' rule for ⊙ ⊗)
    function wedgeMarks(items) {
      var groups = {},
        order = [];
      items.forEach(function (it, i) {
        if (it.wd == null || it.role !== 'wedge') return;
        if (!groups[it.wd]) {
          groups[it.wd] = [];
          order.push(it.wd);
        }
        groups[it.wd].push(i);
      });
      order
        .slice()
        .reverse()
        .forEach(function (wn) {
          var idx = groups[wn],
            its = idx.map(function (i) {
              return items[i];
            }),
            A,
            B,
            f = its[0];
          if (f.wk === 'hashed') {
            var p = its[0],
              q = its[its.length - 1],
              mp = mul(add(p.from, p.to), 0.5),
              mq = mul(add(q.from, q.to), 0.5);
            if (!(q.wt > p.wt)) return;
            var ab = mul(sub(mq, mp), 1 / (q.wt - p.wt));
            A = sub(mp, mul(ab, p.wt));
            B = add(A, ab);
          } else {
            A = f.from;
            B = f.to;
          }
          var made = wedgeStrokes(A, B, f.wk === 'hashed', wn).map(function (it) {
            ['el', 'tone'].forEach(function (k) {
              if (f[k] !== undefined) it[k] = f[k];
            });
            return it;
          });
          for (var j = idx.length - 1; j >= 0; j--) items.splice(idx[j], 1);
          Array.prototype.splice.apply(items, [idx[0], 0].concat(made));
        });
    }
    function readable(items, labs) {
      pageMarks(items, labs);
      wedgeMarks(items);
      spreadCorners(items, labs);
      vertexNames(items, labs);
      snapAdrift(items, labs);
      clearArms(items, labs);
      var ext = armExtent(items),
        fixedBoxes = [];
      labs.forEach(function (L) {
        if (L.fixed) {
          var p = preferred(L);
          fixedBoxes.push(grow(box(p.c[0] - p.w / 2, p.c[1] - p.h / 2, p.w, p.h), AIR));
        }
      });
      items.forEach(function (arc) {
        if (arc.role !== 'angle' || arc.type !== 'curve' || !arc.c || !arc.r || !arc.pts || arc.pts.length < 2) return;
        var need = armNeed(arc, ext);
        arcArms(arc).forEach(function (u) {
          armLines(items, arc.c, u).forEach(function (a) {
            var ln = a.ln;
            if (FAINT_TONES.indexOf(ln.tone) >= 0) ln.tone = 'ink'; // colour only
            if (!ln.dashed) return; // a solid arm is a real side of the figure, not ours to lengthen (a colour must never move a line)
            if (a.reach >= need) return;
            // ...but never into a label the scene put at an exact place (they stay where they were written): the arm stops AIR short of it
            var t = need,
              at = function (v) {
                return add(arc.c, mul(u, v));
              };
            for (; t > a.reach + 1; t -= 2) {
              if (
                !fixedBoxes.some(function (B) {
                  return clipLen(at(a.reach), at(t), B) > 0;
                })
              )
                break;
            }
            if (t <= a.reach + 1) return;
            var e = at(t);
            if (a.i) ln.to = e;
            else ln.from = e;
            labs.forEach(function (Lb) {
              if (Lb.el === ln.el && Lb.seg && Lb.seg.length === 2) Lb.seg = [ln.from.slice(), ln.to.slice()];
            });
          });
        });
      });
      items.forEach(function (it) {
        if (it.role === 'vector' && it.type === 'arrow') {
          var d = sub(it.to, it.from),
            L = len(d),
            min = it.vid ? MIN_RESOLVED : MIN_ARROW;
          if (!L || L >= min) return;
          var to = add(it.from, mul(unit(d), min));
          labs.forEach(function (Lb) {
            if (Lb.el === it.el && Lb.tip) {
              Lb.tip = to;
              if (Lb.seg) Lb.seg = [Lb.seg[0], to];
            }
          });
          it.to = to;
        }
      });
      // a resolved vector's parts follow its final arrow (it may have been lengthened just above)
      var vecs = {};
      items.forEach(function (it) {
        if (it.role === 'vector' && it.vid) vecs[it.vid] = it;
      });
      items.forEach(function (it) {
        var V = it.vid && vecs[it.vid];
        if (!V || (it.role !== 'component' && it.role !== 'component-guide')) return;
        var to = compTip(V.from, V.to, it.adir);
        if (it.role === 'component-guide') {
          it.from = V.to.slice();
          it.to = to;
          return;
        }
        it.from = V.from.slice();
        it.to = to;
        labs.forEach(function (Lb) {
          if (Lb.vid === it.vid && Lb.axis === it.axis) {
            Lb.seg = [V.from.slice(), to];
            Lb.side = unit(sub(to, V.to));
          }
        });
      });
    }

    // What a student can't read at the size they see (a laptop shows the board at about 0.55×), measured on a laid-out picture. The same
    // rules `readable` and `solve` build towards, so a picture that comes back with a finding was drawn as well as it could be and the
    // fault is in the scene (a label written where the picture has no room, an angle with no name): the validator sends it back.
    //   arm-short        an angle's arm (a normal, a continued ray, a side) shorter than armFloor: the arc seems to hang from nothing
    //   arm-faint        that arm in a faint tone (a dashed muted stub almost vanishes)
    //   angle-unlabelled an angle arc that carries no label: its own, or a text beside it that is nearest to it (a bare tick)
    //   label-on-stroke  a label within TOUCH px of a stroke that is not its own business: it reads as part of the line
    var ARM_FLOOR = 48,
      ARM_PAST_MIN = 14,
      LABEL_NEAR = 40;
    function armFloor(arc) {
      return Math.max(ARM_FLOOR, arc.r + ARM_PAST_MIN);
    }
    // Labels whose box is within TOUCH px of a stroke that is not theirs: the label rule of `readability`, also what the fit counts as a clash
    function touchingLabels(items) {
      var out = [],
        texts = items.filter(function (it) {
          return it.type === 'text' && it.role !== 'cell';
        });
      var strokes = items.filter(function (it) {
        return it.type !== 'text' && !it.soft;
      });
      texts.forEach(function (t) {
        if (t.onStroke || t.role !== 'label') return;
        var tb = textBox(t),
          hit = null,
          gap = TOUCH;
        strokes.forEach(function (S) {
          if (S.role === 'point' || S.role === 'leader') return; // a dot a name sits beside is the name's own; a leader line is the label's own (it stops LEAD_GAP short on purpose)
          segments(S).forEach(function (sg) {
            var n = Math.max(1, Math.ceil(len(sub(sg[1], sg[0])) / 2));
            for (var i = 0; i <= n; i++) {
              var q = add(sg[0], mul(sub(sg[1], sg[0]), i / n)),
                g = pointGap(q, tb);
              if (g < gap) {
                gap = g;
                hit = S;
              }
            }
          });
        });
        if (hit)
          out.push({
            kind: 'label-on-stroke',
            el: t.el,
            text: t.t,
            stroke: hit.el,
            gap: Math.round(gap * 10) / 10,
            msg:
              'label "' +
              t.t +
              '" is ' +
              (gap < 0.5 ? 'on' : 'only ' + gap.toFixed(1) + ' px from') +
              ' a ' +
              (hit.role || hit.type) +
              (hit.el ? ' (' + hit.el + ')' : '') +
              ' and reads as part of it',
          });
      });
      return out;
    }
    function readability(laid) {
      var items = (laid && laid.items) || [],
        out = [];
      var arcs = items.filter(function (it) {
        return it.role === 'angle' && it.type === 'curve' && it.c && it.r && it.pts && it.pts.length > 1;
      });
      var texts = items.filter(function (it) {
        return it.type === 'text' && it.role !== 'cell';
      });
      var arcEls = {};
      arcs.forEach(function (a) {
        arcEls[a.el] = true;
      });
      var mid = function (a) {
        return a.pts[Math.floor(a.pts.length / 2)];
      };
      arcs.forEach(function (arc) {
        var floor = armFloor(arc);
        arcArms(arc).forEach(function (u) {
          var as = armLines(items, arc.c, u);
          if (!as.length) return;
          var best = Math.max.apply(
            null,
            as.map(function (a) {
              return a.reach;
            }),
          );
          if (best < floor - 0.5)
            out.push({
              kind: 'arm-short',
              el: arc.el,
              arm: as[0].ln.el,
              size: Math.round(best),
              min: Math.round(floor),
              msg:
                'angle ' +
                arc.el +
                ': its arm ' +
                (as[0].ln.el || 'line') +
                ' runs only ' +
                Math.round(best) +
                ' px from the corner (at least ' +
                Math.round(floor) +
                ' are needed to read at the laptop size)',
            });
          as.forEach(function (a) {
            if (FAINT_TONES.indexOf(a.ln.tone) >= 0)
              out.push({
                kind: 'arm-faint',
                el: arc.el,
                arm: a.ln.el,
                msg:
                  'angle ' +
                  arc.el +
                  ': its arm ' +
                  (a.ln.el || 'line') +
                  ' is drawn ' +
                  a.ln.tone +
                  (a.ln.dashed ? ' and dashed' : '') +
                  ', too faint to see at the laptop size',
              });
          });
        });
      });
      arcs.forEach(function (arc) {
        if (
          texts.some(function (t) {
            return t.el === arc.el;
          })
        )
          return;
        var near = texts.filter(function (t) {
          // a free text beside it that is nearer to this arc than to any other
          if (arcEls[t.el]) return false;
          var tb = textBox(t),
            best = null;
          arcs.forEach(function (a) {
            var d = pointGap(mid(a), tb);
            if (!best || d < best.d) best = { d: d, a: a };
          });
          return best && best.a === arc && best.d <= LABEL_NEAR;
        });
        if (!near.length)
          out.push({
            kind: 'angle-unlabelled',
            el: arc.el,
            msg:
              'angle ' +
              arc.el +
              ' has no label: a bare arc reads as a stray tick (give it a label: its measure, or the letter the lesson calls it)',
          });
      });
      return out.concat(touchingLabels(items));
    }

    // the kinds a scene can name without an icon (built-in + presets): anything else is looked up as an icon
    function unknownKinds(scene, presets) {
      var objs = (scene.objects || []).slice();
      (scene.overlay || []).forEach(function (ov) {
        objs = objs.concat(ov.objects || []);
      });
      (scene.panels || []).forEach(function (p) {
        ((p && p.scene && p.scene.objects) || []).forEach(function (o) {
          objs.push(o);
        });
      });
      return objs
        .map(function (o) {
          return o.kind;
        })
        .filter(function (k, i, a) {
          return k && !KINDS[k] && !(presets || {})[k] && !partOf(k, scene.parts) && a.indexOf(k) === i;
        });
    }
    return {
      directionParts: directionParts,
      layoutHands: layoutHands,
      withReplaces: withReplaces,
      drawsReplaces: drawsReplaces,
      readability: readability,
      FAINT_TONES: FAINT_TONES,
      ARM: { min: ARM_MIN, past: ARM_PAST, frac: ARM_FRAC, floor: ARM_FLOOR, pastMin: ARM_PAST_MIN },
      AIR: AIR,
      TOUCH: TOUCH,
      LABEL_GAP: LABEL_GAP,
      debug: function (on) {
        DEBUG = on ? [] : null;
        return DEBUG;
      },
      setMetrics: function (m) {
        METRICS = DEFAULT_METRICS = m || null;
      },
      layout: layout,
      check: check,
      vocabulary: vocabulary,
      sketchPoints: sketchPoints,
      facts: facts,
      factText: factText,
      sceneParts: sceneParts,
      sceneTags: sceneTags,
      sceneHash: sceneHash,
      setRejects: setRejects,
      kindNames: function () {
        return Object.keys(KINDS);
      },
      setIconList: setIconList,
      iconKey: iconKey,
      resolveIcon: resolveIcon,
      flattenPath: flattenPath,
      unknownKinds: unknownKinds,
      itemBox: itemBox,
      textBox: textBox,
      KINDS: Object.keys(KINDS),
      partNames: partNames,
      setParts: setParts,
      resetCatalogue: function () {
        CATALOGUE = null;
      },
      partHash: partHash,
      partAllowed: partAllowed,
      partOf: function (n) {
        return partOf(n);
      },
    };
  });
}
