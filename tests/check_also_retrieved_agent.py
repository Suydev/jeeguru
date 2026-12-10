#!/usr/bin/env python3
"""Sources > Also retrieved, AGENT path: rows the teacher agent gathers
must reach webapp.answer_retrieval WITH their search provenance, or
retrieve.relevance_floor_hits treats every one as ungradable and keeps it
— the filed defect (Integration / RC Circuits pages listed for a Gauss's
law question) survived the overnight floor fix on this path for exactly
that reason.

Chain under test, with fabricated hits (no index, no LLM):
  search hit -> tools._passage -> agent_teacher._harvest
             -> webapp.answer_retrieval agent branch -> relevance floor.

A weak off-topic OR-fallback hit must be suppressed; a strong on-topic
AND hit must survive; a provenance-free row (deliberate open_page) must
stay ungradable and be kept, as before.
"""
from unittest.mock import patch

from jeeguru import agent_teacher, tools, webapp

QUESTION = ("State Gauss's law and find the electric field due to a "
            "uniformly charged infinite wire.")
CFG = {"agent_teacher": True, "top_k": 6,
       "_byo": {"base_url": "http://stub.invalid", "model": "stub"},
       "retrieval_min_bm25_strong": -9.0}

STRONG = {
    "file": "Gauss Law.pdf", "page": 5, "topic": "Gauss Law",
    "text": "gauss law flux through a closed surface and the enclosed charge",
    "score": -14.0, "retrieval_source": "hybrid",
    "retrieval_strategy": "hybrid", "lexical_strategy": "and",
}
WEAK_OFF_TOPIC = {
    "file": "RC Circuits.pdf", "page": 9, "topic": "RC Circuits",
    "text": "capacitor charging through a resistor, exponential decay",
    "score": -9.4, "retrieval_source": "hybrid",
    "retrieval_strategy": "hybrid", "lexical_strategy": "or",
}
PAGE_TEXTS = {
    ("Gauss Law.pdf", 5): (
        "Gauss law: the total electric flux through any closed surface "
        "equals the charge enclosed divided by epsilon zero. For an "
        "infinitely long charged wire the electric field falls as 1/r."),
    ("RC Circuits.pdf", 9): (
        "When a capacitor charges through a resistor the current decays "
        "exponentially with time constant RC and the voltage grows "
        "towards the emf of the battery."),
    ("Deliberate.pdf", 3): "A page the teacher opened on purpose.",
}


def fake_page_passage(file, page):
    return {"file": file, "page": page, "topic": "",
            "text": PAGE_TEXTS[(file, page)], "source": "agent"}


def main() -> None:
    # 1) The tool payload must carry the grading fields off the raw hit.
    payload_hit = tools._passage(STRONG)
    for field in ("score", "retrieval_source", "lexical_strategy"):
        assert payload_hit.get(field) == STRONG[field], (
            f"tools._passage dropped {field}: {sorted(payload_hit)}")

    # 2) The harvest must merge that provenance onto the gathered row
    #    (whose own text/topic come from the opened page).
    gathered = {"passages": [], "pyq": [], "web": [], "seen": set(),
                "steps": []}
    payload = {"ok": True,
               "passages": [tools._passage(STRONG),
                            tools._passage(WEAK_OFF_TOPIC)]}
    with patch.object(agent_teacher, "_page_passage", fake_page_passage):
        agent_teacher._harvest("search_notes", payload, gathered)
        agent_teacher._harvest(
            "open_page", {"ok": True, "file": "Deliberate.pdf", "page": 3},
            gathered)
    by_file = {p["file"]: p for p in gathered["passages"]}
    assert by_file["Gauss Law.pdf"]["lexical_strategy"] == "and"
    assert by_file["Gauss Law.pdf"]["score"] == -14.0
    assert by_file["Gauss Law.pdf"]["topic"] == "Gauss Law"
    assert by_file["RC Circuits.pdf"]["lexical_strategy"] == "or"
    assert "score" not in by_file["Deliberate.pdf"]  # stays ungradable

    # 3) The production ask path must floor the gathered set: the weak
    #    off-topic page is suppressed, the strong page and the deliberate
    #    open survive.
    agent_res = {"method": "agent_teacher", "gathered": gathered,
                 "passages": list(gathered["passages"]), "context": "",
                 "researches": 0}
    with patch.object(webapp, "_agent_retrieval", return_value=agent_res):
        res = webapp.answer_retrieval(QUESTION, CFG, {"mode": "auto"})
    files = sorted(p["file"] for p in res["passages"])
    assert res["method"] == "agent_teacher", res["method"]
    assert files == ["Deliberate.pdf", "Gauss Law.pdf"], files
    assert res["suppressed_below_relevance_floor"] == 1, res[
        "suppressed_below_relevance_floor"]
    print("PASS: agent-gathered passages are graded by the relevance floor")


if __name__ == "__main__":
    main()
