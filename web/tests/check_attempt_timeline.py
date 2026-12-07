#!/usr/bin/env python3
"""Attempt timeline gate: seeded headline truth, CSV shape, and unit safety."""
import subprocess
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent


def main() -> int:
    proc = subprocess.run(
        ["node", "--no-warnings", str(WEB / "tests" / "attempt_timeline_test.ts")],
        cwd=str(WEB.parent), capture_output=True, text=True, timeout=120,
    )
    sys.stdout.write(proc.stdout)
    sys.stdout.write(proc.stderr)
    print("CHECK:", "PASS" if proc.returncode == 0 else "FAIL")
    return proc.returncode


if __name__ == "__main__":
    raise SystemExit(main())
