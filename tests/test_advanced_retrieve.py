"""Deterministic advanced-RAG regressions. No endpoint or PDF dependencies.

Run: python -m unittest discover -s tests -p test_advanced_retrieve.py -v
"""
import unittest
from unittest.mock import patch

from jeeguru import advanced_retrieve as rag, rerank

CFG = {"llm_base_url": "", "crag_enabled": True}


def hit(page=1, text="friction limiting angle"):
    return {"file": "notes.pdf", "page": page, "text": text, "score": -1}


def result(passages=None):
    return {"passages": [hit()] if passages is None else passages,
            "diagrams": [], "method": "test", "query_variants": ["friction"]}


class AdvancedRetrievalTests(unittest.TestCase):
    def test_synonyms_match_words_not_substrings(self):
        self.assertNotIn("moment of inertia", rag._synonym_terms("friction"))
        self.assertNotIn("differential equation", rag._synonym_terms("derive a formula"))
        self.assertIn("simple harmonic motion", rag._synonym_terms("Explain SHM"))
        self.assertIn("permutation and combination", rag._synonym_terms("P&C problems"))

    def test_ambiguous_abbreviations_need_their_domain_meaning(self):
        # "I" is a pronoun in ordinary questions, not moment of inertia.
        for question in ("Can I derive the condition for rolling?",
                         "How do I solve this?",
                         "Should I use energy conservation?"):
            self.assertNotIn("moment of inertia", rag._synonym_terms(question))
        # ...but a standalone capital I in physics context still expands.
        for question in ("I of a disc", "What is I?", "radius of gyration and I"):
            self.assertIn("moment of inertia", rag._synonym_terms(question))
        # "de" must be the uppercase differential-equations abbreviation.
        self.assertNotIn("differential equation",
                         rag._synonym_terms("de Broglie wavelength"))
        self.assertIn("differential equation", rag._synonym_terms("DE problems"))

    def test_crag_parses_irrelevant_and_ambiguous(self):
        with patch.object(rag.llm, "configured", return_value=True):
            for output, expected in [("IRRELEVANT: off topic", "IRRELEVANT"),
                                     ("AMBIGUOUS", "AMBIGUOUS"),
                                     ("RELEVANT", "RELEVANT"), ("", "UNASSESSED")]:
                with self.subTest(output=output), patch.object(rag, "_llm_chat", return_value=output):
                    graded = rag.crag_grade_passages("question", [hit()], CFG)
                    self.assertEqual(graded["label"], expected)
                    self.assertEqual(graded["should_rewrite"], expected in ("IRRELEVANT", "AMBIGUOUS"))

    def test_crag_grades_all_passages_in_one_call(self):
        # The batched grader spends exactly one LLM call however many
        # passages it grades, and keeps the old verdict aggregation.
        hits = [hit(page=p) for p in (1, 2, 3)]
        reply = "1: IRRELEVANT\n2: RELEVANT\n3: AMBIGUOUS"
        with patch.object(rag.llm, "configured", return_value=True), \
                patch.object(rag, "_llm_chat", return_value=reply) as chat:
            graded = rag.crag_grade_passages("question", hits, CFG)
        self.assertEqual(chat.call_count, 1)
        self.assertEqual([g["label"] for g in graded["grades"]],
                         ["IRRELEVANT", "RELEVANT", "AMBIGUOUS"])
        self.assertEqual(graded["label"], "RELEVANT")
        self.assertFalse(graded["should_rewrite"])
        # A dead grader (empty reply) still degrades to UNASSESSED.
        with patch.object(rag.llm, "configured", return_value=True), \
                patch.object(rag, "_llm_chat", return_value=""):
            graded = rag.crag_grade_passages("question", hits, CFG)
        self.assertEqual(graded["label"], "UNASSESSED")
        self.assertFalse(graded["should_rewrite"])

    def test_empty_and_offline_are_not_relevant(self):
        self.assertEqual(rag.crag_grade_passages("q", [], CFG)["label"], "EMPTY")
        self.assertEqual(rag.crag_grade_passages("q", [hit()], CFG)["label"], "UNASSESSED")

    def test_loop_does_not_pre_retrieve(self):
        with patch.object(rag.llm, "configured", return_value=True), \
             patch.object(rag, "_direct_search", return_value=result()) as search, \
             patch.object(rag, "crag_grade_passages", return_value={"label": "RELEVANT", "grades": []}):
            out = rag.advanced_search("friction", cfg=CFG, mode="direct")
        self.assertEqual(search.call_count, 1)
        self.assertEqual(out["loops"], 1)

    def test_retry_empty_then_relevant_grades_original_and_keeps_scope(self):
        with patch.object(rag, "advanced_search", side_effect=[result([]), result()]) as search, \
             patch.object(rag, "crag_grade_passages", side_effect=[
                 {"label": "EMPTY", "should_rewrite": True}, {"label": "RELEVANT"}]) as grade, \
             patch.object(rag, "crag_rewrite_query", return_value="rewritten"):
            out = rag.AgentLoop(CFG, max_loops=2).run("original", kind="notes", mode="deep")
        self.assertEqual(out["loops"], 2)
        self.assertTrue(out["passages"])
        self.assertEqual(search.call_args_list[1].args[0], "rewritten")
        self.assertEqual(search.call_args_list[1].kwargs["kind"], "notes")
        self.assertEqual(search.call_args_list[1].kwargs["mode"], "deep")
        self.assertEqual([c.args[0] for c in grade.call_args_list], ["original", "original"])

    def test_empty_retry_cannot_replace_partial_evidence(self):
        with patch.object(rag, "advanced_search", side_effect=[result(), result([])]), \
             patch.object(rag, "crag_grade_passages", side_effect=[
                 {"label": "AMBIGUOUS", "should_rewrite": True}, {"label": "EMPTY"}]), \
             patch.object(rag, "crag_rewrite_query", return_value="rewritten"):
            out = rag.AgentLoop(CFG, max_loops=2).run("original")
        self.assertTrue(out["passages"])
        self.assertEqual(out["evidence"]["label"], "AMBIGUOUS")

    def test_deep_fuses_then_reranks_without_pregrading(self):
        with patch.object(rag, "_rag_fusion_search", return_value=result([hit(1), hit(2)])) as fusion, \
             patch.object(rerank, "rerank_passages", return_value=[hit(2)]) as rank, \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]):
            out = rag.advanced_search("friction", k=1, cfg=CFG, mode="deep")
        self.assertEqual(out["method"], "deep_fusion_rerank")
        self.assertFalse(fusion.call_args.kwargs["grade"])
        self.assertEqual(len(rank.call_args.args[1]), 2)
        self.assertEqual(out["passages"][0]["page"], 2)
        self.assertEqual(out["evidence"]["label"], "UNASSESSED")

    def test_rerank_option_calls_module_not_boolean(self):
        with patch.object(rerank, "two_stage_retrieve", return_value=result()) as rank:
            out = rag.advanced_search("q", cfg=CFG, rerank=True, use_loop=False)
        rank.assert_called_once()
        self.assertEqual(out["method"], "test")

    def test_offline_rerank_never_calls_provider(self):
        with patch.object(rerank, "_llm_rerank_scores") as score:
            out = rerank.rerank_passages("friction", [hit(text="unrelated"), hit(2)], CFG)
        score.assert_not_called()
        self.assertEqual(out[0]["page"], 2)
        self.assertEqual(out[0]["rerank_score"], 5)
        self.assertEqual(out[0]["rerank_source"], "fallback")

    def test_reranker_failure_does_not_repeat_timeout(self):
        # Batched scoring: a failing provider costs one call per chunk of
        # passages (12 here = exactly one call), never one timeout per
        # candidate, and every passage falls back to the keyword score.
        with patch.object(rerank.llm, "configured", return_value=True), \
             patch.object(rerank, "_llm_rerank_scores",
                          side_effect=lambda q, ps, cfg: [None] * len(ps)) as score:
            out = rerank.rerank_passages("friction", [hit(i) for i in range(12)], CFG)
        score.assert_called_once()
        self.assertTrue(all(h["rerank_source"] == "fallback" for h in out))

    def test_rrf_does_not_count_same_page_twice_per_query(self):
        out = rag.reciprocal_rank_fusion([[hit(), hit()], [hit(2)]])
        self.assertEqual(len(out), 2)
        self.assertAlmostEqual(out[0]["score"], 1 / 61)
        self.assertEqual(out[0]["score"], out[1]["score"])

    def test_deep_loop_budget_and_candidate_cap(self):
        with patch.object(rag.llm, "configured", return_value=True), \
             patch.object(rag, "_rag_fusion_search", side_effect=lambda *a, **k: result()) as fusion, \
             patch.object(rerank, "rerank_passages", return_value=[hit()]), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]), \
             patch.object(rag, "crag_grade_passages", return_value={"label": "IRRELEVANT", "should_rewrite": True}), \
             patch.object(rag, "crag_rewrite_query", return_value="rewritten") as rewrite:
            out = rag.advanced_search("original", k=12, mode="deep", cfg=CFG)
        self.assertEqual(out["loops"], 2)
        self.assertEqual(fusion.call_count, 2)
        self.assertEqual(fusion.call_args.args[1], 24)
        rewrite.assert_called_once()

    def test_crag_disabled_does_not_call_grader(self):
        with patch.object(rag, "advanced_search", return_value=result()), \
             patch.object(rag, "crag_grade_passages") as grade, \
             patch.object(rag, "grade_relevance") as legacy_grade:
            out = rag.AgentLoop(CFG, crag_enabled=False).run("q")
        grade.assert_not_called()
        legacy_grade.assert_not_called()
        self.assertEqual(out["evidence"]["label"], "UNASSESSED")
        self.assertEqual(out["loops"], 1)

    def test_distillation_preserves_order_and_original(self):
        text = "First define friction. Then calculate limiting friction. " + "Unrelated words. " * 20
        distilled = rag.distill_passage(text, "limiting friction", max_chars=60)
        self.assertLessEqual(len(distilled), 60)
        self.assertTrue(distilled.startswith("First define friction."))
        self.assertIn("Then calculate", distilled)


class VariantDedupeTests(unittest.TestCase):
    """The fusion search set is deduplicated and capped (cost control):
    before, domain + LLM + step-back + decomposition variants stacked to
    ~9 searched sub-queries per round; now at most MAX_FUSION_VARIANTS."""

    def test_exact_and_punctuation_variants_collapse(self):
        out = rag.dedupe_variants([
            "limiting friction formula",
            "Limiting friction formula!",
            "limiting  friction   formula",
            "angle of repose derivation",
        ])
        self.assertEqual(out, ["limiting friction formula",
                               "angle of repose derivation"])

    def test_near_identical_variants_collapse(self):
        out = rag.dedupe_variants([
            "derive time period of simple pendulum",
            "derive the time period of simple pendulum",
            "derive time period of a conical pendulum",
        ])
        self.assertEqual(len(out), 2)
        self.assertEqual(out[0], "derive time period of simple pendulum")

    def test_cap_is_enforced_and_original_stays_first(self):
        variants = [f"topic {i} completely different wording {i}" for i in range(9)]
        out = rag.dedupe_variants(variants)
        self.assertEqual(len(out), rag.MAX_FUSION_VARIANTS)
        self.assertEqual(out[0], variants[0])

    def test_fusion_searches_only_the_deduped_set(self):
        many = [f"variant {i} unique terms {i}" for i in range(8)]
        with patch.object(rag, "expand_query_domain", return_value=["q"]), \
             patch.object(rag, "generate_query_variants", return_value=many), \
             patch.object(rag, "step_back_query", return_value=""), \
             patch.object(rag, "decompose_query", return_value=[]), \
             patch.object(rag, "_search_variant", return_value=[]) as search, \
             patch.object(rag.llm, "configured", return_value=False):
            out = rag._rag_fusion_search("q", 4, None, CFG, ["q"], grade=False)
        self.assertLessEqual(search.call_count, rag.MAX_FUSION_VARIANTS)
        self.assertLessEqual(len(out["query_variants"]), rag.MAX_FUSION_VARIANTS)


if __name__ == "__main__":
    unittest.main()
