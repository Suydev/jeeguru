"""Slice 3: teacher search tools pause for the student's browser.

Run: python3 tests/check_browser_search.py (from repo root)
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeeguru import agent_teacher, webapp


def fake_chat(messages, temperature, max_tokens):
    return ('{"need": "notes", "steps": ['
            '{"tool": "search_notes", "args": {"query": "friction rolling"}},'
            '{"tool": "find_similar_pyqs", "args": {"question": "friction"}}]}')


res = agent_teacher.run_agent(
    "explain friction in rolling", {}, fake_chat, search_mode="browser")
assert res is not None
assert [r["tool"] for r in res["pending_search"]] == [
    "search_notes", "find_similar_pyqs"], res["pending_search"]
assert res["passages"] == [] and res["pyq"] == []

# Server mode unchanged: tools execute here (may find nothing offline,
# but nothing is pending for a browser).
res2 = agent_teacher.run_agent(
    "explain friction in rolling", {}, fake_chat, search_mode="server")
assert res2["pending_search"] == []

# Pending helper: first pass only.
body = {"browser_search": True}
assert len(webapp._pending_search_requests(res, body)) == 2
assert webapp._pending_search_requests(
    res, {**body, "agent_search": "fulfilled"}) == []

# Sanitiser: provenance survives, junk dropped, caps applied.
evidence = webapp._sanitise_search_evidence({
    "passages": [
        {"file": "11 FRICTION.pdf", "page": 3, "text": "rolling friction",
         "topic": "Friction", "subject": "physics", "score": -12.5,
         "retrieval_source": "hybrid", "retrieval_strategy": "fused",
         "lexical_strategy": "and", "semantic_score": 0.7},
        {"file": "", "page": 1, "text": "junk"},
        {"file": "x.pdf", "page": "no", "text": "junk"},
    ],
    "pyq": [{"qid": "abc"}, {"nope": 1}],
    "diagrams": [{"url": "https://suydev.github.io/jeeguru/dia/x.webp",
                  "file": "f", "page": 2, "topic": "", "path": "diagrams/x"}],
})
assert len(evidence["passages"]) == 1
assert evidence["passages"][0]["retrieval_source"] == "hybrid"
assert evidence["passages"][0]["score"] == -12.5
assert len(evidence["pyq"]) == 1
assert len(evidence["diagrams"]) == 1

print("check_browser_search: all assertions passed")
