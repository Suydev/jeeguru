#!/usr/bin/env python3
"""Knowledge-base freshness checker (structure only, no prose judgement).

Verifies:
1. Every repo path named in CLAUDE.md / AGENTS.md / docs/knowledge/*.md
   (backticked, path-like) exists in the checkout.
2. Every key module (root .py, jeeguru/*.py, web/src/lib/*,
   web/src/components/* dirs, docs/*.md, scripts/*.py) is mentioned by
   name somewhere in the KB — new modules get flagged until documented.

Usage: python3 scripts/check_knowledge_base.py [--root PATH]
Exit 0 = KB fresh; 1 = drift found (details printed).
"""
import argparse
import os
import re
import sys

KB_FILES = ["CLAUDE.md", "AGENTS.md"]
KB_DIR = "docs/knowledge"
# Backticked tokens that are not repo paths.
IGNORE_TOKENS = {
    "memory.md", "soul.md", "user.md", "study.md", "agents.md",
    # data-site branch folders + repo slug + relative folder names:
    "Suydev/jeeguru", "img/", "dia/", "idx/", "text/", "bank/",
    "figures/", "docs/knowledge/",
}
PATH_RE = re.compile(r"`([^`\n]+)`")


def kb_texts(root):
    texts = {}
    for rel in KB_FILES:
        p = os.path.join(root, rel)
        if os.path.exists(p):
            texts[rel] = open(p, encoding="utf-8").read()
    d = os.path.join(root, KB_DIR)
    if os.path.isdir(d):
        for name in sorted(os.listdir(d)):
            if name.endswith(".md"):
                rel = f"{KB_DIR}/{name}"
                texts[rel] = open(os.path.join(d, name), encoding="utf-8").read()
    return texts


def looks_like_path(tok):
    if tok in IGNORE_TOKENS or " " in tok or "*" in tok or "<" in tok:
        return False
    if tok.startswith(("http", "JEEGURU", "JEERAG", "_", "drive.")):
        return False
    # Site routes (/privacy, /api/...) and npm package names
    # (@sqlite.org/sqlite-wasm) are not repo paths.
    # Home-folder paths (~/workspace/...) live outside the repo.
    if tok.startswith(("/", "@", "~")):
        return False
    if "/" in tok:
        return True
    return bool(re.search(r"\.(py|ts|tsx|md|json|yml|yaml|sql|toml|css|html)$", tok))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    root = ap.parse_args().root
    texts = kb_texts(root)
    if "CLAUDE.md" not in texts:
        print("FAIL: CLAUDE.md missing at repo root")
        return 1
    problems = []

    # 1. Named paths exist. Bare filenames resolve if found anywhere key.
    basenames = set()
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in {".git", "node_modules"}]
        basenames.update(filenames)
    for rel, text in texts.items():
        for tok in PATH_RE.findall(text):
            tok = tok.strip().rstrip(".,;:")
            if not looks_like_path(tok):
                continue
            if "/" in tok:
                if not os.path.exists(os.path.join(root, tok.rstrip("/"))):
                    problems.append(f"{rel}: named path missing: {tok}")
            elif tok not in basenames:
                problems.append(f"{rel}: named file not found anywhere: {tok}")

    # 2. Key modules mentioned by name.
    joined = "\n".join(texts.values())
    key = []
    for name in sorted(os.listdir(root)):
        if name.endswith(".py"):
            key.append(name)
    for sub, exts in [("jeeguru", (".py",)), ("scripts", (".py",)),
                      ("docs", (".md",)), ("web/src/lib", (".ts", ".tsx"))]:
        d = os.path.join(root, sub)
        if os.path.isdir(d):
            key += [n for n in sorted(os.listdir(d)) if n.endswith(exts)]
    comp = os.path.join(root, "web/src/components")
    if os.path.isdir(comp):
        key += [n for n in sorted(os.listdir(comp))
                if os.path.isdir(os.path.join(comp, n))]
    for name in key:
        if name not in joined:
            problems.append(f"undocumented module (add to CLAUDE.md): {name}")

    if problems:
        print(f"KB DRIFT ({len(problems)}):")
        for p in problems:
            print(" -", p)
        return 1
    print(f"KB fresh: {len(texts)} KB files, all named paths exist, "
          f"{len(key)} key modules documented.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
