"""Chat export (Suyash's order, 2026-12-09): chats -> private repo as
training JSONL, through the Vercel app.

Pins:
- The training shape: one line per chat, FULL text, roles student /
  teacher, the variant the student actually saw.
- The watermark: a second run exports only what changed, and an
  updated chat replaces its own line (never a duplicate).
- The anonymise flag: stable pseudonym, nothing else stripped.
- The safety default: a dry run writes NOTHING (no store call at all).
"""
import json
import unittest

from jeeguru import chat_export


def _chat(cid="chat1", account="acc_A", created="2026-12-06T10:00:00+00:00",
          title="Rotational mechanics"):
    return {"id": cid, "account_id": account, "title": title,
            "created_at": created, "updated_at": "2026-12-06T10:05:00+00:00",
            "deleted_at": None}


def _exchange(seq, question, variants, idx=0, **extra):
    payload = {"question": question, "variants": variants, "variantIdx": idx}
    payload.update(extra)
    return {"id": f"ex{seq}", "chat_id": "chat1", "seq": seq,
            "payload": payload, "updated_at": "2026-12-06T10:05:00+00:00"}


def _cfg(**over):
    cfg = {"secret": "s", "repo": "", "token": "", "scope": "all",
           "own_account": "", "anonymise": False, "live": False}
    cfg.update(over)
    return cfg


class FormatTests(unittest.TestCase):
    def test_shape_and_roles(self):
        rec = chat_export.format_chat(_chat(), [
            _exchange(2, "second?", ["ans two"]),
            _exchange(1, "first?", ["ans one"]),
        ])
        self.assertEqual(rec["chat_id"], "chat1")
        self.assertEqual(rec["account_ref"], "acc_A")
        self.assertEqual(rec["created_at"], "2026-12-06T10:00:00+00:00")
        self.assertEqual([m["role"] for m in rec["messages"]],
                         ["student", "teacher", "student", "teacher"])
        self.assertEqual(rec["messages"][0]["content"], "first?")
        self.assertEqual(rec["messages"][3]["content"], "ans two")

    def test_student_sees_the_chosen_variant(self):
        rec = chat_export.format_chat(_chat(), [
            _exchange(1, "q", ["old answer", "regenerated answer"], idx=1)])
        self.assertEqual(rec["messages"][1]["content"], "regenerated answer")

    def test_unanswered_exchange_keeps_only_the_question(self):
        rec = chat_export.format_chat(_chat(), [
            _exchange(1, "q", [], errorMessage="lane down")])
        self.assertEqual(rec["messages"],
                         [{"role": "student", "content": "q"}])

    def test_empty_chat_is_none(self):
        self.assertIsNone(chat_export.format_chat(_chat(), []))
        self.assertIsNone(chat_export.format_chat(
            _chat(), [_exchange(1, "  ", [])]))

    def test_subject_hint_from_passages_then_title(self):
        ex = _exchange(1, "q", ["a"], ctx={"passages": [
            {"file": "f.pdf", "subject": "Physics"}]})
        self.assertEqual(chat_export.format_chat(_chat(), [ex])["subject_hint"],
                         "Physics")
        rec = chat_export.format_chat(_chat(title="Chemistry doubts"), [
            _exchange(1, "q", ["a"])])
        self.assertEqual(rec["subject_hint"], "Chemistry")


class AnonymiseTests(unittest.TestCase):
    def test_pseudonym_is_stable_and_not_the_id(self):
        a = chat_export.format_chat(_chat(), [_exchange(1, "q", ["a"])],
                                    anonymise=True)
        b = chat_export.format_chat(_chat(), [_exchange(1, "q", ["a"])],
                                    anonymise=True)
        self.assertEqual(a["account_ref"], b["account_ref"])
        self.assertNotEqual(a["account_ref"], "acc_A")
        self.assertTrue(a["account_ref"].startswith("anon_"))
        # nothing else is stripped
        self.assertEqual(a["messages"], b["messages"])
        self.assertEqual(a["chat_id"], "chat1")


class FakeStore:
    def __init__(self):
        self.files = {}
        self.commits = 0

    def read_text(self, path):
        return self.files.get(path)

    def commit(self, files, message):
        self.commits += 1
        self.files.update(files)
        return f"sha{self.commits}"


def _fetch_from(bundles_by_watermark):
    def fetch(since, *, scope, own_account):
        bundles, high = bundles_by_watermark[0]
        return bundles, high
    return fetch


class WatermarkTests(unittest.TestCase):
    def test_second_run_replaces_updated_line_no_duplicate(self):
        store = FakeStore()
        cfg = _cfg(live=True, repo="o/r", token="t")
        bundles = [(_chat(), [_exchange(1, "q", ["v1"])])]
        out1 = chat_export.run_export(
            cfg, fetch=_fetch_from([(bundles, "2026-12-06T10:05:00+00:00")]),
            store=store, dry_run=False)
        self.assertEqual(store.commits, 1)
        state = out1["state"]
        self.assertEqual(state["watermark"], "2026-12-06T10:05:00+00:00")

        bundles2 = [(_chat(), [_exchange(1, "q", ["v2 longer"])])]
        out2 = chat_export.run_export(
            cfg, fetch=_fetch_from([(bundles2, "2026-12-07T09:00:00+00:00")]),
            store=store, state=state, dry_run=False)
        text = store.files["chats/2026-12.jsonl"]
        lines = [ln for ln in text.splitlines() if ln.strip()]
        self.assertEqual(len(lines), 1)  # replaced, not duplicated
        self.assertIn("v2 longer", lines[0])
        self.assertEqual(out2["watermark_after"], "2026-12-07T09:00:00+00:00")
        state_in_repo = json.loads(store.files["chats/_state.json"])
        self.assertEqual(state_in_repo["watermark"], "2026-12-07T09:00:00+00:00")

    def test_nothing_changed_no_commit(self):
        store = FakeStore()
        cfg = _cfg(live=True, repo="o/r", token="t")
        out = chat_export.run_export(
            cfg, fetch=_fetch_from([([], "2026-12-06T10:05:00+00:00")]),
            store=store, dry_run=False)
        self.assertEqual(out["counts"]["chats"], 0)
        self.assertEqual(store.commits, 0)


class DryRunTests(unittest.TestCase):
    def test_dry_run_writes_nothing_and_counts(self):
        store = FakeStore()
        cfg = _cfg()  # not live: no repo/token configured
        bundles = [(_chat(), [_exchange(1, "hello", ["world answer"])]),
                   (_chat(cid="chat2"), [])]
        out = chat_export.run_export(
            cfg, fetch=_fetch_from([(bundles, "2026-12-06T10:05:00+00:00")]),
            store=store)
        self.assertTrue(out["dry_run"])
        self.assertEqual(store.commits, 0)
        self.assertEqual(store.files, {})
        self.assertEqual(out["counts"]["chats"], 1)
        self.assertEqual(out["counts"]["skipped_empty"], 1)
        self.assertEqual(out["counts"]["messages"], 2)
        self.assertEqual(out["counts"]["chars"], len("hello") + len("world answer"))
        text = out["files_text"]["chats/2026-12.jsonl"]
        rec = json.loads(text.strip())
        self.assertEqual(rec["messages"][1]["content"], "world answer")

    def test_missing_repo_config_forces_dry_run(self):
        cfg = chat_export.config_from_env(
            {"EXPORT_REPO": "", "EXPORT_GH_TOKEN": ""})
        self.assertFalse(cfg["live"])
        cfg2 = chat_export.config_from_env(
            {"EXPORT_REPO": "o/r", "EXPORT_GH_TOKEN": "t",
             "EXPORT_SCOPE": "own", "EXPORT_OWN_ACCOUNT": "acc_A",
             "EXPORT_ANONYMISE": "on"})
        self.assertTrue(cfg2["live"])
        self.assertEqual(cfg2["scope"], "own")
        self.assertTrue(cfg2["anonymise"])


class SecretTests(unittest.TestCase):
    def test_secret_gate(self):
        cfg = _cfg(secret="topsecret")
        self.assertTrue(chat_export.secret_matches(cfg, "topsecret"))
        self.assertFalse(chat_export.secret_matches(cfg, "wrong"))
        self.assertFalse(chat_export.secret_matches(cfg, ""))
        self.assertFalse(chat_export.secret_matches(_cfg(secret=""), "x"))


if __name__ == "__main__":
    unittest.main()
