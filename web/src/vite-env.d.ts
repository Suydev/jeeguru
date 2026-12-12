/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

// KaTeX's mhchem add-on registers \ce/\pu on import; it ships no types.
declare module 'katex/dist/contrib/mhchem'
