// Ported from the old iframe player (js/gs-data.js): the player code reads its globals from `rt` (../runtime.js).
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
  /* Where the player's data comes from (window.GSData; ADR 0075, docs/architecture/qis-build-plan.md 1a-1c).
   *
   * Two modes, set once:
   *   - 'normal' (the default): every function answers what the player did before this file existed. Our own pages never load it;
   *     a page that does and stays normal gets the same answers.
   *   - 'qis': set by host.js (the Quizrr page's player) before the player loads. Then:
   *       * the address's switches (?draft, ?guide, ?trial, ...) read as absent, so a link can't load drafts or trials;
   *       * a lesson's files come from the bundle the Quizrr page posted (`files`, keyed by their paths here). Only SHARED (files
   *         every lesson uses, shipped with the player) load from the network. A path the bundle holds as null is a file that
   *         lesson doesn't have; a path it doesn't hold at all is reported (onMissing) and answers null;
   *       * a path in `clips` (a lesson's voice and its thumbnail) becomes its signed URL. A lesson clip not in it is reported; the
   *         shared clips (reactions, intro) ship with the player and load from its own folder;
   *       * every storage name gets the student's id, so two students on one browser never share a notebook, a language or a queue.
   *
   * Expiry is timed on performance.now(), never Date.now(), so a wrong device clock can't move a refresh.
   */
  (function () {
    'use strict';
    var mode = 'normal',
      files = {},
      clips = {},
      notes = null,
      content = {},
      version = null,
      deadline = 0,
      life = 0,
      round = 0,
      user = '',
      hooks = null,
      waiting = null,
      wake = null,
      retryAt = 0,
      stopped = false,
      used = false,
      timer = null,
      reported = {},
      tucked = false,
      forRefusal = false,
      cureRound = 0;
    var EARLY_MS = 5 * 60 * 1000,
      WAIT_MS = 8000,
      NO_ANSWER_MS = 30000;
    var CLIP_MS = 10000,
      RETRY_MS = 1000;
    var SHARED = [
      'guides/language.json',
      'guides/board-colors.json',
      'guides/diagram-presets.json',
      'guides/glyph-choice.json',
    ];
    // A lesson file the bundle may lack without anything being wrong (ADR 0077): the standard notes (guides/<qid>.<lang>.notes.json), which a
    // lesson published before them has not. Absent = null, not reported: the player then grows its notes as it writes.
    var OPTIONAL = /^guides\/[0-9a-f]{24}\.(hi|en)\.(notes|timing)\.json$/;
    var perf =
      window.performance && typeof window.performance.now === 'function'
        ? window.performance
        : {
            now: function () {
              return Date.now();
            },
          };

    function has(o, k) {
      return Object.prototype.hasOwnProperty.call(o, k);
    }
    function copy(v) {
      return v == null ? null : JSON.parse(JSON.stringify(v));
    } // the player edits what it loads; the bundle stays as sent
    function clock() {
      return perf.now();
    }
    function report(kind, detail) {
      if (reported[kind + '|' + detail]) return;
      reported[kind + '|' + detail] = true;
      console.warn('GSData: ' + kind + ' ' + detail);
      hooks.onMissing(kind, detail);
    }
    function refreshAt() {
      return deadline - Math.min(EARLY_MS, life / 2);
    }
    function due() {
      return deadline > 0 && clock() >= refreshAt();
    }
    function mayAsk() {
      return !stopped && clock() >= retryAt;
    }
    function shown() {
      return !tucked && !(typeof document !== 'undefined' && document.hidden);
    }
    // null while backing off or stopped
    function askFresh() {
      if (waiting) return waiting;
      if (!mayAsk()) return null;
      waiting = new Promise(function (done) {
        var t = setTimeout(function () {
          waiting = wake = null;
          retryAt = clock() + NO_ANSWER_MS;
          plan();
          done();
        }, WAIT_MS);
        wake = function () {
          clearTimeout(t);
          waiting = wake = null;
          done();
        };
      });
      hooks.onNeedBundle('expiring');
      return waiting;
    }
    function plan() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (mode !== 'qis' || stopped || !deadline) return;
      var at = Math.max(refreshAt(), retryAt) - clock();
      timer = setTimeout(
        function () {
          timer = null;
          if (used && shown()) askFresh();
        },
        Math.max(0, at) + 50,
      );
    }
    function wakeUp() {
      if (mode === 'qis' && used && shown() && due()) askFresh();
    }
    function checkBundle(b) {
      if (
        !b ||
        typeof b.files !== 'object' ||
        !b.files ||
        typeof b.clips !== 'object' ||
        !b.clips ||
        !(+b.expiresAt > 0)
      )
        throw new Error('bundle needs {files, clips, expiresAt}');
    }
    function num(v) {
      return typeof v === 'number' && isFinite(v);
    }
    function leftOf(b) {
      if (num(b.expiresIn)) return b.expiresIn;
      if (num(b.serverNow)) return +b.expiresAt - b.serverNow;
      return +b.expiresAt - Date.now();
    }
    function after(ms) {
      return new Promise(function (r) {
        setTimeout(r, ms);
      });
    }
    function tagged(e, extra) {
      return Object.assign(e, extra);
    }
    function tryClip(path) {
      var ctl = typeof AbortController === 'function' ? new AbortController() : null,
        t;
      var got = fetch(GSData.url(path), ctl ? { signal: ctl.signal } : undefined).then(function (r) {
        if (!r.ok) throw tagged(new Error(path + ': ' + r.status), { status: r.status });
        return r.blob();
      });
      var late = new Promise(function (_, no) {
        t = setTimeout(function () {
          if (ctl) ctl.abort();
          no(tagged(new Error(path + ': timeout'), { timeout: true }));
        }, CLIP_MS);
      });
      return Promise.race([got, late]).then(
        function (v) {
          clearTimeout(t);
          return v;
        },
        function (e) {
          clearTimeout(t);
          throw e;
        },
      );
    }

    var GSData = {
      mode: function () {
        return mode;
      },
      // The address's query, where the player reads its switches; '' in qis mode
      search: function () {
        return mode === 'qis' ? '' : location.search;
      },
      // A storage name: as it is, or with the student's id in qis mode
      key: function (name) {
        return mode === 'qis' ? name + ':' + user : name;
      },
      setContent: function (c) {
        content = c && typeof c === 'object' && !Array.isArray(c) ? c : {};
      },
      shared: function (key) {
        var d = has(content, key) ? content[key] : null;
        if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
        var inner = d.content,
          own = inner && typeof inner === 'object' && !Array.isArray(inner) ? inner : d;
        return Object.keys(own).length ? copy(own) : null;
      },
      audio: function (key, lang) {
        var c = GSData.shared(key),
          base = c && typeof c.cdnBase === 'string' ? c.cdnBase.replace(/\/+$/, '') : '',
          m = c && c.manifests && c.manifests[lang],
          out = {};
        if (!/^https:\/\//.test(base) || !m || typeof m !== 'object') return out;
        Object.keys(m).forEach(function (text) {
          if (typeof m[text] === 'string') out[text] = base + '/' + m[text].replace(/^\/+/, '');
        });
        return out;
      },
      // qis mode, a path that isn't SHARED: a Promise of the bundle's copy (null when it is null or absent). Else null: the caller fetches.
      virtual: function (path) {
        if (mode !== 'qis' || SHARED.indexOf(path) >= 0 || !/^guides\//.test(path)) return null;
        if (!has(files, path) && !OPTIONAL.test(path)) report('missing', path);
        return Promise.resolve(has(files, path) ? copy(files[path]) : null);
      },
      // The address of a clip or the lesson's thumbnail. Also asks for fresh URLs when these are close to expiry, so a player that plays
      // without waiting (an <audio> on a URL) gets them in time.
      url: function (path) {
        if (mode !== 'qis') return path;
        used = true;
        if (due()) askFresh();
        if (has(clips, path)) return clips[path];
        if (/^assets\/audio\//.test(path)) report('missing', path);
        return rt.abs(path);
      },
      // null when clip URLs can be used now (always in normal mode, so a fetch starts exactly as before); else a Promise that resolves
      // once fresh ones have come, or after WAIT_MS
      fresh: function () {
        return mode === 'qis' && due() ? askFresh() : null;
      },
      refresh: function () {
        return mode === 'qis' ? askFresh() : null;
      },
      retry: function () {
        if (mode !== 'qis' || stopped) return null;
        retryAt = 0;
        return askFresh();
      },
      // qis mode: a 403 gets one refresh and one retry, a network error or timeout one retry; a rejection becomes the line's caption
      clip: function (path) {
        if (mode !== 'qis')
          return fetch(path).then(function (r) {
            if (!r.ok) throw new Error(path + ': ' + r.status);
            return r.blob();
          });
        var n;
        return (GSData.fresh() || Promise.resolve())
          .then(function () {
            n = round;
            return tryClip(path);
          })
          .catch(function (e) {
            if (e.status === 403) {
              if (round !== n) return tryClip(path);
              if (n === cureRound) throw e; // fresh URLs refused too: no refresh per clip
              var w = askFresh();
              if (!w) throw e;
              forRefusal = true;
              return w.then(function () {
                if (round === n) throw e;
                return tryClip(path);
              });
            }
            if (e.status) throw e;
            return after(RETRY_MS).then(function () {
              return tryClip(path);
            });
          })
          .catch(function (e) {
            report('clip', path);
            throw e;
          });
      },
      // The Quizrr page hides the QIS tab: to the player that is the browser tab hidden (it pauses, and resumes on return unless the
      // student had paused). Always false in normal mode.
      // The lesson's standard notes in qis mode (backend contract of 2026-11-25): a public CDN file, the same for every student and both
      // languages ({v, qid, sig, rec}), or null when the lesson has none. Kept with the files, so a later build's URL never replaces them.
      notesUrl: function () {
        return mode === 'qis' ? notes : null;
      },
      hidden: function () {
        return mode === 'qis' && tucked;
      },
      setHidden: function (on) {
        if (mode !== 'qis') throw new Error('GSData.setHidden outside qis mode');
        tucked = !!on;
        if (!tucked) wakeUp();
      },
      // js/qis-host.js only, once, before the player loads
      useQis: function (b, studentId, h) {
        if (mode === 'qis') throw new Error('GSData.useQis called twice');
        if (!studentId || !h || typeof h.onNeedBundle !== 'function' || typeof h.onMissing !== 'function')
          throw new Error('useQis needs a student id and both hooks');
        checkBundle(b);
        mode = 'qis';
        user = String(studentId);
        hooks = h;
        GSData.setBundle(b);
        if (typeof document !== 'undefined' && document.addEventListener) rt.on(document, 'visibilitychange', wakeUp);
        if (window.addEventListener)
          rt.on(window, 'online', function () {
            if (!stopped) retryAt = 0;
            wakeUp();
          });
      },
      // another lesson build keeps the files being played and takes only the new URLs
      setBundle: function (b) {
        if (mode !== 'qis') throw new Error('GSData.setBundle outside qis mode');
        checkBundle(b);
        if (!version || !b.version || b.version === version) {
          files = b.files;
          version = b.version || version;
          notes = typeof b.notesUrl === 'string' && /^https:\/\//.test(b.notesUrl) ? b.notesUrl : null;
        }
        clips = b.clips;
        life = Math.max(0, leftOf(b));
        deadline = clock() + life;
        round++;
        retryAt = 0;
        if (forRefusal) {
          cureRound = round;
          forRefusal = false;
        }
        plan();
        if (wake) wake();
      },
      refreshFailed: function (retryMs, final) {
        if (mode !== 'qis') throw new Error('GSData.refreshFailed outside qis mode');
        forRefusal = false;
        if (final) stopped = true;
        else retryAt = clock() + Math.max(0, +retryMs || 0);
        plan();
        if (wake) wake();
      },
    };
    rt.GSData = GSData;
  })();
}
