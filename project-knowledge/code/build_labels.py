#!/usr/bin/env python3
"""
build_labels.py — derive Unique/Repeat PYQ labels for jeerag, OFFLINE ONLY.

Inputs (all held locally, no network):
  - Staged bank DB  : ~/workspace/spidr-pyq-import/merge/staging/data/index.db
                      table `questions`; display fields (stem_text) are
                      zlib-compressed and are decompressed here.
  - Chapter meta     : ~/workspace/spidr-pyq-import/raw/meta/*.json
                      per-question records with `isMustDo` / `rfCount`.
                      JOIN KEY: meta record `id` == DB `qid` (verified:
                      13,747 / 13,747 pool rows join; exam agrees on all).
                      NOTE: `rfCount` is null in ALL 20,549 held meta records,
                      so it carries no signal and is not used.
  - Syllabus analysis: ~/workspace/spidr-pyq-import/raw/syllabus_analysis.json
                      per-chapter analysis.repeatedIdeas[] {idea, times, years}
                      (618 entries, 85 chapters, SpidR's own chapter taxonomy).

Method (deterministic; no randomness anywhere):
  Pool: exam in (jee-main, jee-advanced), year 2019..2026  -> 13,747 questions.
  A Main-only run of the identical pipeline (12,983) is computed for comparison.
  1. Primary grouping: (subject, chapter, topic) — the bank's own taxonomy
     (511 groups in the Main+Advanced pool).
  2. Within each group, questions are split into concept clusters by stem-text
     similarity:
       - Normalise stem: lowercase, strip LaTeX commands, drop digits and
         punctuation (so the same problem with different numbers stays
         together), tokenise to words of length >= 2, drop a fixed English
         stopword list.
       - TF-IDF vectors: sublinear tf (1 + ln tf), idf = ln((N+1)/(df+1)) + 1
         computed over the whole pool, L2-normalised.
       - Greedy leader clustering against the running cluster centroid:
         questions are visited in (year, qid) order; a question joins the
         existing cluster whose centroid has the highest cosine similarity
         to it if that similarity >= THRESHOLD (0.30), otherwise it starts a
         new cluster. Centroid = sum of member vectors (cosine taken against
         its normalised form).
  3. Representative ("derived_unique") per cluster, deterministic:
       a. isMustDo-flagged members (from the meta join) are preferred;
       b. among the preferred set (or all members if none is flagged), the
          most "central" member wins — highest mean cosine similarity to the
          other members of the cluster;
       c. ties broken by earliest year, then smallest qid.
     Every other member is "derived_repeat". cluster_size = cluster size
     (the derived repeat frequency of the concept).
  4. Alternative granularity (for the STUDY.md comparison): clusters = the
     pure (subject, chapter, topic) groups with NO text-similarity splitting.
  5. repeatedIdeas linkage (validation only, never forces membership):
     syllabus chapters are matched to DB chapters by normalised name; for each
     repeatedIdea in a matched chapter, the idea is "linked" if >= 50% of its
     content tokens appear in the pooled stem tokens of at least one derived
     cluster in that chapter.

Output:
  labels.json in this folder: {_meta: {...}, "<qid>": {"class":
  "derived_unique"|"derived_repeat", "cluster": "<id>", "cluster_size": n}}
  for every qid in the 13,747 Main+Advanced pool, plus a stats block printed
  to stdout (used to write STUDY.md).

Run:  python3 build_labels.py
"""

import collections
import json
import math
import re
import sqlite3
import sys
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
DB_PATH = Path.home() / "workspace/spidr-pyq-import/merge/staging/data/index.db"
META_DIR = Path.home() / "workspace/spidr-pyq-import/raw/meta"
SYLLABUS_PATH = Path.home() / "workspace/spidr-pyq-import/raw/syllabus_analysis.json"
OUT_PATH = HERE / "labels.json"

THRESHOLD = 0.30  # cosine vs cluster centroid; see STUDY.md sensitivity table
YEAR_MIN, YEAR_MAX = 2019, 2026

STOP = set(
    "the a an of to in is are was were be been being for on at by with as from "
    "or and not no it its this that these those which who whom what when where "
    "how why can could should would may might must shall will do does did have "
    "has had having if then than so such into about between through during "
    "before after above below under over out up down off again further once "
    "only own same too very just also".split()
)


# --------------------------------------------------------------------------
# Loading
# --------------------------------------------------------------------------

def decompress(blob):
    if isinstance(blob, (bytes, bytearray)):
        try:
            return zlib.decompress(bytes(blob)).decode("utf-8", "replace")
        except zlib.error:
            return bytes(blob).decode("utf-8", "replace")
    return str(blob)


def load_pool():
    con = sqlite3.connect(DB_PATH)
    rows = con.execute(
        "SELECT qid, exam, year, subject, chapter, topic, chapter_id, topic_id,"
        " stem_text FROM questions WHERE year BETWEEN ? AND ?"
        " AND exam IN ('jee-main','jee-advanced')",
        (YEAR_MIN, YEAR_MAX),
    ).fetchall()
    con.close()
    pool = []
    for qid, exam, year, subj, chap, topic, chap_id, topic_id, blob in rows:
        pool.append(
            dict(qid=qid, exam=exam, year=year, subject=subj, chapter=chap,
                 topic=topic, chapter_id=chap_id, topic_id=topic_id,
                 stem=decompress(blob))
        )
    pool.sort(key=lambda d: d["qid"])  # deterministic base order
    return pool


def load_meta():
    """Return {qid: record} from the raw chapter-meta files (join key: id)."""
    meta = {}
    for path in sorted(META_DIR.glob("*.json")):
        with open(path) as fh:
            data = json.load(fh)
        for rec in data.get("questions", []):
            meta[rec["id"]] = rec
    return meta


# --------------------------------------------------------------------------
# Text similarity
# --------------------------------------------------------------------------

def tokens(text):
    t = text.lower()
    t = re.sub(r"\\[a-zA-Z]+", " ", t)        # LaTeX commands
    t = re.sub(r"[^a-z]+", " ", t)            # digits + punctuation dropped
    return [w for w in t.split() if len(w) >= 2 and w not in STOP]


def build_vectors(pool):
    df = collections.Counter()
    toks = []
    for d in pool:
        tk = tokens(d["stem"])
        toks.append(tk)
        for w in set(tk):
            df[w] += 1
    n = len(pool)
    idf = {w: math.log((n + 1) / (c + 1)) + 1.0 for w, c in df.items()}
    for d, tk in zip(pool, toks):
        counts = collections.Counter(tk)
        vec = {w: (1.0 + math.log(c)) * idf[w] for w, c in counts.items()}
        norm = math.sqrt(sum(x * x for x in vec.values())) or 1.0
        d["vec"] = {w: x / norm for w, x in vec.items()}
        d["toks"] = tk


def cosine(a, b):
    if len(a) > len(b):
        a, b = b, a
    return sum(x * b.get(w, 0.0) for w, x in a.items())


# --------------------------------------------------------------------------
# Clustering
# --------------------------------------------------------------------------

def cluster_pool(pool):
    """Greedy leader clustering within (subject, chapter, topic) groups.

    Returns list of clusters: each a list of pool-row dicts.
    """
    groups = collections.defaultdict(list)
    for d in pool:
        groups[(d["subject"], d["chapter"], d["topic"])].append(d)
    clusters = []
    for key in sorted(groups):
        members = sorted(groups[key], key=lambda d: (d["year"], d["qid"]))
        centroids = []  # (sum_vec dict, [member, ...])
        for d in members:
            best_i, best_sim = -1, -1.0
            for i, (cvec, _) in enumerate(centroids):
                norm = math.sqrt(sum(x * x for x in cvec.values())) or 1.0
                sim = cosine(d["vec"], cvec) / norm
                if sim > best_sim:
                    best_sim, best_i = sim, i
            if best_i >= 0 and best_sim >= THRESHOLD:
                cvec, mem = centroids[best_i]
                for w, x in d["vec"].items():
                    cvec[w] = cvec.get(w, 0.0) + x
                mem.append(d)
            else:
                centroids.append((dict(d["vec"]), [d]))
        for _, mem in centroids:
            clusters.append(mem)
    return clusters


def topic_only_clusters(pool):
    groups = collections.defaultdict(list)
    for d in pool:
        groups[(d["subject"], d["chapter"], d["topic"])].append(d)
    return [groups[k] for k in sorted(groups)]


def pick_representative(members, meta):
    flagged = [d for d in members if meta.get(d["qid"], {}).get("isMustDo")]
    candidates = flagged if flagged else members
    if len(candidates) == 1:
        return candidates[0]

    def centrality(d):
        others = [m for m in members if m is not d]
        if not others:
            return 0.0
        return sum(cosine(d["vec"], m["vec"]) for m in others) / len(others)

    return sorted(
        candidates,
        key=lambda d: (-centrality(d), d["year"], d["qid"]),
    )[0]


def summarise(clusters, pool):
    per_subject = {}
    for d in pool:
        per_subject.setdefault(d["subject"], [0, 0])
        per_subject[d["subject"]][1] += 1
    for mem in clusters:
        per_subject[mem[0]["subject"]][0] += 1
    return {
        "total": len(pool),
        "unique": len(clusters),
        "repeat": len(pool) - len(clusters),
        "per_subject": {
            s: {"unique": v[0], "repeat": v[1] - v[0], "total": v[1]}
            for s, v in sorted(per_subject.items())
        },
    }


# --------------------------------------------------------------------------
# repeatedIdeas linkage (validation only)
# --------------------------------------------------------------------------

def norm_name(name):
    """Normalise a chapter name for exact matching across the two taxonomies:
    lowercase, '&' -> 'and', punctuation stripped, light singularisation
    ('effects' -> 'effect', 'permutations' -> 'permutation'). No fuzzy
    matching: chapters that are split/merged/renamed between the syllabus
    taxonomy and the bank taxonomy stay unmatched on purpose."""
    t = name.lower().replace("&", " and ")
    t = re.sub(r"[^a-z0-9 ]+", " ", t)
    words = []
    for w in t.split():
        if w.endswith("ies") and len(w) > 4:
            w = w[:-3] + "y"
        elif w.endswith("s") and len(w) > 3:
            w = w[:-1]
        words.append(w)
    return " ".join(words)


def repeated_ideas_linkage(pool, clusters):
    with open(SYLLABUS_PATH) as fh:
        syllabus = json.load(fh)
    # DB chapters by (subject, normalised name)
    db_chapters = {}
    for d in pool:
        db_chapters.setdefault((d["subject"], norm_name(d["chapter"])), d["chapter"])
    # cluster stem-token pools by (subject, chapter display name)
    cluster_tokens = collections.defaultdict(list)
    for mem in clusters:
        key = (mem[0]["subject"], mem[0]["chapter"])
        toks = set()
        for d in mem:
            toks.update(d["toks"])
        cluster_tokens[key].append(toks)

    chapters_total = chapters_matched = 0
    ideas_total = ideas_linked = 0
    unmatched = []
    for subject, chapters in syllabus.items():
        subj = subject.lower()
        for ch in chapters:
            chapters_total += 1
            ideas = ch.get("analysis", {}).get("repeatedIdeas", []) or []
            db_name = db_chapters.get((subj, norm_name(ch["name"])))
            if db_name is None:
                unmatched.append(f"{subject}: {ch['name']}")
                continue
            chapters_matched += 1
            pools = cluster_tokens.get((subj, db_name), [])
            for entry in ideas:
                ideas_total += 1
                idea_toks = {
                    w for w in tokens(entry["idea"]) if len(w) >= 3
                }
                if not idea_toks:
                    continue
                for toks in pools:
                    if len(idea_toks & toks) / len(idea_toks) >= 0.5:
                        ideas_linked += 1
                        break
    return {
        "syllabus_chapters": chapters_total,
        "chapters_matched_to_db": chapters_matched,
        "unmatched_chapters": unmatched,
        "ideas_in_matched_chapters": ideas_total,
        "ideas_linked_to_a_cluster": ideas_linked,
        "linkage_rate": round(ideas_linked / ideas_total, 4) if ideas_total else None,
    }


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def main():
    pool = load_pool()
    meta = load_meta()
    build_vectors(pool)

    joined = sum(1 for d in pool if d["qid"] in meta)
    mustdo_in_pool = sum(
        1 for d in pool if meta.get(d["qid"], {}).get("isMustDo")
    )
    rfcount_nonnull = sum(
        1 for rec in meta.values() if rec.get("rfCount") is not None
    )

    # ---- Main + Advanced pool: the shippable labels ----------------------
    clusters = cluster_pool(pool)
    # Deterministic cluster ids ordered by taxonomy then representative.
    decorated = []
    for mem in clusters:
        rep = pick_representative(mem, meta)
        decorated.append((mem, rep))
    decorated.sort(
        key=lambda mr: (mr[0][0]["subject"], mr[0][0]["chapter"],
                        mr[0][0]["topic"], mr[1]["year"], mr[1]["qid"])
    )
    labels = {}
    clusters_with_mustdo = 0
    mustdo_reps = 0
    for i, (mem, rep) in enumerate(decorated, start=1):
        cid = f"CL-{i:05d}"
        if any(meta.get(d["qid"], {}).get("isMustDo") for d in mem):
            clusters_with_mustdo += 1
        if meta.get(rep["qid"], {}).get("isMustDo"):
            mustdo_reps += 1
        for d in mem:
            labels[d["qid"]] = {
                "class": "derived_unique" if d is rep else "derived_repeat",
                "cluster": cid,
                "cluster_size": len(mem),
            }
    main_summary = summarise(clusters, pool)

    # ---- Main-only subset, identical pipeline ----------------------------
    main_pool = [d for d in pool if d["exam"] == "jee-main"]
    main_clusters = cluster_pool(main_pool)
    main_only_summary = summarise(main_clusters, main_pool)

    # ---- Alternative granularity: pure topic groups, no splitting --------
    topic_clusters = topic_only_clusters(pool)
    topic_summary = summarise(topic_clusters, pool)
    topic_clusters_main = topic_only_clusters(main_pool)
    topic_summary_main = summarise(topic_clusters_main, main_pool)

    # ---- Threshold sensitivity (Main+Advanced pool) ----------------------
    global THRESHOLD
    sensitivity = {}
    base = THRESHOLD
    for th in (0.25, 0.30, 0.35, 0.40, 0.50):
        THRESHOLD = th
        sensitivity[str(th)] = len(cluster_pool(pool))
    THRESHOLD = base

    linkage = repeated_ideas_linkage(pool, clusters)

    out = {
        "_meta": {
            "method": (
                "Group by (subject, chapter, topic); within a group, greedy "
                "leader clustering of TF-IDF stem vectors (LaTeX stripped, "
                "digits dropped, stopwords removed) against running cluster "
                f"centroids at cosine >= {base}; one representative per "
                "cluster = derived_unique (prefer isMustDo, then most "
                "central stem, then earliest year, then smallest qid); all "
                "other members = derived_repeat."
            ),
            "generated_from": [
                str(DB_PATH), str(META_DIR) + "/*.json", str(SYLLABUS_PATH),
            ],
            "pool": {
                "exam": ["jee-main", "jee-advanced"],
                "years": [YEAR_MIN, YEAR_MAX],
                "total": len(pool),
            },
            "threshold": base,
            "counts": main_summary,
            "meta_join": {
                "key": "meta record id == DB qid",
                "pool_rows_joined": joined,
                "pool_rows_total": len(pool),
                "isMustDo_in_pool": mustdo_in_pool,
                "rfCount_nonnull_in_all_meta": rfcount_nonnull,
            },
        }
    }
    out.update(labels)
    with open(OUT_PATH, "w") as fh:
        json.dump(out, fh, indent=1, sort_keys=True)

    stats = {
        "main_plus_advanced_textsplit": main_summary,
        "main_only_textsplit": main_only_summary,
        "main_plus_advanced_topic_only": topic_summary,
        "main_only_topic_only": topic_summary_main,
        "threshold_sensitivity_unique_counts": sensitivity,
        "meta_join_coverage": f"{joined}/{len(pool)}",
        "isMustDo_in_pool": mustdo_in_pool,
        "clusters_containing_isMustDo_member": clusters_with_mustdo,
        "representatives_that_are_isMustDo": mustdo_reps,
        "repeatedIdeas_linkage": linkage,
        "labels_written": len(labels),
    }
    print(json.dumps(stats, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
