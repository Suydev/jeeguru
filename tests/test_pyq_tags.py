"""Unified PYQ tagging index (jeeguru/pyq_tags.py)."""
import json
import tempfile
import unittest
from pathlib import Path

from jeeguru import pyq_tags


class CanonicalTests(unittest.TestCase):
    def test_multi_correct_from_type_and_answer_key(self):
        self.assertEqual(pyq_tags.canonical_type("mcqm"), "multi-correct")
        self.assertEqual(pyq_tags.canonical_type("mcq", ["a", "c"]),
                         "multi-correct")
        self.assertEqual(pyq_tags.canonical_type("mcq", ["a"]), "mcq")
        self.assertEqual(pyq_tags.canonical_type("integer"), "integer")

    def test_name_variants_collapse_to_most_common(self):
        rows = [
            {"subject": "physics", "topicId": "rc-circuit", "topic": "RC Circuit"},
            {"subject": "physics", "topicId": "rc-circuit", "topic": "RC Circuit"},
            {"subject": "physics", "topicId": "rc-circuit", "topic": "Rc Circuit"},
        ]
        names = pyq_tags.canonical_names(rows, "topicId", "topic")
        self.assertEqual(names[("physics", "rc-circuit")], "RC Circuit")

    def test_tag_record_merges_every_dimension(self):
        tag = pyq_tags.tag_record(
            {"subject": "Physics", "chapter": "Capacitor",
             "chapterId": "capacitor", "topic": "Capacitance",
             "topicId": "capacitance", "type": "mcq", "correct": ["a", "b"],
             "difficulty": "Hard", "exam": "JEE-Advanced", "year": 2023},
            {"subtopic_id": "dielectric", "subtopic": "Dielectric"},
            {"unique_class": "unique", "derived_class": "derived_unique",
             "concept_trap": "series dielectric", "repeat_of": None,
             "unique_source": "redo"})
        self.assertEqual(tag["type"], "multi-correct")
        self.assertEqual(tag["difficulty"], "hard")
        self.assertEqual(tag["uniqueClass"], "unique")
        self.assertIn("chapter:capacitor", tag["tags"])
        self.assertIn("subtopic:dielectric", tag["tags"])
        self.assertIn("unique:unique", tag["tags"])


class RedoBuildTests(unittest.TestCase):
    def _write(self, folder, name, payload):
        path = Path(folder) / name
        path.write_text(json.dumps(payload))
        return path

    def test_bare_repeats_get_concept_from_clusters(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = self._write(tmp, "cap-result.json", {
                "chapter": "Capacitance (Physics)", "total": 3,
                "unique_qids": [{"qid": "u1", "concept": "dielectric series"}],
                "repeat_qids": ["r1", "r2"]})
            clusters = self._write(tmp, "cap-clusters.json", [
                {"concept": "dielectric series", "qids": ["r1", "r2", "u1"]}])
            payload = pyq_tags.build_redo([result], [clusters])
        self.assertEqual(payload["_meta"]["counts"],
                         {"total": 3, "unique": 1, "repeat": 2})
        self.assertEqual(payload["questions"]["r1"]["of_qid"], "u1")
        self.assertEqual(payload["questions"]["r1"]["concept"],
                         "dielectric series")

    def test_double_count_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = self._write(tmp, "x-result.json", {
                "chapter": "X", "total": 2,
                "unique_qids": [{"qid": "q1", "concept": "c"}],
                "repeat_qids": [{"qid": "q1", "of_qid": "q1"}]})
            with self.assertRaises(ValueError):
                pyq_tags.build_redo([result])

    def test_committed_sidecar_reconciles(self):
        redo = json.loads(pyq_tags.REDO_PATH.read_text())
        counts = redo["_meta"]["counts"]
        self.assertEqual(counts["total"], len(redo["questions"]))
        self.assertEqual(counts["unique"] + counts["repeat"], counts["total"])
        capacitance = [v for v in redo["questions"].values()
                       if "Capacitance" in (v.get("chapter") or "")]
        self.assertEqual(len(capacitance), 205)
        self.assertEqual(
            sum(1 for v in capacitance if v["class"] == "unique"), 56)

    def test_redo_wins_over_derived(self):
        index = pyq_tags.load_unique_index()
        redo = json.loads(pyq_tags.REDO_PATH.read_text())["questions"]
        for qid, entry in list(redo.items())[:50]:
            self.assertEqual(index[qid]["unique_source"], "redo")
            self.assertEqual(index[qid]["unique_class"], entry["class"])


if __name__ == "__main__":
    unittest.main()
