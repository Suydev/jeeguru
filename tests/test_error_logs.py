"""Model error log, server copy (error_logs.py + migration 0007).

The on-device Model errors log keeps the last 10 failures on the
student's phone; this module is the durable twin the daily bug review
reads. These tests pin:

* validation — an entry without error text is dropped, the batch is
  capped, unknown surfaces become 'other', implausible statuses and
  client timestamps fall back to null instead of poisoning the row;
* the account rule — rows are stamped with the SESSION account id the
  adapter resolved; an account id inside the body is never read;
* the scrub — key-shaped strings (Bearer tokens, sk- keys, key=value
  pairs, 40+ char tokens) never reach the stored text, while ordinary
  provider wording, model ids and hosts survive untouched;
* the host rule — only a bare host is stored, never a full URL;
* the context rule — the jsonb is rebuilt from a whitelist, so junk
  keys and the question text itself cannot ride in;
* dedupe — the insert carries ON CONFLICT (account_id, dedupe_key)
  DO NOTHING, so a retried flush inserts nothing twice (proven here
  against a fake connection; the live duplicate-flush proof is in the
  build report).
"""
import unittest

import error_logs


GOOD_ENTRY = {
    "dedupeKey": "me-test-1",
    "at": 1796630400000,  # 2026-12-07T08:00:00Z in epoch ms
    "surface": "byo",
    "model": "not-a-real-model-xyz",
    "providerHost": "opencode2api-peach.vercel.app",
    "mode": "",
    "errorText": "404 model not found: not-a-real-model-xyz",
    "status": 404,
    "context": {"build": "440cf6c", "kind": "provider", "where": "Your model",
                "device": "phone", "width": 390, "byo": True,
                "questionLength": 42, "chatId": "chat-9"},
}


class FakeCursor:
    def __init__(self, row):
        self._row = row

    def fetchone(self):
        return self._row


class FakeCon:
    """Stands in for the psycopg connection: records every insert and
    answers like the unique constraint would (a dedupe key already
    seen inserts nothing)."""

    def __init__(self):
        self.rows = []
        self._seen = set()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        assert "ON CONFLICT (account_id, dedupe_key) DO NOTHING" in sql
        key = (params["account_id"], params["dedupe_key"])
        if key in self._seen:
            return FakeCursor(None)
        self._seen.add(key)
        self.rows.append(params)
        return FakeCursor({"id": len(self.rows)})


class RecordTests(unittest.TestCase):
    def setUp(self):
        self.con = FakeCon()
        self.orig = error_logs.cloud_store.connect
        error_logs.cloud_store.connect = lambda: self.con

    def tearDown(self):
        error_logs.cloud_store.connect = self.orig

    def test_good_entry_lands_with_session_account(self):
        body = {"entries": [dict(GOOD_ENTRY, accountId="someone-else")]}
        out = error_logs.record("acct-1", body)
        self.assertEqual(out, {"ok": True, "accepted": 1})
        row = self.con.rows[0]
        self.assertEqual(row["account_id"], "acct-1")
        self.assertEqual(row["surface"], "byo")
        self.assertEqual(row["model"], "not-a-real-model-xyz")
        self.assertEqual(row["provider_host"],
                         "opencode2api-peach.vercel.app")
        self.assertEqual(row["status"], 404)
        self.assertTrue(row["client_at"].startswith("2026-12-07T08:00"))

    def test_retried_flush_inserts_nothing_twice(self):
        body = {"entries": [GOOD_ENTRY]}
        self.assertEqual(error_logs.record("acct-1", body)["accepted"], 1)
        self.assertEqual(error_logs.record("acct-1", body)["accepted"], 0)
        self.assertEqual(len(self.con.rows), 1)

    def test_entry_without_error_text_is_dropped(self):
        out = error_logs.record("acct-1", {"entries": [
            {"dedupeKey": "x", "errorText": "  "},
            {"dedupeKey": "y"},
            "not a dict",
            GOOD_ENTRY,
        ]})
        self.assertEqual(out["accepted"], 1)

    def test_batch_is_capped(self):
        entries = [dict(GOOD_ENTRY, dedupeKey=f"me-{i}")
                   for i in range(error_logs.MAX_BATCH + 5)]
        out = error_logs.record("acct-1", {"entries": entries})
        self.assertEqual(out["accepted"], error_logs.MAX_BATCH)

    def test_unknown_surface_and_bad_status_fall_back(self):
        entry = dict(GOOD_ENTRY, surface="hologram", status=42)
        error_logs.record("acct-1", {"entries": [entry]})
        row = self.con.rows[0]
        self.assertEqual(row["surface"], "other")
        self.assertIsNone(row["status"])

    def test_implausible_client_time_becomes_null(self):
        entry = dict(GOOD_ENTRY, at=123)
        error_logs.record("acct-1", {"entries": [entry]})
        self.assertIsNone(self.con.rows[0]["client_at"])

    def test_missing_dedupe_key_still_lands(self):
        entry = dict(GOOD_ENTRY)
        del entry["dedupeKey"]
        out = error_logs.record("acct-1", {"entries": [entry]})
        self.assertEqual(out["accepted"], 1)
        self.assertTrue(self.con.rows[0]["dedupe_key"].startswith("srv-"))

    def test_error_text_is_capped(self):
        entry = dict(GOOD_ENTRY, errorText="x" * 5000)
        error_logs.record("acct-1", {"entries": [entry]})
        self.assertLessEqual(len(self.con.rows[0]["error_text"]), 1000)

    def test_non_list_entries_is_a_quiet_noop(self):
        self.assertEqual(error_logs.record("acct-1", {"entries": "nope"}),
                         {"ok": True, "accepted": 0})
        self.assertEqual(error_logs.record("acct-1", {}),
                         {"ok": True, "accepted": 0})


class ScrubTests(unittest.TestCase):
    def test_bearer_token_removed(self):
        out = error_logs.scrub("401 with Bearer abcDEF123-_.+/= tail")
        self.assertNotIn("abcDEF123", out)
        self.assertIn("Bearer [scrubbed]", out)

    def test_sk_key_removed(self):
        out = error_logs.scrub("rejected key sk-abcdefgh12345678 by host")
        self.assertNotIn("sk-abcdefgh12345678", out)

    def test_key_value_pairs_removed(self):
        out = error_logs.scrub("api_key=supersecretvalue failed")
        self.assertNotIn("supersecretvalue", out)
        out = error_logs.scrub("Authorization: tok123456 failed")
        self.assertNotIn("tok123456", out)

    def test_long_token_removed_but_wording_survives(self):
        token = "a1b2c3d4" * 6  # 48 unbroken chars
        out = error_logs.scrub(f"session {token} expired, try again")
        self.assertNotIn(token, out)
        self.assertIn("expired, try again", out)

    def test_ordinary_provider_text_untouched(self):
        text = ("404 model not found: deepseek-v4.1-flash-free "
                "at opencode2api-peach.vercel.app")
        self.assertEqual(error_logs.scrub(text), text)


class HostTests(unittest.TestCase):
    def test_full_url_reduces_to_host(self):
        self.assertEqual(
            error_logs._host("https://api.example.com:8443/v1/models?k=1"),
            "api.example.com:8443")

    def test_bare_host_passes(self):
        self.assertEqual(error_logs._host("opencode2api-peach.vercel.app"),
                         "opencode2api-peach.vercel.app")

    def test_junk_becomes_empty(self):
        self.assertEqual(error_logs._host("not a host!!"), "")
        self.assertEqual(error_logs._host(""), "")
        self.assertEqual(error_logs._host(None), "")
        # userinfo is stripped — a password can never ride in as a host
        self.assertEqual(error_logs._host("user:pw@evil.example/x"),
                         "evil.example")


class ContextTests(unittest.TestCase):
    def test_whitelist_rebuild_drops_junk_and_question_text(self):
        ctx = error_logs._context({
            "build": "440cf6c", "kind": "transport", "device": "phone",
            "width": 390, "byo": False, "questionLength": 128,
            "chatId": "chat-9", "question": "the full question text",
            "anythingElse": {"nested": True},
        })
        self.assertEqual(ctx["kind"], "transport")
        self.assertEqual(ctx["questionLength"], 128)
        self.assertNotIn("question", ctx)
        self.assertNotIn("anythingElse", ctx)

    def test_bad_device_and_numbers_dropped(self):
        ctx = error_logs._context({"device": "fridge", "width": -5,
                                   "questionLength": "lots", "byo": "yes"})
        self.assertNotIn("device", ctx)
        self.assertEqual(ctx["width"], 0)
        self.assertNotIn("questionLength", ctx)
        self.assertNotIn("byo", ctx)


if __name__ == "__main__":
    unittest.main()
