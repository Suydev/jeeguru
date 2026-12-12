/* JEE Guru app config — THE ONLY file in src/ allowed to contain links.
   Every address the app uses lives here. To move a domain, change it here
   (later: CI generates this file from build variables; same shape).
   No other file may hard-code a link — the node test enforces this. */
(function (root) {
  "use strict";
  var config = {
    appName: "JEE Guru",
    version: "0.1.0",            // keep in step with src-tauri/tauri.conf.json
    versionCode: 1,
    channel: "sideload",         // sideload | play | desktop | dev

    // Where the study app itself lives (opened from this shell).
    webBase: "https://jeeguru.dpdns.org",
    // Server doorway for sign-in exchange and other app calls.
    apiBase: "https://jeeguru.vercel.app",
    // Study data shelves (notes / figures / images), tried in order.
    dataBase: ["https://jeeguru-data.pages.dev"],
    diaBase: "https://jeeguru-dia.pages.dev",
    imgBase: ["https://jeeguru-img-1.pages.dev", "https://jeeguru-img-2.pages.dev"],

    // Sign-in: start in the system browser (Google blocks sign-in inside
    // app web views), come back through this deep link with a one-time code.
    // NOTE: these two server paths are the planned app routes; the server
    // side is still owed — until then sign-in shows a plain-words error.
    authScheme: "jeeguru",
    authReturn: "jeeguru://auth/callback",
    authStartPath: "/api/auth/google?app=1",
    authExchangePath: "/api/auth/app-exchange",

    // Updates: signed manifest mirrors, tried in order. Empty = update
    // check stays off (honest stub) until a signed manifest is published.
    // See UPDATE-PLAN.md beside this folder for the signing plan.
    updateManifestUrls: [],
    updatePublicKeyId: "",       // key id the manifest signature must name
    updateCheckHours: 6,
    updateSnoozeHours: 24,

    supportPath: "/support",
    privacyPath: "/privacy"
  };
  root.JEEGURU_CONFIG = config;
  if (typeof module !== "undefined" && module.exports) module.exports = config;
})(typeof window !== "undefined" ? window : globalThis);
