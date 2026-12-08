// Ported from the old iframe player (js/lesson-core.js): the player code reads its globals from `rt` (../runtime.js).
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
  /* The format-5 lesson logic that both the player (js/lesson5.js, in the browser) and the validator
   * (tools/write_lesson.py, through tools/lesson_core_cli.js in node) use. One copy, so the two can never
   * disagree again (2026-10-22: the validator's Python copy kept "।" inside words and rejected faster-way
   * lines the player handles, and paid repairs "fixed" correct lessons).
   *
   * Pure functions only: no DOM, no audio, no network.
   *
   * `speakText` turns anything written on the board into the words a teacher says for it, so checks can
   * compare what is written with what is said. It follows the notation's own meaning, not lists of known
   * cases:
   *   - in maths notation every letter is its own symbol: $mg$ is "m g", $N_1$ is "N one", $Br^+$ is "B r plus"
   *   - \frac{a}{b} and a/b are "a by b", \sqrt{x} is "root x", x^2 "x square", x^3 "x cube"
   *   - numbers are said as English words (the lesson rule for both languages): 37.5 → "thirty seven point five"
   *   - \text{…} / \mathrm{…} hold words, said as words
   */
  (function (factory) {
    rt.LessonCore = factory();
  })(function () {
    'use strict';

    // ---------- language data: guides/language.json (ADR 0028) ----------
    // Every word, name and phrase (number words, how symbols are said, element symbols, the words matching ignores, the
    // player's own spoken lines) comes from that file, shared with the validator and the voice tools. Nothing
    // language-specific lives in code. The player loads it before the board starts (lesson5.js ready); node reads it
    // below when this file is required.
    var LANG = {},
      PHRASES = {},
      ELEM = /^$/,
      SUBS = {},
      CHARGE = {},
      ONES = [],
      TENS = [],
      NUMW = {},
      GREEK = {},
      WRITTEN = {},
      SAID = {},
      SYM = {},
      SAY = {},
      SAME = {},
      OPS = {},
      FILL = /^$/,
      STOP = /^$/,
      SUBRX = '',
      CHRX = '',
      CHCOUNT = '';
    function alt(list) {
      return (list || [])
        .map(function (w) {
          return String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        })
        .join('|');
    }
    function setLanguage(d) {
      LANG = d || {};
      var n = LANG.numbers || {},
        m = LANG.maths_said || {},
        f = LANG.formulas || {},
        mt = LANG.matching || {};
      ONES = n.ones || [];
      TENS = n.tens || [];
      NUMW = { hundred: n.hundred, thousand: n.thousand, point: n.point };
      GREEK = m.greek || {};
      WRITTEN = m.written || {};
      SAID = m.commands || {};
      SYM = m.symbols || {};
      SAY = m.words || {};
      ELEM = new RegExp('^(' + alt(f.elements) + ')$');
      SUBS = f.subscripts || {};
      CHARGE = f.charges || {};
      SUBRX = alt(Object.keys(SUBS));
      CHRX = alt(Object.keys(CHARGE));
      CHCOUNT = alt(f.charge_counts);
      SAME = mt.same || {};
      OPS = {};
      (mt.operators || []).forEach(function (w) {
        OPS[w] = 1;
      });
      FILL = new RegExp('^(' + alt(mt.filler) + ')$');
      STOP = new RegExp('^(' + alt(mt.stop) + ')$');
      Object.keys(PHRASES).forEach(function (k) {
        delete PHRASES[k];
      }); // same object: callers keep their reference
      Object.keys(LANG.phrases || {}).forEach(function (k) {
        if (k.charAt(0) !== '_') PHRASES[k] = LANG.phrases[k];
      });
    }
    function language() {
      return LANG;
    }
    // Where a mark written beside an atom goes, as a unit direction: `out` is the atom's outward direction, `dirs` the unit directions of the bonds drawn at it,
    // `d` how far out the mark's centre is written, `clear` the room it needs from every bond. First choice 42 degrees round from outward (the board's
    // old fixed spot); if a bond runs closer than `clear` to that (a ring atom with a substituent: the ring number sat on its bond, Q81), the nearest
    // angle round the atom that is clear, else the clearest. A bond pointing away (more than 90 degrees from the mark) is `d` away at the nearest.
    function atomMarkDir(out, dirs, d, clear) {
      var rot = function (deg) {
        var r = (deg * Math.PI) / 180;
        return { x: out.x * Math.cos(r) - out.y * Math.sin(r), y: out.x * Math.sin(r) + out.y * Math.cos(r) };
      };
      var room = function (u) {
        return (dirs || []).reduce(function (m, b) {
          var dot = u.x * b.x + u.y * b.y;
          return Math.min(m, dot > 0 ? d * Math.sqrt(Math.max(0, 1 - dot * dot)) : d);
        }, 1e9);
      };
      var best = rot(42),
        bestRoom = room(best);
      [-42, 60, -60, 78, -78, 96, -96, 114, -114, 132, -132, 150, -150, 180].forEach(function (deg) {
        if (bestRoom >= clear) return;
        var u = rot(deg),
          c = room(u);
        if (c > bestRoom + 0.5) {
          best = u;
          bestRoom = c;
        }
      });
      return { dir: best, room: bestRoom };
    }
    // Never wrap between a number and its unit ("1" then "L" on the next row, Q82: critic 10, 2026-11-12). The number and unit patterns are data
    // (guides/language.json `nowrap`). `glueUnits(words)`: the same list with a number and the unit after it as ONE word ("1 L") for a wrapper
    // that places words (the board's rows, the notes page); `glueText(text)`: the text with a no-break space between them, for a browser that
    // wraps for itself (the caption rows).
    function nowrap() {
      var d = LANG.nowrap || {};
      return d.number && d.unit ? { n: new RegExp(d.number), u: new RegExp(d.unit) } : null;
    }
    function glueUnits(words) {
      var nw = nowrap(),
        out = [];
      for (var i = 0; i < words.length; i++) {
        if (nw && nw.n.test(words[i]) && i + 1 < words.length && nw.u.test(words[i + 1])) {
          out.push(words[i] + ' ' + words[i + 1]);
          i++;
        } else out.push(words[i]);
      }
      return out;
    }
    function glueText(text) {
      var nw = nowrap();
      if (!nw) return String(text == null ? '' : text);
      return String(text == null ? '' : text).replace(/(\S+) (?=(\S+))/g, function (m, a, b) {
        return nw.n.test(a) && nw.u.test(b) ? a + '\u00a0' : m;
      });
    }
    // A text from the data with {name} filled in: language().board.correct + {answer: …} → "Correct: …"
    function fill(text, vals) {
      return String(text == null ? '' : text).replace(/\{(\w+)\}/g, function (m, k) {
        return vals && vals[k] != null ? vals[k] : '';
      });
    }

    // ---------- spoken words ----------
    function bare(w) {
      return String(w).replace(/[^\p{L}\p{N}\p{M}]/gu, '');
    } // a word without its punctuation, its capitals kept
    function norm(w) {
      return String(w)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}]/gu, '');
    }
    function tokens(say) {
      return String(say || '')
        .split(/\s+/)
        .filter(Boolean)
        .map(function (w) {
          var lat = (w.match(/[aeiouy]+/gi) || []).length,
            dev = (w.match(/[अ-औक-हक़-ॡ]/g) || []).length;
          return {
            w: w,
            n: norm(w),
            wt: Math.max(1, lat + dev * 0.8) + 0.3,
            brk: /[।.?!]$/.test(w) && sentEnd(w) ? 2 : /[,;:]$/.test(w) ? 1 : 0,
          }; // 2: a sentence's end, but not an abbreviation's dot (ADR 0076: the same rule as the pen's)
        });
    }
    // Word times for one spoken line. `at` finds a word or phrase ("B r"), {w, n} its nth time, {i} the
    // ith word (what alignParts returns).
    function Timing(words, dur) {
      this.words = words;
      this.dur = dur;
    }
    Timing.prototype.at = function (spec) {
      if (!spec) return null;
      if (spec.i != null) return this.words[spec.i] ? this.words[spec.i].s : null;
      var raw = (Array.isArray(spec) ? spec : spec.w).map(function (a) {
        return String(a).split(/\s+/).map(bare).filter(Boolean);
      });
      var alts = raw.map(function (ws) {
        return ws.map(norm).filter(Boolean);
      });
      var need = spec.n || 1,
        W = this.words;
      var same = function (t, a) {
        return t === a || (a.length >= 4 && t.indexOf(a) === 0);
      };
      var hits = [],
        exact = [];
      for (var i = 0; i < W.length; i++) {
        var hit = false,
          ex = false;
        alts.forEach(function (ws, j) {
          for (var k = 0; k < ws.length; k++) if (!W[i + k] || !same(W[i + k].n, ws[k])) return;
          if (!ws.length) return;
          hit = true;
          // the anchor as written, capitals and all ("Its"), against the word as said in the line (playerfix 2026-11-18, catalogue §5 item 3)
          if (
            !/\p{Lu}/u.test(raw[j].join('')) ||
            raw[j].every(function (r, k) {
              var w = bare(W[i + k].w);
              return w === r || (r.length >= 4 && w.indexOf(r) === 0);
            })
          )
            ex = true;
        });
        if (hit) hits.push(i);
        if (ex) exact.push(i);
      }
      // An anchor written with a capital ("Its", the sentence that starts with it) is the place where the line says it so: case-blind, it was the
      // first "its" ("has its two"), and the row was written a sentence early (Q76 gold). An alternative with no capital (lowercase, or a script
      // with no case: the Hinglish twin's word) is matched case-blind and counts as written. No such place at all: case-blind, as before.
      var pool = exact.length ? exact : hits;
      return pool.length >= need ? W[pool[need - 1]].s : null;
    };
    Timing.prototype.index = function (ms) {
      for (var i = this.words.length - 1; i >= 0; i--) if (ms >= this.words[i].s) return i;
      return -1;
    };
    function spread(toks, s, e, voiced) {
      var parts = voiced
        .filter(function (v) {
          return v.e > s && v.s < e;
        })
        .map(function (v) {
          return { s: Math.max(s, v.s), e: Math.min(e, v.e) };
        });
      if (!parts.length) parts = [{ s: s, e: e }];
      var vt = parts.reduce(function (a, p) {
          return a + p.e - p.s;
        }, 0),
        Wt =
          toks.reduce(function (a, t) {
            return a + t.wt;
          }, 0) || 1,
        acc = 0;
      function mapT(x) {
        var r = x * vt;
        for (var i = 0; i < parts.length; i++) {
          var d = parts[i].e - parts[i].s;
          if (r <= d) return parts[i].s + r;
          r -= d;
        }
        return e;
      }
      return toks.map(function (t) {
        var a = mapT(acc / Wt);
        acc += t.wt;
        return { w: t.w, n: t.n, s: a, e: mapT(acc / Wt) };
      });
    }
    function fallbackTiming(say, dur) {
      return new Timing(spread(tokens(say), dur * 0.03, dur * 0.97, [{ s: 0, e: dur }]), dur);
    }
    var TIMING_WARNED = {};
    function clipKey(p) {
      var m = /assets\/audio\/[^?#]*/.exec(String(p == null ? '' : p));
      return m ? m[0] : String(p == null ? '' : p);
    }
    function exactTiming(file, src, say, dur, warn) {
      try {
        if (!file || file.v !== 1 || !file.clips || typeof file.clips !== 'object' || src == null) return null;
        var clips = file.clips,
          key = Object.prototype.hasOwnProperty.call(clips, src) ? src : null;
        if (key == null) {
          var want = clipKey(src);
          key = Object.keys(clips).filter(function (k) {
            return clipKey(k) === want;
          })[0];
        }
        var entry = key == null ? null : clips[key];
        if (!entry || !Array.isArray(entry.words)) return null;
        var toks = tokens(say),
          bad = function (why) {
            if (warn && !TIMING_WARNED[key]) {
              TIMING_WARNED[key] = true;
              warn('timing: ' + why + ', guessed word times for this line: ' + key);
            }
            return null;
          };
        if (!toks.length || entry.words.length !== toks.length)
          return bad('' + entry.words.length + ' timed words for ' + toks.length + ' in the line');
        var prev = 0,
          words = [];
        for (var i = 0; i < toks.length; i++) {
          var w = entry.words[i],
            s = w && w[1],
            e = w && w[2];
          if (
            typeof s !== 'number' ||
            typeof e !== 'number' ||
            !isFinite(s) ||
            !isFinite(e) ||
            s < 0 ||
            e < s ||
            s < prev
          )
            return bad('word ' + i + ' has times out of order');
          prev = s;
          words.push({ w: toks[i].w, n: toks[i].n, wt: toks[i].wt, brk: toks[i].brk, s: s, e: e });
        }
        var last = words[words.length - 1].e,
          d = typeof dur === 'number' && isFinite(dur) && dur > 0 ? dur : last;
        if (last > d + 250) return bad('times run past the clip (' + last + ' > ' + d + ')');
        return new Timing(words, d);
      } catch (err) {
        return null;
      }
    }

    function seedDurs(file, clips, durs) {
      var n = 0;
      try {
        if (!file || file.v !== 1 || !file.clips || typeof file.clips !== 'object' || !clips || !durs) return 0;
        var byKey = {};
        Object.keys(file.clips).forEach(function (k) {
          var ck = clipKey(k);
          if (!Object.prototype.hasOwnProperty.call(byKey, ck)) byKey[ck] = file.clips[k];
        });
        Object.keys(clips).forEach(function (say) {
          var src = clips[say];
          if (typeof src !== 'string' || durs[src]) return;
          var entry = Object.prototype.hasOwnProperty.call(file.clips, src) ? file.clips[src] : byKey[clipKey(src)],
            d = entry && entry.dur;
          if (typeof d === 'number' && isFinite(d) && d > 0) {
            durs[src] = d;
            n++;
          }
        });
      } catch (err) {
        return n;
      }
      return n;
    }

    // ---------- spelled formulas (captions, names) ----------
    // `say` spells formulas for the voice ("B r plus", "C H three"); captions and names show Br⁺, CH₃.
    var PUNCT = '([,.;:?!।]*)$';
    // An ion's charge ("B r plus" → Br⁺) is read only in a chemistry question (2026-11-14, Q-rehearsal: a physics line's "C V plus R"
    // showed as "CV⁺ R"). Elements and subscripts stay everywhere; only "plus/minus" after a formula needs the subject. No subject
    // given (node tools, old callers) = read as before. The player sets it per lesson (lesson5.js Player, `into`).
    var CHARGED = true;
    function formulaScope(subject) {
      CHARGED = !subject || /chem/i.test(String(subject));
      return CHARGED;
    }
    function formulaAt(ws, i) {
      var t = '',
        j = i,
        n = 0,
        tail = '',
        two = false,
        extra = false,
        m,
        c;
      while (j < ws.length && !tail) {
        m = new RegExp('^([A-Za-z]+)' + PUNCT).exec(ws[j]);
        if (!m || !/^[A-Z]$/.test(m[1])) break;
        var el = null,
          nx = !m[2] && new RegExp('^([a-z])' + PUNCT).exec(ws[j + 1] || '');
        if (nx && ELEM.test(m[1] + nx[1])) {
          el = m[1] + nx[1];
          j += 2;
          tail = nx[2];
          two = true;
        } // "B r" → Br
        else if (ELEM.test(m[1])) {
          el = m[1];
          j += 1;
          tail = m[2];
        }
        if (!el) break;
        t += el;
        n++;
        // a number word as a subscript ("C H three" → CH₃) only in a chemistry question, as an ion's charge: in physics "C V three by two R" is
        // C_V and three halves, and a card title read "CV₃ by two R" (Q102 gold; playerfix 2026-11-18)
        if (!tail && CHARGED && SUBRX && (c = new RegExp('^(' + SUBRX + ')' + PUNCT).exec(ws[j] || ''))) {
          t += SUBS[c[1]];
          j++;
          tail = c[2];
          extra = true;
        }
      }
      if (!n) return null;
      var hy = t === 'H';
      if (
        !tail &&
        CHARGED &&
        CHRX &&
        (c = new RegExp('^(' + CHRX + ')' + PUNCT).exec(ws[j] || '')) &&
        (n > 1 || two || hy)
      ) {
        t += CHARGE[c[1]];
        j++;
        tail = c[2];
        extra = true;
      }
      if (n < 2 && !two && !(extra && hy)) return null; // a lone "B" or "C" is an option or a variable; "B r" is Br
      var SUP = { '₂': '²', '₃': '³', '₄': '⁴', '₅': '⁵', '₆': '⁶' };
      if (n === 1 && /[₂-₆][⁺⁻]$/.test(t)) t = t.slice(0, -2) + SUP[t.charAt(t.length - 2)] + t.slice(-1);
      else if (
        /[⁺⁻]$/.test(t) &&
        !tail &&
        CHCOUNT &&
        (c = new RegExp('^(' + CHCOUNT + ')' + PUNCT).exec(ws[j] || ''))
      ) {
        t = t.slice(0, -1) + SUP[SUBS[c[1]]] + t.slice(-1);
        j++;
        tail = c[2];
      }
      return { t: t + tail, a: i, b: j - 1 };
    }
    function capGroups(words) {
      var out = [],
        i = 0;
      while (i < words.length) {
        var g = formulaAt(words, i);
        if (g) {
          out.push(g);
          i = g.b + 1;
        } else {
          out.push({ t: words[i], a: i, b: i });
          i++;
        }
      }
      return out;
    }
    function pretty(text) {
      return capGroups(
        String(text || '')
          .split(/\s+/)
          .filter(Boolean),
      )
        .map(function (g) {
          return g.t;
        })
        .join(' ');
    }
    var SUBD = '₀₁₂₃₄₅₆₇₈₉',
      SUPD = '⁰¹²³⁴⁵⁶⁷⁸⁹';
    function boardText(text) {
      // CH₃ / Br⁺ → $CH_3$ / $Br^+$ so hand-TeX writes them
      return String(text).replace(/[A-Za-z]*[₀-₉⁰-⁹⁺⁻][A-Za-z₀-₉⁰-⁹⁺⁻]*/g, function (w) {
        return (
          '$' +
          w
            .replace(/[₀-₉]+/g, function (d) {
              return (
                '_' +
                d
                  .split('')
                  .map(function (c) {
                    return SUBD.indexOf(c);
                  })
                  .join('')
              );
            })
            .replace(/[⁰-⁹]*[⁺⁻]?/g, function (d) {
              return d
                ? '^{' +
                    d
                      .split('')
                      .map(function (c) {
                        return c === '⁺' ? '+' : c === '⁻' ? '-' : SUPD.indexOf(c);
                      })
                      .join('') +
                    '}'
                : '';
            }) +
          '$'
        );
      });
    }
    var SUPN = {
      '₀': '0',
      '₁': '1',
      '₂': '2',
      '₃': '3',
      '₄': '4',
      '₅': '5',
      '₆': '6',
      '₇': '7',
      '₈': '8',
      '₉': '9',
      '⁺': '+',
      '⁻': '-',
      '²': '2',
      '³': '3',
    };
    function termKey(t) {
      // "CH₃", "$CH_3$", "C H three" (via capGroups) → "ch3"; Br⁺ ≠ Br⁻ ≠ Br
      return String(t)
        .replace(/[₀-₉⁺⁻²³]/g, function (c) {
          return SUPN[c];
        })
        .replace(/\\[a-zA-Z]+/g, '')
        .replace(/[^\p{L}\p{M}\p{N}+\-]/gu, '')
        .toLowerCase();
    }

    // A drawn label's key for a SPOKEN word: he says "theta", the drawing's label is "θ" (termKey keeps both as they are, so a sentence naming
    // a Greek-letter label never matched it and the picture was never counted as used: no band on a phone, root cause 2026-11-17).
    // guides/language.json maths_said.written says which spoken name is which letter; any other key stays as it is.
    function labelKey(k) {
      return Object.prototype.hasOwnProperty.call(WRITTEN, k) ? termKey(WRITTEN[k]) : k;
    }

    // ---------- how a written thing is said ----------
    function intWords(n) {
      if (n < 20) return [ONES[n]];
      if (n < 100) return [TENS[Math.floor(n / 10)]].concat(n % 10 ? [ONES[n % 10]] : []);
      if (n < 1000)
        return (n >= 200 ? [ONES[Math.floor(n / 100)]] : []).concat([NUMW.hundred], n % 100 ? intWords(n % 100) : []);
      if (n < 1e6)
        return (n >= 2000 ? intWords(Math.floor(n / 1000)) : []).concat(
          [NUMW.thousand],
          n % 1000 ? intWords(n % 1000) : [],
        );
      return String(n)
        .split('')
        .map(function (d) {
          return ONES[+d];
        });
    }
    function numWords(s) {
      // "37.5" → thirty seven point five; ".5" → point five
      var m = /^(\d*)(?:\.(\d+))?$/.exec(String(s));
      if (!m) return [String(s)];
      var out = m[1] ? intWords(parseInt(m[1], 10)) : [];
      if (m[2])
        out = out.concat(
          [NUMW.point],
          m[2].split('').map(function (d) {
            return ONES[+d];
          }),
        );
      return out;
    }
    var WORDS_IN = {
      text: 1,
      mathrm: 1,
      textrm: 1,
      mathbf: 1,
      textbf: 1,
      operatorname: 1,
      mbox: 1,
      textit: 1,
      mathit: 1,
    };
    var SILENT = {
      left: 1,
      right: 1,
      quad: 1,
      qquad: 1,
      displaystyle: 1,
      limits: 1,
      big: 1,
      Big: 1,
      bigg: 1,
      ',': 1,
      ';': 1,
      '!': 1,
      ' ': 1,
      to: 1,
      rightarrow: 1,
      Rightarrow: 1,
      longrightarrow: 1,
      implies: 1,
      mathrm: 0,
    };

    // A small TeX reader: enough structure for how it's said (commands, {groups}, ^ and _), not for layout.
    function texAtoms(s) {
      var i = 0,
        out = [];
      function group() {
        // after "{"
        var depth = 1,
          j = i;
        while (j < s.length && depth) {
          if (s[j] === '\\') {
            j += 2;
            continue;
          }
          if (s[j] === '{') depth++;
          else if (s[j] === '}') depth--;
          j++;
        }
        var inner = s.slice(i, j - 1);
        i = j;
        return inner;
      }
      function arg() {
        // one argument: {group}, a command, or one character
        while (s[i] === ' ') i++;
        if (s[i] === '{') {
          i++;
          return group();
        }
        if (s[i] === '\\') {
          var m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i));
          i += m[0].length;
          return m[0];
        }
        return s[i++] || '';
      }
      while (i < s.length) {
        var c = s[i];
        if (c === '\\') {
          var m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i));
          i += m[0].length;
          var name = m[1];
          if (/^[dt]?frac$|^binom$/.test(name)) {
            var a = arg(),
              b = arg();
            out.push({ k: 'frac', a: a, b: b });
          } else if (name === 'sqrt') {
            var n = null;
            if (s[i] === '[') {
              var e = s.indexOf(']', i);
              n = s.slice(i + 1, e);
              i = e + 1;
            }
            out.push({ k: 'sqrt', n: n, a: arg() });
          } else if (WORDS_IN[name]) out.push({ k: 'words', a: arg() });
          else if (/^(vec|hat|bar|overline|underline|dot|ddot|tilde|overrightarrow|mathbf|boldsymbol)$/.test(name))
            out.push({ k: 'group', a: arg() });
          else out.push({ k: 'cmd', n: name });
        } else if (c === '{') {
          i++;
          out.push({ k: 'group', a: group() });
        } else if (c === '^' || c === '_') {
          i++;
          out.push({ k: c, a: arg() });
        } else if (/[0-9.]/.test(c)) {
          var d = /^\d*\.?\d+|^\d+/.exec(s.slice(i))[0];
          i += d.length;
          out.push({ k: 'num', v: d });
        } else if (/\s/.test(c)) i++;
        else {
          out.push({ k: 'ch', v: c });
          i++;
        }
      }
      return out;
    }
    function speakTex(s) {
      var atoms = texAtoms(String(s)),
        out = [];
      atoms.forEach(function (t) {
        if (t.k === 'num') out.push.apply(out, numWords(t.v));
        else if (t.k === 'frac') out.push.apply(out, speakTex(t.a).concat([SAY.by], speakTex(t.b)));
        else if (t.k === 'sqrt') out.push.apply(out, [SAY.root].concat(speakTex(t.a)));
        else if (t.k === 'words') out.push.apply(out, speakText(t.a));
        else if (t.k === 'group') out.push.apply(out, speakTex(t.a));
        else if (t.k === '_') out.push.apply(out, speakTex(t.a));
        else if (t.k === '^') {
          var a = String(t.a).trim();
          if (a === '2') out.push(SAY.square);
          else if (a === '3') out.push(SAY.cube);
          else if (/^\\circ$|^°$/.test(a)) out.push(SAY.degree);
          else if (/^[0-9]*[+\-−]$/.test(a)) {
            if (a.length > 1) out.push.apply(out, numWords(a.slice(0, -1)));
            out.push(a.slice(-1) === '+' ? SAY.plus : SAY.minus);
          } // a charge
          else out.push.apply(out, [SAY.power].concat(speakTex(a)));
        } else if (t.k === 'cmd') {
          if (GREEK[t.n]) out.push(GREEK[t.n] === 1 ? t.n.toLowerCase() : GREEK[t.n]);
          else if (SAID[t.n]) out.push.apply(out, SAID[t.n]);
          else if (!SILENT[t.n] && /^[a-zA-Z]+$/.test(t.n)) out.push(t.n.toLowerCase());
        } else if (t.k === 'ch') {
          if (/[A-Za-z]/.test(t.v))
            out.push(t.v.toLowerCase()); // every letter is its own symbol: mg = m g
          else if (SYM[t.v]) out.push.apply(out, SYM[t.v]);
        }
      });
      return out;
    }
    // A board string (text with $maths$) → the words said for it, in order
    function speakText(text) {
      var out = [];
      String(boardText(text))
        .split(/(\$[^$]+\$)/)
        .forEach(function (part) {
          if (!part) return;
          if (/^\$/.test(part)) {
            out.push.apply(out, speakTex(part.slice(1, -1)));
            return;
          }
          part.replace(/(\d*\.\d+|\d+)|([\p{L}\p{M}]+)|(\S)/gu, function (m, num, word, sym) {
            if (num) out.push.apply(out, numWords(num));
            else if (word) out.push(word.toLowerCase());
            else if (SYM[sym]) out.push.apply(out, SYM[sym]);
            return m;
          });
        });
      return out;
    }

    // Words that mean the same when spoken next to maths; matching compares these classes
    function canon(w) {
      var n = norm(w);
      return SAME[n] != null ? SAME[n] : n;
    }
    // How much a matched word says "this piece is being said now": symbols, numbers and content words
    // count fully; operator words a little; filler not at all
    function weight(w) {
      return !w ? 0 : OPS[w] ? 0.35 : FILL.test(w) ? 0 : 1;
    }

    // ---------- names on screen, and where help belongs ----------
    // The keys a visible thing is matched by when it's said. A name of one lowercase letter is a variable,
    // not a thing (null). "mg" (a short run of consonants) is also said "m g", so it gets both keys.
    function thingKeys(name) {
      var k = String(name).trim().split(/\s+/).map(termKey).filter(Boolean);
      if (!k.length || (k.length === 1 && k[0].length < 2 && !/^[A-Z]$/.test(String(name).trim()))) return null;
      var out = [k];
      if (k.length === 1 && /^[a-z]{2,3}$/.test(k[0]) && !/[aeiou]/.test(k[0])) out.push(k[0].split(''));
      return out;
    }
    // Is the spoken word at i (raw words of a line, punctuation kept) an ordinary English one-letter word, the article "a" or the pronoun "I",
    // rather than the name of a label (playerfix 2026-11-18)? It names a label only when nothing follows it in its sentence (its own punctuation,
    // or the line's end) or the next word is one a name is followed by (guides/language.json matching.word_letters: "I is", "A and B", "A पर").
    // "That's what I like to see", "a block of mass m", "A force acts": plain words, nothing pointed at, the picture not called up.
    function plainLetter(words, i) {
      var WL = (LANG.matching || {}).word_letters || {},
        w = String(words[i] == null ? '' : words[i]);
      if ((WL.letters || []).indexOf(norm(w)) < 0) return false;
      if (/[।.?!,;:]$/.test(w) || i + 1 >= words.length) return false;
      return (WL.name_next || []).indexOf(norm(words[i + 1])) < 0;
    }
    // Where an `at` anchor falls in a spoken line (its word index, as Timing.at finds it), or null: lets the validator
    // compare two anchors of one line (a laser must not point at a part before the word that draws it)
    function atIndex(spec, say) {
      if (!spec) return null;
      var T = new Timing(
        tokens(say).map(function (t, i) {
          return { w: t.w, n: t.n, s: i };
        }),
        0,
      );
      return T.at(spec);
    }
    // A spoken line as comparable keys: spelled formulas joined ("C H three" → ch3), the rest termKey'd
    function spokenKeys(text) {
      return capGroups(
        String(text || '')
          .split(/\s+/)
          .filter(Boolean),
      ).map(function (g) {
        return termKey(g.t);
      });
    }
    // Is an `at` anchor ([words] or {w, n}) spoken in this line? Same matching as Timing.at.
    function atFound(spec, say) {
      if (!spec) return true;
      var T = new Timing(
        tokens(say).map(function (t, i) {
          return { w: t.w, n: t.n, s: i };
        }),
        0,
      );
      return T.at(spec) != null;
    }
    // Does this spoken line draw? A `say` line draws when the sidecar's `draws` names it or a diagram starts on it. The player, the review
    // sheet and the validator read it here, so a line is a step in all of them or in none.
    function sayDraws(it, board) {
      if (!it || it.type !== 'say' || !it.id || !board) return false;
      var parts = board.draws && board.draws[it.id];
      if (parts && parts.length) return true;
      return (board.diagrams || (board.diagram ? [board.diagram] : [])).some(function (d) {
        return d && d.from === it.id;
      });
    }
    // "Stuck on a step?" placement (ADR 0014): a side stays on its host line if that line speaks its label's
    // words; else it moves to the line that does (rare words weigh most, the earliest wins). An ask counts its
    // choices and feedback too; a say line counts only if it draws (board = the sidecar): any other has no step to offer help on. label(sd)
    // gives the label text in the lesson's language. Returns {lineId: [side + {at, _host}]}.
    function lettersWithNumbers(text) {
      // what a line says as a letter and a number ("C two" → c2), the way it would be written
      var ws = String(text || '')
          .split(/\s+/)
          .filter(Boolean),
        out = [];
      ws.forEach(function (w, i) {
        var n = ONES.indexOf(termKey(ws[i + 1] || ''));
        if (/^[A-Za-z]$/.test(w) && n >= 0) out.push(termKey(w) + n);
      });
      return out;
    }
    // A route is one solution (ADR 0060): the main run's items, and each way's own. A help entry belongs to the route of its host line and is
    // matched only against that route's lines, so a help written for a way's line never moves onto the full solution's (and the other way
    // round). `ways` (optional, lists of items) names the other routes; without it every line is the main run's, exactly as before.
    function sayLines(items, board) {
      var lines = [];
      (function walk(its) {
        (its || []).forEach(function (it) {
          if (it.say && it.id && (it.type === 'write' || it.type === 'ask' || sayDraws(it, board))) {
            var said = [it.say]
              .concat(it.choices || [], it.right ? [it.right.say] : [], it.hint ? [it.hint.say] : [])
              .join(' ');
            lines.push({
              id: it.id,
              toks: spokenKeys(said),
              named: spokenKeys(it.board).concat(lettersWithNumbers(said)),
            });
          }
          (it.cases || []).forEach(function (c) {
            walk(c.items);
          });
        });
      })(items);
      return lines;
    }
    function placeSides(items, all, label, board, ways) {
      var routes = [sayLines(items, board)].concat(
          (ways || []).map(function (w) {
            return sayLines(w, board);
          }),
        ),
        out = {},
        lines = routes[0];
      var routeOf = function (host) {
        // the route a host line is in (the main run when no route holds it: old data)
        for (var r = 0; r < routes.length; r++)
          for (var i = 0; i < routes[r].length; i++) if (routes[r][i].id === host) return routes[r];
        return routes[0];
      };
      var has = function (toks, t) {
        for (var i = 0; i < toks.length; i++)
          if (toks[i] === t || (t.length >= 4 && toks[i].indexOf(t) === 0)) return toks[i];
        return null;
      };
      Object.keys(all || {}).forEach(function (host) {
        lines = routeOf(host);
        all[host].forEach(function (sd) {
          var words = spokenKeys(label(sd)).filter(function (w) {
            return w && w.length > 1 && !STOP.test(w);
          });
          var rate = function (L) {
            var score = 0,
              first = null;
            words.forEach(function (w) {
              var hit = has(L.toks, w);
              if (!hit) return;
              var df = lines.filter(function (M) {
                return has(M.toks, w);
              }).length;
              score += 1 / df;
              if (!first || df < first.df) first = { w: hit, df: df };
            });
            return { id: L.id, score: score, at: first && first.w };
          };
          var mine = lines
              .filter(function (L) {
                return L.id === host;
              })
              .map(rate)[0],
            best = mine;
          // the authored line names it, written or as a letter and a number ("C2" on the board, "C two" in his voice): it stays, offered when the line ends
          var own = lines.filter(function (L) {
              return L.id === host;
            })[0],
            named =
              own &&
              words.some(function (w) {
                return has(own.named, w);
              });
          if ((!mine || !mine.score) && !named)
            lines.forEach(function (L) {
              var r = rate(L);
              if (r.score > ((best && best.score) || 0) + 1e-9) best = r;
            });
          var place = sd.at || !best || !best.score ? host : best.id; // an explicit `at` from the data is respected
          (out[place] = out[place] || []).push(
            Object.assign({}, sd, { at: sd.at || (best && best.score ? [best.at] : null), _host: host }),
          );
        });
      });
      return out;
    }

    // ---------- small maths for diagrams ----------
    // A tiny, safe maths expression compiler for diagram plots: numbers, x, + - * / ^, ( ), pi, e and
    // sin cos tan sqrt abs exp log. No eval: a recursive-descent parser that returns f(x).
    // The one list of what a formula may say: the plotter reads it here, the validator and the writer's prompt ask for it
    // (exprNames), so none of them can drift.
    var EXPR_FN = {
      sin: Math.sin,
      cos: Math.cos,
      tan: Math.tan,
      sqrt: Math.sqrt,
      abs: Math.abs,
      exp: Math.exp,
      log: Math.log,
      floor: Math.floor,
      sign: Math.sign,
    };
    function exprNames() {
      return ['x', 'pi', 'e'].concat(Object.keys(EXPR_FN));
    }
    function compileExpr(src) {
      var s = String(src).replace(/\s+/g, ''),
        i = 0,
        FN = EXPR_FN;
      function peek() {
        return s.charAt(i);
      }
      // each step binds its own left and right side: with one shared `var`, "3*x/4" or "x-1+2" made a closure call itself forever
      function bin(op, l, r) {
        return function (x) {
          var u = l(x),
            v = r(x);
          return op === '+' ? u + v : op === '-' ? u - v : op === '*' ? u * v : u / v;
        };
      }
      function expr() {
        var a = term();
        while (peek() === '+' || peek() === '-') {
          var op = s.charAt(i++);
          a = bin(op, a, term());
        }
        return a;
      }
      function term() {
        var a = unary();
        while (peek() === '*' || peek() === '/') {
          var op = s.charAt(i++);
          a = bin(op, a, unary());
        }
        return a;
      }
      // a minus sign binds looser than ^, as in maths: -x^2 is -(x^2), a downward parabola, never (-x)^2. (It used to take the minus first, so every
      // "-x^2+3*x+3" was drawn as an upward curve: Q83's board showed a wrong graph, 2026-11-08.) An exponent may carry its own sign: 2^-1.
      function unary() {
        if (peek() === '-') {
          i++;
          var a = unary();
          return function (x) {
            return -a(x);
          };
        }
        return power();
      }
      function power() {
        var a = atom();
        if (peek() === '^') {
          i++;
          var b = unary(),
            l = a;
          return function (x) {
            return Math.pow(l(x), b(x));
          };
        }
        return a;
      }
      function atom() {
        var m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
        if (m) {
          i += m[0].length;
          var v = parseFloat(m[0]);
          return function () {
            return v;
          };
        }
        if (peek() === '(') {
          i++;
          var e = expr();
          i++;
          return e;
        }
        m = /^[a-z]+/.exec(s.slice(i));
        if (m) {
          i += m[0].length;
          if (m[0] === 'x')
            return function (x) {
              return x;
            };
          if (m[0] === 'pi')
            return function () {
              return Math.PI;
            };
          if (m[0] === 'e')
            return function () {
              return Math.E;
            };
          if (FN[m[0]]) {
            var arg = atom(),
              fn = FN[m[0]];
            return function (x) {
              return fn(arg(x));
            };
          }
        }
        throw new Error('plot: cannot read "' + src + '" at ' + i);
      }
      var f = expr();
      if (i < s.length) throw new Error('plot: cannot read "' + src + '" at ' + i);
      return f;
    }
    function movePath(d, fx, fy) {
      // absolute M/L/C/Q/Z only: each number pair is a point
      return String(d).replace(/(-?\d*\.?\d+)[\s,]+(-?\d*\.?\d+)/g, function (m, a, b) {
        return fx(+a).toFixed(1) + ' ' + fy(+b).toFixed(1);
      });
    }
    // How wide the board writes a string: Board.text's own arithmetic (js/board.js) on the font's letter widths
    // (M = {em, adv, glyphs: {char: advance}}, from the loaded font in the player, from tools/fonts/ in the
    // validator): each letter's advance plus a little air; _sub and ^sup at 0.62 size, a sup right after a sub
    // stacked above it. In $TeX$ a \command is written as about one letter (θ, π, →).
    // Unicode's raised and lowered characters (₄, ²⁺, ⁻) as the board's own _{…} and ^{…}, when a font can't write them: the same small
    // digit in the same hand, with no list of symbols to keep up. `has(ch)`: does a font have this character? One rule for the
    // board and for everything that measures it.
    function scriptChars(str, has) {
      var plain = function (run) {
        return run.normalize('NFKC').replace(/\u2212/g, '-');
      };
      var swap = function (mark) {
        return function (run) {
          return Array.from(run).every(has) ? run : mark + '{' + plain(run) + '}';
        };
      };
      return String(str)
        .replace(/[\u2080-\u209C]+/g, swap('_'))
        .replace(/[\u00B2\u00B3\u00B9\u2070\u2074-\u207F]+/g, swap('^'));
    }
    // The characters of a label no font has (outside $maths$, which has its own chain): they can't be written, so a scene using them is refused.
    function missingGlyphs(str, M) {
      var text = scriptChars(String(str).replace(/\$[^$]*\$/g, ''), function (c) {
        return M.glyphs[c] != null;
      })
        .replace(/[…’‘“”—]/g, '')
        .replace(/->/g, '')
        .replace(/[\s_^{}]/g, '');
      return Array.from(text).filter(function (c, i, a) {
        return M.glyphs[c] == null && a.indexOf(c) === i;
      });
    }
    function textWidth(str, size, M) {
      size = size || 40;
      var s = scriptChars(String(str), function (c) {
          return M.glyphs[c] != null;
        })
          .replace(/\$/g, '')
          .replace(/\^\s*\{?\s*\\circ\s*\}?/g, '°')
          .replace(/\\(sin|cos|tan|log|ln)(?![a-zA-Z])/g, '$1 ')
          .replace(/\\sqrt\s*\{([^{}]*)\}/g, function (m, x) {
            return '√' + (x.length > 1 ? '(' + x + ')' : x);
          }) // about as wide as the drawn root
          .replace(/\\[a-zA-Z]+/g, 'θ')
          .replace(/…/g, '...')
          .replace(/->/g, '→'),
        cx = 0,
        subStart = null;
      for (var i = 0; i < s.length; i++) {
        var ch = s[i];
        if ((ch === '_' || ch === '^') && i + 1 < s.length) {
          var m = s
            .slice(i + 1)
            .match(ch === '_' ? /^\{([^}]*)\}|^(\d+|[^\s\d{}_^])/ : /^\{([^}]*)\}|^(\d*[+\-]|\d+|[^\s\d{}_^+\-])/); // as Board.text
          if (m) {
            var sx = ch === '^' && subStart != null ? subStart : cx;
            cx = Math.max(cx, sx + textWidth(m[1] || m[2], size * 0.62, M) + size * 0.04);
            subStart = ch === '_' ? sx : null;
            i += m[0].length;
            continue;
          }
        }
        subStart = null;
        if (ch === '{' || ch === '}') continue;
        var adv = M.glyphs[ch] != null ? M.glyphs[ch] : M.glyphs['?'] != null ? M.glyphs['?'] : M.adv;
        cx += (adv * size) / M.em + size * 0.035;
      }
      return cx;
    }

    // ---------- what the player itself says (not from a lesson): voiced by tools/gen_voice.py like lesson lines ----------
    // (A wrong pick's verdict is said as it is written in red, before the reason: `reactions`, below. User, 2026-10-25: "it says nothing while
    // writing the wrong answer and does not say that it is wrong".)
    function phrases() {
      return PHRASES;
    }

    // ---------- what this student did with the question in the test ----------
    // One mapping, used by the launch card, the sticky note, the lesson's opening and its mistake lines, so they can't disagree. It comes
    // from the attempt's own status, never from a stand-in: a time of 0 used to mean "never opened" on the card only, while the note said
    // "You skipped this one" and the opening "You left this one" (83 of the 85 questions in js/data.js were never opened; audit 2026-11-10).
    //   unseen   never opened (notVisited), or no attempt data at all: nothing is claimed about the student
    //   skipped  opened and left (notAnswered, or any status that isn't an answer)
    //   correct  all the right options and no other (several right ones: a part of them is not correct), or a numerical answer that scored
    //   <id>     the wrong option they marked; `wrong` when there is none to name (a wrong value, or only some of several right options)
    function attemptState(q) {
      if (!q || q.status == null || q.status === 'notVisited') return 'unseen';
      if (q.status !== 'answered') return 'skipped';
      if (q.type === 'numerical') return q.marksScored > 0 ? 'correct' : 'wrong';
      var opts = q.options || [],
        marked = q.markedOptions || [];
      var right = opts
        .filter(function (o) {
          return o.isCorrect;
        })
        .map(function (o) {
          return o.id;
        });
      if (
        marked.length === right.length &&
        marked.every(function (id) {
          return right.indexOf(id) >= 0;
        })
      )
        return 'correct';
      return (
        marked.filter(function (id) {
          return opts.some(function (o) {
            return o.id === id && !o.isCorrect;
          });
        })[0] || 'wrong'
      );
    }
    function answered(kind) {
      return kind !== 'unseen' && kind !== 'skipped';
    } // did that state give an answer?

    // ---------- the end card's "Next" (2026-11-12, product critique idea 13): the next question of this test worth a look ----------
    // The student's own data decides, never a guess: a question is offered when its attemptState is in guides/language.json `next.offer`
    // (a wrong answer = `wrong`, `skipped`, `unseen`; a right one is not). Which one: the first such question AFTER this one in the test's
    // order (they walk the test as they took it), and only when none is left after it, the first such question before it (wrapping). The
    // indices come back in the order to try; the player takes the first with a lesson, so the button always opens something real.
    //   qs: the test's questions in the page's order; at: this question's index there (-1: not in it, every question is "after")
    function nextOrder(qs, at, offer) {
      offer = offer || (LANG.next || {}).offer || [];
      var want = function (q) {
        var s = attemptState(q);
        return offer.indexOf(s === 'unseen' || s === 'skipped' || s === 'correct' ? s : 'wrong') >= 0;
      };
      var out = [],
        n = (qs || []).length,
        i;
      for (i = at + 1; i < n; i++) if (want(qs[i])) out.push(i);
      for (i = 0; i < Math.min(at, n); i++) if (want(qs[i])) out.push(i);
      return out;
    }
    // Why that question: a key of `next.why` and what fills it, all from the attempt. A wrong option names the letters they marked (all of
    // them, as in the test); only part of several right ones is `partly`; a numerical answer names the value they entered, if the data has
    // it, else `wrong` (nothing to name).
    function nextReason(q) {
      var s = attemptState(q),
        opts = (q && q.options) || [],
        L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      if (s === 'unseen' || s === 'skipped' || s === 'correct') return { key: s, vals: {} };
      if (q.type === 'numerical' || q.type === 'integer' || !opts.length) {
        var v = q.inputValue == null ? '' : String(q.inputValue).trim();
        return v ? { key: 'value', vals: { value: v } } : { key: 'wrong', vals: {} };
      }
      var marked = q.markedOptions || [],
        letters = [],
        anyWrong = false;
      opts.forEach(function (o, i) {
        if (marked.indexOf(o.id) >= 0) {
          letters.push(L[i]);
          if (!o.isCorrect) anyWrong = true;
        }
      });
      if (!letters.length) return { key: 'wrong', vals: {} };
      return { key: anyWrong ? 'marked' : 'partly', vals: { letters: letters } };
    }

    // ---------- what he says the moment a student answers (ADR 0031): guides/language.json `reactions` ----------
    // A right-answer line may open with its own "Yes,", recorded or written. This takes it off, so the reaction can stand in for it:
    // only a yes word followed by punctuation ("Right angle…" stays). open: it opens with a yes word, split off or not.
    function splitVerdict(say, caption) {
      var yes = ((LANG.opening || {}).yes || []).map(function (w) {
        return String(w).toLowerCase();
      });
      function strip(t) {
        var m,
          s = String(t == null ? '' : t).trim(),
          cut = false;
        while ((m = /^([\p{L}\p{M}]+)[,.!।:;]+\s*/u.exec(s)) && yes.indexOf(m[1].toLowerCase()) >= 0) {
          s = s.slice(m[0].length);
          cut = true;
        }
        return { s: s, cut: cut };
      }
      var a = strip(say),
        first = (/^[\p{L}\p{M}]+/u.exec(String(say || '').trim()) || [''])[0].toLowerCase();
      return { open: yes.indexOf(first) >= 0, cut: a.cut, say: a.s, caption: strip(caption).s };
    }
    // A wrong-answer reason may end "So think again.": the same words on almost every line. This takes that ending off (the whole
    // sentence, or the last clause: "…has to be one, so think again."), and he says a varied retry line just before asking again.
    function splitClosing(say, caption) {
      var o = LANG.opening || {},
        words = (o.closing || []).join('|'),
        join = (o.closing_joiners || []).join('|');
      function strip(t) {
        var s = String(t == null ? '' : t).trim();
        if (!words) return { s: s, cut: false };
        var m = new RegExp('(^|[.!?।,;:])\\s*(?:(?:' + join + ')\\s+)?(?:' + words + ')\\s*([.!?।])?\\s*$', 'iu').exec(
          s,
        );
        if (!m || !m[1]) return { s: s, cut: false }; // nothing before it (the whole line is the ending), or it is part of a longer sentence
        return { s: s.slice(0, m.index) + (/[,;:]/.test(m[1]) ? m[2] || '.' : m[1]), cut: true };
      }
      var a = strip(say);
      return { cut: a.cut, say: a.s, caption: strip(caption).s };
    }
    // Which kind of reaction fits what this student just did, most specific first; `first` (right) or `first` (wrong) is always the
    // last resort. ctx: tries (misses on this ask), hinted, ms (thinking time, first try), streak (first-try rights in a row, this one
    // included), onlyLeft (every other option was ruled out), seen (answered before in this lesson: a rewind), lastMissed (the ask before this was missed), quickMs, slowMs, awayMs,
    // lastKind (kind of the last reaction), away (how long the ask was open with the student not on it: the tab hidden, the lesson paused, a help
    // card open; `ms` never counts that time).
    function reactionKinds(right, ctx) {
      if (!right)
        return ctx.tries > 1 ? ['again', 'gentle', 'first'] : ctx.lastMissed ? ['gentle', 'first'] : ['first'];
      if (ctx.tries > 0) return ctx.onlyLeft ? ['last', 'recovered', 'first'] : ['recovered', 'first']; // never "first look!" after a miss; no praise when nothing else was left to tap
      if (ctx.hinted || ctx.seen) return ['first']; // after a hint nothing was missed, so no "now it's right"; after a rewind they already know it, so no "straight away!"
      var out = [];
      if (ctx.streak >= 3 && ctx.streak % 3 === 0) out.push('streak');
      // "quick" only when it was quick by the wall clock too: back after ten minutes in another tab, a tap two seconds later is not "straight away"
      var away = ctx.away > 0 ? ctx.away : 0;
      if (ctx.ms != null && ctx.ms + away < ctx.quickMs) out.push('quick');
      else if (ctx.ms != null && ctx.ms > ctx.slowMs && ctx.ms + away < ctx.awayMs) out.push('thought'); // longer than awayMs: they may just have been away
      // the same remark twice running ("straight away!" "straight away!") is what sounded canned
      return out
        .filter(function (k) {
          return k !== ctx.lastKind;
        })
        .concat(['first']);
    }
    // A reaction for this moment: usable(entry) says whether it can be played. Of the kinds in order, the first with one usable; of
    // those, one not heard recently (recent: ids, newest last, kept by the player across lessons), else the one heard longest ago.
    function pickReaction(right, ctx, usable, recent, rnd) {
      var pool = (LANG.reactions || {})[right ? 'right' : 'wrong'] || {},
        kinds = ctx.kinds || reactionKinds(right, ctx),
        rand = rnd || Math.random;
      recent = recent || [];
      for (var i = 0; i < kinds.length; i++) {
        var list = (pool[kinds[i]] || []).filter(usable);
        if (!list.length) continue;
        return {
          kind: kinds[i],
          entry: freshest(
            list,
            function (e) {
              return e.en;
            },
            recent,
            rand,
          ),
        };
      }
      return null;
    }
    // Of `list`, one whose id (idOf) is not in `recent` (ids, newest last), else the one heard longest ago; ties at random. Shared by
    // the reactions and the opening lead-ins, so both follow one "never the one heard recently" rule.
    function freshest(list, idOf, recent, rand) {
      var fresh = list.filter(function (e) {
        return recent.indexOf(idOf(e)) < 0;
      });
      if (!fresh.length) {
        var at = list.map(function (e) {
            return recent.lastIndexOf(idOf(e));
          }),
          low = Math.min.apply(null, at);
        fresh = list.filter(function (e, n) {
          return at[n] === low;
        });
      }
      return fresh[Math.floor(rand() * fresh.length) % fresh.length];
    }

    // ---------- R30: the shared lead-in after a lesson's own opening line (guides/language.json `openings`) ----------
    // The student's time against the time the test allots this question (`timeAllotted`, real data in js/data.js; ADR 0013 item 7):
    // none = never got to it; rushed = well under it; long = well over it. The card, the sticky note and the opening use this one rule.
    function paceKind(taken, allotted) {
      var t = +taken || 0,
        set = +allotted || 0;
      if (!t) return 'unseen';
      if (!set) return 'normal';
      return t < Math.max(15, set * 0.25) ? 'rushed' : t > set * 1.3 && t - set > 30 ? 'long' : 'normal';
    }
    // Which set of lead-ins fits this student. state: LC.attemptState's word as the lesson branches on it ("correct" for whoever got it
    // right); o.partly: part of a several-correct answer; o.pace: paceKind. Fast/slow only for a right answer, from real time data.
    function openingKey(state, o) {
      o = o || {};
      if (state === 'unseen' || state === 'skipped') return state;
      if (o.partly) return 'partly';
      if (state === 'correct') return o.pace === 'rushed' ? 'right_quick' : o.pace === 'long' ? 'right_slow' : 'right';
      return 'wrong';
    }
    var OPENING_FALLBACK = { right_quick: 'right', right_slow: 'right' }; // a set with nothing usable falls back to the plain one
    // A line is usable when it is on and its condition holds: `only: "faster_way"` needs has.faster_way (the question's data has a quicker way)
    function openingOn(e, has) {
      return !!(e && typeof e.say === 'string' && e.say.trim()) && !e.off && (!e.only || !!(has && has[e.only]));
    }
    // One lead-in for `key` in `lang`, never one heard recently (recent: ids = the line itself, newest last), else the one heard longest ago.
    // usable(entry), optional: e.g. only a recorded one. Returns {key, entry} (key may be the fallback's) or null.
    function pickOpening(key, lang, has, usable, recent, rnd) {
      if (key === 'unseen') return null; // owner, 2026-11-17: a student who never opened the question hears no opening and no lead-in, whatever the data lists
      var all = LANG.openings || {},
        rand = rnd || Math.random;
      recent = recent || [];
      for (var k = key; k; k = OPENING_FALLBACK[k]) {
        var list = ((all[k] || {})[lang] || []).filter(function (e) {
          return openingOn(e, has) && (!usable || usable(e));
        });
        if (list.length)
          return {
            key: k,
            entry: freshest(
              list,
              function (e) {
                return e.say;
              },
              recent,
              rand,
            ),
          };
      }
      return null;
    }
    // A case's items with the lead-in: after its own opening line (its first `say`), or in that line's place when `replace` (a student
    // who marked part of a several-correct answer hears the skipped case: its own line is not theirs; one who never opened the question
    // hears no opening at all, P.caseFor).
    // The added line carries `shared` (its id in the heard list). A Hinglish line's caption is its English subtitle.
    function withLead(items, entry, lang, replace) {
      var line = { type: 'say', say: entry.say, caption: lang === 'hi' ? entry.caption || '' : '', shared: entry.say },
        done = false,
        out = [];
      (items || []).forEach(function (x) {
        if (done || !x || x.type !== 'say') {
          out.push(x);
          return;
        }
        done = true;
        if (!replace) out.push(x);
        out.push(line);
      });
      if (!done) out.unshift(line);
      return out;
    }
    function openingLines(lang) {
      // every lead-in still in use, in one language (the voice pipeline records each once)
      var out = [],
        all = LANG.openings || {};
      Object.keys(all).forEach(function (k) {
        if (k.charAt(0) === '_') return;
        ((all[k] || {})[lang] || []).forEach(function (e) {
          if (openingOn(e, { faster_way: true })) out.push(e.say.trim());
        });
      });
      return out;
    }
    // A phrase can be taken out in one language: "off": ["en"]. Its text stays, because a Hinglish
    // line's caption is its English, and so undo is one click.
    function reactionOn(e, lang) {
      return !!e[lang] && (e.off || []).indexOf(lang) < 0;
    }
    function reactionLines(lang) {
      // every line of the dictionary still in use, in one language (the voice pipeline)
      var out = [],
        R = LANG.reactions || {};
      ['right', 'wrong'].forEach(function (side) {
        Object.keys(R[side] || {}).forEach(function (k) {
          (R[side][k] || []).forEach(function (e) {
            if (reactionOn(e, lang)) out.push(e[lang]);
          });
        });
      });
      return out;
    }

    // ---------- the check-in's spoken lines (owner 2026-11-20; guides/language.json `checkin.lines`) ----------
    // What he says when he asks "understood so far?" (`ask`), when the student says something isn't clear (`choose`), before he explains
    // again from the line they picked (`explain`) and when they say yes (`yes`). Each kind has a few variations: one is picked at random,
    // never the one heard last (`freshest`, the reactions' rule; recent: the English lines heard, newest last, kept by the player). Voiced once
    // and shared by every lesson like the reactions (tools/gen_voice.py reaction_plans reads checkinLines).
    // `gender` (2026-11-22, per-teacher voices): a female teacher says a line's `<lang>_female` twin where the data gives one ("समझाती हूँ"
    // for "समझाता हूँ"), so her shared clips are recorded from it and the player (P.ciSay) says it; any other gender, or no twin, the line itself.
    function checkinLines(lang, gender) {
      var out = [],
        C = (LANG.checkin || {}).lines || {};
      Object.keys(C).forEach(function (k) {
        (C[k] || []).forEach(function (e) {
          var t = e && genderedLine(e, lang, gender);
          if (t) out.push(t);
        });
      });
      return out;
    }
    function genderedLine(e, lang, gender) {
      return (gender === 'female' && e[lang + '_female']) || e[lang] || null;
    }
    function pickCheckin(kind, lang, recent, rnd) {
      var list = (((LANG.checkin || {}).lines || {})[kind] || []).filter(function (e) {
        return e && e[lang];
      });
      if (!list.length) return null;
      return freshest(
        list,
        function (e) {
          return e.en || e[lang];
        },
        recent || [],
        rnd || Math.random,
      );
    }

    // ---------- one pen: the shared rules for how drawing and voice share a line (player + validator) ----------
    // faster: a sentence's drawing may go up to this much faster than natural to fit the sentence; slack: the voice pauses
    // at a sentence end only if more than this much of that sentence's drawing is left (ms); lead: text and diagram
    // parts may start this early when the pen is free (ms); write: board text speed vs Board.paceFor's careful pace;
    // refRate: the speaking rate (chars/s) the writing speed is set for (a slower line gets calmer writing, within
    // voiceRange); chars: natural writing speed in letters/s, for estimates before anything is drawn.
    // A lesson can override any of these in its sidecar: "behaviour": {"pen": {...}}.
    var PEN = { faster: 1.5, slack: 600, lead: 800, write: 0.6, refRate: 14, voiceRange: [0.8, 1.25], chars: 9 };
    function penOpts(over) {
      var o = {},
        k;
      for (k in PEN) o[k] = PEN[k];
      for (k in over || {}) o[k] = over[k];
      return o;
    }
    // How the writing pace follows this line's voice: the same drawing takes a little longer under a slow voice
    function voicePace(say, dur, pen) {
      var rate = (String(say || '').length / Math.max(dur, 1)) * 1000;
      return rate > 0 ? Math.min(pen.voiceRange[1], Math.max(pen.voiceRange[0], pen.refRate / rate)) : 1;
    }
    // The same rules, simulated before anything is drawn (the validator's prediction for a line): actions
    // [{t, nat, lead}] (t = word time, nat = natural ms) → {pauses: [{at, ms}], total}. The pen takes them in order,
    // each sentence's drawing at one speed (up to pen.faster) to fit the sentence, and the voice pauses only at a
    // sentence end for work left over.
    // Where a spoken line ends a sentence (ADR 0076): a word ending in . ? ! or the danda, except an abbreviation listed in guides/language.json
    // `sentence.abbreviations` ("conc. H N O three" is one sentence). The ONE place the player, the pen's plan and the validator ask; a word list is data.
    function sentEnd(word) {
      var w = String(word == null ? '' : word);
      if (!/[.?!।]["')]*$/.test(w)) return false;
      var list = (LANG.sentence && LANG.sentence.abbreviations) || [],
        bare = w.replace(/["')]+$/, '').toLowerCase();
      for (var i = 0; i < list.length; i++) if (String(list[i]).toLowerCase() === bare) return false;
      return true;
    }
    function penPlan(say, dur, actions, over) {
      var pen = penOpts(over),
        T = fallbackTiming(say, dur),
        vp = voicePace(say, dur, pen);
      var ends = T.words
        .filter(function (w) {
          return sentEnd(w.w);
        })
        .map(function (w) {
          return w.e;
        });
      if (!ends.length || ends[ends.length - 1] < dur - 400) ends.push(dur);
      // an action's time: given (t), or its anchor word (at) in this line, or a fraction of the line (frac), as the player does
      var timeOf = function (a) {
        if (a.t != null) return a.t;
        var t = a.at ? T.at(a.at) : null;
        return t != null ? t : a.frac != null ? a.frac * dur : null;
      };
      var acts = (actions || [])
        .filter(Boolean)
        .map(function (a) {
          return { t: timeOf(a), nat: (a.nat || 600) * vp, lead: a.lead || 0 };
        })
        .filter(function (a) {
          return a.t != null;
        })
        .sort(function (a, b) {
          return a.t - b.t;
        });
      var shift = 0,
        pen0 = 0,
        pauses = [],
        i = 0; // shift: how far the voice has fallen behind its recording (pauses)
      ends.forEach(function (b, k) {
        var mine = [];
        while (i < acts.length && acts[i].t <= b) mine.push(acts[i++]);
        if (!mine.length) return;
        var start = Math.max(pen0, mine[0].t - mine[0].lead + shift),
          room = b + shift - start;
        var work = mine.reduce(function (a, m) {
            return a + m.nat;
          }, 0),
          f = room > 0 ? Math.min(pen.faster, Math.max(1, work / room)) : pen.faster;
        pen0 = start + work / f;
        var over = pen0 - (b + shift);
        if (over > pen.slack && k < ends.length - 1) {
          pauses.push({ at: b, ms: Math.round(over) });
          shift += over;
        }
      });
      return {
        pauses: pauses,
        total: pauses.reduce(function (a, p) {
          return a + p.ms;
        }, 0),
        tail: Math.max(0, Math.round(pen0 - (dur + shift))),
      };
    }

    // ---------- room to take a line in: the pauses a teacher leaves (guides/language.json `pauses`; owner 2026-11-17) ----------
    // Before this a line ended on the clip's own ~0.25 s of quiet plus 160 ms, the same as the breath between two sentences inside it, so
    // lines ran into one another "without punctuation". The numbers are data: the TOTAL silence wanted at a place, in ms of the lesson's clock,
    // from where his voice stops. What is already quiet there is subtracted (pauseExtra), so a clip that pauses long is never stretched.
    //   sentence  between two sentences inside one clip      line   after a spoken line      step   after a row he has written
    //   idea      after the answer / a key point             ask    before a tap question    reply  after a short reaction (the default)
    // `over` (a lesson's behaviour.pauses) changes any key; {on: false} is no pause at all. Nothing here knows a lesson.
    function pauseSpec(over) {
      var out = {},
        k,
        d = LANG.pauses || {};
      for (k in d) if (k.charAt(0) !== '_') out[k] = d[k];
      for (k in over || {}) out[k] = over[k];
      return out;
    }
    // which pause follows a line of the lesson: `it` the item the line belongs to, `next` the item after it (none: null)
    function pauseKind(it, next) {
      if (!it) return null;
      if (it.type === 'ask') return null; // its own beat is the question: the choices come next, no wait for the student
      if (next && next.type === 'ask') return 'ask';
      if (it.reveal) return 'idea'; // the answer is out: let it sink in before the key points
      if (it.takeaway) return next ? 'idea' : null; // the last key point: the end card follows, nothing to wait for
      return it.type === 'write' ? 'step' : 'line';
    }
    // the silence wanted after a line of kind `kind` whose speech lasted speechMs: its own number, plus a little more for a long line
    function pauseWant(spec, kind, speechMs) {
      if (!spec || spec.on === false || !kind) return 0;
      var base = +spec[kind];
      if (!(base > 0)) return 0;
      if (kind === 'sentence' || kind === 'reply') return base;
      return base + Math.min(+spec.maxMore || 0, ((+spec.perSecond || 0) * Math.max(0, speechMs)) / 1000);
    }
    // what must still be added to the silence already there
    function pauseExtra(want, have) {
      return Math.max(0, Math.round(want - Math.max(0, have || 0)));
    }

    // ---------- a board line in the parts a teacher writes one at a time (ADR 0046) ----------
    // A line often holds several steps ("f(−x) = … = … = f(x)", "r = A/2 = 45°, i = … = 60°", "C₂, C₆ → 4 H, 1 type"). A teacher
    // writes each step as he says it, not the whole chain before he explains the first. The steps are read from the notation
    // itself, never from lists of cases: a relation at the top level of the maths (outside braces and brackets) starts the next
    // step of a chain (the first relation keeps its equation whole: "f(−x) = …"), and a separator starts a new statement (a top-
    // level comma in maths; a comma, colon or semicolon in words; an arrow). `boardSteps` returns every place a step could start,
    // in reading order, each {kind: "rel" | "sep" | "arrow", keep}: the player finds the same places in the written ink (Board
    // line `stepsAt`) and uses them only if both agree on how many there are, so a line it can't read is written as before.
    // One table for both sides (ADR 0046): what starts a step, as TeX writes it and as the ink holds it. Each mark: the character
    // MathJax writes (what Board line `steps()` sees in the laid-out maths), the TeX commands that write it (what `texSteps` sees
    // in the text; the character itself, typed into TeX, is read too) and its kind. The two sides used to keep a list each and
    // disagreed (\Longrightarrow on one side only, a typed ≈ seen by the ink only): a line on which they disagree is written in one
    // go, so a missing mark never breaks a lesson, it only loses its steps. A new relation goes here, once.
    var STEP_MARKS = [
      { ch: '=', tex: [], kind: 'rel' },
      { ch: '<', tex: ['lt'], kind: 'rel' },
      { ch: '>', tex: ['gt'], kind: 'rel' },
      { ch: '\u2248', tex: ['approx'], kind: 'rel' },
      { ch: '\u2264', tex: ['le', 'leq'], kind: 'rel' },
      { ch: '\u2265', tex: ['ge', 'geq'], kind: 'rel' },
      { ch: '\u2A7D', tex: ['leqslant'], kind: 'rel' },
      { ch: '\u2A7E', tex: ['geqslant'], kind: 'rel' },
      { ch: '\u2260', tex: ['ne', 'neq'], kind: 'rel' },
      { ch: '\u2261', tex: ['equiv'], kind: 'rel' },
      { ch: '\u221D', tex: ['propto'], kind: 'rel' },
      { ch: '\u226B', tex: ['gg'], kind: 'rel' },
      { ch: '\u226A', tex: ['ll'], kind: 'rel' },
      { ch: '\u223C', tex: ['sim'], kind: 'rel' },
      { ch: '\u2243', tex: ['simeq'], kind: 'rel' },
      { ch: '\u2245', tex: ['cong'], kind: 'rel' },
      { ch: '\u2234', tex: ['therefore'], kind: 'rel' },
      { ch: '\u2235', tex: ['because'], kind: 'rel' },
      { ch: '\u2192', tex: ['to', 'rightarrow'], kind: 'arrow' },
      { ch: '\u27F6', tex: ['longrightarrow'], kind: 'arrow' },
      { ch: '\u21D2', tex: ['Rightarrow'], kind: 'arrow' },
      { ch: '\u27F9', tex: ['Longrightarrow', 'implies'], kind: 'arrow' },
      { ch: '\u21D4', tex: ['Leftrightarrow'], kind: 'arrow' },
      { ch: '\u27FA', tex: ['Longleftrightarrow', 'iff'], kind: 'arrow' },
      { ch: '\u2194', tex: ['leftrightarrow'], kind: 'arrow' },
      { ch: '\u21CC', tex: ['rightleftharpoons'], kind: 'arrow' },
      { ch: ',', tex: [], kind: 'sep' },
    ];
    var STEP_CH = {},
      STEP_CMD = {};
    STEP_MARKS.forEach(function (m) {
      STEP_CH[m.ch] = m.kind;
      m.tex.forEach(function (c) {
        STEP_CMD[c] = m.kind;
      });
    });
    function stepMarks() {
      return STEP_MARKS.map(function (m) {
        return { ch: m.ch, tex: m.tex.slice(), kind: m.kind };
      });
    }
    function stepKind(ch) {
      return STEP_CH.hasOwnProperty(ch) ? STEP_CH[ch] : null;
    } // the kind of a written character, or null
    function texSteps(tex) {
      var out = [],
        depth = 0;
      for (var i = 0; i < tex.length; i++) {
        var c = tex[i];
        if (c === '\\') {
          var m = /^\\([a-zA-Z]+|.)/.exec(tex.slice(i));
          if (m[1] === '{' || m[1] === '}') {
            depth += m[1] === '{' ? 1 : -1;
            i += 1;
            continue;
          } // \{ \} are brackets
          if (depth === 0 && STEP_CMD.hasOwnProperty(m[1]))
            out.push({ kind: STEP_CMD[m[1]], at: i, end: i + m[0].length });
          i += m[0].length - 1;
          continue;
        }
        if (c === '{' || c === '(' || c === '[') depth++;
        else if (c === '}' || c === ')' || c === ']') depth--;
        else if (depth === 0 && stepKind(c) === 'sep') out.push({ kind: 'sep', at: i + 1 });
        else if (depth === 0 && stepKind(c)) out.push({ kind: stepKind(c), at: i, end: i + 1 });
      }
      return out;
    }
    function textSteps(text) {
      // a comma, colon or semicolon that ends a phrase (followed by a space, or the end); an arrow
      var out = [],
        s = String(text).replace(/->/g, '→');
      for (var i = 0; i < s.length; i++) {
        if (/[,:;]/.test(s[i]) && (i === s.length - 1 || /\s/.test(s[i + 1]))) out.push({ kind: 'sep', at: i + 1 });
        else if (stepKind(s[i]) === 'arrow') out.push({ kind: 'arrow', at: i }); // an arrow in words (→, ⇒, ⇌ …), as the ink reads it
      }
      return out;
    }
    // The board line's text, with the places a step could start. {parts: [{t}], steps: [{kind, keep}]}; parts are the line's
    // text between kept steps (what is matched against the voice), steps are all candidates in reading order.
    function boardSteps(board) {
      var cands = [],
        src = String(board || '');
      var pos = 0;
      src.split(/(\$[^$]+\$)/).forEach(function (seg) {
        if (!seg) return;
        var isTex = /^\$/.test(seg),
          body = isTex ? seg.slice(1, -1) : seg,
          off = pos + (isTex ? 1 : 0);
        (isTex ? texSteps(body) : textSteps(body)).forEach(function (c) {
          cands.push({ kind: c.kind, at: off + c.at, end: off + (c.end != null ? c.end : c.at), tex: isTex, seg: pos });
        });
        pos += seg.length;
      });
      // the first relation of a statement keeps its equation whole; each later relation, a separator and an arrow start a step
      // a maths part of its own after words ("… for $x \le -1$ or $x \ge 3$") is its own statement: its first relation is not a step
      var rels = 0,
        cuts = [],
        seg = null;
      cands.forEach(function (c) {
        var later = c.kind === 'rel' && seg != null && c.seg !== seg && rels > 0; // a relation in a later maths part of the same statement: a condition
        seg = c.seg;
        if (c.kind === 'sep') {
          rels = 0;
          c.keep = true;
        } else if (c.kind === 'arrow') {
          rels = 0;
          c.keep = true;
        } else if (later) c.keep = false;
        else {
          c.keep = true;
          c.subject = ++rels === 1;
        } // the first relation of a statement ends its subject ("I_{sq} ="), each later one a step
        if (c.keep) cuts.push(c);
      });
      // the text of each step; a step that says almost nothing ("(C)", "so", a lone "=") joins the one before it
      var parts = [],
        start = 0,
        at = cuts
          .map(function (c) {
            return c.subject ? c.end : c.at;
          })
          .concat([src.length]); // a subject keeps its "=": "I_{sq} ="
      function texOf(a, b) {
        // src[a, b) as board text: $…$ closed and reopened where the cut is inside maths
        var t = src.slice(a, b),
          before = (src.slice(0, a).match(/\$/g) || []).length;
        if (before % 2) t = '$' + t;
        if ((t.match(/\$/g) || []).length % 2) t += '$';
        return t
          .replace(/\$\s*\$/g, '')
          .replace(/\$\s*,?\s*(\\[ ,;!]|\\quad)+/g, '$')
          .trim();
      }
      at.forEach(function (b, k) {
        parts.push({ t: texOf(start, b), cut: k ? cuts[k - 1] : null, subject: !!(cuts[k] && cuts[k].subject) });
        start = b;
      });
      var merged = [];
      parts.forEach(function (p) {
        var said = speakText(p.t).filter(function (w) {
          return weight(canon(w));
        });
        if (merged.length && !said.length) {
          merged[merged.length - 1].t += ' ' + p.t;
          if (p.cut) p.cut.keep = false;
        } else merged.push({ t: p.t, subject: p.subject });
      });
      var many = merged.length > 1;
      return {
        parts: many ? merged : [{ t: src }],
        steps: cands.map(function (c) {
          return { kind: c.kind, keep: !!c.keep && many, after: !!c.subject };
        }),
      };
    }
    // When the voice says each part: each part goes to one sentence of the line, in order (a part may share a sentence with the
    // one before), choosing the sentences whose words best match what the part says. A word the line says in many sentences
    // ("x", "f") tells little about which one, so rare words weigh most; the board's order is the speech's order, so a gentle
    // pull keeps part j near its share of the line; with more sentences than parts, two parts in one sentence cost a little.
    // The pen starts when that clause starts. Returns [{i: spoken word index, sent, score}] (Timing.at({i}) gives its time).
    function sameWord(a, b) {
      return (
        a === b ||
        (b.length >= 5 && a.indexOf(b.slice(0, b.length - 1)) === 0) ||
        (a.length >= 5 && b.indexOf(a.slice(0, a.length - 1)) === 0)
      );
    }
    function alignParts(all, say) {
      // a statement's subject ("I_{sq} =") is written as he starts on it: at the line's start when it opens the line, otherwise with
      // the step after it. Only the steps that bring something are matched to the words.
      var parts = all.filter(function (p, k) {
        return !(p.subject && k + 1 < all.length);
      });
      if (parts.length === all.length) return alignSteps(parts, say);
      var got = alignSteps(parts, say),
        out = [],
        j = 0;
      all.forEach(function (p, k) {
        out.push(p.subject && k + 1 < all.length ? null : got[j++]);
      });
      for (var k = out.length - 1; k >= 0; k--)
        if (!out[k])
          out[k] =
            k === 0 ? { i: 0, sent: 0, score: 0, subject: true } : Object.assign({}, out[k + 1], { subject: true });
      // A subject that opens the line waits for ITS word, not the line's start (Q76 depth2b, 2026-11-17: "r =" was written 7 s before "so r is A by
      // two", the rest of the line, and hung there). It is written where he first says the subject's own symbol, at the start of that clause, and
      // never later than the step after it; if he never says it before that step, it is written with that step.
      if (all[0].subject && all.length > 1 && out[1]) {
        var T = tokens(say),
          sw = speakText((/^\$?([^$=]*?)=/.exec(all[0].t) || [0, ''])[1])
            .map(canon)
            .filter(function (w) {
              return w;
            }),
          at0 = out[1].i,
          hit = -1;
        for (var q = 0; q <= at0 && hit < 0 && sw.length; q++)
          if (
            sw.some(function (w) {
              return sameWord(canon(T[q].w), w);
            })
          )
            hit = q; // any word of the subject ("m g" is said as two words, written mg)
        if (hit >= 0) {
          while (hit > 0 && !T[hit - 1].brk) hit--;
        }
        out[0] = Object.assign({}, out[0], { i: hit >= 0 ? hit : at0, sent: hit >= 0 ? out[0].sent : out[1].sent });
      }
      // keep each step on a later word than the one before it (a subject shares its step's word: the pen writes them in order)
      for (k = 1; k < out.length; k++)
        if (out[k].i < out[k - 1].i) out[k] = Object.assign({}, out[k], { i: out[k - 1].i });
      return out;
    }
    function alignSteps(parts, say) {
      var T = tokens(say),
        W = T.map(function (t) {
          return canon(t.w);
        }),
        S = [],
        s0 = 0,
        n = parts.length;
      T.forEach(function (t, i) {
        if (t.brk === 2 || i === T.length - 1) {
          S.push({ a: s0, b: i });
          s0 = i + 1;
        }
      });
      var m = S.length;
      if (!n || !m)
        return parts.map(function () {
          return { i: 0, sent: 0, score: 0 };
        });
      // a step's subject (what stands before its "=": "I_disc =") is what he restates in a conclusion ("so I of the disc is …"), so it
      // says little about when the step is written; what it brings (after the "=") says more. Subject words count a third.
      var subj = parts.map(function (p) {
        var m = /^\$?([^$=]*?)=/.exec(p.t);
        return m && !/^\s*$/.test(m[1])
          ? speakText(m[1])
              .map(canon)
              .filter(function (w) {
                return w && weight(w);
              }).length
          : 0;
      });
      var words = parts.map(function (p) {
        return speakText(p.t)
          .map(canon)
          .filter(function (w) {
            return w && weight(w);
          });
      });
      var inSent = function (w) {
        var c = 0;
        S.forEach(function (s) {
          for (var q = s.a; q <= s.b; q++)
            if (sameWord(W[q], w)) {
              c++;
              return;
            }
        });
        return c || 1;
      };
      var sc = words.map(function (ws) {
        return S.map(function (s) {
          var used = {},
            v = 0,
            first = null;
          // the pen starts when he starts saying a step: its first words weigh most ("m g cos theta" is said a sentence before "= m v square by R")
          var ns = subj[words.indexOf(ws)] || 0;
          ws.forEach(function (w, k) {
            var lead = (k < ns ? 0.33 : 1) * (1 - (0.6 * k) / Math.max(1, ws.length - 1));
            for (var q = s.a; q <= s.b; q++)
              if (!used[q] && sameWord(W[q], w)) {
                used[q] = 1;
                v += (weight(w) / inSent(w)) * lead;
                if (first == null || q < first) first = q;
                break;
              }
          });
          return { v: v, first: first };
        });
      });
      var share = m > n ? 0.5 : 0.1,
        prior = function (j, k) {
          return -0.25 * Math.abs((k + 0.5) / m - (j + 0.5) / n);
        };
      var NEG = -1e9,
        best = [],
        from = [],
        j,
        k,
        q;
      for (j = 0; j <= n; j++) {
        best.push([]);
        from.push([]);
        for (k = 0; k < m; k++) {
          best[j].push(NEG);
          from[j].push(-1);
        }
      }
      for (k = 0; k < m; k++) best[1][k] = sc[0][k].v + prior(0, k);
      for (j = 1; j < n; j++)
        for (k = 0; k < m; k++) {
          var bv = NEG,
            bk = -1;
          for (q = 0; q <= k; q++) {
            var v = best[j][q] - (q === k ? share : 0);
            if (v > bv) {
              bv = v;
              bk = q;
            }
          }
          best[j + 1][k] = bv + sc[j][k].v + prior(j, k);
          from[j + 1][k] = bk;
        }
      var kk = 0;
      for (q = 0; q < m; q++) if (best[n][q] > best[n][kk]) kk = q;
      var sent = [];
      for (j = n; j >= 1; j--) {
        sent[j - 1] = kk;
        kk = from[j][kk];
      }
      var prevI = -1;
      return parts.map(function (p, jj) {
        // a step he never says in words is written at once after the one before (the line's start for the first), as before: holding
        // it for a guessed sentence left the board empty while he talked (2026-11-10)
        var s = S[sent[jj]],
          hit = sc[jj][sent[jj]];
        if (!hit.v) {
          prevI = Math.min(prevI + 1, T.length - 1);
          return { i: Math.max(0, prevI), sent: sent[jj], score: 0 };
        }
        var i = hit.first;
        while (i > s.a && i - 1 > prevI && !T[i - 1].brk) i--; // the pen starts when the clause starts
        if (i <= prevI) i = Math.min(prevI + 1, T.length - 1); // never before the part written ahead of it
        prevI = i;
        return { i: i, sent: sent[jj], score: Math.round(hit.v * 100) / 100 };
      });
    }

    // ---------- his hand (ADR 0046) ----------
    // Every `hands` entry of a sidecar, wherever it sits (a line, a mistake, a point), with where it came from: the player, the
    // validator and the review sheet read them here.
    function handsIn(board) {
      var out = [];
      [
        ['lines', 'lines'],
        ['mistakes', 'mistakes'],
        ['points', 'points'],
      ].forEach(function (k) {
        var group = (board && board[k[0]]) || {};
        Object.keys(group).forEach(function (id) {
          ((group[id] && group[id].hands) || []).forEach(function (h, i) {
            out.push({ h: h, where: k[1] + '.' + id + '.hands[' + i + ']', key: id });
          });
        });
      });
      return out;
    }
    // Scene parts only his hand draws: a `hands` sketch names them and no `draws` shows them. They are never part of the
    // picture itself (the player draws them in laser ink and rubs them out), and they count as named for `slots`.
    function handSketchParts(board) {
      var shown = {},
        out = {};
      Object.keys((board && board.draws) || {}).forEach(function (id) {
        (board.draws[id] || []).forEach(function (p) {
          (p.show || []).forEach(function (n) {
            shown[n] = 1;
          });
        });
      });
      handsIn(board).forEach(function (x) {
        if (x.h.do === 'sketch')
          (x.h.show || []).forEach(function (n) {
            if (!shown[n]) out[n] = 1;
          });
      });
      return out;
    }

    // The scene without the parts only his hand draws: the picture itself is laid out from this, so a helper can never move a
    // label or change the picture (a normal next to "glass, μg = √2" moved that label 27 units when they were laid out together).
    // Any list entry whose id is a hand-only part is left out, whatever the scene family, and any entry of a hand-only `group` (a
    // sketch's pieces drawn as one part: Q79's "rough" lines and its "bit" of r, x and y). Kept by their id alone, a group's pieces were
    // laid out inside the picture, so it was never the picture alone (rehearsal 4, 2026-11-12).
    function withoutParts(scene, drop) {
      var gone = function (x) {
        return x && typeof x === 'object' && ((x.id != null && drop[x.id]) || (x.group != null && drop[x.group]));
      };
      if (Array.isArray(scene))
        return scene
          .filter(function (x) {
            return !gone(x);
          })
          .map(function (x) {
            return withoutParts(x, drop);
          });
      if (scene && typeof scene === 'object') {
        var o = {};
        Object.keys(scene).forEach(function (k) {
          o[k] = withoutParts(scene[k], drop);
        });
        return o;
      }
      return scene;
    }
    function placeItem(it, at, sc, rot) {
      // move/scale/turn a diagram item (preset or group child) into place
      var o = JSON.parse(JSON.stringify(it)),
        ra = ((rot || 0) * Math.PI) / 180,
        cs = Math.cos(ra),
        sn = Math.sin(ra);
      var P = function (p) {
        return [at[0] + (p[0] * cs - p[1] * sn) * sc, at[1] + (p[0] * sn + p[1] * cs) * sc];
      };
      if (o.type === 'rect' && rot) {
        // a turned box is a closed path (a block on an incline); it keeps its tags
        var d =
          'M' +
          o.x +
          ' ' +
          o.y +
          ' L' +
          (o.x + o.w) +
          ' ' +
          o.y +
          ' L' +
          (o.x + o.w) +
          ' ' +
          (o.y + o.h) +
          ' L' +
          o.x +
          ' ' +
          (o.y + o.h) +
          ' Z';
        ['x', 'y', 'w', 'h'].forEach(function (k) {
          delete o[k];
        });
        o.type = 'path';
        o.d = d;
      }
      ['from', 'to', 'c', 'origin', 'at'].forEach(function (k) {
        if (Array.isArray(o[k])) o[k] = P(o[k]);
      });
      if (o.pts) o.pts = o.pts.map(P);
      if (o.box) {
        var b0 = P(o.box);
        o.box = [b0[0], b0[1], o.box[2] * sc, o.box[3] * sc];
      }
      if (o.d)
        o.d = String(o.d).replace(/(-?\d*\.?\d+)[\s,]+(-?\d*\.?\d+)/g, function (m, a, b) {
          var q = P([+a, +b]);
          return q[0].toFixed(1) + ' ' + q[1].toFixed(1);
        });
      if (o.type === 'rect') {
        o.x = at[0] + o.x * sc;
        o.y = at[1] + o.y * sc;
        o.w *= sc;
        o.h *= sc;
      } else
        ['r', 'rx', 'ry', 'h'].forEach(function (k) {
          if (typeof o[k] === 'number') o[k] *= sc;
        });
      if (typeof o.size === 'number') o.size *= Math.sqrt(sc); // text stays readable when a part is shrunk
      if (o.type === 'plot') {
        o.sx = (o.sx || 1) * sc;
        o.sy = (o.sy || 1) * sc;
      }
      if (o.type === 'axes') {
        o.x = o.x.map(function (v) {
          return v * sc;
        });
        o.y = o.y.map(function (v) {
          return v * sc;
        });
      }
      if (o.type === 'group' || o.type === 'use') {
        o.scale = (o.scale || 1) * sc;
        o.rotate = (o.rotate || 0) + (rot || 0);
      }
      if (o.type === 'molecule' && o.bond) o.bond *= sc;
      return o;
    }

    // ---------- exam routes (ADR 0024): `faster` and `faster.also`, and which one a student is offered first ----------
    // Only real data decides. Not right (wrong, skipped, never reached): a way that knocks options out goes first,
    // because it gets you to the answer even when you couldn't finish the solve. Right: the shortest way first (by
    // spoken length), since speed is what they can still gain. Ties keep the lesson's own order.
    function entityText(t) {
      return String(t)
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&#(\d+);/g, function (m, n) {
          return String.fromCharCode(+n);
        })
        .replace(/&amp;/gi, '&');
    }
    function imgOf(tag) {
      var src = /\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag),
        w = /width\s*:\s*(\d+(?:\.\d+)?)px/i.exec(tag) || /\bwidth\s*=\s*"?(\d+)/i.exec(tag);
      return src ? { src: entityText(src[2] != null ? src[2] : src[3]), w: w ? Math.round(+w[1]) : 0 } : null;
    }
    function questionParts(html) {
      var out = [],
        text = '',
        cell = null,
        row = null,
        table = null,
        head = false;
      var flush = function () {
        var t = text.replace(/\s+/g, ' ').trim();
        text = '';
        if (t) out.push({ text: t });
      };
      var s = String(html == null ? '' : html).replace(/\[\[\w+\|([\s\S]+?)\]\](?!\])/g, '$1');
      var re = /<(\/?)([a-z][a-z0-9]*)(?=[\s\/>])([^>]*)>|([^<]+|<)/gi,
        m;
      while ((m = re.exec(s))) {
        if (m[4] != null) {
          if (cell != null) cell += m[4];
          else text += m[4];
          continue;
        }
        var close = m[1] === '/',
          tag = m[2].toLowerCase();
        if (tag === 'img' && !close) {
          var im = imgOf(m[3]);
          if (im) {
            if (table) {
              if (cell != null) cell += ' ';
            } else {
              flush();
              out.push(im);
            }
          }
        } else if (tag === 'br') {
          if (cell != null) cell += ' ';
          else flush();
        } else if (tag === 'table') {
          if (!close) {
            flush();
            table = [];
            head = false;
          } else if (table) {
            if (row) table.push(row);
            row = null;
            cell = null;
            var rows = table.filter(function (r) {
              return r.some(function (c) {
                return c;
              });
            });
            if (rows.length) out.push(head ? { table: rows, head: true } : { table: rows });
            table = null;
          }
        } else if (table && tag === 'tr') {
          if (row && cell != null) row.push(cell.replace(/\s+/g, ' ').trim());
          cell = null;
          if (row) table.push(row);
          row = close ? null : [];
        } else if (table && (tag === 'td' || tag === 'th')) {
          if (!close && tag === 'th' && !table.length) head = true;
          if (cell != null && row) row.push(cell.replace(/\s+/g, ' ').trim());
          cell = close ? null : '';
          if (!close && !row) row = [];
        } else if (!table && /^(p|div|li|ul|ol|h[1-6])$/.test(tag)) flush();
      }
      if (table) {
        if (cell != null && row) row.push(cell.replace(/\s+/g, ' ').trim());
        if (row) table.push(row);
        if (table.length) out.push(head ? { table: table, head: true } : { table: table });
      }
      flush();
      return out.map(function (b) {
        return b.text != null
          ? { text: entityText(b.text) }
          : b.table
            ? Object.assign({}, b, {
                table: b.table.map(function (r) {
                  return r.map(entityText);
                }),
              })
            : b;
      });
    }
    function numericAnswer(v) {
      var t = String(v == null ? '' : v)
          .trim()
          .replace(/[\u2013\u2014\u2212]/g, '-'),
        n = function (x) {
          return String(parseFloat(x));
        };
      var m = /^(-?\d+(?:\.\d+)?)\s*(?:-|to)\s*(-?\d+(?:\.\d+)?)$/i.exec(t);
      if (m) return { kind: 'range', from: n(m[1]), to: n(m[2]) };
      return { kind: 'single', value: /^-?\d+(\.\d+)?$/.test(t) ? n(t) : t };
    }
    function optionParts(html) {
      var parts = questionParts(html);
      return {
        text: parts
          .filter(function (b) {
            return b.text != null;
          })
          .map(function (b) {
            return b.text;
          })
          .join(' ')
          .trim(),
        imgs: parts.filter(function (b) {
          return b.src;
        }),
      };
    }

    // The standard notes' stamp (ADR 0077, tools/notes_build.js): what a lesson's notes are made of, its solutions' steps (type, id, what is
    // written, a question's right answer), never its formatting, its spoken words or a picture's address (QIS rewrites those). The builder
    // stamps the notes with it and the player uses them only while the lesson still gives the same stamp: notes of an older lesson never show.
    function notesSig(lesson, extra) {
      // extra: the lesson's board sidecar (guides/<qid>.board.json), whose kept rows the notes carry
      var parts = [],
        walk = function (items, tag) {
          (items || []).forEach(function (it, i) {
            if (!it || typeof it !== 'object') return;
            parts.push(
              [
                tag,
                i,
                it.type || '',
                it.id || '',
                it.board == null ? '' : JSON.stringify(it.board),
                it.answer == null ? '' : String(it.answer),
              ].join('\u0001'),
            );
            (it.cases || []).forEach(function (c, k) {
              walk(c && c.items, tag + '.' + i + 'c' + k);
            });
          });
        };
      walk(lesson && lesson.scenes && lesson.scenes[0] && lesson.scenes[0].items, 'main');
      ways(lesson || {}).forEach(function (w, k) {
        walk(w.items, 'way' + k);
      });
      parts.push('extra\u0001' + (extra ? JSON.stringify(extra) : ''));
      var x = 0x811c9dc5,
        t = parts.join('\u0002');
      for (var j = 0; j < t.length; j++) {
        x ^= t.charCodeAt(j);
        x = (x + ((x << 1) + (x << 4) + (x << 7) + (x << 8) + (x << 24))) >>> 0;
      }
      return ('0000000' + x.toString(16)).slice(-8) + ':' + parts.length;
    }
    // Where his reading of the question is, in a solution's items (ADR 0077, "Skip reading"): the same rule the factory's ask rhythm uses
    // (tools/ask_rhythm.py measure(), tools/rules/ask-rhythm.json clock_starts_after: reading_types ["point"], between_points true), so the
    // player and the checks agree on every lesson. After the opening (`branch`), the run of points at
    // the question; a line between two of them (the drawing he does while reading) is part of it only when another point follows before any
    // written step, question or mistake line. {from, to}: the first reading item and the first item after the reading; null: no reading.
    var READ_STOP = { write: 1, ask: 1, mistake: 1, point: 1 };
    function readingSpan(items) {
      items = items || [];
      var i = 0,
        last = -1;
      while (i < items.length && items[i] && items[i].type === 'branch') i++;
      var from = i,
        reads = function (it) {
          return it && it.type === 'point' && !/^line:/.test(String(it.target || ''));
        };
      while (i < items.length) {
        if (reads(items[i])) {
          last = i;
          i++;
        } else if (items[i] && !READ_STOP[items[i].type]) i++;
        else break;
      }
      return last < 0 ? null : { from: from, to: last + 1 };
    }
    function ways(lesson) {
      var f = lesson && lesson.faster;
      if (!f || !f.items || !f.items.length) return [];
      return [f].concat(
        (Array.isArray(f.also) ? f.also : []).filter(function (w) {
          return w && w.items && w.items.length;
        }),
      );
    }
    function wayChars(w) {
      return (w.items || []).reduce(function (a, it) {
        return a + String((it && it.say) || '').length;
      }, 0);
    }
    function orderWays(list, right) {
      var rows = list.map(function (w, i) {
        return { w: w, i: i, el: w.kind === 'eliminate' ? 0 : 1, n: wayChars(w) };
      });
      rows.sort(function (a, b) {
        return right ? a.n - b.n || a.i - b.i : a.el - b.el || a.i - b.i;
      });
      return rows.map(function (r) {
        return r.w;
      });
    }

    // ---------- what a student reads (ADR 0039): English everywhere outside the board, in both languages ----------
    // Hinglish is the voice and nothing else. A lesson's names (its title, its poster, the name of each way) are read from
    // the question's English lesson, way by way, so a language only changes what is heard. No English lesson to read from
    // (a bad network, or a language written alone): the lesson's own name if it is in Latin letters, else nothing, and the
    // player uses its own English word.
    var OTHER_SCRIPT = /[\u0590-\u1CFF]/;
    function otherScript(s) {
      return OTHER_SCRIPT.test(String(s == null ? '' : s));
    }
    // One step in words for the notes page, from what the lesson already has: its caption, and any reason he gave aloud that the caption left out (a caption is a shortened line:
    // "Height of P: R + R cosθ" loses why). Decided line by line from the text itself. A sentence that only reads maths out is left to the board; maths is never re-spelled from speech,
    // which can't tell √(3gR) from √3·gR. Only a Greek name and points said letter by letter are written as they look.
    function noteText(caption, said) {
      caption = String(caption || '').trim();
      if (!said || caption.length >= String(said).length * 0.6) return caption;
      var M = LANG.maths_said || {},
        N = LANG.numbers || {},
        ops = {},
        written = M.written || {},
        have = {};
      [].concat(M.spoken_ops || [], N.ones || [], N.tens || [], N.hundred || []).forEach(function (w) {
        if (w) ops[w] = 1;
      });
      var words = function (t) {
        return (
          String(t)
            .toLowerCase()
            .match(/[a-z]{4,}/g) || []
        );
      };
      words(caption).forEach(function (w) {
        have[w] = 1;
      });
      var reasons = (String(said).match(/[^.?!]+[.?!]*/g) || [])
        .map(function (x) {
          return x.trim();
        })
        .filter(function (x) {
          var all =
              String(x)
                .toLowerCase()
                .match(/[a-z]+/g) || [],
            own = words(x).filter(function (w) {
              return !ops[w] && !written[w];
            }),
            fresh = own.filter(function (w) {
              return !have[w];
            });
          return (
            all.filter(function (w) {
              return ops[w];
            }).length <= 1 &&
            (String(x).match(/\b[a-z]\b/g) || []).length <= 1 &&
            fresh.length >= 2 &&
            fresh.length * 2 >= own.length
          );
        })
        .map(function (x) {
          return x.replace(/\b([A-Z]) (?=[A-Z]\b)/g, '$1').replace(/\b[a-z]+\b/g, function (w) {
            return written[w] || w;
          });
        });
      return reasons.concat(caption).join(' ');
    }
    // An answered ask's words on the notes page, from his right-answer line with its "Yes," cut off (splitVerdict). Two things that line was
    // never written for (notes review, 2026-11-11):
    //   - it may open by saying the answer again ("Yes, 5. Meta to CH₃…", "Yes, 1. The second fraction…"); on the page the board line just
    //     above already shows it in its blank, so the echo alone was printed as a list's "5." or "1.". A short first sentence that is the
    //     answer itself (in figures or in words) goes.
    //   - it gets a capital back only if it opens with a word. "f has corners" and "b is a multiple of 4" open with a maths name, whose case
    //     is its meaning: the page printed "F has corners" and "B is a multiple of 4". A name is one letter (other than the article "a"), or
    //     a name the lesson's own maths uses (`names`, from mathsNames: "mg", "dx").
    function noteAnswer(text, answer, names) {
      var t = String(text || '').trim(),
        first = /^([^.!?;:]{1,24}?)[.!?;:]\s+(?=\S)/.exec(t);
      var norm = function (s) {
        return String(s == null ? '' : s)
          .replace(/\$/g, '')
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim()
          .toLowerCase();
      };
      var said = function (s) {
        s = norm(s);
        return /^\d+(\.\d+)?$/.test(s) ? norm(numWords(s).join(' ')) : s;
      };
      if (first && answer != null && said(first[1]) && said(first[1]) === said(answer)) t = t.slice(first[0].length);
      var w = (/^[\p{L}\p{M}]+/u.exec(t) || [''])[0],
        name = w.length === 1 ? w !== 'a' || (names || []).indexOf('a') >= 0 : (names || []).indexOf(w) >= 0;
      return w && !name ? t.charAt(0).toUpperCase() + t.slice(1) : t;
    }
    // The names a lesson's maths uses, from every $…$ in it (its board lines, choices, a sidecar): "mg", "dx", "f". TeX's own commands are not names.
    function mathsNames(obj) {
      var out = {};
      (function walk(v) {
        if (typeof v === 'string')
          (v.match(/\$[^$]+\$/g) || []).forEach(function (m) {
            (m.replace(/\\[a-zA-Z]+/g, ' ').match(/[A-Za-z]+/g) || []).forEach(function (n) {
              out[n] = 1;
            });
          });
        else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object')
          Object.keys(v).forEach(function (k) {
            walk(v[k]);
          });
      })(obj);
      return Object.keys(out);
    }

    // ---------- the notes page's words (owner-approved 2026-11-11) ----------
    // The page used to print the spoken captions ("Look at the question", "Now", "Let us…", 20+ paragraphs a sheet). Now each written step
    // gets ONE short reason, only where it has one, and the page opens with the answer, the method, the key formula, the general result,
    // the traps and the student's own slip. A lesson written since then carries its words (`note` on a write or ask item, `glance` on the
    // lesson; docs/reference/lesson-format.md). An older lesson gets them from what it already has: a reason cut out of its caption by the rules in
    // guides/language.json `notes` (never a word typed here), and no method line. One copy, so the validator (tools/write_lesson.py, through
    // tools/lesson_core_cli.js) judges a writer's note with the same narration list the fallback strips.
    function notesRules() {
      return LANG.notes || {};
    }
    function lowList(k) {
      return ((LANG.notes || {})[k] || []).map(function (w) {
        return String(w).toLowerCase();
      });
    }
    function hasPhrase(low, w) {
      // `w` standing as whole words in `low` (both lowercased)
      var i = low.indexOf(w);
      while (i >= 0) {
        var a = i ? low.charAt(i - 1) : ' ',
          b = low.charAt(i + w.length) || ' ';
        if (!/[\p{L}\p{N}]/u.test(a) && (!/[\p{L}\p{N}]/u.test(b) || !/[\p{L}\p{N}]$/u.test(w))) return true;
        i = low.indexOf(w, i + 1);
      }
      return false;
    }
    // The text's words, a $…$ run counting as one: what the notes' limit counts
    function noteWords(text) {
      return String(text || '')
        .replace(/\$[^$]*\$/g, ' M ')
        .split(/\s+/)
        .filter(function (w) {
          return /[\p{L}\p{N}]/u.test(w);
        }).length;
    }
    // Strip the openers that only move the talk along, again and again ("Now look: so the …" → "the …"); never mid-word ("Firstly"),
    // and one listed with its "," or ":" only with it ("First, …", never "First order").
    function stripOpeners(s, list) {
      var open = list || lowList('opener'),
        again = true;
      s = String(s || '').trim();
      while (again && s) {
        again = false;
        for (var i = 0; i < open.length; i++) {
          var w = open[i],
            low = s.toLowerCase(),
            punct = /[,:]$/.test(w);
          if (low.indexOf(w) !== 0) continue;
          var next = s.charAt(w.length);
          if (!punct && next && /[\p{L}\p{N}]/u.test(next)) continue;
          if (!punct && /^[,:]/.test(s.slice(w.length))) continue; // "So," is the listed "so," (so its comma goes with it)
          s = s.slice(w.length).replace(/^\s+/, '');
          again = true;
          break;
        }
      }
      return s;
    }
    // The narration in a text, or '': an opener it starts with, or a narration phrase anywhere ("Let us …", "Look at …"). The validator
    // warns on a writer's note that has one; the fallback drops a sentence that has one unless it also gives a reason (reason_strong).
    function narration(text) {
      var s = String(text || '').trim(),
        low = s.toLowerCase(),
        cut = stripOpeners(s);
      if (cut !== s) return s.slice(0, s.length - cut.length).trim();
      var n = lowList('narration');
      for (var i = 0; i < n.length; i++) if (hasPhrase(low, n[i])) return n[i];
      return '';
    }
    // Raw markup a caption may hold ("v_y", "C_new", "[A]_t") as TeX the notes page typesets ($v_{y}$, $C_{\text{new}}$); maths already
    // inside $…$ is left as it is. Typed maths is written the way the board writes it (guides/language.json notes_formula): a function name is
    // never a variable (log_e → \log_{e}), "2I_x" has its subscript too, a formula typed flat becomes the formula (H2O2 → H₂O₂, M(OH)2 →
    // M(OH)₂, 6C2 → ⁶C₂), and, when the lesson's own boards write a Greek letter with a subscript (\mu_g), the spoken "mu g" of a written
    // note is that letter with that subscript. `names` (spokenNames(lesson)) holds those pairs; without it nothing is guessed from speech.
    function formulaRules() {
      return LANG.notes_formula || {};
    }
    function smallDigits(d, table) {
      return String(d).replace(/\d/g, function (c) {
        return table.charAt(+c);
      });
    }
    function typedFormulas(part) {
      var F = formulaRules(),
        sub = F.sub || '',
        sup = F.sup || '';
      if (!sub || !sup) return part;
      var el = {},
        dia = {};
      (F.elements || []).concat(F.placeholders || []).forEach(function (e) {
        el[e] = 1;
      });
      (F.diatomic || []).forEach(function (e) {
        dia[e] = 1;
      });
      var kinds = String(F.combinatorics || '');
      if (kinds)
        part = part.replace(
          new RegExp('(^|[^A-Za-z0-9_\\\\])(\\d+)([' + kinds + '])(\\d+)(?![A-Za-z0-9])', 'g'),
          function (m, pre, n, k, r) {
            return pre + smallDigits(n, sup) + k + smallDigits(r, sub);
          },
        );
      return part.replace(
        /(^|[^A-Za-z0-9_\\$])(\d*)((?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*)+)(?![A-Za-z0-9_])/g,
        function (m, pre, coef, f) {
          var groups = f.match(/[A-Z][a-z]?\d*|\)\d*/g) || [],
            syms = f.match(/[A-Z][a-z]?/g) || [],
            digit = /[A-Za-z)]\d/.test(f);
          if (
            !digit ||
            syms.some(function (x) {
              return !el[x];
            })
          )
            return m;
          var single = syms.length === 1 && f.indexOf('(') < 0;
          if (single && !(dia[syms[0]] && +(f.match(/\d+/) || [0])[0] >= 2)) return m;
          return (
            pre +
            coef +
            f.replace(/([A-Za-z)])(\d+)/g, function (x, c, d) {
              return c + smallDigits(d, sub);
            })
          );
        },
      );
    }
    function rawMaths(text, names) {
      var F = formulaRules(),
        fn = {};
      (F.functions || []).forEach(function (w) {
        fn[w] = 1;
      });
      return String(text || '')
        .split(/(\$[^$]*\$)/)
        .map(function (part, i) {
          if (i % 2) return part;
          (names || []).forEach(function (n) {
            part = part.replace(new RegExp('(^|[^A-Za-z])' + n.say + '(?![A-Za-z0-9])', 'g'), function (m, pre) {
              return pre + '$' + n.tex + '$';
            });
          });
          part = part.replace(
            /(^|[^A-Za-z$\\])((?:[A-Za-zͰ-Ͽ]+|\[[A-Za-z0-9]+\]))_(\{[^}]*\}|[A-Za-z0-9]+)/g,
            function (m, pre, base, sub) {
              sub = sub.replace(/^\{|\}$/g, '');
              return (
                pre +
                '$' +
                (fn[base] ? '\\' + base : base) +
                '_{' +
                (/^[A-Za-z]{2,}$/.test(sub) ? '\\text{' + sub + '}' : sub) +
                '}$'
              );
            },
          );
          return typedFormulas(part);
        })
        .join('');
    }
    // ---------- TeX as typed text (the notes page, the phone's notes, the PDF's words; the check over every lesson) ----------
    // A reason, a trap or a title may hold $TeX$. The notes type it as print does: Greek letters and operators as their characters (`table`,
    // guides/notes-styles.json `tex`), a fraction as a/b, a root as √, and a subscript or power as _{…} / ^{…} for the page to set small.
    // One parser, TeX's own grammar, NOT a list of seen strings (round 3, 2026-11-11: \tfrac12, \dfrac1t, \sqrt3, \text{H}_2\text{O}_2,
    // OH^-, ^6C_2, a_1a_2a_3 and \int_{-a}^{a} all printed as markup, because the old code read only braced arguments with no nesting):
    //   - a command takes the next TOKEN as an argument when it has no braces, as TeX does: \frac12 is 1/2, \sqrt3 is √3, a_1a_2 is a₁ a₂;
    //   - groups nest to any depth; \text{}, \mathrm{} and the like hold text, with their own scripts;
    //   - a script inside a script is flattened (V_{\text{O}_2} → V_{O₂}), a sign inside one is a real minus;
    //   - a command it does not know is dropped and reported in `miss` (an array), never printed as its name: a name that is only a function
    //     (\sinh) is in the table. The check over every lesson fails on any miss, so a new command is taught here once and for good.
    var TEX_TEXT =
      /^(?:text|textrm|textbf|textit|textsf|texttt|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|mathscr|mathfrak|mathbb|operatorname|boldsymbol|bm|vec|hat|bar|overline|underline|overrightarrow|overleftarrow|overleftrightarrow|tilde|widehat|widetilde|dot|ddot|mbox|hbox|ce|pu|boxed|cancel|bcancel|xcancel|fbox|color|colorbox|textcolor|emph|underbrace|overbrace|substack|mathop|mathrel|mathbin|mathord|mathpunct|mathopen|mathclose)$/;
    var TEX_FRAC = /^(?:frac|dfrac|tfrac|cfrac)$/,
      TEX_BIG = /^(?:left|right|big|Big|bigg|Bigg|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr|middle)$/;
    var SUB_CH = {
      0: '₀',
      1: '₁',
      2: '₂',
      3: '₃',
      4: '₄',
      5: '₅',
      6: '₆',
      7: '₇',
      8: '₈',
      9: '₉',
      '+': '₊',
      '−': '₋',
      '=': '₌',
      '(': '₍',
      ')': '₎',
    };
    var SUP_CH = {
      0: '⁰',
      1: '¹',
      2: '²',
      3: '³',
      4: '⁴',
      5: '⁵',
      6: '⁶',
      7: '⁷',
      8: '⁸',
      9: '⁹',
      '+': '⁺',
      '−': '⁻',
      '=': '⁼',
      '(': '⁽',
      ')': '⁾',
      n: 'ⁿ',
      i: 'ⁱ',
    };
    function texTokens(s) {
      var out = [],
        i = 0,
        m;
      while (i < s.length) {
        var c = s.charAt(i);
        if (c === '\\') {
          m = /^[A-Za-z]+/.exec(s.slice(i + 1));
          if (m) {
            out.push({ t: 'c', v: m[0] });
            i += 1 + m[0].length;
            continue;
          }
          var n = s.charAt(i + 1);
          if (n === '\\') out.push({ t: 'nl' });
          else if (',;:! '.indexOf(n) >= 0 && n) out.push({ t: 'x', v: ' ' });
          else if (n === '|') out.push({ t: 'x', v: '‖' });
          else if (n) out.push({ t: 'x', v: n }); // \{ \} \% \$ \& \# \_ : the character itself, never a group or a script
          i += 2;
          continue;
        }
        out.push(
          c === '{' || c === '}' || c === '^' || c === '_' || c === '&'
            ? { t: c }
            : c === '~'
              ? { t: 'x', v: ' ' }
              : { t: 'x', v: c },
        );
        i++;
      }
      return out;
    }
    function texText(src, table, miss) {
      var T = table || {},
        toks = texTokens(String(src == null ? '' : src)),
        p = 0,
        env = 0;
      function flat(s, map) {
        // a script's content on one line: a nested script becomes its characters when it has them
        return s.replace(/([_^])\{([^{}]*)\}/g, function (m, k, x) {
          var t = k === '_' ? SUB_CH : SUP_CH,
            r = '';
          for (var i = 0; i < x.length; i++) {
            if (!t[x.charAt(i)]) return x;
            r += t[x.charAt(i)];
          }
          return r;
        });
      }
      function script(kind, s) {
        s = flat(s).replace(/-/g, '−');
        if (!s.trim()) return '';
        if (kind === '^' && (s === '°' || s === '′' || s === '″')) return s; // a degree or prime sits on the line, as the board writes it
        return kind + '{' + s.trim() + '}';
      }
      function wrap(a) {
        // a fraction's part or a root's: bracketed when it is more than one thing
        a = a.trim();
        var bare = a.replace(/[_^]\{[^{}]*\}/g, '');
        return bare.length > 1 && /[+\-−=\s\/,×·]/.test(bare) && !/^\(.*\)$/.test(a) ? '(' + a + ')' : a;
      }
      function skip() {
        while (p < toks.length && toks[p].t === 'x' && toks[p].v === ' ') p++;
      }
      function arg() {
        skip();
        return p < toks.length && toks[p].t !== '}' ? atom() : '';
      }
      function opt() {
        // [n] of \sqrt[n]{x}
        skip();
        if (!(toks[p] && toks[p].t === 'x' && toks[p].v === '[')) return null;
        var d = '',
          k;
        p++;
        while (p < toks.length && !(toks[p].t === 'x' && toks[p].v === ']')) d += atom();
        k = p < toks.length;
        p++;
        return k ? d : '';
      }
      function command(n) {
        var a, b, o;
        if (TEX_FRAC.test(n)) {
          a = arg();
          b = arg();
          return wrap(a) + '/' + wrap(b);
        }
        if (n === 'sqrt') {
          o = opt();
          a = arg();
          return (o ? script('^', o) : '') + '√' + wrap(a);
        }
        if (/^[dt]?binom$/.test(n)) {
          a = arg();
          b = arg();
          return 'C(' + a + ', ' + b + ')';
        }
        if (TEX_BIG.test(n)) {
          if (toks[p] && toks[p].t === 'x' && toks[p].v === '.') p++;
          return '';
        } // \left. is no bracket at all
        if (n === 'begin' || n === 'end') {
          a = arg();
          if (n === 'begin') {
            env++;
            if (/^(?:array|tabular|subarray)\*?$/.test(a)) arg();
          } else env = Math.max(0, env - 1);
          return '';
        }
        if (/^(?:overset|underset|stackrel)$/.test(n)) {
          arg();
          return arg();
        }
        if (n === 'ce') {
          // mhchem: a count after an element or a bracket is a subscript, its arrows are arrows (reagents dropped, as \xrightarrow's)
          a = arg()
            .replace(/<=>/g, '⇌')
            .replace(/<->/g, '↔')
            .replace(/->(?:\[[^\]]*\]){0,2}/g, T.rightarrow || '→');
          return a.replace(/([A-Za-z)\]])(\d+)/g, function (m, e, d) {
            return e + script('_', d);
          });
        }
        if (/^(?:xrightarrow|xleftarrow|xlongequal)$/.test(n)) {
          opt();
          arg();
          return T[n === 'xleftarrow' ? 'leftarrow' : 'rightarrow'] || '→';
        }
        if (/^(?:hline|cline|toprule|midrule|bottomrule|nonumber|notag|label)$/.test(n)) return '';
        if (/^(?:color|textcolor|colorbox)$/.test(n)) {
          arg();
          return n === 'color' ? '' : arg();
        }
        if (TEX_TEXT.test(n)) return arg();
        if (T[n] != null) return T[n];
        if (miss) miss.push(n);
        return '';
      }
      function atom() {
        var k = toks[p++];
        if (k.t === '{') {
          var s = seq();
          if (toks[p] && toks[p].t === '}') p++;
          return s;
        }
        if (k.t === 'c') return command(k.v);
        if (k.t === 'nl') return env ? '; ' : ' ';
        if (k.t === '&') return env ? ' | ' : ' ';
        return k.v == null ? '' : k.v;
      }
      function seq() {
        var out = '',
          k;
        while (p < toks.length && toks[p].t !== '}') {
          k = toks[p];
          if (k.t === '_' || k.t === '^') {
            p++;
            out += script(k.t, arg());
          } else {
            var r = atom(); // a function's name (\ln, \sin) stands apart from what came before it: 1/t ln x, not 1/tln x
            if (k.t === 'c' && /^[A-Za-z]+ $/.test(r) && out && !/\s$/.test(out)) out += ' ';
            out += r;
          }
        }
        return out;
      }
      var out = '';
      while (p < toks.length) {
        out += seq();
        if (p < toks.length) p++;
      } // a stray "}" is dropped, never printed
      return out.replace(/\s+/g, ' ').trim();
    }
    // A whole text with $…$ in it: the maths parts typed, the words between left alone
    function typedText(text, table, miss) {
      return String(text == null ? '' : text)
        .split(/(\$[^$]*\$)/)
        .map(function (part, i) {
          return i % 2 ? texText(part.slice(1, -1), table, miss) : part;
        })
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
    }
    // The Greek letters a lesson's own maths writes with a subscript (\mu_g, \lambda_{max}): [{say: 'mu g', tex: '\mu_{g}'}], so a note that
    // says "mu g" is shown as the board writes it. From the lesson's own $…$ only; the letters' names are guides/language.json maths_said.written.
    function spokenNames(lesson) {
      var W = (LANG.maths_said || {}).written || {},
        seen = {},
        out = [];
      (function walk(v) {
        if (typeof v === 'string')
          String(v).replace(/\\([A-Za-z]+)_(?:\{([A-Za-z0-9]{1,3})\}|([A-Za-z0-9]))/g, function (m, g, s1, s2) {
            var sub = s1 || s2,
              k = g + ' ' + sub;
            if (W[g] && !seen[k]) {
              seen[k] = 1;
              out.push({ say: g + ' ' + sub, tex: '\\' + g + '_{' + sub + '}' });
            }
            return m;
          });
        else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object')
          Object.keys(v).forEach(function (k) {
            walk(v[k]);
          });
      })(lesson);
      return out;
    }
    // A line's sentences for captions and notes: a full stop after an abbreviation in guides/language.json `sentence.abbreviations` ("conc.") is not an end (ADR 0076,
    // docs/reference/sentence-cuts.md); the piece is joined to the one after it.
    function sentencesOf(text) {
      var parts = String(text || '').match(/(?:[^.?!]|[.?!](?!\s|$))+[.?!]*/g) || [],
        out = [];
      parts.forEach(function (p) {
        var prev = out.length ? out[out.length - 1] : null,
          w = prev == null ? '' : prev.trim().split(/\s+/).pop();
        if (prev != null && /\.["')]*$/.test(w) && !sentEnd(w)) out[out.length - 1] = prev + p;
        else out.push(p);
      });
      return out;
    }
    // The prose words of a text that are its own: not glue, not a number word or a spoken operator, not already on the board's line
    // The words maths is said with (sin, theta, degree…, guides/language.json maths_said): never words of a reason, and a spoken sentence
    // holding one reads maths out
    function mathsWords() {
      var M = LANG.maths_said || {},
        out = {};
      Object.keys(M.greek || {})
        .concat(Object.keys(M.written || {}), Object.keys(M.words || {}))
        .forEach(function (w) {
          out[String(w).toLowerCase()] = 1;
        });
      Object.keys(M.commands || {}).forEach(function (k) {
        [].concat(M.commands[k] || []).forEach(function (w) {
          out[String(w).toLowerCase()] = 1;
        });
      });
      (M.spoken_ops || []).forEach(function (w) {
        out[String(w).toLowerCase()] = 1;
      });
      return out;
    }
    // A word is prose only as a whole token of letters ("cosθ", "H2O2", "KE" are maths); a capital only to open it ("Towards")
    function proseWords(text) {
      return String(text || '')
        .replace(/\$[^$]*\$/g, ' ')
        .split(/[^\p{L}\p{N}'’-]+/u)
        .filter(function (w) {
          return w.length >= 3 && /^[A-Za-z][a-z'’-]+$/.test(w);
        })
        .map(function (w) {
          return w.toLowerCase();
        });
    }
    function ownWords(text, have) {
      var N = LANG.numbers || {},
        glue = mathsWords();
      lowList('glue')
        .concat(N.ones || [], N.tens || [])
        .forEach(function (w) {
          glue[String(w).toLowerCase()] = 1;
        });
      return proseWords(text).filter(function (w) {
        return !glue[w] && !(have && have[w]);
      });
    }
    function boardWords(board) {
      // the prose of a board line, TeX \text{…} included: a caption word already written there is no reason
      var have = {};
      String(board || '')
        .replace(/\\(?:text|mathrm|textrm|operatorname)\s*\{([^}]*)\}/g, ' $1 ')
        .replace(/\$[^$]*\$/g, ' ')
        .toLowerCase()
        .replace(/[a-z]{3,}/g, function (w) {
          have[w] = 1;
          return w;
        });
      String(board || '').replace(/\\(?:text|mathrm|textrm|operatorname)\s*\{([^}]*)\}/g, function (m, t) {
        String(t)
          .toLowerCase()
          .replace(/[a-z]{3,}/g, function (w) {
            have[w] = 1;
            return w;
          });
        return m;
      });
      return have;
    }
    // A purpose clause ("so we can follow…", "ताकि…", guides/language.json notes.purpose) says what he is about to do, not why something holds:
    // its words are taken out before the reason words are looked for, so its "so" is no reason (parity checkpoint 2026-11-17: "Let us redraw
    // the figure here, so we can follow the way up" was counted a reason). An empty list = the old reading.
    function unPurpose(low) {
      lowList('purpose').forEach(function (w) {
        var i;
        while ((i = low.indexOf(w)) >= 0) low = low.slice(0, i) + ' ' + low.slice(i + w.length);
      });
      return low;
    }
    function hasReason(text, key) {
      var low = String(text || '').toLowerCase();
      if (!key || key === 'reason') low = unPurpose(low);
      return lowList(key || 'reason').some(function (w) {
        return hasPhrase(low, w);
      });
    }
    // The answer named again ("The answer is option D", "…: option D"): the board boxes it already
    function cutAnswer(s) {
      var low = s.toLowerCase(),
        opt = String((LANG.notes || {}).answer_tail || '').toLowerCase();
      if (
        lowList('answer_lead').some(function (w) {
          return low.indexOf(w) === 0;
        })
      )
        return '';
      if (opt) {
        var tail = new RegExp(
          '[,:;.]?\\s*' + opt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+[A-H]\\b[.!]?\\s*$',
          'i',
        );
        s = s.replace(tail, '');
      }
      return s.trim();
    }
    function tidy(s) {
      return String(s || '')
        .trim()
        .replace(/^[,;:\s]+/, '')
        .replace(/[\s,;:.]+$/, '');
    }
    // One reason from a caption (or, failing that, from what he said in English), for a written line `board`; '' when it has none.
    // Decided from the text itself: a sentence is kept only when it has words of its own beyond the line read out (min_own), the answer
    // named again and the openers come off, narration goes, a sentence with a reason word wins, and a long one is cut at a clause
    // (the part before ": <maths>", a premise before ", so", the first of "; ") or left out. Maths is never re-spelled from speech, which
    // can't tell √(3gR) from √3·gR: a spoken sentence that reads maths out is never used. The case is never changed.
    function deriveNote(caption, board, said) {
      var R = LANG.notes || {},
        most = R.max_words || 12,
        least = R.min_own || 2,
        have = boardWords(board);
      var M = LANG.maths_said || {},
        N = LANG.numbers || {},
        ops = {};
      [].concat(M.spoken_ops || [], N.ones || [], N.tens || []).forEach(function (w) {
        if (w) ops[w] = 1;
      });
      function pick(text, spoken) {
        var cands = [];
        sentencesOf(text).forEach(function (raw) {
          var s = cutAnswer(stripOpeners(raw.trim()));
          if (!s) return;
          if (narration(s) && !hasReason(s, 'reason_strong')) return;
          if (spoken) {
            // a sentence that reads maths out can't be written back from words
            var all = s.toLowerCase().match(/[a-z]+/g) || [],
              said = mathsWords();
            if (
              all.some(function (w) {
                return ops[w] || said[w];
              }) ||
              (s.match(/\b[a-z]\b/g) || []).length > 1
            )
              return;
          }
          s = shorten(s);
          if (s && ownWords(s, have).length >= least) cands.push(s);
        });
        var why = cands.filter(function (s) {
          return hasReason(s);
        });
        return why[0] || (spoken ? '' : cands[0]) || ''; // his spoken words only for a reason: a caption is the line's own summary
      }
      function shorten(s) {
        // "<words>: <the line's maths>" says the words; the maths is on the board
        var c = s.indexOf(': ');
        if (c > 0 && ownWords(s.slice(c + 2), have).length < least && ownWords(s.slice(0, c), have).length >= 1)
          s = s.slice(0, c);
        s = tidy(s);
        if (noteWords(s) <= most) return s;
        var parts = s.split(/;\s+|,\s+(?=so\b)|\s+(?=so\b)|:\s+/);
        for (var i = 0; i < parts.length; i++) {
          var p = tidy(stripOpeners(parts[i]));
          if (p && noteWords(p) <= most && ownWords(p, have).length >= least) return p;
        }
        var commas = s.split(/,\s+/),
          run = '';
        for (var j = 0; j < commas.length; j++) {
          var next = run ? run + ', ' + commas[j] : commas[j];
          if (noteWords(next) > most) break;
          run = next;
        }
        return run && ownWords(run, have).length >= least ? tidy(run) : '';
      }
      var out = pick(caption, false) || (said ? pick(said, true) : '');
      return rawMaths(out);
    }
    // His whole explanation for a step, as the notes page's "Full explanation" prints it (the owner, 2026-11-11: keep the narration, and
    // keep everything that explains). From his caption only the spoken filler goes: the openers that move the talk along ("Look at the
    // question:", "Now", "So"), a sentence that only says what he is about to do (it opens with a `narration` phrase: "Let us…", "We will…",
    // "This is the prism"), unless it gives a reason (reason_strong), the answer named again (the board boxes it), and a sentence that only
    // reads the board's line out (no word of its own and no reason word: "i is 60° and r is 45°"). No length cut, nothing that explains is
    // dropped ("It is not μo" stays), the case of a maths name is never changed (a word that lost its opener gets its capital back), raw
    // "v_y" becomes $v_{y}$.
    function fullNote(text, board) {
      var have = boardWords(board),
        open = lowList('narration'),
        glue = {};
      lowList('glue').forEach(function (w) {
        glue[w] = 1;
      });
      var out = sentencesOf(text)
        .map(function (raw) {
          var s = cutAnswer(stripOpeners(raw.trim()));
          if (!s || !/[\p{L}\p{N}]/u.test(s)) return '';
          var low = s.toLowerCase();
          if (
            open.some(function (w) {
              return low.indexOf(w) === 0 && !/[\p{L}\p{N}]/u.test(low.charAt(w.length) || ' ');
            }) &&
            !hasReason(s, 'reason_strong')
          )
            return '';
          if (!ownWords(s, have).length && !hasReason(s)) return '';
          var first = (s.match(/^[a-z]+/) || [''])[0]; // a word gets its capital back, never a maths name (mg, v, dx)
          if (
            s !== raw.trim() &&
            first &&
            (first.length >= 3 || glue[first] || (first === 'a' && /^a [a-z]{2,}/.test(s)))
          )
            s = s.charAt(0).toUpperCase() + s.slice(1);
          return /[.?!]$/.test(s) ? s : s + '.';
        })
        .filter(Boolean)
        .join(' ');
      return rawMaths(out);
    }
    // The reason the notes page writes for one item of a lesson ('' = none). A written item's own `note` wins, "" included (the writer said
    // "this line is pure working"). Else, for an older lesson, the reason derived from its caption (an ask: its right-answer reply, without
    // its opening "Yes,"), unless the board already keeps it as a row of his hand (opts.kept: the sidecar's kept row, which is on the page
    // in his writing). Only written items have one: a spoken line is said, the board is what a student copies. opts.said: his English words
    // for the item (opts.saidRight for an ask's reply), when the caption is a shortened line.
    function stepNote(it, opts) {
      opts = opts || {};
      if (!it || (it.type !== 'write' && it.type !== 'ask')) return '';
      if (typeof it.note === 'string') return rawMaths(it.note.trim(), opts.names);
      if (opts.kept) return '';
      if (it.type === 'write') return rawMaths(deriveNote(it.caption, it.board, opts.said), opts.names);
      var r = it.right || {},
        cut = splitVerdict(r.say, r.caption),
        filled = String(it.board || '').replace('…', (it.choices || [])[it.answer] || '');
      return rawMaths(
        deriveNote(cut.caption || r.caption, filled, opts.saidRight ? splitVerdict(opts.saidRight, '').say : ''),
        opts.names,
      );
    }
    // ---------- his explanation as NOTES (owner, 2026-11-11): the notes page's default "Full explanation" ----------
    // The page used to print the spoken caption, which reads as a transcript ("Look at the question: …", "Let us copy these readings on the
    // board, so that we can use them.", "Now we fill the law."). `explainNote(item, {said})` gives the step's whole explanation in notes
    // phrasing: the lesson's own `explain` when it has one (written by the writer, checked by validate5), else the caption rewritten by the
    // phrase table in guides/language.json `notes.explain` (pattern → notes phrasing). A sentence goes only when it is filler: it names the
    // answer again (the board boxes it), only says what he is about to do, or only reads the board's line out (no word of its own, no
    // reason, every word and number already on that line). Every other sentence stays, however short, and its maths names keep their case.
    // One copy: the validator judges a writer's `explain` with explainSteps below (a sentence the table would rewrite or drop is filler).
    function explainRules() {
      return (LANG.notes || {}).explain || {};
    }
    // "A is 4" after "Here" lost its opener: a word gets its capital back, a maths name (a letter, mg, sin, a name the board's maths uses) never
    function mathsNamesIn(board) {
      var out = {};
      String(board || '').replace(/\$[^$]*\$/g, function (m) {
        (m.match(/[A-Za-z]+/g) || []).forEach(function (n) {
          out[n] = 1;
        });
        return m;
      });
      return out;
    }
    function recap(s, names) {
      var w = (/^[A-Za-z]+/.exec(s) || [''])[0],
        glue = {},
        said = mathsWords();
      if (!w || names[w] || said[w.toLowerCase()] || w !== w.toLowerCase()) return s;
      lowList('glue').forEach(function (g) {
        glue[g] = 1;
      });
      var up = w.length >= 3 || (w.length === 2 && !!glue[w]); // "we", "it", "is" are words; "mg", "dx" and a lone letter are not
      if (w === 'a') {
        var nx = (/^a ([A-Za-z]+)/.exec(s) || ['', ''])[1].toLowerCase();
        up = nx.length >= 3 && !glue[nx] && !said[nx];
      }
      return up ? s.charAt(0).toUpperCase() + s.slice(1) : s;
    }
    // The latin words and numbers of a text, the way a board line and a caption can be compared ("x²" and "x^2" are x and 2)
    function plainTokens(t) {
      return (
        String(t || '')
          .replace(/[²³¹⁰⁴-⁹₀-₉]/g, function (c) {
            return ' ' + c.normalize('NFKD') + ' ';
          })
          .normalize('NFKD')
          .toLowerCase()
          .match(/[a-z]+|\d+(?:\.\d+)?/g) || []
      );
    }
    function expandRule(to, m) {
      return String(to)
        .replace(/\$(\d)/g, function (x, i) {
          return m[+i] == null ? '' : m[+i];
        })
        .replace(/\s+/g, ' ')
        .trim();
    }
    // Each sentence of a caption with what became of it: {raw, out, kind}. kind: kept | opener (an opener came off) | trimmed | rewritten (the table)
    // | filler (the table drops it) | answer | narration | readout | question (an ask's own question). out '' = dropped.
    function explainSteps(text, board, o) {
      o = o || {};
      var R = explainRules(),
        have = boardWords(board),
        btok = {},
        names = mathsNamesIn(board),
        glue = {},
        N = LANG.numbers || {};
      plainTokens(board).forEach(function (w) {
        btok[w] = 1;
      });
      lowList('glue')
        .concat(N.ones || [], N.tens || [])
        .forEach(function (w) {
          glue[String(w).toLowerCase()] = 1;
        });
      var opens = (R.opener || []).map(function (w) {
          return String(w).toLowerCase();
        }),
        narr = lowList('narration');
      var rules = (R.rules || []).map(function (r) {
        return { re: new RegExp(r.re, 'iu'), to: r.to, cap: !!r.cap };
      });
      var trims = (R.trim || []).map(function (r) {
        return new RegExp(r, 'giu');
      });
      return sentencesOf(text).map(function (piece) {
        var raw = piece.trim(),
          done = function (out, kind) {
            return { raw: raw, out: out, kind: kind };
          };
        if (!raw || !/[\p{L}\p{N}]/u.test(raw)) return done('', 'filler');
        if (o.question && /\?\s*$/.test(raw)) return done('', 'question');
        var core = raw.replace(/[.!]+$/, ''),
          kind = 'kept',
          s = stripOpeners(core, opens);
        if (s !== core) kind = 'opener';
        s = cutAnswer(s);
        if (!s) return done('', 'answer');
        for (var i = 0; i < rules.length; i++) {
          var m = rules[i].re.exec(s.replace(/\?$/, ''));
          if (!m) continue;
          var to = expandRule(rules[i].to, m);
          if (!to) return done('', 'filler');
          if (rules[i].cap) to = recap(to, names);
          return done(/[:.?!]$/.test(to) ? to : to + (/\?\s*$/.test(raw) ? '?' : '.'), 'rewritten');
        }
        var low = s.toLowerCase();
        if (
          narr.some(function (w) {
            return low.indexOf(w) === 0 && !/[\p{L}\p{N}]/u.test(low.charAt(w.length) || ' ');
          }) &&
          !hasReason(s, 'reason_strong')
        )
          return done('', 'narration');
        trims.forEach(function (re) {
          var t = s.replace(re, '');
          if (t !== s) {
            s = t.trim();
            kind = 'trimmed';
          }
        });
        if (
          !ownWords(s, have).length &&
          !hasReason(s) &&
          plainTokens(s)
            .filter(function (w) {
              return !glue[w];
            })
            .every(function (w) {
              return btok[w];
            })
        )
          return done('', 'readout');
        s = recap(s, names); // a sentence cut loose from its opener or its "Yes," starts with a capital again (never a maths name)
        return done(/[.?!:]$/.test(s) ? s : s + '.', kind);
      });
    }
    function explainText(text, board, o) {
      return rawMaths(
        explainSteps(text, board, o)
          .map(function (r) {
            return r.out;
          })
          .filter(Boolean)
          .join(' '),
        (o || {}).names,
      );
    }
    // The explanation the rules give for an item, whatever it carries as `explain` (the validator compares a writer's explain with it)
    function explainDerived(it, opts) {
      opts = opts || {};
      if (!it || (it.type !== 'write' && it.type !== 'ask' && it.type !== 'say' && it.type !== 'point')) return '';
      if (it.type !== 'ask')
        return explainText(it.caption || opts.said, it.type === 'write' ? it.board : '', { names: opts.names }); // a say / point has no board row: nothing to read out
      var r = it.right || {},
        cut = splitVerdict(r.say, r.caption),
        filled = String(it.board || '').replace('…', (it.choices || [])[it.answer] || '');
      var reply = cut.caption || r.caption || (opts.saidRight ? splitVerdict(opts.saidRight, '').say : '');
      return [
        explainText(it.caption || opts.said, filled, { question: true, names: opts.names }),
        explainText(reply, filled, { names: opts.names }),
      ]
        .filter(Boolean)
        .join(' ');
    }
    // His whole explanation for a write, ask, say or point step (the givens he reads off the question, the picture talk), as notes ('' = nothing beyond the board). A written item's own `explain` wins, "" included.
    // opts.said / opts.saidRight: his English words, used only when the caption is empty.
    function explainNote(it, opts) {
      if (!it || (it.type !== 'write' && it.type !== 'ask' && it.type !== 'say' && it.type !== 'point')) return '';
      if (typeof it.explain === 'string') return rawMaths(it.explain.trim(), (opts || {}).names);
      return explainDerived(it, opts);
    }
    // What a writer's `explain` still holds of the spoken filler: [{sentence, kind}] (the validator warns on each); the board is not
    // known here, so a line read out is not judged.
    function explainFiller(text) {
      return explainSteps(text, '', {})
        .filter(function (r) {
          return (
            r.kind === 'opener' ||
            r.kind === 'trimmed' ||
            r.kind === 'rewritten' ||
            r.kind === 'filler' ||
            r.kind === 'answer' ||
            r.kind === 'narration'
          );
        })
        .map(function (r) {
          return { sentence: r.raw, kind: r.kind };
        });
    }
    // Words and reason sentences of a text (what an `explain` must not fall short of)
    function explainSize(text) {
      var s = sentencesOf(text).filter(function (x) {
        return /[\p{L}\p{N}]/u.test(x);
      });
      return {
        words: noteWords(text),
        reasons: s.filter(function (x) {
          return hasReason(x);
        }).length,
      };
    }

    // The card under the question, "at a glance": what this lesson and this question's data say, nothing invented.
    //   answer   the answer key: {letters: ['D'], options: [<option TeX>]} or {value: '384'} (a numerical question)
    //   method, formula   the lesson's `glance` (written by the writer, checked by validate5); '' for an older lesson
    //   general  the general result with its conditions: the lesson's `remember` (the plan's approved "Carries over"), {board, text}
    //   advice   the lesson's `advice` key point, {board, text}, or null
    //   traps    [{key, letter|value, slip, mine}] where a tempting wrong answer comes from: only a wrong answer the lesson has a mistake line for
    //            (a lesson written with `glance` has one only for a slip its plan carried out; an older one needs its line to name where the
    //            answer came from, notes.origin, or the test's own wrongOrigins to name that option). slip: the mistake line's `note`, else
    //            its caption's reason. Most picked first when the test has option shares (only to order them, never shown).
    //   mine     the student's own line: {state (attemptState), letters, value, slip, taken, allowed}; null when they never opened it
    // Words to wrap, with a lone sign, letter or number ("1", "L", "=", "a)") kept with the word after it (the last one with the word before
    // it), so a row never ends or starts with it alone ("1 L" split across two rows on a phone, Q82, product critique 2026-11-12). Two-letter
    // words ("is", "of") stay words, so no long run is glued; $maths$ is never touched. lesson5.js P.noteRow wraps a kept row by these.
    function keepTogether(words) {
      var lone = function (t) {
        t = t.slice(t.lastIndexOf(' ') + 1);
        return (
          t.indexOf('$') < 0 &&
          (t.length === 1 || /^\d+(\.\d+)?$/.test(t) || (t.length === 2 && !/^[a-z]{2}$/i.test(t)))
        );
      };
      var out = (words || []).reduce(function (a, w) {
        var p = a.length ? a[a.length - 1] : null;
        if (p != null && lone(p)) a[a.length - 1] = p + ' ' + w;
        else a.push(w);
        return a;
      }, []);
      if (out.length > 1 && lone(out[out.length - 1]) && out[out.length - 1].indexOf(' ') < 0)
        out.splice(-2, 2, out[out.length - 2] + ' ' + out[out.length - 1]);
      return out;
    }
    function glance(lesson, q) {
      lesson = lesson || {};
      q = q || {};
      var opts = q.options || [],
        L = 'ABCDEFGHIJ',
        g = lesson.glance && typeof lesson.glance === 'object' ? lesson.glance : {};
      var numeric =
        q.type === 'numerical' ||
        q.type === 'integer' ||
        (opts.length &&
          !opts.some(function (o) {
            return String(o.text || '').trim();
          }));
      var num = function (v) {
        var s = String(v == null ? '' : v).trim();
        return /^-?\d+(\.\d+)?$/.test(s) ? String(parseFloat(s)) : s;
      };
      var answer = numeric
        ? { value: num(q.correctValue) }
        : opts.reduce(
            function (a, o, i) {
              if (o.isCorrect) {
                a.letters.push(L[i]);
                a.options.push(o.text);
              }
              return a;
            },
            { letters: [], options: [] },
          );
      var rem =
        lesson.remember && lesson.remember.board
          ? { board: lesson.remember.board, text: lesson.remember.caption || '' }
          : null;
      var adv =
        lesson.advice && lesson.advice.board ? { board: lesson.advice.board, text: lesson.advice.caption || '' } : null; // (the notes page types both key points' words in full: the board's are shorthand)
      var origins = {};
      (q.wrongOrigins || []).forEach(function (w) {
        if (w && w.option) origins[String(w.option).toUpperCase()] = w;
      });
      var proven = !!lesson.glance,
        said = lowList('origin'),
        traps = [],
        seen = {},
        spoken = spokenNames(lesson);
      var mistakes = [];
      (function walk(items) {
        (items || []).forEach(function (it) {
          if (!it) return;
          if (it.type === 'mistake') mistakes.push(it);
          (it.cases || []).forEach(function (c) {
            walk(c && c.items);
          });
        });
      })(
        [].concat.apply(
          [],
          (lesson.scenes || []).map(function (s) {
            return (s && s.items) || [];
          }),
        ),
      );
      mistakes.forEach(function (m) {
        var key = String(m.when || ''),
          i = -1,
          value = null;
        if (key.indexOf('value:') === 0) value = num(key.slice(6));
        else {
          opts.forEach(function (o, k) {
            if (o.id === key) i = k;
          });
          if (i < 0 || opts[i].isCorrect) return;
        }
        if (seen[key]) return;
        var low = String(m.caption || '').toLowerCase(),
          letter = i >= 0 ? L[i] : null;
        if (
          !proven &&
          !said.some(function (w) {
            return hasPhrase(low, w);
          }) &&
          !(letter && origins[letter])
        )
          return;
        var after = sentencesOf(m.caption)
          .filter(function (s) {
            return !said.some(function (w) {
              return hasPhrase(s.toLowerCase(), w);
            });
          })
          .join(' ');
        var colon = sentencesOf(m.caption)
          .map(function (s) {
            var c = s.indexOf(': ');
            return c > 0 &&
              said.some(function (w) {
                return hasPhrase(s.slice(0, c).toLowerCase(), w);
              })
              ? s.slice(c + 2)
              : '';
          })
          .join(' ');
        var slip =
          typeof m.note === 'string' && m.note.trim()
            ? rawMaths(m.note.trim(), spoken)
            : rawMaths(deriveNote(colon + ' ' + after, '', ''), spoken);
        if (!slip) return;
        seen[key] = 1;
        traps.push({
          key: key,
          letter: letter,
          value: value,
          slip: slip,
          share: i >= 0 ? parseFloat(((q.stats || {}).optionAnalysis || {})[key]) || 0 : 0,
          at: traps.length,
        });
      });
      traps.sort(function (a, b) {
        return b.share - a.share || a.at - b.at;
      });
      var state = attemptState(q),
        mine = null;
      if (state !== 'unseen') {
        var marked = (q.markedOptions || [])
          .map(function (id) {
            var k = -1;
            opts.forEach(function (o, j) {
              if (o.id === id) k = j;
            });
            return k < 0 ? null : L[k];
          })
          .filter(Boolean);
        var typed = q.inputValue == null || q.inputValue === '' ? null : num(q.inputValue);
        var own = traps.filter(function (t) {
          return t.key === state || (typed != null && t.value != null && parseFloat(t.value) === parseFloat(typed));
        })[0];
        if (own) own.mine = true;
        mine = {
          state: state,
          letters: numeric ? [] : marked,
          value: numeric ? typed : null,
          slip: own ? own.slip : '',
          taken: q.timeTaken > 0 ? q.timeTaken : null,
          allowed: q.timeAllotted > 0 ? q.timeAllotted : null,
        };
      }
      return {
        answer: answer,
        method: typeof g.method === 'string' ? g.method.trim() : '',
        formula: typeof g.formula === 'string' ? g.formula.trim() : '',
        general: rem,
        advice: adv,
        traps: traps.map(function (t) {
          return { key: t.key, letter: t.letter, value: t.value, slip: t.slip, mine: !!t.mine };
        }),
        mine: mine,
      };
    }

    function englishNames(lesson, en) {
      if (!lesson || lesson === en) return lesson;
      var pick = function (own, twin) {
        return twin || (otherScript(own) ? '' : own);
      };
      lesson.title = pick(lesson.title, en && en.title);
      if (lesson.poster)
        ['title', 'sub'].forEach(function (k) {
          lesson.poster[k] = pick(lesson.poster[k], en && en.poster && en.poster[k]);
        });
      var twins = ways(en);
      ways(lesson).forEach(function (w, i) {
        w.label = pick(w.label, twins[i] && twins[i].label);
      });
      return lesson;
    }

    // ---------- the first-time intro (ADR 0025; guides/intro.json): what its steps may do and point at ----------
    // One list for the player and the validator. A target is one of these roles (the player maps each to a real control)
    // or "line:<id>" (a demo line the intro wrote on the board). "none" lifts the spotlight.
    var INTRO = {
      do: [
        'spot',
        'tap',
        'drag',
        'write',
        'answer',
        'mark',
        'helpmark',
        'letters',
        'spots',
        'menu',
        'buttons',
        'pick',
        'show',
        'clear',
      ],
      targets: [
        'board',
        'question',
        'paths',
        'raise',
        'play',
        'restart',
        'speed',
        'cc',
        'langs',
        'captions',
        'choices',
        'notes',
        'routes',
        'steps',
        'ci',
        'teacher',
        'close',
        'flag',
        'none',
      ],
      marks: ['underline', 'double', 'strike', 'box', 'circle', 'highlight', 'cross', 'tick'],
      icons: [
        'play',
        'pause',
        'restart',
        'help',
        'bulb',
        'zap',
        'eye',
        'back',
        'stepBack',
        'x',
        'cc',
        'clock',
        'voice',
        'pen',
        'tap',
        'check',
        'target',
        'list',
        'hand',
        'arrow',
        'notebook',
        'share',
        'teacher',
        'checkCircle',
        'sliders',
        'flag',
        'momentFlag',
      ],
      // a scene card's colour: the colour of the real control it teaches (help = "Didn't get it?" and the help list,
      // look = "Look at the question", good = a right answer, mark = the board's key-point marker)
      colors: ['accent', 'help', 'look', 'good', 'mark', 'sky', 'indigo'],
    };
    function introVocab() {
      return INTRO;
    }

    // ---------- the question, read along with his voice (owner, 2026-11-12) ----------
    // A "Look at the question" line underlines a marked passage of the question. Q79: the passage was "From a uniform square plate of mass
    // M and side a, a concentric circular disc of radius a/2 is removed" and he said it his own way, a piece a sentence ("There is a square
    // plate. Its mass is M and its side is a. It is uniform…"), while the underline swept both lines by their length: whole lines under words
    // he was not saying. readAlong finds which words of the passage he says, and when, so the player underlines those, as he says them.
    // A passage → its units, in reading order: each word of its text, each $maths$ whole (the screen shows maths as one piece).
    // {text, math, w: the words it is said as (canon), brk: 1 after a comma, 2 after a sentence's end}
    function passageUnits(src) {
      var out = [];
      String(src || '')
        .replace(/<[^>]+>/g, ' ')
        .split(/(\$[^$]+\$)/)
        .forEach(function (part) {
          if (!part) return;
          if (/^\$/.test(part)) {
            out.push({ text: part, math: true, w: speakTex(part.slice(1, -1)).map(canon).filter(Boolean), brk: 0 });
            return;
          }
          passageWords(part).forEach(function (t) {
            if (t.word) out.push({ text: t.word, math: false, w: wordSaid(t.word), brk: 0 });
            else if (out.length)
              out[out.length - 1].brk = Math.max(out[out.length - 1].brk, /[,;:]/.test(t.punct) ? 1 : 2);
          });
        });
      return out;
    }
    // The words and the stops of a stretch of the question's plain text, in order: {word, at, len} or {punct}. A word with a hyphen between
    // two letters ("right-angled") is ONE word: the student sees one word and he says one ("right-angled", or "right angled"). It was two units
    // ("right", "angled"), so his first sentence hit "right" and the meaning sentence's "right angle" hit "angled" as news, and the question's
    // start was underlined a second time (Q76 m1, R16). ONE copy: passageUnits (the text) and the player's passageOnScreen (the DOM) both use it.
    function passageWords(text) {
      var re = /([\p{L}\p{N}\p{M}][\p{L}\p{N}\p{M}'’]*)|([.,;:?!])/gu,
        m,
        out = [],
        last = null,
        s = String(text || '');
      while ((m = re.exec(s))) {
        if (m[2]) {
          out.push({ punct: m[2] });
          last = null;
          continue;
        }
        var gap = last ? s.slice(last.at + last.len, m.index) : null;
        if (last && gap === '-' && /\p{L}$/u.test(last.word) && /^\p{L}/u.test(m[1])) {
          last.word += '-' + m[1];
          last.len = m.index + m[1].length - last.at;
          continue;
        }
        last = { word: m[1], at: m.index, len: m[1].length };
        out.push(last);
      }
      return out;
    }
    // The words a passage word is said as (canon): a hyphen compound is the one joined word ("right-angled" is "rightangled", as his own
    // "right-angled" is read by tokens); hearAt also hears it as consecutive words that join to it ("right angled").
    function wordSaid(word) {
      return /-/.test(word) ? [canon(word)] : speakText(word).map(canon).filter(Boolean);
    }
    // What kind of unit it is for reading along: 'letter' (a maths letter: heard only next to a word of the passage he says, "its side is a"),
    // 'filler' (never heard on its own: "of", "the"; bridged inside a phrase), 'weak' (heard, but alone it is not reading: "one", "given"),
    // 'strong' (a word that says the thing: "uniform", "radius", a formula).
    function unitKind(u) {
      var ws = u.w || [],
        weak = (LANG.matching || {}).read_weak || [];
      if (u.math && ws.length === 1 && /^\p{L}$/u.test(ws[0])) return 'letter';
      var said = ws.filter(function (w) {
        return weight(w) > 0 && !STOP.test(w);
      });
      if (!said.length) return u.math && ws.length ? 'weak' : 'filler';
      return !u.math &&
        said.every(function (w) {
          return weak.indexOf(w) >= 0 || w.length < 3;
        })
        ? 'weak'
        : 'strong';
    }
    // A line's words as readAlong hears them: canon, a Hinglish maths letter (ए) as its letter, the sentence each is in
    function heardWords(say) {
      var L = (LANG.matching || {}).letters || {},
        S = 0;
      return tokens(say).map(function (t) {
        var o = { c: canon(L[t.n] || t.n), s: S, brk: t.brk };
        if (t.brk === 2) S++;
        return o;
      });
    }
    // Is unit words ws heard at spoken word i (W from heardWords)? [first, last] spoken index, or null. A word, a number's words or a
    // formula: a formula is heard when most of it is said in order ("root three g R" for \sqrt{3gR}; one skipped word allowed between).
    function hearAt(ws, W, i) {
      var L = ws.length;
      if (!L || !W[i]) return null;
      if (L === 1) {
        // a compound said as its parts ("right angled" for right-angled): 2-3 spoken words of one sentence that join to exactly the unit's
        // word, tried first (sameWord alone would hear "right" for "rightangled": stems)
        var joined = W[i].c,
          k,
          e = -1;
        for (
          k = 1;
          k <= 2 && joined.length >= 2 && ws[0].indexOf(joined) === 0 && W[i + k] && W[i + k].s === W[i].s;
          k++
        ) {
          joined += W[i + k].c;
          if (joined === ws[0]) {
            e = i + k;
            break;
          }
        }
        if (e >= 0) return [i, e];
        return sameWord(W[i].c, ws[0]) ? [i, i] : null;
      }
      var j0 = sameWord(W[i].c, ws[0]) ? 0 : L > 2 && sameWord(W[i].c, ws[1]) ? 1 : -1;
      if (j0 < 0) return null;
      var p = i,
        m = 1;
      for (var j = j0 + 1; j < L; j++)
        for (var q = p + 1; q <= p + 2 && W[q] && W[q].s === W[i].s; q++)
          if (sameWord(W[q].c, ws[j])) {
            p = q;
            m++;
            break;
          }
      return m >= Math.max(2, Math.ceil(0.6 * L)) ? [i, p] : null;
    }
    // The words of the passage he says, in his order (the hit finder both readAlong and readClauses start from): one hit {u: unit, i0/i1: spoken
    // words, s: the spoken sentence} for each word he says that the passage holds (stems, a number's words, a formula said most of the way), a
    // word the passage has twice taken at the copy next to what he just read, a maths letter beside a word he reads ("mass is M"). W: his words
    // (heardWords), kind: each unit's kind (unitKind). No timing and no drawing: what he says, and where in the passage it is.
    function hearHits(units, say) {
      var W = heardWords(say),
        kind = units.map(unitKind),
        hits = [],
        i,
        u;
      var hearable = function (v) {
        return kind[v] === 'strong' || kind[v] === 'weak';
      };
      for (i = 0; i < W.length; i++) {
        if (!weight(W[i].c) && !/^\p{N}/u.test(W[i].c)) continue; // a filler is never where he says a thing
        var c = [];
        for (u = 0; u < units.length; u++)
          if (hearable(u)) {
            var h = hearAt(units[u].w, W, i);
            if (h) c.push({ u: u, i0: h[0], i1: h[1], s: W[i].s });
          }
        if (!c.length) continue;
        var prev = hits[hits.length - 1],
          next =
            prev && prev.s === W[i].s
              ? c.filter(function (x) {
                  return x.u > prev.u && x.u <= prev.u + 4;
                })[0]
              : null;
        // a word the passage has twice: the copy next to what he just read, else one not read yet; the same word again in one sentence
        // and not next to anything he reads is him saying it again, not reading a second copy
        var pick =
          next ||
          c.filter(function (x) {
            return !hits.some(function (y) {
              return y.u === x.u;
            });
          })[0] ||
          c[0];
        if (
          !next &&
          hits.some(function (y) {
            return y.s === W[i].s && units[y.u].w.join(' ') === units[pick.u].w.join(' ');
          })
        )
          continue;
        hits.push(pick);
        i = pick.i1;
      }
      var grew = true,
        at,
        k,
        q,
        v;
      while (grew) {
        // a maths letter beside a word he reads: "mass is M", "side is a"
        grew = false;
        hits.slice().forEach(function (h) {
          [1, -1].forEach(function (d) {
            for (k = d; Math.abs(k) <= 2; k += d) {
              v = h.u + k;
              if (v < 0 || v >= units.length || hearable(v)) return;
              if (kind[v] !== 'letter') continue;
              if (
                hits.some(function (x) {
                  return x.u === v && x.s === h.s;
                })
              )
                return;
              for (q = 1; q <= 3; q++) {
                at = d > 0 ? h.i1 + q : h.i0 - q;
                if (!W[at] || W[at].s !== h.s) break;
                if (
                  W[at].c === units[v].w[0] &&
                  !hits.some(function (x) {
                    return at >= x.i0 && at <= x.i1;
                  })
                ) {
                  hits.push({ u: v, i0: at, i1: at, s: h.s });
                  grew = true;
                  return;
                }
              }
              return;
            }
          });
        });
      }
      hits.sort(function (a, b) {
        return a.i0 - b.i0;
      });
      return { W: W, kind: kind, hits: hits };
    }
    // units (passageUnits, or the player's own from the screen) + his line → what to underline, when.
    // pieces: words he says one after another that stand one after another in the passage ({a, b} unit range, {i0, i1} spoken words);
    // groups: what is underlined together, one group at a time: a sentence's pieces, and the next sentence goes on with the same group
    // only when he reads on across the question's own punctuation (reading it out); a sentence that only names again what he already read
    // ("so the mass is spread equally") adds nothing. read: he reads the passage (2+ of its words); whole: one group, the whole passage.
    function readAlong(units, say) {
      var H = hearHits(units, say),
        kind = H.kind,
        hits = H.hits;
      var first = {};
      hits.forEach(function (h) {
        h.again = first[h.u] != null && first[h.u] < h.s;
        if (first[h.u] == null) first[h.u] = h.s;
      });
      var unsaid = function (a, b, s) {
        var n = 0;
        for (var x = a + 1; x < b; x++)
          if (
            kind[x] === 'strong' &&
            !hits.some(function (y) {
              return y.u === x && (s == null || y.s === s);
            })
          )
            n++;
        return n;
      };
      var pieces = [];
      hits.forEach(function (h) {
        var p = pieces[pieces.length - 1];
        // a piece skips at most one word that says a thing, in all (a word he says later in the sentence, out of the question's order, is
        // still skipped here: Q81 hi "block … smooth vertical circular track … lowest point")
        var skip =
          p && h.u > p.b
            ? kind.slice(p.b + 1, h.u).filter(function (k) {
                return k === 'strong';
              }).length
            : 9;
        if (p && p.s === h.s && h.u > p.b && h.i0 - p.i1 <= 4 && (p.skip || 0) + skip <= 1) {
          p.skip = (p.skip || 0) + skip;
          p.b = h.u;
          p.i1 = Math.max(p.i1, h.i1);
          p.hits.push(h);
          return;
        }
        pieces.push({ a: h.u, b: h.u, i0: h.i0, i1: h.i1, s: h.s, hits: [h] });
      });
      // a piece of one word must be a word that says the thing, said for the first time
      pieces = pieces.filter(function (p) {
        return p.hits.length > 1 || (!p.hits[0].again && kind[p.a] === 'strong');
      });
      var groups = [];
      pieces.forEach(function (p) {
        var g = groups[groups.length - 1],
          last = g && g.pieces[g.pieces.length - 1];
        if (g && g.s === p.s) {
          g.pieces.push(p);
          return;
        }
        var news = pieces.some(function (x) {
          return (
            x.s === p.s &&
            x.hits.some(function (h) {
              return !h.again;
            })
          );
        });
        if (!news) return;
        var on = false;
        for (var x = last ? last.b : 0; last && x < p.a; x++) if (units[x].brk) on = true;
        if (on && p.a > last.b && !unsaid(last.b, p.a)) {
          g.pieces.push(p);
          g.s = p.s;
          return;
        }
        groups.push({ s: p.s, pieces: [p] });
      });
      groups.forEach(function (g) {
        g.i0 = g.pieces[0].i0;
        g.i1 = Math.max.apply(
          null,
          g.pieces.map(function (p) {
            return p.i1;
          }),
        );
      });
      var said = {},
        cover = {},
        nStrong = kind.filter(function (k) {
          return k === 'strong';
        }).length;
      hits.forEach(function (h) {
        if (kind[h.u] === 'strong') said[h.u] = 1;
      });
      groups.forEach(function (g) {
        g.pieces.forEach(function (p) {
          for (var x = p.a; x <= p.b; x++) cover[x] = 1;
        });
      });
      var nSaid = Object.keys(said).length,
        missed = kind.filter(function (k, x) {
          return k === 'strong' && !cover[x];
        }).length;
      return {
        read: nSaid >= Math.min(2, nStrong) && nSaid > 0,
        whole:
          groups.length === 1 &&
          missed <= (nStrong > 4 ? 1 : 0) &&
          nStrong - nSaid <= Math.max(1, Math.floor(nStrong / 3)),
        strong: nStrong,
        said: nSaid,
        groups: groups,
        kinds: kind,
      };
    }

    // ---------- the question's underline while he reads it: clauses, forward only (S28, 2026-11-16; rebuilt 2026-11-17) ----------
    // docs/research/2026-11-16-question-underline-sync.md, design PJ. readAlong says WHICH words he says and in which order; what the player
    // DRAWS when he reads the passage piece by piece is this. Drawn in the order he SAYS the words, the underline went back and forth in
    // Hinglish ("minimum deviation का angle": the English phrase turned round by Hindi grammar): 35 backward jumps in 15 of 38 lessons, 93 underlines
    // of one or two words. Cut at the question's own punctuation, the passage is a list of clauses, and the underline moves through them only
    // forward: the clauses one spoken sentence names are visited in the QUESTION's order; a clause he names in that order GROWS with his words;
    // one he names in another order is underlined whole as he enters it and stays until he moves on. A word of a clause he has already left,
    // said in a later sentence, is not drawn again (it is in `back`).
    //
    // Sets u.c (the clause) and u.sn (the question's sentence) on each unit. A clause ends after a comma, semicolon, colon or full stop (the
    // unit's own `brk`) and after a table cell (`cell`, set by the player's passageOnScreen); a full stop before a lowercase word or a formula is
    // an abbreviation ("conc. sulphuric"), not an end. A clause of fewer than o.minUnits (3) units joins the next in the same sentence, else the
    // previous: "If $x$, then" is not two clauses; never across a cell, which always stands alone.
    function passageClauses(units, o) {
      var min = (o && o.minUnits) || 3,
        cs = [],
        c = [],
        sn = 0,
        i,
        k;
      units.forEach(function (u, i) {
        var nx = units[i + 1],
          brk = u.brk || 0;
        if (brk === 2 && nx && (nx.math || /^\p{Ll}/u.test(nx.text))) brk = 0;
        u.sn = sn;
        c.push(u);
        if (brk || u.cell || i === units.length - 1) {
          cs.push({ us: c, sn: sn, cell: !!u.cell });
          c = [];
        }
        if (brk === 2) sn++;
      });
      for (var again = true; again; ) {
        again = false;
        for (k = 0; k < cs.length && cs.length > 1; k++) {
          if (cs[k].us.length >= min) continue;
          var nx = cs[k + 1],
            pv = cs[k - 1];
          if (nx && !cs[k].cell && nx.sn === cs[k].sn) {
            nx.us = cs[k].us.concat(nx.us);
            cs.splice(k, 1);
            again = true;
            break;
          }
          if (pv && !pv.cell) {
            pv.us = pv.us.concat(cs[k].us);
            pv.cell = cs[k].cell;
            cs.splice(k, 1);
            again = true;
            break;
          }
        }
      }
      cs.forEach(function (cl, id) {
        cl.us.forEach(function (u) {
          u.c = id;
        });
      });
      return cs.length;
    }
    // units + his line → {visits, back, last}. A visit is the underline's stay in one clause: {c: the clause, a, b: the unit range, from the
    // clause's first unit when only fillers and letters stand before the first word he names in it ("the", "a"), else from that
    // word, to the last word he names in it; i0, i1: the spoken words it covers; grow: when he names its words in the question's order, the
    // steps [{a, b, i0, i1}] it is drawn in (each ends on the word he says), else null (drawn whole as he enters it)}. Visits go strictly
    // forward (a > the one before's b), at most one per clause. The first clause of a spoken sentence is entered at the sentence's first word
    // of the passage (he says the verb of a Hinglish clause first, then the noun: the clause is already lit). back: his words (hits) of a clause
    // he had already left, said in a later sentence (not drawn). last: his last word of the passage (spoken index).
    function readClauses(units, say, o) {
      var H = hearHits(units, say),
        kind = H.kind,
        hits = H.hits,
        visits = [],
        back = [],
        C = -1,
        cur = null,
        bySent = {},
        last = -1;
      passageClauses(units, o);
      hits.forEach(function (h) {
        (bySent[h.s] = bySent[h.s] || []).push(h);
        last = Math.max(last, h.i1);
      });
      Object.keys(bySent)
        .map(Number)
        .sort(function (x, y) {
          return x - y;
        })
        .forEach(function (sn) {
          var all = bySent[sn],
            hs = all.filter(function (h) {
              return units[h.u].c >= C;
            }),
            cl = [];
          all.forEach(function (h) {
            if (units[h.u].c < C && kind[h.u] === 'strong') back.push(h);
          });
          if (!hs.length) return;
          var i0 = Math.min.apply(
            null,
            hs.map(function (h) {
              return h.i0;
            }),
          );
          hs.forEach(function (h) {
            if (cl.indexOf(units[h.u].c) < 0) cl.push(units[h.u].c);
          });
          cl.sort(function (x, y) {
            return x - y;
          });
          cl.forEach(function (c, k) {
            var mine = hs.filter(function (h) {
              return units[h.u].c === c;
            });
            if (cur && c === cur.c) {
              cur.hs = cur.hs.concat(mine);
              return;
            }
            cur = {
              c: c,
              hs: mine.slice(),
              i0:
                k === 0
                  ? i0
                  : Math.min.apply(
                      null,
                      mine.map(function (h) {
                        return h.i0;
                      }),
                    ),
            };
            visits.push(cur);
          });
          C = cl[cl.length - 1];
        });
      visits = visits.filter(function (v) {
        return v.hs.length > 1 || kind[v.hs[0].u] === 'strong';
      }); // a lone filler, weak word or letter is not reading
      visits.forEach(function (v) {
        var first = -1,
          x;
        units.forEach(function (u, k) {
          if (u.c === v.c && first < 0) first = k;
        });
        v.a = Math.min.apply(
          null,
          v.hs.map(function (h) {
            return h.u;
          }),
        );
        v.b = Math.max.apply(
          null,
          v.hs.map(function (h) {
            return h.u;
          }),
        );
        v.i1 = Math.max.apply(
          null,
          v.hs.map(function (h) {
            return h.i1;
          }),
        );
        for (x = v.a; x - 1 >= first && kind[x - 1] !== 'strong'; x--);
        if (x === first)
          v.a = x; // only fillers, weak words and letters before the first word he names ("the", "a", "From a"): from the clause's start; else from that word
        else if (x - 1 === first) {
          // only the clause's OPENING word stands in the way ("Let $M$ be the plane": he names "plane"): a visit of one or two words would be a flicker, so it takes the sentence's own start
          var said = 0,
            y;
          for (y = v.a; y <= v.b; y++) if (kind[y] !== 'filler') said++;
          if (said < 3) v.a = first;
        }
        var hs = v.hs.slice().sort(function (p, q) {
          return p.i0 - q.i0;
        });
        var mono =
          hs.length > 1 &&
          hs.every(function (h, k) {
            return !k || h.u > hs[k - 1].u;
          });
        v.grow = null;
        if (mono) {
          var from = v.a,
            steps = [];
          hs.forEach(function (h, k) {
            var bb = k + 1 < hs.length ? h.u : v.b;
            if (bb < from) return;
            steps.push({ a: from, b: bb, i0: steps.length ? h.i0 : Math.min(v.i0, h.i0), i1: h.i1 });
            from = bb + 1;
          });
          if (steps.length) v.grow = steps;
        }
        delete v.hs;
      });
      return { visits: visits, back: back, last: last };
    }

    // The spoken word where he first reads the passage, or null when he does not read it: the first word of the first group, WHOLE or in
    // pieces. Q79's point on "axis" reads the whole passage ("moment of inertia about an axis ..."): the player took the pointing word
    // ("axis", 3.1 s) as where the underline begins, though he had begun the passage at "moment" (0.6 s), so the reading sweep started
    // late and the stroke ran under words he had said already. The player (P.qFirst) takes the pen from here, not from the point's `at`.
    function readFirst(units, say) {
      var A = say ? readAlong(units, say) : null;
      return A && A.read && A.groups.length ? A.groups[0].pieces[0].i0 : null;
    }

    // How much of a marked passage his point line says (the validator's warning, tools/write_lesson.py): {strong, said, read, whole}. A passage
    // he says a third of, or only talks about, is underlined whole while he names a part of it: the mark is longer than his words.
    function markSaid(mark, say) {
      var r = readAlong(passageUnits(mark), say);
      return { strong: r.strong, said: r.said, read: r.read, whole: r.whole };
    }

    // ---------- what a kept note IS (ADR 0053) ----------
    // The board colours a thing by its role (guides/board-colors.json), never by a colour a lesson names: the owner (2026-11-12) found the
    // given, the find and the reasons all in one blue. A kept note's role is the one it states (`role`), else its first word (guides/
    // language.json note_roles: a "Given" row, a "Find" row, wherever it stands), else an old colour it was given (`tone`, through the
    // palette's role.tone; the old default, blue, said nothing), else where the sidecar keeps it (palette `positions`: on a pointer at the
    // question it is a given, under a line of working it is his reason). One copy: the player and the validator use it.
    var PALETTE = { roles: {}, positions: {} };
    function setPalette(p) {
      PALETTE = p || {};
      PALETTE.roles = PALETTE.roles || {};
      PALETTE.positions = PALETTE.positions || {};
    }
    function palette() {
      return PALETTE;
    }
    function roleWord(text, kind) {
      // the word of that role the text begins with (outside maths: a row starts with words), or null
      var t = String(text || '').replace(/^\s+/, ''),
        ws = ((LANG.note_roles || {})[kind] || []).slice().sort(function (a, b) {
          return b.length - a.length;
        });
      for (var i = 0; i < ws.length; i++)
        if (new RegExp('^(?:' + alt([ws[i]]) + ')(?![\\p{L}\\p{N}])', 'iu').test(t)) return ws[i];
      return null;
    }
    function roleHead(kind) {
      // the word a heading of that role is written with (guides/language.json note_roles, its first): "Given" (QIS fix #15c)
      return ((LANG.note_roles || {})[kind] || [])[0] || null;
    }
    function noteRole(h, where) {
      if (!h) return null;
      if (h.role) return h.role;
      var w = roleWord(h.text, 'find') ? 'find' : roleWord(h.text, 'given') ? 'given' : null;
      if (w && PALETTE.roles[w]) return w;
      if (h.tone && h.tone !== PALETTE.legacyDefault)
        for (var r in PALETTE.roles) if (PALETTE.roles[r].tone === h.tone) return r;
      return PALETTE.positions[where] || PALETTE.positions.lines || null;
    }
    // A given row that goes on to what is asked ("Given: in oil, δ = 30°. Find μ.") holds two things: two rows, each in its own colour.
    // Cut after a stop (. ; ,) outside $maths$ where a find word begins; the stop that ends a sentence stays, a ; or , goes.
    function splitRoles(text) {
      var s = String(text || ''),
        out = [],
        inM = false,
        from = 0;
      for (var i = 0; i < s.length; i++) {
        if (s.charAt(i) === '$' && s.charAt(i - 1) !== '\\') {
          inM = !inM;
          continue;
        }
        if (inM || '.;,'.indexOf(s.charAt(i)) < 0 || !/\s/.test(s.charAt(i + 1))) continue;
        var rest = s.slice(i + 1).replace(/^\s+/, '');
        if (!roleWord(rest, 'find')) continue;
        out.push(s.slice(from, s.charAt(i) === '.' ? i + 1 : i).trim());
        from = s.length - rest.length;
      }
      out.push(s.slice(from).trim());
      out = out.filter(Boolean);
      return out.length > 1
        ? out.map(function (t) {
            return t.charAt(0).toUpperCase() + t.slice(1);
          })
        : [s];
    }
    // Every kept note of a sidecar gets its role (`role`, where it had none); a given row with a find in it becomes two rows (the second
    // without the first's `id`, so a `note:<id>` ref still means the first). Changes the sidecar in place, once, as it is loaded. Returns
    // [{ where, id, i, role, text }], one per kept row, for the checks.
    function noteRoles(sc) {
      var list = [];
      Object.keys(PALETTE.positions).forEach(function (where) {
        (function walk(o, id) {
          if (!o || typeof o !== 'object') return;
          var hs = Array.isArray(o.hands) ? o.hands : null;
          for (var i = 0; hs && i < hs.length; i++) {
            var h = hs[i];
            if (!h || h.do !== 'note' || !h.keep || !h.text) continue;
            var parts = !h.role && noteRole(h, where) === 'given' ? splitRoles(h.text) : [h.text];
            if (parts.length > 1) {
              h.text = parts[0];
              hs.splice.apply(
                hs,
                [i + 1, 0].concat(
                  parts.slice(1).map(function (t) {
                    var c = {};
                    Object.keys(h).forEach(function (k) {
                      if (k !== 'id') c[k] = h[k];
                    });
                    c.text = t;
                    return c;
                  }),
                ),
              );
            }
            h.role = noteRole(h, where);
            list.push({ where: where, id: id, i: i, role: h.role, text: h.text });
          }
          Object.keys(o).forEach(function (k) {
            if (k !== 'hands') walk(o[k], id == null ? k : id);
          });
        })(sc && sc[where], null);
      });
      return list;
    }

    // ---------- a step's title, for the player's steps bar (S23, owner 2026-11-16) ----------
    // What a step does, in a few plain English words: shown when the student hovers or focuses the bar's segment for it, and read out as the
    // bar's value. A lesson written since S23 carries it (`title` on a write, ask, point or drawing say item, checked by validate5). An older
    // lesson gets one from what it already has, with no new data, by ONE rule (never a list of lessons or phrases):
    //   the texts, in order: the writer's notes reason (`note`, the notes page's own words for the step), then his caption (English in both
    //   languages, ADR 0039, so a step has the same title in either); an ask reads its question sentence first (its last sentence that asks).
    //   Each sentence loses its openers ("Look at the question:", "Now", "So": guides/language.json notes.opener, the notes page's list) and
    //   is split into clauses (": ", "; ", " — ", and ", so / and / but / then / which / or"). The title is the first clause that is WORDS:
    //   two or more words of three letters or more, no maths (an equation sign, a $…$ run or raw TeX), not narration ("Let us…", notes.narration)
    //   and, for a question, the clause that asks. A clause that is all maths says nothing a student can hover for.
    //   None anywhere: a sentence's words up to its first piece of maths, with "…" ("Equal roots means…"); still none, the first clause as it is.
    //   At most TITLE_MAX characters, cut at a word with "…"; a word gets its capital back (a lone letter, a maths name of the board line or a word maths is said with keeps its case); no full stop; a
    //   question keeps its "?". Maths left in it is typed (typedText): a title never shows a backslash or a dollar.
    var TITLE_MAX = 48,
      TITLE_EQ = /[=<>\u2264\u2265\u2248\u2260\u2192\u21d2\u221d]|\$|\\[A-Za-z]|[_^]\{/;
    function titleCut(s, max) {
      s = tidy(s);
      if (s.length <= max) return s;
      var w = s.slice(0, max).split(' ');
      if (w.length > 1) w.pop();
      var out = w.join(' ').replace(/[\s,;:\u00b7\u2013\u2014-]+$/, '');
      return (out.length > max - 1 ? out.slice(0, max - 1) : out) + '\u2026';
    }
    function titleWords(c) {
      return (
        String(c)
          .replace(/\$[^$]*\$/g, ' ')
          .match(/[\p{L}]{3,}/gu) || []
      ).length;
    }
    function stepTitle(it, opts) {
      opts = opts || {};
      var max = opts.max || TITLE_MAX;
      if (!it) return '';
      if (typeof it.title === 'string' && it.title.trim()) return titleCut(typedText(it.title), max);
      var asks = function (s) {
        return /\?["')]*$/.test(s);
      };
      // the notes reason first, its FIRST clause only (a clause after its maths is a fragment: "...; flat body"), then the caption's sentences
      var noteS =
        typeof it.note === 'string'
          ? sentencesOf(it.note)
              .map(function (x) {
                return x.trim();
              })
              .filter(Boolean)[0] || ''
          : '';
      var sents = [],
        capS = sentencesOf(it.caption || '')
          .map(function (x) {
            return x.trim();
          })
          .filter(Boolean);
      if (it.type === 'ask') {
        var qs = capS.filter(asks).pop();
        if (qs) sents.push(qs);
      }
      capS.forEach(function (x) {
        if (sents.indexOf(x) < 0) sents.push(x);
      });
      if (!noteS && !sents.length) return '';
      var clauses = function (s) {
        var body = stripOpeners(s).replace(/[.!?]+["')]*$/, '');
        return body
          .split(/:\s+|;\s+|\s+[\u2014\u2013]\s+|,\s+(?=(?:so|and|but|then|which|what|how|where|when|why|who)\b)/)
          .map(function (c) {
            return tidy(stripOpeners(c));
          })
          .filter(Boolean);
      };
      // (a statement left starting on "is"/"are" lost its subject with its opener: "Here is another way" -> "is another way"; a question may)
      var good = function (c, ask) {
        return (
          !!c &&
          titleWords(c) >= 2 &&
          !TITLE_EQ.test(c) &&
          !(narration(c) && !hasReason(c, 'reason_strong')) &&
          (ask || !/^(is|are|was|were)\s/i.test(c))
        );
      };
      var pick = noteS && good(clauses(noteS)[0]) ? clauses(noteS)[0] : null,
        q = false;
      for (var i = 0; i < sents.length && !pick; i++) {
        var cs = clauses(sents[i]),
          ask = asks(sents[i]);
        if (ask && it.type === 'ask') {
          var last = cs[cs.length - 1];
          if (last && good(last, true)) {
            pick = last;
            q = true;
          }
        }
        if (!pick)
          pick =
            cs.filter(function (c, k) {
              return good(c, ask && k === cs.length - 1);
            })[0] || null;
      }
      if (!pick) {
        for (var j = 0; j < sents.length && !pick; j++) {
          var hd = tidy(stripOpeners(sents[j]).split(TITLE_EQ)[0]).replace(
            /(\s+(?:[A-Za-z]|\S*\d\S*|[^\s\p{L}]+))+$/u,
            '',
          );
          if (titleWords(hd) >= 2 && !(narration(hd) && !hasReason(hd, 'reason_strong')))
            pick =
              tidy(hd) + (tidy(hd).length < tidy(stripOpeners(sents[j])).replace(/[.!?]+$/, '').length ? '\u2026' : '');
        }
      }
      // nothing in words: the writer's own short note as it is ("Put in u² = 3gR"), else the caption's first sentence whole (the maths it does,
      // "At P: KE = ½mv², …"), never a stub of it ("At P")
      if (!pick)
        pick = noteS ? clauses(noteS)[0] || tidy(noteS) : tidy(stripOpeners(sents[0]).replace(/[.!?]+["')]*$/, ''));
      pick = typedText(pick).replace(/([_^])\{([^{}]*)\}/g, function (m, k, x) {
        // typed maths' scripts as characters where they all have one (u\u00b2), else plain
        var t = k === '_' ? SUB_CH : SUP_CH,
          r = '';
        for (var i = 0; i < x.length; i++) {
          if (!t[x.charAt(i)]) return k + x;
          r += t[x.charAt(i)];
        }
        return r;
      });
      var w0 = (/^[a-z]+(?![\p{L}\p{N}_])/u.exec(pick) || [''])[0],
        w1 = (/^a ([a-z]{3,})/.exec(pick) || ['', ''])[1],
        names = mathsNamesIn(it.board || ''),
        said = mathsWords();
      if (w0 && !said[w0] && (w0.length >= 3 || (w0.length === 2 && !names[w0]) || (w1 && !said[w1])))
        pick = pick.charAt(0).toUpperCase() + pick.slice(1); // a word, never a maths name
      var out = titleCut(pick, max - (q ? 1 : 0));
      return q && !/\u2026$/.test(out) ? out + '?' : out;
    }

    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      // node (validator, tests): read it now
      try {
        setLanguage(
          JSON.parse(
            require('fs').readFileSync(require('path').join(__dirname, '..', 'guides', 'language.json'), 'utf8'),
          ),
        );
      } catch (e) {
        console.error('lesson-core: guides/language.json not read (' + e.message + ')');
      }
      try {
        setPalette(
          JSON.parse(
            require('fs').readFileSync(require('path').join(__dirname, '..', 'guides', 'board-colors.json'), 'utf8'),
          ),
        );
      } catch (e) {
        console.error('lesson-core: guides/board-colors.json not read (' + e.message + ')');
      }
    }

    // A trial laid over a lesson's board (guides/trials/<qid>.<name>.json): objects merge key by key, "+key": [...] adds to that list, anything
    // else replaces. The player and the pipeline's references to "the lesson as a person sees it" (tools/trials.py) both call this one.
    function mergeTrial(base, add) {
      Object.keys(add || {}).forEach(function (k) {
        var v = add[k],
          kk = k.slice(1);
        if (k.charAt(0) === '+' && Array.isArray(v)) base[kk] = (base[kk] || []).concat(v);
        else if (v && typeof v === 'object' && !Array.isArray(v)) {
          if (!base[k] || typeof base[k] !== 'object' || Array.isArray(base[k])) base[k] = {};
          mergeTrial(base[k], v);
        } // a new object still resolves its "+key" lists
        else base[k] = v;
      });
      return base;
    }

    return {
      mergeTrial: mergeTrial,
      introVocab: introVocab,
      passageUnits: passageUnits,
      passageWords: passageWords,
      wordSaid: wordSaid,
      unitKind: unitKind,
      heardWords: heardWords,
      hearAt: hearAt,
      hearHits: hearHits,
      readAlong: readAlong,
      passageClauses: passageClauses,
      readClauses: readClauses,
      readFirst: readFirst,
      markSaid: markSaid,
      ways: ways,
      readingSpan: readingSpan,
      notesSig: notesSig,
      questionParts: questionParts,
      optionParts: optionParts,
      numericAnswer: numericAnswer,
      orderWays: orderWays,
      wayChars: wayChars,
      otherScript: otherScript,
      englishNames: englishNames,
      noteText: noteText,
      noteAnswer: noteAnswer,
      mathsNames: mathsNames,
      stepTitle: stepTitle,
      notesRules: notesRules,
      noteWords: noteWords,
      narration: narration,
      rawMaths: rawMaths,
      texText: texText,
      typedText: typedText,
      deriveNote: deriveNote,
      stepNote: stepNote,
      fullNote: fullNote,
      explainNote: explainNote,
      explainText: explainText,
      explainDerived: explainDerived,
      explainSteps: explainSteps,
      explainFiller: explainFiller,
      explainSize: explainSize,
      spokenNames: spokenNames,
      glance: glance,
      keepTogether: keepTogether,
      norm: norm,
      tokens: tokens,
      Timing: Timing,
      spread: spread,
      fallbackTiming: fallbackTiming,
      exactTiming: exactTiming,
      seedDurs: seedDurs,
      setLanguage: setLanguage,
      language: language,
      fill: fill,
      PHRASES: PHRASES,
      phrases: phrases,
      attemptState: attemptState,
      answered: answered,
      nextOrder: nextOrder,
      nextReason: nextReason,
      splitVerdict: splitVerdict,
      splitClosing: splitClosing,
      reactionKinds: reactionKinds,
      pickReaction: pickReaction,
      freshest: freshest,
      paceKind: paceKind,
      openingKey: openingKey,
      openingOn: openingOn,
      pickOpening: pickOpening,
      withLead: withLead,
      openingLines: openingLines,
      reactionLines: reactionLines,
      checkinLines: checkinLines,
      genderedLine: genderedLine,
      pickCheckin: pickCheckin,
      reactionOn: reactionOn,
      textWidth: textWidth,
      scriptChars: scriptChars,
      glueUnits: glueUnits,
      glueText: glueText,
      atomMarkDir: atomMarkDir,
      missingGlyphs: missingGlyphs,
      PEN: PEN,
      penOpts: penOpts,
      pauseSpec: pauseSpec,
      pauseKind: pauseKind,
      pauseWant: pauseWant,
      pauseExtra: pauseExtra,
      voicePace: voicePace,
      penPlan: penPlan,
      sentEnd: sentEnd,
      sentencesOf: sentencesOf,
      formulaAt: formulaAt,
      formulaScope: formulaScope,
      capGroups: capGroups,
      pretty: pretty,
      boardText: boardText,
      termKey: termKey,
      labelKey: labelKey,
      numWords: numWords,
      speakTex: speakTex,
      speakText: speakText,
      canon: canon,
      weight: weight,
      thingKeys: thingKeys,
      plainLetter: plainLetter,
      spokenKeys: spokenKeys,
      atFound: atFound,
      atIndex: atIndex,
      placeSides: placeSides,
      sayDraws: sayDraws,
      compileExpr: compileExpr,
      exprNames: exprNames,
      movePath: movePath,
      placeItem: placeItem,
      boardSteps: boardSteps,
      stepMarks: stepMarks,
      stepKind: stepKind,
      alignParts: alignParts,
      sameWord: sameWord,
      handsIn: handsIn,
      handSketchParts: handSketchParts,
      withoutParts: withoutParts,
      setPalette: setPalette,
      palette: palette,
      noteRole: noteRole,
      noteRoles: noteRoles,
      splitRoles: splitRoles,
      roleWord: roleWord,
      roleHead: roleHead,
    };
  });
}
