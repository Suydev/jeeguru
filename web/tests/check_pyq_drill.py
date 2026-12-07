#!/usr/bin/env python3
"""PYQ Drill Round 4 gate: scorer, attempts, timer/session and retry state."""
import subprocess
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
TESTS = [
    WEB / "tests" / "pyq_drill_test.ts",
    WEB / "tests" / "pyq_drill_state_test.ts",
]


def main() -> int:
    ok = True
    for test in TESTS:
        proc = subprocess.run(
            ["node", "--no-warnings", str(test)],
            cwd=str(WEB.parent), capture_output=True, text=True, timeout=120,
        )
        sys.stdout.write(proc.stdout)
        if proc.stderr.strip():
            sys.stdout.write(proc.stderr)
        ok = ok and proc.returncode == 0

    dist = WEB / "dist" / "assets"
    if dist.exists():
        markers = ("fixture count is 12", "timer pause/resume excludes paused time")
        leaked = any(
            any(marker in path.read_text(errors="ignore") for marker in markers)
            for path in dist.glob("*.js")
        )
        print(f"{'FAIL' if leaked else 'PASS'}  test files not in app bundle")
        ok = ok and not leaked
    print("CHECK:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
