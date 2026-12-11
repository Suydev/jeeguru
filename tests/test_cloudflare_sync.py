"""Dry tests for scripts/cloudflare/sync_pages.py (no network, no token).

Run: PYTHONPATH=/tmp/pylibs python3 tests/test_cloudflare_sync.py
(blake3 must be importable, as in CI where the workflow installs it.)
"""
import json, sys, tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent
                       / "scripts" / "cloudflare"))
import sync_pages as sp


def make_site(root: Path) -> Path:
    site = root / "site"
    (site / "idx").mkdir(parents=True)
    (site / "idx/manifest.json").write_text('{"generation":"g-test"}')
    (site / "dia").mkdir()
    (site / "dia/a.svg").write_text("<svg/>")
    (site / "img").mkdir()
    (site / "img/0abc.png").write_bytes(b"\x89PNG-1")
    (site / "img/fdef.png").write_bytes(b"\x89PNG-2")
    (site / ".github/workflows").mkdir(parents=True)
    (site / ".github/workflows/x.yml").write_text("name: x")
    return site


def write_previous(root: Path, plans) -> Path:
    prev = root / "prev"
    for p in plans:
        d = prev / p["name"]
        d.mkdir(parents=True)
        (d / "_sync-manifest.json").write_bytes(
            p["entries"][sp.MARKER].data)
    return prev


def main():
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        site = make_site(root)

        # Shard split + skip rules.
        shards = sp.scan_site(site)
        assert "/idx/manifest.json" in shards["jeeguru-data"]
        assert "/dia/a.svg" in shards["jeeguru-dia"]
        assert "/img/0abc.png" in shards["jeeguru-img-1"]
        assert "/img/fdef.png" in shards["jeeguru-img-2"]
        assert not any(".github" in p for s in shards.values() for p in s)

        # First run, no live marker: data shard deployable, dia/img
        # blocked by the png guard (would drop PNG diagrams).
        plans = sp.build_plans(shards, "test", str(root / "none"), False)
        by = {p["name"]: p for p in plans}
        assert not by["jeeguru-data"]["blocked"]
        assert by["jeeguru-dia"]["blocked"]
        assert by["jeeguru-img-1"]["blocked"]

        # Bootstrap markers carrying png entries, then re-plan:
        # png carried, nothing changed, shards unchanged.
        boot = {name: dict(entries) for name, entries in shards.items()}
        boot["jeeguru-dia"]["/png/pyq/q1.png"] = sp.Entry("a" * 32)
        boot["jeeguru-img-1"]["/png/notes/n1.png"] = sp.Entry("b" * 32)
        boot["jeeguru-img-2"]["/png/notes/n2.png"] = sp.Entry("c" * 32)
        boot_plans = [sp.finish_shard(n, boot[n], "boot")
                      for n in sp.PROJECTS]
        prev = write_previous(root, boot_plans)
        plans = sp.build_plans(sp.scan_site(site), "test", str(prev), False)
        by = {p["name"]: p for p in plans}
        assert by["jeeguru-dia"]["carried_png"] == 1
        assert by["jeeguru-img-2"]["carried_png"] == 1
        assert all(p["unchanged"] and p["changed"] == 0
                   and not p["blocked"] for p in plans), plans

        # One file changes: only its shard reports a change.
        (site / "dia/a.svg").write_text("<svg><!--v2--></svg>")
        plans = sp.build_plans(sp.scan_site(site), "test", str(prev), False)
        by = {p["name"]: p for p in plans}
        assert by["jeeguru-dia"]["changed"] == 1
        assert not by["jeeguru-dia"]["unchanged"]
        assert by["jeeguru-data"]["unchanged"]

        # Removed file is counted, marker digest moves.
        (site / "img/0abc.png").unlink()
        plans = sp.build_plans(sp.scan_site(site), "test", str(prev), False)
        by = {p["name"]: p for p in plans}
        assert by["jeeguru-img-1"]["removed"] == 1

        # --only limits the run to named shards (PNG bootstrap must
        # never re-deploy the already-live data shard from stale
        # local folders).
        plans = sp.build_plans(sp.scan_site(site), "test", str(prev),
                               False, only=["jeeguru-dia"])
        assert [p["name"] for p in plans] == ["jeeguru-dia"]

        # Empty/missing source shard is blocked, never deployed
        # (deploying it would wipe the live shard) — even for the
        # data shard and even with --allow-drop-png.
        empty = {name: {} for name in sp.PROJECTS}
        plans = sp.build_plans(empty, "test", str(prev), True)
        assert all(p["blocked"] and p["source_files"] == 0
                   for p in plans)

        # Streaming file hash equals one-shot hash (wrangler scheme).
        big = root / "big.bin"
        big.write_bytes(b"x" * 5_000_001)
        assert sp.asset_hash_file(big) == \
            sp.asset_hash_bytes(big.read_bytes(), "bin")
    print("test_cloudflare_sync: OK")


if __name__ == "__main__":
    main()
