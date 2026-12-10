#!/usr/bin/env python3
"""Agent Teacher v2 — stub gate (no network, no real LLM).

Proves the loop changes with an injected fake chat + monkeypatched tool
executor, plus REAL bank reads for the new tools:

  1. PYQ-intent asks plan the bank FIRST (find_similar_pyqs before notes).
  2. Gathered PYQs satisfy the agent — no replan loop, result keeps pyq.
  3. make_twin: refused before any bank search, refused when the bank has
     questions, granted only after bank searches return nothing.
  4. search_pyq_bank passes chapter/exam/subject/qtype/year filters
     through (year coerced to int, invalid year ignored).
  5. build_messages: beyond-notes block replaces the restrictive evidence
     note when notes_covered=False; the twin block carries the exact label.
  6. The refusal text is gone from webapp.py and agent_prompt.md.

Run:  python3 tests/check_agent_teacher_v2.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jeeguru import agent_teacher, tools, webapp  # noqa: E402
from jeeguru import advanced_retrieve  # noqa: E402

FAILURES: list[str] = []


def report(name: str, cond: bool, detail: str = "") -> None:
    print(f"{'PASS' if cond else 'FAIL'}  {name}" + (f"  [{detail}]" if detail else ""))
    if not cond:
        FAILURES.append(name)


# The CRAG grader is an LLM call in production; pin it to UNASSESSED so the
# loop's own logic (not a grader) decides satisfaction here.
advanced_retrieve.crag_grade_passages = lambda q, passages, cfg: {  # noqa: E731
    "label": "UNASSESSED", "grades": [], "should_rewrite": False}

PYQ_ROW = {"qid": "stub-q1", "exam": "JEE Main", "year": 2024,
           "subject": "Physics", "chapter": "Rotational Mechanics",
           "topic": "Torque", "type": "mcq",
           "stem_text": "A disc rotates about a fixed axis...",
           "options": [], "correct": "B", "answer_text": "B",
           "solution_text": "Torque equals I alpha.", "has_image": False}


def make_chat(plan_steps, replan_steps=None, calls=None):
    def fake_chat(messages, temp, max_tokens):
        content = messages[0]["content"]
        if calls is not None:
            calls.append(content[:30])
        if "did not find" in content:  # REPLAN_PROMPT's first line
            return json.dumps({"need": "widen",
                               "steps": replan_steps or []})
        return json.dumps({"need": "gather", "steps": plan_steps})
    return fake_chat


def run_with_execute(question, chat, execute):
    orig = tools.execute
    tools.execute = execute
    try:
        events = []
        res = agent_teacher.run_agent(
            question, {}, chat,
            on_event=lambda ev, data: events.append((ev, data)))
        return res, events
    finally:
        tools.execute = orig


# ------------------------------------------- 0. prompts must format cleanly
# (a bare {} in a prompt string makes .format() raise inside the loop's
# try/except and silently kills every replan — regression guard)
try:
    agent_teacher.PLAN_PROMPT.format(question="q", max_steps=3)
    agent_teacher.REPLAN_PROMPT.format(
        question="q", tried="t", label="EMPTY", synonyms="s", max_steps=2)
    report("prompts: PLAN_PROMPT and REPLAN_PROMPT format cleanly", True)
except Exception as exc:  # noqa: BLE001
    report("prompts: PLAN_PROMPT and REPLAN_PROMPT format cleanly", False,
           f"{type(exc).__name__}: {exc}")

# ---------------------------------------------------------------- 1. PYQ first
def exec_pyq_hit(name, args, timeout_s=8):
    if name == "find_similar_pyqs":
        return {"ok": True, "questions": [PYQ_ROW, dict(PYQ_ROW, qid="stub-q2")]}
    return {"ok": True}


calls: list[str] = []
res, events = run_with_execute(
    "Get me relevant pyqs of this like questions now",
    make_chat([{"tool": "search_notes", "args": {"query": "rotational mechanics"}},
               {"tool": "find_similar_pyqs", "args": {"question": "torque disc"}}],
              calls=calls),
    exec_pyq_hit)
tool_order = [e[1].get("name") for e in events if e[0] == "tool"]
report("pyq-intent: agent returns gathered PYQs",
       bool(res and len(res["pyq"]) == 2), f"pyq={len((res or {}).get('pyq', []))}")
first_bank = min((tool_order.index(t) for t in tool_order
                  if t in ("find_similar_pyqs", "search_pyq_bank")), default=99)
report("pyq-intent: bank tool ran BEFORE notes search",
       "search_notes" not in tool_order[:first_bank], str(tool_order))
report("pyq-intent: PYQs satisfied the agent (no replan call)",
       len(calls) == 1, f"chat calls={len(calls)}")

# ------------------------------------------------- 2. PYQs count as evidence
calls2: list[str] = []
res2, _ = run_with_execute(
    "Explain torque and angular momentum",
    make_chat([{"tool": "search_pyq_bank", "args": {"query": "torque"}}],
              calls=calls2),
    lambda name, args, timeout_s=8: (
        {"ok": True, "questions": [PYQ_ROW]} if name == "search_pyq_bank"
        else {"ok": True}))
report("pyq-only evidence satisfies (no replan, pyq kept)",
       bool(res2 and res2["pyq"] and len(calls2) == 1),
       f"calls={len(calls2)} pyq={len((res2 or {}).get('pyq', []))}")

# ---------------------------------------------------------------- 3. twin gate
report("twin: direct registry call is refused",
       tools.SPEC["make_twin"]["run"]().get("ok") is False)
report("twin: gate refuses before any bank search",
       agent_teacher._twin_gate({"pyq": [], "twin": False},
                                {"bank_tried": False}).get("ok") is False)
report("twin: gate refuses when the bank returned questions",
       agent_teacher._twin_gate({"pyq": [PYQ_ROW], "twin": False},
                                {"bank_tried": True}).get("ok") is False)

res3, _ = run_with_execute(
    "Give me practice questions on quantum tunnelling microscopy",
    make_chat([{"tool": "find_similar_pyqs", "args": {"question": "tunnelling"}}],
              replan_steps=[{"tool": "make_twin", "args": {}}]),
    lambda name, args, timeout_s=8: {"ok": True, "questions": []})
report("twin: granted after bank searches returned nothing",
       bool(res3 and res3.get("twin_authorised") is True),
       f"twin={ (res3 or {}).get('twin_authorised') }")
report("twin: label is the exact required string",
       agent_teacher.TWIN_LABEL ==
       "Generated practice question — not from a past paper.")

# ------------------------------------------------------- 4. filters (real bank)
out = tools.execute("search_pyq_bank",
                    {"query": "torque angular momentum", "year": "2024", "k": 5})
qs = (out or {}).get("questions") or []
report("filters: string year coerced, exact-match applied",
       bool(qs) and all(q.get("year") == 2024 for q in qs),
       f"n={len(qs)} years={sorted({q.get('year') for q in qs})}")
out = tools.execute("search_pyq_bank",
                    {"query": "torque", "year": "not-a-year", "k": 3})
report("filters: invalid year ignored, search still works",
       bool((out or {}).get("questions")))
out = tools.execute("search_pyq_bank",
                    {"query": "torque", "subject": "Physics", "k": 5})
qs = (out or {}).get("questions") or []
report("filters: subject filter applied (display form 'Physics' accepted)",
       bool(qs) and all(str(q.get("subject", "")).lower() == "physics"
                        for q in qs),
       f"n={len(qs)} subjects={sorted({q.get('subject') for q in qs})}")

# ------------------------------------------------- 5. new tools (real bank)
out = tools.execute("find_similar_pyqs", {
    "question": "A disc of mass 2 kg and radius 0.5 m rotates about a fixed "
                "axis. A torque of 10 Nm is applied. Find angular acceleration."})
qs = (out or {}).get("questions") or []
report("find_similar_pyqs returns real bank questions",
       bool(qs) and all(q.get("qid") and q.get("exam") and q.get("year")
                        for q in qs),
       f"n={len(qs)} first={qs[0].get('exam') if qs else '-'} "
       f"{qs[0].get('year') if qs else '-'}")
if qs:
    out2 = tools.execute("make_practice_set", {"qids": [qs[0]["qid"]]})
    got = (out2 or {}).get("questions") or []
    report("make_practice_set returns the named qids as a set",
           [q.get("qid") for q in got] == [qs[0]["qid"]]
           and (out2 or {}).get("practice_set") is True)
else:
    report("make_practice_set returns the named qids as a set", False,
           "no similar questions to build a set from")

# ------------------------------------------------------- 6. teaching prompt
msgs = webapp.build_messages("Explain quantum tunnelling", [], {}, "", [],
                             evidence={"label": "EMPTY"}, notes_covered=False)
sys_text = msgs[0]["content"]
report("beyond-notes: block present when notes_covered=False",
       "beyond the class notes" in sys_text and "COVERAGE:" in sys_text)
report("beyond-notes: restrictive evidence note NOT appended",
       "only answer the parts grounded" not in sys_text)
msgs = webapp.build_messages("Explain torque", [], {}, "", [],
                             evidence={"label": "EMPTY"}, notes_covered=True)
report("covered path: thin-material note teaches on, no mechanism narration",
       "supporting material for this question is thin" in msgs[0]["content"]
       and "only answer the parts grounded" not in msgs[0]["content"]
       and "Never mention retrieval" in msgs[0]["content"])
msgs = webapp.build_messages("Practice on tunnelling", [], {}, "", [],
                             twin_authorised=True)
report("twin: teaching prompt carries the exact label",
       agent_teacher.TWIN_LABEL in msgs[0]["content"])

# ------------------------------------------------------------ 7. dead end gone
webapp_src = Path(webapp.__file__).read_text(encoding="utf-8")
prompt_src = (Path(webapp.__file__).parent / "agent_prompt.md").read_text(
    encoding="utf-8")
report("dead end: refusal string gone from webapp.py",
       "These notes do not cover this question." not in webapp_src
       and "not_covered_message" not in webapp_src)
report("dead end: 'say it is not covered' gone from agent_prompt.md",
       "say it is not covered" not in prompt_src)
report("prompt: beyond-notes teaching instructed",
       "beyond the class notes" in prompt_src)
report("planner prompt: PYQ asks plan find_similar_pyqs FIRST",
       "plan find_similar_pyqs FIRST" in agent_teacher.PLAN_PROMPT)

print()
if FAILURES:
    print(f"CHECK: FAIL ({len(FAILURES)} failing)")
    sys.exit(1)
print("CHECK: PASS")
