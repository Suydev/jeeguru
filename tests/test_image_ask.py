"""Image attachments on an ask: validation, the vision gate, message
shape, and the two provider adapters that must translate image parts.

Run: python tests/test_image_ask.py
"""
import base64
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeerag import webapp  # noqa: E402
from jeerag.llm.providers.anthropic import _split_system  # noqa: E402
from jeerag.llm.providers.openai_responses import to_input_items  # noqa: E402

PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG-tiny").decode()
JPG = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff-jpg").decode()


class CleanImages(unittest.TestCase):
    def test_absent_and_empty(self):
        self.assertEqual(webapp._clean_ask_images({}), [])
        self.assertEqual(webapp._clean_ask_images({"images": []}), [])
        self.assertEqual(webapp._clean_ask_images({"images": None}), [])

    def test_valid_passes_verbatim(self):
        out = webapp._clean_ask_images({"images": [PNG, JPG]}, "claude-sonnet-4")
        self.assertEqual(out, [PNG, JPG])

    def test_too_many(self):
        with self.assertRaises(webapp.AskImagesError):
            webapp._clean_ask_images({"images": [PNG] * 5}, "claude-sonnet-4")

    def test_bad_shapes(self):
        for bad in ("not-a-list", [42], ["https://x.test/a.png"],
                    ["data:image/gif;base64,AAAA"],
                    ["data:image/png;base64,!!!"]):
            with self.assertRaises(webapp.AskImagesError, msg=repr(bad)):
                webapp._clean_ask_images({"images": bad}, "claude-sonnet-4")

    def test_oversize(self):
        big = "data:image/png;base64," + base64.b64encode(
            b"x" * (webapp.MAX_IMAGE_BYTES + 1)).decode()
        with self.assertRaises(webapp.AskImagesError):
            webapp._clean_ask_images({"images": [big]}, "claude-sonnet-4")

    def test_text_only_model_refused_before_generation(self):
        with self.assertRaises(webapp.AskImagesError) as cm:
            webapp._clean_ask_images(
                {"images": [PNG]}, "deepseek-v4.1-flash-free")
        self.assertIn("can't look at images", str(cm.exception))

    def test_vision_and_unknown_models_allowed(self):
        for model in ("claude-sonnet-4", "gpt-4o", "deepseek-vl2",
                      "nemotron-3.5-super-vl-free", "some-new-model-1"):
            self.assertEqual(
                webapp._clean_ask_images({"images": [PNG]}, model), [PNG],
                msg=model)

    def test_capability_table(self):
        self.assertFalse(webapp.model_can_see_images("deepseek-chat"))
        self.assertFalse(webapp.model_can_see_images("mixtral-8x7b"))
        self.assertTrue(webapp.model_can_see_images("gemini-2.5-flash"))
        self.assertTrue(webapp.model_can_see_images(""))


class BuildMessages(unittest.TestCase):
    def _messages(self, images=None):
        return webapp.build_messages(
            "What is in my photo?", [], {}, "ctx", [],
            images=images)

    def test_no_images_keeps_string_content(self):
        msgs = self._messages()
        self.assertIsInstance(msgs[-1]["content"], str)
        self.assertIn("QUESTION: What is in my photo?", msgs[-1]["content"])

    def test_images_become_parts_after_text(self):
        msgs = self._messages(images=[PNG, JPG])
        content = msgs[-1]["content"]
        self.assertIsInstance(content, list)
        self.assertEqual(content[0]["type"], "text")
        self.assertIn("attached image(s)", content[0]["text"])
        self.assertEqual(
            [p["type"] for p in content[1:]], ["image_url", "image_url"])
        self.assertEqual(content[1]["image_url"]["url"], PNG)


class AdapterTranslation(unittest.TestCase):
    PARTS = [
        {"role": "system", "content": "Teach."},
        {"role": "user", "content": [
            {"type": "text", "text": "QUESTION: read this"},
            {"type": "image_url", "image_url": {"url": PNG}},
        ]},
    ]

    def test_anthropic_image_block(self):
        system, msgs = _split_system(self.PARTS)
        self.assertEqual(system, "Teach.")
        blocks = msgs[0]["content"]
        self.assertEqual(blocks[0], {"type": "text", "text": "QUESTION: read this"})
        self.assertEqual(blocks[1]["type"], "image")
        self.assertEqual(blocks[1]["source"]["type"], "base64")
        self.assertEqual(blocks[1]["source"]["media_type"], "image/png")
        self.assertEqual(
            blocks[1]["source"]["data"],
            base64.b64encode(b"\x89PNG-tiny").decode())

    def test_anthropic_string_content_untouched(self):
        _, msgs = _split_system([{"role": "user", "content": "plain"}])
        self.assertEqual(msgs[0]["content"], "plain")

    def test_responses_input_image(self):
        instructions, items = to_input_items(self.PARTS)
        self.assertEqual(instructions, "Teach.")
        parts = items[0]["content"]
        self.assertEqual(parts[0]["type"], "input_text")
        self.assertEqual(parts[1], {"type": "input_image", "image_url": PNG})

    def test_responses_plain_text_unchanged(self):
        _, items = to_input_items([{"role": "user", "content": "hello"}])
        self.assertEqual(items[0]["content"],
                         [{"type": "input_text", "text": "hello"}])
        _, items = to_input_items([{"role": "assistant", "content": "hi"}])
        self.assertEqual(items[0]["content"],
                         [{"type": "output_text", "text": "hi"}])


if __name__ == "__main__":
    unittest.main(verbosity=2)
