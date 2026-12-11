// Cloudflare Pages shelf worker (Suyash ruling 2026-12-11).
// Static PWA files are served from the shelf with no server CPU.
// Only /api/* and /pdfpage/* are passed to the Vercel model doorway
// (shared key stays hidden there, free limits for students).
// Diagrams, figures, search, GuruRank and notes data never pass
// through here: the browser fetches them directly from the
// Cloudflare/GitHub data hosts (lib/dataHost.ts).
const DOORWAY = "https://jeeguru.vercel.app";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/pdfpage/")) {
      // CSRF guard, same rule the doorway applies: a browser Origin
      // must be this shelf's own host. Only then is Origin rewritten
      // to the doorway, whose check compares Origin with its Host.
      const origin = request.headers.get("Origin");
      if (origin) {
        let originHost = "";
        try { originHost = new URL(origin).host; } catch { originHost = ""; }
        if (originHost !== url.host) {
          return new Response(
            JSON.stringify({ error: "That request came from another site, so it was not run." }),
            { status: 403, headers: { "Content-Type": "application/json" } },
          );
        }
      }
      const target = DOORWAY + url.pathname + url.search;
      const headers = new Headers(request.headers);
      if (origin) headers.set("Origin", DOORWAY);
      const referer = request.headers.get("Referer");
      if (referer) {
        try {
          const r = new URL(referer);
          if (r.host === url.host) headers.set("Referer", DOORWAY + r.pathname + r.search);
        } catch { /* keep original */ }
      }
      headers.set("x-forwarded-host", url.host);
      headers.set("x-forwarded-proto", "https");
      const init = { method: request.method, headers, redirect: "manual" };
      if (request.method !== "GET" && request.method !== "HEAD") {
        init.body = request.body;
        init.duplex = "half";
      }
      return fetch(target, init);
    }
    return env.ASSETS.fetch(request);
  },
};
