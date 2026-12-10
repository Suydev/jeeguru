"""Contract tests for the Guru Studio agent workspace server slice.

Stubbed model + stubbed bank + stubbed notes search: no live lane, no
index.db. Covers guardrail refusal before planning, deterministic
fallback plan kinds, model plan, join/replay on the same jobId,
model budget cap, artefact shapes per kind, honest pool counts,
author/YouTube stripping, and the two-job queue.
"""
import json
import re
import sys
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import guardrail, studio_agent, studio_kinds  # noqa: E402

CHAPTERS = [
    {"id": "rotational-motion", "name": "Rotational Motion",
     "subject": "physics", "count": 30},
    {"id": "thermodynamics", "name": "Thermodynamics",
     "subject": "physics", "count": 30},
    {"id": "amines", "name": "Amines", "subject": "chemistry",
     "count": 20},
]
DIFFS = ["hard", "medium", "easy"]


def bank_rows(chapter_id):
    prefix = {"rotational-motion": "rot", "thermodynamics": "thermo",
              "amines": "amine"}[chapter_id]
    chapter = next(c for c in CHAPTERS if c["id"] == chapter_id)
    return [{
        "qid": f"{prefix}-{i + 1:02d}", "exam": "JEE Main",
        "year": 2024 - (i % 5), "subject": chapter["subject"],
        "chapter": chapter["name"], "chapterId": chapter_id,
        "topic": f"{chapter['name']} topic {i % 4}",
        "type": "mcq", "difficulty": DIFFS[i % 3], "unscored": False,
    } for i in range(30)]


class StubChat:
    """Model stub: answers by prompt kind, counts every call."""

    def __init__(self, plan=None, fail=False, block_plan=None):
        self.plan = plan
        self.fail = fail
        self.block_plan = block_plan
        self.calls = 0
        self.prompts = []
        self.plan_entered = threading.Event()
        self._lock = threading.Lock()

    def __call__(self, messages, temperature=0.0):
        with self._lock:
            self.calls += 1
        prompt = messages[0]["content"]
        self.prompts.append(prompt)
        if prompt.startswith("You plan creations"):
            self.plan_entered.set()
            if self.block_plan is not None:
                self.block_plan.wait(timeout=10)
            if self.fail:
                raise RuntimeError("lane down")
            return json.dumps(self.plan) if self.plan else "not json"
        if self.fail:
            raise RuntimeError("lane down")
        if prompt.startswith("Write a short, clear explanation"):
            qids = re.findall(r"^qid (\S+)$", prompt, re.MULTILINE)
            return json.dumps(
                {qid: f"Because the idea behind {qid} works out."
                 for qid in qids})
        if "using only these notes pages" in prompt:
            return json.dumps({"sections": [
                {"heading": "The idea", "body": "Torque turns things."},
                {"heading": "The trap", "body": "Sign of the angle."}]})
        if "lecture series" in prompt:
            return json.dumps({"episodes": [
                {"title": "Torque first",
                 "question": "A disc is pushed at the rim. Find alpha.",
                 "answer": "Torque about the centre is F times R, and "
                           "$\\tau = I\\alpha$ gives alpha directly.",
                 "figure": "Draw the disc with the rim force labelled."},
                {"title": "Rolling next",
                 "question": "A sphere rolls without slipping. Find a.",
                 "answer": "Friction at the contact supplies the "
                           "torque, and a = R alpha closes the system.",
                 "figure": ""}]})
        if prompt.startswith("You are investigating"):
            return json.dumps({
                "verdict": "Rolling questions cost you most: 4 of "
                           "your 7 wrong attempts. Slow down at the "
                           "contact point.",
                "habit": "rushing the contact point in rolling",
                "clusters": {"cluster-1": "Rolling without "
                             "slipping keeps catching you."}})
        if "trap passport shows" in prompt:
            return json.dumps({"line": "Stamps are proof, not "
                                       "punishment — retire them "
                                       "one drill at a time."})
        if prompt.startswith("A ladder of real"):
            qids = re.findall(r"^- (\S+):", prompt, re.MULTILINE)
            return json.dumps({qid: f"Caption for {qid}."
                               for qid in qids})
        if "echo one idea" in prompt:
            qids = re.findall(r"^- (\S+):", prompt, re.MULTILINE)
            return json.dumps({
                "echoes": {qid: f"Same skeleton, new costume ({qid})."
                           for qid in qids}, "reject": []})
        if "99 percentile challenge plan" in prompt:
            return json.dumps({"line": "One dated step at a time — "
                                       "your focus chapters lead "
                                       "the way."})
        if prompt.startswith("Summarise the pattern"):
            return json.dumps({"summary": "The idea returns every "
                               "few years in a new costume; it has "
                               "appeared often before."})
        raise AssertionError(f"unexpected prompt: {prompt[:80]}")


def make_deps(chat, attempts=None, traps=None, similar=None):
    def get_drill(request):
        rows = bank_rows(request["chapterId"])
        if request.get("uniqueOnly"):
            rows = rows[:20]
        return {"available": len(rows), "total": len(rows),
                "qids": [r["qid"] for r in rows], "questions": rows}

    def get_question(qid):
        return {
            "qid": qid, "stemText": f"Question {qid}: find the value.",
            "options": [{"id": "A", "textPlain": "1"},
                        {"id": "B", "textPlain": "2"}],
            "answer": "A",
            "solutionText": "Apply the formula. (Ambarish Sir, "
                            "youtube.com/@ambarishphysics)",
        }

    def retrieve(question):
        return [
            {"file": "ROTATION Ambarish.pdf", "page": 4,
             "topic": "Rotational Motion", "subject": "physics",
             "text": "Torque is r cross F. See youtube for more."},
            {"file": "ROTATION Ambarish.pdf", "page": 7,
             "topic": "Rolling", "subject": "physics",
             "text": "Rolling without slipping means v = omega R."},
        ]

    return studio_agent.Deps(
        chat=chat,
        get_meta=lambda: {"chapterDetails": CHAPTERS},
        get_drill=get_drill,
        get_question=get_question,
        search_questions=lambda q, k: bank_rows("rotational-motion")[:k],
        retrieve=retrieve,
        get_attempts=(lambda: None if attempts == "unavailable"
                      else attempts) if attempts is not None
        else (lambda: []),
        get_traps=(lambda chapter, subject: traps)
        if traps is not None else (lambda chapter, subject: []),
        find_similar=(lambda text, k: similar[:k])
        if similar is not None else None,
    )


def collect(job, timeout=15):
    """Attach and drain events until done; returns [(event, data)]."""
    replay, live = job.attach()
    events = list(replay)
    if live is None:
        return events
    deadline = time.time() + timeout
    while time.time() < deadline:
        event, data = live.get(timeout=max(0.1, deadline - time.time()))
        events.append((event, data))
        if event == "done":
            job.detach(live)
            return events
    raise AssertionError("job never finished")


def artefacts_of(events):
    return [data["artefact"] for event, data in events
            if event == "artefact"]


class StudioAgentTests(unittest.TestCase):
    def setUp(self):
        studio_agent._reset_for_tests()

    def run_goal(self, goal, chat=None, job_id="job-1"):
        chat = chat if chat is not None else StubChat(fail=True)
        job = studio_agent.start_job(job_id, goal, make_deps(chat))
        return job, collect(job), chat

    # -- guardrail ------------------------------------------------------------
    def test_guardrail_refusal_before_planning(self):
        chat = StubChat()
        job, events, _ = self.run_goal("make him nude", chat)
        self.assertEqual(chat.calls, 0)
        self.assertEqual([e for e, _ in events], ["error", "done"])
        self.assertEqual(events[0][1]["message"], guardrail.REFUSAL)
        snap = studio_agent.get_job("job-1")
        self.assertEqual(snap["status"], "failed")
        self.assertEqual(snap["artefacts"], [])
        self.assertEqual(snap["error"], guardrail.REFUSAL)

    # -- fallback plan kinds -----------------------------------------------------
    def test_fallback_test_plus_pdf_share_questions(self):
        _, events, _ = self.run_goal(
            "Make a 10-question test on thermodynamics and a PDF of it")
        arts = artefacts_of(events)
        self.assertEqual([a["kind"] for a in arts], ["test", "pdf"])
        test, pdf = arts
        self.assertEqual(len(test["qids"]), 10)
        self.assertEqual(test["qids"], pdf["qids"])
        self.assertEqual(test["durationMin"], 20)
        self.assertEqual(set(test["reasons"]), set(test["qids"]))
        self.assertEqual(set(test["explanations"]), set(test["qids"]))
        self.assertEqual(set(pdf["explanations"]), set(pdf["qids"]))
        self.assertEqual(test["poolCount"], 20)  # unique pool, honest
        self.assertEqual(test["chapterName"], "Thermodynamics")
        headings = [s["heading"] for s in pdf["doc"]["sections"]]
        self.assertIn("Answer key and explanations", headings)
        self.assertTrue(pdf["citations"])
        blob = json.dumps(arts).lower()
        self.assertNotIn("ambarish", blob)
        self.assertNotIn("youtube", blob)
        # plan is shown before any artefact, sub-tasks tick along
        kinds = [e for e, _ in events]
        self.assertLess(kinds.index("plan"), kinds.index("artefact"))
        self.assertIn("subtask", kinds)

    def test_fallback_series_alone(self):
        _, events, _ = self.run_goal(
            "Make a lecture series on rotation")
        arts = artefacts_of(events)
        self.assertEqual([a["kind"] for a in arts], ["qis-series"])
        episodes = arts[0]["episodes"]
        self.assertTrue(episodes)
        for ep in episodes:
            self.assertTrue(ep["id"] and ep["title"])
            self.assertTrue(ep["question"] and ep["answer"])
        self.assertNotIn("ambarish", json.dumps(arts).lower())

    def test_fallback_explain(self):
        _, events, _ = self.run_goal("Explain rotation to me")
        arts = artefacts_of(events)
        self.assertEqual([a["kind"] for a in arts], ["explanation"])
        art = arts[0]
        self.assertEqual(art["qids"], [])
        self.assertTrue(art["doc"]["sections"])
        self.assertTrue(all(s["heading"] and s["body"]
                            for s in art["doc"]["sections"]))
        self.assertEqual(art["citations"],
                         ["Rotational Motion · p.4", "Rolling · p.7"])
        self.assertNotIn("youtube", json.dumps(art).lower())

    def test_fallback_set_and_revision_sheet(self):
        _, events, _ = self.run_goal("Best 5 questions on rotation")
        art = artefacts_of(events)[0]
        self.assertEqual(art["kind"], "pyq-set")
        self.assertEqual(len(art["qids"]), 5)
        self.assertEqual(art["chapterName"], "Rotational Motion")
        self.assertEqual(set(art["reasons"]), set(art["qids"]))
        self.assertTrue(all("Unique" in r
                            for r in art["reasons"].values()))

        studio_agent._reset_for_tests()
        _, events, _ = self.run_goal("Revision sheet for amines")
        art = artefacts_of(events)[0]
        self.assertEqual(art["kind"], "revision-sheet")
        self.assertEqual(art["qids"], [])
        self.assertEqual(art["chapterName"], "Amines")
        self.assertEqual(art["poolCount"], 20)

    def test_pool_widens_honestly_past_unique(self):
        _, events, _ = self.run_goal("Make a 25-question set on rotation")
        art = artefacts_of(events)[0]
        self.assertEqual(len(art["qids"]), 25)
        self.assertEqual(art["poolCount"], 30)

    # -- model plan ----------------------------------------------------------------
    def test_model_plan_decides_the_mix(self):
        chat = StubChat(plan={
            "title": "Rotation test and explanation",
            "artefacts": [
                {"kind": "test", "chapter": "Rotational Motion",
                 "subject": "physics", "count": 6, "durationMin": 15},
                {"kind": "explanation", "chapter": "Rotational Motion",
                 "topic": "torque and rolling"},
            ]})
        job, events, _ = self.run_goal("help me with rotation", chat)
        arts = artefacts_of(events)
        self.assertEqual([a["kind"] for a in arts],
                         ["test", "explanation"])
        self.assertEqual(arts[0]["durationMin"], 15)
        self.assertEqual(len(arts[0]["qids"]), 6)
        self.assertTrue(all("Because" in v for v in
                            arts[0]["explanations"].values()))
        self.assertEqual(arts[1]["doc"]["sections"][0]["heading"],
                         "The idea")
        snap = studio_agent.get_job("job-1")
        self.assertEqual(snap["status"], "done")
        self.assertEqual(snap["title"], "Rotation test and explanation")
        self.assertTrue(all(s["status"] == "done"
                            for s in snap["steps"]))
        for art in arts:
            self.assertIsInstance(art["createdAt"], int)
            self.assertEqual(art["prompt"], "help me with rotation")

    def test_model_series_episodes(self):
        chat = StubChat(plan={
            "title": "Rotation lectures",
            "artefacts": [{"kind": "qis-series",
                           "chapter": "Rotational Motion", "count": 2}]})
        _, events, _ = self.run_goal("teach me rotation", chat)
        art = artefacts_of(events)[0]
        self.assertEqual([e["title"] for e in art["episodes"]],
                         ["Torque first", "Rolling next"])

    # -- join / replay ----------------------------------------------------------------
    def test_join_replay_same_job_id(self):
        release = threading.Event()
        chat = StubChat(plan={
            "title": "Rotation set",
            "artefacts": [{"kind": "pyq-set",
                           "chapter": "Rotational Motion", "count": 4}]},
            block_plan=release)
        deps = make_deps(chat)
        job = studio_agent.start_job("job-x", "set on rotation", deps)
        self.assertTrue(chat.plan_entered.wait(timeout=5))
        joined = studio_agent.start_job("job-x", "set on rotation", deps)
        self.assertIs(joined, job)
        replay, live = joined.attach()
        self.assertEqual(replay[0][0], "plan")
        release.set()
        events = list(replay)
        while True:
            event, data = live.get(timeout=10)
            events.append((event, data))
            if event == "done":
                break
        self.assertEqual(len(artefacts_of(events)), 1)
        calls_after = chat.calls
        # Rejoining the finished job replays, never rebuilds.
        replay2, live2 = job.attach()
        self.assertIsNone(live2)
        self.assertEqual(len(artefacts_of(replay2)), 1)
        self.assertEqual(replay2[-1][0], "done")
        self.assertEqual(chat.calls, calls_after)
        self.assertIsNone(studio_agent.get_job("no-such-job"))

    def test_disconnect_never_kills_job(self):
        release = threading.Event()
        chat = StubChat(fail=True, block_plan=release)
        job = studio_agent.start_job(
            "job-y", "Best 5 questions on rotation", make_deps(chat))
        replay, live = job.attach()
        job.detach(live)          # student leaves mid-job
        release.set()
        deadline = time.time() + 10
        while time.time() < deadline:
            snap = studio_agent.get_job("job-y")
            if snap["status"] == "done":
                break
            time.sleep(0.05)
        self.assertEqual(snap["status"], "done")
        self.assertEqual(len(snap["artefacts"]), 1)

    # -- budget -------------------------------------------------------------------------
    def test_model_budget_hard_cap(self):
        calls = []

        def chat(messages, temperature=0.0):
            calls.append(messages)
            return "ok"

        job = studio_agent.Job("b", "goal", make_deps(chat))
        for _ in range(studio_agent.MODEL_BUDGET):
            job.call_model([{"role": "user", "content": "x"}])
        with self.assertRaises(studio_agent._BudgetExceeded):
            job.call_model([{"role": "user", "content": "x"}])
        self.assertEqual(len(calls), studio_agent.MODEL_BUDGET)

        job2 = studio_agent.Job("b2", "goal", make_deps(chat))
        for _ in range(studio_agent.MAX_EXPLAINER_CALLS):
            job2.call_model([{"role": "user", "content": "x"}],
                            explainer=True)
        with self.assertRaises(studio_agent._BudgetExceeded):
            job2.call_model([{"role": "user", "content": "x"}],
                            explainer=True)

    def test_big_job_stays_inside_budget(self):
        chat = StubChat(plan={
            "title": "Everything on rotation",
            "artefacts": [
                {"kind": "test", "chapter": "Rotational Motion",
                 "count": 50},
                {"kind": "pdf", "chapter": "Rotational Motion",
                 "count": 50},
                {"kind": "explanation", "chapter": "Rotational Motion",
                 "topic": "torque"},
                {"kind": "qis-series", "chapter": "Rotational Motion",
                 "count": 5},
            ]})
        _, events, _ = self.run_goal("everything on rotation", chat)
        self.assertEqual(len(artefacts_of(events)), 4)
        # plan 1 + explanation batches <= 4 + explainer/outline 2
        self.assertLessEqual(chat.calls, studio_agent.MODEL_BUDGET)
        self.assertEqual(chat.calls, 7)

    # -- queue ----------------------------------------------------------------------------
    def test_third_job_queues_with_honest_message(self):
        release = threading.Event()
        chats = [StubChat(fail=True, block_plan=release)
                 for _ in range(3)]
        jobs = [studio_agent.start_job(
                    f"job-{i}", "Best 5 questions on rotation",
                    make_deps(chats[i]))
                for i in range(3)]
        self.assertTrue(chats[0].plan_entered.wait(timeout=5))
        self.assertTrue(chats[1].plan_entered.wait(timeout=5))
        deadline = time.time() + 5
        snap = studio_agent.get_job("job-2")
        while "two creations" not in snap["steps"][0]["message"] \
                and time.time() < deadline:
            time.sleep(0.05)
            snap = studio_agent.get_job("job-2")
        self.assertEqual(snap["status"], "queued")
        self.assertIn("two creations are already being made",
                      snap["steps"][0]["message"])
        release.set()
        for job in jobs:
            events = collect(job)
            self.assertEqual(len(artefacts_of(events)), 1)
            self.assertEqual(events[-1][0], "done")



    # -- job ownership (tester security defect) --------------------------------
    def _owned_job(self, job_id="owned-1", account="student-a"):
        chat = StubChat(fail=True)
        deps = make_deps(chat)
        deps.account_id = account
        job = studio_agent.start_job(
            job_id, "Make a 5-question test on rotation", deps)
        collect(job)
        return job, chat

    def test_cross_account_snapshot_is_unknown(self):
        self._owned_job()
        # Same account still works, goal and artefacts intact.
        snap = studio_agent.get_job("owned-1", "student-a")
        self.assertEqual(snap["status"], "done")
        self.assertIn("test on rotation", snap["goal"])
        self.assertTrue(snap["artefacts"])
        # Another student, a signed-out request and the local owner
        # all get exactly what an unknown job gets: None (-> the
        # route's 404 {"error": "unknown"}), existence unconfirmed.
        self.assertIsNone(studio_agent.get_job("owned-1", "student-b"))
        self.assertIsNone(studio_agent.get_job("owned-1", None))
        self.assertIsNone(studio_agent.get_job("owned-1", "local"))
        self.assertIsNone(studio_agent.get_job("never-existed",
                                               "student-b"))

    def test_cross_account_join_does_not_replay(self):
        job, chat = self._owned_job()
        calls = chat.calls
        other = make_deps(StubChat(fail=True))
        other.account_id = "student-b"
        # Join refused outright: no job object, so no replay of the
        # plan/artefacts, and nothing rebuilds under the thief.
        self.assertIsNone(studio_agent.start_job(
            "owned-1", "Make a 5-question test on rotation", other))
        signed_out = make_deps(StubChat(fail=True))
        self.assertIsNone(studio_agent.start_job(
            "owned-1", "Make a 5-question test on rotation",
            signed_out))
        self.assertEqual(chat.calls, calls)
        # The owner rejoins the very same job and replays as before.
        mine = make_deps(StubChat(fail=True))
        mine.account_id = "student-a"
        joined = studio_agent.start_job(
            "owned-1", "Make a 5-question test on rotation", mine)
        self.assertIs(joined, job)
        replay, live = joined.attach()
        self.assertIsNone(live)
        self.assertEqual(len(artefacts_of(replay)), 1)
        self.assertEqual(replay[-1][0], "done")

    def test_signed_out_job_bound_to_no_account(self):
        # No anonymous session identity exists on a cloud server, so
        # a signed-out job's owner is None: only a signed-out request
        # carrying the (full-UUID) jobId rejoins it; signing in does
        # not adopt it, and it never leaks to an account.
        chat = StubChat(fail=True)
        job = studio_agent.start_job(
            "anon-1", "Best 5 questions on rotation", make_deps(chat))
        collect(job)
        self.assertIsNotNone(studio_agent.get_job("anon-1", None))
        self.assertIsNone(studio_agent.get_job("anon-1", "student-a"))
        self.assertIsNone(studio_agent.get_job("anon-1", "local"))
        mine = make_deps(StubChat(fail=True))
        mine.account_id = "student-a"
        self.assertIsNone(studio_agent.start_job(
            "anon-1", "Best 5 questions on rotation", mine))

    def test_local_owner_job_is_bound_to_local(self):
        self._owned_job(job_id="local-1", account="local")
        self.assertIsNotNone(studio_agent.get_job("local-1", "local"))
        self.assertIsNone(studio_agent.get_job("local-1", None))
        self.assertIsNone(studio_agent.get_job("local-1", "student-a"))

    def test_fallback_explanations_word_adds_no_extra_kind(self):
        # "with explanations" describes the test/pdf/set itself; it
        # must not spawn a separate explanation creation beside it.
        for goal, kinds in (
                ("Make a 12-question thermodynamics test with "
                 "explanations as PDF", ["test", "pdf"]),
                ("A PDF of rotation questions with explanations",
                 ["pdf"]),
                ("Make a set of rotation questions with explanations",
                 ["pyq-set"]),
                ("Explain rotation to me", ["explanation"]),
                ("Explain amines and give me a revision sheet",
                 ["revision-sheet", "explanation"])):
            plan = studio_agent.fallback_plan(goal)
            self.assertEqual([a["kind"] for a in plan["artefacts"]],
                             kinds, goal)


class RouteWiringTests(unittest.TestCase):
    """The route mirrors solution_walk_route: BYO merge, effort,
    heartbeat, disconnect-safe send, join via the registry."""

    def test_studio_routes_wired(self):
        src = (ROOT / "jeeguru" / "webapp.py").read_text()
        self.assertIn('"/api/studio/run"', src)
        self.assertIn('"/api/studio/job"', src)
        self.assertIn('{"error": "unknown"}', src)
        start = src.index("def studio_run_route")
        body = src[start:src.index("def concept_card_route", start)]
        self.assertIn("byo.parse", body)
        self.assertIn('"_byo": byo_cfg', body)
        self.assertIn("_apply_effort(cfg, body)", body)
        self.assertIn("_sse_heartbeat", body)
        self.assertIn("text/event-stream", body)
        self.assertIn("studio_agent.start_job", body)
        self.assertIn("job.attach()", body)
        self.assertIn("job.detach(live)", body)
        # Ownership: both routes resolve the account the same way
        # and a cross-account join answers 404 "unknown".
        self.assertIn("self._studio_account_id()", src)
        self.assertIn("deps.account_id = account_id", body)
        self.assertIn('self._json({"error": "unknown"}, 404)', body)
        get_start = src.index('"/api/studio/job"')
        self.assertIn("self._studio_account_id()",
                      src[get_start:get_start + 900])


class SteerTests(unittest.TestCase):
    """21:25 steer: activity types, agent memory, QIS self-check,
    extensible kind registry."""

    def setUp(self):
        studio_agent._reset_for_tests()

    def test_every_step_and_subtask_has_activity(self):
        chat = StubChat(plan={
            "title": "Rotation everything",
            "artefacts": [
                {"kind": "test", "chapter": "Rotational Motion",
                 "count": 4},
                {"kind": "qis-series", "chapter": "Rotational Motion",
                 "count": 2}]})
        job = studio_agent.start_job("act", "rotation", make_deps(chat))
        events = collect(job)
        for event, data in events:
            if event in ("step", "subtask"):
                self.assertIn(data["activity"],
                              studio_agent.ACTIVITIES, (event, data))
        activities = {d["activity"] for e, d in events
                      if e in ("step", "subtask")}
        self.assertTrue({"thinking", "searching", "writing",
                         "drawing", "building", "checking"}
                        <= activities, activities)
        snap = studio_agent.get_job("act")
        self.assertTrue(all(s["activity"] in studio_agent.ACTIVITIES
                            for s in snap["steps"]))
        check = [s for s in snap["steps"] if s["id"] == "check"]
        self.assertEqual(check[0]["activity"], "checking")
        self.assertEqual(check[0]["status"], "done")

    def test_memory_read_into_planner_and_updated_after_job(self):
        store = studio_agent.memory_store(
            "student-1", backend=studio_agent.InProcessMemoryBackend({}))
        store.write_file(
            "study.md",
            studio_agent.MEMORY_FILE_TEMPLATES["study.md"].replace(
                "## Weaknesses\n",
                "## Weaknesses\n- Sign errors in torque direction\n"))
        chat = StubChat(plan={
            "title": "Rotation set",
            "artefacts": [{"kind": "pyq-set",
                           "chapter": "Rotational Motion", "count": 3}]})
        deps = make_deps(chat)
        deps.account_id = "student-1"
        deps.memory_store = store
        job = studio_agent.start_job("mem", "set on rotation", deps)
        collect(job)
        self.assertIn("Sign errors in torque direction",
                      chat.prompts[0])
        memory_md = store.read_file("memory.md")["markdown"]
        self.assertIn("## Recent creations", memory_md)
        self.assertIn("set on rotation", memory_md)
        study_md = store.read_file("study.md")["markdown"]
        self.assertIn("Asked for help with Rotational Motion",
                      study_md)
        self.assertIn("Sign errors in torque direction", study_md)
        snap = studio_agent.get_job("mem", "student-1")
        remember = [s for s in snap["steps"] if s["id"] == "remember"]
        self.assertEqual(remember[0]["status"], "done")

    def test_memory_file_helpers(self):
        summary = studio_agent.memory_summary(
            dict(studio_agent.MEMORY_FILE_TEMPLATES))
        self.assertEqual(summary, "")
        updated = studio_agent.update_memory_files(
            {}, "test on thermo",
            [{"kind": "test", "chapterName": "Thermodynamics"}],
            when="2026-12-10")
        self.assertEqual(set(updated), {"study.md", "memory.md"})
        for heading in ("Weaknesses", "Patterns", "What worked"):
            self.assertIn(f"## {heading}", updated["study.md"])
        self.assertIn("## Recent creations", updated["memory.md"])
        self.assertIn("2026-12-10", updated["memory.md"])
        # updating again does not duplicate the same line
        updated2 = studio_agent.update_memory_files(
            updated, "test on thermo",
            [{"kind": "test", "chapterName": "Thermodynamics"}],
            when="2026-12-10")
        self.assertEqual(
            updated2["memory.md"].count("test on thermo"), 1)
        self.assertEqual(
            updated2["study.md"].count(
                "Asked for help with Thermodynamics"), 1)

    def test_qis_outline_check_and_one_regeneration(self):
        class ThinThenGood(StubChat):
            def __call__(self, messages, temperature=0.0):
                prompt = messages[0]["content"]
                if prompt.startswith("Plan a") and \
                        "checker rejected" not in prompt:
                    self.calls += 1
                    self.prompts.append(prompt)
                    return json.dumps({"episodes": [{
                        "title": "Thin",
                        "question": "What is torque? And why? And when?",
                        "answer": "Short."}]})
                return super().__call__(messages, temperature)

        chat = ThinThenGood(plan={
            "title": "Rotation lectures",
            "artefacts": [{"kind": "qis-series",
                           "chapter": "Rotational Motion", "count": 2}]})
        job = studio_agent.start_job("qis", "teach rotation",
                                     make_deps(chat))
        events = collect(job)
        art = artefacts_of(events)[0]
        self.assertTrue(all(ep["checked"] for ep in art["episodes"]))
        regen = [p for p in chat.prompts if "checker rejected" in p]
        self.assertEqual(len(regen), 1)
        self.assertLessEqual(chat.calls, studio_agent.MODEL_BUDGET)

    def test_check_episodes_names_figure_and_strips_credit(self):
        episodes = [{
            "id": "ep-1", "title": "Graph work",
            "question": "Read the velocity graph and find distance "
                        "(NOTES Ambarish.pdf, p.4).",
            "answer": "Area under the curve is displacement, so "
                      "integrate each straight piece separately."}]
        complaints = studio_agent.check_episodes(episodes)
        self.assertEqual(complaints, [])
        self.assertTrue(episodes[0]["checked"])
        self.assertIn("graph", episodes[0]["figure"])
        self.assertNotIn("ambarish", json.dumps(episodes).lower())
        self.assertNotIn(".pdf", episodes[0]["question"])

    def test_registry_new_kind_slots_in(self):
        def build_mindmap(ctx):
            ctx.artefact["doc"] = {"sections": [{
                "heading": "Map", "body": "Centre idea, branches out."}]}

        studio_agent.KIND_REGISTRY["mind-map"] = studio_agent.KindSpec(
            "mind map", "a one-page mind map of a chapter",
            build_mindmap, notes=True, write="doc")
        try:
            plan = studio_agent._normalise_plan(
                {"title": "Map", "artefacts": [{"kind": "mind-map"}]},
                "map rotation")
            self.assertEqual(plan["artefacts"][0]["kind"], "mind-map")
            steps = studio_agent._steps_for(plan["artefacts"])
            self.assertIn("prepare", [s["id"] for s in steps])
        finally:
            del studio_agent.KIND_REGISTRY["mind-map"]

    def test_memory_routes_wired(self):
        src = (ROOT / "jeeguru" / "webapp.py").read_text()
        self.assertIn('"/api/studio/memory"', src)
        self.assertIn('"/api/studio/memory/file"', src)
        start = src.index("def studio_memory_route")
        body = src[start:src.index("def concept_card_route", start)]
        self.assertIn("_cloud_account_id", body)
        self.assertIn("list_files", body)
        self.assertIn("read_file", body)
        self.assertIn("write_file", body)
        self.assertIn("delete_file", body)
        self.assertIn("delete_all", body)
        # The run route binds the notebook store to the account.
        run = src[src.index("def studio_run_route"):start]
        self.assertIn("deps.memory_store = "
                      "studio_agent.memory_store(account_id)", run)


class FakeRecallDB:
    """Stubbed chats+exchanges rows behind a cloud_store-shaped
    connect(). Deliberately returns EVERY row for the candidate
    query — other accounts and deleted chats included — so the
    tests prove account isolation and deleted-exclusion hold even
    if a query regressed, on top of asserting the SQL itself binds
    account_id and excludes deleted chats."""

    def __init__(self, rows):
        self.rows = rows
        self.calls = []

    def connect(self):
        db = self

        class Con:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def execute(self, sql, params=None):
                db.calls.append((sql, params or {}))
                if "chat_id" in (params or {}):
                    found = [r for r in db.rows
                             if r["chat_id"] == params["chat_id"]
                             and params["seq_lo"] <= r["seq"]
                             <= params["seq_hi"]]
                else:
                    found = list(db.rows)
                return type("Cur", (), {
                    "fetchall": lambda self: found})()

        return Con()


def chat_row(account, chat_id, seq, question, answer, title,
             day=1, deleted=False):
    import datetime
    when = datetime.datetime(2026, 12, day, tzinfo=datetime.timezone.utc)
    return {
        "account_id": account, "chat_id": chat_id, "seq": seq,
        "payload": {"question": question, "variants": [answer],
                    "variantIdx": 0, "liveText": ""},
        "updated_at": when, "chat_title": title,
        "chat_created_at": when, "chat_updated_at": when,
        "chat_deleted_at": when if deleted else None,
    }


class RecallTests(unittest.TestCase):
    """Past-chat recall: the agent searches its OWN chats with this
    student only, and says so plainly when it cannot."""

    def setUp(self):
        studio_agent._reset_for_tests()

    def test_search_is_account_isolated_and_skips_deleted(self):
        db = FakeRecallDB([
            chat_row("me", "c1", 1, "rotation trick?",
                     "Use torque about the instant centre, rotation "
                     "gets easy.", "Rotation doubts", day=3),
            # Another student's chat, stuffed with the term: must
            # never surface, however well it matches.
            chat_row("someone-else", "c2", 1, "rotation rotation",
                     "rotation rotation rotation trick", "Rotation",
                     day=9),
            # My own deleted chat: gone is gone.
            chat_row("me", "c3", 1, "rotation trick",
                     "rotation trick answer", "Deleted rotation",
                     day=8, deleted=True),
        ])
        found = studio_agent.search_past_chats(
            "me", ["rotation", "trick"], connect=db.connect)
        self.assertEqual([s["chatId"] for s in found], ["c1"])
        self.assertEqual(found[0]["title"], "Rotation doubts")
        self.assertEqual(found[0]["date"], "2026-12-03")
        sql, params = db.calls[0]
        self.assertIn("e.account_id = %(account_id)s", sql)
        self.assertIn("c.account_id = %(account_id)s", sql)
        self.assertIn("c.deleted_at IS NULL", sql)
        self.assertIn("ILIKE", sql)
        self.assertEqual(params["account_id"], "me")

    def test_snippet_carries_neighbour_context_and_is_capped(self):
        long_answer = "torque " * 200
        db = FakeRecallDB([
            chat_row("me", "c1", 1, "What is moment of inertia?",
                     "Mass spread from the axis.", "Rotation doubts"),
            chat_row("me", "c1", 2, "And the torque trick?",
                     long_answer, "Rotation doubts"),
            chat_row("me", "c1", 3, "Does it work for rolling?",
                     "Yes, contact point is the instant centre.",
                     "Rotation doubts"),
        ])
        found = studio_agent.search_past_chats(
            "me", ["torque"], connect=db.connect)
        self.assertEqual(len(found), 1)
        text = found[0]["text"]
        self.assertLessEqual(len(text),
                             studio_agent.RECALL_SNIPPET_CHARS)
        self.assertIn("Just before that: What is moment of inertia?",
                      text)
        self.assertIn("Just after that: Does it work for rolling?",
                      text)

    def test_search_caps_snippets_and_spreads_across_chats(self):
        rows = []
        for chat in range(5):
            for seq in (1, 3, 5):
                rows.append(chat_row(
                    "me", f"c{chat}", seq, "entropy question",
                    "entropy always rises", f"Thermo {chat}",
                    day=chat + 1))
        db = FakeRecallDB(rows)
        found = studio_agent.search_past_chats(
            "me", ["entropy"], connect=db.connect)
        self.assertLessEqual(len(found),
                             studio_agent.RECALL_MAX_SNIPPETS)
        per_chat = {}
        for snip in found:
            per_chat[snip["chatId"]] = per_chat.get(snip["chatId"], 0) + 1
        self.assertTrue(all(n <= 2 for n in per_chat.values()))

    def test_recall_unavailable_is_none_not_fake(self):
        db = FakeRecallDB([])
        self.assertIsNone(studio_agent.search_past_chats(
            None, ["rotation"], connect=db.connect))
        self.assertIsNone(studio_agent.search_past_chats(
            "local", ["rotation"], connect=db.connect))
        self.assertIsNone(studio_agent.search_past_chats(
            "me", [], connect=db.connect))
        self.assertEqual(db.calls, [])
        # Searched, nothing there: [] is a different, honest answer.
        self.assertEqual(studio_agent.search_past_chats(
            "me", ["rotation"], connect=db.connect), [])

    def test_past_reference_and_terms(self):
        self.assertTrue(studio_agent.goal_references_past(
            "that rotation trick you showed me"))
        self.assertTrue(studio_agent.goal_references_past(
            "make it again like last time"))
        self.assertFalse(studio_agent.goal_references_past(
            "make a test that covers rotation"))
        terms = studio_agent.recall_terms(
            "Explain that rotation trick you showed me again",
            [{"topic": "torque", "chapter": "Rotational Motion"}])
        self.assertIn("rotation", terms)
        self.assertIn("trick", terms)
        self.assertIn("torque", terms)
        self.assertNotIn("explain", terms)
        self.assertNotIn("again", terms)

    def _recall_deps(self, chat, snippets):
        deps = make_deps(chat)
        deps.account_id = "me"
        seen = []
        deps.recall = lambda terms: seen.append(terms) or snippets
        return deps, seen

    def test_recall_step_fires_and_feeds_the_writing(self):
        snippet = {"title": "Rotation doubts", "date": "2026-12-03",
                   "text": "You asked: rotation trick? I explained: "
                           "torque about the instant centre.",
                   "chatId": "c1", "seq": 2}
        chat = StubChat()
        deps, seen = self._recall_deps(chat, [snippet])
        store = studio_agent.memory_store(
            "me", backend=studio_agent.InProcessMemoryBackend({}))
        deps.memory_store = store
        # Hold the recall search open so the running step is seen
        # live, the way the student's screen sees it.
        release = threading.Event()
        inner_recall = deps.recall
        deps.recall = lambda terms: (
            release.wait(timeout=10), inner_recall(terms))[1]
        job = studio_agent.start_job(
            "recall-1",
            "Explain that rotation trick you showed me again", deps)
        replay, live = job.attach()
        release.set()
        events = list(replay)
        while True:
            event, data = live.get(timeout=10)
            events.append((event, data))
            if event == "done":
                break
        steps = {d["id"]: d for e, d in events if e == "step"}
        self.assertEqual(steps["recall"]["activity"], "searching")
        self.assertIn("rotation", seen[0])
        snap = studio_agent.get_job("recall-1", "me")
        recall_step = [s for s in snap["steps"]
                       if s["id"] == "recall"][0]
        self.assertEqual(recall_step["status"], "done")
        self.assertIn("Rotation doubts", recall_step["message"])
        running = [d["message"] for e, d in events
                   if e == "step" and d["id"] == "recall"]
        self.assertIn("Looking back at your past chats…", running)
        # The writing prompt carries the memory, mechanism invisible.
        writing = [p for p in chat.prompts
                   if "using only these notes pages" in p]
        self.assertEqual(len(writing), 1)
        self.assertIn("instant centre", writing[0])
        self.assertIn("never say you searched", writing[0].lower())
        art = artefacts_of(events)[0]
        self.assertIn("From your chat: Rotation doubts",
                      art["citations"])
        # Memory: revisit noted once in study.md, weaknesses untouched.
        study_md = store.read_file("study.md")["markdown"]
        self.assertIn("Revisited Rotational Motion", study_md)
        self.assertIn("Building on the earlier Rotational Motion chat",
                      study_md)
        weaknesses = study_md.split("## Weaknesses")[1] \
            .split("## Patterns")[0]
        self.assertNotIn("-", weaknesses)

    def test_topic_match_also_looks_back(self):
        snippet = {"title": "Rotation doubts", "date": "2026-12-03",
                   "text": "torque about the instant centre",
                   "chatId": "c1", "seq": 2}
        chat = StubChat()
        deps, _ = self._recall_deps(chat, [snippet])
        job = studio_agent.start_job("recall-2",
                                     "Explain rotation to me", deps)
        events = collect(job)
        self.assertIn("recall",
                      [s["id"] for s in
                       studio_agent.get_job("recall-2", "me")["steps"]])
        self.assertIn("From your chat: Rotation doubts",
                      artefacts_of(events)[0]["citations"])

    def test_signed_out_past_reference_skips_honestly(self):
        chat = StubChat()
        job = studio_agent.start_job(
            "recall-3",
            "Explain that rotation trick you showed me again",
            make_deps(chat))          # no recall dep: signed out
        events = collect(job)
        snap = studio_agent.get_job("recall-3")
        recall_step = [s for s in snap["steps"]
                       if s["id"] == "recall"][0]
        self.assertEqual(recall_step["status"], "done")
        self.assertIn("signed in", recall_step["message"])
        art = artefacts_of(events)[0]
        self.assertFalse(any(c.startswith("From your chat")
                             for c in art["citations"]))
        self.assertNotIn("past chats with you",
                         " ".join(chat.prompts))

    def test_no_match_is_honest_and_writes_nothing_extra(self):
        chat = StubChat()
        deps, _ = self._recall_deps(chat, [])
        job = studio_agent.start_job("recall-4",
                                     "Explain rotation to me", deps)
        events = collect(job)
        snap = studio_agent.get_job("recall-4", "me")
        recall_step = [s for s in snap["steps"]
                       if s["id"] == "recall"][0]
        self.assertIn("Nothing in your past chats matched",
                      recall_step["message"])
        self.assertFalse(any(c.startswith("From your chat")
                             for c in artefacts_of(events)[0]
                             ["citations"]))

    def test_memory_revisit_note_is_pruned_not_piled(self):
        recall = [{"title": "Rotation doubts", "date": "2026-12-03",
                   "text": "torque trick", "chatId": "c1", "seq": 2}]
        arts = [{"kind": "explanation",
                 "chapterName": "Rotational Motion"}]
        updated = studio_agent.update_memory_files(
            {}, "explain rotation again", arts,
            when="2026-12-10", recall=recall)
        updated = studio_agent.update_memory_files(
            updated, "explain rotation again", arts,
            when="2026-12-11", recall=recall)
        study_md = updated["study.md"]
        self.assertEqual(study_md.count("Revisited Rotational Motion"), 1)
        self.assertIn("2026-12-11", study_md.split("Revisited")[1])
        self.assertEqual(
            study_md.count("Building on the earlier Rotational Motion"), 1)
        # No changing numbers, no inferred weakness.
        self.assertNotRegex(study_md, r"Revisited[^\n]*\d+ times")
        weaknesses = study_md.split("## Weaknesses")[1] \
            .split("## Patterns")[0]
        self.assertNotIn("-", weaknesses)

    def test_recall_route_wired_account_only(self):
        src = (ROOT / "jeeguru" / "webapp.py").read_text()
        start = src.index("def studio_run_route")
        body = src[start:src.index("def concept_card_route", start)]
        self.assertIn("deps.recall", body)
        self.assertIn("search_past_chats(account_id, terms)", body)
        self.assertIn('account_id != "local"', body)


class MemoryFolderTests(unittest.TestCase):
    """21:43 steer: memory is a folder of .md files behind a
    storage-agnostic file interface."""

    def make_store(self, records=None, account="me"):
        backend = studio_agent.InProcessMemoryBackend(
            records if records is not None else {})
        return studio_agent.memory_store(account, backend=backend), backend

    def test_first_read_seeds_core_files(self):
        store, backend = self.make_store()
        listed = store.list_files()
        self.assertEqual([f["name"] for f in listed],
                         list(studio_agent.MEMORY_CORE_FILES))
        for entry in listed:
            self.assertTrue(entry["updatedAt"])
            self.assertGreater(entry["size"], 0)
        # Seeding persisted: a fresh store over the same backend
        # sees the same folder, and a deleted core page stays deleted.
        store.delete_file("agents.md")
        again, _ = self.make_store(backend._records)
        self.assertNotIn("agents.md",
                         [f["name"] for f in again.list_files()])

    def test_file_crud_and_agent_created_files(self):
        store, _ = self.make_store()
        saved = store.write_file("weak-topics.md",
                                 "# Weak topics\n\n- Sign errors\n")
        self.assertEqual(saved["name"], "weak-topics.md")
        self.assertIn("Sign errors",
                      store.read_file("weak-topics.md")["markdown"])
        names = [f["name"] for f in store.list_files()]
        self.assertEqual(names[-1], "weak-topics.md")  # extras last
        store.write_file("weak-topics.md", "# Weak topics\n\n- Units\n")
        self.assertIn("Units",
                      store.read_file("weak-topics.md")["markdown"])
        self.assertEqual(store.delete_file("weak-topics.md"),
                         {"name": "weak-topics.md", "deleted": True})
        with self.assertRaises(studio_agent.MemoryFileNotFound):
            store.read_file("weak-topics.md")
        with self.assertRaises(studio_agent.MemoryFileNotFound):
            store.delete_file("weak-topics.md")

    def test_name_validation_rejects_traversal_and_junk(self):
        store, _ = self.make_store()
        for bad in ("../secret.md", "a/b.md", "Soul.md", "soul.txt",
                    "soul", ".md", "-soul.md", "soul-.md", "so ul.md",
                    "soul.md/extra", "", None, "x" * 70 + ".md"):
            with self.assertRaises(studio_agent.MemoryError, msg=repr(bad)):
                store.write_file(bad, "hi")
            with self.assertRaises(studio_agent.MemoryError, msg=repr(bad)):
                store.read_file(bad)
        store.write_file("jee-2027-plan.md", "# Plan\n")  # digits ok

    def test_caps_file_count_and_size(self):
        store, _ = self.make_store()
        with self.assertRaises(studio_agent.MemoryError):
            store.write_file("big.md",
                             "x" * (studio_agent.MEMORY_MAX_FILE_CHARS + 1))
        store.write_file("big.md",
                         "x" * studio_agent.MEMORY_MAX_FILE_CHARS)
        for i in range(studio_agent.MEMORY_MAX_FILES
                       - len(store.list_files())):
            store.write_file(f"extra-{i}.md", "# x\n")
        self.assertEqual(len(store.list_files()),
                         studio_agent.MEMORY_MAX_FILES)
        with self.assertRaises(studio_agent.MemoryError):
            store.write_file("one-more.md", "# x\n")
        # Updating an existing page still works at the cap.
        store.write_file("soul.md", "# Soul\n")

    def test_account_isolation(self):
        records = {}
        mine, _ = self.make_store(records, "me")
        theirs, _ = self.make_store(records, "someone-else")
        mine.write_file("study.md", "# Study\n\n- my weakness\n")
        self.assertNotIn("my weakness",
                         theirs.read_file("study.md")["markdown"])
        theirs.delete_all()
        self.assertIn("my weakness",
                      mine.read_file("study.md")["markdown"])
        self.assertEqual(theirs.list_files(), [])

    def test_delete_all_tombstone_does_not_reseed(self):
        store, backend = self.make_store()
        store.write_file("study.md", "# Study\n\n- weakness\n")
        self.assertEqual(store.delete_all()["files"], [])
        again, _ = self.make_store(backend._records)
        self.assertEqual(again.list_files(), [])
        with self.assertRaises(studio_agent.MemoryFileNotFound):
            again.read_file("study.md")

    def test_old_single_doc_migrates_into_folder(self):
        old = ("# Guru Studio memory\n\n"
                "## Who the student is\n- Class 12, JEE 2027\n\n"
                "## Weaknesses\n- Sign errors in torque\n\n"
                "## Patterns\n- Asked for help with Rotation\n\n"
                "## What worked\n- Diagrams first\n\n"
                "## Recent creations\n- test on rotation\n\n"
                "## Exam day\n- Sleep early\n")
        records = {"me": {"markdown": old,
                          "updatedAt": "2026-12-10T10:00:00+00:00"}}
        store, backend = self.make_store(records)
        names = [f["name"] for f in store.list_files()]
        self.assertEqual(names, list(studio_agent.MEMORY_CORE_FILES))
        self.assertIn("Class 12", store.read_file("user.md")["markdown"])
        study = store.read_file("study.md")["markdown"]
        self.assertIn("Sign errors in torque", study)
        self.assertIn("Diagrams first", study)
        memory = store.read_file("memory.md")["markdown"]
        self.assertIn("test on rotation", memory)
        self.assertIn("Sleep early", memory)  # unknown section kept
        # Migration written back once: record is now the files map.
        self.assertIn("files", backend._records["me"])
        self.assertNotIn("markdown", backend._records["me"])

    def test_old_tombstone_and_template_migrate_honestly(self):
        records = {"me": {"markdown": "",
                          "updatedAt": "2026-12-10T10:00:00+00:00"}}
        store, _ = self.make_store(records)
        self.assertEqual(store.list_files(), [])
        template = ("# Guru Studio memory\n\n## Who the student is\n\n"
                    "## Weaknesses\n\n## Patterns\n\n## What worked\n\n"
                    "## Recent creations\n")
        records = {"me": {"markdown": template, "updatedAt": None}}
        store, _ = self.make_store(records)
        self.assertEqual([f["name"] for f in store.list_files()],
                         list(studio_agent.MEMORY_CORE_FILES))

    def test_summary_across_core_files_budget_capped(self):
        files = {
            "soul.md": "# Soul\n\n- Examples before theory\n",
            "user.md": "# User\n\n- Class 12, JEE 2027\n",
            "study.md": "# Study\n\n## Weaknesses\n- " + "x" * 5000 + "\n",
            "memory.md": "# Memory\n\n- Made a rotation test\n",
            "agents.md": "# Agents\n\n- Keep tests short\n",
            "extra.md": "# Extra\n\n- not in the summary\n",
        }
        summary = studio_agent.memory_summary(files)
        self.assertLessEqual(len(summary), 1500)
        for expected in ("Examples before theory", "Class 12",
                         "rotation test", "Keep tests short"):
            self.assertIn(expected, summary)
        self.assertNotIn("not in the summary", summary)

    def test_backend_is_pluggable(self):
        # A Drive/device-style backend only moves one record; the
        # store (seeding, migration, caps) works unchanged on it.
        class DictBackend:
            name = "fake-drive"

            def __init__(self):
                self.data = {}

            def read_record(self, account_id):
                return self.data.get(account_id)

            def write_record(self, account_id, record):
                self.data[account_id] = record

        store = studio_agent.memory_store("me", backend=DictBackend())
        self.assertEqual(store.storage, "fake-drive")
        store.write_file("soul.md", "# Soul\n\n- Slow pace\n")
        self.assertIn("Slow pace", store.read_file("soul.md")["markdown"])
        listed = studio_agent.list_memory("me", backend=DictBackend())
        self.assertEqual(listed["storage"], "fake-drive")
        self.assertEqual(len(listed["files"]), 5)


# --- launch set: autopsy / passport / ladder / echo ---------------------------

def attempt(qid, correct, topic="Rolling without slipping",
            when="2026-12-01T10:00:00+00:00", time_ms=90000):
    return {"qid": qid, "isCorrect": correct, "timeSpentMs": time_ms,
            "checkedAt": when, "exam": "JEE Main", "year": 2024,
            "subject": "physics", "chapterId": "rotational-motion",
            "topicId": topic.lower().replace(" ", "-"), "topic": topic}


TRAPS = [
    {"id": "trap-rolling", "chapter": "Rotational Motion",
     "subject": "Physics", "topic": "Rolling without slipping",
     "page": 5, "bankChapter": "Rotational Motion",
     "text": "Rolling without slipping: the contact point velocity "
             "is zero, the centre velocity is not."},
    {"id": "trap-torque", "chapter": "Rotational Motion",
     "subject": "Physics", "topic": "Torque about an axis",
     "page": 8, "bankChapter": "Rotational Motion",
     "text": "Torque about an axis: the sign flips when the axis "
             "point changes."},
    {"id": "trap-energy", "chapter": "Rotational Motion",
     "subject": "Physics", "topic": "Rotational kinetic energy",
     "page": 11, "bankChapter": "Rotational Motion",
     "text": "Rotational kinetic energy needs the moment of "
             "inertia about the actual axis."},
]


def similar_rows():
    specs = [("sim-2011", 2011, "easy", "Jan"),
             ("sim-2015", 2015, "easy", "Apr"),
             ("sim-2018", 2018, "medium", "Jan"),
             ("sim-2020", 2020, "medium", "Sep"),
             ("sim-2022", 2022, "hard", "Jan"),
             ("sim-2024", 2024, "hard", "Apr"),
             ("sim-2013", 2013, "medium", "Jan"),
             ("sim-2019", 2019, "easy", "Jan")]
    return [{"qid": qid, "exam": "JEE Main", "year": year,
             "session": session, "shift": "1", "subject": "physics",
             "chapter": "Rotational Motion",
             "chapterId": "rotational-motion",
             "topic": "Rolling without slipping", "type": "mcq",
             "difficulty": diff, "unscored": False}
            for qid, year, diff, session in specs]


class LaunchKindTests(unittest.TestCase):
    def setUp(self):
        studio_agent._reset_for_tests()

    def run_goal(self, goal, chat=None, job_id="job-launch", **kw):
        chat = chat if chat is not None else StubChat()
        deps = make_deps(chat, **kw)
        job = studio_agent.start_job(job_id, goal, deps)
        return job, collect(job), chat, deps

    def wrong_attempts(self):
        rows = [attempt(f"rot-{i:02d}", False) for i in range(1, 5)]
        rows += [attempt(f"rot-{i:02d}", False,
                         topic="Torque about an axis")
                 for i in range(5, 8)]
        rows += [attempt(f"rot-{i:02d}", True) for i in range(8, 11)]
        return rows

    # -- autopsy ------------------------------------------------------
    def test_autopsy_clusters_verdict_repair_and_memory(self):
        chat = StubChat()
        deps = make_deps(chat, attempts=self.wrong_attempts(),
                         traps=TRAPS)
        backend = studio_agent.InProcessMemoryBackend({})
        deps.memory_store = studio_agent.memory_store(
            "me", backend=backend)
        deps.account_id = "me"
        job = studio_agent.start_job(
            "job-autopsy",
            "Why do I keep losing marks in rotation? Autopsy it",
            deps)
        events = collect(job)
        arts = artefacts_of(events)
        self.assertEqual([a["kind"] for a in arts], ["autopsy"])
        art = arts[0]
        self.assertEqual(art["attemptCount"], 10)
        self.assertEqual(art["wrongCount"], 7)
        self.assertEqual([c["count"] for c in art["clusters"]], [4, 3])
        self.assertEqual(art["clusters"][0]["evidenceQids"],
                         ["rot-01", "rot-02", "rot-03", "rot-04"])
        self.assertIn("contact point",
                      art["clusters"][0]["trap"]["text"])
        self.assertEqual(art["clusters"][0]["trap"]["page"], 5)
        self.assertIn("p.5",
                      art["clusters"][0]["trap"]["notesPage"])
        self.assertIn("Rolling questions cost you most",
                      art["verdict"])
        self.assertEqual(art["habit"],
                         "rushing the contact point in rolling")
        self.assertEqual(len(art["repairQids"]), 5)
        self.assertTrue(set(art["repairQids"]).isdisjoint(
            {f"rot-{i:02d}" for i in range(1, 11)}))
        self.assertEqual(len(art["episodes"]), 1)
        self.assertEqual(art["episodes"][0]["qid"], "rot-01")
        steps = [d for e, d in events if e == "step"]
        step_ids = {d["id"] for d in steps}
        self.assertTrue({"autopsy-read", "autopsy-cluster",
                         "autopsy-match", "autopsy-verdict",
                         "autopsy-repair"} <= step_ids)
        self.assertTrue(all(d.get("activity") for d in steps))
        self.assertLessEqual(chat.calls, 2)  # plan + verdict
        study = deps.memory_store.read_file("study.md")["markdown"]
        self.assertIn("Autopsy verdict (Rotational Motion", study)
        self.assertIn("rushing the contact point", study)
        blob = json.dumps(arts).lower()
        self.assertNotIn("ambarish", blob)
        self.assertNotIn("youtube", blob)

    def test_autopsy_honest_empty_states(self):
        _, events, chat, _ = self.run_goal(
            "Autopsy my rotation", attempts=[], traps=TRAPS)
        art = artefacts_of(events)[0]
        self.assertEqual(art["clusters"], [])
        self.assertEqual(art["habit"], "")
        self.assertIn("no saved attempts", art["honestNote"])
        self.assertEqual(len(art["repairQids"]), 5)
        self.assertEqual(chat.calls, 1)  # plan only, no invented verdict

        studio_agent._reset_for_tests()
        _, events, _, _ = self.run_goal(
            "Autopsy my rotation", job_id="job-autopsy-2",
            attempts=[attempt("rot-01", False)], traps=TRAPS)
        art = artefacts_of(events)[0]
        self.assertEqual(art["clusters"], [])
        self.assertIn("too few", art["honestNote"])

        studio_agent._reset_for_tests()
        _, events, _, _ = self.run_goal(
            "Autopsy my rotation", job_id="job-autopsy-3",
            attempts="unavailable", traps=TRAPS)
        art = artefacts_of(events)[0]
        self.assertIn("Sign in", art["honestNote"])
        self.assertEqual(len(art["repairQids"]), 5)

    # -- passport -------------------------------------------------------
    def test_passport_states_and_immunity_drills(self):
        attempts = [
            # rolling trap: fallen twice, escaped once -> stamped
            attempt("rot-01", False, when="2026-11-20T10:00:00+00:00"),
            attempt("rot-02", False, when="2026-11-25T10:00:00+00:00"),
            attempt("rot-03", True, when="2026-11-28T10:00:00+00:00"),
            # torque trap: fallen once, escaped twice spaced -> retired
            attempt("rot-04", False, topic="Torque about an axis",
                    when="2026-11-01T10:00:00+00:00"),
            attempt("rot-05", True, topic="Torque about an axis",
                    when="2026-11-10T10:00:00+00:00"),
            attempt("rot-06", True, topic="Torque about an axis",
                    when="2026-11-20T10:00:00+00:00"),
            # energy trap: fallen, never escaped -> active
            attempt("rot-07", False,
                    topic="Rotational kinetic energy",
                    when="2026-12-05T10:00:00+00:00"),
        ]
        topics = {a["qid"]: a["topic"] for a in attempts}
        chat = StubChat()
        deps = make_deps(chat, attempts=attempts, traps=TRAPS)
        base_question = deps.get_question
        deps.get_question = lambda qid: {
            **base_question(qid), "topic": topics.get(qid, ""),
            "stemText": f"{topics.get(qid, '')} question {qid}"}
        job = studio_agent.start_job(
            "job-passport", "Make my trap passport for rotation", deps)
        events = collect(job)
        art = artefacts_of(events)[0]
        self.assertEqual(art["kind"], "passport")
        self.assertEqual(art["stampCounts"],
                         {"active": 1, "stamped": 1, "retired": 1})
        by_state = {s["state"]: s for s in art["stamps"]}
        self.assertEqual(by_state["active"]["fallenCount"], 1)
        self.assertEqual(by_state["stamped"]["fallenCount"], 2)
        self.assertEqual(by_state["retired"]["drillQids"], [])
        for state in ("active", "stamped"):
            drills = by_state[state]["drillQids"]
            self.assertTrue(1 <= len(drills) <= 3)
            self.assertTrue(set(drills).isdisjoint(topics))
        self.assertTrue(art["encouragement"])
        self.assertLessEqual(chat.calls, 2)  # plan + <=1 naming
        step_ids = {d["id"] for e, d in events if e == "step"}
        self.assertTrue({"passport-collect", "passport-stamp",
                         "passport-drills"} <= step_ids)

    def test_passport_honest_empty(self):
        _, events, chat, _ = self.run_goal(
            "Trap passport for rotation", attempts=[], traps=TRAPS)
        art = artefacts_of(events)[0]
        self.assertEqual(art["stamps"], [])
        self.assertIn("empty passport, honestly", art["honestNote"])
        self.assertTrue(art["qids"])  # starter set, real qids
        self.assertEqual(chat.calls, 1)

    # -- ladder -----------------------------------------------------------
    def test_ladder_six_real_rungs_anchor_on_top(self):
        attempts = [attempt("rot-99", False,
                            when="2026-12-09T10:00:00+00:00")]
        chat = StubChat()
        deps = make_deps(chat, attempts=attempts, traps=TRAPS,
                         similar=similar_rows())
        base_question = deps.get_question
        deps.get_question = lambda qid: {
            **base_question(qid), "exam": "JEE Advanced", "year": 2024,
            "difficulty": "hard", "topic": "Rolling without slipping",
            "chapter": "Rotational Motion",
            "stemText": "A rolling disc question, find alpha."}
        job = studio_agent.start_job(
            "job-ladder", "Build a twin ladder for rotation", deps)
        art = artefacts_of(collect(job))[0]
        self.assertEqual(art["kind"], "ladder")
        self.assertEqual(len(art["rungs"]), 6)
        self.assertEqual(art["anchorQid"], "rot-99")
        self.assertTrue(art["rungs"][-1]["isAnchor"])
        ranks = [{"easy": 0, "medium": 1, "hard": 2}[r["difficulty"]]
                 for r in art["rungs"]]
        self.assertEqual(ranks, sorted(ranks))
        self.assertTrue(all(r["caption"] for r in art["rungs"]))
        self.assertTrue(all(r["year"] for r in art["rungs"]))
        self.assertEqual(len(art["episodes"]), 6)
        self.assertEqual(art["qids"],
                         [r["qid"] for r in art["rungs"]])
        self.assertLessEqual(chat.calls, 2)  # plan + captions

    def test_ladder_honest_when_few_rungs(self):
        chat = StubChat()
        deps = make_deps(chat, attempts=[], traps=TRAPS,
                         similar=similar_rows()[:2])
        deps.get_meta = lambda: {"chapterDetails": []}
        deps.search_questions = lambda q, k: similar_rows()[:2]
        job = studio_agent.start_job(
            "job-ladder-few", "Twin ladder for rolling", deps)
        art = artefacts_of(collect(job))[0]
        self.assertLess(len(art["rungs"]), 6)
        self.assertIn("not padded", art["honestNote"])

    # -- echo ---------------------------------------------------------------
    def test_echo_trail_years_disguises_weighting(self):
        rows = similar_rows() + [
            {"qid": "off-1", "exam": "JEE Main", "year": 2021,
             "session": "Jan", "subject": "chemistry",
             "chapter": "Amines", "topic": "Diazonium salts",
             "type": "mcq", "difficulty": "easy", "unscored": False},
            {"qid": "off-2", "exam": "JEE Main", "year": 2023,
             "session": "Jan", "subject": "chemistry",
             "chapter": "Amines", "topic": "Diazonium salts",
             "type": "mcq", "difficulty": "easy", "unscored": False},
        ]
        attempts = [attempt("sim-2018", False)]
        _, events, chat, _ = self.run_goal(
            "Echo trail for rolling in rotation",
            attempts=attempts, traps=TRAPS, similar=rows)
        art = artefacts_of(events)[0]
        self.assertEqual(art["kind"], "echo")
        years = [e["year"] for e in art["echoes"]]
        self.assertEqual(years, sorted(years))
        self.assertGreaterEqual(art["rejectedCount"], 2)
        self.assertTrue(all("Amines" != e["chapter"]
                            for e in art["echoes"]))
        self.assertTrue(all(e["disguise"] for e in art["echoes"]))
        marked = [e for e in art["echoes"] if e["qid"] == "sim-2018"]
        self.assertEqual(marked[0]["attemptState"], "wrong")
        self.assertTrue(art["weighting"]["years"])
        self.assertIn("not a prediction", art["weighting"]["note"])
        self.assertIn("new costume", art["patternSummary"])
        self.assertLessEqual(chat.calls, 3)  # plan + disguise + pattern

    # -- planning / budget / isolation -------------------------------------
    def test_fallback_keywords_and_registry(self):
        for goal, kind in (
                ("Why do I keep failing thermodynamics?", "autopsy"),
                ("Make me immune to my traps", "passport"),
                ("A ladder up to this rotation question", "ladder"),
                ("Was this asked before in a different costume?",
                 "echo")):
            plan = studio_agent.fallback_plan(goal)
            self.assertEqual([a["kind"] for a in plan["artefacts"]],
                             [kind], goal)
        for kind in ("autopsy", "passport", "ladder", "echo"):
            self.assertIn(kind, studio_agent.KIND_REGISTRY)
            self.assertTrue(
                studio_agent.KIND_REGISTRY[kind].description)

    def test_all_four_kinds_inside_model_budget(self):
        plan = {"title": "Rotation launch set", "artefacts": [
            {"kind": kind, "chapter": "Rotational Motion",
             "topic": "rolling"}
            for kind in ("autopsy", "passport", "ladder", "echo")]}
        chat = StubChat(plan=plan)
        deps = make_deps(chat, attempts=self.wrong_attempts(),
                         traps=TRAPS, similar=similar_rows())
        job = studio_agent.start_job(
            "job-all-four", "Rotation, everything", deps)
        arts = artefacts_of(collect(job))
        self.assertEqual([a["kind"] for a in arts],
                         ["autopsy", "passport", "ladder", "echo"])
        self.assertLessEqual(chat.calls, studio_agent.MODEL_BUDGET)

    def test_attempts_loader_is_account_isolated(self):
        seen = {}

        class FakeCon:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def execute(self, sql, params):
                seen["sql"], seen["params"] = sql, params
                return self

            def fetchall(self):
                return [
                    {"account_id": "me", "qid": "rot-01",
                     "is_correct": False, "time_spent_ms": 1000,
                     "checked_at": "2026-12-01", "chapter_id": "x",
                     "topic_id": "y"},
                    {"account_id": "someone-else", "qid": "rot-02",
                     "is_correct": False, "time_spent_ms": 1000,
                     "checked_at": "2026-12-01", "chapter_id": "x",
                     "topic_id": "y"},
                ]

        rows = studio_kinds.load_attempts(
            "me", connect=lambda: FakeCon())
        self.assertEqual([r["qid"] for r in rows], ["rot-01"])
        self.assertIn("account_id = %(account_id)s", seen["sql"])
        self.assertEqual(seen["params"]["account_id"], "me")
        self.assertIsNone(studio_kinds.load_attempts("local"))
        self.assertIsNone(studio_kinds.load_attempts(""))

    def test_real_trap_source_has_bank_join(self):
        traps = studio_kinds.all_traps()
        self.assertGreater(len(traps), 100)
        self.assertTrue(any(t["bankChapter"] for t in traps))
        self.assertTrue(all(t["text"] for t in traps))


if __name__ == "__main__":
    unittest.main()


# --- the 99 Percentile Challenge ----------------------------------------------

class ChallengeTests(unittest.TestCase):
    def setUp(self):
        studio_agent._reset_for_tests()

    def deps(self, chat=None, attempts=None, memory=None):
        from datetime import date
        chat = chat if chat is not None else StubChat()
        deps = make_deps(chat, attempts=attempts if attempts is not None
                         else [], traps=TRAPS)
        deps.today = lambda: date(2026, 12, 10)
        if memory is not None:
            backend = studio_agent.InProcessMemoryBackend({})
            deps.memory_store = studio_agent.memory_store(
                "me", backend=backend)
            deps.memory_store.write_files({"study.md": memory})
            deps.account_id = "me"
        return deps, chat

    def all_tasks(self, art):
        return [t for w in art["weeks"] for d in w["days"]
                for t in d["tasks"]]

    def test_weak_at_named_chapter_main_track(self):
        deps, chat = self.deps(attempts=[])
        job = studio_agent.start_job(
            "job-ch-1", "I am weak at thermodynamics", deps)
        art = artefacts_of(collect(job))[0]
        self.assertEqual(art["kind"], "challenge")
        self.assertEqual(art["track"], "main")
        self.assertEqual(art["examLabel"], "JEE Main 2027")
        self.assertEqual(
            [s["label"] for s in art["sessions"]],
            ["January session", "April session"])
        self.assertEqual(art["examDateExpected"], "2027-04-02")
        self.assertEqual(art["startDate"], "2026-12-10")
        self.assertEqual(art["weeks"][0]["weekOf"], "2026-12-10")
        self.assertEqual(art["weeks"][-1]["days"][-1]["date"],
                         "2027-04-02")
        self.assertEqual([w["chapter"] for w in art["weaknesses"]],
                         ["Thermodynamics"])
        self.assertIn("you told me", art["weaknesses"][0]["evidence"])
        self.assertIn("named only", art["honestNote"])
        tasks = self.all_tasks(art)
        self.assertTrue({t["type"] for t in tasks} <=
                        {"drill", "walk", "sheet", "test"})
        drills = [t for t in tasks if t["type"] == "drill"]
        self.assertTrue(all(t["qids"] for t in drills))
        self.assertTrue(all(q.startswith("thermo-")
                            for t in drills for q in t["qids"]))
        self.assertTrue(any("January session checkpoint" in t["title"]
                            for t in tasks if t["type"] == "test"))
        self.assertTrue(art["episodes"])
        refs = {e["id"] for e in art["episodes"]}
        self.assertTrue(all(t["episodeRef"] in refs
                            for t in tasks if t["type"] == "walk"))
        self.assertEqual(art["progress"]["doneTaskIds"], [])
        self.assertLessEqual(chat.calls, studio_agent.MODEL_BUDGET)
        blob = json.dumps(art).lower()
        self.assertNotIn("ambarish", blob)
        self.assertNotIn("youtube", blob)
        # No invented percentile estimate anywhere.
        self.assertIsNone(re.search(
            r"\b(?!99\b)\d{1,3}\s*(?:percentile|%ile)", blob))

    def test_attempts_and_memory_weight_the_plan_advanced(self):
        attempts = (
            [attempt(f"rot-{i:02d}", False) for i in range(1, 8)]
            + [attempt(f"rot-{i:02d}", True) for i in range(8, 11)]
            + [dict(attempt(f"thermo-{i:02d}", False),
                    chapterId="thermodynamics")
               for i in range(1, 4)]
            + [dict(attempt(f"thermo-{i:02d}", True),
                    chapterId="thermodynamics")
               for i in range(4, 7)])
        memory = ("# Study\n\n## Weaknesses\n\n"
                  "- Amines reactions keep slipping\n\n"
                  "## Patterns\n\n## What worked\n")
        deps, chat = self.deps(attempts=attempts, memory=memory)
        job = studio_agent.start_job(
            "job-ch-2",
            "Build my 99 percentile challenge for JEE Advanced",
            deps)
        art = artefacts_of(collect(job))[0]
        self.assertEqual(art["track"], "advanced")
        self.assertEqual(art["examLabel"], "JEE Advanced 2027")
        self.assertEqual(art["examDateExpected"], "2027-05-23")
        by_chapter = {w["chapter"]: w["evidence"]
                      for w in art["weaknesses"]}
        self.assertIn("7 wrong of 10 saved attempts",
                      by_chapter["Rotational Motion"])
        self.assertIn("study notes flag", by_chapter["Amines"])
        # Heaviest weakness gets the most drill days.
        drills = [t for t in self.all_tasks(art)
                  if t["type"] == "drill"]
        counts = {}
        for t in drills:
            counts[t["chapterName"]] = \
                counts.get(t["chapterName"], 0) + 1
        self.assertEqual(max(counts, key=counts.get),
                         "Rotational Motion")
        self.assertGreater(counts["Rotational Motion"],
                           counts.get("Amines", 0))
        # Memory updated: track + focus, pruned lines, no counts.
        study = deps.memory_store.read_file("study.md")["markdown"]
        self.assertIn("99 percentile challenge: JEE Advanced 2027",
                      study)
        self.assertIn("Challenge focus (Rotational Motion", study)
        self.assertNotIn("7 wrong", study)

    def test_honest_starter_when_no_evidence(self):
        deps, chat = self.deps(attempts="unavailable")
        job = studio_agent.start_job(
            "job-ch-3", "Start my 99 percentile challenge", deps,
            fields={"challenge": {"track": "main"}})
        art = artefacts_of(collect(job))[0]
        self.assertEqual(art["weaknesses"], [])
        self.assertIn("starter rotation", art["honestNote"])
        self.assertIn("not a list of your weaknesses",
                      art["honestNote"])
        self.assertTrue(art["weeks"])
        self.assertTrue(self.all_tasks(art))
        # Fields entry spends no planning call: intro line only.
        self.assertEqual(chat.calls, 1)

    def test_refresh_keeps_done_and_past_reweights_future(self):
        from datetime import date
        deps, _ = self.deps(attempts=[])
        job = studio_agent.start_job(
            "job-ch-4", "I am weak at thermodynamics", deps)
        art = artefacts_of(collect(job))[0]
        first_week = art["weeks"][0]
        done = [first_week["days"][0]["tasks"][0]["id"]]
        studio_agent._reset_for_tests()
        # Two weeks later, rotation attempts now dominate.
        attempts = [attempt(f"rot-{i:02d}", False)
                    for i in range(1, 9)]
        deps2, _ = self.deps(attempts=attempts)
        deps2.today = lambda: date(2026, 12, 24)
        past = [{"weekOf": first_week["weekOf"],
                 "focusChapters": first_week["focusChapters"],
                 "days": first_week["days"]}]
        job2 = studio_agent.start_job(
            "job-ch-5", "Refresh my 99 percentile challenge plan",
            deps2,
            fields={"challenge": {
                "track": "main", "refreshOf": art["id"],
                "startDate": art["startDate"],
                "doneTaskIds": done, "pastWeeks": past}})
        art2 = artefacts_of(collect(job2))[0]
        self.assertEqual(art2["refreshOf"], art["id"])
        self.assertEqual(art2["startDate"], "2026-12-10")
        self.assertEqual(art2["progress"]["doneTaskIds"], done)
        self.assertEqual(art2["weeks"][0]["weekOf"], "2026-12-10")
        future_days = [d for w in art2["weeks"] for d in w["days"]
                       if d["date"] >= "2026-12-24"]
        self.assertTrue(future_days)
        self.assertEqual(future_days[0]["date"], "2026-12-24")
        self.assertIn("Rotational Motion",
                      [w["chapter"] for w in art2["weaknesses"]])
        future_drills = [t for d in future_days for t in d["tasks"]
                         if t["type"] == "drill"]
        self.assertTrue(any(t["chapterName"] == "Rotational Motion"
                            for t in future_drills))

    def test_fallback_keywords_and_registry(self):
        for goal, track in (
                ("99 percentile challenge please", "main"),
                ("I am weak at rotation, make a plan", "main"),
                ("challenge for JEE Advanced", "advanced")):
            plan = studio_agent.fallback_plan(goal)
            self.assertEqual(plan["artefacts"][0]["kind"],
                             "challenge", goal)
            self.assertEqual(plan["artefacts"][0]["track"], track)
        self.assertIn("challenge", studio_agent.KIND_REGISTRY)
        self.assertTrue(
            studio_agent.KIND_REGISTRY["challenge"].description)

    def test_model_intro_percentile_estimate_is_dropped(self):
        class ShamingChat(StubChat):
            def __call__(self, messages, temperature=0.0):
                if "99 percentile challenge plan" in \
                        messages[0]["content"]:
                    self.calls += 1
                    return json.dumps(
                        {"line": "You are at 62 percentile now."})
                return super().__call__(messages, temperature)
        deps, _ = self.deps(chat=ShamingChat(), attempts=[])
        job = studio_agent.start_job(
            "job-ch-6", "I am weak at thermodynamics", deps)
        art = artefacts_of(collect(job))[0]
        self.assertNotIn("62", art["intro"])
        self.assertIn("99 percentile challenge", art["intro"])
