#!/usr/bin/env python3
"""Export the jeeguru browser-data payload from the built index.db.

Browser-first architecture (DESIGN.md, ~/workspace/jeeguru-browser-backend):
ONLY the index lives in the browser; content is fetched as needed from
the GitHub data-site. This exporter is a build step (DESIGN §7.2) — it
runs inside index.yml after the notes/bank builds and writes, under
--out:

  idx/manifest.json                     {generation, builtFromCommit,
                                         pieces[], counts}
  idx/catalog.json                      files/sheets catalogue + bank meta
                                        (first paint)
  idx/g-<gen>/notes.db                  chunks FTS VERBATIM (incl.
                                        chunks_content — §4.2 ruling),
                                        files, diagrams, diagram_fts,
                                        semantic_model/vectors, cards
  idx/g-<gen>/bank.db                   questions_fts (FULL stem+solution —
                                        the server's ranking is bm25 over
                                        stem+solution, weights (8,2,1,1,1);
                                        stems-only fails the §8 parity
                                        gate), question_meta (slim,
                                        unscored precomputed by the
                                        server's own rule, unified tags
                                        from jeeguru/pyq_tags.py:
                                        subtopic, unique/repeat class,
                                        concept-trap, canonical
                                        chapter/topic names + type),
                                        papers, question_topics (with
                                        difficulty + unique columns)
  idx/g-<gen>/dia-index.json            notes-diagram path -> published
                                        dia/ URL (hash, bytes, format)
  text/<file-id>.<hash8>.json.gz        per notes file: chunks + pages
  bank/<subject>/<chapter>.<hash8>.json.gz   full question records
  idx/g-<gen>/bank-meta.json.gz         slim per-question drill metadata
                                        (the map drills filter/count over;
                                        bodies stay in bank/ pieces)
  sheets/<subject>/<chapter>.<hash8>.json.gz concept_sheet.build() outputs
  idx/gururank/<sha16>/<file>           OPTIONAL GuruRank pieces
                                        (model/tokenizer/ORT engine),
                                        content-addressed OUTSIDE the
                                        generation folder; only with
                                        --gururank-dir (see below)
  dia/<slug>/<name>.<hash8>.<ext>       notes diagrams, WebP-converted
                                        (PNG kept where WebP is not
                                        smaller; the choice is recorded
                                        in dia-index.json)

Parity by construction: catalogue/sheets/meta payloads are produced by
the server's own code (concept_sheet.index/build, pyq_drill.get_meta,
pyq_drill._is_unscored on raw rows, pyq_bank.row_to_question), and the
index DBs carry the server's tables verbatim. The Slice 0 gate harness
(notes 16/16, diagrams 8/8, bank 50/50, drills 107/107, WASM replay
74/74) ran against this exporter's output; the in-repo move changed
only path handling, and the built-in verify() below re-checks counts
and bm25 parity probes on every run.

Deterministic: fixed table/row order, gzip mtime=0, sorted JSON keys
for exporter-made files, so unchanged inputs produce byte-identical
pieces and hashes only move when content moved (§4.4).

Usage (from the repo root, as index.yml runs it):
  python -m jeeguru.browser_export --db data/index.db --out browser-payload
"""
import argparse
import gzip
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
from pathlib import Path


def slugify(text: str) -> str:
    import re
    s = re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")
    return s or "x"


class Slugger:
    def __init__(self):
        self.used = {}

    def get(self, base: str, key: str) -> str:
        base = slugify(base)[:80]
        if base not in self.used:
            self.used[base] = key
            return base
        if self.used[base] == key:
            return base
        h = hashlib.sha256(key.encode()).hexdigest()[:6]
        slug = f"{base}-{h}"
        self.used[slug] = key
        return slug


def gz_bytes(data: bytes) -> bytes:
    return gzip.compress(data, compresslevel=9, mtime=0)


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def convert_diagram(src_bytes: bytes, src_ext: str):
    """Return (out_bytes, out_ext). WebP lossless for raster sources;
    the PNG is kept when the WebP is not smaller (line art, §3 row 5).
    Non-PNG/JPEG sources pass through unchanged."""
    ext = src_ext.lower().lstrip(".")
    if ext not in ("png", "jpg", "jpeg"):
        return src_bytes, ext or "bin"
    import io
    from PIL import Image
    img = Image.open(io.BytesIO(src_bytes))
    buf = io.BytesIO()
    img.save(buf, "WEBP", lossless=True, method=4)
    webp = buf.getvalue()
    if ext == "png" and len(webp) >= len(src_bytes):
        return src_bytes, "png"
    return webp, "webp"



# JSON-escape damage in sheet strings (render audit 2026-12-12): a
# single-backslash escape in the source JSON ate the command's first
# letter — \frac arrived as form-feed + "rac", \beta as backspace +
# "eta", \alpha as bell + "lpha", \binom as backspace + "inom".
_CONTROL_REPAIRS = [
    ("\x0crac{", "\\frac{"),
    ("\x08eta", "\\beta"),
    ("\x07lpha", "\\alpha"),
    ("\x08inom", "\\binom"),
    ("\x0bec{", "\\vec{"),
    ("\t" + "ext{", "\\text{"),
    ("\rho", "\\rho"),
    ("\rightarrow", "\\rightarrow"),
    ("\times", "\\times"),
    ("\theta", "\\theta"),
    ("\tfrac", "\\tfrac"),
]


def repair_sheet_text(value):
    """Repair control-character damage and $-wrapped symbol/formula
    fields in a sheet payload, recursively. Everything else is
    published byte-identical; the renderer repairs the same shapes
    again as a safety net for already-published pieces."""
    if isinstance(value, str):
        out = value
        for damaged, fixed in _CONTROL_REPAIRS:
            out = out.replace(damaged, fixed)
        out = "".join(
            ch for ch in out if ch in "\n\t" or ord(ch) >= 0x20
        )
        return out
    if isinstance(value, list):
        return [repair_sheet_text(v) for v in value]
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            item = repair_sheet_text(item)
            if key in ("symbol", "tex") and isinstance(item, str):
                text = item.strip()
                if len(text) >= 2 and text.startswith("$") and text.endswith("$"):
                    text = text.strip("$").strip()
                if key == "tex":
                    # One missing closing brace (Amino Acids sheet) and
                    # determinant rows separated by \A_x instead of \\A_x.
                    deficit = text.count("{") - text.count("}")
                    if 0 < deficit <= 2:
                        text += "}" * deficit
                    if "\\begin" in text:
                        import re as _re

                        text = _re.sub(r"(?<!\\)\\([A-Z])_", lambda m: "\\\\" + m.group(1) + "_", text)
                item = text
            out[key] = item
        return out
    return value


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    here = Path(__file__).resolve()
    default_repo = here.parent.parent
    ap.add_argument("--db", default="data/index.db",
                    help="source index.db (default: data/index.db)")
    ap.add_argument("--repo", default=str(default_repo),
                    help="repo root holding jeeguru/ and data/ "
                         "(default: the package's repo root)")
    ap.add_argument("--out", default="browser-payload",
                    help="output directory (default: browser-payload)")
    ap.add_argument("--gururank-dir", default=os.environ.get("JEEGURU_GURURANK_DIR"),
                    help="directory holding the GuruRank Tiny model "
                         "(model_quantized.onnx + tokenizer.json). When "
                         "given, the model, tokenizer and the pinned "
                         "onnxruntime-web engine .wasm are registered as "
                         "manifest pieces (gururank-model / "
                         "gururank-tokenizer / gururank-ort-wasm) under "
                         "content-addressed idx/gururank/<sha16>/ paths. "
                         "When absent, no pieces are published and the "
                         "app's GuruRank stays off (the publish-side "
                         "kill switch).")
    ap.add_argument("--gururank-ort-wasm", default=None,
                    help="path to ort-wasm-simd-threaded.wasm from the "
                         "pinned onnxruntime-web in web/node_modules "
                         "(default: <repo>/web/node_modules/onnxruntime-web/"
                         "dist/ort-wasm-simd-threaded.wasm). Must match "
                         "the exact version pinned in web/package.json — "
                         "the manifest sha256 catches drift, and a "
                         "mismatch fails sessions on students' devices.")
    ap.add_argument("--allow-missing-dia", action="store_true",
                    help="warn instead of failing when a diagrams-table "
                         "row has no file under data/ (partial local "
                         "checkouts only; CI never passes this)")
    args = ap.parse_args()

    repo = Path(args.repo).resolve()
    src_path = Path(args.db)
    if not src_path.is_absolute():
        src_path = repo / src_path
    src_path = src_path.resolve()
    out = Path(args.out)
    if not out.is_absolute():
        out = repo / out
    out = out.resolve()

    # The server modules resolve the DB through jeeguru.config (data_dir).
    # Point them at THIS db with the production-shaped config Slice 0's
    # gate used, before any jeeguru module is imported.
    if "JEEGURU_CONFIG" not in os.environ:
        cfg = {"data_dir": str(src_path.parent), "hybrid_retrieval": True,
               "top_k": 200}
        cfg_path = Path(tempfile.gettempdir()) / "jeeguru-browser-export-config.json"
        cfg_path.write_text(json.dumps(cfg))
        os.environ["JEEGURU_CONFIG"] = str(cfg_path)
    sys.path.insert(0, str(repo))

    from jeeguru import concept_sheet, pyq_bank, pyq_drill, pyq_tags  # noqa: E402

    src_bytes_hash = sha256(src_path.read_bytes())
    gen = "g-" + src_bytes_hash[:12]
    built_from = os.environ.get("JEEGURU_SOURCE_COMMIT", "unknown")

    src = sqlite3.connect(f"file:{src_path}?mode=ro", uri=True)
    src.row_factory = sqlite3.Row

    out.mkdir(parents=True, exist_ok=True)
    idx_dir = out / "idx" / gen
    idx_dir.mkdir(parents=True, exist_ok=True)
    pieces = []  # manifest entries

    def register(piece_id, path: Path, covers: str):
        data = path.read_bytes()
        pieces.append({
            "id": piece_id,
            "url": str(path.relative_to(out)),
            "sha256": sha256(data),
            "bytes": len(data),
            "covers": covers,
        })
        return data

    def write_piece(rel: str, data: bytes) -> Path:
        p = out / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
        return p

    def ddl(name: str) -> str:
        row = src.execute(
            "SELECT sql FROM sqlite_master WHERE name=?", (name,)).fetchone()
        return row[0]

    # ------------------------------------------------------------------
    # notes.db — chunks verbatim (design §4.2), semantic, diagrams, cards
    # ------------------------------------------------------------------
    notes_db_path = idx_dir / "notes.db"
    if notes_db_path.exists():
        notes_db_path.unlink()
    nd = sqlite3.connect(notes_db_path)
    nd.execute("ATTACH DATABASE ? AS src", (f"file:{src_path}?mode=ro",))
    for table in ("files", "chunks", "diagrams", "diagram_fts",
                  "semantic_model", "semantic_vectors", "cards"):
        nd.execute(ddl(table))
        if table == "chunks":
            nd.execute("INSERT INTO chunks(rowid, text, topic, subject, file, page) "
                       "SELECT rowid, text, topic, subject, file, page FROM src.chunks ORDER BY rowid")
        elif table == "diagram_fts":
            nd.execute("INSERT INTO diagram_fts(rowid, caption, file, page, path) "
                       "SELECT rowid, caption, file, page, path FROM src.diagram_fts ORDER BY rowid")
        elif table == "semantic_vectors":
            nd.execute("INSERT INTO semantic_vectors(rowid, vec) SELECT rowid, vec FROM src.semantic_vectors ORDER BY rowid")
        elif table == "semantic_model":
            nd.execute("INSERT INTO semantic_model(key, value) SELECT key, value FROM src.semantic_model ORDER BY key")
        elif table == "diagrams":
            nd.execute("INSERT INTO diagrams SELECT * FROM src.diagrams ORDER BY id")
        elif table == "files":
            nd.execute("INSERT INTO files SELECT * FROM src.files ORDER BY file")
        elif table == "cards":
            nd.execute("INSERT INTO cards SELECT * FROM src.cards ORDER BY id")
    nd.commit()
    nd.execute("DETACH src")
    nd.close()
    register("notes-index", notes_db_path,
             "notes search index: chunks FTS (verbatim), diagrams, meaning model+vectors, files, cards")

    # ------------------------------------------------------------------
    # bank.db — slim questions + full questions_fts + topics + papers
    # ------------------------------------------------------------------
    # Unified tags (jeeguru/pyq_tags.py): redo unique/repeat +
    # concept-trap wins per question, derived labels fill the rest.
    unique_index = pyq_tags.load_unique_index(repo)
    labels = {qid: {"derived_class": v["derived_class"]}
              for qid, v in unique_index.items()}
    extra = {}
    extra_path = repo / "jeeguru" / "extra_chapters.json"
    if extra_path.exists():
        extra = json.loads(extra_path.read_text())

    bank_db_path = idx_dir / "bank.db"
    if bank_db_path.exists():
        bank_db_path.unlink()
    bd = sqlite3.connect(bank_db_path)
    # Cloudflare Pages refuses any single file over 25 MiB (sync_pages
    # asserts it). The unified-tag columns pushed bank.db to 34 MiB and
    # the 2026-12-12 publish died at the Cloudflare step, so the bank
    # tables use a compact physical layout: 16 KiB pages and WITHOUT
    # ROWID (the primary key is the table, no duplicate autoindex).
    # Columns and values are unchanged; measured 34.0 -> 24.2 MiB with
    # identical search results. The verify step below fails the export
    # if any piece reaches the 25 MiB ceiling again.
    bd.execute("PRAGMA page_size=16384")
    bd.execute("ATTACH DATABASE ? AS src", (f"file:{src_path}?mode=ro",))
    bd.execute(ddl("questions_fts"))
    # The bank builder feeds the FTS the UNPACKED text (pyq_bank build path);
    # the questions table stores stem/solution zlib-packed. Feed the same
    # unpacked text or every bm25 score shifts (measured in Slice 0: probe
    # scores moved from the -9.85 class to the -6.40 class when packed
    # bytes were tokenised).
    fts_rows = []
    for r in src.execute(
            "SELECT rowid AS _r, stem_text, solution_text, subject, chapter, topic "
            "FROM questions ORDER BY rowid"):
        fts_rows.append((
            r["_r"],
            pyq_bank._unpack_text(r["stem_text"]),
            pyq_bank._unpack_text(r["solution_text"]),
            r["subject"] or "", r["chapter"] or "", r["topic"] or "",
        ))
    bd.executemany(
        "INSERT INTO questions_fts(rowid, stem_text, solution_text, subject, chapter, topic) "
        "VALUES (?,?,?,?,?,?)", fts_rows)
    # papers catalogue (paper_title/shift are constant per paper_key — measured)
    bd.execute("""CREATE TABLE papers(
        paper_key TEXT PRIMARY KEY, exam TEXT, source_exam TEXT, year INTEGER,
        date TEXT, paper_title TEXT, shift TEXT)""")
    bd.execute(
        "INSERT INTO papers SELECT paper_key, MIN(exam), MIN(source_exam), MIN(year), "
        "MIN(date), MIN(paper_title), MIN(shift) FROM src.questions GROUP BY paper_key")
    # slim question metadata — no bodies; unscored precomputed by server
    # rule; unified tags from pyq_tags (subtopic, unique/repeat,
    # concept-trap, canonical names/type) merged in the same pass.
    rows = src.execute("SELECT *, rowid AS _rowid FROM questions ORDER BY rowid").fetchall()
    questions = [pyq_bank.row_to_question(r) for r in rows]
    primary_topics = {}
    for tr in src.execute(
            "SELECT * FROM question_topics ORDER BY qid, role"):
        primary_topics.setdefault(tr["qid"], dict(tr))
    chapter_names = pyq_tags.canonical_names(
        questions, "chapterId", "chapter")
    topic_names = pyq_tags.canonical_names(questions, "topicId", "topic")
    subtopic_names = pyq_tags.canonical_names(
        primary_topics.values(), "subtopic_id", "subtopic")
    tag_by_qid = {}
    for q in questions:
        subject = str(q.get("subject") or "").lower()
        trow = primary_topics.get(q["qid"]) or {}
        tag_by_qid[q["qid"]] = pyq_tags.tag_record(
            q, trow, unique_index.get(q["qid"]),
            chapter_name=chapter_names.get((subject, q.get("chapterId") or "")),
            topic_name=topic_names.get((subject, q.get("topicId") or "")),
            subtopic_name=subtopic_names.get(
                (subject, trow.get("subtopic_id") or "")))
    bd.execute("""CREATE TABLE question_meta(
        qid TEXT PRIMARY KEY, rowid INTEGER, exam TEXT, source_exam TEXT,
        year INTEGER, date TEXT, paper_key TEXT, paper INTEGER, session TEXT,
        number INTEGER,
        subject TEXT, chapter TEXT, chapter_id TEXT, topic TEXT, topic_id TEXT,
        subtopic TEXT, subtopic_id TEXT,
        type TEXT, difficulty TEXT, marks REAL, neg_marks REAL,
        unscored INTEGER, has_image INTEGER, derived_class TEXT,
        unique_class TEXT, concept_trap TEXT, repeat_of TEXT, tags TEXT,
        extra_chapters TEXT) WITHOUT ROWID""")
    meta_rows = []
    for r, q in zip(rows, questions):
        # server rule on the RAW row, exactly as get_meta/get_drill call it
        unscored = 1 if pyq_drill._is_unscored(dict(r)) else 0
        tag = tag_by_qid[q["qid"]]
        ex = extra.get(q["qid"]) or []
        meta_rows.append((
            q["qid"], r["_rowid"], q.get("exam"), q.get("sourceExam"), q.get("year"),
            q.get("date"), q.get("paperKey"), q.get("paper"), q.get("session"),
            q.get("number"),
            q.get("subject"), tag["chapter"], q.get("chapterId"),
            tag["topic"], q.get("topicId"), tag["subtopic"], tag["subtopicId"],
            tag["type"], tag["difficulty"],
            q.get("marks"), q.get("negMarks"), unscored,
            1 if q.get("imageRefs") else 0,
            tag["derivedClass"], tag["uniqueClass"], tag["conceptTrap"],
            # tags stays NULL here on purpose: the flat tags text is
            # already carried per row by the bank-meta piece and no
            # browser query selects question_meta.tags (searchWorker
            # joins on rowid and filters named columns); duplicating
            # it here pushed bank.db over the 25 MiB Cloudflare
            # ceiling once Maths redo labels landed (simulated
            # 25.39 MiB with the duplicate, 21.92 MiB without; no
            # question dropped). The column stays so the table
            # shape is unchanged.
            tag["repeatOf"], None, ";".join(ex),
        ))
    bd.executemany(
        "INSERT INTO question_meta VALUES (" + ",".join("?" * 29) + ")", meta_rows)
    # No secondary indexes on question_meta/question_topics: they cost
    # ~6.6 MiB and no browser query uses them — searchWorker joins
    # questions_fts to question_meta on the rowid column (never indexed;
    # query plan unchanged) and filters the matched rows, and
    # question_topics has no SQL consumer yet. 21,949-row scans are
    # trivial beside the FTS match.
    # question_topics: source assignments + difficulty/unique columns,
    # so one table answers subject>chapter>topic>subtopic>
    # difficulty>unique>exam/year/type without joining question_meta.
    # concept_trap stays NULL here on purpose: the text already lives
    # in question_meta and the bank-meta piece, and duplicating it in
    # this table pushed bank.db over the 25 MiB Cloudflare ceiling
    # once Chemistry redo labels landed (simulated 25.69 MiB with the
    # duplicate, 24.81 MiB without; no browser query reads this
    # table). The column stays so the table shape is unchanged.
    bd.execute("""CREATE TABLE question_topics(
        qid TEXT NOT NULL, role TEXT NOT NULL, subject TEXT,
        chapter_id TEXT, chapter TEXT, topic_id TEXT, topic TEXT,
        subtopic_id TEXT, subtopic TEXT, exam TEXT, year INTEGER,
        paper_key TEXT, shift TEXT, type TEXT, marks REAL, neg_marks REAL,
        has_solution INTEGER NOT NULL DEFAULT 0,
        has_image INTEGER NOT NULL DEFAULT 0,
        difficulty TEXT, unique_class TEXT, derived_class TEXT,
        concept_trap TEXT,
        PRIMARY KEY (qid, role, chapter_id, topic_id)) WITHOUT ROWID""")
    qt_rows = []
    for tr in src.execute("SELECT * FROM question_topics ORDER BY qid, role"):
        tag = tag_by_qid.get(tr["qid"]) or {}
        qt_rows.append((
            tr["qid"], tr["role"], tr["subject"], tr["chapter_id"],
            tag.get("chapter") or tr["chapter"], tr["topic_id"],
            tag.get("topic") or tr["topic"], tr["subtopic_id"],
            tag.get("subtopic") or tr["subtopic"], tr["exam"], tr["year"],
            tr["paper_key"], tr["shift"], tag.get("type") or tr["type"],
            tr["marks"], tr["neg_marks"], tr["has_solution"], tr["has_image"],
            tag.get("difficulty"), tag.get("uniqueClass"),
            tag.get("derivedClass"), None,  # concept_trap: see above
        ))
    bd.executemany(
        "INSERT INTO question_topics VALUES (" + ",".join("?" * 22) + ")", qt_rows)
    # (secondary indexes omitted — see question_meta note above)
    bd.commit()
    bd.execute("DETACH src")
    # Compact before measuring/publishing: WITHOUT ROWID inserts arrive
    # in rowid order, not qid order, so the b-trees carry split-page
    # slack until VACUUM rebuilds them packed (measured: the packed
    # file is the 24.2 MiB figure above).
    bd.execute("VACUUM")
    bd.close()
    register("bank-index", bank_db_path,
             "bank search index: questions FTS, slim question metadata + unified tags, papers, topic assignments with difficulty/unique")

    # ------------------------------------------------------------------
    # catalogue — concept_sheet.index() + pyq_drill.get_meta(), verbatim
    # ------------------------------------------------------------------
    # topics + stats verbatim from the files table (same SQL as
    # retrieve.topics()/stats()) so /api/topics and /api/stats can be
    # answered in the browser from the catalogue alone.
    topic_rows = [dict(r) for r in src.execute(
        "SELECT file, chapter, topic, subject, kind, pages, text_pages,"
        " ocr_pages FROM files ORDER BY CAST(chapter AS INT)")]
    catalogue = {
        "format": "jeeguru-catalog-v1",
        "generation": gen,
        "builtFromCommit": built_from,
        "files": concept_sheet.index(),
        "bankMeta": pyq_drill.get_meta(),
        "topics": topic_rows,
        "stats": {
            "files": src.execute("SELECT COUNT(*) c FROM files").fetchone()["c"],
            "pages": src.execute("SELECT COUNT(*) c FROM pages").fetchone()["c"],
            "chunks": src.execute("SELECT COUNT(*) c FROM chunks").fetchone()["c"],
            "diagrams": src.execute(
                "SELECT COUNT(*) c FROM diagrams").fetchone()["c"],
            "by_kind": [dict(r) for r in src.execute(
                "SELECT kind, COUNT(*) c FROM files GROUP BY kind")],
        },
    }
    cat_path = write_piece("idx/catalog.json",
                           json.dumps(catalogue, ensure_ascii=False, separators=(",", ":")).encode())
    register("catalog", cat_path, "files + sheets catalogue and drill meta (first paint)")

    # ------------------------------------------------------------------
    # text/ pieces — per notes file content (chunks + pages)
    # ------------------------------------------------------------------
    file_slugs = Slugger()
    file_ids = {}
    for f in src.execute("SELECT file, subject, kind FROM files ORDER BY file"):
        fid = file_slugs.get(f["file"], f["file"])
        file_ids[f["file"]] = fid
        chunks = [dict(r) for r in src.execute(
            "SELECT rowid, page, topic, text FROM chunks WHERE file=? ORDER BY rowid", (f["file"],))]
        pages = [dict(r) for r in src.execute(
            "SELECT page, text FROM pages WHERE file=? ORDER BY page", (f["file"],))]
        payload = {"file": f["file"], "fileId": fid, "subject": f["subject"],
                   "kind": f["kind"], "chunks": chunks, "pages": pages}
        data = gz_bytes(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode())
        h = sha256(data)[:8]
        p = write_piece(f"text/{fid}.{h}.json.gz", data)
        register(f"text:{fid}", p, f"notes content for {f['file']}")

    # ------------------------------------------------------------------
    # bank/ pieces — full records per (subject, chapter)
    # ------------------------------------------------------------------
    chap_slugs = Slugger()
    groups = {}
    for q in questions:
        key = (q.get("subject") or "unknown", q.get("chapterId") or q.get("chapter") or "unknown")
        groups.setdefault(key, []).append(q)
    for (subject, chapter_id), grows in sorted(groups.items()):
        slug = chap_slugs.get(f"{subject}-{chapter_id}", f"{subject}|{chapter_id}")
        payload = {"subject": subject, "chapterId": chapter_id, "rows": grows}
        data = gz_bytes(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode())
        h = sha256(data)[:8]
        p = write_piece(f"bank/{slugify(subject)}/{slug}.{h}.json.gz", data)
        register(f"bank:{subject}:{chapter_id}", p,
                 f"full question records: {subject}/{chapter_id} ({len(grows)})")

    # ------------------------------------------------------------------
    # bank-meta piece — slim drill metadata (Slice 2). One row per
    # question with exactly the fields pyq_drill.get_drill filters,
    # orders and returns (_light) plus the server's own unscored rule,
    # derived-unique class and extra chapters, so the browser computes
    # identical queues/counts without downloading question bodies.
    # ------------------------------------------------------------------
    meta_out = []
    for r, q in zip(rows, questions):
        tag = tag_by_qid[q["qid"]]
        meta_out.append({
            "qid": q["qid"], "rowid": r["_rowid"], "exam": q.get("exam"),
            "sourceExam": q.get("sourceExam") or q.get("exam"),
            "year": q.get("year"), "date": q.get("date"),
            "paperKey": q.get("paperKey"), "paperTitle": q.get("paperTitle"),
            "shift": q.get("shift"), "session": q.get("session"),
            "paper": q.get("paper"), "number": q.get("number"),
            "subject": q.get("subject"), "chapter": tag["chapter"],
            "chapterId": q.get("chapterId"), "topic": tag["topic"],
            "topicId": q.get("topicId"), "subtopic": tag["subtopic"],
            "subtopicId": tag["subtopicId"], "type": tag["type"],
            "difficulty": tag["difficulty"],
            "marks": q.get("marks"), "negMarks": q.get("negMarks"),
            "gapFlags": q.get("gapFlags") or [],
            "unscored": bool(pyq_drill._is_unscored(dict(r))),
            "derivedClass": tag["derivedClass"],
            "uniqueClass": tag["uniqueClass"],
            "conceptTrap": tag["conceptTrap"], "repeatOf": tag["repeatOf"],
            "tags": tag["tags"],
            "extraChapters": extra.get(q["qid"]) or [],
        })
    meta_payload = {"format": "jeeguru-bank-meta-v1", "generation": gen,
                    "rows": meta_out}
    meta_data = gz_bytes(json.dumps(
        meta_payload, ensure_ascii=False, separators=(",", ":")).encode())
    meta_path = write_piece(f"idx/{gen}/bank-meta.json.gz", meta_data)
    register("bank-meta", meta_path,
             "slim drill metadata for every question (filter/count/queue map)")
    # ------------------------------------------------------------------
    # sheets/ pieces — concept_sheet.build() outputs verbatim
    # ------------------------------------------------------------------
    sheet_slugs = Slugger()
    sheet_count = 0
    sheet_piece_ids = set()
    for f in src.execute("SELECT file FROM files ORDER BY file"):
        chapter_payload = concept_sheet.build(f["file"])
        if not chapter_payload or chapter_payload.get("gap"):
            continue
        subject = chapter_payload.get("subject") or "unknown"
        slug = sheet_slugs.get(f"{subject}-{chapter_payload.get('chapter')}",
                               f"{subject}|{chapter_payload.get('chapter')}")
        topics = {}
        # Topic-split chapters list summaries under "topics" (name/title/
        # counts); publish each topic sheet beside the chapter sheet.
        # (Reading "concepts" here published zero topic sheets.)
        for t in (chapter_payload.get("topics") or []):
            name = t.get("name") if isinstance(t, dict) else None
            if name:
                tp = concept_sheet.build(f["file"], name)
                if tp and not tp.get("gap"):
                    topics[name] = tp
        payload = repair_sheet_text({"file": f["file"], "chapter": chapter_payload, "topics": topics})
        data = gz_bytes(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode())
        h = sha256(data)[:8]
        p = write_piece(f"sheets/{slugify(subject)}/{slug}.{h}.json.gz", data)
        register(f"sheet:{f['file']}", p, f"concept sheet: {f['file']}")
        sheet_piece_ids.add(f"sheet:{f['file']}")
        sheet_count += 1
    # Library rows for Physics/Maths carry maths:/physics: file names that
    # no notes PDF has, so the loop above never published their pieces and
    # opening those sheets missed in the browser (2026-12-12 live defect).
    # Publish every covered library row under its own file name too.
    for row in concept_sheet.index():
        if not row.get("covered"):
            continue
        # Chemistry rows are notes files the loop above already
        # published (with their topic sheets); registering them again
        # duplicated 41 piece ids and inflated counts.sheets to 224.
        if f"sheet:{row['file']}" in sheet_piece_ids:
            continue
        chapter_payload = concept_sheet.build(row["file"])
        if not chapter_payload or not chapter_payload.get("covered"):
            continue
        subject = chapter_payload.get("subject") or "unknown"
        slug = sheet_slugs.get(f"{subject}-{chapter_payload.get('chapter')}",
                               f"{subject}|{chapter_payload.get('chapter')}")
        topics = {}
        for t in (chapter_payload.get("topics") or []):
            name = t.get("name") if isinstance(t, dict) else None
            if name:
                tp = concept_sheet.build(row["file"], name)
                if tp and not tp.get("gap"):
                    topics[name] = tp
        payload = repair_sheet_text({"file": row["file"], "chapter": chapter_payload, "topics": topics})
        data = gz_bytes(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode())
        h = sha256(data)[:8]
        p = write_piece(f"sheets/{slugify(subject)}/{slug}.{h}.json.gz", data)
        register(f"sheet:{row['file']}", p, f"concept sheet: {row['file']}")
        sheet_count += 1

    # ------------------------------------------------------------------
    # dia/ pieces — notes diagrams, WebP-converted (§7.2)
    # diagrams.path is relative to data/ (e.g. diagrams/<slug>/p4_1.png);
    # published as dia/<slug>/<stem>.<hash8>.<ext>. The filename carries
    # the content hash, so an unchanged diagram republishes as a no-op
    # and a corrected one gets a new URL (§4.4). dia-index.json maps
    # every diagrams-table path to its published URL.
    # ------------------------------------------------------------------
    dia_entries = {}
    dia_missing = []
    dia_rows = src.execute("SELECT id, path FROM diagrams ORDER BY id").fetchall()
    for r in dia_rows:
        rel = r["path"]  # diagrams/<slug>/<name>.<ext>
        src_file = repo / "data" / rel
        if not src_file.is_file():
            dia_missing.append(rel)
            continue
        src_bytes = src_file.read_bytes()
        out_bytes, out_ext = convert_diagram(src_bytes, src_file.suffix)
        h = sha256(out_bytes)[:8]
        parts = Path(rel).parts  # ('diagrams', '<slug>', '<name>.<ext>')
        slug = parts[1] if len(parts) > 2 else "misc"
        stem = Path(parts[-1]).stem
        out_rel = f"dia/{slug}/{stem}.{h}.{out_ext}"
        p = write_piece(out_rel, out_bytes)
        dia_entries[rel] = {
            "url": out_rel,
            "sha256": sha256(out_bytes),
            "bytes": len(out_bytes),
            "format": out_ext,
            "sourceSha256": sha256(src_bytes),
        }
    if dia_missing:
        msg = (f"{len(dia_missing)} diagrams-table rows have no file under "
               f"data/ (first: {dia_missing[0]})")
        if args.allow_missing_dia:
            print("WARNING (allowed):", msg)
        else:
            print("EXPORT FAILED:", msg)
            sys.exit(1)
    dia_index = {
        "format": "jeeguru-dia-index-v1",
        "generation": gen,
        "entries": dia_entries,
    }
    dia_path = write_piece(f"idx/{gen}/dia-index.json",
                           json.dumps(dia_index, ensure_ascii=False,
                                      separators=(",", ":"), sort_keys=True).encode())
    register("dia-index", dia_path,
             "diagram image index: notes-diagram path -> published dia/ URL")

    # ------------------------------------------------------------------
    # GuruRank pieces (optional): the on-device rerank model. Paths are
    # CONTENT-ADDRESSED and live OUTSIDE idx/g-<gen>/: under the
    # generation folder every data publish would change their URLs and
    # every student would re-download ~20 MB for an unchanged model.
    # Same sha = same URL = cache hit across generations. Absent
    # --gururank-dir = no pieces = feature off in the app.
    # ------------------------------------------------------------------
    if args.gururank_dir:
        gdir = Path(args.gururank_dir)
        ort_wasm = (Path(args.gururank_ort_wasm) if args.gururank_ort_wasm
                    else repo / "web" / "node_modules" / "onnxruntime-web"
                    / "dist" / "ort-wasm-simd-threaded.wasm")
        gururank_files = (
            ("gururank-model", gdir / "model_quantized.onnx",
             "model_quantized.onnx", "GuruRank Tiny int8 rerank model"),
            ("gururank-tokenizer", gdir / "tokenizer.json",
             "tokenizer.json", "GuruRank WordPiece tokenizer"),
            ("gururank-ort-wasm", ort_wasm,
             "ort-wasm-simd-threaded.wasm",
             "onnxruntime-web engine (pinned version, web/package.json)"),
        )
        for piece_id, src_file, filename, covers in gururank_files:
            if not src_file.is_file():
                print(f"EXPORT FAILED: GuruRank piece {piece_id} missing: "
                      f"{src_file}")
                sys.exit(1)
            data = src_file.read_bytes()
            rel = f"idx/gururank/{sha256(data)[:16]}/{filename}"
            register(piece_id, write_piece(rel, data), covers)

    # ------------------------------------------------------------------
    # manifest
    # ------------------------------------------------------------------
    counts = {
        "chunks": src.execute("SELECT COUNT(*) FROM chunks").fetchone()[0],
        "questions": src.execute("SELECT COUNT(*) FROM questions").fetchone()[0],
        "files": src.execute("SELECT COUNT(*) FROM files").fetchone()[0],
        "diagrams": src.execute("SELECT COUNT(*) FROM diagrams").fetchone()[0],
        "sheets": sheet_count,
    }
    manifest = {
        "format": "jeeguru-browser-data-v2",
        "generation": gen,
        "builtFromCommit": built_from,
        "sourceIndexSha256": src_bytes_hash,
        "fileIds": file_ids,
        "counts": counts,
        "pieces": pieces,
    }
    (out / "idx" / "manifest.json").write_text(json.dumps(manifest, indent=1))

    # ------------------------------------------------------------------
    # verify
    # ------------------------------------------------------------------
    problems = []
    for piece in pieces:
        if piece["bytes"] >= 25 * 1024 * 1024:
            problems.append(
                f"piece {piece['id']} is {piece['bytes'] / 1048576:.2f} MiB, "
                "at/over the 25 MiB Cloudflare Pages per-file limit")
    meta = catalogue["bankMeta"]
    if meta["total"] != counts["questions"]:
        problems.append(f"meta total {meta['total']} != {counts['questions']}")
    chk = sqlite3.connect(f"file:{idx_dir}/bank.db?mode=ro", uri=True)
    scored = chk.execute("SELECT COUNT(*) FROM question_meta WHERE unscored=0").fetchone()[0]
    if scored != meta["scoredTotal"]:
        problems.append(f"question_meta scored {scored} != meta scoredTotal {meta['scoredTotal']}")
    if len(meta_out) != counts["questions"]:
        problems.append(f"bank-meta rows {len(meta_out)} != questions {counts['questions']}")
    meta_scored = sum(1 for m in meta_out if not m["unscored"])
    if meta_scored != meta["scoredTotal"]:
        problems.append(f"bank-meta scored {meta_scored} != meta scoredTotal {meta['scoredTotal']}")
    qt = chk.execute("SELECT COUNT(*) FROM question_topics").fetchone()[0]
    if qt != counts["questions"]:
        problems.append(f"question_topics {qt} != questions {counts['questions']}")
    for table in ("question_meta", "question_topics"):
        tagged = chk.execute(
            f"SELECT COUNT(*) FROM {table} WHERE unique_class IS NOT NULL"
        ).fetchone()[0]
        labelled = sum(1 for q in questions if q["qid"] in unique_index)
        if tagged != labelled:
            problems.append(
                f"{table} unique_class {tagged} != labelled {labelled}")
    chk.close()
    if len(dia_entries) + len(dia_missing) != counts["diagrams"]:
        problems.append(f"dia entries {len(dia_entries)} + missing {len(dia_missing)} "
                        f"!= diagrams {counts['diagrams']}")
    for probe, table in (('"conical" AND "pendulum"', "chunks"),
                         ('"wave" AND "optics"', "chunks")):
        a = src.execute(f"SELECT rowid, bm25({table}) FROM {table} WHERE {table} MATCH ? ORDER BY 2 LIMIT 20", (probe,)).fetchall()
        ndb = sqlite3.connect(f"file:{notes_db_path}?mode=ro", uri=True)
        b = ndb.execute(f"SELECT rowid, bm25({table}) FROM {table} WHERE {table} MATCH ? ORDER BY 2 LIMIT 20", (probe,)).fetchall()
        ndb.close()
        if [tuple(x) for x in a] != [tuple(x) for x in b]:
            problems.append(f"notes bm25 parity failed: {probe}")
    for probe in ('"torque"', '"ammonia"', '"integration"'):
        a = src.execute("SELECT rowid, bm25(questions_fts, 8, 2, 1, 1, 1) FROM questions_fts WHERE questions_fts MATCH ? ORDER BY 2 LIMIT 20", (probe,)).fetchall()
        bdb = sqlite3.connect(f"file:{bank_db_path}?mode=ro", uri=True)
        b = bdb.execute("SELECT rowid, bm25(questions_fts, 8, 2, 1, 1, 1) FROM questions_fts WHERE questions_fts MATCH ? ORDER BY 2 LIMIT 20", (probe,)).fetchall()
        bdb.close()
        if [tuple(x) for x in a] != [tuple(x) for x in b]:
            problems.append(f"bank bm25 parity failed (full): {probe}")
    if problems:
        print("VERIFY FAILED:")
        for p in problems:
            print(" -", p)
        sys.exit(1)

    idx_bytes = sum(p["bytes"] for p in pieces if p["id"] in ("notes-index", "bank-index", "catalog"))
    total_bytes = sum(p["bytes"] for p in pieces)
    print(f"OK gen {gen}: {len(pieces)} pieces, payload {total_bytes/1e6:.1f} MB, "
          f"index pieces {idx_bytes/1e6:.2f} MB raw "
          f"(notes {(notes_db_path.stat().st_size)/1e6:.2f}, bank {(bank_db_path.stat().st_size)/1e6:.2f}); "
          f"dia files {len(dia_entries)}")
    print("counts:", counts, "| scored:", scored, "| sheets:", sheet_count)


if __name__ == "__main__":
    main()
