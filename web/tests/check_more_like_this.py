#!/usr/bin/env python3
"""Gate for the '5 more like this' bank-question queue.

The feature must be deterministic and bank-backed:
- the backend accepts excludeQid/order/limit filters and reports the true
  sibling count before the five-question cap;
- selected questions stay in the same chapter + topic + difficulty band and
  never include the source qid;
- the React app wires the custom event into the existing Practice dialog,
  rather than dispatching a dead event or adding a separate screen.
"""
from __future__ import annotations

import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"

sys.path.insert(0, str(ROOT))

from jeeguru import pyq_bank, pyq_drill  # noqa: E402

RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")


def find_source_group() -> tuple[str, str, str, str, str, int]:
    con = sqlite3.connect(pyq_bank._database_path())
    con.row_factory = sqlite3.Row
    try:
        row = con.execute(
            """
            SELECT subject, chapter, topic, difficulty, COUNT(*) AS n
            FROM questions
            WHERE COALESCE(chapter, '') <> ''
              AND COALESCE(topic, '') <> ''
              AND COALESCE(difficulty, '') <> ''
              AND COALESCE(answer_text, '') <> ''
            GROUP BY subject, chapter, topic, difficulty
            HAVING COUNT(*) >= 6
            ORDER BY n DESC, chapter, topic
            LIMIT 1
            """
        ).fetchone()
        if row is None:
            raise AssertionError("no bank group has at least six scored siblings")
        source = con.execute(
            """
            SELECT qid FROM questions
            WHERE subject = ? AND chapter = ? AND topic = ? AND difficulty = ?
              AND COALESCE(answer_text, '') <> ''
            ORDER BY year DESC, qid
            LIMIT 1
            """,
            (row["subject"], row["chapter"], row["topic"], row["difficulty"]),
        ).fetchone()
        if source is None:
            raise AssertionError("group query returned no source qid")
        return (
            str(source["qid"]),
            str(row["subject"]),
            str(row["chapter"]),
            str(row["topic"]),
            str(row["difficulty"]),
            int(row["n"]),
        )
    finally:
        con.close()


def check_backend() -> None:
    qid, subject, chapter, topic, difficulty, group_count = find_source_group()
    request = {
        "mode": "chapter",
        "subject": subject,
        "chapter": chapter,
        "topic": topic,
        "difficulty": difficulty,
        "excludeQid": qid,
        "order": "recent",
        "limit": 5,
    }
    data = pyq_drill.get_drill(request)
    questions = data.get("questions") or []
    qids = [q.get("qid") for q in questions]

    check("backend returns exactly five siblings when available", len(questions) == 5, f"got {len(questions)}")
    check("backend excludes the source qid", qid not in qids, qid)
    uncapped_request = {key: value for key, value in request.items() if key != "limit"}
    uncapped = pyq_drill.get_drill(uncapped_request)
    uncapped_count = len(uncapped.get("questions") or [])
    check("source group forces the five-question cap", uncapped_count > 5, f"uncapped={uncapped_count} raw_group={group_count}")
    check("backend reports pre-cap available count", data.get("available") == uncapped_count, f"available={data.get('available')} uncapped={uncapped_count}")
    check("backend caps visible total separately", data.get("total") == 5, f"total={data.get('total')}")
    check(
        "siblings keep same chapter/topic/difficulty",
        all(q.get("chapter") == chapter and q.get("topic") == topic and q.get("difficulty") == difficulty for q in questions),
        f"{chapter} / {topic} / {difficulty}",
    )

    years = [int(q.get("year") or 0) for q in questions]
    check("siblings are newest-first", years == sorted(years, reverse=True), str(years))

    loaded = [pyq_drill.get_question(str(candidate)) for candidate in qids]
    check("queued qids hydrate to full drill payloads", all(item and item.get("stemText") for item in loaded), ", ".join(map(str, qids)))

    no_difficulty = pyq_drill.get_drill({
        "mode": "chapter",
        "subject": subject,
        "chapter": chapter,
        "topic": topic,
        "excludeQid": qid,
        "order": "recent",
        "limit": 5,
    })
    check("difficulty can be dropped for fallback", len(no_difficulty.get("questions") or []) >= len(questions), f"fallback={len(no_difficulty.get('questions') or [])}")


def text(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def check_frontend_sources() -> None:
    more = text("web/src/lib/moreLikeThis.ts")
    # The signed-in shell moved from App.tsx to AuthenticatedApp.tsx in the
    # landing-speed split; the listener and queue state live there now.
    app = text("web/src/AuthenticatedApp.tsx")
    panels_mount = text("web/src/components/shell/PanelsMount.tsx")
    panels = text("web/src/components/shell/Panels.tsx")
    exchange = text("web/src/components/shell/Exchange.tsx")

    check("helper uses drill endpoint, not model/chat", "/api/pyq/drill?" in more and "/api/chat" not in more)
    check("helper excludes source qid", "excludeQid" in more)
    check("helper fetches full question payloads", "/api/pyq/question/" in more)
    check("App listens for more-like-this event", "addEventListener(MORE_LIKE_THIS_EVENT" in app)
    check("App opens existing Practice dialog for queue", "setPyqPracticeOpen(true)" in app and "moreLikeThisQueue" in app)
    check("PanelsMount forwards queue into PyqPracticeDialog", "moreLikeThisQueue" in panels_mount and "queue={props.moreLikeThisQueue}" in panels_mount)
    check("Practice dialog renders queued sibling questions", "5 more like this" in panels and "startQueued" in panels)
    check("search results expose more-like-this button", "<MoreLikeThisButton source={{" in panels)
    check("related PYQ cards expose more-like-this button", "<MoreLikeThisButton source={{" in exchange)


def check_built_bundle() -> None:
    assets = WEB / "dist" / "assets"
    if not assets.exists():
        check("built bundle exists", False, "web/dist/assets missing; run npm build first")
        return
    js = "\n".join(path.read_text(errors="ignore") for path in assets.glob("*.js"))
    check("bundle contains event channel", "jeeguru:more-like-this" in js)
    check("bundle contains button copy", "more like this" in js.lower())
    leaked = any("check_more_like_this" in path.read_text(errors="ignore") for path in assets.glob("*.js"))
    check("gate file not bundled", not leaked)


def main() -> int:
    check_backend()
    check_frontend_sources()
    check_built_bundle()
    ok = all(item[1] for item in RESULTS)
    print("CHECK:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
