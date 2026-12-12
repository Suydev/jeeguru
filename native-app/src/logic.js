/* Pure decisions for the shell: versions, update manifest, sign-in return,
   plain-words errors. No links, no DOM — testable in plain node. */
(function (root) {
  "use strict";

  function parseVersion(v) {
    if (typeof v !== "string") return null;
    var m = v.trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }
  // -1 / 0 / 1, or null if either side is not a plain x.y.z version.
  function compareVersions(a, b) {
    var pa = parseVersion(a), pb = parseVersion(b);
    if (!pa || !pb) return null;
    for (var i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
    return 0;
  }

  /* Signed update manifest — shape check only. Trust comes from the
     signature: a manifest without one, or naming the wrong key, is refused.
     Real signature checking (Ed25519) is injected by the native layer;
     without a verifier nothing is trusted. Plan: UPDATE-PLAN.md. */
  function validateManifest(m, config) {
    if (!m || typeof m !== "object") return "not an object";
    if (!parseVersion(m.version)) return "bad version";
    if (m.minVersion !== undefined && !parseVersion(m.minVersion)) return "bad minVersion";
    if (!Array.isArray(m.notes) || m.notes.some(function (n) { return typeof n !== "string"; }))
      return "bad notes";
    if (typeof m.signature !== "string" || !m.signature) return "unsigned manifest refused";
    if (!config.updatePublicKeyId || m.keyId !== config.updatePublicKeyId)
      return "manifest signed by unknown key refused";
    if (m.artifact !== undefined) {
      var a = m.artifact;
      if (!a || typeof a.url !== "string" || typeof a.sha256 !== "string" ||
          !/^[0-9a-f]{64}$/i.test(a.sha256) || !(a.size > 0)) return "bad artifact";
    }
    return null; // shape is fine; signature still must verify
  }

  /* Decide what the update card should do.
     verify(manifest) -> true only if the signature really checks out. */
  function decideUpdate(manifest, config, opts) {
    opts = opts || {};
    var problem = validateManifest(manifest, config);
    if (problem) return { action: "ignore", reason: problem };
    if (typeof opts.verify !== "function" || !opts.verify(manifest))
      return { action: "ignore", reason: "signature not verified" };
    var newer = compareVersions(manifest.version, config.version);
    if (newer === null || newer <= 0) return { action: "none", reason: "already latest" };
    var mandatory = manifest.minVersion &&
      compareVersions(config.version, manifest.minVersion) < 0;
    if (!mandatory && opts.snoozedUntil && opts.now < opts.snoozedUntil &&
        opts.snoozedVersion === manifest.version)
      return { action: "snoozed", version: manifest.version };
    return {
      action: "show", version: manifest.version, notes: manifest.notes,
      mandatory: !!mandatory, artifact: manifest.artifact || null
    };
  }

  /* Sign-in return: only our own scheme + auth/callback, one-time code,
     matching state. Anything else is refused, never followed. */
  function parseAuthRedirect(url, config, expectedState) {
    var u;
    try { u = new URL(url); } catch (e) { return { ok: false, error: "bad return link" }; }
    if (u.protocol !== config.authScheme + ":") return { ok: false, error: "wrong scheme" };
    if (u.hostname !== "auth" || u.pathname !== "/callback")
      return { ok: false, error: "wrong return place" };
    var err = u.searchParams.get("error");
    if (err) return { ok: false, error: err === "cancelled" ? "cancelled" : "sign-in failed" };
    var code = u.searchParams.get("code");
    if (!code) return { ok: false, error: "no code in return link" };
    if (expectedState && u.searchParams.get("state") !== expectedState)
      return { ok: false, error: "state mismatch — return link refused" };
    return { ok: true, code: code };
  }

  // Plain words for the student; never raw technical text.
  function plainError(kind) {
    switch (kind) {
      case "offline": return "You are offline. Check your internet, then tap Try again.";
      case "timeout": return "This is taking too long. Check your internet, then tap Try again.";
      case "cancelled": return "Sign-in was cancelled. You can try again any time.";
      case "sign-in failed": return "Sign-in did not work. Please try again.";
      default: return "Something did not work. Please try again.";
    }
  }

  var api = { parseVersion: parseVersion, compareVersions: compareVersions,
    validateManifest: validateManifest, decideUpdate: decideUpdate,
    parseAuthRedirect: parseAuthRedirect, plainError: plainError };
  root.JEEGURU_LOGIC = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
