"""Free limit + live OpenRouter free-model ranking (2026-12-10).

No network, no database: ranking is pure, the limit's day/message
logic is pure, and check_and_count is driven against a fake
cloud_store so the atomic-cap contract is proven without Supabase.
"""
import os
import sys
import types
from datetime import datetime, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "jeeguru"))

import free_limit
from jeeguru import openrouter_free as orf


def entry(id, prompt="0", completion="0", context=128_000,
          params=("tools",), mods=("text",), created=1):
    return {"id": id, "name": id, "created": created,
            "context_length": context,
            "pricing": {"prompt": prompt, "completion": completion},
            "supported_parameters": list(params),
            "architecture": {"input_modalities": list(mods),
                             "output_modalities": ["text"]}}


def test_ranking_free_only_and_tools_first():
    ranked = orf.rank_free_models([
        entry("paid/model", prompt="0.001"),
        entry("x/no-tools:free", params=(), context=1_000_000),
        entry("x/tools:free", context=200_000),
        entry("x/image-gen:free"),
        {"id": "broken"},
        None,
    ])
    ids = [m["id"] for m in ranked]
    assert ids == ["x/tools:free", "x/no-tools:free"], ids
    assert ranked[0]["recommended"] and "Recommended" in ranked[0]["why"]


def test_ranking_no_hardcoded_names_needed():
    # A future model nobody has heard of still ranks by live fields.
    ranked = orf.rank_free_models([
        entry("future/unknown-9:free", context=2_000_000,
              mods=("text", "image"))])
    assert ranked[0]["id"] == "future/unknown-9:free"
    assert ranked[0]["image"] is True


def test_vanished_model_fallback():
    ranked = orf.rank_free_models([entry("a/one:free"),
                                   entry("b/two:free", context=64_000)])
    assert orf.fallback_for("a/one:free", ranked) is None
    assert orf.fallback_for(None, ranked) is None
    gone = orf.fallback_for("old/gone:free", ranked)
    assert gone and gone["id"] == ranked[0]["id"]


def test_ist_day_and_reset():
    # 12-hour windows 01:00-13:00 / 13:00-01:00 IST, edges exact.
    cases = [
        # (UTC, window_start IST, reset IST)
        ("2026-12-10T19:29", "2026-12-10T13:00", "2026-12-11T01:00"),  # 00:59 IST
        ("2026-12-10T19:30", "2026-12-11T01:00", "2026-12-11T13:00"),  # 01:00 IST
        ("2026-12-11T07:29", "2026-12-11T01:00", "2026-12-11T13:00"),  # 12:59 IST
        ("2026-12-11T07:30", "2026-12-11T13:00", "2026-12-12T01:00"),  # 13:00 IST
        ("2026-12-11T18:30", "2026-12-11T13:00", "2026-12-12T01:00"),  # 00:00 IST
    ]
    for utc, start, reset in cases:
        got_start, got_reset = free_limit.window_ist(
            datetime.fromisoformat(utc).replace(tzinfo=timezone.utc))
        assert got_start.isoformat().startswith(start), (utc, got_start)
        assert got_reset.startswith(reset), (utc, got_reset)


def test_reached_message_plain():
    msg = free_limit.reached_message("answers")
    assert "1 o'clock India time" in msg and "12 hours" in msg
    assert "Settings" in msg and "OpenRouter" in msg


class _FakeCon:
    def __init__(self, store):
        self.store = store

    def execute(self, sql, params):
        if "FROM accounts" in sql:
            emails = self.store.get("__emails__", {})
            email = emails.get(params[0])
            self._row = {"email": email} if email else None
            return self
        account, day = params[0], params[1]
        row = self.store.setdefault((account, str(day)),
                                    {"answers": 0, "walks": 0})
        self._row = None
        if sql.startswith("INSERT"):
            kind = "answers" if "answers)" in sql.split("VALUES")[0] \
                else "walks"
            limit = params[2]
            if row[kind] < limit:
                row[kind] += 1
                self._row = dict(row)
        else:
            self._row = dict(row)
        return self

    def fetchone(self):
        return self._row


def _install_fake_cloud(monkeypatch_store):
    fake = types.ModuleType("cloud_store")
    fake.configured = lambda: True

    class _Ctx:
        def __enter__(self):
            return _FakeCon(monkeypatch_store)

        def __exit__(self, *a):
            return False
    fake.connect = lambda: _Ctx()
    sys.modules["cloud_store"] = fake


def test_check_and_count_caps_and_fails_open(monkeypatch=None):
    store = {}
    _install_fake_cloud(store)
    os.environ["JEEGURU_FREE_ANSWERS_PER_DAY"] = "2"
    try:
        assert free_limit.check_and_count("acc1", "answers")["allowed"]
        second = free_limit.check_and_count("acc1", "answers")
        assert second["allowed"] and second["answers"]["remaining"] == 0
        third = free_limit.check_and_count("acc1", "answers")
        assert not third["allowed"]
        assert third["answers"]["used"] == 2
        # Another account has its own allowance.
        assert free_limit.check_and_count("acc2", "answers")["allowed"]
        # Walks are a separate bucket.
        assert free_limit.check_and_count("acc1", "walks")["allowed"]
        st = free_limit.status("acc1")
        assert st["answers"]["used"] == 2 and st["walks"]["used"] == 1
        assert free_limit.peek("acc1", "answers") is False
        assert free_limit.peek("acc1", "walks") is True
    finally:
        os.environ.pop("JEEGURU_FREE_ANSWERS_PER_DAY", None)
        sys.modules.pop("cloud_store", None)
    # No account / no cloud: allowed, limit does not apply.
    assert free_limit.check_and_count(None, "answers")["allowed"]


def test_unlimited_owner_exemption():
    # Owner email (any case) never caps; env list adds more;
    # everyone else still caps. Email comes from the accounts
    # table server-side, never from the client.
    store = {"__emails__": {
        "owner": "Elixir.SuyashPrabhu@Gmail.com",
        "friend": "friend@example.com",
        "student": "student@example.com"}}
    _install_fake_cloud(store)
    os.environ["JEEGURU_FREE_ANSWERS_PER_DAY"] = "1"
    os.environ["JEEGURU_FREE_WALKS_PER_DAY"] = "1"
    os.environ["JEEGURU_UNLIMITED_EMAILS"] = "friend@example.com"
    try:
        for _ in range(5):
            r = free_limit.check_and_count("owner", "answers")
            assert r["allowed"] and r["unlimited"]
            assert r["answers"]["limit"] is None
            assert free_limit.check_and_count("owner", "walks")["allowed"]
        assert free_limit.check_and_count("friend", "answers")["allowed"]
        assert free_limit.check_and_count("friend", "answers")["allowed"]
        st = free_limit.status("owner")
        assert st["unlimited"] and st["applies"]
        assert st["walks"]["remaining"] is None
        assert free_limit.peek("owner", "answers") is True
        # A normal student still caps at 1.
        assert free_limit.check_and_count("student", "answers")["allowed"]
        assert not free_limit.check_and_count("student", "answers")["allowed"]
        assert not free_limit.status("student").get("unlimited")
    finally:
        for k in ("JEEGURU_FREE_ANSWERS_PER_DAY",
                  "JEEGURU_FREE_WALKS_PER_DAY",
                  "JEEGURU_UNLIMITED_EMAILS"):
            os.environ.pop(k, None)
        sys.modules.pop("cloud_store", None)


if __name__ == "__main__":
    test_ranking_free_only_and_tools_first()
    test_ranking_no_hardcoded_names_needed()
    test_vanished_model_fallback()
    test_ist_day_and_reset()
    test_reached_message_plain()
    test_check_and_count_caps_and_fails_open()
    test_unlimited_owner_exemption()
    print("free-limit tests: 7/7 pass")
