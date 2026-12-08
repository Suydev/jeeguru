// Ported from the old iframe player (js/math-text.js): the player code reads its globals from `rt` (../runtime.js).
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
  /* Maths text the student can always read (window.MathText). Loaded before the page draws anything.
   *
   * The question text and the choices hold TeX ($\dfrac{a}{b}$) that MathJax typesets. MathJax is more than a megabyte,
   * so it arrives after the page is on screen, and on a bad day it may not arrive at all. Before this, whatever was shown
   * in that gap stayed as raw TeX: a player mounted before MathJax was ready showed "\frac" for the whole lesson.
   *
   * typeset(node) is the one way in. It shows readable text at once (a/b, √x, x², θ), remembers the TeX on each piece, and
   * as soon as MathJax is ready puts the TeX back and typesets it. If MathJax never comes, the readable text stays.
   *
   * read() is deliberately rule-based, not a list of every command: a command it doesn't know reads as its own name
   * (\sin is "sin"), so a backslash can never reach the screen. The table holds only what doesn't read as its name.
   */
  (function () {
    'use strict';
    var SYM = {
      alpha: 'α',
      beta: 'β',
      gamma: 'γ',
      delta: 'δ',
      epsilon: 'ε',
      varepsilon: 'ε',
      zeta: 'ζ',
      eta: 'η',
      theta: 'θ',
      vartheta: 'ϑ',
      iota: 'ι',
      kappa: 'κ',
      lambda: 'λ',
      mu: 'μ',
      nu: 'ν',
      xi: 'ξ',
      pi: 'π',
      rho: 'ρ',
      sigma: 'σ',
      tau: 'τ',
      upsilon: 'υ',
      phi: 'φ',
      varphi: 'φ',
      chi: 'χ',
      psi: 'ψ',
      omega: 'ω',
      Gamma: 'Γ',
      Delta: 'Δ',
      Theta: 'Θ',
      Lambda: 'Λ',
      Xi: 'Ξ',
      Pi: 'Π',
      Sigma: 'Σ',
      Phi: 'Φ',
      Psi: 'Ψ',
      Omega: 'Ω',
      times: '×',
      cdot: '·',
      div: '÷',
      pm: '±',
      mp: '∓',
      ast: '*',
      bullet: '•',
      circ: '°',
      degree: '°',
      prime: '′',
      le: '≤',
      leq: '≤',
      leqslant: '≤',
      ge: '≥',
      geq: '≥',
      geqslant: '≥',
      ne: '≠',
      neq: '≠',
      approx: '≈',
      sim: '∼',
      equiv: '≡',
      propto: '∝',
      ll: '≪',
      gg: '≫',
      to: '→',
      rightarrow: '→',
      longrightarrow: '→',
      gets: '←',
      leftarrow: '←',
      leftrightarrow: '↔',
      rightleftharpoons: '⇌',
      Rightarrow: '⇒',
      implies: '⇒',
      Leftarrow: '⇐',
      Leftrightarrow: '⇔',
      iff: '⇔',
      in: '∈',
      notin: '∉',
      ni: '∋',
      subset: '⊂',
      subseteq: '⊆',
      supset: '⊃',
      cup: '∪',
      cap: '∩',
      emptyset: '∅',
      forall: '∀',
      exists: '∃',
      neg: '¬',
      land: '∧',
      lor: '∨',
      infty: '∞',
      sum: '∑',
      prod: '∏',
      int: '∫',
      oint: '∮',
      partial: '∂',
      nabla: '∇',
      angle: '∠',
      triangle: '△',
      perp: '⊥',
      parallel: '∥',
      therefore: '∴',
      because: '∵',
      ldots: '…',
      dots: '…',
      cdots: '⋯',
      vdots: '⋮',
      ddots: '⋱',
      ell: 'ℓ',
      hbar: 'ℏ',
      quad: ' ',
      qquad: '  ',
    };
    var WRAP = {
      text: 1,
      mathrm: 1,
      mathbf: 1,
      mathit: 1,
      mathsf: 1,
      mathtt: 1,
      mathcal: 1,
      mathscr: 1,
      mathfrak: 1,
      boldsymbol: 1,
      bm: 1,
      operatorname: 1,
      displaystyle: 0,
      textstyle: 0,
      boxed: 1,
      mbox: 1,
      hbox: 1,
    };
    var ACCENT = { vec: '⃗', hat: '̂', bar: '̄', overline: '̄', dot: '̇', ddot: '̈', tilde: '̃' };
    var DROP = {
      left: 1,
      right: 1,
      big: 1,
      Big: 1,
      bigg: 1,
      Bigg: 1,
      displaystyle: 1,
      textstyle: 1,
      scriptstyle: 1,
      limits: 1,
      nolimits: 1,
      begin: 2,
      end: 2,
    };
    var BB = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ' };
    function esc(s) {
      return s.replace(/[&<>"]/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
      });
    }

    // mhchem's \ce{…} as text: a count after an element or a bracket is a subscript, its arrows are arrows (a reagent over one in brackets)
    function chem(t) {
      t = t
        .replace(/<=>/g, '⇌')
        .replace(/<->/g, '↔')
        .replace(/->(\[([^\]]*)\])?(\[([^\]]*)\])?/g, function (m, a, top, b, bot) {
          var l = [top, bot].filter(Boolean).join(', ');
          return '→' + (l ? '(' + l + ')' : '');
        });
      t = t.replace(/\s\^(?=\s|$)/g, '↑').replace(/\sv(?=\s|$)/g, '↓');
      var out = read(t.replace(/([A-Za-z)\]])(\d+)/g, '$1_{$2}').replace(/\^(\d*[+-])/g, '^{$1}'));
      return out;
    }
    // A small reader: one pass over the TeX, each {group} read on its own, so \frac{\sqrt{a}}{b^{2}} comes out whole.
    function read(tex) {
      var s = String(tex),
        i = 0;
      function space() {
        while (s[i] === ' ') i++;
      }
      function group() {
        // the next {…} or single token, as read text
        space();
        if (s[i] === '{') {
          var d = 0,
            j = i;
          for (; j < s.length; j++) {
            if (s[j] === '\\') j++;
            else if (s[j] === '{') d++;
            else if (s[j] === '}' && --d === 0) break;
          }
          var inner = s.slice(i + 1, j);
          i = j + 1;
          return read(inner);
        }
        if (s[i] === '\\') return token();
        return i < s.length ? esc(s[i++]) : '';
      }
      function simple(t) {
        return /^(?:[\w.°′]+|[α-ωΑ-Ω])$/.test(t);
      }
      function paren(t) {
        return simple(t) ? t : '(' + t + ')';
      }
      function token() {
        // at a backslash
        var m = /^\\([a-zA-Z]+)\*?/.exec(s.slice(i));
        if (!m) {
          var c = s[i + 1] || '';
          i += 2;
          return c === '\\' ? '; ' : /[,;:! ]/.test(c) ? ' ' : esc(c);
        }
        var n = m[1];
        i += m[0].length;
        if (n === 'frac' || n === 'dfrac' || n === 'tfrac' || n === 'cfrac') {
          var a = group(),
            b = group();
          return paren(a) + '/' + paren(b);
        }
        if (n === 'sqrt') {
          var idx = '';
          space();
          // with no closing "]" the "[" is only text: indexOf gave -1, i went back to 0, and the same \sqrt was read for ever (RangeError)
          if (s[i] === '[') {
            var e = s.indexOf(']', i);
            if (e < 0) return '√'; // the reading goes on from the "[", as text
            idx = '<sup>' + esc(s.slice(i + 1, e)) + '</sup>';
            i = e + 1;
          }
          return idx + '√' + paren(group());
        }
        if (n === 'not') return group() + '̸';
        if (n === 'xrightarrow' || n === 'xleftarrow') {
          space();
          var und = '';
          if (s[i] === '[') {
            var ue = s.indexOf(']', i);
            if (ue > 0) {
              und = read(s.slice(i + 1, ue));
              i = ue + 1;
            }
          }
          var on = group(),
            lab = [on, und].filter(Boolean).join(', ');
          return (n === 'xleftarrow' ? '←' : '→') + (lab ? '(' + lab + ')' : '');
        }
        if (n === 'cancel' || n === 'bcancel' || n === 'xcancel') return group(); // the cancelled term, readable (the strike is the board's)
        if (n === 'ce') {
          space();
          var cj = i;
          if (s[i] === '{') {
            var cd = 0;
            for (; cj < s.length; cj++) {
              if (s[cj] === '{') cd++;
              else if (s[cj] === '}' && --cd === 0) break;
            }
            var ct = s.slice(i + 1, cj);
            i = cj + 1;
            return chem(ct);
          }
          return '';
        }
        if (n === 'mathbb') {
          var g = group();
          return BB[g] || g;
        }
        if (n === 'overset' || n === 'stackrel' || n === 'underset') {
          var over = group(),
            base = group();
          return base + (over ? '(' + over + ')' : '');
        }
        if (ACCENT[n]) {
          var x = group();
          return x + ACCENT[n];
        }
        if (WRAP[n] === 1) return group();
        if (DROP[n] === 2) {
          group();
          return '';
        }
        if (DROP[n]) {
          space();
          if (/^[.(\[\]){}|]/.test(s[i] || '') && (n === 'left' || n === 'right')) {
            var dl = s[i++];
            return dl === '.' ? '' : esc(dl);
          }
          return '';
        }
        return Object.prototype.hasOwnProperty.call(SYM, n) ? SYM[n] : n;
      }
      var out = '';
      while (i < s.length) {
        var c = s[i];
        if (c === '\\') out += token();
        else if (c === '^') {
          i++;
          var u = group();
          out += u === '°' ? '°' : u === '′' ? '′' : '<sup>' + u + '</sup>';
        } else if (c === '_') {
          i++;
          out += '<sub>' + group() + '</sub>';
        } else if (c === '{') out += group();
        else if (c === '}' || c === '~' || c === '&') {
          out += c === '}' ? '' : ' ';
          i++;
        } else {
          out += esc(c);
          i++;
        }
      }
      return out;
    }
    // The same, as flat text for the board's hand, which has no superscripts of its own in plain text
    function flat(tex) {
      return read(tex)
        .replace(/<sup>(.*?)<\/sup>/g, '^$1')
        .replace(/<sub>(.*?)<\/sub>/g, '_$1')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"');
    }

    // The delimiters MathJax is told to look for in index.html. \$ is a real dollar sign, so it is stepped over.
    var FIND = /\\\$|\$\$[\s\S]+?\$\$|\$[^$]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/g;
    function body(m) {
      return m.replace(/^\$\$|\$\$$|^\$|\$$|^\\[(\[]|\\[)\]]$/g, '');
    }
    // Every piece of TeX under `node` becomes readable text that remembers its source. Nothing typeset is touched.
    function hold(node) {
      var w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
          acceptNode: function (t) {
            var p = t.parentNode;
            if (!/[$\\]/.test(t.nodeValue)) return NodeFilter.FILTER_REJECT;
            return p.closest && p.closest('mjx-container, .gs-tex, script, noscript, style, textarea, pre, code')
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_ACCEPT;
          },
        }),
        list = [];
      while (w.nextNode()) list.push(w.currentNode);
      list.forEach(function (t) {
        var v = t.nodeValue,
          last = 0,
          frag = null,
          m;
        FIND.lastIndex = 0;
        while ((m = FIND.exec(v))) {
          if (m[0] === '\\$') continue;
          frag = frag || document.createDocumentFragment();
          if (m.index > last) frag.appendChild(document.createTextNode(v.slice(last, m.index)));
          var sp = document.createElement('span');
          sp.className = 'gs-tex';
          sp.dataset.tex = m[0];
          sp.innerHTML = read(body(m[0]));
          frag.appendChild(sp);
          last = m.index + m[0].length;
        }
        if (!frag) return;
        if (last < v.length) frag.appendChild(document.createTextNode(v.slice(last)));
        t.parentNode.replaceChild(frag, t);
      });
    }
    function restore(node) {
      [].slice.call(node.querySelectorAll('.gs-tex')).forEach(function (sp) {
        var p = sp.parentNode;
        p.replaceChild(document.createTextNode(sp.dataset.tex), sp);
        p.normalize(); // MathJax looks for maths inside one text node
      });
    }
    function isReady() {
      var M = window.MathJax;
      return !!(M && M.typesetPromise && M.startup && M.startup.promise);
    }
    // MathJax asks for one typeset at a time; two overlapping calls can lose math
    var line = Promise.resolve(),
      waiting = {},
      autoKey = 0;
    function run(node) {
      line = line
        .then(function () {
          return window.MathJax.startup.promise;
        })
        .then(function () {
          restore(node);
          return window.MathJax.typesetPromise([node]);
        })
        .catch(function (e) {
          if (window.console) console.warn('maths stays as text', e);
          hold(node);
        });
      return line;
    }
    function flush() {
      var nodes = waiting;
      waiting = {};
      Object.keys(nodes).forEach(function (k) {
        run(nodes[k]);
      });
    }
    // key: nodes that replace each other (the host page's question, redrawn on every tap) keep one place in the wait
    function typeset(node, key) {
      if (!node) return Promise.resolve();
      hold(node);
      if (isReady()) return run(node);
      waiting[key || 'n' + ++autoKey] = node;
      if (rt.GSLoad) rt.GSLoad.mathjax(); // it calls flush when MathJax is in, on the first try or a later retry
      return Promise.resolve();
    }
    // This maths is leaving the page: MathJax lets go of it, so its list doesn't grow on every redraw. Only of it: the lesson's question
    // panel stays on MathJax's list.
    function forget(node) {
      if (!isReady()) return;
      line = line
        .then(function () {
          return window.MathJax.startup.promise;
        })
        .then(function () {
          window.MathJax.typesetClear([node]);
        })
        .catch(function () {});
    }
    rt.MathText = {
      read: read,
      forget: forget,
      flat: flat,
      hold: hold,
      typeset: typeset,
      ready: isReady,
      flush: flush,
    };
  })();
}
