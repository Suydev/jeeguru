#!/usr/bin/env python3
"""The figure ladder, server side (jeeguru/walk.py):

- a valid rolling / freehand / flow slip survives cleaning and the
  walk carries NO figure-drop record;
- an undrawable slip (unknown kind, a broken freehand stroke, a
  dangling flow join, a walk-undrawable chemistry kind) is dropped
  AND recorded, and _violations turns the record into a complaint —
  generation must re-ask, never serve a words-only walk that
  promised a picture;
- the stored/served walk never carries the drop record.

Run: python3 tests/test_walk_figure_ladder.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from jeeguru.walk import normalise_walk, _violations, _personalise  # noqa: E402


def walk_with(figure, where="step"):
    step = {
        "id": "s1", "title": "Work it",
        "lines": [{"id": "s1l1", "role": "derivation", "text": "the picture",
                   "narration": "I draw the figure now."}],
        "gate": {"id": "s1g", "type": "your-turn", "prompt": "Ready?",
                 "options": ["yes", "no"], "correctIndex": 0},
    }
    raw = {
        "opening": {"intro": "Let us work through it."},
        "reading": {"lines": [
            {"id": "r1", "role": "given", "text": "given data", "narration": "Here is the data."},
            {"id": "r2", "role": "find", "text": "find the value", "narration": "We find the value."},
        ]},
        "steps": [step,
                  {"id": "s2", "title": "Land it",
                   "lines": [{"id": "s2l1", "role": "correct", "text": "answer",
                              "narration": "That is the answer."}],
                   "gate": {"id": "s2g", "type": "your-turn", "prompt": "Sure?",
                            "options": ["yes", "no"], "correctIndex": 0}}],
        "keyPoints": ["one idea"], "insight": "one idea",
        "notes": {"answer": "yes", "method": "work", "keyFormula": "a = b"},
        "ending": {"confidencePrompt": "How sure are you now?"},
    }
    if where == "step":
        step["figure"] = figure
    else:
        raw["reading"]["figure"] = figure
    return normalise_walk(raw, "A question?", [], [], "laddertest")


def complaints(walk):
    return [v for v in _violations(walk) if "figure" in v or "picture" in v]


ROLLING = {"kind": "rolling", "body": "ring", "frictionDir": "backward"}
FREEHAND = {"kind": "freehand",
            "strokes": [{"d": "M 40 300 L 440 300"}, {"d": "M 100 300 C 160 120 220 120 280 300"}],
            "labels": [{"text": "ray", "at": [190, 130]}]}
FLOW = {"kind": "flow",
        "nodes": [{"id": "u238", "label": "U-238"}, {"id": "th234", "label": "Th-234"}],
        "edges": [{"from": "u238", "to": "th234", "label": "α decay"}]}

for name, fig in (("rolling", ROLLING), ("freehand", FREEHAND), ("flow", FLOW)):
    w = walk_with(fig)
    assert "_figureDrops" not in w, f"{name}: a valid slip must not record a drop"
    assert not complaints(w), f"{name}: a valid slip must not draw a complaint: {complaints(w)}"
    served = _personalise(w, None)
    assert "_figureDrops" not in served
    print(f"PASS  valid {name} slip survives, no complaint")

w = walk_with(FLOW, where="reading")
assert "_figureDrops" not in w and not complaints(w)
print("PASS  valid flow slip in the reading section survives")

BAD = {
    "unknown kind": {"kind": "teleporter"},
    "freehand stroke leaves the box": {"kind": "freehand", "strokes": [{"d": "M 40 40 L 900 40"}]},
    "freehand bad command": {"kind": "freehand", "strokes": [{"d": "M 40 40 H 200"}]},
    "flow dangling join": {"kind": "flow",
                           "nodes": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}],
                           "edges": [{"from": "a", "to": "ghost"}]},
    "flow loop": {"kind": "flow",
                  "nodes": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}],
                  "edges": [{"from": "a", "to": "b"}, {"from": "b", "to": "a"}]},
    "rolling friction without direction": {"kind": "rolling", "forces": ["friction"]},
    "mechanism in a walk": {"kind": "mechanism", "fragments": ["CCO"],
                            "arrows": [{"from": {"fragment": 0, "atom": 0},
                                        "to": {"fragment": 0, "atom": 1}}]},
    "chem-reaction in a walk": {"kind": "chem-reaction", "reaction": "CCO>>CC=O"},
}
for name, fig in BAD.items():
    w = walk_with(fig)
    assert "_figureDrops" in w, f"{name}: the drop must be recorded"
    assert complaints(w), f"{name}: the drop must become a generation complaint"
    served = _personalise(w, None)
    assert "_figureDrops" not in served, f"{name}: the record must never be served"
    print(f"PASS  {name}: dropped, complained, never served")

print("\ntest_walk_figure_ladder: all assertions passed")
