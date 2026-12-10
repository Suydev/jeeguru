#!/usr/bin/env python3
"""Publish + verify the jeerag browser-data payload (DESIGN.md §7).

Two jobs, one file:

  verify --site DIR
      Check a payload-shaped tree (the exporter's output dir, or a
      checkout of the data-site branch) against its idx/manifest.json:
      every piece present with matching sha256 + byte size, catalogue
      generation agrees with the manifest, and the dia-index covers
      exactly the manifest's diagram count with every image present
      and hash-true. Pure filesystem, stdlib only. Used by index.yml
      (on the fresh export, before publishing) and by publish-data.yml
      (on the data-site branch, after any push).

  publish --payload DIR [--repo Suydev/jeerag] [--branch data-site]
          [--allow-count-drop] [--message TEXT] [--summary FILE]
      Push the payload to the data-site branch as ONE commit via the
      Git Data API (token from the GITHUB_TOKEN env var — in CI this
      is the workflow's own token; no PAT is involved):
        * drift guard (§7.3): if any published count (chunks,
          questions, files, diagrams, sheets) DROPS versus the live
          manifest and neither --allow-count-drop nor an
          'allow-count-drop' marker in --message is present, abort
          before uploading anything;
        * uploads only files whose content actually changed (git blob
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
          (same generation, same piece hashes), it is a no-op.
"""
import argparse
import base64
import hashlib
import json
import os
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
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
# publish planning (pure — unit-tested)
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
    Returns (uploads, deletes): paths to upload, paths to delete."""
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
# GitHub API (publish only)
# ----------------------------------------------------------------------
class Api:
    def __init__(self, repo: str):
        token = os.environ.get("GITHUB_TOKEN")
        if not token:
            raise SystemExit("GITHUB_TOKEN env var is required for publish")
        self.base = f"https://api.github.com/repos/{repo}"
        self.token = token

    def __call__(self, method, path, payload=None, tries=4):
        url = self.base + path
        data = json.dumps(payload).encode() if payload is not None else None
        last = None
        for i in range(tries):
            req = urllib.request.Request(url, data=data, method=method, headers={
                "Authorization": f"Bearer {self.token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "Content-Type": "application/json",
            })
            try:
                with urllib.request.urlopen(req) as resp:
                    body = resp.read()
                    return json.loads(body) if body else {}
            except urllib.error.HTTPError as e:
                last = f"{method} {path} -> HTTP {e.code}: {e.read()[:200]}"
                if e.code in (403, 429) or e.code >= 500:
                    time.sleep(3 * (i + 1))
                    continue
                raise RuntimeError(last)
        raise RuntimeError(f"{last} (after retries)")


def publish(payload_dir: Path, repo: str, branch: str,
            allow_drop: bool, message: str, summary_path) -> dict:
    api = Api(repo)
    manifest = json.loads((payload_dir / "idx" / "manifest.json").read_text())

    # payload files -> blob shas (bytes kept for upload)
    payload_bytes = {}
    for p in sorted(payload_dir.rglob("*")):
        if p.is_file():
            payload_bytes[str(p.relative_to(payload_dir))] = p.read_bytes()
    payload_files = {rel: blob_sha_of(b) for rel, b in payload_bytes.items()}

    for attempt in (1, 2):
        head = api("GET", f"/git/ref/heads/{branch}")
        head_sha = head["object"]["sha"]
        head_tree = api("GET", f"/git/commits/{head_sha}")["tree"]["sha"]
        root = api("GET", f"/git/trees/{head_tree}")
        site_files = {}
        area_trees = {}
        for e in root["tree"]:
            if e["path"] in PAYLOAD_AREAS and e["type"] == "tree":
                area_trees[e["path"]] = e["sha"]
        for area, tsha in area_trees.items():
            t = api("GET", f"/git/trees/{tsha}?recursive=1")
            if t.get("truncated"):
                raise RuntimeError(f"tree for {area}/ truncated — cannot plan safely")
            for e in t["tree"]:
                if e["type"] == "blob":
                    site_files[f"{area}/{e['path']}"] = e["sha"]

        def site_json(path):
            sha = site_files.get(path)
            if not sha:
                return None
            blob = api("GET", f"/git/blobs/{sha}")
            return json.loads(base64.b64decode(blob["content"]))

        prev_manifest = site_json("idx/manifest.json")
        prev_dia_urls = []
        if prev_manifest:
            dia = site_json(f"idx/{prev_manifest.get('generation')}/dia-index.json")
            if dia:
                prev_dia_urls = [e["url"] for e in dia.get("entries", {}).values()]

        drops = count_drops(manifest, prev_manifest)
        if drops and not allow_drop and "allow-count-drop" not in (message or ""):
            raise SystemExit(
                "DRIFT GUARD: published counts would drop ("
                + "; ".join(drops) + "). If this shrink is intended, "
                "re-run with the allow-count-drop marker.")

        if prev_manifest and data_fingerprint(prev_manifest) == data_fingerprint(manifest):
            summary = {"generation": manifest["generation"],
                       "previousGeneration": prev_manifest.get("generation"),
                       "unchanged": True, "uploads": 0, "uploadBytes": 0,
                       "deletes": 0, "commit": None}
            if summary_path:
                Path(summary_path).write_text(json.dumps(summary, indent=1))
            return summary

        uploads, deletes = compute_changes(
            payload_files, site_files, manifest, prev_manifest, prev_dia_urls)

        def upload(rel):
            body = api("POST", "/git/blobs", {
                "content": base64.b64encode(payload_bytes[rel]).decode(),
                "encoding": "base64"})
            assert body["sha"] == payload_files[rel], f"blob sha mismatch {rel}"
            return {"path": rel, "mode": "100644", "type": "blob",
                    "sha": body["sha"]}

        entries = []
        if uploads:
            with ThreadPoolExecutor(max_workers=8) as ex:
                entries = list(ex.map(upload, uploads))
        entries += [{"path": p, "mode": "100644", "type": "blob", "sha": None}
                    for p in deletes]
        tree = api("POST", "/git/trees", {"base_tree": head_tree, "tree": entries})
        commit = api("POST", "/git/commits", {
            "message": f"Publish browser data {manifest['generation']} "
                       f"(built from {str(manifest.get('builtFromCommit'))[:12]})",
            "tree": tree["sha"], "parents": [head_sha]})
        try:
            api("PATCH", f"/git/refs/heads/{branch}",
                {"sha": commit["sha"], "force": False})
        except RuntimeError:
            if attempt == 1:
                print("branch moved during publish — replanning on fresh head")
                continue
            raise
        summary = {"generation": manifest["generation"],
                   "previousGeneration": (prev_manifest or {}).get("generation"),
                   "unchanged": False, "uploads": len(uploads),
                   "uploadBytes": sum(len(payload_bytes[u]) for u in uploads),
                   "deletes": len(deletes), "commit": commit["sha"]}
        if summary_path:
            Path(summary_path).write_text(json.dumps(summary, indent=1))
        return summary
    raise RuntimeError("publish failed after replan")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("verify")
    v.add_argument("--site", required=True)
    p = sub.add_parser("publish")
    p.add_argument("--payload", required=True)
    p.add_argument("--repo", default="Suydev/jeerag")
    p.add_argument("--branch", default="data-site")
    p.add_argument("--allow-count-drop", action="store_true")
    p.add_argument("--message", default="")
    p.add_argument("--summary", default="")
    args = ap.parse_args()

    if args.cmd == "verify":
        problems = verify_site(Path(args.site))
        if problems:
            print("VERIFY FAILED:")
            for x in problems:
                print(" -", x)
            sys.exit(1)
        print(f"VERIFY OK: {args.site} matches its manifest")
    elif args.cmd == "publish":
        summary = publish(Path(args.payload), args.repo, args.branch,
                          args.allow_count_drop, args.message,
                          args.summary or None)
        print(json.dumps(summary))


if __name__ == "__main__":
    main()
