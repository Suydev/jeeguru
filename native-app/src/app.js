/* Shell wiring. Every address comes from config.js — none written here. */
(function () {
  "use strict";
  var config = window.JEEGURU_CONFIG, logic = window.JEEGURU_LOGIC;
  var $ = function (id) { return document.getElementById(id); };
  var status = $("status"), offlineBox = $("offline");

  function say(text) { status.textContent = text || ""; }
  function showOffline(kind) {
    $("offline-text").textContent = logic.plainError(kind || "offline");
    offlineBox.hidden = false;
  }
  function hideOffline() { offlineBox.hidden = true; }
  function isOffline() { return navigator.onLine === false; }

  // Fetch that gives up instead of hanging forever on a weak network.
  function fetchWithTimeout(url, options, ms) {
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, ms || 10000);
    options = options || {}; options.signal = ctl.signal;
    return fetch(url, options).finally(function () { clearTimeout(timer); });
  }
  function netErrorKind(e) {
    if (isOffline()) return "offline";
    return e && e.name === "AbortError" ? "timeout" : "offline";
  }

  /* ---- Open the study app ---- */
  function openApp() {
    if (isOffline()) { showOffline("offline"); return; }
    hideOffline(); say("Opening…");
    location.assign(config.webBase);
  }
  $("open").addEventListener("click", openApp);
  $("retry").addEventListener("click", function () {
    if (isOffline()) { showOffline("offline"); return; }
    hideOffline(); say("");
    checkForUpdate();
  });
  window.addEventListener("offline", function () { showOffline("offline"); });
  window.addEventListener("online", hideOffline);
  if (isOffline()) showOffline("offline");

  /* ---- Sign-in: system browser out, deep link back ---- */
  function randomState() {
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }
  $("signin").addEventListener("click", function () {
    if (isOffline()) { showOffline("offline"); return; }
    var state = randomState();
    try { sessionStorage.setItem("jeeguru-auth-state", state); } catch (e) { /* private mode */ }
    var url = config.apiBase + config.authStartPath +
      (config.authStartPath.indexOf("?") >= 0 ? "&" : "?") +
      "return=" + encodeURIComponent(config.authReturn) +
      "&state=" + encodeURIComponent(state);
    say("Opening sign-in in your browser…");
    // Native shell opens the system browser; plain browser falls back to a tab.
    if (window.JEEGURU_OPEN_EXTERNAL) window.JEEGURU_OPEN_EXTERNAL(url);
    else window.open(url, "_blank", "noopener");
  });

  function handleAuthReturn(url) {
    var expected = null;
    try { expected = sessionStorage.getItem("jeeguru-auth-state"); } catch (e) { /* ignore */ }
    var parsed = logic.parseAuthRedirect(url, config, expected);
    if (!parsed.ok) { say(logic.plainError(parsed.error)); return; }
    if (isOffline()) { showOffline("offline"); return; }
    say("Signing you in…");
    fetchWithTimeout(config.apiBase + config.authExchangePath, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: parsed.code })
    }).then(function (res) {
      if (!res.ok) throw new Error("exchange refused");
      try { sessionStorage.removeItem("jeeguru-auth-state"); } catch (e) { /* ignore */ }
      say("Signed in. Opening JEE Guru…");
      openApp();
    }).catch(function (e) {
      // Server route is still owed; say so in plain words, never raw errors.
      if (netErrorKind(e) === "timeout") showOffline("timeout");
      else say(logic.plainError("sign-in failed"));
    });
  }
  // Native deep-link plugin delivers the return here; also accept a
  // same-page event so the flow can be tested in a plain browser.
  window.addEventListener("jeeguru-deep-link", function (e) {
    if (e.detail && e.detail.url) handleAuthReturn(e.detail.url);
  });
  if (window.__TAURI__ && window.__TAURI__.event) {
    window.__TAURI__.event.listen("deep-link", function (e) {
      var urls = Array.isArray(e.payload) ? e.payload : [e.payload];
      urls.forEach(function (u) { if (typeof u === "string") handleAuthReturn(u); });
    });
  }

  /* ---- Update check (stub until a signed manifest is published) ---- */
  var pendingUpdate = null;
  function showUpdateCard(decision) {
    // Never interrupt study: if the app says it is busy, ask again later.
    if (document.body.dataset.busy === "1") {
      setTimeout(function () { showUpdateCard(decision); }, 30000);
      return;
    }
    pendingUpdate = decision;
    $("update-title").textContent = decision.mandatory
      ? "Please update JEE Guru to keep studying"
      : "New JEE Guru version " + decision.version;
    var list = $("update-notes"); list.textContent = "";
    decision.notes.forEach(function (note) {
      var li = document.createElement("li"); li.textContent = note; list.appendChild(li);
    });
    $("update-later").hidden = decision.mandatory;
    $("update-card").hidden = false;
  }
  $("update-later").addEventListener("click", function () {
    if (pendingUpdate) {
      try {
        localStorage.setItem("jeeguru-update-snooze", JSON.stringify({
          version: pendingUpdate.version,
          until: Date.now() + config.updateSnoozeHours * 3600 * 1000
        }));
      } catch (e) { /* ignore */ }
    }
    $("update-card").hidden = true;
  });
  $("update-now").addEventListener("click", function () {
    // Download/install is native work (see UPDATE-PLAN.md); the shell only
    // hands the verified artifact to it, never downloads by itself.
    if (pendingUpdate && pendingUpdate.artifact && window.JEEGURU_INSTALL_UPDATE) {
      say("Downloading the update…");
      window.JEEGURU_INSTALL_UPDATE(pendingUpdate.artifact);
    } else {
      say("Update is not ready in this build yet.");
    }
  });

  function checkForUpdate() {
    if (!config.updateManifestUrls.length || isOffline()) return; // stub: off
    var snooze = {};
    try { snooze = JSON.parse(localStorage.getItem("jeeguru-update-snooze") || "{}"); }
    catch (e) { snooze = {}; }
    var tryMirror = function (i) {
      if (i >= config.updateManifestUrls.length) return;
      fetchWithTimeout(config.updateManifestUrls[i], {}, 8000)
        .then(function (res) { if (!res.ok) throw new Error("bad manifest"); return res.json(); })
        .then(function (manifest) {
          var decision = logic.decideUpdate(manifest, config, {
            now: Date.now(), snoozedUntil: snooze.until, snoozedVersion: snooze.version,
            // Signature checking lives in the native layer; without it the
            // manifest is not trusted and no card is shown.
            verify: window.JEEGURU_VERIFY_MANIFEST || null
          });
          if (decision.action === "show") showUpdateCard(decision);
        })
        .catch(function () { tryMirror(i + 1); }); // quiet: never block study
    };
    tryMirror(0);
  }
  // After first paint, then on the config cadence; never blocking opening.
  setTimeout(checkForUpdate, 1500);
  setInterval(checkForUpdate, config.updateCheckHours * 3600 * 1000);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) checkForUpdate();
  });
})();
