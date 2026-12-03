"""Fills the template and writes the build outputs.

Outputs for one month (default folder dist/<YYYY-MM>/):

    coverage-dashboard-YYYY-MM.html                 the dashboard (one self-contained file)
    coverage-dashboard-YYYY-MM-summary.json         totals only, used by next month's check
    coverage-dashboard-YYYY-MM-build-log.txt        everything the build printed
    coverage-dashboard-YYYY-MM-mitre-issues.csv     only when there are issues (internal)
    coverage-dashboard-YYYY-MM-usecase-issues.csv   only when there are issues (internal)
"""
from __future__ import annotations

import base64
import csv
import gzip
import hashlib
import json
from pathlib import Path

from .parsing import Period
from .report import Report

# Template files, in the order they are hashed. Changing any of them makes older
# builds "stale" for check_build.py.
TEMPLATE_FILES = ("dashboard.html", "styles.css", "app.js")
STYLES_PLACEHOLDER = "/*__STYLES__*/"
APP_PLACEHOLDER = "/*__APP__*/"
DATA_PLACEHOLDER = "__DASHBOARD_DATA__"
HASH_PLACEHOLDER = "__TEMPLATE_HASH__"
SIZE_WARN_BYTES = 1_000_000


def template_hash(template_dir: Path) -> str:
    h = hashlib.sha256()
    for name in TEMPLATE_FILES:
        h.update(name.encode())
        h.update((template_dir / name).read_bytes())
    return h.hexdigest()[:16]


def check_template(template_dir: Path, report: Report) -> bool:
    missing = [n for n in TEMPLATE_FILES if not (template_dir / n).is_file()]
    if missing:
        report.block(f"template folder {template_dir} is missing: {', '.join(missing)}")
    return not missing


def pack_assets(data: dict) -> dict:
    """Move each company's asset rows into one gzip + base64 string (data.assets.packed).

    The asset list is most of the file (about 0.9 MB of JSON at 25k devices, 0.2 MB packed),
    so it travels compressed and the browser unpacks it with DecompressionStream.
    mtime=0 keeps the output identical for identical input, so builds can be diffed.
    """
    rows = {c["code"]: c["assets"] for c in data["companies"]}
    packed = base64.b64encode(gzip.compress(json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                                            compresslevel=9, mtime=0)).decode("ascii")
    out = dict(data)
    out["companies"] = [{k: v for k, v in c.items() if k != "assets"} for c in data["companies"]]
    out["assets"] = dict(data["assets"], packed=packed)
    return out


def render_html(template_dir: Path, data: dict, report: Report) -> str | None:
    shell = (template_dir / "dashboard.html").read_text(encoding="utf-8")
    styles = (template_dir / "styles.css").read_text(encoding="utf-8")
    app = (template_dir / "app.js").read_text(encoding="utf-8")
    if "</script" in app.lower() or "</style" in styles.lower():
        report.block("app.js or styles.css contains a closing </script> or </style> tag")
        return None
    for ph in (STYLES_PLACEHOLDER, APP_PLACEHOLDER, DATA_PLACEHOLDER, HASH_PLACEHOLDER):
        if shell.count(ph) != 1:
            report.block(f"template/dashboard.html must contain {ph} exactly once")
            return None
    html = shell.replace(STYLES_PLACEHOLDER, styles).replace(APP_PLACEHOLDER, app)
    for ph in (DATA_PLACEHOLDER, HASH_PLACEHOLDER):
        if html.count(ph) != 1:
            report.block(f"{ph} must not appear in styles.css or app.js")
            return None
    payload = json.dumps(pack_assets(data), ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    html = html.replace(DATA_PLACEHOLDER, payload).replace(HASH_PLACEHOLDER, data["meta"]["templateHash"])
    size = len(html.encode("utf-8"))
    if size > SIZE_WARN_BYTES:
        report.warn(f"output is {size / 1e6:.2f} MB, above the ~1 MB target")
    report.say(f"dashboard size {size / 1024:.0f} KB")
    return html


# ---------------------------------------------------------------- output paths

def output_path(out_arg: str | None, period: Period) -> Path:
    """Default dist/<YYYY-MM>/coverage-dashboard-YYYY-MM.html; --out may be a file or a folder."""
    name = f"coverage-dashboard-{period.key}.html"
    if not out_arg:
        return Path("dist") / period.key / name
    out = Path(out_arg)
    return out / name if out.is_dir() or out_arg.endswith(("/", "\\")) else out


def side_path(out: Path, suffix: str, ext: str) -> Path:
    return out.with_name(f"{out.stem}-{suffix}.{ext}")


def write_issues(out: Path, suffix: str, rows: list[dict], report: Report) -> None:
    path = side_path(out, suffix, "csv")
    if rows:
        with path.open("w", newline="", encoding="utf-8-sig") as fh:
            w = csv.DictWriter(fh, fieldnames=list(rows[0]))
            w.writeheader()
            w.writerows(rows)
        report.say(f"wrote {path} ({len(rows):,} rows; keep it internal)")
    elif path.exists():
        path.unlink()


# ---------------------------------------------------------------- month-over-month check

def summary(data: dict) -> dict:
    """Totals only (codes, never names), so next month's build can compare against them."""
    uc = data["group"]["usecases"] is not None  # null when settings.json use_cases is false
    return {
        "period": data["meta"]["period"],
        "built": data["meta"]["built"],
        "group": {"companies": data["group"]["companies"],
                  "devices": data["group"]["devices"]["current"],
                  "usecases": data["group"]["usecases"]["current"] if uc else None,
                  "lines": len(data["meta"]["layers"])},
        "companies": {c["code"]: {"devices": c["devices"]["current"],
                                  "usecases": c["usecases"]["count"] if uc else None,
                                  "lines": len(c["layers"])} for c in data["companies"]},
    }


def previous_summary_path(out: Path, period: Period) -> Path:
    """Where last month's summary sits: dist/<prev>/... in the monthly layout, else next to this output."""
    prev = period.previous.key
    name = f"coverage-dashboard-{prev}-summary.json"
    if out.parent.name == period.key:
        return out.parent.parent / prev / name
    return out.parent / name


def compare_with_previous(data: dict, out: Path, period: Period, report: Report) -> None:
    """Compare last month's published totals with this build's figure for the end of last month.

    The dashboard derives "previous month" from this month's export (current minus onboarded plus
    offboarded this month, or current minus new without an Offboard date column), so devices removed
    from log_source_master (or re-dated) since last month make the two differ. This is reported,
    never blocking, so the difference can be explained before the dashboard goes out.
    """
    path = previous_summary_path(out, period)
    if not path.exists():
        report.say(f"month-over-month check: no summary for {period.previous.key} at {path} (skipped)")
        return
    prev = json.loads(path.read_text(encoding="utf-8"))
    month = period.previous.month_name
    g = data["group"]
    checks = [("devices", prev["group"]["devices"], g["devices"]["prev"])]
    # Use cases are compared only when both months have them (settings.json use_cases true).
    if g["usecases"] is not None and prev["group"].get("usecases") is not None:
        checks.append(("use cases", prev["group"]["usecases"], g["usecases"]["prev"]))
    for label, published, derived in checks:
        if published == derived:
            report.say(f"month-over-month check: {label} for {month} match last month's dashboard ({published:,})")
        else:
            report.warn(f"month-over-month check: last month's dashboard showed {published:,} {label}; this "
                        f"month's data gives {derived:,} for the end of {month} (difference {derived - published:+,}). "
                        f"Rows removed from the export or re-dated since then explain the difference")
    before, now = set(prev["companies"]), {c["code"] for c in data["companies"]}
    if now - before:
        report.say(f"companies new since {month}: {', '.join(sorted(now - before))}")
    if before - now:
        report.warn(f"companies in {month}'s dashboard but not this month's: {', '.join(sorted(before - now))}")


def write_outputs(out: Path, html: str, data: dict, mitre_issues: list[dict], join_issues: list[dict],
                  report: Report) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    report.say(f"wrote {out}")
    side_path(out, "summary", "json").write_text(json.dumps(summary(data), indent=2) + "\n", encoding="utf-8")
    write_issues(out, "mitre-issues", mitre_issues, report)
    write_issues(out, "usecase-issues", join_issues, report)
    log = side_path(out, "build-log", "txt")
    report.say(f"wrote {log}")
    report.write(log)
