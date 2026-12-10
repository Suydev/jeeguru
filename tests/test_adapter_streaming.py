#!/usr/bin/env python3
"""SPEED round proof: the Vercel adapter must stream, not buffer.

Serves the REAL ``vercel_app.app`` on a threaded wsgiref server and reads it
with a chunk-timing client (brief/measure.py pattern: timestamp every raw
chunk and every parsed SSE frame). Run directly by gate.sh.

1. bridge: a handler flushing 6 SSE frames 30 ms apart must arrive as >=4
   chunks spread over time. The pristine adapter (BytesIO + ``[body]``)
   delivers 1 chunk at the end, so this FAILS there.
2. real ask: the real jeeguru handler + a local fake streaming LLM: planning
   < 0.5 s, context after retrieval, deltas spread, no Content-Length.
3. search TTFB: first vs warm /api/search after the import-time warm-up.
"""
from __future__ import annotations

import http.client
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

# The adapter writes its own runtime config (live LLM lane by default) and
# re-points JEEGURU_CONFIG at it; pin a no-LLM lane before importing so no
# search or warm-up ever reaches a real model. The real-ask proof patches
# config.load to a local fake LLM explicitly.
os.environ["JEEGURU_LLM_BASE_URL"] = ""

import vercel_app  # noqa: E402


class _TWSGIServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class _Quiet(WSGIRequestHandler):
    def log_message(self, *a, **k):
        pass


def _serve():
    httpd = make_server("127.0.0.1", 0, vercel_app.app,
                        server_class=_TWSGIServer, handler_class=_Quiet)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def _fetch(port, method, path, body=None):
    hdrs = {"Accept": "text/event-stream"}
    if body is not None:
        hdrs.update({"Content-Type": "application/json",
                     "Content-Length": str(len(body))})
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
    t0 = time.perf_counter()
    conn.request(method, path, body=body, headers=hdrs)
    resp = conn.getresponse()
    t_headers = time.perf_counter() - t0
    chunks, frames, buf = [], [], b""
    while True:
        data = resp.read1(65536)
        if not data:
            break
        now = round(time.perf_counter() - t0, 4)
        chunks.append((now, len(data)))
        buf += data
        while b"\n\n" in buf:
            frame, buf = buf.split(b"\n\n", 1)
            ev, stage = "?", None
            for line in frame.decode("utf-8", "replace").split("\n"):
                if line.startswith("event:"):
                    ev = line[6:].strip()
                elif line.startswith("data:"):
                    try:
                        stage = json.loads(line[5:]).get("stage")
                    except Exception:
                        pass
            frames.append({"t": now, "event": ev, "stage": stage})
    conn.close()
    return {"status": resp.status, "t_headers": round(t_headers, 4),
            "headers": {k.lower(): v for k, v in resp.getheaders()},
            "chunks": chunks, "frames": frames}


class _SixFrames(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    FRAMES = [b'event: status\ndata: {"stage":"planning"}\n\n',
              b'event: status\ndata: {"stage":"searching"}\n\n',
              b'event: context\ndata: {"passages":[]}\n\n',
              b'event: delta\ndata: {"t":"alpha "}\n\n',
              b'event: delta\ndata: {"t":"beta"}\n\n',
              b'event: done\ndata: {}\n\n']

    def log_message(self, *a, **k):
        pass

    def do_POST(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        for f in self.FRAMES:
            self.wfile.write(f)
            self.wfile.flush()
            time.sleep(0.03)


def prove_bridge():
    orig = vercel_app._Handler
    vercel_app._Handler = _SixFrames
    httpd, port = _serve()
    try:
        r = _fetch(port, "POST", "/api/chat", b"{}")
    finally:
        httpd.shutdown()
        vercel_app._Handler = orig
    ch, fr = r["chunks"], r["frames"]
    spread = ch[-1][0] - ch[0][0] if ch else 0.0
    print(f"[bridge] headers={r['t_headers']}s chunks={len(ch)} "
          f"spread={spread:.3f}s times={[t for t, _ in ch]}")
    assert r["status"] == 200
    assert r["headers"].get("content-type") == "text/event-stream"
    assert "content-length" not in r["headers"], r["headers"]
    assert len(ch) >= 4, f"buffered: {len(ch)} chunk(s) (pristine adapter = 1)"
    assert ch[0][0] < 0.5 and spread >= 0.1, (ch[0][0], spread)
    assert fr[0]["stage"] == "planning"


class _FakeLLM(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    LINES = ["Young double slit interference.\n",
             "Fringe width beta = lambda D / d.\n",
             "lambda is the wavelength,\n",
             "D the slit-to-screen distance,\n",
             "d the slit separation.\n"]

    def log_message(self, *a, **k):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for line in self.LINES:
            msg = {"choices": [{"delta": {"content": line}}]}
            self.wfile.write(b"data: " + json.dumps(msg).encode() + b"\n\n")
            self.wfile.flush()
            time.sleep(0.08)
        self.wfile.write(b"data: [DONE]\n\n")
        self.wfile.flush()


def prove_real_ask():
    from jeeguru import config, webapp
    llm = ThreadingHTTPServer(("127.0.0.1", 0), _FakeLLM)
    llm.daemon_threads = True
    threading.Thread(target=llm.serve_forever, daemon=True).start()
    cfg = dict(config.load())
    cfg.update(llm_base_url=f"http://127.0.0.1:{llm.server_address[1]}/v1",
               llm_model="fake", llm_api_key="test", llm_retries=0,
               agent_teacher=False)
    orig_load = config.load
    config.load = lambda *a, **k: dict(cfg)
    webapp._answer_cache_clear()  # a cache hit would collapse the deltas
    httpd, port = _serve()
    try:
        body = json.dumps({"question": "explain youngs double slit fringe width",
                           "mode": "auto", "kind": None,
                           "history": []}).encode()
        r = _fetch(port, "POST", "/api/chat", body)
    finally:
        httpd.shutdown()
        config.load = orig_load
        llm.shutdown()
        webapp._answer_cache_clear()
    fr = r["frames"]
    deltas = [f["t"] for f in fr if f["event"] == "delta"]
    ctx = next((f["t"] for f in fr if f["event"] == "context"), None)
    print(f"[real ask] headers={r['t_headers']}s chunks={len(r['chunks'])} "
          f"events={[(f['event'], f['stage'], f['t']) for f in fr if f['event'] != 'delta']}")
    print(f"[real ask] deltas={deltas}")
    assert r["status"] == 200
    assert r["headers"].get("content-type") == "text/event-stream"
    assert "content-length" not in r["headers"], r["headers"]
    assert r["headers"].get("x-jeeguru-adapter") == "wsgi1"
    assert fr and fr[0]["stage"] == "planning" and fr[0]["t"] < 0.5, fr[:1]
    assert ctx is not None and len(deltas) >= 3, (ctx, deltas)
    assert deltas[0] >= ctx
    assert deltas[-1] - deltas[0] >= 0.15, deltas


def report_search_ttfb():
    httpd, port = _serve()
    try:
        first = _fetch(port, "GET", "/api/search?q=wave+optics+interference&k=5")
        warm = _fetch(port, "GET", "/api/search?q=friction+cone+equilibrium&k=5")
    finally:
        httpd.shutdown()
    print(f"[search] first TTFB={first['t_headers']}s warm TTFB={warm['t_headers']}s")
    assert first["status"] == 200 and warm["status"] == 200
    assert first["t_headers"] < max(5 * warm["t_headers"], 0.5), (first, warm)


def main():
    prove_bridge()
    prove_real_ask()
    report_search_ttfb()
    print("test_adapter_streaming: PASS")


if __name__ == "__main__":
    main()
