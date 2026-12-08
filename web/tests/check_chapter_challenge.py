#!/usr/bin/env python3
"""Chapter Challenge gate: the chapter queue served by the bank equals the
meta count for Electromagnetic Induction (Main + Advanced together), the
client rules test passes, and the dialog/screen wiring is present."""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
PORT = 8637
BASE = f"http://127.0.0.1:{PORT}"
CHAPTER_ID = "electromagnetic-induction"
ok = True


def report(name, cond, detail=""):
    global ok
    print(f"{'PASS' if cond else 'FAIL'}  {name}{(' - ' + detail) if detail else ''}")
    ok = ok and bool(cond)


def get(path):
    with urllib.request.urlopen(BASE + path, timeout=120) as response:
        return json.loads(response.read())


# --- client rules (node) -------------------------------------------------
test = WEB / "tests" / "chapter_challenge_test.ts"
proc = subprocess.run(["node", "--no-warnings", str(test)], cwd=str(ROOT),
                      capture_output=True, text=True, timeout=120)
sys.stdout.write(proc.stdout + proc.stderr)
report("client rules (timing/states/scoring/resume/accounts)", proc.returncode == 0)

# --- source wiring ---------------------------------------------------------
screen_path = WEB / "src/components/daily/ChapterChallengeScreen.tsx"
screen = screen_path.read_text() if screen_path.exists() else ""
report("exam-hall screen present", screen != "")
report("screen renders the five NTA palette states",
       all(s in screen for s in ("answered-marked", "not-answered", "not-visited",
                                 "data-palette-state", "NTA_STATE_LABELS")))
report("screen has the one overall countdown", 'data-testid="chapter-timer"' in screen)
report("palette is grouped by paper, like the drill palette",
       "paletteGroups" in screen and "data-palette-group" in screen
       and "paperTitle" in screen)
report("screen persists on every mutation (resume guarantee)",
       "saveChapterSitting" in screen and "recordAttempt" in screen)
dialog = (WEB / "src/components/daily/DailyChallengeDialog.tsx").read_text()
report("dialog offers chapter mode and resume",
       all(s in dialog for s in ("ChapterChallengeScreen", "chapter-resume-banner",
                                 "fetchChapterDrill", "startChapterSitting",
                                 "activeSitting")))
report("dialog refuses a partial chapter sitting",
       "refusing a partial sitting" in dialog)
app = (WEB / "src/App.tsx").read_text()
report("shell scopes chapter sittings per account",
       "configureChapterChallengeAccount(accountId)" in app)
lib = (WEB / "src/lib/chapterChallenge.ts").read_text()
report("storage is per-account under the v1 prefix",
       "jeerag:chapter-challenge:v1:" in lib and "configureChapterChallengeAccount" in lib)
report("timing rule is 3 minutes per question", "PER_QUESTION_MS = 3 * 60 * 1000" in lib)

# --- live bank: EMI complete set ------------------------------------------
if not (ROOT / "data/index.db").exists():
    report("data/index.db present", False, "run the bank build first")
    print("CHECK:", "FAIL")
    sys.exit(1)

with tempfile.TemporaryDirectory() as temp:
    config = Path(temp) / "chapter-config.json"
    config.write_text(json.dumps({"data_dir": str(ROOT / "data")}))
    env = dict(os.environ, JEERAG_CONFIG=str(config), JEERAG_PORT=str(PORT))
    process = subprocess.Popen(
        [sys.executable, "-m", "jeerag.webapp"], cwd=ROOT, env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(150):
            try:
                get("/api/health")
                break
            except Exception:
                time.sleep(0.2)
        else:
            raise RuntimeError("webapp did not start")
        meta = get("/api/pyq/meta")
        chapter = next((c for c in meta.get("chapterDetails", [])
                        if c.get("id") == CHAPTER_ID), None)
        report("EMI present in meta chapter details", chapter is not None)
        if chapter:
            params = urllib.parse.urlencode({
                "mode": "chapter", "chapterId": chapter["id"],
                "subject": chapter["subject"],
            })
            queue = get(f"/api/pyq/drill?{params}")
            qids = queue.get("qids", [])
            report("served EMI queue equals the meta count (complete set)",
                   len(qids) == chapter["count"] == queue.get("total"),
                   f"{len(qids)} served vs {chapter['count']} in meta")
            report("EMI qids are unique", len(set(qids)) == len(qids))
            sample = get(f"/api/pyq/question/{urllib.parse.quote(qids[0])}")
            exams = set()
            for qid in qids[:: max(1, len(qids) // 24)]:
                item = get(f"/api/pyq/question/{urllib.parse.quote(qid)}")
                if item.get("exam"):
                    exams.add(item["exam"])
            report("EMI set mixes JEE Main and JEE Advanced",
                   exams == {"jee-main", "jee-advanced"}, f"sampled exams: {sorted(exams)}")
            report("question payload carries stem and options",
                   bool(sample.get("stemHtml") or sample.get("stemText")))
    except Exception as e:
        report("bank checks ran", False, f"{type(e).__name__}: {e}")
    finally:
        process.terminate()
        try:
            process.wait(timeout=10)
        except Exception:
            process.kill()

print("CHECK:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
