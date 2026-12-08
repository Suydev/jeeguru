// Ported from the old iframe player (js/load.js): the player code reads its globals from `rt` (../runtime.js).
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
  /* What loads when (window.GSLoad). The page used to fetch everything before it drew anything: on a slow connection a
   * student waited eight seconds for the first paint, for a molecule library and a board engine they might not need yet.
   *
   * Now the page draws from js/data.js + js/app.js alone. Right after the first paint, start() fetches MathJax (the question on
   * screen needs it) and the player. A tap on the Guided tab that comes sooner just asks for the same promise.
   * The player's styles come with it (STYLES), never before the first paint.
   * The rest comes only when needed: board fonts (js/lesson5.js, on mounting a lesson; the Greek
   * and maths handwriting only for a lesson that writes such a character), SmilesDrawer
   * (lessons with molecules), MathJax's SVG output and its one-megabyte font (lessons with a symbol no handwriting font has).
   *
   * The board's scripts, fonts and icons are on our own server (assets/vendor/), so a CDN outage can't stop a lesson. MathJax is the exception: it is the page's own (apps/frontend/index.html), and so are the packages it fetches.
   * A failed load is forgotten, so calling the same function again really tries again: that is what a Retry button does.
   */
  (function () {
    'use strict';
    var V = 'assets/vendor/';
    var ROUGH = V + 'roughjs/rough.js',
      FREEHAND = V + 'perfect-freehand/perfect-freehand.esm.js';
    // The icon font (regular weight). The filled weight is a few inline shapes in lesson5.js (audit 2026-11-11, A3).
    var ICONS = [V + 'phosphor/regular/style.css'];
    // The player's and the notebook's styles are not needed for the first paint (audit 2026-11-11, A7): they come with the player, right
    // after it, and the player only appears (window.Lesson5, which app.js mounts) once they are in, so nothing it builds shows unstyled.
    // What the page shows before them is in css/app.css.
    var STYLES = ['main'];
    // In two groups. lesson-core.js and board.js are read at the top of the files after them, and a script that fails
    // must not let the ones that need it run and throw. Globals are checked at the end, because onload fires even if a file threw.
    // js/hand-moves.js (his hand's further moves, ADR 0051 amendment) before the player that asks it; the player plays without it
    var FIRST = [ROUGH],
      THEN = [];
    var NEEDS = {
      rough: ROUGH,
      LessonCore: 'js/lesson-core.js',
      WB: 'js/board.js',
      DiagramEngine: 'js/diagram-engine.js',
      HandMoves: 'js/hand-moves.js',
      Lesson5: 'js/lesson5.js',
    };

    var scripts = rt.shared.scripts || (rt.shared.scripts = {});
    function script(src, ordered) {
      if (scripts[src]) return scripts[src];
      return (scripts[src] = new Promise(function (ok, no) {
        var s = document.createElement('script');
        s.src = rt.abs(src);
        s.async = !ordered;
        s.onload = function () {
          ok(src);
        };
        s.onerror = function () {
          delete scripts[src];
          if (s.parentNode) s.parentNode.removeChild(s);
          no(new Error('could not load ' + src));
        };
        document.head.appendChild(s);
      }));
    }
    var sheets = rt.shared.sheets || (rt.shared.sheets = {});
    function css(href) {
      // resolves when the sheet is in and applied; a failed one is forgotten, like a script
      if (sheets[href]) return sheets[href];
      return (sheets[href] = new Promise(function (ok, no) {
        var l = document.createElement('link');
        l.rel = 'stylesheet';
        l.href = rt.abs(href);
        l.onload = function () {
          ok(href);
        };
        l.onerror = function () {
          delete sheets[href];
          if (l.parentNode) l.parentNode.removeChild(l);
          no(new Error('could not load ' + href));
        };
        document.head.appendChild(l);
      }));
    }

    // perfect-freehand ships as an ES module. A browser remembers a failed module URL, so a retry asks with a new query.
    // PF_READY: the evals wait on it; it settles with the first try that works
    var tries = 0,
      inkP = null,
      inkDone;
    window.PF_READY = new Promise(function (r) {
      inkDone = r;
    });
    function nextTry() {
      var n = rt.shared.inkTries || 0;
      rt.shared.inkTries = n + 1;
      return n;
    }
    function freehand() {
      if (window.getStroke) return Promise.resolve();
      if (!inkP)
        inkP = import(/* @vite-ignore */ rt.abs(FREEHAND) + (nextTry() ? '?retry=' + rt.shared.inkTries : ''))
          .then(function (m) {
            window.getStroke = m.getStroke;
            inkDone();
          })
          .catch(function (e) {
            inkP = null;
            throw e;
          });
      return inkP;
    }

    var playerP = null,
      playerIn,
      loaded = new Promise(function (r) {
        playerIn = r;
      });
    function player() {
      if (!playerP)
        playerP = Promise.all(
          FIRST.map(function (s) {
            return script(s);
          }).concat(
            STYLES.map(function (h) {
              return rt.css(h);
            }),
            freehand(),
          ),
        )
          .then(function () {
            return Promise.all(
              THEN.map(function (s) {
                return script(s, true);
              }),
            );
          })
          .then(function () {
            if (rt.dead) return;
            rt.loadPlayer();
            var gone = Object.keys(NEEDS).filter(function (n) {
              return !(n === 'rough' ? window[n] : rt[n]);
            });
            gone.forEach(function (n) {
              delete scripts[NEEDS[n]];
            });
            if (gone.length) throw new Error('not loaded: ' + gone.join(', '));
            playerIn();
          })
          .catch(function (e) {
            playerP = null;
            throw e;
          });
      return playerP;
    }
    // Lesson feedback (ADR 0058, 0077): fetched once a lesson's first step plays (the flag), at its end or on its close, never at open, so opening
    // a lesson costs nothing more; resolves window.Feedback
    function feedback() {
      return Promise.all([rt.loadFeedback(), rt.css('feedback')]).then(function () {
        return rt.Feedback;
      });
    }

    // Resolves true when MathJax is ready, false when it could not be fetched (never rejects: every caller carries on without it)
    var mathP = null,
      PRELOAD_MS = 2500;
    function mathjax() {
      if (!mathP)
        mathP = rt
          .mathjaxScript()
          .then(function () {
            return window.MathJax.startup.promise;
          })
          .then(function () {
            // \cancel and \ce (reactions) are packages MathJax fetches on first use. The board reads maths synchronously
            // (board.js mathTree), so a first use there failed and the board wrote "\cancelma" or "\ceN2 + 3H2 <=> …" as text.
            // Reading one of each here, once, before any lesson draws, has MathJax fetch both from wherever the page's MathJax loads its packages (cdnjs).
            // Never more than PRELOAD_MS: a stalled fetch must not hold a lesson back (only \cancel and \ce would then read as text).
            var M = window.MathJax;
            if (!M.tex2mmlPromise) return null;
            return Promise.race([
              M.tex2mmlPromise('\\cancel{x}\\ce{H2O}').then(null, function () {}),
              new Promise(function (r) {
                setTimeout(r, PRELOAD_MS);
              }),
            ]);
          })
          .then(
            function () {
              if (rt.MathText) rt.MathText.flush();
              return true;
            },
            function (e) {
              mathP = null;
              if (window.console) console.warn('MathJax did not load', e);
              return false;
            },
          );
      return mathP;
    }

    // Every word on screen is in guides/language.json, and a message about failing to load must not depend on the player
    var langP = null;
    function language() {
      if (!langP)
        langP = fetch('guides/language.json', { cache: 'no-cache' })
          .then(function (r) {
            return r.ok ? r.json() : null;
          })
          .catch(function () {
            return null;
          })
          .then(function (d) {
            if (!d) langP = null;
            return d;
          });
      return langP;
    }

    var started = false;
    function start() {
      if (started) return;
      started = true;
      var go = function () {
        mathjax();
        ICONS.forEach(function (h) {
          css(h).catch(function () {});
        }); // without icons the controls still have their words
        language();
        player().catch(function (e) {
          if (window.console) console.warn(e);
        });
      };
      // two frames: the first has been painted by the time the second begins
      if (window.requestAnimationFrame && !document.hidden)
        requestAnimationFrame(function () {
          requestAnimationFrame(go);
        });
      else setTimeout(go, 0);
    }
    rt.GSLoad = {
      vendor: V,
      start: start,
      player: player,
      loaded: loaded,
      feedback: feedback,
      mathjax: mathjax,
      freehand: freehand,
      language: language,
      script: script,
      css: css,
    };
  })();
}
