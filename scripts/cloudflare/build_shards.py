#!/usr/bin/env python3
"""Build the 4 Cloudflare Pages shards (free cap: 20,000 files/site,
25 MiB/file). Knowledge page: docs/knowledge/cloudflare-data-host.md

Sources:
  1. data-site branch (source of truth, GitHub Pages payload):
       jeeguru-data   everything except img/ dia/
       jeeguru-dia    dia/
       jeeguru-img-1  img/ first hex digit 0-7
       jeeguru-img-2  img/ first hex digit 8-f
     Every file verified against its git blob SHA-1 from the branch
     tree. Fast path: --from-dir <extracted tarball of data-site>
     copies locally; without it, files download from GitHub Pages
     (resume-safe: matching SHA already on disk = skip).
  2. PNG diagrams (dark-board set, ~/workspace/jeeguru-diagram-png/png):
       png/pyq/*.png   -> jeeguru-dia/png/pyq/
       png/notes/*.png -> jeeguru-img-{1,2}/png/notes/ (first hex digit)
     Verified by sha256 recorded in shards-manifest.json.

Work dir: $JEEGURU_CF_WORK (default ~/workspace/jeeguru-cloudflare);
shards land in <work>/shards/<project>/ with _headers in each.
PNG source: $JEEGURU_PNG_DIR (default ~/workspace/jeeguru-diagram-png/png).
"""
import argparse, concurrent.futures, hashlib, json, os, shutil, subprocess, sys
from pathlib import Path

WORK = Path(os.environ.get("JEEGURU_CF_WORK",
                           Path.home() / "workspace/jeeguru-cloudflare"))
SHARDS = WORK / "shards"
PNG_DIR = Path(os.environ.get("JEEGURU_PNG_DIR",
                              Path.home() / "workspace/jeeguru-diagram-png/png"))
BASE = "https://suydev.github.io/jeeguru/"
SKIP = {".github", ".gitignore", ".nojekyll", ".vercelignore",
        "vercel.json", "scripts"}
HEADERS = ("/*\n  Access-Control-Allow-Origin: *\n"
           "  Cache-Control: public, max-age=31536000, immutable\n"
           "/idx/catalog.json\n  Cache-Control: public, max-age=300\n")
PROJECTS = ("jeeguru-data", "jeeguru-dia", "jeeguru-img-1", "jeeguru-img-2")


def shard_of(path: str) -> str:
    if path.startswith("dia/"):
        return "jeeguru-dia"
    if path.startswith("img/"):
        return "jeeguru-img-1" if path[4:5].lower() in "01234567" else "jeeguru-img-2"
    return "jeeguru-data"


def git_sha(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def fetch_tree() -> list[dict]:
    helper = Path.home() / "workspace/custom-connectors/custom.github-pat/bin/github_api.py"
    out = subprocess.run(
        ["python3", str(helper), "api", "GET",
         "/repos/Suydev/jeeguru/git/trees/data-site?recursive=1"],
        capture_output=True, text=True, timeout=300)
    body = json.loads(out.stdout)["body"]
    assert not body.get("truncated"), "tree truncated"
    return [t for t in body["tree"] if t["type"] == "blob"
            and t["path"].split("/")[0] not in SKIP]


def place(dest: Path, data: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)


def one(args) -> tuple[str, str]:
    t, from_dir = args
    dest = SHARDS / shard_of(t["path"]) / t["path"]
    if dest.exists() and dest.stat().st_size == t["size"] \
            and git_sha(dest.read_bytes()) == t["sha"]:
        return t["path"], "skip"
    if from_dir:
        src = Path(from_dir) / t["path"]
        if not src.exists():
            return t["path"], "FAIL"
        data = src.read_bytes()
    else:
        tmp = dest.with_suffix(dest.suffix + ".part")
        dest.parent.mkdir(parents=True, exist_ok=True)
        r = subprocess.run(["curl", "-sf", "--retry", "5", "--retry-all-errors",
                            "-o", str(tmp), BASE + t["path"]],
                           capture_output=True, timeout=600)
        if r.returncode != 0 or not tmp.exists():
            return t["path"], "FAIL"
        data = tmp.read_bytes()
        tmp.unlink()
    if git_sha(data) != t["sha"]:
        return t["path"], "SHA-MISMATCH"
    place(dest, data)
    return t["path"], "ok"


def add_pngs() -> dict:
    """Copy PNG diagrams into shards; return {shard/relpath: sha256}."""
    hashes = {}
    if not PNG_DIR.exists():
        print(f"PNG dir missing, skipped: {PNG_DIR}")
        return hashes
    for src in sorted(PNG_DIR.rglob("*.png")):
        rel = src.relative_to(PNG_DIR)          # pyq/x.png | notes/x.png
        if rel.parts[0] == "pyq":
            shard = "jeeguru-dia"
        elif rel.parts[0] == "notes":
            # notes names are not hex-first; split by name hash, even halves
            h = hashlib.sha256(src.name.encode()).hexdigest()
            shard = "jeeguru-img-1" if h[0] in "01234567" else "jeeguru-img-2"
        else:
            continue
        dest = SHARDS / shard / "png" / rel
        data = src.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if not (dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest() == digest):
            place(dest, data)
        hashes[f"{shard}/png/{rel}"] = digest
    print(f"PNG diagrams placed: {len(hashes)}")
    return hashes


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--from-dir", help="extracted data-site tarball root")
    args = ap.parse_args()
    blobs = fetch_tree()
    print(f"tree blobs: {len(blobs)}  MB: {sum(t['size'] for t in blobs)/1e6:.1f}")
    counts = {"ok": 0, "skip": 0, "SHA-MISMATCH": 0, "FAIL": 0}
    pending, bad = blobs, []
    for round_no in range(6):
        failed = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=48) as ex:
            for path, status in ex.map(one, [(t, args.from_dir) for t in pending]):
                counts[status] += 1
                if status in ("SHA-MISMATCH", "FAIL"):
                    failed.append(path)
        print(f"round {round_no}: failed {len(failed)}", flush=True)
        bad = failed
        if not failed:
            break
        by_path = {t["path"]: t for t in blobs}
        pending = [by_path[p] for p in failed]
    for part in SHARDS.rglob("*.part"):  # leftovers of killed downloads
        part.unlink()
    png_hashes = add_pngs()
    # Prune stale files (old generations seeded earlier): shard must
    # contain exactly tree files + PNGs + _headers, nothing else.
    expected = {f"{shard_of(t['path'])}/{t['path']}" for t in blobs}
    expected |= set(png_hashes) | {f"{n}/_headers" for n in PROJECTS}
    pruned = 0
    for f in SHARDS.rglob("*"):
        if f.is_file() and str(f.relative_to(SHARDS)) not in expected:
            f.unlink(); pruned += 1
    print(f"pruned stale files: {pruned}")
    summary = {}
    for name in PROJECTS:
        d = SHARDS / name
        d.mkdir(parents=True, exist_ok=True)
        (d / "_headers").write_text(HEADERS)
        files = [p for p in d.rglob("*") if p.is_file()]
        over = [str(p.relative_to(d)) for p in files
                if p.stat().st_size > 25 * 1024 * 1024]
        summary[name] = {"files": len(files),
                         "mb": round(sum(p.stat().st_size for p in files) / 1e6, 1),
                         "over_25mib": over}
        print(f"{name}: {len(files)} files, {summary[name]['mb']} MB, over25MiB={over}")
        assert len(files) <= 20000 and not over, name
    print("counts", counts, "bad", bad[:10])
    (WORK / "shards-manifest.json").write_text(json.dumps(
        {"blobs": len(blobs), "counts": counts, "bad": bad,
         "shards": summary, "png_sha256": png_hashes}, indent=1))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
