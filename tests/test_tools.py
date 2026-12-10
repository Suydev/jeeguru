"""tools._cap: the payload shrinker must always terminate.

A payload over the byte limit whose lists are all down to one item
cannot shrink by halving ([:1] is a no-op); the shrink loop used to
spin there forever, hanging the tool call's thread and burning the
call's whole timeout before the executor gave up.

Run: python -m unittest discover -s tests -p test_tools.py -v
"""
import json
import threading
import unittest

from jeeguru import tools


def _capped(payload, timeout_s=5.0):
    """Run _cap in a thread: the test must fail, not hang, on a loop."""
    done = []
    th = threading.Thread(target=lambda: done.append(tools._cap(payload)),
                          daemon=True)
    th.start()
    th.join(timeout_s)
    if th.is_alive():
        raise AssertionError("_cap did not return within "
                             f"{timeout_s}s (infinite loop)")
    return done[0]


class CapTests(unittest.TestCase):
    def test_single_item_lists_terminate(self):
        # One list item with many long fields: over the limit after
        # trimming, and the only list is already at one item.
        payload = {"questions": [
            {f"field{i}": "x" * 300 for i in range(25)}]}
        self.assertGreater(
            len(json.dumps(payload, ensure_ascii=False)), tools.MAX_PAYLOAD)
        out = _capped(payload)
        # The fallback is the truncated JSON text itself (the same
        # fallback the no-lists case already returns): a plain string,
        # cut to the limit, never a hang.
        self.assertIsInstance(out, str)
        self.assertLessEqual(len(out), tools.MAX_PAYLOAD + 1)

    def test_big_lists_still_shrink_as_dicts(self):
        payload = {"passages": [{"text": "x" * 300} for _ in range(20)]}
        self.assertGreater(
            len(json.dumps(payload, ensure_ascii=False)), tools.MAX_PAYLOAD)
        out = _capped(payload)
        self.assertIsInstance(out, dict)
        self.assertLess(len(out["passages"]), 20)
        self.assertLessEqual(
            len(json.dumps(out, ensure_ascii=False, default=str)),
            tools.MAX_PAYLOAD)

    def test_small_payloads_pass_through(self):
        payload = {"ok": True, "passages": [{"text": "short"}]}
        self.assertEqual(_capped(payload), payload)


if __name__ == "__main__":
    unittest.main()
