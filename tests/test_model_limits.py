"""jeeguru.llm.limits — the model-derived budget resolver and the
evidence admission gate (Suyash, 2026-12-09: budgets come from the
model's own context window; reading ceilings are 200 passages and 300
diagrams, admitted until the window's input budget fills).

Covered here:
- derivation order: provider metadata → env/config override → stated
  default, per field, with the fallback VISIBLE in the result;
- the stale config.json llm_max_tokens (512) is dead: it never enters
  the derivation, so the silent-empty failure it caused cannot recur;
- generation caps are the model's own maximum output;
- admission: a huge-window model admits up to the ceilings, a
  small-window model admits fewer and never overflows its budget,
  diagrams only ride on admitted pages.
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeeguru.llm import limits  # noqa: E402

CFG = {"llm_base_url": "http://stub.invalid/v1", "llm_model": "stub-model",
       "llm_api_key": "x"}


def _passages(n, chars=2000):
    return [{"file": "N.pdf", "page": i + 1, "topic": "T",
             "text": "x" * chars} for i in range(n)]


def _diagrams(pages, per_page=1):
    out = []
    for p in pages:
        for j in range(per_page):
            out.append({"file": "N.pdf", "page": p,
                        "url": f"/data/diagrams/N/p{p}_{j}.png",
                        "path": f"data/diagrams/N/p{p}_{j}.png"})
    return out


class ResolverOrderTests(unittest.TestCase):
    def setUp(self):
        self._orig_fetch = limits._fetch_metadata
        limits._clear_cache()
        self.addCleanup(self._restore)

    def _restore(self):
        limits._fetch_metadata = self._orig_fetch
        limits._clear_cache()

    def _stub(self, context, max_out):
        limits._fetch_metadata = lambda base, model, key: (
            context, max_out, "stub metadata")

    def test_metadata_wins_over_override(self):
        self._stub(200_000, 50_000)
        lim = limits.model_limits({**CFG, "llm_context_tokens": 999_999,
                                   "llm_max_output_tokens": 999_999})
        self.assertEqual(lim["context_tokens"], 200_000)
        self.assertEqual(lim["max_output_tokens"], 50_000)
        self.assertEqual(lim["source"], "metadata")

    def test_override_fills_only_the_fields_metadata_lacks(self):
        self._stub(200_000, None)
        lim = limits.model_limits({**CFG, "llm_max_output_tokens": 777})
        self.assertEqual(lim["context_tokens"], 200_000)
        self.assertEqual(lim["max_output_tokens"], 777)
        self.assertEqual(lim["source"], "metadata")

    def test_failed_metadata_falls_to_override_visibly(self):
        def boom(base, model, key):
            raise OSError("no route")
        limits._fetch_metadata = boom
        lim = limits.model_limits({**CFG, "llm_context_tokens": 96_000})
        self.assertEqual(lim["context_tokens"], 96_000)
        self.assertEqual(lim["source"], "env")
        self.assertIn("metadata fetch failed", lim["detail"])

    def test_nothing_known_falls_to_the_stated_default_visibly(self):
        def boom(base, model, key):
            raise OSError("no route")
        limits._fetch_metadata = boom
        lim = limits.model_limits(dict(CFG))
        self.assertEqual(lim["context_tokens"], limits.DEFAULT_CONTEXT_TOKENS)
        self.assertEqual(lim["source"], "default")
        self.assertIn("stated default", lim["detail"])

    def test_the_stale_512_is_not_in_the_path(self):
        self._stub(1_048_576, 524_288)
        lim = limits.model_limits({**CFG, "llm_max_tokens": 512})
        self.assertEqual(lim["context_tokens"], 1_048_576)
        self.assertEqual(limits.output_cap({**CFG, "llm_max_tokens": 512}),
                         524_288)

    def test_output_cap_derives_from_the_window_without_metadata_max(self):
        self._stub(200_000, None)
        msgs = [{"role": "user", "content": "x" * 40_000}]  # ~10k tokens
        cap = limits.output_cap(dict(CFG), msgs)
        self.assertEqual(cap, 200_000 - 10_000 - limits.SAFETY_MARGIN_TOKENS)
        self.assertGreater(cap, 0)

    def test_input_modalities_surface_from_metadata(self):
        # The vision gate reads this: a model whose provider states
        # image input is vision-capable even when the name table says
        # otherwise. The fourth fetch value is optional — a 3-tuple
        # stub (the shape every older stub returns) means unknown.
        limits._fetch_metadata = lambda base, model, key: (
            200_000, 32_000, "stub metadata", ["text", "image"])
        lim = limits.model_limits(dict(CFG))
        self.assertEqual(lim["input_modalities"], ["text", "image"])
        limits._clear_cache()
        self._stub(200_000, 32_000)
        lim = limits.model_limits(dict(CFG))
        self.assertIsNone(lim["input_modalities"])


class FetchCapTests(unittest.TestCase):
    """The /models metadata fetch never buffers an unbounded body: a
    listing past the cap fails the fetch (and the resolver falls back
    visibly) instead of being read in full."""

    def setUp(self):
        limits._clear_cache()
        self.addCleanup(limits._clear_cache)

    def test_oversized_models_body_falls_back_without_buffering_it(self):
        import json
        from unittest import mock

        big = json.dumps({"data": [{"id": "m1", "context_length": 128000,
                                    "max_completion_tokens": 16000}]})
        big = (big + " " * 2_000_000).encode()
        asked = {}

        class Resp:
            def read(self, n=-1):
                if n is None or n < 0:
                    asked["n"] = len(big)
                    return big
                asked["n"] = max(asked.get("n", 0), n)
                return big[:n]

        class Ctx:
            def __enter__(self):
                return Resp()
            def __exit__(self, *exc):
                return False

        with mock.patch.object(limits.urllib.request, "urlopen",
                               return_value=Ctx()):
            lim = limits.model_limits(dict(CFG))
        self.assertEqual(lim["source"], "default")
        self.assertIn("metadata fetch failed", lim["detail"])
        self.assertLessEqual(asked["n"], limits.MAX_MODELS_BODY_BYTES + 1)


class AdmissionTests(unittest.TestCase):
    def setUp(self):
        self._orig_fetch = limits._fetch_metadata
        limits._clear_cache()
        self.addCleanup(self._restore)

    def _restore(self):
        limits._fetch_metadata = self._orig_fetch
        limits._clear_cache()

    def _stub(self, context, max_out):
        limits._fetch_metadata = lambda base, model, key: (
            context, max_out, "stub metadata")

    def test_huge_window_admits_up_to_the_ceilings(self):
        self._stub(1_048_576, 524_288)  # Ember's stated limits
        passages = _passages(250)
        diagrams = _diagrams(range(1, 251), per_page=2)  # 500 diagrams
        kept, kept_d, meta = limits.admit_evidence(passages, diagrams, CFG)
        self.assertEqual(len(kept), limits.MAX_PASSAGES)   # 200, not 250
        self.assertEqual(len(kept_d), limits.MAX_DIAGRAMS)  # 300, not 500
        self.assertEqual(meta["passages"], 200)
        self.assertEqual(meta["diagrams"], 300)
        self.assertLessEqual(meta["est_tokens"], meta["budget_tokens"])
        self.assertEqual(meta["limits_source"], "metadata")

    def test_small_window_admits_fewer_and_never_overflows(self):
        self._stub(32_768, None)
        budget = limits.input_budget(CFG)
        self.assertGreater(budget, 0)
        kept, kept_d, meta = limits.admit_evidence(
            _passages(200, chars=4000), [], CFG)
        self.assertLess(len(kept), 200)
        self.assertGreater(len(kept), 0)
        self.assertLessEqual(meta["est_tokens"], budget)

    def test_tiny_window_still_admits_the_top_passage_when_it_physically_fits(self):
        self._stub(8_192, None)  # budget computes to 0 after margins
        kept, _, meta = limits.admit_evidence(
            _passages(5, chars=400), [], CFG)
        self.assertEqual(len(kept), 1)

    def test_diagrams_only_ride_on_admitted_pages(self):
        self._stub(32_768, None)
        passages = _passages(50, chars=4000)
        diagrams = _diagrams(range(1, 51))
        kept, kept_d, _ = limits.admit_evidence(passages, diagrams, CFG)
        admitted_pages = {h["page"] for h in kept}
        self.assertLess(len(kept), 50)
        self.assertTrue(all(d["page"] in admitted_pages for d in kept_d))

    def test_rank_order_is_kept(self):
        self._stub(1_048_576, 524_288)
        passages = _passages(250)
        kept, _, _ = limits.admit_evidence(passages, [], CFG)
        self.assertEqual([h["page"] for h in kept], list(range(1, 201)))


if __name__ == "__main__":
    unittest.main()
