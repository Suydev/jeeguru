#!/usr/bin/env python3
"""TRACK 9 agent-teacher acceptance check.

Drives the jail backend (port 8631, real data/index.db) end-to-end.
Lane-independent checks always run. LLM-dependent cases are reported
BLOCKED-on-lane if plain streaming chat is at quota; a blocked test is
never reported as a pass.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

PORT = 8631
BASE = f"http://127.0.0.1:{PORT}"

COUNTS = {"pass": 0, "fail": 0, "blocked": 0}


def _ok(label):
    COUNTS["pass"] += 1
    print(f"PASS: {label}")


def _fail(label, detail=""):
    COUNTS["fail"] += 1
    suffix = f" -- {str(detail)[:300]}" if detail else ""
    print(f"FAIL: {label}{suffix}")


def _blocked(label, reason="lane at quota (HTTP 429)"):
    COUNTS["blocked"] += 1
    print(f"BLOCKED-on-lane: {label} -- {reason}")


def collect_sse(path, body, timeout=120):
    """POST to path; return list of (event_type, data_obj) in arrival order."""
    payload = json.dumps(body).encode()
    req = urllib.request.Request(
        BASE + path, data=payload, method="POST",
        headers={"Content-Type": "application/json"})
    events = []
    ev_type = "message"
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            for raw in resp:
                line = raw.decode("utf-8", "replace").rstrip("\r\n")
                if line.startswith("event:"):
                    ev_type = line[6:].strip()
                elif line.startswith("data:"):
                    text = line[5:].strip()
                    try:
                        d = json.loads(text)
                    except Exception:
                        d = text
                    events.append((ev_type, d))
                    ev_type = "message"
    except Exception as exc:
        events.append(("__error__", str(exc)))
    return events


def _get_err(evs):
    return next((d for ev, d in evs if ev == "__error__"), None)


def lane_ok():
    """True if plain streaming chat is reachable right now."""
    try:
        from jeeguru.llm.manager import llm_manager
        from jeeguru import config
        out = "".join(
            llm_manager(config.load()).chat(
                [{"role": "user", "content": "Reply: ok"}], 0.0, 10)
        ).strip()
        return bool(out)
    except Exception:
        return False


def start_server():
    """Ensure the backend is on port 8631; return subprocess or None."""
    def alive():
        try:
            urllib.request.urlopen(f"{BASE}/api/health", timeout=2)
            return True
        except Exception:
            return False

    if alive():
        return None

    env = dict(os.environ, JEEGURU_PORT=str(PORT))
    proc = subprocess.Popen(
        [sys.executable, "-m", "jeeguru.webapp"],
        cwd=str(ROOT), env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(80):
        if alive():
            return proc
        time.sleep(0.3)
    proc.terminate()
    raise RuntimeError("backend never came up on port 8631")


# ---------------------------------------------------------------------------
# Lane-independent checks
# ---------------------------------------------------------------------------

def check_tool_registration():
    from jeeguru import tools as _tools
    for name in ("open_page_image", "search_pyq_bank"):
        if name in _tools.SPEC:
            _ok(f"tool_registered:{name}")
        else:
            _fail(f"tool_registered:{name}", "missing from SPEC")


def check_tool_stages():
    from jeeguru import agent_teacher as at
    if not hasattr(at, "TOOL_STAGES"):
        _fail("TOOL_STAGES", "not found in agent_teacher"); return
    expected = {"search_notes": "searching", "search_pyq_bank": "searching",
                "open_page": "reading", "open_page_image": "reading"}
    for k, v in expected.items():
        if at.TOOL_STAGES.get(k) == v:
            _ok(f"TOOL_STAGES:{k}")
        else:
            _fail(f"TOOL_STAGES:{k}", f"got {at.TOOL_STAGES.get(k)!r}, want {v!r}")


def check_expand_terms():
    from jeeguru import agent_teacher as at
    if not hasattr(at, "expand_terms"):
        _fail("expand_terms", "not found in agent_teacher"); return
    syns = at.expand_terms("rotational mechanics")
    if any("rotation" in s or "inertia" in s or "rigid" in s for s in syns):
        _ok("expand_terms:rotational->corpus synonyms")
    else:
        _fail("expand_terms:rotational", f"got {syns}")
    syns2 = at.expand_terms("conical pendulum")
    if any("circular" in s or "motion" in s or "harmonic" in s for s in syns2):
        _ok("expand_terms:pendulum->corpus synonyms")
    else:
        _fail("expand_terms:pendulum", f"got {syns2}")


def check_vision_fallback():
    """open_page_image with no vision model must return honest OCR fallback."""
    from jeeguru import tools as _tools
    res = _tools.execute(
        "open_page_image",
        {"file": "12 CIRCULAR MOTION NOTES T25J1-min.pdf", "page": 7})
    if not res.get("ok"):
        _fail("vision_fallback:ok", res); return
    if res.get("vision_available") is False and "vision" in str(res.get("note", "")).lower():
        _ok("vision_fallback:honest OCR fallback (no vision model configured)")
    else:
        _fail("vision_fallback", f"vision_available={res.get('vision_available')} note={res.get('note', '')!r}")


def check_search_notes_conical():
    """search_notes must surface Circular Motion, not only Experimental Physics."""
    from jeeguru import tools as _tools
    r = _tools.execute("search_notes", {"query": "conical pendulum"})
    if not r.get("ok"):
        _fail("search_notes:conical", r); return
    files = [p.get("file", "") for p in r.get("passages", [])]
    circ = any("CIRCULAR MOTION" in f.upper() for f in files)
    if circ:
        _ok("search_notes:conical pendulum finds Circular Motion notes")
    else:
        _fail("search_notes:conical", f"only got: {files}")


class _SearxStubHandler(BaseHTTPRequestHandler):
    """One-result SearXNG stub for case (vi); no public network involved."""
    def do_GET(self):  # noqa: N802 -- BaseHTTPRequestHandler API
        if self.path.startswith("/search?") and "format=json" in self.path:
            body = json.dumps({"results": [{
                "title": "JEE Main 2027 registration update",
                "url": "https://nta.example/jee-main-2027",
                "content": ("JEE Main 2027 session 1 registration is expected "
                            "after the official NTA notification."),
            }]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)

    def log_message(self, fmt, *args):  # noqa: A003 -- silence stub
        return


def _scripted_agent(question, replies, execute=None, page_passage=None,
                    web_mode=None):
    """Drive the real bounded loop with deterministic planning responses."""
    from jeeguru import agent_teacher as at
    replies = list(replies)
    calls, events = [], []

    def chat(messages, temperature, max_tokens):
        calls.append(messages[0]["content"])
        if not replies:
            raise AssertionError("scripted chat exhausted")
        return replies.pop(0)

    old_execute = at.tools.execute
    old_page = at._page_passage
    if execute is not None:
        at.tools.execute = execute
    if page_passage is not None:
        at._page_passage = page_passage
    try:
        kwargs = {}
        if web_mode is not None:
            kwargs["web_mode"] = web_mode
        result = at.run_agent(
            question, {"llm_base_url": ""}, chat,
            on_event=lambda event, data: events.append((event, data)),
            **kwargs)
    finally:
        at.tools.execute = old_execute
        at._page_passage = old_page
    return result, events, calls


def check_case6_web_stub():
    """Case (vi): web search is the agent's choice, executed by the browser.

    Default (ask-path) mode: the planner's web_search is NOT executed on
    the server — it comes back as a pending request for the student's
    browser, with the tool event still fired. The legacy server mode
    keeps the direct SearXNG plumbing + WEB label verified.
    """
    from jeeguru import webapp
    question = "when is JEE Main 2027 session 1 registration expected?"
    plan = ['TOOL web_search {"query": "JEE Main 2027 session 1 registration"}']

    executed = []

    def recording_execute(name, args, timeout_s=8):
        executed.append(name)
        return {"ok": False, "error": "must not execute web on the server"}

    result, events, _ = _scripted_agent(question, plan,
                                        execute=recording_execute)
    tools_called = [d.get("name") for ev, d in events if ev == "tool"]
    pending = (result or {}).get("pending_web") or []
    if (tools_called == ["web_search"] and executed == []
            and pending == [{"tool": "web_search",
                             "query": "JEE Main 2027 session 1 registration"}]
            and not (result or {}).get("web")):
        _ok("case6:agent's web_search pends for the browser, never runs server-side")
    else:
        _fail("case6:web pending", {"tools": tools_called,
                                    "executed": executed, "pending": pending})

    server = HTTPServer(("127.0.0.1", 0), _SearxStubHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    old_provider = os.environ.get("SEARCH_PROVIDER")
    old_base = os.environ.get("SEARXNG_BASE_URL")
    try:
        thread.start()
        os.environ["SEARCH_PROVIDER"] = "searxng"
        os.environ["SEARXNG_BASE_URL"] = (
            f"http://127.0.0.1:{server.server_address[1]}")
        result, events, _ = _scripted_agent(question, plan,
                                            web_mode="server")
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)
        if old_provider is None:
            os.environ.pop("SEARCH_PROVIDER", None)
        else:
            os.environ["SEARCH_PROVIDER"] = old_provider
        if old_base is None:
            os.environ.pop("SEARXNG_BASE_URL", None)
        else:
            os.environ["SEARXNG_BASE_URL"] = old_base

    tools_called = [d.get("name") for ev, d in events if ev == "tool"]
    web = (result or {}).get("web") or []
    context = webapp.context_from_passages(question, [], web=web)
    if (tools_called == ["web_search"] and web
            and all(w.get("source") == "WEB" for w in web)
            and "[WEB — not from the notes:" in context):
        _ok("case6:web_search local SearXNG plumbing + WEB label (server mode)")
    else:
        _fail("case6:web_search", {"tools": tools_called, "web": web,
                                    "context": context[:180]})

    if os.environ.get("SEARCH_PROVIDER"):
        _ok("case6:live web provider configured")
    else:
        _blocked("case6:live web provider", "BLOCKED-on-config: SEARCH_PROVIDER unset")


def check_case7_conical_notes_first():
    """Case (vii): the agent may choose the web even for a notes topic.

    The old rule stripped web_search from plans for notes-covered
    questions. Now the choice stands: the notes search still runs and
    finds Circular Motion pp.6-7, the web step is never executed on the
    server, and it comes back as a pending request for the browser.
    """
    from jeeguru import agent_teacher as at
    question = "what is the time period of a conical pendulum, please derive the formula?"
    executed = []
    real_execute = at.tools.execute

    def recording_execute(name, args, timeout_s=8):
        executed.append(name)
        return real_execute(name, args, timeout_s=timeout_s)

    result, events, _ = _scripted_agent(
        question,
        ['TOOL web_search {"query": "conical pendulum time period"}\n'
         'TOOL search_notes {"query": "conical pendulum"}'],
        execute=recording_execute)
    pages = {(p.get("file", ""), p.get("page"))
             for p in (result or {}).get("passages", [])}
    circ_pages = {page for file, page in pages if "CIRCULAR MOTION" in file.upper()}
    pending = (result or {}).get("pending_web") or []
    if ("web_search" not in executed and "search_notes" in executed
            and pending == [{"tool": "web_search",
                             "query": "conical pendulum time period"}]
            and {6, 7}.issubset(circ_pages)):
        _ok("case7:agent's web choice pends, notes still found (Circular Motion pp.6-7)")
    else:
        _fail("case7:conical agent-choice",
              {"executed": executed, "pending": pending,
               "circular_pages": sorted(circ_pages)})


def check_stage_progression_offline():
    """One real agent run advances through >=3 event-bound stages in order."""
    question = "derive the time period of a conical pendulum"
    result, events, _ = _scripted_agent(
        question,
        ['TOOL search_notes {"query": "conical pendulum"}\n'
         'TOOL open_page {"file": "12 CIRCULAR MOTION NOTES T25J1-min.pdf", "page": 7}'])
    stages = []
    tied = []
    for event, data in events:
        stage = data.get("stage") if isinstance(data, dict) else None
        if event in ("agent_plan", "tool", "tool_result", "agent_replan",
                     "agent_satisfaction") and stage:
            tied.append((event, stage, data.get("name")))
            if not stages or stages[-1] != stage:
                stages.append(stage)
    expected = ["deriving", "searching", "reading", "checking"]
    if result and stages == expected and len(stages) >= 3:
        _ok(f"stage_case:real events drive stages in order {stages}")
    else:
        _fail("stage_case", {"stages": stages, "events": tied})


def check_case9_rotational_research():
    """Case (ix): deterministic first miss, synonym re-search, then evidence."""
    question = "Give me a JEE Advanced style problem on rotational mechanics"
    calls_seen = []

    def execute(name, args, timeout_s=8):
        calls_seen.append((name, dict(args)))
        if name != "search_notes":
            return {"ok": False, "error": "unexpected tool"}
        query = str(args.get("query", "")).lower()
        if len(calls_seen) == 1:
            return {"ok": True, "passages": [], "questions": [], "diagrams": []}
        if any(term in query for term in ("rotational motion", "rotation",
                                          "moment of inertia", "rigid body")):
            return {"ok": True, "passages": [{
                "file": "18 ROTATIONAL STATICS T25J1-min.pdf", "page": 17,
                "topic": "ROTATIONAL STATICS", "text": "rotational motion",
            }], "questions": [], "diagrams": []}
        return {"ok": True, "passages": [], "questions": [], "diagrams": []}

    def page_passage(file, page):
        return {"file": file, "page": page, "topic": "ROTATIONAL STATICS",
                "text": ("Rotational mechanics: rigid body rotational motion, "
                         "torque and moment of inertia for a JEE problem."),
                "source": "agent"}

    result, events, prompts = _scripted_agent(
        question,
        ['TOOL search_notes {"query": "rotational mechanics"}',
         'TOOL search_notes {"query": "rotational motion"}'],
        execute=execute, page_passage=page_passage)
    satisfaction = [d for ev, d in events if ev == "agent_satisfaction"]
    replans = [d for ev, d in events if ev == "agent_replan"]
    files = [p.get("file", "") for p in (result or {}).get("passages", [])]
    prompt_has_synonyms = len(prompts) > 1 and all(
        term in prompts[1].lower() for term in ("rotation", "moment of inertia"))
    generate_not_blocked = bool(result and result["satisfaction"]["satisfied"]
                                and result["researches"] >= 1 and files)
    if (len(calls_seen) == 2 and replans and len(satisfaction) == 2
            and satisfaction[0]["satisfied"] is False
            and satisfaction[1]["satisfied"] is True
            and prompt_has_synonyms and generate_not_blocked
            and any("ROTATIONAL" in f.upper() for f in files)):
        _ok("case9:rotational first miss -> expanded re-search -> generation evidence")
    else:
        _fail("case9:rotational re-search", {
            "calls": calls_seen, "replans": len(replans),
            "satisfaction": satisfaction, "files": files,
            "prompt_has_synonyms": prompt_has_synonyms,
            "generate_not_blocked": generate_not_blocked})


# ---------------------------------------------------------------------------
# Live (LLM-dependent) checks
# ---------------------------------------------------------------------------

def live_case1_conical(evs):
    """Case 1: passages include Circular Motion, NOT only Experimental Physics."""
    err = _get_err(evs)
    if err:
        _blocked("live:case1_conical_pendulum", err); return
    if not any(ev == "agent_plan" for ev, _ in evs):
        _blocked("live:case1_conical_pendulum",
                 "no agent_plan event (LLM unavailable or cached fallback path)")
        return
    ctx = next((d for ev, d in evs if ev == "context"), None)
    if ctx is None:
        _fail("live:case1_conical_pendulum", f"no context event; events={[e for e,_ in evs][:8]}"); return
    passages = ctx.get("passages") or []
    files = [p.get("file", "") for p in passages]
    if not files:
        _fail("live:case1_conical_pendulum", "no passages in context"); return
    circ = any("CIRCULAR MOTION" in f.upper() for f in files)
    exp_only = all("EXPERIMENTAL" in f.upper() for f in files)
    if circ and not exp_only:
        _ok(f"live:case1_conical_pendulum (Circular Motion in evidence, files={[f[:30] for f in files]})")
    else:
        _fail("live:case1_conical_pendulum", f"wrong files: {[f[:40] for f in files]}")


def live_case2_wave_optics(evs):
    """Case 2: passages include wave-optics notes."""
    err = _get_err(evs)
    if err:
        _blocked("live:case2_wave_optics", err); return
    ctx = next((d for ev, d in evs if ev == "context"), None)
    passages = (ctx.get("passages") or []) if ctx else []
    files = [p.get("file", "") for p in passages]
    wave = any("WAVE" in f.upper() or "OPTIC" in f.upper() for f in files)
    if wave:
        shown = [f[:30] for f in files[:3]]
        _ok(f"live:case2_wave_optics (files={shown})")
    else:
        _fail("live:case2_wave_optics", f"got: {files[:5]}")


def live_case3_photosynthesis(evs):
    """Case 3: photosynthesis gets an honest not-covered response."""
    err = _get_err(evs)
    if err:
        _blocked("live:case3_photosynthesis_not_covered", err); return
    ctx = next((d for ev, d in evs if ev == "context"), None)
    passages = (ctx.get("passages") or []) if ctx else []
    delta_text = "".join(
        d.get("t", "") for ev, d in evs if ev == "delta")
    markers = ["not covered", "not in", "don't have", "do not have",
               "cannot find", "no information", "not available",
               "not found", "outside", "not contain", "biology",
               "not in my notes"]
    if not passages:
        _ok("live:case3_photosynthesis_not_covered (no passages fetched)")
    elif any(m in delta_text.lower() for m in markers):
        _ok("live:case3_photosynthesis_not_covered (honest not-covered answer)")
    else:
        _fail("live:case3_photosynthesis_not_covered",
              f"passages={len(passages)} answer={delta_text[:200]!r}")


def live_case4_vision(evs):
    """Case 4: vision tool fires (or honest fallback) in the SSE stream."""
    err = _get_err(evs)
    if err:
        _blocked("live:case4_vision_tool_in_sse", err); return
    tool_names = [d.get("name") for ev, d in evs
                  if ev == "tool" and isinstance(d, dict)]
    if "open_page_image" in tool_names:
        result_evs = [d for ev, d in evs
                      if ev == "tool_result"
                      and isinstance(d, dict)
                      and d.get("name") == "open_page_image"]
        fallback = any(
            not (d.get("payload") or {}).get("vision_available", True)
            for d in result_evs)
        if fallback:
            _ok("live:case4_vision_tool_in_sse (tool called; honest OCR fallback documented)")
        else:
            _ok("live:case4_vision_tool_in_sse (tool called; vision answered)")
    else:
        _fail("live:case4_vision_tool_in_sse",
              f"open_page_image never fired; tools={tool_names}")


def live_case5_sse_shape(evs):
    """Case 5: stream moves through >=3 distinct stages in event order."""
    err = _get_err(evs)
    if err:
        _blocked("live:case5_sse_shape", err); return
    has_plan = any(ev == "agent_plan" for ev, _ in evs)
    has_tool = any(ev == "tool" for ev, _ in evs)
    has_sat = any(ev == "agent_satisfaction" for ev, _ in evs)
    if not has_plan:
        # No agent events means agent path did not fire — lane may have gone
        # down between lane_ok() and the actual call.
        _blocked("live:case5_sse_shape",
                 "no agent_plan event (LLM unavailable during call)")
        return
    if not has_tool:
        _fail("live:case5_sse_shape", "no tool event in stream"); return
    if not has_sat:
        _fail("live:case5_sse_shape", "no agent_satisfaction event in stream"); return
    # Collect distinct sequential stages.
    stages: list[str] = []
    for ev_type, data in evs:
        if ev_type in ("agent_plan", "tool", "tool_result",
                       "agent_satisfaction", "agent_replan", "status"):
            st = (data.get("stage") if isinstance(data, dict) else None)
            if st and (not stages or stages[-1] != st):
                stages.append(st)
    if len(stages) >= 3:
        _ok(f"live:case5_sse_shape ({len(stages)} stages in order: {stages})")
    else:
        _fail("live:case5_sse_shape",
              f"only {len(stages)} distinct stages: {stages}; "
              f"events={[e for e,_ in evs if not e.startswith('__')][:15]}")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    server_proc = None
    try:
        server_proc = start_server()
    except Exception as exc:
        print(f"FATAL: {exc}")
        sys.exit(1)

    try:
        _run_all()
    finally:
        if server_proc is not None:
            server_proc.terminate()

    print(f"\n--- TRACK 9 ACCEPTANCE: PASS={COUNTS['pass']} "
          f"FAIL={COUNTS['fail']} BLOCKED-on-lane={COUNTS['blocked']} ---")
    if COUNTS["fail"]:
        sys.exit(1)


def _run_all():
    # Lane-independent (always run)
    print("\n--- unit checks (no LLM required) ---")
    check_tool_registration()
    check_tool_stages()
    check_expand_terms()
    check_vision_fallback()
    check_search_notes_conical()
    check_case6_web_stub()
    check_case7_conical_notes_first()
    check_stage_progression_offline()
    check_case9_rotational_research()

    # Gate on lane
    print("\n--- live checks (require LLM lane) ---")
    if not lane_ok():
        for label in [
            "live:case1_conical_pendulum",
            "live:case2_wave_optics",
            "live:case3_photosynthesis_not_covered",
            "live:case4_vision_tool_in_sse",
            "live:case5_sse_shape",
        ]:
            _blocked(label)
        return

    # Case 1 — conical pendulum (the production regression case)
    print("  asking: conical pendulum time period...")
    evs1 = collect_sse(
        "/api/chat",
        {"question": "what is the time period of a conical pendulum, "
                     "please derive the formula?",
         "mode": "auto"})
    live_case1_conical(evs1)
    # SSE shape check reuses this stream (most tool calls happen here)
    live_case5_sse_shape(evs1)

    # Case 2 — wave optics
    print("  asking: wave optics interference...")
    evs2 = collect_sse(
        "/api/chat",
        {"question": "explain Young's double slit interference conditions",
         "mode": "auto"})
    live_case2_wave_optics(evs2)

    # Case 3 — photosynthesis (honest not-covered)
    print("  asking: photosynthesis (should be not-covered)...")
    evs3 = collect_sse(
        "/api/chat",
        {"question": "explain the process of photosynthesis in plants",
         "mode": "auto"})
    live_case3_photosynthesis(evs3)

    # Case 4 — vision tool (banking of roads has a diagram on pp.6-7)
    print("  asking: banking of roads (diagram-heavy page)...")
    evs4 = collect_sse(
        "/api/chat",
        {"question": "explain the banking of roads diagram for circular motion",
         "mode": "auto"}, timeout=150)
    live_case4_vision(evs4)


if __name__ == "__main__":
    main()
