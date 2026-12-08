// Ported from the old iframe player (js/molecule-core.js): the player code reads its globals from `rt` (../runtime.js).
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
  /* What the board and the validator must agree on about a drawn molecule: SmilesDrawer's layout, recorded without its
   * screen, and how a lesson names one atom of it. One copy (ADR 0016): the player loads this with SmilesDrawer
   * (js/board.js ensureSmiles); the validator runs it in node (tools/lesson_core_cli.js), so a molecule the drawing code
   * can't lay out is found by the free check, before anyone pays for a repair, instead of stopping the lesson.
   *
   * Naming an atom (the lesson format, tools/prompts/board-sidecar.md). The writer never sees a SMILES (ADR 0017): it names
   * a molecule and the compiler works the structure out afterwards. A number it couldn't see could be wrong and still be
   * a real atom, so the name says what the atom IS, which the writer knows from the chemistry and the validator can
   * check against the structure:
   *   CH3    an atom by its element, hydrogens and charge: Br, OH, C+, O-, NH2, C (any carbon), CH (one H)
   *   CH3~C+ the atom, then the atoms it is bonded to in turn: "the CH3 on the C+", "CH~O" a CH bonded to O
   *   CH3~C+#2 (or C#3) which one, when the name fits several: only among atoms that are the same as each other
   *          (the methyls of a tert-butyl), or a bare element when counting them (C#1 to C#7), where only
   *          the count matters; the order walks along the bonds.
   * A name that fits nothing, or fits atoms that differ, is refused, with every atom's own name in the message.
   */
  (function (root, factory) {
    rt.MoleculeCore = factory(root);
  })(window, function (root) {
    'use strict';

    // ---------- SmilesDrawer, in the browser or under node ----------
    // The vendored bundle only needs a document to make its SVG nodes; in node they are plain objects, and record() below reads the
    // same attributes the browser's nodes would give.
    function nodeSmilesDrawer() {
      var fs = require('fs'),
        path = require('path'),
        vm = require('vm');
      function Node(tag) {
        this.tagName = tag;
        this.attrs = {};
        this.children = [];
        this.style = {};
        this.viewBox = { baseVal: {} };
        this.firstChild = null;
      }
      Node.prototype.setAttribute = function (n, v) {
        this.attrs[n] = String(v);
      };
      Node.prototype.setAttributeNS = function (ns, n, v) {
        this.attrs[n] = String(v);
      };
      Node.prototype.getAttribute = function (n) {
        return this.attrs[n] === undefined ? null : this.attrs[n];
      };
      Node.prototype.appendChild = function (c) {
        this.children.push(c);
        return c;
      };
      Node.prototype.removeChild = function () {};
      Node.prototype.insertBefore = function () {};
      Node.prototype.cloneNode = function () {
        return new Node(this.tagName);
      };
      Node.prototype.getBBox = function () {
        return { x: 0, y: 0, width: 10, height: 10 };
      };
      function SVGSVGElement() {
        Node.call(this, 'svg');
      }
      SVGSVGElement.prototype = Object.create(Node.prototype);
      var make = function (t) {
        return t === 'svg' ? new SVGSVGElement() : new Node(t);
      };
      var document = {
        createElementNS: function (ns, t) {
          return make(t);
        },
        createElement: make,
        createTextNode: function (t) {
          return { text: t };
        },
        getElementById: function () {
          return null;
        },
        querySelectorAll: function () {
          return [];
        },
      };
      var sandbox = {
        console: console,
        document: document,
        SVGSVGElement: SVGSVGElement,
        navigator: { userAgent: 'node' },
        setTimeout: setTimeout,
        clearTimeout: clearTimeout,
        Promise: Promise,
      };
      sandbox.window = sandbox;
      sandbox.self = sandbox;
      sandbox.globalThis = sandbox;
      vm.createContext(sandbox);
      vm.runInContext(
        fs.readFileSync(
          path.join(__dirname, '..', 'assets', 'vendor', 'smiles-drawer', 'smiles-drawer.min.js'),
          'utf8',
        ),
        sandbox,
      );
      return { SD: sandbox.SmilesDrawer, doc: document };
    }
    var SVGNS = 'http://www.w3.org/2000/svg',
      MOLW = null,
      nodeSD = null;
    function smiles() {
      if (rt.SmilesDrawer) return { SD: rt.SmilesDrawer, doc: root.document };
      return nodeSD || (nodeSD = nodeSmilesDrawer());
    }
    function wrapperProto() {
      // SmilesDrawer's SVG writer class, taken from one throwaway drawing
      if (MOLW) return MOLW;
      var s = smiles(),
        sd = new s.SD.SvgDrawer({});
      s.SD.parse('C', function (t) {
        sd.draw(t, s.doc.createElementNS(SVGNS, 'svg'), 'light');
      });
      return (MOLW = Object.getPrototypeOf(sd.svgWrapper));
    }

    // Run SmilesDrawer on a parsed tree; returns its layout (preprocessor) and what it would draw. The wrapper keeps every list the
    // writer pushes to: a vertex forced straight (the bridge of norbornane) goes through drawPoint into maskElements and vertices, and
    // leaving them out made any such molecule throw.
    function record(tree, highlight, carbons) {
      var SD = smiles().SD,
        sd = new SD.SvgDrawer({
          terminalCarbons: carbons !== 'none',
          showCarbons: carbons === 'all' ? 'all' : 'default',
        }),
        pre = sd.preprocessor,
        w = Object.create(wrapperProto()),
        texts = [];
      w.opts = sd.opts;
      w.paths = [];
      w.highlights = [];
      w.backgroundItems = [];
      w.maskElements = [];
      w.vertices = [];
      w.halfBondThickness = sd.opts.bondThickness / 2;
      w.themeManager = {
        getColor: function () {
          return '#000';
        },
      };
      w.determineDimensions = function () {};
      w.getBondColor = function () {
        return '#000';
      };
      w.write = function (parts, dir, x, y) {
        texts.push({
          parts: parts.map(function (q) {
            return q.slice();
          }),
          dir: dir,
          x: x,
          y: y,
        });
      };
      pre.initDraw(tree, 'light', false, highlight || []);
      sd.svgWrapper = w;
      sd.themeManager = w.themeManager;
      pre.processGraph();
      sd.drawAtomHighlights(false);
      sd.drawEdges(false);
      sd.drawVertices(false);
      var lines = [],
        wedges = [],
        rings = [],
        marks = [],
        dots = [];
      // a vertex SmilesDrawer forced straight (the C7 of norbornane) has no corner to show the carbon: it marks it with a dot, or a student counting carbons would miss one
      w.vertices.forEach(function (e) {
        dots.push({ x: +e.getAttribute('cx'), y: +e.getAttribute('cy') });
      });
      w.paths.concat(w.highlights).forEach(function (e) {
        var A = function (n) {
          return +e.getAttribute(n);
        };
        if (e.tagName === 'line')
          lines.push({
            a: { x: A('x1'), y: A('y1') },
            b: { x: A('x2'), y: A('y2') },
            dashed: !!e.getAttribute('stroke-dasharray'),
          });
        else if (e.tagName === 'polygon')
          wedges.push(
            e
              .getAttribute('points')
              .trim()
              .split(/\s+/)
              .map(function (q) {
                var v = q.split(',');
                return { x: +v[0], y: +v[1] };
              }),
          );
        else if (e.tagName === 'circle')
          (e.getAttribute('stroke') && e.getAttribute('fill') === 'none' ? rings : marks).push({
            x: A('cx'),
            y: A('cy'),
            r: A('r'),
          });
      });
      return { pre: pre, lines: lines, wedges: wedges, rings: rings, marks: marks, texts: texts, dots: dots };
    }

    // ---------- the atoms of a drawn molecule ----------
    var VALENCE = { B: [3], C: [4], N: [3, 5], O: [2], P: [3, 5], S: [2, 4, 6], F: [1], Cl: [1], Br: [1], I: [1] };
    var ORDER = { '-': 1, '=': 2, '#': 3, $: 4 };
    function implicitH(el, order, aromatic) {
      // the SMILES rule for an atom written without brackets
      var vals = VALENCE[el];
      if (!vals) return 0;
      var v = vals.filter(function (x) {
        return x >= order;
      })[0];
      return v == null ? 0 : Math.max(0, v - order - (aromatic ? 1 : 0));
    }
    // Each atom as plain data, the same in the player and the validator: element, hydrogens, charge, bonded atoms (a "." is no bond)
    function atomsOf(graph) {
      var V = graph.vertices,
        atoms = V.map(function (v) {
          return {
            i: v.id,
            el: v.value.element,
            h: 0,
            charge: (v.value.bracket && v.value.bracket.charge) || 0,
            nb: [],
            drawn: v.value.isDrawn !== false,
          };
        });
      var order = V.map(function () {
        return 0;
      });
      graph.edges.forEach(function (e) {
        if (e.bondType === '.') return;
        var o = ORDER[e.bondType] || 1;
        order[e.sourceId] += o;
        order[e.targetId] += o;
        atoms[e.sourceId].nb.push(e.targetId);
        atoms[e.targetId].nb.push(e.sourceId);
      });
      atoms.forEach(function (a, i) {
        var br = V[i].value.bracket,
          aromatic = !!V[i].value.isPartOfAromaticRing;
        a.h = br ? br.hcount || 0 : implicitH(a.el, order[i], aromatic);
        a.nb.sort(function (x, y) {
          return x - y;
        });
      });
      // same = chemically the same place: hashed from each atom's own kind and, round after round, its neighbours'
      var rank = atoms.map(token);
      for (var r = 0; r < atoms.length + 2; r++) {
        rank = atoms.map(function (a, i) {
          return (
            rank[i] +
            '[' +
            a.nb
              .map(function (j) {
                return rank[j];
              })
              .sort()
              .join(',') +
            ']'
          );
        });
        var seen = {},
          next = 0,
          dict = {};
        rank
          .slice()
          .sort()
          .forEach(function (k) {
            if (!seen[k]) {
              seen[k] = 1;
              dict[k] = next++;
            }
          });
        rank = rank.map(function (k) {
          return dict[k];
        });
      }
      atoms.forEach(function (a, i) {
        a.same = rank[i];
      });
      // a walk along the bonds, from a chain's end: the order of a count, and of "which one" among twins
      var walked = [],
        seenW = {};
      atoms
        .slice()
        .sort(function (a, b) {
          return a.nb.length - b.nb.length || a.i - b.i;
        })
        .forEach(function (a0) {
          if (seenW[a0.i]) return;
          (function step(i) {
            if (seenW[i]) return;
            seenW[i] = 1;
            walked.push(i);
            atoms[i].nb.forEach(step);
          })(a0.i);
        });
      atoms.forEach(function (a) {
        a.walk = walked.indexOf(a.i);
      });
      return atoms;
    }
    function token(a) {
      return (
        a.el +
        (a.h ? 'H' + (a.h > 1 ? a.h : '') : '') +
        (a.charge ? (a.charge > 0 ? '+' : '-') + (Math.abs(a.charge) > 1 ? Math.abs(a.charge) : '') : '')
      );
    }
    function readToken(t) {
      // "CH3", "C+", "Cl", "N+", "O-": element, hydrogens if given, charge if given
      var m = /^([A-Z][a-z]?)(H(\d*))?([+-]\d*|\d[+-])?$/.exec(t);
      if (!m) return null;
      var c = m[4],
        charge = c == null ? null : (c.indexOf('-') >= 0 ? -1 : 1) * (+c.replace(/[+-]/g, '') || 1);
      return { el: m[1], h: m[2] == null ? null : m[3] === '' ? 1 : +m[3], charge: charge };
    }
    function fits(a, want) {
      return (
        a.el === want.el && (want.h == null || a.h === want.h) && (want.charge == null || a.charge === want.charge)
      );
    }
    function matches(atoms, steps) {
      // every atom that begins a path of these steps along bonds, never revisiting an atom
      var out = [];
      atoms.forEach(function (a) {
        (function go(i, k, used) {
          if (!fits(atoms[i], steps[k])) return false;
          if (k === steps.length - 1) return true;
          return atoms[i].nb.some(function (j) {
            return used.indexOf(j) < 0 && go(j, k + 1, used.concat(j));
          });
        })(a.i, 0, [a.i]) && out.push(a.i);
      });
      return out;
    }
    // The shortest name that picks exactly this atom: what a repair is told, and what a test proves always resolves back to it.
    function nameOf(atoms, i) {
      function unique(name) {
        var r = resolve(atoms, name);
        return r.i === i;
      }
      var mine = token(atoms[i]);
      if (unique(mine)) return mine;
      var paths = [[i]],
        out = null;
      for (var depth = 0; depth < 3 && !out; depth++) {
        var grown = [];
        paths.forEach(function (p) {
          atoms[p[p.length - 1]].nb.forEach(function (j) {
            if (p.indexOf(j) < 0) grown.push(p.concat(j));
          });
        });
        paths = grown;
        paths.forEach(function (p) {
          var name = p
            .map(function (x) {
              return token(atoms[x]);
            })
            .join('~');
          if (!out && unique(name)) out = name;
        });
      }
      if (out) return out;
      var twins = atoms
        .filter(function (a) {
          return a.same === atoms[i].same;
        })
        .sort(function (x, y) {
          return x.walk - y.walk;
        });
      if (twins.length > 1 && unique(mine + '#' + (twins.indexOf(atoms[i]) + 1)))
        return mine + '#' + (twins.indexOf(atoms[i]) + 1);
      return (
        atoms[i].el +
        '#' +
        (atoms
          .filter(function (a) {
            return a.el === atoms[i].el;
          })
          .sort(function (x, y) {
            return x.walk - y.walk;
          })
          .indexOf(atoms[i]) +
          1)
      );
    }
    // A name → {i: the atom's index in the drawing} or {error}. Never a guess: a name that fits atoms that differ is refused.
    function resolve(atoms, name) {
      var m = /^(.*?)(?:#(\d+))?$/.exec(String(name)),
        steps = m[1].split('~').map(readToken),
        n = m[2] == null ? null : +m[2];
      if (!m[1] || steps.indexOf(null) >= 0) return { error: 'not an atom name' };
      var found = matches(atoms, steps);
      if (!found.length) return { error: 'no such atom' };
      var byWalk = found.slice().sort(function (x, y) {
        return atoms[x].walk - atoms[y].walk;
      });
      var bare = steps.length === 1 && steps[0].h == null && steps[0].charge == null;
      var allSame = found.every(function (i) {
        return atoms[i].same === atoms[found[0]].same;
      });
      if (n != null) {
        if (!allSame && !bare)
          return { error: 'the atoms it fits are not the same as each other, so a number cannot pick one' };
        return n >= 1 && n <= byWalk.length ? { i: byWalk[n - 1] } : { error: 'only ' + byWalk.length + ' such atoms' };
      }
      if (found.length === 1) return { i: found[0] };
      if (allSame) return { i: byWalk[0] }; // twins: any one is the same to the student
      return { error: 'fits ' + found.length + ' different atoms' };
    }
    function atomNames(atoms) {
      return atoms.map(function (a) {
        return nameOf(atoms, a.i);
      });
    }

    // The free check (tools/molecule_check.py): can this structure be drawn, and what do these atom names point at?
    function moleculeCheck(smi, names) {
      var out = { drawn: false, error: null, atoms: [], refs: {} };
      try {
        var tree = null,
          bad = null;
        smiles().SD.parse(
          smi,
          function (t) {
            tree = t;
          },
          function (e) {
            bad = e;
          },
        );
        if (!tree)
          throw new Error('not a structure the drawing code can read' + (bad ? ': ' + (bad.message || bad) : ''));
        var atoms = atomsOf(record(tree).pre.graph);
        out.drawn = true;
        out.atoms = atomNames(atoms);
        (names || []).forEach(function (n) {
          var r = resolve(atoms, n);
          out.refs[n] = r.error ? { error: r.error } : { i: r.i, name: out.atoms[r.i] };
        });
      } catch (e) {
        out.error = String((e && e.message) || e);
      }
      return out;
    }

    return {
      record: record,
      atomsOf: atomsOf,
      resolve: resolve,
      nameOf: nameOf,
      atomNames: atomNames,
      moleculeCheck: moleculeCheck,
    };
  });
}
