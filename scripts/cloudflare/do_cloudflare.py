#!/usr/bin/env python3
"""ONE COMMAND after Suyash fixes the Cloudflare token scope.

  python3 ~/workspace/jeeguru-cloudflare/do_cloudflare.py

Steps: verify token sees the account -> refresh 4 shards
(build_shards.py) -> create missing Pages projects -> direct-upload
each shard via Pages API (surrogate token, never printed) ->
hash-verify live files vs GitHub -> print the .env.production flip
lines. Upload protocol follows wrangler's direct-upload flow
(upload-token JWT, blake3 asset hashes, check-missing, upload,
upsert-hashes, deployment manifest). Proven end-to-end 2026-12-11 (all 4 shards live,
hash-verified). Needs blake3 in /tmp/pylibs. Every step checks
its HTTP status and stops loudly instead of guessing.
"""
import base64, concurrent.futures, hashlib, json, mimetypes, os, subprocess, sys, urllib.request, urllib.error, uuid
from pathlib import Path

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
sys.path.insert(0, "/tmp/pylibs")
from dynamic_credentials import add_surrogate_to_request, read_response_body  # noqa: E402

ROOT = Path(os.environ.get("JEEGURU_CF_WORK",
            Path.home() / "workspace/jeeguru-cloudflare"))
ACCOUNT = os.environ.get("JEEGURU_CF_ACCOUNT", "")  # set in env, never commit
PROJECTS = ["jeeguru-data", "jeeguru-dia", "jeeguru-img-1", "jeeguru-img-2"]
API = "https://api.cloudflare.com/client/v4"

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a): raise RuntimeError("redirect refused")

OPENER = urllib.request.build_opener(NoRedirect())

def call(method, url, payload=None, jwt=None, raw=None, ctype=None):
    data = raw if raw is not None else (json.dumps(payload).encode() if payload is not None else None)
    req = urllib.request.Request(url, data=data, method=method)
    if ctype: req.add_header("Content-Type", ctype)
    elif data: req.add_header("Content-Type", "application/json")
    if jwt: req.add_header("Authorization", f"Bearer {jwt}")
    else: add_surrogate_to_request(req, "custom.cloudflare-api", allowed_hosts=["api.cloudflare.com"])
    try:
        with OPENER.open(req, timeout=300) as r:
            body = read_response_body(r)
            return r.status, json.loads(body) if body else {}
    except urllib.error.HTTPError as e:
        return e.code, read_response_body(e).decode("utf-8", "replace")[:500]

def asset_hash(path: Path) -> str:
    from blake3 import blake3
    b64 = base64.b64encode(path.read_bytes()).decode()
    return blake3((b64 + path.suffix.lstrip(".")).encode()).hexdigest()[:32]

def upload_project(name: str) -> None:
    shard = ROOT / "shards" / name
    files = sorted(p for p in shard.rglob("*") if p.is_file())
    manifest = {"/" + str(p.relative_to(shard)): asset_hash(p) for p in files}
    by_hash = {manifest["/" + str(p.relative_to(shard))]: p for p in files}
    status, body = call("GET", f"{API}/accounts/{ACCOUNT}/pages/projects/{name}/upload-token")
    assert status == 200, (name, "upload-token", status, body)
    jwt = body["result"]["jwt"]
    hashes = sorted(set(manifest.values()))
    missing = []
    for i in range(0, len(hashes), 2000):
        status, body = call("POST", f"{API}/pages/assets/check-missing",
                            {"hashes": hashes[i:i+2000]}, jwt=jwt)
        assert status == 200, (name, "check-missing", status, body)
        missing += body["result"]
    print(f"{name}: {len(files)} files, {len(missing)} to upload")
    # Parallel batches (proven 2026-12-11: sequential 100-file
    # batches take hours for a shard; 8 workers ~2,000 files/min).
    # Retry dropped connections, not just bad statuses.
    batches, batch, size = [], [], 0
    for h in missing:
        p = by_hash[h]
        item = {"key": h, "value": base64.b64encode(p.read_bytes()).decode(),
                "metadata": {"contentType": mimetypes.guess_type(p.name)[0] or "application/octet-stream"},
                "base64": True}
        batch.append(item); size += len(item["value"])
        if size > 30_000_000 or len(batch) >= 100:
            batches.append(batch); batch, size = [], 0
    if batch: batches.append(batch)
    done = [0]
    def flush(b):
        for attempt in range(6):
            try:
                status, body = call("POST", f"{API}/pages/assets/upload", b, jwt=jwt)
            except Exception as e:  # RemoteDisconnected etc.
                status, body = 0, str(e)
            if status == 200:
                done[0] += len(b)
                if done[0] % 2000 < 100:
                    print(f"{name}: uploaded {done[0]}/{len(missing)}", flush=True)
                return
        raise RuntimeError((name, "upload", status, body))
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        list(ex.map(flush, batches))
    for i in range(0, len(hashes), 2000):
        status, body = call("POST", f"{API}/pages/assets/upsert-hashes",
                            {"hashes": hashes[i:i+2000]}, jwt=jwt)
        assert status == 200, (name, "upsert", status, body)
    boundary = uuid.uuid4().hex
    parts = []
    for field, value in (("manifest", json.dumps(manifest)), ("branch", "main")):
        parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"\r\n\r\n{value}\r\n")
    raw = ("".join(parts) + f"--{boundary}--\r\n").encode()
    status, body = call("POST", f"{API}/accounts/{ACCOUNT}/pages/projects/{name}/deployments",
                        raw=raw, ctype=f"multipart/form-data; boundary={boundary}")
    assert status in (200, 201), (name, "deployment", status, body)
    print(f"{name}: deployment created")

def main() -> int:
    if not ACCOUNT:
        print("Set JEEGURU_CF_ACCOUNT (account id) in the environment first.")
        return 2
    status, body = call("GET", f"{API}/accounts")
    if status != 200 or not body.get("result"):
        print("TOKEN STILL BLOCKED: token sees no account. Suyash 2-min fix:")
        print(" dash.cloudflare.com/profile/api-tokens -> edit token -> Pages Edit,")
        print(" Workers Scripts Edit, KV Edit, D1 Edit, R2 Edit, Account Settings Read;")
        print(" Account Resources: Include elixir account; Zone Resources: All zones;")
        print(" reconnect via secure flow. Then rerun this script.")
        return 2
    subprocess.run([sys.executable, str(Path(__file__).parent / "build_shards.py")], check=True)
    status, body = call("GET", f"{API}/accounts/{ACCOUNT}/pages/projects")
    assert status == 200, (status, body)
    existing = {p["name"] for p in body["result"]}
    for name in PROJECTS:
        if name not in existing:
            status, body = call("POST", f"{API}/accounts/{ACCOUNT}/pages/projects",
                                {"name": name, "production_branch": "main"})
            assert status in (200, 201), (name, status, body)
            print(f"created project {name}")
    for name in PROJECTS:
        upload_project(name)
    # Live hash proof: sample from each shard vs GitHub bytes.
    for name in PROJECTS:
        shard = ROOT / "shards" / name
        sample = [p for p in sorted(shard.rglob("*")) if p.is_file() and p.name != "_headers"][:3]
        for p in sample:
            rel = str(p.relative_to(shard))
            with urllib.request.urlopen(f"https://{name}.pages.dev/{rel}", timeout=60) as r:
                live = r.read()
            assert hashlib.sha256(live).hexdigest() == hashlib.sha256(p.read_bytes()).hexdigest(), (name, rel)
            print(f"verified https://{name}.pages.dev/{rel}")
    print("\nFLIP (web/.env.production, then land + manual deploy on Suyash's word):")
    print("VITE_DATA_BASE_URL=https://jeeguru-data.pages.dev/")
    print("VITE_DIA_BASE_URL=https://jeeguru-dia.pages.dev/")
    print("VITE_IMG_BASE_URL=https://jeeguru-img-{shard}.pages.dev/")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
