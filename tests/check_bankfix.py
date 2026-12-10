#!/usr/bin/env python3
"""Gate check for the bank data fix (3 corrupt question records).

Round brief: repair the 3 flagged records in the vendored bank SOURCE with
local evidence, or carry a documented-unfixable marker. This check queries the
3 qids through the real drill API path (``jeeguru.pyq_drill.get_question``, which
reads ``data/index.db`` exactly as the server serves it) and asserts each one
either serves non-corrupt text OR carries a ``bankfix-unfixable-*`` gapFlag.

It is written to FAIL on the pristine (pre-fix) source and PASS on the repaired
source:
  * T4IWm6qbVm6MnVRfq3V1L  — pristine stem contains the mangled ``(inkJ)``.
  * W8ClHaicnGptNkMsctoQv  — pristine record has no unfixable marker.
  * lv3vegf4               — pristine record has no unfixable marker.

Evidence verdicts (see the round report):
  * T4  FIXED  — ``$\\Delta$U(inkJ)`` -> ``$\\Delta U$ (in kJ)``; the unit was
    the only mangled token (options/correct/solution were already intact).
  * W8  UNFIXABLE — stem truncates at ``In that case $\u2223$ is :`` and three of
    four options are the bare ``$\u2223$``; the glyph that followed is absent
    from every local source (vendored bank, read-only studio collection,
    damerajee/edudev dumps, official propar answers). Guessing is forbidden.
  * lv3 UNFIXABLE — options A and B are ``\\frac{\\sqrt{\\,}}{6}m`` /
    ``\\frac{\\sqrt{\\,}}{5}m`` with EMPTY radicands; the diagram proves the
    stem/answer (D, 2 m) but not the missing radicands, and no local source
    carries them.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from jeeguru import config, pyq_bank, pyq_drill  # noqa: E402


FIXABLE = {
    # qid: (substring that must appear, substrings that must NOT appear anywhere
    #       in the served stem/options)
    "T4IWm6qbVm6MnVRfq3V1L": {
        "must_contain": "in kJ",
        "must_not_contain": ["(inkJ)"],
    },
}

UNFIXABLE = {
    "W8ClHaicnGptNkMsctoQv": "bankfix-unfixable-incomplete-stem-and-options",
    "lv3vegf4": "bankfix-unfixable-empty-radicands",
}

TARGET_QIDS = list(FIXABLE) + list(UNFIXABLE)


def _db_path() -> Path:
    return Path(config.load()["data_dir"]) / "index.db"


def _served(qid: str, db: Path) -> dict:
    """Serve one qid through the exact drill API the server uses."""
    payload = pyq_drill.get_question(qid, db)
    if payload is None:
        raise AssertionError(f"{qid}: not served by the drill API (missing from index)")
    return payload


def _served_text(payload: dict) -> str:
    parts = [str(payload.get("stemText") or ""), str(payload.get("stemHtml") or "")]
    for opt in payload.get("options") or []:
        parts.append(str(opt.get("textPlain") or opt.get("text") or ""))
    return "\n".join(parts)


def main() -> int:
    db = _db_path()
    if not db.exists():
        print(f"FAIL: index db not found at {db}")
        return 1

    failures: list[str] = []

    for qid, rule in FIXABLE.items():
        payload = _served(qid, db)
        text = _served_text(payload)
        flags = payload.get("gapFlags") or []
        for bad in rule["must_not_contain"]:
            if bad in text:
                failures.append(f"{qid}: still serves corrupt token {bad!r}")
        want = rule["must_contain"]
        if want not in text:
            failures.append(f"{qid}: expected corrected text {want!r} not served")
        # A fixable record must NOT be silently buried under an unfixable marker.
        if any(str(f).startswith("bankfix-unfixable") for f in flags):
            failures.append(f"{qid}: fixable record wrongly marked unfixable ({flags})")
        print(f"[fixable] {qid}: stem={payload.get('stemText')!r} gapFlags={flags}")

    for qid, marker in UNFIXABLE.items():
        payload = _served(qid, db)
        flags = [str(f) for f in (payload.get("gapFlags") or [])]
        if marker not in flags:
            failures.append(
                f"{qid}: documented-unfixable marker {marker!r} not served (gapFlags={flags})")
        # Unfixable records must be served unscored so the drill never grades
        # their unprovable options.
        if not payload.get("unscored"):
            failures.append(f"{qid}: unfixable record must be served unscored")
        print(f"[unfixable] {qid}: gapFlags={flags} unscored={payload.get('unscored')}")

    # The vendored SOURCE must match what is served: no residual (inkJ) in the
    # fixed record, and the markers must live in the bank files (not just the db).
    src_t4 = _source_record("T4IWm6qbVm6MnVRfq3V1L")
    if src_t4 is not None and "(inkJ)" in str(src_t4.get("content") or ""):
        failures.append("T4IWm6qbVm6MnVRfq3V1L: source content still contains '(inkJ)'")
    for qid, marker in UNFIXABLE.items():
        src = _source_record(qid)
        if src is not None and marker not in (src.get("gapFlags") or []):
            failures.append(f"{qid}: unfixable marker {marker!r} missing from bank source")

    if failures:
        print("\nBANKFIX CHECK: FAIL")
        for line in failures:
            print("  -", line)
        return 1
    print("\nBANKFIX CHECK: PASS")
    return 0


def _source_record(qid: str) -> dict | None:
    import json
    for sub in ("papers", "gapfill"):
        folder = pyq_bank.DEFAULT_BANK_DIR / sub
        if not folder.is_dir():
            continue
        for path in folder.glob("*.json"):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                continue
            items = data.values() if isinstance(data, dict) else data
            for q in items:
                if isinstance(q, dict) and q.get("id") == qid:
                    return q
    return None


if __name__ == "__main__":
    raise SystemExit(main())
