#!/usr/bin/env python3
"""Assert mastery/meta counts equal complete chapter drill queue lengths."""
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
PORT = 8631
BASE = f"http://127.0.0.1:{PORT}"
TARGETS = [
    ("Functions", "mathematics"),
    ("Electrostatics", "physics"),
    # SpidR bank chapter names (the swap renamed the physics chapter).
    ("Heat and Thermodynamics", "physics"),
    ("Thermodynamics", "chemistry"),
]


def get(path):
    with urllib.request.urlopen(BASE + path, timeout=120) as response:
        return json.loads(response.read())


def main():
    passed = True

    def check(label, condition, detail=""):
        nonlocal passed
        print(f"{'PASS' if condition else 'FAIL'}  {label}{' :: ' + detail if detail else ''}")
        passed = passed and bool(condition)

    api = (WEB / "src/lib/api.ts").read_text()
    panels = (WEB / "src/components/shell/Panels.tsx").read_text()
    screen = (WEB / "src/components/drill/PyqDrillScreen.tsx").read_text()
    tile = (WEB / "src/components/drill/MasteryMap.tsx").read_text()
    check("chapter request uses drill API, chapterId and subject",
          "/api/pyq/drill?" in api and "chapterId: chapter.id" in api and "subject: chapter.subject" in api)
    check("mastery tile starts real drill", "onStartDrill(chapter)" in panels and "setQuery(chapter.name)" not in panels)
    check("fake drill-over-search path removed", "drillChapter" not in panels)
    check("tile renders meta count", "tile.bankCount.toLocaleString" in tile)
    check("header and palette use served queue length", "queue?.qids.length ?? chapter?.count ?? session?.qids.length" in screen and "All {nf.format(total)} questions" in screen)

    if not (ROOT / "data/index.db").exists():
        print("FAIL  data/index.db missing; run python -m jeeguru.pyq_bank --db data/index.db")
        return 1

    with tempfile.TemporaryDirectory() as temp:
        config = Path(temp) / "count-config.json"
        config.write_text(json.dumps({"data_dir": str(ROOT / "data")}))
        env = dict(os.environ, JEEGURU_CONFIG=str(config), JEEGURU_PORT=str(PORT))
        process = subprocess.Popen(
            [sys.executable, "-m", "jeeguru.webapp"], cwd=ROOT, env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            for _ in range(120):
                try:
                    get("/api/health")
                    break
                except Exception:
                    time.sleep(0.2)
            else:
                raise RuntimeError("webapp did not start")
            meta = get("/api/pyq/meta")
            details = {(row["name"], row["subject"]): row for row in meta["chapterDetails"]}
            for name, subject in TARGETS:
                chapter = details[(name, subject)]
                query = urllib.parse.urlencode({
                    "mode": "chapter", "chapterId": chapter["id"], "subject": subject,
                })
                drill = get("/api/pyq/drill?" + query)
                count = chapter["count"]
                check(f"{subject}/{name}", count == drill["total"] == len(drill["qids"]) == len(set(drill["qids"])),
                      f"meta={count} total={drill['total']} qids={len(drill['qids'])}")
        finally:
            process.terminate()
            process.wait(timeout=10)

    print("COUNT CHECK:", "PASS" if passed else "FAIL")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
