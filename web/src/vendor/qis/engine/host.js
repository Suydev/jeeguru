// Ported from the old iframe player (js/qis-host.js): the player code reads its globals from `rt` (../runtime.js).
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
  /* The player's end of the channel to QisPanel.jsx (../useQisTransport.js): messages from the Quizrr page arrive and leave here.
   *
   * Order: `ready` → the page answers `init` → GSData.useQis → only then the player loads, because it reads its storage names and switches
   * as it loads. A reload sends `ready` again and gets `init` again; nothing is kept between loads but the student's own storage.
   *
   * Messages are {qis: 1, type, ...}, over the MessageChannel port the runtime is given.
   */
  (function () {
    'use strict';
    // The platform's own address: what a question link in the notes, their PDF or a shared copy points to, wherever those are opened
    var SITE_URL = 'https://app.quizrr.in';
    var V = 1;
    var phase = 'waiting'; // waiting → loading → playing (or failed)
    var similarOn = false; // the page offers "attempt similar questions" for this question (init, then `context`)
    var lessonVersion = null; // the published version of the lesson this frame plays (a later bundle keeps its files: js/gs-data.js setBundle)

    function post(type, body) {
      rt.port.postMessage(Object.assign({ qis: V, type: type }, body || {}));
    }
    function fail(code, detail) {
      post('error', { code: code, detail: String(detail || '') });
    }
    // A record goes with its row's key (js/feedback.js: a rating qid|session, a flag qid|session|flagId); the page answers `feedbackSaved` and
    // the row is done. The page sends a flag (`kind: 'moment'`) to its own route (ADR 0077).
    function sendFeedback(rec) {
      if (!rec || !rec.qid || !rec.session) return;
      if (rec.kind === 'moment' && !rec.flagId) return;
      post('feedback', {
        record: rec,
        key: rec.qid + '|' + rec.session + (rec.kind === 'moment' ? '|' + rec.flagId : ''),
      });
    }
    function feedbackDone(key) {
      if (rt.GSLoad && rt.GSLoad.feedback)
        rt.GSLoad.feedback().then(
          function (F) {
            if (F && F.markSent) F.markSent(key);
          },
          function () {},
        );
    }
    function theme(dark) {
      rt.html.classList.toggle('dark', !!dark);
    }
    function byId(test, qid) {
      return (
        test.filter(function (q) {
          return q.id === qid;
        })[0] || null
      );
    }
    // Next is always this test (pack and test null: the page's own); a notebook page names its own, so one from another test still finds its question
    function openQuestion(qid, tab, rec, from) {
      post('openQuestion', {
        questionId: qid,
        tab: tab,
        packId: rec ? rec.packId || null : null,
        testId: rec ? rec.testId || null : null,
        from: from || null,
      });
    }

    // The lesson index the player reads (guides/index.json) is the page's `available` list: every published lesson has both languages
    // (tools/qis_publish.py refuses one without). It is added to each bundle the page sends, since the backend's bundle is one lesson's.
    var index = null;
    function withIndex(b) {
      if (!b || !b.files) return b;
      var files = Object.assign({}, b.files);
      files['guides/index.json'] = index;
      return Object.assign({}, b, { files: files });
    }

    // `size`: the card's height. `fullscreen`: the lesson or notebook is open and the page lays the frame over the window; `over` says
    // which, since only the lesson's backdrop is blurred and the page has to draw that blur.
    var sentHeight = -1,
      sentFull = null;
    // The card's height in the frame's own pixels: its layout height, which a transform does not change. getBoundingClientRect() is the
    // drawn height, so while the page scales the frame (a phone's lesson, place.scale) it was the scaled one, and a card that changed then
    // (its words on closing: Resume, step k of n) left the page's slot that much short once the frame was inline again (2026-11-27).
    function layoutHeight(el) {
      var h = parseFloat(window.getComputedStyle(el).height);
      if (!(h >= 0)) h = el.offsetHeight || 0;
      return Math.ceil(h - 0.01);
    }
    function sendLayout() {
      var root = rt.root;
      var full = rt.body.querySelector(':scope > .nb-modal')
        ? 'notebook'
        : rt.html.classList.contains('l5-on')
          ? 'lesson'
          : '';
      var height = root ? layoutHeight(root) : 0;
      if (full !== sentFull) {
        sentFull = full;
        rt.html.classList.toggle('qis-over', !!full);
        post('fullscreen', { on: !!full, over: full || null });
      }
      if (height !== sentHeight) {
        sentHeight = height;
        post('size', { height: height });
      }
    }
    // The frame is as wide as the window so the @media rules match our own page; `place` is where the page's slot is, and the card goes there.
    var place = null;
    // A phone's frame is scaled by the page (`place.scale`, owner 2026-11-20): --l5-k is frame pixels per real pixel, for what must keep a
    // phone's own size (the full-screen button, the "turn it sideways" hint). The full-screen button asks the page (`fullscreen` {request}).
    // caps: what the page can deliver (init `caps`, ADR 0077); a player feature that needs one is not offered without it, so a page older
    // than this player shows none of it. version: the published version of the lesson in this frame (the bundle's), for a flag's record.
    // layout: the page's place.mode ('inline', 'overlay', 'scaled', 'window'; ADR 0077), null from a page that does not send it (it scales a phone)
    rt.QisHost = {
      scale: 1,
      caps: [],
      layout: null,
      fullscreen: function (on) {
        post('fullscreen', { request: !!on });
      },
      version: function () {
        return lessonVersion;
      },
    };
    function applyScale() {
      var mode = place && /^(inline|overlay|scaled|window)$/.test(place.mode || '') ? place.mode : null;
      if (mode !== rt.QisHost.layout) {
        rt.QisHost.layout = mode;
        window.dispatchEvent(new Event('gs-layout'));
      }
      var k = place && +place.scale > 0 ? +place.scale : 1;
      rt.QisHost.scale = k;
      rt.html.style.setProperty('--l5-k', String(1 / k));
    }
    function applyPlace() {
      applyScale();
      var root = rt.root;
      if (!root || !place) return;
      root.style.marginLeft = (+place.left || 0) + 'px';
      root.style.marginTop = (+place.top || 0) + 'px';
      root.style.width = +place.width > 0 ? +place.width + 'px' : '';
    }
    function watchLayout() {
      var root = rt.root;
      if (window.ResizeObserver && root) new ResizeObserver(sendLayout).observe(root);
      new MutationObserver(sendLayout).observe(rt.html, { attributes: true, attributeFilter: ['class'] });
      new MutationObserver(sendLayout).observe(rt.body, { childList: true });
      sendLayout();
    }

    // The notebook's links to the page: numbers and exam from the test, the link to a question and what opening it does
    function notebookFor(NB, test, c) {
      NB.numberOf = function (qid) {
        var x = byId(test, qid);
        return x ? x.n : 0;
      };
      NB.sectionOf = function (qid) {
        var x = byId(test, qid);
        return (x && x.section) || '';
      };
      NB.examOf = function (qid) {
        return byId(test, qid) ? c.exam || '' : '';
      };
      // always the platform's own address, never the one this page was opened on (staging, localhost, a proxy or a copy of the site): the
      // link drawn in the notes, in their PDF and in a shared copy has to bring the student back to the question here
      NB.link = function (qid) {
        return SITE_URL + '/' + c.packId + '/' + c.testId + '/solutions?questionId=' + encodeURIComponent(qid);
      };
      NB.onOpenQuestion = function (qid, rec) {
        openQuestion(qid, 'text', rec);
      };
    }

    function start(m) {
      var q = m.question,
        test = m.test || [],
        c = m.context;
      if (!q || !q.id || !m.user || !m.user.id || !c || !c.packId || !c.testId || !Array.isArray(m.available))
        return fail('init', 'question, available, user.id and context {packId, testId} are required');
      index = {};
      m.available.forEach(function (id) {
        index[id] = ['hi', 'en'];
      });
      lessonVersion = (m.bundle && m.bundle.version) || null;
      similarOn = !!m.similar;
      rt.QisHost.entry = m.entry || null;
      if (m.analytics && m.analytics.clarity)
        startClarity(m.analytics.clarity, {
          qis_question: q.id,
          qis_pack: c.packId,
          qis_test: c.testId,
          qis_lesson_version: lessonVersion,
          qis_player: rt.version,
        });
      rt.QisHost.caps = Array.isArray(m.caps)
        ? m.caps.filter(function (c) {
            return typeof c === 'string';
          })
        : [];
      rt.GSData.setContent(m.content);
      try {
        rt.GSData.useQis(withIndex(m.bundle), m.user.id, {
          onNeedBundle: function (reason) {
            post('needBundle', { reason: reason });
          },
          onMissing: function (kind, path) {
            fail(kind, path);
          },
        });
      } catch (e) {
        return fail('init', e.message);
      }
      phase = 'loading';
      theme(m.theme === 'dark');
      if (m.place) {
        place = m.place;
        applyPlace();
      }
      rt.GSLoad.start();
      // The card is drawn at mount, so its words must be in first (else Start has no label).
      Promise.all([rt.GSLoad.player(), rt.GSLoad.language()]).then(
        function (r) {
          if (rt.dead) return;
          if (r[1]) rt.LessonCore.setLanguage(r[1]);
          var NB = rt.Notebook;
          notebookFor(NB, test, c);
          rt.on(window, 'guided:feedback', function (e) {
            sendFeedback(e.detail);
          });
          var here = byId(test, q.id);
          rt.Lesson5.mount(rt.root, q, {
            attemptKind: rt.LessonCore.attemptState(q),
            tourDone: !!m.user.tourDone,
            onTourDone: function () {
              post('tourDone');
            },
            stats: m.stats || null,
            test: test,
            onNext: function (qid) {
              openQuestion(qid, 'qis', null, 'next');
            },
            onSimilar: function () {
              post('similar', { questionId: q.id });
            },
            canSimilar: function () {
              return similarOn;
            },
            noteExtra: {
              packId: c.packId,
              testId: c.testId,
              n: here ? here.n : 0,
              section: (here && here.section) || '',
              exam: c.exam || '',
            },
          });
          phase = 'playing';
          watchLayout();
          // ratings the backend never stored (closed tab, offline, an error): sent again
          if (rt.GSLoad.feedback)
            rt.GSLoad.feedback().then(
              function (F) {
                if (F && F.unsent)
                  F.unsent().then(function (rows) {
                    rows.forEach(function (r) {
                      sendFeedback(r.rec);
                    });
                  });
              },
              function () {},
            );
        },
        function (e) {
          phase = 'failed';
          fail('player', e && e.message);
        },
      ); // the page offers Retry: it reloads this frame
    }

    rt.port.onmessage = function (e) {
      var m = e.data;
      if (!m || m.qis !== V) return;
      if (m.type === 'init') return phase !== 'waiting' ? fail('init', 'init after start') : start(m);
      if (m.type === 'theme') return theme(m.dark);
      if (m.type === 'context') {
        if ('similar' in m) similarOn = !!m.similar;
        return;
      }
      if (m.type === 'feedbackSaved') {
        if (m.key) feedbackDone(m.key);
        return;
      }
      if (m.type === 'place') {
        place = m;
        applyPlace();
        return;
      }
      if (m.type === 'fullscreenState') {
        window.dispatchEvent(new CustomEvent('gs-fullscreen', { detail: { on: !!m.on, supported: m.supported } }));
        return;
      }
      if (phase !== 'playing' && phase !== 'loading') return;
      if (m.type === 'bundle') {
        try {
          rt.GSData.setBundle(withIndex(m.bundle));
        } catch (x) {
          fail('bundle', x.message);
        }
        return;
      }
      if (m.type === 'content') {
        rt.GSData.setContent(m.content);
        if (rt.Notebook && rt.Notebook.contentChanged) rt.Notebook.contentChanged();
        return;
      }
      if (m.type === 'bundleFailed') {
        rt.GSData.refreshFailed(m.retryMs, !!m.final);
        return;
      }
      if (m.type === 'pause' || m.type === 'resume') {
        // the tab hidden or shown again: the player's own hidden-tab rule (lesson5.js _vis)
        rt.GSData.setHidden(m.type === 'pause');
        rt.visibilityChanged();
        return;
      }
    };

    // ---------- Microsoft Clarity (owner 2026-11-22: "everything recorded") ----------
    // The page records with Clarity, but its tag does not reliably see inside this frame (Microsoft: it records first-party iframes' clicks,
    // never says it replays their content). So the frame loads the same project itself, named by the page (`init.analytics.clarity`: the id
    // lives in the page's code, never here), tags the recording with the lesson, and marks what the student does (lesson5.js track, the
    // feedback records) as Clarity events. No id from the page = no Clarity in the frame (our own site, an older page).
    var clarityOn = false;
    function clarity() {
      if (clarityOn && typeof window.clarity === 'function') {
        try {
          window.clarity.apply(window, arguments);
        } catch (e) {
          /* analytics never breaks a lesson */
        }
      }
    }
    function startClarity(id, tags) {
      if (clarityOn || !/^[a-z0-9]{6,16}$/.test(String(id || ''))) return;
      clarityOn = true;
      window.clarity =
        window.clarity ||
        function () {
          (window.clarity.q = window.clarity.q || []).push(arguments);
        };
      if (!document.querySelector('script[src^="https://www.clarity.ms/tag/"]')) {
        var t = document.createElement('script');
        t.async = true;
        t.src = 'https://www.clarity.ms/tag/' + id;
        document.head.appendChild(t);
      }
      Object.keys(tags).forEach(function (k) {
        if (tags[k] != null) clarity('set', k, String(tags[k]));
      });
    }
    rt.on(window, 'gs-track', function (e) {
      var d = e.detail || {},
        tags = d.tags || {};
      if (!/^qis_[a-z_]+$/.test(String(d.name || ''))) return;
      Object.keys(tags).forEach(function (k) {
        clarity('set', 'qis_' + k, String(tags[k]));
      });
      clarity('event', d.name);
    });
    rt.on(window, 'guided:feedback', function (e) {
      var r = e.detail || {};
      if (r.kind === 'moment') {
        clarity('set', 'qis_flag_reasons', (r.reasons || []).join(','));
        clarity('event', 'qis_moment_flag');
      } else {
        clarity('set', 'qis_rating', String(r.rating || ''));
        clarity('event', r.askedAfter === 'close' ? 'qis_rating_close' : 'qis_rating_end');
      }
    });

    // A text box in the frame has the focus (the feedback sheets' boxes): the page holds its scale while the keyboard is up (ADR 0077, owner
    // 2026-11-22), so the lesson never shrinks under the student's typing. `typing` {on}; one per change.
    var typing = false;
    function typingNow() {
      var a = document.activeElement,
        on =
          !!a &&
          rt.frame.contains(a) &&
          (a.tagName === 'TEXTAREA' ||
            (a.tagName === 'INPUT' && /^(text|search|email|number|tel|url)?$/.test(a.type || '')));
      if (on !== typing) {
        typing = on;
        post('typing', { on: on });
      }
    }
    rt.on(document, 'focusin', typingNow);
    rt.on(document, 'focusout', function () {
      setTimeout(typingNow, 0);
    }); // after the focus has landed elsewhere (or nowhere)

    post('ready');
  })();
}
