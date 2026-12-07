#!/usr/bin/env python3
"""Doubt Deck auto-views gate.

Covers exact chapter/test grouping, search, all sorts, metadata-less Unsorted,
and verifies DeckPanel exposes the controls. It deliberately fails on the
pristine DeckPanel even when the pure grouping module is present.
"""
import subprocess
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent


def main() -> int:
    ok = True
    views = WEB / "src" / "lib" / "deckViews.ts"
    if not views.exists():
        print("FAIL  src/lib/deckViews.ts missing")
        return 1

    proc = subprocess.run(
        ["node", "--no-warnings", str(WEB / "tests" / "deck_views_test.ts")],
        cwd=str(WEB.parent), capture_output=True, text=True, timeout=120,
    )
    sys.stdout.write(proc.stdout)
    if proc.stderr:
        sys.stdout.write(proc.stderr)
    ok = ok and proc.returncode == 0

    panel = (WEB / "src" / "components" / "deck" / "DeckPanel.tsx").read_text()
    markers = (
        "buildDeckView",
        'data-testid="deck-view-tabs"',
        'data-testid="deck-search"',
        'data-testid="deck-sort"',
        'data-testid="deck-group"',
    )
    for marker in markers:
        hit = marker in panel
        print(f"{'PASS' if hit else 'FAIL'}  DeckPanel wires {marker}")
        ok = ok and hit

    dist = WEB / "dist" / "assets"
    if dist.exists():
        leaked = any(
            "A doubt with no metadata" in path.read_text(errors="ignore")
            for path in dist.glob("*.js")
        )
        print(f"{'FAIL' if leaked else 'PASS'}  test fixtures not in app bundle")
        ok = ok and not leaked

    print("CHECK:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
