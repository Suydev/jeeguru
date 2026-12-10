"""Round 9 retrieval-fix regressions (deterministic, no LLM, no real index).

Live failure: "wave optics" returned laws of motion / MoI / communication /
kinematics / sound because LLM-written query variants crowded out the original
query's own hits in RAG-fusion. Three guarantees are pinned here:

1. LLM rewrites that share no topic term with the original (or its curated
   domain expansion) are dropped before they are searched.
2. Fusion reserves at least half of k (minimum 2) for the original query's
   own top hits, in the original query's order.
3. Direct mode no longer crashes when a semantic-only row carries score=None.

Run: PYTHONPATH=. python3 tests/test_retrieval_fix.py
"""
import unittest
from unittest.mock import patch

from jeeguru import advanced_retrieve as rag, retrieve

CFG = {"llm_base_url": "", "crag_enabled": False}


def hit(file, score=-5.0, text="wave optics interference fringe"):
    return {"file": file, "page": 1, "topic": "Wave optics", "text": text,
            "score": score, "retrieval_source": "fts",
            "retrieval_strategy": "and", "lexical_strategy": "and"}


class TopicAdmissibilityTests(unittest.TestCase):
    def test_off_topic_rewrites_are_rejected(self):
        for bad in ("laws of motion newton", "moment of inertia disc",
                    "communication systems modulation", "kinematics graphs"):
            self.assertFalse(rag._topic_admissible("wave optics", bad), bad)

    def test_rewrites_sharing_a_topic_term_are_kept(self):
        self.assertTrue(rag._topic_admissible("wave optics", "optics of waves"))
        self.assertTrue(rag._topic_admissible("wave optics", "wave optics"))
        # Curated domain expansions count as original topic terms.
        self.assertTrue(rag._topic_admissible("wave optics",
                                              "young double slit interference"))
        self.assertTrue(rag._topic_admissible("SHM", "simple harmonic motion period"))

    def test_llm_variants_without_topic_contact_are_dropped(self):
        llm_text = "laws of motion\nwave optics diffraction\nsound waves doppler\n"
        with patch.object(rag.llm, "configured", return_value=True), \
             patch.object(rag, "_llm_chat", return_value=llm_text):
            out = rag.generate_query_variants("wave optics", CFG, n=3)
        self.assertEqual(out, ["wave optics diffraction"])

    def test_step_back_and_crag_rewrite_fall_back_to_original(self):
        with patch.object(rag.llm, "configured", return_value=True), \
             patch.object(rag, "_llm_chat", return_value="laws of motion"):
            self.assertEqual(rag.step_back_query("wave optics", CFG), "wave optics")
            self.assertEqual(rag.crag_rewrite_query("wave optics", CFG), "wave optics")


class ReservedOriginalSlotsTests(unittest.TestCase):
    ORIGINAL = "wave optics"
    VARIANTS = ["wave optics", "diffraction interference polarisation",
                "huygens principle fringe width"]

    def _search(self, q, k, kind, cfg):
        if q == self.ORIGINAL:
            return [hit("A"), hit("B"), hit("C"), hit("D")]
        # Both rewrites agree on X, Y, Z, so RRF ranks them above A..D.
        return [hit("X"), hit("Y"), hit("Z")]

    def _run(self, k):
        with patch.object(rag, "_search_variant", side_effect=self._search), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]):
            return rag._rag_fusion_search(self.ORIGINAL, k, None, CFG,
                                          list(self.VARIANTS), grade=False)

    def test_rrf_alone_would_rank_rewrites_first(self):
        lists = [self._search(v, 8, None, CFG) for v in self.VARIANTS]
        fused = rag.reciprocal_rank_fusion(lists, top_n=4)
        self.assertEqual([h["file"] for h in fused][:3], ["X", "Y", "Z"])

    def test_minimum_two_slots_for_small_k(self):
        out = self._run(k=4)
        files = [h["file"] for h in out["passages"]]
        self.assertEqual(len(files), 4)
        self.assertEqual(files[:2], ["A", "B"])
        self.assertEqual(files[2:], ["X", "Y"])

    def test_half_of_k_reserved_for_larger_k(self):
        out = self._run(k=8)
        files = [h["file"] for h in out["passages"]]
        self.assertEqual(files[:4], ["A", "B", "C", "D"])
        self.assertEqual(files[4:], ["X", "Y", "Z"])
        self.assertEqual(len(set(files)), len(files))  # no duplicate pages

    def test_reserved_rows_are_never_offered_to_the_grader(self):
        graded = []

        def grade_batch(query, texts, cfg):
            graded.extend(texts)
            return [5] * len(texts)

        with patch.object(rag, "_search_variant", side_effect=self._search), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]), \
             patch.object(rag.llm, "configured", return_value=True), \
             patch.object(rag, "generate_query_variants", return_value=[]), \
             patch.object(rag, "grade_relevance_batch", side_effect=grade_batch) as batch:
            out = rag._rag_fusion_search(self.ORIGINAL, 4, None, CFG,
                                         list(self.VARIANTS), grade=True)
        files = [h["file"] for h in out["passages"]]
        self.assertEqual(files, ["A", "B", "X", "Y"])
        # Grading happens in ONE batch call offering exactly the
        # non-reserved candidates (X, Y, Z, C, D = the fused pool minus the
        # reserved A and B); the reserved rows are never offered. The old
        # per-passage grader stopped after 2 calls thanks to its early
        # break — the batch call replaces that whole loop.
        batch.assert_called_once()
        self.assertEqual(len(graded), 5)


class DirectModeNoneScoreTests(unittest.TestCase):
    def test_semantic_only_rows_sort_after_bm25_rows_without_crashing(self):
        rows = [{"file": "sem.pdf", "page": 2, "text": "t", "score": None,
                 "retrieval_source": "semantic", "semantic_score": 0.9},
                hit("weak", score=-2.0), hit("strong", score=-11.0)]
        with patch.object(rag, "_search_variant", return_value=rows), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]):
            out = rag._direct_search("wave optics", 8, None, CFG)
        self.assertEqual([h["file"] for h in out["passages"]],
                         ["strong", "weak", "sem.pdf"])
        self.assertEqual(out["method"], "direct_bm25_domain")


class CoverageVerdictTests(unittest.TestCase):
    CFG = {"retrieval_min_bm25_strong": -9.0}

    def test_legacy_rows_without_provenance_are_not_declared_uncovered(self):
        legacy = [{"file": "selected.pdf", "page": 3,
                   "text": "Selected evidence on friction."}]
        verdict = retrieve.no_coverage_verdict("friction", legacy, self.CFG)
        self.assertFalse(verdict["not_covered"])
        self.assertEqual(verdict["reason"], "ungradable_legacy_rows")

    def test_weak_or_junk_is_uncovered_and_strict_and_is_covered(self):
        junk = [{"file": "chem.pdf", "page": 9, "topic": "Atomic structure",
                 "text": "wave number of the spectral line", "score": -3.2,
                 "retrieval_source": "fts", "retrieval_strategy": "or",
                 "lexical_strategy": "or"}]
        self.assertTrue(retrieve.no_coverage_verdict("wave optics", junk,
                                                     self.CFG)["not_covered"])
        good = [hit("optics.pdf", score=-2.5)]  # strict-AND row, tiny index
        verdict = retrieve.no_coverage_verdict("wave optics", good, self.CFG)
        self.assertFalse(verdict["not_covered"])
        self.assertEqual(verdict["strong_hits"], 1)

    def test_empty_evidence_is_uncovered(self):
        self.assertTrue(retrieve.no_coverage_verdict("wave optics", [],
                                                     self.CFG)["not_covered"])


class LongQueryBackoffTests(unittest.TestCase):
    def _row(self, file, page, topic, text, score=-10.0, strategy="and"):
        return {"file": file, "page": page, "topic": topic, "text": text,
                "score": score, "retrieval_source": "fts",
                "retrieval_strategy": strategy, "lexical_strategy": strategy}

    def test_direct_and_auto_keep_adjacent_topic_phrase_hits(self):
        query = "conical pendulum time period derivation"
        circular6 = self._row(
            "12 CIRCULAR MOTION NOTES T25J1-min.pdf", 6,
            "CIRCULAR MOTION NOTES",
            "CONICAL PENDULUM derivation: bob moves in horizontal circle, "
            "tension components give time period formula", -14.0)
        circular7 = self._row(
            "12 CIRCULAR MOTION NOTES T25J1-min.pdf", 7,
            "CIRCULAR MOTION NOTES",
            "conical pendulum time period T is obtained from resolving tension",
            -13.5)
        # The full five-term OR fallback is entirely crowded by generic words.
        crowded = [
            self._row(f"generic-{i}.pdf", i, "Oscillation lab",
                      "pendulum time period derivation laboratory caution",
                      -24.0 + i, "or")
            for i in range(1, 13)
        ]
        # The adjacent topic phrase finds the right section, but a passing lab
        # mention ranks first by BM25. Compact phrase proximity must win.
        lab_mention = self._row(
            "73 Experimentsal Physics-min.pdf", 17,
            "Experimentsal Physics-min",
            "conical motion in a laboratory can twist the thread; after many "
            "unrelated instructions this apparatus is called a pendulum",
            -15.0)

        def fake_search(q, k, kind, cfg):
            if q == query:
                return crowded
            if q == "conical pendulum":
                return [lab_mention, circular6, circular7]
            return []

        with patch.object(rag, "_search_variant", side_effect=fake_search), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]):
            direct = rag._direct_search(query, 8, None, CFG)
            auto = rag._rag_fusion_search(query, 8, None, CFG, [query],
                                          grade=False)

        for result in (direct, auto):
            keys = [(h["file"], h["page"]) for h in result["passages"][:8]]
            self.assertIn(("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 6), keys)
            self.assertIn(("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 7), keys)


class GenericPairBudgetTests(unittest.TestCase):
    """A generic early bigram must not exhaust the anchor budget.

    Live failure: "Derive the time period of a conical pendulum" has content
    terms [time, period, conical, pendulum]. The first pair "time period" is
    generic (bm25 around -9.5, many compact hits) and used to fill all four
    anchor slots before the specific pair "conical pendulum" (bm25 around
    -12.5, two hits) was ever searched. Pairs must spend the budget in order
    of discriminativeness (strongest bm25 first), not query order.
    """
    QUERY = "Derive the time period of a conical pendulum"

    def _row(self, file, page, topic, text, score):
        return {"file": file, "page": page, "topic": topic, "text": text,
                "score": score, "retrieval_source": "fts",
                "retrieval_strategy": "and", "lexical_strategy": "and"}

    def _search(self, q, k, kind, cfg):
        if q == "time period":
            return [self._row(f"generic-{i}.pdf", i, "OSCILLATIONS NOTES",
                              "the time period of oscillation is T", -9.5 + i * 0.01)
                    for i in range(1, 9)]
        if q == "conical pendulum":
            return [self._row("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 7,
                              "CIRCULAR MOTION NOTES",
                              "conical pendulum: resolve tension, T = 2pi sqrt(L cos/g)",
                              -12.4),
                    self._row("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 6,
                              "CIRCULAR MOTION NOTES",
                              "CONICAL PENDULUM bob moves in a horizontal circle",
                              -12.9)]
        if q == self.QUERY:
            return self._search("time period", k, kind, cfg)
        return []

    def test_specific_later_pair_wins_anchor_slots(self):
        with patch.object(rag, "_search_variant", side_effect=self._search):
            anchors = rag._phrase_anchor_hits(self.QUERY, 5, None, CFG)
        keys = [(h["file"], h["page"]) for h in anchors]
        self.assertEqual(keys[:2], [("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 7),
                                    ("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 6)])
        self.assertLessEqual(len(anchors), 4)

    def test_direct_and_fusion_surface_the_specific_pair(self):
        with patch.object(rag, "_search_variant", side_effect=self._search), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]):
            direct = rag._direct_search(self.QUERY, 5, None, CFG)
            auto = rag._rag_fusion_search(self.QUERY, 5, None, CFG,
                                          [self.QUERY], grade=False)
        for result in (direct, auto):
            keys = [(h["file"], h["page"]) for h in result["passages"][:5]]
            self.assertIn(("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 6), keys)
            self.assertIn(("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 7), keys)


class PassingMentionCoverageTests(unittest.TestCase):
    CFG = {"retrieval_min_bm25_strong": -9.0}

    def _nuclear_row(self, query_strategy="and"):
        return {
            "file": "69 NUCLEAR PHYSICS T24J1-min.pdf",
            "page": 29,
            "topic": "NUCLEAR PHYSICS",
            "text": "Radio CARBON DATING. Living animals and plants derive "
                    "carbon from the atmosphere through photosynthesis. "
                    "Once dead, C14 beta decay gives the sample age.",
            "score": -13.9,
            "retrieval_source": "fts",
            "retrieval_strategy": query_strategy,
            "lexical_strategy": query_strategy,
        }

    def test_single_strict_and_passing_mention_is_not_coverage(self):
        verdict = retrieve.no_coverage_verdict(
            "Explain photosynthesis in plants", [self._nuclear_row()], self.CFG)
        self.assertTrue(verdict["not_covered"], verdict)

    def test_actual_chunk_topic_and_known_covered_topics_stay_covered(self):
        carbon = retrieve.no_coverage_verdict(
            "carbon dating", [self._nuclear_row()], self.CFG)
        self.assertFalse(carbon["not_covered"], carbon)

        conical = [{
            "file": "12 CIRCULAR MOTION NOTES T25J1-min.pdf",
            "page": 6, "topic": "CIRCULAR MOTION NOTES",
            "text": "CONICAL PENDULUM derivation gives time period by "
                    "resolving tension components in circular motion",
            "score": -14.0, "retrieval_source": "fts",
            "retrieval_strategy": "and_backoff",
            "lexical_strategy": "and_backoff",
        }]
        self.assertFalse(retrieve.no_coverage_verdict(
            "conical pendulum", conical, self.CFG)["not_covered"])

        wave = [hit("63 WAVE OPTICS NOTES T24J1-min.pdf", score=-12.0)]
        self.assertFalse(retrieve.no_coverage_verdict(
            "wave optics", wave, self.CFG)["not_covered"])


class SingleTermCoverageTests(unittest.TestCase):
    CFG = {"retrieval_min_bm25_strong": -9.0}

    def _row(self, text, topic="NUCLEAR PHYSICS", score=-6.9):
        return {
            "file": "69 NUCLEAR PHYSICS T24J1-min.pdf",
            "page": 29,
            "topic": topic,
            "text": text,
            "score": score,
            "retrieval_source": "fts",
            "retrieval_strategy": "and",
            "lexical_strategy": "and",
        }

    def test_single_term_once_in_unrelated_chunk_is_not_coverage(self):
        row = self._row(
            "Radio CARBON DATING. Living animals and plants derive carbon "
            "from the atmosphere through photosynthesis. Once dead, C14 beta "
            "decay gives the sample age.")
        verdict = retrieve.no_coverage_verdict("photosynthesis", [row], self.CFG)
        self.assertTrue(verdict["not_covered"], verdict)

    def test_single_term_repeated_in_dedicated_chunk_stays_covered(self):
        row = self._row(
            "Friction acts between rough surfaces. Static friction adjusts up "
            "to limiting friction and kinetic friction acts during sliding.",
            topic="FRICTION NOTES", score=-6.9)
        verdict = retrieve.no_coverage_verdict("friction", [row], self.CFG)
        self.assertFalse(verdict["not_covered"], verdict)

    def test_two_term_compact_topic_on_same_chunk_shape_stays_covered(self):
        row = self._row(
            "Radio CARBON DATING. Living animals and plants derive carbon "
            "from the atmosphere through photosynthesis. Once dead, C14 beta "
            "decay gives the sample age.")
        verdict = retrieve.no_coverage_verdict("carbon dating", [row], self.CFG)
        self.assertFalse(verdict["not_covered"], verdict)


def _fts_row(file, page, topic, text, score):
    return {"file": file, "page": page, "topic": topic, "text": text,
            "score": score, "retrieval_source": "fts",
            "retrieval_strategy": "and", "lexical_strategy": "and"}


class ExamScopeFallbackTests(unittest.TestCase):
    """An exam name in a topic ask must not strand retrieval in an empty scope.

    Live failure: "Give me a JEE Advanced style problem on rotational
    mechanics" was auto-routed to kind='pyq' by the bare exam name; the purged
    index has zero pyq chunks, so every search was empty and the verdict said
    "not covered" although rotation chapters exist in the notes.
    """
    ROT = _fts_row("18 ROTATIONAL STATICS T25J1-min.pdf", 17,
                   "ROTATIONAL STATICS",
                   "rotational mechanics problem: torque about the hinge, "
                   "rotational equilibrium of the rod", -10.5)

    def _search(self, q, k, kind, cfg):
        return [] if kind == "pyq" else [dict(self.ROT)]

    def _run(self, query):
        with patch.object(rag, "_search_variant", side_effect=self._search), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]), \
             patch.object(rag.llm, "configured", return_value=False):
            return rag.advanced_search(query, k=8, kind=None, mode="auto",
                                       cfg=CFG, use_loop=False)

    def test_exam_style_topic_ask_searches_notes(self):
        q = "Give me a JEE Advanced style problem on rotational mechanics"
        self.assertFalse(rag._looks_like_pyq(q))
        out = self._run(q)
        self.assertIn(("18 ROTATIONAL STATICS T25J1-min.pdf", 17),
                      [(h["file"], h["page"]) for h in out["passages"]])

    def test_empty_auto_routed_paper_scope_falls_back_unscoped(self):
        q = "JEE Advanced 2023 paper rotational mechanics question"
        self.assertTrue(rag._looks_like_pyq(q))  # genuine paper intent
        out = self._run(q)
        self.assertTrue(out["passages"])
        self.assertEqual(out.get("kind_fallback"), "pyq_empty_to_unscoped")

    def test_explicit_pyq_scope_is_never_widened(self):
        with patch.object(rag, "_search_variant", side_effect=self._search), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]), \
             patch.object(rag.llm, "configured", return_value=False):
            out = rag.advanced_search("rotational mechanics paper", k=8,
                                      kind="pyq", mode="auto", cfg=CFG,
                                      use_loop=False)
        self.assertEqual(out["passages"], [])
        self.assertNotIn("kind_fallback", out)


class HydeAnchorTests(unittest.TestCase):
    """HyDE (auto routes derive/what-is asks there) must keep phrase anchors.

    Live failure: auto mode sent "Derive the time period of a conical
    pendulum" to _hyde_search, which never consulted phrase anchors, so the
    generic full-query hits filled k and Circular Motion p.6/p.7 vanished.
    """
    QUERY = "Derive the time period of a conical pendulum"
    C7 = _fts_row("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 7,
                  "CIRCULAR MOTION NOTES",
                  "conical pendulum: resolve tension, T = 2pi sqrt(L cos/g)", -12.4)
    C6 = _fts_row("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 6,
                  "CIRCULAR MOTION NOTES",
                  "CONICAL PENDULUM bob moves in a horizontal circle", -12.9)

    def _search(self, q, k, kind, cfg):
        if q == "conical pendulum":
            return [dict(self.C7), dict(self.C6)]
        if q in (self.QUERY, "time period"):
            return [_fts_row(f"generic-{i}.pdf", i, "OSCILLATIONS NOTES",
                             "the time period of oscillation is T", -9.5 + i * 0.01)
                    for i in range(1, 9)]
        return []

    def test_hyde_prepends_specific_phrase_anchors(self):
        with patch.object(rag, "_search_variant", side_effect=self._search), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]), \
             patch.object(rag.llm, "configured", return_value=False):
            out = rag._hyde_search(self.QUERY, 5, None, CFG)
        keys = [(h["file"], h["page"]) for h in out["passages"]]
        self.assertEqual(len(keys), 5)
        self.assertEqual(len(set(keys)), 5)
        self.assertIn(("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 7), keys)
        self.assertIn(("12 CIRCULAR MOTION NOTES T25J1-min.pdf", 6), keys)


if __name__ == "__main__":
    unittest.main()
