#!/usr/bin/env python3
"""Publish + verify the jeeguru browser-data payload (DESIGN.md §7).

Two jobs, one file, stdlib only:

  verify --site DIR
      Check a payload-shaped tree (the exporter's output dir, or a
      checkout of the data-site branch) against its idx/manifest.json:
      every piece present with matching sha256 + byte size, catalogue
      generation agrees with the manifest, and the dia-index covers
      exactly the manifest's diagram count with every image present
      and hash-true. Used by index.yml (on the fresh export, before
      publishing) and by publish-data.yml (on the data-site branch,
      after any push).

  sync --payload DIR --site DIR [--allow-count-drop]
       [--message TEXT] [--summary FILE]
      Copy a fresh export into a data-site checkout (the workflow
      commits + pushes the checkout afterwards; git's pack protocol
      carries the thousands of small diagram files far more reliably
      than per-file API calls):
        * drift guard (§7.3): if any published count (chunks,
          questions, files, diagrams, sheets) DROPS versus the live
          manifest and neither --allow-count-drop nor an
          'allow-count-drop' marker in --message is present, abort
          before touching the checkout;
        * copies only files whose content actually changed (git blob
          SHA comparison — content-hashed piece names make unchanged
          pieces a no-op by construction);
        * keeps the previous generation (§4.4): the old generation's
          pieces stay on the site; older generations and orphaned
          hashed pieces are garbage-collected. GC only ever touches
          pipeline-owned paths: everything under idx/, and files
          under text//bank//sheets//dia/ whose names carry the
          .<hash8>. piece marker — the branch's other payloads
          (img/, notes/, bank/marking.json, sheets/<n>.json) are
          never deleted;
        * if the new payload's data is identical to what's live
          (same generation, same piece hashes), nothing is copied.
      Writes a JSON summary (generation, unchanged, uploads, deletes)
      to --summary and stdout.
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

HASHED_PIECE = re.compile(r"\.[0-9a-f]{8}\.")
PAYLOAD_AREAS = ("idx", "text", "bank", "sheets", "dia")
COUNT_KEYS = ("chunks", "questions", "files", "diagrams", "sheets")


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def blob_sha_of(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


# ----------------------------------------------------------------------
# verify (pure filesystem)
# ----------------------------------------------------------------------
def verify_site(root: Path) -> list:
    problems = []
    man_path = root / "idx" / "manifest.json"
    if not man_path.is_file():
        return [f"no manifest at {man_path}"]
    manifest = json.loads(man_path.read_text())
    gen = manifest.get("generation")
    dia_entries = None
    for piece in manifest.get("pieces", []):
        p = root / piece["url"]
        if not p.is_file():
            problems.append(f"missing piece {piece['url']}")
            continue
        data = p.read_bytes()
        if len(data) != piece["bytes"]:
            problems.append(f"size mismatch {piece['url']}: "
                            f"{len(data)} != {piece['bytes']}")
        if sha256(data) != piece["sha256"]:
            problems.append(f"sha256 mismatch {piece['url']}")
        if piece["id"] == "catalog":
            try:
                cat = json.loads(data)
                if cat.get("generation") != gen:
                    problems.append("catalog generation != manifest generation")
            except ValueError:
                problems.append("catalog is not valid JSON")
        if piece["id"] == "dia-index":
            try:
                dia_entries = json.loads(data).get("entries", {})
            except ValueError:
                problems.append("dia-index is not valid JSON")
        if piece["url"].startswith("idx/g-") and not piece["url"].startswith(f"idx/{gen}/"):
            problems.append(f"piece {piece['id']} not in generation folder: {piece['url']}")
    if dia_entries is not None:
        want = (manifest.get("counts") or {}).get("diagrams")
        if want is not None and len(dia_entries) != want:
            problems.append(f"dia-index entries {len(dia_entries)} != "
                            f"manifest diagrams count {want}")
        for src, e in dia_entries.items():
            p = root / e["url"]
            if not p.is_file():
                problems.append(f"missing dia file {e['url']} (for {src})")
                continue
            data = p.read_bytes()
            if len(data) != e["bytes"] or sha256(data) != e["sha256"]:
                problems.append(f"dia hash/size mismatch {e['url']}")
    return problems


# ----------------------------------------------------------------------
# sync planning (pure — unit-tested)
# ----------------------------------------------------------------------
def data_fingerprint(manifest) -> tuple:
    """The data identity of a generation, ignoring builtFromCommit:
    (generation, counts, sorted (id, sha256) of pieces except the
    catalogue, whose bytes embed builtFromCommit)."""
    pieces = tuple(sorted(
        (p["id"], p["sha256"]) for p in manifest.get("pieces", [])
        if p["id"] != "catalog"))
    counts = tuple((k, (manifest.get("counts") or {}).get(k)) for k in COUNT_KEYS)
    return (manifest.get("generation"), counts, pieces)


def compute_changes(payload_files, site_files, new_manifest, prev_manifest,
                    prev_dia_urls):
    """payload_files / site_files: {path: git blob sha}.
    Returns (uploads, deletes): paths to copy in, paths to remove."""
    keep = set(payload_files)
    if prev_manifest:
        keep |= {p["url"] for p in prev_manifest.get("pieces", [])}
        keep |= set(prev_dia_urls)
        prev_gen = prev_manifest.get("generation") or ""
        keep |= {p for p in site_files if p.startswith(f"idx/{prev_gen}/")}
    uploads = [p for p, s in sorted(payload_files.items())
               if site_files.get(p) != s]
    deletes = []
    for p in sorted(site_files):
        if p in keep:
            continue
        area = p.split("/", 1)[0]
        if area == "idx":
            deletes.append(p)
        elif area in PAYLOAD_AREAS and HASHED_PIECE.search(p.rsplit("/", 1)[-1]):
            deletes.append(p)
    return uploads, deletes


def count_drops(new_manifest, prev_manifest):
    if not prev_manifest:
        return []
    drops = []
    for k in COUNT_KEYS:
        new_v = (new_manifest.get("counts") or {}).get(k)
        prev_v = (prev_manifest.get("counts") or {}).get(k)
        if new_v is not None and prev_v is not None and new_v < prev_v:
            drops.append(f"{k}: {prev_v} -> {new_v}")
    return drops


# ----------------------------------------------------------------------
# sync (filesystem)
# ----------------------------------------------------------------------
def _tree_files(root: Path, areas) -> dict:
    """{relative path: blob sha} for files under the given areas."""
    out = {}
    for area in areas:
        base = root / area
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*")):
            if p.is_file():
                out[str(p.relative_to(root))] = blob_sha_of(p.read_bytes())
    return out


def sync(payload_dir: Path, site_dir: Path, allow_drop: bool,
         message: str, summary_path) -> dict:
    manifest = json.loads((payload_dir / "idx" / "manifest.json").read_text())
    payload_bytes = {}
    for p in sorted(payload_dir.rglob("*")):
        if p.is_file():
            payload_bytes[str(p.relative_to(payload_dir))] = p.read_bytes()
    payload_files = {rel: blob_sha_of(b) for rel, b in payload_bytes.items()}
    site_files = _tree_files(site_dir, PAYLOAD_AREAS)

    prev_manifest = None
    prev_dia_urls = []
    prev_man_path = site_dir / "idx" / "manifest.json"
    if prev_man_path.is_file():
        prev_manifest = json.loads(prev_man_path.read_text())
        dia_path = site_dir / "idx" / str(prev_manifest.get("generation")) / "dia-index.json"
        if dia_path.is_file():
            dia = json.loads(dia_path.read_text())
            prev_dia_urls = [e["url"] for e in dia.get("entries", {}).values()]

    drops = count_drops(manifest, prev_manifest)
    if drops and not allow_drop and "allow-count-drop" not in (message or ""):
        raise SystemExit(
            "DRIFT GUARD: published counts would drop ("
            + "; ".join(drops) + "). If this shrink is intended, "
            "re-run with the allow-count-drop marker.")

    summary = {"generation": manifest["generation"],
               "previousGeneration": (prev_manifest or {}).get("generation"),
               "unchanged": False, "uploads": 0, "uploadBytes": 0,
               "deletes": 0}
    if prev_manifest and data_fingerprint(prev_manifest) == data_fingerprint(manifest):
        summary["unchanged"] = True
    else:
        uploads, deletes = compute_changes(
            payload_files, site_files, manifest, prev_manifest, prev_dia_urls)
        for rel in uploads:
            dest = site_dir / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(payload_bytes[rel])
        for rel in deletes:
            (site_dir / rel).unlink()
        summary["uploads"] = len(uploads)
        summary["uploadBytes"] = sum(len(payload_bytes[u]) for u in uploads)
        summary["deletes"] = len(deletes)
    if summary_path:
        Path(summary_path).write_text(json.dumps(summary, indent=1))
    return summary


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("verify")
    v.add_argument("--site", required=True)
    s = sub.add_parser("sync")
    s.add_argument("--payload", required=True)
    s.add_argument("--site", required=True)
    s.add_argument("--allow-count-drop", action="store_true")
    s.add_argument("--message", default="")
    s.add_argument("--summary", default="")
    args = ap.parse_args()

    if args.cmd == "verify":
        problems = verify_site(Path(args.site))
        if problems:
            print("VERIFY FAILED:")
            for x in problems:
                print(" -", x)
            sys.exit(1)
        print(f"VERIFY OK: {args.site} matches its manifest")
    elif args.cmd == "sync":
        summary = sync(Path(args.payload), Path(args.site),
                       args.allow_count_drop, args.message,
                       args.summary or None)
        print(json.dumps(summary))


if __name__ == "__main__":
    main()
