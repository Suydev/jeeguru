// Ported from the old iframe player (js/feedback.js); its UI is React (../ui).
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
  /* Lesson feedback (window.Feedback, ADR 0058, 0077). Frontend only: no network. Loaded when a lesson opens (lesson5.js P.flagsReady), at its end, or on its close (GSLoad.feedback).
   *
   * The END CARD (the one that asks "How sure are you now?") carries a quiet text button ("Rate this lesson"; "Rated" once rated, which still
   * opens it). Nothing pops up by itself. The button opens a modal (a bottom sheet on a phone), owner 2026-11-16: stars, the feedback box,
   * Cancel and Submit (waits for a star) → "Thank you!". Only Submit saves. `cleared` comes from the end card's own answer (Got it = yes,
   * Mostly = partly, Still unsure = no), never asked here.
   * The modal: focus moves in and is trapped, Esc / × / a click outside close it, the lesson behind is inert, the focus returns to the button.
   * When the button shows: guides/feedback.json `on`; never under navigator.webdriver (the evals) unless `?feedback=1`; `?feedback=0` hides it;
   * `?feedback=1` also opens the modal by itself at the end (previews). Each record: IndexedDB `gs-feedback` (localStorage `gs-fb-queue` if that
   * fails), and a `guided:feedback` CustomEvent on window (docs/reference/feedback-event.md). Words: guides/language.json `feedback` (English).
   *
   * ADR 0077 (owner 2026-11-22, docs/architecture/qis-feedback-ways-design.md):
   * - On close (atClose, from lesson5.js P.requestClose): the same sheet once per play, after its first step began, if this play is not rated;
   *   its Cancel reads Skip, and the lesson closes when it does. The record says askedAfter 'close', reachedEnd, and where (closedAt).
   * - "Feedback on this step" (moment): a sheet of reason chips (guides/feedback.json moment.reasons, several allowed) and an optional box. A flag
   *   is its own record, kind 'moment', anchored to the step (lesson5.js P.anchor), final once sent; its row key is qid|session|flagId.
   * - In qis mode each needs the page's cap (js/qis-host.js QisHost.caps: closeFeedback, momentFeedback); our own site has no page to ask.
   */
  (function () {
    'use strict';
    // Storage names and the address's switches through js/gs-data.js when it is loaded (ADR 0075: the student's id in qis mode); without it,
    // exactly as before.
    var GD = rt.GSData || null;
    function skey(k) {
      return GD ? GD.key(k) : k;
    }
    function qsearch() {
      return GD ? GD.search() : location.search;
    }
    var QKEY = skey('gs-fb-queue'),
      DBNAME = skey('gs-feedback'),
      STORE = 'records';
    var FLAG = (function () {
      try {
        return new URLSearchParams(qsearch()).get('feedback');
      } catch (e) {
        return null;
      }
    })();

    function LCx() {
      return rt.LessonCore || null;
    }
    function can(cap) {
      var H = rt.QisHost;
      return !H || !Array.isArray(H.caps) || H.caps.indexOf(cap) >= 0;
    }
    function sid() {
      return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }
    function words() {
      var L = LCx() && LCx().language && LCx().language();
      return (L && L.feedback) || {};
    }
    function W(k, vals) {
      var s = words()[k];
      s = s == null ? '' : s;
      return LCx() && LCx().fill && typeof s === 'string' ? LCx().fill(s, vals) : s;
    }
    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
      });
    }
    function el(tag, cls, html) {
      var n = document.createElement(tag);
      if (cls) n.className = cls;
      if (html != null) n.innerHTML = html;
      return n;
    }
    function calm() {
      return !!(rt.matchMedia && rt.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    var policyP = null;
    function policy() {
      if (!policyP)
        policyP = Promise.resolve(GD ? GD.shared('feedback-policy') : null).then(function (d) {
          if (!d) policyP = null;
          return d;
        });
      return policyP;
    }
    // Is the button offered at this end? {on, why}
    function decide(pol, flag) {
      if (flag === '0') return { on: false, why: 'flag' };
      if (flag === '1') return { on: true, why: 'flag' };
      if (!pol || pol.on === false) return { on: false, why: 'off' };
      if (navigator.webdriver && !pol.automation) return { on: false, why: 'automation' };
      return { on: true, why: 'policy' };
    }

    // ---------- the queue: IndexedDB, else localStorage; one record per lesson play ----------
    var dbP = null;
    function db() {
      if (dbP) return dbP;
      dbP = new Promise(function (ok, no) {
        if (!window.indexedDB) return no(new Error('no IndexedDB'));
        var r = indexedDB.open(DBNAME, 1);
        r.onupgradeneeded = function () {
          r.result.createObjectStore(STORE, { keyPath: 'key' });
        };
        r.onsuccess = function () {
          var d = r.result;
          rt.onDestroy(function () {
            dbP = null;
            d.close();
          });
          d.onversionchange = function () {
            d.close();
            dbP = null;
          };
          ok(d);
        };
        r.onerror = function () {
          no(r.error);
        };
      }).catch(function (e) {
        dbP = null;
        throw e;
      });
      return dbP;
    }
    function lsQueue() {
      try {
        return JSON.parse(localStorage.getItem(QKEY)) || [];
      } catch (e) {
        return [];
      }
    }
    function put(key, rec) {
      var row = { key: key, sent: false, rec: rec };
      return db()
        .then(function (d) {
          return new Promise(function (ok, no) {
            var t = d.transaction(STORE, 'readwrite');
            t.objectStore(STORE).put(row);
            t.oncomplete = ok;
            t.onerror = function () {
              no(t.error);
            };
          });
        })
        .catch(function () {
          var q = lsQueue().filter(function (r) {
            return r.key !== key;
          });
          q.push(row);
          try {
            localStorage.setItem(QKEY, JSON.stringify(q));
          } catch (e) {}
        });
    }
    // Every kept row ({key, sent, rec}): for the backend's sender later, and for tests
    function queue() {
      var mine = lsQueue();
      return db()
        .then(function (d) {
          return new Promise(function (ok) {
            var r = d.transaction(STORE).objectStore(STORE).getAll();
            r.onsuccess = function () {
              ok(r.result.concat(mine));
            };
            r.onerror = function () {
              ok(mine);
            };
          });
        })
        .catch(function () {
          return mine;
        });
    }
    // qis mode: the page says a record is stored (or refused for good, `dropped`): its row is done, and not sent again
    function markSent(key) {
      var inLs = function () {
        var q = lsQueue(),
          hit = false;
        q.forEach(function (r) {
          if (r.key === key) {
            r.sent = true;
            hit = true;
          }
        });
        if (hit)
          try {
            localStorage.setItem(QKEY, JSON.stringify(q));
          } catch (e) {}
      };
      return db()
        .then(function (d) {
          return new Promise(function (ok) {
            var t = d.transaction(STORE, 'readwrite'),
              st = t.objectStore(STORE),
              g = st.get(key);
            g.onsuccess = function () {
              if (g.result && !g.result.sent) {
                g.result.sent = true;
                st.put(g.result);
              }
            };
            t.oncomplete = ok;
            t.onerror = ok;
          });
        })
        .catch(function () {})
        .then(inLs);
    }
    // The rows the backend has not stored yet ({key, rec}): sent again when the player loads
    function unsent() {
      return queue().then(function (rows) {
        return rows.filter(function (r) {
          return r && !r.sent && r.rec;
        });
      });
    }
    // A small stable fingerprint of the lesson as played (FNV-1a over its JSON): which version was rated. Not a security hash.
    function lessonHash(p) {
      try {
        var s = JSON.stringify([p.lesson, p.extra]),
          x = 0x811c9dc5;
        for (var i = 0; i < s.length; i++) {
          x ^= s.charCodeAt(i);
          x = (x + ((x << 1) + (x << 4) + (x << 7) + (x << 8) + (x << 24))) >>> 0;
        }
        return ('0000000' + x.toString(16)).slice(-8);
      } catch (e) {
        return null;
      }
    }

    // Did this lesson have recorded clips?
    function voiced(p) {
      var clips = p.clips || {};
      return ((p.lesson && p.lesson.scenes) || []).some(function (sc) {
        return (sc.items || []).some(function (it) {
          return typeof it.say === 'string' && clips[it.say];
        });
      });
    }

    // ---------- one lesson play's feedback (lives on the player while the end stands: p._fb) ----------
    function Play(p, pol) {
      this.p = p;
      this.pol = pol;
      this.session = p._fbSession || sid(); // the play's own id (lesson5.js P.reset), shared with its flags
      this.key = p.q.id + '|' + this.session;
      this.t0 = p._fbT0 || Date.now();
      this.endAt = Date.now();
      this.rec = null;
      this.rating = 0;
      this.cleared = null;
      this.note = '';
      this.asked = null;
      this.askedAfter = 'end';
      this.reachedEnd = false;
      this.closedAt = null; // asked on close yet (once per play), and how this sheet came
      this.voiced = voiced(p);
    }
    var F_ = Play.prototype;
    F_.record = function () {
      var p = this.p,
        r = p.route || null;
      var rec = {
        v: 1,
        qid: p.q.id,
        session: this.session,
        lang: p.lang || null,
        lessonVersion: lessonHash(p),
        mode: (r && r.way && (r.way.id || r.id)) || this.pol.fullMode || 'full solution',
        rating: this.rating,
        cleared: this.cleared,
        device:
          (p.narrow && p.narrow()) || p.scaledPhone || (p.ui && p.ui.dataset.layout === 'phone') ? 'phone' : 'laptop', // a scaled phone (laptop layout) is still a phone
        msSpent: Math.max(0, Math.round(this.endAt - this.t0)),
        voiced: this.voiced,
        askedAfter: this.askedAfter,
        at: new Date().toISOString(),
      };
      if (can('closeFeedback')) rec.reachedEnd = !!this.reachedEnd; // a page that cannot take it (an older backend's strict check) gets today's record
      if (this.askedAfter === 'close' && this.closedAt)
        rec.closedAt = {
          route: this.closedAt.route,
          itemId: this.closedAt.itemId,
          idx: this.closedAt.idx,
          secondsIn: this.closedAt.secondsIn,
        };
      var note = this.note.trim();
      if (note) rec.note = note.slice(0, this.pol.noteMax || 500);
      return rec;
    };
    F_.save = function () {
      var rec = (this.rec = this.record());
      var done = put(this.key, rec);
      try {
        window.dispatchEvent(new CustomEvent('guided:feedback', { detail: rec }));
      } catch (e) {}
      Feedback.last = rec;
      this.paintEntry();
      return done;
    };
    // The end card's own self-check ("How sure are you now?"), if answered in this play
    F_.fromConfidence = function () {
      var map = this.pol.fromConfidence || {},
        v = null;
      try {
        v = localStorage.getItem(skey('gs-conf:' + this.p.q.id));
      } catch (e) {}
      var m = v && /^(\w+)\|(\d+)$/.exec(v);
      return m && +m[2] >= this.t0 && map[m[1]] ? map[m[1]] : null;
    };

    // ---------- the button on the end card ----------
    // Every end card (P.endCard rebuilds it after "Got it", "Still unsure", a way's end) gets it: at the end of the card's row (a laptop: after
    // a hairline; a phone: css lifts it to the card's top-right corner, so the card keeps its height)
    // React: the button is part of the end card (ui/Tray.jsx, the view's `fb`)
    F_.entry = function () {
      var tray = this.p.win && this.p.win.tray,
        v = tray && tray.get().view;
      if (!v || v.kind !== 'end' || v.fb) return;
      this.paintEntry();
    };
    F_.paintEntry = function () {
      var self = this,
        tray = this.p.win && this.p.win.tray,
        v = tray && tray.get().view;
      if (!v || v.kind !== 'end') return;
      var rated = this.rating > 0;
      tray.set({
        view: Object.assign({}, v, {
          fb: {
            rated: rated,
            label: W(rated ? 'entryRated' : 'entry'),
            short: W(rated ? 'entryRatedShort' : 'entryShort'),
            aria: rated ? W('entryRatedAria', { n: this.rating }) : W('entry'),
            open: function (b) {
              self.open(b);
            },
          },
        }),
      });
    };
    F_.watch = function () {
      var self = this,
        box = this.p.$('.l5-choices');
      if (this._mo) this._mo.disconnect();
      this._mo = new MutationObserver(function () {
        if (self.p._fb === self && box.querySelector('.l5-end')) self.entry();
      });
      this._mo.observe(box, { childList: true });
      this.entry();
    };

    // ---------- the modal ----------
    F_.open = function (from, how) {
      if (this.dlg) return;
      var self = this,
        p = this.p,
        pol = this.pol,
        host = p.modal || rt.body;
      this.from = from || null;
      this.askedAfter = how === 'close' ? 'close' : 'end';
      var conf = this.fromConfidence();
      if (conf) this.cleared = conf;
      var id = 'l5fb' + this.session;
      var back = (this.back = el('div', 'l5-fb-back'));
      // React: the dialog (ui/Feedback.jsx RatingDialog), into the backdrop the engine keeps (its enter/leave motion)
      this.view = rt.ui.into(
        back,
        'rating',
        {
          id: id,
          noteMax: pol.noteMax || 500,
          note: this.note,
          words: {
            close: W('close'),
            title: W(how === 'close' ? 'closeTitle' : 'title'),
            lead: W('lead'),
            stars: W('starsAria'),
            noteLabel: W('noteLabel'),
            notePlaceholder: W('notePlaceholder'),
            cancel: W(this.askedAfter === 'close' ? 'skip' : 'cancel'),
            submit: W('submit'),
            thanks: W('thanks'),
            thanksSub: W('thanksSub'),
            done: W('done'),
            starAria: [1, 2, 3, 4, 5].map(function (i) {
              return W('starAria', { n: i });
            }),
            starWords: words().starWords || [],
          },
          onRate: function (n) {
            self.rate(n);
          },
          onHover: function (n) {
            self.paintStars(n == null ? self.rating : n, n != null);
          },
          onStarKey: function (e, n) {
            self.starKey(e, n);
          },
          onClose: function () {
            self.close();
          },
          onSend: function () {
            self.send();
          },
        },
        { rating: this.rating, hover: null, done: false },
      );
      var dlg = (this.dlg = back.querySelector('.l5-fb-dlg'));
      host.appendChild(back);
      this.starBtns = [].slice.call(dlg.querySelectorAll('.l5-fb-star'));
      back.addEventListener('mousedown', function (e) {
        if (e.target === back) self.close();
      });
      // the lesson behind is out of reach while it is open; the keys are ours first (the player's own Esc and Tab rules wait)
      this._inert = [p.ui].filter(Boolean);
      this._inert.forEach(function (n) {
        n.inert = true;
        n.setAttribute('aria-hidden', 'true');
      });
      this._keys = function (e) {
        self.onKey(e);
      };
      rt.on(document, 'keydown', this._keys, true);
      // a short calm fade and rise, from the button's side of the screen (a phone: the sheet up from the bottom)
      if (!calm()) {
        back.classList.add('enter');
        void back.offsetWidth;
        requestAnimationFrame(function () {
          back.classList.remove('enter');
        });
      }
      var f = dlg.querySelector('.l5-fb-star[tabindex="0"]');
      if (f) f.focus({ preventScroll: true });
    };
    F_.paintStars = function (n, hover) {
      if (this.view) this.view.set({ hover: hover ? n : null });
    };
    F_.starKey = function (e, n) {
      var to = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') to = Math.min(5, n + 1);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') to = Math.max(1, n - 1);
      else if (e.key === 'Home') to = 1;
      else if (e.key === 'End') to = 5;
      else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        this.rate(n);
        return;
      }
      if (to == null) return;
      e.preventDefault();
      this.rate(to);
      this.starBtns[to - 1].focus();
    };
    // A star only chooses: nothing is kept until Submit (Cancel throws the choice away). It unlocks Submit.
    F_.rate = function (n) {
      this.rating = n;
      this.view.set({ rating: n, hover: null });
      this.dlg.querySelector('.l5-fb-stars').classList.remove('pop');
      void this.dlg.offsetWidth;
      if (!calm()) this.dlg.querySelector('.l5-fb-stars').classList.add('pop');
    };
    F_.keepRest = function () {
      var t = this.dlg && this.dlg.querySelector('.l5-fb-note textarea');
      if (t) this.note = t.value;
    };
    F_.send = function () {
      var self = this;
      if (!this.rating || !this.dlg || this.view.get().done) return; // once per opening: a second Submit saves nothing more
      this.keepRest();
      this.save();
      this.view.set({ done: true }); // the thanks, with the stars given
      this.dlg.querySelector('.l5-fb-ok').focus({ preventScroll: true });
      this._thx = setTimeout(function () {
        self.close();
      }, this.pol.thanksMs || 3200);
    };
    F_.onKey = function (e) {
      if (!this.dlg) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.close();
        return;
      }
      if (e.key !== 'Tab') {
        if (!this.dlg.contains(e.target)) e.stopImmediatePropagation();
        return;
      }
      e.stopImmediatePropagation(); // the player's own Tab trap waits: this dialog is on top
      var f = [].filter.call(this.dlg.querySelectorAll('button, textarea, [tabindex="0"]'), function (n) {
        return !n.disabled && !n.hidden && n.offsetParent !== null && n.tabIndex >= 0 && !n.closest('[inert]');
      });
      if (!f.length) return;
      var i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) {
        e.preventDefault();
        f[f.length - 1].focus();
      } else if (!e.shiftKey && (i === f.length - 1 || i < 0)) {
        e.preventDefault();
        f[0].focus();
      }
    };
    F_.close = function () {
      if (!this.dlg) return;
      var self = this,
        back = this.back;
      clearTimeout(this._thx);
      this.rating = this.rec ? this.rec.rating : 0;
      this.note = (this.rec && this.rec.note) || ''; // not submitted: the choice goes (Cancel, Esc, ×)
      rt.off(document, 'keydown', this._keys, true);
      (this._inert || []).forEach(function (n) {
        n.inert = false;
        n.removeAttribute('aria-hidden');
      });
      var view = this.view;
      this.dlg = null;
      this.starBtns = null;
      this.back = null;
      this.view = null;
      var shut = this.onShut;
      this.onShut = null;
      if (shut) {
        try {
          shut();
        } catch (e) {
          console.warn('feedback:', e);
        }
      } // the close-rating: the lesson closes now (atClose)
      var go = function () {
        view.destroy();
        if (back.parentNode) back.parentNode.removeChild(back);
      };
      if (calm()) go();
      else {
        back.classList.add('leave');
        setTimeout(go, 180);
      }
      // the focus back to the button (the card may have been rebuilt meanwhile: the one there now)
      var b = this.from && document.contains(this.from) ? this.from : this.p.$('.l5-choices .l5-fb-entry');
      if (b) b.focus({ preventScroll: true });
      else if (this.p.ui) this.p.ui.focus({ preventScroll: true });
    };

    // One play's feedback: the same object for its end and its close (one play = one record; Watch again is a new play)
    function playFor(p, pol) {
      return p._fb && p._fb.t0 === p._fbT0 ? p._fb : (p._fb = new Play(p, pol));
    }

    // lesson5.js P.requestClose: ask once per play, then the lesson closes. Resolves when the sheet is gone (true) or at once if it is not asked (false).
    function atClose(p) {
      if (!p || !p.q || !p.ui) return Promise.resolve(false);
      return policy().then(function (pol) {
        pol = pol || {};
        if (!decide(pol, FLAG).on || pol.onClose === false || !can('closeFeedback')) return false;
        var f = playFor(p, pol);
        if (f.asked || f.rec || f.dlg) return false;
        f.asked = 'close';
        f.endAt = Date.now();
        f.reachedEnd = f.reachedEnd || p.mode === 'done';
        f.closedAt = p.anchor ? p.anchor(0) : null;
        return new Promise(function (ok) {
          f.onShut = function () {
            ok(true);
          };
          f.open(null, 'close');
        });
      });
    }

    // ---------- "Feedback on this step" (ADR 0077) ----------
    function momentPol(pol) {
      var m = pol && pol.moment;
      return m && m.on !== false && Array.isArray(m.reasons) && m.reasons.length ? m : null;
    }
    function momentOn() {
      return policy().then(function (pol) {
        return !!(pol && decide(pol, FLAG).on && momentPol(pol) && can('momentFeedback'));
      });
    }
    var REASON = /^[a-z0-9-]{1,32}$/;
    // p: the player; idx: the line the student tapped (null: where he is now). Resolves when the sheet is gone, sent or not.
    function moment(p, idx) {
      if (!p || !p.q || !p.ui) return Promise.resolve(false);
      return policy().then(function (pol) {
        var mp = momentPol(pol);
        if (!mp || !decide(pol, FLAG).on || !can('momentFeedback')) return false;
        var at = p.anchor ? p.anchor(mp.windowEach, idx) : null;
        if (!at) return false;
        return new Promise(function (ok) {
          new Flag(p, pol, mp, at, ok).open();
        });
      });
    }
    // lesson5.js P.close: a sheet still open goes with the lesson, nothing saved
    function dismiss(p) {
      if (p && p._flag) p._flag.close(true);
      if (p && p._fb && p._fb.dlg) {
        p._fb.onShut = null;
        p._fb.close();
      }
    }
    function Flag(p, pol, mp, at, done) {
      this.p = p;
      this.pol = pol;
      this.mp = mp;
      this.at = at;
      this.done = done;
      this.picked = {};
      this.sent = false;
    }
    var G_ = Flag.prototype;
    G_.open = function () {
      var self = this,
        p = this.p,
        host = p.modal || rt.body,
        id = 'l5mf' + sid();
      if (p._flag) p._flag.close(true);
      p._flag = this;
      var back = (this.back = el('div', 'l5-fb-back l5-mf-back'));
      // React: the dialog (ui/Feedback.jsx FlagDialog), into the backdrop the engine keeps
      this.view = rt.ui.into(
        back,
        'flag',
        {
          id: id,
          noteMax: this.pol.noteMax || 500,
          reasons: this.mp.reasons
            .filter(function (r) {
              return r && REASON.test(r.id || '') && r.label;
            })
            .map(function (r) {
              return { id: r.id, label: r.label };
            }),
          words: {
            close: W('close'),
            title: W('momentTitle'),
            lead: W('momentLead'),
            chips: W('momentChipsAria'),
            note: W('momentNote'),
            cancel: W('cancel'),
            send: W('momentSend'),
            thanks: W('momentThanks'),
          },
          onPick: function (rid) {
            if (!self.view) return; // closing: the sheet is fading out
            if (self.picked[rid]) delete self.picked[rid];
            else self.picked[rid] = true;
            self.view.set({ picked: Object.assign({}, self.picked) });
          },
          onClose: function () {
            self.close();
          },
          onSend: function () {
            self.send();
          },
        },
        { picked: {}, done: false },
      );
      var dlg = (this.dlg = back.querySelector('.l5-fb-dlg'));
      host.appendChild(back);
      back.addEventListener('mousedown', function (e) {
        if (e.target === back) self.close();
      });
      this._inert = [p.ui].filter(Boolean);
      this._inert.forEach(function (n) {
        n.inert = true;
        n.setAttribute('aria-hidden', 'true');
      });
      this._keys = function (e) {
        F_.onKey.call(self, e);
      }; // the same Esc and Tab rules as the rating's sheet
      rt.on(document, 'keydown', this._keys, true);
      if (!calm()) {
        back.classList.add('enter');
        void back.offsetWidth;
        requestAnimationFrame(function () {
          back.classList.remove('enter');
        });
      }
      var f = dlg.querySelector('.l5-mf-chip');
      if (f) f.focus({ preventScroll: true });
    };
    G_.record = function () {
      var p = this.p,
        at = this.at,
        H = rt.QisHost,
        picked = this.picked;
      var reasons = this.mp.reasons
        .map(function (r) {
          return r.id;
        })
        .filter(function (id) {
          return picked[id] && REASON.test(id);
        })
        .slice(0, 8);
      var rec = {
        v: 1,
        kind: 'moment',
        qid: p.q.id,
        version: (H && H.version && H.version()) || null,
        lessonVersion: lessonHash(p),
        session: p._fbSession || sid(),
        flagId: sid().slice(0, 12),
        lang: p.lang || null,
        route: at.route,
        itemId: at.itemId,
        idx: at.idx,
        side: at.side || null,
        window: (at.window || []).slice(0, 10),
        secondsIn: Math.max(0, +at.secondsIn || 0),
        speed: +at.speed || 1,
        reasons: reasons,
        device:
          (p.narrow && p.narrow()) || p.scaledPhone || (p.ui && p.ui.dataset.layout === 'phone') ? 'phone' : 'laptop',
        at: new Date().toISOString(),
      };
      var t = this.dlg && this.dlg.querySelector('textarea'),
        note = t ? t.value.trim() : '';
      if (note) rec.note = note.slice(0, this.pol.noteMax || 500);
      return rec;
    };
    G_.send = function () {
      var self = this;
      if (this.sent || !this.dlg || !Object.keys(this.picked).length) return; // once: a second tap sends nothing more
      this.sent = true;
      var rec = this.record();
      put(rec.qid + '|' + rec.session + '|' + rec.flagId, rec);
      try {
        window.dispatchEvent(new CustomEvent('guided:feedback', { detail: rec }));
      } catch (e) {}
      Feedback.lastFlag = rec;
      this.view.set({ done: true });
      this.dlg.querySelector('.l5-fb-done').focus({ preventScroll: true });
      this._thx = setTimeout(function () {
        self.close();
      }, this.mp.thanksMs || 1200);
    };
    // quiet: the lesson closed under it (no animation, nothing more to do)
    G_.close = function (quiet) {
      if (!this.dlg) return;
      var back = this.back,
        p = this.p;
      clearTimeout(this._thx);
      rt.off(document, 'keydown', this._keys, true);
      (this._inert || []).forEach(function (n) {
        n.inert = false;
        n.removeAttribute('aria-hidden');
      });
      var view = this.view;
      this.dlg = null;
      this.view = null;
      if (p._flag === this) p._flag = null;
      var go = function () {
        view.destroy();
        if (back.parentNode) back.parentNode.removeChild(back);
      };
      if (quiet || calm()) go();
      else {
        back.classList.add('leave');
        setTimeout(go, 180);
      }
      if (!quiet && p.ui) {
        var b = p.$ && p.$('.l5-flag');
        (b && !b.hidden ? b : p.ui).focus({ preventScroll: true });
      }
      var d = this.done;
      this.done = null;
      if (d) d(this.sent);
    };

    // Called by lesson5.js P.finished at every end: the button on the end card (and, with ?feedback=1, the modal by itself for previews)
    function atEnd(p) {
      if (!p || !p.q || !p.ui) return Promise.resolve(null);
      var run = p.run;
      return policy().then(function (pol) {
        pol = pol || {};
        var d = decide(pol, FLAG);
        Feedback.lastDecision = d;
        if (!d.on) return null;
        // one play = one record: a new end after a replay is a new play; the same end shown again keeps its play
        var f = playFor(p, pol);
        f.endAt = Date.now();
        f.reachedEnd = true;
        f.watch();
        // a preview opens it by itself once the end has settled (the notes have landed on their pile, ADR 0056), never over the hand-over
        if (FLAG === '1') {
          var t0 = Date.now(),
            look = function () {
              if (p.mode !== 'done' || p.run !== run || p._dc || f.dlg) return;
              var stack = p.$('.l5-nb-stack'),
                shelf = p.$('.l5-saved'),
                landed =
                  !p._handing &&
                  (!shelf || shelf.hidden || !shelf.offsetWidth || (stack && stack.classList.contains('laid')));
              if (!landed && Date.now() - t0 < 8000) return setTimeout(look, 200);
              setTimeout(function () {
                if (p.mode === 'done' && p.run === run && !p._dc && !f.dlg) f.open(p.$('.l5-choices .l5-fb-entry'));
              }, pol.previewDelayMs || 1200);
            };
          setTimeout(look, 900);
        }
        return f;
      });
    }

    var Feedback = (rt.Feedback = {
      atEnd: atEnd,
      atClose: atClose,
      moment: moment,
      momentOn: momentOn,
      dismiss: dismiss,
      decide: decide,
      queue: queue,
      policy: policy,
      markSent: markSent,
      unsent: unsent,
      last: null,
      lastFlag: null,
      lastDecision: null,
      _flag: FLAG,
    });
  })();
}
