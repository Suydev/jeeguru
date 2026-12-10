// The window the iframe used to give the QIS player, for one player mounted in the page.
// The player's code (engine/*.js) reads its globals from `rt`:
//   - rt.frame stands in for the iframe: the player's <html>/<body> (rt.html, rt.body) and viewport. CSS asks @container qis-vp
//     instead of @media (rt.vw, rt.vh, rt.matchMedia answer for it), and geometry read from inside it is in the frame's unscaled pixels.
//   - Relative addresses mean the player's folder (/qis/<version>/).
//   - Everything the player starts (timers, frames, listeners, observers, audio, object URLs, page-wide nodes) is tracked so destroy() ends it.
import styles from './engine/styles.js';
import gsData from './engine/gs-data.js';
import mathText from './engine/math-text.js';
import load from './engine/load.js';
import lessonCore from './engine/lesson-core.js';
import moleculeCore from './engine/molecule-core.js';
import diagramEngine from './engine/diagram-engine.js';
import board from './engine/board.js';
// the Quizrr "Q" mark the CSS masks (%QMARK% in engine/styles.js): the app's own file, not a copy inside the player
import qMarkUrl from './brand/jeeguru.svg';
import handMoves from './engine/hand-moves.js';
import notebook from './engine/notebook.js';
import feedback from './engine/feedback.js';
import analytics from './engine/analytics.js';
import lesson5 from './engine/lesson5.js';
import host from './engine/host.js';
import hotkeys from 'hotkeys-js';
import { createUi } from './ui';

// The page's shortcuts (hotkeys-js: → ← next/previous question, hide, bookmark, theme) never heard the player's keys while it was an
// iframe. They still don't: a key from inside the player, or any key while its lesson, notes or a rating sheet is open, is the player's.
// Wrapped, not replaced, as Solutions/components/community/SolutionImage.jsx does for Fancybox.
if (!hotkeys.filter.__wrappedForQis) {
  const pageFilter = hotkeys.filter;
  const playerHasKeys = (event) =>
    !!(
      event.target?.closest?.('.qis-frame') ||
      document.querySelector('.qis-frame .l5-modal:not([hidden]), .qis-frame .nb-modal, .qis-frame .l5-fb-back')
    );
  const wrapped = (event) => !playerHasKeys(event) && pageFilter(event);
  wrapped.__wrappedForQis = true;
  hotkeys.filter = wrapped;
}

// MathJax is the page's own (apps/frontend/index.html); the player never loads a copy of its own.
const MATHJAX_WAIT_MS = 12000;
const MATHJAX_TRIES = 3;

// ---------- styles: page-wide, injected once (they only match inside .qis-frame) ----------
const injected = {};
function injectStyle(name, base) {
  if (!injected[name]) {
    const el = document.createElement('style');
    el.setAttribute('data-qis-style', name);
    el.textContent = styles[name].split('%BASE%').join(base).split('%QMARK%').join(qMarkUrl);
    document.head.appendChild(el);
    injected[name] = Promise.resolve(name);
  }
  return injected[name];
}

// ---------- the frame's geometry ----------
const live = new Set(); // runtimes whose frame is mounted
const shared = {};
function frameOf(node) {
  for (const rt of live) if (node && rt.frame.contains(node)) return rt;
  return null;
}
function origin(rt) {
  // where the frame's (0, 0) is on the page, and page pixels per frame pixel
  const r = orig.rect.call(rt.frame);
  const k = rt.frame.offsetWidth ? r.width / rt.frame.offsetWidth : 1;
  return { x: r.left, y: r.top, k: k || 1 };
}
const toFrame = (o, r) => new DOMRect((r.x - o.x) / o.k, (r.y - o.y) / o.k, r.width / o.k, r.height / o.k);
const orig = {};
function install() {
  const E = Element.prototype,
    R = Range.prototype,
    M = MouseEvent.prototype;
  orig.rect = E.getBoundingClientRect;
  orig.rects = E.getClientRects;
  orig.rangeRect = R.getBoundingClientRect;
  orig.rangeRects = R.getClientRects;
  orig.ctm = SVGGraphicsElement.prototype.getScreenCTM;
  const mapList = (o, list) =>
    Object.assign(
      [...list].map((r) => toFrame(o, r)),
      {
        item(i) {
          return this[i] || null;
        },
      },
    );
  E.getBoundingClientRect = function () {
    const r = orig.rect.call(this),
      rt = frameOf(this);
    return rt ? toFrame(origin(rt), r) : r;
  };
  E.getClientRects = function () {
    const l = orig.rects.call(this),
      rt = frameOf(this);
    return rt ? mapList(origin(rt), l) : l;
  };
  R.getBoundingClientRect = function () {
    const r = orig.rangeRect.call(this),
      rt = frameOf(this.startContainer);
    return rt ? toFrame(origin(rt), r) : r;
  };
  R.getClientRects = function () {
    const l = orig.rangeRects.call(this),
      rt = frameOf(this.startContainer);
    return rt ? mapList(origin(rt), l) : l;
  };
  SVGGraphicsElement.prototype.getScreenCTM = function () {
    const m = orig.ctm.call(this),
      rt = m && frameOf(this);
    if (!rt) return m;
    const o = origin(rt);
    return new DOMMatrix()
      .scale(1 / o.k)
      .translate(-o.x, -o.y)
      .multiply(m);
  };
  const point = (proto, getTarget) =>
    ['clientX', 'clientY'].forEach((p) => {
      let d = Object.getOwnPropertyDescriptor(proto, p);
      // Fall back to nearest prototype that owns the property (Chromium puts
      // clientX/clientY on UIEvent.prototype, not MouseEvent.prototype).
      if (!d) {
        let up = Object.getPrototypeOf(proto);
        while (up) { d = Object.getOwnPropertyDescriptor(up, p); if (d) break; up = Object.getPrototypeOf(up); }
      }
      if (!d || !d.get) return; // cannot patch — skip silently
      orig[proto.constructor.name + p] = { proto, d };
      Object.defineProperty(proto, p, {
        configurable: true,
        enumerable: d.enumerable,
        get() {
          const v = d.get.call(this),
            t = getTarget(this),
            rt = t instanceof Node && frameOf(t);
          if (!rt) return v;
          const o = origin(rt);
          return (v - (p === 'clientX' ? o.x : o.y)) / o.k;
        },
      });
    });
  point(M, (e) => e.target);
  if (window.Touch) point(Touch.prototype, (t) => t.target);
  // Safety: install() must only be called once; guard subsequent calls.
  if (install.__installed) return; install.__installed = true;
}
function uninstall() {
  const E = Element.prototype,
    R = Range.prototype;
  E.getBoundingClientRect = orig.rect;
  E.getClientRects = orig.rects;
  R.getBoundingClientRect = orig.rangeRect;
  R.getClientRects = orig.rangeRects;
  SVGGraphicsElement.prototype.getScreenCTM = orig.ctm;
  ['clientX', 'clientY'].forEach((p) => {
    const ms = orig['MouseEvent' + p];
    if (ms) Object.defineProperty(ms.proto || MouseEvent.prototype, p, ms.d || ms);
    if (window.Touch) { const ts = orig['Touch' + p]; if (ts) Object.defineProperty(ts.proto || Touch.prototype, p, ts.d || ts); }
  });
}

// ---------- media queries on the frame ----------
const SIZE_FEATURE = /\((min-|max-)?(width|height|aspect-ratio)\s*:\s*([^)]+)\)/;
function evalQuery(rt, q) {
  // a query list: `a, b` or `a or b`; each `x and y and ...`; size features on the frame, the rest on the window
  const w = rt.vw(),
    h = rt.vh();
  return q.split(/\s*,\s*|\s+or\s+/).some((part) =>
    part.split(/\s+and\s+/).every((f) => {
      const m = SIZE_FEATURE.exec(f);
      if (!m) return window.matchMedia(f).matches;
      const [, pre, feat, raw] = m;
      const have = feat === 'width' ? w : feat === 'height' ? h : w / Math.max(1, h);
      const want =
        feat === 'aspect-ratio'
          ? raw
              .split('/')
              .map(Number)
              .reduce((a, b) => a / b)
          : parseFloat(raw);
      return pre === 'min-' ? have >= want : pre === 'max-' ? have <= want : have === want;
    }),
  );
}
function frameQuery(rt, q) {
  const listeners = new Set();
  let last = null,
    ro = null,
    onchange = null;
  // watched only while someone listens: `.matches` alone (asked on every resize) costs no observer
  const sync = () => {
    const want = listeners.size > 0 || !!onchange;
    if (want && !ro) {
      last = evalQuery(rt, q);
      ro = new rt.ResizeObserver(() => {
        const now = evalQuery(rt, q);
        if (now === last) return;
        last = now;
        const ev = { matches: now, media: q };
        listeners.forEach((fn) => fn.call(mql, ev));
        if (onchange) onchange.call(mql, ev);
      });
      ro.observe(rt.frame);
    } else if (!want && ro) {
      ro.disconnect();
      ro = null;
    }
  };
  const add = (fn) => {
    listeners.add(fn);
    sync();
  };
  const remove = (fn) => {
    listeners.delete(fn);
    sync();
  };
  const mql = {
    media: q,
    get matches() {
      return evalQuery(rt, q);
    },
    get onchange() {
      return onchange;
    },
    set onchange(fn) {
      onchange = fn;
      sync();
    },
    addEventListener(t, fn) {
      if (t === 'change') add(fn);
    },
    removeEventListener(t, fn) {
      if (t === 'change') remove(fn);
    },
    addListener: add,
    removeListener: remove,
  };
  return mql;
}

// frame: the iframe's stand-in; root: its #guided-root; port: the player's end of the MessageChannel
export function createRuntime({ frame, root, version, port, onEvent }) {
  const base = `/qis/${version}/`;
  const timeouts = new Set(),
    intervals = new Set(),
    frames = new Set(),
    listeners = [],
    observers = new Set(),
    audios = new Set(),
    contexts = new Set(),
    urls = new Set(),
    nodes = new Set(),
    destroyers = [],
    visibility = new Set();
  const W = window;
  const rt = {
    base,
    version,
    shared,
    frame,
    root,
    port,
    onEvent: (...args) => {
      if (!rt.dead) onEvent?.(...args);
    },
    html: frame,
    body: frame,
    dead: false,
    ui: createUi(),
    abs: (u) => (typeof u !== 'string' || !u || /^([a-z][a-z0-9+.-]*:|\/|#)/i.test(u) ? u : base + u),
    vw: () => frame.clientWidth,
    vh: () => frame.clientHeight,
    matchMedia: (q) => (SIZE_FEATURE.test(q) ? frameQuery(rt, q) : W.matchMedia(q)),
    elementsFromPoint: (x, y) => {
      const o = origin(rt);
      return document.elementsFromPoint(x * o.k + o.x, y * o.k + o.y).filter((e) => frame.contains(e));
    },
    elementFromPoint: (x, y) => rt.elementsFromPoint(x, y)[0] || null,
    fetch: (u, opts) => (rt.dead ? new Promise(() => {}) : W.fetch(typeof u === 'string' ? rt.abs(u) : u, opts)),
    Audio: function Audio(src) {
      if (rt.dead) {
        const gone = new W.Audio();
        gone.play = () => Promise.reject(new DOMException('the player is closed', 'AbortError'));
        Object.defineProperty(gone, 'src', { get: () => '', set: () => {} });
        return gone;
      }
      const a = arguments.length ? new W.Audio(rt.abs(src)) : new W.Audio();
      audios.add(a);
      return a;
    },
    Image: function Image(w, h) {
      const im = new W.Image(w, h),
        d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      Object.defineProperty(im, 'src', {
        configurable: true,
        get: () => d.get.call(im),
        set: (v) => d.set.call(im, rt.abs(v)),
      });
      return im;
    },
    URL: class extends W.URL {
      static createObjectURL(o) {
        if (rt.dead) return '';
        const u = W.URL.createObjectURL(o);
        urls.add(u);
        return u;
      }
      static revokeObjectURL(u) {
        urls.delete(u);
        W.URL.revokeObjectURL(u);
      }
    },
    AudioContext: function AudioContext() {
      if (rt.dead) throw new Error('the player is closed');
      const c = new (W.AudioContext || W.webkitAudioContext)();
      contexts.add(c);
      return c;
    },
    setTimeout: (fn, ms, ...args) => {
      if (rt.dead) return 0;
      const id = W.setTimeout(
        (...a) => {
          timeouts.delete(id);
          if (typeof fn === 'function') fn(...a);
        },
        ms,
        ...args,
      );
      timeouts.add(id);
      return id;
    },
    clearTimeout: (id) => {
      timeouts.delete(id);
      W.clearTimeout(id);
    },
    setInterval: (fn, ms, ...args) => {
      if (rt.dead) return 0;
      const id = W.setInterval(fn, ms, ...args);
      intervals.add(id);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
      W.clearInterval(id);
    },
    requestAnimationFrame: (fn) => {
      if (rt.dead) return 0;
      const id = W.requestAnimationFrame((t) => {
        frames.delete(id);
        fn(t);
      });
      frames.add(id);
      return id;
    },
    cancelAnimationFrame: (id) => {
      frames.delete(id);
      W.cancelAnimationFrame(id);
    },
    ResizeObserver: class extends W.ResizeObserver {
      constructor(cb) {
        super(cb);
        if (rt.dead) this.observe = () => {};
        observers.add(this);
      }
    },
    MutationObserver: class extends W.MutationObserver {
      constructor(cb) {
        super(cb);
        if (rt.dead) this.observe = () => {};
        observers.add(this);
      }
    },
    on(target, type, fn, opts) {
      if (rt.dead) return;
      target.addEventListener(type, fn, opts);
      listeners.push([target, type, fn, opts]);
      if (target === document && type === 'visibilitychange') visibility.add(fn);
    },
    off(target, type, fn, opts) {
      target.removeEventListener(type, fn, opts);
      const capture = (o) => (typeof o === 'boolean' ? o : !!(o && o.capture));
      const i = listeners.findIndex(
        (l) => l[0] === target && l[1] === type && l[2] === fn && capture(l[3]) === capture(opts),
      );
      if (i >= 0) listeners.splice(i, 1);
      if (target === document && type === 'visibilitychange') visibility.delete(fn);
    },
    // the page hid or showed the QIS tab: run the player's visibilitychange listeners
    visibilityChanged() {
      const ev = new Event('visibilitychange');
      [...visibility].forEach((fn) => (typeof fn === 'function' ? fn.call(document, ev) : fn.handleEvent(ev)));
    },
    // MathJax: the page's own, never a copy of the player's. Resolves once its startup exists. When the page's script failed (the browser's
    // resource timing shows a load with no body) or has not answered in MATHJAX_WAIT_MS, the same address is requested again, up to
    // MATHJAX_TRIES times, a little later each time; after that it rejects (load.js: the lesson shows its loading card with Retry).
    mathjaxScript() {
      const started = () => W.MathJax && W.MathJax.startup;
      if (started()) return Promise.resolve();
      const tag = document.querySelector('script[src*="mathjax" i]');
      if (!tag) return Promise.reject(new Error('the page has no MathJax'));
      const src = tag.src;
      return new Promise((ok, no) => {
        let tries = 0,
          since = 0,
          askedAt = Date.now(),
          holdUntil = 0;
        (function wait() {
          if (started()) return ok();
          const now = Date.now();
          if (now >= holdUntil) {
            const loads = performance.getEntriesByName(src, 'resource').filter((e) => e.startTime >= since);
            const last = loads[loads.length - 1];
            const isFailed = last ? last.decodedBodySize === 0 : false;
            const isSilent = !last && now - askedAt > MATHJAX_WAIT_MS;
            if (isFailed || isSilent) {
              if (tries >= MATHJAX_TRIES) return no(new Error('the page MathJax did not load'));
              tries += 1;
              const delay = 1500 * tries;
              holdUntil = now + delay;
              since = performance.now() + delay;
              askedAt = holdUntil;
              rt.setTimeout(() => {
                const again = document.createElement('script');
                again.src = src;
                again.async = true;
                document.head.appendChild(again);
              }, delay);
            }
          }
          rt.setTimeout(wait, 100);
        })();
      });
    },
    onDestroy: (fn) => {
      if (!rt.dead) destroyers.push(fn);
      else {
        try {
          fn();
        } catch (e) {
          /* gone already */
        }
      }
    },
    own: (node) => {
      if (rt.dead) node.remove?.();
      else nodes.add(node);
      return node;
    },
    css: (name) => injectStyle(name, base),
    loadPlayer() {
      if (rt.Lesson5) return;
      if (!rt.QisAnalytics) analytics(rt);
      if (!rt.LessonCore) lessonCore(rt);
      if (!rt.WB) board(rt);
      if (!rt.Notebook) notebook(rt);
      if (!rt.DiagramEngine) diagramEngine(rt);
      if (!rt.HandMoves) handMoves(rt);
      lesson5(rt);
    },
    loadMoleculeCore() {
      if (!rt.MoleculeCore) moleculeCore(rt);
    },
    loadFeedback() {
      if (!rt.Feedback) feedback(rt);
      return Promise.resolve();
    },
  };

  if (!live.size) install();
  live.add(rt);

  rt.destroy = () => {
    if (rt.dead) return;
    const step = (fn) => {
      try {
        fn();
      } catch (e) {
        /* the rest still goes */
      }
    };
    step(() => {
      const players = rt.Lesson5 ? rt.Lesson5._players : {};
      Object.keys(players).forEach((k) => {
        const p = players[k];
        if (!p) return;
        if (p.an) step(() => p.an.closed('Question Changed'));
        p.run = (p.run || 0) + 1;
        if (p.clock) step(() => p.clock.stop());
      });
    });
    rt.dead = true;
    step(() => timeouts.forEach((id) => W.clearTimeout(id)));
    step(() => intervals.forEach((id) => W.clearInterval(id)));
    step(() => frames.forEach((id) => W.cancelAnimationFrame(id)));
    step(() => listeners.splice(0).forEach(([t, type, fn, opts]) => t.removeEventListener(type, fn, opts)));
    step(() => observers.forEach((o) => o.disconnect()));
    audios.forEach((a) =>
      step(() => {
        a.pause();
        a.removeAttribute('src');
        a.load();
      }),
    );
    contexts.forEach((c) => step(() => c.close()));
    step(() => urls.forEach((u) => W.URL.revokeObjectURL(u)));
    destroyers.splice(0).forEach((fn) => step(fn));
    step(() => W.MathJax?.typesetClear?.([frame]));
    step(() => nodes.forEach((n) => n.remove()));
    step(() => rt.ui.destroy());
    step(() => {
      port.onmessage = null;
      port.close();
    });
    live.delete(rt);
    if (!live.size) step(uninstall);
  };

  try {
    injectStyle('fonts', base);
    // in this order: gs-data, math-text, load, host (which says `ready`)
    gsData(rt);
    mathText(rt);
    load(rt);
    host(rt);
  } catch (error) {
    rt.destroy();
    throw error;
  }
  if (import.meta.env.DEV) W.__qisRt = rt; // the golden script's hook
  return rt;
}
