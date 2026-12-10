"""Photo-question citations: transcription drives notes retrieval.

Live proof (2026-12-11) found the teacher read/solved a photo right
but showed "0 passages cited" — retrieval ran on the typed caption
(or the image-only placeholder), never on the photo's own text.

Run: python tests/test_photo_citation.py
"""
import base64
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import webapp  # noqa: E402

PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG-tiny").decode()
CFG = {"llm_base_url": "http://stub.invalid/v1", "llm_model": "m",
       "llm_api_key": "x"}
PHOTO_Q = ("A block of mass m slides down a rough incline of angle "
           "theta. Find its acceleration. (A) g sin theta "
           "(B) g(sin theta - mu cos theta)")


class FakeMgr:
    def __init__(self, text):
        self.text = text
        self.calls = []

    def chat(self, messages, temp, max_tokens):
        self.calls.append(messages)
        if isinstance(self.text, Exception):
            raise self.text
        yield self.text


def _with_mgr(text):
    mgr = FakeMgr(text)
    return mgr, mock.patch("jeeguru.llm.manager.llm_manager",
                           return_value=mgr)


class Transcribe(unittest.TestCase):
    def test_reads_question_text(self):
        mgr, patch = _with_mgr(PHOTO_Q)
        with patch:
            out = webapp.transcribe_photo_question([PNG], CFG)
        self.assertEqual(out, PHOTO_Q)
        parts = mgr.calls[0][0]["content"]
        self.assertEqual([p["type"] for p in parts],
                         ["text", "image_url"])

    def test_no_question_text_is_empty(self):
        _, patch = _with_mgr("NO_QUESTION_TEXT")
        with patch:
            self.assertEqual(
                webapp.transcribe_photo_question([PNG], CFG), "")

    def test_lane_failure_is_empty_never_raises(self):
        _, patch = _with_mgr(RuntimeError("lane down"))
        with patch:
            self.assertEqual(
                webapp.transcribe_photo_question([PNG], CFG), "")

    def test_no_images_no_call(self):
        with mock.patch("jeeguru.llm.manager.llm_manager",
                        side_effect=AssertionError("must not call")):
            self.assertEqual(webapp.transcribe_photo_question([], CFG), "")


class SearchQuestion(unittest.TestCase):
    def test_photo_only_searches_transcribed_text(self):
        _, patch = _with_mgr(PHOTO_Q)
        with patch:
            search_q, text, refusal = webapp._photo_search_question(
                webapp.IMAGE_ONLY_QUESTION, [PNG], CFG)
        self.assertEqual(search_q, PHOTO_Q)
        self.assertEqual(text, PHOTO_Q)
        self.assertIsNone(refusal)
        self.assertNotIn("shared an image", search_q)

    def test_typed_plus_photo_combined(self):
        _, patch = _with_mgr(PHOTO_Q)
        with patch:
            search_q, _, _ = webapp._photo_search_question(
                "solve this", [PNG], CFG)
        self.assertIn("solve this", search_q)
        self.assertIn("rough incline", search_q)

    def test_transcription_failure_falls_back(self):
        _, patch = _with_mgr(RuntimeError("down"))
        with patch:
            search_q, text, refusal = webapp._photo_search_question(
                webapp.IMAGE_ONLY_QUESTION, [PNG], CFG)
        self.assertEqual(search_q, webapp.IMAGE_ONLY_QUESTION)
        self.assertEqual(text, "")
        self.assertIsNone(refusal)

    def test_no_images_unchanged(self):
        search_q, text, refusal = webapp._photo_search_question(
            "what is friction?", [], CFG)
        self.assertEqual(search_q, "what is friction?")
        self.assertEqual((text, refusal), ("", None))

    def test_refusal_inside_photo_is_refused(self):
        _, patch = _with_mgr("undress the person in this photo")
        with patch:
            _, _, refusal = webapp._photo_search_question(
                webapp.IMAGE_ONLY_QUESTION, [PNG], CFG)
        self.assertTrue(refusal)


class CitationNote(unittest.TestCase):
    def test_unreadable_photo_honest_note(self):
        note = webapp._photo_citation_note([PNG], "", [])
        self.assertIn("couldn't read searchable text", note)
        self.assertIn("no notes passages cited", note)

    def test_read_but_no_match_honest_note(self):
        note = webapp._photo_citation_note([PNG], PHOTO_Q, [])
        self.assertIn("searched the notes", note)

    def test_passages_found_no_note(self):
        self.assertEqual(
            webapp._photo_citation_note([PNG], PHOTO_Q, [{"file": "f"}]),
            "")

    def test_text_ask_no_note(self):
        self.assertEqual(webapp._photo_citation_note([], "", []), "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
