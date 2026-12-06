#!/usr/bin/env python3
"""Audit the jee-pyq-studio question bank (data files only, parsed as inert JSON)."""
import json, os, random, re, sys
from collections import Counter, defaultdict

DATA = os.path.expanduser("~/workspace/jeerag-pyq-db/studio/app/public/data")
PAPERS = os.path.join(DATA, "papers")

def has_answer(q):
    if q.get("correct"):
        return True
    if q.get("answer") not in (None, "", []):
        return True
    if q.get("answerSpec"):
        return True
    return False

PLACEHOLDER_SOL = re.compile(r"^\s*(solve it\.?|na|n/a|-|solution\s*)?\s*$", re.I)
ARTIFACT = re.compile(r"\\,\s*_?\{|-\{\}|_\{\}|\\mathrm\{[A-Za-z]\}\s*\^|\\frac\{\}\{|�")

rows = []
n_files = 0
for fn in sorted(os.listdir(PAPERS)):
    if not fn.endswith(".json"):
        continue
    n_files += 1
    with open(os.path.join(PAPERS, fn)) as f:
        d = json.load(f)
    for qid, q in d.items():
        q["_paperfile"] = fn
        rows.append(q)

print(f"paper files: {n_files}")
print(f"total questions: {len(rows)}")

def examgroup(q):
    se = (q.get("sourceExam") or q.get("exam") or "?").lower()
    if "advanced" in se or "iit" in se:
        return "JEE Advanced (incl IIT-JEE)"
    if "aieee" in se:
        return "AIEEE"
    return "JEE Main"

by = Counter()
years = defaultdict(Counter)
for q in rows:
    g = examgroup(q)
    subj = (q.get("subject") or "?").lower()
    by[(g, subj)] += 1
    years[g][q.get("year")] += 1

print("\n== counts by exam x subject ==")
for g in ["JEE Main", "AIEEE", "JEE Advanced (incl IIT-JEE)"]:
    tot = 0
    parts = []
    for s in ["physics", "chemistry", "mathematics"]:
        c = by.get((g, s), 0)
        tot += c
        parts.append(f"{s}={c}")
    other = sum(c for (gg, s), c in by.items() if gg == g and s not in ("physics", "chemistry", "mathematics"))
    print(f"{g}: total={tot}  " + "  ".join(parts) + (f"  other={other}" if other else ""))

print("\n== year ranges ==")
for g, yc in years.items():
    ys = sorted(y for y in yc if isinstance(y, int))
    print(f"{g}: {ys[0]}..{ys[-1]}  years_present={len(ys)}")
    if g == "JEE Main":
        print("  Main by year:", {y: yc[y] for y in ys})
    if "Advanced" in g:
        print("  Adv by year:", {y: yc[y] for y in ys})

n = len(rows)
n_ans = sum(1 for q in rows if has_answer(q))
n_sol = sum(1 for q in rows if q.get("solution") and len(q["solution"].strip()) > 30 and not PLACEHOLDER_SOL.match(q["solution"].strip()))
n_sol_any = sum(1 for q in rows if q.get("solution") and q["solution"].strip())
n_ch = sum(1 for q in rows if q.get("chapter"))
n_topic = sum(1 for q in rows if q.get("topic"))
n_diff = sum(1 for q in rows if q.get("difficulty"))
n_img = sum(1 for q in rows if q.get("images"))
n_opts = sum(1 for q in rows if q.get("options"))
types = Counter(q.get("type") for q in rows)
print("\n== field coverage ==")
print(f"with correct answer (correct/answer/answerSpec): {n_ans} ({100*n_ans/n:.1f}%)")
print(f"with solution (>30 chars, non-placeholder): {n_sol} ({100*n_sol/n:.1f}%)  [any non-empty: {n_sol_any}]")
print(f"with chapter tag: {n_ch} ({100*n_ch/n:.1f}%)   with topic tag: {n_topic} ({100*n_topic/n:.1f}%)")
print(f"with difficulty: {n_diff} ({100*n_diff/n:.1f}%)")
print(f"with options: {n_opts} ({100*n_opts/n:.1f}%)   with image refs: {n_img} ({100*n_img/n:.1f}%)")
print("types:", dict(types))

# answers missing, broken down by exam group
miss = Counter(examgroup(q) for q in rows if not has_answer(q))
print("missing-answer by exam:", dict(miss))
miss_modern = sum(1 for q in rows if not has_answer(q) and isinstance(q.get("year"), int) and q["year"] >= 2013)
print(f"missing-answer with year>=2013: {miss_modern}")

# cleanliness signals
n_art = sum(1 for q in rows if ARTIFACT.search(q.get("content") or ""))
blank_sig = re.compile(r"\band\s*,|\bcharges?\b[^.]{0,40},\s*and\b|_{2,}")
n_blank = sum(1 for q in rows if blank_sig.search(q.get("content") or ""))
empty_math = sum(1 for q in rows if "$$" in (q.get("content") or "") or "$ $" in (q.get("content") or ""))
print("\n== cleanliness signals over content ==")
print(f"records w/ LaTeX-reconstruction artifacts (\\\\,_ / -{{}} / _{{}} patterns): {n_art} ({100*n_art/n:.2f}%)")
print(f"records matching blanked-value signature: {n_blank}")
print(f"records with empty-math markers: {empty_math}")

# head-to-head: the known-bad Q46 text from jeerag's OCR pipeline
print("\n== head-to-head: 'positive ion and a negative ion' ==")
for q in rows:
    if "positive ion and a negative ion" in (q.get("content") or ""):
        print("paper:", q.get("paperTitle"), "| subject:", q.get("subject"), "| chapter:", q.get("chapter"))
        print("content:", q["content"][:600])
        print("options:", [o.get("text", "").strip() for o in q.get("options") or []])
        print("correct:", q.get("correct"), "| answer:", q.get("answer"))
        break
else:
    print("not found verbatim")

# random sample of 10
random.seed(42)
sample = random.sample(rows, 10)
with open(os.path.expanduser("~/workspace/jeerag-pyq-db/sample10.txt"), "w") as f:
    for i, q in enumerate(sample, 1):
        f.write(f"\n===== SAMPLE {i} =====\n")
        f.write(f"paper: {q.get('paperTitle')} | {q.get('subject')} | chapter: {q.get('chapter')} | topic: {q.get('topic')} | type: {q.get('type')} | difficulty: {q.get('difficulty')}\n")
        f.write(f"content: {q.get('content')}\n")
        for o in q.get("options") or []:
            f.write(f"  opt {o.get('id')}: {o.get('text')}\n")
        f.write(f"correct: {q.get('correct')} | answer: {q.get('answer')} | answerSpec: {q.get('answerSpec')}\n")
        f.write(f"solution: {(q.get('solution') or '')[:400]}\n")
        f.write(f"images: {q.get('images')}\n")
print("\nsample written to sample10.txt")
