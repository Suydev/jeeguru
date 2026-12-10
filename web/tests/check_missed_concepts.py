#!/usr/bin/env python3
"""Missed Concept Cards gate (Phase 3, slices 2-4): the derivation and
study-state store rules run as node tests; the wiring is asserted —
panel mounted in the shell, sidebar entry beside Concept sheet,
per-account configure in App, and the spec's hard lines: no marks and
no test framing anywhere on the surface."""
import subprocess
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
ok = True


def report(name, cond, detail=""):
    global ok
    print(f"{'PASS' if cond else 'FAIL'}  {name}{(' - ' + detail) if detail else ''}")
    ok = ok and bool(cond)


for test_name, label in [
    ("missed_concepts_test.ts", "derivation rules (slice 1)"),
    ("missed_card_states_test.ts", "study-state store rules (slice 2)"),
]:
    proc = subprocess.run(
        ["node", "--no-warnings", str(WEB / "tests" / test_name)],
        cwd=str(WEB), capture_output=True, text=True, timeout=120,
    )
    sys.stdout.write(proc.stdout + proc.stderr)
    report(label, proc.returncode == 0)


def src(rel):
    p = WEB / rel
    return p.read_text() if p.exists() else ""


panel = src("src/components/missed/MissedConceptsPanel.tsx")
report("panel derives from attempts + sheet index (no server state)",
       "deriveMissedConcepts" in panel and "listAttempts" in panel
       and "fetchConceptSheetIndex" in panel)
report("reader reuses the concept-sheet renderer",
       "NoteCard" in panel and "NoteCard" in src("src/components/shell/ConceptSheetDialog.tsx"))
report("subject tabs are the three designed subjects",
       "MISSED_CONCEPT_SUBJECTS" in panel)
report("study states wired through the store",
       "useMissedCardStates" in panel and "setMissedCardState" in panel)
report("states store is per-account local (Notebook pattern)",
       "jeeguru:missed-concepts:v1:" in src("src/lib/missedCardStates.ts")
       and "configureMissedCardStates" in src("src/App.tsx"))
report("panel mounted in the shell",
       "MissedConceptsPanel" in src("src/components/shell/PanelsMount.tsx"))
report("sidebar entry (nav items + shell state)",
       "onOpenMissedConcepts" in src("src/components/shell/AppNavItems.tsx")
       and "onOpenMissedConcepts" in src("src/AuthenticatedApp.tsx"))
report("no marks, no test framing on the surface",
       "marks" not in panel.lower().replace("bookmarked", "").replace("bookmarks", "")
       and "Marks Lost" not in panel and "test-wise" not in panel.lower())

print("CHECK:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
