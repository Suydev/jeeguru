"""Language behaviour (Suyash, 2026-12-10): English default, Hinglish
mirrored, Hindi only when the student chooses it, Devanagari renders
well. These tests pin the rule in every surface that carries it.

Run: python -m unittest tests.test_language_rule -v
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TeacherPromptLanguageTests(unittest.TestCase):
    def test_english_default_and_matching_rule(self):
        prompt = read("jeeguru/agent_prompt.md")
        self.assertIn("English is the default", prompt)
        self.assertIn("Match the student's language", prompt)
        self.assertIn("Hinglish", prompt)
        self.assertIn("Devanagari", prompt)
        self.assertIn("Never switch language unasked", prompt)

    def test_studio_title_language(self):
        src = read("jeeguru/studio_agent.py")
        self.assertIn("Title language: English by default", src)


class VoiceLanguageTests(unittest.TestCase):
    def test_english_first_hindi_from_student_text(self):
        src = read("web/src/lib/speechInput.ts")
        self.assertIn("speechLangForText", src)
        self.assertIn("'hi-IN'", src)
        self.assertIn("'en-IN'", src)
        # Devanagari block detection drives the switch
        self.assertIn(r"\u0900-\u097F", src)

    def test_composer_seeds_from_student_text(self):
        src = read("web/src/components/shell/Composer.tsx")
        self.assertIn("seedText: value", src)
        self.assertNotIn("lang: 'en-IN'", src)


class DevanagariRenderingTests(unittest.TestCase):
    def test_font_stacks_carry_devanagari(self):
        css = read("web/src/index.css")
        self.assertIn("Noto Sans Devanagari", css)
        self.assertIn("Noto Serif Devanagari", css)
        self.assertIn(":lang(hi)", css)
        self.assertRegex(css, r":lang\(hi\) \{[^}]*line-height: 1\.8")

    def test_bundled_subset_lazy_by_unicode_range(self):
        css = read("web/src/index.css")
        self.assertIn("noto-sans-devanagari-400.woff2", css)
        self.assertIn("unicode-range: U+0900-097F", css)
        for rel in ("web/public/fonts/noto-sans-devanagari-400.woff2",
                    "web/public/fonts/noto-serif-devanagari-400.woff2"):
            self.assertTrue((ROOT / rel).exists(), rel)
            self.assertLess((ROOT / rel).stat().st_size, 80_000, rel)

    def test_answer_marks_hindi_lang(self):
        src = read("web/src/lib/AnswerMarkdown.tsx")
        self.assertIn("isHindi", src)
        self.assertIn("lang={isHindi ? 'hi' : undefined}", src)


class UiStaysEnglishTests(unittest.TestCase):
    def test_html_lang_english(self):
        html = read("web/index.html")
        self.assertIn('<html lang="en"', html)


if __name__ == "__main__":
    unittest.main()
