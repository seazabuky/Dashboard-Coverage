"""Finds the CSV exports, reads them, and matches their columns.

To accept a new header spelling, add it to COLUMNS below (or, without a code change,
to settings.json -> column_aliases). To make a column required, add it to REQUIRED.
"""
from __future__ import annotations

import csv
import re
from dataclasses import dataclass, field
from pathlib import Path

from .parsing import ATTACK_TACTICS, Period, clean, norm_key
from .report import Report

# Export -> (file-name key, name shown in messages). A CSV matches when its file name,
# lower-cased with non-alphanumerics removed, contains the key.
INPUTS = {
    "devices": ("logsourcemaster", "log_source_master"),
    "usecases": ("usecaseinventory", "Usecase_inventory"),
    "splunk": ("splunkinventorymain", "Splunk Inventory Main"),
}

# Logical column -> accepted header spellings (compared with norm_key, so case,
# spaces and punctuation do not matter). The first match wins.
COLUMNS = {
    "devices": {
        "csoc_get_log": ["csoc_get_log"],
        "onboarded_date": ["Onboarded date", "Onboard date", "Onboarded"],
        "category": ["Category"],
        "company": ["company"],
        "device_type": ["Device Type", "type_of_device", "Type of device"],
        "channel": ["Channel"],
        "offboard_date": ["Offboard date", "Offboarded date", "Offboard"],
    },
    "usecases": {
        "status": ["Status"],
        "date_created": ["Date Created", "Created date", "Created"],
        "technology": ["Technology"],
        "tactic_id": ["MITRETacticID", "MITRE Tactic ID", "Tactic ID"],
        "tactic_name": ["MITRE Tactic Name", "Tactic Name"],
        "name": ["Use Case", "Use Case Name", "Usecase", "Usecase Name", "Rule Name", "Name", "Title"],
    },
    "splunk": {
        "sourcetype": ["Sourcetype", "Source type"],
        "company": ["Company"],
        "use_case": ["Use Case", "Usecase", "Use Case Name"],
        "product": ["product_name"],
    },
}
REQUIRED = {
    "devices": ["csoc_get_log", "onboarded_date", "category", "company"],
    "usecases": ["status", "date_created", "technology", "tactic_id", "tactic_name"],
    "splunk": ["sourcetype", "company", "use_case"],
}
USE_CASE_ONLY = {"splunk": ["use_case"]}  # required only when settings.json use_cases is true


@dataclass
class Table:
    path: Path
    rows: list[dict]
    cols: dict[str, str]  # logical column -> header in this file
    headers: list[str] = field(default_factory=list)

    def get(self, row: dict, logical: str) -> str:
        return clean(row.get(self.cols[logical])) if logical in self.cols else ""

    def has(self, logical: str) -> bool:
        return logical in self.cols

    def header(self, name: str) -> str | None:
        """The file's header matching `name`, ignoring case, spaces and punctuation."""
        return {norm_key(h): h for h in self.headers}.get(norm_key(name))


@dataclass
class Inputs:
    data_dir: Path
    tables: dict[str, Table] = field(default_factory=dict)


def resolve_data_dir(base: Path, period: Period, report: Report) -> Path:
    """Monthly layout: use data/<YYYY-MM>/ when it exists, otherwise data/ itself."""
    monthly = base / period.key
    chosen = monthly if monthly.is_dir() else base
    report.say(f"reading data from {chosen}")
    return chosen


def read_table(path: Path) -> tuple[list[str], list[dict]]:
    """Read a CSV as UTF-8 (with or without BOM) or Thai Windows cp874; comma, semicolon or tab."""
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "cp874"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError(f"{path.name}: not UTF-8 or Thai (cp874) text")
    try:
        dialect = csv.Sniffer().sniff(text[:8192], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    reader = csv.DictReader(text.splitlines(), dialect=dialect)
    return [h for h in (reader.fieldnames or []) if h is not None], list(reader)


def find_input(data_dir: Path, kind: str, report: Report) -> Path | None:
    key, label = INPUTS[kind]
    hits = sorted(p for p in data_dir.glob("*.csv") if key in norm_key(p.stem))
    if not hits:
        report.block(f"no {label} CSV in {data_dir} (the file name must contain '{label}')")
        return None
    if len(hits) > 1:
        report.block(f"more than one {label} CSV in {data_dir}: " + ", ".join(p.name for p in hits))
        return None
    return hits[0]


def resolve_columns(kind: str, headers: list[str], aliases: dict, report: Report, fname: str,
                    use_cases: bool = True) -> dict[str, str]:
    by_norm = {norm_key(h): h for h in headers}
    extra = aliases.get(kind, {})
    out = {}
    for logical, names in COLUMNS[kind].items():
        for name in list(extra.get(logical, [])) + names:
            if norm_key(name) in by_norm:
                out[logical] = by_norm[norm_key(name)]
                break
    for logical in REQUIRED[kind]:
        if not use_cases and logical in USE_CASE_ONLY.get(kind, []):
            continue
        if logical not in out:
            report.block(f"{fname}: required column for '{logical}' not found "
                         f"(accepted: {', '.join(COLUMNS[kind][logical])}; headers seen: {', '.join(headers)})")
    return out


def load_inputs(data_dir: Path, settings: dict, report: Report) -> Inputs:
    """Find and read the exports. Problems are reported as blockers.
    With use_cases false, Usecase_inventory is not looked for."""
    inputs = Inputs(data_dir)
    if not data_dir.is_dir():
        report.block(f"data folder not found: {data_dir}")
        return inputs
    for kind in INPUTS:
        if kind == "usecases" and not settings["use_cases"]:
            continue
        path = find_input(data_dir, kind, report)
        if not path:
            continue
        try:
            headers, rows = read_table(path)
        except ValueError as exc:
            report.block(str(exc))
            continue
        cols = resolve_columns(kind, headers, settings.get("column_aliases", {}), report, path.name,
                               use_cases=settings["use_cases"])
        inputs.tables[kind] = Table(path, rows, cols, headers)
    return inputs


def load_tactics(data_dir: Path, report: Report) -> list[tuple[str, str]]:
    """ATT&CK tactics from enterprise-attack-*-tactics.csv if present, else the built-in list."""
    hits = sorted(p for p in data_dir.glob("*.csv") if "tactics" in norm_key(p.stem) and "attack" in norm_key(p.stem))
    if not hits:
        return ATTACK_TACTICS
    headers, rows = read_table(hits[-1])
    hmap = {norm_key(h): h for h in headers}
    id_h, name_h = hmap.get("id"), hmap.get("name")
    if not id_h or not name_h:
        report.warn(f"{hits[-1].name}: no ID/name columns; using the built-in tactic list")
        return ATTACK_TACTICS
    found = {clean(r[id_h]).upper(): clean(r[name_h]) for r in rows if re.fullmatch(r"TA\d{4}", clean(r[id_h]).upper())}
    builtin = dict(ATTACK_TACTICS)
    order = [t for t, _ in ATTACK_TACTICS if t in found] + sorted(t for t in found if t not in builtin)
    report.say(f"ATT&CK tactics: {len(order)} from {hits[-1].name}")
    return [(t, found[t]) for t in order]
