"""LLMManager.chat — provider rotation must never stitch answers.

A provider that fails MID-STREAM has already yielded part of its
answer to the caller. Rotating to the next provider then appends that
provider's whole answer after the fragment, so the student gets two
heads of one answer ("The answer is" + a complete answer from the
top). The honest outcome is to raise: the caller reports the failure
instead of serving the stitched text. Rotation stays for providers
that fail BEFORE yielding anything.

No network: fake providers only.

    python tests/test_llm_manager.py
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeeguru.llm.base import LLMProviderError  # noqa: E402
from jeeguru.llm.manager import LLMManager, LLMManagerError  # noqa: E402


class FakeProvider:
    """A provider that yields its deltas, then optionally fails."""

    def __init__(self, name, deltas, fail=None):
        self.name = name
        self.deltas = list(deltas)
        self.fail = fail
        self.called = False

    def stream_chat(self, messages, temp, max_tokens):
        self.called = True
        for d in self.deltas:
            yield d
        if self.fail:
            raise LLMProviderError(self.fail)


class RotationTests(unittest.TestCase):
    def test_partial_yield_then_failure_raises_instead_of_rotating(self):
        a = FakeProvider("a", ["The answer is "],
                         fail="mid-stream 429")
        b = FakeProvider("b", ["A complete answer from the top."])
        mgr = LLMManager([a, b])
        with self.assertRaises(LLMManagerError):
            list(mgr.chat([{"role": "user", "content": "q"}], 0.2, 100))
        # The second provider must never have been tried: its answer
        # would have been stitched onto the fragment.
        self.assertFalse(b.called)

    def test_failure_before_any_yield_still_rotates(self):
        a = FakeProvider("a", [], fail="auth rejected")
        b = FakeProvider("b", ["A complete answer."])
        mgr = LLMManager([a, b])
        self.assertEqual(
            "".join(mgr.chat([{"role": "user", "content": "q"}], 0.2, 100)),
            "A complete answer.")
        self.assertTrue(b.called)

    def test_first_success_stops_rotation(self):
        a = FakeProvider("a", ["Done."])
        b = FakeProvider("b", ["Never reached."])
        mgr = LLMManager([a, b])
        self.assertEqual(
            "".join(mgr.chat([{"role": "user", "content": "q"}], 0.2, 100)),
            "Done.")
        self.assertFalse(b.called)

    def test_all_fail_before_yielding_raises_the_last_error(self):
        a = FakeProvider("a", [], fail="first down")
        b = FakeProvider("b", [], fail="second down")
        mgr = LLMManager([a, b])
        with self.assertRaises(LLMManagerError) as cm:
            list(mgr.chat([{"role": "user", "content": "q"}], 0.2, 100))
        self.assertIn("second down", str(cm.exception))


if __name__ == "__main__":
    unittest.main()
