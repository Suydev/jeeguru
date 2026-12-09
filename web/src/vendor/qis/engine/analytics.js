/* eslint-disable */
export default function (rt) {
  var setTimeout = rt.setTimeout,
    clearTimeout = rt.clearTimeout,
    setInterval = rt.setInterval,
    clearInterval = rt.clearInterval;
  var LANGUAGES = { hi: 'Hinglish', en: 'English' };
  var PAUSE_MIN_S = 5,
    GROUP_MS = 1000,
    SAMPLE_MS = 2000,
    LINE_CHARS = 60;
  var COUNTS = ['seekBack', 'seekForward', 'sayAgain', 'explainFromHere', 'skip', 'pause', 'stuck', 'speed'];

  function round(n, d) {
    var k = Math.pow(10, d == null ? 1 : d);
    return Math.round((+n || 0) * k) / k;
  }
  function languageName(code) {
    return LANGUAGES[code] || String(code || '');
  }
  function letter(i) {
    return String.fromCharCode(65 + (i | 0));
  }
  function lineText(it) {
    var t = it && (typeof it.board === 'string' ? it.board : typeof it.say === 'string' ? it.say : '');
    return String(t || '')
      .replace(/\$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, LINE_CHARS);
  }

  function create(L) {
    var s = null,
      pre = null,
      group = null,
      groupTimer = null,
      sampleTimer = null,
      remembered = false;

    function route() {
      return L.route || L.routeList()[0];
    }
    function method() {
      var r = route(),
        list = L.routeList();
      if (!r || !r.way) return 'Standard Approach';
      return list.length > 2 ? 'Alternate Solution ' + list.indexOf(r) : 'Alternate Solution';
    }

    function at(t) {
      var r = route(),
        tl = L.timeline(r),
        items = tl.items,
        i = 0,
        k;
      for (k = items.length - 1; k >= 0; k--)
        if (t >= items[k].t0 - 1) {
          i = k;
          break;
        }
      var seg = tl.segs[L.segAt(t, tl)] || { k: 0, title: '' };
      return {
        t: t / 1000,
        pct: Math.max(0, Math.min(100, Math.round((100 * t) / (tl.total || 1)))),
        step: seg.k + 1,
        stepName: seg.title || '',
        item: i,
        line: i + 1,
        lineText: lineText(r.items[i]),
        total: tl.total,
        segs: tl.segs.length,
      };
    }

    function newId() {
      return 's-' + Math.random().toString(36).slice(2, 10) + performance.now().toString(36).replace('.', '');
    }

    function position(t, live) {
      var p = at(t);
      return {
        'Lesson Position': round(p.t),
        'Position %': p.pct,
        'Step Index': p.step,
        'Step Name': p.stepName,
        'Line Index': p.line,
        'Line Text': p.lineText,
        'Seconds Since Open': live === false ? 0 : Math.round((performance.now() - s.openedAt) / 1000),
        'Playback Speed': L.clock.speed,
      };
    }

    function begin(entry) {
      var now = performance.now();
      s = {
        id: pre ? pre.id : newId(),
        openedAt: now,
        entry: (rt.QisHost && rt.QisHost.entry) || entry || 'Start Card',
        initialLanguage: pre ? pre.lang0 : L.lang,
        languageChanges: pre ? pre.changes : 0,
        furthest: 0,
        last: 0,
        lastStep: 0,
        lastStepName: '',
        watched: 0,
        sampledAt: now,
        counts: {},
        asks: {},
        opens: {},
        backs: {},
        viewed: {},
        pause: null,
        closed: false,
      };
      pre = null;
      COUNTS.forEach(function (k) {
        s.counts[k] = 0;
      });
      clearInterval(sampleTimer);
      sampleTimer = setInterval(sample, SAMPLE_MS);
    }

    function ensure(quiet) {
      if (!L.board || !L.timeline) return null;
      if (s && !s.closed) return s;
      if (L.modal.hidden) return null;
      var again = !!s;
      begin(s && s.entry);
      if (again && !quiet) sendViewed(true);
      return s;
    }

    function sample() {
      if (!s || s.closed || !L.board) return;
      var now = performance.now();
      if (L.mode === 'talking' && !document.hidden) s.watched += (now - s.sampledAt) / 1000;
      s.sampledAt = now;
      var p = at(L.tNow());
      s.last = p.pct;
      s.lastStep = p.step;
      s.lastStepName = p.stepName;
      if (p.pct > s.furthest) s.furthest = p.pct;
    }

    function emit(name, props, id) {
      try {
        if (!rt.onEvent) return;
        rt.onEvent(
          name,
          Object.assign(
            {
              'Session Id': id || s.id,
              Method: method(),
              Language: languageName(L.lang),
            },
            props,
          ),
        );
      } catch (e) {}
    }

    function safe(fn) {
      return function () {
        try {
          return fn.apply(null, arguments);
        } catch (e) {}
      };
    }

    var A = {};

    A.opened = safe(function (how) {
      if (s && !s.closed) return;
      begin(typeof how === 'number' ? 'Start Card Alternate' : 'Start Card');
    });

    A.picked = function (all) {
      remembered = !!all;
    };

    A.viewed = safe(function (resumed) {
      if (!ensure(true)) return;
      if (!resumed && s.viewed[route().id]) return;
      sendViewed(resumed);
    });

    function sendViewed(resumed) {
      s.viewed[route().id] = true;
      var p = at(resumed ? L.tNow() : 0);
      emit('QIS Viewed', {
        'Entry Point': s.entry,
        Resumed: resumed ? 'Yes' : 'No',
        'Start Position %': resumed ? p.pct : 0,
        'Alternate Offered': L.routeList().length > 1 ? 'Yes' : 'No',
        'Remembered Choice': remembered ? 'Yes' : 'No',
        'Total Steps': p.segs,
        'Lesson Duration': Math.round(p.total / 1000),
      });
    }

    A.language = safe(function (previous) {
      if (!L.board || !L.timeline) return;
      var live = !!ensure(true);
      if (live) s.languageChanges++;
      else {
        pre = pre || { id: newId(), lang0: previous, changes: 0 };
        pre.changes++;
      }
      emit(
        'QIS Language Changed',
        Object.assign(position(L.tNow(), live), {
          'Previous Language': languageName(previous),
          'Changed At': L._choose ? 'Chooser' : live ? 'Mid Lesson' : 'Start Card',
        }),
        live ? s.id : pre.id,
      );
    });

    A.speed = safe(function (next) {
      if (!ensure()) return;
      var previous = L._ff ? L._ff.speed : L.clock.speed;
      if (previous === next) return;
      s.counts.speed++;
      emit(
        'QIS Speed Changed',
        Object.assign(position(L.tNow()), { 'Playback Speed': next, 'Previous Speed': previous }),
      );
    });

    A.stuck = safe(function (side, source) {
      if (!ensure() || !side) return;
      s.counts.stuck++;
      s.opens[side.id] = (s.opens[side.id] || 0) + 1;
      emit(
        'QIS Stuck Step Clicked',
        Object.assign(position(L.tNow()), {
          'Help Step Id': String(side.id),
          'Help Step Name': L.sideLabel(side),
          Source: source,
          'Open Count For Step': s.opens[side.id],
        }),
      );
    });

    function back(action, from, to) {
      var f = at(from),
        t = at(to),
        line = t.line;
      s.backs[line] = (s.backs[line] || 0) + 1;
      emit(
        'QIS Back Line Clicked',
        Object.assign(position(to), {
          Action: action,
          'From Position': round(from / 1000),
          'Seconds Back': round(Math.max(0, from - to) / 1000),
          'Lines Back': Math.max(0, f.line - t.line),
          'Repeat Count For Line': s.backs[line],
        }),
      );
    }

    A.sayAgain = safe(function (row) {
      if (!ensure() || !row) return;
      s.counts.sayAgain++;
      var from = L.tNow(),
        item = L.timeline(route()).items[row.idx];
      back('Say Again', from, item ? item.t0 : from);
    });

    A.explainFromHere = safe(function (row) {
      if (!ensure() || !row) return;
      s.counts.explainFromHere++;
      var from = L.tNow(),
        item = L.timeline(route()).items[row.idx];
      back('Explain From Here', from, item ? item.t0 : from);
    });

    function skipped(what, from, to) {
      var f = at(from),
        t = at(to);
      emit(
        'QIS Skipped',
        Object.assign(position(to), {
          What: what,
          'From Position': round(from / 1000),
          'To Position': round(to / 1000),
          'Seconds Skipped': round(Math.max(0, to - from) / 1000),
          'Lines Skipped': Math.max(0, t.line - f.line),
        }),
      );
    }

    A.skipReading = safe(function (toIdx) {
      if (!ensure()) return;
      s.counts.skip++;
      var from = L.tNow(),
        item = L.timeline(route()).items[toIdx];
      skipped('Skip Reading', from, item ? item.t0 : from);
    });

    A.helpSkipped = safe(function () {
      if (!ensure()) return;
      s.counts.skip++;
      var now = L.tNow();
      skipped('Help Card Skipped', now, now);
    });

    function flushGroup() {
      var g = group;
      group = null;
      groupTimer = null;
      if (!g || !s || s.closed) return;
      try {
        if (g.to < g.from) {
          s.counts.seekBack++;
          back('Seek Back', g.from, g.to);
        } else if (g.to > g.from) {
          s.counts.seekForward++;
          skipped('Jump Forward', g.from, g.to);
        }
      } catch (e) {}
    }

    A.seeked = safe(function (from, to) {
      if (!ensure()) return;
      if (!group) group = { from: from, to: to };
      group.to = to;
      clearTimeout(groupTimer);
      groupTimer = setTimeout(flushGroup, GROUP_MS);
    });

    A.pauseStart = safe(function () {
      if (!ensure() || L._autoPaused || s.pause) return;
      s.counts.pause++;
      s.pause = { at: performance.now(), t: L.tNow() };
    });

    A.pauseEnd = safe(function (by) {
      if (!s || !s.pause) return;
      var p = s.pause,
        seconds = (performance.now() - p.at) / 1000;
      s.pause = null;
      if (seconds < PAUSE_MIN_S) return;
      emit('QIS Paused', Object.assign(position(p.t), { 'Pause Duration': round(seconds), 'Ended By': by }));
    });

    A.askStart = safe(function (it) {
      if (!ensure()) return;
      if (!s.asks[it.id])
        s.asks[it.id] = {
          id: it.id,
          options: it.choices.length,
          at: performance.now(),
          picks: [],
          results: [],
          times: [],
          hints: 0,
          mode: '',
          emitted: false,
        };
    });

    A.hint = safe(function (it) {
      var a = s && s.asks[it.id];
      if (a && !a.emitted) a.hints++;
    });

    A.pick = safe(function (it, pick, tap) {
      var a = s && s.asks[it.id];
      if (!a || a.emitted || !(pick >= 0)) return;
      var ok = pick === it.answer;
      if (!a.mode) a.mode = tap && tap.on ? 'Board Tap' : 'Buttons';
      a.picks.push(letter(pick));
      a.results.push(ok ? 'Correct' : 'Incorrect');
      a.times.push(round((performance.now() - a.at) / 1000));
      if (ok) sendAsk(a, 'Correct');
    });

    function sendAsk(a, status) {
      if (a.emitted) return;
      a.emitted = true;
      emit(
        'QIS Tap Qs Answered',
        Object.assign(position(L.tNow()), {
          'Ask Id': String(a.id),
          Options: a.options,
          Attempts: a.picks.length,
          'Picked Options': a.picks.join(','),
          'Pick Results': a.results.join(','),
          'Pick Times': a.times.join(','),
          'First Attempt Result': a.results[0] || '',
          'Evaluation Status': status,
          'Hints Used': a.hints,
          'Time To Resolve': status === 'Correct' ? a.times[a.times.length - 1] : 0,
          'Input Mode': a.mode,
        }),
      );
    }

    A.closed = safe(function (via) {
      if (!s || s.closed) return;
      A.pauseEnd('Close');
      flushGroup();
      sample();
      var asks = Object.keys(s.asks).map(function (k) {
          return s.asks[k];
        }),
        unanswered = [];
      asks.forEach(function (a) {
        if (!a.emitted) {
          unanswered.push(a.id);
          sendAsk(a, 'Unanswered');
        }
      });
      var tl = L.timeline(route()),
        c = s.counts,
        wrong = 0,
        first = 0;
      asks.forEach(function (a) {
        if (a.results[0] === 'Correct') first++;
        a.results.forEach(function (r) {
          if (r === 'Incorrect') wrong++;
        });
      });
      emit('QIS Closed', {
        'Reached End': L.anyDone() ? 'Yes' : 'No',
        'Closed Via': via,
        'Total Steps': tl.segs.length,
        'Lesson Duration': Math.round(tl.total / 1000),
        'Furthest Position %': s.furthest,
        'Last Position %': s.last,
        'Last Step Index': s.lastStep,
        'Last Step Name': s.lastStepName,
        'Seconds Watched': Math.round(s.watched),
        'Language Initial': languageName(s.initialLanguage),
        'Language Change Count': s.languageChanges,
        'Seek Back': c.seekBack,
        'Seek Forward': c.seekForward,
        'Say Again': c.sayAgain,
        'Explain From Here': c.explainFromHere,
        Skip: c.skip,
        Pause: c.pause,
        'Stuck Clicks': c.stuck,
        'Speed Change': c.speed,
        'Tap Qs Asked': asks.length,
        'Tap Qs First Try Correct': first,
        'Wrong Picks Total': wrong,
        'Unanswered Tap Qs': unanswered.join(','),
      });
      s.closed = true;
      clearInterval(sampleTimer);
    });

    // A hidden tab is NOT a closed lesson (Suyash's rule, 2026-12-09): the walk plays on while the
    // student is in another tab or app, so the session must not be closed — or its summary sent —
    // when the tab merely hides. A real pagehide (the page itself going away) still closes it.
    rt.on(window, 'pagehide', function () {
      A.closed('Tab Closed');
    });

    return A;
  }

  rt.QisAnalytics = { create: create };
}
