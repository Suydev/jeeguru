"""Regression test for the on-demand PDF fetch behind /pdfpage/.

The trap this guards: page images render on demand by fetching the
source PDF from GitHub. A seconds-long upstream throttle used to be
remembered for 10 minutes, so one blip became a long "page
unavailable" for students. The fetch now retries once after a short
pause before recording a failure, and the failure memory is 60s.

Upstream is stubbed — this test never touches GitHub::

    python tests/test_pdf_fetch_retry.py
"""
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import webapp as w  # noqa: E402

RESULTS: list[tuple[str, bool]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, bool(ok)))
    print(("PASS" if ok else "FAIL") + "  " + name
          + ("  " + detail if detail else ""), flush=True)


PDF_BYTES = b"%PDF-1.4 fake body for fetch tests"


class FakeResp:
    def __init__(self, data: bytes):
        self._data = data

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self, n: int = -1) -> bytes:
        if n is None or n < 0:
            out, self._data = self._data, b""
            return out
        out, self._data = self._data[:n], self._data[n:]
        return out


def main() -> None:
    with tempfile.TemporaryDirectory() as td:
        w.DATA_DIR = Path(td)
        w._pdf_fetch_failed.clear()
        name = "99 TEST CHAPTER-min.pdf"
        per_pass = len(w._repo_candidates(name, None)) * 2
        calls = {"n": 0}
        mode = {"fail_until": 0}  # fail while calls <= fail_until; -1 = always

        def fake_urlopen(req, timeout=None):
            calls["n"] += 1
            if mode["fail_until"] < 0 or calls["n"] <= mode["fail_until"]:
                raise urllib.error.URLError("throttled")
            return FakeResp(PDF_BYTES)

        with mock.patch.object(w.retrieve, "connect",
                               side_effect=Exception("no index")), \
                mock.patch.object(urllib.request, "urlopen", fake_urlopen), \
                mock.patch("time.sleep", lambda s: None):
            # A: first pass fully throttled, the one retry recovers.
            calls["n"] = 0
            mode["fail_until"] = per_pass
            got = w._fetch_repo_pdf(name)
            check("retry within one call recovers from a throttled pass",
                  got is not None and got.exists()
                  and got.read_bytes() == PDF_BYTES,
                  f"calls={calls['n']} per_pass={per_pass}")
            check("the retry really re-asked upstream",
                  calls["n"] > per_pass, f"calls={calls['n']}")
            check("a recovered fetch is not recorded as a failure",
                  name not in w._pdf_fetch_failed)
            got.unlink()
            w._pdf_fetch_failed.clear()

            # B: hard failure — one retry, then a SHORT failure memory.
            calls["n"] = 0
            mode["fail_until"] = -1
            got = w._fetch_repo_pdf(name)
            first_calls = calls["n"]
            check("hard failure returns None after exactly one retry",
                  got is None and first_calls == 2 * per_pass,
                  f"calls={first_calls}")
            check("failure memory is 60s, not 10 minutes",
                  w._PDF_FETCH_FAIL_TTL == 60)
            got = w._fetch_repo_pdf(name)
            check("inside the failure window no new download is attempted",
                  got is None and calls["n"] == first_calls)

            # C: once the short window passes, a fresh fetch can succeed.
            w._pdf_fetch_failed[name] = time.time() - (w._PDF_FETCH_FAIL_TTL + 1)
            mode["fail_until"] = 0
            got = w._fetch_repo_pdf(name)
            check("after the short window a fresh fetch succeeds",
                  got is not None and got.exists()
                  and calls["n"] > first_calls,
                  f"calls={calls['n']}")

    failed = [n for n, ok in RESULTS if not ok]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} pdf-fetch checks passed")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
