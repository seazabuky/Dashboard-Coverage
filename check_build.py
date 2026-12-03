#!/usr/bin/env python3
"""Detect dashboard files built from a stale template.

Each built file carries the hash of the template it was built from (dashboard.html,
styles.css and app.js together). This script compares that hash with the current
template folder and checks that the data block is intact.
Exit codes: 0 all current, 1 any stale or damaged, 2 bad arguments.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from dashboard.render import TEMPLATE_FILES, template_hash

HERE = Path(__file__).resolve().parent
META_RE = re.compile(r'<meta name="template-hash" content="([^"]*)">')
DATA_RE = re.compile(r'<script id="dashboard-data" type="application/json">(.*?)</script>', re.S)


def check(path: Path, current: str) -> tuple[bool, str]:
    html = path.read_text(encoding="utf-8", errors="replace")
    m = META_RE.search(html)
    if not m or m.group(1) == "__TEMPLATE_HASH__":
        return False, "no template hash (not a built dashboard, or built by an old script)"
    d = DATA_RE.search(html)
    try:
        data = json.loads(d.group(1)) if d else None
    except json.JSONDecodeError:
        data = None
    if not data or "meta" not in data:
        return False, "data block missing or damaged"
    meta = data["meta"]
    if meta.get("templateHash") != m.group(1):
        return False, "template hash in the page and in the data disagree"
    if m.group(1) != current:
        return False, f"STALE: built from template {m.group(1)}, current template is {current}; rebuild it"
    return True, f"current (period {meta.get('period')}, built {meta.get('built')}, {len(data.get('companies', []))} companies)"


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="check_build.py",
                                description="Detect dashboard HTML files built from a stale template.",
                                epilog="Exit codes: 0 all current, 1 any stale or damaged, 2 bad arguments.")
    p.add_argument("files", nargs="+", metavar="FILE", help="built dashboard HTML file(s)")
    p.add_argument("--template", default=str(HERE / "template"), metavar="DIR",
                   help="current template folder (default: template/ next to this script)")
    args = p.parse_args(argv)
    tpl = Path(args.template)
    missing = [str(tpl / n) for n in TEMPLATE_FILES if not (tpl / n).is_file()]
    missing += [f for f in args.files if not Path(f).is_file()]
    if missing:
        p.error("file not found: " + ", ".join(missing))
    current = template_hash(tpl)
    ok_all = True
    for f in args.files:
        ok, msg = check(Path(f), current)
        ok_all &= ok
        print(f"{'OK   ' if ok else 'FAIL '} {f}: {msg}")
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main())
