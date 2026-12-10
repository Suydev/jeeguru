#!/usr/bin/env python3
"""Daily Challenge gate: deterministic 20-question generation from the bank,
30:00 sitting, same-day vs catch-up XP, scheduled-day streak, honest badges."""
import subprocess
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
ROOT = WEB.parent
sys.path.insert(0, str(ROOT))
ok = True


def report(name, cond, detail=""):
    global ok
    print(f"{'PASS' if cond else 'FAIL'}  {name}{(' - ' + detail) if detail else ''}")
    ok = ok and bool(cond)


try:
    from jeeguru import daily_challenge as dc
    a = dc.generate("2026-12-07")
    b = dc.generate("2026-12-07")
    c = dc.generate("2026-12-08")
    report("same date -> same 20 questions", a["qids"] == b["qids"] and len(a["qids"]) == 20,
           f"{len(a['qids'])} qids")
    report("20 distinct qids", len(set(a["qids"])) == 20)
    report("different date -> different set", a["qids"] != c["qids"])
    report("sitting length 30:00 server-side", a["durationMs"] == 30 * 60 * 1000)
    top = {t["topicId"] for t in dc.topic_frequency()[:200]}
    used = set(a["topicsUsed"])
    report("topics drawn from bank's high-frequency ranking", used and used <= top,
           f"{len(used)} topics")
    report("seed is the date", a["seed"] == dc.seed_for_date("2026-12-07"))
except Exception as e:  # pristine tree: module absent
    report("daily challenge generator importable", False, f"{type(e).__name__}: {e}")

test = WEB / "tests" / "daily_challenge_test.ts"
engine = WEB / "src" / "lib" / "dailyChallengeEngine.ts"
if not engine.exists():
    report("client engine present", False, str(engine))
else:
    proc = subprocess.run(["node", "--no-warnings", str(test)], cwd=str(ROOT),
                          capture_output=True, text=True, timeout=120)
    sys.stdout.write(proc.stdout + proc.stderr)
    report("client engine rules (clock/XP/streak/badges)", proc.returncode == 0)

view = WEB / "src" / "components" / "daily" / "DailyChallengeDialog.tsx"
src = view.read_text() if view.exists() else ""
report("view states the rules on screen",
       all(s in src for s in ("CATCH_UP_RULE", "GENERATION_RULE", "streak.rule")))
low = src.lower()
report("no leaderboard / cohort numbers",
       src != "" and not any(w in low for w in ("leaderboard", "rank among", "students today", "percentile of")))
report("scored by the existing scorer", "scoreAttempt" in src)

print("CHECK:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
