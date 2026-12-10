"""Round 3 check: PYQ drill API over the REAL routes and the jail's real DB.

Starts the real webapp subprocess (data_dir -> repo data/, so index.db is the
rebuilt SpidR bank) and exercises /api/pyq/meta, /api/pyq/drill
(GET + POST), /api/pyq/question/<qid>, plus the two-question-paste
regression on /api/answer and /api/chat::

    python3 tests/check_pyq_drill_api.py

Bank totals are read from the DB / meta itself and cross-checked, never
pinned: the bank grows with every gap fill (19216 went stale at 21486
in the 2026-12-09 fill).
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = 8627
BASE = f"http://127.0.0.1:{PORT}"
FROZEN_BASE = "https://idsuyiisgzmotsqr.public.blob.vercel-storage.com/pyq-img/v1"


def req(method, path, body=None, timeout=120):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(
        BASE + path, data=data, method=method,
        headers={"Content-Type": "application/json"} if data else {})
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            raw = resp.read()
            try:
                return resp.status, json.loads(raw)
            except ValueError:
                return resp.status, raw
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read())
        except Exception:
            return e.code, None


Q7 = ("Q.7 One mole of a van der Waals gas expands isothermally and reversibly "
      "at temperature T from volume V1 to V2. The P-V work done by the gas is "
      "(take the van der Waals equation (P + a/V^2)(V - b) = RT). "
      "(A) RT ln((V2-b)/(V1-b)) + a(1/V2 - 1/V1) "
      "(B) RT ln((V2-b)/(V1-b)) - a(1/V1 - 1/V2) "
      "(C) RT ln(V2/V1) "
      "(D) RT ln((V2-b)/(V1-b)) + a(1/V1 - 1/V2) ")
Q8 = ("Q.8 Arrange the following compounds in decreasing order of acidity: "
      "(I) phenol (II) p-nitrophenol (III) p-cresol (IV) ethanol. "
      "(A) II > I > III > IV (B) I > II > III > IV "
      "(C) II > III > I > IV (D) IV > III > I > II  Q8-END-MARKER")
# Pad to well past the old silent [:2000] cut so Q.8 sits beyond it.
PASTE = Q7 + ("\n" + "Given: R = 8.314 J/mol K. " * 70) + "\n" + Q8


def main():
    ok = []
    with tempfile.TemporaryDirectory() as td:
        cfg = Path(td) / "config.json"
        cfg.write_text(json.dumps({"data_dir": str(ROOT / "data")}))
        env = dict(os.environ, JEEGURU_CONFIG=str(cfg), JEEGURU_PORT=str(PORT))
        env.pop("PYQ_IMAGE_BASE_URL", None)
        p = subprocess.Popen([sys.executable, "-m", "jeeguru.webapp"], cwd=str(ROOT),
                             env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(150):
                try:
                    req("GET", "/api/health", timeout=5)
                    break
                except Exception:
                    time.sleep(0.2)
            else:
                raise RuntimeError("webapp never came up")

            # --- meta: true tag counts (cross-checked, never pinned) ---
            code, m = req("GET", "/api/pyq/meta")
            assert code == 200, (code, m)
            assert m["total"] == m["scoredTotal"] + m["unscoredTotal"], m
            assert m["total"] > 19000 and m["scoredTotal"] > 0 and m["unscoredTotal"] > 0, m
            assert m["chapters"]["Electrostatics"] == m["breakdowns"]["chapter"]["Electrostatics"]
            # The gap fill added mcqm (multi-correct) questions; the set is
            # asserted as known types, not pinned, so a future type fails
            # loudly instead of silently passing.
            assert set(m["types"]) <= {"mcq", "mcqm", "integer", "numerical"}, m["types"]
            assert set(m["types"]) >= {"mcq", "integer", "numerical"}, m["types"]
            assert sum(m["rawBreakdowns"]["type"].values()) == m["total"], m["rawBreakdowns"]["type"]
            for key in ("exam", "subject", "chapter", "topic", "year", "type", "difficulty"):
                assert m["breakdowns"][key], key
            ok.append(f"meta: total={m['total']} Electrostatics={m['chapters']['Electrostatics']} types={m['types']} "
                      f"rawTypes={m['rawBreakdowns']['type']} unscored={m['unscoredTotal']}")

            # --- chapter drill: complete, ordered, tag-exact ---
            code, d = req("GET", "/api/pyq/drill?mode=chapter&chapter=Electrostatics")
            assert code == 200, (code, d)
            assert d["total"] == m["chapters"]["Electrostatics"] and len(d["qids"]) == d["total"] and len(d["questions"]) == d["total"], d["total"]
            assert len(set(d["qids"])) == d["total"]
            assert all(q["chapter"] == "Electrostatics" for q in d["questions"])
            assert not any(q["chapter"] == "Electromagnetic Waves" for q in d["questions"])
            keys = [(q["year"], q["paper"] or 0, q["paperKey"], q["number"]) for q in d["questions"]]
            # Mirror the SQL ORDER BY: SQLite sorts NULL numbers first.
            assert keys == sorted(keys, key=lambda k: (k[0], k[1], k[2], k[3] is not None, k[3] or 0)), "chapter drill not in year/paper/number order"
            code, d2 = req("POST", "/api/pyq/drill", {"mode": "chapter", "chapter": "Electrostatics"})
            assert code == 200 and d2["qids"] == d["qids"], "POST/GET or repeat order differs"
            ok.append(f"chapter drill: Electrostatics {d['total']} qids, stable order, 0 off-chapter (GET == POST)")

            # --- Mixed default ---
            code, mx = req("GET", "/api/pyq/drill")
            assert code == 200 and mx["mode"] == "mixed", mx.get("mode")
            qs = mx["questions"]
            years = {q["year"] for q in qs}
            assert min(years) >= 2022 and max(years) <= 2026, years
            assert {q["exam"] for q in qs} == {"jee-main", "jee-advanced"}
            rank = {"medium": 0, "easy": 1, "hard": 2}
            ranks = [rank.get(q["difficulty"] or "", 3) for q in qs]
            assert ranks == sorted(ranks) and ranks[0] == 0, "mixed is not medium-first"
            assert mx["total"] == len(mx["qids"]) == len(qs)
            assert not any(q["unscored"] for q in qs)
            ok.append(f"mixed default: {mx['total']} qids, years {min(years)}-{max(years)}, "
                      f"Main+Advanced, medium-first")

            # --- gap record handling ---
            code, g = req("GET", "/api/pyq/drill?mode=exam&exam=jee-advanced&years=1978")
            assert code == 200 and "EkSUDJUk8rGHtxFo" not in g["qids"], "gap record leaked into scored set"
            code, g2 = req("POST", "/api/pyq/drill", {"mode": "exam", "exam": "jee-advanced",
                                                       "years": [1978], "includeGapRecords": True})
            assert code == 200 and "EkSUDJUk8rGHtxFo" in g2["qids"]
            rec = next(q for q in g2["questions"] if q["qid"] == "EkSUDJUk8rGHtxFo")
            assert rec["unscored"] is True and rec["gapFlags"] == ["no_option_text", "no_correct_option"], rec
            ok.append(f"gap record: excluded by default ({g['total']}), included unscored on request ({g2['total']})")

            # --- free-text key record: never in a scored queue, unscored on request ---
            code, t1 = req("GET", "/api/pyq/drill?mode=chapter&chapter=Some+Basic+Concepts+of+Chemistry")
            assert code == 200 and "l7emb598" not in t1["qids"], "text-key record leaked into scored set"
            code, t2 = req("POST", "/api/pyq/drill", {"mode": "chapter",
                           "chapter": "Some Basic Concepts of Chemistry", "includeGapRecords": True})
            assert code == 200 and "l7emb598" in t2["qids"]
            trec = next(q for q in t2["questions"] if q["qid"] == "l7emb598")
            assert trec["unscored"] is True, trec
            code, tq = req("GET", "/api/pyq/question/l7emb598")
            assert code == 200 and tq["unscored"] is True, tq.get("unscored")
            ok.append("text-key record l7emb598: excluded from scored drill, unscored on request and in payload")

            # --- question payload: m6w9o8s1 (worked solution, stem HTML intact) ---
            code, q = req("GET", "/api/pyq/question/m6w9o8s1")
            assert code == 200, (code, q)
            for f in ("qid", "exam", "sourceExam", "paperKey", "paperTitle", "year", "date", "shift",
                      "session", "paper", "number", "subject", "chapter", "chapterId", "topic",
                      "topicId", "type", "difficulty", "marks", "negMarks", "stemHtml", "stemText",
                      "options", "correct", "answer", "answerSpec", "solutionHtml", "imageRefs",
                      "gapFlags", "marking", "imageUrls"):
                assert f in q, f"missing contract field {f}"
            assert q["solutionHtml"].strip() and q["solutionText"].strip(), "no worked solution"
            assert "<" in q["stemHtml"], "stem HTML was flattened"
            assert q["correct"] == ["B"] and q["type"] == "mcq"
            assert q["marking"]["full"] == q["marks"] and q["marking"]["sources"]["full"] == "record.marks"
            assert len(q["imageUrls"]) == len(q["imageRefs"])
            ok.append(f"m6w9o8s1: solutionHtml {len(q['solutionHtml'])} B, solutionText "
                      f"{len(q['solutionText'])} B, stem HTML intact, imageRefs={q['imageRefs']}")

            # --- resolved image URL on the frozen base (record that has refs) ---
            code, qi = req("GET", "/api/pyq/question/kehmuOXmvgF5gUxE")
            assert code == 200 and qi["imageRefs"] == ["img/85a7a368a26abce8c49d.webp"], qi.get("imageRefs")
            assert qi["imageUrls"] == [FROZEN_BASE + "/img/85a7a368a26abce8c49d.webp"], qi["imageUrls"]
            ok.append(f"image refs: kehmuOXmvgF5gUxE -> {qi['imageUrls'][0]}")

            # --- BONUS anchor ---
            code, b = req("GET", "/api/pyq/question/m6srn3o2")
            assert code == 200 and b["answer"] == "BONUS" and b["unscored"] is True, b.get("answer")
            ok.append("m6srn3o2: answer BONUS, unscored")

            # --- marking from record, every bank type resolves ---
            code, u = req("GET", "/api/pyq/question/m6w9o8s1")
            assert code == 200 and u["marking"]["full"] == 4 and u["marking"]["negative"] == -1, u["marking"]
            for t in ("mcq", "integer", "numerical"):
                code, td_ = req("POST", "/api/pyq/drill", {"mode": "exam", "type": t})
                assert code == 200 and td_["total"] > 0, t
                code, one = req("GET", "/api/pyq/question/" + urllib.parse.quote(td_["qids"][0]))
                assert code == 200 and one["type"] == t and "answerSpec" in one and "correct" in one, t
            code, nf = req("GET", "/api/pyq/question/does-not-exist")
            assert code == 404, code
            ok.append("marking: m6w9o8s1 +4/-1 from record; mcq/integer/numerical payloads resolve; unknown qid 404")

            # --- papers catalogue + facets + light-row dates (browse rebuild) ---
            papers = m["papers"]
            assert len(papers) >= 250, len(papers)
            assert sum(p["count"] for p in papers) == m["scoredTotal"], \
                "paper counts must sum to the scored total"
            assert [p["year"] for p in papers] == sorted(
                (p["year"] for p in papers), reverse=True), "papers not year-desc"
            jan28 = next(p for p in papers if p["paperKey"] ==
                         "jee-main-2025-online-28th-january-morning-shift")
            assert jan28["paperTitle"] == \
                "JEE Main 2025 (Online) 28th January Morning Shift", jan28
            assert jan28["exam"] == "jee-main" and jan28["year"] == 2025
            assert jan28["date"].startswith("2025-01-28"), jan28
            code, pd = req("GET", "/api/pyq/drill?mode=paper&paperKey="
                           "jee-main-2025-online-28th-january-morning-shift")
            assert code == 200 and pd["total"] == jan28["count"], (code, pd.get("total"))
            assert all(q["date"] and q["date"].startswith("2025-01-28")
                       for q in pd["questions"]), "paper rows must carry the exam date"
            assert all(q["paperTitle"] == jan28["paperTitle"] for q in pd["questions"])
            code, fd = req("GET", "/api/pyq/drill?mode=exam&exam=jee-main&years=2025"
                           "&facets=1&limit=1")
            assert code == 200 and fd["total"] == 1, (code, fd.get("total"))
            facets = fd["facets"]
            assert facets["exam"] == {"jee-main": fd["available"]}, facets["exam"]
            for field in ("subject", "chapter", "topic", "year", "type", "difficulty"):
                assert sum(facets[field].values()) == fd["available"], field
            code, cd = req("GET", "/api/pyq/drill?mode=exam&subject=physics&years=2023"
                           "&exam=jee-advanced&difficulty=hard&facets=1&limit=1")
            assert code == 200 and cd["available"] > 0, (code, cd)
            assert sum(cd["facets"]["difficulty"].values()) == cd["available"]
            assert set(cd["facets"]["difficulty"]) == {"hard"}, cd["facets"]["difficulty"]
            ok.append(f"papers/facets: {len(papers)} papers sum to scoredTotal; "
                      f"Jan-28 paper serves {pd['total']} dated rows; "
                      f"Main-2025 facets reconcile at {fd['available']}; "
                      f"Physics+2023+Adv+hard = {cd['available']}")

            # --- two-question paste regression (Q.8 must not be cut) ---
            assert len(PASTE) > 2000 and PASTE.index("Q.8") > 2000
            code, a = req("POST", "/api/answer", {"question": PASTE, "mode": "quick"}, timeout=300)
            assert code != 413, a
            if isinstance(a, dict) and "question" in a:
                assert a["question"] == PASTE and "Q8-END-MARKER" in a["question"], "Q.8 truncated"
            code, big = req("POST", "/api/answer", {"question": "x" * 20001})
            assert code == 413 and "too long" in big["error"], (code, big)
            code, big2 = req("POST", "/api/chat", {"question": "x" * 20001})
            assert code == 413 and "too long" in big2["error"], (code, big2)
            ok.append(f"paste regression: {len(PASTE)}-char Q.7+Q.8 paste accepted whole "
                      f"(answer status {code if False else 'non-413'}); >20000 chars -> visible 413")
        finally:
            p.terminate()
            p.wait(timeout=10)
    for line in ok:
        print("PASS", line)
    print(f"check_pyq_drill_api: ALL {len(ok)} GROUPS PASS")


if __name__ == "__main__":
    main()
