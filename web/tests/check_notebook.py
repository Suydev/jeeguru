#!/usr/bin/env python3
"""Notebook gate: the store's account scoping + toggle contract, the
derived chapter-notebook grouping (Quizrr's sorts), and the wiring —
one bookmark affordance on every surface, the Notebook panel mounted in
the shell, per-account configure in App, Doubt Deck untouched."""
import subprocess
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
ok = True


def report(name, cond, detail=""):
    global ok
    print(f"{'PASS' if cond else 'FAIL'}  {name}{(' - ' + detail) if detail else ''}")
    ok = ok and bool(cond)


test = WEB / "tests" / "notebook_test.ts"
proc = subprocess.run(["node", "--no-warnings", str(test)], cwd=str(WEB),
                      capture_output=True, text=True, timeout=120)
sys.stdout.write(proc.stdout + proc.stderr)
report("notebook store + views rules", proc.returncode == 0)


def src(rel):
    p = WEB / rel
    return p.read_text() if p.exists() else ""


report("store is per-account local envelope (Daily Challenge pattern)",
       "jeerag:notebook:v1:" in src("src/lib/notebookStore.ts")
       and "configureAccountNotebook" in src("src/App.tsx"))
report("notebook never writes Doubt Deck state",
       "deckStore" not in src("src/lib/notebookStore.ts")
       and "deckStore" not in src("src/components/notebook/NotebookPanel.tsx"))

surfaces = {
    "drill / Attempt header": "src/components/drill/PyqDrillScreen.tsx",
    "PYQ browse cards": "src/components/shell/PyqBrowse.tsx",
    "Sources passages": "src/components/shell/SourcesPanel.tsx",
    "page viewer": "src/components/shell/PageViewer.tsx",
    "missed-concept cards": "src/components/drill/ReviseConcept.tsx",
    "concept sheets": "src/components/shell/ConceptSheetDialog.tsx",
}
for name, rel in surfaces.items():
    report(f"bookmark affordance on {name}", "BookmarkButton" in src(rel))

report("Notebook panel mounted in the shell",
       "NotebookPanel" in src("src/components/shell/PanelsMount.tsx"))
report("shell entry points (TopBar + phone menu + palette)",
       "onOpenNotebook" in src("src/components/shell/TopBar.tsx")
       and "onOpenNotebook" in src("src/components/shell/PhoneMore.tsx")
       and "onOpenNotebook" in src("src/components/shell/Panels.tsx"))
report("chapter-wise grouping + Quizrr sorts in the panel",
       "buildNotebookGroups" in src("src/components/notebook/NotebookPanel.tsx")
       and "NOTEBOOK_SORTS" in src("src/lib/notebookViews.ts"))

print("CHECK:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
