#!/usr/bin/env python3
"""Acceptance gate for the Sources-panel per-passage relevance floor."""
from unittest.mock import patch

from jeeguru import retrieve, webapp


CFG = {
    "top_k": 8,
    "retrieval_min_bm25_strong": -9.0,
    "llm_base_url": "",
    "agent_teacher": False,
}


def row(file, page, text, score, strategy="or", topic="MECHANICS"):
    return {
        "file": file,
        "page": page,
        "topic": topic,
        "text": text,
        "score": score,
        "retrieval_source": "fts",
        "retrieval_strategy": strategy,
        "lexical_strategy": strategy,
    }


def main():
    strong = row(
        "friction.pdf", 4,
        "Limiting friction acts between rough surfaces; friction equals mu N.",
        -13.0, "and", "FRICTION NOTES")
    weak = row(
        "unrelated.pdf", 9,
        "A passing mention of friction appears in unrelated instructions.",
        -2.0, "or", "EXPERIMENTS")
    guess = row(
        "guess.pdf", 2, "friction", retrieve.TOPIC_GUESS_SCORE,
        "topic_like", "FRICTION")
    guess["retrieval_source"] = retrieve.TOPIC_GUESS_RETRIEVAL_SOURCE

    kept = retrieve.relevance_floor_hits(
        "explain limiting friction", [strong, weak, guess], CFG)
    assert kept == [strong], kept

    legacy = {"file": "legacy.pdf", "page": 1,
              "topic": "FRICTION", "text": "legacy selected passage"}
    assert retrieve.relevance_floor_hits("friction", [legacy], CFG) == [legacy]

    result = {
        "passages": [strong, weak],
        "diagrams": [
            {"file": "friction.pdf", "page": 4, "url": "/strong.png"},
            {"file": "unrelated.pdf", "page": 9, "url": "/weak.png"},
        ],
        "method": "test",
        "loops": 1,
        "reranked": False,
        "query_variants": ["explain limiting friction"],
        "trace": [],
        "evidence": {"label": "UNASSESSED", "grades": []},
    }
    with patch.object(webapp.advanced_retrieve, "advanced_search",
                      return_value=result), \
         patch.object(webapp, "_related_pyq", return_value=[]):
        out = webapp.answer_retrieval(
            "explain limiting friction", CFG, {"mode": "quick"})
    assert out["passages"] == [strong], out["passages"]
    assert out["diagrams"] == [result["diagrams"][0]], out["diagrams"]
    assert out["suppressed_below_relevance_floor"] == 1, out
    assert not out["not_covered"], out

    source = (webapp.Path(__file__).parents[1] /
              "web/src/components/shell/SourcesPanel.tsx").read_text()
    assert "ctx.passages.filter" in source
    assert "Also retrieved" in source
    print("PASS: weak tail passages cannot reach Sources > Also retrieved")


if __name__ == "__main__":
    main()
