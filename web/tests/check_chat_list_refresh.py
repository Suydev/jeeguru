#!/usr/bin/env python3
"""Browser proof that Past chats refreshes when the sign-in sync lands late
(Round 20, Bug 1 — R7's open staleness item).

The shell mounts the chat list from localStorage at mount time. The sign-in
gate awaits syncOnSignIn() before mounting — but a 4 s timer mounts the
Shell first when sync is slow. The sync then writes the merged cloud chats
into localStorage, yet nothing ever refreshes the in-memory list: Past chats
keeps showing the pre-sync state (empty on a fresh sign-in) until the next
local save or a reload. The sheet reads the store's state, not localStorage,
so opening it AFTER the sync lands still shows the stale list on unfixed
code — no timing race is needed.

Run with the venv python that has playwright (see NOTES.md).
Serves vite preview on 127.0.0.1:4192 and stubs /api/**, so no model lane
or cloud DB is needed. The sync pull is delayed 8 s so the 4 s timer fires
first — the production shape of a slow network.
"""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent.parent
BASE = "http://127.0.0.1:4192"
RESULTS: list[tuple[str, bool, str]] = []

T0 = 1_700_000_000_000
ISO = "2026-12-10T00:00:00.000Z"
ACCOUNT_ID = "refresh-check"


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, bool(ok), detail))
    print(("PASS" if ok else "FAIL") + "  " + name + ("  " + detail if detail else ""), flush=True)


def exchange(q: str, a: str) -> dict:
    return {
        "id": 1,
        "question": q,
        "modeLabel": "Adaptive",
        "scopeLabel": "Notes + PYQ",
        "modeKey": "adaptive",
        "scopeKey": "notes-pyq",
        "phase": "done",
        "statusText": "",
        "orbState": "idle",
        "ctx": None,
        "variants": [a],
        "variantIdx": 0,
        "liveText": "",
        "regenerating": False,
        "pyqChoice": [],
        "errorMessage": None,
        "openedKeys": [],
    }


def cloud_chat(cid: str, title: str, q: str, a: str):
    chat = {
        "id": cid,
        "payload": None,
        "title": title,
        "createdAt": ISO,
        "updatedAt": ISO,
        "deletedAt": None,
    }
    ex = {
        "id": f"{cid}:1",
        "chatId": cid,
        "seq": 1,
        "payload": exchange(q, a),
        "updatedAt": ISO,
    }
    return chat, ex


CHATS, EXS = zip(
    *[
        cloud_chat("cloud-1", "CLOUDCHAT alpha photons", "What is a photon?", "A photon is a quantum of light."),
        cloud_chat("cloud-2", "CLOUDCHAT beta entropy", "What is entropy?", "Entropy measures disorder."),
    ]
)
CHATS = list(CHATS)
EXS = list(EXS)

# The fixed store scopes the index key by account; the unfixed store uses
# the bare key. Read every chat-index key so the gate works on both trees.
INDEX_KEYS = ["jeeguru:chats:v2", f"jeeguru:chats:v2:{ACCOUNT_ID}"]
INDEX_READ = """() => {
  let total = 0
  const titles = []
  for (const k of %s) {
    try {
      const rows = JSON.parse(localStorage.getItem(k) || '[]')
      total += rows.length
      for (const r of rows) titles.push(r.title)
    } catch {}
  }
  return { total, titles }
}""" % json.dumps(INDEX_KEYS)


def wait_http(timeout: float = 40) -> bool:
    start = time.time()
    while time.time() - start < timeout:
        try:
            with urllib.request.urlopen(BASE, timeout=2) as response:
                if response.status < 500:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def run() -> None:
    proc = subprocess.Popen(
        [str(WEB / "node_modules/.bin/vite"), "preview", "--host", "127.0.0.1", "--port", "4192", "--strictPort"],
        cwd=WEB,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    try:
        if not wait_http():
            check("preview starts", False)
            return
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            landed = {"chats": None}

            def api(route) -> None:
                url = route.request.url
                if "/api/auth/session" in url:
                    route.fulfill(status=200, content_type="application/json", body=json.dumps({
                        "authenticated": True,
                        "account": {"id": ACCOUNT_ID, "name": "Refresh Check"},
                        "expiresAt": "2099-01-01T00:00:00Z",
                    }))
                elif "/api/sync/chats" in url and route.request.method == "GET":
                    # Slow sync: the 4 s shell timer fires first.
                    time.sleep(8)
                    landed["chats"] = time.time()
                    route.fulfill(status=200, content_type="application/json", body=json.dumps({
                        "collection": "chats", "serverNow": ISO, "records": CHATS,
                    }))
                elif "/api/sync/exchanges" in url and route.request.method == "GET":
                    time.sleep(8)
                    route.fulfill(status=200, content_type="application/json", body=json.dumps({
                        "collection": "exchanges", "serverNow": ISO, "records": EXS,
                    }))
                elif "/api/sync/" in url:
                    if route.request.method == "GET":
                        coll = url.split("/api/sync/")[1].split("?")[0]
                        route.fulfill(status=200, content_type="application/json", body=json.dumps({
                            "collection": coll, "serverNow": ISO, "records": [],
                        }))
                    else:
                        body = json.loads(route.request.post_data or "{}")
                        coll = url.split("/api/sync/")[1].split("?")[0]
                        route.fulfill(status=200, content_type="application/json", body=json.dumps({
                            "collection": coll, "serverNow": ISO,
                            "accepted": body.get("records", []),
                        }))
                else:
                    route.fulfill(status=200, content_type="application/json", body="{}")

            page.route("**/api/**", api)
            t_start = time.time()
            page.goto(BASE, wait_until="domcontentloaded", timeout=30000)
            composer = page.get_by_placeholder("Ask a Physics, Chemistry or Maths question…")
            composer.wait_for(timeout=15000)
            t_shell = time.time() - t_start
            print(f"shell mounted after {t_shell:.1f} s (sync still in flight)", flush=True)

            # Wait for the sync to land in localStorage (proves the merge
            # happened) — the shell mounted before it.
            deadline = time.time() + 40
            merged = None
            while time.time() < deadline:
                merged = page.evaluate(INDEX_READ)
                if merged["total"] == 2:
                    break
                time.sleep(0.5)
            t_land = time.time() - t_start
            check("sync landed in localStorage after the shell mounted",
                  landed["chats"] is not None and t_land > t_shell,
                  f"landed at {t_land:.1f} s, shell at {t_shell:.1f} s")
            check("sync merged both cloud chats locally",
                  merged is not None and merged["total"] == 2,
                  f"index: {merged}")

            # Open Past chats AFTER the sync landed. The sheet reads the
            # store's in-memory list, not localStorage — on unfixed code
            # it still shows the pre-sync empty state; on fixed code the
            # subscription refreshed it. No reload, no local save.
            time.sleep(1.5)
            page.locator('nav[aria-label="App"]').get_by_role("button", name="Past chats").click()
            sheet = page.locator('[data-slot="sheet-content"]')
            sheet.wait_for(state="attached", timeout=30000)
            # Row buttons start with the title; the per-row options button
            # is labelled "Options for chat: <title>", so an anchored
            # pattern matches only the row itself (a substring match
            # would double-count, and the row name also carries the date).
            import re

            row_a = sheet.get_by_role("button", name=re.compile(r"^CLOUDCHAT alpha photons"))
            row_b = sheet.get_by_role("button", name=re.compile(r"^CLOUDCHAT beta entropy"))
            check("Past chats refreshes when the late sync lands (no reload)",
                  row_a.count() == 1 and row_b.count() == 1,
                  f"rows alpha={row_a.count()} beta={row_b.count()}; sheet text: {sheet.inner_text()[:300]!r}")
            if row_a.count() == 1:
                row_a.click()
                page.get_by_text("A photon is a quantum of light.", exact=False).wait_for(timeout=10000)
                check("merged chat reopens with its answer", True)
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    run()
    failed = [name for name, ok, _ in RESULTS if not ok]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} chat-list-refresh checks passed")
    if failed:
        print("Failed: " + ", ".join(failed))
        sys.exit(1)
