"""Optional real-browser checks against a disposable synthetic index.

pip install playwright && python -m playwright install chromium
python -m unittest discover -s tests -p test_frontend_browser.py -v

No LLM, PDF corpus, Node build, or external assets are needed at runtime.
"""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request

from test_synthetic import make_index


class FrontendBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import sync_playwright, expect
        except ImportError:
            raise unittest.SkipTest("optional playwright package is not installed")
        cls.expect = staticmethod(expect)
        cls.pw = sync_playwright().start()
        try:
            cls.browser = cls.pw.chromium.launch()
        except Exception as exc:
            cls.pw.stop()
            raise unittest.SkipTest(f"Chromium unavailable: {exc}")
        cls.addClassCleanup(cls.pw.stop)
        cls.addClassCleanup(cls.browser.close)
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        data = Path(cls.temp.name)
        make_index(data)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        cls.base = f"http://127.0.0.1:{port}"
        env = dict(os.environ, JEEGURU_DATA_DIR=str(data), JEEGURU_PORT=str(port),
                   JEEGURU_CONFIG=str(data / "config.json"))
        cls.server = subprocess.Popen([sys.executable, "-m", "jeeguru.webapp"],
                                     cwd=Path(__file__).resolve().parent.parent,
                                     env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.addClassCleanup(cls.stop_server)
        for _ in range(50):
            try:
                urllib.request.urlopen(cls.base + "/api/health", timeout=1).close()
                return
            except OSError:
                time.sleep(.1)
        raise RuntimeError("test server did not start")

    @classmethod
    def stop_server(cls):
        cls.server.terminate()
        cls.server.wait(timeout=5)

    def setUp(self):
        self.context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        self.addCleanup(self.context.close)
        self.page = self.context.new_page()
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.goto(self.base)
        self.expect(self.page.locator("#q")).to_be_visible()

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def test_deep_offline_sources_preferences_and_new_chat_persist(self):
        page = self.page
        page.get_by_role("button", name="Deep research", exact=True).click()
        page.locator("#searchScope").select_option("notes")
        page.locator("#q").fill("moment of inertia")
        page.locator("#q").press("Enter")
        # the question is a header now, and the evidence is ONE line that
        # opens the sources drawer — there is no evidence panel any more
        self.expect(page.locator(".qmsg .q-text")).to_have_text("moment of inertia")
        self.expect(page.locator(".evidence-line.done")).to_be_visible()
        self.expect(page.locator(".ev-grade")).to_have_text("Not assessed")
        self.expect(page.locator(".assistant .bubble")).to_contain_text("No LLM endpoint configured")
        self.expect(page.locator("#sendBtn")).to_have_attribute("aria-label", "Ask")
        page.locator(".evidence-line.done").click()
        self.expect(page.locator(".src-row").first).to_be_visible()
        page.keyboard.press("Escape")
        page.reload()
        self.expect(page.locator('[data-mode="deep"]')).to_have_attribute("aria-pressed", "true")
        self.expect(page.locator("#searchScope")).to_have_value("notes")
        self.expect(page.locator(".evidence-line.done")).to_be_visible()
        page.locator("#btnNewChat").click()
        page.reload()
        self.expect(page.locator("#welcome")).to_be_visible()
        self.expect(page.locator(".thread")).to_have_count(0)

    def test_past_chats_archive_restore_and_delete(self):
        page = self.page
        # the empty state is honest — nothing invented, nothing hidden
        page.locator("#btnHistory").click()
        self.expect(page.locator("#drawerTitle")).to_have_text("Past chats")
        self.expect(page.locator("#drawerBody")).to_contain_text("No past chats yet")
        page.keyboard.press("Escape")
        # ask a question (retrieval-only rig: no LLM endpoint configured)
        page.locator("#q").fill("moment of inertia")
        page.locator("#q").press("Enter")
        self.expect(page.locator(".evidence-line.done")).to_be_visible()
        self.expect(page.locator(".assistant .bubble")).to_contain_text("No LLM endpoint configured")
        # starting a new chat archives the conversation automatically
        page.locator("#btnNewChat").click()
        self.expect(page.locator("#welcome")).to_be_visible()
        page.locator("#btnHistory").click()
        row = page.locator(".hist-row")
        self.expect(row).to_have_count(1)
        self.expect(row.locator(".hist-title")).to_have_text("moment of inertia")
        self.expect(row.locator(".hist-meta")).to_contain_text("1 question")
        # restoring re-renders the exchange through the normal render path
        row.click()
        self.expect(page.locator(".qmsg .q-text")).to_have_text("moment of inertia")
        self.expect(page.locator(".evidence-line.done")).to_be_visible()
        self.expect(page.locator(".assistant .bubble")).to_contain_text("No LLM endpoint configured")
        # delete removes the entry for good
        page.locator("#btnHistory").click()
        page.locator(".hist-del").click()
        self.expect(page.locator(".hist-row")).to_have_count(0)
        self.expect(page.locator("#drawerBody")).to_contain_text("No past chats yet")

    def test_mobile_and_desktop_layout_in_both_themes(self):
        for width in (360, 390, 768, 1280):
            for theme in ("dark", "light"):
                self.page.set_viewport_size({"width": width, "height": 800})
                self.page.evaluate("theme => document.documentElement.dataset.theme = theme", theme)
                self.assertTrue(self.page.evaluate(
                    "document.documentElement.scrollWidth <= innerWidth"), (width, theme))
                rect = self.page.locator("#sendBtn").bounding_box()
                self.assertLessEqual(rect["x"] + rect["width"], width)
                self.assertLessEqual(rect["y"] + rect["height"], 800)
                self.expect(self.page.locator('[data-mode="deep"]')).to_be_visible()

    def test_streamed_evidence_is_safe_and_answer_is_rendered(self):
        context = {"mode": "deep", "passages": [{"file": "notes.pdf", "page": 1,
                   "text": '<img src=x onerror="alert(1)"> friction'}],
                   "diagrams": [], "query_variants": ["<script>bad()</script>"],
                   "evidence": {"label": "AMBIGUOUS"}, "elapsed_ms": 200}
        events = [("status", {"message": "Checking evidence"}), ("context", context),
                  ("delta", {"t": "**Friction** is limited. (notes.pdf, p.1)"}), ("done", {})]
        wire = "".join(f"event: {ev}\ndata: {json.dumps(data)}\n\n" for ev, data in events)
        self.page.route("**/api/chat", lambda route: route.fulfill(
            status=200, content_type="text/event-stream", body=wire))
        self.page.locator("#q").fill("friction")
        self.page.locator("#q").press("Enter")
        self.expect(self.page.locator(".assistant .bubble strong")).to_have_text("Friction")
        self.expect(self.page.locator(".ev-grade")).to_have_text("Match: Partial")
        self.expect(self.page.locator(".evidence-line.live")).to_have_count(0)
        # the audit trail lives in the drawer; hostile strings stay text
        self.page.locator(".evidence-line.done").click()
        self.page.locator(".drawer-details summary").click()
        self.expect(self.page.locator(".query-token")).to_have_text("<script>bad()</script>")
        self.expect(self.page.locator(".src-row img")).to_have_count(0)


if __name__ == "__main__":
    unittest.main()
