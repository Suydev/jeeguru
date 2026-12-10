"""Offline tests for agent-chosen web search (no client-side gate).

The rule under test (Suyash, 2026-12-09): whether a question gets a web
search is the agent teacher's decision — never a question-shape pattern
and never a notes-coverage veto. On the ask path the server does NOT run
the search itself (the free providers answer in the student's browser);
run_agent returns the chosen requests as ``pending_web`` and the caller
pauses the ask for the browser. These tests drive run_agent with a
scripted planner and a recording tools.execute: no lane, no index, no
network.

Run: python tests/test_agent_web_choice.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import agent_teacher, webapp  # noqa: E402

PASSAGE = {
    "file": "24 ELECTROSTATICS NOTES.pdf", "page": 8, "topic": "Gauss Law",
    "text": ("gauss law: the total electric flux through a closed surface "
             "equals the charge enclosed divided by epsilon zero"),
}


def _drive(question, replies, web_mode="browser"):
    """Run the agent loop with a scripted planner + recording executor."""
    replies = list(replies)
    executed = []

    def chat(messages, temperature, max_tokens):
        if not replies:
            raise RuntimeError("scripted chat exhausted")
        return replies.pop(0)

    def execute(name, args, timeout_s=8):
        executed.append(name)
        if name == "search_notes":
            # A diagram rides along so run_agent never falls through to
            # retrieve.diagrams_for (which needs the real index).
            return {"ok": True, "passages": [dict(PASSAGE)],
                    "diagrams": [{"file": PASSAGE["file"],
                                  "page": PASSAGE["page"]}]}
        return {"ok": True}

    old_execute = agent_teacher.tools.execute
    agent_teacher.tools.execute = execute
    try:
        result = agent_teacher.run_agent(
            question, {"llm_base_url": ""}, chat, web_mode=web_mode)
    finally:
        agent_teacher.tools.execute = old_execute
    return result, executed


def _plan(*steps):
    return json.dumps({"need": "scripted", "steps": list(steps)})


def test_choice_on_notes_topic_pends():
    """Agent chooses web for a notes-covered concept: the choice stands."""
    result, executed = _drive(
        "Explain Gauss's law",
        [_plan({"tool": "search_notes", "args": {"query": "gauss law"}},
               {"tool": "web_search", "args": {"query": "Gauss law cross-check"}}),
         _plan({"tool": "search_notes", "args": {"query": "gauss law"}})])
    assert result is not None
    assert result["pending_web"] == [
        {"tool": "web_search", "query": "Gauss law cross-check"}], result["pending_web"]
    assert executed == ["search_notes"], executed
    assert result["web"] == [], result["web"]
    print("choice on a notes topic pends for the browser: PASS")


def test_no_choice_no_search_even_for_current_facts():
    """A current-facts question the agent does NOT choose web for: no search.

    The old client gate would have searched this question on shape alone.
    """
    result, executed = _drive(
        "When is the JEE Main 2027 exam date?",
        [_plan({"tool": "search_notes", "args": {"query": "exam date"}}),
         _plan({"tool": "search_notes", "args": {"query": "exam date"}})])
    assert result is not None
    assert result["pending_web"] == [], result["pending_web"]
    assert "web_search" not in executed and "web_fetch" not in executed, executed
    print("no agent choice -> no search, even for current-facts shapes: PASS")


def test_fulfilled_mode_never_re_asks():
    """On the resumed ask the browser already answered: web steps skip."""
    result, executed = _drive(
        "Explain Gauss's law",
        [_plan({"tool": "search_notes", "args": {"query": "gauss law"}},
               {"tool": "web_search", "args": {"query": "Gauss law cross-check"}}),
         _plan({"tool": "search_notes", "args": {"query": "gauss law"}})],
        web_mode="fulfilled")
    assert result is not None
    assert result["pending_web"] == [], result["pending_web"]
    assert executed == ["search_notes"], executed
    print("fulfilled mode: web steps skipped, never re-asked: PASS")


def test_pending_dedupes_and_caps():
    result, executed = _drive(
        "Explain Gauss's law",
        [_plan({"tool": "web_search", "args": {"query": "gauss law news"}},
               {"tool": "web_search", "args": {"query": "gauss law news"}},
               {"tool": "web_fetch", "args": {"url": "https://example.com/gauss"}}),
         _plan({"tool": "search_notes", "args": {"query": "gauss law"}})])
    assert result is not None
    assert result["pending_web"] == [
        {"tool": "web_search", "query": "gauss law news"},
        {"tool": "web_fetch", "url": "https://example.com/gauss"}], result["pending_web"]
    assert executed == [], executed
    print("pending requests dedupe (cap MAX_PENDING_WEB): PASS")


def test_webapp_pause_helper():
    res = {"pending_web": [{"tool": "web_search", "query": "q"}]}
    assert webapp._pending_web_requests(res, {}) == res["pending_web"]
    assert webapp._pending_web_requests(res, {"agent_web": "fulfilled"}) == []
    assert webapp._pending_web_requests(res, {"agent_web": "unavailable"}) == []
    assert webapp._pending_web_requests(None, {}) == []
    assert webapp._pending_web_requests({"passages": []}, {}) == []
    print("webapp pause helper honours the agent_web marker: PASS")


def test_agent_retrieval_keeps_pending_only_result():
    """A turn whose only yield is a pending web choice is still a result."""
    pending = [{"tool": "web_search", "query": "jee main 2027 dates"}]
    old = agent_teacher.run_agent
    agent_teacher.run_agent = lambda *a, **k: {
        "passages": [], "web": [], "pyq": [], "diagrams": [],
        "pending_web": pending}
    try:
        res = webapp._agent_retrieval("when is jee main 2027?", {}, "notes",
                                      lambda event, data: None)
    finally:
        agent_teacher.run_agent = old
    assert res is not None and res["pending_web"] == pending, res
    print("pending-only agent result survives _agent_retrieval: PASS")


def test_notes_first_gate_is_gone():
    assert not hasattr(agent_teacher, "_notes_first"), \
        "the notes-coverage veto on web steps must stay removed"
    print("the _notes_first restriction is gone: PASS")


if __name__ == "__main__":
    test_choice_on_notes_topic_pends()
    test_no_choice_no_search_even_for_current_facts()
    test_fulfilled_mode_never_re_asks()
    test_pending_dedupes_and_caps()
    test_webapp_pause_helper()
    test_agent_retrieval_keeps_pending_only_result()
    test_notes_first_gate_is_gone()
    print("\nALL AGENT WEB-CHOICE TESTS PASS")
