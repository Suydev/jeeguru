import { fileURLToPath, URL } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// The Python backend (jeeguru.webapp) serves /api, /diagrams and
// /pdfpage; in dev/preview we proxy to the local instance. Phase 5's
// vercel.json routes the same paths in production — the client only
// ever sees relative URLs.
const apiTarget =
  process.env.JEEGURU_API_TARGET ??
  process.env.JEERAG_API_TARGET ??
  'http://127.0.0.1:8613'
const proxy = {
  '/api': apiTarget,
  '/diagrams': apiTarget,
  '/pdfpage': apiTarget,
}

// https://vite.dev/config/
export default defineConfig({
  // The build stamp the Model errors server copy carries as context
  // (web/src/lib/errorLog.ts): which build a failure came from. Vercel
  // sets VERCEL_GIT_COMMIT_SHA during its builds; anywhere else the
  // stamp is simply "dev".
  define: {
    __JEEGURU_BUILD__: JSON.stringify(
      process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'dev'),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // 'prompt', not 'autoUpdate': the new shell downloads in the
      // background and waits — lib/appUpdate applies it only at a safe
      // moment (never mid-answer / mid-walk / mid-drill), then reloads
      // once onto the new build.
      registerType: 'prompt',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'JEE Guru',
        short_name: 'JEE Guru',
        description:
          'Free JEE Main and Advanced study workspace: doubts, chapter-wise PYQ practice and concept sheets.',
        theme_color: '#1b2126',
        background_color: '#1b2126',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Runtime-fetched only: MathJax components (/vendor) and the QIS
        // player's guides/fonts (/qis) load on demand when a walk opens;
        // precaching them would tax every first view for a rare surface.
        // GuruRank (on-device rerank model): its worker chunk, the
        // onnxruntime-web JS and the engine glue are lazy-only —
        // precaching them would tax every first view for a feature
        // that downloads its model+engine separately, in idle time,
        // only for students who search. The .wasm engine itself is
        // a data-site piece, never in dist (extern-wasm build).
        globIgnores: [
          'vendor/**',
          'qis/**',
          '**/*gururank*',
          '**/ort.*',
          '**/ort-*',
          // Same lazy-only rule: the QIS walk runtime (~1.1 MB) and
          // the browser-search worker only matter inside a walk /
          // on first search. Precaching them taxed every first
          // visit's background download; runtime caching below
          // keeps them on-device once actually fetched.
          '**/runtime-*.js',
          '**/searchWorker-*.js',
          '**/sqlite3-*.js',
          // PDF download libraries (jsPDF + html-to-image, pulled in
          // by lib/pdfDownload.ts) load only on a Download tap.
          '**/jspdf*.js',
          '**/html2canvas-*.js',
          '**/purify.es-*.js',
        ],
        runtimeCaching: [
          {
            // Hashed build assets are immutable: cache-first once
            // fetched (walk runtime, search worker, lazy panels),
            // so repeat opens are instant and offline-safe.
            urlPattern: /\/assets\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'jeeguru-assets',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 90 },
            },
          },
        ],
        navigateFallback: '/index.html',
        // Never let the app shell swallow server routes. The Google
        // callback is a top-level navigation to /api/auth/google/
        // callback?code=... — with only /privacy denied, the service
        // worker served the cached shell for it, the one-time code
        // was never exchanged, and the student landed signed-out on
        // the landing page (live failure 2026-12-11). Same for the
        // sign-in start, pdfpage and diagrams.
        navigateFallbackDenylist: [
          /^\/privacy(\.html)?$/,
          /^\/api\//,
          /^\/pdfpage\//,
          /^\/diagrams\//,
        ],
      },
    }),
  ],
  resolve: {
    // onnxruntime-web extern-wasm build: JS only, the .wasm engine
    // arrives as a data-site piece (lib/gururank.ts), so no engine
    // bytes ride the Vercel bundle. The condition name is unique to
    // that package; nothing else resolves differently because of it.
    conditions: ['onnxruntime-web-use-extern-wasm'],
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: { proxy },
  preview: { proxy },
})
