/* ==========================================================================
   theme.js — dark/light theme, persisted. There is exactly ONE accent
   (the highlighter yellow in tokens.css); the accent switcher was removed
   by design — a second accent is a slop tell.
   ========================================================================== */

import { store } from './store.js';

const META = document.querySelector('meta[name="theme-color"]');
const BG = { dark: '#131110', light: '#f6f1e8' }; // must match --bg-0 in tokens.css

export function currentTheme() {
  return document.documentElement.dataset.theme || 'dark';
}

function apply(theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  META?.setAttribute('content', BG[theme] || BG.dark);
  window.dispatchEvent(new CustomEvent('themechange', { detail: { theme } }));
}

export function setTheme(theme) {
  store.set('theme', theme);
  apply(theme);
}

export function toggleTheme() {
  setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

/** Restore the persisted theme before first paint of dynamic UI. */
export function initTheme() {
  apply(store.get('theme', 'dark'));
}
