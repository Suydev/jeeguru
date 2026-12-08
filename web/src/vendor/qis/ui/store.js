import { useSyncExternalStore } from 'react';

// Plain state + subscribe for useSyncExternalStore (as in Layout/PersistentSidebar.jsx): the engine sets it, React renders it.
// A set that changes nothing notifies no one.
export const createStore = (initial) => {
  let state = initial;
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      const changes = Object.keys(patch).filter((k) => !Object.is(state[k], patch[k]));
      if (!changes.length) return;
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

export const useStore = (store) => useSyncExternalStore(store.subscribe, store.get);
