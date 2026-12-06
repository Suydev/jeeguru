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

from jeerag import advanced_retrieve as rag, retrieve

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

        def grade(query, text, cfg):
            graded.append(text)
            return 5

        with patch.object(rag, "_search_variant", side_effect=self._search), \
             patch.object(rag.retrieve, "diagrams_for", return_value=[]), \
             patch.object(rag.llm, "configured", return_value=True), \
             patch.object(rag, "generate_query_variants", return_value=[]), \
             patch.object(rag, "grade_relevance", side_effect=grade):
            out = rag._rag_fusion_search(self.ORIGINAL, 4, None, CFG,
                                         list(self.VARIANTS), grade=True)
        files = [h["file"] for h in out["passages"]]
        self.assertEqual(files[:2], ["A", "B"])
        # Only filler candidates (X, Y, ...) were graded; A and B were not.
        self.assertEqual(len(graded), 2)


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


if __name__ == "__main__":
    unittest.main()
