#!/usr/bin/env python3
"""Auto-sync the data-site payload to the 4 Cloudflare Pages shards.

Knowledge page: docs/knowledge/cloudflare-data-host.md (Auto-sync).

How "only changed files" works: Cloudflare Pages direct upload is
content-addressed. We build each shard's full file list (path ->
blake3 asset hash, wrangler's scheme), ask Cloudflare which hashes
it does not have yet (check-missing), upload ONLY those, then create
a deployment pointing at the full list. Unchanged files are never
re-uploaded; a shard whose list is identical to the live one gets no
new deployment at all.

Each shard carries a `/_sync-manifest.json` marker listing its file
hashes. The next run reads the live marker to (a) count changed /
removed files, (b) skip unchanged shards, and (c) carry over `png/`
diagram entries, which live only on Cloudflare (they are not on the
data-site branch) — carried entries need no local file because their
hashes are already uploaded. Safety guards: a dia/img shard with no
live marker and no local png/ files is NOT deployed (it would drop
the PNG diagrams) unless --allow-drop-png is given; bootstrap once
from the local shard folders with --from-shards. A shard whose
source folder is empty/missing is never deployed either (it would
wipe the live shard), and --only <shard> (repeatable) limits a run
to named shards — the PNG bootstrap uses it so the already-live
jeeguru-data shard is never re-deployed from stale local folders.

Usage:
  # CI (token in env, never in chat / never committed):
  CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
    python3 scripts/cloudflare/sync_pages.py --site site
  # Dry plan, no token, no changes:
  python3 scripts/cloudflare/sync_pages.py --site site --dry-run
  # One-time bootstrap from local shard folders (includes png/):
  python3 scripts/cloudflare/sync_pages.py \
    --from-shards ~/workspace/jeeguru-cloudflare/shards
  # Muse local run via the registered connector (no token in env):
  JEEGURU_CF_CONNECTOR=1 JEEGURU_CF_ACCOUNT=<id> \
    python3 scripts/cloudflare/sync_pages.py --site <data-site dir>

Exit codes: 0 ok / skipped-with-warning, 1 failure, 2 usage.
"""
import argparse, base64, concurrent.futures, hashlib, json, mimetypes
import os, sys, time, urllib.error, urllib.request, uuid
from pathlib import Path

PROJECTS = ("jeeguru-data", "jeeguru-dia", "jeeguru-img-1", "jeeguru-img-2")
SKIP_TOP = {".github", ".git", ".gitignore", ".nojekyll",
            ".vercelignore", "vercel.json", "scripts"}
HEADERS = ("/*\n  Access-Control-Allow-Origin: *\n"
           "  Cache-Control: public, max-age=31536000, immutable\n"
           "/idx/catalog.json\n  Cache-Control: public, max-age=300\n")
MARKER = "/_sync-manifest.json"
CARRY_PREFIXES = ("/png/",)
API = "https://api.cloudflare.com/client/v4"
MAX_FILES, MAX_BYTES = 20000, 25 * 1024 * 1024


def shard_of(path: str) -> str:
    if path.startswith("dia/"):
        return "jeeguru-dia"
    if path.startswith("img/"):
        return "jeeguru-img-1" if path[4:5].lower() in "01234567" else "jeeguru-img-2"
    return "jeeguru-data"


def asset_hash_bytes(data: bytes, suffix: str) -> str:
    from blake3 import blake3
    b64 = base64.b64encode(data).decode()
    return blake3((b64 + suffix.lstrip(".")).encode()).hexdigest()[:32]


def asset_hash_file(path: Path) -> str:
    """Wrangler hash: blake3(base64(content) + extension)[:32].
    Streamed in 3-byte-aligned chunks so big files stay out of RAM."""
    from blake3 import blake3
    h = blake3()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(3 * 1024 * 1024)
            if not chunk:
                break
            h.update(base64.b64encode(chunk))
    h.update(path.suffix.lstrip(".").encode())
    return h.hexdigest()[:32]


class Entry:
    __slots__ = ("hash", "local", "data", "size")
    def __init__(self, hash_, local=None, data=None, size=0):
        self.hash, self.local, self.data, self.size = hash_, local, data, size


def _hash_all(jobs: list) -> list:
    """jobs: [(shard, url_path, Path)] -> [(shard, url_path, Entry)].
    Parallel: hashing tens of thousands of small files is IO-bound."""
    def one(job):
        shard, url_path, p = job
        return shard, url_path, Entry(asset_hash_file(p), local=p,
                                      size=p.stat().st_size)
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as ex:
        return list(ex.map(one, jobs))


def scan_site(site: Path) -> dict:
    """data-site checkout -> {shard: {url_path: Entry}}"""
    jobs = []
    for p in sorted(site.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(site).as_posix()
        if rel.split("/")[0] in SKIP_TOP:
            continue
        jobs.append((shard_of(rel), "/" + rel, p))
    shards = {name: {} for name in PROJECTS}
    for shard, url_path, entry in _hash_all(jobs):
        shards[shard][url_path] = entry
    return shards


def scan_shards(root: Path) -> dict:
    """Local shard folders (bootstrap; already split, includes png/)."""
    jobs = []
    for name in PROJECTS:
        d = root / name
        if d.is_dir():
            for p in sorted(d.rglob("*")):
                if p.is_file():
                    rel = "/" + p.relative_to(d).as_posix()
                    if rel != MARKER:
                        jobs.append((name, rel, p))
    shards = {name: {} for name in PROJECTS}
    for shard, url_path, entry in _hash_all(jobs):
        shards[shard][url_path] = entry
    return shards


def finish_shard(name: str, entries: dict, source: str) -> dict:
    """Add _headers + marker; return plan dict for one shard."""
    entries = dict(entries)
    entries["/_headers"] = Entry(
        asset_hash_bytes(HEADERS.encode(), ""), data=HEADERS.encode(),
        size=len(HEADERS))
    listing = {path: e.hash for path, e in sorted(entries.items())}
    digest = hashlib.sha256(
        json.dumps(listing, sort_keys=True).encode()).hexdigest()
    marker = json.dumps(
        {"format": "jeeguru-cf-sync-v1", "shard": name, "source": source,
         "manifest_sha256": digest, "entries": listing},
        sort_keys=True).encode()
    entries[MARKER] = Entry(asset_hash_bytes(marker, "json"),
                            data=marker, size=len(marker))
    over = [p for p, e in entries.items() if e.size > MAX_BYTES]
    assert len(entries) <= MAX_FILES, f"{name}: {len(entries)} files > cap"
    assert not over, f"{name}: over 25MiB: {over[:5]}"
    return {"name": name, "entries": entries, "digest": digest,
            "files": len(entries),
            "bytes": sum(e.size for e in entries.values())}


def fetch_previous(name: str, previous_dir: str | None) -> dict | None:
    """Live marker (or a local copy for tests) -> marker dict or None."""
    try:
        if previous_dir:
            raw = (Path(previous_dir) / name / "_sync-manifest.json").read_bytes()
        else:
            url = f"https://{name}.pages.dev{MARKER}?v={int(time.time())}"
            req = urllib.request.Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "jeeguru-cf-sync"})
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read()
        marker = json.loads(raw)
        assert marker.get("format") == "jeeguru-cf-sync-v1"
        return marker
    except Exception as e:  # 404 before bootstrap, offline, bad JSON
        print(f"{name}: no live sync marker ({type(e).__name__})")
        return None


def build_plans(shards: dict, source: str, previous_dir, allow_drop_png,
                only=None):
    plans = []
    for name in PROJECTS:
        if only and name not in only:
            continue
        source_files = len(shards[name])
        entries = dict(shards[name])
        prev = fetch_previous(name, previous_dir)
        prev_entries = (prev or {}).get("entries", {})
        carried = 0
        for path, h in prev_entries.items():
            if path.startswith(CARRY_PREFIXES) and path not in entries:
                entries[path] = Entry(h)  # already on Cloudflare
                carried += 1
        has_png = any(p.startswith(CARRY_PREFIXES) for p in entries)
        plan = finish_shard(name, entries, source)
        new_listing = {p: e.hash for p, e in plan["entries"].items()
                       if p != MARKER}
        plan["previous"] = prev
        plan["carried_png"] = carried
        plan["changed"] = sum(1 for p, h in new_listing.items()
                              if prev_entries.get(p) != h)
        plan["removed"] = sum(1 for p in prev_entries
                              if p not in new_listing)
        plan["unchanged"] = bool(prev) and \
            prev.get("manifest_sha256") == plan["digest"]
        plan["source_files"] = source_files
        # Empty source = missing folder / bad checkout: deploying it
        # would wipe the live shard. Blocked even with
        # --allow-drop-png; there is no safe empty deployment.
        plan["blocked"] = (source_files == 0 or
                           (name != "jeeguru-data" and not has_png
                            and not allow_drop_png))
        plans.append(plan)
    return plans


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):
        raise RuntimeError("redirect refused")


OPENER = urllib.request.build_opener(NoRedirect())


def call(method, url, payload=None, jwt=None, raw=None, ctype=None):
    data = raw if raw is not None else (
        json.dumps(payload).encode() if payload is not None else None)
    req = urllib.request.Request(url, data=data, method=method)
    if ctype:
        req.add_header("Content-Type", ctype)
    elif data:
        req.add_header("Content-Type", "application/json")
    if jwt:
        req.add_header("Authorization", f"Bearer {jwt}")
    elif os.environ.get("JEEGURU_CF_CONNECTOR") == "1":
        sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
        from dynamic_credentials import add_surrogate_to_request
        add_surrogate_to_request(req, "custom.cloudflare-api",
                                 allowed_hosts=["api.cloudflare.com"])
    else:
        req.add_header("Authorization",
                       f"Bearer {os.environ['CLOUDFLARE_API_TOKEN']}")
    for attempt in range(3):
        try:
            with OPENER.open(req, timeout=300) as r:
                body = r.read()
                return r.status, json.loads(body) if body else {}
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:500]
            if e.code < 500 or attempt == 2:
                return e.code, body
        except Exception:
            if attempt == 2:
                raise
        time.sleep(2 * (attempt + 1))


def deploy(plan: dict, account: str) -> None:
    name, entries = plan["name"], plan["entries"]
    status, body = call(
        "GET", f"{API}/accounts/{account}/pages/projects/{name}/upload-token")
    assert status == 200, (name, "upload-token", status, body)
    jwt = body["result"]["jwt"]
    by_hash = {}
    for path, e in entries.items():
        by_hash.setdefault(e.hash, (path, e))
    hashes = sorted(by_hash)
    missing = []
    for i in range(0, len(hashes), 2000):
        status, body = call("POST", f"{API}/pages/assets/check-missing",
                            {"hashes": hashes[i:i + 2000]}, jwt=jwt)
        assert status == 200, (name, "check-missing", status, body)
        missing += body["result"]
    print(f"{name}: {len(entries)} files, {len(missing)} to upload "
          f"(changed vs live marker: {plan['changed']}, "
          f"removed: {plan['removed']}, carried png: {plan['carried_png']})")
    batches, batch, size = [], [], 0
    for h in missing:
        path, e = by_hash[h]
        data = e.data if e.data is not None else (
            e.local.read_bytes() if e.local else None)
        assert data is not None, (
            f"{name}{path}: hash missing on Cloudflare but no local file "
            "(carried png lost?) — aborting before deployment")
        item = {"key": h, "value": base64.b64encode(data).decode(),
                "metadata": {"contentType":
                             mimetypes.guess_type(path)[0]
                             or "application/octet-stream"},
                "base64": True}
        batch.append(item)
        size += len(item["value"])
        if size > 30_000_000 or len(batch) >= 100:
            batches.append(batch)
            batch, size = [], 0
    if batch:
        batches.append(batch)

    def flush(b):
        status, body = call("POST", f"{API}/pages/assets/upload", b, jwt=jwt)
        assert status == 200, (name, "upload", status, body)

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        list(ex.map(flush, batches))
    for i in range(0, len(hashes), 2000):
        status, body = call("POST", f"{API}/pages/assets/upsert-hashes",
                            {"hashes": hashes[i:i + 2000]}, jwt=jwt)
        assert status == 200, (name, "upsert-hashes", status, body)
    manifest = {path: e.hash for path, e in entries.items()}
    boundary = uuid.uuid4().hex
    parts = [f"--{boundary}\r\nContent-Disposition: form-data; "
             f"name=\"{field}\"\r\n\r\n{value}\r\n"
             for field, value in (("manifest", json.dumps(manifest)),
                                  ("branch", "main"))]
    raw = ("".join(parts) + f"--{boundary}--\r\n").encode()
    status, body = call(
        "POST", f"{API}/accounts/{account}/pages/projects/{name}/deployments",
        raw=raw, ctype=f"multipart/form-data; boundary={boundary}")
    assert status in (200, 201), (name, "deployment", status, body)
    print(f"{name}: deployment created")


def verify_live(plans, site: Path | None, timeout=300) -> None:
    """Poll live markers until they match; check idx generation too."""
    want = {p["name"]: p["digest"] for p in plans if not p["blocked"]}
    deadline = time.time() + timeout
    while time.time() < deadline:
        ok = True
        for name, digest in want.items():
            live = fetch_previous(name, None)
            if not live or live.get("manifest_sha256") != digest:
                ok = False
        if ok:
            break
        time.sleep(10)
    else:
        raise AssertionError(f"live markers did not match within {timeout}s")
    print("live markers match:", ", ".join(sorted(want)))
    if site and (site / "idx/manifest.json").exists():
        local = json.loads((site / "idx/manifest.json").read_text())
        url = f"https://jeeguru-data.pages.dev/idx/manifest.json?v={int(time.time())}"
        req = urllib.request.Request(url, headers={"User-Agent": "jeeguru-cf-sync"})
        with urllib.request.urlopen(req, timeout=30) as r:
            live = json.loads(r.read())
        assert live.get("generation") == local.get("generation"), (
            "generation", live.get("generation"), local.get("generation"))
        pieces = {p["id"]: p for p in live["pieces"]}
        req = urllib.request.Request(
            "https://jeeguru-data.pages.dev/idx/catalog.json",
            headers={"User-Agent": "jeeguru-cf-sync"})
        with urllib.request.urlopen(req, timeout=30) as r:
            catalog = r.read()
        assert hashlib.sha256(catalog).hexdigest() == \
            pieces["catalog"]["sha256"], "catalog sha256"
        print(f"idx manifest live: {live['generation']}, catalog hash OK")


def main() -> int:
    ap = argparse.ArgumentParser()
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--site", help="data-site branch checkout dir")
    src.add_argument("--from-shards", help="local shard folders (bootstrap)")
    ap.add_argument("--dry-run", action="store_true",
                    help="plan only: no token, no upload, no deployment")
    ap.add_argument("--allow-missing-token", action="store_true",
                    help="warn and exit 0 if no token (CI before secret setup)")
    ap.add_argument("--allow-drop-png", action="store_true",
                    help="deploy dia/img even if png/ would be dropped")
    ap.add_argument("--only", action="append", choices=PROJECTS,
                    metavar="SHARD",
                    help="limit the run to this shard (repeatable); "
                         "other shards are not planned or deployed")
    ap.add_argument("--previous-dir",
                    help="read live markers from local dirs (tests)")
    ap.add_argument("--source", default=os.environ.get("GITHUB_SHA", "manual"))
    ap.add_argument("--summary", help="write plan summary JSON here")
    args = ap.parse_args()

    site = Path(args.site) if args.site else None
    shards = scan_site(site) if site else scan_shards(Path(args.from_shards))
    plans = build_plans(shards, args.source, args.previous_dir,
                        args.allow_drop_png, only=args.only)
    for p in plans:
        state = ("BLOCKED (empty source)" if p["source_files"] == 0 else
                 "BLOCKED (png guard)" if p["blocked"] else
                 "unchanged, skip" if p["unchanged"] else "deploy")
        print(f"{p['name']}: {p['files']} files, {p['bytes']/1e6:.1f} MB, "
              f"changed {p['changed']}, removed {p['removed']}, "
              f"carried png {p['carried_png']} -> {state}")
    if args.summary:
        Path(args.summary).write_text(json.dumps(
            [{k: p[k] for k in ("name", "files", "bytes", "changed",
                                "removed", "carried_png", "unchanged",
                                "blocked", "source_files", "digest")}
             for p in plans],
            indent=1))
    if args.dry_run:
        print("dry-run: nothing uploaded")
        return 0
    todo = [p for p in plans if not p["unchanged"] and not p["blocked"]]
    for p in plans:
        if p["blocked"] and p["source_files"] == 0:
            print(f"::warning::{p['name']} skipped: source folder is "
                  "empty or missing — deploying it would wipe the "
                  "live shard")
        elif p["blocked"]:
            print(f"::warning::{p['name']} skipped: no live sync marker and "
                  "no local png/ — bootstrap once with --from-shards so "
                  "PNG diagrams are carried, not dropped")
    if not todo:
        print("all shards unchanged or blocked; nothing to deploy")
        return 0
    account = (os.environ.get("CLOUDFLARE_ACCOUNT_ID")
               or os.environ.get("JEEGURU_CF_ACCOUNT", ""))
    has_token = bool(os.environ.get("CLOUDFLARE_API_TOKEN")) or \
        os.environ.get("JEEGURU_CF_CONNECTOR") == "1"
    if not has_token or not account:
        msg = ("Cloudflare sync skipped: set GitHub secrets "
               "CLOUDFLARE_API_TOKEN (Pages Edit) and "
               "CLOUDFLARE_ACCOUNT_ID — see "
               "docs/knowledge/cloudflare-data-host.md")
        if args.allow_missing_token:
            print(f"::warning::{msg}")
            return 0
        print(msg)
        return 2
    for p in todo:
        deploy(p, account)
    verify_live([p for p in plans if not p["blocked"]], site)
    print("Cloudflare sync OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
