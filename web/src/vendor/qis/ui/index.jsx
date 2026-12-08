import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import IntroLayer from './IntroLayer';
import LaunchCard from './LaunchCard';
import LessonWindow from './LessonWindow';
import { LoadFailed, NoLesson } from './MountCards';
import pieces from './pieces';
import { createStore } from './store';

// Stores the engine reads the DOM of right after setting (hidden, sizes, the new buttons), so they render synchronously.
const SYNC = [
  'shelf',
  'menu',
  'coach',
  'tray',
  'ci',
  'paths',
  'detour',
  'chip',
  'spots',
  'play',
  'toast',
  'status',
  'routes',
  'head',
  'q',
  'full',
  'turn',
  'notesBar',
];

const syncSet = (store) => {
  const set = store.set;
  store.set = (patch) => flushSync(() => set(patch));
};

// The player's UI for one runtime (rt.ui). Pieces render synchronously so the engine can measure them at once.
export const createUi = () => {
  const roots = new Set();
  let isDestroyed = false;
  const track = (root) => {
    if (isDestroyed) setTimeout(() => root.unmount());
    else roots.add(root);
  };
  const mount = (Component, initial, props) => {
    const host = document.createElement('div');
    host.style.display = 'contents';
    const store = createStore(initial);
    const root = createRoot(host);
    flushSync(() => root.render(<Component store={store} {...props} />));
    track(root);
    return { host, root, set: store.set };
  };
  return {
    launch: (player, engine, initial) => mount(LaunchCard, initial, { player, engine }),
    noLesson: (engine) => mount(NoLesson, {}, { engine }),
    loadFailed: (engine, onRetry) => mount(LoadFailed, {}, { engine, onRetry }),

    // into the engine's own .l5-modal; returns the stores of its pieces
    lessonWindow(modal, player, engine) {
      const stores = {
        settings: createStore({ open: false, speed: '1', refocus: 0 }),
        shelf: createStore({}),
        steps: createStore({ segs: null }),
        menu: createStore({ open: false }),
        coach: createStore({ open: false }),
        tray: createStore({ view: null }),
        ci: createStore({ card: null, lines: null, act: null }),
        paths: createStore({ seq: 0, list: [] }),
        detour: createStore({ open: false }),
        chip: createStore({ open: false }),
        spots: createStore({ view: null }),
        play: createStore({ face: null, disabled: true }),
        toast: createStore({ open: false }),
        status: createStore({ view: null }),
        q: createStore({ seq: 0 }),
        full: createStore({}),
        turn: createStore({ open: false }),
        notesBar: createStore({}),
        head: createStore({ title: '', state: '', stateTitle: null, prog: null }),
        routes: createStore({ tabs: null, sheet: null, demo: null }),
        say: createStore({ seq: 0, groups: [], i: -2, sent: false, plain: null }),
      };
      SYNC.forEach((name) => syncSet(stores[name]));
      // the steps bar repaints every frame: only a new rail is synchronous (the engine reads the bar's width next)
      const stepsSet = stores.steps.set;
      stores.steps.set = (patch) => ('segs' in patch ? flushSync(() => stepsSet(patch)) : stepsSet(patch));
      const root = createRoot(modal);
      flushSync(() => root.render(<LessonWindow engine={engine} player={player} stores={stores} />));
      track(root);
      return stores;
    },

    // a piece rendered into an element the engine keeps (its box, role and place are the engine's); with `initial`, it gets a store
    into(el, name, props, initial) {
      const Component = pieces[name];
      if (!Component) throw new Error(`qis ui: no piece named ${name}`);
      const store = initial && createStore(initial);
      const root = createRoot(el);
      flushSync(() => root.render(<Component {...props} store={store} />));
      track(root);
      return {
        get: () => store.get(),
        set: (patch) => flushSync(() => store.set(patch)),
        destroy() {
          if (roots.delete(root)) root.unmount();
        },
      };
    },

    intro(initial) {
      const piece = mount(IntroLayer, { scene: null, menu: null, ...initial }, {});
      return {
        host: piece.host,
        set: (patch) => flushSync(() => piece.set(patch)),
        destroy() {
          if (roots.delete(piece.root)) piece.root.unmount();
          piece.host.remove();
        },
      };
    },

    destroy() {
      isDestroyed = true;
      // deferred: QisPanel destroys the runtime from an effect cleanup, while React is committing
      const all = [...roots];
      roots.clear();
      setTimeout(() => all.forEach((root) => root.unmount()));
    },
  };
};
