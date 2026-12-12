"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const src = path.join(__dirname, "..", "src");
const config = require(path.join(src, "config.js"));
const logic = require(path.join(src, "logic.js"));

test("no hard-coded links outside config.js", () => {
  const linkLike = /(https?:\/\/|jeeguru:\/\/|[a-z0-9-]+\.(org|app|dev|co|com)\b)/i;
  for (const f of fs.readdirSync(src)) {
    if (f === "config.js") continue;
    const body = fs.readFileSync(path.join(src, f), "utf8");
    assert.ok(!linkLike.test(body), `${f} contains a hard-coded link`);
  }
  assert.match(config.webBase, /^https:\/\//);
  assert.strictEqual(config.authReturn, "jeeguru://auth/callback");
});

test("responsive breakpoints + touch targets present", () => {
  const css = fs.readFileSync(path.join(src, "styles.css"), "utf8");
  assert.match(css, /@media \(min-width: 600px\)/);   // tablet
  assert.match(css, /@media \(min-width: 1024px\)/);  // desktop
  assert.match(css, /min-height: 48px/);              // touch target
  assert.match(css, /safe-area-inset/);
  const html = fs.readFileSync(path.join(src, "index.html"), "utf8");
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /id="update-card"/);
  assert.match(html, /id="offline"/);
});

test("version compare", () => {
  assert.strictEqual(logic.compareVersions("0.2.0", "0.1.9"), 1);
  assert.strictEqual(logic.compareVersions("1.0.0", "1.0.0"), 0);
  assert.strictEqual(logic.compareVersions("bad", "1.0.0"), null);
});

const cfg = { ...config, version: "0.1.0", updatePublicKeyId: "key-1" };
const manifest = {
  version: "0.2.0", minVersion: "0.1.0", notes: ["Faster opening"],
  keyId: "key-1", signature: "sig",
  artifact: { url: "x", size: 10, sha256: "a".repeat(64) }
};

test("update: unsigned / wrong key / unverified all refused", () => {
  const yes = () => true;
  assert.strictEqual(logic.decideUpdate({ ...manifest, signature: "" }, cfg, { verify: yes }).action, "ignore");
  assert.strictEqual(logic.decideUpdate({ ...manifest, keyId: "evil" }, cfg, { verify: yes }).action, "ignore");
  assert.strictEqual(logic.decideUpdate(manifest, cfg, {}).action, "ignore"); // no verifier
  assert.strictEqual(logic.decideUpdate(manifest, cfg, { verify: () => false }).action, "ignore");
});

test("update: newer shows, same hides, snooze holds, mandatory overrides snooze", () => {
  const yes = () => true, now = 1000;
  assert.strictEqual(logic.decideUpdate(manifest, cfg, { verify: yes, now }).action, "show");
  assert.strictEqual(logic.decideUpdate({ ...manifest, version: "0.1.0" }, cfg, { verify: yes, now }).action, "none");
  const snoozed = { verify: yes, now, snoozedUntil: 2000, snoozedVersion: "0.2.0" };
  assert.strictEqual(logic.decideUpdate(manifest, cfg, snoozed).action, "snoozed");
  const mandatory = logic.decideUpdate({ ...manifest, minVersion: "0.2.0" }, cfg, snoozed);
  assert.strictEqual(mandatory.action, "show");
  assert.strictEqual(mandatory.mandatory, true);
});

test("sign-in return: only our scheme/place, code + state checked", () => {
  const ok = logic.parseAuthRedirect("jeeguru://auth/callback?code=abc&state=s1", config, "s1");
  assert.deepStrictEqual(ok, { ok: true, code: "abc" });
  for (const bad of [
    "https://auth/callback?code=abc&state=s1",
    "jeeguru://evil/callback?code=abc&state=s1",
    "jeeguru://auth/callback?state=s1",
    "jeeguru://auth/callback?code=abc&state=wrong",
    "not a url"
  ]) assert.strictEqual(logic.parseAuthRedirect(bad, config, "s1").ok, false, bad);
  assert.strictEqual(
    logic.parseAuthRedirect("jeeguru://auth/callback?error=cancelled", config, "s1").error,
    "cancelled");
});

test("offline error is plain words with a next step", () => {
  assert.match(logic.plainError("offline"), /offline.*Try again/i);
  assert.ok(!/fetch|network error|ERR_/i.test(logic.plainError("offline")));
});
