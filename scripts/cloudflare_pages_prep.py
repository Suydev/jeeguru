#!/usr/bin/env python3
"""Cloudflare Pages prep for the jeeguru data site (2026-12-10).

Stdlib only. Three jobs, none of which need a Cloudflare account:

  audit --site DIR
      Count files + sizes in a data-site tree and check them against
      Cloudflare Pages free-plan limits (20,000 files per site,
      25 MiB per file — developers.cloudflare.com/pages/platform/limits).
      Prints the split plan: which top-level areas go to which Pages
      project so every project stays under the file cap.

  headers --out DIR
      Write the _headers file for a Pages project: CORS open (study
      data is public), long cache for content-hashed pieces and
      figures, short cache for the manifest/catalogue so updates
      arrive quickly. Pages already sends Access-Control-Allow-Origin: *
      by default; stating it keeps behaviour identical if defaults move.

  deploy-plan --site DIR
      Print (never run) the exact wrangler direct-upload commands for
      each split project, after the account is connected. Running them
      needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID in the
      environment of whoever runs them; this script never reads,
      prints or stores token values.
"""
import argparse
import sys
from pathlib import Path

FREE_FILE_CAP = 20_000
MAX_FILE_BYTES = 25 * 1024 * 1024  # 25 MiB
# Areas that can move to their own Pages project (app config:
# VITE_IMG_BASE_URL / VITE_DIA_BASE_URL in web/src/lib/dataHost.ts).
SPLIT_AREAS = ("img", "dia")
SKIP_NAMES = {".git", ".github", ".nojekyll", ".vercelignore", "vercel.json"}


def audit_site(root: Path) -> dict:
    areas: dict[str, dict] = {}
    oversize: list[tuple[str, int]] = []
    total_files = 0
    total_bytes = 0
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(root)
        if rel.parts[0] in SKIP_NAMES:
            continue
        size = path.stat().st_size
        area = rel.parts[0] if len(rel.parts) > 1 else "(root)"
        slot = areas.setdefault(area, {"files": 0, "bytes": 0})
        slot["files"] += 1
        slot["bytes"] += size
        total_files += 1
        total_bytes += size
        if size > MAX_FILE_BYTES:
            oversize.append((str(rel), size))
    return {
        "areas": areas,
        "total_files": total_files,
        "total_bytes": total_bytes,
        "oversize": oversize,
    }


def split_plan(audit: dict) -> list[dict]:
    """Group areas into Pages projects, each under the free file cap."""
    areas = audit["areas"]
    projects: list[dict] = []
    main_files = sum(
        v["files"] for k, v in areas.items() if k not in SPLIT_AREAS
    )
    projects.append(
        {"name": "jeeguru-data", "areas": ["(everything except img/, dia/)"],
         "files": main_files}
    )
    for area in SPLIT_AREAS:
        files = areas.get(area, {"files": 0})["files"]
        if files == 0:
            continue
        # One project per split area; shard further only if a single
        # area alone passes the cap (img/ is the candidate).
        shards = (files + FREE_FILE_CAP - 1) // FREE_FILE_CAP
        for i in range(shards):
            projects.append(
                {
                    "name": f"jeeguru-{area}" if shards == 1 else f"jeeguru-{area}-{i + 1}",
                    "areas": [area + "/"] if shards == 1 else [f"{area}/ shard {i + 1}/{shards}"],
                    "files": min(FREE_FILE_CAP, files - i * FREE_FILE_CAP),
                }
            )
    return projects


HEADERS = """# JEE Guru study data on Cloudflare Pages (public, read-only).
# Content-hashed pieces and figures never change under one name:
# cache them for a year. Manifest/catalogue change on publish:
# revalidate quickly so students pick up new data.
/*
  Access-Control-Allow-Origin: *
  X-Content-Type-Options: nosniff
/idx/*
  Cache-Control: public, max-age=31536000, immutable
/bank/*
  Cache-Control: public, max-age=31536000, immutable
/text/*
  Cache-Control: public, max-age=31536000, immutable
/sheets/*
  Cache-Control: public, max-age=31536000, immutable
/img/*
  Cache-Control: public, max-age=31536000, immutable
/dia/*
  Cache-Control: public, max-age=31536000, immutable
/idx/manifest.json
  Cache-Control: public, max-age=300, must-revalidate
/idx/catalog.json
  Cache-Control: public, max-age=300, must-revalidate
"""


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("audit", "deploy-plan"):
        p = sub.add_parser(name)
        p.add_argument("--site", required=True)
    p = sub.add_parser("headers")
    p.add_argument("--out", required=True)
    args = ap.parse_args()

    if args.cmd == "headers":
        out = Path(args.out)
        out.mkdir(parents=True, exist_ok=True)
        (out / "_headers").write_text(HEADERS)
        print(f"wrote {out / '_headers'}")
        return 0

    root = Path(args.site)
    if not root.is_dir():
        print(f"no such directory: {root}", file=sys.stderr)
        return 2
    audit = audit_site(root)
    print(f"files: {audit['total_files']}  size: {audit['total_bytes'] / 1e6:.1f} MB")
    for area, v in sorted(audit["areas"].items()):
        print(f"  {area}: {v['files']} files, {v['bytes'] / 1e6:.1f} MB")
    if audit["oversize"]:
        print("OVER 25 MiB single-file limit (must split or shrink):")
        for name, size in audit["oversize"]:
            print(f"  {name}: {size / 1048576:.1f} MiB")
    else:
        print("single-file limit: OK (nothing over 25 MiB)")
    print("split plan (free plan cap 20,000 files per Pages project):")
    for proj in split_plan(audit):
        flag = "OK" if proj["files"] <= FREE_FILE_CAP else "OVER CAP"
        print(f"  {proj['name']}: {proj['files']} files [{flag}] <- {', '.join(proj['areas'])}")
    if args.cmd == "deploy-plan":
        print("\ncommands to run AFTER the Cloudflare account is connected")
        print("(token + account id come from the environment, never chat):")
        for proj in split_plan(audit):
            print(
                f"  npx wrangler pages deploy <{proj['name']}-dir> "
                f"--project-name={proj['name']} --branch=main"
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
