"""Route-level smoke test for jeeguru.webapp — runs anywhere, no notes data.

Builds the one-file synthetic index (from test_synthetic), starts the real
webapp subprocess pointed at it via JEEGURU_DATA_DIR, and exercises every
route: health, stats, formulas, recent, page, providers, config, answer,
cards (add/grade/delete), the SSE chat stream, and static serving::

    python tests/test_webapp_routes.py
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from test_synthetic import make_index  # noqa: E402

PORT = 8619
BASE = f"http://127.0.0.1:{PORT}"


def req(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(
        BASE + path, data=data, method=method,
        headers={"Content-Type": "application/json"} if data else {})
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            raw = resp.read()
            ctype = resp.headers.get("Content-Type", "")
            if "json" in ctype:
                return resp.status, json.loads(raw)
            return resp.status, raw
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read())
        except Exception:
            return e.code, None


def main():
    with tempfile.TemporaryDirectory() as td:
        data_dir = Path(td)
        make_index(data_dir)
        env = dict(os.environ, JEEGURU_DATA_DIR=str(data_dir),
                   JEEGURU_CONFIG=str(data_dir / "config.json"),
                   JEEGURU_PORT=str(PORT))
        p = subprocess.Popen(
            [sys.executable, "-m", "jeeguru.webapp"], cwd=str(ROOT), env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            # wait for the server to bind
            for _ in range(50):
                try:
                    req("GET", "/api/health")
                    break
                except Exception:
                    time.sleep(0.1)
            else:
                raise RuntimeError("webapp never came up")

            # --- health ---
            code, h = req("GET", "/api/health")
            assert code == 200 and h["ok"] and h["service"] == "jeeguru-web", h
            assert h["index"]["files"] == 4 and h["index_ok"], h
            assert h["llm"]["configured"] is False, h
            assert "uptime_s" in h, h
            print("health: PASS")

            # --- stats / topics still fine ---
            code, s = req("GET", "/api/stats")
            assert code == 200 and s["files"] == 4, s
            kinds = {k["kind"]: k["c"] for k in s["by_kind"]}
            assert kinds.get("pyq") == 3, s
            print("stats: PASS")

            # --- malformed inputs answer 400, never drop the connection ---
            code, t = req("GET", "/api/tracker?days=abc")
            assert code == 400 and "days must be an integer" in t.get("error", ""), t
            code, t = req("GET", "/api/tracker?days=7")
            assert code == 200, t
            import socket as _socket
            s = _socket.create_connection(("127.0.0.1", PORT), timeout=10)
            try:
                s.sendall(b"POST /api/pyq/drill HTTP/1.1\r\nHost: x\r\n"
                          b"Content-Type: application/json\r\n"
                          b"Content-Length: abc\r\n\r\n{}")
                head = s.recv(4096)
            finally:
                s.close()
            assert head.startswith(b"HTTP/1.0 400") or head.startswith(b"HTTP/1.1 400"), head
            print("malformed inputs: PASS")

            # --- page text (pages table stores 0-based; API is 1-based) ---
            code, pg = req("GET", "/api/page?file=rotation.pdf&page=3")
            assert code == 200 and "inertia" in pg["text"], pg
            code, _ = req("GET", "/api/page?file=nope.pdf&page=1")
            assert code == 404
            code, _ = req("GET", "/api/page?file=rotation.pdf&page=0")
            assert code == 400
            print("page: PASS")

            # --- formulas harvest (unrouted before; now live) ---
            code, f = req("GET", "/api/formulas?q=moment%20of%20inertia&k=3")
            assert code == 200 and f["topic"] == "moment of inertia", f
            assert isinstance(f["sections"], list), f
            print("formulas: PASS (sections:", len(f["sections"]), ")")

            # --- pyq: past-year questions + official keys (kind='pyq') ---
            code, pq = req("GET", "/api/pyq?q=rolling%20cylinder&k=5")
            assert code == 200 and pq["questions"], pq
            assert pq["questions"][0]["qid"] == "bank-rolling", pq
            assert "file" not in pq["questions"][0], pq
            assert pq["years"].get("2024") == 1, pq
            code, pq2 = req("GET", "/api/pyq?q=")
            assert code == 200 and pq2["passages"] == [] and "hint" in pq2, pq2
            code, pq3 = req("GET", "/api/pyq?q=moment%20of%20inertia")
            assert code == 200 and pq3["passages"] == [], pq3  # note-only topic
            print("pyq: PASS")

            # --- config: GET + POST with new keys + bogus key rejected ---
            code, c = req("GET", "/api/config")
            assert code == 200 and "top_k" in c, c
            code, c2 = req("POST", "/api/config",
                           {"llm_temperature": 0.7, "top_k": "5",
                            "not_allowed": "x", "llm_max_tokens": "512"})
            assert code == 200 and c2["ok"], c2
            code, c3 = req("GET", "/api/config")
            assert c3["llm_temperature"] == 0.7, c3          # coerced float
            assert c3["top_k"] == 5 and c3["llm_max_tokens"] == 512, c3
            assert "not_allowed" not in c3, c3
            print("config: PASS")

            # --- providers (no LLM configured) ---
            code, pr = req("GET", "/api/providers")
            assert code == 200 and pr["ok"] is False, pr
            print("providers: PASS")

            # --- one-shot JSON answer (no LLM → note + passages) ---
            code, a = req("POST", "/api/answer", {"question": "moment of inertia"})
            assert code == 200 and a["answer"] is None and a["note"], a
            assert a["passages"], a
            code, a2 = req("POST", "/api/answer", {"question": "  "})
            assert code == 400, a2
            for mode in ("quick", "deep"):
                code, deep = req("POST", "/api/answer", {
                    "question": "moment of inertia", "mode": mode, "kind": "notes"})
                assert code == 200 and deep["passages"], deep
                assert deep["mode"] == mode and deep["kind"] == "notes", deep
                assert deep["evidence"]["label"] == "UNASSESSED", deep
                assert deep["query_variants"] and "elapsed_ms" in deep, deep
                assert deep["pyq"] == [], deep
            code, empty = req("POST", "/api/answer", {
                "question": "xyznonexistent", "mode": "deep", "kind": "notes"})
            assert code == 200 and empty["evidence"]["label"] == "EMPTY", empty
            # Empty optional controls fall back to defaults, not a 400.
            code, default = req("POST", "/api/answer",
                                {"question": "moment of inertia", "mode": "",
                                 "kind": ""})
            assert code == 200 and default["mode"] == "auto", default
            assert default["kind"] is None, default
            for path in ("/api/chat", "/api/answer"):
                for payload in ({"question": " "}, {"question": "q", "mode": "bad"},
                                {"question": "q", "kind": "bad"}, []):
                    assert req("POST", path, payload)[0] == 400
            print("answer + depth/scope validation: PASS")

            # --- SSE chat (no LLM → context + no_llm + done) ---
            r = urllib.request.Request(
                BASE + "/api/chat",
                data=json.dumps({"question": "moment of inertia"}).encode(),
                method="POST", headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(r, timeout=30) as resp:
                body = resp.read().decode()
            events = [ln.split(": ", 1)[1] for ln in body.splitlines()
                      if ln.startswith("event: ")]
            assert events[0] == "status", events
            assert [e for e in events if e != "status"] == ["context", "no_llm", "done"], events
            ctx = json.loads(body.split("event: context\ndata: ", 1)[1]
                             .split("\n\n", 1)[0])
            assert "pyq" in ctx, ctx  # enrichment slot present, [] when quiet
            print("chat SSE (no_llm): PASS", events)

            # --- cards: add → grade → delete (POST + DELETE) ---
            code, card = req("POST", "/api/cards",
                             {"question": "define moment of inertia",
                              "answer": "I = sum m r^2", "file": "rotation.pdf",
                              "page": 2, "topic": "Rotation"})
            assert code == 200 and card["ok"] and card["id"], card
            cid = card["id"]
            code, g = req("POST", "/api/cards",
                          {"action": "grade", "id": cid, "score": 4})
            assert code == 200 and g["card"]["interval"] >= 1, g
            code, d = req("POST", "/api/cards", {"action": "delete", "id": cid})
            assert code == 200 and d["deleted"], d
            code, d2 = req("DELETE", f"/api/cards?id={cid}")
            assert code == 404 and d2["deleted"] is False, d2
            print("cards add/grade/delete: PASS")

            # --- recent queries (chat + answer logged above) ---
            code, rc = req("GET", "/api/recent?limit=5")
            assert code == 200 and rc["queries"], rc
            assert any("moment of inertia" in q["question"]
                       for q in rc["queries"]), rc
            print("recent: PASS", len(rc["queries"]), "queries")

            # --- tts: validation + linearised text mode (no network) ---
            code, t = req("POST", "/api/tts", {"text": "   "})
            assert code == 400 and "error" in t, t
            code, t = req("POST", "/api/tts", {
                "text": "The ratio is $\\frac{1}{3}$ (NOTES.pdf, p.21).",
                "mode": "text"})
            assert code == 200 and t["ok"], t
            assert t["text"] == "The ratio is one third.", t
            assert t["voice"] == "en-IN-NeerjaNeural", t
            print("tts validation + text mode: PASS")

            # --- static + index ---
            code, idx = req("GET", "/")
            assert code == 200 and b"JEE Notes RAG" in idx, "index.html broken"
            for asset in ("/static/css/research.css", "/static/js/research.js"):
                assert req("GET", asset)[0] == 200, asset
            assert b'Deep research' in idx and b'aria-label="Your question"' in idx
            print("static: PASS")

            print("\nALL WEBAPP ROUTE TESTS PASS")
        finally:
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()


if __name__ == "__main__":
    main()
