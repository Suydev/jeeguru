// Ported from the old iframe player (js/notebook.js); its UI is React (../ui).
/* eslint-disable */
// Every Quizrr logo on the notes (the watermark, the page's top logo, the foot's logo, the phone's heading) is the app's own file
// (apps/frontend/public/assets/img), not an address from the data, which a missing file made vanish without a word. The data still says
// WHERE and HOW BIG (`watermark`, `logoTop`, `footer.logo` are only switches here). The watermark is the one light logo on any paper.
import logoUrl from '../brand/jeeguru.svg';
import logoDarkUrl from '../brand/jeeguru.svg';
const appLogo = (dark) => (dark ? logoDarkUrl : logoUrl);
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
  /* QIS Notes: the notes of the lesson being watched, written out on the board, drawn as pages of a notebook.
   *
   * Contract:
   *   Notebook.preview(rec, at)  rec = {qid, subject, chapter, topic, title, lang, teacher, pages}: shows the pages of this lesson in one
   *                       window. `pages` = one {route, label, kind, svg, w, h} per solution (ADR 0032), each its own sheet (a tab) with
   *                       its name on it, so the full solution and a shorter way never mix. `svg` is the board on paper colours
   *                       (lesson5.js notePage); each image is drawn here (a 1080-wide PNG; its look is guides/notes-styles.json).
   *                       The window has a tab per solution and a Short / Full switch; nothing is saved (the saved-notes feature is gone).
   *   Notebook.link(qid)  the URL a page's "View the question" link, its PDF and a shared page point to (the host sets it: always the
   *                       platform's own address, never the one the page was opened on).
   *   Notebook.onOpenQuestion(qid, rec)  the host shows that question on its page; the notes close, nothing floats back.
   * ES5 style, no build step, like the rest of js/.
   */
  (function () {
    'use strict';
    // Storage names and the address's switches through js/gs-data.js when it is loaded (ADR 0075: the student's id in qis mode); without it,
    // exactly as before.
    var GD = rt.GSData || null;
    function qsearch() {
      return GD ? GD.search() : location.search;
    }
    var W = 1080;
    var LAYOUT = '|pages|mark|groups|glance|pics|masthead|marks2'; // (|masthead: the heading is the exam, the question's number and the subject, with a link to the question, and no question section; |marks2: the watermark is a grid of small logos over the free space; |mark: pages carry the Quizrr watermark; |groups: a step's lines kept together; |glance: the card at a glance, reasons not narration, A4) a change of how pages are laid out redraws them

    function h(tag, cls, html) {
      var e = document.createElement(tag);
      if (cls) e.className = cls;
      if (html != null) e.innerHTML = html;
      return e;
    }
    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
      });
    }
    function phSpec(name, size) {
      return { cls: 'ph ph-' + name, size: size || 16 };
    } // a Phosphor icon for ui/Icon.jsx
    function day(t) {
      return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    }
    // Every word the notebook shows by itself is data (guides/language.json `notebook`, ADR 0028), English in both languages (ADR 0039).
    // Fetched once (js/load.js keeps it); the view is built after it, so no label is ever missing.
    var WORDS = null,
      wordsP = null;
    function words() {
      if (WORDS) return Promise.resolve(WORDS);
      if (!wordsP)
        wordsP = (rt.GSLoad && rt.GSLoad.language ? rt.GSLoad.language() : Promise.resolve(null))
          .catch(function () {
            return null;
          })
          .then(function (d) {
            wordsP = null;
            if (d && d.notebook) WORDS = d.notebook;
            return WORDS || {};
          });
      return wordsP;
    }
    function say(key, vals) {
      return String((WORDS || {})[key] == null ? '' : WORDS[key]).replace(/\{(\w+)\}/g, function (m, k) {
        return vals && vals[k] != null ? vals[k] : '';
      });
    }
    function sayH(key, vals) {
      return esc(say(key, vals));
    }

    // ---------- the page image ----------
    // How a page looks is data (guides/notes-styles.json): every style draws through this one function, so what a style
    // draws is exactly what ships. The board's own colours are swapped for the style's, on the page only.
    var FALLBACK = {
      id: 'fallback',
      paper: '#ffffff',
      padX: 76,
      ruling: { kind: 'none' },
      title: { font: '600 42px "QIS Inter", "GS Symbols"', line: 52, color: '#111827' },
      meta: { font: '500 21px "QIS Inter", "GS Symbols"', color: '#6b7280' },
      footer: { font: '500 20px "QIS Inter", "GS Symbols"', color: '#6b7280' },
    };
    var stylesP = null,
      ACTIONS = {};
    // Share and Download are kept but switched off (owner, 2026-11-12): notes-styles.json `actions`, or ?share=1 in the page's address
    function actionOn(name) {
      return GD && GD.mode() === 'qis' ? false : ACTIONS[name] === true || /[?&]share=1\b/.test(qsearch());
    } // never in qis mode
    function styles() {
      if (!stylesP)
        stylesP = Promise.resolve(GD ? GD.shared('notes-styles') : null).then(function (d) {
          d = d && d.styles ? d : { chosen: FALLBACK.id, styles: [FALLBACK], words: {} };
          ACTIONS = d.actions || {};
          return d;
        });
      return stylesP;
    }
    function styleOf(set, id) {
      var want = id || set.chosen;
      return (
        set.styles.filter(function (st) {
          return st.id === want;
        })[0] || set.styles[0]
      );
    }
    function loadImg(src) {
      return new Promise(function (resolve, reject) {
        var im = new Image();
        im.onload = function () {
          resolve(im);
        };
        im.onerror = reject;
        im.src = src;
      });
    }
    function glued(words) {
      return rt.LessonCore && rt.LessonCore.glueUnits ? rt.LessonCore.glueUnits(words) : words;
    } // a number and its unit never wrap apart (Q82)
    function wrapAll(c, text, maxW, measure) {
      // every line of it: an explanation is never cut
      var out = [],
        cur = '',
        width =
          measure ||
          function (s) {
            return c.measureText(s).width;
          };
      glued(String(text).split(/\s+/)).forEach(function (w) {
        var next = cur ? cur + ' ' + w : w;
        if (cur && width(next) > maxW) {
          out.push(cur);
          cur = w;
        } else cur = next;
      });
      if (cur) out.push(cur);
      return out;
    }
    // His words on the page are his captions, and a caption writes maths the short way: "v_y", "C_new", "log_e([A]_0/[A]_t)", "2^10",
    // "x^{-1}". Printed as they are, a student read the markup itself (notes review, 2026-11-11). So the page sets them as a printed book
    // does: a subscript or a power is a smaller run, below or above the line, never a "_" or a "^". Unicode's own ₀ ² stay as they are; it
    // has no subscript y or w, so the runs are the only way that works for every name. Returns [{ t, k }], k: 0 the line, -1 below, 1 above.
    // Two forms: the braced one TeX's conversion writes (`a_{1}a_{2}`, `^{6}C_{2}`: it may start the text, it stands alone) and the shorthand a caption
    // may hold (`v_y`, `I_z,disc`, `x^-1`: a run of letters or digits after a base, up to a space).
    // A shorthand run is one script: Latin letters and digits, or Greek. "nC_VΔT" is n, C with V below, then ΔT (playerfix 2026-11-18, Q102 gold:
    // the page set "VΔT" as one subscript); "C_new", "v_y", "I_z,disc", "θ_max"'s base keep their runs.
    var SCRIPT_RE = /([_^])(?:\{([^{}]*)\}|([-−+]?(?:[A-Za-z0-9]+|[Ͱ-Ͽ]+)(?:,(?:[A-Za-z0-9]+|[Ͱ-Ͽ]+))*))/g;
    function scripts(text) {
      var out = [],
        s = String(text == null ? '' : text),
        m,
        pos = 0,
        re = new RegExp(SCRIPT_RE.source, 'g');
      var push = function (t, k) {
        if (!t) return;
        var last = out[out.length - 1];
        if (last && last.k === k) last.t += t;
        else out.push({ t: t, k: k });
      };
      while ((m = re.exec(s))) {
        var prev = s.charAt(m.index - 1);
        if (m[2] == null && (!prev || /[\s_^]/.test(prev))) {
          re.lastIndex = m.index + 1;
          continue;
        } // a shorthand script needs a base
        push(s.slice(pos, m.index), 0);
        push(m[2] != null ? m[2] : m[3], m[1] === '_' ? -1 : 1); // "I_z,disc" is one subscript; a power keeps its sign
        pos = re.lastIndex;
      }
      push(s.slice(pos), 0);
      return out;
    }
    // The typed text's look: the line's font and a script run's, at about 70% of it, the way print sets them
    function typeface(px, weight) {
      var w = weight || 400,
        sm = Math.round(px * 0.7);
      return {
        px: px,
        font: w + ' ' + px + 'px "QIS Inter", "GS Symbols"',
        small: w + ' ' + sm + 'px "QIS Inter", "GS Symbols"',
        down: Math.round(px * 0.24),
        up: Math.round(px * 0.38),
      };
    }
    function typedWidth(c, text, tf) {
      return scripts(text).reduce(function (w, r) {
        c.font = r.k ? tf.small : tf.font;
        return w + c.measureText(r.t).width;
      }, 0);
    }
    function fillTyped(c, text, x, y, tf) {
      scripts(text).forEach(function (r) {
        c.font = r.k ? tf.small : tf.font;
        c.fillText(r.t, x, y + (r.k < 0 ? tf.down : r.k > 0 ? -tf.up : 0));
        x += c.measureText(r.t).width;
      });
      c.font = tf.font;
    }
    function pagesOf(rec) {
      if (rec.stub) return [];
      return rec.pages && rec.pages.length
        ? rec.pages
        : [{ route: 'main', kind: 'main', svg: rec.svg, w: rec.w, h: rec.h, png: rec.png }];
    }
    function inked(svg, st, over) {
      // the board in this style's colours: a later rule beats the paper colours lesson5.js put there
      var k = st.ink;
      if (!k) return svg;
      if (over) k = Object.assign({}, k, over); // the question's words in blue (what it gives), the right option in green (the answer)
      // the diagram-only colours: a style's own shades, chosen against its accent; a style without them keeps the board's fallback
      var diagram = ['blue', 'purple', 'teal', 'pink', 'given']
        .map(function (n) {
          return k[n] ? ';--wb-' + n + ':' + k[n] : '';
        })
        .join('');
      // the roles' colours (ADR 0053, guides/board-colors.json): the style's own, else the colour of the role it shares (find: the answer's),
      // else the style's colour for the role's old tone name, else the palette's paper shade. A reason is the style's `reason` grey.
      var R = (rt.WB && rt.WB.PALETTE && rt.WB.PALETTE.roles) || {};
      diagram += Object.keys(R)
        .map(function (r) {
          var x = R[r],
            s = (x.same && R[x.same]) || {},
            own = typeof st[r] === 'string' ? st[r] : null;
          var c = k[r] || own || k[s.tone] || k[x.tone] || s.paper || x.paper;
          return c ? ';--wb-' + r + ':' + c : '';
        })
        .join('');
      return svg.replace(
        '</style>',
        'svg{--wb-ink:' +
          k.ink +
          ';--wb-good:' +
          k.good +
          ';--wb-bad:' +
          k.bad +
          ';--wb-accent:' +
          k.accent +
          ';--wb-muted:' +
          k.muted +
          ';--wb-hl:' +
          k.hl +
          ';--wb-card:' +
          k.card +
          diagram +
          '}' +
          (st.dark ? '.wb-under{mix-blend-mode:normal}' : '') +
          '</style>',
      );
    }
    function drawRuling(c, r, box, from) {
      if (!r || r.kind === 'none') return;
      var x0 = box.x,
        x1 = box.x + box.w,
        y1 = box.y + box.h,
        g = r.gap,
        x,
        y,
        n;
      c.save();
      c.beginPath();
      c.rect(box.x, box.y, box.w, box.h);
      c.clip();
      if (r.kind === 'lines') {
        c.strokeStyle = r.color;
        c.lineWidth = r.width || 1.5;
        for (y = from - 12; y < y1 - 120; y += g) {
          c.beginPath();
          c.moveTo(x0, y);
          c.lineTo(x1, y);
          c.stroke();
        }
        if (r.margin) {
          c.strokeStyle = r.margin;
          c.lineWidth = 2.5;
          c.beginPath();
          c.moveTo(x0 + 96, box.y);
          c.lineTo(x0 + 96, y1);
          c.stroke();
        }
      } else if (r.kind === 'dots') {
        c.fillStyle = r.color;
        for (y = box.y + g / 2; y < y1; y += g)
          for (x = x0 + g / 2; x < x1; x += g) {
            c.beginPath();
            c.arc(x, y, r.size || 1.6, 0, Math.PI * 2);
            c.fill();
          }
      } else if (r.kind === 'grid') {
        for (n = 0, x = x0; x < x1; x += g, n++) {
          c.strokeStyle = r.major && n % r.major === 0 ? r.majorColor : r.color;
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(x + 0.5, box.y);
          c.lineTo(x + 0.5, y1);
          c.stroke();
        }
        for (n = 0, y = box.y; y < y1; y += g, n++) {
          c.strokeStyle = r.major && n % r.major === 0 ? r.majorColor : r.color;
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(x0, y + 0.5);
          c.lineTo(x1, y + 0.5);
          c.stroke();
        }
      }
      c.restore();
    }
    // ---------- typed maths ----------
    // A reason, a method line or a trap may hold $TeX$ (ADR 0047: the writer's words; LC.rawMaths turns a caption's "v_y" into $v_{y}$). The
    // page types it as a printed book does, in the page's own type: Greek letters and operators as their characters (guides/notes-styles.json
    // `tex`, a table), a fraction as a/b, a root as √, and subscripts and powers left as _{…} ^{…} for `scripts` to set small. Printed raw, a
    // student read the markup itself (notes review, 2026-11-11).
    // The conversion is ONE parser, `LessonCore.texText` (js/lesson-core.js): TeX's own grammar, so a brace-less \frac12 or \sqrt3, a
    // \text{H}_2 run, nested groups, OH^-, ^6C_2, a_1a_2 and \int_{-a}^{a} all come out as text, and a command it doesn't know is dropped
    // (never printed as its name). Round 3 (2026-11-11): the old regexes here read only braced arguments, so ten lessons printed markup.
    // The page, the phone's notes, the PDF's words and the check over every lesson all go through `typed`.
    var TEX = {};
    function typed(text) {
      return rt.LessonCore.typedText(text, TEX);
    }
    // The same as plain characters (a picture's alt text in the PDF's text layer: no _{…} markers, the script's characters in line)
    function plainOf(text) {
      return scripts(text)
        .map(function (r) {
          return r.t;
        })
        .join('');
    }
    // The same, as HTML for the phone's notes: subscripts and powers as <sub>/<sup>, never a raw "_" or "^"
    function typedHtml(text) {
      return scripts(typed(text))
        .map(function (r) {
          return r.k < 0 ? '<sub>' + esc(r.t) + '</sub>' : r.k > 0 ? '<sup>' + esc(r.t) + '</sup>' : esc(r.t);
        })
        .join('');
    }

    // ---------- the working, in groups (one function for the page picture and the phone's notes, so both keep the same lines together) ----------
    // The board is cut where it has clear space (page.strips, measured in lesson5.js noteStrips). A group is what one step put on the board:
    // every strip its laid-out box takes in (the line, the answer written on its blank, a line it runs onto) and ink just under it that no
    // step's box holds (a reason he keeps under it, a mark). Nothing is ever put inside a group (Q76 rehearsal, 2026-11-10: a line was cut from
    // its own filled answer by words printed between them). A step's reason (page.whys[].text, LC.stepNote) goes with its group.
    function cutOf(page, t) {
      var f0 = page.float;
      return f0 && t.end >= f0.y && t.top <= f0.y + f0.h ? f0.x - 8 : 0;
    } // a strip beside the picture stops short of it
    function groupsOf(page) {
      var strips = (page.strips && page.strips.length ? page.strips : [{ y0: 0, y1: page.h }]).map(function (t) {
        return Object.assign({}, t);
      });
      // a slice takes at most half the clear space to each neighbour, so it never carries a piece of the next line
      strips.forEach(function (t, i) {
        var up = i ? (t.y0 - strips[i - 1].y1) / 2 : 6,
          down = i < strips.length - 1 ? (strips[i + 1].y0 - t.y1) / 2 : 6;
        t.top = Math.max(0, t.y0 - Math.min(6, Math.max(0, up)));
        t.end = Math.min(page.h, t.y1 + Math.min(6, Math.max(0, down)));
      });
      var work = strips.filter(function (t) {
          return !t.key;
        }),
        fl = page.float,
        whys = page.whys || [],
        pics = page.pics || null;
      var picBoxes = pics
        ? pics.map(function (q) {
            return { x: q.x, y: q.y, w: q.w, h: q.h };
          })
        : fl
          ? [fl]
          : [];
      // a page drawn before the reasons (its `whys` are his spoken captions, without `alt`) keeps its working and drops those words
      var reasons =
        whys.length &&
        whys.every(function (a) {
          return 'alt' in a;
        });
      var inPic = function (a) {
        // a step whose box is in a picture beside the working
        if (!picBoxes.length || a.x0 == null) return false;
        var cx = (a.x0 + a.x1) / 2,
          cy = (a.top + a.bottom) / 2;
        return picBoxes.some(function (z) {
          return cx >= z.x - 34 && cx <= z.x + z.w + 34 && cy >= z.y - 34 && cy <= z.y + z.h + 34;
        });
      };
      var hits = whys.map(function (a) {
        // the strips a step's box takes in; a page saved before boxes were kept knows only its middle
        var lo = a.top != null ? a.top : a.y,
          hi = a.bottom != null ? a.bottom : a.y,
          out = [];
        if (lo == null || inPic(a)) return out;
        work.forEach(function (t, i) {
          var ov = Math.min(t.y1, hi) - Math.max(t.y0, lo);
          if (lo === hi ? lo >= t.y0 - 6 && lo <= t.y1 + 6 : ov > Math.min(8, (t.y1 - t.y0) * 0.3)) out.push(i);
        });
        return out;
      });
      var owned = {},
        joins = {};
      hits.forEach(function (hit) {
        hit.forEach(function (i) {
          owned[i] = 1;
        });
        for (var i = hit[0] + 1; i <= hit[hit.length - 1]; i++) joins[i] = 1;
      });
      var groups = [],
        gi = [],
        loc = [];
      work.forEach(function (t, i) {
        var g = groups[groups.length - 1],
          under = g && !owned[i] && t.y0 - work[i - 1].y1 <= 48 && t.y1 - g.y0 <= 500;
        if (g && (joins[i] || under)) {
          g.strips.push(t);
          g.y1 = t.y1;
          g.end = t.end;
        } else
          groups.push({
            strips: [t],
            y0: t.y0,
            y1: t.y1,
            top: t.top,
            end: t.end,
            indent: t.indent,
            why: [],
            alts: [],
            notes: [],
            before: [],
            after: [],
          });
        gi[i] = groups.length - 1;
        loc[i] = groups[gi[i]].strips.length - 1;
      });
      // A reason goes with its step's group; a reason of a step drawn in the picture goes with the picture. A step whose group is already
      // behind (a line he comes back to) keeps its reason there: the reason belongs to the line, not to when it was said.
      // His full explanation (the default view) follows the reading, as the old page did: a step's words after its whole group, words of
      // steps with nothing on the board before the next group, a step whose group is already behind speaks where the reading is, so the
      // page keeps the lesson's order. A page drawn before the two versions existed (no `alt`) has only its explanation, in `text`.
      // Each picture state (page.pics) goes before the group of the step that first draws on it, or before the next group when that step
      // has no line of its own (`picsAt`); the reasons of the steps that drew in it go with the latest picture drawn (`picWhys`).
      var picWhy = [],
        picFull = [],
        seen = {},
        cursor = -1,
        pend = [],
        picFirst = -1,
        picsAt = (pics || []).map(function () {
          return -1;
        }),
        picWhys = (pics || []).map(function () {
          return [];
        }),
        lastPic = -1,
        stepAt = [];
      whys.forEach(function (a, k) {
        var hit = hits[k],
          gx = hit.length ? gi[hit[hit.length - 1]] : -1,
          g = gx >= 0 ? groups[gx] : null,
          text = reasons ? String(a.text || '').trim() : '';
        stepAt[k] = gx; // the group a step's own line is in (tests)
        var full = String((reasons ? a.full : a.text) || '').trim();
        if (full && a.alt && !addsTo(full, a.alt)) full = ''; // his words only say his line again: the line is the one copy
        if (text && seen[text]) text = '';
        if (text) seen[text] = 1;
        if (a.before) pend.push(a.before);
        if (pics && a.pic)
          a.pic.forEach(function (k) {
            if (picsAt[k] < 0) picsAt[k] = hit.length ? gi[hit[0]] : cursor + 1;
            lastPic = k;
          });
        // a step drawn in the picture: its reason goes under the picture, its explanation in the reading's order (beside the picture,
        // which comes in where its first words do: words of the steps that drew it were printed after later steps', 2026-11-11)
        if (!g) {
          if (text && inPic(a)) {
            picWhy.push(text);
            if (lastPic >= 0) picWhys[lastPic].push(text);
          }
          if (full) pend.push(full);
          if (inPic(a) && picFirst < 0) picFirst = cursor + 1;
          return;
        }
        if (text) g.why.push({ text: text, first: loc[hit[0]], last: loc[hit[hit.length - 1]] }); // the step's first and last strip in its group
        if (a.alt) g.alts.push({ text: a.alt, last: loc[hit[hit.length - 1]] });
        if (gx > cursor) {
          g.before = g.before.concat(pend);
          cursor = gx;
        } else groups[cursor].after = groups[cursor].after.concat(pend);
        pend = [];
        if (full) groups[cursor].after.push(full);
      });
      if (pend.length && groups.length) {
        if (cursor < 0) groups[0].before = pend.concat(groups[0].before);
        else groups[cursor].after = groups[cursor].after.concat(pend);
      }
      (page.anchors || []).forEach(function (a) {
        // "Explained further": the line it explains
        var g =
          groups.filter(function (x) {
            return a.y >= x.y0 - 6 && a.y <= x.y1 + 6;
          })[0] ||
          groups.reduce(function (b0, x) {
            return !b0 || Math.abs(x.y0 - a.y) < Math.abs(b0.y0 - a.y) ? x : b0;
          }, null);
        if (g) g.notes.push(a);
      });
      // the picture beside the working goes beside the first lines that ran beside it on the board, else the lines nearest its height
      var near = -1;
      if (fl)
        groups.forEach(function (g, i) {
          if (
            near < 0 &&
            g.strips.some(function (t) {
              return cutOf(page, t);
            })
          )
            near = i;
        });
      if (fl && near < 0)
        groups.forEach(function (g, i) {
          if (near < 0 || Math.abs(g.y0 - fl.y) < Math.abs(groups[near].y0 - fl.y)) near = i;
        });
      if (fl && picFirst >= 0 && picFirst < groups.length) near = picFirst; // where he first talks about it
      // a picture state he never drew in a step of its own (nothing to place it by) goes beside the lines nearest its height on the board
      picsAt.forEach(function (at, k) {
        if (at >= 0) return;
        var best = -1;
        groups.forEach(function (g, i) {
          if (best < 0 || Math.abs(g.y0 - pics[k].y) < Math.abs(groups[best].y0 - pics[k].y)) best = i;
        });
        picsAt[k] = best;
      });
      // two states of one picture before the same group: only the later one is shown (the picture as it stands where it is used)
      picsAt.forEach(function (at, k) {
        for (var m = k + 1; m < picsAt.length; m++)
          if (pics[m].zone === pics[k].zone && picsAt[m] === at) {
            picsAt[k] = -2;
            break;
          }
      });
      if (!pics && fl) picsAt = [near];
      var keyStrips = strips.filter(function (t) {
        return t.key && !t.head;
      });
      return {
        strips: strips,
        groups: groups,
        near: near,
        pics: pics,
        picsAt: picsAt,
        stepAt: stepAt,
        picWhys: picWhys,
        picWhy: picWhy,
        picFull: picFull,
        keyStrips: keyStrips,
        named: strips.some(function (t) {
          return t.head;
        }),
      };
    }
    // the board's picture cut to a box of it (page units): the phone's notes show the working a group at a time
    function cropSvg(svg, page, r) {
      return String(svg).replace(/<svg\b[^>]*>/, function (tag) {
        return tag
          .replace(
            /viewBox="[^"]*"/,
            'viewBox="' +
              [page.x0 + r.x, page.y0 + r.y, r.w, r.h]
                .map(function (v) {
                  return Math.round(v);
                })
                .join(' ') +
              '"',
          )
          .replace(/\swidth="[^"]*"/, ' width="' + Math.round(r.w) + '"')
          .replace(/\sheight="[^"]*"/, ' height="' + Math.round(r.h) + '"');
      });
    }
    // How long they took, in words the page shows: "1 min 53 s"
    function duration(sec, words) {
      sec = Math.round(parseFloat(sec) || 0);
      var m = Math.floor(sec / 60),
        s = sec % 60;
      return m && s
        ? String(words.minSec || '')
            .replace('{m}', m)
            .replace('{s}', s)
        : m
          ? String(words.mins || '').replace('{m}', m)
          : String(words.secs || '').replace('{s}', s);
    }
    // The student's own line on the card (ADR 0047 `mine`): what they did, the slip it was when it was a trap, their time against the time allowed
    function ownLine(gl, words) {
      var m = gl && gl.mine;
      if (!m) return null;
      var what =
        m.state === 'skipped'
          ? words.gSkipped
          : m.value != null
            ? String(words.gWrote || '').replace('{a}', m.value)
            : String(m.state === 'correct' ? words.gRight : words.gMarked || '').replace(
                '{a}',
                m.letters && m.letters.length ? '(' + m.letters.join(', ') + ')' : '',
              );
      var time =
        m.taken && m.allowed
          ? String(words.gTime || '')
              .replace('{t}', duration(m.taken, words))
              .replace('{a}', duration(m.allowed, words))
          : m.taken
            ? duration(m.taken, words)
            : '';
      return {
        what: what || '',
        slip: m.state !== 'correct' && m.slip ? m.slip : '',
        time: time,
        good: m.state === 'correct',
        bad: m.state !== 'correct' && m.state !== 'skipped',
      };
    }

    // Which words go with the working: 'short', one ∵ reason a step, or 'full', his whole explanation as notes. Short is the default every
    // time the notes open (owner 2026-11-22, ADR 0077: it was 'full' and remembered on the device): the student's switch lasts until the
    // notes close (close() puts it back), so it is held here and never stored. The old stored choice (gs-notes-mode) is no longer read.
    var MODE = 'short';
    function notesMode() {
      return MODE;
    }
    function setMode(m) {
      MODE = m === 'full' ? 'full' : 'short';
    }

    // "∵" drawn: two dots above, one below, at the size of the words beside it (baseline y)
    function because(c, x, y, px, color) {
      var k = px / 20,
        r = 2.1 * k;
      c.fillStyle = color;
      [
        [3, -12],
        [13, -12],
        [8, -3.5],
      ].forEach(function (d) {
        c.beginPath();
        c.arc(x + d[0] * k, y + d[1] * k, r, 0, Math.PI * 2);
        c.fill();
      });
    }

    // ---------- the page image ----------
    // One solution → short pages, never one long scroll (owner-approved look, 2026-11-11, after a student review).
    // Page 1 is what a student revises from: the lesson's title, the question with the right option marked, then the card at a glance (answer,
    // method, key formula, key points, traps, their own line). Then the working, cut where the board has clear space, each step's one reason
    // beside or under it (marked ∵, in grey, so it survives a black and white print), the picture beside the steps that use it, and what they
    // opened to understand better right after the line it explains. Colour has one meaning, said in the footer: black working, blue from the
    // question, green the answer. A4's shape, so the PDF is a true A4 page. Returns one PNG per page; opt.raw: the canvases and the words
    // drawn on each (for the PDF's text layer), at opt.scale times the size, so the ink stays sharp in print.
    var PAGE_H = Math.round(W * Math.SQRT2),
      MARKLOG = [];
    // The key points in his full words (glance.general / glance.advice captions), each without its spoken lead-in label ("Remember:")
    function keyList(gl) {
      // each key point on its own, so the page lists them as points (owner, 2026-11-16)
      return [gl && gl.general, gl && gl.advice]
        .filter(function (k) {
          return k && k.text;
        })
        .map(function (k) {
          var t = String(k.text)
            .replace(/^\s*[A-Za-z][a-z]+(?: [a-z]+)?:\s*/, '')
            .trim();
          return t.charAt(0).toUpperCase() + t.slice(1);
        })
        .filter(Boolean);
    }
    function keyWords(gl) {
      return keyList(gl).join(' ');
    }
    // Two or more key points are a list: a small grey dot before each (one point alone needs none). The dot's size and gap are KEY_DOT.
    var KEY_DOT = { r: 4, indent: 22, gap: 8, color: '#9ca3af' };
    // The key points are printed ONCE (rh5 review F9, 2026-11-13). Each key point is a pair, {board, text}: the line he wrote in the board's
    // Key points box and the same point in his full words (LC.glance). The card printed his handwriting AND, in the Full explanation, the
    // typed words under it, so every lesson's page said each key point twice (132 of 132 lesson files carry both; it read as a repeat once
    // the board lines became whole sentences, rh5). One version is one copy: the Full explanation types his full words (the owner's
    // critique 2026-11-12: shorthand cannot be read back a week later; real text, the phone's ≥ 14 px, the PDF's words), Short notes keep
    // his handwriting alone. A point with board words but no full words would lose its board line, so then the handwriting stays alone.
    function keyTyped(gl, full) {
      var ks = [gl && gl.general, gl && gl.advice].filter(function (k) {
        return k && (k.board || k.text);
      });
      return full &&
        ks.length &&
        ks.every(function (k) {
          return String(k.text || '').trim();
        })
        ? keyWords(gl)
        : '';
    }
    // Does a step's typed explanation say anything its own written line does not? (the same fault's other copy, 2026-11-13: "Given: f(x) =
    // |x² − 2x − 3| + x." printed under the line that writes exactly that). Compared as the words and numbers they carry, maths typed
    // (`typed`), case and order ignored; a run of words only partly in the line, or one more word, is something more.
    function tokensOf(t) {
      return (
        plainOf(typed(String(t || '')))
          .toLowerCase()
          .match(/[a-z\u00c0-\u024f\u0370-\u03ff]+|\d+(?:\.\d+)?/g) || []
      );
    }
    function addsTo(t, line) {
      var a = tokensOf(t),
        have = {};
      if (!a.length) return false;
      tokensOf(line).forEach(function (w) {
        have[w] = (have[w] || 0) + 1;
      });
      return (
        !line ||
        a.some(function (w) {
          if (!have[w]) return true;
          have[w]--;
          return false;
        })
      );
    }
    // The watermark over the WHOLE page (owner, 2026-11-13: "throughout the page, all over, not only in empty places; 2–3 more lines a page"):
    // the same small horizontal logos in a staggered grid, every cell of `area` used, over words and pictures alike. The page draws them
    // ON TOP of everything in a multiply blend (screen on dark paper), so they tint white cards and pictures the same as the paper and can
    // never make ink lighter: under the mark the darkest pairs keep their contrast, and every text colour of the page stays WCAG AA on
    // its paper (computed from the style's colours and the logo's). `pitchY` is the rows' step
    // (120 on the 1080-wide page: 12 rows on A4 where the old 150 gave about 10). The grid starts half a step in, so rows sit evenly from
    // the top edge to the bottom one; `gap` is the tallest band of the page no logo row crosses (the checks read it).
    // The logos are drawn this much larger than the data's `watermark.height` (page) and `watermark.phone.height` (phone) say (2026-11-27: "a little
    // bigger"); the spacing (`pitchX`, `pitchY`) is the data's own, so the grid and its rows do not move. One number to tune.
    var WM_SCALE = 1.3;
    function tileMarks(area, cfg, aspect) {
      var h = (cfg.height || 30) * WM_SCALE,
        w = h * (aspect || 2.5),
        px = cfg.pitchX || 220,
        py = cfg.pitchY || 120,
        out = [];
      var rows = Math.max(1, Math.round((area.y1 - area.y0) / py)),
        step = (area.y1 - area.y0) / rows;
      for (var row = 0; row < rows; row++) {
        var y = area.y0 + step * (row + 0.5) - h / 2,
          x0 = area.x0 + (row % 2 ? px / 2 : 0) - px / 2;
        for (var x = x0; x < area.x1; x += px)
          if (x + w / 2 > area.x0 && x + w / 2 < area.x1) out.push({ x: x, y: y, w: w, h: h }); // (at least half of each logo on the sheet: no sliver at an edge)
      }
      return { marks: out, rows: rows, gap: step };
    }
    // Where "View the question" leads: the question's page on Quizrr, always on the platform's own address (Notebook.link), whatever address
    // the notes were drawn on, so a copy of the page or its PDF that went elsewhere still brings the student back here
    function questionHref(qid) {
      return Notebook.link ? Notebook.link(qid) : 'https://app.quizrr.in/';
    }
    function numAnswer(q, gl, words) {
      var raw =
        q.answer != null && q.answer !== ''
          ? q.answer
          : (q.attempt && q.attempt.answer) ||
            ((q.opts || [])[0] && q.opts[0].text) ||
            (gl && (gl.answerText || (gl.answer && gl.answer.value))) ||
            '';
      var a = rt.LessonCore.numericAnswer(raw);
      return a.kind === 'range'
        ? {
            text: a.from + ' ' + (words.rangeTo || 'to') + ' ' + a.to,
            note: words.answerRangeNote || 'Any value in this range',
          }
        : { text: a.value, note: '' };
    }
    function drawPage(rec, page, styleId, retried, opt) {
      page = page || rec;
      opt = opt || {};
      var K = opt.scale || 1;
      return Promise.all([styles(), words()]).then(function (sw) {
        // (the page's link is a word of language.json: it is loaded before anything is drawn)
        var set = sw[0];
        TEX = set.tex || {};
        var st = styleOf(set, styleId),
          words = set.words || {},
          meta = st.meta,
          foot = st.footer || {},
          inks = st.ink || {};
        var fonts = document.fonts
          ? Promise.all(
              [
                st.title.font,
                meta.font,
                meta.date,
                foot.font,
                '600 24px "QIS Inter", "GS Symbols"',
                '500 20px "QIS Inter", "GS Symbols"',
                '400 19px "QIS Inter", "GS Symbols"',
                '600 19px "QIS Inter", "GS Symbols"',
                '400 20px "QIS Inter", "GS Symbols"',
                '500 21px "QIS Inter", "GS Symbols"',
                '600 15px "QIS Inter", "GS Symbols"',
                '700 40px "QIS Inter", "GS Symbols"',
                '600 17px "QIS Inter", "GS Symbols"',
                '600 16px "QIS Inter", "GS Symbols"',
              ]
                .filter(Boolean)
                .map(function (f) {
                  return document.fonts.load(f).catch(function () {});
                })
                .concat([
                  document.fonts
                    .load('400 20px "GS Symbols"', '\u2194\u221D\u2235\u2234\u21D2\u2248')
                    .catch(function () {}),
                ]),
            )
          : Promise.resolve(); // the symbols Inter lacks (↔ ∝ ∵ …) come from our own font, never a system font's luck (F5)
        var urls = [],
          pic = function (svg, over) {
            if (!svg) return Promise.resolve(null);
            var u = URL.createObjectURL(new Blob([inked(svg, st, over)], { type: 'image/svg+xml' }));
            urls.push(u);
            return loadImg(u).catch(function () {
              return null;
            });
          };
        var main = !page.kind || page.kind === 'main',
          gl = page.glance || (main ? rec.glance || null : null),
          FULL = (opt.mode || notesMode()) !== 'short';
        var q = rec.question || {},
          deep = page.deep || [],
          optsQ = Array.isArray(q.opts) ? q.opts : [];
        var logos = [st.logoTop && appLogo(st.dark), foot.logo && appLogo(st.dark)].map(function (u) {
          return u
            ? loadImg(u).catch(function () {
                return null;
              })
            : null;
        });
        var wmk = set.watermark,
          wmSrc = wmk ? logoUrl : '';
        var blue = { ink: inks.given || inks.blue },
          green = { ink: inks.good }; // the question's words are what it gives (blue), the right option the answer (green)
        return Promise.all([
          fonts,
          pic(page.svg),
          logos[0],
          logos[1],
          [], // (the question's own pictures are no longer on the page: it is one link away)
          Promise.all(
            optsQ.map(function (o) {
              return pic(o.svg, o.right ? green : blue);
            }),
          ),
          Promise.all(
            deep.map(function (d) {
              return pic(d.svg);
            }),
          ),
          wmSrc
            ? loadImg(wmSrc).catch(function () {
                return null;
              })
            : null,
          pic(gl && gl.formulaPic && gl.formulaPic.svg),
          pic(gl && gl.generalPic && gl.generalPic.svg),
          Promise.all(
            (page.pics || []).map(function (q) {
              return pic(q.svg);
            }),
          ),
        ])
          .then(function (r) {
            // each state of each picture, as it stood (lesson5 notePics)
            urls.forEach(function (u) {
              URL.revokeObjectURL(u);
            });
            var img = r[1],
              qImgs = r[4] || [],
              optPics = r[11] || [],
              optImgs = r[5],
              deepImgs = r[6],
              formulaImg = r[8],
              generalImg = r[9],
              probe = document.createElement('canvas').getContext('2d');
            var inset = st.frame ? st.frame.pad : 0,
              L = inset + (st.padL || st.padX),
              R = W - inset - st.padX,
              FOOT = (foot.height || 92) + (inset ? 8 : 0); // the foot's height is the style's (guides/notes-styles.json footer.height; owner 2026-11-16: a bit lower)
            var ui = st.ui || inks.accent || '#4338ca',
              good = inks.good || '#047857',
              bad = inks.bad || '#b91c1c',
              muted = meta.color,
              text = st.title.color;
            var why = st.reason || muted,
              panel = st.panel || (st.dark ? 'rgba(255,255,255,.05)' : 'rgba(29,41,51,.035)'),
              line = st.rule || '#e5e7eb';
            var bottom = PAGE_H - inset - FOOT - 18,
              s0 = Math.min((R - L + 16) / page.w, 0.92),
              QS = 0.62,
              QP = 24,
              QW = R - L - 2 * QP;
            var G = groupsOf(page),
              groups = G.groups,
              fl = page.float,
              picImgs = r[10] || [];
            // The rightmost ink in each row of the board's picture: a step's box on the page (`ex`, what the watermark keeps clear of) is where
            // its ink really ends. Its lines' extent (`x1`) was not enough: a drawing in the working (Q83's number line) ran past it, and a logo
            // sat on its labels. Read once from the picture itself; the layout still uses the lines' extent, so no page moves.
            var inkRow = null;
            if (img) {
              try {
                var bcv = document.createElement('canvas');
                bcv.width = img.width;
                bcv.height = img.height;
                var bcx = bcv.getContext('2d');
                bcx.drawImage(img, 0, 0);
                var bd = bcx.getImageData(0, 0, bcv.width, bcv.height).data,
                  BW = bcv.width;
                inkRow = new Int32Array(bcv.height);
                for (var by = 0; by < bcv.height; by++) {
                  var bm = -1;
                  for (var bx = BW - 1; bx >= 0; bx--)
                    if (bd[(by * BW + bx) * 4 + 3] > 8) {
                      bm = bx;
                      break;
                    }
                  inkRow[by] = bm;
                }
              } catch (e) {
                inkRow = null;
              }
            }
            var inkRight = function (strips) {
              // in the board's units: the rightmost ink of these strips, within what the page draws of them (null: unknown)
              if (!inkRow) return null;
              return strips.reduce(function (m, t) {
                var lim = cutOf(page, t) || page.w;
                for (var y = Math.max(0, Math.floor(t.top)); y < Math.min(inkRow.length, Math.ceil(t.end)); y++)
                  m = Math.max(m, Math.min(inkRow[y] + 2, lim));
                return m;
              }, 0);
            };
            // the pictures this page places: each state of each (page.pics), else the one cut out of the board (an old page)
            var picList = (G.pics || (fl ? [{ x: fl.x, y: fl.y, w: fl.w, h: fl.h, legacy: true }] : []))
              .map(function (q, k) {
                return { q: q, at: G.picsAt[k], k: k };
              })
              .filter(function (pp) {
                return pp.at !== -2;
              });
            var fit = function (w, h, k) {
              var f = Math.min(1, QW / (w * k));
              return { w: w * k * f, h: h * k * f };
            };
            var capital = function (t) {
              t = String(t || '');
              return t.charAt(0).toUpperCase() + t.slice(1);
            };
            var box = function (c, x, yy, w, h, rad) {
              c.beginPath();
              if (c.roundRect) c.roundRect(x, yy, w, h, rad);
              else c.rect(x, yy, w, h);
            };
            // The heading (owner, 2026-11-12): NOT the lesson's title but where the question comes from: the exam's name, the question's number,
            // the subject (and chapter) as small labels. The same on every page: the full masthead on page 1, a running header after it.
            var exam = (Notebook.examOf && Notebook.examOf(rec.qid)) || rec.exam || '',
              qNo = (Notebook.numberOf ? Notebook.numberOf(rec.qid) : 0) || rec.n || 0;
            // the section the number counts in ("Physics Single Correct"): the number alone says little when each section starts at 1
            var section = (Notebook.sectionOf && Notebook.sectionOf(rec.qid)) || rec.section || '';
            var qLabel = qNo ? String(words.questionN || '').replace('{n}', qNo) : '',
              heading =
                [exam, qLabel && section ? qLabel + ' (' + section + ')' : qLabel].filter(Boolean).join('  ·  ') ||
                rec.subject ||
                '';
            var TINT = (set.masthead && set.masthead.chipTint) || 0.09; // the labels' tint of the brand purple (three candidates were drawn, evals/notes-review/notes2/candidates-masthead.png: this is the one chosen)
            // the page's look (notes-styles.json `masthead.look`; opt.look draws another for the design rounds, evals/notes-flow/draw.js --look):
            // 'soft' tinted labels, a short accent, a tinted card; 'band' a tinted band behind the heading, a white card with a brand edge;
            // 'rule' no fills: outlined labels, a full brand rule under the heading, the card as rules only
            var LOOK = opt.look || (set.masthead && set.masthead.look) || 'soft';
            var rgba = function (hex, a) {
              var m = /^#?([0-9a-f]{6})$/i.exec(hex || ''),
                n = m ? parseInt(m[1], 16) : 0x4338ca;
              return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
            };
            // the question's own page is one link away (the host answers: it knows where the question is); a sheet with no host question has none
            var qLink = qNo && rec.qid ? say('viewQuestion') : '';
            // the heading's words in runs of one colour each: the exam's name, a dot, "Question 4"; wrapped by word, two lines at most
            var HPX = 38,
              HF = '700 38px "QIS Inter", "GS Symbols"',
              HLH = 48;
            probe.font = '600 19px "QIS Inter", "GS Symbols"';
            // (owner, 2026-11-13) the link is no longer beside the heading but under it, on the page's left text edge, a row of its own (LROW):
            // the heading has the full width, the Quizrr mark alone holds the top right
            var LROW = qLink ? 28 : 0;
            probe.font = HF;
            var headRuns = [];
            if (exam)
              exam.split(/\s+/).forEach(function (w0) {
                headRuns.push({ t: w0, k: 'a' });
              });
            if (exam && qLabel) headRuns.push({ t: '·', k: 's' });
            if (qLabel) headRuns.push({ t: qLabel, k: 'q' }); // "Question 52" is one piece: it never splits across two lines
            if (qLabel && section)
              ('(' + section + ')').split(/\s+/).forEach(function (w0) {
                headRuns.push({ t: w0, k: 'q' }); // the section's name wraps by word, in the number's colour
              });
            if (!headRuns.length && heading) headRuns.push({ t: heading, k: 'a' });
            var wrapHead = function (maxW) {
              var ls = [[]],
                x = 0,
                sp = probe.measureText(' ').width;
              headRuns.forEach(function (r0) {
                var w1 = probe.measureText(r0.t).width,
                  ln = ls[ls.length - 1];
                if (ln.length && x + sp + w1 > maxW) {
                  // a new line
                  if (ln[ln.length - 1].k === 's' && ln.length > 1) ln.pop(); // the dot between the exam and the number is not left at a line's end
                  ls.push([]);
                  ln = ls[ls.length - 1];
                  x = 0;
                }
                ln.push({ t: r0.t, k: r0.k, w: w1, x: x ? x + sp : 0 });
                x = (x ? x + sp : 0) + w1;
              });
              if (ls.length > 2) {
                ls = ls.slice(0, 2);
                var last = ls[1];
                while (last.length > 1 && last[last.length - 1].x + last[last.length - 1].w > maxW - 30) last.pop();
                last.push({
                  t: '…',
                  k: 'a',
                  w: probe.measureText('…').width,
                  x: last.length ? last[last.length - 1].x + last[last.length - 1].w + 2 : 0,
                });
              }
              return ls;
            };
            // A long exam name first gets a smaller type (down to 30 px) to stay on one line, and wraps only then, so the masthead is never
            // taller than the old title block (one line of the lesson's title: 214 px from the top)
            var headLines = [];
            for (HPX = 38; HPX >= 30; HPX -= 2) {
              HF = '700 ' + HPX + 'px "QIS Inter", "GS Symbols"';
              probe.font = HF;
              headLines = wrapHead(R - L);
              if (headLines.length === 1) break;
            }
            if (headLines.length > 1) {
              HPX = 30;
              HF = '700 30px "QIS Inter", "GS Symbols"';
              probe.font = HF;
              headLines = wrapHead(R - L);
            }
            HLH = Math.round(HPX * 1.2);
            var HASC = Math.round(HPX * 0.9); // from the labels' row to the heading's first baseline
            var chipsTxt = [rec.subject, rec.chapter].filter(Boolean);
            // where the content starts: page 1 under the masthead, a later page under its running header
            var mastH = 46 + 34 + 14 + HASC + (headLines.length - 1) * HLH + 56 + LROW; // the labels' row, the heading, the link, the accent: a one-line heading no taller than the old title block (214)
            var heads = function (n) {
              return inset + (n === 1 ? mastH : 62 + 14 + 40 + 6);
            };
            var roomOn = function (n) {
              return bottom - heads(n);
            }; // the most one page holds: nothing may be taller, so nothing is ever cut
            var label = function (c, t, x, y, color, px) {
              c.fillStyle = color || muted;
              c.font = '600 ' + (px || 17) + 'px "QIS Inter", "GS Symbols"';
              if ('letterSpacing' in c) c.letterSpacing = '1.2px';
              c.fillText(String(t).toUpperCase(), x, y);
              if ('letterSpacing' in c) c.letterSpacing = '0px';
            };
            var badge = function (c, n, cx, cy, rad) {
              c.fillStyle = ui;
              c.beginPath();
              c.arc(cx, cy, rad, 0, Math.PI * 2);
              c.fill();
              c.fillStyle = st.paper;
              c.font = '600 ' + Math.round(rad * 1.25) + 'px "QIS Inter", "GS Symbols"';
              c.textAlign = 'center';
              c.fillText(String(n), cx, cy + rad * 0.44);
              c.textAlign = 'left';
            };
            // typed words, every line of them, their maths set as print sets it (typed + scripts)
            var TF = typeface(20),
              TFB = typeface(21, 500);
            var para = function (t, w, tf, lh) {
              tf = tf || TF;
              lh = lh || Math.round(tf.px * 1.4);
              var ls = wrapAll(probe, typed(t), w, function (x) {
                return typedWidth(probe, x, tf);
              });
              // draw(…, from, to): only those lines, from the given y (a paragraph a page turn splits)
              // `nbLine`: the whole line being typed, for a reader of the canvas (a line is drawn in runs: its subscripts are their own)
              return {
                ls: ls,
                lh: lh,
                h: ls.length * lh,
                draw: function (c, x, y, color, from, to) {
                  c.fillStyle = color || text;
                  ls.slice(from || 0, to == null ? ls.length : to).forEach(function (ln, k) {
                    c.nbLine = ln;
                    fillTyped(c, ln, x, y + tf.px + k * lh - 4, tf);
                  });
                  c.nbLine = null;
                },
              };
            };
            // the key points, typed: one paragraph each, a dot before each when there are two or more (owner, 2026-11-16)
            var keyDot = function (c, x, y) {
              c.fillStyle = KEY_DOT.color;
              c.beginPath();
              c.arc(x + KEY_DOT.r, y, KEY_DOT.r, 0, Math.PI * 2);
              c.fill();
            };
            var keyParas = function (g) {
              var list = keyList(g),
                dot = list.length > 1,
                ind = dot ? KEY_DOT.indent : 0,
                lh = Math.round(TF.px * 1.45);
              var ps = list.map(function (t) {
                return para(t, VW - 10 - ind, TF, lh);
              });
              var h = ps.reduce(function (a, p, i) {
                return a + p.h + (i ? KEY_DOT.gap : 0);
              }, 0);
              return {
                h: h,
                draw: function (c, x, y) {
                  ps.forEach(function (p, i) {
                    y += i ? KEY_DOT.gap : 0;
                    if (dot) keyDot(c, x - 6, y + TF.px * 0.62);
                    p.draw(c, x + ind, y, st.explain || '#374151');
                    y += p.h;
                  });
                },
              };
            };
            // a reason: "∵" and its words, in the reasons' grey. The mark is drawn, three dots as a teacher makes them: the type's own ∵ is a
            // speck at this size (Inter draws it smaller than a full stop), and it is what tells a reason apart in a black and white print.
            var reason = function (t, w) {
              var mw = 24,
                p = para(t, w - mw);
              return {
                h: p.h,
                draw: function (c, x, y) {
                  because(c, x + 1, y + TF.px - 4, TF.px, why);
                  c.nbWords = true;
                  p.draw(c, x + mw, y, why);
                  c.nbWords = false;
                },
              };
            };

            // ---- the options: only the right one's picture, for the card's Answer row (owner, 2026-11-12: no question section on the page;
            // the question is one link away) ----
            probe.font = '600 18px "QIS Inter", "GS Symbols"';
            var optRows = optsQ
              .map(function (o, i) {
                var z = optImgs[i] ? fit(o.w, o.h, 0.9) : { w: 0, h: 0 }; // the answer is the card's largest thing (product critique 2026-11-12: it was its smallest, at the old question's 0.62)
                return { z: z, im: optImgs[i], w: o.w, h0: o.h, right: o.right, alt: o.text };
              })
              .filter(function (o) {
                return o.im;
              });

            // ---- the card at a glance ----
            var GP = 24,
              LAB = 176,
              VX = L + GP + LAB,
              VW = R - GP - VX;
            var keyW = G.keyStrips.reduce(function (m, t) {
              return Math.max(m, (t.x1 != null ? t.x1 : page.w) + 16);
            }, 0);
            var glanceRows = function (s) {
              var rows = [],
                add = function (lab, h, draw) {
                  if (h > 0) rows.push({ label: lab, h: h, draw: draw });
                };
              if (!gl) return rows;
              var rights = optRows.filter(function (o) {
                return o.right;
              });
              if (rights.length && !(q.attempt && q.attempt.numeric)) {
                var ah = rights.reduce(function (a, o) {
                  return a + Math.max(44, o.z.h - 6);
                }, 0);
                add(words.gAnswer, ah, function (c, y) {
                  rights.forEach(function (o) {
                    var hh = Math.max(44, o.z.h - 6);
                    c.drawImage(o.im, VX - 8, y + (hh - o.z.h) / 2 - 2, o.z.w, o.z.h);
                    y += hh;
                  });
                });
              } else if (gl.answerText || (gl.answer && gl.answer.value)) {
                var av =
                  q.attempt && q.attempt.numeric
                    ? numAnswer(q, gl, words).text
                    : String(gl.answerText || gl.answer.value);
                add(words.gAnswer, 40, function (c, y) {
                  c.fillStyle = good;
                  c.font = '700 36px "QIS Inter", "GS Symbols"';
                  c.fillText(av, VX, y + 34);
                });
              }
              if (gl.method) {
                var pm = para(gl.method, VW, TFB, 29);
                add(words.gMethod, pm.h, function (c, y) {
                  pm.draw(c, VX, y);
                });
              }
              if (formulaImg && gl.formulaPic) {
                var fk = Math.min(0.72, (VW - 36) / gl.formulaPic.w),
                  fw = gl.formulaPic.w * fk,
                  fh = gl.formulaPic.h * fk;
                add(words.gFormula, fh + 16, function (c, y) {
                  // the formula on white in a hairline of the brand's tint (a black frame was the heaviest thing on the card)
                  c.fillStyle = st.paper;
                  box(c, VX - 2, y, fw + 20, fh + 14, 10);
                  c.fill();
                  c.strokeStyle = rgba(ui, 0.32);
                  c.lineWidth = 1.5;
                  box(c, VX - 2, y, fw + 20, fh + 14, 10);
                  c.stroke();
                  c.drawImage(formulaImg, VX + 6, y + 7, fw, fh);
                });
              }
              if (G.keyStrips.length) {
                var ks = Math.min(s, (VW + 12) / keyW),
                  kh = G.keyStrips.reduce(function (a, t, i) {
                    return a + (t.end - t.top) * ks + (i ? 2 : 0);
                  }, 0);
                // Full explanation: under his shorthand, the key points in his own full words (the lesson's remember/advice captions; product
                // critique 2026-11-12: "total ≈ it if s ≪ it" cannot be read back a week later). Short notes keep the shorthand alone.
                // one copy (keyTyped): the Full explanation his full words, Short notes his handwriting
                var kWords = keyTyped(gl, FULL),
                  kp = kWords ? keyParas(gl) : null;
                var sDot = G.keyStrips.length > 1,
                  sIn = sDot ? KEY_DOT.indent : 0;
                if (sDot) {
                  ks = Math.min(s, (VW + 12 - sIn) / keyW);
                  kh = G.keyStrips.reduce(function (a, t, i) {
                    return a + (t.end - t.top) * ks + (i ? KEY_DOT.gap : 0);
                  }, 0);
                }
                add(words.keyPoints, kp ? kp.h : kh, function (c, y) {
                  if (kp) {
                    kp.draw(c, VX, y);
                    return;
                  }
                  G.keyStrips.forEach(function (t, i) {
                    y += i ? (sDot ? KEY_DOT.gap : 2) : 0;
                    var hh = (t.end - t.top) * ks;
                    if (sDot) keyDot(c, VX - 6, y + Math.min(hh, 64 * ks) / 2);
                    if (img) c.drawImage(img, 0, t.top, keyW, t.end - t.top, VX - 10 + sIn, y, keyW * ks, hh);
                    y += hh;
                  });
                });
              } else if (generalImg && gl.generalPic) {
                var gk = Math.min(0.62, VW / gl.generalPic.w);
                var kWords2 = keyTyped(gl, FULL),
                  kp2 = kWords2 ? keyParas(gl) : null,
                  gh = gl.generalPic.h * gk;
                add(words.keyPoints, kp2 ? kp2.h : gh, function (c, y) {
                  if (kp2) kp2.draw(c, VX, y);
                  else c.drawImage(generalImg, VX - 8, y, gl.generalPic.w * gk, gh);
                });
              }
              // (no traps row: the owner, 2026-11-11, after seeing it; LC.glance still derives them, for the student's own slip below)
              var own = ownLine(gl, words);
              if (own && own.what) {
                var head = own.what + (own.slip ? ': ' : ''),
                  hw;
                probe.font = '600 20px "QIS Inter", "GS Symbols"';
                hw = probe.measureText(head).width;
                var slip = own.slip ? para(own.slip, Math.max(200, VW - hw - 6)) : null,
                  oneRow = slip && slip.ls.length === 1;
                var tl = own.time ? 28 : 0,
                  oh = (slip && !oneRow ? 28 + slip.h : 28) + tl;
                add(words.gYou, oh, function (c, y) {
                  c.fillStyle = own.good ? good : own.bad ? bad : text;
                  c.font = '600 20px "QIS Inter", "GS Symbols"';
                  c.fillText(head, VX, y + 16);
                  if (slip) slip.draw(c, oneRow ? VX + hw + 6 : VX, oneRow ? y : y + 28);
                  if (own.time) {
                    c.fillStyle = muted;
                    c.font = '400 19px "QIS Inter", "GS Symbols"';
                    c.fillText(own.time, VX, y + oh - tl + 16);
                  }
                });
              }
              return rows;
            };

            // ---- what is to be drawn, in order; each knows its height and draws itself at (c, y) ----
            var layout = function (s, qk, tight) {
              var IN = 10,
                STEP_GAP = tight ? 26 : 36; // inside a step / between steps (Full explanation)
              var flow = [],
                add = function (h, draw, o) {
                  flow.push(Object.assign({ h: h, draw: draw, gap: 0 }, o || {}));
                };
              var slice = function (c, st0, y, cut, dx) {
                if (!img) return;
                var sh = st0.end - st0.top,
                  sw = cut || page.w;
                c.drawImage(img, 0, st0.top, sw, sh, L - 8 + (dx || 0), y, sw * s, sh * s);
              }; // a board picture that didn't load: the page without it
              // the card at a glance: a white card, ruled into rows, each named in the left column
              var rows = glanceRows(s);
              if (rows.length) {
                var RG = 16,
                  cardH =
                    2 * GP +
                    34 +
                    rows.reduce(function (a, rw, i) {
                      return a + rw.h + (i ? 2 * RG + 1 : 0);
                    }, 0);
                add(
                  cardH,
                  function (c, y) {
                    if (LOOK === 'rule') {
                      // no box: a brand rule over it, a hairline under it
                      c.fillStyle = ui;
                      c.fillRect(L, y, R - L, 2.5);
                      c.strokeStyle = line;
                      c.lineWidth = 1.5;
                      c.beginPath();
                      c.moveTo(L, y + cardH);
                      c.lineTo(R, y + cardH);
                      c.stroke();
                    } else if (LOOK === 'band') {
                      // a white card, a hairline, the brand's edge on its left
                      c.fillStyle = st.paper;
                      box(c, L, y, R - L, cardH, 16);
                      c.fill();
                      c.save();
                      box(c, L, y, R - L, cardH, 16);
                      c.clip();
                      c.fillStyle = ui;
                      c.fillRect(L, y, 4, cardH);
                      c.restore();
                      c.strokeStyle = line;
                      c.lineWidth = 1.5;
                      box(c, L, y, R - L, cardH, 16);
                      c.stroke();
                    } else {
                      c.fillStyle = rgba(ui, 0.04);
                      box(c, L, y, R - L, cardH, 18);
                      c.fill();
                      c.strokeStyle = rgba(ui, 0.26);
                      c.lineWidth = 1.5;
                      box(c, L, y, R - L, cardH, 18);
                      c.stroke();
                    }
                    label(c, words.glance || '', L + GP, y + GP + 16, ui);
                    var yy = y + GP + 34;
                    rows.forEach(function (rw, i) {
                      if (i) {
                        yy += RG;
                        c.strokeStyle = rgba(ui, 0.13);
                        c.lineWidth = 1;
                        c.beginPath();
                        c.moveTo(L + GP, yy);
                        c.lineTo(R - GP, yy);
                        c.stroke();
                        yy += RG + 1;
                      }
                      label(c, rw.label || '', L + GP, yy + 18, muted, 15);
                      rw.draw(c, yy);
                      yy += rw.h;
                    });
                  },
                  { gap: 22 },
                );
              } else if (G.keyStrips.length) {
                // a way's sheet keeps the key points as their own card (the full solution's are on its card)
                var KP = 22,
                  kTop = G.named ? 40 : 0,
                  kH = G.keyStrips.reduce(function (a, t, i) {
                    return a + (t.end - t.top) * s + (i ? 2 : 0);
                  }, 0),
                  kCard = 2 * KP + kTop + kH;
                add(
                  kCard,
                  function (c, y) {
                    c.fillStyle = panel;
                    box(c, L, y, R - L, kCard, 16);
                    c.fill();
                    if (G.named) label(c, words.keyPoints || '', L + QP, y + KP + 18);
                    var yy = y + KP + kTop;
                    G.keyStrips.forEach(function (t, i) {
                      yy += i ? 2 : 0;
                      slice(c, t, yy, cutOf(page, t), 16);
                      yy += (t.end - t.top) * s;
                    });
                  },
                  { gap: 22 },
                );
              }
              // the working, named, with a rule to the edge
              var name =
                  page.kind && page.kind !== 'main' ? words.other || '' : capital(page.label || words.solution || ''),
                about = String(page.about || '').split(':')[0];
              add(
                34,
                function (c, y, o) {
                  label(c, name, L, y + 22, ui);
                  if ('letterSpacing' in c) c.letterSpacing = '1.2px';
                  c.font = '600 17px "QIS Inter", "GS Symbols"';
                  var nw = c.measureText(name.toUpperCase()).width,
                    x = L + nw + 16;
                  if ('letterSpacing' in c) c.letterSpacing = '0px';
                  if (about) {
                    c.font = '400 19px "QIS Inter", "GS Symbols"';
                    c.fillStyle = muted;
                    if (x + c.measureText(about).width <= R - 40) {
                      c.fillText(about, x, y + 22);
                      x += c.measureText(about).width + 16;
                    }
                  }
                  // the rule beside a title says "what follows is another part"; with nothing above it on the page it has nothing to part from (owner, 2026-11-12)
                  if (!o || !o.first) {
                    c.strokeStyle = line;
                    c.lineWidth = 1.5;
                    c.beginPath();
                    c.moveTo(x, y + 16);
                    c.lineTo(R, y + 16);
                    c.stroke();
                  }
                },
                { gap: 22, keep: true, sec: name, head: true },
              );
              // The picture goes beside the first lines that ran beside it on the board; whatever comes while it is still beside them is
              // narrower, and a line too wide to sit beside it goes under it, so nothing is drawn over it. A reason of a step in the picture
              // goes under the picture.
              var picW = 0,
                picH = 0,
                picL = R,
                side = 0,
                lastEnd = null,
                todo = picList.map(function (pp) {
                  return { q: pp.q, at: pp.at, k: pp.k, done: false };
                });
              // "Full explanation" (the default): his words as paragraphs set apart from the handwriting (the owner, 2026-11-11: "congested",
              // a step's end couldn't be seen): indented, a thin rule on their left, dark grey, 1.45 line height, a reading measure (never the
              // page's full width), narrower while the picture is beside them. Inside a step the gaps are small (IN); between steps they are
              // clearly larger (STEP_GAP, at least 1.8 times), so the eye sees where a step ends.
              var EX = L + 30,
                MEASURE = 740,
                ink2 = st.explain || '#374151',
                ruleC = st.rule || '#e5e7eb';
              var explainRun = function (list, gap, keepLast, role) {
                list.forEach(function (t, k) {
                  var g0 = k ? IN : gap,
                    p = para(t, Math.min(MEASURE, (side - g0 > 0 ? picL - 28 : R) - EX), TF, Math.round(TF.px * 1.45));
                  var draw = function (c, y, from, to) {
                    var n = (to == null ? p.ls.length : to) - (from || 0);
                    c.strokeStyle = ruleC;
                    c.lineWidth = 2.5;
                    c.beginPath();
                    c.moveTo(EX - 16, y + 3);
                    c.lineTo(EX - 16, y + n * p.lh - 3);
                    c.stroke();
                    c.nbWords = true;
                    p.draw(c, EX, y, ink2, from, to);
                    c.nbWords = false;
                  };
                  var pw = p.ls.reduce(function (m, ln) {
                    return Math.max(m, typedWidth(probe, ln, TF));
                  }, 0);
                  add(
                    p.h,
                    function (c, y) {
                      draw(c, y);
                    },
                    {
                      gap: g0,
                      keep: k < list.length - 1 || keepLast,
                      sec: name,
                      kind: 'explain',
                      role: role,
                      lines: { p: p, draw: draw },
                      ex: [EX - 20, EX + pw + 6],
                    },
                  );
                  side = Math.max(0, side - g0 - p.h);
                });
              };
              var picture = function (pp) {
                pp.done = true;
                var q = pp.q,
                  im = q.legacy ? img : picImgs[pp.k];
                picW = (q.w + 16) * s;
                picH = (q.h + 16) * s;
                picL = Math.max(L, R - picW);
                var cap = FULL
                    ? []
                    : (G.pics ? G.picWhys[pp.k] : G.picWhy).map(function (t) {
                        return reason(t, picW - 8);
                      }),
                  capH = cap.reduce(function (a, p) {
                    return a + p.h + 4;
                  }, 0);
                var pgap = side > 0 ? side + 10 : 10; // an earlier picture still beside the lines: this one goes below it, never over it
                side = picH + capH;
                // this picture's own size and place, kept: picW/picH/picL are the layout's "picture beside the lines" and the next picture changes
                // them, so a draw that read them at drawing time drew every picture at the LAST one's size (Q83, 2026-11-12: a number line drawn
                // twice its size over the words below it, and over its own box)
                var pw = picW,
                  phh = picH,
                  pl = picL;
                add(
                  0,
                  function (c, y) {
                    if (im) {
                      if (q.legacy) c.drawImage(im, q.x - 8, q.y - 8, q.w + 16, q.h + 16, pl, y, pw, phh);
                      else c.drawImage(im, pl, y, pw, phh);
                    }
                    var yy = y + phh + 4;
                    cap.forEach(function (p) {
                      p.draw(c, pl + 4, yy);
                      yy += p.h + 4;
                    });
                  },
                  {
                    gap: pgap,
                    need: picH + capH,
                    keep: true,
                    sec: name,
                    pic: true,
                    clear: pgap > 10,
                    ex: [picL - 4, picL + picW + 4],
                  },
                );
                if (FULL) explainRun(G.picFull, IN, false, 'after'); // his words about the picture, beside it
              };
              var COL = L + Math.round((R - L) * 0.6); // the reasons' column: beside a line that leaves room for it
              var deepAt = {};
              var deepCard = function (d, i) {
                var im = deepImgs[i];
                if (!im) return;
                var k = Math.min(0.72, (R - L - 2 * QP) / d.w, (roomOn(2) - 2 * 18 - 48) / d.h),
                  dh = 2 * 18 + 48 + d.h * k,
                  dg = side > 0 ? side + 12 : 12; // a card is the page's width: below the picture beside the working
                side = 0;
                add(
                  dh,
                  function (c, y) {
                    c.fillStyle = panel;
                    box(c, L, y, R - L, dh, 16);
                    c.fill();
                    badge(c, d.n, L + QP + 13, y + 18 + 14, 14);
                    label(c, words.deepTitle || '', L + QP + 38, y + 18 + 20, ui, 15);
                    c.fillStyle = text;
                    c.font = '600 21px "QIS Inter", "GS Symbols"';
                    c.fillText(plainOf(typed(d.label)), L + QP + 38, y + 18 + 46);
                    c.drawImage(im, L + QP - 8, y + 18 + 56, d.w * k, d.h * k);
                    hidden(d.label, L + QP, y + 18 + 70, 14);
                  },
                  { gap: dg, sec: name, deep: true, clear: dg > 12 },
                ); // deep: a tall card that cannot split; the pager may let it follow on the next page
                deepAt[d.n] = 1;
              };
              groups.forEach(function (g, i) {
                var natural = lastEnd == null ? 10 : Math.min(tight ? 18 : 44, Math.max(0, (g.y0 - lastEnd) * s));
                todo.forEach(function (pp) {
                  if (!pp.done && pp.at === i) picture(pp);
                });
                var gap = natural + (i && !g.indent && !tight ? 12 : 0),
                  h = (g.end - g.top) * s;
                var right =
                  L -
                  8 +
                  s *
                    g.strips.reduce(function (m, t) {
                      return Math.max(m, cutOf(page, t) || (t.x1 != null ? t.x1 + 8 : page.w));
                    }, 0);
                var inkR = inkRight(g.strips),
                  inkEnd = inkR == null ? right : Math.max(right, L - 8 + s * inkR); // where its ink ends (the box's right)
                if (FULL) {
                  // his words before the group (steps with nothing on the board), the group whole, then his words on it
                  gap = i ? Math.max(STEP_GAP, natural) : gap; // a new step: clearly more space than inside one
                  if (g.before.length) {
                    explainRun(g.before, gap, true, 'before');
                    gap = IN + 2;
                  }
                  var clr = side > 0 && right > picL + 4;
                  if (clr) gap = Math.max(gap, side + 10);
                  add(
                    h,
                    function (c, y) {
                      g.strips.forEach(function (t) {
                        slice(c, t, y + (t.top - g.top) * s, cutOf(page, t));
                      });
                      g.alts.forEach(function (a, k) {
                        hidden(a.text, L, y + 14 + k * 4, 12);
                      });
                      g.notes.forEach(function (a) {
                        badge(c, a.n, Math.max((inset || 0) + 18, L - 26), y + (a.y - g.top) * s, 13);
                      });
                    },
                    {
                      gap: gap,
                      band: g,
                      sec: name,
                      keep: !!g.after.length,
                      kind: 'step',
                      clear: clr,
                      ex: [g.notes.length ? Math.max(0, L - 42) : L - 10, inkEnd + 4],
                    },
                  );
                  side = Math.max(0, side - gap - h);
                  explainRun(g.after, IN, false, 'after');
                  lastEnd = g.y1;
                  g.notes.forEach(function (a) {
                    deep.forEach(function (d, k) {
                      if (d.n === a.n && !deepAt[d.n]) deepCard(d, k);
                    });
                  });
                  return;
                }
                var clr2 = side > 0 && right > picL + 4;
                if (clr2) gap = Math.max(gap, side + 10);
                // beside the line when it leaves the reasons' column free and no picture is beside it; else under it, a little in
                var beside = side - gap <= 0 && right + 28 <= COL;
                // Each reason goes with its own step inside the group: beside its step's first line, or under its step's last line (a group
                // can hold several steps whose rows run together; their reasons all at the group's foot sat far from their lines)
                var rw = beside ? R - COL : side - gap > 0 ? picL - L - 56 : R - L - 40; // the reasons' width (also the box's right edge: under a step, beside a picture, it stops short of it)
                var ws = g.why.map(function (w) {
                  return { w: w, p: reason(w.text, rw) };
                });
                var off = g.strips.map(function () {
                    return 0;
                  }),
                  at0 = [],
                  bh;
                if (beside) {
                  var low = 0;
                  ws.forEach(function (x) {
                    var t = g.strips[x.w.first] || g.strips[0],
                      want = ((t.y0 + t.y1) / 2 - g.top) * s - TF.px * 0.7;
                    x.top = Math.max(0, want, low);
                    low = x.top + x.p.h + 6;
                  });
                  bh = Math.max(h, low - 6);
                } else {
                  // the strips after a step's reason move down by its height
                  var add0 = 0;
                  g.strips.forEach(function (t, j) {
                    off[j] = add0;
                    ws.forEach(function (x) {
                      if (x.w.last === j) {
                        x.top = (t.end - g.top) * s + add0 + 2;
                        add0 += x.p.h + 6;
                      }
                    });
                  });
                  bh = h + add0;
                }
                add(
                  bh,
                  function (c, y) {
                    g.strips.forEach(function (t, j) {
                      slice(c, t, y + (t.top - g.top) * s + off[j], cutOf(page, t));
                    });
                    g.alts.forEach(function (a, k) {
                      hidden(a.text, L, y + 14 + k * 4, 12);
                    });
                    g.notes.forEach(function (a) {
                      badge(c, a.n, Math.max((inset || 0) + 18, L - 26), y + (a.y - g.top) * s, 13);
                    });
                    ws.forEach(function (x) {
                      x.p.draw(c, beside ? COL : L + 24, y + x.top);
                    });
                  },
                  {
                    gap: gap,
                    band: g,
                    sec: name,
                    clear: clr2,
                    ex: [
                      g.notes.length ? Math.max(0, L - 42) : L - 10,
                      ws.length ? (beside ? R : Math.max(inkEnd + 4, L + 24 + rw + 4)) : inkEnd + 4,
                    ],
                  },
                );
                side = Math.max(0, side - gap - bh);
                lastEnd = g.y1;
                g.notes.forEach(function (a) {
                  deep.forEach(function (d, k) {
                    if (d.n === a.n && !deepAt[d.n]) deepCard(d, k);
                  });
                }); // "Explained further", next to its line
              });
              todo.forEach(function (pp) {
                if (!pp.done) picture(pp);
              });
              deep.forEach(function (d, k) {
                if (!deepAt[d.n]) deepCard(d, k);
              }); // one whose line is not on this sheet: after the working
              // ---- pages: a thing that doesn't fit starts the next one, and a heading never stays alone at a page's foot ----
              var pages = [[]],
                y = heads(1),
                later = [],
                HEADLIFT = 22; // a section title that opens a later page sits that much higher (nothing above it to part from)
              // what must come with a block on its page: all of a picture or a group, the first two lines of a paragraph
              var least = function (b1) {
                return b1.lines && b1.lines.p.ls.length >= 4 ? 2 * b1.lines.p.lh : Math.max(b1.h, b1.need || 0);
              };
              // a paragraph of four lines or more may run on to the next page, two lines at least on each side (print's widows and orphans)
              var cut = function (b1, k) {
                var P0 = b1.lines,
                  mk = function (from, to, gap) {
                    return Object.assign({}, b1, {
                      h: (to - from) * P0.p.lh,
                      gap: gap,
                      lines: null,
                      draw: function (c, yy) {
                        P0.draw(c, yy, from, to);
                      },
                    });
                  };
                return [mk(0, k, b1.gap), mk(k, P0.p.ls.length, 0)];
              };
              for (var i = 0; i < flow.length; i++) {
                var b0 = flow[i];
                var cur = pages[pages.length - 1],
                  g = cur.length ? b0.gap : 0,
                  lift = !cur.length && b0.head && pages.length > 1 ? HEADLIFT : 0,
                  room = Math.max(b0.h, b0.need || 0),
                  nextH = b0.keep && flow[i + 1] ? flow[i + 1].gap + least(flow[i + 1]) : 0;
                if (cur.length && b0.lines && y + g + room + nextH > bottom) {
                  var fits = Math.floor((bottom - y - g) / b0.lines.p.lh),
                    n = b0.lines.p.ls.length;
                  if (n >= 4 && fits >= 2 && n - fits >= 2 && !(b0.keep && fits >= n)) {
                    var two = cut(b0, fits);
                    flow.splice(i, 1, two[0], two[1]);
                    b0 = two[0];
                    room = b0.h;
                    nextH = 0;
                  }
                }
                // pages fill before they break (Q80, 2026-11-11: page 1 ended a fifth empty): a block that misses only by the space above it
                // closes up to a line's gap instead of starting the next page
                // (2026-11-12) never below the step rhythm, though: a gap BETWEEN steps closes only to SEP, 2× the largest gap inside a step
                // (IN + 2), else the 1.8× rule is broken where a page fills (Q82 lost it once the question section left page 1: 10 vs 12)
                // A gap that is a CLEARANCE (`clear`: a picture, card or line kept below a picture still beside the lines) never closes: closed, it
                // pulled the next picture over the last (Q52's ring states, before and after the picture-size fix)
                var SEP = 2 * (IN + 2),
                  close = b0.clear ? b0.gap : b0.gap >= SEP ? SEP : Math.min(b0.gap, 10);
                if (cur.length && y + g + room + nextH > bottom && y + Math.min(g, close) + room + nextH <= bottom)
                  g = Math.min(g, close);
                if (cur.length && y + g + room + nextH > bottom) {
                  // A tall "Explained further" card cannot split, and left to itself it moved to the next page with a sixth or more of this one
                  // empty (Q79 rehearsal, 2026-11-11). It follows on the next page instead (it stays numbered, tied to its line by the badge)
                  // and the lines after it fill the gap, when the next line fits there, so a page is as full as its content lets it be.
                  var after = -1;
                  for (var j = i + 1; j < flow.length && after < 0; j++) if (!flow[j].deep) after = j;
                  if (
                    opt.defer !== false &&
                    b0.deep &&
                    !b0.nodefer &&
                    after > 0 &&
                    bottom - y >= 0.1 * roomOn(2) &&
                    y + flow[after].gap + least(flow[after]) <= bottom
                  ) {
                    later.push(b0);
                    continue;
                  }
                  // A heading goes with what it heads (Q52, 2026-11-11: "Full solution" stayed alone at a page's foot)
                  var carry = cur.length > 1 && cur[cur.length - 1].b.head ? cur.pop().b : null;
                  pages.push((cur = []));
                  y = heads(pages.length);
                  g = 0;
                  lift = b0.head ? HEADLIFT : 0;
                  if (carry) {
                    lift = 0;
                    cur.push({ b: carry, y: y - HEADLIFT });
                    y += carry.h - HEADLIFT;
                    g = b0.gap;
                  }
                  if (later.length) {
                    var dc = later.shift();
                    dc.nodefer = true;
                    flow.splice(i, 0, dc);
                    i--;
                    continue;
                  } // the card that followed on opens this page
                }
                cur.push({ b: b0, y: y + g - lift });
                y += g + b0.h - lift;
                if (i === flow.length - 1 && later.length)
                  later.splice(0).forEach(function (dc2) {
                    dc2.nodefer = true;
                    flow.push(dc2);
                  }); // none found a page break: after the last line
              }
              pages.end = y; // how far down the last page is filled
              return pages;
            };
            // Everything on a page keeps its whole shape: if the tallest piece of the board wouldn't fit one page, the board is drawn a little smaller
            var s = s0,
              near = G.near;
            groups.forEach(function (g) {
              if (g.end > g.top) s = Math.min(s, roomOn(2) / (g.end - g.top));
            });
            picList.forEach(function (pp) {
              s = Math.min(s, roomOn(2) / (pp.q.h + 16));
            });
            // Pages that earn their place: a last page holding a line or two (Q52's eliminate sheet, Q3's quick way) is folded back by closing
            // up the space between thoughts and drawing the board a little smaller, never below 0.94 of its size, and never the question (readability beats page count: at 0.7 the
            // options' fractions were too small to read, 2026-11-11). If that doesn't save the page, the page stays.
            var pages = layout(s, 1);
            if (pages.length > 1 && pages.end - heads(pages.length) < roomOn(2) * 0.3) {
              // first the space between thoughts closes up to a line's gap, then the board is drawn a little smaller as well
              for (var t = 0; t <= 2; t++) {
                var tryP = layout(s * (1 - 0.03 * t), 1, true);
                if (tryP.length < pages.length) {
                  pages = tryP;
                  break;
                }
              }
            }
            // ---- draw, page by page ----
            var HIDDEN = null;
            function hidden(t, x, y, px) {
              if (HIDDEN && t) HIDDEN.push({ s: plainOf(typed(t)), x: x, y: y, px: px, hidden: true });
            }
            var drawOne = function (blocks, n) {
              var H = PAGE_H,
                cv = document.createElement('canvas'),
                c = cv.getContext('2d'),
                sheet = { x: inset, y: inset, w: W - 2 * inset, h: H - 2 * inset },
                texts = [];
              cv.width = Math.round(W * K);
              cv.height = Math.round(H * K);
              if (K !== 1) c.scale(K, K);
              // `nbWords`: true only while his words are drawn (an explanation, a reason), so a reader of the canvas (tools/visual_faults.js
              // NOTES ORDER) tells them from the page's own furniture: headings, the card at a glance, the colour key
              c.nbWords = false;
              if (opt.raw) {
                // every word drawn, where it is, for the PDF's text layer
                HIDDEN = texts;
                var ownFill = c.fillText;
                c.fillText = function (t, x, y) {
                  var px = +((/(\d+(?:\.\d+)?)px/.exec(c.font) || [])[1] || 16),
                    w = c.measureText(t).width,
                    al = c.textAlign;
                  texts.push({
                    s: String(t),
                    x: al === 'right' || al === 'end' ? x - w : al === 'center' ? x - w / 2 : x,
                    y: y,
                    px: px,
                    w: w,
                  });
                  return ownFill.apply(c, arguments);
                };
              }
              c.fillStyle = st.canvas || st.paper;
              c.fillRect(0, 0, W, H);
              if (st.frame) {
                c.save();
                c.shadowColor = st.frame.shadow;
                c.shadowBlur = 44;
                c.shadowOffsetY = 14;
                c.fillStyle = st.paper;
                box(c, sheet.x, sheet.y, sheet.w, sheet.h, st.frame.radius);
                c.fill();
                c.restore();
              }
              drawRuling(c, st.ruling, sheet, heads(n));
              if (st.topBar) {
                c.fillStyle = st.topBar;
                c.fillRect(sheet.x, sheet.y, sheet.w, 8);
              }
              c.textBaseline = 'alphabetic';
              c.textAlign = 'left';
              // ---- the heading: the masthead on page 1, a running header after it (owner, 2026-11-12) ----
              var chipRow = function (c, y, maxW, h, px, look) {
                // the subject and the chapter as small pills in the brand's tint (or outlined): [{x,w}] drawn
                var x = L,
                  out = [];
                chipsTxt.forEach(function (t0, k) {
                  var t = String(t0),
                    pad = Math.round(h * 0.45);
                  c.font = '600 ' + px + 'px "QIS Inter", "GS Symbols"';
                  while (t.length > 3 && c.measureText(t).width + 2 * pad > maxW - (x - L))
                    t = t.slice(0, -2).trim() + '…';
                  var w0 = c.measureText(t).width + 2 * pad;
                  if (x - L + w0 > maxW) return;
                  if (look === 'rule') {
                    c.strokeStyle = rgba(ui, 0.45);
                    c.lineWidth = 1.5;
                    box(c, x + 0.75, y + 0.75, w0 - 1.5, h - 1.5, h / 2);
                    c.stroke();
                  } else {
                    c.fillStyle = look === 'band' ? st.paper : rgba(ui, TINT);
                    box(c, x, y, w0, h, h / 2);
                    c.fill();
                  }
                  c.fillStyle = ui;
                  c.fillText(t, x + pad, y + h / 2 + px * 0.35);
                  x += w0 + 8;
                  out.push({ x: x - w0 - 8, w: w0 });
                });
                return out;
              };
              var link = null;
              var linkAt = function (c, x0, base) {
                // "View the question" with an arrow, starting at x0: its box goes out for the screen's hotspot and the PDF's link
                c.font = '600 19px "QIS Inter", "GS Symbols"';
                c.fillStyle = ui;
                var tw = c.measureText(qLink).width;
                c.fillText(qLink, x0, base);
                c.strokeStyle = ui;
                c.lineWidth = 1.6;
                c.lineCap = 'round';
                c.lineJoin = 'round';
                c.beginPath();
                c.moveTo(x0, base + 6);
                c.lineTo(x0 + tw, base + 6);
                c.stroke(); // the underline says it is a link
                var ax = x0 + tw + 8,
                  ay = base - 3; // the arrow, up and right
                c.beginPath();
                c.moveTo(ax, ay);
                c.lineTo(ax + 11, ay - 11);
                c.moveTo(ax + 3, ay - 11);
                c.lineTo(ax + 11, ay - 11);
                c.lineTo(ax + 11, ay - 3);
                c.stroke();
                link = { x: x0 - 8, y: base - 26, w: tw + 22 + 14, h: 40 };
              };
              var logoUp = function (c, top, lh) {
                if (r[2]) {
                  var lw = (lh * r[2].width) / r[2].height;
                  c.drawImage(r[2], R - lw, top, lw, lh);
                  return lw;
                }
                return 0;
              };
              var contentTop = heads(n);
              if (n === 1) {
                var rowY = inset + 46,
                  hb = rowY + 34 + 14 + HASC,
                  hEnd = hb + (headLines.length - 1) * HLH;
                if (LOOK === 'band') {
                  c.fillStyle = rgba(ui, 0.055);
                  c.fillRect(sheet.x, sheet.y, sheet.w, hEnd + 30 + LROW - sheet.y);
                  c.fillStyle = rgba(ui, 0.12);
                  c.fillRect(sheet.x, hEnd + 29 + LROW, sheet.w, 1);
                } // the band, edge to edge, a hairline at its foot (it holds on a grey print)
                var lw1 = logoUp(c, rowY, LOOK === 'band' ? 38 : 34);
                chipRow(c, rowY, R - L - lw1 - 24, 34, 17, LOOK);
                if (qLink) linkAt(c, L, hEnd + 36); // under the heading, on its left edge: a secondary action of the heading, as on the phone
                if (LOOK === 'rule') {
                  c.fillStyle = ui;
                  c.fillRect(L, hEnd + 22 + LROW, R - L, 3);
                } // a full brand rule under the heading
                else if (LOOK !== 'band') {
                  c.fillStyle = ui;
                  box(c, L, hEnd + 16 + LROW, 56, 4, 2);
                  c.fill();
                } // a short accent under the heading
                c.font = HF;
                if ('letterSpacing' in c) c.letterSpacing = '-0.4px';
                headLines.forEach(function (ln, i) {
                  ln.forEach(function (r0) {
                    c.fillStyle = r0.k === 'q' ? ui : r0.k === 's' ? '#9ca3af' : st.title.color;
                    c.fillText(r0.t, L + r0.x, hb + i * HLH);
                  });
                });
                if ('letterSpacing' in c) c.letterSpacing = '0px';
              } else {
                // a later page says what it belongs to, quietly: the exam and the question's number, the subject on the right
                var ly = inset + 62,
                  subjW = 0;
                if (LOOK === 'band') {
                  c.fillStyle = rgba(ui, 0.055);
                  c.fillRect(sheet.x, sheet.y, sheet.w, ly + 20 - sheet.y);
                  c.fillStyle = rgba(ui, 0.12);
                  c.fillRect(sheet.x, ly + 19, sheet.w, 1);
                }
                if (rec.subject) {
                  c.font = '600 16px "QIS Inter", "GS Symbols"';
                  subjW = c.measureText(String(rec.subject)).width + 28;
                  if (LOOK === 'rule') {
                    c.strokeStyle = rgba(ui, 0.45);
                    c.lineWidth = 1.5;
                    box(c, R - subjW, ly - 22, subjW, 30, 15);
                    c.stroke();
                  } else {
                    c.fillStyle = LOOK === 'band' ? st.paper : rgba(ui, TINT);
                    box(c, R - subjW, ly - 22, subjW, 30, 15);
                    c.fill();
                  }
                  c.fillStyle = ui;
                  c.fillText(String(rec.subject), R - subjW + 14, ly - 1);
                }
                c.fillStyle = ui;
                c.font = '600 20px "QIS Inter", "GS Symbols"';
                var left = heading,
                  room = R - L - (subjW ? subjW + 24 : 0),
                  lx = L;
                while (left.length > 8 && c.measureText(left).width > room) left = left.slice(0, -2).trim() + '…';
                c.fillText(left, lx, ly);
                if (LOOK === 'rule') {
                  c.fillStyle = ui;
                  c.fillRect(L, ly + 15, R - L, 2);
                } else if (LOOK !== 'band' && st.rule) {
                  c.strokeStyle = st.rule;
                  c.lineWidth = 1.5;
                  c.beginPath();
                  c.moveTo(L, ly + 16);
                  c.lineTo(R, ly + 16);
                  c.stroke();
                }
                var lead = blocks[0] && blocks[0].b; // a solution that runs on says so at the top of the next page
                if (lead && lead.sec && !lead.head)
                  label(c, String(words.continued || '').replace('{what}', lead.sec), L, ly + 48, ui);
              }
              // The Quizrr watermark (guides/notes-styles.json `watermark`) is on EVERY page, always (owner, 2026-11-11: "very very important").
              // Owner, 2026-11-12: SMALL horizontal logos in a staggered grid at 8%, never one big tilted mark. Owner, 2026-11-13: over the
              // WHOLE page, words and pictures included, with more rows (tileMarks; drawn last, after the foot). The content boxes are still
              // listed: the check that nothing on the page lies over another thing reads them.
              var marks = [],
                cboxes = [],
                mark = null;
              cboxes.push({ x0: L - 6, y0: inset + 20, x1: R + 6, y1: contentTop - 8, what: 'heading' });
              blocks.forEach(function (e) {
                var b = e.b;
                cboxes.push({
                  x0: b.ex ? b.ex[0] : L - 10,
                  x1: b.ex ? b.ex[1] : R + 4,
                  y0: e.y,
                  y1: e.y + Math.max(b.h || 0, b.need || 0),
                  what: b.kind || (b.head ? 'title' : b.pic ? 'picture' : 'block'),
                });
              });
              blocks.forEach(function (e, bi) {
                e.b.draw(c, e.y, { page: n, first: bi === 0 });
              });
              // the foot: the brand and the page number (no colour key: the owner, 2026-11-11; the structure carries the meaning)
              var fy = H - inset - FOOT,
                base = fy + (foot.baseline || 52);
              if (st.ruling && st.ruling.kind === 'lines') {
                c.fillStyle = st.paper;
                c.fillRect(sheet.x + (st.ruling.margin ? 97 : 0), fy, sheet.w, FOOT);
              }
              if (foot.rule) {
                c.strokeStyle = foot.rule;
                c.lineWidth = 1.5;
                c.beginPath();
                c.moveTo(L, fy);
                c.lineTo(R, fy);
                c.stroke();
              }
              if (r[3]) {
                var fh = 26,
                  fw = (fh * r[3].width) / r[3].height;
                c.drawImage(r[3], L, base - fh + 6, fw, fh);
              }
              // the brand and the page number: a style may give them one quiet text colour and font (owner, 2026-11-16: the foot is not highlighted, its text not coloured)
              else {
                c.fillStyle = foot.textColor || foot.brand || ui;
                c.font = foot.textColor ? foot.font + ', "GS Symbols"' : '600 20px "QIS Inter", "GS Symbols"';
                c.fillText(words.brand || '', L, base);
              }
              c.fillStyle = foot.textColor || ui;
              c.font = foot.textColor ? foot.font + ', "GS Symbols"' : '500 20px "QIS Inter", "GS Symbols"';
              var pn =
                pages.length > 1
                  ? String(words.pageOf || '')
                      .replace('{n}', n)
                      .replace('{of}', pages.length)
                  : '';
              if (pn) {
                c.textAlign = 'right';
                c.fillText(pn, R, base);
                c.textAlign = 'left';
              }
              // (owner, 2026-11-13) the watermark over the whole BODY, last, in a multiply blend (tileMarks): the same on the screen, the PNG and the PDF.
              // The heading (its band, labels, title, link, logo) and the foot stay clear (owner, later the same day): from under the heading to the foot's rule
              if (r[7] && !opt.nomark) {
                // (opt.nomark: the page without it, for the checks that compare the two)
                var wm = set.watermark,
                  tile = tileMarks(
                    { x0: sheet.x, y0: contentTop - 20, x1: sheet.x + sheet.w, y1: fy - 4 },
                    wm,
                    r[7].width / r[7].height,
                  );
                marks = tile.marks;
                c.save();
                c.globalAlpha = wm.alpha || 0.08;
                c.globalCompositeOperation = st.dark ? 'screen' : 'multiply';
                marks.forEach(function (m) {
                  c.drawImage(r[7], m.x, m.y, m.w, m.h);
                });
                c.restore();
                mark = {
                  at: 'tile',
                  n: marks.length,
                  rows: tile.rows,
                  gap: tile.gap,
                  alpha: wm.alpha || 0.08,
                  body: { y0: contentTop - 20, y1: fy - 4 },
                };
                // what this page drew, kept for the live detector (tools/visual_faults.js NOTES MARK): how many logos and rows, the tallest unmarked band
                MARKLOG.push({
                  route: page.route || '',
                  mode: FULL ? 'full' : 'short',
                  page: n,
                  of: pages.length,
                  n: marks.length,
                  rows: tile.rows,
                  gap: Math.round(tile.gap),
                  pitch: wm.pitchY || 120,
                  min: wm.min || 0,
                });
                if (MARKLOG.length > 400) MARKLOG.shift();
              }
              HIDDEN = null;
              return {
                cv: cv,
                texts: texts,
                w: W,
                h: H,
                mark: mark,
                marks: marks,
                boxes: cboxes,
                alpha: mark && mark.alpha,
                link: n === 1 && link ? Object.assign({ href: questionHref(rec.qid) }, link) : null,
              };
            };
            if (opt.blocks)
              return pages.map(function (blocks) {
                return blocks.map(function (e) {
                  return {
                    kind: e.b.kind || '',
                    role: e.b.role || '',
                    y: e.y,
                    h: e.b.h,
                    deep: !!e.b.deep,
                    head: !!e.b.head,
                    bottom: bottom,
                    ex: e.b.ex || null,
                  };
                });
              }); // tests: where each block sits (opt.defer false: the pager without the card following on)
            if (opt.raw)
              return pages.map(function (blocks, i) {
                return drawOne(blocks, i + 1);
              });
            return pages.reduce(function (p0, blocks, i) {
              return p0.then(function (all) {
                var d = drawOne(blocks, i + 1);
                if (d.link) all.link = d.link;
                return new Promise(function (ok, no) {
                  try {
                    d.cv.toBlob(function (bl) {
                      all.push(bl);
                      ok(all);
                    }, 'image/png');
                  } catch (e) {
                    no(e);
                  }
                });
              });
            }, Promise.resolve([]));
          })
          .catch(function (e) {
            // a picture from another site without permission: the pages without those pictures, not no pages. Once, and only then: any
            // other error came back on every try, and the page was redrawn without end (1,295 tries in 4 s)
            var q = rec.question || {};
            if (
              retried ||
              !(q.blocks || []).some(function (bl) {
                return bl.src;
              })
            )
              throw e;
            return drawPage(
              Object.assign({}, rec, {
                question: Object.assign({}, q, {
                  blocks: q.blocks.filter(function (bl) {
                    return !bl.src;
                  }),
                }),
              }),
              page,
              styleId,
              true,
              opt,
            );
          });
      });
    }

    // The Quizrr watermark on the phone's notes (owner, 2026-11-12; 2026-11-13: over the whole of them, not only the free gaps): the same small
    // logos as the page, tiled over the notes' full height by the page's own rule (tileMarks), in a layer OVER the words with a multiply
    // blend (css .nb-wm), so white cards and pictures carry the mark as the paper does and no ink gets lighter. Re-tiled when the column's
    // size changes (a picture arriving, a turned phone). The layer takes no touch and is hidden from screen readers.
    function markFlow(art, set) {
      var cfg = set.watermark && set.watermark.phone,
        src0 = set.watermark && logoUrl;
      if (!cfg || !src0 || !art.isConnected) return;
      var layer = art.querySelector(':scope > .nb-wm');
      if (!layer) {
        layer = h('div', 'nb-wm');
        layer.setAttribute('aria-hidden', 'true');
        art.insertBefore(layer, art.firstChild);
      }
      var place = function (aspect) {
        // the body only (owner, 2026-11-13): from under the masthead (its band included) to the end; the phone's notes have no foot
        var base = art.getBoundingClientRect(),
          hd = art.querySelector('.nb-f-head'),
          y0 = hd
            ? Math.max(
                0,
                hd.getBoundingClientRect().bottom - base.top + parseFloat(getComputedStyle(hd).marginBottom || 0),
              )
            : 0;
        var tile = tileMarks({ x0: 0, y0: y0, x1: base.width, y1: base.height }, cfg, aspect),
          spots = tile.marks;
        layer.style.opacity = String(set.watermark.alpha || 0.08);
        layer.innerHTML = spots
          .map(function (m) {
            return (
              '<img alt="" src="' +
              esc(src0) +
              '" style="left:' +
              m.x.toFixed(1) +
              'px;top:' +
              m.y.toFixed(1) +
              'px;width:' +
              m.w.toFixed(1) +
              'px;height:' +
              m.h.toFixed(1) +
              'px">'
            );
          })
          .join('');
        layer.setAttribute('data-n', String(spots.length));
        layer.setAttribute('data-rows', String(tile.rows));
        layer.setAttribute('data-gap', String(Math.round(tile.gap)));
        layer.setAttribute('data-y0', String(Math.round(y0)));
      };
      var im = new Image();
      im.onload = function () {
        var a = im.width / im.height;
        place(a);
        if (window.ResizeObserver && !art.__ro) {
          var last = 0;
          art.__ro = new ResizeObserver(function () {
            var hh = art.getBoundingClientRect().height + art.getBoundingClientRect().width;
            if (Math.abs(hh - last) > 2) {
              last = hh;
              place(a);
            }
          });
          art.__ro.observe(art);
        }
      };
      im.src = src0;
    }

    // ---------- the phone's notes: words that reflow, at a size a phone reads ----------
    // On a phone the page picture shrank to a third (typed words ~6–7 px, subscripts ~3 px: the review). There the notes are a page of real
    // text instead (≥ 15 px, searchable, read aloud by a screen reader), the board's working a group at a time as pictures across the column,
    // each with its line in words as its alt text. The same groups and reasons as the picture (groupsOf), so both say the same.
    function flowOf(rec, pg) {
      return Promise.all([styles(), words()]).then(function (sw) {
        var set = sw[0];
        TEX = set.tex || {};
        var st = styleOf(set),
          words = set.words || {},
          inks = st.ink || {},
          G = groupsOf(pg),
          fl = pg.float,
          q = rec.question || {};
        var main = !pg.kind || pg.kind === 'main',
          gl = pg.glance || (main ? rec.glance || null : null),
          FULL = notesMode() !== 'short';
        var svgSrc = function (svg, over) {
          return src(new Blob([inked(svg, st, over)], { type: 'image/svg+xml' }));
        };
        var picHtml = function (svg, w, alt, over, cls, k) {
          // a board picture at about the board's half size, never wider than the column
          return (
            '<img class="' +
            (cls || 'nb-f-img') +
            '" alt="' +
            esc(plainOf(typed(alt || ''))) +
            '" src="' +
            svgSrc(svg, over) +
            '" style="width:min(100%,' +
            Math.round(w * (k || 0.5)) +
            'px)">'
          );
        };
        var exam = (Notebook.examOf && Notebook.examOf(rec.qid)) || rec.exam || '',
          qNo = (Notebook.numberOf ? Notebook.numberOf(rec.qid) : 0) || rec.n || 0;
        // the masthead (owner, 2026-11-12): subject and chapter as small labels, the Quizrr mark, the exam's name and the question's number as the
        // heading, and one link to the question. Not the lesson's title.
        var section = (Notebook.sectionOf && Notebook.sectionOf(rec.qid)) || rec.section || '';
        var qLabel = qNo ? String(words.questionN || '').replace('{n}', qNo) : '',
          logo = appLogo(st.dark);
        var chips = [rec.subject, rec.chapter]
          .filter(Boolean)
          .map(function (t) {
            return '<i>' + esc(t) + '</i>';
          })
          .join('');
        var out =
          '<header class="nb-f-head"><div class="nb-f-top"><span class="nb-f-chips">' +
          chips +
          '</span>' +
          (logo ? '<img class="nb-f-logo" src="' + esc(logo) + '" alt="Quizrr">' : '') +
          '</div>' +
          '<h2>' +
          (exam ? esc(exam) : '') +
          (exam && qLabel ? ' <span class="nb-f-dot">·</span> ' : '') +
          (qLabel
            ? '<em>' + esc(qLabel + (section ? ' (' + section + ')' : '')) + '</em>'
            : exam
              ? ''
              : esc(rec.subject || '')) +
          '</h2>' +
          (qNo && rec.qid
            ? '<a class="nb-f-link" href="' +
              esc(questionHref(rec.qid)) +
              '" aria-label="' +
              sayH('viewQuestionAria') +
              '">' +
              sayH('viewQuestion') +
              ' <i class="ph ph-arrow-up-right" aria-hidden="true"></i></a>'
            : '') +
          '</header>';
        // the card at a glance
        if (gl) {
          var rows = [],
            row = function (lab, html) {
              if (html) rows.push('<dt>' + esc(lab || '') + '</dt><dd>' + html + '</dd>');
            };
          var rights = (q.opts || []).filter(function (o) {
            return o.right && o.svg;
          });
          row(
            words.gAnswer,
            rights.length && !(q.attempt && q.attempt.numeric)
              ? rights
                  .map(function (o) {
                    return picHtml(o.svg, o.w, o.text, { ink: inks.good }, 'nb-f-img nb-f-ans', 0.8);
                  })
                  .join('')
              : '<b class="nb-f-good nb-f-ans">' + esc(gl.answerText || (gl.answer && gl.answer.value) || '') + '</b>',
          );
          row(words.gMethod, gl.method ? '<p>' + typedHtml(gl.method) + '</p>' : '');
          row(
            words.gFormula,
            gl.formulaPic
              ? '<span class="nb-f-formula">' +
                  picHtml(gl.formulaPic.svg, gl.formulaPic.w, gl.formula, null, 'nb-f-img', 0.6) +
                  '</span>'
              : '',
          );
          var keyW = G.keyStrips.reduce(function (m, t) {
            return Math.max(m, (t.x1 != null ? t.x1 : pg.w) + 16);
          }, 0);
          var keyPics =
            G.keyStrips.length > 1
              ? '<ul class="nb-f-keyl">' +
                G.keyStrips
                  .map(function (t) {
                    return (
                      '<li>' +
                      picHtml(cropSvg(pg.svg, pg, { x: 0, y: t.top, w: keyW, h: t.end - t.top }), keyW, '') +
                      '</li>'
                    );
                  })
                  .join('') +
                '</ul>'
              : G.keyStrips.length
                ? G.keyStrips
                    .map(function (t) {
                      return picHtml(cropSvg(pg.svg, pg, { x: 0, y: t.top, w: keyW, h: t.end - t.top }), keyW, '');
                    })
                    .join('')
                : gl.generalPic
                  ? picHtml(gl.generalPic.svg, gl.generalPic.w, gl.general && gl.general.board)
                  : '';
          // one copy, as on the page (`keyTyped`): the Full explanation his full words, Short notes his handwriting
          var kTyped = keyTyped(gl, FULL);
          var kList = kTyped ? keyList(gl) : [];
          row(
            words.keyPoints,
            kList.length > 1
              ? '<ul class="nb-f-keyl nb-f-keyw">' +
                  kList
                    .map(function (t) {
                      return '<li>' + typedHtml(t) + '</li>';
                    })
                    .join('') +
                  '</ul>'
              : kTyped
                ? '<p class="nb-f-keyw">' + typedHtml(kTyped) + '</p>'
                : keyPics,
          );
          var own = ownLine(gl, words);
          row(
            words.gYou,
            own && own.what
              ? '<p><b class="' +
                  (own.good ? 'nb-f-good' : own.bad ? 'nb-f-bad' : '') +
                  '">' +
                  esc(own.what) +
                  (own.slip ? ':' : '') +
                  '</b> ' +
                  typedHtml(own.slip) +
                  (own.time ? '<br><span class="nb-f-muted">' + esc(own.time) + '</span>' : '') +
                  '</p>'
              : '',
          );
          if (rows.length)
            out +=
              '<section class="nb-f-card nb-f-glance"><h3>' +
              esc(words.glance || '') +
              '</h3><dl>' +
              rows.join('') +
              '</dl></section>';
        }
        // the working, a group at a time, each reason under its line
        var name = pg.kind && pg.kind !== 'main' ? words.other || '' : pg.label || words.solution || '';
        out += '<h3 class="nb-f-sec">' + esc(name) + '</h3>';
        // "∵" drawn as on the page (the type's own is a speck); a screen reader reads the reason itself
        var dots =
          '<svg class="nb-f-bc" viewBox="0 0 16 14" aria-hidden="true"><circle cx="3" cy="3" r="2.1"/><circle cx="13" cy="3" r="2.1"/><circle cx="8" cy="11.5" r="2.1"/></svg>';
        var reasonHtml = function (t) {
          return '<p class="nb-f-why">' + dots + typedHtml(t) + '</p>';
        };
        var explainHtml = function (t) {
          return '<p class="nb-f-ex">' + typedHtml(t) + '</p>';
        };
        // the pictures as they stood (each state of each: pg.pics), else the one cut out of an old page's board
        var shown = {},
          picture = function (k) {
            var q = G.pics ? G.pics[k] : fl && { x: fl.x, y: fl.y, w: fl.w, h: fl.h, legacy: true };
            if (!q || shown[k]) return '';
            shown[k] = 1;
            var svg = q.legacy ? cropSvg(pg.svg, pg, { x: q.x - 8, y: q.y - 8, w: q.w + 16, h: q.h + 16 }) : q.svg;
            return (
              '<figure class="nb-f-pic">' +
              picHtml(svg, q.w + 16, '', null, 'nb-f-img', 0.42) +
              (FULL ? G.picFull : G.pics ? G.picWhys[k] : G.picWhy).map(FULL ? explainHtml : reasonHtml).join('') +
              '</figure>'
            );
          };
        var deepDone = {},
          deepHtml = function (d) {
            deepDone[d.n] = 1;
            return (
              '<section class="nb-f-card nb-f-deep"><h4><i>' +
              d.n +
              '</i>' +
              esc(words.deepTitle || '') +
              '</h4><p><b>' +
              typedHtml(d.label) +
              '</b></p>' +
              picHtml(d.svg, d.w, d.label) +
              '</section>'
            );
          };
        G.groups.forEach(function (g, i) {
          G.picsAt.forEach(function (at, k) {
            if (at === i) out += picture(k);
          });
          var w = g.strips.reduce(function (m, t) {
            return Math.max(m, cutOf(pg, t) || (t.x1 != null ? t.x1 + 16 : pg.w));
          }, 0);
          if (FULL) {
            // his words before the group, the group whole, his words on it
            out +=
              '<section class="nb-f-stepbox">' +
              g.before.map(explainHtml).join('') +
              '<figure class="nb-f-step">' +
              g.notes
                .map(function (a) {
                  return '<i class="nb-f-n">' + a.n + '</i>';
                })
                .join('') +
              picHtml(
                cropSvg(pg.svg, pg, { x: 0, y: g.top, w: w, h: g.end - g.top }),
                w,
                g.alts
                  .map(function (x) {
                    return x.text;
                  })
                  .join('; '),
              ) +
              '</figure>' +
              g.after.map(explainHtml).join('') +
              '</section>';
            g.notes.forEach(function (a) {
              (pg.deep || []).forEach(function (d) {
                if (d.n === a.n && !deepDone[d.n]) out += deepHtml(d);
              });
            });
            return;
          }
          // the group's strips in runs, each run ending where a step's reason goes
          var runs = [],
            from = 0;
          g.strips.forEach(function (t, j) {
            var ws = g.why.filter(function (x) {
              return x.last === j;
            });
            if (ws.length || j === g.strips.length - 1) {
              var j0 = from;
              runs.push({
                a: g.strips[from],
                b: t,
                why: ws,
                alt: g.alts
                  .filter(function (x) {
                    return x.last >= j0 && x.last <= j;
                  })
                  .map(function (x) {
                    return x.text;
                  })
                  .join('; '),
              });
              from = j + 1;
            }
          });
          out +=
            '<figure class="nb-f-step">' +
            (g.notes.length
              ? g.notes
                  .map(function (a) {
                    return '<i class="nb-f-n">' + a.n + '</i>';
                  })
                  .join('')
              : '') +
            runs
              .map(function (r) {
                return (
                  picHtml(
                    cropSvg(pg.svg, pg, { x: 0, y: r.a.top, w: w, h: r.b.end - r.a.top }),
                    w,
                    r.alt ||
                      g.alts
                        .map(function (x) {
                          return x.text;
                        })
                        .join('; '),
                    null,
                    'nb-f-img',
                  ) +
                  r.why
                    .map(function (x) {
                      return reasonHtml(x.text);
                    })
                    .join('')
                );
              })
              .join('') +
            '</figure>';
          g.notes.forEach(function (a) {
            (pg.deep || []).forEach(function (d) {
              if (d.n === a.n && !deepDone[d.n]) out += deepHtml(d);
            });
          });
        });
        G.picsAt.forEach(function (at, k) {
          if (at !== -2) out += picture(k);
        }); // any not placed yet: after the working
        (pg.deep || []).forEach(function (d) {
          if (!deepDone[d.n]) out += deepHtml(d);
        });
        var art = h('article', 'nb-flow', out);
        art.setAttribute('lang', 'en');
        art.setAttribute('data-look', (set.masthead && set.masthead.look) || 'soft'); // the page's look (LOOK in drawPage): the same on the phone
        art.__mark = function () {
          markFlow(art, set);
        }; // the view calls it once the notes are on the screen (positions need a laid-out page)
        return art;
      });
    }

    // ---------- saving (only when the student asks) ----------
    function paint(rec) {
      rec.savedAt = rec.savedAt || Date.now();
      var ps = pagesOf(rec);
      return styles()
        .then(function (set) {
          var now = styleOf(set).id + LAYOUT + '|' + notesMode(); // the pictures are of the words chosen (full or short)
          return Promise.all(
            ps.map(function (pg) {
              if (pg.png && (pg.style === now || !pg.svg)) return pg.png; // no drawing left of a very old page: it stays as it is
              return drawPage(rec, pg).then(function (pngs) {
                pg.pngs = pngs;
                pg.png = pngs[0];
                pg.link = pngs.link || null;
                pg.style = now;
                return pg.png;
              });
            }),
          );
        })
        .then(function () {
          rec.pages = ps;
          rec.png = ps[0] ? ps[0].png : null; // the shelf's picture
          return rec;
        });
    }
    // The page of a lesson just finished, shown before anything is kept: save / share / download from there
    // `at` (ADR 0056, the lesson's shelf): {sheet, image, from}: open at that solution's sheet and that page of it, growing out of `from` (the
    // sheet the student pressed, or the phone's Notes button) and going back into it when closed (homeAway)
    function preview(rec, at) {
      var pm = modal && modal.__pm;
      if (pm && pm.state === 'closing') {
        modal.__tucking = false;
        pm.go(1);
        return Promise.resolve();
      } // pressed again while going home: it turns round where it is
      return prepare(rec)
        .then(function () {
          return words();
        })
        .then(function () {
          open(rec, at || null);
          grow(at);
        });
    }
    // The pages of a lesson just finished, drawn (and merged with the sheets kept before) but not shown: the lesson's shelf shows them
    // (ADR 0056), and pressing one opens these very pictures, so nothing is drawn twice
    function prepare(rec) {
      rec.pages = pagesOf(rec);
      return paint(rec);
    }
    // Every page picture of a record, in the notes' own order (solution by solution, page by page): what the shelf shows
    function sheetsOf(rec) {
      var out = [];
      pagesOf(rec).forEach(function (pg, i) {
        imagesOf(pg).forEach(function (png, j) {
          if (png) out.push({ sheet: i, image: j, png: png, label: pg.label || '', kind: pg.kind || 'main' });
        });
      });
      return out;
    }
    // The notes grow out of where they were pressed (the genie backwards), then the focus goes to the page, as from the pill
    function grow(at) {
      var m = modal,
        win = m && m.querySelector('.nb'),
        from = at && at.from;
      if (!m || !win) return;
      var focus = function () {
        if (m !== modal) return;
        var pg = m.querySelector('.nb-view:not([hidden]) .nb-page') || win;
        if (pg && !pg.hasAttribute('tabindex')) pg.setAttribute('tabindex', '-1');
        if (pg) pg.focus({ preventScroll: true });
      };
      if (!from || !from.isConnected || !from.offsetWidth) return;
      m.__home = from;
      m.__back = at.back || from; // (the pile's top sheet is the target; its button takes the focus back)
      if (calmNow()) {
        setTimeout(focus, 0);
        return;
      } // reduced motion: the notes are simply there (the pill's own way keeps its short fade)
      m.classList.add('in');
      var viaGenie = function () {
        m.style.opacity = '';
        m.style.transition = '';
        return genie(m, win, from, true, { kind: 'shelf' }).then(focus, focus);
      };
      if (from.classList && from.classList.contains('l5-nb-top')) {
        // the pile's own top sheet: it IS the page that grows (pileOpen); anything else (a phone's button) as before
        var pm = (m.__pm = { state: 'wait' });
        return pileOpen(m, win, from, pm).then(function (r) {
          if (r === false) return viaGenie();
          if (r === 'open') focus();
        }, viaGenie);
      }
      return viaGenie();
    }
    // A page kept earlier may have a title in another script (ADR 0039) or an older look: it is redrawn once, in English and
    // in today's style. The record only changes on this device.
    var OTHER_SCRIPT = /[\u0590-\u1CFF]/;

    // ---------- sharing ----------
    var Notebook = {
      _download: download,
      _scripts: scripts,
      _pdf: pdfFor,
      _typed: typed,
      _plain: plainOf,
      _groups: groupsOf,
      _flow: flowOf, // tests
      _setMode: setMode,
      _mode: notesMode, // tests: the words with the working, as the switch sets them (never stored, ADR 0077)
      preview: preview,
      drawPage: drawPage,
      prepare: prepare,
      sheetsOf: sheetsOf,
      fly: flyOver,
      handOver: handOver,
      link: function () {
        return location.href.split('#')[0];
      },
      onOpenQuestion: null, // the host opens that question on its Quizrr tab; none: the link is followed as an address
      questionHref: questionHref,
      contentChanged: function () {
        stylesP = null;
      },
      isOpen: function () {
        return !!modal;
      },
      syncReturn: syncReturn,
      returnToNotes: returnToNotes,
      clearReturn: clearReturn,
      _tileMarks: tileMarks,
      _genieLog: function () {
        return GENIE_LOG;
      },
      _slow: function (k) {
        SLOW = k > 0 ? k : 1;
      },
      _tuckState: function () {
        return modal ? { tucked: !!modal.__tucked, where: !!modal.__where } : null;
      },
      _actionOn: actionOn,
      _marks: MARKLOG,
      open: open,
    };
    function shareText(rec) {
      return say('shareText', { subject: rec.subject || say('subjectDefault'), link: Notebook.link(rec.qid) });
    }
    function imagesOf(pg) {
      return pg.pngs && pg.pngs.length ? pg.pngs : [pg.png];
    }
    // The name a student would give it: the test, the question, its subject (the same three things as the page's heading: never the lesson's
    // title; owner, 2026-11-12). "sample test - Q3 - Physics.pdf"
    function baseName(rec, pg) {
      var NB = rt.Notebook || {},
        n = (NB.numberOf ? NB.numberOf(rec.qid) : 0) || rec.n || 0;
      var clean = function (t) {
        return String(t || '')
          .replace(/[$\\]/g, '')
          .replace(/[\/:*?"<>|]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      };
      return (
        [
          NB.examOf ? NB.examOf(rec.qid) : '',
          n ? 'Q' + n : '',
          rec.subject || rec.chapter || '',
          pg && pg.kind && pg.kind !== 'main' ? pg.label : '',
        ]
          .map(clean)
          .filter(Boolean)
          .join(' - ')
          .slice(0, 140) || 'Notes'
      );
    }
    function fileName(rec, pg, n) {
      return baseName(rec, pg) + (n ? ' - page ' + n : '') + '.png';
    }
    function saveBlob(blob, name) {
      var u = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = u;
      a.download = name;
      rt.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () {
        URL.revokeObjectURL(u);
      }, 4000);
    }
    // The notes as a PDF: A4 pages (the page picture is A4's shape), written by hand so the notes need no library. Each page is its picture
    // drawn at twice the size and kept without loss (Flate, the browser's own CompressionStream), so the ink prints sharp (the review: one
    // soft JPEG a page), with the page's words laid over it as invisible text (text render mode 3, as a scanned book's OCR layer), so the
    // PDF can be searched and its words copied: the typed words where they are drawn, and each board line in plain words where it is.
    // `pages`: [{cv, texts, w, h}] from drawPage(…, {raw}), or picture blobs (a page kept before the drawing data existed: pictures only).
    var A4 = 595.28;
    function pixelsOf(cv) {
      // a canvas as a PDF image: lossless RGB when the browser can compress, else a JPEG
      var CS = window.CompressionStream;
      if (!CS)
        return new Promise(function (ok, no) {
          cv.toBlob(
            function (jb) {
              jb.arrayBuffer().then(function (ab) {
                ok({ w: cv.width, h: cv.height, data: new Uint8Array(ab), filter: 'DCTDecode' });
              }, no);
            },
            'image/jpeg',
            0.95,
          );
        });
      var d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data,
        rgb = new Uint8Array(cv.width * cv.height * 3);
      for (var i = 0, j = 0; i < d.length; i += 4) {
        rgb[j++] = d[i];
        rgb[j++] = d[i + 1];
        rgb[j++] = d[i + 2];
      }
      return new Response(new Blob([rgb]).stream().pipeThrough(new CS('deflate'))).arrayBuffer().then(function (ab) {
        return { w: cv.width, h: cv.height, data: new Uint8Array(ab), filter: 'FlateDecode' };
      });
    }
    function canvasOf(png) {
      return new Promise(function (ok, no) {
        var u = URL.createObjectURL(png),
          im = new Image();
        im.onerror = no;
        im.onload = function () {
          var c = document.createElement('canvas');
          c.width = im.naturalWidth;
          c.height = im.naturalHeight;
          var x = c.getContext('2d');
          x.fillStyle = '#fff';
          x.fillRect(0, 0, c.width, c.height);
          x.drawImage(im, 0, 0);
          URL.revokeObjectURL(u);
          ok({ cv: c, texts: [], w: c.width, h: c.height });
        };
        im.src = u;
      });
    }
    function pdfOf(pages) {
      return Promise.all(
        pages.map(function (p) {
          return p && p.cv ? p : canvasOf(p);
        }),
      )
        .then(function (list) {
          return Promise.all(
            list.map(function (p) {
              return pixelsOf(p.cv).then(function (px) {
                return Object.assign(px, { texts: p.texts || [], pw: p.w, ph: p.h, link: p.link || null });
              });
            }),
          );
        })
        .then(function (pics) {
          var parts = [],
            len = 0,
            offs = [],
            ascii = function (t) {
              var b = new Uint8Array(t.length);
              for (var i = 0; i < t.length; i++) b[i] = t.charCodeAt(i) & 255;
              return b;
            };
          var put = function (b) {
            if (typeof b === 'string') b = ascii(b);
            parts.push(b);
            len += b.length;
          };
          var obj = function (n, body, stream) {
            offs[n] = len;
            put(n + ' 0 obj\n' + body + '\n');
            if (stream) {
              put('stream\n');
              put(stream);
              put('\nendstream\n');
            }
            put('endobj\n');
          };
          // One font for the text layer: Helvetica, its codes above 127 given to the characters this PDF uses (μ, √, θ…), and a ToUnicode
          // map so a search or a copy reads those characters, not the font's own
          var codes = {},
            next = 128,
            enc = function (t) {
              var out = '';
              Array.from(String(t)).forEach(function (ch) {
                var u = ch.codePointAt(0);
                if (u >= 32 && u < 127) out += ch;
                else if (u > 0xffff || /\s/.test(ch)) out += ' ';
                else {
                  if (!codes[ch] && next < 256) codes[ch] = next++;
                  out += codes[ch] ? String.fromCharCode(codes[ch]) : '?';
                }
              });
              return out.replace(/[\\()]/g, '\\$&');
            };
          var hex = function (n, w) {
            return ('0000' + n.toString(16).toUpperCase()).slice(-w);
          };
          var bodies = pics.map(function (p) {
            var k = A4 / p.pw,
              H = Math.round(p.ph * k * 100) / 100,
              ops = [];
            p.texts.forEach(function (t) {
              var s = String(t.s || '')
                .replace(/\s+/g, ' ')
                .trim();
              if (!s) return;
              var e = enc(s),
                sz = Math.max(4, t.px * k),
                want = t.w ? t.w * k : 0,
                tz = want ? Math.max(20, Math.min(400, (100 * want) / (0.5 * sz * s.length))) : 100;
              ops.push(
                '/F1 ' +
                  sz.toFixed(2) +
                  ' Tf ' +
                  tz.toFixed(1) +
                  ' Tz 1 0 0 1 ' +
                  (t.x * k).toFixed(2) +
                  ' ' +
                  (H - t.y * k).toFixed(2) +
                  ' Tm (' +
                  e +
                  ') Tj',
              );
            });
            return {
              H: H,
              draw:
                'q ' +
                A4 +
                ' 0 0 ' +
                H +
                ' 0 0 cm /I Do Q\n' +
                (ops.length ? 'BT 3 Tr\n' + ops.join('\n') + '\nET\n' : ''),
            };
          });
          var cmap =
            '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def\n' +
            '1 begincodespacerange <00> <FF> endcodespacerange\n1 beginbfrange <20> <7E> <0020> endbfrange\n';
          var custom = Object.keys(codes);
          if (custom.length)
            cmap +=
              custom.length +
              ' beginbfchar\n' +
              custom
                .map(function (ch) {
                  return '<' + hex(codes[ch], 2) + '> <' + hex(ch.charCodeAt(0), 4) + '>';
                })
                .join('\n') +
              '\nendbfchar\n';
          cmap += 'endcmap CMapName currentdict /CMap defineresource pop end end';
          var diffs = custom.length
            ? '/Differences [' +
              custom
                .map(function (ch) {
                  return codes[ch] + ' /uni' + hex(ch.charCodeAt(0), 4);
                })
                .join(' ') +
              ']'
            : '';
          var kids = pics
            .map(function (p, i) {
              return 5 + i * 3 + ' 0 R';
            })
            .join(' ');
          // "View the question" is a real link in the PDF (a URI annotation over the words), numbered after the pages' own objects
          var linkId = {},
            nLinks = 0;
          pics.forEach(function (p, i) {
            if (p.link && p.link.href) linkId[i] = 5 + pics.length * 3 + nLinks++;
          });
          put('%PDF-1.4\n%âãÏÓ\n');
          obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
          obj(2, '<< /Type /Pages /Kids [' + kids + '] /Count ' + pics.length + ' >>');
          obj(
            3,
            '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding ' +
              diffs +
              ' >> /ToUnicode 4 0 R >>',
          );
          obj(4, '<< /Length ' + cmap.length + ' >>', ascii(cmap));
          pics.forEach(function (p, i) {
            var n = 5 + i * 3,
              b = bodies[i];
            obj(
              n,
              '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
                A4 +
                ' ' +
                b.H +
                '] /Resources << /XObject << /I ' +
                (n + 2) +
                ' 0 R >> /Font << /F1 3 0 R >> >> /Contents ' +
                (n + 1) +
                ' 0 R' +
                (linkId[i] ? ' /Annots [' + linkId[i] + ' 0 R]' : '') +
                ' >>',
            );
            var bytes = ascii(b.draw.replace(/[^\x00-\xff]/g, '?'));
            obj(n + 1, '<< /Length ' + bytes.length + ' >>', bytes);
            obj(
              n + 2,
              '<< /Type /XObject /Subtype /Image /Width ' +
                p.w +
                ' /Height ' +
                p.h +
                ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /' +
                p.filter +
                ' /Length ' +
                p.data.length +
                ' >>',
              p.data,
            );
          });
          pics.forEach(function (p, i) {
            if (!linkId[i]) return;
            var k = A4 / p.pw,
              L0 = p.link,
              y2 = bodies[i].H - L0.y * k,
              uri = String(L0.href)
                .replace(/[^\x20-\x7e]/g, '')
                .replace(/[\\()]/g, '\\$&');
            obj(
              linkId[i],
              '<< /Type /Annot /Subtype /Link /Rect [' +
                [L0.x * k, y2 - L0.h * k, (L0.x + L0.w) * k, y2]
                  .map(function (v) {
                    return v.toFixed(2);
                  })
                  .join(' ') +
                '] /Border [0 0 0] /A << /S /URI /URI (' +
                uri +
                ') >> >>',
            );
          });
          var at = len,
            count = 5 + pics.length * 3 + nLinks,
            table = 'xref\n0 ' + count + '\n0000000000 65535 f \n';
          for (var j = 1; j < count; j++) table += ('0000000000' + offs[j]).slice(-10) + ' 00000 n \n';
          put(table + 'trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + at + '\n%%EOF\n');
          return new Blob(parts, { type: 'application/pdf' });
        });
    }
    // Download is always the PDF (A4, sharp, searchable). A sheet that still has its drawing is drawn again at twice the size; one kept as
    // pictures only becomes a PDF of those pictures.
    function pdfFor(rec, pg, mode) {
      var pics = function () {
        return pdfOf(imagesOf(pg));
      };
      if (!pg.svg) return pics();
      return drawPage(rec, pg, null, false, { scale: 2, raw: true, mode: mode })
        .then(pdfOf)
        .catch(function (e) {
          console.warn('notebook pdf:', e);
          return pics();
        });
    }
    // mode: 'full' or 'short' (the Download menu); none = the version on screen. The short one says so in its name.
    function download(rec, pg, mode) {
      pg = pg || pagesOf(rec)[0];
      return pdfFor(rec, pg, mode).then(function (pdf) {
        saveBlob(
          pdf,
          baseName(rec, pg) + ((mode || notesMode()) === 'short' && pg.svg ? ' - ' + say('fileShort') : '') + '.pdf',
        );
      });
    }
    // Phones: the system share sheet with the page image (WhatsApp is right there). Elsewhere: WhatsApp with the text
    // and link (a link can't carry an image), the image as a download, or the link copied (`menu` toggles that menu).
    function share(rec, pg, menu) {
      pg = pg || pagesOf(rec)[0];
      var imgs = imagesOf(pg),
        files = window.File
          ? imgs.map(function (png, i) {
              return new File([png], fileName(rec, pg, imgs.length > 1 ? i + 1 : 0), { type: 'image/png' });
            })
          : null;
      if (files && navigator.canShare && navigator.canShare({ files: files })) {
        return navigator.share({ files: files, text: shareText(rec) }).catch(function () {});
      }
      menu();
    }

    // Tucking the notes into the pill (owner, 2026-11-13: our own motion, not a copy of a Mac's genie). The notes are a sheet of the
    // student's notebook: going to the question, the sheet lifts at a corner (a slight 3D tilt), shrinks, and flies along a gentle arc into
    // the Notes pill, with a short trail of the brand's purple ink following it; the pill receives it (a soft pulse and ring). Coming back,
    // the sheet is pulled out of the pill along the same arc and laid flat (the same path backwards; the reversed ease-in reads as an ease-out).
    // Light on any machine: ONE copy of the window (a clone, drawn once) in its own layer, and only transform and opacity animated (the
    // compositor's; will-change only on the animation's own elements, gone with them); no clip-path, no filter, no layout or paint per frame;
    // the dim backdrop is a layer of its own whose opacity fades; the real window is hidden meanwhile. Reduced motion: a short scale and fade.
    // A weak device (2 cores or fewer, 2 GB or less), or dropped frames in the first 100 ms (a probe), gets the plain path: no tilt, no
    // trail, a straight scale and fade into the pill. Resolves when done.
    // ---------- the pile's top sheet becomes the notes page, and back (owner, 2026-11-13) ----------
    // "the stacked notes expand and become the notes page, and then the background of the modal appears smoothly; reverse when closing; no jump
    // in any frame". ONE object: the pile's own top sheet (the same picture) grows along the genie's arc to the page's place in the window,
    // the sheets under it tuck away; the window and its backdrop fade in only as it arrives, then the sheet gives way to the real page under it
    // (the same picture in the same place, a crossfade). Every animation lasts the same TL and ends together, so the whole thing is one
    // timeline that plays forward (opening) or backward (closing: chrome and backdrop go first, then the page shrinks into the pile), and a
    // press during it only reverses where it is (playbackRate), never restarts. Only transform and opacity. Needs the page as a picture and
    // the pile's top sheet; else (a phone's flow page, the bar's button) the genie as before.
    var PILE_MS = 560,
      PILE_FADE = 160;
    function pileMake(m, win, from, atEnd) {
      var pile = from.closest && from.closest('.l5-nb-stack'),
        pimg = from.querySelector && from.querySelector('img'),
        box = win.querySelector('.nb-view:not([hidden]) .nb-page');
      var im = box && !box.classList.contains('flow') && box.querySelector('img');
      if (!pile || !pimg || !pimg.src || !im || !im.offsetWidth || !win.animate) return null;
      var r = im.getBoundingClientRect(),
        cr = box.getBoundingClientRect(),
        Pg = { left: r.left, top: Math.max(r.top, cr.top), width: r.width, height: r.height },
        T = from.getBoundingClientRect();
      win.style.transition = 'none';
      win.style.transform = 'none'; // (the window's own 6 px settle would move the page we measured)
      var stage = h('div', 'nb-genie');
      stage.setAttribute('aria-hidden', 'true');
      var sheet = h('div', 'nb-genie-sheet nb-pile-sheet'),
        inner = h('div', 'nb-pile-in', '<img alt="" src="' + esc(pimg.src) + '">');
      sheet.style.cssText =
        'left:' + Pg.left + 'px;top:' + Pg.top + 'px;width:' + Pg.width + 'px;height:' + Pg.height + 'px';
      sheet.appendChild(inner);
      stage.appendChild(sheet);
      rt.body.appendChild(stage);
      var D = PILE_MS * SLOW,
        F = PILE_FADE * SLOW,
        ctl = {};
      fly(stage, sheet, Pg, T, {
        grow: true,
        fade: false,
        trail: false,
        ms: PILE_MS,
        kind: 'shelf',
        ctl: ctl,
        easing: 'cubic-bezier(.65,0,.35,1)',
      }); // (one symmetric ease: gentle at the pile and at the page, so it opens and closes the same)   // time 0 = the pile's sheet, time D = the page's place
      var anims = ctl.anims.slice();
      try {
        anims[0].effect.updateTiming({ endDelay: F });
      } catch (e) {
        /* older engine: the sheet ends before the fades do */
      }
      anims.push(
        m.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: D * 0.38 + F,
          delay: D * 0.62,
          easing: 'cubic-bezier(.2,.8,.2,1)',
          fill: 'both',
        }),
      ); // window + backdrop: as it arrives
      anims.push(
        inner.animate([{ opacity: 1 }, { opacity: 0 }], { duration: F, delay: D, easing: 'ease-out', fill: 'both' }),
      ); // the sheet gives way to the real page
      var mo = {
        state: 'opening',
        anims: anims,
        stage: stage,
        m: m,
        from: from,
        pile: pile,
        TL: D + F,
        D: D,
        F: F,
        dir: 1,
        timer: 0,
        t0: Date.now(),
      };
      pile.classList.add('fly', 'lift'); // its top sheet is the flying one; the two under it tuck away
      var end = function (dir0) {
        var tok = (mo.tok = (mo.tok || 0) + 1); // only the latest turn's end counts
        Promise.all(
          mo.anims.map(function (a) {
            return a.finished ? a.finished.catch(function () {}) : Promise.resolve();
          }),
        ).then(function () {
          if (mo.dead || mo.tok !== tok) return;
          clearTimeout(mo.timer);
          mo.anims.forEach(function (a) {
            try {
              a.cancel();
            } catch (e) {
              /* gone */
            }
          });
          stage.remove();
          mo.stage = null;
          if (dir0 > 0) {
            mo.state = 'open';
            m.style.opacity = '';
            m.style.transition = '';
            win.style.transition = '';
            win.style.transform = '';
            if (mo.opened) mo.opened('open');
          } else {
            mo.state = 'closed';
            m.style.opacity = '0';
            m.style.transition = 'none';
            m.style.pointerEvents = 'none';
            pile.classList.remove('fly', 'lift');
            received(from, 'nb-got');
            GENIE_LOG.push({ simple: false, grow: false, kind: 'shelf', ms: D, frames: [] });
            if (mo.back) mo.back();
          }
        });
      };
      mo.go = function (dir) {
        // 1: forward (opening), -1: backward (closing); from wherever it is
        var first = mo.dir === 1 && mo.state === 'opening' && dir === 1 && !mo.started;
        mo.dir = dir;
        mo.started = true;
        mo.state = dir > 0 ? 'opening' : 'closing';
        clearTimeout(mo.timer);
        m.style.pointerEvents = dir > 0 ? '' : 'none'; // going home: a press goes through to the pile, which turns it round
        if (dir > 0) pile.classList.add('lift');
        else
          mo.timer = setTimeout(
            function () {
              pile.classList.remove('lift');
            },
            F + D * 0.35,
          ); // the sheets under come back as it nears
        if (!first)
          mo.anims.forEach(function (a) {
            try {
              if (a.playState === 'finished' || a.playState === 'idle') {
                a.currentTime = dir > 0 ? 0 : mo.TL;
              }
              a.playbackRate = dir;
              a.play();
            } catch (e) {
              /* gone */
            }
          });
        end(dir);
      };
      mo.dispose = function () {
        mo.dead = true;
        clearTimeout(mo.timer);
        mo.anims.forEach(function (a) {
          try {
            a.cancel();
          } catch (e) {
            /* gone */
          }
        });
        if (mo.stage) mo.stage.remove();
        pile.classList.remove('fly', 'lift');
        m.style.pointerEvents = '';
      };
      if (atEnd) {
        mo.dir = -1;
        mo.state = 'closing';
        mo.anims.forEach(function (a) {
          try {
            a.pause();
            a.currentTime = mo.TL;
          } catch (e) {
            /* gone */
          }
        });
        mo.started = false;
        mo.go(-1);
      }
      return mo;
    }
    // opening: the window waits unseen (its place kept) until its page is drawn, then the sheet takes off. Resolves 'open', or false (the genie's case)
    function pileOpen(m, win, from, pm) {
      var pile = from.closest && from.closest('.l5-nb-stack');
      if (!pile || !win.animate) return Promise.resolve(false);
      m.style.transition = 'none';
      m.style.opacity = '0';
      return new Promise(function (ok) {
        var t0 = Date.now(),
          look = function () {
            if (m !== modal || pm.cancel) return ok();
            var pg = win.querySelector('.nb-view:not([hidden]) .nb-page'),
              imgs = pg ? pg.querySelectorAll('img') : [];
            var done =
              pg &&
              pg.firstChild &&
              [].every.call(imgs, function (im) {
                return im.complete;
              });
            if ((done && Date.now() - t0 > 130) || Date.now() - t0 > 900) {
              if (m.__settle) m.__settle();
              ok();
            } else setTimeout(look, 30);
          };
        look();
      }).then(function () {
        if (m !== modal || pm.cancel) return 'gone';
        var mo = pileMake(m, win, from, false);
        if (!mo) return false;
        return new Promise(function (res) {
          mo.opened = res;
          mo.back = pm.back;
          m.__pm = mo;
          mo.go(1);
        });
      });
    }
    var GENIE_LOG = [],
      SLOW = 1; // SLOW: every flight's time multiplied, for pictures of its instants (Notebook._slow(10)); 1 for a student
    function calmNow() {
      return !!(rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
    // A phone, either way up (its shorter side is under 640 px): the plain flight from the start. The tilted arc with its trail asks the
    // GPU for a perspective layer the size of the screen, and the frame probe then swaps the keyframes in mid-air, which is itself the jump.
    function phoneNow() {
      try {
        return !!(
          rt.matchMedia &&
          rt.matchMedia('(pointer: coarse)').matches &&
          Math.min(screen.width, screen.height) < 640
        );
      } catch (e) {
        return false;
      }
    }
    function weakNow() {
      var nav = navigator || {};
      if (phoneNow()) return true;
      return !!(
        (nav.hardwareConcurrency && nav.hardwareConcurrency <= 2) ||
        (nav.deviceMemory && nav.deviceMemory <= 2)
      );
    }
    // `o.got`: the class that makes the target receive the sheet (the pill's own, else the shelf's `nb-got`)
    function genie(m, win, pill, grow, o) {
      o = o || {};
      if (!win.animate) return Promise.resolve();
      var dim = getComputedStyle(m).backgroundColor;
      m.style.visibility = 'hidden';
      // restore: the notes are drawn first (the view fills in after the saved pages are read; the scroll comes back at 120 ms), then copied
      var ready = !grow
        ? Promise.resolve()
        : new Promise(function (ok) {
            var t0 = Date.now(),
              look = function () {
                var pg = win.querySelector('.nb-view:not([hidden]) .nb-page'),
                  imgs = pg ? pg.querySelectorAll('img') : [];
                var done =
                  pg &&
                  pg.firstChild &&
                  [].every.call(imgs, function (im) {
                    return im.complete;
                  });
                if ((done && Date.now() - t0 > 130) || Date.now() - t0 > 900) {
                  if (m.__settle) m.__settle();
                  ok();
                } else setTimeout(look, 30); // (__settle: the page asked for is in view before the copy is made)
              };
            look();
          });
      return ready.then(function () {
        var P = win.getBoundingClientRect(),
          T = pill.getBoundingClientRect(),
          W0 = P.width,
          H0 = P.height;
        var stage = h('div', 'nb-genie');
        stage.setAttribute('aria-hidden', 'true');
        var shade = h('div', 'nb-genie-shade');
        shade.style.background = dim;
        stage.appendChild(shade);
        var scrolled = [].map.call(win.querySelectorAll('.nb-page, .nb-body'), function (e) {
          return e.scrollTop;
        });
        var sheet = h('div', 'nb-genie-sheet'),
          copy = win.cloneNode(true);
        sheet.style.cssText = 'left:' + P.left + 'px;top:' + P.top + 'px;width:' + W0 + 'px;height:' + H0 + 'px';
        copy.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;margin:0;transform:none;transition:none';
        sheet.appendChild(copy);
        stage.appendChild(sheet);
        rt.body.appendChild(stage);
        [].forEach.call(copy.querySelectorAll('.nb-page, .nb-body'), function (e, i) {
          e.scrollTop = scrolled[i] || 0;
        });
        return fly(stage, sheet, P, T, {
          grow: grow,
          shade: shade,
          kind: o.kind || 'notes',
          fadeFrom: grow ? 0.5 : 0,
          gate: true,
        }).then(function () {
          stage.remove();
          if (grow) m.style.visibility = '';
          else received(pill, o.got || 'nb-got');
        });
      });
    }
    // A card that grows out of where it was offered into where it will be drawn (ADR 0056: a help card from its row in "Stuck on a step?"):
    // `content` is laid at `to` (screen px) and flies out of `from` along the same arc, backwards; it lands whole and then fades in `o.out` ms,
    // while the real thing appears under it. No trail unless asked (the purple ink is the notes' own). Reduced motion: nothing (resolves).
    function flyOver(content, from, to, o) {
      o = o || {};
      if (!content || !content.animate || calmNow() || !from || !to || !to.width || !to.height)
        return Promise.resolve();
      var stage = h('div', 'nb-genie nb-genie-over');
      stage.setAttribute('aria-hidden', 'true');
      var sheet = h('div', 'nb-genie-sheet nb-genie-card');
      sheet.style.cssText =
        'left:' + to.left + 'px;top:' + to.top + 'px;width:' + to.width + 'px;height:' + to.height + 'px';
      sheet.appendChild(content);
      stage.appendChild(sheet);
      rt.body.appendChild(stage);
      var ctl = o.ctl || {},
        gone = function () {
          stage.remove();
        };
      return fly(stage, sheet, to, from, {
        grow: true,
        ms: o.ms || 560,
        kind: o.kind || 'card',
        trail: !!o.trail,
        ctl: ctl,
        easing: o.easing,
      }).then(function () {
        if (!stage.isConnected) return;
        var a = sheet.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: (o.out || 300) * SLOW,
          delay: (o.hold || 0) * SLOW,
          easing: 'ease-out',
          fill: 'both',
        });
        ctl.finish = function () {
          gone();
        };
        return (a.finished || Promise.resolve()).catch(function () {}).then(gone);
      });
    }
    // The lesson hands its board over to its notes (ADR 0056; owner, 2026-11-13: "when the lecture ends the board goes and becomes the notes
    // section, animated like the genie"). Three beats, ~1.6 s, only transform and opacity:
    //   1. CONDENSE (420 ms, cubic-bezier(.4,0,.2,1)): a copy of the board, over the board's own colour, shrinks to the width of a sheet of
    //      paper centred on it, fading from 45% in, onto the notes' first page (the real picture), which settles in under it (.94 to 1, seen
    //      by 35%): the board becomes the page. (A page grown from the board's width over the copy read as a double exposure.) It happens INSIDE the stage, under the end card, which stays readable.
    //   2. A beat (140 ms): the page lies on the board, so the eye takes in "a page".
    //   3. FLIGHT (620 ms, cubic-bezier(.55,0,.2,1): leaves gently, settles softly): the page lifts off along the genie's arc (fly) with its ink
    //      trail and lands exactly on the shelf's first sheet (o.to; or shrinks into a phone's Notes button and fades, o.fade); meanwhile the
    //      board's copy fades out (380 ms from 200 ms in) and the real board, never moved, is there again. o.land() at touch-down: the shelf
    //      shows its sheets (the css fans the rest out from under the first).
    // Returns {done, finish}: finish() ends it where it lands (anything that leaves the end calls it). Reduced motion: no motion, land() at once.
    var CONDENSE = 420,
      BEAT = 140,
      FLIGHT = 620;
    function handOver(o) {
      var ctl = { done: Promise.resolve(), finish: function () {} },
        landed = false;
      var land = function () {
        if (!landed) {
          landed = true;
          if (o.land) o.land();
        }
      };
      var board = o.board,
        stageEl = o.stage;
      if (calmNow() || !board || !stageEl || !board.animate || !o.to || !o.src) {
        land();
        return ctl;
      }
      var S = stageEl.getBoundingClientRect(),
        B = board.getBoundingClientRect();
      if (!B.width || !B.height) {
        land();
        return ctl;
      }
      var aspect = o.aspect > 0 ? o.aspect : 1.414,
        ph = Math.min(B.height * 0.86, B.width * 0.9 * aspect),
        pw = ph / aspect;
      var Pr = { left: B.left + (B.width - pw) / 2, top: B.top + (B.height - ph) / 2, width: pw, height: ph };
      var A = h('div', 'nb-hand');
      A.setAttribute('aria-hidden', 'true');
      A.style.cssText =
        'left:' +
        (B.left - S.left - stageEl.clientLeft) +
        'px;top:' +
        (B.top - S.top - stageEl.clientTop) +
        'px;width:' +
        B.width +
        'px;height:' +
        B.height +
        'px';
      var surface = h('div', 'nb-hand-surface');
      if (o.surface) surface.style.background = o.surface;
      var ghost = board.cloneNode(true);
      ghost.removeAttribute('id');
      [].forEach.call(ghost.querySelectorAll('[id]'), function (e) {
        e.removeAttribute('id');
      }); // one of each id in the page: its references still find the board's own
      ghost.removeAttribute('data-off');
      ghost.setAttribute('class', 'nb-hand-ghost');
      var paper = h('div', 'nb-hand-paper');
      paper.innerHTML = '<img alt="" src="' + esc(o.src) + '">';
      paper.style.cssText =
        'left:' + (Pr.left - B.left) + 'px;top:' + (Pr.top - B.top) + 'px;width:' + pw + 'px;height:' + ph + 'px';
      A.appendChild(surface);
      A.appendChild(paper);
      A.appendChild(ghost); // the page under the board's copy: the copy shrinks onto it
      board.parentNode.insertBefore(A, board.nextSibling);
      var stage = null,
        live = [],
        sk = pw / B.width;
      var run = function (el, fr, opt) {
        var a = el.animate(fr, opt);
        live.push(a);
        return (a.finished || Promise.resolve()).catch(function () {});
      };
      var ease = 'cubic-bezier(.4,0,.2,1)';
      var condense = Promise.all([
        run(
          ghost,
          [
            { transform: 'scale(1)', opacity: 1 },
            { offset: 0.45, opacity: 1 },
            { transform: 'scale(' + sk.toFixed(4) + ')', opacity: 0 },
          ],
          { duration: CONDENSE * SLOW, easing: ease, fill: 'both' },
        ),
        run(
          paper,
          [
            { transform: 'scale(.94)', opacity: 0 },
            { offset: 0.35, transform: 'scale(.97)', opacity: 1 },
            { transform: 'scale(1)', opacity: 1 },
          ],
          { duration: CONDENSE * SLOW, easing: ease, fill: 'both' },
        ),
      ]);
      var over = false,
        flyCtl = {};
      var clean = function () {
        over = true;
        live.forEach(function (a) {
          try {
            a.cancel();
          } catch (e) {
            /* gone */
          }
        });
        if (stage) stage.remove();
        A.remove();
        land();
      };
      ctl.finish = function () {
        if (!over) {
          if (flyCtl.finish) flyCtl.finish();
          clean();
        }
      };
      ctl.done = condense
        .then(function () {
          return new Promise(function (r) {
            setTimeout(r, BEAT * SLOW);
          });
        })
        .then(function () {
          if (over) return;
          var T = o.to.getBoundingClientRect();
          if (!T.width) return clean();
          // the page leaves the stage (whose edge clips) for a layer over everything, in the same frame, at the same place
          stage = h('div', 'nb-genie');
          stage.setAttribute('aria-hidden', 'true');
          var sheet = h('div', 'nb-genie-sheet nb-hand-flying');
          sheet.style.cssText = 'left:' + Pr.left + 'px;top:' + Pr.top + 'px;width:' + pw + 'px;height:' + ph + 'px';
          sheet.innerHTML = '<img alt="" src="' + esc(o.src) + '">';
          stage.appendChild(sheet);
          rt.body.appendChild(stage);
          paper.style.visibility = 'hidden';
          run(surface, [{ opacity: 1 }, { opacity: 0 }], {
            duration: 380 * SLOW,
            delay: 200 * SLOW,
            easing: 'ease-out',
            fill: 'both',
          });
          return fly(stage, sheet, Pr, T, {
            ms: FLIGHT,
            fade: !!o.fade,
            easing: 'cubic-bezier(.55,0,.2,1)',
            kind: 'handover',
            ctl: flyCtl,
          });
        })
        .then(function () {
          if (!over) clean();
        });
      return ctl;
    }
    function received(el, cls) {
      if (!el) return;
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
    }
    // ONE flight, shared by every sheet that travels (ADR 0056): the notes window into the pill or a shelf sheet and back (genie), the lesson's
    // board handed over to its notes (handOver), and a help card grown from where it was offered (Notebook.fly). `sheet` is laid at rect P in
    // `stage` (a fixed layer); it travels along a lifted arc to rect T's centre, shrinking to T's size, the corner nearest T lifting (a slight 3D
    // tilt), a short trail of ink behind it, fading in its last 18%. `o.grow` plays it backwards (out of T to P: the reversed ease-in reads as
    // an ease-out). `o.shade`: a layer whose opacity goes with it. `o.ms`, `o.trail` (false: none), `o.fade` (false: it arrives whole, for a
    // sheet that lands as the target itself). Reduced motion: a short scale and fade; a weak device or dropped frames in the first 100 ms (the
    // probe): the plain path, no tilt, no trail. Only transform and opacity move. Resolves when done; `o.ctl.finish()` ends it where it lands.
    function fly(stage, sheet, P, T, o) {
      o = o || {};
      var calm = calmNow(),
        weak = weakNow(),
        grow = !!o.grow,
        W0 = P.width,
        H0 = P.height,
        D = (calm ? 180 : o.ms || (grow ? 480 : 540)) * SLOW;
      var px = function (v) {
          return v.toFixed(1) + 'px';
        },
        Cx = P.left + W0 / 2,
        Cy = P.top + H0 / 2,
        Tx = T.left + T.width / 2,
        Ty = T.top + T.height / 2;
      // the end size: the target's (a sheet that lands AS the target keeps its exact size), else a little larger, as it was (it fades there)
      var sEnd = Math.max(Math.min(T.width / W0, T.height / H0) * (o.fade === false ? 1 : 1.4), 0.02);
      // the arc: a quadratic curve from the window's centre to the pill's, its control point lifted above the straight line (a toss, not a slide)
      var lift = Math.min(Math.hypot(Tx - Cx, Ty - Cy) * 0.35, H0 * 0.4),
        Kx = (Cx + Tx) / 2,
        Ky = Math.min(Cy, Ty) - lift;
      var at = function (u) {
        var a = (1 - u) * (1 - u),
          b = 2 * u * (1 - u),
          c = u * u;
        return { x: a * Cx + b * Kx + c * Tx - Cx, y: a * Cy + b * Ky + c * Ty - Cy };
      };
      var side = Tx >= Cx ? 1 : -1; // the corner nearest the pill lifts
      var fadeFrom = o.fadeFrom || 0.82,
        fadeAt = function (u) {
          return o.fade === false ? 1 : u < fadeFrom ? 1 : 1 - (u - fadeFrom) / (1 - fadeFrom);
        };
      var fancy = function () {
        return [0, 0.22, 0.45, 0.7, 0.88, 1].map(function (u) {
          var p = at(u),
            sc = 1 + (sEnd - 1) * Math.pow(u, 0.85),
            tilt = Math.sin(Math.PI * Math.min(1, u * 1.25));
          return {
            offset: u,
            opacity: fadeAt(u),
            transform:
              'translate(' +
              px(p.x) +
              ',' +
              px(p.y) +
              ') perspective(1400px) rotateX(' +
              (9 * tilt).toFixed(2) +
              'deg) rotateY(' +
              (-7 * side * tilt).toFixed(2) +
              'deg) rotateZ(' +
              (3 * side * tilt).toFixed(2) +
              'deg) scale(' +
              sc.toFixed(4) +
              ')',
          };
        });
      };
      var plain = function () {
        return calm
          ? [
              { offset: 0, transform: 'none', opacity: 1 },
              {
                offset: 1,
                transform: 'translate(' + px((Tx - Cx) * 0.08) + ',' + px((Ty - Cy) * 0.08) + ') scale(.94)',
                opacity: 0,
              },
            ]
          : [
              { offset: 0, transform: 'translate(0px,0px) scale(1)', opacity: 1 },
              {
                offset: 0.8,
                transform:
                  'translate(' +
                  px((Tx - Cx) * 0.8) +
                  ',' +
                  px((Ty - Cy) * 0.8) +
                  ') scale(' +
                  (1 + (sEnd - 1) * 0.8).toFixed(4) +
                  ')',
                opacity: o.fade === false ? 1 : 0.9,
              },
              {
                offset: 1,
                transform: 'translate(' + px(Tx - Cx) + ',' + px(Ty - Cy) + ') scale(' + sEnd.toFixed(4) + ')',
                opacity: o.fade === false ? 1 : 0,
              },
            ];
      };
      var simple = calm || weak,
        dir = grow ? 'reverse' : 'normal';
      var opt = {
        duration: D,
        easing: calm ? 'ease-in' : o.easing || 'cubic-bezier(.5,0,.75,.25)',
        direction: dir,
        fill: 'both',
      };
      var anims = [sheet.animate(simple ? plain() : fancy(), opt)];
      if (o.shade)
        anims.push(
          o.shade.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: D,
            easing: 'ease-in',
            direction: dir,
            fill: 'both',
          }),
        );
      // the ink trail: three small purple dots on the same arc, each a little behind the sheet's centre, fading as they reach the pill
      var dots = [];
      if (!simple && o.trail !== false)
        [0.07, 0.13, 0.19].forEach(function (lag, i) {
          var d = h('i', 'nb-genie-ink');
          d.style.left = Cx - 5 + 'px';
          d.style.top = Cy - 5 + 'px';
          stage.appendChild(d);
          dots.push(d);
          var fr = [0.25, 0.45, 0.65, 0.85, 1].map(function (u) {
            var p = at(Math.max(0, u - lag));
            return {
              offset: u,
              transform: 'translate(' + px(p.x) + ',' + px(p.y) + ') scale(' + (1.3 - i * 0.25).toFixed(2) + ')',
              opacity: u >= 1 ? 0 : 0.85 - i * 0.2,
            };
          });
          fr.unshift({ offset: 0, transform: 'translate(0px,0px) scale(0.2)', opacity: 0 });
          anims.push(d.animate(fr, { duration: D, easing: opt.easing, direction: dir, fill: 'both' }));
        });
      if (o.ctl) {
        o.ctl.finish = function () {
          anims.forEach(function (a) {
            try {
              a.finish();
            } catch (e) {
              /* already gone */
            }
          });
        };
        o.ctl.anims = anims;
      }
      // a heavy sheet (the window's clone) makes the first paint late: the flight starts only once it has been painted (two frames), so its first
      // frame is the start and not already a third of the way
      if (o.gate) {
        anims.forEach(function (a) {
          try {
            a.pause();
          } catch (e) {
            /* gone */
          }
        });
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            anims.forEach(function (a) {
              try {
                a.play();
              } catch (e) {
                /* gone */
              }
            });
          });
        });
      }
      // the probe: dropped frames in the first 100 ms (two frames over 34 ms, or one over 50) switch to the plain path where it stands
      var last = 0,
        slow = 0,
        t0 = 0,
        log = { simple: simple, grow: grow, kind: o.kind || 'notes', ms: D, frames: [] };
      var probe = function (t) {
        if (!stage.isConnected) return;
        if (last) {
          var d = t - last;
          log.frames.push(d);
          if (t - t0 < 100 && !simple && !log.switched && (d > 50 || (d > 34 && ++slow >= 2))) {
            log.switched = true;
            if (anims[0].effect && anims[0].effect.setKeyframes) anims[0].effect.setKeyframes(plain());
            dots.forEach(function (x) {
              x.remove();
            });
          }
        } else t0 = t;
        last = t;
        requestAnimationFrame(probe);
      };
      requestAnimationFrame(probe);
      return Promise.all(
        anims.map(function (a) {
          return a.finished ? a.finished.catch(function () {}) : Promise.resolve();
        }),
      ).then(function () {
        GENIE_LOG.push(log);
        if (GENIE_LOG.length > 20) GENIE_LOG.shift();
      });
    }
    // `pillOnly`: the view's back arrow, which in notes opened from a lesson's shelf goes to the notebook's list, as it always did
    function tuckAway(pillOnly) {
      var m = modal;
      return m && !pillOnly ? homeAway(m) : false;
    }
    // Notes that grew out of a sheet of the lesson's shelf (or the phone's Notes button) go back INTO it when closed (ADR 0056): ×, Esc, a
    // click outside. The same genie as the pill, landing on the sheet they came from, which receives them (nb-got); the focus goes back to it.
    // No home on screen any more (the lesson closed, a phone's bar gave the button's room away): an ordinary close (returns false).
    function homeAway(m) {
      var home = m.__home;
      if (!home || !home.isConnected || !home.getClientRects().length || !home.offsetWidth) return false;
      var pm = m.__pm,
        win = m.querySelector('.nb'),
        to = m.__back || home,
        back = function () {
          if (m === modal) close();
          if (to.isConnected && to.focus) to.focus({ preventScroll: true });
        };
      if (pm && pm.state === 'opening') {
        m.__tucking = true;
        pm.back = back;
        pm.go(-1);
        return true;
      } // closed while growing: it turns round where it is, never snaps
      if (m.__tucking) return true;
      m.__tucking = true;
      if (pm && pm.state === 'wait') {
        pm.cancel = true;
        back();
        return true;
      } // not yet in the air: simply closed
      if (!win || calmNow()) {
        back();
        return true;
      } // (reduced motion: closed at once, the focus back on the sheet)
      var made = home.classList && home.classList.contains('l5-nb-top') && pileMake(m, win, home, true);
      if (made) {
        m.__pm = made;
        made.back = back;
        made.go(-1);
        return true;
      }
      genie(m, win, home, false, { got: 'nb-got', kind: 'shelf' }).then(back, back);
      return true;
    }
    function syncReturn() {}
    function returnToNotes() {
      return Promise.resolve();
    }
    function clearReturn() {}

    // ---------- the notebook view ----------
    // Each view keeps its own picture addresses (modal.__urls): closing one frees only its own, 200 ms later. One shared list, emptied
    // then, also took the pictures of a notebook opened again in those 200 ms, which showed broken images.
    // React: ui/notebook/NotesWindow.jsx renders into the modal (modal.__ui); the modal, its motion, the view's `hidden` and the card's `busy` stay here
    var modal = null,
      SEQ = 0;
    function freeUrls(m) {
      ((m && m.__urls) || []).splice(0).forEach(function (u) {
        URL.revokeObjectURL(u);
      });
    }
    function src(png) {
      var u = URL.createObjectURL(png);
      if (modal) (modal.__urls = modal.__urls || []).push(u);
      return u;
    }
    // "View the question": the notes close and the question is shown on its page. A host with no page of its own follows the address.
    function openQuestion(rec) {
      close();
      if (Notebook.onOpenQuestion) Notebook.onOpenQuestion(rec.qid, rec);
      else location.href = questionHref(rec.qid);
    }
    function close() {
      if (!modal) return;
      setMode('short'); // the next notes open on short notes, whatever was picked this time (ADR 0077)
      modal.classList.remove('in');
      var m = modal;
      modal = null;
      var from = m.__opener;
      if (
        from &&
        from.isConnected &&
        from.focus &&
        (!document.activeElement || document.activeElement === document.body || m.contains(document.activeElement))
      )
        from.focus({ preventScroll: true });
      if (m.__pm && m.__pm.dispose) m.__pm.dispose();
      if (m.__off) m.__off();
      setTimeout(function () {
        if (m.__ui) m.__ui.destroy();
        m.remove();
        freeUrls(m);
      }, 200);
      rt.off(document, 'keydown', onKey);
      // the lesson under the notes waits for them (they open while it plays, ADR 0077) and carries on now (lesson5.js P.unhold)
      try {
        window.dispatchEvent(new CustomEvent('gs-notebook-closed'));
      } catch (e) {
        /* old browsers: the lesson stays paused, Play resumes it */
      }
    }
    function trapTab(e) {
      var all = Array.prototype.filter.call(
          modal.querySelectorAll('a[href], button, input, select, textarea, [tabindex]'),
          function (n) {
            return !n.disabled && n.tabIndex >= 0 && !n.closest('[hidden], [inert]') && n.getClientRects().length;
          },
        ),
        first = all[0],
        last = all[all.length - 1],
        at = document.activeElement;
      if (!all.length) {
        e.preventDefault();
        return;
      }
      if (!modal.contains(at) || (e.shiftKey && (at === first || at === modal)) || (!e.shiftKey && at === last)) {
        e.preventDefault();
        (e.shiftKey && modal.contains(at) ? last : first).focus({ preventScroll: true });
      }
    }
    function onKey(e) {
      if (e.key === 'Tab' && modal) return trapTab(e);
      if (e.key !== 'Escape' || !modal) return;
      e.stopPropagation();
      if (tuckAway()) return; // notes brought back from the pill go back into it
      close(); // the notes close back to the lesson
    }
    // The notes of this lesson: one window with the sheets of the record `rec` (the lesson's own, drawn by prepare). `at` (ADR 0056):
    // {sheet, image, from}: the sheet and the page of it to open at, and the element the notes grow out of (and go back into).
    function open(rec, at) {
      if (!WORDS)
        return words().then(function () {
          WORDS = WORDS || {};
          open(rec, at);
        }); // its labels first (no language data: none, but it opens)
      var opener = document.activeElement;
      if (modal) close();
      modal = h('div', 'nb-modal');
      modal.__opener = opener && opener !== document.body ? opener : null;
      modal.__ui = rt.ui.into(
        modal,
        'notes',
        {
          words: { title: say('title'), close: say('close') },
          closeIcon: phSpec('x', 16),
          onClose: function () {
            if (!tuckAway()) close();
          },
        },
        { view: null },
      );
      rt.body.appendChild(modal);
      requestAnimationFrame(function () {
        if (modal) modal.classList.add('in');
      });
      modal.addEventListener('click', function (e) {
        if (e.target === modal && !tuckAway()) close();
      });
      rt.on(document, 'keydown', onKey);
      var shown = modal;
      Promise.resolve().then(function () {
        if (shown !== modal) return;
        modal.classList.add('nb-ready');
        var dialog = modal.querySelector('.nb');
        if (dialog && !modal.contains(document.activeElement)) {
          if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
          dialog.focus({ preventScroll: true });
        }
        view(rec, at);
      });
    }
    // The window's content: the tabs (one a solution), the short / full switch, and the page in view
    function view(p, resume) {
      if (!p || !modal) return;
      var ui = modal.__ui,
        v = modal.querySelector('.nb-view'),
        sheets = pagesOf(p),
        at0 = resume && sheets[resume.sheet] ? resume.sheet : 0,
        cur = sheets[at0];
      var wayIcon = function (pg) {
        return pg.kind === 'main'
          ? 'list-bullets'
          : pg.kind === 'eliminate'
            ? 'funnel-simple'
            : pg.kind === 'different'
              ? 'lightbulb'
              : 'lightning';
      };
      var cap = function (t) {
        t = String(t || '');
        return t.charAt(0).toUpperCase() + t.slice(1);
      };
      var pageBox = null,
        mine = null;
      // a late result (a repaint, a phone's article, a copy) belongs to the view that asked for it: never to one opened since
      var live = function () {
        return !!modal && modal.__ui === ui && ui.get().view === mine;
      };
      ui.set({
        mode: notesMode(),
        at: at0,
        page: null,
        busy: false,
        view: {
          seq: ++SEQ,
          title: p.title || say('untitled'),
          meta: [p.subject, p.chapter].filter(Boolean).join(' · '),
          // the words with the working: one short reason a step (the default) or his full explanation (ADR 0077); the switch's own words are short
          modeLabel: say('modeLabel'),
          modes: ['short', 'full'].map(function (m) {
            return {
              m: m,
              icon: phSpec(m === 'full' ? 'article' : 'list-dashes', 15),
              label: say(m === 'full' ? 'modeFullTab' : 'modeShortTab'),
            };
          }),
          sheetsLabel: say('solutions'),
          sheets:
            sheets.length > 1
              ? sheets.map(function (pg) {
                  return {
                    icon: phSpec(wayIcon(pg), 16),
                    label: cap(pg.label),
                    pages: imagesOf(pg).length > 1 ? say('pages', { n: imagesOf(pg).length }) : null,
                  };
                })
              : null,
          // the link to the question (drawn on the picture, a text link on the phone): the notes close and the host opens the question; to see the
          // notes again the student opens the interactive solution again (no pill, nothing parked)
          onPage: function (e) {
            var a = e.target.closest && e.target.closest('.nb-qlink, .nb-f-link');
            if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return; // a new tab or window is the browser's own: the link works as a plain link there
            e.preventDefault();
            openQuestion(p);
          },
          onSheet: function (i) {
            cur = sheets[i];
            showSheet(cur);
            ui.set({ at: i });
          },
          // The switch: the pictures are drawn again in the version chosen
          onMode: function (m) {
            if (ui.get().mode === m) return;
            setMode(m);
            ui.set({ mode: m, busy: true });
            paint(p)
              .then(function () {
                if (!live()) return;
                ui.set({ busy: false });
                if (!v.hidden) showSheet(cur);
              })
              .catch(function (er) {
                if (live()) ui.set({ busy: false });
                console.warn('notebook:', er);
              });
          },
        },
      });
      mine = ui.get().view;
      v.hidden = false;
      pageBox = v.querySelector('.nb-page');
      // A phone gets the notes as words that reflow (flowOf); a laptop, or a sheet kept as pictures only, the page pictures, each with its
      // words as its description
      var mq = rt.matchMedia ? rt.matchMedia('(max-width: 760px)') : null;
      var pictures = function (pg) {
        ui.set({
          page: {
            seq: ++SEQ,
            flow: false,
            imgs: imagesOf(pg).map(function (png, i) {
              var L0 = i === 0 && pg.link;
              // "View the question" is drawn on the picture; a real link lies over it, so it works for a mouse, a keyboard and a screen reader
              return {
                alt: say('pageAlt', { title: p.title || '', n: i + 1 }),
                src: src(png),
                link: L0
                  ? {
                      href: questionHref(p.qid),
                      aria: say('viewQuestionAria'),
                      style: {
                        left: ((L0.x / W) * 100).toFixed(2) + '%',
                        top: ((L0.y / PAGE_H) * 100).toFixed(2) + '%',
                        width: ((L0.w / W) * 100).toFixed(2) + '%',
                        height: ((L0.h / PAGE_H) * 100).toFixed(2) + '%',
                      },
                    }
                  : null,
              };
            }),
          },
        });
        pageBox.scrollTop = 0;
      };
      var showSheet = function (pg) {
        if (!(mq && mq.matches) || !pg.svg) return pictures(pg);
        var at = ++SEQ;
        ui.set({ page: { seq: at, flow: true, art: null } });
        flowOf(p, pg)
          .then(function (el) {
            if (cur !== pg || !live()) return;
            ui.set({ page: { seq: at, flow: true, art: el } });
            pageBox.scrollTop = 0;
            if (el.__mark) {
              el.__mark();
              [].forEach.call(el.querySelectorAll('img'), function (im) {
                if (!im.complete) im.addEventListener('load', el.__mark);
              });
            }
          })
          .catch(function (e) {
            console.warn('notebook flow:', e);
            if (cur === pg && live()) pictures(pg);
          });
      };
      showSheet(cur);
      // where the student is in these notes (for tucking them back into the pill: tuckAway)
      modal.__where = function () {
        return { rec: p, sheet: sheets.indexOf(cur), scroll: pageBox.scrollTop };
      };
      // opened at a page of the sheet (the lesson's shelf, ADR 0056): that picture at the top of the view once it has its height
      if (resume && resume.image > 0) {
        var toImage = function () {
          var im = pageBox.querySelectorAll('img')[resume.image];
          if (!im || !im.complete || pageBox.classList.contains('flow')) return;
          var w = im.closest('.nb-pgwrap') || im;
          pageBox.scrollTop += w.getBoundingClientRect().top - pageBox.getBoundingClientRect().top;
        };
        [].forEach.call(pageBox.querySelectorAll('img'), function (im) {
          if (!im.complete) im.addEventListener('load', toImage);
        });
        toImage();
        setTimeout(toImage, 120);
        modal.__settle = toImage;
      }
      // a phone turned, a window narrowed: the same sheet, in the view that fits (the listener goes with this view)
      if (mq && mq.addEventListener) {
        var onSize = function () {
          if (modal && !v.hidden && v.contains(pageBox)) showSheet(cur);
        };
        if (modal.__off) modal.__off();
        mq.addEventListener('change', onSize);
        modal.__off = function () {
          mq.removeEventListener('change', onSize);
        };
      }
    }

    // The saved notes of before (an IndexedDB on this device, and the parked page of a link) are gone with the feature
    try {
      if (window.indexedDB && GD && GD.key)
        ['gs-notebook', 'gs-notebook-park'].forEach(function (n) {
          indexedDB.deleteDatabase(GD.key(n));
        });
    } catch (e) {
      /* nothing to clear */
    }
    rt.Notebook = Notebook;
  })();
}
